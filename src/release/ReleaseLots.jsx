// ══════════════════════════════════════════════════════════════════════════
// Release (แผน) + ปล่อยเป็นล็อต — office เลือกเองว่าจะปล่อยอะไร (แผง / ซับ / พาร์ท) และส่งไปใบงานไหน
//   หัว Total 3 อย่าง (ตาม Excel): Total Part (MACHINING PART · BENDING · STEEL) · Total Sub-Assembly (SUB A'ssy พับ / เชื่อม / Site Item / ยิง) · Total Mat. (วัตถุดิบงานตัด · GLASS · FIXING)
//   ซับ 1 เบอร์ไปได้หลายใบ (พับ + เชื่อม + ยิง) · พาร์ทเลือกได้ว่าไป MACHINING PART / BENDING / STEEL
//   ล็อต = P-142.1 / .2 / … (หรือ P-142 เอง) ปล่อยก่อนหลังได้ · ระบบหักของที่ปล่อยแล้ว ไม่ให้ปล่อยเกิน
// ══════════════════════════════════════════════════════════════════════════
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import WindowGuard from "../WindowGuard.jsx";
import { useUndoState, pushUndoGate } from "../undo.js";
import Icon from "../icons.jsx";
import { askConfirm } from "../confirm.jsx";
import { useRowMenu } from "./RowMenu.jsx";
import { getSession } from "../auth.js";
import { drawingNoteLines, descWithDm, isPlaceholderCode, guessKind, libFillOf, NC, normalizeRO, ncmp, nf, nlen, inchToMm, suspectLen, lenFromNewReader, lenConfirmed, staleReleasedRows, findKey, isStar, SHEETS, PART_DESTS, isPartSheet, TOTALS, PROCS, procList, needOf, releasedOf, nextLotNo, lotOf, lotRows, lotReadiness, dwgKey, explodeFrom, roKey, otherOf, planLeftOf, markingCodesOf, splitModify, refRoKey, mToneClass, bomGaps, pullBomFromPlans, modifyOps, modReviewRows, bomEditEffects, ruleDest, modVer, nextModNo, lotModMap, addrKey, addrsFromNote, lotMaterials, refreshBomFromLib, sheetKeyOf, markingAsPanel, fillInvFromReleased, ruleCat, destLabel, readPdfFiles, baseOf, hwIssuedOf, pendingLotHw, looseHwLeft, CAT_DEST, replayMods, applyBomUpdate, planDwgRev, dwgRev, revNewer, childKindOf, firstLotNo, normalizeLotNo } from "./releaseCore.js";
import { Pill, ModQty, Code, SUB_SHORT } from "./releaseUi.jsx";
import { TotalsSection, DwgPutButton, openDrawingAt } from "./ReleaseTotals.jsx";
import LotSheetPreview, { ModSheetsAll } from "./LotSheetPreview.jsx";
import { modFullOf, latestLotOf, origLotOf, lotLastMod, issueDateOf } from "./lotSheetExport.js";
import { compareOrder, fixSwappedDate, orderItemKind, readOrderFile, readOrderPdf } from "./orderSheet.js";
import DwgFinder from "./DwgFinder.jsx";
import PanelSizeFinder from "./PanelSizeFinder.jsx";   // ★ 2026-12-01 ขนาดแผงจากแบบ (ตร.ม.) ของใบที่บันทึกไปแล้ว   // ★ 2026-11-30 หาแบบที่ขาดจากโฟลเดอร์โปรเจค (แชร์ไดร์ฟ)
import { useMatLens } from "./matLens.js";
import "./release-wizard.css";
import "./i18n-release.js";   // คำแปลอังกฤษของหน้า Release

const todayYmd = () => { const d = new Date(); const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); };
const dateToIso = (ymd) => { if (!ymd) return new Date().toISOString(); const now = new Date(); const d = new Date(`${ymd}T00:00:00`); d.setHours(now.getHours(), now.getMinutes(), now.getSeconds()); return d.toISOString(); };
const fmtD = (iso) => { try { return new Date(iso).toLocaleDateString("th-TH", { day: "2-digit", month: "2-digit", year: "numeric" }); } catch { return ""; } };
const sheetOf = (k) => SHEETS.find((s) => s.k === k) || { k, label: k, th: "" };

// แผนกับยอดคงเหลือ (ใช้ทั้งหน้า Release และตัวสร้างล็อต)
function usePlanState(plan, releases) {
  const matVer = useMatLens(plan.projectId);   // ความยาวเส้นจากหน้า บันทึก Material (โหลดเสร็จ → คิดยอด / Total Mat. ใหม่)
  const rel = useMemo(() => releasedOf(releases, plan), [releases, plan]);
  const need = useMemo(() => fillInvFromReleased(needOf(plan), rel, plan), [plan, rel, matVer]);
  const doneOf = (code) => (rel.byCode.get(NC(code)) || { qty: 0 }).qty;
  // รอปล่อย = ต้องใช้ − ปล่อยใน Release นี้ − ที่ปล่อยไว้แล้วใน Release อื่น (ใช้เป็นเบอร์ลูก ไม่ปล่อยซ้ำ)
  const leftOf = (code, needQty) => Math.max(0, Math.round((needQty - doneOf(code) - (otherOf(rel, code)?.qty || 0)) * 1000) / 1000);
  return { need, rel, doneOf, leftOf };
}

// ══ หน้า Release (แผน) ══
export function ReleasePlanView({ plan, releases, plans = [], api, user, onBack, onPlanChange, onReleased, onModified, openBuilder = false, onPrintQr = null, onOpenLot = null, onDelete = null, inbox = null, onInboxUsed = null, onSheetMoved = null, onOpenPart = null, onConflict = null, renderPart = null, modifyReq = null, onModifyReqUsed = null }) {
  const { need, rel, doneOf, leftOf } = usePlanState(plan, releases);
  // ★ 2026-11-10 ปล่อยผิดใบ (งานพับไปอยู่ MACHINING PART) → ย้ายหมวดของเบอร์ที่ปล่อยแล้ว: แก้ "ใบ: …" ในแถวที่ปล่อย + หมวดในแผน (QR เดิมใช้ต่อ)
  // ★ 2026-12-03 ล็อตที่มีแต่อุปกรณ์ (plan.lotHw — ไม่มีแถวใน releases) → ยกเลิกได้ (เดิมไม่มีปุ่ม ต้องแก้ข้อมูลเอง)
  async function cancelHwLot(L) {
    const k = Object.keys(plan.lotHw || {}).find((x) => roKey(x) === roKey(L.no)); if (!k) return;
    const items = (plan.lotHw[k].items || []);
    const ok = await askConfirm({ title: `ยกเลิกล็อต ${L.no}?`, message: [`ล็อตนี้มีแต่อุปกรณ์ (ไม่มี QR) ${items.length} รายการ:`, ...items.slice(0, 10).map((it) => `• ${it.code} × ${nf(Number(it.qty) || 0)} ${it.u || ""}`), items.length > 10 ? `… อีก ${items.length - 10}` : "", "", "ยอดอุปกรณ์จะกลับไปเป็น “ยังไม่เบิก” · เลขล็อตว่าง ใช้ใหม่ได้"].filter(Boolean).join("\n"), tone: "warn", confirmText: "ยกเลิกล็อต", cancelText: "ไม่ยกเลิก" });
    if (!ok) return;
    const lotHw = { ...(plan.lotHw || {}) }; delete lotHw[k];
    if (open === L.no) setOpen(null);
    onPlanChange({ ...plan, lotHw });
  }
  async function moveReleased(codes, cat) {
    const set = new Set(codes.map(NC));
    const rows = rel.lots.flatMap((L) => L.rows.filter((r) => set.has(NC(r.code)) && r.kind !== "panel" && r.kind !== "subassembly" && !r.mod_cancelled_at).map((r) => ({ ...r, lot: L.no })));
    if (!rows.length) return;
    // ★ 2026-11-11 เบอร์ที่มีชิ้นเสร็จแล้ว = ย้ายใบไม่ได้
    const fin = rows.filter((r) => prod && (prod.get(String(r.id)) || 0) > 0);
    if (fin.length) { await askConfirm({ title: "ย้ายใบไม่ได้", message: `เบอร์ที่มีชิ้นเสร็จแล้วย้ายใบไม่ได้:\n${fin.map((r) => `${r.code} · ${r.lot} (เสร็จ ${nf(prod.get(String(r.id)))})`).join("\n")}`, tone: "warn", confirmText: "ตกลง", cancelText: "ปิด" }); return; }
    const dest = CAT_DEST[cat] || ruleDest(cat, codes[0]); const toLabel = destLabel(dest);
    const fromLabels = [...new Set(rows.map((r) => (/ใบ:\s*(.+?)(?:\s*·|$)/.exec(r.note || "") || [])[1] || "—"))];
    const qty = rows.reduce((a, r) => a + (Number(r.qty) || 0), 0);
    const ok = await askConfirm({
      title: `ย้าย ${codes.length} เบอร์ที่ปล่อยแล้ว → ใบ ${toLabel}?`,
      message: [`เบอร์: ${codes.join(", ")}`, `ล็อต: ${[...new Set(rows.map((r) => r.lot))].join(", ")} · ${nf(qty)} ชิ้น · จากใบ ${fromLabels.join(", ")}`, "", "QR และประวัติสแกนเดิมอยู่ครบ · หน้าล็อต / ใบสั่งผลิต จะย้ายไปใบใหม่ (ใบที่พิมพ์ไปแล้วต้องพิมพ์ใหม่) · หมวดในใบหลักเปลี่ยนเป็น " + cat].join("\n"),
      tone: "warn", confirmText: "ย้ายใบงาน", cancelText: "ยกเลิก",
    });
    if (!ok) return;
    try {
      const n = await api.moveReleasedSheet(rows, toLabel);
      const catOv = { ...(plan.catOv || {}) }; const destOv = { ...(plan.destOv || {}) };
      for (const c of codes) { catOv[c] = cat; if (CAT_DEST[cat]) delete destOv[c]; else destOv[c] = dest; }
      onPlanChange({ ...plan, catOv, destOv });
      onSheetMoved && onSheetMoved({ codes, toLabel, rows: n });
    } catch (e) { alert("ย้ายใบงานไม่สำเร็จ: " + (e?.message || e)); }
  }
  // ★ 2026-11-10 มาจากกล่องรับเอกสาร: เปิด Modify / เพิ่มรายการ พร้อมไฟล์ที่วางไว้แล้ว (inbox = { mode: "modify"|"add", files })
  const [inboxFiles, setInboxFiles] = useState(null);
  //   ★ 2026-11-12 ใช้ไฟล์แล้วบอกให้ล้าง (onInboxUsed) — เดิมเปิดล็อตแล้วกลับมา หน้าใบหลักเปิดใหม่ → Modify เด้งขึ้นพร้อมไฟล์เดิมซ้ำ (เสี่ยงบันทึก M ซ้ำ)
  // ★ 2026-12-01 ผู้ใช้: รวม Modify ให้เหลือที่เดียว (Modify ของใบหลัก) — หน้าล็อต / ใบปล่อยส่งคำขอมา:
  //   modifyReq = { lot, items: [{ kind:"part"|"sub", code, delta?, mat? }] } → เปิด Modify ของใบพร้อมรายการ
  //   delta = จำนวนในล็อตที่เปลี่ยน → ยอดต้องใช้ทั้งใบ ± delta · mat = INV ใหม่ (เปลี่ยนวัสดุทั้งใบ) · ลด = ตัดจากล็อตนั้นก่อน · เพิ่ม = บันทึกแล้วเปิดปล่อยเพิ่มเข้าล็อตนั้น
  useEffect(() => {
    if (!modifyReq) return;
    const chg = {}; const matChg = []; const inc = [];
    for (const it of modifyReq.items || []) {
      const kind = it.kind === "sub" ? "sub" : "part"; const row = (kind === "sub" ? need.subs : need.parts).find((x) => NC(x.code) === NC(it.code)); if (!row) continue;
      if (it.delta) { chg[`${kind}|${row.code}`] = { type: "qty", qty: Math.max(0, (Number(row.qty) || 0) + Number(it.delta)) }; if (it.delta > 0) inc.push({ kind, code: row.code }); }
      if (it.mat && kind === "part" && String(it.mat).trim() && NC(it.mat) !== NC(row.inv || "")) matChg.push({ id: `lot-${row.code}`, code: row.code, kind, field: "mat", from: row.inv || "", to: String(it.mat).trim(), file: `ใบปล่อย ${modifyReq.lot || ""}`.trim(), on: true });
    }
    setInlineInit({ chg, matChg, preferLot: modifyReq.lot || null, fromLot: modifyReq.lot || null, inc, reason: modifyReq.reason || "" });
    setModify(true);
    if (onModifyReqUsed) onModifyReqUsed();
  }, [modifyReq]);
  const [addInit, setAddInit] = useState(null);   // แถวตั้งต้นของ "เพิ่มรายการ" (กดจากบรรทัดเตือนใบปะหน้า)
  const [inboxOnly, setInboxOnly] = useState(null);   // ★ 2026-12-03 ใบ Modify หลายใบ: { only: [เบอร์ของใบนี้], split: "P-002: 3 เบอร์ · …" }
  useEffect(() => { if (inbox && inbox.files && inbox.files.length) { setInboxFiles(inbox.files); setInboxOnly(inbox.only && inbox.only.length ? { only: inbox.only, split: inbox.split || "", others: inbox.others || [], none: inbox.none || [] } : null); setModify(inbox.mode === "add" ? "add" : true); if (onInboxUsed) onInboxUsed(); } }, [inbox]);
  // ★ 2026-11-10 ใบปะหน้า (plan.order) — เทียบกับของในใบ: แบบยังมาไม่ครบ → เตือน + ปุ่มเพิ่มรายการ
  // ★ 2026-12-10 ทดสอบจริง: หลัง M-007 (MSAAT550-5002 2 → 1) แถบเตือน "ตามใบปะหน้า … จำนวนไม่ตรง 2/1" ขึ้นตลอด — ใบปะหน้าคือยอดก่อน Modify
  //   เบอร์ที่ Modify แก้แล้ว (รวมผลจากแก้ BOM ลูก) = ตั้งใจเปลี่ยน ไม่ใช่ลงผิด → ไม่นับว่าไม่ตรง
  const orderCmp = useMemo(() => {
    if (!plan.order) return [];
    const touched = new Set(); for (const m of plan.mods || []) for (const it of m.items || []) touched.add(baseOf(it.code));
    return compareOrder(plan.order, need).filter((x) => !(x.status === "less" || x.status === "more") || !touched.has(baseOf(x.code)));
  }, [plan.order, plan.mods, need]);
  const openAddFor = (x) => {
    setAddInit({ adds: [{ kind: orderItemKind(x) === "sub" ? "sub" : "part", code: isPlaceholderCode(x.code) ? "" : String(x.code).trim().toUpperCase(), d: x.d || "", qty: x.qty != null ? String(x.qty) : "", l: "", inv: "", dm: "", dest: "CUTTING", procs: "ยิง", u: "pcs.", ref: { item: x.item ?? null, code: x.code }, _new: "o" + (x.item ?? x.code) }] });
    setModify("add");
  };
  const orderMiss = orderCmp.filter((x) => x.status === "missing"), orderDiff = orderCmp.filter((x) => x.status === "less" || x.status === "more");
  const [cmpOpen, setCmpOpen] = useState(() => new Set());
  const [modsOpen, setModsOpen] = useState(false);
  // ★ 2026-12-10 SIM3: Esc ปิด drawer ประวัติ Modify (ไม่ปิดถ้ามีกล่องยืนยันซ้อนอยู่ หรือกำลังพิมพ์ในช่อง)
  useEffect(() => {
    if (!modsOpen) return undefined;
    const k = (e) => { if (e.key !== "Escape") return; const t = e.target; if (t && t.closest && t.closest("input, select, textarea")) return; if (document.querySelector(".mls-confirm-card")) return; e.preventDefault(); setModsOpen(false); };
    document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k);
  }, [modsOpen]);
  // ★ 2026-11-11 (1) ความยาวน่าสงสัย (เลขฟุตที่อ่านผิดเป็นมม.) → เตือน + พาไปวางแบบแก้ · (2) แถวที่ปล่อยแล้วยังเป็นค่าเดิม → ปุ่มอัปเดตความยาว / น้ำหนัก / วัสดุ
  // ★ 2026-12-04 เบอร์ที่คลังมีแบบจากตัวอ่านใหม่ (lenFromNewReader) = ความยาวตามแบบจริง ไม่เตือน
  const [libOk, setLibOk] = useState(() => new Set());
  const [lenOk, setLenOk] = useState(null);   // ★ 2026-12-04 ความยาวที่คนยืนยันแล้ว (แถว LIB.lenOk)
  const [lenBusy, setLenBusy] = useState("");
  useEffect(() => { let off = false; if (!api.libPdfsWithFallback || !plan.projectId) return undefined;
    api.libPdfsWithFallback(plan.projectId).then((xs) => { if (!off) setLibOk(new Set((xs || []).filter(lenFromNewReader).map((x) => NC(x.code)))); }).catch(() => {});
    if (api.listPlans) api.listPlans(plan.projectId).then((r) => { if (!off) setLenOk((r && r.lib && r.lib.lenOk) || {}); }).catch(() => {});
    return () => { off = true; }; }, [plan.projectId]);
  const suspects = useMemo(() => [...need.parts.filter((x) => x.qr !== false), ...need.subs].filter((x) => !x.cancelled && suspectLen(x.l) && !libOk.has(NC(x.code)) && !lenConfirmed(lenOk, x.code, x.l)).map((x) => ({ code: x.code, l: x.l })), [need, libOk, lenOk]);
  async function okLen(x) {
    setLenBusy(x.code);
    try { setLenOk(await api.confirmLens(plan.projectId, { [x.code]: x.l })); }
    catch (e) { try { window.dispatchEvent(new CustomEvent("mls-toast", { detail: { text: "ยืนยันความยาวไม่สำเร็จ: " + (e?.message || e), tone: "error" } })); } catch { /* ignore */ } }
    finally { setLenBusy(""); }
  }
  // ★ 2026-11-18 sim-test S1: น้ำหนัก/ชิ้น = 0 เพราะตอนปล่อยล็อตวัตถุดิบยังไม่มี Weight/M — กรอก W/M ที่ "บันทึก Material" ทีหลังแล้วไม่มีทางเติมย้อนหลัง
  //   → แถวพาร์ทที่ปล่อยแล้ว น้ำหนักยังเป็น 0 แต่ตอนนี้คิดน้ำหนักได้ (มี W/M + ความยาว) ให้เข้ารายการ "อัปเดต" ด้วย
  const [wOf, setWOf] = useState(null); const [wTick, setWTick] = useState(0);
  useEffect(() => { let off = false; if (!api.weightIndex || !plan.projectId) return undefined; api.weightIndex(plan.projectId).then((f) => { if (!off) setWOf(() => f); }).catch(() => {}); return () => { off = true; }; }, [plan.projectId, wTick, rel.lots.length]);
  const stale = useMemo(() => {
    const base = staleReleasedRows(need, rel.lots); if (!wOf) return base;
    const have = new Set(base.map((x) => String(x.id))); const pBy = new Map(need.parts.map((x) => [NC(x.code), x])); const out = [...base];
    for (const L of rel.lots) { if (L.hwOnly) continue; for (const r of L.rows || []) {
      if (r.mod_cancelled_at || r.kind === "panel" || r.kind === "subassembly" || have.has(String(r.id)) || Number(r.unit_weight) > 0) continue;
      const p = pBy.get(NC(r.code)); const inv = String((p && p.inv) || r.material || "").trim().toUpperCase(); const len = Number(r.length_mm) || Number(p && p.l) || 0;
      if (!inv || !(len > 0) || !(wOf(inv, len) > 0)) continue;
      out.push({ id: r.id, lot: L.no, code: r.code, kind: "part", qty: Number(r.qty) || 0, len: null, mat: null, toLen: len, toInv: inv, uw: 0, w: wOf(inv, len) });
    } }
    return out;
  }, [need, rel, wOf]);
  // INV ของพาร์ทที่ปล่อยแล้วน้ำหนัก 0 และ "ยังไม่มี Weight/M" (บอกให้ไปกรอก)
  const noWpm = useMemo(() => { if (!wOf) return []; const s = new Set(); const pBy = new Map(need.parts.map((x) => [NC(x.code), x]));
    for (const L of rel.lots) for (const r of L.rows || []) { if (r.mod_cancelled_at || r.kind === "panel" || r.kind === "subassembly" || Number(r.unit_weight) > 0) continue; const p = pBy.get(NC(r.code)); const inv = String((p && p.inv) || r.material || "").trim().toUpperCase(); const len = Number(r.length_mm) || Number(p && p.l) || 0; if (inv && len > 0 && !(wOf(inv, len) > 0)) s.add(inv); }
    return [...s].sort(); }, [need, rel, wOf]);
  const [suspOpen, setSuspOpen] = useState(false);
  const [syncBusy, setSyncBusy] = useState("");
  async function syncReleased() {
    if (!stale.length || !api.syncReleasedRows) return;
    const line = (x) => `${x.code} · ${x.lot}: ${[x.len && `ยาว ${x.len.from ?? "—"} → ${x.len.to}`, x.mat && `วัสดุ ${x.mat.from || "—"} → ${x.mat.to}`, x.w && `น้ำหนัก/ชิ้น 0 → ${x.w} กก.`].filter(Boolean).join(" · ")}`;
    const ok = await askConfirm({ title: `อัปเดต ${stale.length} แถวที่ปล่อยแล้วให้ตรงใบหลัก?`, message: `${stale.slice(0, 12).map(line).join("\n")}${stale.length > 12 ? `\n… อีก ${stale.length - 12} แถว` : ""}\n\nจะเขียนทับในฐานข้อมูล: ความยาว · วัสดุ · น้ำหนัก/ชิ้น (คิดใหม่จากบันทึก Material)\nQR / ประวัติสแกน / จำนวน ไม่เปลี่ยน · น้ำหนักในประวัติสแกนเก่าไม่ถูกแก้ย้อนหลัง`, tone: "warn", confirmText: "อัปเดต", cancelText: "ยกเลิก" });
    if (!ok) return;
    try {
      const r = await api.syncReleasedRows(plan.projectId, stale, (m) => setSyncBusy(m)); setSyncBusy("");
      const bits = [`อัปเดต ${r.n} แถว`, r.weight ? `คิดน้ำหนักใหม่ ${r.weight} แถว` : "", r.noWeight.length ? `ไม่มีน้ำหนักในบันทึก Material: ${r.noWeight.slice(0, 5).join(", ")}${r.noWeight.length > 5 ? " …" : ""} (น้ำหนักเดิมไม่เปลี่ยน)` : "", r.matFailed ? `วัสดุเขียนไม่ได้ ${r.matFailed} แถว (ความยาว/น้ำหนักเขียนแล้ว)` : "", r.errors.length ? `ผิดพลาด ${r.errors.length}: ${r.errors[0]}` : ""].filter(Boolean);
      onSheetMoved && onSheetMoved({ msg: bits.join(" · ") }); setWTick((t) => t + 1);
    } catch (e) { setSyncBusy(""); alert("อัปเดตไม่สำเร็จ: " + (e?.message || e)); }
  }
  // ★ 2026-11-11 ประวัติ Modify: ตารางทุกเบอร์ของ M-00k = ค่า "ณ ตอนบันทึก M นั้น" (เล่น Modify ซ้ำถึง M นั้น) — เดิมใช้ค่าปัจจุบัน ทำให้ M เก่าโชว์ค่าหลัง M ใหม่
  const needAsOf = (ver) => { const ms = plan.mods || []; const i = ms.findIndex((x) => x.ver === ver); if (i < 0 || i === ms.length - 1) return need; try { return needOf(replayMods(plan, ms.slice(0, i + 1))); } catch { return need; } };
  // ★ 2026-11-11 ป้ายม่วง M-001 ในตาราง (ModTag) กดแล้ว → เปิดประวัติ Modify ที่ M นั้น
  useEffect(() => {
    const on = (e) => { const v = String(e.detail || ""); if (!v) return; setCmpOpen(new Set([v])); setModsOpen(true); };
    window.addEventListener("rl-open-mod", on); return () => window.removeEventListener("rl-open-mod", on);
  }, []);
  const [progOpen, setProgOpen] = useState(false);   // ★ 2026-11-11 ป็อปอัพ "ทำไปแค่ไหนแล้ว" ทั้ง Release (แบบที่ 3)
  // ★ 2026-11-11 กดแถวในตาราง "ของในใบ" → ความคืบหน้าของเบอร์นั้น: ปล่อยในล็อตเดียว = ป็อปอัพแยกขั้นตอน (ตัวเดียวกับหน้าล็อต) · หลายล็อต = ป็อปอัพทั้งใบ กรองเฉพาะเบอร์นี้
  const [rowMsg, setRowMsg] = useState("");
  const [progOther, setProgOther] = useState(null);   // ★ 2026-11-24 ความคืบหน้าของเบอร์ที่ "ใช้ของใบอื่น" (หน้าต่างใหญ่ตัวเดียวกัน)
  useEffect(() => { if (!rowMsg) return undefined; const t = setTimeout(() => setRowMsg(""), 3500); return () => clearTimeout(t); }, [rowMsg]);
  const rowProgress = (code, kind) => {
    const hit = []; for (const L of rel.lots) { if (L.hwOnly) continue; for (const r of L.rows) if (!r.mod_cancelled_at && NC(r.code) === NC(code) && (kind === "subassembly" ? r.kind === "subassembly" : r.kind !== "subassembly" && r.kind !== "panel")) hit.push(r); }
    // ★ 2026-11-24 ผู้ใช้: "ดูไม่ได้" — เบอร์ที่ "ใช้ของ P-002" (ปล่อยไว้ใน Release อื่นของโปรเจคเดียวกัน) กดแล้วขึ้นว่า "ยังไม่ได้ปล่อย"
    //   → เปิดความคืบหน้าของเบอร์นั้นจากใบที่ปล่อยไว้ (หลายใบ = สลับดูได้ในหน้าต่างเดียวกัน)
    if (!hit.length) {
      const o = otherOf(rel, code);
      if (o) {
        const rows = (releases || []).filter((r) => !r.mod_cancelled_at && Number(r.qty) > 0 && NC(r.part_master?.part_no) === NC(code) && (r.part_master?.kind || "part") !== "panel"
          && (kind === "subassembly" ? r.part_master?.kind === "subassembly" : r.part_master?.kind !== "subassembly")
          && (!plan.projectCode || !r.part_master?.projects?.code || r.part_master.projects.code === plan.projectCode)
          && o.ros.includes(String(r.release_order || "").trim().replace(/\.\d+$/, "")));
        // ★ 2026-11-24 (รอบ 2) ผู้ใช้: "ทำไมไม่เหมือนกัน ต้องเป็นแบบใหญ่สิ" → เปิดหน้าต่างใหญ่ตัวเดียวกับเบอร์ที่ปล่อยในใบนี้ (ข้อมูลจากล็อตของใบที่ปล่อยไว้)
        if (rows.length) {
          const by = new Map();
          for (const r of rows) { const no = String(r.release_order || "").trim(); const L = by.get(no) || by.set(no, { no, date: r.release_date, rows: [], qty: 0 }).get(no); L.rows.push({ id: r.id, code: String(r.part_master?.part_no || "").trim(), kind: r.part_master?.kind || "part", qty: Number(r.qty) || 0, note: r.note || "", material: r.material || r.part_master?.material || null, unit_weight: r.unit_weight ?? null, length_mm: r.length_mm ?? null, mod_version: r.mod_version || null, mod_cancelled_at: null }); L.qty += Number(r.qty) || 0; }
          const lots = [...by.values()]; const st = { code: String(code), ros: o.ros, rel: { lots }, prod: null };
          setProgOther(st);
          if (api?.lotLimits) api.lotLimits(plan, lots.map((l) => l.no)).then(({ limits }) => { const m = new Map(); for (const [rid, v] of limits || []) m.set(String(rid), Number(v?.produced) || 0); setProgOther((cur) => (cur === st ? { ...st, prod: m } : cur)); }).catch(() => { /* ไม่มียอดผลิต = แสดง 0 */ });
          return;
        }
        setRowMsg(`${code} ปล่อยไว้ที่ ${o.ros.join(", ")} (${nf(o.qty)}) — เปิดใบ ${o.ros[0]} เพื่อดูความคืบหน้า`); return;
      }
    }
    if (!hit.length) { const was = rel.lots.some((L) => !L.hwOnly && L.rows.some((r) => r.mod_cancelled_at && NC(r.code) === NC(code))); setRowMsg(was ? `${code} ถูกยกเลิกไปแล้ว (Modify) — ไม่มีความคืบหน้าให้ดู` : `${code} ยังไม่ได้ปล่อย — ยังไม่มีความคืบหน้าให้ดู`); return; }
    // ★ 2026-11-18 ทุกเบอร์เปิดหน้าต่างแบบเดียวกัน (การ์ดความคืบหน้าของเบอร์) — ปล่อยหลายล็อต = มีปุ่มสลับล็อตในหน้าต่างนั้น (เดิม: หลายล็อตเปิดป็อปอัพทั้งใบที่กรองไว้ → หน้าตาคนละแบบ)
    // ★ 2026-11-18 (รอบ 2) ผู้ใช้: "ให้หน้าตาแบบนี้สิ" → ทุกเบอร์เปิดหน้าต่างใหญ่แบบเดียวกัน (ดูเฉพาะเบอร์นั้น: การ์ดสรุป · ตามล็อต · ตาราง) ทั้งเบอร์ที่ปล่อยล็อตเดียวและหลายล็อต
    setProgOpen(String(code));
  };
  const [modEdit, setModEdit] = useState(null);   // ★ 2026-11-10 M ที่กำลังแก้ (บันทึกผิด)   // ★ 2026-11-10 แบบ B: ประวัติ Modify เปิดเป็นแผงด้านขวา
  const [lotsAll, setLotsAll] = useState(false);
  // ★ 2026-11-10 แถบขวาพับได้: "auto" = พับเองตอนดูแท็บ BOM (ตารางกว้าง) · "show" / "hide" = ผู้ใช้เลือก (จำไว้)
  //   จำไว้แค่ "hide" (ซ่อนทุกแท็บ) · เปิดดูตอนอยู่ BOM = ชั่วคราว (peek) — เปลี่ยนแท็บ / ออกแล้วเข้าใหม่ = BOM พับเองเหมือนเดิม
  const [side, setSideRaw] = useState(() => { try { return localStorage.getItem("rl-side") === "hide" ? "hide" : "auto"; } catch { return "auto"; } });
  const [peek, setPeek] = useState(false);
  const [tab, setTabRaw] = useState("part");
  const setTab = (t) => { setTabRaw(t); setPeek(false); };
  const setSide = (v) => { setSideRaw(v); try { localStorage.setItem("rl-side", v); } catch { /* ignore */ } };
  const sideHidden = !peek && (side === "hide" || tab === "bom");
  const showSide = () => { if (side === "hide") setSide("auto"); if (tab === "bom") setPeek(true); };
  const hideSide = () => { setPeek(false); if (tab !== "bom") setSide("hide"); };   // ★ 2026-11-10 Modify ที่เปิดตารางเปรียบเทียบก่อน/หลัง
  const lotsRef = useRef(null);   // ★ 2026-11-04 ล็อตที่ปล่อยแล้ว ย้ายขึ้นไว้ใต้ KPI (เดิมอยู่ใต้ Total ต้องเลื่อนไกล)
  const [builder, setBuilder] = useState(openBuilder);
  const [preset, setPreset] = useState(null);   // เลือกจากตาราง Total แล้วกด "ปล่อยที่เลือก"
  const [inlineInit, setInlineInit] = useState(null);   // ★ 2026-11-11 ที่แก้ค้างจาก "แก้ในตาราง" → เปิด Modify พร้อมรายการ
  const [modify, setModify] = useState(false);   // true = Modify (มีเลข M) · "add" = เพิ่มรายการใหม่เฉย ๆ (ไม่นับ Modify)
  useEffect(() => { if (!modify) setAddInit(null); }, [modify]);
  // ★ 2026-10-26 ล็อตที่เปิด: เข้ามาครั้งแรก = ล็อตล่าสุดเปิดค้างไว้ · จำที่ผู้ใช้เปิด/ปิดไว้ต่อ Release (localStorage) · ปล่อยล็อตใหม่ = เปิดล็อตใหม่ให้
  const openKey = `mls-lot-open:${plan.id || plan.ro}`;
  const newestNo = rel.lots.length ? rel.lots[rel.lots.length - 1].no : null;
  // ★ 2026-11-10 แบบ B: ล็อตกางในหน้าเฉพาะตอนกด "เปิด" (ไม่มีหน้าล็อตแยก / ใบเบิกอุปกรณ์) — เปิดหน้าใหม่ = ไม่กางค้าง
  const [open, setOpenRaw] = useState(() => (onOpenLot ? null : (() => { try { const v = localStorage.getItem(openKey); if (v !== null) return v === "" ? null : rel.lots.some((l) => l.no === v) ? v : newestNo; } catch { /* ignore */ } return null; })()));
  const [lotQ, setLotQ] = useState("");   // ★ ค้นหาในล็อตที่เปิด (เบอร์ / รายละเอียด / ที่อยู่ / INV)
  const setOpen = (v) => { setOpenRaw(v); setLotQ(""); try { localStorage.setItem(openKey, v || ""); } catch { /* ignore */ } };
  // ★ 2026-11-11 ป้ายเลขล็อตในตารางแผง (LotTag) กดแล้ว → เปิดล็อตนั้น (หน้าล็อต ถ้ามี · ไม่มี = กางในหน้านี้)
  useEffect(() => {
    const on = (e) => { const no = String(e.detail || ""); if (!no) return; const L = rel.lots.find((x) => x.no === no); if (onOpenLot && !(L && L.hwOnly)) onOpenLot(no); else setOpen(no); };
    window.addEventListener("rl-open-lot", on); return () => window.removeEventListener("rl-open-lot", on);
  });
  const nLotsRef = useRef(rel.lots.length);
  useEffect(() => {
    const prev = nLotsRef.current; nLotsRef.current = rel.lots.length;
    if (!newestNo || rel.lots.length <= prev) return;
    if (prev === 0) {   // ล็อตเพิ่งโหลดมา (เปิดหน้ามาก่อนข้อมูลมา) → ใช้ที่จำไว้ ถ้าไม่มี = ล่าสุด
      let v = null; try { v = localStorage.getItem(openKey); } catch { /* ignore */ }
      setOpenRaw(v === null ? newestNo : v === "" ? null : rel.lots.some((l) => l.no === v) ? v : newestNo);
    } else setOpen(newestNo);   // ปล่อยล็อตใหม่ → เปิดล็อตใหม่
  }, [rel.lots.length]);
  // BOM ที่ยังไม่มีในแผนนี้ → ดึงจาก Release อื่นของโปรเจคเดียวกันให้เอง (เฉพาะที่ว่าง)
  const gaps = useMemo(() => bomGaps(plan), [plan]);
  // ★ 2026-11-30 ผู้ใช้: "ใส่เลย" — ตัวช่วยหาแบบที่ขาด (เหมือนหน้าปล่อยงานใหม่) ในหน้า Release เดิม: ซับที่ยังไม่มี BOM + พาร์ทที่ยังไม่มีไฟล์แบบในคลัง
  const [libPdfCodes, setLibPdfCodes] = useState(null); const [libPdfTick, setLibPdfTick] = useState(0);
  useEffect(() => { let off = false; if (api?.libPdfsWithFallback && plan.projectId) api.libPdfsWithFallback(plan.projectId).then((ds) => { if (!off) setLibPdfCodes(new Set((ds || []).map((d) => dwgKey(d.code)))); }).catch(() => {}); return () => { off = true; }; }, [plan.projectId, libPdfTick]);
  const dwgMissing = useMemo(() => {
    const subs = gaps.subs.map((c) => ({ kind: "ซับ", code: c, from: "ยังไม่มี BOM" }));
    const parts = libPdfCodes ? need.parts.filter((p) => !p.cancelled && !libPdfCodes.has(dwgKey(p.code))).map((p) => ({ kind: "พาร์ท", code: p.code, from: "ยังไม่มีไฟล์แบบ" })) : [];
    return [...subs, ...parts];
  }, [gaps, need, libPdfCodes]);
  const [pulled, setPulled] = useState([]);
  // ★ อัปเดต BOM จากคลังโปรเจค (เติมบรรทัดจาก PDF / รายละเอียดสกรู-ยาง · ไม่แตะจำนวน/Modify)
  const [libSync, setLibSync] = useState(null);   // null | { busy } | { ok, text } | { err }
  const syncFromLib = async () => {
    if (!api?.loadBomLibrary || !onPlanChange) return;
    setLibSync({ busy: true });
    try {
      const panelCodes = [...new Set((plan.units || []).map((u) => u.unit).filter(Boolean))];
      const lib = await api.loadBomLibrary(plan.projectId, panelCodes.length ? panelCodes : null, undefined, { fallback: true });
      const r = refreshBomFromLib(plan, lib);
      if (!r.n) { setLibSync({ ok: true, text: "BOM ของ Release นี้ตรงกับคลังแล้ว — ไม่มีอะไรต้องเติม" }); return; }
      const c = r.changes; const ls = (a) => a.slice(0, 5).join(", ") + (a.length > 5 ? ` …(+${a.length - 5})` : "");
      const lines = [
        c.full.length && `• ซับ ${c.full.length} เบอร์: ใช้รายการครบจาก PDF (สกรู/ยาง/กระจก) — ${ls(c.full)}`,
        c.filled.length && `• ซับ ${c.filled.length} เบอร์ที่ยังไม่มีลูก: ใส่ลูกจากคลัง — ${ls(c.filled)}`,
        c.addedSubs.length && `• ซับลูกที่ยังไม่มีในแผน ${c.addedSubs.length} เบอร์ — ${ls(c.addedSubs)}`,
        c.parts.length && `• พาร์ท/สกรู/ยาง ${c.parts.length} เบอร์: เติมรายละเอียด/หน่วย — ${ls(c.parts)}`,
      ].filter(Boolean);
      setLibSync(null);
      const ok = await askConfirm({ title: `อัปเดต BOM ของ ${plan.ro} จากคลัง?`, message: lines.join("\n") + "\n\nไม่เปลี่ยนจำนวนที่ปล่อยแล้ว / ประวัติ Modify / QR · ใบปล่อยและใบเบิกจะใช้ข้อมูลใหม่", confirmText: "อัปเดต" });
      if (!ok) { setLibSync(null); return; }
      onPlanChange(r.plan);
      setLibSync({ ok: true, text: `อัปเดต BOM จากคลังแล้ว (${r.n} รายการ)` });
    } catch (e) { setLibSync({ err: "อัปเดตจากคลังไม่สำเร็จ: " + (e?.message || e) }); }
  };
  const pullNow = (auto) => {
    const r = pullBomFromPlans(plan, plans);
    if (r.filled.length && onPlanChange) { onPlanChange(r.plan); setPulled((x) => [...x, ...r.filled]); }
    return r.filled.length;
  };
  useEffect(() => { if ((gaps.panels.length || gaps.subs.length) && plans.length > 1) pullNow(true); }, [plan.id, plans.length]);
  const markCodes = useMemo(() => markingCodesOf(plan), [plan]);
  const allLiveUnits = plan.units.filter((u) => !need.cancelledAddr[addrKey(u.addr)]);
  const liveUnits = allLiveUnits.filter((u) => !markCodes.has(NC(u.unit)));   // แผง MARKING ไม่ต้องปล่อย — ไม่นับ
  const nMarkUnits = allLiveUnits.length - liveUnits.length;
  const nUnits = liveUnits.length, addrDone = liveUnits.filter((u) => rel.addrLot.has(String(u.addr).toUpperCase())).length;
  const liveSubs = need.subs.filter((s) => !s.cancelled), liveParts = need.parts.filter((p) => !p.cancelled);
  const subDone = liveSubs.filter((s) => leftOf(s.code, s.qty) <= 0).length;
  const partDone = liveParts.filter((p) => leftOf(p.code, p.qty) <= 0).length;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const descMap = useMemo(() => new Map([...need.parts, ...need.subs].map((x) => [NC(x.code), x.d])), [need]);
  const descOf = (code) => descMap.get(NC(code)) || "";
  const [fixLot, setFixLot] = useState(null);   // ★ 2026-11-10 แก้ล็อตที่ปล่อยผิด (ย้ายใบ / ยกเลิกการปล่อย) — เปิดจากแถบล็อตด้านบน ไม่ต้องเลื่อนลงไปหา
  useEffect(() => { document.body.style.overflow = builder || modify || progOpen || modsOpen || fixLot ? "hidden" : ""; return () => { document.body.style.overflow = ""; }; }, [builder, modify, progOpen, modsOpen, fixLot]);   // ล็อกจอข้างหลังตอนมีป็อปอัพ / แผงข้าง
  const [modAll, setModAll] = useState(null);   // ★ 2026-12-11 ใบปล่อย M-xxx ของทุกใบ (P) ในโปรเจค — { ver, items }
  // ใบ (P) ในโปรเจคเดียวกันที่มี M เลขนี้ (ใบนี้ก่อน แล้วเรียงตามเลขใบ)
  const modPlans = (ver) => [plan, ...(plans || []).filter((p) => p.id !== plan.id && p.projectId === plan.projectId && p.status !== "cancelled" && p.kind !== "lib" && p.kind !== "draft").sort((a, b) => ncmp(String(a.ro), String(b.ro)))].filter((p) => (p.mods || []).some((m) => m && m.ver === ver));
  const modAllItems = (ver) => modPlans(ver).map((p) => { let x = null; try { x = modFullOf(p, ver); } catch { x = null; } return x && (x.lot.onlyKeys || []).length ? { ...x, plan: { ...x.plan, id: p.id } } : null; }).filter(Boolean);
  const openModAll = (ver) => { const items = modAllItems(ver); if (items.length) { setModsOpen(false); setModAll({ ver, items, back: sheetPrev ? { ...sheetPrev, view: ver } : null }); setSheetPrev(null); } };
  const [sheetPrev, setSheetPrev] = useState(null);   // ตัวอย่างใบปล่อย (PDF / Excel) ของล็อต
  // ★ ความคืบหน้าต่อล็อต: ยอดที่ทำแล้วต่อแถว release (get_release_modify_info) — โหลดเบื้องหลัง · ไม่ได้ = ไม่โชว์
  const lotKey = rel.lots.map((l) => `${l.no}:${l.rows.length}:${l.qty}`).join("|");
  const [prod, setProd] = useState(null);   // Map(release_id → ทำแล้ว)
  useEffect(() => {
    if (!api?.lotLimits || !rel.lots.length) { setProd(null); return; }
    let alive = true;
    api.lotLimits(plan, rel.lots.map((l) => l.no))
      .then(({ limits }) => { if (!alive) return; const m = new Map(); for (const [rid, v] of limits || []) m.set(String(rid), Number(v?.produced) || 0); setProd(m); })
      .catch(() => { if (alive) setProd(null); });
    return () => { alive = false; };
  }, [lotKey, plan.projectId]);
  const doneRow = (r) => (prod && r.id != null ? Math.min(Number(r.qty) || 0, prod.get(String(r.id)) || 0) : null);
  // ผลิตแล้วต่อเบอร์ (รวมทุกล็อต · ไม่นับแถวที่ Modify ยกเลิก) + ยอดรวมทั้งใบ
  const madeBy = useMemo(() => { if (!prod) return null; const m = new Map(); let d = 0, t = 0;
    for (const L of rel.lots) for (const r of L.rows) { if (r.mod_cancelled_at) continue; const q = Number(r.qty) || 0; const x = Math.min(q, prod.get(String(r.id)) || 0); t += q; d += x; if (r.kind !== "panel") m.set(NC(r.code), (m.get(NC(r.code)) || 0) + x); }
    return { m, d, t }; }, [prod, rel]);
  const madeOf = madeBy ? (code) => madeBy.m.get(NC(code)) || 0 : null;
  const lotProg = (L) => {
    if (!prod) return null;
    const g = { part: [0, 0], sub: [0, 0], panel: [0, 0] };
    for (const r of L.rows) { if (r.mod_cancelled_at) continue; const k = r.kind === "panel" ? "panel" : r.kind === "subassembly" ? "sub" : "part"; g[k][0] += doneRow(r) || 0; g[k][1] += Number(r.qty) || 0; }
    const d = g.part[0] + g.sub[0] + g.panel[0], t = g.part[1] + g.sub[1] + g.panel[1];
    return { g, d, t, pct: t ? Math.round((d / t) * 100) : 0 };
  };
  const rowSheets = (r) => { const m = /ใบ:\s*(.+?)(?:\s*·|$)/.exec(r.note || ""); if (r.kind === "panel") return ["panel"]; if (m) return m[1].split(/\s*,\s*/).map(sheetKeyOf); return r.kind === "subassembly" ? (need.subs.find((s) => NC(s.code) === NC(r.code))?.procs || []) : [need.parts.find((p) => NC(p.code) === NC(r.code))?.dest || "CUTTING"]; };
  return (
    <div className="rw rl">
      {fixLot && rel.lots.find((L) => L.no === fixLot) ? <WindowGuard name="หน้าต่างย้ายใบ / ยกเลิก" onClose={() => setFixLot(null)}><LotFixDrawer prod={prod} lot={rel.lots.find((L) => L.no === fixLot)} plan={plan} need={need} api={api} user={user} rowSheets={rowSheets} onPlanChange={onPlanChange}
        onClose={() => setFixLot(null)} onDone={(msg) => { setFixLot(null); onSheetMoved && onSheetMoved({ msg }); }} /></WindowGuard> : null}
      {sheetPrev ? <LotSheetPreview args={sheetPrev} onClose={() => setSheetPrev(null)} modAllRos={(ver) => modAllItems(ver).map((x) => x.plan.ro)} onModAll={openModAll} onSaved={async (np) => {
        // ★ 2026-12-11 แก้วันที่ในใบปล่อย → วันที่ของ M เปลี่ยน = ประวัติ Modify ของล็อตในฐานข้อมูลตาม (เหมือนแก้ใน ✎ แก้ M) · โหลดใบใหม่ให้หน้านี้เห็นค่าที่บันทึก
        for (const nm of (np.mods || [])) { const om = (plan.mods || []).find((x) => x && x.ver === nm.ver); if (om && nm.date && nm.date !== om.date && api.syncModDate) { try { await api.syncModDate({ plan, lots: rel.lots.map((L) => L.no), mod: nm, date: nm.date }); } catch { /* ประวัติในฐานข้อมูลไม่ตาม = ไม่ขวางการบันทึกใบ */ } } }
        if (onConflict) await onConflict();
      }} /> : null}
      {modAll ? <ModSheetsAll ver={modAll.ver} items={modAll.items} userName={user?.name || ""} onClose={() => setModAll(null)} onBack={modAll.back ? () => { const b = modAll.back; setModAll(null); setSheetPrev(b); } : null} onSaved={async (changed) => {
        // วันที่ของ M ที่แก้ในหน้านี้ → ประวัติ Modify ของล็อตในฐานข้อมูลตาม (ทุกใบที่แก้) · แล้วโหลดใบนี้ใหม่
        for (const { before, after } of changed) for (const nm of (after.mods || [])) { const om = (before.mods || []).find((x) => x && x.ver === nm.ver); if (om && nm.date && nm.date !== om.date && api.syncModDate) { try { await api.syncModDate({ plan: before, lots: releasedOf(releases, before).lots.map((L) => L.no), mod: nm, date: nm.date }); } catch { /* ไม่ขวางการบันทึกใบ */ } } }
        if (onConflict) await onConflict();
      }} /> : null}
      <div className="page-head rw-head">
        <div>
          <div className="rw-crumb"><button type="button" className="rw-back" onClick={onBack} data-testid="rw-back"><span aria-hidden="true">←</span> ปล่อยงาน (Release)</button> <span>/</span> {plan.ro}</div>
          <div className="page-title rl-title">Release {plan.ro} <Pill tone="ok">ใช้งาน</Pill>{plan.mods?.length ? <button type="button" className="rl-pillbtn" onClick={() => { setCmpOpen(new Set([plan.mods[plan.mods.length - 1].ver])); setModsOpen(true); }} title="ดูประวัติ Modify / เปรียบเทียบ"><Pill tone="mod">ตอนนี้ {plan.mods[plan.mods.length - 1].ver} ›</Pill></button> : null}</div>
          <div className="page-sub">{plan.projectCode}{plan.note ? ` · ${plan.note}` : ""} · {fmtD(plan.date)} · จัดทำโดย {plan.by} · PDF {plan.pdfs?.length || 0} ไฟล์</div>
        </div>
        <div className="rw-head-right">
          <button type="button" className="btn btn-ghost" onClick={onBack}><Icon name="arrowLeft" size={14} /> กลับ</button>
          <button type="button" className="btn btn-accent" onClick={() => { setPreset(null); setBuilder(true); }}><Icon name="plus" size={15} /> ปล่อยล็อตใหม่</button>
        </div>
      </div>

      {plan.order && (orderMiss.length || orderDiff.length) ? (
        <div className="rw-msg warn" role="status">⚠ ตามใบปะหน้า {plan.order.roRaw || plan.order.ro || plan.order.file}: {[orderMiss.length && `ยังไม่อยู่ในใบ ${orderMiss.length} เบอร์ — ${orderMiss.slice(0, 6).map((x) => `${x.code} ×${nlen(x.qty)}`).join(", ")}${orderMiss.length > 6 ? " …" : ""}`, orderDiff.length && `จำนวนไม่ตรง ${orderDiff.length} — ${orderDiff.slice(0, 4).map((x) => `${x.code} ${nlen(x.qty)}/${nlen(x.have)}`).join(", ")}`].filter(Boolean).join(" · ")}
          {onPlanChange ? orderMiss.slice(0, 6).map((x) => <Fragment key={`${x.item}|${x.code}`}> <button type="button" className="btn btn-accent btn-sm" data-testid="order-add" onClick={() => openAddFor(x)}>{`+ เพิ่ม ${x.code} ×${nlen(x.qty)}`}</button></Fragment>) : null}
          {onPlanChange ? <> <button type="button" className="btn btn-ghost btn-sm" onClick={() => setModify("add")}>+ เพิ่มรายการ (วาง PDF แบบที่มาเพิ่ม)</button></> : null}</div>
      ) : null /* ★ 2026-12-10 ผู้ใช้: แถบเขียว "ครบตามใบปะหน้า" เต็มความกว้าง "ตรงนี้รก" → ย้ายเป็นบรรทัดเล็กในกล่อง "สถานะใบนี้" (แถบเตือนตอนไม่ตรงยังอยู่ที่นี่) */}
      {libSync && !libSync.busy ? <div className={`rw-msg ${libSync.err ? "bad" : "ok"}`} role="status">{libSync.err ? "✗ " + libSync.err : "✓ " + libSync.text} <button type="button" className="rw-link" onClick={() => setLibSync(null)}>ปิด</button></div> : null}
      {pulled.length ? <div className="rw-msg ok">✓ ดึง BOM จาก Release อื่นให้อัตโนมัติ {pulled.length} เบอร์: {pulled.slice(0, 6).map((f) => `${f.code} (จาก ${f.from})`).join(", ")}{pulled.length > 6 ? " …" : ""}</div> : null}
      {gaps.panels.length || gaps.subs.length ? <div className="rw-msg warn">⚠ ยังไม่มี BOM: {[gaps.panels.length && `แผง ${gaps.panels.length} แบบ`, gaps.subs.length && `ซับ ${gaps.subs.length} เบอร์`].filter(Boolean).join(" · ")} — ปล่อยได้ก่อน พอ Release อื่นมี BOM ของเบอร์เหล่านี้ ระบบดึงมาให้เอง{plans.length > 1 ? <> <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (!pullNow()) setPulled([]); }}>ดึงตอนนี้</button></> : null}</div> : null}
      {api?.saveLibrary && onPlanChange && dwgMissing.length ? <DwgFinder api={api} projectId={plan.projectId} projectCode={plan.projectCode} userName={user?.name || ""} lib={null} missing={dwgMissing}
        onSaved={() => { setLibPdfTick((t) => t + 1); syncFromLib(); }} /> : null}
      {onPlanChange && (plan.units || []).length ? <PanelSizeFinder plan={plan} onPlanChange={onPlanChange} projectCode={plan.projectCode} /> : null}


      <div className={`rl-split ${sideHidden ? "side-off" : ""}`}>
        <div className="rl-main">
      {open && rel.lots.some((L) => L.no === open) ? <div className="card rw-card" ref={lotsRef}>
        <div className="rw-sec-head"><div><h2>ล็อต {open}</h2><p>ใบปล่อย / QR / วัสดุของล็อตนี้</p></div><button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(null)}>✕ ปิด</button></div>
        {rel.lots.length ? (
          <div className="rl-lots">
            {rel.lots.filter((L) => L.no === open).map((L) => { const bySheet = new Map(); L.rows.forEach((r) => rowSheets(r).forEach((k) => (bySheet.get(k) || bySheet.set(k, []).get(k)).push(r)));
              const mm = lotModMap(plan, L.no);
              const lotVers = [...new Set([...[...mm.values()].map((x) => x.ver), ...L.rows.map((r) => r.mod_version).filter(Boolean)])].sort();
              return (
                <div key={L.no} className={`rl-lot ${open === L.no ? "open" : ""}`}>
                  <div className="rl-lot-hw">
                  <button type="button" className="rl-lot-h" onClick={() => (onOpenLot && !L.hwOnly ? onOpenLot(L.no) : setOpen(open === L.no ? null : L.no))} aria-expanded={onOpenLot && !L.hwOnly ? undefined : open === L.no}>
                    <b className="rw-mono">{L.no}</b>
                    <span className="rw-muted">{fmtD(issueDateOf(plan, L))}</span>
                    {lotVers.length ? <Pill tone="mod">Modify {lotVers.join(", ")}</Pill> : null}
                    <span>{[L.panels && `แผง ${nf(L.panels)}`, L.subs && `ซับ ${nf(L.subs)} เบอร์`, L.parts && `พาร์ท ${nf(L.parts)} เบอร์`, L.hw && L.hw.length && `อุปกรณ์ ${nf(L.hw.length)} รายการ`].filter(Boolean).join(" · ")}{L.hwOnly ? <> <Pill tone="muted">ใบเบิก · ไม่มี QR</Pill></> : null}</span>
                    {(() => { const pg = lotProg(L); if (!pg || !pg.t) return null;
                      const tip = [["พาร์ท", "part"], ["ซับ", "sub"], ["แผง", "panel"]].filter(([, k]) => pg.g[k][1]).map(([n, k]) => `${n} ${nf(pg.g[k][0])}/${nf(pg.g[k][1])}`).join(" · ");
                      return <span className={`rl-lot-prog ${pg.pct >= 100 ? "full" : pg.d ? "" : "zero"}`} title={`ทำแล้ว (ชิ้น) · ${tip}`}><i><b style={{ width: `${pg.pct}%` }} /></i>{pg.pct >= 100 ? "เสร็จครบ" : `ทำแล้ว ${pg.pct}%`}</span>; })()}
                    <span className="rl-lot-chips">{SHEETS.filter((s) => bySheet.has(s.k)).map((s) => <Pill key={s.k} tone={s.kind === "sub" ? "sub" : s.kind === "panel" ? "panel" : "part"}>{s.kind === "sub" ? "SUB " + SUB_SHORT[s.k] : s.kind === "panel" ? "แผง" : s.label} {s.kind === "panel" ? L.panels : bySheet.get(s.k).length}</Pill>)}{L.hw && L.hw.length ? <Pill tone="muted">ACCESSORIES {L.hw.length}</Pill> : null}</span>
                    {onOpenLot && !L.hwOnly ? <span className="rl-caret" aria-hidden="true">›</span> : <span className="rl-caret" aria-hidden="true">▾</span>}
                  </button>
                  {!L.hwOnly && api.moveReleasedSheet && L.rows.some((r) => !r.mod_cancelled_at) ? <button type="button" className="btn btn-ghost btn-sm rl-lot-fix" onClick={() => setFixLot(L.no)} title={`ปล่อยผิดใบ: เลือกเบอร์ใน ${L.no} → ย้ายไปใบอื่น หรือยกเลิกการปล่อยเพื่อปล่อยใหม่`}>⇄ ย้ายใบ / ยกเลิก</button> : null}
                  </div>
                  {open === L.no && (!onOpenLot || L.hwOnly) ? (
                    <div className="rl-lot-body">
                      <div className="rl-lot-bar">
                        <div className="rl-lot-bar-txt"><b>ใบปล่อย / QR ของล็อต {L.no}</b><span>ใบปล่อย: ดูหน้ากระดาษก่อน แล้วโหลดเป็น PDF หรือ Excel{onPrintQr ? " · QR: เปิดหน้าพิมพ์ป้ายพร้อมเลือกเบอร์ของล็อตนี้ให้" : ""}</span></div>
                        <div className="rl-lot-search">
                          <Icon name="search" size={14} />
                          <input className="input" value={lotQ} onChange={(e) => setLotQ(e.target.value)} placeholder="ค้นหาเบอร์ / รายละเอียด / ที่อยู่ / INV" aria-label={`ค้นหาในล็อต ${L.no}`} />
                          {lotQ ? <button type="button" className="rl-x-sm" onClick={() => setLotQ("")} aria-label="ล้างคำค้นหา">×</button> : null}
                        </div>
                        <div className="rl-lot-bar-btns">
                          {onPrintQr ? QR_GROUPS.map((g) => { const ids = L.rows.filter((r) => g.kinds.includes(r.kind) && !r.mod_cancelled_at && r.id).map((r) => r.id); return ids.length ? (
                            <button key={g.k} type="button" className={`btn btn-ghost btn-sm rl-qrbtn ${g.k}`} onClick={() => onPrintQr(ids)} title={g.k === "panel" ? `เปิดหน้าพิมพ์ QR ของแผงในล็อต ${L.no} (${nf(L.panels)} แผง · 1 QR ต่อที่อยู่)` : `เปิดหน้าพิมพ์ QR ของ${g.th}ในล็อต ${L.no} (${ids.length} เบอร์)`}><Icon name="qr" size={14} /> QR {g.label} <small>{nf(g.k === "panel" ? L.panels || ids.length : ids.length)}</small></button>) : null; }) : null}
                          <button type="button" className="btn btn-accent btn-sm" onClick={() => setSheetPrev({ plan, need, lot: L, userName: user?.name || "" })}><Icon name="printer" size={14} /> ใบปล่อย · PDF / Excel</button>
                        </div>
                      </div>
                      {(() => { const qq = lotQ.trim().toUpperCase(); if (!qq) return null;
                        const hit = L.rows.filter((r) => rowHit(r, qq, descOf)).length;
                        return <div className={`rl-lot-found ${hit ? "" : "none"}`}>{hit ? <>เจอ <b>{nf(hit)}</b> เบอร์ในใบงาน{L.rows.length > hit ? <span className="rw-muted"> · ซ่อนที่ไม่ตรง {nf(L.rows.length - hit)} เบอร์</span> : null}</> : <>ไม่เจอ “{lotQ.trim()}” ในใบงานของล็อตนี้</>}</div>; })()}
                      <div className="rl-sc-grid">
                      {SHEETS.filter((s) => bySheet.has(s.k)).map((s) => { const all = bySheet.get(s.k); const qq = lotQ.trim().toUpperCase();
                        const rows = qq ? all.filter((r) => rowHit(r, qq, descOf)) : all; if (!rows.length) return null;
                        const others = (r) => rowSheets(r).filter((k) => k !== s.k);
                        const showOthers = s.kind === "sub" && rows.some((r) => others(r).length);
                        const pcs = s.kind === "panel" ? rows.reduce((t, r) => t + (Number(r.qty) || 0), 0) : rows.reduce((t, r) => t + (Number(r.qty) || 0), 0);
                        return (
                        <section key={s.k} className={`rl-sc ${s.kind}`}>
                          <header className="rl-sc-h">
                            <div className="rl-sc-t"><b>{s.label}</b><span>{s.th}</span></div>
                            <div className="rl-sc-n">{qq ? <><b>{nf(rows.length)}</b><small>/{nf(all.length)}</small> {s.kind === "panel" ? "แบบ" : "เบอร์"}</> : s.kind === "panel" ? <><b>{nf(pcs)}</b> แผง<small> · {nf(rows.length)} แบบ</small></> : <><b>{nf(rows.length)}</b> เบอร์<small> · {nf(pcs)} ชิ้น</small></>}</div>
                          </header>
                          <div className="rl-sc-tw"><table className="rl-sc-table">
                            <thead><tr>
                              <th>{s.kind === "panel" ? "แผง (Unit)" : "เบอร์ (Code)"}</th>
                              {s.kind === "panel" ? <th>ที่อยู่</th> : <th>รายละเอียด</th>}
                              {showOthers ? <th>อยู่ในใบอื่นด้วย</th> : null}
                              <th className="r">จำนวน</th>
                              {prod ? <th className="r" title="ชิ้นที่ทำแล้ว / ชิ้นที่ปล่อย">ทำแล้ว</th> : null}
                            </tr></thead>
                            <tbody>{rows.map((r) => { const m = mm.get(NC(r.code)); const cancel = !!(r.mod_cancelled_at || m?.cancel);
                              const addrs = s.kind === "panel" ? addrsFromNote(r.note) : [];
                              return (
                              <tr key={r.code} className={cancel ? "rl-cancelrow" : ""}>
                                <td className="rl-sc-code">{qq && !cancel ? <Hl t={r.code} q={qq} /> : <Code code={r.code} cancel={cancel} />}</td>
                                {s.kind === "panel"
                                  ? <td>{addrs.length ? <div className="rl-sc-addr">{addrs.map((x) => <span key={x} className={/^MOCK-/.test(x) ? "mock" : ""}>{/^MOCK-/.test(x) ? <i>Mockup</i> : null}<Hl t={x} q={qq} /></span>)}</div> : <span className="rw-muted">—</span>}</td>
                                  : <td className="rl-sc-desc" title={descOf(r.code)}>{descOf(r.code) ? <Hl t={descOf(r.code)} q={qq} /> : <span className="rw-muted">—</span>}</td>}
                                {showOthers ? <td>{others(r).map((k) => <Pill key={k} tone="sub">SUB {SUB_SHORT[k] || k}</Pill>)}</td> : null}
                                <td className="r rl-sc-q">{m || cancel ? <ModQty orig={m ? m.orig : r.qty} cur={r.qty} ver={m?.ver || r.mod_version} cancel={cancel} /> : <>{r.mod_version ? <><Pill tone="mod">{r.mod_version}</Pill> </> : null}{nf(r.qty)}</>}</td>
                                {prod ? (() => { const d = doneRow(r); const q = Number(r.qty) || 0; return <td className={`r rl-sc-done ${cancel ? "" : d >= q && q ? "full" : d ? "part" : "zero"}`}>{cancel ? "" : d >= q && q ? <>✓ {nf(d)}</> : <>{nf(d)}<small>/{nf(q)}</small></>}</td>; })() : null}
                              </tr>); })}</tbody>
                          </table></div>
                        </section>); })}
                      </div>
                      <LotMats plan={plan} need={need} lot={L} sheetsOf={rowSheets} q={lotQ.trim().toUpperCase()} onPlanChange={onPlanChange} />
                    </div>) : null}
                </div>); })}
          </div>
        ) : (
          <div className="rw-empty"><Icon name="box" size={26} /><b>ยังไม่ได้ปล่อยล็อต</b><span>กด "ปล่อยล็อตใหม่" แล้วเลือกพาร์ท / ซับ / แผงที่จะปล่อยรอบนี้ และใบงานที่ส่งไป</span><button type="button" className="btn btn-accent btn-sm" onClick={() => setBuilder(true)}><Icon name="plus" size={14} /> ปล่อยล็อตใหม่</button></div>
        )}
      </div> : null}
      <TotalsSection plan={plan} need={need} rel={rel} doneOf={doneOf} leftOf={leftOf} onPlanChange={onPlanChange} onRelease={(pick, done) => { setPreset({ ...pick, done }); setBuilder(true); }} onMoveReleased={api.moveReleasedSheet && onPlanChange ? moveReleased : null} onTab={setTab} madeOf={madeOf} onRowProgress={rowProgress} onInlineModify={api.modifyRelease ? (init) => { setInlineInit(init); setModify(true); } : null} />
        </div>
      {sideHidden ? (
      <aside className="rl-side rl-side-mini">
        <button type="button" className="rl-side-open" onClick={showSide} title="แสดงแถบสถานะ / ล็อต / Modify">‹<span>สถานะ · ล็อต · Modify</span></button>
        <div className="rl-side-mini-n" title="พาร์ทปล่อยครบ"><b>{nf(partDone)}</b><small>/{nf(liveParts.length)}</small></div>
        <div className="rl-side-mini-n" title="ล็อต"><b>{rel.lots.length}</b><small>ล็อต</small></div>
      </aside>
      ) : (
      <aside className="rl-side">
        <button type="button" className="rl-side-hidebtn" onClick={hideSide} title={tab === "bom" ? "พับแถบนี้ (แท็บ BOM พับให้เองทุกครั้ง)" : "พับแถบนี้ทุกแท็บ — ให้ตารางกว้างเต็มจอ (กด ‹ ที่ขอบขวาเพื่อเปิด)"}>พับแถบนี้ ›</button>
        <div className="rl-sbox">
          <div className="rl-sbox-h"><b>สถานะใบนี้</b></div>
          {plan.order && !orderMiss.length && !orderDiff.length ? <div className="rl-sok small" role="status">✓ ครบตามใบปะหน้า {plan.order.roRaw || plan.order.ro || plan.order.file} — {plan.order.items.length} รายการ</div> : null}
          {[["แผง", addrDone, nUnits, "ที่อยู่ปล่อยแล้ว"], ["ซับ", subDone, liveSubs.length, "เบอร์ปล่อยครบ"], ["พาร์ท", partDone, liveParts.length, "เบอร์ปล่อยครบ"]].filter(([, , b]) => b > 0).map(([l, a, b, s2]) => (
            <div key={l} className="rl-sstat"><div className="rl-sstat-top"><span>{l} <small className="rw-muted">{s2}</small></span><b>{nf(a)} / {nf(b)}</b></div><div className="rl-bar"><i style={{ width: `${pct(a, b)}%` }} /></div></div>))}
          {nMarkUnits ? <div className="rw-muted small" data-testid="marking-units" title="แบบเป็น MARKING DRAWING — ไม่ต้องปล่อยแผง (ไม่นับในยอดเหลือ) · ซับ / พาร์ทในแบบยังปล่อยตามปกติ">แผง MARKING {nf(nMarkUnits)} ที่ — ไม่ต้องปล่อย</div> : null}
          {madeBy && madeBy.t ? <div className="rl-sstat rl-sstat-made"><div className="rl-sstat-top"><span>ผลิตแล้ว <small className="rw-muted">ชิ้น · จากที่ปล่อย</small></span><b>{nf(madeBy.d)} / {nf(madeBy.t)}</b></div><div className="rl-bar"><i style={{ width: `${pct(madeBy.d, madeBy.t)}%` }} /></div><small className="rw-muted">{pct(madeBy.d, madeBy.t)}%</small></div> : null}
          {rel.lots.length ? <button type="button" className="rl-progbtn" onClick={() => setProgOpen(true)}>ดูความคืบหน้าทีละรายการ ›</button> : null}
          {suspects.length ? (
            <div className="rl-snote warn">
              <b>ความยาวน่าสงสัย {nf(suspects.length)} เบอร์</b> — เป็นเลขจำนวนเต็มน้อย ๆ อาจเป็น "จำนวนฟุต" ที่อ่านผิดจากแบบ (เช่น 3'-5 1/2" → 3)
              <div className="rl-snote-act"><button type="button" className="rw-link" onClick={() => setSuspOpen((v) => !v)}>{suspOpen ? "ซ่อนรายการ" : "ดูรายการ"}</button><button type="button" className="rw-link" onClick={() => setModify(true)} title="เปิด Modify แล้ววางไฟล์แบบของเบอร์เหล่านี้ — แอปจะเทียบและแก้ความยาวตามแบบ">วางแบบเพื่อแก้ ›</button></div>
              {suspOpen ? <div className="rl-snote-list">{suspects.map((x) => <span key={x.code} className="rw-mono">{x.code} = {nlen(x.l)}{api.confirmLens ? <> <button type="button" className="rw-link" disabled={lenBusy === x.code} onClick={() => okLen(x)} title={`เทียบกับแบบแล้ว ความยาว ${x.l} มม. ถูกต้อง — ไม่ต้องเตือนเบอร์นี้อีก (ถ้าความยาวเปลี่ยนภายหลังจะเตือนใหม่)`}>{lenBusy === x.code ? "…" : "✓ ถูกแล้ว"}</button></> : null}</span>)}</div> : null}
            </div>) : null}
          {stale.length && api.syncReleasedRows ? (
            <div className="rl-snote warn">
              {/* ★ 2026-12-03 ผู้ใช้: "ทำให้สั้นๆ" */}
              <b>ปล่อยแล้ว {nf(stale.length)} แถว ไม่ตรงใบหลัก</b> — {[["ความยาว", stale.filter((x) => x.len).length], ["วัสดุ", stale.filter((x) => x.mat).length], ["น้ำหนัก", stale.filter((x) => x.w).length]].filter(([, n]) => n).map(([l, n]) => `${l} ${nf(n)}`).join(" · ")}
              <div className="rl-snote-act"><button type="button" className="rw-link" disabled={!!syncBusy} onClick={syncReleased} title="อัปเดตความยาว · วัสดุ · น้ำหนัก ของแถวที่ปล่อยแล้วให้ตรงใบหลัก">{syncBusy || "อัปเดต ›"}</button></div>
            </div>) : null}
          {noWpm.length ? (
            <div className="rl-snote warn" data-testid="no-wpm">
              <b>ไม่มี Weight/M {nf(noWpm.length)} รหัส</b> — <span className="rw-mono">{noWpm.slice(0, 6).join(", ")}{noWpm.length > 6 ? " …" : ""}</span>
              <div className="rw-muted small" title="น้ำหนัก/ชิ้นของวัตถุดิบเหล่านี้เป็น 0 จนกว่าจะกรอก Weight/M · กรอกแล้วกลับมากด อัปเดต">กรอกที่ “บันทึก Material”</div>
            </div>) : null}
          {(() => { const left = (nUnits - addrDone) + (liveSubs.length - subDone) + (liveParts.length - partDone); const tot = nUnits + liveSubs.length + liveParts.length;
            return !tot ? <div className="rw-muted small">ยังไม่มีของในใบ</div> : left > 0 ? <div className="rl-snote warn">ยังไม่ปล่อย {[nUnits - addrDone > 0 && `แผง ${nf(nUnits - addrDone)} ที่`, liveSubs.length - subDone > 0 && `ซับ ${nf(liveSubs.length - subDone)} เบอร์`, liveParts.length - partDone > 0 && `พาร์ท ${nf(liveParts.length - partDone)} เบอร์`].filter(Boolean).join(" · ")} <button type="button" className="rw-link" onClick={() => { setPreset(null); setBuilder(true); }}>ปล่อยต่อ →</button></div> : <div className="rl-snote ok">ปล่อยครบแล้ว</div>; })()}
        </div>

        <div className="rl-sbox" ref={lotsRef}>
          <div className="rl-sbox-h"><b>ล็อตที่ปล่อย</b><span className="rw-muted small">{rel.lots.length} ล็อต</span></div>
          {rel.lots.length ? [...rel.lots].reverse().slice(0, lotsAll ? undefined : 5).map((L) => { const pg = lotProg(L); return (
            <div key={L.no} className={`rl-slot click ${open === L.no ? "on" : ""}`} title={`เปิด ${L.no}`}
              onClick={(e) => { if (e.target.closest("button, a, input, select")) return; if (onOpenLot && !L.hwOnly) onOpenLot(L.no); else setOpen(open === L.no ? null : L.no); }}>
              <div className="rl-slot-top"><b className="rw-mono">{L.no}</b>{(() => { const lm = L.hwOnly ? "" : lotLastMod(plan, L); return lm ? <button type="button" className={`rl-slot-m rw-mono ${mToneClass(lm)}`} data-testid="rl-slot-m" onClick={() => setSheetPrev({ plan, need, lot: L, userName: user?.name || "", view: lm })} title={`พิมพ์ใบ ${lm} ของล็อตนี้ (ใบงานที่ ${lm} แก้ เอาไปแทนใบเดิม)`}>{lm}</button> : null; })()}<span className="rw-muted small">{fmtD(issueDateOf(plan, L))}</span></div>
              <div className="rw-muted small">{[L.panels && `แผง ${nf(L.panels)}`, L.subs && `ซับ ${nf(L.subs)} เบอร์`, L.parts && `พาร์ท ${nf(L.parts)} เบอร์`, L.hw && L.hw.length && `อุปกรณ์ ${nf(L.hw.length)}`].filter(Boolean).join(" · ")}{pg && pg.t ? ` · ทำแล้ว ${pg.pct}%` : ""}</div>
              {/* ★ 2026-12-01 ผู้ใช้: "ใบปล่อยต้องกดพิมพ์ถึงจะรู้ว่ามีอะไรบ้าง" → บอกใบงานของล็อตตรงนี้เลย (กี่เบอร์ต่อใบ) */}
              {(() => { const m = new Map(); L.rows.filter((r) => !r.mod_cancelled_at).forEach((r) => rowSheets(r).forEach((k) => m.set(k, (m.get(k) || 0) + 1))); const xs = SHEETS.filter((s) => m.has(s.k));
                return xs.length ? <div className="rl-slot-sheets" title="ใบงานในล็อตนี้ (จำนวนเบอร์ต่อใบ) — กด เปิด เพื่อดูรายการของแต่ละใบ">{xs.map((s) => <Pill key={s.k} tone={s.kind === "sub" ? "sub" : s.kind === "panel" ? "panel" : "part"}>{s.kind === "sub" ? "SUB " + SUB_SHORT[s.k] : s.kind === "panel" ? "แผง" : s.label} {s.kind === "panel" ? L.panels : m.get(s.k)}</Pill>)}</div> : null; })()}
              <div className="rl-slot-btns">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => (onOpenLot && !L.hwOnly ? onOpenLot(L.no) : setOpen(open === L.no ? null : L.no))}>เปิด</button>
                {/* ★ 2026-12-03 ผู้ใช้: "ลองปล่อยแล้ว มันไม่ขึ้นปุ่มต่างๆ" (ล็อตที่มีแต่อุปกรณ์) → พิมพ์ใบเบิก ACCESSORIES ได้ · ยกเลิกล็อตอุปกรณ์ได้ */}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSheetPrev({ plan, need, lot: L, userName: user?.name || "" })}>{L.hwOnly ? "พิมพ์ใบเบิก" : "พิมพ์ใบ"}</button>
                {L.hwOnly && onPlanChange ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => cancelHwLot(L)} title="ยกเลิกการเบิกอุปกรณ์ของล็อตนี้ (ไม่มี QR) — ยอดอุปกรณ์กลับไปเป็นยังไม่เบิก">ยกเลิก</button> : null}
                {onPrintQr && !L.hwOnly ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPrintQr(L.rows.filter((r) => !r.mod_cancelled_at && r.id).map((r) => r.id))}>QR</button> : null}
                {!L.hwOnly && api.moveReleasedSheet && L.rows.some((r) => !r.mod_cancelled_at) ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFixLot(L.no)} title="ปล่อยผิดใบ: ย้ายไปใบอื่น หรือยกเลิกการปล่อยเพื่อปล่อยใหม่">⇄ ย้ายใบ / ยกเลิก</button> : null}
              </div>
            </div>); }) : <div className="rw-muted small">ยังไม่ได้ปล่อย — กด "ปล่อยล็อตใหม่"</div>}
          {rel.lots.length > 5 ? <button type="button" className="rw-link small" onClick={() => setLotsAll((v) => !v)}>{lotsAll ? "ย่อ" : `ดูทั้งหมด ${rel.lots.length} ล็อต`}</button> : null}
        </div>

        <div className="rl-sbox">
          <div className="rl-sbox-h"><b>Modify</b><button type="button" className="btn btn-ghost btn-sm rl-modbtn" onClick={() => setModify(true)} title="แก้จำนวน / ยกเลิกเบอร์ / ยกเลิกที่อยู่ / เพิ่มเบอร์ / เปลี่ยนวัสดุ — มีเลข M">✎ Modify ใหม่</button></div>
          {plan.mods?.length ? (() => { const m = plan.mods[plan.mods.length - 1]; return (
            <div className="rl-smod click" role="button" tabIndex={0} title="ดูก่อน / หลัง · แก้ได้"
              onClick={() => { setCmpOpen(new Set([m.ver])); setModsOpen(true); }}
              onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setCmpOpen(new Set([m.ver])); setModsOpen(true); } }}>
              <div><button type="button" className="rl-smod-v rl-mlink" onClick={(e) => { e.stopPropagation(); setCmpOpen(new Set([m.ver])); setModsOpen(true); }} title="ดูก่อน / หลัง · แก้ได้">{m.ver} ›</button> <span className="rw-muted small">· {fmtD(m.date)} · {m.by}</span></div>
              {m.reason ? <div className="rw-muted small">{m.reason}</div> : null}
              <ul className="rl-smod-list">{m.items.filter((it) => !it.derived).slice(0, 4).map((it, i) => <li key={i}><span className="rw-mono">{it.code}</span> {it.type === "add" ? `+${nf(it.after)}` : it.type === "cancel" ? "ยกเลิก" : it.type === "addr" ? "ยกเลิกที่อยู่" : it.type === "mat" ? `วัสดุ → ${it.after}` : it.type === "len" ? `ยาว → ${it.after}` : it.type === "fin" ? `สี ${it.before || "—"} → ${it.after || "—"}` : it.type === "qty" ? `${nf(it.before)} → ${nf(it.after)}` : `${Number.isFinite(Number(it.before)) && it.before !== "" && it.before != null ? nf(it.before) : it.before || "—"} → ${Number.isFinite(Number(it.after)) && it.after !== "" && it.after != null ? nf(it.after) : it.after || "—"}`}</li>)}{m.items.filter((it) => !it.derived).length > 4 ? <li className="rw-muted">… อีก {m.items.filter((it) => !it.derived).length - 4} รายการ</li> : null}</ul>
              {plan.mods.length + (plan.bomFix?.length || 0) > 1 ? <button type="button" className="rw-link small" onClick={(e) => { e.stopPropagation(); setCmpOpen(new Set()); setModsOpen(true); }} title="Modify + อัปเดต (ไม่นับ M)">ประวัติทั้งหมด {plan.mods.length + (plan.bomFix?.length || 0)} ครั้ง</button> : null}
            </div>); })() : <div className="rw-muted small">ยังไม่เคย Modify</div>}
          {!plan.mods?.length && plan.bomFix?.length ? <button type="button" className="rw-link small" data-testid="rl-upd-link" onClick={() => { setCmpOpen(new Set()); setModsOpen(true); }}>ประวัติทั้งหมด {plan.bomFix.length} ครั้ง</button> : null}
          <button type="button" className="rl-sadd" onClick={() => setModify("add")} title="เพิ่มเบอร์ / Site Item / อุปกรณ์ ที่ยังไม่มีในใบ — ไม่นับเป็น Modify">+ เพิ่มรายการ (ไม่นับ Modify)</button>
          {plan.projectId ? <DwgPutButton plan={plan} onPlanChange={onPlanChange} /> : null}
        </div>

        <div className="rl-sother">
          อื่นๆ:{" "}
          {api?.loadBomLibrary && onPlanChange ? <button type="button" className="rw-link" onClick={syncFromLib} disabled={!!libSync?.busy} title="ดึงข้อมูลล่าสุดจาก “ซับ / พาร์ท ของโปรเจค” มาเติม — ไม่เปลี่ยนจำนวนที่ปล่อยแล้ว">{libSync?.busy ? "กำลังอ่านคลัง…" : "อัปเดต BOM จากคลัง"}</button> : null}
          {onDelete ? <> · <button type="button" className="rw-link rl-danger" onClick={() => onDelete(rel.lots.length ? rel.lots : [])} title={rel.lots.length ? "ลบเฉพาะใบหลัก — ล็อตที่ปล่อยแล้ว (QR) ไม่ถูกลบ" : "ใบนี้ยังไม่มีล็อต — ลบแล้วใช้เลขนี้ลงใหม่ได้"}>{rel.lots.length ? "ลบใบหลัก" : "ลบใบนี้"}</button></> : null}
        </div>
      </aside>
      )}
      </div>
      {rowMsg ? <div className="rl-rowmsg" role="status">{rowMsg}</div> : null}
      {progOpen ? <ProgressPop plan={plan} need={need} rel={rel} prod={prod} rowSheets={rowSheets} initQ={typeof progOpen === "string" ? progOpen : ""} renderPart={renderPart} onClose={() => setProgOpen(false)} onOpenLot={onOpenLot} /> : null}
      {progOther ? <ProgressPop plan={{ ...plan, ro: progOther.ros.join(", ") }} need={need} rel={progOther.rel} prod={progOther.prod} rowSheets={rowSheets} initQ={progOther.code} renderPart={renderPart} onClose={() => setProgOther(null)} onOpenLot={onOpenLot} /> : null}
      {modsOpen && (plan.mods?.length || plan.bomFix?.length) ? (<>
        <div className="rl-back" onClick={() => setModsOpen(false)} />
        <aside className="rl-drawer rl-modsdr" role="dialog" aria-modal="true" aria-label="ประวัติ Modify">
        <div className="rl-dr-head"><div className="rl-dr-title"><h2>ประวัติ Modify · {plan.ro}</h2><span className="rw-muted small">แถวที่มีสี = เบอร์ที่ Modify แก้ · ค่าเดิมขีดฆ่า → ค่าใหม่</span></div>{plan.mods?.length ? <><button type="button" className="btn btn-ghost btn-sm" data-testid="rl-mod-orig" onClick={() => { const x = origLotOf(plan); if (!x) return; setModsOpen(false); setSheetPrev({ plan: x.plan, need: x.need, lot: x.lot, hwOverride: x.hwOverride, userName: user?.name || "" }); }} title="ใบปล่อยทั้งใบตอนปล่อยครั้งแรก — ก่อนทุก Modify (จำนวน / Rev / สี / BOM ลูก ตามเดิม) · PDF / Excel"><Icon name="printer" size={14} /> ใบปล่อย M-000 (ต้นฉบับ)</button><button type="button" className="btn btn-primary btn-sm" data-testid="rl-mod-latest" onClick={() => { const x = latestLotOf(plan); if (!x) return; setModsOpen(false); setSheetPrev({ plan, need: x.need, lot: x.lot, hwOverride: x.hwOverride, userName: user?.name || "" }); }} title="ใบปล่อยทั้งใบ ณ Rev ล่าสุด — ทุกเบอร์ + จำนวนล่าสุด + REV แบบ · หมายเหตุแดง = แก้ใน M ไหน (แก้แบบ / แก้จำนวน / เพิ่ม) · ยกเลิก = แถวแดงขีดฆ่า · PDF / Excel"><Icon name="printer" size={14} /> ใบ Rev ล่าสุด</button></> : null}<button type="button" className="rl-x" onClick={() => setModsOpen(false)} aria-label="ปิด">×</button></div>
        <div className="rl-modsdr-body">
          <div className="rw-sec-head"><div><p>จำนวนเดิมขีดฆ่า → จำนวนใหม่ · เบอร์/ที่อยู่ที่ยกเลิกเป็น<b className="rl-cx">สีแดง</b> · ของที่ปล่อยแล้วแก้ในล็อตด้วย (QR ที่ยกเลิกเก็บเป็นหลักฐาน)</p></div></div>
          <div className="rl-mods">
            {/* ★ 2026-12-08 ผู้ใช้: "เรียงแก้ล่าสุดอยู่บน" — อัปเดต (ไม่นับ M) กับ Modify อยู่ในรายการเดียว เรียงตามเวลา ใหม่สุดบน */}
            {[...(plan.mods || []).map((m) => ({ m, t: Date.parse(m.at || m.date || "") || 0 })), ...(plan.bomFix || []).map((u, i) => ({ u, i, t: Date.parse(u.at || "") || 0 }))].sort((a, b) => b.t - a.t).map((e) => { if (e.u) { const u = e.u, i = e.i; return (
                <div key={"u" + i} className="rl-mod rl-upd" data-testid="rl-upd-hist">
                  <div className="rl-mod-h"><Pill tone="info">อัปเดต</Pill> <b>{fmtD(String(u.at || "").slice(0, 10))}</b>{u.by ? <span className="rw-muted"> · {u.by}</span> : null}</div>
                  {u.note ? <div className="rl-mod-reason">{u.note}</div> : null}
                  {(() => { const owners = [...new Set((u.items || []).map((it) => it.owner).filter(Boolean))]; return owners.length ? <div className="rl-upd-dwg">{owners.map((o) => { const ref = (u.dwg || []).find((x) => NC(x.code) === NC(o)) || {}; return <span key={o}>ดูแบบ <b className="rw-mono">{o}</b>: <button type="button" className="rw-link" data-testid="rl-upd-old" onClick={() => openDrawingAt(plan.projectId, o, u.at, "before", ref.before)} title={ref.before?.file || "แบบที่ใบใช้ก่อนอัปเดตนี้"}>แบบเดิม</button> · <button type="button" className="rw-link" onClick={() => openDrawingAt(plan.projectId, o, u.at, "after", ref.after)} title={ref.after?.file || "แบบที่ใช้อัปเดต"}>แบบใหม่</button></span>; })}</div> : null; })()}
                  <ul className="rl-smod-list">{(u.items || []).map((it, j) => <li key={j}><span className="rw-mono">{it.code}</span>{it.owner ? <span className="rw-muted"> ใน{it.scope === "panel" ? "แผง" : it.scope === "sub" ? "ซับ" : ""} {it.owner}</span> : null} {it.what === "add" || it.what === "nw" ? `+${it.to}/ชุด` : it.what === "cancel" ? "เอาออก" : it.what === "replace" || it.what === "code" ? `${it.from} → ${it.to}` : `${it.from ?? "—"} → ${it.to ?? "—"}`}</li>)}</ul>
                </div>
            ); } const m = e.m; return (
              <div key={m.ver} className="rl-mod">
                <div className="rl-mod-h"><button type="button" className={`rl-mlink big ${mToneClass(m.ver)} ${cmpOpen.has(m.ver) ? "on" : ""}`} onClick={() => setCmpOpen((o) => { const n = new Set(o); if (n.has(m.ver)) n.delete(m.ver); else n.add(m.ver); return n; })} aria-expanded={cmpOpen.has(m.ver)} title="กดเพื่อดู / ซ่อน ตารางก่อน → หลัง">{m.ver} {cmpOpen.has(m.ver) ? "▾" : "▸"}</button> <b>{fmtD(m.date)}</b>{m.at && String(m.at).slice(0, 10) !== String(m.date || "").slice(0, 10) ? <span className="rw-muted small" title="วันที่ของ M ตามเอกสาร / วันที่บันทึกในระบบ (เรียงตามวันบันทึก)"> (บันทึก {fmtD(String(m.at).slice(0, 10))})</span> : null} <span className="rw-muted">· {m.by} · {(m.bomEdits || []).length ? `แก้ BOM ${m.bomEdits.length} จุด · ` : ""}{m.items.length} รายการ{m.edited?.length ? ` · แก้ไขแล้ว ${m.edited.length} ครั้ง (ล่าสุด ${m.edited[m.edited.length - 1].by})` : ""}</span>{modEdit !== m.ver ? <button type="button" className="btn btn-ghost btn-sm rl-mod-editbtn" data-testid="rl-mod-sheet" onClick={() => { const x = modFullOf(plan, m.ver); if (!x) return; setModsOpen(false); setSheetPrev({ plan: x.plan, need: x.need, lot: x.lot, hwOverride: x.hwOverride, userName: user?.name || "" }); }} title={`ใบแทนใบเดิม — เฉพาะใบที่ ${m.ver} แก้ (ตัด / ซับ / อุปกรณ์ …) ทั้งใบหลัง ${m.ver} · REV ใบละครั้งที่ออกใหม่ · ใบเบิกวัสดุ = เฉพาะของที่ทำเพิ่ม · หัวใบ ${String(plan.ro || "").replace(/\s*\(.*\)$/, "")} (${m.ver}) · PDF / Excel`}><Icon name="printer" size={14} /> ใบปล่อย {m.ver}</button> : null}{modEdit !== m.ver && modPlans(m.ver).length > 1 ? <button type="button" className="btn btn-ghost btn-sm rl-mod-editbtn" data-testid="rl-mod-sheet-all" onClick={() => openModAll(m.ver)} title={`พิมพ์ใบปล่อย ${m.ver} ของทุกใบที่ ${m.ver} แก้ในครั้งเดียว: ${modPlans(m.ver).map((p) => String(p.ro || "").replace(/\s*\(.*\)$/, "")).join(", ")} · PDF / Excel`}><Icon name="printer" size={14} /> {m.ver} ทุกใบ ({modPlans(m.ver).length})</button> : null}{onPlanChange && modEdit !== m.ver ? <button type="button" className="btn btn-ghost btn-sm rl-mod-editbtn" onClick={() => setModEdit(m.ver)}>✎ แก้ {m.ver}</button> : null}</div>
                {m.reason && modEdit !== m.ver ? <div className="rl-mod-reason">เหตุผล: {m.reason}</div> : null}
                {m.files?.length && modEdit !== m.ver ? <div className="rl-mod-reason" data-testid="rl-mod-files">ไฟล์ที่ใช้: {m.files.map((f, i) => <span key={i}>{i ? " · " : ""}<b className="rw-mono">{f.name}</b>{(f.dwg || []).length ? ` (${f.dwg.map((d) => [d.code, d.rev && `Rev ${d.rev}`, d.plot && `พิมพ์ ${d.plot}`].filter(Boolean).join(" ")).join(", ")})` : ""}{f.fileDate ? ` · ไฟล์ลงวันที่ ${fmtD(f.fileDate)}` : ""}</span>)}</div> : null}
                {modEdit === m.ver ? <ModEditor m={m} need={need} doneOf={doneOf} onCancel={() => setModEdit(null)} onSave={async (nm) => {
                  const nmods = plan.mods.map((x) => (x.ver === m.ver ? nm : x));
                  const ok = await askConfirm({ title: `บันทึกการแก้ ${m.ver}?`, message: `ยอดต้องใช้ / ของที่เพิ่ม / วัสดุ / ความยาว ในใบจะคำนวณใหม่ตาม ${m.ver} ที่แก้\nล็อตที่ปล่อยแล้วไม่เปลี่ยน · ประวัติการแก้เก็บไว้ใน ${m.ver}`, tone: "warn", confirmText: "บันทึกการแก้", cancelText: "กลับ" });
                  if (!ok) return;
                  onPlanChange(replayMods(plan, nmods)); setModEdit(null); setCmpOpen((o) => new Set([...o, m.ver]));
                  // วันที่ของ M เปลี่ยน → ประวัติ Modify ของล็อตในฐานข้อมูลตามด้วย (เดิมค้างเป็นวันที่เก่า)
                  if (api.syncModDate && nm.date && nm.date !== m.date) api.syncModDate({ plan, lots: rel.lots.map((L) => L.no), mod: nm, date: nm.date }).then((r) => { if (r && r.failed.length) { try { window.dispatchEvent(new CustomEvent("mls-toast", { detail: { text: `วันที่ของ ${m.ver} ในประวัติล็อตอัปเดตไม่ครบ: ${r.failed.slice(0, 3).join(" · ")}`, tone: "error" } })); } catch { /* ignore */ } } }).catch(() => {});
                }} /> : null}
                {cmpOpen.has(m.ver) && modEdit !== m.ver ? <ModCompare m={m} need={needAsOf(m.ver)} last={plan.mods[plan.mods.length - 1].ver === m.ver} /> : null}
                <ul className="rl-mod-items" hidden={cmpOpen.has(m.ver) || modEdit === m.ver}>
                  {(m.bomEdits || []).map((e, i) => (
                    <li key={"b" + i}>
                      <span className="rw-muted">{e.scope === "panel" ? "แผง" : "ซับ"}</span> <span className="rw-mono"><b>{e.owner}</b></span> › <span className="rw-mono"><Code code={e.code} cancel={e.type === "cancel" || e.type === "replace"} /></span>{" "}
                      {e.type === "qty" ? <>จำนวน/ชุด <s className="rl-old">{nf(e.before, e.before % 1 ? 2 : 0)}</s> → <b className="rl-new">{nf(e.qty, e.qty % 1 ? 2 : 0)}</b></>
                        : e.type === "cancel" ? <>ยกเลิกลูก (เดิม <span className="rl-cxq">{nf(e.before)}</span>)</>
                        : e.type === "replace" ? <>แก้เบอร์ → <b className="rw-mono">{e.newCode}</b> ({nf(e.qty)}/ชุด)</>
                        : <>เพิ่มลูก {nf(e.qty, e.qty % 1 ? 2 : 0)}/ชุด</>}
                    </li>))}
                  {m.items.map((it, i) => (
                    <li key={i}>
                      <span className="rw-mono"><Code code={it.code} cancel={it.type === "cancel" || it.type === "addr"} /></span>{" "}
                      {it.type === "qty" ? <>ต้องใช้ <s className="rl-old">{nf(it.before)}</s> → <b className="rl-new">{nf(it.after)}</b></>
                        : it.type === "cancel" ? <>ยกเลิกเบอร์ (เดิม <span className="rl-cxq">{nf(it.before)}</span>)</>
                        : it.type === "addr" ? <>ยกเลิกที่อยู่ (แผง {it.unit || ""})</>
                        : it.type === "len" ? <>ความยาว <span className="rw-mono"><s className="rl-old">{String(it.before ?? "—")}</s> → <b className="rl-new">{String(it.after)}</b></span>{it.file ? <span className="rw-muted"> · แบบ {it.file}</span> : null}</>
                        : it.type === "mat" ? <>เปลี่ยนวัสดุ <span className="rw-mono"><s className="rl-old">{it.before || "—"}</s> → <b className="rl-new">{it.after}</b></span>{it.file ? <span className="rw-muted"> · แบบ {it.file}</span> : null}</>
                        : <>เพิ่มใหม่ {it.kind === "hw" ? nlen(it.after) : nf(it.after)} {it.kind === "sub" ? "SET" : it.kind === "hw" ? (it.u || "pcs.") + " · อุปกรณ์ ไม่มี QR" : "ชิ้น"}{it.src ? <span className="rw-muted"> · จากแบบ {it.src}</span> : null}</>}
                      {(it.lots || []).map((l) => <span key={l.lot} className="rl-mod-lot"> · {l.lot}: {l.cancel ? <><span className="rl-cxq">{nf(l.before)}</span> ยกเลิก</> : <><s className="rl-old">{nf(l.before)}</s> → <b>{nf(l.after)}</b></>}</span>)}
                    </li>))}
                </ul>
              </div>); })}
          </div>
        </div>
        </aside>
      </>) : null}



      {modify ? (
        <WindowGuard name="หน้าต่าง Modify" onClose={() => { setModify(false); setInboxFiles(null); setInboxOnly(null); setInlineInit(null); }}>
        <ModifyDrawer plan={plan} need={need} rel={rel} api={api} user={user} onClose={() => { setModify(false); setInboxFiles(null); setInboxOnly(null); setInlineInit(null); }} addOnly={modify === "add"} initialFiles={inboxFiles} only={inboxOnly} plans={plans} init={modify === "add" ? addInit : modify === true ? inlineInit : null} onConflict={onConflict}
          onSaved={async (np, mod, syncNote = "") => { const ii = inlineInit; setModify(false); setInlineInit(null); if (onModified) await onModified(np, mod);
            // ★ 2026-12-10 ทดสอบจริง M-005: ติ๊ก "เปลี่ยนล็อตที่ปล่อยแล้วด้วย" → DB อัปเดตแล้ว แต่หน้าจอยังขึ้น "ปล่อยแล้ว 4 แถว ไม่ตรงใบหลัก" (แถวที่ปล่อยไม่ถูกโหลดใหม่) → โหลดใหม่ + บอกผล
            if (syncNote && onSheetMoved) await onSheetMoved({ msg: `บันทึก ${mod?.ver || ""} แล้ว · ${syncNote}` });
            // ★ 2026-12-01 เพิ่มจำนวนจากหน้าล็อต / ใบปล่อย → เปิดปล่อยเพิ่มเข้าล็อตเดิมให้เลย (ยอดที่เพิ่ม = ที่รอปล่อย)
            if (ii && ii.fromLot && ii.inc && ii.inc.length) { setPreset({ parts: ii.inc.filter((x) => x.kind === "part").map((x) => x.code), subs: ii.inc.filter((x) => x.kind === "sub").map((x) => x.code), addrs: [], lotNo: ii.fromLot }); setBuilder(true); } }}
          onAdded={(np, n) => { setModify(false); if (onPlanChange) onPlanChange(np); }} />
        </WindowGuard>
      ) : null}

      {builder ? (
        <WindowGuard name="หน้าต่างปล่อยล็อต" onClose={() => setBuilder(false)}>
        <LotBuilder plan={plan} need={need} rel={rel} doneOf={doneOf} leftOf={leftOf} api={api} user={user}
          onPlanChange={onPlanChange} preset={preset} onClose={() => setBuilder(false)}
          onSaved={async (r) => { setBuilder(false); if (preset?.done) preset.done(); setPreset(null); setOpen(r.lotNo); if (onReleased) await onReleased(r); }} />
        </WindowGuard>
      ) : null}
    </div>
  );
}

// ══ ตัวสร้างล็อต (แผงด้านขวา) ══
function LotBuilder({ plan, need, rel, doneOf, leftOf, api, user, onPlanChange, preset, onClose, onSaved }) {
  // เปิดที่ใบงานแรกที่ยังมีของเหลือ
  const [tab, setTab] = useState(() => (SHEETS.find((s) => (s.kind === "part" ? need.parts.some((p) => p.dest === s.k && leftOf(p.code, p.qty) > 0)
    : s.kind === "sub" ? need.subs.some((x) => x.procs.includes(s.k) && leftOf(x.code, x.qty) > 0)
    : plan.units.some((u) => !rel.addrLot.has(String(u.addr).toUpperCase())))) || SHEETS[0]).k);
  // ★ 2026-11-17 ผู้ใช้: "ไม่อยากปล่อยเป็น .1 .2 เป็นเต็ม" → ปล่อยครั้งแรกของใบ = เลขเต็ม (P-002) · ปล่อยไปแล้ว = ล็อตถัดไป (.1 .2 …) · สลับได้ด้วยปุ่มข้างช่อง
  const plainRo = normalizeRO(plan.ro).replace(/\s*\(.*\)$/, "");
  const [lotNo, setLotNo] = useState(() => (rel.lots.length ? nextLotNo(plan.ro, rel.lots) : plainRo));
  const lotManual = useRef(false); const lotAuto = useRef(false);   // ผู้ใช้เลือกเลขล็อตเอง / ระบบเปลี่ยนให้เพราะของจาก M
  // ★ 2026-12-10 เลขล็อตที่เคยใช้กับใบที่ลบไปแล้วและยังมีประวัติ Modify ผูกอยู่ → ข้าม (กัน M ต่อเลขของเก่า เช่น M-008 แทน M-001)
  const [skipLots, setSkipLots] = useState(() => new Set());
  useEffect(() => {
    let alive = true;
    if (!api?.oldModLots) return undefined;
    api.oldModLots(plan, rel.lots).then((s) => { if (!alive || !s?.size) return; setSkipLots((cur) => new Set([...cur, ...s])); setLotNo((cur) => (s.has(normalizeRO(cur)) ? firstLotNo(plan.ro, rel.lots, s) : cur)); }).catch(() => {});
    return () => { alive = false; };
  }, [plan.id, rel.lots.length]);
  // ★ 2026-12-10 SIM3: เลขล็อตที่ยังอยู่ในถังขยะ → ไม่เสนอเป็นเลขถัดไป + เตือนถ้าพิมพ์เอง (ปล่อยทับแล้วกู้คืนล็อตเก่าไม่ได้)
  const [trashLots, setTrashLots] = useState(() => new Map());
  useEffect(() => {
    let alive = true;
    if (!api?.listDeletedLots || !plan.projectId) return undefined;
    const base = roKey(plan.ro).split(".")[0];
    api.listDeletedLots(plan.projectId).then((list) => {
      if (!alive) return;
      const m = new Map();
      for (const t of list || []) if (!t.taken && t.ro && roKey(t.ro).split(".")[0] === base) m.set(normalizeRO(t.ro), t);
      if (!m.size) return;
      setTrashLots(m);
      setSkipLots((s) => { const n = new Set(s); for (const k of m.keys()) n.add(k); return n; });
      setLotNo((cur) => (m.has(normalizeRO(cur)) && !rel.lots.some((L) => roKey(L.no) === roKey(cur)) ? firstLotNo(plan.ro, rel.lots, new Set([...skipLots, ...m.keys()])) : cur));
    }).catch(() => {});
    return () => { alive = false; };
  }, [plan.id, plan.projectId, rel.lots.length]);
  const [date, setDate] = useState(todayYmd());
  const [note, setNote] = useState("");
  const [q, setQ] = useState("");
  const [pull, setPull] = useState(true);
  const [sel, setSel] = useUndoState(() => ({ addrs: new Set(), subs: new Map(), parts: new Map(), hw: new Map() }), { label: "เลือกของที่จะปล่อย" });
  // ★ 2026-11-09 อุปกรณ์ (สกรู/ยาง · ไม่มี QR) เบิกเป็นล็อตได้ — เช่น Site Item + อุปกรณ์จากแบบ mock-up ที่เพิ่มหลังปล่อยแผงไปแล้ว
  //   ยอดที่เบิกแล้ว = ติดแผง/ซับที่ปล่อยไปแล้ว (ใบเบิกของล็อตนั้น) + ที่เลือกเบิกเองในล็อตก่อน ๆ
  const hwDone = useMemo(() => hwIssuedOf(plan, need, rel), [plan, need, rel]);
  const hwDoneOf = (code) => (hwDone.get(NC(code)) || { qty: 0 }).qty;
  // ★ 2026-12-10 อุปกรณ์ที่ติดมากับแผง / ซับที่เลือกในล็อตนี้ (ใบเบิกนับให้เองอยู่แล้ว) — หักออกจาก "เหลือ"
  //   เดิมเลือกซับ + ติ๊กอุปกรณ์ครบในล็อตเดียวกัน → สกรูในซับถูกนับ 2 รอบ (เช่น 202SD ใบมี 24 แต่ล็อตเบิก 40)
  const hwWithSel = useMemo(() => {
    const rows = [];
    const pq = new Map(); for (const u of plan.units || []) if (sel.addrs.has(String(u.addr).toUpperCase())) pq.set(u.unit, (pq.get(u.unit) || 0) + 1);
    for (const [code, qty] of pq) rows.push({ kind: "panel", code, qty });
    for (const [code, qty] of sel.subs) if (qty > 0) rows.push({ kind: "subassembly", code, qty });
    const m = new Map(); if (!rows.length) return m;
    for (const x of lotMaterials(plan, need, rows, () => []).hw || []) m.set(NC(x.code), (m.get(NC(x.code)) || 0) + (Number(x.qty) || 0));
    return m;
  }, [plan, need, sel.addrs, sel.subs]);
  // ★ 2026-12-10 SIM1: สกรูที่ "เหลือ" ต้องกันส่วนที่ติดมากับแผง / ซับที่ยังไม่ปล่อยไว้ด้วย (ไม่ใช่แค่ที่เลือกในล็อตนี้)
  //   เดิมเบิกอุปกรณ์ "เหลือ" ไปก่อน แล้วค่อยปล่อยแผง → สกรูของแผงถูกเบิกซ้ำ (ใบมี 31 · ปล่อยแล้ว 42)
  //   เหลือ = ยอดใบ − เบิกแล้ว (ติดแผง / ซับที่ปล่อย + เบิกเองล็อตก่อน ๆ) − ที่จะมากับแผง / ซับที่ยังไม่ปล่อย (รวมที่เลือกในล็อตนี้)
  //   ★ 2026-12-10 ผู้ใช้: "เลือกครบ 7 แต่ปล่อยได้แค่ 2" — hwPending.src จำว่าแต่ละตัวมากับแผง / ซับไหน (โชว์แทน ✓ + ปุ่มเลือกซับนั้นในล็อตนี้)
  //   การคำนวณอยู่ใน releaseCore (pendingLotHw / looseHwLeft) — pytest TC-PLAN-083..085 ทดสอบตัวเลขจริง
  const hwPending = useMemo(() => pendingLotHw(plan, need, rel), [plan, need, rel]);
  const hwLeft = (h) => looseHwLeft(h.qty, hwDoneOf(h.code), hwPending.get(NC(h.code)), hwWithSel.get(NC(h.code)));
  // อุปกรณ์ที่ "เหลือเบิก" เป็น 0 เพราะจะมากับแผง / ซับที่ยังไม่ปล่อย (ไม่ใช่เพราะเบิกไปแล้ว)
  const hwComing = (h) => (hwLeft(h) <= 0 && h.qty - hwDoneOf(h.code) > 1e-9 ? (hwPending.src?.get(NC(h.code)) || []) : []);
  const subsAllSel = (list) => list.filter((x) => x.kind === "subassembly").every((x) => (sel.subs.get(x.code) || 0) >= x.qty);
  const pickComing = (list) => {
    for (const x of list) {
      if (x.kind === "subassembly") { const r = need.subs.find((y) => NC(y.code) === NC(x.code)); if (r) setQty("sub", r.code, r.qty, leftOf(r.code, r.qty), true); }
      else if (x.kind === "panel") toggleAddr((plan.units || []).filter((u) => NC(u.unit) === NC(x.code) && !rel.addrLot.has(String(u.addr || "").toUpperCase()) && !need.cancelledAddr[addrKey(u.addr)]).map((u) => String(u.addr).toUpperCase()), true);
    }
  };
  const hwQ = (h, q = h.qty) => (h.u === "m." && h.mm ? q / 1000 : q);     // แสดง: เก็บเป็นมม. → โชว์เป็นเมตร
  const hwRaw = (h, q) => (h.u === "m." && h.mm ? q * 1000 : q);
  const hwList = need.hw.filter((h) => !h.cancelled);
  const selHw = sel.hw || new Map();
  const setHw = (h, v) => setSel((s0) => { const s = { ...s0, addrs: new Set(s0.addrs), subs: new Map(s0.subs), parts: new Map(s0.parts), hw: new Map(s0.hw || []) }; const nx = Math.max(0, Math.min(hwLeft(h), hwRaw(h, Number(v) || 0))); if (nx > 0) s.hw.set(h.code, nx); else s.hw.delete(h.code); return s; });
  useEffect(() => pushUndoGate(), []);   // ★ Ctrl+Z ในหน้าต่างนี้ไม่ย้อนหน้าหลัง
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState([]);
  const presetDone = useRef(false);
  useEffect(() => { const k = (e) => { if (e.key === "Escape" && !busy) onClose(); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [busy, onClose]);

  const sheet = sheetOf(tab);
  const partsOf = (k) => need.parts.filter((p) => p.dest === k);
  const subsOf = (k) => need.subs.filter((s) => s.procs.includes(k));
  const noProc = need.subs.filter((s) => !s.procs.length);
  const leftAddr = plan.units.filter((u) => !rel.addrLot.has(String(u.addr).toUpperCase()) && !need.cancelledAddr[addrKey(u.addr)]);
  // ★ 2026-12-10 ทดสอบจริง P-005: แท็บ ASSEMBLY (แผง) ขึ้น "เหลือ 1" ทั้งที่แผงเป็น MARKING (ไม่ต้องปล่อย) · "เลือกทั้งหมด" ก็ติ๊กแผง MARKING ไปด้วย
  //   → นับ / เลือกทั้งหมด ไม่รวมแผง MARKING (ยังติ๊กปล่อยเองในแท็บได้เหมือนเดิม)
  const mkB = markingCodesOf(plan); const leftAddrReal = leftAddr.filter((u) => !mkB.has(NC(u.unit)));
  const tabStat = (k) => {
    if (k === "panel") return { left: leftAddrReal.length, sel: sel.addrs.size };
    if (k === "__hw") return { left: hwList.filter((h) => hwLeft(h) > 0).length, sel: hwList.filter((h) => selHw.get(h.code) > 0).length };
    const items = isPartSheet(k) ? partsOf(k) : subsOf(k);
    const m = isPartSheet(k) ? sel.parts : sel.subs;
    return { left: items.filter((x) => leftOf(x.code, x.qty) > 0).length, sel: items.filter((x) => m.get(x.code) > 0).length };
  };
  // ★ 2026-11-09 ปล่อยเข้า "ล็อตเดิม" ได้ (เช่น Site Item/อุปกรณ์ที่เพิ่มทีหลัง ให้อยู่ในใบปล่อย P-241 เดียวกัน) — ใส่เลขล็อตที่ปล่อยแล้ว หรือเลือกจากรายการ
  const intoLot = rel.lots.find((L) => roKey(L.no) === roKey(lotNo)) || null;
  // ★ 2026-12-10 ผู้ใช้: "เข้าล็อตเดิม" (ใบจริง: งานจาก M ใช้เลขใบเดิม "P-002 (M-007)" ไม่มีล็อตใหม่)
  //   เลือกของที่ M เพิ่ม (เบอร์ใหม่ / จำนวนเพิ่ม) → เลขล็อตเปลี่ยนเป็นล็อตเดิมที่เบอร์นั้นเคยปล่อยเอง (ไม่มีก็ล็อตล่าสุดของใบ)
  //   ใบปล่อยของล็อตขึ้น "P-005 (M-xxx)" + REV + หมายเหตุแดงเอง (applyLotMods) · ผู้ใช้พิมพ์ / เลือกเลขเองแล้ว = ไม่เปลี่ยนให้
  const modAdd = useMemo(() => { const m = new Map(); for (const md of plan.mods || []) for (const it of md.items || []) if (it.type === "add" || (it.type === "qty" && Number(it.after) > Number(it.before))) m.set(NC(it.code), md.ver); return m; }, [plan.mods]);
  const modPick = useMemo(() => {
    if (!rel.lots.length || !modAdd.size) return null;
    const codes = [...sel.parts.keys(), ...sel.subs.keys()].filter((c) => modAdd.has(NC(c))); if (!codes.length) return null;
    const cnt = new Map(); for (const c of codes) for (const l of (rel.byCode.get(NC(c))?.lots || [])) if (rel.lots.some((L) => L.no === l)) cnt.set(l, (cnt.get(l) || 0) + 1);
    let best = null; for (const [l, n] of cnt) if (!best || n > best[1]) best = [l, n];
    return { no: best ? best[0] : rel.lots[rel.lots.length - 1].no, vers: [...new Set(codes.map((c) => modAdd.get(NC(c))))].sort() };
  }, [sel, modAdd, rel]);
  useEffect(() => {
    if (lotManual.current) return;
    if (modPick && roKey(lotNo) !== roKey(modPick.no)) { lotAuto.current = true; setLotNo(modPick.no); }
    else if (!modPick && lotAuto.current) { lotAuto.current = false; setLotNo(nextLotNo(plan.ro, rel.lots, skipLots)); }
  }, [modPick]);
  const ql = q.trim().toUpperCase();
  const match = (...xs) => !ql || xs.some((x) => String(x || "").toUpperCase().includes(ql));
  const rows = tab === "__hw" ? hwList.filter((h) => match(h.code, h.d))
    : sheet.kind === "panel" ? plan.units.filter((u) => match(u.addr, u.unit))
    : sheet.kind === "part" ? partsOf(tab).filter((p) => match(p.code, p.d)) : (tab === "__none" ? noProc : subsOf(tab)).filter((s) => match(s.code, s.d));

  // ── เลือก / ดึงลูก ──
  const addPulled = (s, panelQty, subQty, sign) => {
    if (!pull) return;
    const ex = explodeFrom(plan.bom, panelQty, subQty);
    const cap = (m, code, needQty, add) => { const left = leftOf(code, needQty); const cur = m.get(code) || 0; const nx = Math.max(0, Math.min(left, cur + sign * add)); if (nx > 0) m.set(code, nx); else m.delete(code); };
    for (const [c, qn] of ex.subs) { const n = need.subs.find((x) => NC(x.code) === NC(c)); if (n) cap(s.subs, n.code, n.qty, qn); }
    for (const [c, qn] of ex.parts) { const n = need.parts.find((x) => NC(x.code) === NC(c)); if (n) cap(s.parts, n.code, n.qty, qn); }
  };
  const toggleAddr = (addrs, on) => setSel((s0) => {
    const s = { addrs: new Set(s0.addrs), subs: new Map(s0.subs), parts: new Map(s0.parts), hw: new Map(s0.hw || []) };   // ★ 2026-12-10 เดิมทิ้งอุปกรณ์ที่ติ๊กไว้
    const changed = [];
    for (const a of addrs) { if (rel.addrLot.has(a)) continue; if (on && !s.addrs.has(a)) { s.addrs.add(a); changed.push(a); } if (!on && s.addrs.has(a)) { s.addrs.delete(a); changed.push(a); } }
    const pq = new Map(); for (const a of changed) { const u = plan.units.find((x) => String(x.addr).toUpperCase() === a); if (u) pq.set(u.unit, (pq.get(u.unit) || 0) + 1); }
    addPulled(s, pq, null, on ? 1 : -1);
    return s;
  });
  const setQty = (kind, code, needQty, v, viaToggle = false) => setSel((s0) => {
    const s = { addrs: new Set(s0.addrs), subs: new Map(s0.subs), parts: new Map(s0.parts), hw: new Map(s0.hw || []) };   // ★ 2026-12-10 เดิมทิ้งอุปกรณ์ที่ติ๊กไว้
    const m = kind === "sub" ? s.subs : s.parts;
    const left = leftOf(code, needQty); const before = m.get(code) || 0;
    const nx = Math.max(0, Math.min(left, Number(v) || 0));
    if ((Number(v) || 0) > left && !viaToggle) { try { window.dispatchEvent(new CustomEvent("mls-toast", { detail: { text: `${code}: ปล่อยได้ไม่เกินที่เหลือ ${nf(left)} — ปรับให้แล้ว`, tone: "info" } })); } catch { /* ignore */ } }
    if (nx > 0) m.set(code, nx); else m.delete(code);
    // ★ 2026-11-18 sim-test R3: แก้ "จำนวนที่ปล่อย" ของซับในช่องพิมพ์ ลูกต้องตามด้วย (เดิมตามเฉพาะตอนติ๊ก → ติ๊กซับ 2 SET แล้วแก้เป็น 1 ลูกยังออกเท่า 2 SET)
    if (kind === "sub" && nx !== before) addPulled(s, null, new Map([[code, Math.abs(nx - before)]]), nx > before ? 1 : -1);
    return s;
  });
  const selectAllVisible = (on) => {
    if (tab === "__hw") { for (const h of rows) setHw(h, on ? hwQ(h, hwLeft(h)) : 0); return; }
    if (sheet.kind === "panel") return toggleAddr(rows.map((u) => String(u.addr).toUpperCase()), on);
    for (const r of rows) setQty(sheet.kind === "sub" ? "sub" : "part", r.code, r.qty, on ? leftOf(r.code, r.qty) : 0, true);
  };
  const selectEverything = () => setSel({
    addrs: new Set(leftAddrReal.map((u) => String(u.addr).toUpperCase())),
    subs: new Map(need.subs.filter((s) => leftOf(s.code, s.qty) > 0).map((s) => [s.code, leftOf(s.code, s.qty)])),
    parts: new Map(need.parts.filter((p) => leftOf(p.code, p.qty) > 0).map((p) => [p.code, leftOf(p.code, p.qty)])),
    // ★ 2026-12-10 ทดสอบจริง M-006: "เลือกทุกรายการที่ยังไม่ปล่อย" ไม่เอาอุปกรณ์ที่ M เพิ่ม (202SD / 250SD ของแผง Mockup) → ต้องไปติ๊กเองที่แท็บ ACCESSORIES
    //   hwLeft หักส่วนที่จะมากับแผง / ซับที่ยังไม่ปล่อยแล้ว → เอาเฉพาะที่ยังเหลือจริง (ไม่ซ้ำกับใบเบิกของแผง)
    hw: new Map([...selHw, ...hwList.filter((h) => hwLeft(h) > 0 && !selHw.has(h.code)).map((h) => [h.code, hwLeft(h)])]),
  });
  const setProc = (code, p, on) => {
    const cur = procList((plan.procOv || {})[code] ?? need.subs.find((s) => s.code === code)?.procs.join(", "));
    const nx = on ? [...new Set([...cur, p])] : cur.filter((x) => x !== p);
    onPlanChange({ ...plan, procOv: { ...(plan.procOv || {}), [code]: PROCS.filter((x) => nx.includes(x)).join(", ") } });
  };
  const setDest = (code, d) => onPlanChange({ ...plan, destOv: { ...(plan.destOv || {}), [code]: d } });
  // เปิดมาพร้อมของที่เลือกจากตาราง Total: แผง → ซับ → พาร์ท (ยอดที่เหลือทั้งหมด · ดึงลูกตามช่อง "ดึงลูกมาด้วย")
  useEffect(() => {
    if (!preset || presetDone.current) return; presetDone.current = true;
    if (preset.lotNo && rel.lots.some((L) => roKey(L.no) === roKey(preset.lotNo))) { lotManual.current = true; setLotNo(preset.lotNo); }   // ★ 2026-12-01 ปล่อยเพิ่มเข้าล็อตเดิม
    if (preset.addrs.length) toggleAddr(preset.addrs, true);
    for (const c of preset.subs) { const r = need.subs.find((x) => x.code === c); if (r) setQty("sub", c, r.qty, leftOf(c, r.qty), true); }
    for (const c of preset.parts) { const r = need.parts.find((x) => x.code === c); if (r) setQty("part", c, r.qty, leftOf(c, r.qty), true); }
    for (const c of preset.hw || []) { const h = hwList.find((x) => x.code === c); if (h) setHw(h, hwQ(h, hwLeft(h))); }   // ★ 2026-12-02 อุปกรณ์ที่ติ๊กในตาราง Total → เบิกในล็อตนี้ (ยอดที่เหลือ)
    const first = preset.addrs.length ? "panel" : preset.subs.length ? (need.subs.find((x) => x.code === preset.subs[0])?.procs[0] || "ยิง") : preset.parts.length ? (need.parts.find((x) => x.code === preset.parts[0])?.dest || "CUTTING") : (preset.hw || []).length ? "__hw" : "CUTTING";
    setTab(first);
  }, []);

  // ── สรุป + เตือน ──
  const lr = useMemo(() => lotRows(plan, need, sel, note), [plan, need, sel, note]);
  // ★ 2026-11-30 ผู้ใช้: "ข้อ 1" ตรวจความพร้อมก่อนปล่อย (lotReadiness) · เบอร์ที่มีไฟล์แบบในคลัง (โหลดไม่ได้ = ไม่ตรวจเรื่องไฟล์)
  const [pdfCodes, setPdfCodes] = useState(null);
  const [dwgs, setDwgs] = useState(null);   // ★ 2026-12-04 รวมไฟล์ Rev เก่า (hist) — ตรวจ "คลังมี Rev ใหม่กว่าที่ใบนี้ใช้"
  useEffect(() => { let off = false; if (api?.libPdfsWithFallback && plan.projectId) api.libPdfsWithFallback(plan.projectId, { hist: true }).then((ds) => { if (off) return; setPdfCodes(new Set((ds || []).filter((d) => !d.hist).map((d) => dwgKey(d.code)))); setDwgs(ds || []); }).catch(() => {}); return () => { off = true; }; }, [plan.projectId]);
  const ready = useMemo(() => lotReadiness(plan, need, sel, { pdfCodes, projectId: plan.projectId, dwgs }), [plan, need, sel, pdfCodes, dwgs]);
  const [readyAck, setReadyAck] = useState(false);   // ติ๊ก "ตรวจแล้ว ปล่อยทั้งที่ยังไม่ครบ" → เรื่องที่หยุดไว้กลายเป็นคำเตือน (ถามยืนยันตอนปล่อย)
  const stops = ready.filter((r) => r.lvl === "stop");
  const nPanel = sel.addrs.size, nSub = sel.subs.size, nPart = sel.parts.size, nHw = selHw.size;
  const subSets = [...sel.subs.values()].reduce((a, b) => a + b, 0), partPcs = [...sel.parts.values()].reduce((a, b) => a + b, 0);
  const bySheetSel = SHEETS.map((s) => [s, s.kind === "panel" ? nPanel : s.kind === "part" ? need.parts.filter((p) => p.dest === s.k && sel.parts.get(p.code) > 0).length : need.subs.filter((x) => x.procs.includes(s.k) && sel.subs.get(x.code) > 0).length]).filter(([, n]) => n);
  const warns = useMemo(() => {
    const w = [];
    const noProcSel = need.subs.filter((s) => !s.procs.length && sel.subs.get(s.code) > 0);
    if (noProcSel.length) w.push(["block", `ซับ ${noProcSel.length} เบอร์ยังไม่ได้เลือกงาน (พับ/เชื่อม/ยิง/Site Item): ${noProcSel.slice(0, 5).map((s) => s.code).join(", ")} — ไม่ได้อยู่ในใบงานไหน`]);
    if (nPanel) {
      const pq = new Map(); for (const u of plan.units) if (sel.addrs.has(String(u.addr).toUpperCase())) pq.set(u.unit, (pq.get(u.unit) || 0) + 1);
      const noBom = [...pq.keys()].filter((u) => !findKey(plan.bom.panels, u));
      if (noBom.length) w.push(["warn", `แผง ${noBom.join(", ")} ยังไม่มี BOM — ได้ QR แผงแต่ตรวจประกอบไม่ได้`]);
      const ex = explodeFrom(plan.bom, pq, null);
      const short = [...ex.subs].filter(([c, qn]) => { const n = need.subs.find((x) => NC(x.code) === NC(c)); return n && doneOf(n.code) + (otherOf(rel, n.code)?.qty || 0) + (sel.subs.get(n.code) || 0) < qn - 1e-9; }).length
        + [...ex.parts].filter(([c, qn]) => { const n = need.parts.find((x) => NC(x.code) === NC(c)); return n && doneOf(n.code) + (otherOf(rel, n.code)?.qty || 0) + (sel.parts.get(n.code) || 0) < qn - 1e-9; }).length;
      if (short) w.push(["warn", `แผงที่เลือกใช้ซับ/พาร์ท ${short} เบอร์ที่ยังไม่ปล่อย (ทั้งในล็อตนี้และก่อนหน้า) — ประกอบได้เมื่อของมาครบ`]);
    }
    // ★ 2026-12-10 ทดสอบจริง: ปล่อยของที่ M เพิ่มเข้าล็อตเดิม = ทางปกติ (ตามใบจริง) → แจ้งเฉย ๆ ไม่ถามยืนยันซ้ำ (เดิมต้องกดยืนยันอีกครั้งทุกรอบ)
    //   เข้าล็อตเดิมที่ผู้ใช้เลือกเอง (ไม่ใช่ของจาก M) ยังถามเหมือนเดิม
    const viaMod = !!(intoLot && modPick && roKey(modPick.no) === roKey(intoLot.no));
    if (viaMod) w.push(["info", `ของที่ ${modPick.vers.join(", ")} เพิ่ม → ปล่อยเข้าล็อตเดิม ${intoLot.no} (ตามใบจริง: งานจาก M ใช้เลขใบเดิม) · ใบปล่อยจะขึ้น ${intoLot.no} (${modPick.vers[modPick.vers.length - 1]}) · อยากแยกล็อตใหม่ เลือกในช่องเลขล็อต`]);
    if (intoLot) w.push([viaMod ? "info" : "warn", `เพิ่มเข้าล็อตเดิม ${intoLot.no} (${fmtD(intoLot.date)} · ${[intoLot.panels && `แผง ${nf(intoLot.panels)}`, intoLot.subs && `ซับ ${nf(intoLot.subs)} เบอร์`, intoLot.parts && `พาร์ท ${nf(intoLot.parts)} เบอร์`, intoLot.hw?.length && `อุปกรณ์ ${nf(intoLot.hw.length)}`].filter(Boolean).join(" · ") || "ว่าง"}) — ของใหม่จะอยู่ในใบปล่อย/ใบเบิกเดียวกัน QR ใหม่ต่อท้าย · ถ้าต้องการแยกล็อต ใช้ ${nextLotNo(plan.ro, rel.lots, skipLots)}`]);
    for (const r of ready) w.push([r.lvl === "stop" && !readyAck ? "block" : "warn", r.msg]);
    if (!/^P-\d+(\.\d+)?$/i.test(lotNo.trim())) w.push(["block", `เลขล็อตต้องเป็น ${plan.ro}.ตัวเลข หรือ ${plan.ro}`]);
    else if (roKey(lotNo).split(".")[0] !== roKey(plan.ro).split(".")[0]) w.push(["block", `เลขล็อตต้องขึ้นต้นด้วย ${plan.ro}`]);
    else if (!intoLot) { const tr = trashLots.get(normalizeRO(normalizeLotNo(lotNo))); if (tr) w.push(["warn", `เลขล็อต ${tr.ro} ยังอยู่ในถังขยะ (ลบเมื่อ ${fmtD(tr.deletedAt)}) — ปล่อยด้วยเลขนี้แล้วจะกู้คืนล็อตเก่าไม่ได้ · ถ้าจะใช้ของเดิม ให้กู้คืนจากถังขยะ หรือใช้เลข ${nextLotNo(plan.ro, rel.lots, skipLots)}`]); }
    return w;
  }, [need, sel, nPanel, plan, doneOf, rel.lots, lotNo, intoLot, ready, readyAck, trashLots, skipLots, modPick]);
  const blocked = warns.some((w) => w[0] === "block") || (!lr.length && !nHw);

  async function save() {
    if (blocked || busy) return;
    const soft = warns.filter((w) => w[0] === "warn");
    if (soft.length && !(await askConfirm({ title: "ปล่อยล็อตทั้งที่มีเรื่องควรดู?", message: soft.map((w) => "• " + w[1]).join("\n"), tone: "warn", confirmText: `ปล่อย ${lotNo}`, cancelText: "กลับไปแก้" }))) return;
    setBusy("เริ่มบันทึก…"); setErr([]);
    // ★ 2026-12-10 SIM1: พิมพ์ P-7 / P-0007 = P-007 · เพิ่มเข้าล็อตเดิม = ใช้เลขล็อตเดิมเป๊ะ (เดิมเขียนตามที่พิมพ์ → ล็อตแตก 2 ชื่อ + หลุดตัวกันเลขล็อตเก่า)
    const no = intoLot ? intoLot.no : normalizeLotNo(lotNo);
    try {
      let res = null;
      if (lr.length) res = await api.releaseLot({ plan, lotNo: no, date: dateToIso(date), userId: user?.id || null, rows: lr, append: !!intoLot }, (m) => setBusy(m));
      // ★ 2026-11-09 อุปกรณ์ที่เลือกเบิก (ไม่มี QR) → เก็บกับแผน plan.lotHw[ล็อต] (ใบเบิก ACCESSORIES ของล็อตนี้ · หักยอดคงเหลือ)
      let np = plan;
      if (nHw) {
        let items = hwList.map((h) => ({ h, q: Math.min(selHw.get(h.code) || 0, hwLeft(h)) })).filter((x) => x.q > 0).map(({ h, q }) => ({ code: h.code, qty: q, u: h.u || "pcs.", d: h.d || "" }));   // ★ 2026-12-10 ตัดส่วนที่ติดซับ / แผงในล็อตนี้แล้ว
        const hwKey = Object.keys(plan.lotHw || {}).find((k) => roKey(k) === roKey(no)) || (intoLot ? intoLot.no : no);
        const prev = (plan.lotHw || {})[hwKey];
        if (prev && prev.items) { const merged = [...prev.items.map((x) => ({ ...x }))]; for (const it of items) { const ex = merged.find((x) => NC(x.code) === NC(it.code)); if (ex) ex.qty = Math.round((Number(ex.qty) + Number(it.qty)) * 1000) / 1000; else merged.push(it); } items = merged; }
        np = { ...plan, lotHw: { ...(plan.lotHw || {}), [hwKey]: { ...(prev || {}), date: prev?.date || dateToIso(date), by: prev?.by || user?.name || "", note: [prev?.note, note.trim()].filter(Boolean).join(" · "), items } } };
        setBusy(`บันทึกรายการอุปกรณ์ของ ${no}…`);
        try { await api.updatePlan(np); }
        catch (e) { setBusy(""); setErr([`${lr.length ? `ปล่อย ${no} แล้ว แต่` : ""}บันทึกรายการอุปกรณ์ไม่สำเร็จ: ${e?.message || e}${lr.length ? " — รายการอุปกรณ์ยังไม่ถูกหัก ลองเบิกอุปกรณ์ใหม่อีกครั้ง (เลขล็อตใหม่)" : ""}`]); if (!lr.length) return; }
        if (onPlanChange) onPlanChange(np);
      }
      setBusy("");
      if (res && res.nameNotes && res.nameNotes.length) { try { window.dispatchEvent(new CustomEvent("mls-toast", { detail: { text: res.nameNotes.slice(0, 3).join(" · "), tone: "warn", ttl: 9000 } })); } catch { /* ignore */ } }
      await onSaved({ lotNo: no, rows: lr, res, hw: nHw, plan: np });
    } catch (e) { setBusy(""); setErr(String(e?.message || e).split("\n")); }
  }

  const lotsChip = (code) => { const e = rel.byCode.get(NC(code)); return e ? e.lots.map((l) => <Pill key={l} tone="info">{l}</Pill>) : null; };
  return (
    <>
      <div className="rl-back" onClick={() => !busy && onClose()} />
      <aside className="rl-drawer" role="dialog" aria-modal="true" aria-label="ปล่อยล็อตใหม่">
        <div className="rl-dr-head">
          <div className="rl-dr-title">
            <h2>ปล่อยล็อตใหม่</h2>
            <input className="input rw-mono rl-lotno" value={lotNo} onChange={(e) => { lotManual.current = true; setLotNo(e.target.value.toUpperCase()); }} aria-label="เลขล็อต" />
            {!rel.lots.some((L) => lotOf(L.no) === 0) ? (roKey(lotNo) === roKey(plainRo)
              ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => { lotManual.current = true; setLotNo(nextLotNo(plan.ro, rel.lots, skipLots)); }} title="แบ่งปล่อยเป็นล็อตย่อย (.1 .2 …)">แบ่งเป็นล็อต {nextLotNo(plan.ro, rel.lots, skipLots)}</button>
              : <button type="button" className="btn btn-ghost btn-sm" onClick={() => { lotManual.current = true; setLotNo(plainRo); }} title="ปล่อยในเลข Release หลักเลย">ใช้เลข {plainRo}</button>) : null}
            {rel.lots.length ? <select className="select rw-mono" style={{ width: "auto" }} value={intoLot ? intoLot.no : ""} onChange={(e) => { lotManual.current = true; setLotNo(e.target.value || nextLotNo(plan.ro, rel.lots, skipLots)); }} aria-label="เพิ่มเข้าล็อตเดิม" title="เพิ่มของใหม่เข้าล็อตที่ปล่อยแล้ว (ใบปล่อยเดียวกัน · QR ใหม่ต่อท้าย)">
              <option value="">ล็อตใหม่ {nextLotNo(plan.ro, rel.lots, skipLots)}</option>
              {rel.lots.map((L) => <option key={L.no} value={L.no}>เพิ่มเข้าล็อตเดิม {L.no}</option>)}
            </select> : null}
            <input className="input rl-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="วันที่ล็อต" />
            <input className="input rl-note" value={note} placeholder="หมายเหตุ เช่น ปล่อยพาร์ทก่อน / ชั้น 25 ฝั่ง E" onChange={(e) => setNote(e.target.value)} aria-label="หมายเหตุล็อต" />
          </div>
          <button type="button" className="rl-x" onClick={onClose} aria-label="ปิด" disabled={!!busy}>×</button>
        </div>
        <p className="rl-dr-sub">เลือกสิ่งที่จะปล่อยรอบนี้ แยกตามใบงานที่ส่งไปทำ · ซับ 1 เบอร์ไปได้หลายใบ (ติ๊กงานในแถว) · พาร์ทเลือกได้ว่าไป MACHINING PART / BENDING / STEEL · ระบบหักของที่ปล่อยแล้ว ไม่ให้เกิน</p>
        <div className="rl-tabs grouped" role="tablist">
          {/* แท็บจัดกลุ่มตามหัว Total ใน Excel: Total Part (MACHINING PART · BENDING · STEEL) · Total Sub-Assembly (SUB A'ssy …) · แผง */}
          {[[TOTALS[0].label, "part"], [TOTALS[1].label, "sub"], ["แผง", "panel"], ["อุปกรณ์ · ไม่มี QR", "hw"]].filter(([, kind]) => (kind !== "panel" || plan.units.length > 0) && (kind !== "hw" || hwList.length > 0)).map(([lab, kind]) => (
            <div key={kind} className={`rl-tabgrp ${kind}`}>
              <span className="rl-tabgrp-lab">{lab}</span>
              <div className="rl-tabgrp-row">
                {SHEETS.filter((s) => s.kind === kind).map((s) => { const st = tabStat(s.k); return (
                  <button key={s.k} type="button" role="tab" aria-selected={tab === s.k} className={`rl-tab ${tab === s.k ? "on" : ""} ${s.kind}`} onClick={() => setTab(s.k)} title={s.label}>
                    <b>{s.tab}</b><small>รอปล่อย {nf(st.left)}{st.sel ? <em>เลือก {nf(st.sel)}</em> : null}</small>
                  </button>); })}
                {kind === "sub" && noProc.length ? <button type="button" role="tab" aria-selected={tab === "__none"} className={`rl-tab warn ${tab === "__none" ? "on" : ""}`} onClick={() => setTab("__none")}><b>ซับยังไม่เลือกงาน</b><small>{noProc.length} เบอร์</small></button> : null}
                {kind === "hw" ? (() => { const st = tabStat("__hw"); return <button type="button" role="tab" aria-selected={tab === "__hw"} className={`rl-tab ${tab === "__hw" ? "on" : ""}`} onClick={() => setTab("__hw")} title="FASTENER, GASKET & SILICONE — เบิกเป็นล็อต ไม่สร้าง QR · ออกในใบเบิก ACCESSORIES ของล็อตนี้"><b>ACCESSORIES</b><small>รอปล่อย {nf(st.left)}{st.sel ? <em>เลือก {nf(st.sel)}</em> : null}</small></button>; })() : null}
              </div>
            </div>))}
        </div>
        <div className="rl-tools">
          <input className="input rw-search" style={{ marginTop: 0 }} placeholder={sheet.kind === "panel" ? "ค้นหาที่อยู่ / Unit" : "ค้นหาเบอร์ / description"} value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => selectAllVisible(true)} title="เลือกทุกรายการที่ยังไม่ปล่อยในหน้านี้">☑ เลือกหน้านี้</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => selectAllVisible(false)} title="เอาที่เลือกไว้ในหน้านี้ออก">☐ ยกเลิก</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={selectEverything} title="เลือกทุกรายการที่ยังไม่ปล่อย ทุกใบงาน (ยังไม่ปล่อยจนกว่าจะกดปุ่มปล่อย)">☑ เลือกทั้งหมด</button>
          <label className="rw-check" title="ติ๊กแผง/ซับแล้วเลือกซับ/พาร์ทที่อยู่ข้างในให้ด้วย (เท่าที่ยังเหลือ)"><input type="checkbox" checked={pull} onChange={(e) => setPull(e.target.checked)} /> เลือกแผง/ซับแล้วดึงลูกมาด้วย</label>
        </div>
        <div className="rl-sheetnote"><b>{tab === "__none" ? "ซับยังไม่เลือกงาน" : tab === "__hw" ? "ACCESSORIES (อุปกรณ์ · ไม่มี QR)" : sheet.label}</b> <span className="rw-muted">— {tab === "__none" ? "ติ๊กงานอย่างน้อย 1 อย่าง ซับถึงจะอยู่ในใบงาน" : tab === "__hw" ? "สกรู / ยาง / ซิลิโคน เบิกเป็นล็อต (ไม่สร้าง QR) · ที่ติดแผง/ซับที่ปล่อยไปแล้วหักให้แล้ว · ออกในใบเบิก ACCESSORIES ของล็อตนี้" : sheet.th}</span></div>
        {tab === "__hw" ? (() => { const cm = hwList.filter((h) => hwComing(h).length); if (!cm.length) return null; const srcs = new Map(); for (const h of cm) for (const x of hwComing(h)) srcs.set(x.kind + ":" + x.code, x); const all = [...srcs.values()]; const done = subsAllSel(all) && all.every((x) => x.kind !== "panel"); return (
          <div className="rl-hw-comingbar" data-testid="rl-hw-comingbar">
            <span><b>{cm.length} รายการ</b> ({cm.slice(0, 6).map((h) => h.code).join(", ")}{cm.length > 6 ? " …" : ""}) ติดอยู่ใน{all.some((x) => x.kind === "panel") ? "แผง / " : ""}ซับที่ยังไม่ปล่อย ({all.slice(0, 4).map((x) => x.code).join(", ")}{all.length > 4 ? " …" : ""}) — ไม่ต้องเบิกแยก จะออกในใบเบิกของล็อตที่ปล่อย{all.some((x) => x.kind === "panel") ? "แผง / " : ""}ซับนั้น</span>
            {done ? <span className="rw-muted small">เลือก{all.some((x) => x.kind === "panel") ? "แผง / " : ""}ซับในล็อตนี้แล้ว — อุปกรณ์ออกในใบเบิกล็อตนี้</span> : <button type="button" className="btn btn-sm" data-testid="rl-hw-pickall" onClick={() => pickComing(all)}>ปล่อยพร้อม{all.some((x) => x.kind === "panel") ? "แผง / " : ""}ซับในล็อตนี้</button>}
          </div>); })() : null}
        <div className="table-wrap rw-tw rl-tw">
          <table className="data-table rw-table">
            {tab === "__hw" ? (
              <>
                <thead><tr><th style={{ width: 36 }} /><th className="r" title="ลำดับในตาราง">NO.</th><th title="รหัสสกรู / ยาง / อุปกรณ์ (ไม่มี QR — ออกเป็นใบเบิก)">CODE</th><th title="รายละเอียดของรายการ">DESCRIPTION</th><th className="r" title="จำนวนที่ต้องใช้ทั้งใบ">TOTAL QTY</th><th title="หน่วย (pcs. / m.)">UOM</th><th title="จำนวนที่เบิกไปแล้วในล็อตก่อนหน้า">เบิกแล้ว</th><th className="r" title="จำนวนที่ยังไม่ได้เบิก = ต้องใช้ทั้งใบ − เบิกแล้ว">เหลือเบิก</th><th className="r" title="จำนวนที่จะเบิกในล็อตนี้ — พิมพ์แก้ได้ (ไม่เกินที่เหลือ)">เบิกรอบนี้</th></tr></thead>
                <tbody>{rows.slice(0, 600).map((h, ri) => { const left = hwLeft(h); const cur = selHw.get(h.code) || 0; const on = cur > 0; const dn = hwDone.get(NC(h.code)); const step = h.u === "m." || h.u === "mm." ? "0.01" : "1"; return (
                  <tr key={h.code} className={`${on ? "rl-sel" : ""} ${left <= 0 ? "rl-done" : ""}`}>
                    <td><input type="checkbox" checked={on} disabled={left <= 0} onChange={(e) => setHw(h, e.target.checked ? hwQ(h, left) : 0)} aria-label={`เลือก ${h.code}`} /></td>
                    <td className="r rw-muted">{ri + 1}</td>
                    <td className="rw-mono"><Code code={h.code} added={h.added} /></td>
                    <td className="rl-desc"><span>{h.d}</span></td>
                    <td className="r"><b>{nlen(Math.round(hwQ(h) * 100) / 100)}</b></td>
                    <td className="rw-muted small">{h.u || (h.mm ? "mm." : "pcs.")}</td>
                    <td className="rl-donecell">{dn && dn.qty ? <><b>{nlen(Math.round(hwQ(h, dn.qty) * 100) / 100)}</b> {dn.lots.map((l) => <Pill key={l} tone="info">{l}</Pill>)}</> : ""}</td>
                    <td className="r">{left > 0 ? <b>{nlen(Math.round(hwQ(h, left) * 100) / 100)}</b> : (() => { const cm = hwComing(h); return cm.length
                      ? <span className="rl-hw-coming" data-testid="rl-hw-coming" title={`ไม่ต้องเบิกแยก — ออกในใบเบิกตอนปล่อย:
${cm.map((x) => `${x.kind === "panel" ? "แผง" : "ซับ"} ${x.code} × ${nf(x.qty)} → ${nlen(Math.round(hwQ(h, x.n) * 100) / 100)}`).join("\n")}`}>มากับ{cm.some((x) => x.kind === "panel") ? (cm.some((x) => x.kind !== "panel") ? "แผง / ซับ" : "แผง") : "ซับ"} {cm.length === 1 ? cm[0].code : `${cm.length} เบอร์`}</span>
                      : <b>✓</b>; })()}</td>
                    <td className="r">{left <= 0 && hwComing(h).length ? (subsAllSel(hwComing(h)) && hwComing(h).every((x) => x.kind !== "panel") ? <span className="rw-muted small">เลือกซับแล้ว ✓</span> : <button type="button" className="btn btn-ghost btn-sm" data-testid="rl-hw-pick" onClick={() => pickComing(hwComing(h))} title="เลือกแผง / ซับที่อุปกรณ์นี้ติดอยู่ ให้ปล่อยในล็อตนี้ (อุปกรณ์ออกในใบเบิกล็อตนี้เลย)">ปล่อยพร้อม{hwComing(h).some((x) => x.kind === "panel") ? "แผง" : "ซับ"}</button>) : left > 0 ? <input className="input rw-cell rl-qty" type="number" min="0" max={hwQ(h, left)} step={step} value={on ? hwQ(h, cur) : ""} placeholder={nlen(Math.round(hwQ(h, left) * 100) / 100)} onChange={(e) => setHw(h, e.target.value)} aria-label={`จำนวนเบิก ${h.code}`} /> : null}</td>
                  </tr>); })}</tbody>
              </>
            ) : sheet.kind === "panel" && tab !== "__none" ? (
              <>
                <thead><tr><th style={{ width: 36 }} /><th title="ที่อยู่ของแผง (ตำแหน่งติดตั้ง) — 1 ที่อยู่ = 1 แผง = 1 QR">ADDRESS</th><th title="แบบแผงที่ใช้กับที่อยู่นี้">UNIT</th><th title="✓ = แบบแผงนี้มี BOM ในใบแล้ว (ปล่อยได้)">BOM</th><th title="ปล่อยแล้วในล็อตไหน / ยังไม่ปล่อย (ติ๊กเพื่อปล่อยรอบนี้)">สถานะ</th></tr></thead>
                <tbody>{rows.slice(0, 600).map((u) => { const a = String(u.addr).toUpperCase(); const done = rel.addrLot.get(a); const cx = need.cancelledAddr[a]; const on = sel.addrs.has(a); return (
                  <tr key={a} className={`${on ? "rl-sel" : ""} ${done || cx ? "rl-done" : ""} ${cx ? "rl-cancelrow" : ""}`}>
                    <td><input type="checkbox" checked={on} disabled={!!done || !!cx} onChange={(e) => toggleAddr([a], e.target.checked)} aria-label={`เลือก ${a}`} /></td>
                    <td className="rw-mono"><b className={cx ? "rl-cx" : ""}>{a}</b>{cx ? <> <Pill tone="bad">ยกเลิก {cx}</Pill></> : null}</td><td className="rw-mono">{u.unit}</td>
                    <td>{findKey(plan.bom.panels, u.unit) ? <Pill tone="ok">✓</Pill> : <Pill tone="warn">ไม่มี BOM</Pill>}</td>
                    <td>{done ? <Pill tone="info" title="ปล่อยแล้ว">{done}</Pill> : cx ? <span className="rl-cxq small">ยกเลิกแล้ว</span> : <span className="rw-muted small">ยังไม่ปล่อย</span>}</td>
                  </tr>); })}</tbody>
              </>
            ) : (
              <>
                <thead><tr><th style={{ width: 36 }} /><th className="r" title="ลำดับในตาราง">NO.</th><th title="เบอร์พาร์ท / ซับ">CODE</th><th title="ชื่อ / รายละเอียดจากแบบ">DESCRIPTION</th><th className="r" title="ความยาวตัดต่อชิ้น (มม.)">LENGTH (mm.)</th><th className="r" title="จำนวนที่ต้องใช้ทั้งใบ">{sheet.kind === "part" ? "TOTAL QTY" : "SUB QTY."}</th>{sheet.kind === "part" ? <th title="รหัสวัตถุดิบ (INV) ที่ใช้ตัด">MATERIAL</th> : <th title="หน่วยนับ">UOM</th>}<th title={sheet.kind === "part" ? "ใบงานที่พาร์ทนี้จะไปอยู่ (เปลี่ยนได้ที่นี่)" : "งานของซับ = ใบงานที่จะส่งไป · ซับหนึ่งเบอร์ไปได้หลายใบ"}>{sheet.kind === "part" ? "ส่งไปใบ" : "งาน (ติ๊กได้หลายงาน)"}</th><th title="จำนวนที่ปล่อยไปแล้ว และล็อตที่ปล่อย">ปล่อยแล้ว</th><th className="r" title="จำนวนที่ยังไม่ได้ปล่อย = ต้องใช้ทั้งใบ − ปล่อยแล้ว">รอปล่อย</th><th className="r" title="จำนวนที่จะปล่อยในล็อตนี้ — ติ๊กแถวแล้วพิมพ์แก้ได้ (ไม่เกินที่เหลือ)">ปล่อยรอบนี้</th></tr></thead>
                <tbody>{rows.slice(0, 600).map((r, ri) => {
                  const kind = sheet.kind === "part" ? "part" : "sub"; const m = kind === "sub" ? sel.subs : sel.parts;
                  const left = leftOf(r.code, r.qty); const cur = m.get(r.code) || 0; const on = cur > 0;
                  return (
                    <tr key={r.code} className={`${on ? "rl-sel" : ""} ${left <= 0 ? "rl-done" : ""} ${r.cancelled ? "rl-cancelrow" : ""}`}>
                      <td><input type="checkbox" checked={on} disabled={left <= 0} onChange={(e) => setQty(kind, r.code, r.qty, e.target.checked ? left : 0, true)} aria-label={`เลือก ${r.code}`} /></td>
                      <td className="r rw-muted">{ri + 1}</td>
                      <td className="rw-mono"><Code code={r.code} cancel={!!r.cancelled} added={r.added} />{isStar(r.code) ? <> <Pill tone="warn">*</Pill></> : r.cat === "SITE ITEM" ? <> <Pill tone="warn">SITE ITEM</Pill></> : r.siteQty ? <> <Pill tone="warn" title={`${nf(r.siteQty)} ชิ้นในจำนวนนี้เป็น Site Item ส่งไซต์ (เพิ่มจากแบบ)`}>SITE ITEM +{nf(r.siteQty)}</Pill></> : null}</td>
                      <td className="rl-desc"><span>{r.d}</span></td>
                      <td className="r rw-num">{r.l ? nlen(r.l) : ""}</td>
                      <td className="r"><ModQty orig={r.orig} cur={r.qty} ver={r.modVer} cancel={!!r.cancelled} /></td>
                      {kind === "part" ? <td className="rw-mono rt-inv">{r.inv || (pdfCodes && !pdfCodes.has(dwgKey(r.code)) ? <Pill tone="warn" title="ยังไม่มีแบบ PDF ของเบอร์นี้ในคลังโปรเจค — ระบบอ่านวัสดุจากแบบ จึงยังไม่รู้วัสดุ · อัปแบบที่หน้า “ซับ / พาร์ท ของโปรเจค” หรือใส่วัสดุที่แท็บ Total Part (ช่อง MATERIAL)">ขาด PDF</Pill> : null)}</td> : <td className="rw-muted small">SET</td>}
                      <td>{kind === "part" ? (
                        <select className="select rw-cellsel rl-dest" value={r.dest} onChange={(e) => setDest(r.code, e.target.value)} aria-label={`ส่ง ${r.code} ไป`}>
                          {PART_DESTS.map((d) => <option key={d} value={d}>{destLabel(d)}</option>)}
                        </select>
                      ) : (
                        <span className="rw-procs">{PROCS.map((p) => { const pon = r.procs.includes(p); return <label key={p} className={`rw-proc ${pon ? "on" : ""}`}><input type="checkbox" checked={pon} onChange={(e) => setProc(r.code, p, e.target.checked)} />{SUB_SHORT[p]}</label>; })}</span>
                      )}</td>
                      <td className="rl-donecell">{doneOf(r.code) ? <><b>{nlen(doneOf(r.code))}</b> {lotsChip(r.code)}</> : ""}{otherOf(rel, r.code) ? <Pill tone="ok" title={`ปล่อยไว้แล้วใน ${otherOf(rel, r.code).ros.join(", ")} ${nf(otherOf(rel, r.code).qty)} — ใช้เป็นเบอร์ลูก ไม่ต้องปล่อยใหม่`}>ใช้ของ {otherOf(rel, r.code).ros.join(", ")}</Pill> : null}</td>
                      <td className="r"><b>{left > 0 ? nlen(left) : "✓"}</b></td>
                      <td className="r">{left > 0 ? <input className="input rw-cell rl-qty" type="number" min="0" max={left} step="1" value={on ? cur : ""} placeholder={nlen(left)} onChange={(e) => setQty(kind, r.code, r.qty, e.target.value)} aria-label={`จำนวนปล่อย ${r.code}`} /> : null}</td>
                    </tr>); })}</tbody>
              </>
            )}
          </table>
          {rows.length > 600 ? <div className="rw-muted small" style={{ padding: 10 }}>แสดง 600 จาก {nf(rows.length)} — ค้นหาเพื่อดูที่เหลือ (ปุ่มเลือกทั้งหมดเลือกครบ)</div> : null}
          {!rows.length ? <div className="rw-muted small" style={{ padding: 14 }}>ไม่มีรายการในใบนี้</div> : null}
        </div>
        {warns.length ? <div className="rl-warns">{warns.map((w, i) => <div key={i} className={`rw-msg ${w[0] === "block" ? "bad" : w[0] === "info" ? "info" : "warn"}`}>{w[0] === "block" ? "✗" : w[0] === "info" ? "ℹ" : "⚠"} {w[1]}</div>)}
          {stops.length ? <label className="rw-check rl-ack" title="เรื่องที่ทำให้นับของ / วัตถุดิบผิด — ติ๊กเมื่อตรวจแล้วและตั้งใจปล่อยทั้งที่ยังไม่ครบ (ระบบจะถามยืนยันอีกครั้งตอนกดปล่อย)"><input type="checkbox" checked={readyAck} onChange={(e) => setReadyAck(e.target.checked)} /> {`ตรวจแล้ว — ปล่อยทั้งที่ยังไม่ครบ (${stops.length} เรื่องข้างบน)`}</label> : null}</div> : null}
        {err.length ? <div className="rw-msg bad">✗ บันทึกไม่สำเร็จ — {err.join(" · ")}</div> : null}
        <div className="rl-dr-foot">
          <div className="rl-sum">
            <b>ล็อต {lotNo}:</b> แผง {nf(nPanel)} · ซับ {nf(nSub)} เบอร์ ({nf(subSets)} SET) · พาร์ท {nf(nPart)} เบอร์ ({nf(partPcs)} ชิ้น){nHw ? <> · อุปกรณ์ {nf(nHw)} รายการ <small className="rw-muted">(ไม่มี QR)</small></> : null}
            {bySheetSel.length || nHw ? <div className="rl-sum-chips">{bySheetSel.map(([s, n]) => <Pill key={s.k} tone={s.kind === "sub" ? "sub" : s.kind === "panel" ? "panel" : "part"}>{s.label} {n}</Pill>)}{nHw ? <Pill tone="muted">ACCESSORIES {nHw}</Pill> : null}</div> : <div className="rw-muted small">ยังไม่ได้เลือกอะไร</div>}
          </div>
          <div className="rl-foot-btns">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={!!busy}>ยกเลิก</button>
            <button type="button" className="btn btn-accent" onClick={save} disabled={blocked || !!busy}>{busy || (lr.length ? `${intoLot ? "เพิ่มเข้า" : "ปล่อย"} ${lotNo} + สร้าง QR${nHw ? " + ใบเบิก" : ""}` : nHw ? `เบิกอุปกรณ์ ${intoLot ? "เพิ่มเข้า " : ""}${lotNo} (ไม่มี QR)` : "เลือกรายการที่จะปล่อยก่อน")}</button>
          </div>
        </div>
      </aside>
    </>
  );
}

// ══ Modify Release (แผงด้านขวา) ══
//   แก้ยอดต้องใช้ / ยกเลิกเบอร์ / ยกเลิกที่อยู่ (แผงที่ยังไม่ปล่อย) / เพิ่มเบอร์ใหม่ — 1 ครั้ง = 1 เลข M (M-001 …)
//   ของที่ปล่อยไปแล้วเกินยอดใหม่ → ลด/ยกเลิกในล็อตให้เอง (ล็อตล่าสุดก่อน) ผ่าน Modify เดิมของระบบ · จำนวนเดิมขีดฆ่าไว้ · เบอร์ที่ยกเลิกเป็นสีแดง
function AttachPdf({ file, onPick, disabled }) {
  const ref = useRef(null);
  return (
    <span className="rl-attach">
      <input ref={ref} type="file" accept="application/pdf,.pdf" hidden data-testid="attach-pdf-input" onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) onPick(f); }} />
      {file ? <><span className="rw-muted small" title={file.name}>📎 {file.name}</span><button type="button" className="rl-x" aria-label="เอาไฟล์แนบออก" onClick={() => onPick(null)}>×</button></>
        : <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} title="แนบไฟล์แบบ PDF เป็นแบบอ้างอิง (เก็บบนเซิร์ฟเวอร์ในวง LAN)" onClick={() => ref.current?.click()}>แนบ PDF</button>}
    </span>
  );
}
function ModifyDrawer({ plan, need, rel, api, user, onClose, onSaved, addOnly = false, onAdded = null, initialFiles = null, init = null, onConflict = null, only = null, plans = [] }) {
  // ★ 2026-12-03 only = ใบ Modify อ้างถึงหลายใบ แยกมาแล้ว → ใบนี้รับเฉพาะเบอร์ของใบนี้ (รายการในใบ + แบบที่วาง)
  // ★ 2026-12-03 ผู้ใช้: "เข้าไปใน release อื่นๆ แล้ว วางModify ได้ด้วยไหม" — วางใบหลายใบที่หน้า Modify ของใบเดียว = แยกให้เหมือนกัน (autoOnly)
  const autoOnly = useRef(null);
  const onlyHas = (c) => { const o = only || autoOnly.current; return !o || o.only.some((x) => NC(x) === NC(c) || baseOf(x) === baseOf(c)); };
  const scopeOf = async (o) => {
    // ★ 2026-12-11 ผู้ใช้: "ใบปะ reference ใส่ไม่ครบทุก P" → ใบอ้างใบเดียวก็แยก · หาจากทุกใบของโปรเจค (เบอร์ที่ปล่อยอยู่ใบอื่น → ใบนั้น)
    const refs = o && o.refRos && o.refRos.length ? o.refRos : o && o.refRo ? [o.refRo] : [];
    if (only || addOnly || !o || o.kind !== "modify" || !refs.length) return null;
    const ro0 = (p) => roKey(String(p.ro).split(".")[0]);
    if (!refs.some((r) => refRoKey(r) === ro0(plan))) return null;   // ใบนี้ไม่อยู่ในที่อ้างถึง → เตือน "เปิดใบถูกไหม" ตามเดิม
    const cands = (plans || []).filter((p) => p.id !== plan.id && p.projectId === plan.projectId && p.status !== "cancelled" && p.kind !== "lib" && p.kind !== "draft");
    cands.push(plan);
    let relRos = null; try { relRos = api.releasedRosOf ? await api.releasedRosOf(plan.projectId, o.items.map((i) => i.code)) : null; } catch { relRos = null; }
    const sp = splitModify(o.items, cands, relRos, new Set(refs.map(refRoKey)));
    if (refs.length === 1 && sp.groups.every((g) => g.plan.id === plan.id)) return null;   // ทุกเบอร์อยู่ใบนี้ = เหมือนเดิม
    const mine = sp.groups.find((g) => g.plan.id === plan.id);
    return { only: [...(mine ? mine.items : []), ...sp.none].map((i) => i.code), split: sp.groups.map((g) => `${g.plan.ro}: ${g.items.length} เบอร์`).join(" · "), others: sp.groups.filter((g) => g.plan.id !== plan.id).map((g) => ({ ro: g.plan.ro, codes: g.items.map((i) => i.code) })), none: sp.none.map((i) => i.code) };
  };
  // ★ 2026-11-09 addOnly = "เพิ่มรายการ" — เพิ่มเบอร์/Site Item/อุปกรณ์ที่ยังไม่มีในใบ โดยไม่นับเป็น Modify (ไม่มีเลข M · ไม่ลงประวัติ Modify)
  // ★ 2026-11-12 S4: เปิดที่แท็บที่มีของที่แก้ (เดิม init.bchg = {} ก็ถือว่ามี → เปิดแท็บ "ซับ" ว่าง ผู้ใช้คิดว่าค่าหาย)
  const [sheetOpen, setSheetOpen] = useState(false);   // ★ 2026-11-17 ตารางใบ Modify ย่อไว้เมื่อครบทุกแถว
  const topRef = useRef(null);
  const [tab, setTab] = useState(() => {
    if (addOnly) return "add";
    if (!init) return "part";
    if ((init.bchg && Object.keys(init.bchg).length) || (init.badds && init.badds.length)) return init.bscope === "panel" ? "bom" : "sub";
    const kinds = [...Object.keys(init.chg || {}).map((k) => k.split("|")[0]), ...(init.matChg || []).map((x) => x.kind || "part")];
    return kinds.length && kinds.every((k) => k === "sub") ? "sub" : "part";
  });
  const [q, setQ] = useState("");
  const [onlyChg, setOnlyChg] = useState(false);
  const [chg, setChg] = useUndoState(() => (init && init.chg) || {}, { label: "Modify: จำนวน / ยกเลิก" });
  useEffect(() => pushUndoGate(), []);                 // "part|CODE" → { type: "qty"|"cancel", qty }
  const [addrs, setAddrs] = useUndoState(() => new Set(), { label: "Modify: ยกเลิกที่อยู่" });  // ที่อยู่ที่จะยกเลิก
  const [adds, setAdds] = useUndoState(() => (init && init.adds) || [], { label: "Modify: เพิ่มเบอร์", coalesceMs: 800 });   // ★ 2026-11-17 init.adds = เปลี่ยนเบอร์จากตาราง (ยกเลิกเดิม + เพิ่มใหม่)
  // ★ 2026-11-10 เปลี่ยนวัสดุผ่าน Modify: วางแบบพาร์ท Rev ใหม่ที่ INV.CODE ต่างจากเดิม → เสนอเป็นรายการ "เปลี่ยนวัสดุ" (ติ๊กออกได้) · บันทึกเป็น matOv ของแผน
  const [matChg, setMatChg] = useState(() => (init && init.matChg) || []);   // ★ เปลี่ยนจากแบบ: [{ id, code, kind:"part"|"sub", field:"mat"|"len", from, to, file, on }]
  const [found, setFound] = useState([]);     // ★ 2026-11-10 สรุปทุกอย่างที่เทียบเจอจากแบบที่วาง (โชว์รวมที่เดียว) [{ code, what, from, to, where, tone }]
  const [bscope, setBscope] = useState((init && init.bscope) || "sub");          // แก้ BOM ลูกของ: ซับ / แผง
  const [bowner, setBowner] = useState((init && init.bowner) || "");
  const [bchg, setBchg] = useUndoState(() => (init && init.bchg) || {}, { label: "Modify: BOM ลูก", coalesceMs: 800 });                 // "scope|owner|idx" → { type:"qty"|"cancel"|"replace", qty, newCode }
  const [badds, setBadds] = useUndoState(() => (init && init.badds) || [], { label: "Modify: เพิ่มลูกใน BOM", coalesceMs: 800 });               // ลูกที่เพิ่มเข้า BOM ซับ/แผง
  const [bform, setBform] = useState({ kind: "part", code: "", qty: "", d: "" });
  const blankForm = { kind: "part", code: "", d: "", qty: "", l: "", inv: "", dm: "", dest: "CUTTING", procs: "ยิง", u: "pcs." };
  const destVal = (o) => (o.cat === "SITE ITEM" ? "SITE ITEM" : o.dest);   // Site Item = หมวดของแถว (ไม่ใช่ใบงาน) · ใบงานคิดตอนบันทึกจากเบอร์ / INV
  const destPatch = (v) => (v === "SITE ITEM" ? { cat: "SITE ITEM" } : { cat: undefined, dest: v });
  const [form, setForm] = useState(blankForm);
  // ★ 2026-12-04 ผู้ใช้: "ให้คลิกขวา เพิ่มแถว ได้ไหม" — คลิกขวาที่ตาราง → เพิ่มแถวว่าง (พิมพ์ในแถวได้เลย แบบ Excel) / แก้ / ยกเลิก / ลบแถว
  const menu = useRowMenu();
  const nid = () => "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const addBlank = (kind = "part", after = null) => { setTab("add"); setAdds((xs) => { const n = [...xs]; n.splice(after == null ? n.length : after + 1, 0, { ...blankForm, kind, _new: nid() }); return n; }); };
  const addBlankKid = (scope, owner, after = null) => setBadds((xs) => { const n = [...xs]; n.splice(after == null ? n.length : after + 1, 0, { kind: "part", code: "", qty: "", d: "", scope, owner, _new: nid() }); return n; });
  const [reason, setReason] = useState(() => (init && init.reason) || "");
  const [date, setDate] = useState(todayYmd());
  const [verRaw, setVerRaw] = useState("");
  const [lim, setLim] = useState({ s: "loading", limits: new Map(), next: 0 });
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [review, setReview] = useState(null);   // ★ 2026-11-30 ข้อ 5: ตารางก่อน-หลัง + ผลต่อล็อต ก่อนบันทึก Modify (แทนข้อความสั้นในกล่องยืนยัน)
  useEffect(() => {
    let alive = true;
    api.lotLimits(plan, rel.lots.map((l) => l.no))
      .then((r) => { if (alive) setLim({ s: "ok", limits: r.limits || new Map(), next: r.nextNo || 0 }); })
      .catch((e) => { if (alive) setLim({ s: "err", limits: new Map(), next: 0, err: String(e?.message || e) }); });
    return () => { alive = false; };
  }, [api, plan, rel.lots]);
  // ★ 2026-11-12 ผู้ใช้: "กด ESC แล้วเด้งออกเลย ยังไม่ได้ save" → มีที่แก้ค้าง = ถามก่อนปิด · Esc ในช่องพิมพ์ / ดรอปดาวน์ = ไม่ปิด
  const dirtyRef = useRef(false);
  const tryClose = async () => {
    if (busy) return;
    if (dirtyRef.current && !(await askConfirm({ title: "ปิดโดยไม่บันทึก?", message: "มีรายการที่แก้ไว้ยังไม่ได้บันทึก — ปิดแล้วจะหายทั้งหมด", tone: "danger", confirmText: "ปิด ไม่บันทึก", cancelText: "กลับไปแก้ต่อ" }))) return;
    onClose();
  };
  useEffect(() => { const k = (e) => { if (e.key !== "Escape" || busy) return; const t = e.target; if (t && t.closest && t.closest("input, select, textarea")) return; if ([...document.querySelectorAll("[role=dialog][aria-modal=true]")].some((d) => !d.classList.contains("rl-drawer"))) return; e.preventDefault(); tryClose(); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); });

  const autoNo = nextModNo(plan, lim.next);
  const no = parseInt(verRaw, 10) > 0 ? parseInt(verRaw, 10) : autoNo;
  const ver = modVer(no);
  const key = (kind, code) => `${kind}|${code}`;
  const changes = useMemo(() => Object.entries(chg).map(([k, v]) => { const i = k.indexOf("|"); return { kind: k.slice(0, i), code: k.slice(i + 1), type: v.type, qty: v.qty }; })
    .filter((c) => c.type === "cancel" || (c.type === "qty" && String(c.qty).trim() !== "" && Number(c.qty) >= 0)), [chg]);
  const bomCol = (scope) => (scope === "panel" ? plan.bom.panels : plan.bom.subs);
  const edits = useMemo(() => {
    const out = [];
    for (const [k, v] of Object.entries(bchg)) {
      const [scope, owner, idx] = k.split("|"); const o = bomCol(scope)[findKey(bomCol(scope), owner)]; const it = o && o.items[Number(idx)]; if (!it) continue;
      const orig = it[6] != null ? it[6] : it[2];
      if (v.type === "cancel") out.push({ scope, owner, idx: Number(idx), type: "cancel", kind: it[0], code: it[1], before: it[2] });
      else if (v.type === "qty" && String(v.qty).trim() !== "" && Number(v.qty) >= 0 && Number(v.qty) !== it[2]) out.push({ scope, owner, idx: Number(idx), type: "qty", kind: it[0], code: it[1], before: it[2], qty: Number(v.qty), orig });
      else if (v.type === "replace" && String(v.newCode || "").trim() && NC(v.newCode) !== NC(it[1])) out.push({ scope, owner, idx: Number(idx), type: "replace", kind: it[0], code: it[1], before: it[2], newCode: v.newCode.trim().toUpperCase(), qty: String(v.qty ?? "").trim() === "" ? it[2] : Number(v.qty) });
    }
    for (const a of badds) if (String(a.code || "").trim() && Number(a.qty) > 0) out.push({ scope: a.scope, owner: a.owner, type: "add", kind: a.kind, code: a.code, qty: Number(a.qty), d: a.d, ...(a.u ? { u: a.u } : {}), ...(a.ownerD != null ? { ownerD: a.ownerD } : {}), ...(a.ownerL != null ? { ownerL: a.ownerL } : {}), before: 0 });
    return out;
  }, [bchg, badds, plan]);
  const bomFx = useMemo(() => (edits.length ? bomEditEffects(plan, edits) : { changes: [], adds: [] }), [plan, edits]);
  // ★ 2026-12-08 ผู้ใช้ (A10042 P-005 M-006): เพิ่มซับใหม่เข้าแผงแต่ซับยังไม่มีลูก → ยอดพาร์ทลูกของซับนั้นไม่ถูกนับ (ไม่มีใครเห็น) → เตือนก่อนบันทึก
  const noBomSubs = bomFx.after ? edits.filter((e) => e.type === "add" && e.kind === "sub").map((e) => e.code)
    .filter((c, i, a) => a.findIndex((x) => NC(x) === NC(c)) === i && !bomFx.after.subs.some((s) => NC(s.code) === NC(c) && s.hasBom)) : [];
  const manualCodes = new Set(changes.map((c) => NC(c.code)));
  const derivedChanges = bomFx.changes.filter((c) => !manualCodes.has(NC(c.code)));
  const derivedSet = new Set([...derivedChanges.map((c) => NC(c.code)), ...bomFx.adds.map((a) => NC(a.code))]);
  const ops = useMemo(() => modifyOps(need, rel, [...changes, ...derivedChanges], lim.limits, (init && init.preferLot) || null), [need, rel, changes, derivedChanges.length, bomFx, lim.limits]);
  const itemOf = (code) => ops.items.find((x) => NC(x.code) === NC(code));
  const errOf = (code) => ops.errors.find((e) => e.startsWith(code + ":"));
  const noop = (c) => { const r = (c.kind === "sub" ? need.subs : need.parts).find((x) => NC(x.code) === NC(c.code)); return c.type === "qty" && r && Number(c.qty) === r.qty; };
  const realChanges = changes.filter((c) => !noop(c));
  // ★ 2026-12-08 ผู้ใช้ "M-006 สิ ดูใบปะ" (A10042 P-005: M-006 ทดสอบถูกย้อน → ล็อตยังจำเลข 6) — เลขที่ล็อตใช้แล้วห้ามซ้ำเฉพาะ M ที่ต้องแก้ล็อต (ฐานข้อมูลเก็บเลข M ต่อล็อต)
  //   M ที่แก้แค่ใบหลัก (เพิ่มจำนวน / เพิ่มลูก ไม่ลดของที่ปล่อยแล้ว) ใช้เลขตามใบ Modify ได้ · เลขที่ยังใช้อยู่ในใบ (ไม่ได้ย้อน) ห้ามซ้ำเหมือนเดิม
  const verErr = (plan.mods || []).some((m) => m.no === no) ? `${ver} มีอยู่แล้ว — ใช้เลขอื่น` : no < lim.next && ops.lotOps.size > 0 ? `ล็อตบางล็อตใช้ถึง ${modVer(lim.next - 1)} แล้ว — M ที่แก้ของในล็อตต้องใช้ ${modVer(autoNo)} ขึ้นไป` : "";
  const lotTouched = [...ops.lotOps.entries()].map(([lot, list]) => ({ lot, n: list.length, qr: list.reduce((s, o) => s + (o.type === "cancel" ? o.before - o.after : o.n), 0) }));
  // ★ 2026-11-12 ผู้ใช้: office แก้ / ลด / ยกเลิกของที่ปล่อยแล้วผ่าน Modify ได้ (ฝั่ง DB apply_release_modify รับ office อยู่แล้ว) — เหลือแค่ role ที่ไม่ใช่ออฟฟิศ
  const needAdmin = ops.lotOps.size > 0 && user && user.role && !["admin", "office", "supervisor"].includes(user.role);
  const matOn = matChg.filter((x) => x.on);
  const isMatRow = (f) => f.what === "วัสดุ (INV)" || f.what === "ความยาว" || f.what === "ความยาวซับ" || f.what === "สี (FINISH)";
  const askRow = (f) => !!f.act || (isMatRow(f) && matChg.some((x) => (x.id || `${NC(x.code)}|${x.field || "mat"}`) === `${NC(f.code)}|${f.what === "วัสดุ (INV)" ? "mat" : f.what === "สี (FINISH)" ? "fin" : "len"}`));
  const undecided = addOnly ? 0 : found.filter((f) => askRow(f) && !f.dec).length;
  // ★ 2026-12-10 ทดสอบจริง M-008: วางแบบพาร์ท MAL119 (ไม่มีในใบ) พร้อมแบบซับที่เพิ่ม MAL119 เป็นลูกใหม่ → ระบบขอ "ใส่จำนวนเบอร์ใหม่" (บันทึกไม่ได้)
  //   ทั้งที่จำนวนมาจาก BOM ซับแล้ว · ใส่เพิ่ม = นับซ้ำ → เบอร์ที่วางจากแบบ (ยังไม่ใส่จำนวน) และเป็นลูกใหม่ใน BOM รอบนี้ = ไม่ต้องใส่จำนวน · ไม่บันทึกเป็นเบอร์เพิ่มแยก
  const viaBom = (a) => !addOnly && a.fromPdf && !(Number(a.qty) > 0) && bomFx.adds.some((x) => NC(x.code) === NC(a.code));
  const addsQ = adds.filter((a) => !viaBom(a));
  const nChange = realChanges.length + addrs.size + addsQ.length + edits.length + matOn.length;
  const [sheet, setSheet] = useState(null);   // ★ 2026-12-04 ย้ายขึ้นมา (revOnly / blockers ใช้)
  // ★ 2026-12-04 ผู้ใช้ (A10042 M-005): ใบ Modify แก้แค่ Rev + แบบเป็นสแกน (ไม่มีจำนวน / ความยาวให้แก้) → บันทึกได้ = บันทึก Rev ตามใบ Modify
  //   (หน้า Release โชว์ Rev ตามใบ Modify · ล็อต / QR ไม่เปลี่ยน)
  const revOnly = !nChange && !!sheet && sheet.kind === "modify" && (sheet.items || []).some((it) => String(it.rev || "").trim());
  dirtyRef.current = nChange > 0 || !!reason.trim() || found.length > 0;
  const formErr = !form.code.trim() ? "" : (form.kind !== "hw" && need.parts.concat(need.subs).some((x) => NC(x.code).replace(/\s+/g, "") === NC(form.code).replace(/\s+/g, ""))) || adds.some((a) => NC(a.code).replace(/\s+/g, "") === NC(form.code).replace(/\s+/g, "")) ? "เบอร์นี้มีอยู่แล้ว — ใช้ “แก้จำนวน” แทน" : !(Number(form.qty) > 0) ? "ใส่จำนวน" : "";
  // ★ 2026-11-18 sim-test S3: เบอร์ใหม่รับจำนวนทศนิยม (2.5) / ความยาวติดลบ (−5) / 1e9 แล้วบันทึกลงจริง → กันไว้ก่อนบันทึก
  const addErrs = adds.flatMap((a) => { const q = Number(a.qty), l = a.l === "" || a.l == null ? null : Number(a.l); const e = [];
    if (q > 0 && a.kind !== "hw" && !Number.isInteger(q)) e.push(`${a.code}: จำนวนต้องเป็นจำนวนเต็ม (ใส่ ${a.qty})`);
    if (q > 100000) e.push(`${a.code}: จำนวนมากเกินไป (${a.qty})`);
    if (a._new && String(a.code || "").trim()) { const k = NC(a.code).replace(/\s+/g, ""); const same = (c) => NC(c).replace(/\s+/g, "") === k;
      if (a.kind !== "hw" && need.parts.concat(need.subs).some((x) => same(x.code))) e.push(`${a.code}: มีในใบอยู่แล้ว — ใช้ “แก้จำนวน” แทน`);
      else if (adds.filter((x) => same(x.code)).length > 1) e.push(`${a.code}: เพิ่มซ้ำ 2 แถว`); }
    if (a.kind !== "hw" && l != null && (!Number.isFinite(l) || l <= 0 || l > 30000)) e.push(`${a.code}: ความยาวต้องมากกว่า 0 และไม่เกิน 30,000 มม. (ใส่ ${a.l})`);
    return e; });
  // ★ 2026-12-08 ผู้ใช้ (A10042 P-005 MTG01-5001 OLD → พิมพ์ใหม่ REV. เดิม): "เป็นการอัพเดท ไม่ใช่ modify" · "แก้ไม่ให้เกิดขึ้นอีก"
  //   ลูกในแผง / ซับที่แก้ตามแบบ REV. เท่าเดิม (และใบ Modify ไม่ได้สั่งเบอร์นั้น) = อัปเดต BOM ของใบ ไม่ใช่ M
  //   ปนกับการแก้อื่น / ลดของที่ปล่อยแล้ว → ต้องแยกบันทึก หรือกด "นับเป็น M" เอง
  const onSheetM = (c) => !!sheet && sheet.kind === "modify" && (sheet.items || []).some((it) => baseOf(it.code) === baseOf(c));
  // ★ 2026-12-09 ผู้ใช้ (A10042 M-007 "ใส่แล้วไม่ได้"): ประกาศก่อน updEdits — เดิมประกาศทีหลัง → เลือก "ใช้ตามแบบ" กับจุดแก้ BOM แล้วหน้าต่างพัง (Cannot access 'sameRev' before initialization)
  const [sameRev, setSameRev] = useState({});
  const [forceM, setForceM] = useState(false);   // ★ 2026-12-09 ย้ายขึ้นมาด้วย (asUpdate / blockers ใช้ก่อนบรรทัดเดิม — พังเมื่อมีจุดแก้ REV. เดิม)
  const updEdits = addOnly ? [] : edits.filter((e) => !!sameRev[`${e.scope}|${NC(e.owner)}`] && !onSheetM(e.owner));
  const updOwners = [...new Set(updEdits.map((e) => e.owner))];
  const mixedUpd = updEdits.length > 0 && (updEdits.length < edits.length || realChanges.length > 0 || addrs.size > 0 || adds.length > 0 || matOn.length > 0 || ops.lotOps.size > 0);
  const asUpdate = updEdits.length > 0 && !mixedUpd && !forceM;
  const blockers = addOnly ? [
    !adds.length && "ยังไม่ได้เพิ่มอะไร",
    adds.some((a) => !String(a.code || "").trim()) && `ใส่ Code อีก ${adds.filter((a) => !String(a.code || "").trim()).length} แถว (หรือลบแถวว่าง)`,
    adds.some((a) => !(Number(a.qty) > 0)) && `ใส่จำนวนเบอร์ใหม่ ${adds.filter((a) => !(Number(a.qty) > 0)).length} เบอร์`,
    ...addErrs,
  ].filter(Boolean) : [
    undecided > 0 && `เลือก "ใช้ตามแบบ" หรือ "คงเดิม" อีก ${undecided} จุด (แถวสีเหลือง)`,
    !nChange && !undecided && !revOnly && "ยังไม่ได้แก้อะไร",
    adds.some((a) => !String(a.code || "").trim()) && `ใส่ Code อีก ${adds.filter((a) => !String(a.code || "").trim()).length} แถว (หรือลบแถวว่าง)`,
    badds.some((a) => !String(a.code || "").trim() || !(Number(a.qty) > 0)) && `ลูกที่เพิ่มยังไม่ครบ ${badds.filter((a) => !String(a.code || "").trim() || !(Number(a.qty) > 0)).length} แถว (ใส่เบอร์ + จำนวน/ชุด หรือลบแถว)`,
    addsQ.some((a) => !(Number(a.qty) > 0)) && `ใส่จำนวนเบอร์ใหม่ ${addsQ.filter((a) => !(Number(a.qty) > 0)).length} เบอร์`,
    ...addErrs.filter((e) => !adds.some((a) => viaBom(a) && String(e).startsWith(`${a.code}:`))),
    !asUpdate && verErr,
    mixedUpd && !forceM && `แบบ ${updOwners.join(", ")} REV. ไม่ได้เปลี่ยน = อัปเดต (ไม่นับ M) แต่รอบนี้${ops.lotOps.size ? "ลดของที่ปล่อยแล้ว" : "มีการแก้อื่น"}ด้วย — บันทึกอัปเดตแยก (เอาการแก้อื่นออกก่อน) หรือกด "นับเป็น M"`,
    ops.errors.length && `${ops.errors.length} รายการลดไม่ได้ (ดูแถวสีแดง)`,
    needAdmin && "แก้ของที่ปล่อยแล้ว (ลด/ยกเลิกในล็อต) ต้องเป็นออฟฟิศหรือแอดมิน",
    lim.s === "loading" && ops.lotOps.size && "กำลังโหลดยอดที่ทำแล้วของล็อต…",
  ].filter(Boolean);
  // ★ 2026-11-17 สิ่งที่เหลือก่อนบันทึก — กดแล้วพาไปจุดนั้น
  const focusIn = (el) => { if (!el) return false; el.scrollIntoView({ block: "center", behavior: "smooth" }); const b = el.matches("input,button") ? el : el.querySelector("button,input"); if (b) b.focus({ preventScroll: true }); const tr = el.closest("tr"); if (tr) { tr.classList.remove("rl-flash"); void tr.offsetWidth; tr.classList.add("rl-flash"); setTimeout(() => tr.classList.remove("rl-flash"), 1600); } return true; };
  const goAsk = () => focusIn(topRef.current && topRef.current.querySelector("tr.rl-ask .rl-dec"));
  const goQty = () => { if (focusIn(topRef.current && topRef.current.querySelector("tr.rl-ask input.rl-qty"))) return; setTab("add"); setTimeout(() => focusIn(document.querySelector(".rl-drawer tr.rl-needqty input.rl-qty")), 80); };
  const todos = blockers.map((t) => ({ t, go: /^เลือก "ใช้ตามแบบ"/.test(String(t)) ? goAsk : /^ใส่จำนวนเบอร์ใหม่/.test(String(t)) ? goQty : null }));

  const ql = q.trim().toUpperCase();
  const match = (...xs) => !ql || xs.some((x) => String(x || "").toUpperCase().includes(ql));
  const list = tab === "part" ? need.parts : tab === "sub" ? need.subs : [];
  const rows = list.filter((r) => match(r.code, r.d) && (!onlyChg || chg[key(tab, r.code)]?.type));
  const relQty = (code) => (rel.byCode.get(NC(code)) || { qty: 0 }).qty;
  const setRow = (kind, code, patch) => setChg((c) => { const k = key(kind, code); const nx = { ...(c[k] || {}), ...patch }; const o = { ...c }; if (!nx.type) delete o[k]; else o[k] = nx; return o; });
  const unitRows = plan.units.filter((u) => match(u.addr, u.unit));
  const tabCount = (k) => (k === "addr" ? addrs.size : k === "add" ? adds.length : k === "bom" ? edits.filter((e) => e.scope === "panel").length : realChanges.filter((c) => c.kind === k).length + (k === "sub" ? edits.filter((e) => e.scope === "sub").length : 0) + (k === "part" ? matOn.length : 0));

  // เก็บแบบที่วางไว้ลงคลังโปรเจค — ไม่สำเร็จ = เตือนเฉย ๆ (Modify บันทึกไปแล้ว)
  async function keepDrawings() {
    if (!dropPdfs.current.length || !api.storeLibPdfs) return;
    // ★ 2026-11-12 R7: แบบที่ทุกจุดต่างถูกเลือก "คงเดิม" → ไม่เก็บทับแบบเดิมในคลัง (เดิมเก็บทับ → "ดูแบบ" เปิดแบบที่ไม่ได้ใช้)
    //   จุดต่างของแบบ = รายการในตาราง "เทียบกับแบบ" ที่ต้องเลือก (มี dec) ของเบอร์นี้ (หรือของลูกในแผง/ซับนี้)
    const keepOnly = (d) => {
      const c = NC(d.code);
      const mine = found.filter((f) => f.dec && (String(f.code || "").split(" → ").some((x) => NC(x) === c) || NC(f.where || "").split(" ").includes(c)));
      return mine.length > 0 && mine.every((f) => f.dec === "keep");
    };
    const toStore = dropPdfs.current.filter((d) => !keepOnly(d));
    if (!toStore.length) { dropPdfs.current = []; return; }
    try { await api.storeLibPdfs({ projectId: plan.projectId, projectCode: plan.projectCode, pdfs: toStore, ro: plan.ro }, (m) => setBusy(m)); dropPdfs.current = []; }   // ro = ใบนี้เก็บแบบนี้เอง (เปิดแบบของใบนี้ = ไฟล์นี้)
    catch (e) { console.warn("store drawings", e); try { window.alert("บันทึกแล้ว แต่เก็บไฟล์แบบลงคลังไม่สำเร็จ — ปุ่ม \"ดูแบบ\" ยังเปิดไฟล์เดิม\n" + (e?.message || e)); } catch { /* ignore */ } }
  }
  // แนบแบบ PDF ที่อ่านไม่ได้เป็นไฟล์อ้างอิงของเบอร์ (ลงคลังเดียวกับ "ดูแบบ") — เก็บไม่สำเร็จ (เช่น ต่อเซิร์ฟเวอร์ไม่ได้) = รายการบันทึกไปแล้ว แค่แจ้งเตือน
  async function keepAttached() {
    const att = adds.filter((a) => a._file && a.kind !== "hw" && String(a.code || "").trim()).map((a) => ({ file: a._file.name, kind: a.kind === "sub" ? "sub" : "part", code: a.code.trim().toUpperCase(), _file: a._file, rev: "" }));
    if (!att.length || !api.storeLibPdfs) return;
    try { await api.storeLibPdfs({ projectId: plan.projectId, projectCode: plan.projectCode, pdfs: att, ro: plan.ro }, (m) => setBusy(m)); }
    catch (e) { console.warn("attach pdf", e); try { window.dispatchEvent(new CustomEvent("mls-toast", { detail: { text: "บันทึกรายการแล้ว แต่แนบไฟล์แบบไม่สำเร็จ — แนบไฟล์ได้เฉพาะเมื่อต่อเซิร์ฟเวอร์ในวง LAN", tone: "warn" } })); } catch { /* ignore */ } }
  }
  // ★ 2026-11-12 ผู้ใช้: "ไม่ใส่เหตุผล save ไม่ได้" → เหตุผลไม่บังคับ · เว้นว่าง = ระบบสรุปให้จากสิ่งที่แก้
  const autoReason = () => [realChanges.length && `แก้จำนวน/ยกเลิก ${realChanges.length} เบอร์`, edits.length && `แก้ BOM ${edits.length} จุด`, matOn.length && `เปลี่ยนวัสดุ/ความยาว ${matOn.length} จุด`, addsQ.length && `เพิ่ม ${addsQ.length} เบอร์`, addrs.size && `ยกเลิกแผง ${addrs.size} ที่`, sheet ? `ตามใบ ${sheet.roRaw || sheet.mVer || sheet.file || ""}` : ""].filter(Boolean).join(" · ") || "แก้ไข";
  // ★ 2026-12-08 พาร์ทใหม่ที่ยังไม่มีในใบ → แนบวัสดุ / ความยาว / Finish จากคลังมากับ edit (ตารางในแบบแผงไม่มีวัสดุ) · โหลดคลังไม่ได้ = บันทึกต่อได้
  async function libEdits(list) {
    const newParts = list.filter((e) => (e.type === "add" && e.kind !== "sub") || (e.type === "replace" && e.newCode)).map((e) => (e.type === "add" ? e.code : e.newCode)).filter((c) => c && !findKey((plan.bom || {}).parts || {}, c));
    if (!newParts.length || !api?.loadBomLibrary) return list;
    let out = list;
    try {
      setBusy("ดึงข้อมูลพาร์ทใหม่จากคลัง…");
      const panelCodes = [...new Set((plan.units || []).map((u) => u.unit).filter(Boolean))];
      const lib = await api.loadBomLibrary(plan.projectId, panelCodes.length ? panelCodes : null, undefined, { fallback: true });
      const lp = (c) => { const k = findKey((lib && lib.parts) || {}, c); return k ? libFillOf(lib.parts[k]) : null; };
      out = list.map((e) => { const c = e.type === "add" ? e.code : e.type === "replace" ? e.newCode : null; const f = c && newParts.includes(c) ? lp(c) : null; return f ? { ...e, lib: f } : e; });
    } catch (e) { console.warn("lib fill", e); }
    setBusy("");
    return out;
  }
  // ★ 2026-12-08 อัปเดต (ไม่นับ M): แบบ REV. เดิมที่ตารางลูกเปลี่ยน → แก้ BOM ของใบตรง ๆ + จดใน plan.bomFix (ประวัติ "อัปเดต")
  async function saveUpdate(reasonOut) {
    const list = await libEdits(updEdits);
    const srs = [...new Set(list.map((e) => `${e.scope}|${NC(e.owner)}`))].map((k) => sameRev[k]).filter(Boolean);
    const note = `อัปเดตตามแบบ ${srs.map((x) => `${x.code} (REV. ${x.rev || "-"}${x.plot ? ` · พิมพ์ ${x.plot}` : ""})`).join(", ")} · REV. ไม่ได้เปลี่ยน — ไม่นับ M`;
    const line = (e) => `${e.code}${e.type === "replace" ? ` → ${e.newCode}` : ""} ใน${e.scope === "panel" ? "แผง" : "ซับ"} ${e.owner}: ${e.type === "add" ? `เพิ่ม ${nf(e.qty, 2)}/ชุด` : e.type === "cancel" ? "เอาออก" : e.type === "qty" ? `${nf(e.before, 2)} → ${nf(e.qty, 2)}/ชุด` : "เปลี่ยนเบอร์"}`;
    const fx = [...bomFx.changes.map((c) => { const r = (c.kind === "sub" ? need.subs : need.parts).find((x) => NC(x.code) === NC(c.code)); return `${c.code} ${nf(r ? r.qty : 0)} → ${c.type === "cancel" ? 0 : nf(c.qty)}`; }), ...bomFx.adds.map((x) => `${x.code} +${nf(x.qty)}`)];
    const ok = await askConfirm({ title: `บันทึกเป็นอัปเดต (ไม่นับ M) ของ Release ${plan.ro}?`, message: [note, "", ...list.map((e) => "• " + line(e)), fx.length ? `\nยอดทั้งใบ: ${fx.join(" · ")}` : "", "\nไม่มีเลข M · ล็อตที่ปล่อยแล้วไม่เปลี่ยน · ดูย้อนหลังได้ที่ประวัติ (อัปเดต)"].filter((x) => x !== "").join("\n"), confirmText: "บันทึกอัปเดต", cancelText: "กลับไปแก้" });
    if (!ok) return;
    const entry = { at: new Date().toISOString(), by: user?.name || "", kind: "update", note, reason: reasonOut, ...(srcFiles.length ? { files: srcFiles } : {}),
      items: list.map((e) => ({ what: e.type, code: e.code, scope: e.scope, owner: e.owner, from: e.type === "add" ? 0 : e.type === "replace" ? e.code : e.before, to: e.type === "cancel" ? 0 : e.type === "replace" ? e.newCode : e.qty })) };
    const np = { ...plan, bom: applyBomUpdate(plan.bom, list), bomFix: [...(plan.bomFix || []), entry] };
    setBusy("บันทึก…"); setErr("");
    try { await api.updatePlan(np); await keepDrawings(); setBusy(""); onAdded && onAdded(np, list.length); }
    catch (e) { setBusy(""); setErr(e?.message || String(e)); if (e?.code === "conflict" && onConflict) await onConflict(); }
  }
  async function save() {
    if (blockers.length || busy) return;
    // ★ 2026-12-07 จำนวนที่แก้เอง + หมายเหตุต่อแถว (เช่น "ทาสีหัว F1B") ไปกับเหตุผลของ Modify — ตรวจย้อนหลังรู้ว่าไม่ได้มาจากแบบ
    const ownTxt = found.filter((f) => f.dec === "own").map((f) => `${f.code} ${f.own} (แก้เอง · แบบอ่านได้ ${f.to})`);
    // ★ 2026-12-07 โน้ตเดียวกันหลายเบอร์ (โน้ตในแบบพูดถึง MAL132-5001 A กับ 202SD) → เขียนครั้งเดียว "MAL132-5001 A, 202SD: …"
    const noteBy = new Map(); for (const f of found) { const t = String(f.note || "").trim(); if (!t) continue; const cs = noteBy.get(t) || noteBy.set(t, []).get(t); if (!cs.includes(f.code)) cs.push(f.code); }
    const noteTxt = [...noteBy].map(([t, cs]) => `${cs.join(", ")}: ${t}`);
    const reasonOut = [reason.trim() || autoReason(), ownTxt.length && `แก้เอง: ${ownTxt.join(", ")}`, noteTxt.length && `หมายเหตุ: ${noteTxt.join(" · ")}`].filter(Boolean).join(" · ");
    if (addOnly) {
      const at = new Date().toISOString(); const by = user?.name || "";
      const extra = adds.map((a) => { const code = a.code.trim().toUpperCase(); return { kind: a.kind, code, qty: Number(a.qty), d: a.kind === "part" ? descWithDm(a.d, a.dm) : a.d || "", l: a.l === "" || a.l == null ? null : Number(a.l), inv: a.inv || "", dest: a.kind === "hw" ? undefined : a.cat === "SITE ITEM" && !a.fromPdf ? ruleDest("SITE ITEM", code, a.inv) : a.dest, at, by, ...(a.cat ? { cat: a.cat } : {}), ...(a.kind === "hw" ? { u: a.u || "pcs." } : {}), ...(a.src ? { src: a.src } : {}), ...(a.kind === "part" && String(a.dm || "").trim() ? { dm: String(a.dm).trim() } : {}), ...(a.ref ? { ref: a.ref } : {}) }; });
      const nAtt = adds.filter((a) => a._file && a.kind !== "hw").length;
      const np = { ...plan, extra: [...(plan.extra || []), ...extra] };
      for (const a of adds) if (a.kind === "sub" && a.procs) np.procOv = { ...(np.procOv || {}), [a.code.trim().toUpperCase()]: a.procs };
      const nQr = extra.filter((x) => x.kind !== "hw").length, nHw = extra.length - nQr;
      const ok = await askConfirm({ title: `เพิ่ม ${extra.length} รายการใน Release ${plan.ro}?`, message: [nQr && `• พาร์ท/ซับ ${nQr} เบอร์ (มี QR · ปล่อยในล็อตถัดไป)`, nHw && `• อุปกรณ์ ${nHw} รายการ (ไม่มี QR · เบิกที่แท็บ ACCESSORIES ตอนปล่อยล็อต)`, nAtt && `• แนบไฟล์แบบ PDF ${nAtt} ไฟล์ (เก็บบนเซิร์ฟเวอร์ในวง LAN)`, "\nไม่นับเป็น Modify — ไม่มีเลข M · ของเดิมไม่เปลี่ยน"].filter(Boolean).join("\n"), confirmText: "เพิ่มรายการ", cancelText: "กลับไปแก้" });
      if (!ok) return;
      setBusy("บันทึก…"); setErr("");
      try { await api.updatePlan(np); await keepDrawings(); await keepAttached(); setBusy(""); onAdded && onAdded(np, extra.length); }
      catch (e) { setBusy(""); setErr(e?.message || String(e)); if (e?.code === "conflict" && onConflict) await onConflict(); }
      return;
    }
    if (asUpdate) return saveUpdate(reasonOut);
    const editsOut = await libEdits(edits);
    const mod = {
      no, ver, date, by: user?.name || "", at: new Date().toISOString(), reason: reasonOut, ...(srcFiles.length ? { files: srcFiles } : {}),
      ...(sheet && sheet.kind === "modify" ? { sheet: { file: sheet.file, roRaw: sheet.roRaw, mVer: sheet.mVer, refRo: sheet.refRo, zone: sheet.zone, issuedBy: sheet.issuedBy, date: sheet.date, items: sheet.items, ...(sheet.part ? { part: sheet.part } : {}), ...(sheet.others && sheet.others.length ? { others: sheet.others.map((x) => ({ code: x.code, rev: x.rev || "", ro: x.ro || "" })) } : {}) } } : {}),   // ★ 2026-12-04 others = เบอร์ของใบอื่นในใบ Modify นี้ (หน้า Release เตือน Rev ที่ยังไม่ได้ Modify ตาม)
      bomEdits: editsOut,
      items: [
        ...ops.items.filter((it) => !(it.type === "qty" && it.before === it.after)).map((it) => (derivedSet.has(NC(it.code)) ? { ...it, derived: true } : it)),
        ...bomFx.adds.filter((a) => !manualCodes.has(NC(a.code))).map((a) => ({ kind: a.kind, type: "add", code: a.code, d: a.d, l: a.l, inv: a.inv, dest: a.kind === "part" ? ruleDest(ruleCat(a.code, "part"), a.code) : undefined, before: 0, after: a.qty, derived: true })),
        ...[...addrs].map((a) => ({ kind: "panel", type: "addr", code: a, unit: plan.units.find((u) => addrKey(u.addr) === a)?.unit || "", before: 1, after: 0 })),
        ...matOn.map((x) => ({ kind: x.kind || "part", type: x.field === "len" ? "len" : x.field === "fin" ? "fin" : "mat", code: x.code, before: x.from, after: x.to, file: x.file, ...(x.fin ? { fin: x.fin, finFrom: x.finFrom } : {}) })),
        ...addsQ.map((a) => ({ kind: a.kind, type: "add", code: a.code.trim().toUpperCase(), d: a.d, l: a.l === "" ? null : Number(a.l), inv: a.inv, dest: a.kind === "hw" ? undefined : a.dest, procs: a.procs, before: 0, after: Number(a.qty), ...(a.cat ? { cat: a.cat } : {}), ...(a.kind === "hw" ? { u: a.u || "pcs." } : {}), ...(a.src ? { src: a.src } : {}) })),
      ],
    };
    const qrOut = lotTouched.reduce((s, x) => s + x.qr, 0);
    const rows = modReviewRows(mod.items, ops.items, rel);
    const ok = rows.length ? await new Promise((res) => setReview({ rows, qrOut, reason: reasonOut, bomNote: edits.length ? `แก้ BOM ลูกใน${[...new Set(edits.map((e) => (e.scope === "panel" ? "แผง " : "ซับ ") + e.owner))].join(", ")} — ${edits.length} จุด` : "", res })) : await askConfirm({
      title: `บันทึก ${ver} ของ Release ${plan.ro}?`,
      message: [
        realChanges.filter((c) => c.type === "qty").length && `• แก้จำนวน ${realChanges.filter((c) => c.type === "qty").length} เบอร์`,
        realChanges.filter((c) => c.type === "cancel").length && `• ยกเลิก ${realChanges.filter((c) => c.type === "cancel").length} เบอร์`,
        addrs.size && `• ยกเลิกที่อยู่แผง ${addrs.size} ที่ (ยังไม่ได้ปล่อย)`,
        edits.length && `• แก้ BOM ลูกใน${[...new Set(edits.map((e) => (e.scope === "panel" ? "แผง " : "ซับ ") + e.owner))].join(", ")} — ${edits.length} จุด (ผลต่อยอดต้องใช้ทั้งใบ ${derivedSet.size} เบอร์)`,
        addsQ.length && `• เพิ่มเบอร์ใหม่ ${addsQ.length} เบอร์ (ปล่อยในล็อตถัดไป)`,
        revOnly && `• บันทึก Rev ตามใบ Modify ${sheet.roRaw || sheet.mVer || ""}: ${sheet.items.filter((it) => String(it.rev || "").trim()).map((it) => `${it.code} Rev ${String(it.rev).trim()}`).join(" · ")} — ไม่แก้จำนวน / ความยาว / ล็อต (QR เดิมใช้ต่อ)`,
        matOn.length && `• เปลี่ยนตามแบบ ${matOn.length} จุด: ${matOn.map((x) => `${x.code} ${x.field === "len" ? "ยาว" : x.field === "fin" ? "สี" : "วัสดุ"} ${x.from ?? "—"} → ${x.to}`).join(" · ")} (ใบปล่อย / ใบเบิกวัสดุใช้ค่าใหม่ · ล็อตที่ตัดไปแล้วไม่เปลี่ยน)`,
        lotTouched.length && `• แก้ในล็อต: ${lotTouched.map((x) => `${x.lot} (ยกเลิก QR ${nf(x.qr)} ใบ)`).join(" · ")} — QR ที่ยกเลิกเก็บเป็นหลักฐาน`,
        `\nเหตุผล: ${reasonOut}`,
      ].filter(Boolean).join("\n"),
      tone: qrOut ? "danger" : "warn", confirmText: `บันทึก ${ver}`, cancelText: "กลับไปแก้",
    });
    setReview(null);
    if (!ok) return;
    setBusy("เริ่มบันทึก…"); setErr("");
    try {
      const np = await api.modifyRelease({ plan, mod, lotOps: ops.lotOps, docDate: date }, (m) => setBusy(m));
      await keepDrawings();
      // ★ 2026-12-10 สี (FINISH) ตามแบบที่เปลี่ยนพร้อมวัสดุ → คลังของโปรเจค (ช่อง REMARK / ส่งสี อ่านจากที่นี่)
      { const fins = {}; for (const x of matOn) { if (x.field === "fin") fins[x.code] = x.to; else if (x.field !== "len" && x.fin) fins[x.code] = x.fin; }
        if (Object.keys(fins).length && api.setLibFinishes) { try { await api.setLibFinishes(plan.projectId, fins); } catch (e) { setErr("บันทึกสีตามแบบไม่สำเร็จ: " + (e?.message || e)); } } }
      // ★ 2026-12-10 ติ๊ก "เปลี่ยนล็อตที่ปล่อยแล้วเป็นค่าใหม่ด้วย" → อัปเดตแถวที่ปล่อยแล้วของเบอร์ที่เปลี่ยนวัสดุ / ความยาว (เหมือนปุ่ม "อัปเดต ›")
      let syncNote = "";
      if (ok === "sync" && api.syncReleasedRows && matOn.length) {
        const ch = new Map(); for (const x of matOn) { if (x.field === "fin") continue; const k = NC(x.code); ch.set(k, { ...(ch.get(k) || {}), [x.field === "len" ? "len" : "mat"]: x.to }); }
        const items = [];
        for (const L of rel.lots || []) { if (L.hwOnly) continue; for (const r of L.rows || []) {
          const c = ch.get(NC(r.code)); if (!c || r.mod_cancelled_at || r.kind === "panel") continue;
          const toLen = c.len != null ? Number(c.len) : (Number(r.length_mm) || null), toInv = c.mat != null ? String(c.mat).trim().toUpperCase() : (r.material || "");
          items.push({ id: r.id, lot: L.no, code: r.code, kind: r.kind === "subassembly" ? "sub" : "part", qty: Number(r.qty) || 0, len: c.len != null ? { from: r.length_mm, to: toLen } : null, mat: c.mat != null && r.kind !== "subassembly" ? { from: r.material || "", to: toInv } : null, toLen, toInv });
        } }
        if (items.length) { try { const r = await api.syncReleasedRows(plan.projectId, items, (m) => setBusy(m)); syncNote = `อัปเดตล็อตที่ปล่อยแล้ว ${r.n} แถว${r.errors.length ? ` · ไม่สำเร็จ ${r.errors.length}` : ""}`; } catch (e) { syncNote = "อัปเดตล็อตที่ปล่อยแล้วไม่สำเร็จ: " + (e?.message || e); } }
      }
      setBusy("");
      await onSaved(np, mod, syncNote);
    } catch (e) { setBusy(""); setErr(e?.message || String(e)); if (e?.code === "conflict" && onConflict) await onConflict(); }   // ★ R1: โหลดใบล่าสุดจริง (เลข M ถัดไป / ยอดใหม่) — เดิมบอกว่าโหลดแล้วแต่หน้าจอยังเป็นใบเก่า
  }

  // ★ 2026-11-04 วาง PDF ใน Modify: แบบซับ/แผงที่มีในใบ → เทียบ BOM ให้เอง (จำนวนเพิ่ม-ลด · ยกเลิก · ลูกใหม่) · แบบพาร์ท/ซับใหม่ → เพิ่มเบอร์ใหม่ (ลงข้อมูลให้ ใส่แค่จำนวน · แก้ได้)
  const [pdfMsg, setPdfMsg] = useState(null);
  // ★ 2026-12-08 ผู้ใช้: "Modify บันทึกชื่อไฟล์และ Rev ของแบบที่ใช้" (M-006 ทดสอบใช้แบบชุด 11.23 แต่ดูย้อนหลังไม่ได้ว่ามาจากไฟล์ไหน)
  //   ไฟล์ที่วางในรอบนี้: ชื่อ · ขนาด · วันที่ของไฟล์ · แบบในไฟล์ (เบอร์ · Rev · ตราพิมพ์ของ CAD) → ไปกับ M ตอนบันทึก (mod.files)
  const [srcFiles, setSrcFiles] = useState(() => (init && init.srcFiles) || []);
  // ★ 2026-12-08 แบบแผง / ซับที่วางแล้ว REV. ไม่ใหม่กว่าที่ใบรู้ แต่ตารางลูกต่าง = อัปเดต (ไม่นับ M) · key `${scope}|${NC(owner)}`
  const dropPdfs = useRef([]);   // ★ 2026-11-12 แบบที่วางในรอบนี้ → เก็บลงคลังโปรเจคตอนบันทึก (ปุ่ม "ดูแบบ" จะเปิดตัวใหม่)
  const [pdfDrag, setPdfDrag] = useState(false);
  const pdfRef = useRef(null);
  // ★ 2026-11-10 ใบปะหน้าของรอบนี้: ใบ Modify (FM(DE)-00 "Release for Modification" · M-060 อ้างถึง P-089 · รายการแบบที่แก้ UA2007 REV.A …)
  //   หรือใบปะหน้า Release (FM(DE)-03) ตอน "เพิ่มรายการ" — วางได้ในช่องเดียวกับแบบ (xls/xlsx/pdf) → เติมเลข M / วันที่ / เหตุผล + เช็กลิสต์ว่าแบบที่แก้มาครบไหม
  const [dropVer, setDropVer] = useState({});
  // ★ 2026-12-11 ผู้ใช้: "เบอร์ ความยาว ในแบบซับ แผง ด้วย ให้แจ้งเตือน" — ลูกในตารางของแบบซับ/แผงที่วาง (เบอร์ใหม่ · ความยาว) + ความยาวในหัวแบบพาร์ทที่วาง
  const [kidRows, setKidRows] = useState([]);   // { scope, owner, code, k, l, isNew }
  const [dropLen, setDropLen] = useState({});   // NC(code) → ความยาว (มม.) จากหัวแบบพาร์ทที่วาง   // ★ 2026-12-11 NC(code) → Ver. ในกรอบแบบที่วาง (เทียบกับ Ver. ที่ใบ Modify ระบุ)
  const [dropped, setDropped] = useState({});   // NC(code) → ข้อความสรุปจากแบบที่วาง (เช่น "จำนวนเปลี่ยน 2 · ลูกใหม่ 1")
  // ★ 2026-11-17 ผู้ใช้: "จำนวนมีอยู่แล้ว" (ช่อง Qty ของใบ Modify / ใบปะหน้า) → เบอร์ใหม่ที่ยังไม่มีจำนวน ใช้จำนวนจากใบให้เลย (แก้ได้)
  //   ทำครั้งเดียวต่อเบอร์ (sheetQ) — ลบจำนวนทิ้งเองแล้วไม่เติมกลับ · วางใบก่อนหรือหลังแบบก็ได้
  useEffect(() => {
    if (!sheet || !adds.some((x) => x.qty === "" && !x.sheetQ)) return;
    const qOf = (c) => { const it = sheet.items.find((i) => NC(i.code) === NC(c)) || sheet.items.find((i) => baseOf(i.code) === baseOf(c)); return it && Number(it.qty) > 0 ? it.qty : null; };
    if (!adds.some((x) => x.qty === "" && !x.sheetQ && qOf(x.code) != null)) return;
    setAdds((xs) => xs.map((x) => { if (x.qty !== "" || x.sheetQ) return x; const q = qOf(x.code); return q == null ? x : { ...x, qty: String(q), sheetQ: true, note: [x.note, `จำนวน ${q} จาก${sheet.kind === "modify" ? "ใบ Modify" : "ใบปะหน้า"}`].filter(Boolean).join(" · ") }; }));
  }, [sheet, adds]);
  const sheetCmp = useMemo(() => {
    if (!sheet) return [];
    // ★ 2026-11-17 ใบ Modify / ใบปะหน้าเขียนเบอร์ไม่มี Rev ("MAL132-5001") แต่ในใบ / แบบที่วางเป็น "MAL132-5001 A" → เทียบโดยไม่สน Rev
    //   (เดิมเทียบตรงตัว → ขึ้น "ไม่อยู่ในใบ" + "ยังไม่ได้วางแบบ" ทั้งที่มีและวางแล้ว)
    const b = (c) => baseOf(c);
    const hasBase = (obj, c) => !!findKey(obj, c) || Object.keys(obj || {}).some((k) => b(k) === b(c));
    const dropOf = (c) => { const k = NC(c); if (dropped[k]) return dropped[k]; const hit = Object.keys(dropped).find((x) => b(x) === b(c)); return hit ? dropped[hit] : ""; };
    const inPlanOf = (c) => { const k = NC(c); return hasBase(plan.bom.panels, c) ? "panel" : hasBase(plan.bom.subs, c) ? "sub" : need.parts.some((x) => NC(x.code) === k || b(x.code) === b(c)) ? "part" : ""; };
    // ★ 2026-12-10 ทดสอบจริง M-007: ในใบพิมพ์ "MAL31-5001" (ตกเลข 5) ทั้งที่วางแบบ MAL531-5001 แล้ว → ขึ้น "ไม่อยู่ในใบ / ยังไม่ได้วางแบบ"
    //   เบอร์ที่ไม่เจอ → หาเบอร์ที่ต่างกันแค่ 1 ตัวอักษร (ขาด / เกิน / ผิด 1 ตัว · เลขท้ายหลังขีดตรงกัน) ในแบบที่วาง / ในใบ — เจอตัวเดียว = ใช้ตัวนั้น + บอกว่าในใบพิมพ์ผิด
    const oneEdit = (x, y) => { if (x === y || Math.abs(x.length - y.length) > 1) return false; let i = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++; if (x.length === y.length) return x.slice(i + 1) === y.slice(i + 1); return x.length > y.length ? x.slice(i + 1) === y.slice(i) : x.slice(i) === y.slice(i + 1); };
    const tail = (c) => (/-(\d+)$/.exec(b(c)) || [])[1] || "";
    const nearOf = (c) => { const bc = b(c); if (!tail(c)) return ""; const pool = [...new Set([...Object.keys(dropped), ...Object.keys(plan.bom.panels || {}), ...Object.keys(plan.bom.subs || {}), ...need.parts.map((x) => x.code)].map((x) => b(x)))]; const hit = pool.filter((x) => tail(x) === tail(c) && oneEdit(x, bc)); return hit.length === 1 ? hit[0] : ""; };
    // ★ 2026-12-11 ผู้ใช้ (ทดสอบจริง M-008): ใบระบุ "Rev.A,Ver.1" แต่วางแบบ Ver.2 (ของ M-009) → ของ M ถัดไปตกมาอยู่ M นี้ → เตือน Ver. ไม่ตรง
    const verOf = (c) => { const k = NC(c); if (dropVer[k]) return dropVer[k]; const hit = Object.keys(dropVer).find((x) => b(x) === b(c)); return hit ? dropVer[hit] : ""; };
    const withVer = (x, c) => { const dv = verOf(c); return x.ver && dv && dv !== x.ver ? { ...x, dwgVer: dv, verBad: true } : dv ? { ...x, dwgVer: dv } : x; };
    if (sheet.kind === "modify") return sheet.items.map((it) => {
      let inPlan = inPlanOf(it.code), drop = dropOf(it.code);
      if (!inPlan && !drop) { const n = nearOf(it.code); if (n) return withVer({ ...it, inPlan: inPlanOf(n), drop: dropOf(n), typo: n }, n); }
      return withVer({ ...it, inPlan, drop }, it.code);
    });
    return compareOrder(sheet, need).map((x) => ({ ...x, drop: dropOf(x.code) }));
  }, [sheet, dropped, dropVer, plan.bom, need]);
  // ★ 2026-12-11 เตือน 2 แบบ: (1) ลูกในแบบซับ/แผงเป็นเบอร์ใหม่ หรือความยาวเปลี่ยน แต่ใบ Modify ไม่มีเบอร์นี้ (ทดสอบจริง M-008: MAL119 โผล่ในแบบซับ แต่ใบไม่มี = แบบผิดครั้ง)
  //   (2) ความยาวลูกในตารางแบบซับ/แผง ไม่ตรงกับหัวแบบพาร์ทที่วาง · คลาดได้ 2 มม. (ตารางเป็นฟุต-นิ้ว ปัด 1/16")
  const kidWarn = useMemo(() => {
    const out = []; const mod = sheet && sheet.kind === "modify";
    const onSheet = (c) => (sheet?.items || []).some((it) => baseOf(it.code) === baseOf(c));
    const curL = (c) => { const x = need.parts.find((y) => NC(y.code) === NC(c)) || need.subs.find((y) => NC(y.code) === NC(c)); return x && Number(x.l) > 0 ? Number(x.l) : null; };
    const where = (k) => `${k.scope === "panel" ? "แผง" : "ซับ"} ${k.owner}`;
    for (const k of kidRows) {
      const cl = curL(k.code), dlv = dropLen[NC(k.code)];
      const lenChg = k.l > 0 && cl && Math.abs(k.l - cl) > 2;
      if (mod && !onSheet(k.code) && (k.isNew || lenChg)) out.push({ t: "sheet", code: k.code, msg: `${where(k)}: ลูก ${k.code} ${k.isNew ? "เป็นเบอร์ใหม่ในแบบ" : `ยาว ${nlen(cl)} → ${nlen(k.l)}`} แต่ใบ Modify ไม่มีเบอร์นี้` });
      if (k.l > 0 && dlv > 0 && Math.abs(k.l - dlv) > 2) out.push({ t: "len", code: k.code, msg: `${where(k)}: ตารางเขียน ${k.code} ยาว ${nlen(k.l)} แต่แบบพาร์ทที่วางยาว ${nlen(dlv)}` });
    }
    return out;
  }, [kidRows, dropLen, sheet, need]);
  const kidWarnEl = kidWarn.length ? (
    <div className="rw-order-check warn" style={{ marginBottom: 10 }} data-testid="rl-kid-warn">
      <div className="rw-order-h"><b>⚠ ตรวจเบอร์ / ความยาว ในแบบซับ-แผง {kidWarn.length} จุด</b><span className="rw-muted">ตรวจว่าวางแบบถูกครั้ง และแบบซับกับแบบพาร์ทตรงกัน — เตือนเท่านั้น ไม่บล็อกการบันทึก</span></div>
      <ul className="rl-kid-warn">{kidWarn.map((w, i) => <li key={i} className="rl-errtxt small" data-kind={w.t}>{w.msg}</li>)}</ul>
    </div>) : null;
  async function onModPdfs(list) {
    const files = [...list].filter((f) => /\.(pdf|csv|xlsx?|xlsm)$/i.test(f.name)); if (!files.length) return;
    setPdfMsg({ info: `กำลังอ่าน ${files.length} ไฟล์…` });
    const notes = []; let jump = null; const newAdds = []; const bAdds = []; const bChg = {}; const drops = {}; const foundL = [];
    // ใบปะหน้า Excel → อ่านเป็นใบปะหน้าเลย · PDF ที่ไม่ใช่แบบ (อ่านไม่ออก) → ลองอ่านเป็นใบปะหน้า
    const applySheet = (o0, auto = null) => {
      if (auto) autoOnly.current = auto;
      const eff = only || auto;
      // ★ 2026-12-03 ผู้ใช้: "เบอร์ของใบอื่นใน ให้ขึ้นที่เบอร์อื่นได้ไหม" → เบอร์ของใบอื่นขึ้นเป็นแถวสีเทาในตารางใบ Modify ("ของใบ P-002") แทนข้อความยาว
      const roOf = (c) => { const g = ((eff && eff.others) || []).find((x) => x.codes.some((y) => NC(y) === NC(c) || baseOf(y) === baseOf(c))); return g ? g.ro : ""; };
      const o = eff && o0.kind === "modify" ? { ...o0, items: o0.items.filter((it) => onlyHas(it.code)), others: o0.items.filter((it) => !onlyHas(it.code)).map((it) => ({ ...it, ro: roOf(it.code) })), part: `ส่วนของ ${plan.ro} — ${eff.split}` } : o0;
      if (o.others && o.others.length) notes.push(`เบอร์ของใบอื่น ${o.others.length} เบอร์ (แถวสีเทาในตารางใบ Modify) — Modify ที่ใบนั้น หรือวางใบนี้ที่หน้า ปล่อยงาน (Release) ให้แยกทีเดียว`);
      setSheet(o);
      if (o.kind === "modify") {
        if (!addOnly) {
          if (o.mNo && !verRaw) setVerRaw(String(o.mNo));
          if (o.date) {
            const floor = [String(plan.date || "").slice(0, 10), ...(plan.mods || []).map((x) => String(x.date || "").slice(0, 10))].filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort().pop() || "";
            const d2 = fixSwappedDate(o.date, floor, todayYmd());
            if (d2 !== o.date) notes.push(`วันที่ในใบ ${o.date} มาก่อน ${floor} (ใบที่อ้างถึง) — น่าจะพิมพ์ วัน/เดือน สลับ → ใช้ ${d2} (แก้ได้ที่ช่องวันที่)`);
            setDate(d2);
          }
          if (!reason.trim()) setReason(`ตามใบ Modify ${o.roRaw || o.mVer}${o.part ? ` (${o.part})` : ""}${o.items.length ? " — " + o.items.map((x) => x.code + (x.rev ? " REV." + x.rev : "")).join(", ") : ""}${o.note ? " · " + o.note : ""}`);
        }
        notes.push(`ใบ Modify ${o.roRaw || o.mVer}${o.refRo ? ` (อ้างถึง ${o.refRo})` : ""}: แบบที่แก้ ${o.items.length} รายการ — ${o.items.map((x) => x.code + (x.rev ? " REV." + x.rev : "")).join(", ")}${o.issuedBy ? ` · โดย ${o.issuedBy}` : ""}`);
        if (o.part) notes.push(`แยกจากใบ ${o.roRaw || o.mVer}: ${o.part} — ใบนี้รับ ${o.items.length} เบอร์ (เบอร์ของใบอื่นไม่เอามา)`);
        const refNo = (String(o.refRo || "").match(/[PM]-\s*\d+(?:\.\d+)?/i) || [String(o.refRo || "")])[0].replace(/\s+/g, "");
        const inRefs = (o.refRos || []).some((r) => roKey(r) === roKey(String(plan.ro).split(".")[0]));
        if (o.refRo && !inRefs && roKey(refNo) !== roKey(plan.ro) && roKey(o.refRo) !== roKey(plan.ro)) notes.push(`⚠ ใบ Modify นี้อ้างถึง ${o.refRo} แต่กำลังแก้ Release ${plan.ro} — ตรวจว่าเปิดใบถูก`);
        if (addOnly) notes.push(`นี่คือใบ Modify — ถ้าจะแก้ของเดิม (จำนวน/ยกเลิก/แบบ Rev ใหม่) ให้ใช้ ✎ Modify · หน้านี้ใช้เพิ่มรายการใหม่เท่านั้น`);
      } else {
        notes.push(`ใบปะหน้า ${o.roRaw || o.ro || o.file}: ${o.items.length} รายการ${o.zone ? ` · Zone ${o.zone}` : ""}`);
        if (o.ro && roKey(o.ro) !== roKey(plan.ro)) notes.push(`⚠ ใบปะหน้านี้เป็น ${o.ro} แต่กำลังแก้ Release ${plan.ro} — ตรวจว่าเปิดใบถูก`);
      }
    };
    let all = [];
    try {
      for (const f of files) {
        if (/\.(xlsx?|xlsm)$/i.test(f.name)) { try { const o = await readOrderFile(f); applySheet(o, await scopeOf(o)); } catch (e) { notes.push(`อ่าน ${f.name} ไม่ได้: ${e?.message || e}`); } }
      }
      const pdfs = files.filter((f) => /\.(pdf|csv)$/i.test(f.name));   // ★ 2026-12-01 BOM จาก CSV
      if (pdfs.length) all = await readPdfFiles(pdfs);
      let rest = [];
      for (const d of all) {
        if (d.kind === "unknown" && d._file) { try { const o = await readOrderPdf(d._file); if (o.items.length) { applySheet(o, await scopeOf(o)); continue; } } catch { /* ไม่ใช่ใบปะหน้า */ } }
        rest.push(d);
      }
      { const eo = only || autoOnly.current; if (eo) { const n0 = rest.length; rest = rest.filter((d) => !d || !d.code || d.kind === "unknown" || onlyHas(d.code)); if (rest.length < n0) notes.push(`ข้ามแบบของใบอื่น ${n0 - rest.length} แผ่น (ใบนี้รับเฉพาะ ${eo.only.length} เบอร์)`); } }
      // ★ 2026-11-18 แบบ MARKING ที่เป็น "แผงของใบนี้" (เช่น MTG01-5001 · รายการลูกอยู่ใน BILL OF EXTRUSION) → เทียบเป็นแผงเหมือนตอนสร้างใบ
      //   (เดิม Modify มองเป็นแบบ Site Item เสมอ → เสนอ "เพิ่ม Site Item" ทั้งที่เป็นลูกของแผงอยู่แล้ว และไม่เทียบจำนวนลูกที่แบบแก้)
      all = markingAsPanel(rest, new Set([...Object.keys(plan.bom.panels || {}), ...(plan.units || []).map((u) => u.unit)].map(NC).filter(Boolean)), plan.bom);
      // ★ 2026-12-09 ผู้ใช้ (A10042 M-007): วางแบบแผง + แบบซับใหม่พร้อมกัน → เทียบแผงก่อน (รู้ว่าซับไหนเป็นลูกใหม่ของแผง) แล้วแบบซับใส่ลูกตามแบบให้ (ไม่ขึ้นเป็นเบอร์ใหม่ซ้ำ)
      all = [...all.filter((d) => d && d.kind === "panel"), ...all.filter((d) => !d || d.kind !== "panel")];
      for (const d of all) if (d && d._file && d.code && ["part", "sub", "panel"].includes(d.kind)) { dropPdfs.current = [...dropPdfs.current.filter((x) => !(NC(x.code) === NC(d.code) && x.kind === d.kind)), d]; }
    } catch (e) { setPdfMsg({ bad: "อ่านไฟล์ไม่ได้: " + (e?.message || e) }); return; }
    { const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "");
      const ent = files.map((f) => { const ds = all.filter((d) => d && (d._file === f || String(d.file || "").split(" › ")[0] === f.name) && d.code);
        const dw = ds.map((d) => ({ code: String(d.code).trim().toUpperCase(), ...(dwgRev(d) ? { rev: dwgRev(d) } : {}), ...(d.plot ? { plot: d.plot } : {}) }))   // ★ 2026-12-09 รวม Rev จากกรอบชื่อแบบ / ตารางประวัติแก้ไข (แบบ MARKING) — ไม่งั้นใบไม่รู้ว่าใช้ REV 2 แล้ว
          .filter((x, i, a) => a.findIndex((y) => y.code === x.code) === i);
        return { name: f.name, size: f.size || 0, ...(f.lastModified ? { fileDate: day(f.lastModified) } : {}), ...(dw.length ? { dwg: dw } : {}) }; });
      setSrcFiles((o) => [...o.filter((x) => !ent.some((y) => y.name === x.name)), ...ent]); }
    const exists = (c) => need.parts.concat(need.subs).some((x) => NC(x.code) === NC(c)) || adds.some((a) => NC(a.code) === NC(c));
    const srN = {}; const dv = {}; const kr = []; const dl = {};
    for (const d of all) {
      if (d.code && d.title && d.title.SHEET_VER) dv[NC(d.code)] = String(d.title.SHEET_VER);
      if (d.kind === "part" && d.code) { const L0 = parseFloat(d.title?.LENGTH); if (Number.isFinite(L0) && L0 > 0) dl[NC(d.code)] = L0; }
      const scope = d.kind === "panel" ? "panel" : d.kind === "sub" ? "sub" : null;
      const col = scope ? bomCol(scope) : null;
      // ★ 2026-12-08 ผู้ใช้ (A10042 P-005 M-006): ซับใหม่ที่ Modify ก่อนหน้าเพิ่มเข้าแผง แต่ยังไม่มี BOM ซับในใบ → วางแบบซับ = ใส่ลูกตามแบบ (ถามทีละจุดเหมือนลูกใหม่)
      //   (เดิมเข้าทาง "เบอร์มีในใบแล้ว" → ขึ้น "ตรงกับใบเดิม" แล้วไม่ใส่ลูก → ยอดพาร์ทลูกขาด)
      //   ★ 2026-12-09 (M-007) รวมซับที่แบบแผงในชุดเดียวกันเพิ่งเสนอเป็น "ลูกใหม่" (MSAAT550-5003 ในแบบ MTG01-5001 REV 2)
      const newInPanel = scope === "sub" ? foundL.find((f) => f.act && f.act.t === "badd" && f.act.a.kind === "sub" && NC(f.act.a.code) === NC(d.code)) : null;
      const subNoRow = scope === "sub" && col && !findKey(col, d.code) && (d.bom || []).length > 0 && (need.subs.find((x) => NC(x.code) === NC(d.code) && !x.cancelled) || badds.find((x) => x.kind === "sub" && NC(x.code) === NC(d.code)) || bAdds.find((x) => x.kind === "sub" && NC(x.code) === NC(d.code)) || (newInPanel && { code: newInPanel.act.a.code, d: newInPanel.act.a.d || "", l: null }));
      const ok = col ? findKey(col, d.code) || (subNoRow ? subNoRow.code : null) : null;
      if (scope && ok) {
        // เทียบ BOM: แถวเดิม (ไม่นับที่ยกเลิก) vs แถวใน PDF (รวมเบอร์ซ้ำ)
        const ent = col[ok] || { items: [], full: [] };
        const items = ent.items || []; const pdfQ = new Map();
        // ★ 2026-12-08 ผู้ใช้ (A10042 MSAAT550-5004): เบอร์สกรูที่เปลี่ยนชื่อในใบแล้ว (308HC → 307HC · 400N → 300N …) ขึ้นเป็น "ลูกถูกเอาออก" + "ลูกใหม่" 8 จุด
        //   ทั้งที่จำนวนเท่าเดิม → เบอร์ตามแบบที่จดไว้ว่าเปลี่ยนชื่อแล้ว (fullRen) เทียบเป็นเบอร์ใหม่ในใบ
        const ren = ent.fullRen || {}; const nRen = new Set();
        for (const b0 of d.bom || []) { const to = ren[NC(b0.code)]; if (to) nRen.add(NC(b0.code)); const b = to ? { ...b0, code: to } : b0;
          const c = NC(b.code); if (!c) continue; const e = pdfQ.get(c) || { code: String(b.code).trim().toUpperCase(), qty: 0, d: b.desc || "", k: childKindOf(b, [plan, ...(plans || []).filter((p) => p && p.id !== plan.id && p.projectId === plan.projectId)]) || (subNoRow ? guessKind(b) : ""),   /* ★ 2026-12-10 สกรู / น็อต / แหวนในตารางแบบ → อุปกรณ์ (เดิมลงเป็นพาร์ท) */ u: b.qty_unit === "m" || b.qty_unit === "mm" ? "m." : "pcs." }; e.qty += Number(b.qty) || 0; pdfQ.set(c, e); }
        let nq = 0, nc = 0, na = 0, npk = 0; const seen = new Set();
        const struck = new Set((d.struck || []).map((r) => NC(r.code))); let nst = 0;   // ★ 2026-12-09 แถวที่ขีดฆ่าในตารางของแบบ (M-007 MAL531-5001 A)
        // ใบเก่า (ก่อน 18/11/2026): แผง MARKING ไม่มีรายการลูก แต่ซับ / พาร์ทของรอบนั้นถูกปล่อยเป็น "รายการตรง" จากใบปะหน้าแล้ว → ไม่เสนอเพิ่มเป็นลูกซ้ำ (ยอดจะซ้อน)
        const picked = (c) => d.marking && (plan.picks || []).some((x) => NC(x.code) === c && Number(x.qty) > 0);
        items.forEach((it, idx) => {
          if (it[4] === "ยกเลิก") return; const c = NC(it[1]); seen.add(c); const k = `${scope}|${ok}|${idx}`; const e = pdfQ.get(c);
          const where = `ลูกใน${scope === "panel" ? "แผง" : "ซับ"} ${ok}`;
          if (!e) { nc++; const st = struck.has(c); if (st) nst++; foundL.push({ act: { t: "bchg", k, v: { type: "cancel" } }, code: it[1], what: st ? "ลูกถูกเอาออก (ขีดฆ่าในแบบ)" : "ลูกถูกเอาออก", from: `${nf(Number(it[2]))}/ชุด`, to: "ยกเลิก", where, tone: "bad" }); }
          else if (Math.abs(e.qty - Number(it[2])) > 1e-9) { nq++; foundL.push({ act: { t: "bchg", k, v: { type: "qty", qty: String(e.qty) } }, code: it[1], what: "จำนวนลูก/ชุด", from: nf(Number(it[2]), 2), to: nf(e.qty, 2), where, tone: "chg" }); }
        });
        // ★ 2026-12-02 เล่นซ้ำใบ Modify จริง (A10042 M-006 / M-007): อุปกรณ์ / กระจกของซับอยู่ใน full (บรรทัดจากแบบที่ไม่มี QR — นับเข้า Total Mat. แล้ว)
        //   ไม่อยู่ใน items (BOM ระบบ) → วางแบบเดิมซ้ำ = ขึ้น "ลูกใหม่" ทุกตัว (สกรู / ยาง 5 รายการ) ทั้งที่ไม่มีอะไรเปลี่ยน
        //   → จำนวนเท่าเดิม = ตรงแล้ว · ต่าง = เสนอเป็นจำนวนใหม่ (บรรทัดใน items ชนะ full ตอนแตก BOM)
        const fullQ = new Map(); const fullK = new Map(); for (const f of ent.full || []) { if ((f[4] || "") === "ยกเลิก" || f[0] === "sub") continue; const fc = NC(f[1]); if (!seen.has(fc)) { fullQ.set(fc, (fullQ.get(fc) || 0) + (Number(f[2]) || 0)); fullK.set(fc, f[0]); } }
        for (const [c, e] of pdfQ) if (!seen.has(c) && e.qty > 0) { if (picked(c)) { npk++; continue; }
          if (fullQ.has(c)) { if (Math.abs(fullQ.get(c) - e.qty) < 1e-9) continue; const hwL = fullK.get(c) === "hw" || e.k === "hw"; const na1 = { scope, owner: ok, kind: hwL ? "hw" : "part", code: e.code, qty: String(e.qty), d: e.d, ...(hwL ? { u: e.u } : {}) }; na++; foundL.push({ act: { t: "badd", a: na1 }, code: e.code, what: "จำนวนลูก/ชุด", from: nf(fullQ.get(c), 2), to: nf(e.qty, 2), where: `ลูกใน${scope === "panel" ? "แผง" : "ซับ"} ${ok}`, tone: "chg" }); continue; } const na1 = ({ scope, owner: ok, ...(subNoRow ? { ownerD: d.title?.DESC || subNoRow.d || "", ownerL: Number.isFinite(parseFloat(d.title?.LENGTH)) ? parseFloat(d.title.LENGTH) : subNoRow.l ?? null } : {}), kind: e.k === "hw" ? "hw" : e.k === "sub" || /^M?SA/i.test(e.code) || findKey(plan.bom.subs, e.code) ? "sub" : "part", code: e.code, qty: String(e.qty), d: e.d, ...(e.k === "hw" ? { u: e.u } : {}) }); na++; foundL.push({ act: { t: "badd", a: na1 }, code: e.code, what: "ลูกใหม่", from: "—", to: `${nf(e.qty, 2)}/ชุด`, where: `ลูกใน${scope === "panel" ? "แผง" : "ซับ"} ${ok}`, tone: "new" }); }
        { const bl = new Map(); for (const b0 of d.bom || []) { const to = ren[NC(b0.code)]; const c = NC(to || b0.code); if (c && Number(b0.len) > 0 && !bl.has(c)) bl.set(c, Number(b0.len)); }
          for (const [c, e] of pdfQ) if (e.qty > 0 && e.k !== "hw" && (bl.get(c) > 0 || e.k === "part" || e.k === "sub")) kr.push({ scope, owner: ok, code: e.code, k: e.k || "", l: bl.get(c) ?? null, isNew: !seen.has(c) && !fullQ.has(c) }); }
        // ความยาวซับตามหัวกระดาษ
        if (scope === "sub") { const cs = need.subs.find((x) => NC(x.code) === NC(ok)); const Ls = parseFloat(d.title?.LENGTH); if (cs && Number.isFinite(Ls) && Ls > 0 && (cs.l == null || Math.abs(Ls - Number(cs.l)) > 0.05)) { const ent = { id: `${NC(ok)}|len`, code: ok, kind: "sub", field: "len", from: cs.l ?? "—", to: Ls, file: d.file, on: false }; setMatChg((m) => [...m.filter((x) => x.id !== ent.id), ent]); foundL.push({ code: ok, what: "ความยาวซับ", from: cs.l ?? "—", to: Ls, where: "ซับ", tone: "chg" }); } }
        const sum = [nq && `จำนวนเปลี่ยน ${nq}`, nc && `ยกเลิก ${nc}`, na && `ลูกใหม่ ${na}`, npk && `ปล่อยเป็นรายการตรงอยู่แล้ว ${npk}`].filter(Boolean).join(" · ") || "ตรงกับ BOM เดิม ไม่มีอะไรเปลี่ยน";
        if (nRen.size) notes.push(`${ok}: เบอร์ในแบบ ${[...nRen].map((c) => `${c} = ${ren[c]}`).join(" · ")} (เปลี่ยนชื่อในใบไว้แล้ว — เทียบเป็นเบอร์ในใบ)`);
        drops[NC(ok)] = sum;
        notes.push(`${scope === "panel" ? "แผง" : "ซับ"} ${ok}: ${sum}`);
        // ★ 2026-12-08 ผู้ใช้: แบบ MTG01-5001 ที่พิมพ์ย่อ อ่านแถวสกรูไม่ออก → ขึ้นเป็น "ลูกถูกเอาออก" ทั้งที่แบบยังมี — ให้ตรวจกับแบบก่อนเลือกยกเลิก
        if (nst) notes.push(`${ok}: แถวที่ขีดฆ่าในตารางของแบบ ${[...struck].join(", ")} → เสนอเป็น "ลูกถูกเอาออก"`);
        if (nc - nst) notes.push(`⚠ ${ok}: ในแบบไม่เจอลูก ${nc - nst} ตัวที่ใบมีอยู่ — เปิดแบบดูก่อนเลือก "ใช้ตามแบบ" (ถ้าระบบอ่านตารางไม่ครบ แถวจะหายได้)`);
        if (nq || nc || na) jump = jump || { scope, owner: ok };
        { const k = `${scope}|${NC(ok)}`; const dr = String(dwgRev(d) || "").toUpperCase(); const cr = planDwgRev(plan, ok);
          // ★ 2026-12-09 (M-007) ซับที่ยังไม่มี BOM ในใบ (ซับใหม่) = ใส่ลูกครั้งแรก ไม่ใช่ "แบบพิมพ์ใหม่ไม่เปลี่ยน REV." → ไปกับ M นี้
          if ((nq || nc || na) && !subNoRow && !revNewer(dr, cr)) { srN[k] = { code: ok, rev: dr, plot: d.plot || "", file: String(d.file || "").split(" › ")[0] }; notes.push(`ℹ ${ok}: REV. ${dr || "-"} ไม่ได้เปลี่ยน (ใบมีอยู่ ${cr ? "REV. " + cr : "REV. -"}) แต่ตารางต่างจากใบ = แบบพิมพ์ใหม่ไม่เปลี่ยน REV. → บันทึกเป็น "อัปเดต" (ไม่นับ M · ไม่มีเลข M)`); }
          else srN[k] = null; }
      } else if (d.kind === "loose") {
        // ★ 2026-11-09 แบบ Site Item + อุปกรณ์ (เช่น MTG01-001 mock-up): BILL SITE ITEM → พาร์ทหมวด SITE ITEM (มี QR · ใบงานตามรหัสเบอร์)
        //   FASTENER COMPONENT LIST → อุปกรณ์ (ไม่มี QR · เบิกที่แท็บ ACCESSORIES ตอนปล่อยล็อต) · จำนวนตามตาราง (ไม่คูณแผง)
        let ns = 0, nh = 0, skip = 0;
        for (const r of d.site || []) {
          const code = String(r.code).trim().toUpperCase();
          if (adds.some((a) => NC(a.code) === NC(code)) || newAdds.some((a) => NC(a.code) === NC(code))) { skip++; continue; }
          const isSub = need.subs.some((x) => NC(x.code) === NC(code)) || !!findKey(plan.bom.subs, code) || /^(SA|MSA)/i.test(code);   // ★ ซับส่งไซต์ (เช่น MSAAT550-5001 ในแบบ US)
          const have = (isSub ? need.subs : need.parts).find((x) => NC(x.code) === NC(code));   // มีในใบแล้ว (เช่น อยู่ใน BOM แผง) → จำนวนนี้บวกเพิ่มเป็นของส่งไซต์
          newAdds.push({ kind: isSub ? "sub" : "part", code, d: r.desc || have?.d || "", qty: r.qty != null ? String(r.qty) : "", l: r.len != null ? String(r.len) : have?.l != null ? String(have.l) : "", inv: have?.inv || "", dest: have?.dest || ruleDest(ruleCat(code, "part"), code), procs: "ยิง", cat: "SITE ITEM", fromPdf: true, src: d.code,
            note: have ? `มีในใบแล้ว ${nf(have.qty)} ชิ้น (จาก BOM แผง) — จำนวนนี้บวกเพิ่ม เป็น Site Item ส่งไซต์` : `Site Item จากแบบ ${d.code}` }); ns++;
          foundL.push({ code, what: "Site Item เพิ่ม", from: have ? nf(have.qty) : "—", to: r.qty != null ? `+${nf(r.qty)}` : "ใส่จำนวน", where: `แบบ ${d.code}`, tone: "new" });
        }
        for (const r of d.hw || []) {
          const code = String(r.code).trim().toUpperCase();
          if (adds.some((a) => NC(a.code) === NC(code)) || newAdds.some((a) => NC(a.code) === NC(code))) { skip++; continue; }
          const have = need.hw.find((x) => NC(x.code) === NC(code));
          const q = r.qty > 0 ? r.qty : r.len > 0 ? r.len : "";
          newAdds.push({ kind: "hw", code, d: r.desc || "", qty: q === "" ? "" : String(q), l: "", inv: "", u: r.u || "pcs.", fromPdf: true, src: d.code,
            note: [have ? `มีในใบแล้ว ${nlen(have.qty)} ${have.u || "pcs."} (จาก BOM แผง) — จำนวนนี้บวกเพิ่ม` : "", r.qty > 0 ? "" : r.len > 0 ? `ตารางไม่มี TOTAL — ใส่ ${r.len} ${r.u} จากช่อง DIM.A ให้ (แก้ได้)` : "ตารางไม่มีจำนวน", r.remark || ""].filter(Boolean).join(" · ") }); nh++;
        }
        drops[NC(d.code)] = `Site Item ${ns} · อุปกรณ์ ${nh}`;
        notes.push(`${d.code} (${d.title?.DESC || "แบบ Site Item + อุปกรณ์"}): Site Item ${ns} เบอร์ · อุปกรณ์ ${nh} รายการ${skip ? ` · ข้าม ${skip} (มีแล้ว)` : ""}${(d.units || []).length ? ` · แผงในแบบ: ${d.units.map((u) => `${u.code} ×${u.qty}`).join(", ")}` : ""}`);
      } else if (d.kind === "part" || d.kind === "sub") {
        if (exists(d.code)) {
          // ★ 2026-11-10 เบอร์มีในใบแล้ว → เทียบหัวกระดาษ: ความยาว (พาร์ท/ซับ) · วัสดุ INV (พาร์ท) — เจอต่าง = รายการ "เปลี่ยนตามแบบ" (ติ๊กออกได้)
          const cur = (d.kind === "part" ? need.parts : need.subs).find((x) => NC(x.code) === NC(d.code));
          const t = d.title || {}; const inv = String(t["INV.CODE"] || "").trim().toUpperCase(); const L = parseFloat(t.LENGTH);
          const got = [];
          if (cur && d.kind === "part") { const curInv = String(cur.inv || "").trim().toUpperCase(); const fin = String(t.FINISH || "").trim().toUpperCase(); const curF = String(cur.f || "").trim().toUpperCase(); const finChg = fin && fin !== "-" && fin !== curF; if (inv && inv !== "-" && inv !== curInv) got.push({ field: "mat", from: curInv || "—", to: inv, ...(finChg ? { fin, finFrom: curF || "—" } : {}) }); else if (finChg) got.push({ field: "fin", from: curF || "—", to: fin }); }   // สีเปลี่ยนอย่างเดียว (Rev "Revised finish colour") = รายการ "สี" ของตัวเอง   // ★ 2026-12-10 ผู้ใช้ "สีไม่เปลี่ยนตาม" (M-005: AL01500A → AL01500F1B · FINISH F1 → F1B) — สีตามแบบไปพร้อมวัสดุ
          // ★ 2026-11-11 หัวกระดาษ US มีความยาว 2 ช่อง: LENGTH เป็นนิ้ว (ปัดทีละ 1/16") กับ A เป็นมม. (ค่าจริง) — ใบที่ลงไว้ก่อนอ่านช่อง A ได้ เก็บค่าที่แปลงจากนิ้ว (2 15/16" = 74.6)
          //   แบบเดิมแผ่นเดิม อ่านใหม่ได้ 75 → ไม่ใช่ "แบบเปลี่ยนความยาว" แต่เป็นค่าเดียวกันที่ละเอียดกว่า → บอกให้ชัด (sameDim) จะได้ไม่เข้าใจว่าแบบแก้
          if (cur && Number.isFinite(L) && L > 0 && (cur.l == null || Math.abs(L - Number(cur.l)) > 0.05)) { const fromIn = t.LENGTH_IN ? inchToMm(t.LENGTH_IN) : null; got.push({ field: "len", from: cur.l ?? "—", to: L, sameDim: fromIn != null && cur.l != null && Math.abs(Number(cur.l) - fromIn) < 0.06, inch: t.LENGTH_IN || "" }); }
          if (got.length) {
            // ★ 2026-11-11 ผู้ใช้: "งานจริงความยาวไม่เปลี่ยน เปลี่ยนแค่ MATERIAL" → ความยาวที่ต่างจากในใบ = ไม่ติ๊กให้เอง (ต้องติ๊กเองถ้าจะเปลี่ยนจริง) · วัสดุยังติ๊กให้เหมือนเดิม
            //   เดิมติ๊กให้ทั้งคู่ → วางแบบเพื่อเปลี่ยนวัสดุ แล้วความยาวในใบถูกแก้ตามหัวกระดาษไปด้วยโดยไม่ตั้งใจ (74.6 → 75)
            const ents = got.map((g) => ({ id: `${NC(cur.code)}|${g.field}`, code: cur.code, kind: d.kind, file: d.file, on: false, ...g }));   // ★ 2026-11-11 (รอบ 2) ผู้ใช้เลือก "ใช้ความยาวจากช่อง A (มม.)" → ความยาวตามแบบติ๊กให้เหมือนวัสดุ · ติ๊กออกได้ถ้าไม่เอา
            setMatChg((m) => [...m.filter((x) => !ents.some((y) => y.id === (x.id || `${NC(x.code)}|${x.field || "mat"}`))), ...ents]);
            got.forEach((g) => foundL.push({ code: cur.code, what: g.field === "len" ? "ความยาว" : g.field === "fin" ? "สี (FINISH)" : "วัสดุ (INV)", from: g.from, to: g.to, where: d.kind === "sub" ? "ซับ" : "พาร์ท", tone: "chg" }));
            drops[NC(d.code)] = got.map((g) => (g.field === "len" ? `ยาว → ${g.to}` : g.field === "fin" ? `สี → ${g.to}` : `วัสดุ → ${g.to}${g.fin ? ` · สี → ${g.fin}` : ""}`)).join(" · ");
            notes.push(`${d.code}: ${got.map((g) => `${g.field === "len" ? "ความยาว" : g.field === "fin" ? "สี" : "วัสดุ"} ${g.from} → ${g.to}`).join(" · ")} (เลือก ใช้ตามแบบ / คงเดิม ในตาราง "เทียบกับแบบ")`); continue;
          }
          drops[NC(d.code)] = "ตรงเดิม"; foundL.push({ code: d.code, what: "ตรงกับใบเดิม", from: "", to: "", where: d.kind === "sub" ? "ซับ" : "พาร์ท", tone: "same" });
          notes.push(`${d.code}: ตรงกับใบเดิม (ความยาว / วัสดุไม่เปลี่ยน)`); continue;
        }
        const t = d.title || {}; const L = parseFloat(t.LENGTH); const inv = String(t["INV.CODE"] || "").trim();
        const old = null;   // ★ 2026-11-17 ตัวอักษรท้ายเบอร์เป็นส่วนของเบอร์ (X A กับ X B คนละชิ้น) → ไม่ยกเลิก X A ให้เองเมื่อวางแบบ X B อีกแล้ว — เพิ่มเป็นเบอร์ใหม่ (จะแทนกันจริง = ยกเลิกเองที่แท็บพาร์ท หรือแก้ที่ช่อง CODE)
        drops[NC(d.code)] = old ? `แทน ${old.code}` : "เพิ่มเป็นเบอร์ใหม่";
        // ★ 2026-11-10 เบอร์รุ่นใหม่ (REV) ของเบอร์ที่มีในใบ → ใช้จำนวนเดิม + ยกเลิกเบอร์เดิมให้ (แก้/ติ๊กออกได้ที่แท็บพาร์ท)
        if (old) { setRow("part", old.code, { type: "cancel" }); foundL.push({ code: `${old.code} → ${String(d.code).trim().toUpperCase()}`, what: "เปลี่ยนเบอร์ (REV ใหม่)", from: `${old.code} × ${nf(old.qty)}`, to: `${String(d.code).trim().toUpperCase()} × ${nf(old.qty)}`, where: "พาร์ท", tone: "chg" }); }
        else foundL.push({ code: String(d.code).trim().toUpperCase(), what: "เบอร์ใหม่ (ไม่มีในใบ)", from: "—", to: "ใส่จำนวนที่แท็บเพิ่มเบอร์ใหม่", where: d.kind === "sub" ? "ซับ" : "พาร์ท", tone: "new" });
        newAdds.push({ kind: d.kind, code: String(d.code).trim().toUpperCase(), d: t.DESC || "", qty: old ? String(old.qty) : "", l: Number.isFinite(L) ? String(L) : "", inv: inv && inv !== "-" ? inv : "", dest: ruleDest(d.code), procs: "ยิง", fromPdf: true, note: old ? `รุ่นใหม่ของ ${old.code} — ใช้จำนวนเดิม ${nf(old.qty)} และยกเลิก ${old.code} ให้แล้ว (ไม่ใช้แทน: ลบแถวนี้ + เอายกเลิกออกที่แท็บพาร์ท)` : (d.kind === "sub" ? "ซับใหม่: สร้าง QR ซับ · ลูกของซับตั้งที่หน้า ซับ / พาร์ท ของโปรเจค" : "") });
      } else if (scope && !ok) { drops[NC(d.code)] = `${scope === "panel" ? "แบบแผง" : "ซับ"}นี้ไม่อยู่ในใบ`; notes.push(`${d.code}: ${scope === "panel" ? "แบบแผง" : "ซับ"}นี้ไม่อยู่ในใบ`); }
      else notes.push(d.noText ? `${d.file}: เป็นไฟล์สแกน (ภาพ ไม่มีตัวอักษร) — ระบบอ่านแบบ / Rev จากไฟล์นี้ไม่ได้ · Rev ใช้ตามใบ Modify · ถ้าจะเก็บแบบเข้าคลัง ใช้ PDF ที่ export จาก CAD` : `อ่านไม่ออก: ${d.file}`);
    }
    // ★ 2026-11-11 ผู้ใช้: "ตอน Modify ให้ถามก่อนว่าจะเอาแบบไหน หลังอัพ PDF" → จุดที่แบบต่างจากเดิม (วัสดุ · ความยาว · จำนวนลูก · ลูกถูกเอาออก · ลูกใหม่) ยังไม่ถูกใช้
    //   จนกว่าจะเลือกทีละจุดในตาราง "เทียบกับแบบ" ว่า ใช้ตามแบบ / คงเดิม (dec) · วางไฟล์เดิมซ้ำ = คงคำตอบเดิมไว้
    // ★ 2026-12-07 โน้ตในแบบ (ทำสี / ของสำรอง) ที่พูดถึงเบอร์นี้ → เติมช่องหมายเหตุให้ (แก้ / ลบได้) · ไปกับเหตุผลของ Modify
    { const nmap = {}; for (const d of all) for (const [c, t] of Object.entries(d?.notes || {})) nmap[c] = nmap[c] ? `${nmap[c]} · ${t}` : t;
      const placed = new Set(); for (const f of foundL) { const c = NC(String(f.code).split(" → ").pop()); const t = f.tone !== "same" && nmap[c]; if (t) placed.add(c); if (t && !f.note) { f.note = t; f.noteFromPdf = true; } }
      // ★ 2026-12-07 (ต่อ) โน้ตที่ไม่มีแถวในตาราง (เบอร์ไม่เปลี่ยน · หรือโน้ตทั่วไปของแบบ) → บอกในข้อความหลังอ่านไฟล์ ให้รู้ว่าแบบสั่งทำสี / ของสำรอง
      notes.push(...drawingNoteLines(all, placed)); }
    if (foundL.length) setFound((f) => { const same = (x, y) => y.code === x.code && y.what === x.what && y.where === x.where; return [...f.filter((x) => !foundL.some((y) => same(x, y))), ...foundL.map((y) => { const o = f.find((x) => same(x, y) && String(x.to) === String(y.to)); if (!o) return y; const k = { ...y }; if (o.dec) { k.dec = o.dec; if (o.own != null) k.own = o.own; } if (o.note && !o.noteFromPdf) { k.note = o.note; k.noteFromPdf = false; } return k; })]; });
    if (Object.keys(srN).length) setSameRev((o) => { const n = { ...o }; for (const [k, v] of Object.entries(srN)) { if (v) n[k] = v; else delete n[k]; } return n; });
    if (Object.keys(drops).length) setDropped((o) => ({ ...o, ...drops }));
    if (Object.keys(dv).length) setDropVer((o) => ({ ...o, ...dv }));
    if (Object.keys(dl).length) setDropLen((o) => ({ ...o, ...dl }));
    if (kr.length) setKidRows((o) => [...o.filter((x) => !kr.some((y) => NC(y.owner) === NC(x.owner))), ...kr]);
    if (Object.keys(bChg).length) setBchg((o) => ({ ...o, ...bChg }));
    if (bAdds.length) setBadds((a) => [...a.filter((x) => !bAdds.some((y) => y.scope === x.scope && NC(y.owner) === NC(x.owner) && NC(y.code) === NC(x.code))), ...bAdds]);
    if (newAdds.length) { setAdds((a) => [...a, ...newAdds]); setTab("add"); notes.push(`เพิ่มเบอร์ใหม่ ${newAdds.length} เบอร์ — ใส่จำนวนในตาราง (ข้อมูลอื่นแก้ได้)`); }
    else if (jump) { setTab(jump.scope === "panel" ? "bom" : "sub"); setBscope(jump.scope); setBowner(jump.owner); }
    setPdfMsg({ ok: notes });
  }
  const initRef = useRef(false);
  useEffect(() => { if (initialFiles && initialFiles.length && !initRef.current) { initRef.current = true; onModPdfs(initialFiles); } }, [initialFiles]);
  const nDrawn = Object.keys(dropped).length;
  const nMiss = sheet ? sheetCmp.filter((x) => !x.drop).length : 0;
  const zone = (ref, drag, setDrag, onFiles) => ({ role: "button", tabIndex: 0, onClick: () => ref.current?.click(), onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ref.current?.click(); } },
    onDragOver: (e) => { e.preventDefault(); setDrag(true); }, onDragLeave: () => setDrag(false), onDrop: (e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); } });
  // ★ 2026-11-10 ผู้ใช้: ใบปะหน้ากับแบบวางที่เดียวกัน — ระบบแยกให้เอง (Excel / PDF ใบปะหน้า = ใบ · PDF แบบ = แบบ) · ใต้ช่องบอกว่าได้อะไรแล้ว
  const pdfDropEl = (
    <div className="rl-1drop">
      <div className={`rw-drop rw-drop-sm rl-step-drop ${pdfDrag ? "drag" : ""}`} {...zone(pdfRef, pdfDrag, setPdfDrag, onModPdfs)}>
        <div className="rw-drop-ic"><Icon name="plus" size={16} /></div>
        <div><b>{nDrawn || sheet ? "วางเพิ่มได้" : `วาง${addOnly ? "ใบปะหน้า Release" : "ใบ Modify (FM(DE)-00)"} + แบบที่${addOnly ? "เพิ่ม" : "แก้"} ที่นี่`}</b><span>วางพร้อมกันหลายไฟล์ได้ · ระบบแยกให้เองว่าไฟล์ไหนเป็นใบปะหน้า ไฟล์ไหนเป็นแบบ · ใบปะหน้า Excel / PDF · แบบ PDF (ซับ / แผง / พาร์ท / Site Item + อุปกรณ์)</span></div>
      </div>
      <input ref={pdfRef} type="file" accept=".pdf,.csv,.xls,.xlsx,.xlsm,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple hidden onChange={(e) => { onModPdfs(e.target.files); e.target.value = ""; }} />
      <div className="rl-1drop-st">
        <span className={`rl-1drop-chip ${sheet ? "ok" : ""}`}>{sheet ? "✓" : "○"} {addOnly ? "ใบปะหน้า" : "ใบ Modify"}: {sheet ? <><b>{sheet.roRaw || sheet.mVer || sheet.ro || sheet.file}</b> · {sheet.items.length} รายการ{sheet.refRo ? ` · อ้างถึง ${sheet.refRo}` : ""} <button type="button" className="rw-link" onClick={() => dropSheet()}>เอาออก</button></> : <span className="rw-muted">ยังไม่มี (ไม่มีก็ข้ามได้)</span>}</span>
        <span className={`rl-1drop-chip ${nDrawn && !nMiss ? "ok" : nMiss ? "warn" : ""}`}>{nDrawn && !nMiss ? "✓" : "○"} แบบ: {nDrawn ? <b>วางแล้ว {nDrawn} แบบ</b> : <span className="rw-muted">ยังไม่มี</span>}{sheet ? (nMiss ? <span className="rl-errtxt"> · ตามใบยังขาด {nMiss} แบบ</span> : nDrawn ? " · ครบตามใบ" : "") : ""}</span>
      </div>
    </div>);
  // ★ 2026-11-18 sim-test S9: กด "เอาออก" ที่ใบ Modify / ใบปะหน้า แล้วค่าที่ใบเลือกให้ยังค้าง (วัสดุ "ตามใบ Modify" · จำนวนจากใบ · เหตุผล) → บันทึกได้ทั้งที่ไม่มีใบ
  //   → คืนเป็น "ยังไม่ได้เลือก" · จำนวนที่เติมจากใบว่างกลับ · เหตุผลที่ระบบใส่จากใบถูกล้าง (ที่ผู้ใช้เลือก / พิมพ์เองไม่แตะ)
  const dropSheet = () => {
    const autos = found.map((f, i) => (f.auto && f.dec === "use" ? i : -1)).filter((i) => i >= 0);
    if (autos.length) { decide(autos, false); const set = new Set(autos); setFound((l) => l.map((f, i) => (set.has(i) ? { ...f, dec: undefined, auto: false } : f))); }
    if (adds.some((a) => a.sheetQ)) setAdds((xs) => xs.map((a) => (a.sheetQ ? { ...a, qty: "", sheetQ: false, note: String(a.note || "").split(" · ").filter((t) => !/^จำนวน .* จาก(ใบ Modify|ใบปะหน้า)$/.test(t)).join(" · ") } : a)));
    if (/^ตามใบ Modify /.test(reason)) setReason("");
    autoOnly.current = null;
    setSheet(null);
  };
  const sheetBad = !!sheet && sheetCmp.some((x) => (sheet.kind === "modify" ? !x.drop || x.verBad : x.status === "missing"));
  const verBadN = sheetCmp.filter((x) => x.verBad).length;
  const sheetEl = sheet ? (
    <div className={`rw-order-check ${sheetBad ? "warn" : "ok"}`} style={{ marginBottom: 10 }}>
      <div className="rw-order-h">
        <b>{sheet.kind === "modify" ? `ใบ Modify ${sheet.roRaw || sheet.mVer}` : `ใบปะหน้า ${sheet.roRaw || sheet.ro || sheet.file}`}</b>
        <span className="rw-muted">{[sheet.refRo && `อ้างถึง ${sheet.refRo}`, sheet.zone && `Zone ${sheet.zone}`, sheet.issuedBy && `โดย ${sheet.issuedBy}`, sheet.date].filter(Boolean).join(" · ")} · {sheet.items.length} รายการ{sheet.kind === "modify" ? ` · วางแบบแล้ว ${sheetCmp.filter((x) => x.drop).length}/${sheet.items.length}` : ""}</span>
        {verBadN ? <span className="rl-errtxt small" data-testid="rl-ver-bad">⚠ Ver. แบบไม่ตรงใบ {verBadN} รายการ — อาจวางแบบของ Modify ครั้งถัดไป</span> : null}
        {sheetBad ? null : <span className="rw-ok small">✓ ครบทุกรายการ</span>}
        {sheetBad ? null : <button type="button" className="rw-link" onClick={() => setSheetOpen((o) => !o)} aria-expanded={sheetOpen}>{sheetOpen ? "ซ่อนรายการ" : "ดูรายการ"}</button>}
        <button type="button" className="rw-link" style={sheetBad ? undefined : { marginLeft: 0 }} onClick={() => dropSheet()}>เอาออก</button>
      </div>
      {sheetBad || sheetOpen ? <table className="data-table rw-table rw-order-tbl">
        <thead><tr><th className="r">#</th><th>Part No.</th><th>Description</th><th>{sheet.kind === "modify" ? "Remarks" : "จำนวน"}</th><th>ในใบ {plan.ro}</th><th>แบบที่วางรอบนี้</th></tr></thead>
        <tbody>{[...sheetCmp, ...(sheet.others || []).map((x) => ({ ...x, other: true }))].sort((a, b) => (Number(a.item) || 0) - (Number(b.item) || 0)).map((x, i) => x.other ? (
          <tr key={`o|${x.code}|${i}`} className="rl-otherrow" title={x.ro ? `เบอร์นี้ปล่อยไว้ที่ใบ ${x.ro} — Modify ที่ใบนั้น (ไม่แก้ในใบ ${plan.ro})` : `ไม่พบเบอร์นี้ในใบที่อ้างถึง`}>
            <td className="r rw-muted">{x.item ?? ""}</td><td className="rw-mono rw-muted">{x.code}</td><td className="rw-desc rw-muted">{x.d}</td>
            <td className="rw-muted">{x.remark || (x.rev ? "REV." + x.rev : "")}</td>
            <td>{x.ro ? <Pill tone="muted">ของใบ {x.ro}</Pill> : <Pill tone="warn">ไม่พบในใบที่อ้างถึง</Pill>}</td>
            <td className="rw-muted small">{x.ro ? `Modify ที่ใบ ${x.ro}` : "—"}</td>
          </tr>) : (
          <tr key={`${x.code}|${i}`} className={(sheet.kind === "modify" ? !x.drop : x.status === "missing") ? "rl-errrow" : ""}>
            <td className="r rw-muted">{x.item ?? ""}</td><td className="rw-mono"><b>{x.code}</b>{x.typo ? <div className="rl-typo small" title="เบอร์ในใบไม่ตรงกับเบอร์ไหนเลย แต่ต่างจากเบอร์นี้แค่ 1 ตัวอักษร">ในใบพิมพ์ผิด? = {x.typo}</div> : null}</td><td className="rw-desc">{x.d}</td>
            <td>{sheet.kind === "modify" ? (x.remark || (x.rev ? "REV." + x.rev : "")) : <>{nlen(x.qty)}{x.unit ? <small className="rw-muted"> {x.unit}</small> : null}</>}</td>
            <td>{sheet.kind === "modify" ? (x.inPlan ? <Pill tone="ok">{x.inPlan === "panel" ? "แผง" : x.inPlan === "sub" ? "ซับ" : "พาร์ท"}</Pill> : /^(เพิ่มเป็นเบอร์ใหม่|แทน )/.test(String(x.drop || "")) ? <Pill tone="info">เบอร์ใหม่ (เพิ่มในใบ)</Pill> : <Pill tone="bad">ไม่อยู่ในใบ</Pill>) : (x.status === "missing" ? <Pill tone="bad">ยังไม่อยู่ในใบ</Pill> : x.status === "ok" ? <Pill tone="ok">มี {nlen(x.have)}</Pill> : <Pill tone="warn">มี {nlen(x.have)}</Pill>)}</td>
            <td>{x.drop ? <span className="rw-ok small">✓ {x.drop}</span> : <span className="rl-errtxt small">ยังไม่ได้วางแบบ</span>}{x.verBad ? <div className="rl-errtxt small" data-testid="rl-ver-row" title="Ver. ในกรอบชื่อแบบที่วาง ไม่ตรงกับ Ver. ที่ใบ Modify ระบุ — ตรวจว่าใช้ไฟล์แบบถูกครั้งหรือไม่">⚠ ใบระบุ Ver.{x.ver} · แบบที่วาง Ver.{x.dwgVer}</div> : null}</td>
          </tr>))}</tbody>
      </table> : null}
    </div>) : null;
  const togChg = (id, on) => setMatChg((m) => m.map((y) => ((y.id || `${NC(y.code)}|${y.field || "mat"}`) === id ? { ...y, on } : y)));
  const chgOf = (f) => matChg.find((x) => (x.id || `${NC(x.code)}|${x.field || "mat"}`) === `${NC(f.code)}|${f.what === "วัสดุ (INV)" ? "mat" : f.what === "สี (FINISH)" ? "fin" : "len"}`);
  const decide = (idxs, use) => {
    const rows = idxs.map((i) => found[i]).filter((f) => f && askRow(f));
    for (const f of rows) {
      if (f.act && f.act.t === "bchg") setBchg((o) => { const r = { ...o }; if (use) r[f.act.k] = f.act.v; else delete r[f.act.k]; return r; });
      else if (f.act && f.act.t === "badd") { const a = f.act.a; setBadds((l) => { const rest = l.filter((x) => !(x.scope === a.scope && NC(x.owner) === NC(a.owner) && NC(x.code) === NC(a.code))); return use ? [...rest, a] : rest; }); }
      else { const c = chgOf(f); if (c) togChg(c.id || `${NC(c.code)}|${c.field || "mat"}`, use); }
    }
    const set = new Set(idxs); setFound((l) => l.map((f, i) => (set.has(i) && askRow(f) ? { ...f, dec: use ? "use" : "keep", own: undefined } : f)));
  };
  // ★ 2026-12-07 ผู้ใช้: "ให้แก้จำนวนเองได้ด้วยดีไหม" · "ทำเลย" — แถวจำนวน (จำนวนลูก/ชุด · ลูกใหม่ · ลูกถูกเอาออก) พิมพ์จำนวนเองได้
  //   (แบบอ่านผิด / แบบมีโน้ตเพิ่มสำรอง เช่น 202SD "+4 SPARES") · 0 = ยกเลิก · ว่าง = ยังไม่ได้เลือก
  const qtyRow = (f) => !!f.act && (f.act.t === "bchg" || f.act.t === "badd");
  const decideOwn = (i, raw) => {
    const f = found[i]; if (!f || !qtyRow(f)) return;
    const v = String(raw ?? "").trim(); const q = Number(v); const ok = v !== "" && Number.isFinite(q) && q >= 0;
    if (f.act.t === "bchg") setBchg((o) => { const r = { ...o }; if (!ok) delete r[f.act.k]; else r[f.act.k] = q > 0 ? { type: "qty", qty: String(q) } : { type: "cancel" }; return r; });
    else { const a = f.act.a; setBadds((l) => { const rest = l.filter((x) => !(x.scope === a.scope && NC(x.owner) === NC(a.owner) && NC(x.code) === NC(a.code))); return ok && q > 0 ? [...rest, { ...a, qty: String(q) }] : rest; }); }
    setFound((l) => l.map((x, k) => (k === i ? { ...x, dec: ok ? "own" : undefined, own: v } : x)));
  };
  const setNote = (i, v) => setFound((l) => l.map((x, k) => (k === i ? { ...x, note: v, noteFromPdf: false } : x)));
  const askIdx = found.map((f, i) => (askRow(f) ? i : -1)).filter((i) => i >= 0);
  // ★ 2026-11-17 ผู้ใช้: "ใช่ เลือกให้เอง" — เบอร์ที่อยู่ในใบ Modify + วางแบบมาแล้ว → วัสดุ (INV) เลือก "ใช้ตามแบบ" ให้เลย (เปลี่ยนเป็น คงเดิม ได้)
  //   เฉพาะวัสดุ — ความยาวยังต้องเลือกเอง (ผู้ใช้ 2026-11-11: งานจริงความยาวไม่เปลี่ยน เปลี่ยนแค่ MATERIAL) · ทำครั้งเดียวต่อแถว (auto)
  const autoIdx = sheet && sheet.kind === "modify" && !addOnly ? found.map((f, i) => (f.what === "วัสดุ (INV)" && askRow(f) && !f.dec && !f.auto && sheet.items.some((it) => NC(it.code) === NC(f.code) || baseOf(it.code) === baseOf(f.code)) ? i : -1)).filter((i) => i >= 0) : [];
  useEffect(() => {
    if (!autoIdx.length) return;
    decide(autoIdx, true);
    const set = new Set(autoIdx); setFound((l) => l.map((f, i) => (set.has(i) ? { ...f, auto: true } : f)));
  });
  const matChgEl = found.length && !addOnly ? (
    <div className="rl-found">
      <div className="rl-found-h"><b>เทียบกับแบบที่วาง</b><span className="rw-muted small">{found.filter((f) => f.tone !== "same").length} จุดที่ต่างจากเดิม · {found.filter((f) => f.tone === "same").length} แบบตรงเดิม</span>
        {undecided ? <Pill tone="warn">ยังไม่ได้เลือก {undecided} จุด</Pill> : askIdx.length ? <Pill tone="ok">เลือกครบแล้ว</Pill> : null}
        {askIdx.length ? <><button type="button" className="btn btn-ghost btn-sm" onClick={() => decide(askIdx, true)}>ใช้ตามแบบทั้งหมด</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => decide(askIdx, false)}>คงเดิมทั้งหมด</button></> : null}
        <button type="button" className="rw-link small" onClick={() => setFound((l) => l.filter((f) => askRow(f) && !f.dec))}>ซ่อนที่เลือกแล้ว</button></div>
      <div className="rl-found-tw"><table className="rl-sc-table rl-cmp-t">
        <thead><tr><th style={{ width: 250 }}>จะเอาแบบไหน</th><th>เบอร์</th><th>อยู่ที่</th><th>ต่างตรงไหน</th><th className="r">เดิม</th><th /><th>ตามแบบ</th><th>หมายเหตุ</th></tr></thead>
        <tbody>{found.map((f, i) => { const c = isMatRow(f) ? chgOf(f) : null; const ask = askRow(f);
          const ai = !f.act && f.tone === "new" ? adds.findIndex((a) => NC(a.code) === NC(f.code)) : -1; const an = ai >= 0 ? adds[ai] : null; const needQ = !!an && !(Number(an.qty) > 0); return (
          <tr key={i} className={`rl-cmp-${f.tone === "same" ? "same" : f.tone} ${(ask && !f.dec) || needQ ? "rl-ask" : ""}`}>
            <td>{ask ? <><span className="rl-dec" role="group" aria-label={`${f.what} ของ ${f.code}`}><button type="button" className={f.dec === "use" ? "on use" : ""} aria-pressed={f.dec === "use"} onClick={() => decide([i], true)}>ใช้ตามแบบ</button><button type="button" className={f.dec === "keep" ? "on keep" : ""} aria-pressed={f.dec === "keep"} onClick={() => decide([i], false)}>คงเดิม</button>{qtyRow(f) ? <button type="button" className={f.own != null ? "on own" : ""} aria-pressed={f.dec === "own"} title="พิมพ์จำนวนเอง (เช่น แบบมีโน้ตเพิ่มของสำรอง) · 0 = ยกเลิก" onClick={() => { if (f.own == null) decideOwn(i, f.act.t === "badd" ? f.act.a.qty : f.act.v.type === "qty" ? f.act.v.qty : String(parseFloat(String(f.from)) || 0)); }} data-testid="rl-own">แก้เอง</button> : null}</span>{f.auto && f.dec === "use" ? <small className="rw-muted rl-dec-note">ตามใบ Modify</small> : null}</> : f.tone === "same" ? <span className="rw-muted">=</span> : needQ ? <b className="rl-errtxt small">ใส่จำนวน →</b> : <span className="rw-ok" title="ใส่ให้แล้ว — แก้ต่อได้ที่แท็บด้านล่าง">✓ {an ? "เพิ่มให้แล้ว" : "ใส่ให้แล้ว"}</span>}</td>
            <td className="rw-mono"><b>{f.code}</b></td><td className="small">{f.where}</td><td className="small"><b>{f.what}</b>{c && c.sameDim ? <div className="rw-muted small">{`แบบไม่ได้แก้ความยาว — ค่าช่อง A ของตาราง (${c.to} มม.) ละเอียดกว่าค่าที่แปลงจากนิ้ว (${c.inch})`}</div> : null}</td>
            <td className="r rw-mono">{f.from !== "" ? (f.dec === "keep" ? <b>{String(f.from)}</b> : <s className="rl-old">{String(f.from)}</s>) : null}</td><td className="rw-muted">{f.tone === "same" ? "" : "→"}</td>
            <td className="rw-mono">{an ? <label className="rl-inq">{an.sheetQ ? "จำนวนตามใบ" : "จำนวน"} <input className="input rw-cell rl-qty" type="number" min={an.kind === "hw" ? "0.01" : "1"} step={an.kind === "hw" ? "0.01" : "1"} placeholder="จำนวน" value={an.qty} onChange={(e) => { const v = e.target.value; setAdds((xs) => xs.map((x, k) => (k === ai ? { ...x, qty: v } : x))); }} aria-label={`จำนวน ${an.code}`} /></label> : f.own != null && qtyRow(f) ? <label className="rl-inq">แก้เอง <input className="input rw-cell rl-qty" type="number" min="0" step="any" value={f.own} autoFocus onChange={(e) => decideOwn(i, e.target.value)} aria-label={`จำนวนที่แก้เอง ${f.code}`} data-testid="rl-ownq" />{f.dec === "own" ? <small className="rw-muted"> แบบ: {String(f.to)}</small> : null}</label> : f.dec === "keep" ? <s className="rl-old">{String(f.to)}</s> : <b className={f.tone === "bad" ? "rl-errtxt" : f.tone === "same" ? "rw-muted" : "rl-new"}>{String(f.to)}</b>}</td>
            <td>{f.tone === "same" ? null : <input className="input rw-cell rl-note" value={f.note || ""} placeholder="เช่น ทาสีหัว F1B" onChange={(e) => setNote(i, e.target.value)} aria-label={`หมายเหตุ ${f.code}`} data-testid="rl-fnote" data-frompdf={f.noteFromPdf ? "1" : undefined} title={f.noteFromPdf ? "เติมให้จากโน้ตในแบบ (แก้ / ลบได้) — ไปกับเหตุผลของ Modify" : "หมายเหตุของจุดนี้ — ไปกับเหตุผลของ Modify (เช่น ทำสี / ของสำรอง)"} />}</td>
          </tr>); })}</tbody>
      </table></div>
      <div className="rw-muted small">จุดที่ต่างจากเดิมยังไม่ถูกใช้จนกว่าจะเลือก · เลือกแล้วเปลี่ยนใจได้ · จำนวนไม่ตรงแบบ (เช่น แบบมีโน้ตขอของสำรอง) กด "แก้เอง" แล้วพิมพ์จำนวน (0 = ยกเลิก) · หมายเหตุต่อแถว (เช่น ทาสีหัว) ไปกับเหตุผลของ Modify · เบอร์ใหม่ / Site Item ใส่จำนวนในตารางนี้ได้เลย (ข้อมูลอื่นแก้ที่แท็บ "เพิ่มเบอร์ใหม่") · ความยาว / วัสดุ = ใบปล่อยล็อตถัดไปใช้ค่าใหม่ (ล็อตที่ปล่อยแล้วไม่เปลี่ยน)</div>
    </div>) : null;
  const pdfMsgEl = pdfMsg ? (
    <div className={`rw-msg ${pdfMsg.bad ? "bad" : pdfMsg.info ? "info" : "ok"}`} style={{ marginTop: 0, marginBottom: 10 }}>
      {pdfMsg.bad || pdfMsg.info || <>{pdfMsg.ok.map((t, i) => <div key={i}>✓ {t}</div>)}<div className="rw-muted small">ตรวจแล้วแก้ต่อได้ · ยังไม่บันทึกจนกว่าจะกด "{addOnly ? "เพิ่มรายการ" : `บันทึก ${ver}`}"</div></>}
      {pdfMsg.ok || pdfMsg.bad ? <button type="button" className="rw-link" style={{ marginLeft: 8 }} onClick={() => setPdfMsg(null)}>ปิด</button> : null}
    </div>) : null;
  // ★ 2026-11-04 ผู้ใช้: "Sub ให้มีที่เดียวพอ" — แก้ลูกของซับอยู่ในแท็บ "ซับ" (ปุ่ม แก้ลูก) · แท็บ BOM เหลือแผงอย่างเดียว
  const bomEditorEl = (
    <div className="rl-bomedit">
              <div className="rl-tools">
                {bscope === "sub" ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBowner("")}>← รายการซับ</button> : null}
                <select className="select rw-mono" value={bowner} onChange={(e) => setBowner(e.target.value)} aria-label="เลือกซับ/แผง" style={{ minWidth: 260 }}>
                  <option value="">— เลือก{bscope === "panel" ? "แบบแผง" : "ซับ"} —</option>
                  {(bscope === "panel" ? need.panels.map((x) => ({ code: x.code, d: x.d, n: x.qty })) : need.subs.filter((x) => x.hasBom && !x.cancelled).map((x) => ({ code: x.code, d: x.d, n: x.qty })))
                    .map((o) => <option key={o.code} value={o.code}>{o.code} · ใช้ {nf(o.n)}{bscope === "panel" ? " ใบ" : " ชุด"}{o.d ? ` · ${o.d}` : ""}</option>)}
                </select>
                <span className="rw-muted small">{bscope === "panel" ? "แก้ BOM แผง = มีผลกับแผงทุกใบของแบบนั้น" : "แก้ BOM ซับ = มีผลกับทุกที่ที่ใช้ซับนี้"} · ระบบคำนวณยอดต้องใช้ทั้งใบใหม่ให้เอง และลดในล็อตที่ปล่อยแล้ว</span>
              </div>
              {bowner ? (() => {
                const col = bomCol(bscope); const ok = findKey(col, bowner); const items = ok ? col[ok].items || [] : [];
                const dOf = (t, c) => { const m = t === "sub" ? plan.bom.subs : plan.bom.parts; const k = findKey(m, c); return k ? m[k].d || "" : ""; };
                return (
                  <>
                    <table className="data-table rw-table" onContextMenu={menu.open(() => [{ icon: "＋", label: `เพิ่มลูกใหม่ใน ${ok}`, onClick: () => addBlankKid(bscope, ok) }])}>
                      <thead><tr><th>ชนิด</th><th>เบอร์ลูก</th><th>Description</th><th className="r">จำนวน/ชุด</th><th>การแก้</th><th>ค่าใหม่</th></tr></thead>
                      <tbody>{items.map((it, idx) => {
                        const k = `${bscope}|${ok}|${idx}`; const c = bchg[k] || {}; const cx = it[4] === "ยกเลิก"; const orig = it[6] != null ? it[6] : null;
                        const set = (patch) => setBchg((o) => { const nx = { ...(o[k] || {}), ...patch }; const r = { ...o }; if (!nx.type) delete r[k]; else r[k] = nx; return r; });
                        return (
                          <tr key={idx} className={`${cx ? "rl-cancelrow" : ""} ${c.type ? "rl-sel" : ""}`} onContextMenu={menu.open(() => [
                            { icon: "＋", label: `เพิ่มลูกใหม่ใน ${ok}`, onClick: () => addBlankKid(bscope, ok) }, "-", { head: it[1] },
                            { label: "แก้จำนวน", disabled: cx, onClick: () => set({ type: "qty", qty: c.qty ?? String(it[2]) }) },
                            { label: "แก้เบอร์ (แทนด้วยเบอร์อื่น)", disabled: cx, onClick: () => set({ type: "replace" }) },
                            { label: "ยกเลิกลูกนี้", danger: true, disabled: cx, onClick: () => set({ type: "cancel" }) },
                            c.type ? { label: "ล้างการแก้ของแถวนี้", onClick: () => set({ type: undefined, qty: undefined, newCode: undefined }) } : null])}>
                            <td>{it[0] === "sub" ? "ซับ" : "พาร์ท"}</td>
                            <td className="rw-mono"><Code code={it[1]} cancel={cx || c.type === "cancel" || c.type === "replace"} added={it[8] === "add" ? it[5] : null} />{cx && it[7] ? <> → <b>{it[7]}</b></> : null}{cx && !it[7] ? <> <Pill tone="bad">ยกเลิก {it[5]}</Pill></> : null}</td>
                            <td className="rl-desc"><span>{dOf(it[0], it[1])}</span></td>
                            <td className="r">{cx ? <span className="rl-cxq">{nf(orig ?? it[2])}</span> : orig != null && orig !== it[2] ? <ModQty orig={orig} cur={it[2]} ver={it[5]} /> : nf(it[2], it[2] % 1 ? 2 : 0)}</td>
                            <td>{cx ? <span className="rw-muted small">แก้ไปแล้ว {it[5]}</span> : (
                              <select className="select rw-cellsel rl-modsel" value={c.type || ""} onChange={(e) => set({ type: e.target.value || undefined, qty: e.target.value === "qty" ? (c.qty ?? String(it[2])) : c.qty })} aria-label={`การแก้ ${it[1]}`}>
                                <option value="">—</option><option value="qty">แก้จำนวน</option><option value="replace">แก้เบอร์ (แทนด้วยเบอร์อื่น)</option><option value="cancel">ยกเลิกลูกนี้</option>
                              </select>)}</td>
                            <td>{c.type === "qty" ? <input className="input rw-cell rl-qty" type="number" min="0" step="any" value={c.qty ?? ""} onChange={(e) => set({ qty: e.target.value })} aria-label={`จำนวนใหม่ ${it[1]}`} />
                              : c.type === "replace" ? <span className="rl-addform"><input className="input rw-mono" placeholder="เบอร์ใหม่ *" value={c.newCode || ""} onChange={(e) => set({ newCode: e.target.value.toUpperCase() })} aria-label={`เบอร์ใหม่แทน ${it[1]}`} /><input className="input rw-cell rl-qty" type="number" min="0" step="any" placeholder={String(it[2])} value={c.qty ?? ""} onChange={(e) => set({ qty: e.target.value })} aria-label="จำนวนของเบอร์ใหม่" /></span>
                              : c.type === "cancel" ? <b className="rl-errtxt">ยกเลิก</b> : null}</td>
                          </tr>); })}
                        {badds.map((a, bi) => (a.scope !== bscope || NC(a.owner) !== NC(ok)) ? null : (() => {
                          const up = (patch) => setBadds((xs) => xs.map((x, j) => (j === bi ? { ...x, ...patch } : x)));
                          const bad = !String(a.code || "").trim() || !(Number(a.qty) > 0);
                          return (
                            <tr key={a._new || `b${bi}`} className={`rl-sel ${bad ? "rl-needqty" : ""}`} onContextMenu={menu.open(() => [
                              { icon: "＋", label: "เพิ่มแถวใต้นี้", onClick: () => addBlankKid(bscope, ok, bi) }, "-",
                              { icon: "×", label: "ลบแถวนี้", danger: true, onClick: () => setBadds((xs) => xs.filter((_, j) => j !== bi)) }])}>
                              <td><select className="select rw-cellsel" value={a.kind} onChange={(e) => up({ kind: e.target.value })} aria-label="ชนิดลูก"><option value="part">พาร์ท</option><option value="sub">ซับ</option></select></td>
                              <td className="rw-mono"><input className="input rw-cell rw-mono" placeholder="เบอร์ลูก *" value={a.code} autoFocus={!!a._new && !a.code} onChange={(e) => up({ code: e.target.value.toUpperCase() })} aria-label="เบอร์ลูกที่เพิ่ม" /> <Pill tone="mod">เพิ่ม {ver}</Pill></td>
                              <td><input className="input rw-cell" placeholder="Description" value={a.d || ""} onChange={(e) => up({ d: e.target.value })} aria-label={`Description ${a.code || "ลูกใหม่"}`} /></td>
                              <td className="r"><input className="input rw-cell rl-qty" type="number" min="0" step="any" placeholder="จำนวน *" value={a.qty} onChange={(e) => up({ qty: e.target.value })} aria-label={`จำนวน/ชุด ${a.code || "ลูกใหม่"}`} /></td>
                              <td colSpan={2}><button type="button" className="rw-x" onClick={() => setBadds((xs) => xs.filter((_, j) => j !== bi))} aria-label={`เอา ${a.code || "แถวนี้"} ออก`}>×</button>{bad ? <span className="rw-muted small"> ใส่เบอร์ + จำนวน/ชุด</span> : null}</td>
                            </tr>); })())}
                      </tbody>
                    </table>
                    <div className="rw-muted small" style={{ padding: "6px 10px 0" }}>คลิกขวาที่ตาราง = เพิ่มแถว / แก้ / ยกเลิก</div>
                    <div className="rl-addform" style={{ padding: 10 }}>
                      <b className="small">เพิ่มลูกใน {bowner}:</b>
                      <select className="select" value={bform.kind} onChange={(e) => setBform({ ...bform, kind: e.target.value })} aria-label="ชนิดลูก"><option value="part">พาร์ท</option><option value="sub">ซับ</option></select>
                      <input className="input rw-mono" placeholder="เบอร์ลูก *" value={bform.code} onChange={(e) => setBform({ ...bform, code: e.target.value.toUpperCase() })} aria-label="เบอร์ลูกที่เพิ่ม" />
                      <input className="input" placeholder="Description" value={bform.d} onChange={(e) => setBform({ ...bform, d: e.target.value })} aria-label="Description ลูก" />
                      <input className="input" type="number" min="0" step="any" placeholder="จำนวน/ชุด *" value={bform.qty} onChange={(e) => setBform({ ...bform, qty: e.target.value })} aria-label="จำนวนลูกที่เพิ่ม" />
                      <button type="button" className="btn btn-accent btn-sm" disabled={!bform.code.trim() || !(Number(bform.qty) > 0)} onClick={() => { setBadds((a) => [...a, { ...bform, scope: bscope, owner: ok, code: bform.code.trim().toUpperCase() }]); setBform({ kind: "part", code: "", qty: "", d: "" }); }}><Icon name="plus" size={13} /> เพิ่ม</button>
                    </div>
                  </>);
              })() : <div className="rw-muted small" style={{ padding: 12 }}>เลือกซับหรือแบบแผงด้านบน แล้วแก้เบอร์ / จำนวนของลูกแต่ละตัวได้ · เพิ่มลูกใหม่ · ยกเลิกลูก</div>}
              {badds.some((a) => !(bowner && a.scope === bscope && NC(a.owner) === NC(findKey(bomCol(bscope), bowner) || bowner))) ? (
                <table className="data-table rw-table">
                  <thead><tr><th>เพิ่มใน</th><th>ลูก</th><th className="r">จำนวน/ชุด</th><th /></tr></thead>
                  <tbody>{badds.map((a, i) => (bowner && a.scope === bscope && NC(a.owner) === NC(findKey(bomCol(bscope), bowner) || bowner)) ? null : <tr key={i}><td className="rw-mono">{a.scope === "panel" ? "แผง" : "ซับ"} {a.owner}</td><td className="rw-mono"><b>{a.code}</b> <Pill tone="mod">เพิ่ม {ver}</Pill></td><td className="r">{nf(Number(a.qty), 2)}</td><td><button type="button" className="rw-x" onClick={() => setBadds((x) => x.filter((_, j) => j !== i))} aria-label={`เอา ${a.code} ออก`}>×</button></td></tr>)}</tbody>
                </table>) : null}
              {edits.length ? (
                <div className="rl-bomfx">
                  <b className="small">ผลต่อยอดต้องใช้ทั้งใบ ({derivedSet.size} เบอร์)</b>
                  {ops.items.filter((it) => derivedSet.has(NC(it.code))).map((it) => <div key={it.code} className="small"><span className="rw-mono"><Code code={it.code} cancel={it.type === "cancel"} /></span> {it.type === "cancel" ? <>ยกเลิก <span className="rl-cxq">{nf(it.before)}</span></> : <><s className="rl-old">{nf(it.before)}</s> → <b className="rl-new">{nf(it.after)}</b></>}{it.lots.map((l) => <span key={l.lot} className="rw-muted"> · {l.lot}: {l.cancel ? "ยกเลิก" : `${nf(l.before)} → ${nf(l.after)}`}</span>)}{errOf(it.code) ? <span className="rl-errtxt"> ✗ {errOf(it.code).slice(it.code.length + 1)}</span> : null}</div>)}
                  {bomFx.adds.map((a) => <div key={a.code} className="small"><span className="rw-mono"><b>{a.code}</b></span> <Pill tone="mod">เพิ่ม {ver}</Pill> {nf(a.qty)}</div>)}
                </div>) : null}
            </div>
  );
  return (
    <>
      <div className="rl-back" onClick={tryClose} />
      <aside className="rl-drawer rm" role="dialog" aria-modal="true" aria-label={`Modify Release ${plan.ro}`}>
        {menu.el}
        <div className="rl-dr-head">
          <div className="rl-dr-title">
            <h2>{addOnly ? `เพิ่มรายการ · Release ${plan.ro}` : `Modify Release ${plan.ro}`}</h2>
            {addOnly ? null : <input className="input rw-mono rl-lotno" value={verRaw} placeholder={modVer(autoNo)} onChange={(e) => setVerRaw(e.target.value.replace(/[^0-9]/g, ""))} aria-label="เลข M (ว่าง = อัตโนมัติ)" title="เลข M — ว่าง = เลขถัดไปอัตโนมัติ" />}
            {addOnly ? null : <input className="input rl-date" type="date" value={date} max={todayYmd()} onChange={(e) => setDate(e.target.value)} aria-label="วันที่ของ M ตามเอกสาร" />}
            {addOnly ? null : <input className="input rl-note" value={reason} placeholder="เหตุผล (ไม่ใส่ก็ได้ — ระบบสรุปให้) เช่น ลูกค้าแจ้งลดจำนวน / แบบ Rev B" onChange={(e) => setReason(e.target.value)} aria-label="เหตุผลของการ Modify" />}
          </div>
          <button type="button" className="rl-x" onClick={tryClose} aria-label="ปิด" disabled={!!busy}>×</button>
        </div>
        {addOnly ? <p className="rl-dr-sub">เพิ่มเบอร์ / Site Item / อุปกรณ์ ที่ยังไม่มีในใบนี้ — วาง PDF แบบ (เช่น แบบ mock-up ที่มี BILL SITE ITEM + FASTENER COMPONENT LIST) หรือพิมพ์เอง · <b>ไม่นับเป็น Modify</b> ไม่มีเลข M · ของเดิมไม่เปลี่ยน · ถ้าต้องแก้จำนวน/ยกเลิกของเดิม ใช้ ✎ Modify</p> : null}
        {addOnly ? null : <p className="rl-dr-sub">{ver}{verErr ? <b className="rl-errtxt"> · {verErr}</b> : null} · แก้ยอดต้องใช้ทั้งใบ / ยกเลิกเบอร์ / ยกเลิกที่อยู่แผงที่ยังไม่ปล่อย / เพิ่มเบอร์ใหม่ · ของที่ปล่อยแล้วเกินยอดใหม่ ระบบลด/ยกเลิกในล็อตให้ (ล็อตล่าสุดก่อน · ไม่ต่ำกว่าที่ทำแล้ว) · จำนวนเดิมขีดฆ่า · เบอร์ที่ยกเลิกเป็นสีแดง{lim.s === "err" ? ` · ⚠ อ่านยอดที่ทำแล้วไม่ได้ (${lim.err})` : ""}</p>}
        {!addOnly && updEdits.length ? <p className="rl-dr-sub" data-testid="rl-upd-note"><b>{asUpdate ? "อัปเดต (ไม่นับ M)" : forceM ? `นับเป็น ${ver} (เลือกเอง)` : "ต้องแยกบันทึก"}:</b> แบบ {updOwners.map((c) => `${c} REV. ${(sameRev[Object.keys(sameRev).find((k) => k.endsWith("|" + NC(c)))] || {}).rev || "-"}`).join(", ")} ไม่ได้เปลี่ยน REV. แต่ตารางลูกต่างจากใบ — แก้เป็น BOM ของใบเอง ไม่มีเลข M · ดูย้อนหลังที่ประวัติ (อัปเดต)</p> : null}
        {addOnly ? null : <div className="rl-tabs" role="tablist">
          {[["part", "พาร์ท", need.parts.length], ["sub", "ซับ", need.subs.length], ["bom", "BOM แผง", null], ["add", "เพิ่มเบอร์ใหม่", null], ["addr", "ที่อยู่แผง", plan.units.length]].map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`rl-tab ${tab === k ? "on" : ""}`} onClick={() => { setTab(k); if (k === "bom") { setBscope("panel"); setBowner(""); } else if (k === "sub") { setBscope("sub"); setBowner(""); } }}>
              <b>{l}</b><small>{n != null ? `${nf(n)} รายการ` : k === "bom" ? "แก้เบอร์/จำนวนลูกในแผง" : "เบอร์ที่ไม่มีใน BOM"}{tabCount(k) ? <em>แก้ {tabCount(k)}</em> : null}</small>
            </button>))}
        </div>}
        <div className="rl-dr-top" ref={topRef}>{pdfDropEl}{sheetEl}{kidWarnEl}{matChgEl}{pdfMsgEl}</div>
        {tab !== "add" && tab !== "bom" && !(tab === "sub" && bowner) ? (
          <div className="rl-tools">
            <input className="input rw-search" style={{ marginTop: 0 }} placeholder={tab === "addr" ? "ค้นหาที่อยู่ / Unit" : "ค้นหาเบอร์ / description"} value={q} onChange={(e) => setQ(e.target.value)} />
            {tab !== "addr" ? <label className="rw-check"><input type="checkbox" checked={onlyChg} onChange={(e) => setOnlyChg(e.target.checked)} /> เฉพาะที่แก้</label> : null}
          </div>) : null}
        <div className="table-wrap rw-tw rl-tw">
          {tab === "sub" && bowner ? bomEditorEl : tab === "part" || tab === "sub" ? (
            <table className="data-table rw-table">
              <thead><tr><th>Code</th><th>Description</th><th className="r">ต้องใช้</th><th className="r">ปล่อยแล้ว</th><th>การแก้</th><th className="r">ยอดใหม่</th><th>ผล</th></tr></thead>
              <tbody>{rows.slice(0, 500).map((r) => {
                const c = chg[key(tab, r.code)] || {}; const it = itemOf(r.code); const e = errOf(r.code); const done = relQty(r.code);
                const active = c.type && !(c.type === "qty" && (String(c.qty).trim() === "" || Number(c.qty) === r.qty));
                return (
                  <tr key={r.code} className={`${e ? "rl-errrow" : active ? "rl-sel" : ""} ${r.cancelled ? "rl-cancelrow" : ""}`} onContextMenu={menu.open(() => [
                    { icon: "＋", label: `เพิ่ม${tab === "sub" ? "ซับ" : "พาร์ท"}ใหม่ (เบอร์ที่ไม่มีในใบ)`, onClick: () => addBlank(tab === "sub" ? "sub" : "part") }, "-", { head: r.code },
                    { label: "แก้จำนวน", disabled: !!r.cancelled, onClick: () => setRow(tab, r.code, { type: "qty", qty: c.qty ?? String(r.qty) }) },
                    { label: "ยกเลิกเบอร์", danger: true, disabled: !!r.cancelled, onClick: () => setRow(tab, r.code, { type: "cancel" }) },
                    tab === "sub" && r.hasBom && !r.cancelled ? { label: "แก้ลูกในซับนี้", onClick: () => { setBscope("sub"); setBowner(r.code); } } : null,
                    c.type ? { label: "ล้างการแก้ของแถวนี้", onClick: () => setRow(tab, r.code, { type: undefined, qty: undefined }) } : null])}>
                    <td className="rw-mono"><Code code={r.code} cancel={!!r.cancelled || c.type === "cancel"} added={r.added} /></td>
                    <td className="rl-desc"><span>{r.d}</span></td>
                    <td className="r"><ModQty orig={r.orig} cur={r.qty} ver={r.modVer} cancel={!!r.cancelled} /></td>
                    <td className="r">{done ? nf(done) : ""}</td>
                    <td>{r.cancelled ? <span className="rw-muted small">ยกเลิกแล้ว</span> : (
                      <select className="select rw-cellsel rl-modsel" value={c.type || ""} onChange={(ev) => setRow(tab, r.code, { type: ev.target.value || undefined, qty: ev.target.value === "qty" ? (c.qty ?? String(r.qty)) : c.qty })} aria-label={`การแก้ ${r.code}`}>
                        <option value="">—</option><option value="qty">แก้จำนวน</option><option value="cancel">ยกเลิกเบอร์</option>
                      </select>)}
                      {tab === "sub" && r.hasBom && !r.cancelled ? (() => { const nE = edits.filter((x) => x.scope === "sub" && NC(x.owner) === NC(r.code)).length; return <button type="button" className="btn btn-ghost btn-sm rl-kidsbtn" onClick={() => { setBscope("sub"); setBowner(r.code); }} title="แก้เบอร์ลูก / จำนวนลูกในซับนี้">แก้ลูก{nE ? ` (${nE})` : ""}</button>; })() : null}</td>
                    <td className="r">{c.type === "qty" ? <input className="input rw-cell rl-qty" type="number" min="0" step="1" value={c.qty ?? ""} onChange={(ev) => setRow(tab, r.code, { qty: ev.target.value })} aria-label={`ยอดใหม่ ${r.code}`} /> : c.type === "cancel" ? <b className="rl-errtxt">0</b> : null}</td>
                    <td className="rl-res">{e ? <span className="rl-errtxt">✗ {e.slice(r.code.length + 1).trim()}</span> : active && it ? (
                      <>{it.type === "cancel" ? <>ยกเลิก <span className="rl-cxq">{nf(it.before)}</span></> : <><s className="rl-old">{nf(it.before)}</s> → <b className="rl-new">{nf(it.after)}</b></>}
                        {it.lots.map((l) => <div key={l.lot} className="rw-muted small">{l.lot}: {l.cancel ? <><span className="rl-cxq">{nf(l.before)}</span> ยกเลิก</> : <><s>{nf(l.before)}</s> → {nf(l.after)}</>} (QR −{nf(l.before - l.after)})</div>)}
                        {it.type === "qty" && it.after > done && done > 0 ? <div className="rw-muted small">รอปล่อยเพิ่ม {nf(it.after - done)}</div> : null}</>
                    ) : null}</td>
                  </tr>); })}</tbody>
            </table>
          ) : tab === "addr" ? (
            <table className="data-table rw-table">
              <thead><tr><th style={{ width: 36 }} /><th>Address</th><th>Unit</th><th>สถานะ</th></tr></thead>
              <tbody>{unitRows.slice(0, 600).map((u) => { const a = addrKey(u.addr); const lot = rel.addrLot.get(a); const cx = need.cancelledAddr[a]; const on = addrs.has(a); return (
                <tr key={a} className={`${on ? "rl-errrow" : ""} ${cx ? "rl-cancelrow" : ""}`}>
                  <td><input type="checkbox" checked={on || !!cx} disabled={!!lot || !!cx} onChange={(ev) => setAddrs((s) => { const n = new Set(s); if (ev.target.checked) n.add(a); else n.delete(a); return n; })} aria-label={`ยกเลิก ${a}`} /></td>
                  <td className="rw-mono"><b className={on || cx ? "rl-cx" : ""}>{a}</b>{cx ? <> <Pill tone="bad">ยกเลิก {cx}</Pill></> : on ? <> <Pill tone="bad">ยกเลิกใน {ver}</Pill></> : null}</td>
                  <td className="rw-mono">{u.unit}</td>
                  <td>{lot ? <span className="rw-muted small">ปล่อยแล้วใน {lot} — ยกเลิกแผงที่ปล่อยแล้วทำที่หน้า Release Order {lot} (เลือก QR)</span> : cx ? null : <span className="rw-muted small">ยังไม่ปล่อย</span>}</td>
                </tr>); })}</tbody>
            </table>
          ) : tab === "bom" ? bomEditorEl : (
            <div className="rl-addbox" onContextMenu={menu.open(() => [{ head: "เพิ่มแถว" }, { icon: "＋", label: "พาร์ท", onClick: () => addBlank("part") }, { icon: "＋", label: "ซับ", onClick: () => addBlank("sub") }, { icon: "＋", label: "อุปกรณ์ (ไม่มี QR)", onClick: () => addBlank("hw") }])}>
              <div className="rl-addform">
                <select className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} aria-label="ชนิด"><option value="part">พาร์ท</option><option value="sub">ซับ</option><option value="hw">อุปกรณ์ (ไม่มี QR)</option></select>
                <input className="input rw-mono" placeholder="Code *" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} aria-label="Code" />
                <input className="input" placeholder="Description" value={form.d} onChange={(e) => setForm({ ...form, d: e.target.value })} aria-label="Description" />
                <input className="input" type="number" min={form.kind === "hw" ? "0.01" : "1"} step={form.kind === "hw" ? "0.01" : "1"} placeholder="จำนวน *" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} aria-label="จำนวน" />
                {form.kind !== "hw" ? <input className="input" type="number" min="0" step="any" placeholder="ยาว (มม.)" value={form.l} onChange={(e) => setForm({ ...form, l: e.target.value })} aria-label="ความยาว" /> : null}
                {form.kind === "part" ? <input className="input rw-mono" placeholder="INV" value={form.inv} onChange={(e) => setForm({ ...form, inv: e.target.value.toUpperCase() })} aria-label="INV" /> : null}
                {form.kind === "part" ? <input className="input" placeholder="วัสดุตามแบบ (ถ้าต่างจาก INV)" value={form.dm} onChange={(e) => setForm({ ...form, dm: e.target.value })} aria-label="วัสดุตามแบบ" /> : null}
                {form.kind === "part"
                  ? <select className="select" value={destVal(form)} onChange={(e) => setForm({ ...form, ...destPatch(e.target.value) })} aria-label="ใบงาน">{PART_DESTS.map((d) => <option key={d} value={d}>{destLabel(d)}</option>)}<option value="SITE ITEM">SITE ITEM (ส่งไซต์)</option></select>
                  : form.kind === "sub" ? <select className="select" value={form.procs} onChange={(e) => setForm({ ...form, procs: e.target.value })} aria-label="งานซับ">{PROCS.map((p) => <option key={p} value={p}>SUB {SUB_SHORT[p]}</option>)}</select>
                  : <select className="select" value={form.u} onChange={(e) => setForm({ ...form, u: e.target.value })} aria-label="หน่วย"><option value="pcs.">pcs.</option><option value="m.">m.</option></select>}
                <button type="button" className="btn btn-accent btn-sm" disabled={!form.code.trim() || !!formErr} onClick={() => { setAdds((a) => [...a, { ...form, code: form.code.trim().toUpperCase() }]); setForm(blankForm); }}><Icon name="plus" size={13} /> เพิ่ม</button>
              </div>
              {formErr ? <div className="rw-msg warn">{formErr}</div> : null}
              {adds.length ? (
                <div className="table-wrap"><table className="data-table rw-table rl-addtable">
                  <colgroup><col style={{ width: 92 }} /><col style={{ width: 190 }} /><col /><col style={{ width: 76 }} /><col style={{ width: 96 }} /><col style={{ width: 118 }} /><col style={{ width: 128 }} /><col style={{ width: 150 }} /><col style={{ width: 44 }} /></colgroup>
                  <thead><tr><th>ชนิด</th><th>Code</th><th>Description</th><th className="r">จำนวน *</th><th className="r">ยาว (มม.)</th><th>INV</th><th>วัสดุตามแบบ</th><th>ใบงาน / หน่วย</th><th /></tr></thead>
                  <tbody>{adds.map((a, i) => { const up = (patch) => setAdds((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x))); const noQ = !(Number(a.qty) > 0); return (
                    <tr key={a._new || a.code} className={noQ || !String(a.code || "").trim() ? "rl-needqty" : ""} onContextMenu={menu.open(() => [
                      { head: "เพิ่มแถวใต้นี้" }, { icon: "＋", label: "พาร์ท", onClick: () => addBlank("part", i) }, { icon: "＋", label: "ซับ", onClick: () => addBlank("sub", i) }, { icon: "＋", label: "อุปกรณ์ (ไม่มี QR)", onClick: () => addBlank("hw", i) }, "-",
                      { icon: "×", label: `ลบแถว ${a.code || "นี้"}`, danger: true, onClick: () => setAdds((xs) => xs.filter((_, j) => j !== i)) }])}>
                      <td>{a.kind === "sub" ? "ซับ" : a.kind === "hw" ? <>อุปกรณ์ <small className="rw-muted">ไม่มี QR</small></> : a.cat === "SITE ITEM" ? <>พาร์ท <small className="rw-muted">SITE ITEM</small></> : "พาร์ท"}</td>
                      <td className="rw-mono">{a._new ? <input className="input rw-cell rw-mono" placeholder="Code *" value={a.code} autoFocus={!a.code} onChange={(e) => up({ code: e.target.value.toUpperCase() })} aria-label="Code แถวใหม่" /> : <b>{a.code}</b>} {addOnly ? <Pill tone="info">เพิ่มใหม่</Pill> : <Pill tone="mod">เพิ่ม {ver}</Pill>}{a.fromPdf ? <> <Pill tone="info">PDF</Pill></> : null}{a.ref ? <> <Pill tone="info" title="ผูกกับบรรทัดนี้ในใบปะหน้า — แก้ Code แล้วคำเตือนใบปะหน้ายังหายเมื่อจำนวนครบ">{`ตามใบปะหน้า: ${a.ref.code}`}</Pill></> : null}{a.note ? <div className="rw-muted small">{a.note}</div> : null}</td>
                      <td><input className="input rw-cell" value={a.d || ""} onChange={(e) => up({ d: e.target.value })} aria-label={`Description ${a.code}`} />{a.kind !== "hw" ? <AttachPdf file={a._file} disabled={!api.storeLibPdfs} onPick={(f) => up({ _file: f })} /> : null}</td>
                      <td className="r"><input className="input rw-cell rl-qty" type="number" min={a.kind === "hw" ? "0.01" : "1"} step={a.kind === "hw" ? "0.01" : "1"} placeholder="จำนวน" value={a.qty} onChange={(e) => up({ qty: e.target.value })} aria-label={`จำนวน ${a.code}`} autoFocus={a.fromPdf && noQ && i === adds.findIndex((x) => !(Number(x.qty) > 0))} /></td>
                      <td className="r">{a.kind !== "hw" ? <input className="input rw-cell rl-qty" type="number" min="0" step="any" value={a.l || ""} onChange={(e) => up({ l: e.target.value })} aria-label={`ความยาว ${a.code}`} /> : null}</td>
                      <td>{a.kind === "part" ? <input className="input rw-cell rw-mono" value={a.inv || ""} onChange={(e) => up({ inv: e.target.value.toUpperCase() })} aria-label={`INV ${a.code}`} /> : null}</td>
                      <td>{a.kind === "part" ? <input className="input rw-cell" value={a.dm || ""} onChange={(e) => up({ dm: e.target.value })} aria-label={`วัสดุตามแบบ ${a.code}`} /> : null}</td>
                      <td>{a.kind === "part"
                        ? <select className="select rw-cellsel" value={destVal(a)} onChange={(e) => up(destPatch(e.target.value))} aria-label={`ใบงาน ${a.code}`}>{PART_DESTS.map((d) => <option key={d} value={d}>{destLabel(d)}</option>)}<option value="SITE ITEM">SITE ITEM (ส่งไซต์)</option></select>
                        : a.kind === "sub" ? <select className="select rw-cellsel" value={a.procs} onChange={(e) => up({ procs: e.target.value })} aria-label={`งานซับ ${a.code}`}>{PROCS.map((p) => <option key={p} value={p}>SUB {SUB_SHORT[p]}</option>)}</select>
                        : <select className="select rw-cellsel" value={a.u || "pcs."} onChange={(e) => up({ u: e.target.value })} aria-label={`หน่วย ${a.code}`}><option value="pcs.">pcs.</option><option value="m.">m.</option></select>}</td>
                      <td><button type="button" className="rl-x" onClick={() => setAdds((xs) => xs.filter((_, j) => j !== i))} aria-label={`เอา ${a.code} ออก`}>×</button></td>
                    </tr>); })}</tbody>
                </table></div>
              ) : <div className="rw-muted small" style={{ padding: 12 }}>เบอร์ที่ไม่มีใน BOM เดิม (เช่นแบบ Rev ใหม่เพิ่มพาร์ท) — เพิ่มแล้วจะอยู่ในยอดคงเหลือ ปล่อยในล็อตถัดไป</div>}
              <div className="rw-muted small" style={{ padding: "6px 12px" }}>คลิกขวาที่ตาราง = เพิ่มแถว (พิมพ์ในแถวได้เลย) / ลบแถว</div>
              {adds.some((a) => a._file) ? <div className="rw-muted small" style={{ padding: "0 12px 6px" }} data-testid="attach-lan-note">ไฟล์ที่แนบเก็บบนเซิร์ฟเวอร์ในวง LAN — แนบ / เปิดดูได้เฉพาะเมื่อต่อเซิร์ฟเวอร์ · ถ้าเก็บไฟล์ไม่สำเร็จ ระบบยังบันทึกรายการให้</div> : null}
            </div>
          )}
        </div>
        {err ? <div className="rw-msg bad">✗ {err}</div> : null}
        <div className="rl-dr-foot">
          <div className="rl-sum">
            {addOnly ? <><b>เพิ่มรายการ:</b> พาร์ท/ซับ {adds.filter((a) => a.kind !== "hw").length} เบอร์ · อุปกรณ์ {adds.filter((a) => a.kind === "hw").length} รายการ <small className="rw-muted">· ไม่นับเป็น Modify</small></> : <><b>{ver}:</b> แก้จำนวน {realChanges.filter((c) => c.type === "qty").length} · ยกเลิกเบอร์ {realChanges.filter((c) => c.type === "cancel").length} · ยกเลิกที่อยู่ {addrs.size} · แก้ BOM ลูก {edits.length} · เพิ่ม {addsQ.length}{matOn.length ? <> · เปลี่ยนตามแบบ {matOn.length}</> : null}</>}
            {lotTouched.length ? <div className="rl-sum-chips">{lotTouched.map((x) => <Pill key={x.lot} tone="bad">{x.lot}: QR −{nf(x.qr)}</Pill>)}</div> : null}
            {noBomSubs.length ? <div className="rw-msg warn small" data-testid="mod-nobom-sub">⚠ ซับใหม่ยังไม่มีลูกใน BOM: <b className="rw-mono">{noBomSubs.join(", ")}</b> — วางแบบซับ (PDF) ในช่องแบบด้านบนเพื่อใส่ลูก · ถ้าบันทึกเลย พาร์ทลูกของซับนี้จะยังไม่ถูกนับเข้ายอดต้องใช้</div> : null}
            {blockers.length ? <div className="rl-todo"><b className="rl-errtxt">ยังบันทึกไม่ได้ — เหลือ</b>{todos.map((x, i) => (x.go ? <button key={i} type="button" className="rl-todo-i go" onClick={x.go}>{x.t} →</button> : <span key={i} className="rl-todo-i">{x.t}</span>))}</div> : <div className="rw-ok small">✓ พร้อมบันทึก</div>}
          </div>
          <div className="rl-foot-btns">
            <button type="button" className="btn btn-ghost" onClick={tryClose} disabled={!!busy}>ยกเลิก</button>
            {/* ★ 2026-11-17 ผู้ใช้: "บันทึกไม่ได้" — ปุ่มเทาเฉยๆ ไม่บอกอะไร → ยังกดได้ กดแล้วพาไปจุดที่ยังค้าง */}
            <button type="button" className={`btn btn-accent ${blockers.length ? "is-blocked" : ""}`} aria-disabled={!!blockers.length} title={blockers.length ? `ยังบันทึกไม่ได้ — ${blockers.join(" · ")}` : undefined} onClick={() => { if (!blockers.length) return save(); const t = todos.find((x) => x.go); if (t) t.go(); }} disabled={!!busy || (!!blockers.length && !todos.some((x) => x.go))}>{busy || (addOnly ? `เพิ่ม ${adds.length} รายการ` : asUpdate ? "บันทึกเป็นอัปเดต (ไม่นับ M)" : `บันทึก ${ver}`)}</button>
            {!addOnly && updEdits.length ? <button type="button" className="btn btn-ghost btn-sm" data-testid="rl-upd-toggle" onClick={() => setForceM((v) => !v)} disabled={!!busy} title={forceM ? "กลับไปบันทึกเป็นอัปเดต (แบบ REV. ไม่ได้เปลี่ยน)" : "แบบ REV. ไม่ได้เปลี่ยน แต่จะนับเป็น Modify (มีเลข M) เอง"}>{forceM ? "กลับเป็นอัปเดต" : `นับเป็น ${ver}`}</button> : null}
          </div>
        </div>
      </aside>
      {review ? (
        <div className="rl-review-back" role="dialog" aria-modal="true" aria-label={`สรุปก่อนบันทึก ${ver}`}>
          <div className="rl-review">
            <div className="rl-review-h"><b>{`บันทึก ${ver} ของ Release ${plan.ro}?`}</b><span className="rw-muted small">{`ตรวจก่อน-หลังทุกเบอร์ · ${review.rows.length} รายการ`}</span></div>
            {review.qrOut ? <div className="rw-msg bad">{`✗ จะตัด / ยกเลิก QR ในล็อตที่ปล่อยแล้ว ${nf(review.qrOut)} ใบ (QR ที่ยกเลิกเก็บเป็นหลักฐาน · ชิ้นที่ทำแล้วไม่ถูกลบ)`}</div> : null}
            {review.bomNote ? <div className="rw-muted small">{review.bomNote}</div> : null}
            <div className="table-wrap rw-tw" style={{ maxHeight: "55vh" }}>
              <table className="data-table rw-table">
                <thead><tr><th>Code</th><th>เปลี่ยนอะไร</th><th className="r">เดิม</th><th className="r">ใหม่</th><th className="r">ปล่อยแล้ว</th><th>ผลต่อล็อตที่ปล่อยแล้ว</th></tr></thead>
                <tbody>{review.rows.map((r, i) => (
                  <tr key={r.code + "|" + i} className={r.lvl === "bad" ? "rl-review-bad" : r.lvl === "warn" ? "rl-review-warn" : ""}>
                    <td className="rw-mono"><b>{r.code}</b> <span className="rw-muted small">{r.kind}</span></td>
                    <td>{r.what}</td>
                    <td className="r rw-num">{r.before}</td>
                    <td className="r rw-num"><b>{r.after}</b></td>
                    <td className="r rw-num">{r.released ? nf(r.released) : ""}</td>
                    <td className="small">{r.lvl === "bad" ? "✗ " : r.lvl === "warn" ? "⚠ " : ""}{r.impact}</td>
                  </tr>))}</tbody>
              </table>
            </div>
            {review.rows.some((r) => (r.type === "mat" || r.type === "len") && r.released > 0) ? (
              /* ★ 2026-12-10 ผู้ใช้ "ใครจะไปหาเจอ" (ปุ่มอัปเดตแถวที่ปล่อยแล้วอยู่หน้าล็อต) → ถามตรงนี้เลย */
              <label className="rl-review-sync" data-testid="mod-review-sync">
                <input type="checkbox" checked={!!review.sync} onChange={(e) => { const v = e.target.checked; setReview((p) => (p ? { ...p, sync: v } : p)); }} />
                <span><b>เปลี่ยนล็อตที่ปล่อยแล้วเป็นค่าใหม่ด้วย</b> <span className="rw-muted">— ติ๊กเมื่อของในล็อตนั้นยังไม่ได้ตัด / ผลิต (น้ำหนักคิดใหม่ให้) · ไม่ติ๊ก = ล็อตที่ปล่อยแล้วคงค่าเดิม (ทำทีหลังได้ที่ปุ่ม "อัปเดต ›" หน้าล็อต)</span></span>
              </label>) : null}
            <div className="rw-muted small">{`เหตุผล: ${review.reason}`}</div>
            <div className="rl-review-f">
              <button type="button" className="btn btn-ghost" onClick={() => review.res(false)}>กลับไปแก้</button>
              <button type="button" className={`btn ${review.qrOut ? "btn-danger" : "btn-accent"}`} onClick={() => review.res(review.sync ? "sync" : true)} data-testid="mod-review-ok">{`บันทึก ${ver}`}</button>
            </div>
          </div>
        </div>) : null}
    </>
  );
}

// ══ การ์ด "Release ที่ยังปล่อยไม่ครบ" (หน้ารายการปล่อยงาน) ══
// ★ 2026-11-10 แก้ล็อตที่ปล่อยผิด — ติ๊กเบอร์ → ย้ายไปใบอื่น (QR เดิม) หรือยกเลิกการปล่อย (ลบแถว + QR ที่ยังไม่สแกน → ยอดกลับเป็น "รอปล่อย" ปล่อยใหม่ได้)
function LotFixDrawer({ lot, plan, need, api, user, rowSheets, onPlanChange, onClose, onDone, prod = null }) {
  const madeOfRow = (r) => (prod ? prod.get(String(r.id)) || 0 : 0);   // ★ 2026-11-11 เบอร์ที่มีชิ้นเสร็จแล้ว = ย้ายใบ / ยกเลิก ไม่ได้
  const [q, setQ] = useState("");
  const [pick, setPick] = useState(() => new Set());
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const admin = user && user.role === "admin";
  // ★ 2026-11-12 office ยกเลิกการปล่อยได้ทีละบางเบอร์ · ทั้งล็อต (ไม่เหลือเบอร์ไหน) = แอดมิน
  const canUn = !!user && ["admin", "office", "supervisor"].includes(user.role);
  const descOf = (r) => (r.kind === "panel" ? String(r.note || "") : (r.kind === "subassembly" ? need.subs : need.parts).find((x) => NC(x.code) === NC(r.code))?.d || "");
  // ★ 2026-11-24 ผู้ใช้: "พอปล่อยแล้วยกเลิก ทำไมเป็นแบบนี้" — เดิมหน้าต่างนี้ไม่มีแถวแผง → ยกเลิกซับ / พาร์ทหมดแล้ว ล็อตค้างเหลือแต่แผง (และปุ่มยกเลิกหายไปด้วย)
  //   → แผงอยู่ในรายการด้วย ยกเลิกการปล่อยได้เหมือนเบอร์อื่น (ย้ายใบใช้กับซับ / พาร์ทเท่านั้น)
  const rows = lot.rows.filter((r) => !r.mod_cancelled_at);
  const ql = q.trim().toUpperCase();
  const vis = rows.filter((r) => !ql || [r.code, descOf(r), r.note].some((x) => String(x || "").toUpperCase().includes(ql)));
  const sel = rows.filter((r) => pick.has(r.id));
  const kinds = new Set(sel.map((r) => (r.kind === "panel" ? "panel" : r.kind === "subassembly" ? "sub" : "part")));
  const opts = kinds.size === 1 && !kinds.has("panel") ? SHEETS.filter((x) => x.kind === [...kinds][0]) : [];
  const sheetName = (r) => rowSheets(r).map((k) => sheetOf(k).label).join(", ");
  const tog = (ids, on) => setPick((o) => { const n = new Set(o); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; });
  async function move(label) {
    const fin = sel.filter((r) => madeOfRow(r) > 0); if (fin.length) { setErr(`ย้ายใบไม่ได้ — เบอร์ที่มีชิ้นเสร็จแล้ว: ${fin.map((r) => `${r.code} (เสร็จ ${nf(madeOfRow(r))})`).join(", ")} · เอาติ๊กออกแล้วย้ายเฉพาะเบอร์ที่ยังไม่ได้ทำ`); return; }
    const list = sel.filter((r) => sheetName(r) !== label); if (!list.length) { setErr("เบอร์ที่เลือกอยู่ในใบนี้อยู่แล้ว"); return; }
    const ok = await askConfirm({ title: `ย้าย ${list.length} เบอร์ → ใบ ${label}?`, message: `${list.map((r) => `${r.code} (${nf(r.qty)})`).join(", ")}\nล็อต ${lot.no} · จากใบ ${[...new Set(list.map(sheetName))].join(", ")}\n\nQR และประวัติสแกนเดิมอยู่ครบ · ใบสั่งผลิตที่พิมพ์ไปแล้วต้องพิมพ์ใหม่${[...kinds][0] === "part" ? " · หมวดในใบหลักเปลี่ยนตาม (ล็อตต่อไปไปใบนี้)" : ""}`, tone: "warn", confirmText: "ย้ายใบงาน", cancelText: "ยกเลิก" });
    if (!ok) return;
    setBusy("กำลังย้าย…"); setErr("");
    try {
      const n = await api.moveReleasedSheet(list, label);
      if ([...kinds][0] === "part" && onPlanChange) {
        const sk = SHEETS.find((x) => x.label === label)?.k; const cat = Object.keys(CAT_DEST).find((c) => CAT_DEST[c] === sk);
        const catOv = { ...(plan.catOv || {}) }, destOv = { ...(plan.destOv || {}) };
        for (const r of list) { if (cat) { catOv[r.code] = cat; delete destOv[r.code]; } else if (sk) destOv[r.code] = sk; }
        onPlanChange({ ...plan, catOv, destOv });
      }
      setBusy(""); onDone(`ย้าย ${n} เบอร์ของ ${lot.no} ไปใบ ${label} แล้ว`);
    } catch (e) { setBusy(""); setErr("ย้ายไม่สำเร็จ: " + (e?.message || e)); }
  }
  async function unrelease() {
    const fin = sel.filter((r) => madeOfRow(r) > 0); if (fin.length) { setErr(`ยกเลิกไม่ได้ — เบอร์ที่มีชิ้นเสร็จแล้ว: ${fin.map((r) => `${r.code} (เสร็จ ${nf(madeOfRow(r))})`).join(", ")}`); return; }
    setBusy("กำลังตรวจประวัติสแกน…"); setErr("");
    let chk; try { chk = await api.checkUnrelease(sel); } catch (e) { setBusy(""); setErr("ตรวจประวัติไม่สำเร็จ: " + (e?.message || e)); return; }
    setBusy("");
    const bl = chk.blocked.map((b) => `${b.row.code} (สแกนแล้ว ${nf(b.scanned)}${b.recs ? ` · บันทึกงาน ${nf(b.recs)}` : ""})`);
    if (!chk.ok.length) { setErr(`ยกเลิกไม่ได้ — ทุกเบอร์ที่เลือกเริ่มทำแล้ว: ${bl.join(", ")} `); return; }
    // ★ 2026-11-12 ทั้งล็อต (รวมแผง) ไม่เหลือเบอร์ไหน = ลบทั้ง Release → แอดมินเท่านั้น
    if (!admin) { const gone = new Set(chk.ok.map((r) => r.id)); if (!lot.rows.some((r) => !gone.has(r.id) && !r.mod_cancelled_at)) { setErr("ยกเลิกการปล่อยทุกเบอร์ในล็อต = ลบทั้ง Release — ทำได้เฉพาะแอดมิน · ยกเลิกได้ทีละบางเบอร์ (ต้องเหลืออย่างน้อย 1 เบอร์)"); return; } }
    const pcs = chk.ok.reduce((a, r) => a + (Number(r.qty) || 0), 0);
    const ok = await askConfirm({ title: `ยกเลิกการปล่อย ${chk.ok.length} เบอร์ใน ${lot.no}?`, message: `${chk.ok.map((r) => `${r.code} (${nf(r.qty)})`).join(", ")}\n\nลบพร้อม QR ${nf(pcs)} ดวง (ยังไม่มีการสแกน) ไปไว้ในถังขยะ — กู้คืนได้ที่ หน้าโปรเจค › ใบที่ลบ · ยอดกลับไปเป็น "รอปล่อย" → กด "ปล่อยล็อตใหม่" ปล่อยในใบ/ล็อตที่ถูกได้${bl.length ? `\n\nข้าม ${bl.length} เบอร์ที่เริ่มทำแล้ว: ${bl.join(", ")}` : ""}`, tone: "danger", confirmText: "ยกเลิกการปล่อย", cancelText: "กลับ" });
    if (!ok) return;
    try { const n = await api.unreleaseRows(chk.ok, (m) => setBusy(m)); setBusy(""); onDone(`ยกเลิกการปล่อย ${n} เบอร์ของ ${lot.no} แล้ว — อยู่ในถังขยะ กู้คืนได้ที่ หน้าโปรเจค › ใบที่ลบ · หรือปล่อยใหม่ที่ "ปล่อยล็อตใหม่"`); }   // ★ 2026-12-10 SIM1: บอกว่าไปอยู่ถังขยะ
    catch (e) { setBusy(""); setErr("ยกเลิกไม่สำเร็จ (บางเบอร์อาจลบไปแล้ว — รีเฟรชดู): " + (e?.message || e)); }
  }
  return (
    <>
      <div className="rl-back" onClick={() => !busy && onClose()} />
      <aside className="rl-drawer rl-fix" role="dialog" aria-modal="true" aria-label={`ย้ายใบ / ยกเลิก ${lot.no}`}>
        <div className="rl-dr-head">
          <div className="rl-dr-title"><h2>ย้ายใบ / ยกเลิกการปล่อย · <span className="rw-mono">{lot.no}</span></h2></div>
          <button type="button" className="rl-x" onClick={onClose} disabled={!!busy} aria-label="ปิด">×</button>
        </div>
        <div className="rl-dr-sub">ติ๊กเบอร์ที่ปล่อยผิด → <b>ย้ายไปใบ</b> (QR เดิมใช้ต่อ) หรือ <b>ยกเลิกการปล่อย</b> (เฉพาะเบอร์ที่ยังไม่สแกน · ยอดกลับเป็น "รอปล่อย" ปล่อยใหม่ได้)</div>
        <div className="rl-fix-bar">
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเบอร์ / รายละเอียด / ใบ" aria-label="ค้นหาเบอร์ในล็อต" />
          <span className="rw-muted small">เลือก <b>{sel.length}</b> / {rows.length}</span>
          <label className="rl-fix-act">ย้ายไปใบ <select className="select" value="" disabled={!sel.length || !opts.length || !!busy} onChange={(e) => { if (e.target.value) move(e.target.value); }} aria-label="ย้ายเบอร์ที่เลือกไปใบ">
            <option value="">{!sel.length ? "— ติ๊กเบอร์ก่อน —" : !opts.length ? kinds.has("panel") ? "แผงย้ายใบไม่ได้ (ยกเลิกได้)" : "เลือกพาร์ท หรือ ซับ อย่างเดียว" : "— เลือกใบ —"}</option>{opts.map((x) => <option key={x.k} value={x.label}>{x.label}</option>)}</select></label>
          <button type="button" className="btn btn-sm rl-fix-del" disabled={!sel.length || !canUn || !!busy} onClick={unrelease} title={canUn ? (admin ? "" : "ยกเลิกได้ทีละบางเบอร์ · ทั้งล็อต = แอดมิน") : "ยกเลิกการปล่อย = ออฟฟิศ / แอดมิน"}>ยกเลิกการปล่อย {sel.length || ""}</button>
        </div>
        {err ? <div className="rw-msg bad">{err}</div> : null}
        {busy ? <div className="rw-msg info">{busy}</div> : null}
        <div className="rl-fix-tw"><table className="rl-sc-table rl-fix-t">
          <thead><tr>
            <th style={{ width: 34 }}><input type="checkbox" checked={vis.length > 0 && vis.every((r) => pick.has(r.id))} onChange={(e) => tog(vis.map((r) => r.id), e.target.checked)} aria-label="เลือกทั้งหมดที่เห็น" /></th>
            <th>เบอร์</th><th>รายละเอียด</th><th>ใบตอนนี้</th><th className="r">จำนวน</th>
          </tr></thead>
          <tbody>{vis.map((r) => (
            <tr key={r.id} className={pick.has(r.id) ? "on" : ""} onClick={() => tog([r.id], !pick.has(r.id))}>
              <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={pick.has(r.id)} onChange={(e) => tog([r.id], e.target.checked)} aria-label={`เลือก ${r.code}`} /></td>
              <td className="rw-mono"><b>{r.code}</b>{r.kind === "subassembly" ? <> <Pill tone="sub">ซับ</Pill></> : r.kind === "panel" ? <> <Pill tone="ok">แผง</Pill></> : null}</td>
              <td className="rl-desc"><span>{descOf(r)}</span></td>
              <td>{r.kind === "panel" ? <Pill tone="ok">ASSEMBLY (แผง)</Pill> : <Pill tone={r.kind === "subassembly" ? "sub" : "part"}>{sheetName(r) || "—"}</Pill>}</td>
              <td className="r rw-num">{nf(r.qty)}</td>
            </tr>))}
            {!vis.length ? <tr><td colSpan={5} className="rw-muted">ไม่เจอ “{q}”</td></tr> : null}
          </tbody>
        </table></div>
      </aside>
    </>
  );
}

// ★ 2026-11-10 ตารางเปรียบเทียบของ Modify 1 ครั้ง: เบอร์ · รายละเอียด · เรื่องที่แก้ · ก่อน · หลัง · ผลต่อล็อต
function ModCompare({ m, need, last = true }) {
  const descOf = (c) => [...need.parts, ...need.subs, ...(need.hw || []), ...(need.glass || []), ...(need.other || [])].find((x) => NC(x.code) === NC(c))?.d || "";
  const nn = (v) => (v == null || v === "" ? "—" : typeof v === "number" ? nf(v, v % 1 ? 2 : 0) : String(v));
  const rows = [
    ...(m.bomEdits || []).map((e) => ({ code: e.code, where: `${e.scope === "panel" ? "แผง" : "ซับ"} ${e.owner}`, what: e.type === "qty" ? "จำนวน/ชุด" : e.type === "cancel" ? "ยกเลิกลูก" : e.type === "replace" ? "แก้เบอร์" : "เพิ่มลูก",
      before: e.type === "add" ? "—" : e.type === "replace" ? `${e.code} × ${nn(e.before ?? e.qty)}` : nn(e.before), after: e.type === "cancel" ? "ยกเลิก" : e.type === "replace" ? `${e.newCode} × ${nn(e.qty)}` : nn(e.qty), tone: e.type === "cancel" || e.type === "replace" ? "bad" : e.type === "add" ? "new" : "chg" })),
    ...m.items.filter((it) => !it.derived || m.items.length < 40).map((it) => ({ code: it.code, where: it.kind === "panel" ? `ที่อยู่ · แผง ${it.unit || ""}` : it.kind === "sub" ? "ซับ" : it.kind === "hw" ? "อุปกรณ์" : "พาร์ท",
      what: it.type === "qty" ? "จำนวนต้องใช้" : it.type === "cancel" ? "ยกเลิกเบอร์" : it.type === "addr" ? "ยกเลิกที่อยู่" : it.type === "mat" ? "วัสดุ (INV)" : it.type === "len" ? "ความยาว" : "เพิ่มเบอร์ใหม่",
      before: it.type === "add" ? "—" : it.type === "addr" ? "มี" : nn(it.before), after: it.type === "cancel" || it.type === "addr" ? "ยกเลิก" : nn(it.after) + (it.type === "add" ? ` ${it.kind === "sub" ? "SET" : it.kind === "hw" ? it.u || "pcs." : "ชิ้น"}` : ""),
      lots: (it.lots || []).map((l) => `${l.lot}: ${l.cancel ? `${nf(l.before)} → ยกเลิก` : `${nf(l.before)} → ${nf(l.after)}`}`).join(" · "), derived: it.derived,
      tone: it.type === "cancel" || it.type === "addr" ? "bad" : it.type === "add" ? "new" : "chg" })),
  ];
  // ★ 2026-11-11 ผู้ใช้: "ให้ไฮไลต์เบอร์ที่แก้ จะได้ดูง่าย ทำเป็น popup เหมือน M-000" → ตารางทุกเบอร์ในใบ (เหมือนป็อปอัพต้นฉบับ) · แถวที่ M นี้แตะ = ไฮไลต์ + ค่าเดิมขีดฆ่า → ค่าใหม่
  const [onlyChg, setOnlyChg] = useState(false);
  const chg = new Map();   // "p|CODE" / "s|CODE" → { qty, mat, len, add, cancel, lots }
  for (const it of m.items) {
    if (it.kind === "panel" || it.kind === "hw" || it.type === "addr") continue;
    const k = (it.kind === "sub" ? "s|" : "p|") + NC(it.code); const c = chg.get(k) || chg.set(k, { lots: [] }).get(k);
    if (it.type === "add") c.add = it; else if (it.type === "cancel") c.cancel = it; else if (it.type === "qty") c.qty = it; else if (it.type === "mat") c.mat = it; else if (it.type === "len") c.len = it;
    for (const l of it.lots || []) c.lots.push(`${l.lot}: ${l.cancel ? `${nf(l.before)} → ยกเลิก` : `${nf(l.before)} → ${nf(l.after)}`}`);
  }
  const all = [...need.parts.map((x) => ({ ...x, _k: "p|" + NC(x.code), _sub: false })), ...need.subs.map((x) => ({ ...x, _k: "s|" + NC(x.code), _sub: true }))];
  const seen = new Set(all.map((x) => x._k));
  for (const [k, c] of chg) if (!seen.has(k)) { const it = c.add || c.cancel || c.qty || c.mat || c.len; all.push({ code: it.code, d: "", qty: null, l: null, _k: k, _sub: k[0] === "s", _gone: true }); }
  const full = all.map((x) => ({ x, c: chg.get(x._k) || null })).sort((a, b) => (a.x._sub ? 1 : 0) - (b.x._sub ? 1 : 0) || ncmp(a.x.code, b.x.code));
  const shown = onlyChg ? full.filter((r) => r.c) : full;
  const nChg = full.filter((r) => r.c).length;
  const others = rows.filter((r) => !chg.has((r.where === "ซับ" ? "s|" : "p|") + NC(r.code)) || (r.where !== "ซับ" && r.where !== "พาร์ท"));
  const BA = ({ it, fmt = nn }) => <><s className="rl-old">{fmt(it.before)}</s> → <b className="rl-new">{fmt(it.after)}</b></>;
  const whatOf = (c) => [c.add && "เพิ่มเบอร์ใหม่", c.cancel && "ยกเลิกเบอร์", c.qty && "จำนวน", c.mat && "วัสดุ (INV)", c.len && "ความยาว"].filter(Boolean).join(" · ");
  return (
    <div className="rl-cmp">
      <div className="rl-cmp-bar">
        <span><b>{`${nf(nChg)} เบอร์ที่ ${m.ver} แก้ · จาก ${nf(full.length)} เบอร์ในใบ`}</b>{last ? null : <span className="rw-muted">{` · ค่าในตาราง = ณ ตอน ${m.ver} (ก่อน Modify ครั้งถัดไป)`}</span>}</span>
        <span className="rl-cmp-seg"><button type="button" className={!onlyChg ? "on" : ""} onClick={() => setOnlyChg(false)}>ทุกเบอร์</button><button type="button" className={onlyChg ? "on" : ""} onClick={() => setOnlyChg(true)}>เฉพาะที่แก้</button></span>
      </div>
      <table className="rl-sc-table rl-cmp-t rl-cmp-full">
        <thead><tr><th>PART NO.</th><th>รายละเอียด</th><th className="r">จำนวน</th><th className="r">ความยาว/ชิ้น (มม.)</th><th>INV CODE</th><th>{`${m.ver} แก้อะไร`}</th><th>ล็อตที่ปล่อยแล้ว</th></tr></thead>
        <tbody>{shown.map(({ x, c }) => (
          <tr key={x._k} className={c ? `rl-cmp-hit ${c.cancel ? "bad" : c.add ? "new" : "chg"}` : "rl-cmp-plain"}>
            <td className="rw-mono"><b className={c && c.cancel ? "rl-cx" : ""}>{x.code}</b>{x._sub ? <> <Pill tone="sub">ซับ</Pill></> : null}</td>
            <td className="rl-desc"><span>{x.d || descOf(x.code)}</span></td>
            <td className="r rw-num">{c && c.cancel ? <><s className="rl-old">{nn(c.cancel.before)}</s> → <b className="rl-errtxt">ยกเลิก</b></> : c && c.qty ? <BA it={c.qty} /> : c && c.add ? <b className="rl-new">{nn(c.add.after)}</b> : x.qty == null ? "—" : nf(x.qty)}</td>
            <td className="r rw-num">{c && c.len ? <BA it={c.len} fmt={(v) => (v == null || v === "" ? "—" : String(v))} /> : x.l == null ? "-" : nlen(x.l)}</td>
            <td className="rw-mono">{c && c.mat ? <BA it={c.mat} fmt={(v) => v || "—"} /> : x._sub ? "" : x.inv || x.m || "-"}</td>
            <td className="small">{c ? <b>{whatOf(c)}</b> : null}</td>
            <td className="small rw-muted">{c && c.lots.length ? c.lots.join(" · ") : c ? "—" : ""}</td>
          </tr>))}
        </tbody>
      </table>
      {others.length ? <>
      <div className="rl-cmp-sub">แก้ BOM / ที่อยู่แผง / อุปกรณ์</div>
      <table className="rl-sc-table rl-cmp-t">
        <thead><tr><th>เบอร์</th><th>รายละเอียด</th><th>อยู่ที่</th><th>แก้อะไร</th><th className="r">ก่อน</th><th /><th>หลัง</th><th>ล็อตที่ปล่อยแล้ว</th></tr></thead>
        <tbody>{others.map((r, i) => (
          <tr key={i} className={`rl-cmp-${r.tone}`}>
            <td className="rw-mono"><b>{r.code}</b>{r.derived ? <span className="rw-muted small"> (ผลจากแก้ BOM)</span> : null}</td>
            <td className="rl-desc"><span>{descOf(r.code)}</span></td>
            <td className="small">{r.where}</td>
            <td className="small"><b>{r.what}</b></td>
            <td className="r rw-mono"><s className="rl-old">{r.before}</s></td>
            <td className="rw-muted">→</td>
            <td className="rw-mono"><b className={r.tone === "bad" ? "rl-errtxt" : "rl-new"}>{r.after}</b></td>
            <td className="small rw-muted">{r.lots || "—"}</td>
          </tr>))}
        </tbody>
      </table></> : null}
      <div className="rw-muted small">{m.sheet ? `ใบ Modify: ${m.sheet.roRaw || m.sheet.file || ""}${m.sheet.issuedBy ? ` · ออกโดย ${m.sheet.issuedBy}` : ""} · ` : ""}เขียว = เพิ่ม · ม่วง = แก้ · แดง = ยกเลิก</div>
    </div>
  );
}

// ★ 2026-11-10 แก้ Modify ที่บันทึกไปแล้ว — วันที่ / เหตุผล / ค่าของแต่ละรายการ / เอารายการออก
//   ล็อก: รายการที่ไปลด/ยกเลิก QR ในล็อตแล้ว (it.lots) · ผลจากแก้ BOM ลูก (derived) · แก้ BOM ลูก (bomEdits) → ต้องทำ Modify ใหม่
function ModEditor({ m, need, doneOf = () => 0, onCancel, onSave }) {
  const [date, setDate] = useState(m.date || "");
  const [reason, setReason] = useState(m.reason || "");
  const [items, setItems] = useState(() => m.items.map((it, i) => ({ ...it, _i: i, _del: false })));
  const descOf = (c) => [...need.parts, ...need.subs, ...(need.hw || [])].find((x) => NC(x.code) === NC(c))?.d || "";
  const locked = (it) => (it.lots || []).length ? `แก้ QR ในล็อต ${(it.lots || []).map((l) => l.lot).join(", ")} แล้ว` : it.derived ? "ผลจากแก้ BOM ลูก" : "";
  const editable = (it) => ["add", "qty", "mat", "len"].includes(it.type);
  const up = (i, patch) => setItems((a) => a.map((x) => (x._i === i ? { ...x, ...patch } : x)));
  // ★ 2026-11-10 เพิ่มรายการที่ M นี้ลืม (เช่น เปลี่ยน INV.CODE ของเบอร์อื่นด้วย) — เบอร์ในใบ: วัสดุ / ความยาว / จำนวนต้องใช้ · หรือเบอร์ใหม่
  const blankAdd = { code: "", field: "mat", val: "", d: "", l: "", inv: "" };
  const [nw, setNw] = useState(blankAdd);
  const codeList = [...need.parts.map((x) => ({ ...x, kind: "part" })), ...need.subs.map((x) => ({ ...x, kind: "sub" }))].filter((x) => !x.cancelled);
  const hit = codeList.find((x) => NC(x.code) === NC(nw.code));
  const curOf = (x, f) => (f === "mat" ? x.inv || "" : f === "len" ? x.l ?? "" : x.qty);
  const nwErr = !nw.code.trim() ? "" : nw.field === "new" ? (hit ? "เบอร์นี้มีในใบแล้ว — เลือกวัสดุ / ความยาว / จำนวน แทน" : !(Number(nw.val) > 0) ? "ใส่จำนวน" : "")
    : !hit ? "ไม่มีเบอร์นี้ในใบ (ถ้าเป็นเบอร์ใหม่ เลือก \"เบอร์ใหม่\")" : hit.kind === "sub" && nw.field === "mat" ? "ซับไม่มีวัสดุ" : nw.field === "mat" ? (!nw.val.trim() ? "ใส่ INV ใหม่" : "") : nw.field === "len" ? (!(Number(nw.val) > 0) ? "ใส่ความยาว" : "") : !(String(nw.val).trim() !== "" && Number(nw.val) >= 0) ? "ใส่จำนวน" : Number(nw.val) < doneOf(hit.code) ? `ปล่อยไปแล้ว ${nf(doneOf(hit.code))} — ลดต่ำกว่านี้ต้องทำ Modify ใหม่` : "";
  const dup = nw.code.trim() && items.some((x) => !x._del && NC(x.code) === NC(nw.code) && (nw.field === "new" ? x.type === "add" : x.type === nw.field));
  function addItem() {
    if (!nw.code.trim() || nwErr || dup) return;
    const i = Math.max(-1, ...items.map((x) => x._i)) + 1;
    const it = nw.field === "new"
      ? { kind: "part", type: "add", code: nw.code.trim().toUpperCase(), d: nw.d, l: nw.l === "" ? null : Number(nw.l), inv: nw.inv.trim().toUpperCase(), before: 0, after: nw.val, dest: undefined }
      : { kind: hit.kind, type: nw.field, code: hit.code, before: curOf(hit, nw.field), after: nw.val };
    setItems((a) => [...a, { ...it, _i: i, _del: false, _new: true }]); setNw(blankAdd);
  }
  const changed = date !== (m.date || "") || reason !== (m.reason || "") || items.some((x) => x._new || x._del || String(x.after) !== String(m.items[x._i]?.after));
  const bad = items.some((x) => !x._del && (x.type === "add" || x.type === "qty") && !(Number(x.after) >= 0 && String(x.after).trim() !== "")) || items.some((x) => !x._del && x.type === "len" && !(Number(x.after) > 0)) || !reason.trim();
  function save() {
    const kept = items.filter((x) => !x._del).map(({ _i, _del, _new, ...x }) => ({ ...x, after: x.type === "mat" ? String(x.after).trim().toUpperCase() : Number(x.after) }));
    const kept2 = items.filter((x) => !(x._new && x._del));
    const diff = kept2.filter((x) => x._new || x._del || String(x.after) !== String(m.items[x._i]?.after)).map((x) => (x._new ? `เพิ่ม ${x.code} (${x.type}) ${x.before ?? ""} → ${x.after}` : x._del ? `เอา ${x.code} (${x.type}) ออก` : `${x.code}: ${m.items[x._i].after} → ${x.after}`));
    if (date !== (m.date || "")) diff.push(`วันที่ ${m.date} → ${date}`);
    if (reason !== (m.reason || "")) diff.push("แก้เหตุผล");
    onSave({ ...m, date, reason: reason.trim(), items: kept, edited: [...(m.edited || []), { at: new Date().toISOString(), by: getSession()?.name || "", what: diff }] });
  }
  const [adding, setAdding] = useState(false);
  const typeName = (t) => ({ add: "เพิ่มเบอร์ใหม่", qty: "จำนวนต้องใช้", cancel: "ยกเลิกเบอร์", addr: "ยกเลิกที่อยู่", mat: "วัสดุ (INV)", len: "ความยาว" }[t] || t);
  const nEdit = items.filter((x) => !x._new && !x._del && String(x.after) !== String(m.items[x._i]?.after)).length;
  const nNew = items.filter((x) => x._new && !x._del).length, nDel = items.filter((x) => !x._new && x._del).length;
  const sumTxt = [nEdit && `แก้ค่า ${nEdit}`, nNew && `เพิ่ม ${nNew}`, nDel && `เอาออก ${nDel}`, (date !== (m.date || "") || reason !== (m.reason || "")) && "แก้หัว M"].filter(Boolean).join(" · ");
  return (
    <div className="rl-me">
      <div className="rl-me-head">
        <label className="rl-me-f"><span>วันที่ของ {m.ver}</span><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="rl-me-f grow"><span>เหตุผล *</span><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="เหตุผล *" /></label>
      </div>

      <div className="rl-me-tw"><table className="rl-me-t">
        <thead><tr><th>เบอร์</th><th>เปลี่ยนอะไร</th><th className="r">เดิม</th><th className="c" /><th>ค่าใน {m.ver}</th><th className="c" /></tr></thead>
        <tbody>
          {items.map((it) => { const lk = locked(it); const ed = !lk && editable(it) && !it._del; const dirty = !it._new && !it._del && String(it.after) !== String(m.items[it._i]?.after); return (
            <tr key={it._i} className={it._del ? "del" : it._new ? "new" : dirty ? "dirty" : ""}>
              <td><div className="rl-me-code">{it.code}{it._new ? <span className="rl-newtag">ใหม่</span> : null}</div><div className="rl-me-desc">{descOf(it.code) || it.d || ""}</div></td>
              <td><span className={`rl-me-type ${it.type}`}>{typeName(it.type)}</span></td>
              <td className="r rw-mono rl-me-old">{it.type === "add" ? "—" : String(it.before ?? "—")}</td>
              <td className="c rw-muted">→</td>
              <td>{ed ? <input className="input rl-me-in rw-mono" type={it.type === "mat" ? "text" : "number"} value={it.after} onChange={(e) => up(it._i, { after: it.type === "mat" ? e.target.value.toUpperCase() : e.target.value })} aria-label={`ค่าใหม่ ${it.code}`} />
                : <span className="rw-mono rl-me-val">{it.type === "cancel" || it.type === "addr" ? "ยกเลิก" : String(it.after)}</span>}
                {lk ? <div className="rl-me-lock">🔒 {lk}</div> : null}</td>
              <td className="c">{lk ? null : it._del
                ? <button type="button" className="rl-me-act" onClick={() => up(it._i, { _del: false })} title="เอากลับ" aria-label={`เอา ${it.code} กลับ`}>↺</button>
                : <button type="button" className="rl-me-act del" onClick={() => (it._new ? setItems((a) => a.filter((x) => x._i !== it._i)) : up(it._i, { _del: true }))} title="เอาออก" aria-label={`เอา ${it.code} ออก`}>✕</button>}</td>
            </tr>); })}
          {adding ? (
            <tr className="adding">
              <td><input className="input rl-me-in rw-mono" list={`medit-codes-${m.ver}`} placeholder="เบอร์ (พิมพ์ / เลือก)" value={nw.code} onChange={(e) => setNw({ ...nw, code: e.target.value.toUpperCase() })} aria-label="เบอร์ที่จะเพิ่มใน M" autoFocus />
                <datalist id={`medit-codes-${m.ver}`}>{codeList.map((x) => <option key={x.code} value={x.code}>{x.d}</option>)}</datalist>
                {hit ? <div className="rl-me-desc">{hit.d}</div> : null}</td>
              <td><select className="select rl-me-sel" value={nw.field} onChange={(e) => setNw({ ...nw, field: e.target.value, val: "" })} aria-label="เปลี่ยนอะไร">
                <option value="mat">วัสดุ (INV)</option><option value="len">ความยาว</option><option value="qty">จำนวนต้องใช้</option><option value="new">เบอร์ใหม่ (ไม่มีในใบ)</option></select></td>
              <td className="r rw-mono rl-me-old">{nw.field === "new" ? "—" : hit ? String(curOf(hit, nw.field) || "—") : ""}</td>
              <td className="c rw-muted">→</td>
              <td><input className="input rl-me-in rw-mono" type={nw.field === "mat" ? "text" : "number"} placeholder={nw.field === "mat" ? "INV ใหม่" : nw.field === "len" ? "ความยาวใหม่" : "จำนวน"} value={nw.val} onChange={(e) => setNw({ ...nw, val: nw.field === "mat" ? e.target.value.toUpperCase() : e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") addItem(); }} aria-label="ค่าใหม่" />
                {nw.field === "new" ? <div className="rl-me-newf">
                  <input className="input" placeholder="รายละเอียด" value={nw.d} onChange={(e) => setNw({ ...nw, d: e.target.value })} aria-label="รายละเอียดเบอร์ใหม่" />
                  <input className="input rw-mono" type="number" placeholder="ยาว (มม.)" value={nw.l} onChange={(e) => setNw({ ...nw, l: e.target.value })} aria-label="ความยาวเบอร์ใหม่" />
                  <input className="input rw-mono" placeholder="INV" value={nw.inv} onChange={(e) => setNw({ ...nw, inv: e.target.value.toUpperCase() })} aria-label="INV เบอร์ใหม่" />
                </div> : null}
                {nw.code.trim() && (nwErr || dup) ? <div className="rl-me-err">{dup ? "มีรายการนี้ใน M แล้ว — แก้ค่าในตารางด้านบน" : nwErr}</div> : null}</td>
              <td className="c"><button type="button" className="rl-me-act ok" onClick={addItem} disabled={!nw.code.trim() || !!nwErr || dup} title="เพิ่ม" aria-label="เพิ่มรายการ">✓</button>
                <button type="button" className="rl-me-act" onClick={() => { setAdding(false); setNw(blankAdd); }} title="ยกเลิก" aria-label="ยกเลิกการเพิ่ม">✕</button></td>
            </tr>) : null}
        </tbody>
      </table></div>
      {!adding ? <button type="button" className="rl-me-addbtn" onClick={() => setAdding(true)}>+ เพิ่มรายการใน {m.ver} <small>เปลี่ยนวัสดุ / ความยาว / จำนวนของเบอร์อื่น · หรือเบอร์ใหม่</small></button> : null}
      {(m.bomEdits || []).length ? <div className="rl-me-lock">🔒 แก้ BOM ลูก {m.bomEdits.length} จุดใน {m.ver} แก้ที่นี่ไม่ได้ — ทำ Modify ใหม่เพื่อแก้กลับ</div> : null}

      <div className="rl-me-foot">
        <div className="rl-me-sum">{bad ? <span className="rl-errtxt">{!reason.trim() ? "ใส่เหตุผล" : "ใส่ค่าให้ครบ (จำนวน ≥ 0 · ความยาว > 0)"}</span> : changed ? <><b>{sumTxt}</b><span className="rw-muted"> · ล็อตที่ปล่อยแล้วไม่เปลี่ยน · ยอดในใบคำนวณใหม่</span></> : <span className="rw-muted">ยังไม่ได้แก้อะไร</span>}</div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>ยกเลิก</button>
        <button type="button" className="btn btn-accent btn-sm" disabled={!changed || bad} onClick={save}>บันทึกการแก้ {m.ver}</button>
      </div>
    </div>
  );
}

// ★ 2026-11-11 ป็อปอัพความคืบหน้าทั้ง Release: การ์ดสรุป (ทั้งใบ / ตามใบงาน / ตามล็อต) + ตารางรายการ เรียงจากที่ทำได้น้อยสุด
//   ผลิตแล้ว = ยอดจากหน้าเครื่อง (prod: release_id → ชิ้น) · ไม่นับแถวที่ Modify ยกเลิก · เบอร์เดียวกันหลายล็อตรวมกัน
function ProgressPop({ plan, need, rel, prod, rowSheets, onClose, onOpenLot, initQ = "", renderPart = null }) {
  const [big, setBig] = useState(false);   // ขยายเต็มจอ
  // ★ 2026-11-11 ลากขอบซ้าย / ขวา / ล่าง / มุมล่าง เพื่อย่อ-ขยาย (ป็อปอัพอยู่กลางจอ → ลากขอบข้าง = กว้างขึ้นสองฝั่ง) · จำขนาดไว้
  const [size, setSize] = useState(() => { try { return JSON.parse(localStorage.getItem("rl-pop-size") || "null"); } catch { return null; } });
  const popRef = useRef(null);
  const startDrag = (dir) => (e) => {
    if (big || !popRef.current) return; e.preventDefault();
    const r = popRef.current.getBoundingClientRect(); const x0 = e.clientX, y0 = e.clientY; let last = { w: r.width, h: r.height };
    const move = (ev) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      const w = dir.includes("e") ? r.width + 2 * dx : dir.includes("w") ? r.width - 2 * dx : r.width;
      const h = dir.includes("s") ? r.height + dy : r.height;
      last = { w: Math.max(520, Math.min(window.innerWidth - 16, w)), h: Math.max(320, Math.min(window.innerHeight - r.top - 8, h)) }; setSize(last);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.style.userSelect = ""; try { localStorage.setItem("rl-pop-size", JSON.stringify(last)); } catch { /* ignore */ } };
    document.body.style.userSelect = "none"; window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  // ★ 2026-11-18 ผู้ใช้: "ทำไมถึงมีเบอร์อื่นๆ ที่ไม่เกี่ยวมาด้วย" — เปิดจากแถวของเบอร์ = ดูเฉพาะเบอร์นั้นทั้งหน้า (การ์ดสรุป / ตามล็อต / ตาราง เป็นของเบอร์นั้น)
  //   เดิม: การ์ดเป็นยอดทั้งใบ (66) แต่ตารางกรองเบอร์เดียว (6) → งง · ดูทั้งใบได้ด้วยปุ่ม "ดูทั้งใบ"
  useEffect(() => { const k = (e) => { if (e.key !== "Escape") return; const t = e.target; if (t && t.closest && t.closest("input, select, textarea")) return; if (document.querySelector(".mls-confirm-card")) return; onClose(); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [onClose]);   // ★ 2026-11-18 Esc ปิดได้
  const [only] = useState(initQ || "");
  const [flt, setFlt] = useState(initQ ? "all" : "left");
  const [q, setQ] = useState("");
  const data = useMemo(() => {
    const items = new Map(), sheets = new Map(), lots = []; const partRows = [];
    for (const L of rel.lots) {
      if (L.hwOnly) continue; let ld = 0, lt = 0;
      for (const r of L.rows) {
        if (r.mod_cancelled_at) continue; const qy = Number(r.qty) || 0; if (!qy) continue;
        if (only && NC(r.code) !== NC(only)) continue;
        if (only) partRows.push({ id: r.id, lot: L.no, qty: qy, kind: r.kind });
        const m = prod ? Math.min(qy, prod.get(String(r.id)) || 0) : 0; ld += m; lt += qy;
        const sk = rowSheets(r)[0] || (r.kind === "panel" ? "panel" : "—");
        const key = r.kind + "|" + NC(r.code);
        const it = items.get(key) || items.set(key, { code: r.code, kind: r.kind, qty: 0, made: 0, lots: [], sheet: sk, uw: null, len: null, inv: "", notes: [] }).get(key);
        it.qty += qy; it.made += m; if (!it.lots.includes(L.no)) it.lots.push(L.no);
        { const bl = it.byLot || (it.byLot = new Map()); const e = bl.get(L.no) || bl.set(L.no, { qty: 0, made: 0 }).get(L.no); e.qty += qy; e.made += m; }   // ★ 2026-11-17 แยกยอดตามล็อต (เบอร์เดียวปล่อยหลายล็อต)
        if (it.uw == null && Number(r.unit_weight) > 0) it.uw = Number(r.unit_weight); if (it.len == null && Number(r.length_mm) > 0) it.len = Number(r.length_mm); if (!it.inv && r.material) it.inv = r.material;
        const sh = sheets.get(sk) || sheets.set(sk, { k: sk, qty: 0, made: 0, codes: new Set() }).get(sk);
        sh.qty += qy; sh.made += m; sh.codes.add(key);
      }
      if (!only || lt) lots.push({ no: L.no, made: ld, qty: lt });
    }
    const list = [...items.values()];
    return { partRows, list, sheets: SHEETS.filter((x) => sheets.has(x.k)).map((x) => ({ ...sheets.get(x.k), label: x.label })), lots, made: list.reduce((a, x) => a + x.made, 0), qty: list.reduce((a, x) => a + x.qty, 0) };
  }, [rel, prod, only]);
  const descOf = (it) => (it.kind === "panel" ? "แผง" : (it.kind === "subassembly" ? need.subs : need.parts).find((x) => NC(x.code) === NC(it.code))?.d || "");
  const pc = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
  const left = data.list.filter((x) => x.made < x.qty), done = data.list.filter((x) => x.made >= x.qty);
  const ql = q.trim().toUpperCase();
  const wait = data.list.filter((x) => !x.made), doing = data.list.filter((x) => x.made > 0 && x.made < x.qty);
  const rows = (flt === "left" ? left : flt === "done" ? done : flt === "wait" ? wait : flt === "doing" ? doing : data.list).filter((x) => !ql || x.code.toUpperCase().includes(ql) || descOf(x).toUpperCase().includes(ql)).sort((a, b) => a.made / a.qty - b.made / b.qty || ncmp(a.code, b.code));
  const Bar = ({ m, t }) => <div className={`rl-pp-bar ${m >= t && t ? "full" : ""}`}><i><b style={{ width: `${pc(m, t)}%` }} /></i><span>{nf(m)} / {nf(t)}</span></div>;
  const stOf = (x) => (x.made >= x.qty ? ["full", "เสร็จ"] : x.made > 0 ? ["part", "กำลังทำ"] : ["zero", "รอเริ่ม"]);
  const theadEl = <thead><tr><th className="r" title="ลำดับในตาราง">ITEM</th><th title="เบอร์ + สถานะ (Pending = ยังไม่เริ่ม · In Process = กำลังทำ · Finish = ครบแล้ว)">PART NO.</th><th className="r" title="จำนวนที่ปล่อยแล้ว (ชิ้น)">QTY</th><th title="จำนวนที่ผลิตเสร็จแล้ว นับจากการสแกนหน้าเครื่อง">FINISHED</th><th title="ผลิตเสร็จแล้วกี่ % ของที่ปล่อย">PROGRESS</th><th className="r" title="น้ำหนักต่อชิ้น (กก.) — ว่าง = ยังไม่มีน้ำหนักในระบบ">WEIGHT/PC (KG)</th><th className="r" title="น้ำหนักรวม = น้ำหนักต่อชิ้น × จำนวน">TOTAL WEIGHT (KG)</th><th className="r" title="ความยาวต่อชิ้น (มม.)">LENGTH/PC (MM)</th><th title="รหัสวัตถุดิบ (INV) ที่ใช้ตัด">INV CODE</th><th title="ใบงานที่ชิ้นนี้อยู่ (MACHINING PART / SUB … / ASSEMBLY)">ใบงาน</th><th title="ล็อตที่ปล่อยเบอร์นี้ · ตัวเลข = ผลิตแล้ว / จำนวนที่ปล่อยในล็อตนั้น">ล็อต (ผลิตแล้ว / ปล่อย)</th></tr></thead>;
  const rowEl = (x, i) => { const [c] = stOf(x); const np = x.kind === "part" ? need.parts.find((p) => NC(p.code) === NC(x.code)) : x.kind === "subassembly" ? need.subs.find((p) => NC(p.code) === NC(x.code)) : null;
              const len = x.len ?? np?.l ?? null, inv = x.inv || np?.inv || ""; return (
              <tr key={x.kind + x.code + (x._lot || "")}>
                <td className="r rw-muted">{i + 1}</td>
                <td><div className="rl-pp-pn"><b>{x.code}</b><span className={`rl-pp-st ${c}`}>{c === "full" ? "Finish" : c === "part" ? "In Process" : "Pending"}</span></div><div className="rw-muted small">{descOf(x)}</div></td>
                <td className="r">{nf(x.qty)}</td>
                <td className={c === "zero" ? "" : "rl-pp-fin"}>{nf(x.made)} ชิ้น</td>
                <td><div className={`rl-pp-prog ${c}`}><i><b style={{ width: `${pc(x.made, x.qty)}%` }} /></i><b>{pc(x.made, x.qty)}%</b><span>({nf(x.made)}/{nf(x.qty)})</span></div></td>
                <td className="r">{x.uw ? nlen(x.uw) : "-"}</td><td className="r">{x.uw ? nlen(Math.round(x.uw * x.qty * 100) / 100) : "-"}</td>
                <td className="r">{len != null ? nlen(len) : "-"}</td><td>{inv || "-"}</td>
                <td className="small">{sheetOf(x.sheet).label}</td>
                <td className="small rl-pp-lotcell">{x.lots.map((l) => { const e = (x.byLot && x.byLot.get(l)) || { qty: 0, made: 0 }; return (
                  <span key={l} className="rl-pp-lot" title={`ล็อต ${l}: ปล่อย ${nf(e.qty)} ชิ้น · ผลิตแล้ว ${nf(e.made)}`}>{onOpenLot ? <button type="button" className="rw-link rw-mono" onClick={() => onOpenLot(l)}>{l}</button> : <span className="rw-mono">{l}</span>} <b>{nf(e.made)}/{nf(e.qty)}</b></span>); })}</td>
              </tr>); };
  return (
    <>
      <div className="rl-back" onClick={onClose} />
      <div ref={popRef} className={`rl-pop ${big ? "big" : ""}`} role="dialog" aria-modal="true" aria-label={`ความคืบหน้า ${plan.ro}`} style={!big && size ? { width: size.w, height: size.h } : undefined}>
        {big ? null : ["w", "e", "s", "sw", "se"].map((d) => <div key={d} className={`rl-pop-rz ${d}`} onPointerDown={startDrag(d)} aria-hidden="true" />)}
        <div className="rl-pop-h"><h2>{only ? <>{only} <small className="rw-muted" style={{ fontWeight: 500 }}>ใน Release {plan.ro}</small> ทำไปแค่ไหนแล้ว</> : <>Release {plan.ro} ทำไปแค่ไหนแล้ว</>}</h2><span className="rw-muted small">ผลิตแล้ว = นับจากหน้าเครื่อง · เฉพาะของที่ปล่อยแล้ว · รวมทุกล็อต</span><button type="button" className="rl-x rl-pop-max" onClick={() => setBig((v) => !v)} aria-label={big ? "ย่อหน้าต่าง" : "ขยายเต็มจอ"} title={big ? "ย่อหน้าต่าง" : "ขยายเต็มจอ"}>{big ? "❐" : "□"}</button><button type="button" className="rl-x" onClick={onClose} aria-label="ปิด">×</button></div>
        {!prod ? <div className="rw-msg warn">ยังโหลดยอดผลิตไม่ได้ (หรือยังไม่ได้ติดตั้งส่วน Modify) — ตัวเลขผลิตแล้วจะเป็น 0</div> : null}
        <div className={`rl-pop-body ${only ? "one" : ""}`}>
          <div className="rl-pp-cards">
            <div className="rl-pp-card main"><div className="rl-pp-card-t"><b>{only ? "เบอร์นี้ (ทุกล็อต)" : "ทั้งใบ"}</b><span>{pc(data.made, data.qty)}%</span></div><small>ผลิตแล้ว {nf(data.made)} / {nf(data.qty)} ชิ้น · {nf(data.list.length)} รายการ</small><Bar m={data.made} t={data.qty} /></div>
            {data.sheets.map((sh) => <div key={sh.k} className="rl-pp-card"><div className="rl-pp-card-t"><b>{sh.label}</b><span>{pc(sh.made, sh.qty)}%</span></div><small>{nf(sh.codes.size)} {sh.k === "panel" ? "แบบ" : "เบอร์"}</small><Bar m={sh.made} t={sh.qty} /></div>)}
            <div className="rl-pp-card"><div className="rl-pp-card-t"><b>ตามล็อต</b></div>
              <div className="rl-pp-lots">{[...data.lots].reverse().map((L) => <div key={L.no}>{onOpenLot ? <button type="button" className="rw-link rw-mono" onClick={() => onOpenLot(L.no)}>{L.no}</button> : <span className="rw-mono">{L.no}</span>}<Bar m={L.made} t={L.qty} /></div>)}</div></div>
          </div>
          {only ? null : <><div className="rl-pp-tools">
            <b>รายละเอียดแต่ละรายการ</b>
            <div className="rl-pp-status"><span>สถานะ</span>
              {[["all", "ทั้งหมด", data.list.length, ""], ["left", "ยังค้าง", left.length, ""], ["wait", "Pending", wait.length, "zero"], ["doing", "In Process", doing.length, "part"], ["done", "Finish", done.length, "full"]].map(([k, l, n, c]) => <button key={k} type="button" className={`rl-pp-chip ${flt === k ? "on" : ""}`} onClick={() => setFlt(k)}>{c ? <i className={c} /> : null}{l} <small>{nf(n)}</small></button>)}</div>
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเบอร์ / รายละเอียด" aria-label="ค้นหารายการ" />
          </div>
          {/* ★ 2026-11-17 ผู้ใช้: "รายละเอียดทำไมมีแค่ 6 ทั้งที่ทั้งหมดมี 66" — กดแถวเบอร์ในตารางแล้วเปิดมา = กรองเฉพาะเบอร์นั้น แต่ไม่มีอะไรบอก → บอกให้ชัด + ปุ่มดูทั้งหมด */}
          <div className="rl-pp-tw"><table className="rl-pp-t">
            {theadEl}
            <tbody>{rows.map(rowEl)}
              {!rows.length ? <tr><td colSpan={11} className="rw-muted">{!data.list.length ? "ไม่มีรายการที่ปล่อยอยู่ (ยังไม่ได้ปล่อย หรือถูกยกเลิกทั้งหมด)" : flt === "left" ? "ไม่มีรายการค้าง — ผลิตครบทุกรายการที่ปล่อยแล้ว" : "ไม่มีรายการ"}</td></tr> : null}
            </tbody>
          </table></div></>}
          {/* ★ 2026-11-18 ผู้ใช้: "ใช่ เพิ่มเลย" — งานแยกตามเครื่องจักร + น้ำหนัก + พิมพ์ QR / ดูแบบ ของเบอร์นี้ (ทีละล็อต — หน้าเครื่องบันทึกงานแยกตามล็อต) */}
          {/* ★ 2026-11-18 ผู้ใช้: "ตารางแยกกันแต่ละ p" — มุมมองเบอร์เดียว: แต่ละล็อตมีตารางของตัวเอง (จำนวน / ผลิตแล้วของล็อตนั้น) ตามด้วยงานแยกตามเครื่อง · น้ำหนัก · พิมพ์ QR / ดูแบบ ของล็อตนั้น */}
          {only ? data.partRows.map((pr) => { const it = data.list.find((x) => NC(x.code) === NC(only) && x.kind === pr.kind) || data.list[0]; const e = (it && it.byLot && it.byLot.get(pr.lot)) || { qty: pr.qty, made: 0 };
            const one = it ? { ...it, qty: e.qty, made: e.made, lots: [pr.lot], byLot: new Map([[pr.lot, e]]), _lot: pr.lot } : null; return (
            <section key={pr.id} className="rl-pp-sec" aria-label={`${only} ล็อต ${pr.lot}`}>
              <h3>ล็อต {onOpenLot ? <button type="button" className="rw-link rw-mono" onClick={() => onOpenLot(pr.lot)}>{pr.lot}</button> : <span className="rw-mono">{pr.lot}</span>} · {nf(e.qty)} ชิ้น <small className="rw-muted">ผลิตแล้ว {nf(e.made)}</small></h3>
              {one ? <div className="rl-pp-tw in"><table className="rl-pp-t">{theadEl}<tbody>{rowEl(one, 0)}</tbody></table></div> : null}
              {renderPart && pr.kind !== "panel" ? renderPart(pr.id, onClose) : null}
            </section>); }) : null}
        </div>
      </div>
    </>
  );
}

export function ReleasePlansCard({ plans, releases, onOpen }) {
  const rows = useMemo(() => (plans || []).map((p) => {
    const { need, rel, addr, left } = planLeftOf(p, releases);
    return { p, need, rel, addr, left };
  }).sort((a, b) => ncmp(b.p.ro, a.p.ro)), [plans, releases]);
  // ★ 2026-11-04 ผู้ใช้: "ปล่อยครบแล้วไม่ใช่หรอ" — การ์ดนี้แสดงเฉพาะที่ยังเหลือ · ที่ปล่อยครบพับไว้ (กดดูได้ · เปิดจากรายการ Release ปกติได้เหมือนเดิม)
  // ★ 2026-11-04 ผู้ใช้: "P-241 หายไปไหน" — การ์ดนี้เป็นทางเข้าหน้า Release หลัก (Total / ปล่อยล็อต) จึงต้องมีทุกใบ
  //   ยังเหลือ = ขึ้นก่อน · ปล่อยครบ = ต่อท้าย (ป้ายเขียว)
  const pending = rows.filter((r) => r.left > 0);
  const shown = [...pending, ...rows.filter((r) => r.left <= 0)];
  if (!rows.length) return null;
  return (
    <div className="card rl-planscard">
      <div className="card-head"><div><div className="card-title">Release (ใบหลัก){pending.length ? ` · ยังปล่อยไม่ครบ ${nf(pending.length)}` : ""}</div><div className="card-sub">กดเปิดเพื่อดู Total · BOM · ล็อตที่ปล่อย · ปล่อยล็อตใหม่ (P-xxx.1 / .2 …)</div></div></div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Release</th><th>โปรเจค</th><th>วันที่</th><th style={{ textAlign: "right" }}>แผงปล่อยแล้ว</th><th style={{ textAlign: "right" }}>ล็อต</th><th>สถานะ</th><th /></tr></thead>
          <tbody>{!shown.length ? <tr><td colSpan={7} className="rw-muted" style={{ padding: 14 }}>ปล่อยครบทุกใบแล้ว</td></tr> : null}{shown.map(({ p, rel, addr, left }) => (
            <tr key={p.id || p.ro} className="release-row" onClick={() => onOpen(p)}>
              <td><b>{p.ro}</b>{p.note ? <span className="rw-muted"> · {p.note}</span> : null}{p.mods?.length ? <> <Pill tone="mod">{p.mods[p.mods.length - 1].ver}</Pill></> : null}</td>
              <td>{p.projectCode}</td><td>{fmtD(p.date)}</td>
              <td style={{ textAlign: "right" }}>{nf(addr)} / {nf(p.units.filter((u) => !(p.cancelAddr || {})[addrKey(u.addr)]).length)}</td>
              <td style={{ textAlign: "right" }}>{rel.lots.length ? rel.lots.map((l) => l.no.replace(p.ro, "")).join(" ") || p.ro : "—"}</td>
              <td>{left ? <Pill tone="warn">เหลือ {nf(left)} รายการ</Pill> : <Pill tone="ok">ปล่อยครบ</Pill>}</td>
              <td><span className="rw-link">เปิด →</span></td>
            </tr>))}</tbody>
        </table>
      </div>
    </div>
  );
}

// ค้นหาในล็อต: เบอร์ / รายละเอียด / ที่อยู่แผง (qq = ตัวพิมพ์ใหญ่แล้ว)
const rowHit = (r, qq, descOf) => String(r.code).toUpperCase().includes(qq) || String(descOf(r.code) || "").toUpperCase().includes(qq) || (r.kind === "panel" && addrsFromNote(r.note).some((a) => a.includes(qq)));
// ไฮไลต์คำที่ค้น (ไม่สนตัวพิมพ์เล็ก/ใหญ่)
function Hl({ t, q }) {
  const s = String(t ?? ""); if (!q) return s;
  const i = s.toUpperCase().indexOf(q); if (i < 0) return s;
  return <>{s.slice(0, i)}<mark className="rl-hl">{s.slice(i, i + q.length)}</mark>{s.slice(i + q.length)}</>;
}
// ปุ่มพิมพ์ QR ของล็อต — แยกตามแผนกของหน้าพิมพ์ QR (พาร์ท = Machine · ซับ = Sub-Assembly · แผง = Assembly)
const QR_GROUPS = [
  { k: "part", label: "พาร์ท", th: "พาร์ท", kinds: ["part"] },
  { k: "sub", label: "ซับ", th: "ซับ", kinds: ["subassembly"] },
  { k: "panel", label: "แผง", th: "แผง", kinds: ["panel"] },
];
// ★ วัสดุของล็อต (ใบเบิก · ไม่มี QR) — วัตถุดิบงานตัด · GLASS · ACCESSORIES · อื่นๆ (เฉพาะของที่ปล่อยในล็อตนี้)
const hwQ = (h) => (h.u === "m." && h.mm ? h.qty / 1000 : h.qty);
// เศษ ≥ 500 มม.: ความยาวซ้ำรวมกัน → "1,230 ×2 · 640"
const offTxt = (lens) => { const m = new Map(); for (const x of lens || []) m.set(x, (m.get(x) || 0) + 1); return [...m].map(([l, n]) => `${nf(l)}${n > 1 ? ` ×${n}` : ""}`).join(" · "); };
const insteadOf = (x) => { const f = [...new Set([x.from, ...(x.froms || [])].filter((c) => c && c !== x.code))]; return f.length ? <div className="rw-muted small">ใช้แทน {f.join(", ")}</div> : null; };
export function LotMats({ plan, need, lot, sheetsOf, q = "", onPlanChange = null }) {
  // ★ ยอดเบิกจริงต่อล็อต (ACTUAL ISSUE) — เก็บใน plan.lotIssue[เลขล็อต][INV] = { n, r } · ว่าง = ใช้ยอดคำนวณ · ใส่ลงใบเบิกด้วย
  const iss = (plan.lotIssue || {})[lot.no] || {};
  const setIss = (key, patch) => onPlanChange && onPlanChange({ ...plan, lotIssue: { ...(plan.lotIssue || {}), [lot.no]: { ...iss, [key]: { ...(iss[key] || {}), ...patch } } } });
  const issued = (x) => { const v = iss[x.inv || "—"]?.n; return v === "" || v == null ? null : Number(v); };
  const m0 = useMemo(() => lotMaterials(plan, need, lot.rows, sheetsOf, lot.no), [plan, need, lot]);
  // ค้นหา: รหัส / INV / รายละเอียด / เบอร์พาร์ทที่ใช้วัตถุดิบนั้น
  const has = (...xs) => !q || xs.some((x) => String(x || "").toUpperCase().includes(q));
  const m = q ? { mat: m0.mat.filter((x) => has(x.inv, x.d, ...x.parts.map((p) => p.code))), glass: m0.glass.filter((x) => has(x.code, x.d)), hw: m0.hw.filter((x) => has(x.code, x.d)), other: m0.other.filter((x) => has(x.code, x.d)) } : m0;
  const cards = [];
  if (m.mat.length) cards.push(
    <section key="mat" className="rl-sc mat wide">
      <header className="rl-sc-h"><div className="rl-sc-t"><b>วัตถุดิบงานตัด</b><span>MATERIAL LIST FOR CUTTING · จากพาร์ท MACHINING ในล็อต</span></div>
        <div className="rl-sc-n"><b>{nf(m.mat.reduce((a, x) => a + x.bars, 0))}</b> เส้น<small> · {nf(m.mat.length)} รายการ · เศษ {nf(m.mat.reduce((a, x) => a + x.off, 0))} ชิ้น{m.mat.some((x) => issued(x) != null) ? ` · เบิกจริง ${nf(m.mat.reduce((a, x) => a + (issued(x) ?? x.bars), 0))} เส้น` : ""}</small></div></header>
      <div className="rl-sc-tw"><table className="rl-sc-table">
        <thead><tr><th>วัตถุดิบ (INV)</th><th>รายละเอียด</th><th className="r">ยาวเส้น</th><th className="r">ใช้กับ</th><th className="r">เส้น</th><th className="r" title="เศษที่เหลือยาว ≥ 500 มม. หลังตัดล็อตนี้ (เก็บใช้ต่อได้) · คิดแบบเส้นใหม่ทุกล็อต">เศษ ≥ 500 มม.</th>
          <th className="r" title="ยอดเบิกจริงของล็อตนี้ (เส้น) · ว่าง = ใช้ยอดคำนวณ · ใส่ลงช่อง ACTUAL ISSUE ในใบเบิก">เบิกจริง</th><th>หมายเหตุเบิก</th></tr></thead>
        <tbody>{m.mat.map((x) => (
          <tr key={x.inv || "—"}>
            <td className="rl-sc-code">{x.inv || <><span className="rl-cxq">ไม่มี INV</span><div className="rw-muted small rl-noinv" title="พาร์ทเหล่านี้ไม่มีรหัสวัตถุดิบ (INV.CODE) — ใส่ได้ที่ Total Part ช่อง MATERIAL (✎) หรือแก้ในคลังซับ/พาร์ท">{x.parts.map((p) => <span key={p.code} className="rl-noinv-c">{p.code} ×{nf(p.qty)}</span>)}</div></>}{x.origs && x.origs.length ? <div className="rw-muted small" title={x.note || ""}>เปลี่ยนจากแบบ: {x.origs.join(", ")}</div> : null}</td>
            <td className="rl-sc-desc" title={x.d}>{x.d || <span className="rw-muted">—</span>}</td>
            <td className="r rl-sc-q rl-sc-thin">{nf(x.stock)}{x.src === "default" ? <> <Pill tone="warn" title="ไม่รู้ความยาวเส้น — ใช้ค่าเริ่ม">?</Pill></> : null}</td>
            <td className="r rl-sc-q rl-sc-thin" title={x.parts.map((p) => `${p.code} × ${p.qty}`).join("\n")}>{nf(x.parts.length)} เบอร์ · {nf(x.pcs)} ชิ้น{x.noLen ? <> <Pill tone="warn" title="พาร์ทไม่มีความยาวใน BOM — ไม่ได้นับในเส้น">ไม่มียาว {nf(x.noLen)}</Pill></> : null}{x.over ? <> <Pill tone="bad">ยาวกว่าเส้น {nf(x.over)}</Pill></> : null}</td>
            <td className="r rl-sc-q">{nf(x.bars)}</td>
            <td className="r rl-sc-off" title={x.off ? `เศษ ${x.off} ชิ้น (มม.): ${offTxt(x.offLens)}` : "ไม่มีเศษยาว ≥ 500 มม."}>{x.off ? <><b>{nf(x.off)}</b><small>{offTxt(x.offLens)}</small></> : <span className="rw-muted">—</span>}</td>
            {(() => { const key = x.inv || "—"; const mi = iss[key] || {}; const v = issued(x); return onPlanChange ? <>
              <td className="r rl-sc-iss"><input className={`input rw-cell rl-iss ${v != null && v !== x.bars ? "diff" : ""}`} type="number" min="0" step="1" inputMode="numeric" value={mi.n ?? ""} placeholder={String(x.bars)} onChange={(e) => setIss(key, { n: e.target.value })} aria-label={`เบิกจริง ${key} ล็อต ${lot.no}`} /></td>
              <td className="rl-sc-iss"><input className="input rw-cell rl-iss-r" value={mi.r || ""} placeholder="—" title="เช่น ใช้เศษ 2 เส้น / ใช้เส้น 6.3 ม." onChange={(e) => setIss(key, { r: e.target.value })} aria-label={`หมายเหตุเบิก ${key}`} /></td>
            </> : <><td className="r rl-sc-q">{v != null ? nf(v) : <span className="rw-muted">—</span>}</td><td className="rw-muted small">{mi.r || ""}</td></>; })()}
          </tr>))}</tbody>
      </table></div>
      <div className="rl-sc-foot">คิดแบบเส้นใหม่ทุกล็อต (ไม่นับเศษจากล็อตก่อน) · เศษ = ความยาวที่เหลือหลังตัด ≥ 500 มม. (หักรอยตัดแล้ว) เก็บไว้ใช้ต่อได้{onPlanChange ? " · เบิกจริง: กรอกเมื่อเบิกไม่ตรงยอดคำนวณ (ว่าง = ตามคำนวณ) — บันทึกอัตโนมัติ และใส่ลงใบเบิก" : ""}</div>
    </section>);
  if (m.glass.length) cards.push(
    <section key="glass" className="rl-sc mat">
      <header className="rl-sc-h"><div className="rl-sc-t"><b>GLASS</b><span>กระจก · จาก BOM แผง/ซับในล็อต</span></div>
        <div className="rl-sc-n"><b>{nf(m.glass.reduce((a, x) => a + x.qty, 0))}</b> แผ่น<small> · {nf(m.glass.length)} เบอร์</small></div></header>
      <div className="rl-sc-tw"><table className="rl-sc-table">
        <thead><tr><th>เบอร์ (CODE)</th><th>รายละเอียด</th><th className="r">ขนาด (มม.)</th><th className="r">จำนวน</th></tr></thead>
        <tbody>{m.glass.map((x) => (
          <tr key={x.code}><td className="rl-sc-code">{x.code}{insteadOf(x)}</td><td className="rl-sc-desc" title={x.d}>{x.d || <span className="rw-muted">—</span>}</td>
            <td className="r rl-sc-q rl-sc-thin">{x.l || x.h ? `${nlen(x.l) || "?"} × ${nlen(x.h) || "?"}` : "—"}</td><td className="r rl-sc-q">{nf(x.qty)}</td></tr>))}</tbody>
      </table></div>
    </section>);
  if (m.hw.length) cards.push(
    <section key="hw" className="rl-sc mat">
      <header className="rl-sc-h"><div className="rl-sc-t"><b>ACCESSORIES</b><span>FASTENER, GASKET &amp; SILICONE · จาก BOM แผง/ซับในล็อต{m.hw.some((x) => x.picked) ? " + ที่เลือกเบิกในล็อตนี้" : ""}</span></div>
        <div className="rl-sc-n"><b>{nf(m.hw.length)}</b> รายการ</div></header>
      <div className="rl-sc-tw"><table className="rl-sc-table">
        <thead><tr><th>เบอร์ (CODE)</th><th>รายละเอียด</th><th className="r">จำนวน</th></tr></thead>
        <tbody>{m.hw.map((x) => (
          <tr key={x.code}><td className="rl-sc-code">{x.code}{insteadOf(x)}</td><td className="rl-sc-desc" title={x.d}>{x.d || <span className="rw-muted">—</span>}</td>
            <td className="r rl-sc-q">{x.u === "m." || x.u === "mm." ? nlen(Math.round(hwQ(x) * 100) / 100) : nf(hwQ(x))} <small className="rw-muted">{x.u || (x.mm ? "mm." : "pcs.")}</small></td></tr>))}</tbody>
      </table></div>
    </section>);
  if (m.other.length) cards.push(
    <section key="other" className="rl-sc mat">
      <header className="rl-sc-h"><div className="rl-sc-t"><b>อื่นๆ</b><span>VENT / ENCLOS / ที่ไม่มี QR</span></div><div className="rl-sc-n"><b>{nf(m.other.length)}</b> รายการ</div></header>
      <div className="rl-sc-tw"><table className="rl-sc-table">
        <thead><tr><th>เบอร์ (CODE)</th><th>รายละเอียด</th><th className="r">จำนวน</th></tr></thead>
        <tbody>{m.other.map((x) => <tr key={x.code}><td className="rl-sc-code">{x.code}{insteadOf(x)}</td><td className="rl-sc-desc" title={x.d}>{x.d || <span className="rw-muted">—</span>}</td><td className="r rl-sc-q">{nf(x.qty)}</td></tr>)}</tbody>
      </table></div>
    </section>);
  if (q && !cards.length) return null;   // ค้นหาแล้วไม่เจอในวัสดุ → ซ่อนทั้งส่วน
  return (
    <div className="rl-lot-mats">
      <div className="rl-lot-mats-h"><b>วัสดุของล็อตนี้</b><span>ใบเบิก · ไม่มี QR · คิดเฉพาะของที่ปล่อยในล็อต {lot.no}</span></div>
      {cards.length ? <div className="rl-sc-grid">{cards}</div> : <div className="rw-muted small rl-lot-mats-empty">ล็อตนี้ไม่มีวัสดุเบิก (ไม่มีพาร์ท MACHINING และ BOM ของแผง/ซับในล็อตไม่มีกระจก / อุปกรณ์)</div>}
    </div>);
}

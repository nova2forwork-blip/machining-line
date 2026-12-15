import "./i18n-release.js";
// ══════════════════════════════════════════════════════════════════════════
// หน้า Release › Total — หัว 3 อย่างตามแท็บใน Excel แต่ละอย่างมีหัวข้อย่อย
//   Total Part         → ทั้งหมด · MACHINING PART · BENDING · STEEL                     (พาร์ทผลิต · มี QR · ปล่อยเป็นล็อต)
//   Total Sub-Assembly → ทั้งหมด · SUB A'ssy (พับ) · (เชื่อม) · (Site Item) · (ยิง) (ซับ 1 เบอร์อยู่ได้หลายใบ · แสดงพาร์ทลูกแบบใน Excel)
//   Total Mat.         → วัตถุดิบงานตัด · GLASS · FIXING (· อื่นๆ)                 (ใบเบิก · ไม่มี QR)
//   + ASSEMBLY (แผง) แยกไว้ท้าย (ที่อยู่ / Unit / ปล่อยในล็อตไหน)
// ══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from "react";
import { useMatLens } from "./matLens.js";
import { effMatOv, explodeLines, dwgKey, dwgRev, dwgAsOf, planDwgAsOf, readPdfFiles, docOfFile, modSheetRevs, sheetRevOf, revNewer, revLetter, baseOf, otherOf, partGroupsOf, UNCAT, PART_CATS, QR_CATS, NC, ncmp, nf, nlen, findKey, isStar, SHEETS, TOTALS, MAT_SHEETS, PART_DESTS, PROCS, cutMaterials, sheetMaterials, knownInvs, addrKey, KERF, destLabel, CAT_DEST, hwIssuedOf, floorKey, floorsOf, markingCodesOf, setPartKind } from "./releaseCore.js";
import { Pill, ModQty, Code, SUB_SHORT, PartGroupBar, MatEdit, LotTag } from "./releaseUi.jsx";
import { getSession } from "../auth.js";
import { askConfirm, askChoice } from "../confirm.jsx";
import { BomView, rowsOfType } from "./ReleaseBom.jsx";
import { useBomEdit } from "./bomEdit.jsx";
import { XTable } from "./xtable.jsx";
import { useRowMenu } from "./RowMenu.jsx";
import { libPdfsWithFallback, getLibPdfUrl, pdfPageUrl, showPdfTab, storeLibPdfs, listPlans } from "./releaseApi.js";
// ★ 2026-11-17 ผู้ใช้: "แบบไม่มี rev ทำไมถึงเป็น A" → REV. = ค่าช่อง REV. ที่อ่านจากแบบ (ช่อง "-" = ยังไม่มี Rev → โชว์ —)
//   ไม่ใช้ตัวอักษรท้ายเบอร์ ("MFA183-5001 A" — A เป็นส่วนของ PART NO. ในแบบ ไม่ใช่ Rev)
const cleanRev = (v) => { const t = String(v ?? "").trim().toUpperCase(); return t && t !== "-" && t !== "—" ? t : ""; };
const planRev = (r, plan) => { if (cleanRev(r.rev)) return cleanRev(r.rev); const b = (plan && plan.bom) || {}; const e = (b.parts || {})[findKey(b.parts || {}, r.code)] || (b.subs || {})[findKey(b.subs || {}, r.code)]; return cleanRev(e && e.rev); };
// ★ 2026-11-17 ผู้ใช้: "กดดูแบบได้" — กดช่อง REV. = เปิดไฟล์แบบ (PDF) ของเบอร์นั้นจากคลัง "ซับ / พาร์ท ของโปรเจค" ในแท็บใหม่
//   เปิดไฟล์ของเบอร์ + Rev ตรงตัวก่อน · ไม่มี → Rev ล่าสุดของเบอร์เดียวกัน (บอกว่าเปิด Rev ไหน) · ตึกนี้ไม่มี → ของตึกอื่นที่รหัสโปรเจคเดียวกัน
const dwgToast = (text, tone = "info") => { try { window.dispatchEvent(new CustomEvent("mls-toast", { detail: { text, tone } })); } catch { /* ignore */ } };
// ★ 2026-11-30 เปิดไฟล์ Rev ที่ "ใบนี้" ใช้ (ณ เวลาสร้างใบ / Modify ล่าสุด + ไฟล์ที่ใบนี้เก็บเอง) — คลังมี Rev ใหม่กว่า = บอกในแจ้งเตือน
async function openDrawingOf(projectId, code, plan = null) {
  if (!projectId) { dwgToast("ไม่รู้โปรเจคของใบนี้ — เปิดแบบไม่ได้", "error"); return; }
  const w = window.open("", "mls-dwg-" + NC(code).replace(/[^A-Z0-9]+/g, "_"));   // เปิดแท็บก่อน (กันป๊อปอัพถูกบล็อก) · ตั้งชื่อหน้าต่างตามเบอร์ → กดซ้ำ = แท็บเดิม
  try { if (w) w.focus(); } catch { /* ignore */ }
  try {
    const all = await libPdfsWithFallback(projectId, { hist: true }); const pdfs = all.filter((x) => !x.hist);
    const asOf = plan ? planDwgAsOf(plan) : null, ro = plan ? plan.ro : null;
    const pick = (pool) => pool.find((x) => NC(x.code) === NC(code)) || pool.filter((x) => baseOf(x.code) === baseOf(code)).sort((a, b) => revLetter(b.code).localeCompare(revLetter(a.code)))[0];
    const mine = all.filter((x) => !x.from), theirs = all.filter((x) => x.from);
    const byTime = dwgAsOf(mine, code, asOf, ro) || dwgAsOf(theirs, code, asOf, ro);
    const hit = byTime || pick(pdfs.filter((x) => !x.from)) || pick(pdfs);
    const newest = byTime ? dwgAsOf(all.filter((x) => x.from === byTime.from), code) : null;
    if (!hit) { if (w) w.close(); dwgToast(`ยังไม่มีไฟล์แบบของ ${code} ในคลังโปรเจค — วางแบบ PDF ที่หน้า “ซับ / พาร์ท ของโปรเจค” หรือตอน Modify`, "error"); return; }
    const url = pdfPageUrl(await getLibPdfUrl(hit.path), hit.page);   // ★ 2026-12-04 แบบจากไฟล์หลายหน้า → เปิดตรงหน้า
    showPdfTab(w, url, hit.code);   // ชื่อแท็บ = เบอร์ (เดิมเป็นชื่อในไฟล์ PDF เช่น "Fab" ทุกแท็บ)
    const notes = [NC(hit.code) !== NC(code) ? `เปิดแบบ ${hit.code} — ไม่มีไฟล์ของ ${code} ตรงตัว` : "", hit.from ? `แบบจากตึกอื่นที่รหัสเดียวกัน (${hit.from})` : "",
      newest && newest.path !== hit.path ? `เปิดแบบ Rev ${hit.rev || "—"} ที่ใบนี้ใช้ — ในคลังมีแบบใหม่กว่า (Rev ${newest.rev || "—"})` : ""].filter(Boolean);
    if (notes.length) dwgToast(notes.join(" · "));
  } catch (e) { if (w) w.close(); dwgToast("เปิดแบบไม่ได้: " + (e?.message || e), "error"); }
}
// ★ 2026-12-08 ผู้ใช้: "กดดูแบบเดิมได้ไหม" (ประวัติอัปเดต MTG01-5001) — เปิดแบบของเบอร์ ณ เวลาหนึ่ง
//   ref = { path, page } ตรงตัว (จดไว้ในประวัติ) · ไม่มี → ไฟล์ล่าสุดในคลัง (รวมประวัติ) ที่เก็บก่อน / หลังเวลานั้น
export async function openDrawingAt(projectId, code, at, when = "before", ref = null) {
  const w = window.open("", "mls-dwg-" + when + "-" + NC(code).replace(/[^A-Z0-9]+/g, "_"));
  try { if (w) w.focus(); } catch { /* ignore */ }
  try {
    if (ref && ref.path) { showPdfTab(w, pdfPageUrl(await getLibPdfUrl(ref.path), ref.page), `${code} (${when === "before" ? "แบบเดิม" : "แบบใหม่"})`); return; }
    if (!projectId) throw new Error("ไม่รู้โปรเจคของใบนี้");
    const all = await libPdfsWithFallback(projectId, { hist: true });
    const t = Date.parse(at || "") || Date.now(); const tOf = (e) => (e && e.at ? Date.parse(e.at) || 0 : 0);
    const k = dwgKey(code); const mine = all.filter((x) => !x.from && dwgKey(x.code) === k), theirs = all.filter((x) => x.from && dwgKey(x.code) === k);
    let hit = null;
    if (when === "before") hit = dwgAsOf(mine, code, t - 1) || dwgAsOf(theirs, code, t - 1);
    else { const aft = (l) => l.filter((e) => tOf(e) >= t).sort((a, b) => tOf(a) - tOf(b))[0]; hit = aft(mine) || aft(theirs) || dwgAsOf(mine, code) || dwgAsOf(theirs, code); }
    if (!hit) { if (w) w.close(); dwgToast(`ไม่มีไฟล์แบบของ ${code} ในคลัง`, "error"); return; }
    if (when === "before" && tOf(hit) >= t) { if (w) w.close(); dwgToast(`ไม่มีไฟล์แบบเดิมของ ${code} ในคลัง — ไฟล์เดิมถูกเก็บทับไปก่อนมีระบบเก็บแบบเดิม (เปิดจากโฟลเดอร์แบบแทน)`, "error"); return; }
    showPdfTab(w, pdfPageUrl(await getLibPdfUrl(hit.path), hit.page), `${hit.code} (${when === "before" ? "แบบเดิม" : "แบบใหม่"})`);
  } catch (e) { if (w) w.close(); dwgToast("เปิดแบบไม่ได้: " + (e?.message || e), "error"); }
}
const RevBtn = ({ projectId, code, rev, plan = null, note = "" }) => (
  <button type="button" className={`rt-revbtn${note ? " rt-revbtn-warn" : ""}`} title={`ดูแบบ ${code} · ${rev ? `Rev ${rev}` : "ยังไม่มี Rev (ช่อง REV. ในแบบเป็น -)"}${note ? `
⚠ ${note}` : ""} — กดเพื่อเปิด PDF ในแท็บใหม่`} aria-label={`ดูแบบ ${code}`} onClick={(e) => { e.stopPropagation(); openDrawingOf(projectId, code, plan); }}>{rev || "—"}{note ? " ⚠" : ""}</button>);

// ★ 2026-12-03 ผู้ใช้: "ให้เพิ่มแบบ หรือแทนที่แบบที่ตกหล่นได้" → "เอาเป็นปุ่มด้านข้าง ดีกว่าในตาราง ให้เป็นปุ่มเดียวแล้วระบบเปลี่ยนหรือเพิ่มให้เองเลย"
//   ★ ผู้ใช้: "แทนที่ แผง ซับ หรือเพิ่ม ก็ได้ด้วย" — พาร์ท / ซับ / แผง ใช้ปุ่มเดียวกัน
//   เลือกไฟล์ PDF (หลายไฟล์ได้) → อ่านเบอร์ในแบบ → เบอร์ของใบนี้: ยังไม่มีแบบ = เพิ่ม · Rev ใหม่กว่า = แทนที่ (ไฟล์เดิมเก็บในประวัติ) · Rev เดียวกัน / เก่ากว่า = ข้าม
//   ไม่ใช่เบอร์ของใบนี้ = ข้าม · พาร์ทที่ INV.CODE ในแบบต่างจากใบ = เปลี่ยนวัสดุตามแบบ (Ctrl+Z ย้อนได้) · จบแล้วสรุปให้ดู
export function DwgPutButton({ plan, onPlanChange = null }) {
  const [busy, setBusy] = useState("");
  const run = async (files) => {
    const bom = plan.bom || {};
    const where = (c) => { for (const [k, kind] of [["parts", "part"], ["subs", "sub"], ["panels", "panel"]]) { const key = findKey(bom[k] || {}, c); if (key) return { key, kind, part: k === "parts" }; } const x = (plan.extra || []).find((e) => NC(e.code) === NC(c)); return x ? { key: x.code, kind: x.kind === "sub" ? "sub" : "part", part: x.kind !== "sub" } : null; };
    setBusy("กำลังอ่านแบบ …");
    try {
      const docs = (await readPdfFiles(files)).filter((d) => d && d.code && d.kind !== "csv");
      const all = await libPdfsWithFallback(plan.projectId, { hist: true }).catch(() => []);
      const asOf = planDwgAsOf(plan), mine = all.filter((x) => !x.from), theirs = all.filter((x) => x.from);
      const add = [], rep = [], same = [], sameDocs = [], older = [], notIn = [], unread = files.filter((f) => !docs.some((d) => d._file === f)).map((f) => f.name);
      const seen = new Set();
      for (const d of docs) {
        const w = where(d.code); if (!w) { notIn.push(d.code); continue; }
        if (seen.has(NC(w.key))) continue; seen.add(NC(w.key));
        const cur = dwgAsOf(mine, w.key, asOf, plan.ro) || dwgAsOf(theirs, w.key, asOf, plan.ro);
        const nRev = cleanRev(dwgRev(d)), oRev = cur ? cleanRev(cur.rev) : "";
        const doc = { ...d, code: w.key, kind: w.kind, _w: w, _rev: nRev };
        if (!cur) add.push(doc);
        else if (nRev && (cur.rev == null || !oRev || nRev.localeCompare(oRev, undefined, { numeric: true }) > 0)) rep.push({ ...doc, _old: oRev });
        else if (nRev === oRev) sameDocs.push({ ...doc, _old: oRev, _same: true });
        else older.push(`${w.key} Rev ${nRev || "—"} (มี Rev ${oRev})`);
      }
      // ★ 2026-12-04 ผู้ใช้: ไฟล์เดิมทำ PDF ผิด จะเอาตัวใหม่ (Rev เดียวกัน) มาแทน — เดิมข้ามเงียบ → ถามก่อน: แทนที่ไฟล์เดิม / ข้าม
      if (sameDocs.length) {
        setBusy("");
        const ok = await askChoice({ title: `มีแบบ Rev เดียวกันอยู่แล้ว ${sameDocs.length} ไฟล์`, tone: "warn",
          message: "แทนที่ไฟล์เดิมด้วยไฟล์ที่เลือกไหม? (ใช้เมื่อไฟล์เดิมผิด เช่น ทำ PDF ผิด — Rev ไม่เปลี่ยน · วัสดุในแบบต่างจากใบ = เปลี่ยนตามแบบ)",
          list: sameDocs.map((d) => `${d.code} Rev ${d._rev || "—"} ← ${d.file || d._file?.name || ""}`),
          choices: [{ value: true, label: "แทนที่ไฟล์เดิม", primary: true }, { value: false, label: "ข้าม" }], cancelText: false });
        if (ok) rep.push(...sameDocs); else same.push(...sameDocs.map((d) => `${d.code} Rev ${d._rev || "—"}`));
      }
      const store = [...add, ...rep];
      if (store.length) await storeLibPdfs({ projectId: plan.projectId, projectCode: plan.projectCode, pdfs: store.map(({ _w, _rev, _old, ...x }) => x), ro: plan.ro }, (m) => setBusy(String(m || "")));   // eslint-disable-line no-unused-vars
      // ★ 2026-12-10 ทดสอบจริง M-008: เบอร์ใหม่จาก BOM ซับ (MAL119-5001 A) ยังไม่มีความยาว / วัสดุ / สี → วางแบบแล้วได้แค่วัสดุ (เป็น "เปลี่ยนวัสดุ")
      //   ความยาวยังว่าง ปล่อยไม่ได้ → ช่องที่ยังว่างในใบ เติมจากแบบเลย (ความยาว · วัสดุ · สี · ชื่อ) — ไม่ใช่การแก้ ไม่เป็น M · ช่องที่มีค่าแล้วไม่แตะ
      let partsFill = null; const fills = [];
      for (const d of store) {
        if (!d._w.part) continue;
        const t = d.title || {}, pd = (bom.parts || {})[d.code] || {}, add = {};
        const L = Number(t.LENGTH); if (!(Number(pd.l) > 0) && L > 0) add.l = L;
        const inv = String(t["INV.CODE"] || "").trim().toUpperCase(); if (!pd.m && !pd.binv && inv && inv !== "-" && !(effMatOv(plan)[d.code])) add.m = inv;
        const fin = String(t.FINISH || "").trim().toUpperCase(); if (!pd.f && fin && fin !== "-") add.f = fin;
        const desc = String(t.DESC || "").trim(); if (!pd.d && desc) add.d = desc;
        if (!Object.keys(add).length) continue;
        partsFill = partsFill || { ...(bom.parts || {}) }; partsFill[d.code] = { ...pd, ...add };
        fills.push(`${d.code}: ${[add.l && `ยาว ${nlen(add.l)}`, add.m && `วัสดุ ${add.m}`, add.f && `สี ${add.f}`].filter(Boolean).join(" · ") || "ชื่อ"}`);
      }
      const bomF = partsFill ? { ...bom, parts: partsFill } : bom;
      // วัสดุตามแบบ
      const eff = effMatOv(plan), mats = [];
      let matOv = null;
      for (const d of store) {
        if (!d._w.part) continue;
        const inv = String((d.title || {})["INV.CODE"] || "").trim().toUpperCase(); if (!inv) continue;
        const pd = (bomF.parts || {})[d.code] || {}; const now = String((eff[d.code] && eff[d.code].to) || pd.binv || pd.m || "").trim().toUpperCase();
        if (NC(now) === NC(inv)) continue;
        matOv = matOv || { ...(plan.matOv || {}) };
        let by = ""; try { const u = getSession() || {}; by = u.name || u.full_name || u.code || ""; } catch { /* ignore */ }
        matOv[d.code] = { to: inv, r: `ตามแบบ ${d.code} Rev ${d._rev || "—"}`, at: new Date().toISOString(), ...(by ? { by } : {}) };
        mats.push(`${d.code}: ${now || "—"} → ${inv}`);
      }
      if ((matOv || partsFill) && onPlanChange) onPlanChange({ ...plan, ...(matOv ? { matOv } : {}), ...(partsFill ? { bom: bomF } : {}) });
      if (store.length) try { window.dispatchEvent(new CustomEvent("mls-dwglib")); } catch { /* ignore */ }
      setBusy("");
      const L = (t, xs) => (xs.length ? [`${t} ${xs.length}: ${xs.slice(0, 8).join(", ")}${xs.length > 8 ? " …" : ""}`] : []);
      const lines = [...L("✚ เพิ่มแบบ", add.map((d) => `${d.code} Rev ${d._rev || "—"}`)), ...L("⇄ แทนที่แบบ", rep.map((d) => (d._same ? `${d.code} Rev ${d._rev || "—"} (ไฟล์ใหม่ Rev เดิม)` : `${d.code} Rev ${d._old || "—"} → ${d._rev || "—"}`))),
        ...(matOv && onPlanChange ? L("เปลี่ยนวัสดุตามแบบ", mats) : []),
        ...(partsFill && onPlanChange ? L("เติมช่องที่ว่างจากแบบ", fills) : []),
        ...L("ข้าม (มีแบบ Rev นี้อยู่แล้ว)", same), ...L("ข้าม (Rev เก่ากว่าที่มี)", older), ...L("ข้าม (ไม่ใช่เบอร์ของใบนี้)", [...new Set(notIn)]), ...L("อ่านเบอร์ไม่ได้", unread)];
      await askChoice({ title: store.length ? `เก็บแบบ ${store.length} ไฟล์ลงคลังแล้ว` : "ไม่มีแบบที่ต้องเพิ่ม / แทนที่", list: lines.length ? lines : ["—"], tone: store.length ? "info" : "warn", choices: [{ value: true, label: "ตกลง", primary: true }], cancelText: false });
    } catch (e) { setBusy(""); dwgToast("เก็บแบบไม่ได้: " + (e?.message || e), "error"); }
  };
  const pick = () => {
    if (!plan.projectId || busy) return;
    const inp = document.createElement("input"); inp.type = "file"; inp.multiple = true; inp.accept = ".pdf,application/pdf";
    inp.onchange = () => { const fs = [...(inp.files || [])]; if (fs.length) run(fs); };
    inp.click();
  };
  return <button type="button" className="rl-sadd" onClick={pick} disabled={!!busy || !plan.projectId} title="เลือกไฟล์แบบ PDF ของพาร์ท / ซับ / แผง (หลายไฟล์ได้) — เบอร์ที่ยังไม่มีแบบ = เพิ่ม · Rev ใหม่กว่า = แทนที่ · Rev เดิม = ถามก่อนแทนที่ไฟล์ · วัสดุในแบบต่างจากใบ = เปลี่ยนตามแบบ">{busy || "📄 เพิ่ม / แทนที่แบบ (PDF)"}</button>;
}

const PAGE = 300;
const sheetOf = (k) => SHEETS.find((s) => s.k === k) || MAT_SHEETS.find((s) => s.k === k) || { k, tab: k, label: k, th: PART_CATS.includes(k) ? (QR_CATS.has(k) ? "ผลิตเอง · มี QR · ส่งไปใบ MACHINING PART / BENDING / STEEL ได้" : k === "SUB-ASSEMBLY PART" ? "ซับทั้งหมด (รายละเอียดดูที่ Total Sub-Assembly)" : k === "SITE ITEM" ? "รายการเบอร์ * ที่ส่งไปประกอบที่ไซต์" : "ใบเบิก · ไม่มี QR") : "" };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const has = (q, ...xs) => !q || xs.some((x) => String(x || "").toUpperCase().includes(q));
const hwQty = (p) => (p.u === "m." && p.mm ? p.qty / 1000 : p.qty);

// ★ 2026-11-12 ผู้ใช้: "ตัวนี้ให้เป็นข้อความเหมือนช่องอื่น ตอนกดค่อยเป็นดรอปดาวน์" — โชว์เป็นข้อความ · กด = เปิดรายการให้เลือก
function ClickSelect({ value, options, onChange, label, title = "" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => { if (open && ref.current) { ref.current.focus(); try { ref.current.showPicker && ref.current.showPicker(); } catch { /* เบราว์เซอร์ที่ไม่รองรับ = แค่โฟกัส */ } } }, [open]);
  const txt = (options.find(([v]) => v === value) || [value, value])[1];
  if (!open) return <button type="button" className="bm-qbtn rt-csel" onClick={() => setOpen(true)} aria-label={label} title={title}>{txt}<span className="rt-csel-ar" aria-hidden="true">▾</span></button>;
  // ดรอปดาวน์ลอยทับข้อความเดิมพอดีช่อง — ช่องไม่ขยายตอนเลือก
  return <span className="rt-cselhold"><span className="bm-qbtn rt-csel bm-ghost" aria-hidden="true">{txt}<span className="rt-csel-ar">▾</span></span>
    <select ref={ref} className="rt-cselin" value={value} aria-label={label} onChange={(e) => { setOpen(false); if (e.target.value !== value) onChange(e.target.value); }} onBlur={() => setOpen(false)} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></span>;
}

export function TotalsSection({ plan, need, rel, doneOf, leftOf, onPlanChange, onRelease, onMoveReleased = null, onTab = null, madeOf = null, onRowProgress = null, onInlineModify = null }) {
  // ★ 2026-11-17 ผู้ใช้: "สองอันนี้ แบบเป็น rev. A แล้ว" — REV. = Rev ของ "ไฟล์แบบที่เก็บอยู่ในคลังตอนนี้" (ตัวเดียวกับที่กดดูแบบแล้วเปิด)
  //   คลังเก็บ rev ไว้กับไฟล์ (ตั้งแต่ 2026-11-17) · ไฟล์ที่เก็บก่อนหน้านั้นยังไม่มี → อ่านจากไฟล์ทีละใบเบื้องหลัง แล้วจำไว้ในเครื่อง (localStorage) · ไม่มีไฟล์ = ใช้ Rev ที่จำไว้ในใบ
  const [dwgLib, setDwgLib] = useState(() => new Map());
  const [dwgOk, setDwgOk] = useState(false);   // ★ 2026-12-03 โหลดรายการแบบในคลังเสร็จแล้ว (ใช้บอก "ขาด PDF" ที่ช่อง MATERIAL ว่าง)
  const dwgKeys = useMemo(() => new Set([...dwgLib.keys()].map(dwgKey)), [dwgLib]);
  const nMods = (plan.mods || []).length;
  const [dwgVer, setDwgVer] = useState(0);   // ★ 2026-12-03 เพิ่ม / แทนที่แบบแล้ว → โหลดรายการแบบใหม่
  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const all = await libPdfsWithFallback(plan.projectId, { hist: true });
        const asOf = planDwgAsOf(plan); const mine = all.filter((x) => !x.from), theirs = all.filter((x) => x.from);
        const m = new Map(); for (const c of new Set(all.map((x) => NC(x.code)))) { const x = dwgAsOf(mine, c, asOf, plan.ro) || dwgAsOf(theirs, c, asOf, plan.ro); if (x) m.set(c, { path: x.path, file: x.file, code: x.code, rev: x.rev, ...(x.page > 1 ? { page: x.page } : {}) }); }
        const ck = (x) => "mls.dwgrev|" + x.path + (x.page > 1 ? "#" + x.page : "");   // ★ 2026-12-04 ไฟล์หลายหน้า = จำ Rev แยกหน้า
        for (const x of m.values()) if (x.rev == null) { try { const v = localStorage.getItem(ck(x)); if (v != null) x.rev = v; } catch { /* ignore */ } }
        if (off) return; setDwgLib(new Map(m)); setDwgOk(true);
        const inPlan = new Set([...Object.keys((plan.bom && plan.bom.parts) || {}), ...Object.keys((plan.bom && plan.bom.subs) || {}), ...((need && need.parts) || []).map((r) => r.code), ...((need && need.subs) || []).map((r) => r.code)].map((c) => NC(c)));
        const todo = [...m.entries()].filter(([k, x]) => x.rev == null && x.path && inPlan.has(k)).slice(0, 80);
        const byPath = new Map();
        for (const [k, x] of todo) {
          if (off) return;
          try {
            if (!byPath.has(x.path)) { const blob = await (await fetch(await getLibPdfUrl(x.path))).blob(); byPath.set(x.path, await readPdfFiles([new File([blob], String(x.file || "drawing.pdf").split(" › ")[0], { type: "application/pdf" })])); }
            const docs = byPath.get(x.path) || []; const d = docOfFile(docs, k, x.page);   // ★ 2026-12-04 ไฟล์หลายหน้า → แบบที่หน้าเดียวกัน (ไม่ใช่แบบแรกของไฟล์)
            const rv = d && d.kind !== "unknown" ? dwgRev(d) : null; if (rv == null) continue;
            try { localStorage.setItem(ck(x), rv); } catch { /* ignore */ }
            if (off) return; setDwgLib((old) => { const n = new Map(old); n.set(k, { ...x, rev: rv }); return n; });
          } catch { /* อ่านไม่ได้ = ข้าม ใช้ค่าที่จำไว้ในใบ */ }
        }
      } catch { /* ไม่มีคลัง / ต่อไม่ได้ = ใช้ค่าที่จำไว้ในใบ */ }
    })();
    return () => { off = true; };
  }, [plan.projectId, nMods, dwgVer]);   // eslint-disable-line react-hooks/exhaustive-deps
  // ★ 2026-12-04 ผู้ใช้: "ลงแบบ แล้ว rev ไม่เปลี่ยนเป็นแบบใหม่" — Rev ตามใบ Modify (ทุกใบในโปรเจค) ใหม่กว่าแบบในคลัง
  //   (แบบเป็นสแกน อ่านไม่ได้ / เบอร์ของใบอื่นที่ยังไม่ได้ Modify ตาม) → โชว์ Rev ตามใบ Modify + ⚠ บอกเหตุ
  const [sheetRevs, setSheetRevs] = useState(() => new Map());
  useEffect(() => { let off = false; if (!plan.projectId) return undefined;
    listPlans(plan.projectId).then((r) => { if (off) return; const ps = ((r && r.plans) || []).filter((p) => p.id !== plan.id); setSheetRevs(modSheetRevs([...ps, plan])); }).catch(() => {});
    return () => { off = true; }; }, [plan.projectId, plan.id, nMods]);   // eslint-disable-line react-hooks/exhaustive-deps
  const dwgRevOf = (r) => { const e = dwgLib.get(NC(r.code)); return e && e.rev != null ? cleanRev(e.rev) : planRev(r, plan); };
  const sheetNew = (r) => { const s = sheetRevOf(sheetRevs, r.code); return s && revNewer(s.rev, dwgRevOf(r)) ? s : null; };
  const revOf = (r) => { const s = sheetNew(r); return s ? s.rev : dwgRevOf(r); };
  const revNote = (r) => { const s = sheetNew(r); if (!s) return ""; const d = dwgRevOf(r);
    return `ใบ Modify ${s.ver}${s.ro ? ` (${s.ro})` : ""} ระบุ Rev ${s.rev} · แบบในคลังเป็น ${d ? `Rev ${d}` : "ยังไม่มี Rev"}${s.other ? ` · เบอร์นี้เป็นของใบ ${s.ro || "อื่น"} — ยังไม่ได้ Modify ที่ใบ ${s.ro || "นั้น"}` : ""} · วางแบบ Rev ${s.rev} (PDF จาก CAD ไม่ใช่สแกน) เพื่อเก็บเข้าคลัง`; };
  // ★ 2026-12-03 เพิ่ม / แทนที่แบบจากปุ่มด้านข้าง (DwgPutButton) → โหลดรายการแบบใหม่
  useEffect(() => { const on = () => setDwgVer((v) => v + 1); window.addEventListener("mls-dwglib", on); return () => window.removeEventListener("mls-dwglib", on); }, []);
  // ★ 2026-11-11 ผู้ใช้: "ให้กดตรงแถวเพื่อดูความคืบหน้าได้เหมือนใบปล่อย" → กดที่แถว (ไม่ใช่ปุ่ม / ช่องติ๊ก / ดรอปดาวน์) = เปิดความคืบหน้าของเบอร์นั้น
  // ★ 2026-11-12 ผู้ใช้: "เอาความคืบหน้าออก · ให้กดได้ที่ช่อง ปล่อยแล้ว / ทำแล้วที่ ที่อื่นไม่ต้อง" → กดเปิดความคืบหน้าได้เฉพาะช่องนี้
  const rowClick = (code, kind) => (onRowProgress ? { onClick: (e) => { if (e.target.closest("button, input, select, a, label, textarea")) return; onRowProgress(code, kind); }, title: "กดเพื่อดูความคืบหน้า", style: { cursor: "pointer" }, className: "rl-donecell rt-progcell" } : { className: "rl-donecell" });
  const [grp, setGrp] = useState("part");
  const [sub, setSub] = useState({ part: "ALL", sub: "ALL", mat: "MAT", panel: "ALL", bom: "" });
  const [q, setQ] = useState("");
  const [kids, setKids] = useState(true);
  const [limit, setLimit] = useState(PAGE);
  const [openMat, setOpenMat] = useState(null);
  const [partDest, setPartDest] = useState("ALL");
  const [pickP, setPickP] = useState(() => new Set()), [pickS, setPickS] = useState(() => new Set()), [pickA, setPickA] = useState(() => new Set());
  const flip = (set, setter) => (keys, on) => setter((cur) => { const n = new Set(cur); for (const k of keys) { if (on) n.add(k); else n.delete(k); } return n; });
  const tP = flip(pickP, setPickP), tS = flip(pickS, setPickS), tA = flip(pickA, setPickA);
  const nPick = pickP.size + pickS.size + pickA.size;
  const pickQr = [...pickP].filter((c) => (need.parts || []).some((x) => x.code === c)), pickHw = [...pickP].filter((c) => (need.hw || []).some((x) => x.code === c) && !pickQr.includes(c));
  const clearPick = () => { setPickP(new Set()); setPickS(new Set()); setPickA(new Set()); };
  // ย้ายพาร์ทไปใบ CUTTING/BENDING/STEEL · ตั้งงานซับ (ติ๊กได้หลายงาน) — เก็บเป็น destOv / procOv ของแผน (ใช้ตอนปล่อยล็อต)
  const setDests = (codes, d) => onPlanChange && onPlanChange({ ...plan, destOv: { ...(plan.destOv || {}), ...Object.fromEntries(codes.map((c) => [c, d])) } });
  const setProcs = (codes, fn) => onPlanChange && onPlanChange({ ...plan, procOv: { ...(plan.procOv || {}), ...Object.fromEntries(codes.map((c) => { const cur = need.subs.find((x) => x.code === c)?.procs || []; return [c, PROCS.filter((k) => fn(cur).includes(k)).join(", ")]; })) } });
  const Chk = ({ keys, set, tog, label }) => {
    const on = keys.length > 0 && keys.every((k) => set.has(k)); const some = !on && keys.some((k) => set.has(k));
    return <input type="checkbox" checked={on} ref={(el) => { if (el) el.indeterminate = some; }} disabled={!keys.length} onChange={(e) => tog(keys, e.target.checked)} aria-label={label} />;
  };
  // ★ เปลี่ยนวัสดุ — matOv (พาร์ทงานตัด → INV ใหม่) · matSwap (กระจก / อุปกรณ์ / อื่นๆ → เบอร์อื่นแทน)
  const who = () => { try { const u = getSession() || {}; return u.name || u.full_name || u.code || ""; } catch { return ""; } };
  const stamp = (v) => ({ to: String(v.to || "").trim().toUpperCase(), ...(v.d ? { d: v.d } : {}), ...(Number(v.ml) > 0 ? { ml: Number(v.ml) } : {}), r: v.r || "", at: new Date().toISOString(), by: who() });
  // ★ 2026-11-12 (เล็กน้อย): ช่องวัสดุ Enter = บันทึกทันที (ต่างจากช่องอื่นที่รอแถบบันทึก) → เบอร์ที่ไม่รู้จัก / สั้นผิดปกติ = ถามก่อน · บันทึกแล้วบอก
  const toastMat = (t) => { try { window.dispatchEvent(new CustomEvent("mls-toast", { detail: { text: t, tone: "success" } })); } catch { /* ignore */ } };
  const matOk = async (codes, v, list, what) => {
    const to = String(v.to || "").trim().toUpperCase(); if (!to) return false;
    const known = (list || []).some((x) => NC(typeof x === "string" ? x : x.inv || x.code || "") === NC(to));
    if (known && to.length >= 4) return true;
    return askConfirm({ title: `ใช้ ${to} เป็น${what}?`, message: `${to} ${to.length < 4 ? "สั้นผิดปกติ" : "ไม่มีในรายการวัสดุของใบนี้"} — พิมพ์ผิดหรือเปล่า?
${codes.slice(0, 6).join(", ")}${codes.length > 6 ? " …" : ""} จะใช้ ${to} ทันที (บันทึกเลย · Ctrl+Z ย้อนได้)`, tone: "warn", confirmText: `ใช้ ${to}`, cancelText: "กลับไปแก้", focusCancel: true });
  };
  const setMatOv = onPlanChange ? async (codes, v) => {
    if (!(await matOk(codes, v, invList, "วัสดุ"))) return;
    onPlanChange({ ...plan, matOv: { ...(plan.matOv || {}), ...Object.fromEntries(codes.map((c) => [c, stamp(v)])) } });
    toastMat(`เปลี่ยนวัสดุ ${codes.slice(0, 3).join(", ")}${codes.length > 3 ? " …" : ""} → ${String(v.to).trim().toUpperCase()} (Ctrl+Z ย้อนได้)`);
  } : null;
  // ★ 2026-11-17 ผู้ใช้: "กดกลับไปใช้ตามเดิม แล้วไม่มีการแจ้งเตือน แล้วก็ย้อนกลับไปใช้แบบใหม่ไม่ได้" → ถามก่อน (บอกว่ามาจาก Modify ไหน) + แจ้งหลังทำว่า Ctrl+Z ย้อนได้
  const resetMatOv = onPlanChange ? async (codes) => {
    const cur = plan.matOv || {}; const hit = codes.filter((c) => cur[c]); if (!hit.length) return;
    const mods = [...new Set(hit.map((c) => (/^Modify\s+(M-\d+)/.exec(String(cur[c].r || "")) || [])[1]).filter(Boolean))];
    const ok = await askConfirm({ title: "กลับไปใช้วัสดุเดิมตามแบบ?", tone: "warn", focusCancel: true, confirmText: "กลับไปใช้วัสดุเดิม", cancelText: "ไม่เปลี่ยน",
      message: [`${hit.slice(0, 6).join(", ")}${hit.length > 6 ? " …" : ""} จะเลิกใช้ ${[...new Set(hit.map((c) => cur[c].to))].join(", ")}`,
        mods.length ? `วัสดุนี้เปลี่ยนตาม ${mods.join(", ")} — กลับไปใช้ของเดิมแล้วจะไม่ตรงกับใบ Modify` : "",
        "บันทึกทันที · ใบปล่อย / ใบเบิกวัสดุล็อตถัดไปใช้วัสดุเดิม · กด Ctrl+Z เพื่อย้อนได้"].filter(Boolean).join(String.fromCharCode(10)) });
    if (!ok) return;
    const m = { ...cur }; for (const c of hit) delete m[c]; onPlanChange({ ...plan, matOv: m });
    toastMat(`กลับไปใช้วัสดุเดิมของ ${hit.slice(0, 3).join(", ")}${hit.length > 3 ? " …" : ""} แล้ว — กด Ctrl+Z เพื่อย้อน`);
  } : null;
  const setSwap = onPlanChange ? (codes, v) => { onPlanChange({ ...plan, matSwap: { ...(plan.matSwap || {}), ...Object.fromEntries(codes.map((c) => [c, stamp(v)])) } }); toastMat(`เปลี่ยน ${codes.slice(0, 3).join(", ")}${codes.length > 3 ? " …" : ""} → ${String(v.to).trim().toUpperCase()} (Ctrl+Z ย้อนได้)`); } : null;
  const resetSwap = onPlanChange ? (codes) => { const m = { ...(plan.matSwap || {}) }; for (const c of codes) delete m[c]; onPlanChange({ ...plan, matSwap: m }); } : null;
  const invList = useMemo(() => knownInvs(plan, need), [plan, need]);
  const fromsOf = (x) => [...new Set([x.from, ...(x.froms || [])].filter((c) => c && c !== x.code))];
  const swapCell = (x, list) => { const f = fromsOf(x); return <MatEdit cur={x.code} orig={f.join(", ")} note={x.matNote} desc={x.d} withDesc list={list} label={x.code} placeholder="เบอร์ที่ใช้แทน"
    onSave={setSwap ? (v) => setSwap(f.length ? f : [x.code], v) : null} onReset={resetSwap ? () => resetSwap(f) : null} />; };
  const cur = sub[grp];
  // ★ 2026-11-11 ผลิตไปแล้วกี่ชิ้นของที่ปล่อย (จากหน้าเครื่อง · รวมทุกล็อต) — แถบเล็กใต้ช่อง "ปล่อยแล้ว"
  const madeEl = (code, done) => { if (!madeOf || !(done > 0)) return null; const m = madeOf(code); if (m == null) return null; const pc = Math.min(100, Math.round((m / done) * 100));
    return <div className={`rt-made ${m >= done ? "full" : m > 0 ? "part" : "zero"}`} title={`ผลิตแล้ว ${nf(m)} จากที่ปล่อย ${nf(done)} ชิ้น (ทุกล็อต)`}><i><b style={{ width: `${pc}%` }} /></i><span>{m >= done ? "✓ " : ""}{nf(m)}/{nf(done)}</span></div>; };
  const pick = (g, s) => { setGrp(g); if (onTab) onTab(g); if (s) setSub((x) => ({ ...x, [g]: s })); setLimit(PAGE); setOpenMat(null); };

  const parts = useMemo(() => [...need.parts].sort((a, b) => ncmp(a.code, b.code)), [need]);
  const subs = useMemo(() => [...need.subs].sort((a, b) => ncmp(a.code, b.code)), [need]);
  const mats = useMemo(() => cutMaterials(need.parts), [need]);
  // ★ 2026-11-30 วัตถุดิบงานพับ (แผ่น): พาร์ทที่มี DEVELOP SIZE → จัดแผ่นคลี่ลงแผ่นตาม INV · ขนาดแผ่นจากหน้า บันทึก Material (โหลดเสร็จ → คิดใหม่) หรือรหัส INV
  const matVer = useMatLens(plan.projectId);
  const sheetMats = useMemo(() => sheetMaterials(need.parts, plan.projectId), [need, plan.projectId, matVer]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [openSheet, setOpenSheet] = useState(null);
  const glass = need.glass || [], hw = need.hw || [], other = need.other || [];
  // ★ 2026-11-09 อุปกรณ์ (ไม่มี QR) ที่เบิกไปแล้ว: ติดแผง/ซับที่ปล่อย + ที่เลือกเบิกเองในล็อต (plan.lotHw)
  const hwDone = useMemo(() => hwIssuedOf(plan, need, rel), [plan, need, rel]);
  const inSheet = (g, k) => (x) => k === "ALL" || (g === "part" ? x.cat === k : (x.procs || []).includes(k));
  const stat = (list) => {
    const live = list.filter((x) => !x.cancelled);
    const done = live.filter((x) => leftOf(x.code, x.qty) <= 0).length;
    const pcs = live.reduce((a, x) => a + x.qty, 0), relPcs = live.reduce((a, x) => a + Math.min(x.qty, doneOf(x.code)), 0);
    return { tot: live.length, done, pcs, relPcs, cx: list.length - live.length };
  };
  const units = plan.units || [];
  const liveUnits = units.filter((u) => !need.cancelledAddr[addrKey(u.addr)]);
  const panelDone = liveUnits.filter((u) => rel.addrLot.has(addrKey(u.addr))).length;
  // ★ 2026-11-11 ผู้ใช้: "ตารางแยกตามชั้นด้วยได้ไหม" (แท็บ L13 / L14 / LOB แบบ Excel) — ชั้นเก็บที่ plan.units[].floor
  //   แท็บชั้น: โชว์เฉพาะเบอร์ที่ใช้ในแผงของชั้นนั้น · จำนวน = BOM × จำนวนแผงของชั้น (ยอดปล่อย/เหลือ ยังเป็นของทั้งใบ)
  const floors = useMemo(() => floorsOf(liveUnits), [units, need]);   // eslint-disable-line react-hooks/exhaustive-deps
  const hasFloors = floors.some((x) => x.f);
  const [floorSel, setFloorSel] = useState(null);   // null = รวมทุกชั้น · "" = ยังไม่ระบุชั้น
  const floor = floorSel != null && floors.some((x) => x.f === floorSel) ? floorSel : null;
  const [pmx, setPmx] = useState(false);            // แท็บแผง: ตาราง แบบแผง × ชั้น (เหมือนชีตสรุปใน Excel)
  const fq = useMemo(() => {
    if (floor == null) return null;
    const cnt = new Map(); for (const u of liveUnits) { if (floorKey(u) !== floor) continue; const k = String(u.unit || "").trim(); if (k) cnt.set(k, (cnt.get(k) || 0) + 1); }
    const m = new Map();
    for (const [unit, n] of cnt) for (const r of rowsOfType(plan, unit)) { if (r.cx || !(r.per > 0)) continue; const k = NC(r.code); m.set(k, (m.get(k) || 0) + r.per * n); }
    return m;
  }, [floor, units, need, plan.bom]);   // eslint-disable-line react-hooks/exhaustive-deps
  const inFloor = (code) => !fq || fq.has(NC(code));
  const qOf = (r) => (fq ? Math.round((fq.get(NC(r.code)) || 0) * 100) / 100 : r.qty);
  const fqCell = (r) => <><b>{nlen(qOf(r))}</b> <small className="rw-muted" title={`ชั้น ${floor || "ไม่ระบุ"} ใช้ ${nlen(qOf(r))} · ทั้งใบ ${nlen(r.qty)}`}>/ {nlen(r.qty)}</small></>;
  const markCodes = useMemo(() => markingCodesOf(plan), [plan]);
  const setMarking = (unit, on) => onPlanChange && onPlanChange({ ...plan, markOv: { ...(plan.markOv || {}), [NC(unit)]: !!on } });
  const setFloor = (keys, v) => { if (!onPlanChange) return; const ks = new Set(keys); const f = String(v || "").trim().toUpperCase();
    onPlanChange({ ...plan, units: units.map((u) => { if (!ks.has(addrKey(u.addr))) return u; const { floor: _f, ...rest } = u; return f ? { ...rest, floor: f } : rest; }) }); };
  // ★ 2026-11-11 แบบ B "ตารางเดียว แก้ในช่อง": เปิดโหมดแก้ → พิมพ์จำนวน / ความยาวในช่องได้เลย (เหมือน Excel)
  //   ที่แก้ค้างไว้นับรวมที่แถบล่าง → "บันทึกเป็น M-00x" เปิดหน้า Modify เดิมพร้อมรายการที่แก้ (ใส่เหตุผล · ตรวจยอดที่ทำไปแล้ว · ยืนยัน)
  // ★ 2026-11-11 มุมมอง: แบบเดิม (ค่าเริ่ม) / แบบใหม่ (ตารางเดียว แก้ในช่อง · ทดลอง) — จำไว้ในเครื่อง
  // ★ 2026-11-12 ผู้ใช้: "เอาแบบเดิม แบบใหม่ออก ใช้ตารางที่เลือก" → ใช้ตารางแบบเดิมเสมอ (ไม่มีปุ่มสลับ)
  const viewB = false;
  // ★ 2026-11-12 ผู้ใช้: "ทุกตารางให้แก้ได้เหมือนตารางเต็ม · เลือก save เป็น M หรือไม่ก็ได้ · Ctrl+Z ได้" → ตัวแก้กลาง (bomEdit.jsx) ใช้ทุกแท็บ
  const ed = useBomEdit({ plan, rel, onSaveDirect: onPlanChange ? async (np) => { await onPlanChange(np); } : null, onModify: onInlineModify });
  const E = ed.eCell;
  const head = {
    part: stat(parts), sub: stat(subs),
    mat: { MAT: mats.length, SHEET: sheetMats.length, GLASS: glass.length, FIXING: hw.length, OTHER: other.length },
    panel: { tot: liveUnits.length, done: panelDone },
  };
  // ย้ายพาร์ทไปหมวดอื่น (catOv ของแผน) — หมวดผลิตเอง (QR) ใบงานตามหมวด · ที่ปล่อยแล้วย้ายไม่ได้
  //   ★ 2026-11-10 ที่ปล่อยแล้ว: ย้ายได้ถ้าหน้าใบหลักให้ onMoveReleased มา (แก้หมายเหตุ "ใบ: …" ของแถวที่ปล่อย + หมวดในแผน) — ถามยืนยันก่อน
  const setCats = (codes, cat) => {
    const ok = codes.filter((c) => !doneOf(c)); const done = codes.filter((c) => doneOf(c));
    if (done.length && onMoveReleased) onMoveReleased(done, cat);
    if (!ok.length || !onPlanChange) return;
    const destOv = { ...(plan.destOv || {}) }; for (const c of ok) delete destOv[c];
    const catOv = { ...(plan.catOv || {}) }; for (const c of ok) { if (cat === UNCAT || !cat) delete catOv[c]; else catOv[c] = cat; }
    // ★ 2026-12-10 อุปกรณ์ (hw) → หมวดพาร์ทผลิตเอง: เปลี่ยนชนิดใน BOM เป็นพาร์ทด้วย (ไม่งั้นยังอยู่ใบเบิก) · พาร์ท → FASTENER ใช้หมวดอย่างเดียวเหมือนเดิม
    const toPart = cat && cat !== UNCAT && cat !== "FASTENER & GASKET" && cat !== "GLASS" ? ok.filter((c) => (need.hw || []).some((x) => x.code === c && x.k === "hw")) : [];
    const bom = toPart.length ? setPartKind(plan.bom, toPart, "part") : plan.bom;
    onPlanChange({ ...plan, catOv, destOv, ...(bom !== plan.bom ? { bom } : {}) });
  };
  // พาร์ททุกเบอร์ (ผลิตเอง + ใบเบิก) + หมวดที่โชว์
  const allParts = useMemo(() => {
    const mk = (x, qr) => ({ ...x, qr, cat: x.cat || "", qty: x.u === "m." && x.mm ? x.qty / 1000 : x.qty, uom: qr ? "pcs." : x.u || "pcs." });
    return [...parts.map((x) => mk(x, true)), ...glass.map((x) => mk({ ...x, cat: x.cat || "GLASS" }, false)), ...hw.map((x) => mk({ ...x, cat: x.cat || "FASTENER & GASKET" }, false)), ...other.map((x) => mk(x, false))];
  }, [parts, glass, hw, other]);
  const catCount = useMemo(() => { const m = new Map(); for (const r of allParts) if (!r.cancelled) m.set(r.cat, (m.get(r.cat) || 0) + 1); return m; }, [allParts]);
  // ★ พาร์ทนี้ใช้ในแผงไหน: เบอร์ → { แบบแผง → { ชิ้น, เส้นทางซับ } } (นับตามจำนวนแผงของแบบนั้น · ไม่รวมแถวที่ Modify ยกเลิก)
  const usedIn = useMemo(() => {
    const cnt = new Map();
    for (const u of units) { if (need.cancelledAddr[addrKey(u.addr)]) continue; const k = String(u.unit || "").trim(); if (k) cnt.set(k, (cnt.get(k) || 0) + 1); }
    const m = new Map();
    for (const [unit, n] of cnt) {
      for (const r of rowsOfType(plan, unit)) {
        if (r.cx || r.kind === "sub" || !(r.per > 0)) continue;
        const k = NC(r.code); const e = m.get(k) || m.set(k, new Map()).get(k);
        const g = e.get(unit) || e.set(unit, { n, pcs: 0, paths: new Set() }).get(unit);
        g.pcs += r.per * n; g.paths.add(r.path.length ? r.path.join(" › ") : "(ติดแผงโดยตรง)");
      }
    }
    return m;
  }, [units, need, plan.bom]);   // eslint-disable-line react-hooks/exhaustive-deps
  const usedCell = (code) => {
    const e = usedIn.get(NC(code)); if (!e || !e.size) return <span className="rw-muted">—</span>;
    const list = [...e.entries()].sort((a, b) => ncmp(a[0], b[0]));
    const tip = list.map(([u, g]) => `${u} (${g.n} แผง) · ${nlen(Math.round(g.pcs * 100) / 100)} ชิ้น · อยู่ใน ${[...g.paths].join(" | ")}`).join("\n");
    return <span className="rt-usedin" title={list.length > 1 ? undefined : tip}>{list.slice(0, 1).map(([u, g]) => <span key={u} className="rt-usedchip rw-mono">{u}<small> ×{nlen(Math.round(g.pcs * 100) / 100)}</small></span>)}{list.length > 1 ? <small className="rt-usedmore"> +{list.length - 1}</small> : null}
      {list.length > 1 ? <span className="rt-usedpop">{list.map(([u, g]) => <span key={u} className="rt-usedline"><span className="rt-usedchip rw-mono">{u}<small> ×{nlen(Math.round(g.pcs * 100) / 100)}</small></span><small className="rw-muted">{g.n} แผง · อยู่ใน {[...g.paths].join(" | ")}</small></span>)}</span> : null}</span>;
  };
  // Auto / Setting ของ Total Part
  const setting = plan.partMode === "setting";
  const [partGrp, setPartGrp] = useState("ALL");   // หมวดที่เลือกดูใน Total Part (ALL = ทุกหมวด)
  // ค้นหาเบอร์ข้ามทุกหมวดของ Total Part (ผลิตเอง + กระจก + สกรู/ยาง + อื่นๆ)
  // BOM: แบบแผงที่ใช้ในใบนี้ → แตกเป็นซับ 1 › ซับ 2 › พาร์ท (เหมือนชีต BOM ใน Excel)
  const bomTypes = useMemo(() => {
    const cnt = new Map();
    for (const u of units) { if (need.cancelledAddr[addrKey(u.addr)]) continue; const k = String(u.unit || "").trim(); if (k) cnt.set(k, (cnt.get(k) || 0) + 1); }
    return [...cnt.entries()].map(([unit, n]) => ({ unit, n, has: !!findKey(plan.bom.panels, unit) })).sort((a, b) => ncmp(a.unit, b.unit));
  }, [units, need, plan.bom]);
  const bomSel = sub.bom === "__ALL__" ? "__ALL__" : bomTypes.find((t) => t.unit === sub.bom)?.unit || bomTypes[0]?.unit || "";
  // แถว BOM แบบชีต "BOM P-142": Panel · Sub-01 · Sub-02 · Part No. · … · Material · Waste · Material Length · Quantity · Sum Quantity
  //   แถวซับ 1st = พื้นเทา ตัวหนา · ซับ 2nd = พื้นเขียว · พาร์ทที่ตัดจากเศษ = Material/ความยาวตัวแดง + WASTE
  const bomRowsOf = (unit, nPanel) => {
    const pk = findKey(plan.bom.panels, unit); if (!pk) return [];
    const pn = plan.bom.panels[pk]; const out = [];
    const walk = (items, path, mult, seen) => {
      for (const it of items || []) {
        if ((it[4] || "") === "ยกเลิก") continue;
        const [t, c, qq] = it;
        if (t === "sub") {
          const sk = findKey(plan.bom.subs, c); const sd = sk ? plan.bom.subs[sk] : {};
          out.push({ unit, pd: pn.d || "", n: nPanel, path, code: c, d: sd.d || "", l: sd.l ?? null, h: null, f: sd.f || "", m: path.length ? "SUB 2nd" : "SUB 1st", q: qq, sum: mult * qq * nPanel, sub: path.length + 1 });
          if (sk && !seen.has(sk)) walk(sd.items, [...path, c], mult * qq, new Set([...seen, sk]));
        } else {
          const pd = plan.bom.parts[findKey(plan.bom.parts, c)] || {};
          const wm = (pd.mv || []).find((x) => String(x).startsWith((pd.m || "") + "@")); const wl = wm ? Number(/@(\d+(?:\.\d+)?)/.exec(wm)?.[1]) : null;
          out.push({ unit, pd: pn.d || "", n: nPanel, path, code: c, d: pd.d || "", l: pd.l ?? null, h: pd.h ?? null, f: pd.f || "", m: String(effMatOv(plan)[c]?.to || "").trim().toUpperCase() || pd.m || pd.binv || "", waste: !!wm, ml: wm ? wl : pd.ml ?? null, q: qq, sum: mult * qq * nPanel, hw: pd.k === "hw" });
        }
      }
    };
    walk(pn.items, [], 1, new Set());
    return out;
  };
  const bomRows = useMemo(() => (bomSel === "__ALL__" ? bomTypes.flatMap((t) => bomRowsOf(t.unit, t.n)) : bomRowsOf(bomSel, bomTypes.find((t) => t.unit === bomSel)?.n || 1)), [plan.bom, bomSel, bomTypes]);
  const Q = q.trim().toUpperCase();
  const matIssue = plan.matIssue || {};
  const setIssue = (inv, patch) => onPlanChange && onPlanChange({ ...plan, matIssue: { ...matIssue, [inv]: { ...(matIssue[inv] || {}), ...patch } } });
  const lotsOf = (code) => {
    const e = rel.byCode.get(NC(code)); const o = otherOf(rel, code);
    return <>{e ? e.lots.map((l) => <Pill key={l} tone="info">{l}</Pill>) : null}{o ? <Pill tone="ok" title={`ปล่อยไว้แล้วใน ${o.ros.join(", ")} ${nf(o.qty)} — ใช้เป็นเบอร์ลูก ไม่ต้องปล่อยใหม่`}>ใช้ของ {o.ros.join(", ")}</Pill> : null}</>;
  };
  const kidRows = (code, mult) => {
    const sk = findKey(plan.bom.subs, code); if (!sk) return [];
    // ★ 2026-12-03 ผู้ใช้: "ตัว SUB มันไม่แสดงพวกสกรูกับยางเหมือน SUB ตัวล่าง" → ลูก = BOM ระบบ + สกรู / ยาง / กระจกจากแบบซับในคลัง (explodeLines เหมือนตาราง BOM / Total Mat.)
    //   บรรทัดจากแบบ (oi ≥ จำนวน items) แก้ได้ — bomEdit ย้ายเข้า BOM ระบบตอนบันทึก
    const nIt = (plan.bom.subs[sk].items || []).length;
    return explodeLines(plan.bom.subs[sk]).map((it, oi) => ({ it, oi })).filter(({ it }) => (it[4] || "") !== "ยกเลิก").map(({ it: [t, c, qq], oi }) => {
      const pd = t === "sub" ? plan.bom.subs[findKey(plan.bom.subs, c)] || {} : plan.bom.parts[findKey(plan.bom.parts, c)] || {};
      const uom = t === "sub" ? "SET" : pd.k === "hw" ? pd.u || "pcs." : "pcs.";
      // ★ 2026-11-12 own = บรรทัดนี้ในรายการของซับ (แก้จำนวนต่อชุด / เบอร์ได้)
      return { t, c, qq, d: pd.d || "", l: pd.l ?? null, uom, tot: mult * qq, own: { scope: "sub", owner: sk, oi, ...(oi >= nIt ? { fx: true } : {}) }, kind: t === "sub" ? "sub" : pd.k === "hw" ? "hw" : "part", code: c, q: qq, f: pd.f || "" };
    });
  };

  // ★ 2026-12-04 ผู้ใช้: "ตารางซับ กับพาร์ท ด้วย" (คลิกขวา เพิ่มแถว แบบ Excel — เหมือนตาราง BOM)
  //   Total Part: เพิ่มพาร์ท / อุปกรณ์ใหม่ของใบ · Total Sub: เพิ่มซับใหม่ของใบ + เพิ่มลูกในซับ · แถวใหม่พิมพ์ในตารางได้เลย → บันทึกที่แถบล่าง (ไม่นับ M / เป็น M)
  const menu = useRowMenu();
  const canAdd = !!(ed.canEdit && ed.addDraft);
  const drafts = ed.drafts || [];
  const clickIn = (tr, sel) => { const b = tr && tr.querySelector(sel); return b ? () => b.click() : null; };
  const cancelTop = (kind, code) => (onInlineModify ? () => onInlineModify({ chg: { [`${kind}|${code}`]: { type: "cancel" } }, bchg: {}, matChg: [] }) : null);
  const topDraftMenu = (d, anchor) => [
    { icon: "＋", label: "เพิ่มแถวใต้นี้", onClick: () => ed.addDraft({ top: true, tab: d.tab, kind: d.kind, kind0: d.kind0, kinds: d.kinds, cat: d.cat, dest: d.dest, procs: d.procs, anchor, code: "", q: "", d: "", l: "", inv: "" }) }, "-",
    { icon: "×", label: "ลบแถวนี้", danger: true, onClick: () => ed.delDraft(d.id) }];
  // แถวร่างแทรกต่อจากแถวที่คลิกขวา · ไม่เจอแถวนั้น (ค้นหา / เปลี่ยนหมวด) = ต่อท้ายตาราง
  const withTop = (rows, tab, keyOf, mk) => {
    const ds = drafts.filter((d) => d.top && d.tab === tab); if (!ds.length) return rows;
    const by = new Map(); for (const d of ds) (by.get(d.anchor) || by.set(d.anchor, []).get(d.anchor)).push(d);
    const out = []; const used = new Set();
    for (const r of rows) { out.push(r); for (const d of by.get(keyOf(r)) || []) { out.push(mk(d, r)); used.add(d.id); } }
    for (const d of ds) if (!used.has(d.id)) out.push(mk(d, null));
    return out;
  };
  const draftTd = (c, d) => {
    if (c.k === "code") return <td className="rw-mono bm-draft">{ed.draftCell(d, "code")}</td>;
    if (c.k === "d") return <td className="rl-desc bm-draft">{ed.draftCell(d, "d")}</td>;
    if (c.k === "l") return <td className="r bm-draft">{ed.draftCell(d, "l")}</td>;
    if (c.k === "qty") return <td className="r bm-draft">{ed.draftCell(d, "q")}</td>;
    if (c.k === "inv") return <td className="bm-draft">{ed.draftCell(d, "inv")}</td>;
    if (c.k === "cat") return <td><Pill tone="muted">{d.kind === d.kind0 && d.cat ? d.cat : d.kind === "hw" ? "อุปกรณ์" : "ตามกติกา"}</Pill>{d.kind === "hw" ? <div className="rw-muted small">ใบเบิก · ไม่มี QR</div> : null}</td>;
    if (c.k === "uom") return <td className="rw-muted small">{d.kind === "sub" ? "SET" : "pcs."}</td>;
    if (c.k === "proc") return <td><Pill tone="sub">{SUB_SHORT[d.procs] || d.procs}</Pill> <small className="rw-muted">เปลี่ยนได้หลังบันทึก</small></td>;
    return <td />;
  };
  const dCols = (cols) => cols.map((c) => ({ ...c, td: (r, i) => (r.draft ? draftTd(c, r.draft) : c.td(r, i)), ...(c.sort ? { sort: (r) => (r.draft ? (r.anc ? c.sort(r.anc) : "") : c.sort(r)) } : {}) }));
  // ลูกใหม่ในซับ (แถวร่างใต้ซับ) — แสดงในตาราง Total Sub แบบแถวลูก
  const kidDraftTd = (c, d) => (c.k === "code" ? <td className="rw-mono bm-draft"><span className="rt-kid-ic">└</span>{ed.draftCell(d, "code")}</td>
    : c.k === "d" ? <td className="rl-desc bm-draft">{ed.draftCell(d, "d")}</td> : c.k === "per" ? <td className="r bm-draft">{ed.draftCell(d, "q")}</td>
    : c.k === "uom" ? <td className="rw-muted small">{d.kind === "sub" ? "SET" : "pcs."}</td> : <td />);
  const kidsWithDrafts = (s, list) => {
    const sk = findKey(plan.bom.subs, s.code); const ds = sk ? drafts.filter((d) => !d.top && d.scope === "sub" && d.owner === sk) : [];
    if (!ds.length) return list;
    const out = []; const used = new Set();
    for (const k of list) { out.push(k); for (const d of ds) if (d.anchor === `k|${sk}|${k.own.oi}`) { out.push({ draft: d }); used.add(d.id); } }
    for (const d of ds) if (!used.has(d.id)) out.push({ draft: d });
    return out;
  };

  // ── ตาราง ──
  let table = null, shown = 0, total = 0, foot = null;
  if (grp === "bom") {
    const rows = bomRows.filter((r) => has(Q, r.code, r.d, r.m, r.unit, ...r.path));
    total = rows.length; const vis = rows.slice(0, limit); shown = vis.length;
    table = (
      <table className="data-table rw-table rt-table rt-bom">
        <thead><tr><th>PANEL</th><th>PANEL DESCRIPTION</th><th className="r">PANEL QTY</th><th>SUB-01</th><th>SUB-02</th><th>PART NO.</th><th>DESCRIPTION</th><th className="r">LENGTH</th><th className="r">HEIGHT</th><th>FINISH</th><th>MATERIAL</th><th>WAST</th><th className="r">MATERIAL LENGTH</th><th className="r">QUANTITY</th><th className="r">SUM QUANTITY</th></tr></thead>
        <tbody>{vis.map((r, i) => (
          <tr key={r.unit + i} className={r.sub === 1 ? "rt-b1" : r.sub === 2 ? "rt-b2" : r.sub > 2 ? "rt-b2" : ""}>
            <td className="rw-mono">{r.unit}</td><td className="rw-muted small">{r.pd}</td><td className="r rw-num">{nf(r.n)}</td>
            <td className="rw-mono rt-inv">{r.path[0] || (r.sub === 1 ? r.code : "")}</td><td className="rw-mono rt-inv">{r.path[1] || (r.sub === 2 ? r.code : "")}</td>
            <td className="rw-mono" style={{ paddingLeft: 12 + 12 * (r.path.length) }}>{r.sub ? <b>{r.code}</b> : r.code}</td>
            <td className="rl-desc"><span>{r.d}</span></td><td className="r rw-num">{nlen(r.l)}</td><td className="r rw-num">{nlen(r.h)}</td><td className="rt-rem">{r.f}</td>
            <td className={`rw-mono rt-inv ${r.waste ? "rt-waste" : ""}`}>{r.m}</td><td className="rt-waste small">{r.waste ? "WASTE" : ""}</td><td className={`r rw-num ${r.waste ? "rt-waste" : ""}`}>{nlen(r.ml)}</td>
            <td className="r rw-num">{nlen(r.q)}</td><td className="r"><b>{nlen(r.sum)}</b></td>
          </tr>))}</tbody>
        <tfoot><tr><td colSpan={15}><b>{bomSel === "__ALL__" ? "ทุกแบบแผง" : bomSel}</b> · {nf(rows.length)} บรรทัด · SUM QUANTITY = จำนวนต่อชุด × จำนวนแผงแบบนั้น · ตัวแดง/WASTE = ตัดจากเศษ</td></tr></tfoot>
      </table>);
  } else if (grp === "part") {
    // ── Total Part: พาร์ททุกเบอร์ (ผลิตเอง + กระจก + สกรู/ยาง + อื่นๆ) จัดกลุ่มตามหมวด · Auto = ตามกติกา · Setting = office สร้างหมวดเอง ──
    const groups = partGroupsOf(plan);
    const all = allParts
      .filter((r) => partGrp === "ALL" || r.cat === partGrp).filter((r) => inFloor(r.code))
      .filter((r) => has(Q, r.code, r.d, r.inv, r.cat)).filter((r) => partDest === "ALL" || (r.qr && r.dest === partDest));
    const order = new Map([...groups, ...PART_CATS].map((g, k) => [g, k]));
    all.sort((a, b) => ((order.has(a.cat) ? order.get(a.cat) : 999) - (order.has(b.cat) ? order.get(b.cat) : 999)) || ncmp(a.code, b.code));
    total = all.length; const vis = all.slice(0, Math.max(limit, 1200)); shown = vis.length;   // โชว์ทุกหมวดในหน้าเดียว (หัวหมวดเป็นแถวในตาราง)
    const live = all.filter((r) => !r.cancelled);
    // ★ 2026-12-02 ผู้ใช้ (P-242): "ลองปล่อยแล้ว รายการที่ 5 สกรูไม่ถูกปล่อยไปด้วย" — แถวอุปกรณ์ (ใบเบิก · ไม่มี QR) ไม่มีช่องติ๊ก
    //   ปล่อยพาร์ทตรง (ไม่ได้ปล่อยแผง) สกรูของแผงเลยไม่เข้าล็อต → ติ๊กอุปกรณ์ได้ · "ปล่อยที่เลือก" ส่งไปเบิกในล็อต (ยอดที่เหลือ)
    const pickable = (r) => !r.cancelled && (r.qr ? leftOf(r.code, r.qty) > 0 : r.k === "hw" && ((inf.get(r) || {}).left || 0) > 0);
    const catOpts = [...new Set([...groups, ...(setting ? [] : PART_CATS)])].filter((k) => k !== "SUB-ASSEMBLY PART" && k !== UNCAT);
    const byCat = new Map(); for (const r of all) byCat.set(r.cat, (byCat.get(r.cat) || 0) + 1);
    // ★ 2026-11-12 ผู้ใช้: "ทุกตารางให้ย้ายตำแหน่งได้ และเรียงได้" → XTable (ลาก ⠿ ย้ายคอลัมน์ · กดหัวเรียง)
    const idxP = new Map(all.map((r, k) => [r, k])); const inf = new Map(); for (const r of all) { const hd = !r.qr ? hwDone.get(NC(r.code)) : null; const hdQ = hd ? (r.u === "m." && r.mm ? hd.qty / 1000 : hd.qty) : 0;
      inf.set(r, { hd, left: r.qr ? leftOf(r.code, r.qty) : Math.max(0, Math.round((r.qty - hdQ) * 100) / 100), done: r.qr ? doneOf(r.code) : hdQ, o: otherOf(rel, r.code) }); }
    const K = (r) => ({ ...r, kind: r.k === "hw" ? "hw" : "part" });
    // ★ 2026-11-12 (เล็กน้อย): "ปล่อยแล้ว" กับ "เหลือ" (ที่ office ดูบ่อยสุด) มาต่อจาก TOTAL QTY — เดิมอยู่ขวาสุด ต้องเลื่อนแนวนอน · ลากจัดเองได้เหมือนเดิม (↺ = กลับลำดับนี้)
    // ★ 2026-11-30 HEIGHT / DEVELOP SIZE (แผ่นคลี่จากแบบ) — โชว์เมื่อมีเบอร์ที่มีค่า
    const hasH = all.some((r) => Number(r.h) > 0), hasDev = all.some((r) => Number(r.bw) > 0);
    const P_ORDER = ["chk", "no", "code", "rev", "d", "l", ...(hasH ? ["h"] : []), ...(hasDev ? ["dev"] : []), "qty", "left", "done", "inv", "used", "cat", "rem"];
    const pCols = [
      { k: "chk", h: <Chk keys={all.filter(pickable).map((r) => r.code)} set={pickP} tog={tP} label="เลือกทั้งหมดที่แสดง" />, th: { style: { width: 34 } }, td: (r) => <td>{r.qr || r.k === "hw" ? <input type="checkbox" checked={pickP.has(r.code)} disabled={!pickable(r)} onChange={(e) => tP([r.code], e.target.checked)} aria-label={`เลือก ${r.code}`} /> : null}</td> },
      { k: "no", h: "NO.", tip: "ลำดับในตาราง", th: { className: "r", style: { width: 64 } }, td: (r, i) => <td className="r rw-num">{i + 1}</td>, sort: (r) => idxP.get(r) },
      { k: "code", h: "CODE", tip: "เบอร์พาร์ท — กดที่ช่องเพื่อเปลี่ยนเบอร์ (บันทึกเป็น M)", sort: (r) => r.code, td: (r, i) => <td className="rw-mono">{E(K(r), "rc", "p" + i, <Code code={r.code} cancel={!!r.cancelled} added={/^จากแบบ /.test(String(r.added || "")) ? null : r.added} />)}{isStar(r.code) ? <> <Pill tone="warn">*</Pill></> : r.siteQty ? <> <Pill tone="warn" title={`${nf(r.siteQty)} ชิ้นในจำนวนนี้เป็น Site Item ส่งไซต์ · เพิ่ม${r.added ? " " + r.added : "จากแบบ"}`}>Site +{nf(r.siteQty)}</Pill></> : /^จากแบบ /.test(String(r.added || "")) ? <> <Pill tone="info" title={`เพิ่ม ${r.added}`}>+ เพิ่ม</Pill></> : null}</td>,
        foot: () => <td><b>รวม {nf(live.length)} เบอร์</b> <span className="small">· QR {nf(live.filter((r) => r.qr).length)} · ใบเบิก {nf(live.filter((r) => !r.qr).length)}{all.length - live.length ? <span className="rl-cxq"> · ยกเลิก {all.length - live.length}</span> : null}</span></td> },
      { k: "rev", h: "REV.", tip: "Rev ของแบบที่เก็บอยู่ตอนนี้ (— = ยังไม่มี Rev) · กดเพื่อเปิดดูแบบ", th: { className: "c" }, sort: (r) => revOf(r, plan), td: (r) => <td className="c rt-rev">{r.qr !== false ? <RevBtn plan={plan} projectId={plan.projectId} code={r.code} rev={revOf(r, plan)} note={revNote(r)} /> : (revOf(r, plan) || <span className="rw-muted">—</span>)}</td> },
      { k: "d", h: "DESCRIPTION", tip: "ชื่อ / รายละเอียดของชิ้นจากแบบ", sort: (r) => r.d, td: (r, i) => <td className="rl-desc">{E(K(r), "d", "p" + i, <span>{r.d}</span>)}</td> },
      { k: "l", h: "LENGTH (mm.)", tip: "ความยาวตัดต่อชิ้น (มม.)", th: { className: "r" }, sort: (r) => r.l ?? -1, td: (r, i) => <td className="r rw-num">{E({ ...r, kind: r.qr ? "part" : r.k === "hw" ? "hw" : "part" }, "l", "p" + i, <>{r.lOrig != null && r.lOrig !== r.l ? <><s className="rl-old" title={`ความยาวเดิม · เปลี่ยนใน ${r.lenVer || "Modify"}`}>{nlen(r.lOrig)}</s> </> : null}{nlen(r.l)}</>)}</td> },
      { k: "h", h: "HEIGHT (mm.)", tip: "ความสูง / ความกว้างของชิ้น (มม.) จากแบบ", th: { className: "r" }, sort: (r) => r.h ?? -1, td: (r) => <td className="r rw-num">{nlen(r.h)}</td> },
      { k: "dev", h: "DEVELOP SIZE (mm.)", tip: "ขนาดแผ่นคลี่ (กว้าง × ยาว) จากแบบ — ใช้คำนวณแผ่นวัตถุดิบที่ Total Mat. › วัตถุดิบงานพับ (แผ่น)", th: { className: "r" }, sort: (r) => (Number(r.bw) > 0 ? r.bw * r.bh : -1), td: (r) => <td className="r rw-num rt-dev">{Number(r.bw) > 0 ? `${nlen(r.bw)} × ${nlen(r.bh)}` : ""}</td> },
      { k: "qty", h: "TOTAL QTY", tip: "จำนวนที่ต้องใช้ทั้งใบ (รวมทุกแผง / ทุกซับ)", th: { className: "r" }, sort: (r) => r.qty, td: (r, i) => <td className="r">{fq && !r.cancelled && !(r.u === "m." && r.mm) ? fqCell(r) : r.qr ? E({ ...r, kind: "part" }, "tq", "p" + i, <ModQty orig={r.orig} cur={r.qty} ver={r.modVer} cancel={!!r.cancelled} />) : <><b>{nlen(Math.round(r.qty * 100) / 100)}</b> <small className="rw-muted">{r.uom}</small></>}</td>,
        foot: () => <td className="r"><b>{nf(live.filter((r) => r.qr).reduce((a, p) => a + qOf(p), 0))}</b></td> },
      { k: "inv", h: "MATERIAL", tip: "รหัสวัตถุดิบ (INV) ที่ใช้ตัด — กดที่ช่องเพื่อเปลี่ยนวัสดุ · ตัวม่วง = เปลี่ยนจากแบบแล้ว", sort: (r) => r.inv, td: (r) => <td className="rt-inv">{r.qr ? <MatEdit cur={r.inv} orig={r.invOrig != null ? r.invOrig || "—" : ""} note={r.matNote} list={invList} withLen len={r.invOrig != null ? r.ml : ""} label={r.code}
          onSave={setMatOv && !r.cancelled ? (v) => setMatOv([r.code], v) : null} onReset={resetMatOv ? () => resetMatOv([r.code]) : null} /> : <span className="rw-mono">{r.inv || <span className="rw-muted">—</span>}</span>}
        {/* ★ 2026-12-03 ผู้ใช้: "ทำไมไม่มี material" (MAL531-5001 A) — วัสดุอ่านจากแบบ PDF ของเบอร์นั้น · ไม่มีแบบในคลัง = ไม่รู้วัสดุ → บอกเหตุผลที่ช่อง */}
        {!r.inv && r.qr && r.kind !== "subassembly" && dwgOk && !dwgKeys.has(dwgKey(r.code)) ? <> <Pill tone="warn" title="ยังไม่มีแบบ PDF ของเบอร์นี้ในคลังโปรเจค — ระบบอ่านวัสดุจากแบบ จึงยังไม่รู้วัสดุ · กด “เพิ่ม / แทนที่แบบ” ด้านข้างเพื่อเพิ่มแบบ หรือกดช่องนี้เพื่อพิมพ์วัสดุเอง">ขาด PDF</Pill></> : null}</td> },
      { k: "used", h: "ใช้ในแผง", tip: "เบอร์นี้ใช้ในแบบแผงไหน กี่ชิ้นต่อแผง (— = ปล่อยตรง ไม่ได้อยู่ในแผง)", th: { title: "พาร์ทนี้อยู่ในแผงแบบไหน (ชิ้นรวมทุกแผงของแบบนั้น) — เอาเมาส์ชี้ดูซับที่อยู่" }, sort: (r) => { const e = usedIn.get(NC(r.code)); return e ? [...e.keys()].sort(ncmp)[0] : ""; }, td: (r) => <td className="rt-usedcell">{usedCell(r.code)}</td> },
      { k: "cat", h: "หมวด / ส่งไปใบ", tip: "หมวดงานของพาร์ท = ใบงานที่จะส่งไปทำ (MACHINING / BENDING / STEEL …) เปลี่ยนได้", th: { title: "เลือกหมวด = ส่งไปใบงานของหมวดนั้นเลย (MACHINING→CUTTING · BENDING · STEEL)" }, sort: (r) => r.cat, td: (r) => { const { done } = inf.get(r); return <td>{onPlanChange && !r.cancelled && (!done || (onMoveReleased && r.qr)) ? <ClickSelect value={r.cat} onChange={(v) => setCats([r.code], v)} label={`หมวด ${r.code}`} title={done ? "ปล่อยไปแล้ว — เปลี่ยนหมวดจะย้ายใบงานของที่ปล่อยแล้วด้วย (ถามยืนยัน)" : "กดเพื่อเปลี่ยนหมวด"} options={[...new Set([r.cat, ...catOpts])].map((k) => [k, k])} /> : <Pill tone="muted" title={done ? "ปล่อยไปแล้ว — ย้ายหมวดไม่ได้" : ""}>{r.cat}</Pill>}
          {!r.qr ? <div className="rw-muted small">ใบเบิก · ไม่มี QR</div>
            : CAT_DEST[r.cat] === r.dest ? null
            : (onPlanChange && !r.cancelled && !done ? <div className="rt-destrow"><span className="rw-muted small">→ ส่งไปใบ</span><ClickSelect value={r.dest} onChange={(v) => setDests([r.code], v)} label={`ส่ง ${r.code} ไป`} title="กดเพื่อเปลี่ยนใบงาน" options={PART_DESTS.map((d) => [d, destLabel(d)])} /></div> : <div className="rt-destrow"><span className="rw-muted small">→ ส่งไปใบ</span> <Pill tone="part">{destLabel(r.dest)}</Pill></div>)}</td>; } },
      { k: "done", h: "ปล่อยแล้ว / ปล่อยไว้ที่", tip: "จำนวนที่ปล่อยแล้ว + ล็อตที่ปล่อย · “ปล่อยไว้ที่ P-xxx” = ใช้ของที่ปล่อยไว้ในใบอื่น · แถบ = ผลิตแล้ว / ปล่อย · กดช่องนี้เพื่อดูความคืบหน้าของเบอร์", th: { className: "rt-donecol" }, sort: (r) => inf.get(r).done, td: (r) => { const { done, hd, o } = inf.get(r); return <td {...(r.qr ? rowClick(r.code, "part") : { className: "rl-donecell" })}>{done ? <b>{r.qr ? nf(done) : nlen(Math.round(done * 100) / 100)}</b> : null} {r.qr ? lotsOf(r.code) : hd ? hd.lots.map((l) => <Pill key={l} tone="info">{l}</Pill>) : null}{o ? <div className="small rw-ok" title={`ปล่อยไว้แล้วในใบ ${o.ros.join(", ")} จำนวน ${nf(o.qty)} — ใบนี้ใช้ของนั้น ไม่ต้องปล่อยซ้ำ (เป็นจำนวนที่ปล่อย ไม่ใช่ที่ผลิตเสร็จ)`}>ปล่อยไว้ที่ {o.ros.join(", ")} ({nf(o.qty)})</div> : null}{r.qr ? madeEl(r.code, done) : null}</td>; } },
      { k: "left", h: "รอปล่อย", tip: "จำนวนที่ยังไม่ได้ปล่อย (✓ = ปล่อยครบแล้ว)", th: { className: "r" }, sort: (r) => (r.cancelled ? -1 : inf.get(r).left), td: (r) => { const { done, left } = inf.get(r); return <td className="r"><b>{r.cancelled ? "" : r.qr ? (left > 0 ? nf(left) : "✓") : done ? (left > 0 ? nlen(left) : "✓") : ""}</b></td>; },
        foot: () => <td className="r"><b>{nf(live.filter((r) => r.qr).reduce((a, p) => a + leftOf(p.code, p.qty), 0))}</b></td> },
      { k: "rem", h: "REMARK", tip: "Finish (ผิวงาน) / หมายเหตุของเบอร์", sort: (r) => r.f, td: (r, i) => <td className="rt-rem">{E(K(r), "f", "p" + i, r.f || "")}{r.rev ? <> · {E({ ...r, kind: "part" }, "rev", "p" + i, `Rev ${r.rev}`)}</> : null}</td> },
    ];
    // คลิกขวาที่แถว → เพิ่มพาร์ท / อุปกรณ์ใหม่ (แถวใต้นี้ · หมวดเดียวกัน) · แก้จำนวนทั้งใบ · ยกเลิกเบอร์ (✎ Modify)
    const partMenu = (r) => (e) => {
      if (!canAdd) return null;
      const kind = r.k === "hw" ? "hw" : "part";
      const items = [{ icon: "＋", label: `เพิ่ม${kind === "hw" ? "อุปกรณ์" : "พาร์ท"}ใหม่ (แถวใต้นี้${r.cat && r.cat !== UNCAT ? ` · หมวด ${r.cat}` : ""})`,
        onClick: () => ed.addDraft({ top: true, tab: "part", kind, kind0: kind, kinds: ["part", "hw"], cat: r.cat && r.cat !== UNCAT ? r.cat : "", dest: r.dest || "CUTTING", anchor: "p|" + r.code, code: "", q: "", d: "", l: "", inv: "" }) }];
      if (r.cancelled) return items;
      items.push("-", { head: r.code });
      const tq = clickIn(e.currentTarget, '.bm-qbtn[aria-label^="จำนวนทั้งใบ "]'); if (tq) items.push({ label: "แก้จำนวนทั้งใบ", onClick: tq });
      const cx = r.qr ? cancelTop("part", r.code) : null; if (cx) items.push({ label: "ยกเลิกเบอร์นี้ (เปิด ✎ Modify)", danger: true, onClick: cx });
      return items;
    };
    const pRows = withTop(all, "part", (r) => "p|" + r.code, (d, anc) => ({ draft: d, anc, code: d.code, cat: anc ? anc.cat : d.cat, qr: d.kind !== "hw" }));
    table = (
      <XTable id="rel-part" lock={1} className="data-table rw-table rt-table rt-allparts" cols={dCols(P_ORDER.map((k) => pCols.find((c) => c.k === k)).filter(Boolean))} rows={pRows} limit={Math.max(limit, 1200) + drafts.length} rowKey={(r, i) => (r.draft ? "d" + r.draft.id : r.code + i)}
        trProps={(r) => (r.draft ? { className: "bm-draftrow", onContextMenu: menu.open(() => (canAdd ? topDraftMenu(r.draft, r.draft.anchor) : null)) }
          : { className: r.cancelled ? "rl-cancelrow" : pickP.has(r.code) ? "rl-sel" : r.qr && inf.get(r).left <= 0 ? "rt-full" : "", onContextMenu: menu.open(partMenu(r)) })}
        group={(r) => ({ key: r.cat, render: (n) => <tr key={"g" + r.cat} className="rt-grp"><td colSpan={n}><b>{r.cat || "ไม่มีหมวด"}</b> <span className="rw-muted small">{nf(byCat.get(r.cat))} เบอร์{!r.qr ? " · ใบเบิก · ไม่มี QR" : ""}</span>{r.cat === UNCAT ? <Pill tone="warn">รอจัดหมวด</Pill> : !PART_CATS.includes(r.cat) ? <Pill tone="mod">หมวดที่ตั้งเอง</Pill> : null}</td></tr> })} />);
  } else if (grp === "sub") {
    const rows = subs.filter(inSheet("sub", cur)).filter((s) => inFloor(s.code)).filter((s) => has(Q, s.code, s.d) || (kids && kidRows(s.code, 1).some((k) => has(Q, k.c, k.d))));
    total = rows.length; const vis = rows.slice(0, limit); shown = vis.length;
    const live = rows.filter((s) => !s.cancelled);
    const S = (x) => ({ ...x, kind: "sub" });
    // คลิกขวา: ซับ → เพิ่มซับใหม่ / เพิ่มลูกในซับนี้ / แก้จำนวน / ยกเลิก · ลูก → เพิ่มลูกใหม่ (แถวใต้นี้) / แก้ต่อซับ / ยกเลิกลูก
    const addKid = (sk, anchor) => { setKids(true); ed.addDraft({ scope: "sub", owner: sk, anchor, kind: "part" }); };
    const subMenu = (s) => (e) => {
      if (!canAdd) return null;
      const items = [{ icon: "＋", label: "เพิ่มซับใหม่ (แถวใต้นี้)", onClick: () => ed.addDraft({ top: true, tab: "sub", kind: "sub", kind0: "sub", kinds: ["sub"], procs: (s.procs && s.procs[0]) || "ยิง", anchor: "s|" + s.code, code: "", q: "", d: "", l: "" }) }];
      const sk = !s.cancelled ? findKey(plan.bom.subs, s.code) : null;
      if (sk) items.push({ icon: "＋", label: `เพิ่มลูกใหม่ในซับ ${sk}`, onClick: () => addKid(sk, "s|" + sk) });
      if (s.cancelled) return items;
      items.push("-", { head: s.code });
      const tq = clickIn(e.currentTarget, '.bm-qbtn[aria-label^="จำนวนทั้งใบ "]'); if (tq) items.push({ label: "แก้จำนวนทั้งใบ", onClick: tq });
      const cx = cancelTop("sub", s.code); if (cx) items.push({ label: "ยกเลิกซับนี้ (เปิด ✎ Modify)", danger: true, onClick: cx });
      return items;
    };
    const kidMenu = (k, s) => (e) => {
      if (!canAdd || s.cancelled || !k.own) return null;
      const sk = k.own.owner;
      const items = [{ icon: "＋", label: `เพิ่มลูกใหม่ในซับ ${sk} (แถวใต้นี้)`, onClick: () => addKid(sk, `k|${sk}|${k.own.oi}`) }, "-", { head: k.c }];
      const qb = clickIn(e.currentTarget, '.bm-qbtn[aria-label^="ต่อชุด "]'); if (qb) items.push({ label: "แก้จำนวนต่อซับ", onClick: qb });
      if (ed.cancelLine && !k.own.fx) items.push({ label: "ยกเลิกลูกนี้ (เปิด ✎ Modify)", danger: true, onClick: () => ed.cancelLine(k) });
      return items;
    };
    const sRows = withTop(rows, "sub", (r) => "s|" + r.code, (d, anc) => ({ draft: d, anc, code: d.code, procs: [d.procs] }));
    const sCols = [
      { k: "chk", h: <Chk keys={vis.filter((x) => !x.cancelled && leftOf(x.code, x.qty) > 0).map((x) => x.code)} set={pickS} tog={tS} label="เลือกทั้งหน้า" />, th: { style: { width: 34 } }, td: (s) => <td><input type="checkbox" checked={pickS.has(s.code)} disabled={s.cancelled || leftOf(s.code, s.qty) <= 0} onChange={(e) => tS([s.code], e.target.checked)} aria-label={`เลือก ${s.code}`} /></td> },
      { k: "no", h: "ITEM", tip: "ลำดับของซับในตาราง", th: { className: "r" }, sort: (s) => rows.indexOf(s), td: (s, i) => <td className="r rw-num">{i + 1}</td> },
      { k: "code", h: "CODE", tip: "เบอร์ซับ · แถวย่อยที่มี └ = ลูกที่อยู่ในซับนั้น", sort: (s) => s.code, td: (s, i) => <td className="rw-mono">{E(S(s), "rc", "s" + i, <Code code={s.code} cancel={!!s.cancelled} added={s.added} />)}</td>,
        kid: (k, s, j) => <td className="rw-mono"><span className="rt-kid-ic">└</span>{E(k, "code", s.code + "k" + j, k.c)}{k.t === "sub" ? <> <Pill tone="sub">ซับ</Pill></> : null}</td>,
        foot: () => <td><b>รวม {nf(live.length)} เบอร์</b>{rows.length - live.length ? <span className="rl-cxq small"> · ยกเลิก {rows.length - live.length}</span> : null}</td> },
      { k: "rev", h: "REV.", tip: "Rev ของแบบที่เก็บอยู่ตอนนี้ (— = ยังไม่มี Rev) · กดเพื่อเปิดดูแบบ", th: { className: "c" }, sort: (s) => revOf(s, plan), td: (s) => <td className="c rt-rev"><RevBtn plan={plan} projectId={plan.projectId} code={s.code} rev={revOf(s, plan)} note={revNote(s)} /></td>, kid: (k) => <td className="c rt-rev">{k.t === "sub" || findKey(plan.bom.parts || {}, k.c) ? <RevBtn plan={plan} projectId={plan.projectId} code={k.c} rev={revOf({ code: k.c }, plan)} /> : ""}</td> },
      { k: "d", h: "DESCRIPTION", tip: "ชื่อ / รายละเอียดจากแบบ", sort: (s) => s.d, td: (s, i) => <td className="rl-desc">{E(S(s), "d", "s" + i, <span>{s.d}</span>)}</td>, kid: (k, s, j) => <td className="rl-desc">{E(k, "d", s.code + "k" + j, <span>{k.d}</span>)}</td> },
      { k: "l", h: "LENGTH (mm.)", tip: "ความยาว (มม.)", th: { className: "r" }, sort: (s) => s.l ?? -1, td: (s, i) => <td className="r rw-num">{E(S(s), "l", "s" + i, nlen(s.l))}</td>, kid: (k, s, j) => <td className="r rw-num">{E(k, "l", s.code + "k" + j, nlen(k.l))}</td> },
      { k: "qty", h: "SUB QTY.", tip: "จำนวนซับที่ต้องใช้ทั้งใบ (SET)", th: { className: "r" }, sort: (s) => s.qty, td: (s, i) => <td className="r">{fq && !s.cancelled ? fqCell(s) : E(S(s), "tq", "s" + i, <ModQty orig={s.orig} cur={s.qty} ver={s.modVer} cancel={!!s.cancelled} />)}</td>, kid: (k, s) => <td className="r rw-num">{nlen(qOf(s))}</td>,
        foot: () => <td className="r"><b>{nlen(live.reduce((a, s) => a + qOf(s), 0))}</b> <small className="rw-muted">SET</small></td> },
      ...(kids ? [
        { k: "per", h: "QTY / SUB", tip: "จำนวนลูกตัวนี้ต่อซับ 1 ตัว", th: { className: "r" }, td: () => <td />, kid: (k, s, j) => <td className="r rw-num">{E(k, "q", s.code + "k" + j, nlen(k.qq))}</td> },
        { k: "pq", h: "PART QTY. (รวม)", tip: "จำนวนลูกรวมทั้งใบ = จำนวนต่อซับ × จำนวนซับ", th: { className: "r" }, td: () => <td />, kid: (k) => <td className="r"><b>{nlen(k.tot)}</b></td> },
      ] : []),
      { k: "uom", h: "UOM", tip: "หน่วยนับ (SET / pcs. / m.)", td: () => <td className="rw-muted small">SET</td>, kid: (k) => <td className="rw-muted small">{k.uom}</td> },
      { k: "proc", h: "งาน (ติ๊กได้หลายงาน)", tip: "งานของซับ (พับ / เชื่อม / ยิง / Site Item) = ใบงานที่จะส่งไป · ซับหนึ่งเบอร์ไปได้หลายใบ", sort: (s) => s.procs.join(","), td: (s) => <td>{onPlanChange && !s.cancelled ? <span className="rw-procs">{PROCS.map((k) => { const on = s.procs.includes(k); return <label key={k} className={`rw-proc ${on ? "on" : ""}`}><input type="checkbox" checked={on} onChange={(e) => setProcs([s.code], (c) => (e.target.checked ? [...c, k] : c.filter((x) => x !== k)))} />{SUB_SHORT[k]}</label>; })}</span> : s.procs.map((k) => <Pill key={k} tone="sub">{SUB_SHORT[k] || k}</Pill>)}{!s.procs.length ? <Pill tone="warn">ยังไม่เลือกงาน</Pill> : null}</td> },
      { k: "done", h: "ปล่อยแล้ว", tip: "จำนวนที่ปล่อยแล้ว + ล็อตที่ปล่อย", sort: (s) => doneOf(s.code), td: (s) => { const done = doneOf(s.code); return <td {...rowClick(s.code, "subassembly")}>{done ? <b>{nf(done)}</b> : null} {lotsOf(s.code)}{madeEl(s.code, done)}</td>; },
        foot: () => <td><b>{nf(live.reduce((a, s) => a + Math.min(s.qty, doneOf(s.code)), 0))}</b></td> },
      { k: "left", h: "รอปล่อย", tip: "จำนวนที่ยังไม่ได้ปล่อย (✓ = ปล่อยครบแล้ว)", th: { className: "r" }, sort: (s) => (s.cancelled ? -1 : leftOf(s.code, s.qty)), td: (s) => { const left = leftOf(s.code, s.qty); return <td className="r"><b>{s.cancelled ? "" : left > 0 ? nf(left) : "✓"}</b></td>; },
        foot: () => <td className="r"><b>{nf(live.reduce((a, s) => a + leftOf(s.code, s.qty), 0))}</b></td> },
    ];
    table = (
      <XTable id={`rel-sub${kids ? "-k" : ""}`} lock={1} className="data-table rw-table rt-table" cols={dCols(sCols).map((c) => (c.kid ? { ...c, kid: (k, s, j) => (k.draft ? kidDraftTd(c, k.draft) : c.kid(k, s, j)) } : c))} rows={sRows} limit={limit + drafts.length} rowKey={(s) => (s.draft ? "d" + s.draft.id : s.code)}
        trProps={(s) => (s.draft ? { className: "bm-draftrow", onContextMenu: menu.open(() => (canAdd ? topDraftMenu(s.draft, s.draft.anchor) : null)) }
          : { className: `rt-subrow ${s.cancelled ? "rl-cancelrow" : pickS.has(s.code) ? "rl-sel" : leftOf(s.code, s.qty) <= 0 ? "rt-full" : ""}`, onContextMenu: menu.open(subMenu(s)) })}
        kids={(s) => (kids && !s.draft ? kidsWithDrafts(s, kidRows(s.code, qOf(s))) : [])}
        kidTrProps={(k, s) => (k.draft ? { className: "rt-kid bm-draftrow", onContextMenu: menu.open(() => (canAdd ? [
            { icon: "＋", label: "เพิ่มแถวใต้นี้", onClick: () => ed.addDraft({ scope: "sub", owner: k.draft.owner, anchor: k.draft.anchor, kind: "part" }) }, "-",
            { icon: "×", label: "ลบแถวนี้", danger: true, onClick: () => ed.delDraft(k.draft.id) }] : null)) }
          : { className: `rt-kid ${s.cancelled ? "rl-cancelrow" : ""}`, onContextMenu: menu.open(kidMenu(k, s)) })} />);
  } else if (grp === "mat" && cur === "MAT") {
    const rows = mats.filter((m) => has(Q, m.inv, m.d, ...m.parts.map((p) => p.code)));
    total = rows.length; const vis = rows.slice(0, limit); shown = vis.length;
    const issueOf = (m) => { const v = matIssue[m.inv || "—"]?.n; return v === "" || v == null ? m.bars : Number(v); };
    const mkey = (m) => m.inv || "—";
    const mCols = [
      { k: "no", h: "NO.", tip: "ลำดับในตาราง", th: { className: "r", style: { width: 64 } }, sort: (m) => rows.indexOf(m), td: (m, i) => <td className="r rw-num">{i + 1}</td> },
      { k: "inv", h: "MATERIAL CODE", tip: "รหัสวัตถุดิบ (INV) — กดที่ช่องเพื่อเปลี่ยนวัสดุของทุกพาร์ทที่ใช้ตัวนี้", sort: (m) => m.inv, td: (m) => { const codes = m.parts.map((p) => p.code); const ovd = codes.filter((c) => (plan.matOv || {})[c]);
          return <td><MatEdit cur={m.inv} orig={m.origs.length ? m.origs.join(", ") : ""} note={m.note} list={invList} withLen len={m.origs.length ? m.stock : ""} label={m.inv || "noinv"}
            onSave={setMatOv ? (v) => setMatOv(codes, v) : null} onReset={resetMatOv && ovd.length ? () => resetMatOv(ovd) : null} />{!m.inv ? <div><span className="rl-cxq small">ไม่มี INV</span></div> : null}</td>; },
        foot: () => <td><b>รวม {nf(rows.length)} รายการ</b> <span className="rw-muted small">· พาร์ท CUTTING {nf(rows.reduce((a, m) => a + m.parts.length, 0))} เบอร์</span></td> },
      { k: "d", h: "MATERIAL DESCRIPTION", tip: "รายละเอียดของวัตถุดิบ", sort: (m) => m.d, td: (m) => <td className="rl-desc"><span>{m.d}</span></td> },
      { k: "stock", h: "STOCK LENGTH (mm.)", tip: "ความยาวของเส้นวัตถุดิบเต็มเส้น (มม.) — แก้ได้", th: { className: "r" }, sort: (m) => m.stock, td: (m, i) => <td className="r rw-num">{E({ kind: "mat", inv: m.inv, stock: m.stock, codes: m.parts.map((p) => p.code) }, "mml", "m" + i, <><span title={m.src === "code" ? "ไม่มีใน BOM — อ่านความยาวจากรหัส INV" : undefined}>{nf(m.stock)}</span>{m.src === "default" ? <div><Pill tone="warn" title="ไม่รู้ความยาวเส้น — คิดที่ 6,000">ไม่ทราบ</Pill></div> : null}</>)}</td> },
      { k: "uses", h: "ใช้กับ", tip: "พาร์ทที่ตัดจากวัตถุดิบนี้: กี่เบอร์ กี่ชิ้น — กดเพื่อดูรายการ", sort: (m) => m.pcs, td: (m) => { const open = openMat === mkey(m); return <td><button type="button" className="rt-uses" onClick={() => setOpenMat(open ? null : mkey(m))} aria-expanded={open}>{nf(m.parts.length)} เบอร์ · {nf(m.pcs)} ชิ้น {open ? "▴" : "▾"}</button>
          {m.over ? <div><Pill tone="bad">ยาวกว่าเส้น {nf(m.over)} ชิ้น</Pill></div> : null}{m.noLen ? <div><Pill tone="warn">ไม่มีความยาว {nf(m.noLen)} ชิ้น</Pill></div> : null}</td>; } },
      { k: "len", h: "ยาวรวม (ม.)", tip: "ความยาวรวมของทุกชิ้นที่ต้องตัดจากวัตถุดิบนี้ (เมตร)", th: { className: "r" }, sort: (m) => m.len, td: (m) => <td className="r rw-num">{nf(m.len / 1000, 1)}</td>, foot: () => <td className="r"><b>{nf(rows.reduce((a, m) => a + m.len, 0) / 1000, 1)}</b></td> },
      { k: "req", h: "REQUIRED QTY", th: { className: "r", title: `ผลรวมของ (ความยาวพาร์ท + รอยตัด ${KERF} มม.) × จำนวนชิ้น ÷ ความยาวเส้น — เป็นค่าทศนิยม (เส้นที่ต้องเบิกจริงดูช่อง ACTUAL ISSUE)` }, sort: (m) => m.req, td: (m) => <td className="r rw-num">{nf(m.req, 2)}</td>, foot: () => <td className="r"><b>{nf(rows.reduce((a, m) => a + m.req, 0), 2)}</b></td> },
      { k: "issue", h: "ACTUAL ISSUE", th: { className: "r", title: `ค่าเริ่ม = จัดชิ้นลงเส้นจริง (ยาวก่อน · รอยตัด ${KERF} มม.) · แก้เป็นยอดเบิกจริงได้` }, sort: (m) => issueOf(m), td: (m) => { const key = mkey(m); const mi = matIssue[key] || {}; return <td className="r">{onPlanChange ? <input className="input rw-cell rt-issue" type="number" min="0" step="1" value={mi.n ?? ""} placeholder={String(m.bars)} onChange={(e) => setIssue(key, { n: e.target.value })} aria-label={`เบิกจริง ${key}`} /> : <b>{nf(issueOf(m))}</b>}
          {mi.n !== undefined && mi.n !== "" && Number(mi.n) !== m.bars ? <div className="rw-muted small">คำนวณ {nf(m.bars)}</div> : null}</td>; },
        foot: () => <td className="r"><b>{nf(rows.reduce((a, m) => a + issueOf(m), 0))}</b> <small className="rw-muted">เส้น</small></td> },
      { k: "rem", h: "REMARK", tip: "หมายเหตุของการเบิกวัตถุดิบนี้ (พิมพ์เองได้)", sort: (m) => (matIssue[mkey(m)] || {}).r || "", td: (m) => { const key = mkey(m); const mi = matIssue[key] || {}; return <td>{onPlanChange ? <input className="input rw-cell rt-remark" value={mi.r || ""} placeholder="หมายเหตุ" onChange={(e) => setIssue(key, { r: e.target.value })} aria-label={`หมายเหตุ ${key}`} /> : mi.r || ""}</td>; } },
    ];
    table = (
      <XTable id="rel-mat" className="data-table rw-table rt-table" cols={mCols} rows={rows} limit={limit} rowKey={mkey} trProps={(m) => ({ className: openMat === mkey(m) ? "rl-sel" : "" })}
        after={(m, i, n) => (openMat === mkey(m) ? <tr className="rt-uses-row"><td /><td colSpan={n - 1}>
          <div className="rt-uses-list">{m.parts.map((p) => <span key={p.code} className="rt-use"><b className="rw-mono">{p.code}</b> × {nf(p.qty)} <small>ยาว {nlen(p.l) || "?"}</small></span>)}</div>
          <div className="rw-muted small">จัดลงเส้น {nf(m.stock)} มม. ได้ {nf(m.bars)} เส้น · เศษรวม {nf(m.waste / 1000, 1)} ม. · เศษ ≥ 500 มม. {nf(m.off)} ชิ้น (เก็บใช้ต่อได้)</div>
        </td></tr> : null)} />);
  } else if (grp === "mat" && cur === "SHEET") {
    // ★ 2026-11-30 วัตถุดิบงานพับ (แผ่น) — แผ่นคลี่ (DEVELOP SIZE) จัดลงแผ่นวัตถุดิบ (หมุนได้ · เว้นรอยตัด) · ขนาดแผ่น: หน้า บันทึก Material > รหัส INV
    const rows = sheetMats.filter((m) => has(Q, m.inv, m.d, ...m.parts.map((p) => p.code)));
    total = rows.length; const vis = rows.slice(0, limit); shown = vis.length;
    const skey = (m) => m.inv || "—";
    const sCols = [
      { k: "no", h: "NO.", tip: "ลำดับในตาราง", th: { className: "r", style: { width: 64 } }, sort: (m) => rows.indexOf(m), td: (m, i) => <td className="r rw-num">{i + 1}</td> },
      { k: "inv", h: "MATERIAL CODE", tip: "รหัสวัตถุดิบแผ่น (INV) จากแบบ — เปลี่ยนวัสดุทีละเบอร์ได้ที่ Total Part", sort: (m) => m.inv, td: (m) => <td className="rw-mono"><b>{m.inv || "—"}</b>{m.origs.length ? <div className="rw-muted small">เดิม {m.origs.join(", ")}</div> : null}{!m.inv ? <div><span className="rl-cxq small">ไม่มี INV</span></div> : null}</td>,
        foot: () => <td><b>รวม {nf(rows.length)} รายการ</b> <span className="rw-muted small">· พาร์ท {nf(rows.reduce((a, m) => a + m.parts.length, 0))} เบอร์</span></td> },
      { k: "d", h: "MATERIAL DESCRIPTION", tip: "รายละเอียดของพาร์ทที่ใช้แผ่นนี้มากที่สุด", sort: (m) => m.d, td: (m) => <td className="rl-desc"><span>{m.d}</span></td> },
      { k: "size", h: "SHEET SIZE (mm.)", tip: "ขนาดแผ่นวัตถุดิบ กว้าง × ยาว — แก้ได้ที่หน้า บันทึก Material (ช่อง กว้าง/แผ่น + ความยาว) · ไม่กรอก = อ่านจากรหัส INV (DA122350 = 1220 × 3500)", th: { className: "r" }, sort: (m) => (m.w ? m.w * m.l : -1),
        td: (m) => <td className="r rw-num">{m.w ? <><span>{nf(m.w)} × {nf(m.l)}</span><div className="rw-muted small">{m.src === "material" ? "จากหน้า บันทึก Material" : "อ่านจากรหัส INV"}</div></> : <Pill tone="warn" title="รหัส INV ไม่บอกขนาดแผ่น — กรอก กว้าง/แผ่น + ความยาว ที่หน้า บันทึก Material">ไม่ทราบขนาดแผ่น</Pill>}</td> },
      { k: "uses", h: "ใช้กับ", tip: "พาร์ทที่ตัดจากแผ่นนี้: กี่เบอร์ กี่ชิ้น — กดเพื่อดูรายการ", sort: (m) => m.pcs, td: (m) => { const open = openSheet === skey(m); return <td><button type="button" className="rt-uses" onClick={() => setOpenSheet(open ? null : skey(m))} aria-expanded={open}>{nf(m.parts.length)} เบอร์ · {nf(m.pcs)} ชิ้น {open ? "▴" : "▾"}</button>
          {m.over ? <div><Pill tone="bad" title={`แผ่นคลี่ใหญ่กว่าแผ่นวัตถุดิบ: ${m.overCodes.join(", ")}`}>ใหญ่กว่าแผ่น {nf(m.over)} ชิ้น</Pill></div> : null}</td>; } },
      { k: "area", h: "พื้นที่รวม (ตร.ม.)", tip: "พื้นที่แผ่นคลี่ของทุกชิ้นรวมกัน (ตารางเมตร)", th: { className: "r" }, sort: (m) => m.area, td: (m) => <td className="r rw-num">{nf(m.area, 2)}</td>, foot: () => <td className="r"><b>{nf(rows.reduce((a, m) => a + m.area, 0), 2)}</b></td> },
      { k: "min", h: "ขั้นต่ำตามพื้นที่", th: { className: "r", title: "พื้นที่รวม ÷ พื้นที่ 1 แผ่น (ปัดขึ้น) — จำนวนแผ่นน้อยที่สุดถ้าไม่มีเศษเลย ใช้เทียบกับช่อง SHEETS" }, sort: (m) => m.minByArea ?? -1, td: (m) => <td className="r rw-num">{m.minByArea != null ? nf(m.minByArea) : ""}</td> },
      { k: "sheets", h: "SHEETS", th: { className: "r", title: `จัดแผ่นคลี่ลงแผ่นจริง (ชิ้นใหญ่ก่อน · หมุนได้ · เว้นรอยตัด ${KERF} มม.) = จำนวนแผ่นที่ต้องเบิก · % = พื้นที่ที่ใช้ได้จริง` }, sort: (m) => m.sheets ?? -1,
        td: (m) => <td className="r">{m.sheets != null ? <><b>{nf(m.sheets)}</b><div className="rw-muted small">{`ใช้พื้นที่ ${nf(m.util, 1)}%`}</div></> : <span className="rw-muted">—</span>}</td>,
        foot: () => <td className="r"><b>{nf(rows.reduce((a, m) => a + (m.sheets || 0), 0))}</b> <small className="rw-muted">แผ่นวัตถุดิบ</small></td> },
    ];
    table = (
      <XTable id="rel-sheet" className="data-table rw-table rt-table" cols={sCols} rows={rows} limit={limit} rowKey={skey} trProps={(m) => ({ className: openSheet === skey(m) ? "rl-sel" : "" })}
        after={(m, i, n) => (openSheet === skey(m) ? <tr className="rt-uses-row"><td /><td colSpan={n - 1}>
          <div className="rt-uses-list">{m.parts.map((p) => <span key={p.code} className="rt-use"><b className="rw-mono">{p.code}</b> × {nf(p.qty)} <small>{nlen(p.bw)} × {nlen(p.bh)}</small></span>)}</div>
          <div className="rw-muted small">{m.w ? `จัดลงแผ่น ${nf(m.w)} × ${nf(m.l)} มม. ได้ ${nf(m.sheets)} แผ่น · ใช้พื้นที่ ${nf(m.util, 1)}% · ขั้นต่ำตามพื้นที่ ${nf(m.minByArea)} แผ่น` : "ไม่ทราบขนาดแผ่น — กรอก กว้าง/แผ่น + ความยาว ที่หน้า บันทึก Material"}{m.over ? ` · ใหญ่กว่าแผ่น (ไม่นับ): ${m.overCodes.join(", ")}` : ""}</div>
        </td></tr> : null)} />);
  } else if (grp === "mat" && cur === "GLASS") {
    const rows = glass.filter((g) => has(Q, g.code, g.d)); total = rows.length; const vis = rows.slice(0, limit); shown = vis.length;
    table = (
      <XTable id="rel-glass" className="data-table rw-table rt-table" rows={rows} limit={limit} rowKey={(g) => g.code} cols={[
        { k: "no", h: "NO.", tip: "ลำดับในตาราง", th: { className: "r", style: { width: 64 } }, sort: (g) => rows.indexOf(g), td: (g, i) => <td className="r rw-num">{i + 1}</td> },
        { k: "code", h: "MATERIAL CODE", tip: "รหัสกระจก / แผ่น — กดเพื่อเปลี่ยนเป็นเบอร์อื่น", sort: (g) => g.code, td: (g) => <td>{swapCell(g, glass.map((x) => x.code))}</td>, foot: () => <td><b>รวม {nf(rows.length)} เบอร์</b></td> },
        { k: "d", h: "MATERIAL DESCRIPTION", tip: "รายละเอียด", sort: (g) => g.d, td: (g, i) => <td className="rl-desc">{E({ ...g, kind: "part" }, "d", "g" + i, <span>{g.d}</span>)}</td> },
        { k: "l", h: "LENGTH (mm.)", tip: "ความยาว / ความกว้างของแผ่น (มม.)", th: { className: "r" }, sort: (g) => g.l ?? -1, td: (g, i) => <td className="r rw-num">{E({ ...g, kind: "part" }, "l", "g" + i, nlen(g.l))}</td> },
        { k: "h", h: "HEIGHT (mm.)", tip: "ความสูงของแผ่น (มม.)", th: { className: "r" }, sort: (g) => g.h ?? -1, td: (g, i) => <td className="r rw-num">{E({ ...g, kind: "part" }, "h", "g" + i, nlen(g.h))}</td> },
        { k: "qty", h: "REQUIRED QTY", tip: "จำนวนที่ต้องใช้ทั้งใบ", th: { className: "r" }, sort: (g) => g.qty, td: (g) => <td className="r"><b>{nf(g.qty)}</b></td>, foot: () => <td className="r"><b>{nf(rows.reduce((a, g) => a + g.qty, 0))}</b> <small className="rw-muted">แผ่น</small></td> },
      ]} />);
  } else if (grp === "mat" && cur === "FIXING") {
    const rows = hw.filter((h) => has(Q, h.code, h.d)); total = rows.length; const vis = rows.slice(0, limit); shown = vis.length;
    table = (
      <XTable id="rel-fix" className="data-table rw-table rt-table" rows={rows} limit={limit} rowKey={(h) => h.code} cols={[
        { k: "no", h: "NO.", tip: "ลำดับในตาราง", th: { className: "r", style: { width: 64 } }, sort: (h) => rows.indexOf(h), td: (h, i) => <td className="r rw-num">{i + 1}</td> },
        { k: "code", h: "MATERIAL CODE", tip: "รหัสสกรู / ยาง / อุปกรณ์ (ไม่มี QR — ออกเป็นใบเบิก) · กดเพื่อเปลี่ยนเป็นเบอร์อื่น", sort: (h) => h.code, td: (h) => <td>{swapCell(h, hw.map((x) => x.code))}{isStar(h.code) ? <> <Pill tone="warn">*</Pill></> : null}</td>, foot: () => <td><b>รวม {nf(rows.length)} รายการ</b></td> },
        { k: "d", h: "MATERIAL DESCRIPTION", tip: "รายละเอียด", sort: (h) => h.d, td: (h, i) => <td className="rl-desc">{E({ ...h, kind: "hw" }, "d", "h" + i, <span>{h.d}</span>)}</td> },
        { k: "qty", h: "REQUIRED QTY", tip: "จำนวนที่ต้องใช้ทั้งใบ", th: { className: "r" }, sort: (h) => hwQty(h), td: (h) => <td className="r"><b>{h.u === "m." ? nlen(Math.round(hwQty(h) * 100) / 100) : nf(hwQty(h))}</b></td> },
        { k: "u", h: "UNIT", tip: "หน่วย (pcs. / m.)", sort: (h) => h.u || "pcs.", td: (h, i) => <td className="rw-muted small">{E({ ...h, kind: "hw", uom: h.u || "pcs." }, "um", "h" + i, h.u || "pcs.")}</td> },
      ]} />);
  } else if (grp === "mat") {
    const rows = other.filter((o) => has(Q, o.code, o.d, o.cat)); total = rows.length; const vis = rows.slice(0, limit); shown = vis.length;
    table = (
      <XTable id="rel-other" className="data-table rw-table rt-table" rows={rows} limit={limit} rowKey={(o) => o.code} cols={[
        { k: "no", h: "NO.", tip: "ลำดับในตาราง", th: { className: "r", style: { width: 64 } }, sort: (o) => rows.indexOf(o), td: (o, i) => <td className="r rw-num">{i + 1}</td> },
        { k: "code", h: "CODE", tip: "รหัสของรายการ — กดเพื่อเปลี่ยนเป็นเบอร์อื่น", sort: (o) => o.code, td: (o) => <td>{swapCell(o, other.map((x) => x.code))}</td> },
        { k: "d", h: "DESCRIPTION", tip: "รายละเอียด", sort: (o) => o.d, td: (o, i) => <td className="rl-desc">{E({ ...o, kind: "part" }, "d", "o" + i, <span>{o.d}</span>)}</td> },
        { k: "cat", h: "CATEGORY", tip: "หมวดของรายการ", sort: (o) => o.cat, td: (o) => <td><Pill tone="muted">{o.cat}</Pill></td> },
        { k: "qty", h: "QTY", tip: "จำนวนที่ต้องใช้ทั้งใบ", th: { className: "r" }, sort: (o) => o.qty, td: (o) => <td className="r"><b>{nf(o.qty)}</b></td> },
      ]} />);
  } else if (pmx) {
    // แบบแผง × ชั้น (เหมือนชีตสรุปใน Excel: Panel | L13 | L14 | … | TOTAL)
    const cols = floors.map((x) => x.f); const m = new Map();
    for (const u of liveUnits) { const k = String(u.unit || "").trim(); if (!k || !has(Q, k)) continue; const e = m.get(k) || m.set(k, new Map()).get(k); const f = floorKey(u); e.set(f, (e.get(f) || 0) + 1); }
    const rows = [...m.entries()].sort((a, b) => ncmp(a[0], b[0])); total = rows.length; shown = rows.length;
    const colSum = (f) => rows.reduce((a, [, e]) => a + (e.get(f) || 0), 0);
    table = (
      <XTable id="rel-floormx" className="data-table rw-table rt-table rt-floormx" rows={rows} rowKey={([k]) => k} cols={[
        { k: "no", h: "NO.", tip: "ลำดับในตาราง", th: { className: "r", style: { width: 64 } }, sort: (x) => rows.indexOf(x), td: (x, i) => <td className="r rw-num">{i + 1}</td> },
        { k: "panel", h: "PANEL", tip: "แบบแผง — ตัวเลขแต่ละคอลัมน์ = จำนวนแผงของแบบนี้ในชั้นนั้น", sort: ([k]) => k, td: ([k]) => <td className="rw-mono"><b>{k}</b></td>, foot: () => <td><b>รวม {nf(rows.length)} แบบ</b></td> },
        ...cols.map((f) => ({ k: "f:" + (f || "-"), h: f || "ไม่ระบุชั้น", th: { className: "r" }, sort: ([, e]) => e.get(f) || 0, td: ([, e]) => <td className="r rw-num">{e.get(f) ? nf(e.get(f)) : ""}</td>, foot: () => <td className="r"><b>{nf(colSum(f))}</b></td> })),
        { k: "tot", h: "TOTAL", tip: "จำนวนแผงของแบบนี้รวมทุกชั้น", th: { className: "r" }, sort: ([, e]) => [...e.values()].reduce((a, b) => a + b, 0), td: ([, e]) => <td className="r"><b>{nf([...e.values()].reduce((a, b) => a + b, 0))}</b></td>, foot: () => <td className="r"><b>{nf(cols.reduce((a, f) => a + colSum(f), 0))}</b></td> },
      ]} />);
  } else {
    const rows = units.filter((u) => floor == null || floorKey(u) === floor).filter((u) => has(Q, u.addr, u.unit, u.floor)); total = rows.length; const vis = rows.slice(0, limit); shown = vis.length;
    const U = (u) => { const a = addrKey(u.addr); return { kind: "unit", addr: u.addr, unit: u.unit, cx: !!need.cancelledAddr[a], released: !!rel.addrLot.get(a) }; };
    table = (
      <XTable id="rel-panel" lock={1} className="data-table rw-table rt-table" rows={rows} limit={limit} rowKey={(u, i) => addrKey(u.addr) + i}
        trProps={(u) => { const a = addrKey(u.addr); return { className: need.cancelledAddr[a] ? "rl-cancelrow" : pickA.has(a) ? "rl-sel" : rel.addrLot.get(a) ? "rt-full" : "" }; }}
        cols={[
          { k: "chk", h: <Chk keys={vis.map((u) => addrKey(u.addr)).filter((a) => !rel.addrLot.has(a) && !need.cancelledAddr[a])} set={pickA} tog={tA} label="เลือกทั้งหน้า" />, th: { style: { width: 34 } }, td: (u) => { const a = addrKey(u.addr); return <td><input type="checkbox" checked={pickA.has(a)} disabled={!!rel.addrLot.get(a) || !!need.cancelledAddr[a]} onChange={(e) => tA([a], e.target.checked)} aria-label={`เลือก ${a}`} /></td>; } },
          { k: "no", h: "NO.", tip: "ลำดับในตาราง", th: { className: "r", style: { width: 64 } }, sort: (u) => rows.indexOf(u), td: (u, i) => <td className="r rw-num">{i + 1}</td> },
          { k: "addr", h: "ADDRESS", tip: "ที่อยู่ของแผง (ตำแหน่งติดตั้ง) — 1 ที่อยู่ = 1 แผง = 1 QR", sort: (u) => u.addr, td: (u, i) => { const a = addrKey(u.addr); const cx = need.cancelledAddr[a]; return <td className="rw-mono">{E(U(u), "ua", "a" + i, <b className={cx ? "rl-cx" : ""}>{a}</b>)}{cx ? <> <Pill tone="bad">ยกเลิก {cx}</Pill></> : null}</td>; } },
          { k: "unit", h: "UNIT", tip: "แบบแผงที่ใช้กับที่อยู่นี้", sort: (u) => u.unit, td: (u, i) => <td className="rw-mono">{E(U(u), "uu", "a" + i, u.unit)}</td> },
          { k: "floor", h: "ชั้น", tip: "ชั้นของแผง (ใช้จัดกลุ่ม / สรุปตามชั้น) — พิมพ์แก้ได้", th: { style: { width: 110 } }, sort: (u) => floorKey(u), td: (u) => { const a = addrKey(u.addr); return <td>{onPlanChange ? <input key={a + "|" + floorKey(u)} className="input rw-cell rw-mono rt-floorin" defaultValue={floorKey(u)} placeholder="—" aria-label={`ชั้นของ ${a}`}
              onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); }} onBlur={(e) => { const v = e.target.value.trim().toUpperCase(); if (v !== floorKey(u)) setFloor([a], v); }} /> : <span className="rw-mono">{floorKey(u) || <span className="rw-muted">—</span>}</span>}</td>; } },
          { k: "bom", h: "BOM", tip: "✓ = แบบแผงนี้มี BOM ในใบแล้ว (กดเพื่อดูแบบแผง) · \"ไม่มี BOM\" = ยังไม่ได้อัพแบบแผง", sort: (u) => (findKey(plan.bom.panels, u.unit) ? 1 : 0), td: (u) => <td>{findKey(plan.bom.panels, u.unit) ? <button type="button" className="rt-bombtn" title={`ดูแบบแผง ${u.unit} — กดเพื่อเปิด PDF ในแท็บใหม่`} aria-label={`ดูแบบแผง ${u.unit}`} onClick={(e) => { e.stopPropagation(); openDrawingOf(plan.projectId, u.unit, plan); }}><Pill tone="ok">✓ ดูแบบ</Pill></button> : <Pill tone="warn">ไม่มี BOM</Pill>}</td> },
          { k: "st", h: "สถานะ", tip: "ปล่อยแล้วในล็อตไหน / ยังไม่ปล่อย / ยกเลิก", sort: (u) => { const a = addrKey(u.addr); return rel.addrLot.get(a) || (need.cancelledAddr[a] ? "~ยกเลิก" : "~~ยังไม่ปล่อย"); }, td: (u) => { const a = addrKey(u.addr); const lot = rel.addrLot.get(a); const cx = need.cancelledAddr[a]; return <td>{lot ? <LotTag no={lot} /> : cx ? <span className="rl-cxq small">ยกเลิกแล้ว</span> : markCodes.has(NC(u.unit)) ? <span className="rw-muted small" title="แบบ MARKING — ไม่ต้องปล่อยแผง (ไม่นับในยอดเหลือ)">MARKING · ไม่ต้องปล่อย</span> : <span className="rw-muted small">ยังไม่ปล่อย</span>}</td>; } },
          { k: "mk", h: "MARKING", tip: "ติ๊ก = แบบแผงนี้เป็น MARKING ไม่ต้องปล่อยแผง (ไม่นับในยอดเหลือ) · ติ๊กแถวเดียว = ทุกที่อยู่ของแบบเดียวกัน · ซับ / พาร์ทในแบบยังปล่อยตามปกติ", th: { style: { width: 84 } }, sort: (u) => (markCodes.has(NC(u.unit)) ? 1 : 0), td: (u) => { const on = markCodes.has(NC(u.unit)); return <td style={{ textAlign: "center" }}><input type="checkbox" checked={on} disabled={!onPlanChange || !u.unit} onChange={(e) => setMarking(u.unit, e.target.checked)} aria-label={`MARKING ${u.unit}`} title={on ? `${u.unit} เป็น MARKING — กดเพื่อเอาออก (กลับไปนับเป็นแผงที่ต้องปล่อย)` : `ตั้ง ${u.unit} เป็น MARKING (ไม่ต้องปล่อยแผง)`} /></td>; } },
        ]} />);
    foot = onPlanChange && rows.length ? (
      <form className="rt-floorset" onSubmit={(e) => { e.preventDefault(); const inp = e.target.elements.fl; setFloor(rows.map((u) => addrKey(u.addr)), inp.value); inp.value = ""; }}>
        <label>ตั้งชั้นให้ทั้ง {nf(rows.length)} แถวที่แสดง <input name="fl" className="input rw-cell rw-mono" placeholder="เช่น L13" style={{ width: 96 }} /></label>
        <button type="submit" className="btn btn-ghost btn-sm">ตั้งชั้น</button>
        <span className="rw-muted small">ค้นหาที่อยู่ให้เหลือเฉพาะชั้นนั้นก่อน (เช่นพิมพ์ 13-) แล้วกดตั้งทีเดียว · เว้นว่าง = ล้างชั้น</span>
      </form>) : null;
  }

  const T = TOTALS.find((t) => t.k === grp) || { label: grp === "bom" ? "BOM" : "ASSEMBLY (แผง)", sheets: [] };
  const curSheet = grp === "panel" ? sheetOf("panel") : cur === "ALL" ? null : sheetOf(cur);
  const headBtn = (g) => {
    const on = grp === g.k;
    return (
      <button key={g.k} type="button" role="tab" aria-selected={on} className={`rt-head ${g.k} ${on ? "on" : ""}`} onClick={() => pick(g.k)}>
        <span className="rt-head-t">{g.label}</span>
        <small className="rt-head-th">{g.th}</small>
        {g.k === "mat" ? (
          <span className="rt-head-mat"><b>{nf(head.mat.MAT)}</b><small> รายการวัตถุดิบ · {nf(mats.reduce((x, m) => x + m.bars, 0))} เส้น (ประมาณ)</small></span>
        ) : (
          <>
            <span className="rt-head-n" title={`ทั้งหมด ${nf(head[g.k].tot)} เบอร์ · ปล่อยครบแล้ว ${nf(head[g.k].done)}`}><b>{nf(head[g.k].tot)}</b><small> เบอร์ · ปล่อยครบ {nf(head[g.k].done)}</small></span>
            <span className="rl-bar"><i style={{ width: `${pct(head[g.k].done, head[g.k].tot)}%` }} /></span>
          </>
        )}
      </button>);
  };

  // ★ 2026-11-11 ปุ่ม "ขึ้นบนสุด" ของตาราง (เลื่อนกล่องตารางในแท็บที่เปิดอยู่กลับไปแถวแรก)
  const rootRef = useRef(null);
  const toTop = () => { const r = rootRef.current; if (!r) return; r.querySelectorAll(".rt-tw, .bm-tree").forEach((el) => el.scrollTo({ top: 0, behavior: "smooth" })); };
  // ★ 2026-11-11 ผู้ใช้: "ไม่แสดง จนกว่าจะมีช่องว่างข้างบน" → ปุ่มขึ้นเฉพาะตอนเลื่อนตารางลงมาแล้ว
  const [scrolled, setScrolled] = useState(false);
  const checkTop = () => { const r = rootRef.current; if (!r) return; let y = 0; r.querySelectorAll(".rt-tw, .bm-tree").forEach((el) => { y = Math.max(y, el.scrollTop || 0); }); const on = y > 60; setScrolled((v) => (v === on ? v : on)); };
  useEffect(() => { checkTop(); });   // เปลี่ยนแท็บ / ข้อมูลเปลี่ยน = ตารางใหม่อยู่บนสุด → ซ่อนปุ่ม
  return (
    <div className="card rw-card rt" ref={rootRef} onScrollCapture={checkTop}>
      {scrolled ? <button type="button" className="rt-totop" onClick={toTop} title="ขึ้นบนสุดของตาราง" aria-label="ขึ้นบนสุดของตาราง">↑</button> : null}
      <div className="rw-sec-head"><div><h2>ของในใบ</h2><p>กดแท็บเพื่อสลับ · ติ๊กเบอร์ → ย้ายหมวด / ปล่อย</p></div></div>

      <div className="rt-heads" role="tablist" aria-label="Total">
        <button type="button" role="tab" aria-selected={grp === "bom"} className={`rt-head bom ${grp === "bom" ? "on" : ""}`} onClick={() => pick("bom")}>
          <span className="rt-head-t">BOM</span>
          <small className="rt-head-th">โครงแผง → ซับ → พาร์ท (ตามแบบ PDF)</small>
          <span className="rt-head-n"><b>{nf(bomTypes.length)}</b><small> แบบแผง · {nf(bomRows.length ? bomTypes.reduce((a, b) => a + b.n, 0) : liveUnits.length)} แผง</small></span>
        </button>
        {TOTALS.filter((g) => g.k !== "mat").map(headBtn)}
        <button type="button" role="tab" aria-selected={grp === "panel"} className={`rt-head panel ${grp === "panel" ? "on" : ""}`} onClick={() => pick("panel")}>
          <span className="rt-head-t">ASSEMBLY (แผง)</span>
          <small className="rt-head-th">ประกอบแผง · 1 QR ต่อที่อยู่</small>
          <span className="rt-head-n" title={`ทั้งหมด ${nf(head.panel.tot)} แผง · ปล่อยแล้ว ${nf(head.panel.done)}`}><b>{nf(head.panel.tot)}</b><small> แผง · ปล่อยแล้ว {nf(head.panel.done)}</small></span>
          <span className="rl-bar"><i style={{ width: `${pct(head.panel.done, head.panel.tot)}%` }} /></span>
        </button>
        {TOTALS.filter((g) => g.k === "mat").map(headBtn)}
      </div>

      {viewB ? null : (<>
      {grp === "part" && onPlanChange ? (
        <PartGroupBar mode={plan.partMode} groups={plan.partGroups} catOv={plan.catOv} bom={plan.bom} counts={catCount} filter={partGrp}
          onFilter={(g) => { setPartGrp(g); setLimit(PAGE); }}
          onChange={(patch) => onPlanChange({ ...plan, ...patch })} undoScope={"grp:" + (plan.id || "")} />) : null}

      {grp === "mat" ? (
        <div className="rt-mode" role="tablist" aria-label="หมวดย่อยวัสดุ">
          <span className="rt-mode-lab">หมวดย่อย:</span>
          {MAT_SHEETS.filter((m) => (m.k !== "OTHER" || head.mat.OTHER > 0) && (m.k !== "SHEET" || head.mat.SHEET > 0)).map((m) => (
            <button key={m.k} type="button" role="tab" aria-selected={cur === m.k} className={`rt-grp-chip tab ${cur === m.k ? "on" : ""}`} title={m.th}
              onClick={() => { setSub((x) => ({ ...x, mat: m.k })); setLimit(PAGE); setOpenMat(null); }}>
              {m.k === "MAT" || m.k === "SHEET" ? m.tab : m.label} <small>{nf(head.mat[m.k] || 0)}</small>
            </button>))}
        </div>) : null}
      {grp === "bom" ? <BomView plan={plan} need={need} ed={ed} /> : (
        <>
      <div className="rt-tools">
        <div className="rt-title">
          <b>{curSheet ? curSheet.label : grp === "bom" ? `BOM · ${bomSel === "__ALL__" ? "ทุกแบบแผง" : bomSel}` : T.label}</b>
          <span>{curSheet ? curSheet.th : grp === "bom" ? `แตกซับทุกชั้นเหมือนชีต BOM P-142 ใน Excel — ซับ 1st พื้นเทา · ซับ 2nd พื้นเขียว` : grp === "part" ? "" : "ซับทุกใบ — ซับที่อยู่หลายใบนับครั้งเดียว"}</span>
        </div>
        <input className="input rw-search" style={{ marginTop: 0 }} placeholder={grp === "bom" ? "ค้นหาเบอร์ / รายละเอียด" : grp === "panel" ? "ค้นหาที่อยู่ / Unit" : grp === "mat" ? "ค้นหารหัสวัตถุดิบ / เบอร์พาร์ท" : "ค้นหาเบอร์ / รายละเอียด"} value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} aria-label="ค้นหาในตาราง" />
        {grp === "part" ? <label className="rt-bulk">ใบงาน <select className="select" value={partDest} onChange={(e) => { setPartDest(e.target.value); setLimit(PAGE); }} aria-label="กรองตามใบงาน"><option value="ALL">ทั้งหมด</option>{PART_DESTS.map((d) => <option key={d} value={d}>{destLabel(d)}</option>)}</select></label> : null}
        {grp === "bom" ? <select className="select rt-bomsel" value={bomSel} onChange={(e) => { setSub((x) => ({ ...x, bom: e.target.value })); setLimit(PAGE); }} aria-label="เลือกแบบแผง"><option value="__ALL__">ทุกแบบแผง ({nf(bomTypes.length)})</option>{bomTypes.map((t) => <option key={t.unit} value={t.unit}>{t.unit} · {nf(t.n)} แผง{t.has ? "" : " · ไม่มี BOM"}</option>)}</select> : null}
        {grp === "sub" ? <label className="rw-check"><input type="checkbox" checked={kids} onChange={(e) => setKids(e.target.checked)} /> แสดงพาร์ทลูก (แบบ Excel)</label> : null}
        <span className="rw-muted small">แสดง {nf(shown)} จาก {nf(total)}</span>
      </div>
      {(grp === "part" || grp === "sub" || grp === "panel") && (hasFloors || grp === "panel") ? (
        <div className="rt-floors" role="tablist" aria-label="แยกตามชั้น">
          <span className="rt-mode-lab">ชั้น:</span>
          <button type="button" role="tab" aria-selected={floor == null && !pmx} className={`rt-floor ${floor == null && !(pmx && grp === "panel") ? "on" : ""}`} onClick={() => { setFloorSel(null); setPmx(false); setLimit(PAGE); }}>รวมทุกชั้น <small>{nf(liveUnits.length)}</small></button>
          {floors.map((x) => <button key={x.f || "-"} type="button" role="tab" aria-selected={floor === x.f} className={`rt-floor ${floor === x.f && !(pmx && grp === "panel") ? "on" : ""} ${x.f ? "" : "none"}`} onClick={() => { setFloorSel(x.f); setPmx(false); setLimit(PAGE); }}>{x.f || "ยังไม่ระบุชั้น"} <small>{nf(x.n)}</small></button>)}
          {grp === "panel" && hasFloors ? <button type="button" role="tab" aria-selected={pmx} className={`rt-floor mx ${pmx ? "on" : ""}`} onClick={() => setPmx(true)}>แบบแผง × ชั้น</button> : null}
          {fq && grp !== "panel" ? <span className="rw-muted small">จำนวน = ที่ใช้ในชั้นนี้ / ทั้งใบ · ปล่อยแล้ว-เหลือ นับทั้งใบ</span> : null}
          {grp === "panel" && !hasFloors ? <span className="rw-muted small">ยังไม่มีชั้น — พิมพ์ในช่อง "ชั้น" ของแต่ละแถว หรือใช้ "ตั้งชั้น" ใต้ตาราง</span> : null}
        </div>) : null}
      {grp === "mat" && cur === "SHEET" ? <div className="rt-note">{`คำนวณจาก DEVELOP SIZE (แผ่นคลี่) ของพาร์ทในแบบ · จัดชิ้นลงแผ่นจริง (ชิ้นใหญ่ก่อน · หมุนได้ · เว้นรอยตัด ${KERF} มม.) · ขนาดแผ่น: หน้า บันทึก Material (ช่อง กว้าง/แผ่น + ความยาว) ถ้าไม่กรอก = อ่านจากรหัส INV เช่น DA122350 = 1220 × 3500 · พาร์ทที่ไม่มี DEVELOP SIZE ในแบบ (ค่ามาจากตาราง BOM ของแบบซับ / แผง) ไม่อยู่ในตารางนี้ — อัพแบบ PDF ของพาร์ทนั้นก่อน`}</div> : null}
      {grp === "mat" && cur !== "MAT" && cur !== "SHEET" ? <div className="rt-note"><b>✎ ที่เบอร์ = ใช้เบอร์อื่นแทน</b> (ของตามแบบไม่มี / หมด) · ใบเบิกของทุกล็อตใช้เบอร์ใหม่ + หมายเหตุ "ใช้แทน …" · ↺ = กลับไปตามแบบ</div> : null}
      {grp === "mat" && cur === "MAT" ? <div className="rt-note">คำนวณจากความยาวพาร์ท MACHINING PART ตามรหัส INV ในแบบ · รอยตัด {KERF} มม. · ช่อง ACTUAL ISSUE ใส่ยอดเบิกจริงได้ (เช่นใช้เส้นยาวอื่น / ใช้เศษ) — บันทึกไว้กับ Release นี้ · <b>กดที่ช่องรหัส = เปลี่ยนวัสดุ</b> (ของตามแบบไม่มี / หมด → ใช้ INV อื่น ทุกพาร์ทในแถว · เปลี่ยนทีละเบอร์ได้ที่ Total Part)</div> : null}
      <div className="table-wrap rw-tw rt-tw" onClickCapture={(e) => {
        // ★ 2026-11-12 คลิกที่ไหนในช่องที่แก้ได้ = เปิดแก้ช่องนั้น (ก่อนที่แถวจะเปิดความคืบหน้า)
        if (e.target.closest("button, [role=button], input, a, select, label, textarea, .rt-usedpop")) return; const td = e.target.closest("td"); const btn = td && (td.querySelector(".bm-qbtn") || td.querySelector(".rt-matbtn")); if (btn) { e.stopPropagation(); btn.click(); } }}>
        {total ? table : <div className="rw-muted small rt-empty">{q ? "ไม่พบรายการที่ค้นหา" : "ไม่มีในใบนี้"}</div>}
      </div>
      {grp === "panel" && !pmx ? foot : null}
      {ed.canEdit && !ed.count && grp !== "bom" ? <div className="rt-note">คลิกช่องในตารางเพื่อแก้ (เบอร์ · รายละเอียด · ยาว · จำนวน{grp === "panel" ? " · ที่อยู่ · แบบแผง (ที่ยังไม่ปล่อย)" : grp === "mat" ? " · ความยาวเส้น" : ""}) · Enter = ตกลง · Esc = ยกเลิก · ที่แก้รวมที่แถบล่าง → บันทึกเป็น M หรือไม่นับ M · Ctrl+Z ย้อนได้</div> : null}
      {nPick ? (
        <div className="rt-pickbar" role="region" aria-label="รายการที่เลือกปล่อย">
          <span><b>เลือก {nf(nPick)} รายการ</b> <small>{[pickQr.length && `พาร์ท ${nf(pickQr.length)}`, pickHw.length && `อุปกรณ์ ${nf(pickHw.length)} (ใบเบิก)`, pickS.size && `ซับ ${nf(pickS.size)}`, pickA.size && `แผง ${nf(pickA.size)}`].filter(Boolean).join(" · ")} · ปล่อยยอดที่เหลือทั้งหมดของแต่ละเบอร์ · แผง/ซับดึงลูกมาด้วย</small></span>
          {(pickQr.length || pickHw.length) && onPlanChange ? <label className="rt-bulk">ย้ายไปหมวด <select className="select" value="" onChange={(e) => { if (e.target.value) { setCats([...pickQr, ...pickHw], e.target.value); clearPick(); } }} aria-label="ย้ายพาร์ทที่เลือกไปหมวด"><option value="">เลือกหมวด…</option>{[...new Set([...partGroupsOf(plan), ...(plan.partMode === "setting" ? [] : PART_CATS)])].filter((k) => k !== "SUB-ASSEMBLY PART").map((k) => <option key={k} value={k}>{k}</option>)}</select></label> : null}
          {pickQr.length && onPlanChange ? <label className="rt-bulk">พาร์ทที่เลือก → ส่งไปใบ <select className="select" value="" onChange={(e) => { if (e.target.value) setDests(pickQr.filter((c) => !doneOf(c)), e.target.value); }} aria-label="ส่งพาร์ทที่เลือกไปใบ"><option value="">เลือกใบ…</option>{PART_DESTS.map((d) => <option key={d} value={d}>{destLabel(d)}</option>)}</select></label> : null}
          {pickS.size && onPlanChange ? <label className="rt-bulk">ซับที่เลือก → <select className="select" value="" onChange={(e) => { const [m, k] = e.target.value.split("|"); if (k) setProcs([...pickS], (c) => (m === "add" ? [...c, k] : [k])); }} aria-label="ตั้งงานซับที่เลือก"><option value="">ตั้งงาน…</option>{PROCS.map((k) => <option key={"a" + k} value={`add|${k}`}>เพิ่มงาน {SUB_SHORT[k]}</option>)}{PROCS.map((k) => <option key={"o" + k} value={`set|${k}`}>เหลืองาน {SUB_SHORT[k]} อย่างเดียว</option>)}</select></label> : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearPick}>ล้าง</button>
          <button type="button" className="btn btn-accent" onClick={() => onRelease && onRelease({ parts: pickQr, hw: pickHw, subs: [...pickS], addrs: [...pickA] }, clearPick)}>ปล่อยที่เลือก →</button>
        </div>) : null}
      {total > shown ? <div className="rt-more"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setLimit((n) => n + PAGE)}>แสดงเพิ่ม ({nf(Math.min(PAGE, total - shown))})</button></div> : null}
        </>
      )}
      </>)}
      {ed.barEl}
      {menu.el}
    </div>
  );
}

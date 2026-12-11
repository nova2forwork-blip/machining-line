// ตัวอย่างใบปล่อย (PRODUCTION ORDER) ของล็อต — เห็นหน้ากระดาษก่อน แล้วโหลดได้ทั้ง Excel และ PDF (พิมพ์ → บันทึกเป็น PDF)
import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../icons.jsx";
import { buildLotModel, lotSheetsHtml, downloadLotSheets, mergeSheetEdit, parseIssueDate, withIssueDates, modFullOf, lotLastMod } from "./lotSheetExport.js";
import { getLang } from "../i18n-dom.js";
import "./release-wizard.css";
import "./i18n-release.js";   // คำแปลอังกฤษของหน้า Release
import { listPlans, updatePlan } from "./releaseApi.js";
import { needOf, mToneClass } from "./releaseCore.js";

const SEL_KEY = "mls-lot-sheet-pick";   // ใบที่เลือกล่าสุด (key ของใบ) · null = ทุกใบ
const kindTone = (k) => (k === "sub" ? "sub" : k === "panel" ? "panel" : k === "mat" ? "mat" : "part");

// ★ 2026-12-01 ผู้ใช้: "ให้แก้เนื้อหาในนี้ได้ด้วย แล้วลิงก์ไปข้างนอกได้ด้วย" · "พวกในนี้ก็แก้ได้ด้วย"
//   ช่องสีเหลืองในหน้ากระดาษ (ใบปะหน้า: Instruction No. · หน้า · ชื่อโครงการ · หมายเหตุใต้ Rel No. · Approved by / ตาราง: สั่งตัดเพิ่ม · REV. · REMARK · ADDRESS)
//   พิมพ์แก้ในหน้ากระดาษได้เลย → บันทึกลง plan.sheetEdit[ล็อต] ที่เดียวกับ "ใบปล่อยของล็อต" ในหน้าล็อต → หน้าล็อต / Excel / พิมพ์ ใช้ค่าเดียวกัน
//   เปิดหน้าตัวอย่าง = โหลดใบล่าสุดจากฐานข้อมูลก่อน (ที่แก้ในหน้าล็อตมาด้วย) · จำนวน / วัสดุ แก้ไม่ได้ที่นี่ (ผูกกับ QR — ใช้ Modify)
export default function LotSheetPreview({ args: args0, onClose, onSaved = null, onModify = null, modAllRos = null, onModAll = null }) {
  // ★ ใบล่าสุดจากฐานข้อมูล (ค่าที่แก้ในหน้าล็อต / ครั้งก่อน) — ไม่ได้ = ใช้ใบที่ส่งมา
  const [live, setLive] = useState(null);
  useEffect(() => {
    const p0 = args0.plan; if (!p0 || !p0.id) return undefined; let alive = true;
    listPlans(p0.projectId || null).then((r) => { const p = ((r && r.plans) || []).find((x) => x.id === p0.id); if (alive && p) setLive(p); }).catch(() => {});
    return () => { alive = false; };
  }, [args0.plan && args0.plan.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const basePlan = live ? { ...args0.plan, sheetEdit: live.sheetEdit || {}, lotIssue: live.lotIssue || args0.plan.lotIssue, matOv: live.matOv || args0.plan.matOv, _at: live._at } : args0.plan;
  const draft = useRef({}); const dateDraft = useRef({}); const [nChg, setNChg] = useState(0); const [saving, setSaving] = useState(""); const [okMsg, setOkMsg] = useState("");
  // ★ 2026-12-02 MATERIAL ที่แก้ในใบ = เปลี่ยนวัสดุของเบอร์ (plan.matOv — แบบเดียวกับช่อง MATERIAL หน้า Total) · ว่าง = กลับไปใช้วัสดุตามแบบ
  const matDraft = useRef({});   // { [เบอร์]: INV ใหม่ ("" = ใช้ตามแบบ) }
  const nMat = () => Object.keys(matDraft.current).length;
  const nDt = () => Object.keys(dateDraft.current).length;
  const matOvWith = (cur) => { const m = { ...(cur || {}) }; const who = (args0.userName || "").trim(); for (const [code, to] of Object.entries(matDraft.current)) { if (!to) delete m[code]; else m[code] = { to, r: `แก้ในใบปล่อย ${lotNo || ""}`.trim(), at: new Date().toISOString(), ...(who ? { by: who } : {}) }; } return m; };
  const planWith = (d) => ({ ...basePlan, ...(nMat() ? { matOv: matOvWith(basePlan.matOv) } : {}), sheetEdit: { ...(basePlan.sheetEdit || {}), [lotNo]: mergeSheetEdit(((basePlan.sheetEdit || {})[lotNo]) || {}, d) } });
  // ★ ภาษาใบพิมพ์ = ภาษาที่เลือกในแอปตอนเปิดตัวอย่าง
  // ★ 2026-12-02 วัสดุที่เปลี่ยนในใบ (matOv) → คิดยอดใหม่ (ใบงาน + ใบเบิกวัตถุดิบ) ไม่ต้องปิดเปิดหน้าตัวอย่าง
  // ★ 2026-12-10 ผู้ใช้: "หน้ารวมทุกเบอร์ที่ปล่อยไปแล้ว รวมตั้งแต่แรก ไว้ดูทั้งหมด" → สลับ ใบนี้ (ปล่อยครั้งแรก) / รวมทุกครั้งที่ปล่อยในล็อต
  // ★ 2026-12-11 ผู้ใช้: "จะปริ้น M 8 ไปปล่อย ใช้ยังไงยุ่งยากจัง" → ปุ่มเลือกใบในหน้านี้เลย: ปล่อยครั้งแรก · M ทุกตัวที่แก้ใบนี้ · รวมทุกครั้ง
  //   view = "first" | "all" | "M-008" · เปิดจากใบ M / ใบล่าสุดโดยตรง = ไม่มีปุ่มเลือก
  const realLot = !!(args0.lot && !args0.lot.mod && !args0.lot.orig && !args0.lot.latest && !args0.lot.all);
  const modViews = useMemo(() => {
    if (!realLot) return [];
    const out = []; for (const m of (basePlan.mods || [])) { if (!m || !m.ver || out.some((x) => x.ver === m.ver)) continue; let x = null; try { x = modFullOf(basePlan, m.ver); } catch { x = null; } if (x && x.lot && (x.lot.onlyKeys || []).length) out.push({ ver: m.ver, date: m.date || "", x }); }
    return out;
  }, [realLot, basePlan]);
  const lastM = useMemo(() => { if (!realLot) return ""; try { return lotLastMod(basePlan, args0.lot) || ""; } catch { return ""; } }, [realLot, basePlan, args0.lot]);
  const [view, setView] = useState(() => args0.view || "first");   // ป้าย M บนการ์ดล็อต = เปิดที่ใบ M นั้นเลย
  const mv = modViews.find((x) => x.ver === view);
  // M ที่ไม่มีใบงาน (ไม่ได้แก้ใบนี้) → กลับไปใบปล่อยครั้งแรก (ไม่ให้หัวบอก M แต่โชว์ใบครั้งแรก)
  useEffect(() => { if (view !== "first" && view !== "all" && !mv) setView("first"); }, [view, mv]);
  // ★ 2026-12-11 ผู้ใช้: "ให้ปริ้น M ทุก P ที่แก้ด้วย ในแต่ละ M" → ดู M ไหนอยู่ = ปุ่มพิมพ์ M นั้นของทุกใบหลัก (P) ที่ M นี้แก้ ในครั้งเดียว
  const allRos = useMemo(() => { if (!mv || !modAllRos) return []; try { return modAllRos(mv.ver) || []; } catch { return []; } }, [mv && mv.ver, modAllRos]);   // eslint-disable-line react-hooks/exhaustive-deps
  const args = useMemo(() => ({ ...args0, plan: basePlan, ...(view === "all" && args0.lot ? { lot: { ...args0.lot, all: true } } : {}), ...(mv ? { ...mv.x, plan: mv.x.plan || basePlan } : {}), ...(live && JSON.stringify(live.matOv || {}) !== JSON.stringify(args0.plan.matOv || {}) ? { need: needOf(basePlan) } : {}), lang: getLang() }), [args0, live, view, mv]);   // eslint-disable-line react-hooks/exhaustive-deps
  const frame = useRef(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  // ★ เลือกใบที่จะพิมพ์/โหลด (2026-10-26) — จำที่เลือกล่าสุดไว้ในเครื่อง (เช่น ฝ่ายตัดพิมพ์แค่ MACHINING)
  const lotNo = args.lot && args.lot.no;   // ช่องที่แก้ในใบ เก็บตามใบที่ดูอยู่ (ล็อต / "P-005 (M-008)")
  const full = useMemo(() => buildLotModel(args), [args]);
  const keys = full.all.map((x) => x.key);
  const [sel, setSel] = useState(() => {
    let saved = null; try { saved = JSON.parse(localStorage.getItem(SEL_KEY) || "null"); } catch { /* ignore */ }
    const s = Array.isArray(saved) ? keys.filter((k) => saved.includes(k)) : [];
    return s.length ? s : keys;
  });
  // เปลี่ยนใบ (ครั้งแรก / M / รวม) → ชุดใบงานเปลี่ยน = เลือกทุกใบของชุดใหม่
  const viewSeen = useRef(view);
  useEffect(() => { if (viewSeen.current !== view) { viewSeen.current = view; setSel(keys); } }, [view, keys.join("|")]);   // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (next) => { setSel(next); try { localStorage.setItem(SEL_KEY, JSON.stringify(next.length === keys.length ? null : next)); } catch { /* ignore */ } };
  // ตอนเลือก "ทั้งหมด" อยู่ → กดใบไหน = เอาเฉพาะใบนั้น · หลังจากนั้นกด = เพิ่ม/เอาออกทีละใบ (เหลืออย่างน้อย 1)
  const toggle = (k) => {
    if (sel.length === keys.length && keys.length > 1) { choose([k]); return; }
    const next = sel.includes(k) ? sel.filter((x) => x !== k) : keys.filter((x) => sel.includes(x) || x === k); if (next.length) choose(next);
  };
  const only = sel.length === keys.length ? null : sel;
  // ★ 2026-11-04 ใบปะหน้า (FM(PL)-01/02/03) หน้าแรกของใบ MACHINING / BENDING / STEEL — เปิด/ปิดได้ · จำในเครื่อง
  //   ★ 2026-11-11 3 ทาง: ไม่ใส่ (false) · แบบเต็ม "full" (มีรายการ) · แบบสั้น "see" (SEE ATTACHED FILE อย่างเดียว) — จำในเครื่อง
  const [covers, setCoversRaw] = useState(() => { try { const v = localStorage.getItem("mls-lot-cover"); return v === "0" ? false : v === "see" ? "see" : "full"; } catch { return "full"; } });
  const setCovers = (v) => { setCoversRaw(v); try { localStorage.setItem("mls-lot-cover", v === false ? "0" : v); } catch { /* ignore */ } };
  const model = useMemo(() => buildLotModel({ ...args, only }), [args, only && only.join("|")]);   // eslint-disable-line react-hooks/exhaustive-deps
  const html = useMemo(() => {
    let logoUrl = ""; try { logoUrl = new URL(`${(import.meta.env && import.meta.env.BASE_URL) || "/"}brand/artclad-company.png`, window.location.origin).href; } catch { /* ไม่มีโลโก้ก็ได้ */ }
    return lotSheetsHtml(model, { logoUrl, covers, editable: true, editQtyMat: !!onModify });
  }, [model, covers]);
  // หน้ากระดาษโหลดใหม่ (เปลี่ยนใบ / บันทึก) → ที่แก้ค้างไว้ยังไม่บันทึกหาย → ล้างตัวนับ
  // จำนวน / MATERIAL ที่แก้ = รายการ Modify (ไม่ใช่ข้อความในใบ) · { [เบอร์]: { qty, qty0, mat, mat0 } }
  const modDraft = useRef({}); const [nMod, setNMod] = useState(0);
  useEffect(() => { draft.current = {}; dateDraft.current = {}; matDraft.current = {}; setNChg(0); modDraft.current = {}; setNMod(0); }, [html]);
  const cntText = () => Object.values(draft.current).reduce((a, s) => a + Object.values(s).reduce((b, x) => b + Object.keys(x).length, 0), 0);
  function onFrameLoad() {
    const doc = frame.current && frame.current.contentDocument; if (!doc) return;
    doc.addEventListener("input", (e) => {
      const el = e.target && e.target.closest ? e.target.closest("[data-ed]") : null; if (!el) return;
      const v = String(el.innerText || "").replace(/\s+/g, " ").trim(); const sk = el.dataset.sheet; const d = draft.current;
      if (el.dataset.ed === "mat") {
        const code = el.dataset.row, to = v.toUpperCase();
        if (to === String(el.dataset.orig || "").toUpperCase()) delete matDraft.current[code]; else matDraft.current[code] = to;
        el.classList.toggle("chg", code in matDraft.current);
        setNChg(cntText() + nMat() + nDt()); setOkMsg("");
        return;
      }
      if (el.dataset.ed === "qty") {
        const code = el.dataset.row; const o = { ...(modDraft.current[code] || {}) };
        if (el.dataset.ed === "qty") { o.qty0 = Number(el.dataset.orig); o.qty = v === "" ? null : Number(v.replace(/,/g, "")); if (o.qty === o.qty0) { delete o.qty; delete o.qty0; } }
        else { o.mat0 = el.dataset.orig || ""; o.mat = v; if (o.mat === o.mat0) { delete o.mat; delete o.mat0; } }
        if (Object.keys(o).length) modDraft.current[code] = o; else delete modDraft.current[code];
        el.classList.toggle("chg", !!(modDraft.current[code] && ((el.dataset.ed === "qty" && "qty" in modDraft.current[code]) || (el.dataset.ed === "mat" && "mat" in modDraft.current[code]))));
        el.classList.toggle("bad", el.dataset.ed === "qty" && v !== "" && !(Number(v.replace(/,/g, "")) > 0));
        setNMod(Object.values(modDraft.current).reduce((a, x) => a + ("qty" in x ? 1 : 0) + ("mat" in x ? 1 : 0), 0)); setOkMsg("");
        return;
      }
      if (el.dataset.ed === "date") {   // วันที่ออกใบ → ลิงก์ไปที่ล็อต / M / ใบหลัก (ทุกใบที่ใช้วันที่เดียวกันเปลี่ยนตาม)
        const ok = !!parseIssueDate(v);
        if (ok) dateDraft.current[sk] = parseIssueDate(v); else delete dateDraft.current[sk];
        doc.querySelectorAll(`[data-ed="date"][data-sheet="${CSS.escape(sk)}"]`).forEach((x) => { if (x !== el) x.innerText = v; x.classList.toggle("chg", ok); x.classList.toggle("bad", !ok); });
        setNChg(cntText() + nMat() + nDt()); setOkMsg("");
        return;
      }
      if (el.dataset.ed === "cover") {
        const k = el.dataset.k; d.__cover = d.__cover || {}; d.__cover[sk] = { ...(d.__cover[sk] || {}), [k]: v };
        doc.querySelectorAll(`[data-ed="cover"][data-sheet="${CSS.escape(sk)}"][data-k="${k}"]`).forEach((x) => { if (x !== el) x.innerText = v; x.classList.add("chg"); x.removeAttribute("data-auto"); });
      } else {
        const row = el.dataset.row, col = el.dataset.col; d[sk] = d[sk] || {}; d[sk][row] = { ...(d[sk][row] || {}), [col]: v };
      }
      el.classList.add("chg");
      setNChg(cntText() + nMat() + nDt()); setOkMsg("");
    });
    // Enter = จบช่อง (ไม่ขึ้นบรรทัดใหม่ในใบ)
    doc.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target && e.target.closest && e.target.closest("[data-ed]")) { e.preventDefault(); e.target.blur(); } });
  }
  // จำนวน / MATERIAL → เปิด Modify พร้อมรายการ (ปิดหน้าตัวอย่าง · ช่องข้อความที่แก้ค้างบันทึกก่อน)
  async function toModify() {
    const items = Object.entries(modDraft.current).map(([code, x]) => ({ code, ...x }));
    const bad = items.find((x) => "qty" in x && !(x.qty > 0));
    if (bad) { setErr(`จำนวนของ ${bad.code} ต้องมากกว่า 0 — ถ้าจะยกเลิกเบอร์นี้ ใช้ “ยกเลิก Part” ใน Modify`); return; }
    if (nChg) { await saveEdits(); }
    onModify(items);
  }
  async function saveEdits() {
    if (!nChg || saving) return; setSaving("…"); setErr("");
    try {
      // ใบล่าสุดก่อนบันทึก (กันทับของที่คนอื่นเพิ่งแก้) → รวมเฉพาะ sheetEdit ของล็อตนี้
      const r = await listPlans(basePlan.projectId || null); const cur = ((r && r.plans) || []).find((x) => x.id === basePlan.id) || basePlan;
      const next = { ...withIssueDates(cur, dateDraft.current), ...(nMat() ? { matOv: matOvWith(cur.matOv) } : {}), sheetEdit: { ...(cur.sheetEdit || {}), [lotNo]: mergeSheetEdit(((cur.sheetEdit || {})[lotNo]) || {}, draft.current) } };
      const res = await updatePlan(next);
      if (res && res.ok === false) throw new Error(res.reason || "save");
      setLive(next); setOkMsg("✓ บันทึกแล้ว — ใบปล่อยในหน้าล็อต / Excel / พิมพ์ ใช้ค่านี้"); if (onSaved) onSaved(next);
    } catch (e) { setErr("บันทึกไม่สำเร็จ: " + (e?.message || e)); }
    setSaving("");
  }
  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [onClose]);
  function printPdf() {
    const w = frame.current && frame.current.contentWindow; if (!w) return;
    try { w.focus(); w.print(); } catch (e) { setErr("พิมพ์ไม่สำเร็จ: " + (e?.message || e)); }
  }
  async function excel() {
    setBusy(true); setErr("");
    try { await downloadLotSheets({ ...args, plan: planWith(draft.current), only, covers }); } catch (e) { setErr("สร้าง Excel ไม่สำเร็จ: " + (e?.message || e)); } finally { setBusy(false); }
  }
  const n = model.sheets.length;
  return (
    <div className="lp-back" role="dialog" aria-modal="true" aria-label="ตัวอย่างใบปล่อย">
      <div className="lp-bar">
        <div className="lp-ttl"><b>{realLot ? `${args0.lot.no} · ${view === "first" ? "ปล่อยครั้งแรก" : view === "all" ? "รวมทั้งหมด" : view}` : model.meta.ro}</b><span>ใบปล่อย · {model.meta.project} · เลือก {n}/{keys.length} ใบ</span></div>
        <div className="lp-act">
          {nMod ? <button type="button" className="lp-btn pri" style={{ background: "#6d4aff", borderColor: "#6d4aff" }} onClick={toModify} disabled={!!saving} data-testid="lp-modify" title="จำนวน / MATERIAL ผูกกับ QR และยอดที่ปล่อย → เปิด Modify พร้อมรายการที่แก้ (ใส่เหตุผลแล้วบันทึกเป็นเลข M)">{`แก้จำนวน → Modify (${nMod})`}</button> : null}
          {nChg ? <button type="button" className="lp-btn pri" onClick={saveEdits} disabled={!!saving} data-testid="lp-save" title="บันทึกช่องที่แก้ (สีเหลืองเข้ม) — หน้าล็อต / Excel / พิมพ์ ใช้ค่าเดียวกัน">{saving ? "กำลังบันทึก…" : `บันทึกที่แก้ (${nChg})`}</button> : null}
          <button type="button" className="lp-btn" onClick={excel} disabled={busy}><Icon name="grid" size={15} /> {busy ? "กำลังสร้าง…" : "Excel"}</button>
          <button type="button" className="lp-btn pri" onClick={printPdf} disabled={!n}><Icon name="printer" size={15} /> พิมพ์ / PDF</button>
          <button type="button" className="lp-btn" onClick={onClose} aria-label="ปิด">ปิด ✕</button>
        </div>
        {realLot && (modViews.length || model.meta.laterRows) ? (
          <div className="lp-pick lp-view" role="group" aria-label="พิมพ์ใบไหน" data-testid="lp-view">
            <span className="lp-pick-lab">พิมพ์ใบ:</span>
            <button type="button" className={`lp-chip part ${view === "first" ? "on" : ""}`} aria-pressed={view === "first"} onClick={() => setView("first")} title="ใบที่ปล่อยครั้งแรก (ไม่รวมของที่เพิ่มตาม Modify)">ปล่อยครั้งแรก</button>
            {modViews.map((x) => (
              <button key={x.ver} type="button" className={`lp-chip lp-mchip ${mToneClass(x.ver)} ${view === x.ver ? "on" : ""}`} aria-pressed={view === x.ver} onClick={() => setView(x.ver)} data-testid="lp-view-m"
                title={`ใบ ${x.ver} — เฉพาะใบงานที่ ${x.ver} แก้ เอาไปแทนใบเดิม (ไม่มีใบปะหน้า)`}>{x.ver}{x.ver === lastM ? <small>ล่าสุด</small> : null}</button>))}
            <button type="button" className={`lp-chip part ${view === "all" ? "on" : ""}`} aria-pressed={view === "all"} onClick={() => setView("all")} data-testid="lp-allrel" title="ทุกเบอร์ที่ปล่อยในล็อตนี้ รวมที่เพิ่มตาม Modify">รวมทั้งหมด</button>
            {mv && onModAll && allRos.length > 1 ? (
              <button type="button" className={`lp-btn sm lp-modall ${mToneClass(mv.ver)}`} onClick={() => onModAll(mv.ver)} data-testid="lp-mod-all"
                title={`พิมพ์ใบ ${mv.ver} ของทุกใบหลักที่ ${mv.ver} แก้ (${allRos.join(", ")}) ในครั้งเดียว`}><Icon name="printer" size={14} /> {mv.ver} ทุก P ({allRos.length}) <small>{allRos.join(" · ")}</small></button>) : null}
          </div>) : null}
        <div className="lp-pick" role="group" aria-label="เลือกใบที่จะพิมพ์">
          <span className="lp-pick-lab">ใบงาน:</span>
          <button type="button" className={`lp-chip all ${only ? "" : "on"}`} onClick={() => choose(keys)} aria-pressed={!only}>ทั้งหมด</button>
          {full.all.map((x) => { const on = sel.includes(x.key); return (
            <button key={x.key} type="button" className={`lp-chip ${kindTone(x.kind)} ${on ? "on" : ""}`} onClick={() => toggle(x.key)} aria-pressed={on} title={on && sel.length === 1 ? "ต้องเลือกอย่างน้อย 1 ใบ" : x.t1}>
              <span className="lp-box" aria-hidden="true">{on ? "✓" : ""}</span>{x.name}<small>{x.rows}</small>
            </button>); })}
        </div>
        {!(args.lot && args.lot.mod) && (model.sheets.some((x) => x.cover) || full.all.some((x) => ["CUTTING", "BENDING", "STEEL"].includes(x.key))) ? (
          <div className="lp-pick" role="group" aria-label="ใบปะหน้า">
            <span className="lp-pick-lab">ใบปะหน้า:</span>
            {[[false, "ไม่ใส่", "ไม่มีใบปะหน้า"], ["full", "แบบเต็ม", "มีรายการวัตถุดิบ (Inventory Code / Stock Length / Total Req'd) + SEE ATTACHED FILE"], ["see", "แบบสั้น", "มีแค่ SEE ATTACHED FILE — ไม่มีรายการ"]].map(([v, l, tip]) => (
              <button key={String(v)} type="button" className={`lp-chip part ${covers === v ? "on" : ""}`} onClick={() => setCovers(v)} aria-pressed={covers === v} title={`ฟอร์ม FM(PL)-01/02/03 · หน้าแรกของใบ MACHINING / BENDING / STEEL — ${tip}`}>
                <span className="lp-box" aria-hidden="true">{covers === v ? "✓" : ""}</span>{l}{v ? <small>{model.sheets.filter((x) => x.cover).length}</small> : null}
              </button>))}
          </div>) : null}
        <div className="lp-hint"><b className="lp-tag-y">ช่องเหลือง</b> คลิกแก้ได้ แล้วกด <b>บันทึกที่แก้</b>{onModify ? <> · <b className="lp-tag-p">ช่องม่วง</b> แก้จำนวน → เปิด Modify</> : null}{okMsg ? <span className="lp-ok">{okMsg}</span> : null}{err ? <span className="lp-err"> · {err}</span> : null}</div>
      </div>
      <iframe ref={frame} className="lp-frame" title="ตัวอย่างใบปล่อย" srcDoc={html} onLoad={onFrameLoad} />
    </div>
  );
}

// ★ 2026-12-11 ผู้ใช้: "อยากได้ปุ่มปล่อย M นั้น ไม่ว่าจะอยู่ P ไหนก็ปริ้นได้เลย"
//   ใบปล่อย M-xxx ของทุกใบ (P) ในโปรเจคที่ M นั้นแก้ — หน้ากระดาษต่อกันในหน้าเดียว พิมพ์ครั้งเดียว · Excel = ไฟล์ละใบ (P)
//   items = [{ plan, need, lot, hwOverride }] (จาก modFullOf ของแต่ละใบ)
// ★ 2026-12-11 ผู้ใช้: (หน้านี้) "แก้ได้ด้วย" → ช่องเหลืองแก้ได้เหมือนหน้าใบเดี่ยว · ช่องที่แก้เก็บแยกตามใบ (P) · วันที่ของ M = วันเดียวกันทุกใบ
export function ModSheetsAll({ ver, items, userName = "", onClose, onSaved = null, onBack = null }) {
  const [savedP, setSavedP] = useState(() => new Map());   // plan id → ใบที่บันทึกล่าสุด (ใช้สร้างหน้าใหม่)
  const planOf = (x) => { const sp = savedP.get(x.plan.id); return sp ? { ...x.plan, sheetEdit: sp.sheetEdit, mods: (x.plan.mods || []).map((m) => { const n = (sp.mods || []).find((y) => y && y.ver === m.ver); return n ? { ...m, date: n.date } : m; }) } : x.plan; };
  const draft = useRef({}); const dateDraft = useRef({}); const [nChg, setNChg] = useState(0); const [saving, setSaving] = useState(""); const [okMsg, setOkMsg] = useState("");
  const [off, setOff] = useState(() => new Set());
  const covers = false;   // ★ 2026-12-11 ใบ M = ใบงานไปแทนใบเดิมเท่านั้น ไม่มีใบปะหน้า
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const frame = useRef(null);
  const on = items.filter((x) => !off.has(x.plan.id));
  const html = useMemo(() => {
    let logoUrl = ""; try { logoUrl = new URL(`${(import.meta.env && import.meta.env.BASE_URL) || "/"}brand/artclad-company.png`, window.location.origin).href; } catch { /* ไม่มีโลโก้ก็ได้ */ }
    const docs = on.map((x) => lotSheetsHtml(buildLotModel({ ...x, plan: planOf(x), userName, lang: getLang() }), { logoUrl, covers, editable: true }));
    if (!docs.length) return "<p style='padding:20px'>ไม่ได้เลือกใบ</p>";
    const body = (h) => { const i = h.indexOf("<body>"), j = h.lastIndexOf("</body>"); return i >= 0 && j > i ? h.slice(i + 6, j) : h; };
    // แต่ละใบ (P) ห่อด้วย data-plan → ช่องที่แก้รู้ว่าเป็นของใบไหน · ตัด script ที่ซ้ำของใบถัดไปออก (ใบแรกมีแล้ว)
    const wrap = (x, h) => `<div data-plan="${String(x.plan.id).replace(/"/g, "")}">${h}</div>`;
    const first = docs[0]; const i0 = first.indexOf("<body>"), j0 = first.lastIndexOf("</body>");
    const rest = docs.slice(1).map((h, k) => wrap(on[k + 1], body(h).replace(/<script[\s\S]*?<\/script>/g, ""))).join("\n");
    return i0 >= 0 && j0 > i0 ? first.slice(0, i0 + 6) + wrap(on[0], first.slice(i0 + 6, j0)) + rest + first.slice(j0) : first + rest;
  }, [on.map((x) => x.plan.id).join("|"), savedP]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { draft.current = {}; dateDraft.current = {}; setNChg(0); }, [html]);
  const count = () => Object.values(draft.current).reduce((a, d) => a + Object.values(d).reduce((b, sh) => b + Object.values(sh).reduce((c, x) => c + Object.keys(x).length, 0), 0), 0) + Object.keys(dateDraft.current).length;
  function onFrameLoad() {
    const doc = frame.current && frame.current.contentDocument; if (!doc) return;
    doc.addEventListener("input", (e) => {
      const el = e.target && e.target.closest ? e.target.closest("[data-ed]") : null; if (!el) return;
      const v = String(el.innerText || "").replace(/\s+/g, " ").trim(); const sk = el.dataset.sheet;
      if (el.dataset.ed === "date") {   // วันที่ของ M = ทุกใบ (P) ในหน้านี้เปลี่ยนพร้อมกัน
        const d = parseIssueDate(v); if (d) dateDraft.current[sk] = d; else delete dateDraft.current[sk];
        doc.querySelectorAll(`[data-ed="date"][data-sheet="${CSS.escape(sk)}"]`).forEach((x) => { if (x !== el) x.innerText = v; x.classList.toggle("chg", !!d); x.classList.toggle("bad", !d); });
        setNChg(count()); setOkMsg(""); return;
      }
      if (el.dataset.ed !== "cover" && el.dataset.ed !== "cell") return;
      const box = el.closest("[data-plan]"); if (!box) return; const pid = box.dataset.plan;
      const d = (draft.current[pid] = draft.current[pid] || {});
      if (el.dataset.ed === "cover") { const k = el.dataset.k; d.__cover = d.__cover || {}; d.__cover[sk] = { ...(d.__cover[sk] || {}), [k]: v }; }
      else { const row = el.dataset.row, col = el.dataset.col; d[sk] = d[sk] || {}; d[sk][row] = { ...(d[sk][row] || {}), [col]: v }; }
      el.classList.add("chg"); setNChg(count()); setOkMsg("");
    });
    doc.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target && e.target.closest && e.target.closest("[data-ed]")) { e.preventDefault(); e.target.blur(); } });
  }
  async function saveEdits() {
    if (!nChg || saving) return; setSaving("…"); setErr("");
    try {
      const dates = { ...dateDraft.current }; const ids = new Set([...Object.keys(draft.current), ...(Object.keys(dates).length ? on.map((x) => x.plan.id) : [])]);
      const r = await listPlans(on[0] ? on[0].plan.projectId || null : null); const live = (r && r.plans) || [];
      const done = new Map(savedP); const changed = [];
      for (const x of on) {
        if (!ids.has(x.plan.id)) continue;
        const cur = live.find((p) => p.id === x.plan.id); if (!cur) throw new Error(`ไม่พบใบ ${x.plan.ro}`);
        const lotNo = x.lot.no; const pd = draft.current[x.plan.id];
        const next = { ...withIssueDates(cur, dates), ...(pd ? { sheetEdit: { ...(cur.sheetEdit || {}), [lotNo]: mergeSheetEdit(((cur.sheetEdit || {})[lotNo]) || {}, pd) } } : {}) };
        const res = await updatePlan(next); if (res && res.ok === false) throw new Error(`${x.plan.ro}: ${res.reason || "save"}`);
        done.set(x.plan.id, next); changed.push({ before: cur, after: next });
      }
      setSavedP(done); setOkMsg(`✓ บันทึกแล้ว ${changed.length} ใบ`);
      if (onSaved) onSaved(changed);
    } catch (e) { setErr("บันทึกไม่สำเร็จ: " + (e?.message || e)); }
    setSaving("");
  }
  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [onClose]);
  function printPdf() { const w = frame.current && frame.current.contentWindow; if (!w) return; try { w.focus(); w.print(); } catch (e) { setErr("พิมพ์ไม่สำเร็จ: " + (e?.message || e)); } }
  async function excel() {
    setBusy(true); setErr("");
    try { for (const x of on) await downloadLotSheets({ ...x, plan: planOf(x), userName, lang: getLang(), covers }); } catch (e) { setErr("สร้าง Excel ไม่สำเร็จ: " + (e?.message || e)); } finally { setBusy(false); }
  }
  const ro = (p) => String(p.ro || "").replace(/\s*\(.*\)$/, "");
  return (
    <div className="lp-back" role="dialog" aria-modal="true" aria-label={`ใบปล่อย ${ver} ทุกใบ`} data-testid="mod-sheets-all">
      <div className="lp-bar">
        {onBack ? <button type="button" className="lp-btn" onClick={onBack} data-testid="msa-back" title="กลับไปหน้าใบปล่อยของล็อตที่เปิดอยู่ก่อนหน้า">← กลับ</button> : null}
        <div className="lp-ttl"><b>{ver}</b><span>ใบปล่อย {ver} ทุกใบที่ {ver} แก้ · {items[0] ? items[0].plan.projectCode || "" : ""} · {on.length}/{items.length} ใบ</span></div>
        <div className="lp-act">
          {nChg ? <button type="button" className="lp-btn pri" onClick={saveEdits} disabled={!!saving} data-testid="msa-save">{saving ? "กำลังบันทึก…" : `บันทึกที่แก้ (${nChg})`}</button> : null}
          <button type="button" className="lp-btn" onClick={excel} disabled={busy || !on.length} title="Excel ไฟล์ละใบปล่อย (P)"><Icon name="grid" size={15} /> {busy ? "กำลังสร้าง…" : `Excel (${on.length} ไฟล์)`}</button>
          <button type="button" className="lp-btn pri" onClick={printPdf} disabled={!on.length}><Icon name="printer" size={15} /> พิมพ์ / PDF</button>
          <button type="button" className="lp-btn" onClick={onClose} aria-label="ปิด">ปิด ✕</button>
        </div>
        <div className="lp-pick" role="group" aria-label="ใบปล่อยที่จะพิมพ์">
          <span className="lp-pick-lab">ใบปล่อย:</span>
          {items.map((x) => { const sel = !off.has(x.plan.id); return (
            <button key={x.plan.id} type="button" className={`lp-chip part ${sel ? "on" : ""}`} aria-pressed={sel} onClick={() => setOff((o) => { const n = new Set(o); if (n.has(x.plan.id)) n.delete(x.plan.id); else n.add(x.plan.id); return n; })} title={`${ro(x.plan)} (${ver}) · ${(x.lot.onlyKeys || []).join(", ")}`}>
              <span className="lp-box" aria-hidden="true">{sel ? "✓" : ""}</span>{ro(x.plan)}<small>{(x.lot.onlyKeys || []).length}</small>
            </button>); })}
        </div>
        <div className="lp-hint"><b className="lp-tag-y">ช่องเหลือง</b> คลิกแก้ได้ แล้วกด <b>บันทึกที่แก้</b>{okMsg ? <span className="lp-ok">{okMsg}</span> : null}{err ? <span className="lp-err"> · {err}</span> : null}</div>
      </div>
      <iframe ref={frame} className="lp-frame" title={`ใบปล่อย ${ver} ทุกใบ`} srcDoc={html} onLoad={onFrameLoad} />
    </div>
  );
}

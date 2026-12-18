// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-11-12 ผู้ใช้: "ทุกตาราง ให้แก้ได้เหมือนตารางเต็ม · ให้เลือก save เป็น M หรือไม่ก็ได้ · Ctrl+Z ได้ไม่ว่าจะ save หรือยัง"
//   ตัวแก้กลางของกล่อง "ของในใบ" (BOM · Total Part · Total Sub · ASSEMBLY · Total Mat) — ใช้ชุดเดียว แถบล่างเดียว
//   คลิกช่อง → พิมพ์ → Enter · ที่แก้ค้างนับรวมที่แถบล่าง → [บันทึก (ไม่นับ Modify)] หรือ [บันทึกเป็น M-00x]
//   Ctrl+Z / Ctrl+Y: ที่ยังไม่บันทึก = ย้อนทีละช่อง · บันทึกแบบไม่นับ M แล้ว = ย้อนการบันทึก (ประวัติแผนของหน้า)
//     บันทึกเป็น M แล้ว = Ctrl+Z ถามก่อนแล้วย้อน M (ยกเลิก M ในล็อตที่โดนแก้ด้วย) — src/release/modUndo.js
//   ช่องที่แก้ได้ (f):
//     q / code  = จำนวนต่อชุด / เบอร์ ของลูก 1 บรรทัดในรายการแผง/ซับ (r.own = { scope, owner, oi })
//     d l f m rev h ml um pd = ข้อมูลของเบอร์ (มีผลทุกที่ที่ใช้เบอร์นั้น) · pd = รายละเอียดแบบแผง
//     tq = จำนวนต้องใช้ทั้งใบ (พาร์ท/ซับ) · rc = เปลี่ยนเบอร์ทุกบรรทัดที่ใช้เบอร์นี้
//     ua / uu = ที่อยู่ / แบบแผง ของแผงที่ยังไม่ปล่อย · mml = ความยาวเส้นของวัตถุดิบ (ทุกพาร์ทที่ใช้ INV นั้น)
// ══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { NC, nf, nlen, findKey, addrKey, needOf, nextModNo, modVer, explodeLines, fullRenSet, applyFullRen } from "./releaseCore.js";
import { askConfirm } from "../confirm.jsx";
import { getSession } from "../auth.js";
import { useUndoState } from "../undo.js";
import { removeWithUndo, cancelUndo, insertKeyAt, nearOf } from "../undoToast.js";

const EMPTY = { b: {}, a: {}, t: {}, c: {}, u: {}, m: {}, n: {} };   // n = ลูกใหม่ที่เพิ่มด้วยคลิกขวา (ยังไม่บันทึก)
const AF = { d: "d", l: "l", f: "f", m: "m", rev: "rev", h: "h", ml: "ml", um: "u", pd: "d" };
const NUMF = new Set(["q", "l", "h", "ml", "tq", "mml"]);
const EXF = { d: "d", l: "l", m: "inv", u: "u" };   // ช่องของแถว plan.extra ที่แก้ตรงในตารางได้ · ช่องอื่น = ลบแล้วเพิ่มใหม่ (เทส: test_72_add_item)
const ITEM_F = new Set(["q", "code"]);
export const FL = { q: "ต่อชุด", code: "เบอร์", d: "รายละเอียด", l: "ความยาว", f: "FINISH", m: "MATERIAL", rev: "Rev", h: "H", ml: "L วัตถุดิบ", um: "U.M.", u: "U.M.", pd: "รายละเอียดแผง",
  tq: "จำนวนทั้งใบ", rc: "เปลี่ยนเบอร์", ua: "ที่อยู่", uu: "แบบแผง", mml: "ความยาวเส้น", nw: "เพิ่มลูก", nt: "เพิ่มเบอร์" };

export function useBomEdit({ plan, rel = null, onSaveDirect = null, onModify = null }) {
  const canEdit = !!(onSaveDirect || onModify);
  const [S, setS, resetHist] = useUndoState(EMPTY, { label: "แก้ตาราง" });
  const [cur, setCur] = useState(null);
  const [busy, setBusy] = useState(false);
  // ★ 2026-12-15 #3 ปุ่ม "ย้อน" ของแถวใหม่ที่ลบ: ผูกกับตารางนี้ของใบนี้ — บันทึก / ล้างที่แก้ / เปลี่ยนใบ / ปิดหน้า = ปิดข้อความ ย้อนไม่ได้แล้ว
  const [tblId] = useState(() => Math.random().toString(36).slice(2, 8));
  const undoKey = `bom:${plan?.id || ""}:${tblId}`;
  useEffect(() => () => cancelUndo(undoKey), [undoKey]);
  const clear = () => { cancelUndo(undoKey); setS(EMPTY); setCur(null); setTimeout(resetHist, 0); };
  useEffect(() => { clear(); }, [(plan.mods || []).length, plan.ro]);

  const okey = (r) => (r.own ? `${r.own.scope}|${r.own.owner}|${r.own.oi}` : "");
  const akey = (r, f) => (f === "pd" ? `panel|${NC(r.unit)}` : `${r.kind === "sub" ? "sub" : "part"}|${NC(r.code)}`);
  const tkey = (r) => `${r.kind === "sub" ? "sub" : "part"}|${r.code}`;
  // ★ 2026-12-03 บรรทัดของซับที่มีแต่ใน full (สกรู / ยาง / กระจก จากแบบในคลัง — ไม่อยู่ใน BOM ระบบ) · ลำดับ = ลำดับใน explodeLines (items ก่อน แล้วตามด้วยบรรทัดจาก full)
  //   ตอนบันทึก: ย้ายบรรทัดนั้นเข้า items ก่อน (ยอดไม่เปลี่ยน — บรรทัดใน items ชนะ full อยู่แล้ว) แล้วค่อยแก้จำนวน / เบอร์
  const isFx = (scope, owner, idx) => { if (scope !== "sub") return false; const o = plan.bom.subs[owner]; return !!o && Number(idx) >= (o.items || []).length; };
  const fxLine = (owner, idx) => explodeLines(plan.bom.subs[owner] || {})[Number(idx)] || null;
  const ownItem = (k) => { const [sc, ow, oi] = k.split("|"); if (isFx(sc, ow, oi)) return fxLine(ow, oi); const col = sc === "panel" ? plan.bom.panels : plan.bom.subs; const o = col[ow]; return o && o.items ? o.items[Number(oi)] : null; };
  const attrOf = (ak) => { const i = ak.indexOf("|"); const kd = ak.slice(0, i), c = ak.slice(i + 1); const col = kd === "panel" ? plan.bom.panels : kd === "sub" ? plan.bom.subs : plan.bom.parts; const k = findKey(col, c); return { kd, k, e: k ? col[k] : null }; };
  // บรรทัดใน BOM ที่ใช้เบอร์นี้ (ใช้ตอนเปลี่ยนเบอร์ทั้งใบ)
  const occOf = (kind, code) => { const out = []; const t = kind === "sub" ? "sub" : "part";
    for (const [scope, col] of [["panel", plan.bom.panels], ["sub", plan.bom.subs]]) for (const [owner, o] of Object.entries(col || {})) (o.items || []).forEach((it, idx) => { if (it[0] === t && NC(it[1]) === NC(code) && (it[4] || "") !== "ยกเลิก") out.push({ scope, owner, idx, q: it[2] }); });
    return out; };
  const curVal = (r, f) => ({ q: r.q, code: r.code, d: r.d || "", l: r.l ?? "", f: r.f || "", m: r.m || "", rev: r.rev || "", h: r.h ?? "", ml: r.ml ?? "", um: r.uom || "", pd: r.pdesc || "",
    tq: r.qty, rc: r.code, ua: r.addr || "", uu: r.unit || "", mml: r.stock ?? "" })[f];
  const pend = (r, f) => {
    if (ITEM_F.has(f)) return S.b[okey(r)]?.[f];
    if (f === "tq") return S.t[tkey(r)];
    if (f === "rc") return S.c[tkey(r)];
    if (f === "ua" || f === "uu") return S.u[addrKey(r.addr)]?.[f];
    if (f === "mml") return S.m[r.inv || "—"]?.to;
    return S.a[akey(r, f)]?.[AF[f]];
  };
  // ★ 2026-11-12 S8: มีเพดาน + ไม่ปัดเงียบ · เลขไทย (๑๒๓) ใช้ได้ · ค่าผิด = บอกเหตุผล (bad) และไม่ล้างที่แก้ค้างไว้ก่อนหน้า
  const LIM = { q: 100000, tq: 10000000, l: 30000, h: 30000, ml: 30000, mml: 30000 };
  const thaiNum = (t) => t.replace(/[๐-๙]/g, (d) => String("๐๑๒๓๔๕๖๗๘๙".indexOf(d)));
  const bad = (f, raw) => { const t = thaiNum(String(raw ?? "").trim()); if (!NUMF.has(f) || t === "") return "";
    const n = Number(t.replace(/,/g, "")); if (!Number.isFinite(n)) return `${FL[f]}: “${raw}” ไม่ใช่ตัวเลข`;
    if (n < 0) return `${FL[f]}: ติดลบไม่ได้`;
    if ((f === "l" || f === "h" || f === "ml" || f === "mml") && n === 0) return `${FL[f]}: ต้องมากกว่า 0`;
    if (n > LIM[f]) return `${FL[f]}: ${nlen(n)} มากเกินไป (สูงสุด ${nlen(LIM[f])}) — พิมพ์ผิดหรือเปล่า`;
    if (f === "tq" && !Number.isInteger(n)) return `${FL[f]}: ต้องเป็นจำนวนเต็ม (${t})`;
    return ""; };
  const parse = (f, raw) => { const t = thaiNum(String(raw ?? "").trim()); const num = () => Number(t.replace(/,/g, ""));
    if (NUMF.has(f) && bad(f, raw)) return undefined;
    if (f === "q") { const n = num(); return t !== "" && Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : undefined; }
    if (f === "tq") { const n = num(); return t !== "" && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined; }
    if (f === "l" || f === "h" || f === "ml" || f === "mml") { const n = num(); return t !== "" && Number.isFinite(n) && n > 0 ? n : undefined; }
    if (f === "code" || f === "m" || f === "rc" || f === "ua" || f === "uu") return t ? t.toUpperCase() : undefined;
    if (f === "d" || f === "pd") return t || undefined;
    if (f === "rev") return t.toUpperCase();
    if (f === "um") return t ? t.toLowerCase().replace(/^(pcs|m|set|ea)$/, "$1.") : undefined;
    return t; };   // FINISH เว้นว่างได้
  const put = (part, k, fk, v) => setS((s) => {
    const sec = { ...s[part] };
    if (fk == null) { if (v === undefined) delete sec[k]; else sec[k] = v; }
    else { const nx = { ...(sec[k] || {}) }; if (v === undefined) delete nx[fk]; else nx[fk] = v; if (Object.keys(nx).length) sec[k] = nx; else delete sec[k]; }
    return { ...s, [part]: sec };
  });
  // ★ 2026-12-04 ผู้ใช้: "ให้คลิกขวา เพิ่มแถว ได้ไหม" (ตาราง BOM) — แถวลูกใหม่ในแผง / ซับ พิมพ์ในตารางได้เลย
  //   anchor = แถวที่คลิกขวา (โชว์แถวใหม่ต่อจากแถวนั้น) · บันทึกไม่นับ M = เพิ่มเข้า BOM ตรง ๆ · บันทึกเป็น M = ส่งไปหน้า Modify (เพิ่มลูกใน BOM)
  const nid = () => "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const addDraft = (d) => { const id = nid(); put("n", id, null, { kind: "part", code: "", q: "", d: "", ...d, id }); return id; };
  const setDraft = (id, patch) => setS((s) => (s.n[id] ? { ...s, n: { ...s.n, [id]: { ...s.n[id], ...patch } } } : s));
  // ★ 2026-12-15 #3 (ผู้ใช้อนุมัติ): × ลบแถวใหม่ทันที (ยังไม่บันทึก · กดบ่อย) + ข้อความ "ย้อน" 8 วิ → ใส่กลับตำแหน่งเดิม
  //   ใส่กลับครั้งเดียว (มี id นี้แล้ว = ไม่ใส่ซ้ำ) · ตำแหน่ง clamp ตามแถวที่เหลือ · Ctrl+Z ยังใช้ได้เหมือนเดิม
  const delDraft = (id) => {
    const n0 = S.n || {}; const d = n0[id]; const near = nearOf(Object.keys(n0), Object.keys(n0).indexOf(id));
    put("n", id, null, undefined);
    if (!d) return;
    removeWithUndo({
      text: `ลบแถวใหม่ ${d.code || "(ยังไม่ใส่เบอร์)"} แล้ว`, scope: undoKey,
      undo: () => { setS((s) => ((s.n || {})[id] ? s : { ...s, n: insertKeyAt(s.n, near, id, d) })); return true; },
    });
  };
  const drafts = Object.values(S.n || {});
  // ★ 2026-12-04 ผู้ใช้: "ตารางซับ กับพาร์ท ด้วย" — แถวเบอร์ใหม่ของใบ (top) จากตาราง Total Part / Total Sub
  //   บันทึกไม่นับ M = เพิ่มเข้า plan.extra (แบบเดียวกับปุ่ม "เพิ่มรายการ") · บันทึกเป็น M = ส่งไปแท็บเพิ่มเบอร์ของหน้า Modify
  const numOf = (v) => Number(thaiNum(String(v ?? "")).replace(/,/g, ""));
  const hasTop = drafts.some((d) => d.top);
  const haveCodes = useMemo(() => { if (!hasTop) return null; const n = needOf(plan); const m = new Map();
    for (const k of ["parts", "subs", "hw", "glass", "other"]) for (const x of n[k] || []) m.set(NC(x.code).replace(/\s+/g, ""), !!x.cancelled);
    return m; }, [hasTop, plan]);
  const topDup = (d) => { const c = NC(String(d.code || "").trim()).replace(/\s+/g, ""); if (!c) return "";
    if (haveCodes && haveCodes.has(c)) return haveCodes.get(c) ? "เบอร์นี้ถูกยกเลิกในใบแล้ว — เอาการยกเลิกออกที่ ✎ Modify" : "มีในใบแล้ว — แก้จำนวนทั้งใบของแถวนั้นแทน";
    return drafts.some((x) => x.top && x.id !== d.id && NC(String(x.code || "").trim()).replace(/\s+/g, "") === c && x.id < d.id) ? "ซ้ำกับแถวใหม่อีกแถว" : ""; };
  const draftBad = (d) => { if (!String(d.code || "").trim()) return "ใส่เบอร์";
    const q = numOf(d.q); if (!(q > 0)) return d.top ? "ใส่จำนวนทั้งใบ" : "ใส่จำนวน/ชุด";
    if (q > (d.top ? 10000000 : 100000)) return "จำนวนมากเกินไป";
    if (d.top) { if (d.kind !== "hw" && !Number.isInteger(q)) return "จำนวนต้องเป็นจำนวนเต็ม";
      if (String(d.l ?? "").trim() !== "" && !(numOf(d.l) > 0 && numOf(d.l) <= 30000)) return "ความยาวไม่ถูกต้อง";
      return topDup(d); }
    return ""; };
  const nBad = drafts.filter(draftBad).length;
  const setVal = (r, f, raw) => {
    const why = bad(f, raw);
    if (why) { try { window.dispatchEvent(new CustomEvent("mls-toast", { detail: { text: `ไม่ได้ใส่ — ${why}`, tone: "error" } })); } catch { /* ignore */ } return; }   // ค่าผิด = คงที่แก้ค้างไว้เดิม
    const v0 = parse(f, raw); const c0 = curVal(r, f);
    const same = v0 === undefined || (typeof v0 === "number" ? Math.abs(v0 - Number(c0)) < 1e-9 : String(v0) === String(c0 ?? "").trim() || ((f === "code" || f === "rc") && NC(v0) === NC(c0)));
    const mixed = f === "mml" && v0 !== undefined && new Set((r.codes || []).map((c) => { const k = findKey(plan.bom.parts, c); return k && plan.bom.parts[k].ml != null ? Number(plan.bom.parts[k].ml) : "auto"; })).size > 1;
    const v = same && !mixed ? undefined : v0;
    if (ITEM_F.has(f)) put("b", okey(r), f, v);
    else if (f === "tq") put("t", tkey(r), null, v === undefined ? undefined : { to: v, from: r.qty, base: r.orig ?? r.qty });
    else if (f === "rc") put("c", tkey(r), null, v);
    else if (f === "ua" || f === "uu") put("u", addrKey(r.addr), f, v);
    else if (f === "mml") put("m", r.inv || "—", null, v === undefined ? undefined : { to: v, from: r.stock, codes: r.codes || [] });
    else put("a", akey(r, f), AF[f], v);
  };
  const canF = (r, f) => {
    if (!canEdit) return false;
    if (f === "mml") return true;
    if (f === "ua" || f === "uu") return !r.cx && !r.released;
    if (f === "pd") return true;
    if (r.cx) return false;
    if (ITEM_F.has(f)) return !!r.own;
    if (f === "tq") return (r.kind === "part" || r.kind === "sub") && r.qr !== false;
    // ★ 2026-11-17 ผู้ใช้: "เบอร์ไม่สามารถแก้ได้หรอ" → เบอร์ที่ปล่อยตรง ๆ (ไม่ได้เป็นลูกใน BOM) ก็แก้ได้ — บันทึกเป็น M: ยกเลิกเบอร์เดิม + เพิ่มเบอร์ใหม่ (จำนวน / ยาว / วัสดุ เดิม)
    if (f === "rc") return (r.kind === "part" || r.kind === "sub") && r.qr !== false;
    if (f === "m" || f === "h" || f === "ml") return r.kind === "part";
    if (f === "um") return r.kind === "hw";
    return true;
  };
  const fmtF = (f, v) => (NUMF.has(f) ? (v === "" || v == null ? "—" : nlen(v)) : v === "" || v == null ? "—" : String(v));
  const eCell = (r, f, uniq, shown) => {
    if (!canF(r, f)) return shown;
    const pv = pend(r, f); const pvv = pv && typeof pv === "object" ? pv.to : pv; const chg = pvv !== undefined; const c0 = curVal(r, f);
    const disp = chg ? <>{f === "d" || f === "pd" ? null : <s className="rl-old">{fmtF(f, c0)}</s>}<b>{fmtF(f, pvv)}</b></> : shown;
    const who = f === "pd" ? r.unit : f === "ua" || f === "uu" ? r.addr : f === "mml" ? r.inv : r.code;
    const id = `${f}|${okey(r) || who}|${uniq}`; const lab = `${FL[f]} ${who}`;
    if (cur === id) return <span className="bm-edhold"><span className={`bm-ghost bm-qbtn ${NUMF.has(f) ? "num" : ""}`} aria-hidden="true">{disp}</span><input autoFocus className={`input bm-in ${NUMF.has(f) ? "num" : ""}`} defaultValue={chg ? pvv : c0} inputMode={NUMF.has(f) ? "decimal" : "text"} aria-label={lab}
      onFocus={(e) => e.target.select()} onBlur={(e) => { setVal(r, f, e.target.value); setCur((c) => (c === id ? null : c)); }}
      onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); else if (e.key === "Escape") { e.target.value = String(chg ? pvv : c0); e.target.blur(); } }} /></span>;
    const tip = ITEM_F.has(f) ? (r.own.scope === "sub" ? `แก้ในซับ ${r.own.owner} — มีผลทุกแผงที่ใช้ซับนี้` : `แก้ในแผง ${r.own.owner}`)
      : f === "pd" ? `แก้รายละเอียดของแบบแผง ${r.unit}` : f === "tq" ? `แก้จำนวนที่ต้องใช้ทั้งใบของ ${r.code}` : f === "rc" ? (occOf(r.kind, r.code).length ? `เปลี่ยน ${r.code} เป็นเบอร์อื่น ทุกบรรทัดใน BOM` : `เปลี่ยน ${r.code} เป็นเบอร์อื่น — บันทึกเป็น M: ยกเลิกเบอร์เดิม + เพิ่มเบอร์ใหม่`)
      : f === "ua" || f === "uu" ? `แก้แผง ${r.addr} (ยังไม่ปล่อย)` : f === "mml" ? `แก้ความยาวเส้น ${r.inv} — ทุกพาร์ทที่ใช้วัตถุดิบนี้` : `แก้ข้อมูลของเบอร์ ${r.code} — มีผลทุกแผง / ทุกซับที่ใช้เบอร์นี้`;
    // rc: ข้างในอาจมีป้าย M-00x ที่เป็นปุ่ม → ใช้ span role=button (ปุ่มซ้อนปุ่มไม่ได้)
    if (f === "rc") return <span role="button" tabIndex={0} className={`bm-qbtn ${chg ? "ed" : ""}`} onClick={(e) => { if (e.target.closest("button")) return; setCur(id); }} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setCur(id); } }} aria-label={lab} title={tip}>{disp}</span>;
    return <button type="button" className={`bm-qbtn ${NUMF.has(f) ? "num" : ""} ${chg ? "ed" : ""}`} onClick={() => setCur(id)} aria-label={lab} title={tip}>{disp}</button>;
  };
  // คลิกตรงไหนในช่องก็ได้ → เปิดแก้ช่องนั้น (ใส่ที่ <table onClick>)
  const tableClick = (e) => { if (e.target.closest("button, [role=button], input, a, select, label, textarea")) return; const td = e.target.closest("td"); const btn = td && td.querySelector(":scope > .bm-qbtn, :scope > span > .bm-qbtn, .bm-qbtn"); if (btn) btn.click(); };

  // รายการที่แก้ค้าง (แบน)
  const list = useMemo(() => {
    const out = [];
    for (const [k, v] of Object.entries(S.b)) { const it = ownItem(k); if (!it) continue; const [scope, owner, oi] = k.split("|");
      const base = { scope, owner, idx: Number(oi), kind: it[0], code: it[1], before: it[2] };
      if (v.code !== undefined) out.push({ ...base, f: "code", from: it[1], to: v.code, q: v.q });
      if (v.q !== undefined) out.push({ ...base, f: "q", from: it[2], to: v.q }); }
    const attrSeen = new Set();
    for (const [ak, v] of Object.entries(S.a)) { const { kd, k, e } = attrOf(ak);
      const xe = !e && kd !== "panel" ? (plan.extra || []).find((x) => NC(x.code) === NC(ak.slice(ak.indexOf("|") + 1))) : null;   // เบอร์ที่เพิ่มเองไม่อยู่ใน BOM → ค่าที่แก้ต้องไปลง plan.extra
      if (!e && !xe) continue;
      if (xe) { for (const f of ["d", "l", "f", "m", "rev", "h", "ml", "u"]) if (v[f] !== undefined) out.push({ attr: true, ex: true, kd, key: xe.code, code: xe.code, f, fld: f, from: xe[EXF[f]] ?? "", to: v[f], hw: xe.kind === "hw" }); continue; }
      for (const f of ["d", "l", "f", "m", "rev", "h", "ml", "u"]) if (v[f] !== undefined) { attrSeen.add(`${kd}|${k}|${f}`); out.push({ attr: true, kd, key: k, code: k, f: kd === "panel" && f === "d" ? "pd" : f, fld: f, from: e[f] ?? "", to: v[f], hw: e.k === "hw" }); } }
    for (const [inv, v] of Object.entries(S.m)) for (const c of v.codes || []) { const k = findKey(plan.bom.parts, c); if (!k || attrSeen.has(`part|${k}|ml`)) continue; out.push({ attr: true, kd: "part", key: k, code: k, f: "ml", fld: "ml", from: plan.bom.parts[k].ml ?? v.from ?? "", to: v.to, inv }); }
    for (const [k, v] of Object.entries(S.t)) { const i = k.indexOf("|"); out.push({ tq: true, kind: k.slice(0, i), code: k.slice(i + 1), f: "tq", from: v.from, to: v.to, base: v.base }); }
    for (const [k, v] of Object.entries(S.c)) { const i = k.indexOf("|"); const kind = k.slice(0, i), code = k.slice(i + 1); out.push({ rc: true, kind, code, f: "rc", from: code, to: v, occ: occOf(kind, code) }); }
    for (const d of Object.values(S.n || {})) if (!draftBad(d) && d.top) { const l = String(d.l ?? "").trim() === "" ? null : numOf(d.l);
      out.push({ nt: true, id: d.id, kind: d.kind, code: String(d.code).trim().toUpperCase(), q: Math.round(numOf(d.q) * 1000) / 1000, d: d.d || "", l, inv: String(d.inv || "").trim().toUpperCase(), ...(d.cat && d.kind === d.kind0 ? { cat: d.cat } : {}), dest: d.dest || "CUTTING", procs: d.procs || "ยิง", f: "nt" }); }
    else if (!draftBad(d)) out.push({ nw: true, id: d.id, scope: d.scope, owner: d.owner, kind: d.kind, code: String(d.code).trim().toUpperCase(), q: Math.round(Number(thaiNum(String(d.q)).replace(/,/g, "")) * 1000) / 1000, d: d.d || "", f: "nw" });
    for (const [k, v] of Object.entries(S.u)) { const u = (plan.units || []).find((x) => addrKey(x.addr) === k); if (!u) continue; out.push({ unit: true, key: k, f: v.ua !== undefined ? "ua" : "uu", from: `${u.addr} · ${u.unit}`, to: `${v.ua ?? u.addr} · ${v.uu ?? u.unit}`, addr: v.ua, unitTo: v.uu, code: u.addr }); }
    return out;
  }, [S, plan.bom, plan.units]);
  const KN = { part: "พาร์ท", sub: "ซับ", hw: "อุปกรณ์" };
  const lineOf = (e) => (e.nt ? `เพิ่ม${KN[e.kind] || ""} ${e.code} ทั้งใบ ×${nlen(e.q)}` : e.nw ? `เพิ่ม ${e.code} ×${nlen(e.q)} ใน${e.scope === "panel" ? "แผง" : "ซับ"} ${e.owner}` : e.attr ? `${e.code} ${FL[e.f]} ${fmtF(e.f, e.from)} → ${fmtF(e.f, e.to)}`
    : e.tq ? `${e.code} ทั้งใบ ${nlen(e.from)} → ${nlen(e.to)}`
    : e.rc ? (e.occ.length ? `${e.from} → ${e.to} (${e.occ.length} บรรทัดใน BOM)` : `${e.from} → ${e.to} (ยกเลิกเบอร์เดิม + เพิ่มเบอร์ใหม่)`)
    : e.unit ? `แผง ${e.from} → ${e.to}`
    : `${e.f === "code" ? `${e.from} → ${e.to}` : `${e.code} ต่อชุด ${nlen(e.from)} → ${nlen(e.to)}`} ใน${e.scope === "panel" ? "แผง" : "ซับ"} ${e.owner}`);

  // แผนใหม่จากที่แก้ (ไม่ผ่าน Modify)
  const buildDirect = (lst) => {
    const bom = { ...plan.bom, panels: { ...plan.bom.panels }, subs: { ...plan.bom.subs }, parts: { ...plan.bom.parts } };
    const errs = []; const cloned = new Set(); let adj = null; let units = null; let matOv = null; let extra = null; let procOv = null;
    const own = (scope, owner) => { const col = scope === "panel" ? bom.panels : bom.subs; if (!col[owner]) return null; const ck = scope + "|" + owner; if (!cloned.has(ck)) { col[owner] = { ...col[owner], items: (col[owner].items || []).map((x) => [...x]) }; cloned.add(ck); } return col[owner]; };
    const ent = (kd, key) => { const col = kd === "panel" ? bom.panels : kd === "sub" ? bom.subs : bom.parts; const ck = "e|" + kd + "|" + key; if (!cloned.has(ck)) { col[key] = { ...col[key] }; cloned.add(ck); } return col[key]; };
    const promoted = new Map();
    const itemAt = (scope, owner, idx) => { const o = own(scope, owner); if (!o) return null;
      if (!isFx(scope, owner, idx)) return o.items[idx];
      const pk = owner + "|" + idx; if (promoted.has(pk)) return promoted.get(pk);
      const src = fxLine(owner, idx); if (!src) return null; const it = [src[0], src[1], src[2]]; o.items.push(it); promoted.set(pk, it); return it; };
    const setCode = (scope, owner, idx, from, to) => { const o = own(scope, owner); const it = itemAt(scope, owner, idx); if (!it) return;
      // ซับ: เปลี่ยนเบอร์ในบรรทัดจากแบบ (full) ด้วย — เบอร์เดิมไม่โผล่กลับมาเป็นบรรทัดแยก (BOM / ใบเบิก) · จดไว้ใน fullRen → "อัปเดต BOM จากคลัง" ทีหลังยังเป็นเบอร์ใหม่
      // ★ 2026-12-08 แผงก็จดไว้ (o.fullRen) — วางแบบใน Modify จะได้รู้ว่าเบอร์ตามแบบถูกเปลี่ยนชื่อในใบแล้ว ไม่ขึ้นเป็น "ลูกถูกเอาออก + ลูกใหม่"
      if (scope === "panel") { o.fullRen = fullRenSet(o.fullRen, from, to); if (!Object.keys(o.fullRen).length) delete o.fullRen; }
      if (scope === "sub") { o.fullRen = fullRenSet(o.fullRen, from, to); if (!Object.keys(o.fullRen).length) delete o.fullRen; if ((o.full || []).some((f) => NC(f[1]) === NC(from))) o.full = applyFullRen(o.full, { [NC(from)]: to }); }
      if (it[0] === "sub") { if (!findKey(bom.subs, to)) { errs.push(`${to}: ยังไม่มี BOM ของซับนี้ในใบ — เปลี่ยนเป็นซับใหม่ทำผ่าน ✎ Modify (เพิ่มเบอร์ / วางแบบ)`); return; } }
      else if (!findKey(bom.parts, to)) { const src = bom.parts[findKey(bom.parts, from)] || {}; bom.parts[to] = { ...src }; }
      it[1] = to; };
    for (const e of lst) {
      if (e.ex) {
        const fld = EXF[e.fld || e.f];
        if (!fld) { errs.push(`${e.code}: แก้ ${FL[e.f] || e.f} ของเบอร์ที่เพิ่มเองตรงนี้ไม่ได้ — ลบแถวแล้วเพิ่มใหม่ที่ "+ เพิ่มรายการ"`); continue; }
        extra = extra || [...(plan.extra || [])];
        const i = extra.findIndex((x) => NC(x.code) === NC(e.code));
        if (i >= 0) extra[i] = { ...extra[i], [fld]: fld === "l" && e.to === "" ? null : e.to };
        continue; }
      if (e.attr) {
        // ค่าที่ถูกทับไว้ (matOv / lenOv): จาก Modify → ต้องแก้ต่อเป็น M · วัสดุที่เปลี่ยนเองด้วย ✎ (ไม่ใช่ Modify) → แก้ที่ตัวทับนั้นเลย ทุกตารางจะตรงกัน
        const mk = findKey(plan.matOv || {}, e.code), lk = findKey(plan.lenOv || {}, e.code);
        if (e.f === "l" && e.kd !== "panel" && lk) { errs.push(`${e.code}: ความยาวถูกเปลี่ยนใน Modify แล้ว — แก้ต่อต้องเป็น M`); continue; }
        if ((e.f === "m" || e.f === "ml") && e.kd === "part" && mk) {
          if (/^Modify /.test(String(plan.matOv[mk].r || ""))) { errs.push(`${e.code}: วัสดุถูกเปลี่ยนใน Modify แล้ว — แก้ต่อต้องเป็น M`); continue; }
          matOv = matOv || { ...(plan.matOv || {}) }; matOv[mk] = { ...matOv[mk], ...(e.f === "m" ? { to: e.to } : { ml: e.to }) }; continue; }
        const x = ent(e.kd, e.key); x[e.fld || e.f] = e.to; continue; }
      if (e.tq) { adj = adj || { ...(plan.adj || {}) }; if (Math.abs(e.to - (e.base ?? -1)) < 1e-9 && !(adj[e.code] && adj[e.code].ver)) delete adj[e.code]; else adj[e.code] = { qty: e.to, ver: "" }; continue; }
      if (e.rc && !e.occ.length) { errs.push(`เปลี่ยนเบอร์ ${e.from} → ${e.to}: เบอร์นี้ปล่อยตรง ๆ (ไม่ได้อยู่ใน BOM ของแผง / ซับ) — ต้องบันทึกเป็น M`); continue; }
      if (e.rc) { for (const o of e.occ) setCode(o.scope, o.owner, o.idx, e.from, e.to); continue; }
      if (e.unit) {
        units = units || (plan.units || []).map((u) => ({ ...u }));
        const u = units.find((x) => addrKey(x.addr) === e.key); if (!u) continue;
        if (e.addr !== undefined) { const dup = units.some((x) => x !== u && addrKey(x.addr) === addrKey(e.addr)); if (dup) { errs.push(`ที่อยู่ ${e.addr} ซ้ำกับแผงอื่นในใบ`); continue; } u.addr = e.addr; }
        if (e.unitTo !== undefined) { if (!findKey(bom.panels, e.unitTo)) errs.push(`แบบแผง ${e.unitTo} ยังไม่มี BOM ในใบ — อัพแบบแผงก่อน`); else u.unit = e.unitTo; }
        continue; }
      if (e.nt) {
        const u = (() => { try { const x = getSession() || {}; return x.name || x.full_name || x.code || ""; } catch { return ""; } })();
        extra = extra || [...(plan.extra || [])];
        extra.push({ kind: e.kind, code: e.code, qty: e.q, d: e.d, l: e.l, inv: e.inv, ...(e.kind === "hw" ? { u: "pcs." } : { dest: e.dest }), at: new Date().toISOString(), by: u, ...(e.cat ? { cat: e.cat } : {}) });
        if (e.kind === "sub") procOv = { ...(procOv || plan.procOv || {}), [e.code]: e.procs };
        continue; }
      if (e.nw) {
        const o = own(e.scope, e.owner); if (!o) { errs.push(`${e.code}: ไม่พบ${e.scope === "panel" ? "แผง" : "ซับ"} ${e.owner}`); continue; }
        if (o.items.some((x) => x[0] === (e.kind === "sub" ? "sub" : "part") && NC(x[1]) === NC(e.code) && (x[4] || "") !== "ยกเลิก")) { errs.push(`${e.code}: มีอยู่แล้วใน ${e.owner} — แก้ช่องต่อชุดของแถวนั้นแทน`); continue; }
        if (e.kind === "sub") { if (!findKey(bom.subs, e.code)) { errs.push(`${e.code}: ยังไม่มี BOM ของซับนี้ในใบ — เพิ่มซับใหม่ทำผ่าน ✎ Modify (วางแบบซับ)`); continue; } }
        else if (!findKey(bom.parts, e.code)) bom.parts[e.code] = { d: e.d || "", l: null, m: "", k: "part" };
        o.items.push([e.kind === "sub" ? "sub" : "part", e.code, e.q]); continue; }
      if (e.f === "q") { const it = itemAt(e.scope, e.owner, e.idx); if (it) it[2] = e.to; }
      else if (e.f === "code") setCode(e.scope, e.owner, e.idx, e.from, e.to);
    }
    const np = { ...plan, bom, ...(adj ? { adj } : {}), ...(units ? { units } : {}), ...(matOv ? { matOv } : {}), ...(extra ? { extra } : {}), ...(procOv ? { procOv } : {}), bomFix: [...(plan.bomFix || []), { at: new Date().toISOString(), items: lst.map((e) => ({ what: e.f, code: e.code, ...(e.scope ? { scope: e.scope, owner: e.owner } : {}), from: e.from, to: e.to })) }] };
    return { np, errs };
  };
  const relQ = (c) => (rel && rel.byCode.get(NC(c)) ? rel.byCode.get(NC(c)).qty : 0);
  const needDiff = (np) => { const n0 = needOf(plan), n1 = needOf(np); const diff = [], low = [];
    for (const key of ["subs", "parts"]) { for (const r1 of n1[key]) { const r0 = n0[key].find((x) => NC(x.code) === NC(r1.code)); const a = r0 ? r0.qty : 0; if (Math.abs(a - r1.qty) < 1e-9) continue; diff.push(`${r1.code} ${nlen(a)} → ${nlen(r1.qty)}`); if (r1.qty < relQ(r1.code)) low.push(`${r1.code} (ปล่อยแล้ว ${nf(relQ(r1.code))} · ยอดใหม่ ${nlen(r1.qty)})`); }
      for (const r0 of n0[key]) if (!n1[key].some((x) => NC(x.code) === NC(r0.code)) && r0.qty) { diff.push(`${r0.code} ${nlen(r0.qty)} → 0`); if (relQ(r0.code) > 0) low.push(`${r0.code} (ปล่อยแล้ว ${nf(relQ(r0.code))} · ยอดใหม่ 0)`); } }
    return { diff, low }; };
  const badStop = async () => { if (!nBad) return false; await askConfirm({ title: "แถวที่เพิ่มยังไม่ครบ", message: drafts.filter(draftBad).map((d) => `• ${d.code || "(ยังไม่ใส่เบอร์)"}${d.top ? "" : ` ใน ${d.owner}`}: ${draftBad(d)}`).join("\n") + "\n\nใส่ให้ครบ หรือคลิกขวาที่แถว → ลบแถวนี้", tone: "warn", confirmText: "ตกลง", cancelText: "ปิด" }); return true; };
  async function saveDirect() {
    if (!onSaveDirect || !list.length || busy) return;
    if (await badStop()) return;
    const { np, errs } = buildDirect(list); const { diff, low } = needDiff(np);
    const relTouched = list.filter((e) => e.attr && (e.f === "m" || e.f === "l" || e.f === "ml") && relQ(e.code) > 0).map((e) => e.code);
    if (errs.length || low.length) { await askConfirm({ title: "บันทึกแบบไม่นับ Modify ไม่ได้", message: [...errs, ...(low.length ? ["ยอดใหม่ต่ำกว่าที่ปล่อยไปแล้ว:", ...low] : []), "", low.length || errs.some((x) => /ต้องบันทึกเป็น M/.test(x)) ? `ใช้ "บันทึกเป็น ${modVer(nextModNo(plan))}" แทน — ระบบจะลด/ยกเลิกในล็อตให้และเก็บประวัติ` : "แก้ค่าที่ผิดก่อน แล้วบันทึกใหม่"].join("\n"), tone: "warn", confirmText: "ตกลง", cancelText: "ปิด" }); return; }
    const ok = await askConfirm({ title: `บันทึก ${list.length} จุด โดยไม่นับ Modify?`, message: [...list.slice(0, 20).map((e) => `• ${lineOf(e)}`), list.length > 20 ? `… อีก ${list.length - 20}` : "", "", diff.length ? `ยอดต้องใช้ทั้งใบที่เปลี่ยน: ${diff.slice(0, 12).join(" · ")}${diff.length > 12 ? " …" : ""}` : "ยอดต้องใช้ทั้งใบไม่เปลี่ยน",
      relTouched.length ? `\n⚠ ${[...new Set(relTouched)].join(", ")} ปล่อยไปแล้ว — ใบงาน / แถวที่ปล่อยแล้วยังเป็นค่าเดิม (กด "อัปเดตความยาว · วัสดุ · น้ำหนัก" ที่แถบด้านข้างถ้าจะตามค่าใหม่)` : "", "", "ไม่มีเลข M · ไม่ลงประวัติ Modify · ใช้กับล็อตที่ปล่อยต่อจากนี้ · Ctrl+Z ย้อนได้"].filter(Boolean).join("\n"), tone: "warn", confirmText: "บันทึก", cancelText: "กลับไปแก้" });
    if (!ok) return;
    setBusy(true); try { await onSaveDirect(np); clear(); } finally { setBusy(false); }
  }
  async function saveAsM() {
    if (!onModify || !list.length) return;
    if (await badStop()) return;
    // ไม่มีในใบ Modify → บันทึกตรงก่อน: รายละเอียด / FINISH / Rev / H / ความยาวเส้น / U.M. / รายละเอียดแผง / แผง (ที่อยู่ · แบบ)
    const direct = list.filter((e) => e.unit || e.ex || (e.attr && !((e.f === "m" && e.kd === "part") || (e.f === "l" && !e.hw && e.kd !== "panel"))));
    const rest = list.filter((e) => !direct.includes(e));
    // บรรทัดของซับที่มีแต่ใน full → ย้ายเข้า BOM ระบบก่อน (ยอดเท่าเดิม) ใบ Modify จะได้ชี้บรรทัดได้ (ยกเลิก / แทนที่ / จำนวนใหม่ มีประวัติ M ตามปกติ)
    const fxE = rest.filter((e) => e.scope && isFx(e.scope, e.owner, e.idx));
    if (fxE.length && !onSaveDirect) { await askConfirm({ title: "บันทึกเป็น M ไม่ได้", message: `${[...new Set(fxE.map((e) => e.code))].join(", ")} มาจากแบบของซับในคลัง (ยังไม่อยู่ใน BOM ระบบ) — ต้องมีสิทธิ์บันทึกตรงก่อน`, tone: "warn", confirmText: "ตกลง", cancelText: "ปิด" }); return; }
    if (direct.length) {
      const ok = await askConfirm({ title: "บางอย่างไม่อยู่ใน Modify", message: [...direct.slice(0, 15).map((e) => lineOf(e)), "", `${[...new Set(direct.map((e) => FL[e.f]))].join(" / ")} ไม่มีในใบ Modify — จะบันทึกตรงไปก่อน (ไม่นับ M) แล้วเปิดหน้า ${modVer(nextModNo(plan))} สำหรับที่เหลือ`].join("\n"), tone: "warn", confirmText: "ตกลง ทำต่อ", cancelText: "กลับไปแก้" });
      if (!ok) return;
    }
    const idxMap = new Map();
    if (direct.length || fxE.length) {
      let np = plan;
      if (direct.length) { const r = buildDirect(direct); if (r.errs.length) { await askConfirm({ title: "บันทึกไม่ได้", message: r.errs.join("\n"), tone: "warn", confirmText: "ตกลง", cancelText: "ปิด" }); return; } np = r.np; }
      if (fxE.length) {
        const subs = { ...np.bom.subs }; const cl = new Set();
        for (const e of fxE) { const pk = e.owner + "|" + e.idx; if (idxMap.has(pk)) continue; const src = fxLine(e.owner, e.idx); if (!src || !subs[e.owner]) continue;
          if (!cl.has(e.owner)) { subs[e.owner] = { ...subs[e.owner], items: (subs[e.owner].items || []).map((x) => [...x]) }; cl.add(e.owner); }
          subs[e.owner].items.push([src[0], src[1], src[2]]); idxMap.set(pk, subs[e.owner].items.length - 1); }
        np = { ...np, bom: { ...np.bom, subs } };
      }
      if (onSaveDirect) { setBusy(true); try { await onSaveDirect(np); } finally { setBusy(false); } }
    }
    const chg = {}, bchg = {}, matChg = []; const adds = []; const badds = [];
    // เปลี่ยนเบอร์ของเบอร์ที่ปล่อยตรง ๆ → ยกเลิกเบอร์เดิม + เพิ่มเบอร์ใหม่ (ค่าเดิม) · เบอร์ใหม่ซ้ำกับที่มีในใบ = ไม่ให้
    const nd = rest.some((e) => e.rc && !e.occ.length) ? needOf(plan) : null;
    if (nd) {
      const dup = rest.filter((e) => e.rc && !e.occ.length && [...nd.parts, ...nd.subs].some((x) => NC(x.code).replace(/\s+/g, "") === NC(e.to).replace(/\s+/g, "") && !x.cancelled));
      if (dup.length) { await askConfirm({ title: "เปลี่ยนเบอร์ไม่ได้", message: dup.map((e) => `${e.from} → ${e.to}: ${e.to} มีอยู่ในใบนี้แล้ว — แก้จำนวนของ ${e.to} แล้วยกเลิก ${e.from} แทน`).join("\n"), tone: "warn", confirmText: "ตกลง", cancelText: "ปิด" }); return; }
    }
    for (const e of rest) {
      if (e.nt) { adds.push({ kind: e.kind, code: e.code, d: e.d, qty: String(e.q), l: e.l == null ? "" : String(e.l), inv: e.inv, dest: e.dest, procs: e.procs, u: "pcs.", ...(e.cat ? { cat: e.cat } : {}) }); continue; }
      if (e.nw) { badds.push({ scope: e.scope, owner: e.owner, kind: e.kind === "sub" ? "sub" : "part", code: e.code, qty: String(e.q), d: e.d }); continue; }
      if (e.rc && !e.occ.length) {
        const src = (e.kind === "sub" ? nd.subs : nd.parts).find((x) => NC(x.code) === NC(e.code)) || {};
        const tqE = rest.find((x) => x.tq && x.kind === e.kind && NC(x.code) === NC(e.code));
        chg[`${e.kind}|${e.code}`] = { type: "cancel" };
        adds.push({ kind: e.kind === "sub" ? "sub" : "part", code: String(e.to).trim().toUpperCase(), d: src.d || "", qty: String(tqE ? tqE.to : src.qty ?? ""), l: src.l != null ? String(src.l) : "", inv: src.inv || "", dest: src.dest || "CUTTING", procs: (Array.isArray(src.procs) ? src.procs[0] : src.procs) || "ยิง", u: "pcs.",
          note: `แทน ${e.code} — ใช้จำนวนเดิม และยกเลิก ${e.code} ให้แล้ว (ไม่เปลี่ยน: ลบแถวนี้ + เอาการยกเลิกออกที่แท็บ${e.kind === "sub" ? "ซับ" : "พาร์ท"})` });
        continue;
      }
      if (e.tq && rest.some((x) => x.rc && !x.occ.length && x.kind === e.kind && NC(x.code) === NC(e.code))) continue;   // จำนวนใหม่ไปอยู่กับเบอร์ใหม่แล้ว
      if (e.attr) { matChg.push({ id: `${NC(e.code)}|${e.f === "m" ? "mat" : "len"}`, code: e.code, kind: e.kd === "sub" ? "sub" : "part", field: e.f === "m" ? "mat" : "len", from: e.from === "" ? "—" : e.from, to: e.to, file: "", on: true }); continue; }
      if (e.tq) { chg[`${e.kind}|${e.code}`] = { type: "qty", qty: String(e.to) }; continue; }
      if (e.rc) { for (const o of e.occ) bchg[`${o.scope}|${o.owner}|${o.idx}`] = { type: "replace", newCode: e.to, qty: String(o.q) }; continue; }
      const k = `${e.scope}|${e.owner}|${idxMap.get(e.owner + "|" + e.idx) ?? e.idx}`;
      if (e.f === "code") bchg[k] = { type: "replace", newCode: e.to, qty: String(e.q ?? e.before) };
      else if (!bchg[k]) bchg[k] = { type: "qty", qty: String(e.to) };
    }
    clear();
    if (!Object.keys(chg).length && !Object.keys(bchg).length && !matChg.length && !adds.length && !badds.length) return;
    const firstB = Object.keys(bchg)[0] || (badds[0] ? `${badds[0].scope}|${badds[0].owner}` : null);
    onModify({ chg, bchg, matChg, ...(adds.length ? { adds } : {}), ...(badds.length ? { badds } : {}), ...(firstB ? { bscope: firstB.split("|")[0], bowner: firstB.split("|")[1] } : {}) });
  }
  // ★ 2026-11-12 R8: มีที่แก้ค้าง (ยังไม่กดบันทึก) แล้วรีเฟรช / ปิดแท็บ → เบราว์เซอร์ถามก่อน (เดิมหายเงียบ)
  const dirty = list.length > 0 || nBad > 0;
  useEffect(() => {
    if (!dirty) return undefined;
    const leave = (e) => { e.preventDefault(); e.returnValue = ""; return ""; };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  const barEl = list.length || nBad ? (
    <div className="rt-pickbar rt-edbar" role="region" aria-label="ที่แก้ค้างไว้">
      <span><b>แก้ {nf(list.length)} จุด · ยังไม่ได้บันทึก</b>{nBad ? <b className="rl-errtxt"> · แถวที่เพิ่มยังไม่ครบ {nf(nBad)} แถว</b> : null}
        <small>{list.slice(0, 3).map(lineOf).join(" · ")}{list.length > 3 ? ` · อีก ${list.length - 3}` : ""} · Ctrl+Z = ย้อนทีละช่อง</small></span>
      <button type="button" className="btn btn-ghost btn-sm" onClick={clear}>ยกเลิกที่แก้</button>
      {onSaveDirect ? <button type="button" className="btn btn-sm bm-nom" disabled={busy} onClick={saveDirect} title="บันทึกตรง ๆ — ไม่มีเลข M · ไม่ลงประวัติ Modify · Ctrl+Z ย้อนได้">{busy ? "กำลังบันทึก…" : "บันทึก (ไม่นับ Modify)"}</button> : null}
      {onModify ? <button type="button" className="btn btn-accent" disabled={busy} onClick={saveAsM}>บันทึกเป็น {modVer(nextModNo(plan))} →</button> : null}
    </div>) : null;
  const qCellOf = (r, uniq, shown) => eCell(r, "q", uniq, shown);
  // ยกเลิกลูก 1 บรรทัด → เปิด Modify (ยกเลิกต้องมีเลข M — ลดในล็อตที่ปล่อยแล้วให้)
  const cancelLine = onModify ? (r) => onModify({ chg: {}, bchg: { [okey(r)]: { type: "cancel" } }, matChg: [], bscope: r.own.scope, bowner: r.own.owner }) : null;
  // ช่องของแถวใหม่ (ร่าง) — ReleaseBom วางในตารางแทนช่องปกติ
  const draftCell = (d, k) => {
    const bad = draftBad(d);
    if (k === "code" && d.top) return <span className="bm-draft-code">{(d.kinds || []).length > 1 ? <select className="select rw-cellsel" value={d.kind} onChange={(e) => setDraft(d.id, { kind: e.target.value })} aria-label="ชนิดเบอร์ใหม่">{d.kinds.map((x) => <option key={x} value={x}>{KN[x]}</option>)}</select> : null}
      <input className={`input bm-in ${bad && bad !== "ใส่เบอร์" && !/จำนวน|ความยาว/.test(bad) ? "bad" : ""}`} autoFocus={!d.code} value={d.code} placeholder="เบอร์ *" onChange={(e) => setDraft(d.id, { code: e.target.value.toUpperCase() })} aria-label={`เบอร์${KN[d.kind] || ""}ใหม่`} title={bad || ""} />
      <span className="rw-pill mod" title={`${KN[d.kind] || ""}ใหม่ของใบนี้ — ยังไม่บันทึก${bad ? ` · ${bad}` : ""}`}>เพิ่ม</span>
      <button type="button" className="rw-x" tabIndex={-1} onClick={() => delDraft(d.id)} aria-label={`ลบแถวใหม่ ${d.code || ""}`}>×</button></span>;
    if (k === "code") return <span className="bm-draft-code"><select className="select rw-cellsel" value={d.kind} onChange={(e) => setDraft(d.id, { kind: e.target.value })} aria-label="ชนิดลูกใหม่"><option value="part">พาร์ท</option><option value="sub">ซับ</option></select>
      <input className="input bm-in" autoFocus={!d.code} value={d.code} placeholder="เบอร์ *" onChange={(e) => setDraft(d.id, { code: e.target.value.toUpperCase() })} aria-label={`เบอร์ลูกใหม่ใน ${d.owner}`} />
      <span className="rw-pill mod" title={`ลูกใหม่ใน${d.scope === "panel" ? "แผง" : "ซับ"} ${d.owner} — ยังไม่บันทึก`}>เพิ่ม</span>
      <button type="button" className="rw-x" tabIndex={-1} onClick={() => delDraft(d.id)} aria-label={`ลบแถวใหม่ ${d.code || ""}`}>×</button></span>;
    if (k === "d") return <input className="input bm-in" value={d.d} placeholder="Description" onChange={(e) => setDraft(d.id, { d: e.target.value })} aria-label={`Description ${d.code || (d.top ? "เบอร์ใหม่" : "ลูกใหม่")}`} />;
    if (k === "l") return <input className={`input bm-in num ${bad === "ความยาวไม่ถูกต้อง" ? "bad" : ""}`} inputMode="decimal" value={d.l ?? ""} placeholder="ยาว" onChange={(e) => setDraft(d.id, { l: e.target.value })} aria-label={`ความยาว ${d.code || "เบอร์ใหม่"}`} />;
    if (k === "inv") return d.kind === "sub" ? null : <input className="input bm-in" value={d.inv ?? ""} placeholder="INV" onChange={(e) => setDraft(d.id, { inv: e.target.value.toUpperCase() })} aria-label={`วัสดุ ${d.code || "เบอร์ใหม่"}`} />;
    if (k === "q") return <input className={`input bm-in num ${bad && /จำนวน/.test(bad) ? "bad" : ""}`} inputMode="decimal" value={d.q} placeholder={d.top ? "ทั้งใบ *" : "จำนวน *"} onChange={(e) => setDraft(d.id, { q: e.target.value })} aria-label={`${d.top ? "จำนวนทั้งใบ" : "ต่อชุด"} ${d.code || (d.top ? "เบอร์ใหม่" : "ลูกใหม่")}`} title={bad || ""} />;
    return null;
  };
  return { canEdit, eCell, qCellOf, tableClick, barEl, count: list.length + nBad, clear, addDraft, delDraft, drafts, draftCell, draftBad, cancelLine };
}

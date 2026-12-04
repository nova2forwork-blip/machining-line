// ══════════════════════════════════════════════════════════════════════════
// BOM — แผงนี้ใช้อะไรบ้าง · ซับซ้อนกับอะไร · ตัดจากเศษได้ไหม
//   ซ้าย: รายการแบบแผง (เรียง/ค้นหาได้)    ขวา: 3 มุมมอง
//     โครงสร้าง = แผง → ซับ 1 → ซับ 2 → พาร์ท (พับ/ขยายได้)  ·  รวมเบอร์ = เบอร์เดียวกันรวมกัน + ใช้ในซับไหนบ้าง  ·  ตารางเต็ม = แบบชีต BOM ใน Excel (กดหัวคอลัมน์เรียงได้)
//   SUM QTY = จำนวนต่อชุด × (ซับชั้นบน ๆ) × จำนวนแผงแบบนั้น (ตรงกับ Sum Quantity ใน Excel)
//   เศษ: ไล่ตัดตามลำดับแผงในใบนี้ — เบอร์ MATERIAL (INV) ตรงกัน ใช้เศษที่เหลือ ≥ ความยาวที่ต้องตัด (+รอยตัด) ก่อนเปิดเส้นใหม่ · เศษ ≥ 500 มม. เก็บไว้ใช้ต่อ
// ══════════════════════════════════════════════════════════════════════════
import { Fragment, useMemo, useState } from "react";
import { effMatOv, NC, ncmp, nf, nlen, findKey, stockLen, sheetStockOf, KERF, addrKey, destLabel, explodeLines, floorsOf, floorKey } from "./releaseCore.js";
import { Pill, ModQty, SUB_SHORT, ModTag } from "./releaseUi.jsx";
import { XTable } from "./xtable.jsx";
import { useRowMenu } from "./RowMenu.jsx";

const PAGE = 300;
const MIN_OFFCUT = 500;
const has = (q, ...xs) => !q || xs.some((x) => String(x || "").toUpperCase().includes(q));

// แตก BOM ของแบบแผงเป็นแถว (ลำดับตามไฟล์) พร้อมจำนวนต่อแผง
// root (ไม่บังคับ) = รายการชั้นบนสุดที่ "ไม่ใช่แผง" — ใช้กับซับ / พาร์ทที่ปล่อยตรง (picks): แถวชั้นบนแก้ในตารางไม่ได้ (ไม่ได้อยู่ในรายการของใคร) ส่วนลูกของซับแก้ได้ตามปกติ
export function rowsOfType(plan, unit, root = null) {
  const pk = root ? unit : findKey(plan.bom.panels, unit); if (!pk) return [];
  const out = [];
  // ★ 2026-11-12 ผู้ใช้: "ให้ข้อมูลลิงก์กันถูกต้อง" → BOM ใช้ค่าที่มีผลจริงเหมือน Total Part / Total Mat.: วัสดุที่เปลี่ยน (matOv) · ความยาวที่ Modify เปลี่ยน (lenOv)
  const mOv = (c) => { const mo = effMatOv(plan); const k = findKey(mo, c); const o = k ? mo[k] : null; return o && String(o.to || "").trim() ? o : null; };
  const lOv = (c) => { const k = findKey(plan.lenOv || {}, c); const o = k ? plan.lenOv[k] : null; return o && Number(o.to) > 0 ? Number(o.to) : null; };
  // ★ 2026-11-12 แต่ละแถวรู้ว่าอยู่ในรายการของใคร (own = แผง/ซับเจ้าของ · oi = ลำดับในรายการ) — ใช้แก้จำนวนต่อชุดในตาราง BOM
  // ★ 2026-11-12 S3: ซับแตกบรรทัดแบบเดียวกับ Total Part / Total Mat (explodeLines = BOM ระบบ + สกรู/ยาง/กระจกที่มีแต่ใน PDF ซับ)
  //   เดิมเดินแค่ sub.items → BOM ขาดบางเบอร์ (A10044 P-007: 375SD 52 แทน 60 · 11 เบอร์ไม่มีแถว) · บรรทัดที่มาจาก PDF แก้ในตารางไม่ได้ (ไม่มีใน BOM ระบบ)
  const walk = (items, path, mult, seen, scope, owner, nOwn = (items || []).length) => {
    (items || []).forEach((it, oi) => {
      // ★ 2026-12-03 ผู้ใช้: "ช่องข้างบนแก้ได้ แต่ตั้งแต่ช่องนี้ไม่ให้แก้" (สกรู / ยางในซับ ที่มาจากแบบในคลัง) → บรรทัดที่มีแต่ใน full ก็แก้ได้ (fx = ย้ายเข้า BOM ระบบตอนบันทึก — bomEdit.jsx)
      const own = oi < nOwn ? { scope, owner, oi } : scope === "sub" ? { scope, owner, oi, fx: true } : null;
      const [t, c, qq] = it;
      const cx = (it[4] || "") === "ยกเลิก"; const ed = { cx, ver: it[5] || "", q0: it[6] != null && it[6] !== qq ? it[6] : null, to: cx ? it[7] || "" : "", add: it[8] === "add" };
      if (cx) {   // ลูกที่ถูก Modify ยกเลิก/แทนที่ — โชว์สีแดง ไม่นับยอด ไม่แตกต่อ
        const k = t === "sub" ? findKey(plan.bom.subs, c) : findKey(plan.bom.parts, c); const dd = (t === "sub" ? plan.bom.subs : plan.bom.parts)[k] || {};
        out.push({ i: out.length, path, depth: path.length, code: c, kind: t === "sub" ? "sub" : dd.k === "hw" ? "hw" : "part", d: dd.d || "", l: dd.l ?? null, h: null, f: dd.f || "", m: t === "sub" ? "" : dd.m || "", q: it[6] != null ? it[6] : qq, per: 0, uom: "pcs.", own, ...ed });
        return;
      }
      if (t === "sub") {
        const sk = findKey(plan.bom.subs, c); const sd = sk ? plan.bom.subs[sk] : {};
        out.push({ i: out.length, path, depth: path.length, code: c, kind: "sub", d: sd.d || "", l: lOv(c) ?? sd.l ?? null, h: null, f: sd.f || "", m: "", rev: sd.rev || "", q: qq, per: mult * qq, own, ...ed });
        if (sk && !seen.has(sk)) walk(explodeLines(sd), [...path, c], mult * qq, new Set([...seen, sk]), "sub", sk, (sd.items || []).length);
      } else {
        const pd = plan.bom.parts[findKey(plan.bom.parts, c)] || {};
        const hw = pd.k === "hw";
        const mo = hw ? null : mOv(c);
        out.push({ i: out.length, path, depth: path.length, code: c, kind: hw ? "hw" : "part", d: pd.d || "", l: lOv(c) ?? pd.l ?? null, h: pd.h ?? null, bw: pd.bw ?? null, bh: pd.bh ?? null, f: pd.f || "", m: hw ? "" : mo ? String(mo.to).trim().toUpperCase() : pd.m || "", ml: mo && Number(mo.ml) > 0 ? Number(mo.ml) : mo ? null : pd.ml ?? null, inv: pd.binv || "", rev: pd.rev || "", q: qq, per: mult * qq, uom: hw ? pd.u || "pcs." : "pcs.", own, ...ed });
      }
    });
  };
  if (root) walk(root, [], 1, new Set(), "pick", unit, 0);
  else walk(plan.bom.panels[pk].items, [], 1, new Set(), "panel", pk);
  return out;
}

// ความยาวเศษที่ใช้ แบบ Excel: ความยาวเดียว → "2,300" · หลายความยาว → "2300(1), 2100(1)"
// ★ เส้นเต็ม ↔ เศษ: แถวที่ตัดจากเศษ → บอกว่าเศษมาจากเส้นเต็มของแถวไหน · แถวที่เปิดเส้นเต็ม → บอกว่าเศษที่เหลือไปใช้ที่แถวไหน
const cutFlow = (c) => {
  if (!c) return { from: [], to: [] };
  const fmt = (m) => [...m.entries()].map(([k, n]) => `${k === c.label ? "แถวนี้" : k}${n > 1 ? ` ×${nf(n)}` : ""}`);
  return { from: c.reuse ? fmt(c.srcs) : [], to: fmt(c.outs) };
};
const groupLens = (arr) => { const m = new Map(); for (const v of arr) m.set(v, (m.get(v) || 0) + 1); return [...m.entries()].sort((a, b) => b[0] - a[0]).map(([l, n]) => `${nf(l)}(${n})`).join(", "); };
// ★ 2026-11-12 ผู้ใช้: "ถ้าหลายจำนวนต้องมี () ถ้ามีอันเดียวไม่ต้องมี" → ช่อง Material Length: มีค่าเดียว = ไม่มีวงเล็บ · หลายค่า = ทุกค่ามี (จำนวน)
//   เส้นเต็มตัวดำก่อน แล้วตามด้วยเศษตัวแดง · ขึ้นบรรทัดใหม่ทุก 6 ค่า
const matLenCell = (c) => {
  const items = [...(c.fresh ? [{ l: c.stock, n: c.fresh, full: true }] : []), ...[...c.lens.entries()].sort((a, b) => b[0] - a[0]).map(([l, n]) => ({ l, n, full: false }))];
  const one = items.length === 1;
  const el = items.map((x, i) => <span key={i} className={x.full ? "xl-fresh" : "rt-waste"}>{nf(x.l)}{one ? "" : `(${nf(x.n)})`}{i < items.length - 1 ? ", " : ""}</span>);
  const lines = []; for (let i = 0; i < el.length; i += 6) lines.push(<div key={i} style={{ whiteSpace: "nowrap" }}>{el.slice(i, i + 6)}</div>);
  return lines.length > 1 ? lines : el;
};
const wasteLens = (c) => { const e = [...c.lens.entries()].sort((a, b) => b[0] - a[0]); return e.length === 1 ? nf(e[0][0]) : e.map(([l, n]) => `${l}(${n})`).join(", "); };
// ★ 2026-11-11 ผู้ใช้: "ให้ตัดบรรทัดละ 6" → ความยาวเศษหลายค่า ขึ้นบรรทัดใหม่ทุก 6 ค่า (บนจอ · Excel ยังเป็นบรรทัดเดียว)
const wasteLines = (c) => {
  const parts = wasteLens(c).split(", "); if (parts.length <= 6) return parts.join(", ");
  const out = []; for (let i = 0; i < parts.length; i += 6) out.push(parts.slice(i, i + 6).join(", ") + (i + 6 < parts.length ? "," : ""));
  return out.map((t, i) => <div key={i} style={{ whiteSpace: "nowrap" }}>{t}</div>);
};
export function BomView({ plan, need, ed }) {
  // ★ 2026-11-12 ผู้ใช้: "BOM ให้แก้ได้ · ตอนบันทึกให้เลือกเป็น M หรือไม่ M ก็ได้"
  //   คลิกช่อง "ต่อชุด" / QUANTITY → พิมพ์ทับ · ที่แก้ค้างนับที่แถบล่าง → [บันทึก (ไม่นับ Modify)] แก้ BOM ตรง ๆ  หรือ  [บันทึกเป็น M-00x] เปิดหน้า Modify (แท็บ BOM) พร้อมรายการ
  //   ไม่นับ Modify ได้เฉพาะเมื่อยอดใหม่ไม่ต่ำกว่าที่ปล่อยไปแล้ว — ต่ำกว่า = ต้องเป็น M (ระบบลด/ยกเลิกในล็อตให้)
  // ★ 2026-11-12 (รอบ 2) ผู้ใช้: "ให้แก้ได้ทุกอย่าง ยกเว้น wast" → ตารางเต็ม: PART NO. · DESCRIPTION · LENGTH · FINISH · MATERIAL · QUANTITY
  //   ค่าที่คำนวณเอง (WAST · MATERIAL LENGTH · SUM · จำนวนแผง) แก้ไม่ได้ · รายละเอียด / ยาว / FINISH / MATERIAL เป็นของเบอร์ (แก้ที่เดียวมีผลทุกแผง)
  // ★ 2026-11-12 ตัวแก้ย้ายไปไว้ที่ bomEdit.jsx (ใช้ร่วมกับทุกตารางในของในใบ · แถบบันทึกอยู่ที่ TotalsSection)
  const { canEdit, eCell } = ed;
  // ★ 2026-12-04 ผู้ใช้: "ให้คลิกขวา เพิ่มแถว ได้ไหม" (ตาราง BOM) — คลิกขวาที่แถว → เพิ่มลูกใหม่ (แถวว่างต่อจากแถวนั้น พิมพ์ได้เลย) / แก้ต่อชุด / ยกเลิกลูก
  const menu = useRowMenu();
  const subKeyOf = (r) => (r.kind === "sub" && !r.cx ? findKey(plan.bom.subs, r.code) : null);
  const rowMenu = (r, unit, anchor) => (e) => {
    if (!canEdit || !ed.addDraft) return null;
    if (r.draft) { const d = r.draft; return [
      { icon: "＋", label: "เพิ่มแถวใต้นี้", onClick: () => ed.addDraft({ scope: d.scope, owner: d.owner, anchor, path: d.path, depth: d.depth }) }, "-",
      { icon: "×", label: "ลบแถวนี้", danger: true, onClick: () => ed.delDraft(d.id) }]; }
    const tr = e.currentTarget;
    const o = r.own && (r.own.scope === "panel" || r.own.scope === "sub") ? r.own : null;
    const sk = subKeyOf(r);
    const items = [];
    if (o) items.push({ icon: "＋", label: `เพิ่มลูกใหม่ใน${o.scope === "panel" ? "แผง" : "ซับ"} ${o.owner} (แถวใต้นี้)`, onClick: () => ed.addDraft({ scope: o.scope, owner: o.owner, anchor, path: r.path, depth: r.depth }) });
    if (sk) items.push({ icon: "＋", label: `เพิ่มลูกใหม่ในซับ ${sk}`, onClick: () => ed.addDraft({ scope: "sub", owner: sk, anchor, path: [...r.path, r.code], depth: r.depth + 1 }) });
    if (!items.length) return null;
    if (o && !r.cx) {
      items.push("-", { head: r.code });
      const qb = tr && tr.querySelector('.bm-qbtn[aria-label^="ต่อชุด "]');
      if (qb) items.push({ label: "แก้จำนวนต่อชุด", onClick: () => qb.click() });
      if (ed.cancelLine && !o.fx) items.push({ label: "ยกเลิกลูกนี้ (เปิด ✎ Modify)", danger: true, onClick: () => ed.cancelLine(r) });
    }
    return items;
  };
  // แถวร่าง (ลูกใหม่ที่ยังไม่บันทึก) แทรกต่อจากแถวที่คลิกขวา · ไม่เจอแถวนั้น (ค้นหา / เปลี่ยนแบบแผง) = ต่อท้ายของแผงเดียวกัน
  const withDrafts = (rows, unitOf) => {
    if (!ed.drafts || !ed.drafts.length) return rows;
    const by = new Map(); for (const d of ed.drafts) (by.get(d.anchor) || by.set(d.anchor, []).get(d.anchor)).push(d);
    const mk = (d, u) => ({ draft: d, i: "d" + d.id, unit: u, pdesc: "", n: 0, path: d.path || [], depth: d.depth || 0, kind: d.kind, code: d.code, d: d.d, q: 0, per: 0, sum: 0, l: null, h: null, f: "", m: "", rev: "" });
    const out = []; const used = new Set();
    for (const r of rows) { out.push(r); const k = `${unitOf(r)}#${r.i}`; for (const d of by.get(k) || []) { out.push(mk(d, unitOf(r))); used.add(d.id); } }
    for (const d of ed.drafts) if (!used.has(d.id) && String(d.anchor || "").split("#")[0] && rows.some((r) => unitOf(r) === String(d.anchor).split("#")[0])) out.push(mk(d, String(d.anchor).split("#")[0]));
    return out;
  };
  const draftCols = (cols) => cols.map((c) => ({ ...c, td: (r, i) => {
    if (!r.draft) return c.td(r, i);
    const d = r.draft;
    if (c.k === "code") return <td className="mono code kid bm-draft" style={c.pad ? { paddingLeft: 8 + (d.depth || 0) * 18 + 22 } : undefined}>{ed.draftCell(d, "code")}</td>;
    if (c.k === "d") return <td className="desc bm-draft">{ed.draftCell(d, "d")}</td>;
    if (c.k === "q") return <td className="r bm-draft">{ed.draftCell(d, "q")}</td>;
    if (c.k === "unit") return <td className="pn rw-muted">{r.unit}</td>;
    if (c.k === "s1") return <td className="mono rw-muted">{d.path?.[0] || ""}</td>;
    if (c.k === "s2") return <td className="mono rw-muted">{d.path?.[1] || ""}</td>;
    if (c.k === "um" || c.k === "pum") return <td className="rw-muted">{c.k === "pum" ? "" : d.kind === "sub" ? "SET" : "PCS"}</td>;
    return <td />; } }));
  const qCell = (r, unitN) => eCell(r, "q", unitN, r.cx ? <span className="rl-cxq">{nlen(r.q)}</span> : r.q0 != null ? <ModQty orig={r.q0} cur={r.q} ver={r.ver} /> : nlen(r.q));
  // ★ 2026-11-12 ผู้ใช้: "ให้เป็นดรอปเลือกหรือพิมพ์เลือก · แสดงทั้งหมดก่อน · ตารางชิดขอบ" → ไม่มีรายการด้านซ้าย · เริ่มที่ทุกแบบแผง
  const [sel, setSel] = useState("__ALL__");   // "__ALL__" = ทุกแบบ
  const [pickTxt, setPickTxt] = useState(null);   // ข้อความที่กำลังพิมพ์ในช่องเลือกแบบแผง (null = โชว์ตัวที่เลือก)
  // ★ 2026-12-01 ผู้ใช้: "BOM ต้นไม้ดูยาก" · "เอาอันเดิมมาปรับดีกว่า" (ชี้ที่ตารางเต็ม) → เปิดมาเป็น "ตารางเต็ม" · จำมุมมองล่าสุดในเครื่อง
  const [view, setViewRaw] = useState(() => { try { const v = localStorage.getItem("bm-view"); return v === "tree" || v === "merge" || v === "table" ? v : "table"; } catch { return "table"; } });
  const setView = (v) => { setViewRaw(v); try { localStorage.setItem("bm-view", v); } catch { /* ignore */ } };
  // ★ 2026-12-01 ดู BOM ทีละชั้น (เหมือนชีต L13 / L14 ในไฟล์ Release): จำนวนแผง / ยอดรวม / การคิดเศษ = เฉพาะแผงของชั้นนั้น · "" = ทุกชั้น
  const [floor, setFloor] = useState("");
  const [q, setQ] = useState("");
  const [lq, setLq] = useState("");
  // ★ 2026-11-10 รายการแบบแผงด้านซ้าย: แคบ บรรทัดเดียว · พับได้ (พับ = เลือกแบบแผงจาก dropdown เหนือตาราง) — จำไว้
  const [listOff, setListOffRaw] = useState(() => { try { return localStorage.getItem("bm-list-off") === "1"; } catch { return false; } });
  const setListOff = (v) => { setListOffRaw(v); try { localStorage.setItem("bm-list-off", v ? "1" : ""); } catch { /* ignore */ } };
  const [lsort, setLsort] = useState({ k: "unit", d: 1 });
  const [sort, setSort] = useState({ k: "", d: 1 });
  const [closed, setClosed] = useState(() => new Set());
  const [limit, setLimit] = useState(PAGE);
  // ★ 2026-11-12 ผู้ใช้: "ทำเป็นตารางเหมือน Excel · SUB-01 SUB-02 ยังอยู่ · ตัวคำนวณเศษให้ย่อ-ขยายได้" — จำไว้ในเครื่อง
  const [wasteOn, setWasteOnRaw] = useState(() => { try { return localStorage.getItem("bm-waste-on") === "1"; } catch { return false; } });
  const setWasteOn = (v) => { setWasteOnRaw(v); try { localStorage.setItem("bm-waste-on", v ? "1" : ""); } catch { /* ignore */ } };

  const model = useMemo(() => {
    const unitsAll = (plan.units || []).filter((u) => !need.cancelledAddr[addrKey(u.addr)] && String(u.unit || "").trim());
    const floors = floorsOf(unitsAll).filter((x) => x.f);
    const fl = floor && floors.some((x) => x.f === floor) ? floor : "";
    const units = fl ? unitsAll.filter((u) => floorKey(u) === fl) : unitsAll;
    const cnt = new Map(); for (const u of units) { const k = String(u.unit).trim(); cnt.set(k, (cnt.get(k) || 0) + 1); }
    const types = new Map();
    for (const [unit, n] of cnt) {
      const rows = rowsOfType(plan, unit); const pk = findKey(plan.bom.panels, unit);
      types.set(unit, { unit, n, has: !!pk, desc: pk ? plan.bom.panels[pk].d || "" : "", rows, off: 0, fresh: 0 });
    }
    // ★ 2026-11-18 ผู้ใช้: "BOM ของใบ เฉพาะซับ / พาร์ท ว่าง ควรแสดงลูกของซับ" — ซับ / พาร์ทที่ปล่อยตรง (plan.picks) ไม่ได้อยู่ในแผง จึงไม่เคยขึ้นแท็บ BOM
    //   → ซับที่ปล่อยตรง 1 เบอร์ = 1 "แบบ" (จำนวน = จำนวน SET) แตกลูกเหมือนซับในแผง · พาร์ทที่ปล่อยตรงรวมเป็นแบบ "พาร์ทปล่อยตรง"
    const vunits = [];
    const live = (list, c) => { const n0 = (list || []).find((x) => NC(x.code) === NC(c)); return !n0 || !n0.cancelled; };
    // ซับ / พาร์ทที่ปล่อยตรงไม่มีชั้น → แสดงเฉพาะตอนดูทุกชั้น
    for (const pk0 of (fl ? [] : plan.picks || []).filter((x) => x.kind === "sub" && Number(x.qty) > 0 && live(need.subs, x.code))) {
      const sk = findKey(plan.bom.subs, pk0.code) || pk0.code; if (types.has(sk)) continue; const n = Math.round(Number(pk0.qty));
      types.set(sk, { unit: sk, n, has: !!findKey(plan.bom.subs, pk0.code), desc: `${(plan.bom.subs[sk] || {}).d || ""} · ซับปล่อยตรง`.replace(/^ · /, ""), rows: rowsOfType(plan, sk, [["sub", sk, 1]]), off: 0, fresh: 0, pick: "sub" });
      for (let i = 0; i < n; i++) vunits.push({ unit: sk });
    }
    { const direct = (fl ? [] : plan.picks || []).filter((x) => x.kind !== "sub" && Number(x.qty) > 0 && live(need.parts, x.code));
      if (direct.length) { const U0 = "พาร์ทปล่อยตรง"; types.set(U0, { unit: U0, n: 1, has: true, desc: "พาร์ทที่ปล่อยตรง ไม่ได้อยู่ในแผง / ซับ", rows: rowsOfType(plan, U0, direct.map((x) => ["part", findKey(plan.bom.parts, x.code) || x.code, Number(x.qty)])), off: 0, fresh: 0, pick: "part" }); vunits.push({ unit: U0 }); } }
    // ไล่ตัดตามลำดับแผง: ใช้เศษที่ MATERIAL ตรงกันก่อน
    const pool = new Map(); const opened = [];   // material → [{ rem, from }]
    for (const u of [...units, ...vunits]) {
      const T = types.get(String(u.unit).trim());
      for (const r of T.rows) {
        // ★ 2026-11-30 งานแผ่น (DEVELOP SIZE / รหัสแผ่น) ไม่ได้ตัดจากเส้น → ไม่คิดเศษ / เส้นใหม่ · โชว์ขนาดแผ่นแทน Stock L
        if (r.kind === "part") { const sh = sheetStockOf(r.m, r.bw, plan.projectId); if (sh) { r.sheet = sh; continue; } }
        if (r.kind !== "part" || !r.m || !(r.l > 0)) continue;
        const stock = stockLen(r.m, r.ml, plan.projectId).len; const need1 = r.l + KERF;
        const n = Math.round(r.per); if (!(n > 0)) continue;
        r.cut = r.cut || { reuse: 0, fresh: 0, src: "", lens: new Map(), stock, over: stock + 1e-6 < r.l, srcs: new Map(), outs: new Map(), label: `${T.unit} · ${r.code}` };
        const bars = pool.get(r.m) || pool.set(r.m, []).get(r.m);
        for (let k = 0; k < n; k++) {
          let bi = -1;
          for (let b = 0; b < bars.length; b++) if (bars[b].rem + 1e-6 >= need1 && (bi < 0 || bars[b].rem < bars[bi].rem)) bi = b;
          if (bi >= 0) { const was = Math.round(bars[bi].rem); { const sb = bars[bi]; r.cut.srcs.set(sb.from, (r.cut.srcs.get(sb.from) || 0) + 1); if (sb.row && sb.row !== r) sb.row.cut.outs.set(r.cut.label, (sb.row.cut.outs.get(r.cut.label) || 0) + 1); } r.cut.lens.set(was, (r.cut.lens.get(was) || 0) + 1); bars[bi].rem -= need1; r.cut.reuse++; if (!r.cut.src) r.cut.src = `${bars[bi].from} (เหลือก่อนตัด ${nf(bars[bi].rem + need1)} มม.)`; T.off++; if (bars[bi].rem < MIN_OFFCUT) bars.splice(bi, 1); }
          else { r.cut.fresh++; T.fresh++; const rem = stock - need1; const bar = { rem, from: `${T.unit} · ${r.code}`, row: r }; opened.push(bar); if (rem >= MIN_OFFCUT) bars.push(bar); }
        }
      }
    }
    // ★ 2026-11-12 ผู้ใช้: "ตอนขยายให้บอกทั้งหมด" → เศษที่เหลือสุดท้ายของเส้นเต็มที่แถวนี้เปิด (ยังไม่ถูกใช้ต่อ) · < 500 มม. = เศษทิ้ง
    for (const bar of opened) { const c = bar.row.cut; const v = Math.max(0, Math.round(bar.rem)); (v >= MIN_OFFCUT ? (c.left = c.left || []) : (c.scrap = c.scrap || [])).push(v); }
    for (const T of types.values()) {
      T.subs = new Set(T.rows.filter((r) => !r.cx && r.kind === "sub").map((r) => r.code)).size;
      T.parts = new Set(T.rows.filter((r) => !r.cx && r.kind === "part").map((r) => r.code)).size;
      T.hw = new Set(T.rows.filter((r) => !r.cx && r.kind === "hw").map((r) => r.code)).size;
      T.pcs = T.rows.filter((r) => r.kind === "part").reduce((a, r) => a + r.per * T.n, 0);
    }
    return { types, total: units.length + vunits.length, floors, floor: fl };
  }, [plan.bom, plan.units, plan.picks, need, floor]);

  const list = useMemo(() => {
    let a = [...model.types.values()].filter((t) => has(lq.trim().toUpperCase(), t.unit, t.desc));
    const f = { unit: (x, y) => ncmp(x.unit, y.unit), n: (x, y) => x.n - y.n, rows: (x, y) => x.rows.length - y.rows.length, off: (x, y) => x.off - y.off }[lsort.k];
    a.sort((x, y) => f(x, y) * lsort.d || ncmp(x.unit, y.unit)); return a;
  }, [model, lq, lsort]);
  const ALL = sel === "__ALL__";
  // ★ 2026-11-18 หน่วยของ "แบบ" ในแท็บ BOM: แผง = แผง · ซับที่ปล่อยตรง = ชุด · กลุ่มพาร์ทปล่อยตรง = รายการ (เดิมเรียก "แผง" ทุกอย่าง)
  const uw = (t) => (t && t.pick === "sub" ? "ชุด" : t && t.pick === "part" ? "รายการ" : "แผง");
  const uwAll = [...model.types.values()].some((t) => t.pick) ? ([...model.types.values()].every((t) => t.pick) ? "ชุด" : "แผง / ชุด") : "แผง";
  const cur = ALL ? null : model.types.get(sel) || list[0] || [...model.types.values()][0] || null;
  const v = ALL && view === "tree" ? "merge" : view;
  const destOf = (r) => (r.kind === "sub" ? (need.subs.find((x) => NC(x.code) === NC(r.code))?.procs || []) : r.kind === "part" ? [need.parts.find((x) => NC(x.code) === NC(r.code))?.dest].filter(Boolean) : []);
  const scope = ALL ? [...model.types.values()] : cur ? [cur] : [];
  const Q = q.trim().toUpperCase();

  // รวมเบอร์: เบอร์เดียวกันจากทุกซับ/ทุกแผงรวมกัน
  const merged = useMemo(() => {
    const m = new Map();
    for (const T of scope) for (const r of T.rows) {
      if (r.cx) continue;
      const e = m.get(r.code) || m.set(r.code, { code: r.code, kind: r.kind, d: r.d, l: r.l, m: r.m, sheet: r.sheet || null, bw: r.bw ?? null, bh: r.bh ?? null, uom: r.uom || (r.kind === "sub" ? "SET" : "pcs."), total: 0, reuse: 0, fresh: 0, uses: new Map() }).get(r.code);
      e.total += r.per * T.n; if (r.cut) { e.reuse += r.cut.reuse; e.fresh += r.cut.fresh; }
      const par = r.path.length ? r.path[r.path.length - 1] : T.pick ? "(ปล่อยตรง)" : "(ติดแผงตรง)";   // ★ 2026-11-18 ซับ / พาร์ทที่ปล่อยตรงไม่ได้ "ติดแผง"
      const u = e.uses.get(par) || { q: 0, panels: new Set() }; u.q += r.per * T.n; u.panels.add(T.unit); e.uses.set(par, u);
    }
    // ★ 2026-11-12 S3: ยอดทั้งใบที่แก้แล้ว (Modify / แก้ตรงไม่นับ M · ยกเลิก) — ตรงกับ Total Part / Total Sub · ใช้เมื่อดูทุกแบบแผง (ยอดทั้งใบ)
    //   BOM คิดตามแบบ (ต่อชุด × แผง) · ยอดที่แก้ทั้งใบไม่ได้แตกกลับเป็นต่อแผง → โชว์ ยอดตามแบบขีดฆ่า → ยอดที่ใช้จริง + เลข M
    if (ALL) for (const e of m.values()) {
      const nr = (e.kind === "sub" ? need.subs : need.parts).find((x) => NC(x.code) === NC(e.code));
      // แก้ตรงไม่นับ M ก็นับด้วย (plan.adj ที่ ver ว่าง) — ป้าย "แก้ตรง"
      const direct = !!findKey(plan.adj || {}, e.code);
      if (nr && (nr.modVer || nr.cancelled || direct) && Math.abs((nr.qty || 0) - e.total) > 1e-6) { e.adj = nr.qty || 0; e.adjVer = nr.cancelled || nr.modVer || "แก้ตรง"; e.adjCancel = !!nr.cancelled; }
    }
    return [...m.values()];
  }, [scope.map((t) => t.unit).join("|"), model, need, ALL, plan.adj]);

  const flat = useMemo(() => scope.flatMap((T) => T.rows.map((r) => ({ ...r, unit: T.unit, pdesc: T.desc, n: T.n, sum: r.per * T.n }))), [scope.map((t) => t.unit).join("|"), model]);
  const sorter = (rows, keys) => {
    if (!sort.k) return rows;
    const f = keys[sort.k]; if (!f) return rows;
    return [...rows].sort((a, b) => { const x = f(a), y = f(b); const c = typeof x === "number" && typeof y === "number" ? x - y : ncmp(String(x ?? ""), String(y ?? "")); return c * sort.d || 0; });
  };
  const Th = ({ k, children, r }) => <th className={r ? "r" : ""} aria-sort={sort.k === k ? (sort.d > 0 ? "ascending" : "descending") : "none"}><button type="button" className={`bm-th ${sort.k === k ? "on" : ""}`} onClick={() => setSort((s) => (s.k === k ? { k, d: -s.d } : { k, d: 1 }))}>{children}<i>{sort.k === k ? (sort.d > 0 ? "▲" : "▼") : "↕"}</i></button></th>;
  const sheetTxt = (s) => (s && s.w ? `${nf(s.w)} × ${nf(s.l)}` : "");
  const sheetChip = (s) => <Pill tone="muted" title={`งานแผ่น — ไม่ได้ตัดจากเส้น${s.w ? ` · แผ่น ${sheetTxt(s)} มม.` : ""} · จำนวนแผ่นดูที่ Total Mat. › วัตถุดิบงานพับ (แผ่น)`}>แผ่น{s.w ? ` ${sheetTxt(s)}` : ""}</Pill>;
  const cutChip = (r) => (r.sheet ? sheetChip(r.sheet) : r.cut && (r.cut.reuse || r.cut.over) ? (
    <>{r.cut.reuse ? <Pill tone="bad" title={`ตัดจากเศษ ${r.cut.reuse} ชิ้น — ตัวอย่างต้นทาง: ${r.cut.src}`}>เศษ ×{nf(r.cut.reuse)}</Pill> : null}{r.cut.fresh ? <Pill tone="muted" title={`เปิดเส้นใหม่ ${nf(r.cut.stock)} มม.`}>เส้นใหม่ ×{nf(r.cut.fresh)}</Pill> : null}{r.cut.over ? <Pill tone="warn">ยาวกว่าเส้น</Pill> : null}</>
  ) : r.cut ? <Pill tone="muted" title={`เปิดเส้นใหม่ ${nf(r.cut.stock)} มม.`}>เส้นใหม่ ×{nf(r.cut.fresh)}</Pill> : null);

  // ★ 2026-11-10 ดาวน์โหลด BOM เป็น Excel — ขอบเขต = แบบแผงที่เลือก (หรือทุกแบบ) · ทุกแถว (ไม่ตามคำค้นหา / ไม่ตัดตามหน้า)
  const [xlsBusy, setXlsBusy] = useState(false);
  // ★ 2026-12-01 ผู้ใช้: "planning จะให้ทำงานผ่านแอปเลย … จะ export excel แทน" → ไฟล์หน้าตาเหมือนไฟล์ planning เดิม (ทั้งใบ · ทุกแบบแผง)
  async function exportPlanning() {
    setXlsBusy(true);
    try {
      const { downloadPlanningWorkbook } = await import("./planningExport.js");
      const types = [...model.types.values()].map((T) => ({ unit: T.unit, desc: T.desc, n: T.n, rows: T.rows }));
      const { getLang } = await import("../i18n-dom.js");
      let projectName = "";
      try { const { listRows } = await import("../supabase.js"); const ps = await listRows("projects", { filters: { id: plan.projectId } }); projectName = (ps && ps[0] && ps[0].name) || ""; } catch { /* ไม่มีชื่อโปรเจคก็ออกไฟล์ได้ */ }
      await downloadPlanningWorkbook({ plan, need, types, projectName, lang: getLang() === "en" ? "en" : "th" });
    } catch (e) { alert("สร้างไฟล์ Excel ไม่สำเร็จ: " + (e?.message || e)); }
    setXlsBusy(false);
  }
  async function exportXlsx() {
    setXlsBusy(true);
    try {
      const { downloadSheets } = await import("../excelExport.js");
      const num = (x) => (x == null || x === "" ? "" : Number(x));
      // ★ 2026-11-12 ผู้ใช้: "export เป็น Excel แล้ว sort ช่อง MAT. LENGTH ไม่ได้" → เลือก "แยกแถวตามความยาว":
      //   พาร์ทที่ตัดจากหลายความยาว = 1 แถวต่อ 1 ความยาว (เส้นเต็ม / เศษแต่ละขนาด) · MAT. LENGTH เป็นตัวเลขล้วน · ชิ้น = จำนวนชิ้นของแถวนั้น (รวมคอลัมน์ได้เท่ายอดทั้งเบอร์)
      // ★ 2026-11-12 ผู้ใช้: "เอาที่มาออก · เพิ่ม ITEM หน้าสุด แผงแรก = 1 แผงที่สอง = 2" → ITEM = ลำดับแบบแผงตามตาราง (sort กลับลำดับเดิมได้)
      const itemOf = new Map(); for (const r of flat) if (!itemOf.has(r.unit)) itemOf.set(r.unit, itemOf.size + 1);
      const hasDev = flat.some((r) => Number(r.bw) > 0);   // ★ 2026-11-30 คอลัมน์ Develop (แผ่นคลี่) เหมือนบนจอ
      const full = flat.flatMap((r) => {
        const base = {
          ITEM: itemOf.get(r.unit), Panel: r.unit, "Panel Description": r.pdesc || "", "Panel Qty": r.n, "Panel U.M.": "SET", Rev: r.rev || "",
          "SUB-01": r.path[0] || (r.kind === "sub" ? r.code : ""), "SUB-02": r.path[1] || (r.kind === "sub" && r.depth === 1 ? r.code : ""),
          Code: r.code, "ประเภท": r.kind === "sub" ? (r.depth ? "SUB 2nd" : "SUB 1st") : r.kind === "hw" ? "สกรู/ยาง" : "พาร์ท", Description: r.d || "", "L (mm.)": num(r.l), "H (mm.)": num(r.h), ...(hasDev ? { "Develop (mm.)": Number(r.bw) > 0 ? `${r.bw} × ${r.bh}` : "" } : {}), Finish: r.f || "",
          Material: r.kind === "sub" ? "SUB" : r.m || "" };
        const note = r.cx ? (r.to ? `แทนด้วย ${r.to} ${r.ver || ""}` : `ยกเลิก ${r.ver || ""}`).trim() : r.add ? `เพิ่ม ${r.ver || ""}`.trim() : r.q0 != null ? `เดิม ${r.q0} (${r.ver || "Modify"})` : "";
        const total = r.cx ? 0 : Math.round(r.sum * 1000) / 1000;
        const mk = (wast, ml, src, pcs) => ({ ...base, Wast: wast, "Stock L (mm.)": ml, "Qty / Set": r.cx ? 0 : num(r.q), Sum: pcs, "ทั้งเบอร์": total, "U.M.": r.uom || (r.kind === "sub" ? "SET" : "pcs."), "ส่งไปใบ": destOf(r).map(destLabel).join(", "), "หมายเหตุ": note });
        if (r.sheet) return [mk("", "", "แผ่น", total)];   // ★ 2026-11-30 งานแผ่น: Stock L ว่าง (คอลัมน์เป็นตัวเลขล้วน เรียงได้) · ขนาดแผ่นอยู่ชีต "งานแผ่น"
        if (r.cx || !r.cut || !r.cut.reuse) return [mk("", r.cut ? num(r.cut.stock) : num(r.ml), r.cut ? "เส้นเต็ม" : "", total)];
        const out = [];
        if (r.cut.fresh) out.push(mk("", num(r.cut.stock), "เส้นเต็ม", r.cut.fresh));
        for (const [len, n] of [...r.cut.lens.entries()].sort((x, y) => y[0] - x[0])) out.push(mk("wast", len, "เศษ", n));
        return out;
      });
      const sum = [...merged].sort((a, b) => (a.kind === b.kind ? ncmp(a.code, b.code) : a.kind === "sub" ? -1 : 1)).map((e) => ({
        "เบอร์": e.code, "ประเภท": e.kind === "sub" ? "ซับ" : e.kind === "hw" ? "สกรู/ยาง" : "พาร์ท", "รายละเอียด": e.d || "", "ยาว (มม.)": num(e.l), MATERIAL: e.m || "",
        "รวมในแผง": Math.round(e.total * 1000) / 1000, "ยอดหลังแก้": e.adj != null ? Math.round(e.adj * 1000) / 1000 : Math.round(e.total * 1000) / 1000, "แก้ใน": e.adjVer || "", "หน่วย": e.uom,
        "ตัดจาก: เศษ": e.reuse || "", "ตัดจาก: เส้นใหม่": e.fresh || "", "ใช้ใน (ซับ ×จำนวน)": [...e.uses.entries()].map(([p, u]) => `${p} ×${nlen(u.q)}`).join(", "),
      }));
      const tree = scope.flatMap((T) => T.rows.map((r) => ({ "แบบแผง": T.unit, "จำนวนแผง": T.n, "ระดับ": r.depth + 1, "เบอร์": `${"    ".repeat(r.depth)}${r.kind === "sub" ? "▸ " : ""}${r.code}`, "รายละเอียด": r.d || "", "ส่งไปใบ": destOf(r).map(destLabel).join(", "), "ยาว (มม.)": num(r.l), MATERIAL: r.kind === "sub" ? "" : r.m || "", "ต่อชุด": r.cx ? 0 : num(r.q), "รวม": r.cx ? 0 : Math.round(r.per * T.n * 1000) / 1000, "หน่วย": r.uom || (r.kind === "sub" ? "SET" : "pcs."), "หมายเหตุ": r.cx ? "ยกเลิก" : r.add ? "เพิ่ม" : "" })));
      // ★ 2026-11-30 ผู้ใช้: "แยก เป็นหน้าใหม่" → ชีต "งานแผ่น": พาร์ทงานแผ่น 1 แถวต่อเบอร์ · แผ่นคลี่ / ขนาดแผ่นเป็นตัวเลขแยกช่อง (เรียง / รวมได้)
      const sheetRows = [...merged].filter((e) => e.sheet).sort((a, b) => ncmp(a.m || "", b.m || "") || ncmp(a.code, b.code)).map((e) => {
        const q = Math.round((e.adj != null ? e.adj : e.total) * 1000) / 1000; const dev = Number(e.bw) > 0 && Number(e.bh) > 0; const a1 = dev ? (e.bw * e.bh) / 1e6 : null;
        return { "เบอร์": e.code, "รายละเอียด": e.d || "", MATERIAL: e.m || "", "แผ่นคลี่ กว้าง (มม.)": dev ? Number(e.bw) : "", "แผ่นคลี่ ยาว (มม.)": dev ? Number(e.bh) : "",
          "พื้นที่/ชิ้น (ตร.ม.)": dev ? Math.round(a1 * 10000) / 10000 : "", "จำนวน (ชิ้น)": q, "พื้นที่รวม (ตร.ม.)": dev ? Math.round(a1 * q * 100) / 100 : "",
          "แผ่นวัตถุดิบ กว้าง (มม.)": e.sheet.w || "", "แผ่นวัตถุดิบ ยาว (มม.)": e.sheet.l || "", "ขนาดแผ่นจาก": e.sheet.src === "material" ? "หน้า บันทึก Material" : e.sheet.src === "code" ? "รหัส INV" : "ไม่ทราบ",
          "หมายเหตุ": dev ? "" : "ไม่มี DEVELOP SIZE ในแบบ", "ใช้ใน (ซับ ×จำนวน)": [...e.uses.entries()].map(([pp, u]) => `${pp} ×${nlen(u.q)}`).join(", ") };
      });
      const tag = (ALL ? "ALL" : cur?.unit || "BOM") + (model.floor ? "_" + model.floor : "");
      await downloadSheets(`BOM_${plan.ro}_${tag}.xlsx`.replace(/[\\/:*?"<>|\s]+/g, "_"), [{ name: "ตารางเต็ม", rows: full }, { name: "รวมเบอร์", rows: sum }, { name: "โครงสร้าง", rows: tree }, ...(sheetRows.length ? [{ name: "งานแผ่น", rows: sheetRows }] : [])]);
    } catch (e) { alert("สร้างไฟล์ Excel ไม่สำเร็จ: " + (e?.message || e)); }
    setXlsBusy(false);
  }

  // ── มุมมอง ──
  let body = null, count = 0, shown = 0;
  if (v === "tree" && cur) {
    const hidden = (r) => r.path.some((_, j) => closed.has(`${cur.unit}|${r.path.slice(0, j + 1).join(">")}`));
    const rows = cur.rows;
    const match = Q ? new Set(rows.filter((r) => has(Q, r.code, r.d, r.m)).flatMap((r) => [r.i])) : null;
    const keep = (r) => !match || match.has(r.i) || rows.some((x) => match.has(x.i) && x.path.includes(r.code) && x.path.length > r.depth);
    const vis = rows.filter((r) => keep(r) && (Q || !hidden(r)));
    count = rows.length; shown = vis.length;
    const direct = vis.filter((r) => !r.depth && r.kind !== "sub");
    // ★ 2026-11-12 ผู้ใช้: "ตารางนี้ยังไม่แก้" → โครงสร้างเป็นตารางแบบชีต Excel เหมือนตารางเต็ม (คอลัมน์เดิม · พับ/ขยายซับได้ · คลิกช่องเพื่อแก้)
    const tg = (key) => setClosed((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
    const T = (r, i) => { const key = `${cur.unit}|${[...r.path, r.code].join(">")}`; return { key, shut: closed.has(key), sub: r.kind === "sub", u: cur.unit + "#t" + i }; };
    const tag = (r) => (r.cx ? <Pill tone="bad">{r.to ? `แทนด้วย ${r.to}` : "ยกเลิก"} {r.ver}</Pill> : r.add ? (r.ver ? <ModTag ver={r.ver} /> : <Pill tone="mod">เพิ่ม</Pill>) : null);
    body = (
      <div className="bm-tree table-wrap rt-tw">
        {vis.length ? (
        <XTable id="bom-tree" sortOn={false} className="rt-xl bm-treet" rows={withDrafts(vis, () => cur.unit)} rowKey={(r) => r.i} tableProps={{ onClick: ed.tableClick }}
          trProps={(r) => ({ className: r.draft ? "bm-draftrow" : `${r.kind === "sub" ? "sub" : ""} ${r.depth || r.kind === "sub" ? (r.depth % 2 ? "g2" : "g1") : ""} ${r.cx ? "cx" : ""}`, onContextMenu: menu.open(rowMenu(r, cur.unit, `${cur.unit}#${r.draft ? r.draft.anchor.split("#")[1] : r.i}`)) })}
          cols={draftCols([
            { k: "code", h: "เบอร์", tip: "เบอร์พาร์ท / ซับ", td: (r, i) => { const { key, shut, sub, u } = T(r, i); return <td className={`mono code ${sub ? "sub" : r.depth ? "kid" : ""}`} style={{ paddingLeft: 8 + r.depth * 18 + (sub ? 0 : 22) }}>
                {sub ? <button type="button" className="bm-tg" onClick={() => tg(key)} aria-expanded={!shut} aria-label={`${shut ? "ขยาย" : "พับ"} ${r.code}`}>{shut ? "▸" : "▾"}</button> : null}
                {eCell(r, "code", u, <span className={r.cx ? "rl-cx" : ""}>{r.code}</span>)} {sub ? <Pill tone="sub">{r.depth ? "ซับ 2" : "ซับ 1"}</Pill> : r.kind === "hw" ? <Pill tone="muted">สกรู/ยาง</Pill> : null}{tag(r)}</td>; } },
            { k: "d", h: "รายละเอียด", tip: "ชื่อ / รายละเอียดของชิ้นจากแบบ", td: (r, i) => <td className="desc">{eCell(r, "d", T(r, i).u, <span>{r.d}</span>)}</td> },
            { k: "dest", h: "ส่งไปใบ", tip: "ใบงานที่ชิ้นนี้ถูกส่งไปทำ (เช่น MACHINING PART / SUB ยิง)", td: (r) => <td>{destOf(r).map((k) => <Pill key={k} tone={r.kind === "sub" ? "sub" : "part"}>{r.kind === "sub" ? SUB_SHORT[k] || k : destLabel(k)}</Pill>)}</td> },
            { k: "l", h: "ยาว (มม.)", tip: "ความยาวตัดต่อชิ้น (มม.)", th: { className: "r" }, td: (r, i) => <td className="r">{eCell(r, "l", T(r, i).u, nlen(r.l))}</td> },
            { k: "m", h: "MATERIAL", tip: "รหัสวัตถุดิบ (INV) ที่ใช้ตัดชิ้นนี้", td: (r, i) => <td className={`c ${r.kind === "sub" ? "subm" : ""}`}>{r.kind === "sub" ? "SUB" : eCell(r, "m", T(r, i).u, r.m)}</td> },
            { k: "cut", h: "ตัดจาก", tip: "ชิ้นเหล่านี้ตัดจากอะไร — ป้ายแดง \"เศษ ×n\" = n ชิ้นตัดจากเศษของเส้นอื่น · ป้ายเทา \"เส้นใหม่ ×n\" = ต้องเบิกเส้นเต็ม n เส้น · นับไล่ตามลำดับแผง (ประมาณการ) — จำนวนเส้นที่ต้องเบิกจริงดูที่ Total Mat. ช่อง ACTUAL ISSUE ซึ่งจัดชิ้นลงเส้นใหม่ทั้งใบ อาจได้น้อยกว่า", td: (r) => <td>{r.kind === "sub" ? null : cutChip(r)}</td> },
            { k: "q", h: "ต่อชุด", tip: "จำนวนชิ้นนี้ต่อแผง 1 ชุด (หรือต่อซับ 1 ตัว ถ้าเป็นลูกในซับ)", th: { className: "r" }, td: (r, i) => <td className="r">{qCell(r, T(r, i).u)}</td> },
            { k: "sum", h: `รวม (× ${nf(cur.n)} ${uw(cur)})`, tip: "จำนวนรวม = จำนวนต่อชุด × จำนวนแผง (หรือจำนวนชุดของซับที่ปล่อยตรง) ของแบบนี้", th: { className: "r" }, td: (r) => <td className="r"><b>{r.cx ? "0" : nlen(Math.round(r.per * cur.n * 1000) / 1000)}</b></td> },
            { k: "um", h: "หน่วย", tip: "หน่วยนับ (pcs. / m.)", td: (r) => <td>{r.kind === "sub" ? "SET" : String(r.uom || "pcs.").replace(/\.$/, "").toUpperCase()}</td> },
          ].map((c) => (c.k === "code" ? { ...c, pad: true } : c)))} />) : <div className="rw-muted small rt-empty">ไม่พบรายการ</div>}
      </div>);
  } else if (v === "merge") {
    const rows = merged.filter((e) => has(Q, e.code, e.d, e.m, ...e.uses.keys())).sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "sub" ? -1 : b.kind === "sub" ? 1 : 0));
    count = rows.length; shown = Math.min(limit, rows.length);
    body = (
      <div className="table-wrap rw-tw rt-tw">
        <XTable id="bom-merge" className="data-table rw-table rt-table" rows={rows} limit={limit} rowKey={(e) => e.code} trProps={(e) => ({ className: e.kind === "sub" ? "rt-subrow" : "" })}
          note={<><b>{nf(rows.length)} เบอร์</b>{ALL ? " · ทุกแบบแผง" : ` · ${cur?.unit}`} · รวมทั้งใบ = ต่อชุด × ซับชั้นบน × จำนวนแผง{merged.some((e) => e.adj != null) ? <> · <b className="rl-new">ยอดที่แก้ทั้งใบ (M / ไม่นับ M)</b> โชว์แทนยอดตามแบบ (ขีดฆ่า) — ตรงกับ Total Part · เศษคิดจากยอดตามแบบ</> : null}</>}
          cols={[
            { k: "code", h: "เบอร์", tip: "เบอร์พาร์ท / ซับ", sort: (e) => e.code, td: (e) => <td className="rw-mono"><b>{e.code}</b>{e.kind === "sub" ? <> <Pill tone="sub">ซับ</Pill></> : null}</td> },
            { k: "d", h: "รายละเอียด", tip: "ชื่อ / รายละเอียดของชิ้นจากแบบ", sort: (e) => e.d, td: (e) => <td className="rl-desc"><span>{e.d}</span></td> },
            { k: "l", h: "ยาว (มม.)", tip: "ความยาวตัดต่อชิ้น (มม.)", th: { className: "r" }, sort: (e) => e.l ?? -1, td: (e) => <td className="r rw-num">{nlen(e.l)}</td> },
            { k: "m", h: "MATERIAL", tip: "รหัสวัตถุดิบ (INV) ที่ใช้ตัดชิ้นนี้", sort: (e) => e.m, td: (e) => <td className="rw-mono rt-inv">{e.m}</td> },
            { k: "total", h: "รวมในแผง", tip: "จำนวนรวมจาก BOM ของแผงทั้งหมดในใบ — ไม่รวมรายการที่เพิ่มทีหลัง / Site Item · ยอดต้องใช้ทั้งใบดูที่แท็บ Total Part", th: { className: "r" }, sort: (e) => e.adj ?? e.total, td: (e) => <td className="r">{e.adj != null ? <ModQty orig={Math.round(e.total * 1000) / 1000} cur={e.adj} ver={e.adjVer} cancel={e.adjCancel} /> : <b>{nlen(Math.round(e.total * 1000) / 1000)}</b>}</td> },
            { k: "uom", h: "หน่วย", tip: "หน่วยนับ (pcs. / m.)", sort: (e) => e.uom, td: (e) => <td className="rw-muted small">{e.uom}</td> },
            { k: "cut", h: "ตัดจาก", tip: "ชิ้นเหล่านี้ตัดจากอะไร — ป้ายแดง \"เศษ ×n\" = n ชิ้นตัดจากเศษของเส้นอื่น · ป้ายเทา \"เส้นใหม่ ×n\" = ต้องเบิกเส้นเต็ม n เส้น · นับไล่ตามลำดับแผง (ประมาณการ) — จำนวนเส้นที่ต้องเบิกจริงดูที่ Total Mat. ช่อง ACTUAL ISSUE ซึ่งจัดชิ้นลงเส้นใหม่ทั้งใบ อาจได้น้อยกว่า", sort: (e) => e.reuse, td: (e) => <td>{e.sheet ? sheetChip(e.sheet) : null}{e.reuse ? <Pill tone="bad" title={`ตัดจากเศษ ${e.reuse} จาก ${e.reuse + e.fresh} ชิ้น`}>เศษ ×{nf(e.reuse)}</Pill> : null}{e.fresh ? <> <Pill tone="muted" title={`เปิดเส้นเต็มใหม่ ${e.fresh} เส้น`}>เส้นใหม่ ×{nf(e.fresh)}</Pill></> : null}</td> },
            { k: "uses", h: "ใช้ใน (ซับ ×จำนวน)", tip: "เบอร์นี้ถูกใช้ที่ไหน กี่ชิ้น — \"(ติดแผงตรง) × 4\" = ติดกับแผงโดยตรง ไม่ผ่านซับ รวม 4 ชิ้น", sort: (e) => e.uses.size, td: (e) => <td><div className="bm-uses">{[...e.uses.entries()].slice(0, 6).map(([p, u]) => <span key={p} className="rt-use" title={`${[...u.panels].slice(0, 6).join(", ")}${u.panels.size > 6 ? " …" : ""}`}><b className="rw-mono">{p}</b> × {nlen(u.q)}</span>)}{e.uses.size > 6 ? <small className="rw-muted">+{e.uses.size - 6}</small> : null}</div></td> },
          ]} />
      </div>);
  } else if (v === "table") {
    // ตารางแบบชีต BOM ใน Excel: Panel | Description | Quantity | U.M. | Rev | SUB-01 | SUB-02 | Code | Description | L | H | Finish | Material | L | Quantity | Sum | U.M.
    //   การคำนวณเศษ (WAST · ความยาวเศษ · เส้นเต็ม ↔ เศษ) ย่อ/ขยายได้ — ย่อไว้ = แถวเตี้ยเท่า Excel · ตัดจากเศษ = ป้าย OFF แดงที่ Material
    // ★ 2026-11-12 ผู้ใช้: "ให้ sort หัวตารางได้" → ทุกคอลัมน์กดเรียงได้
    const rows = flat.filter((r) => has(Q, r.code, r.d, r.m, r.unit, ...r.path));
    count = rows.length; shown = Math.min(limit, rows.length);
    let g = 0, lastTop = null;
    const shade = rows.map((r) => { const top = r.unit + "|" + (r.path[0] || (r.kind === "sub" && !r.depth ? r.code : "")); if (top !== lastTop) { lastTop = top; if (top.split("|")[1]) g++; } return top.split("|")[1] ? (g % 2 ? "g1" : "g2") : ""; });
    const um = (r) => (r.kind === "sub" ? "SET" : String(r.uom || "pcs.").replace(/\.$/, "").toUpperCase());
    const rIdx = new Map(rows.map((r, k) => [r, k])); const U = (r) => r.unit + "#" + r.i + "|" + rIdx.get(r);
    const s1 = (r) => r.path[0] || (r.kind === "sub" && !r.depth ? r.code : ""), s2 = (r) => r.path[1] || (r.kind === "sub" && r.depth === 1 ? r.code : "");
    body = (
      <div className="table-wrap rw-tw rt-tw">
        <XTable id={`bom-full${wasteOn ? "-w" : ""}`} className="rt-xl" rows={withDrafts(rows, (r) => r.unit)} limit={limit + ((ed.drafts || []).length)} rowKey={(r, i) => r.unit + r.i + "-" + i} tableProps={{ onClick: ed.tableClick }}
          trProps={(r, i, sorted) => ({ className: r.draft ? "bm-draftrow" : `${sorted ? "" : shade[rIdx.get(r)] || ""} ${r.kind === "sub" ? "sub" : ""} ${r.cx ? "cx" : ""}`, onContextMenu: menu.open(rowMenu(r, r.unit, r.draft ? r.draft.anchor : `${r.unit}#${r.i}`)) })}
          group={(r) => ({ key: r.unit, render: (n) => <tr key={"pg" + r.unit} className="xl-pgap"><td colSpan={n}><b>{r.unit}</b><span>{r.pdesc}</span><small>{nf(r.n)} {uw(model.types.get(r.unit))}</small></td></tr> })}
          note={(sorted) => <>{nf(rows.length)} บรรทัด · SUB = ซับ (โค้ดเขียวตัวหนา) · โค้ดเขียว = ลูกในซับ · <span className="xl-off">OFF</span> = ตัดจากเศษ{wasteOn ? "" : " (กด \"การคำนวณเศษ\" ด้านบนเพื่อดูรายละเอียด)"} · Sum = Quantity × ซับชั้นบน × จำนวนแผง{sorted ? " · กำลังเรียงอยู่ — กดหัวเดิมจนครบ 3 ครั้งเพื่อกลับลำดับแผง" : ""}</>}
          cols={draftCols([
            { k: "unit", h: "Panel", tip: "แบบแผง (เลขแบบของแผง)", sort: (r) => r.unit, td: (r) => <td className="pn">{r.unit}</td> },
            { k: "pd", h: "Panel Description", tip: "รายละเอียดของแบบแผง", sort: (r) => r.pdesc, td: (r) => <td className="pd">{(model.types.get(r.unit) || {}).pick ? r.pdesc : eCell(r, "pd", U(r), r.pdesc)}</td> },
            { k: "n", h: "Panel Qty", tip: "จำนวนแผงของแบบนี้ในใบ", th: { className: "r" }, sort: (r) => r.n, td: (r) => <td className="r">{nf(r.n)}</td> },
            { k: "pum", h: "Panel U.M.", tip: "หน่วยของแผง (SET = ชุด)", td: () => <td>SET</td> },
            { k: "rev", h: "Rev", tip: "Rev ที่จดไว้ในใบของบรรทัดนี้ (พิมพ์แก้ได้ · ว่าง = ไม่มี) — คนละค่ากับคอลัมน์ REV. ในแท็บ Total Part ซึ่งเป็น Rev ของไฟล์แบบที่เก็บอยู่", sort: (r) => r.rev, td: (r) => <td className="rev">{eCell(r, "rev", U(r), r.rev || "")}</td> },
            { k: "s1", h: "SUB-01", tip: "ซับชั้นแรกที่ชิ้นนี้อยู่ข้างใน (ว่าง = ติดแผงตรง ไม่ผ่านซับ)", sort: s1, td: (r) => <td className="mono">{s1(r)}</td> },
            { k: "s2", h: "SUB-02", tip: "ซับชั้นที่สอง (ซับที่ซ้อนอยู่ใน SUB-01) ที่ชิ้นนี้อยู่ข้างใน", sort: s2, td: (r) => <td className="mono">{s2(r)}</td> },
            { k: "code", h: "Code", tip: "เบอร์ของชิ้น — เขียวตัวหนา = ตัวซับ · เขียว = ลูกในซับ", sort: (r) => r.code, td: (r) => <td className={`mono code ${r.kind === "sub" ? "sub" : r.path.length ? "kid" : ""}`}>{eCell(r, "code", U(r), <span className={r.cx ? "rl-cx" : ""}>{r.code}</span>)}{r.cx ? <> <Pill tone="bad">{r.to ? `แทนด้วย ${r.to}` : "ยกเลิก"} {r.ver}</Pill></> : r.add ? <> {r.ver ? <ModTag ver={r.ver} /> : <Pill tone="mod">เพิ่ม</Pill>}</> : null}</td> },
            { k: "d", h: "Description", tip: "ชื่อ / รายละเอียดของชิ้นจากแบบ", sort: (r) => r.d, td: (r) => <td className="desc">{eCell(r, "d", U(r), <span>{r.d}</span>)}</td> },
            { k: "l", h: "L (mm.)", tip: "ความยาวตัดของชิ้น (มม.)", th: { className: "r" }, sort: (r) => r.l ?? -1, td: (r) => <td className="r">{eCell(r, "l", U(r), nlen(r.l))}</td> },
            { k: "h", h: "H (mm.)", tip: "ความสูง / ความกว้างของชิ้น (มม.) — มีเฉพาะงานแผ่น", th: { className: "r" }, sort: (r) => r.h ?? -1, td: (r) => <td className="r">{eCell(r, "h", U(r), nlen(r.h))}</td> },
            ...(rows.some((r) => Number(r.bw) > 0) ? [{ k: "dev", h: "Develop (mm.)", tip: "ขนาดแผ่นคลี่ (กว้าง × ยาว) จากแบบของพาร์ทงานแผ่น — ใช้คำนวณแผ่นวัตถุดิบที่ Total Mat. › วัตถุดิบงานพับ (แผ่น)", th: { className: "r" }, sort: (r) => (Number(r.bw) > 0 ? r.bw * r.bh : -1), td: (r) => <td className="r">{Number(r.bw) > 0 ? `${nlen(r.bw)} × ${nlen(r.bh)}` : ""}</td> }] : []),   // ★ 2026-11-30
            { k: "f", h: "Finish", tip: "ผิวงาน เช่น PC. = พ่นสี · CHROMATE", sort: (r) => r.f, td: (r) => <td>{eCell(r, "f", U(r), r.f)}</td> },
            { k: "m", h: "Material", tip: "รหัสวัตถุดิบ (INV) ที่ใช้ตัดชิ้นนี้ · ป้ายแดง OFF = ชิ้นนี้ตัดจากเศษ", sort: (r) => r.m, td: (r) => { const off = !!r.cut?.reuse; return <td className={`c ${r.kind === "sub" ? "subm" : ""}`}>{r.kind === "sub" ? "SUB" : <>{eCell(r, "m", U(r), r.m)}{off && !wasteOn ? <span className="xl-off" title={`ตัดจากเศษ ${nf(r.cut.reuse)} ชิ้น · ${r.cut.src}`}>OFF</span> : null}</>}</td>; } },
            ...(wasteOn ? [{ k: "off", h: "Wast", tip: "wast = ชิ้นนี้ตัดจากเศษของเส้นอื่น (ไม่ต้องเบิกเส้นใหม่)", sort: (r) => r.cut?.reuse || 0, td: (r) => <td className="c xl-wastec">{r.cut?.reuse ? "wast" : ""}</td> }] : []),
            { k: "ml", h: wasteOn ? "Material Length" : "Stock L (mm.)", tip: "ความยาวของเส้นวัตถุดิบเต็มเส้น (มม.) — คนละค่ากับความยาวชิ้น", th: { className: "r" }, sort: (r) => r.cut?.stock ?? r.ml ?? -1, td: (r) => { const off = !!r.cut?.reuse; return <td className="r" title={wasteOn && off ? r.cut.src : ""}>{r.kind === "sub" ? "" : r.sheet ? <span className="rw-muted" title="งานแผ่น — ขนาดแผ่นวัตถุดิบ (กว้าง × ยาว) · แก้ได้ที่หน้า บันทึก Material">{sheetTxt(r.sheet) || "แผ่น"}</span> : wasteOn && off ? matLenCell(r.cut) : eCell(r, "ml", U(r), r.cut ? nlen(r.cut.stock) : nlen(r.ml))}</td>; } },
            { k: "q", h: "Qty / Set", tip: "จำนวนชิ้นนี้ต่อแผง 1 ชุด", th: { className: "r" }, sort: (r) => r.q, td: (r) => <td className="r">{qCell(r, U(r))}</td> },
            { k: "sum", h: "Sum", tip: "จำนวนรวมของบรรทัดนี้ = จำนวนต่อชุด × จำนวนแผง", th: { className: "r" }, sort: (r) => r.sum, td: (r) => <td className="r"><b>{r.cx ? "0" : nlen(Math.round(r.sum * 1000) / 1000)}</b></td> },
            { k: "um", h: "U.M.", tip: "หน่วยของชิ้น (pcs. / m.)", sort: (r) => um(r), td: (r) => <td>{eCell(r, "um", U(r), um(r))}</td> },
            ...(wasteOn ? [{ k: "src", h: "ที่มา", tip: "ชิ้นนี้ตัดจากไหน: เส้นเต็ม หรือเศษของแถวไหน", td: (r) => { const f = cutFlow(r.cut); return <td className="bm-flow">
                {r.cut?.fresh ? <div className="small">เส้นเต็ม{r.cut.fresh > 1 ? ` ×${nf(r.cut.fresh)}` : ""}</div> : null}
                {f.from.length ? <div className="small rt-waste">เศษจาก {f.from.join(", ")}</div> : null}</td>; } }] : []),
          ])} />
      </div>);
  }

  const stat = ALL
    ? { n: model.total, subs: new Set(scope.flatMap((t) => t.rows.filter((r) => !r.cx && r.kind === "sub").map((r) => r.code))).size, parts: new Set(scope.flatMap((t) => t.rows.filter((r) => !r.cx && r.kind === "part").map((r) => r.code))).size, hw: new Set(scope.flatMap((t) => t.rows.filter((r) => !r.cx && r.kind === "hw").map((r) => r.code))).size, pcs: scope.reduce((a, t) => a + t.pcs, 0), off: scope.reduce((a, t) => a + t.off, 0), fresh: scope.reduce((a, t) => a + t.fresh, 0) }
    : cur ? { n: cur.n, subs: cur.subs, parts: cur.parts, hw: cur.hw, pcs: cur.pcs, off: cur.off, fresh: cur.fresh } : null;

  return (
    <div className="bm list-off">
      {menu.el}
      <section className="bm-main-pane">
        {(() => {
          const ALLTXT = "ทุกแบบแผง"; const curTxt = ALL ? ALLTXT : cur?.unit || "";
          const pickBy = (t) => { const v = String(t || "").trim(); if (!v || v === ALLTXT) { setSel("__ALL__"); return true; } const hit = list.find((x) => NC(x.unit) === NC(v)) || [...model.types.values()].find((x) => NC(x.unit) === NC(v)); if (hit) { setSel(hit.unit); return true; } return false; };
          return (
            <div className="bm-pick">
              <label htmlFor={`bm-pick-${plan.ro}`}>แบบแผง</label>
              <input id={`bm-pick-${plan.ro}`} className="input bm-pickin" list={`bm-units-${plan.ro}`} value={pickTxt ?? curTxt} placeholder="พิมพ์หรือเลือกแบบแผง"
                onFocus={(e) => { setPickTxt(""); e.target.placeholder = curTxt || "พิมพ์หรือเลือกแบบแผง"; }}
                onChange={(e) => { setPickTxt(e.target.value); if (pickBy(e.target.value) && e.target.value) { setPickTxt(null); setLimit(PAGE); e.target.blur(); } }}
                onBlur={() => setPickTxt(null)}
                onKeyDown={(e) => { if (e.key === "Enter") { const q0 = String(e.target.value || "").trim().toUpperCase(); const one = q0 ? list.filter((x) => NC(x.unit).includes(NC(q0))) : []; if (one.length === 1) setSel(one[0].unit); else pickBy(e.target.value); setPickTxt(null); setLimit(PAGE); e.target.blur(); } else if (e.key === "Escape") { setPickTxt(null); e.target.blur(); } }} />
              <datalist id={`bm-units-${plan.ro}`}>
                <option value={ALLTXT}>{nf(model.types.size)} แบบ · {nf(model.total)} {uwAll}</option>
                {list.map((t) => <option key={t.unit} value={t.unit}>{`${nf(t.n)} ${uw(t)} · ${t.has ? `${nf(t.subs)} ซับ · ${nf(t.parts)} พาร์ท${t.off ? ` · เศษ ${nf(t.off)}` : ""}` : "ไม่มี BOM"}`}</option>)}
              </datalist>
              {!ALL ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setSel("__ALL__"); setLimit(PAGE); }}>× แสดงทั้งหมด</button> : null}
              <span className="rw-muted small">{ALL ? `${nf(model.types.size)} แบบ · ${nf(model.total)} ${uwAll}` : `${nf(cur?.n || 0)} ${uw(cur)} · ${cur?.desc || ""}`}</span>
              {/* ★ 2026-12-01 ตัวกรองชั้น — มีเมื่อที่อยู่ของแผงระบุชั้นไว้ (แท็บ ASSEMBLY › ชั้น) */}
              {model.floors.length ? <>
                <label htmlFor={`bm-floor-${plan.ro}`} style={{ marginLeft: 12 }}>ชั้น</label>
                <select id={`bm-floor-${plan.ro}`} className="input bm-floorsel" style={{ width: "auto", minWidth: 150 }} value={model.floor} data-testid="bm-floor"
                  title="ดู BOM ทีละชั้น — จำนวนแผง ยอดรวม และการคิดเศษ นับเฉพาะแผงของชั้นที่เลือก (เหมือนชีต L13 / L14 ในไฟล์ Release)"
                  onChange={(e) => { setFloor(e.target.value); setLimit(PAGE); }}>
                  <option value="">ทุกชั้น ({nf(model.floors.length)} ชั้น)</option>
                  {model.floors.map((x) => <option key={x.f} value={x.f}>{x.f} · {nf(x.n)} แผง</option>)}
                </select>
                {model.floor ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setFloor(""); setLimit(PAGE); }}>× ทุกชั้น</button> : null}
              </> : null}
            </div>); })()}
        {stat ? (
          <>
            <div className="bm-head">
              <div className="bm-title"><b className="rw-mono">{ALL ? "ทุกแบบแผง" : cur.unit}</b><span>{ALL ? `${nf(model.types.size)} แบบ` : cur.desc}</span></div>
              <div className="bm-kpis">
                <span><b>{nf(stat.n)}</b><small>{ALL ? uwAll : uw(cur)}</small></span><span><b>{nf(stat.subs)}</b><small>ซับ</small></span><span><b>{nf(stat.parts)}</b><small>พาร์ท</small></span><span><b>{nf(stat.hw)}</b><small>สกรู/ยาง</small></span><span><b>{nf(stat.pcs)}</b><small>ชิ้นต้องตัด</small></span>
                <span className={stat.off ? "off" : ""}><b>{nf(stat.off)}</b><small>ใช้เศษ</small></span>
              </div>
            </div>
            <div className="bm-bar">
              <div className="rw-tabs bm-views" role="tablist">
                {[["tree", "โครงสร้าง"], ["merge", "รวมเบอร์"], ["table", "ตารางเต็ม"]].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={v === k} disabled={ALL && k === "tree"} title={ALL && k === "tree" ? "เลือกแบบแผงเดียวเพื่อดูโครงสร้าง" : ""} className={v === k ? "on" : ""} onClick={() => { setView(k); setLimit(PAGE); setSort({ k: "", d: 1 }); }}>{l}</button>)}
              </div>
              <input className="input rw-search" style={{ marginTop: 0 }} placeholder="ค้นหาเบอร์ / รายละเอียด / MATERIAL" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} aria-label="ค้นหาใน BOM" />
              {v === "tree" ? <><button type="button" className="btn btn-ghost btn-sm" onClick={() => setClosed(new Set(cur.rows.filter((r) => r.kind === "sub").map((r) => `${cur.unit}|${[...r.path, r.code].join(">")}`)))}>พับทั้งหมด</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setClosed(new Set())}>ขยายทั้งหมด</button></> : null}
              <span className="rw-muted small">{v === "tree" ? `${nf(shown)} / ${nf(count)} บรรทัด` : `แสดง ${nf(shown)} จาก ${nf(count)}`}</span>
              {v === "table" ? <button type="button" className={`btn btn-sm ${wasteOn ? "btn-accent" : "btn-ghost"}`} aria-pressed={wasteOn} onClick={() => setWasteOn(!wasteOn)} title="แสดง / ซ่อนคอลัมน์ WAST · ความยาวเศษ · เส้นเต็ม ↔ เศษ">{wasteOn ? "▾" : "▸"} การคำนวณเศษ</button> : null}
              <button type="button" className="btn btn-ghost btn-sm" onClick={exportPlanning} disabled={xlsBusy} data-testid="planning-xls" title="ไฟล์ Excel แบบไฟล์ planning เดิม (Release P-xxx.xlsx): Unit · ชีต Release (Panel / Code / L / Material / Sum / A-D / USE) · Cutting · Material Ext. · Bending · Material Bending · Steel · SUB A'ssy · Assembly · Glass · Fixing — ทั้งใบ">{xlsBusy ? "กำลังสร้าง…" : "⤓ Excel แบบไฟล์ planning"}</button>
              <button type="button" className="btn btn-ghost btn-sm bm-xls" onClick={exportXlsx} disabled={xlsBusy} title={`ดาวน์โหลด BOM ${ALL ? "ทุกแบบแผง" : cur?.unit || ""} เป็น Excel — ชีต: ตารางเต็ม · รวมเบอร์ · โครงสร้าง (ทุกแถว ไม่ตามคำค้นหา)`}>{xlsBusy ? "กำลังสร้าง…" : "⬇ Excel"}</button>
            </div>
                        {body}
            {v !== "tree" && count > shown ? <div className="rt-more"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setLimit((n) => n + PAGE)}>แสดงเพิ่ม ({nf(Math.min(PAGE, count - shown))})</button></div> : null}
            <div className="rt-note bm-note">เศษ: ไล่ตัดตามลำดับแผงในใบนี้ · MATERIAL (INV) ตรงกัน ใช้เศษที่เหลือพอ (ยาว + รอยตัด {KERF} มม.) ก่อนเปิดเส้นใหม่ · เศษ ≥ {MIN_OFFCUT} มม. เก็บไว้ใช้ต่อ — เป็นการคำนวณเบื้องต้น ไม่ได้ตัดสต็อกจริง</div>
            {v !== "merge" && (Object.keys(plan.adj || {}).length || Object.keys(plan.cancel || {}).length) ? <div className="rw-muted small bm-edhint">ยอดในตารางนี้ = ตามแบบ (ต่อชุด × แผง) · ยอดที่แก้ทั้งใบ {nf(Object.keys(plan.adj || {}).length + Object.keys(plan.cancel || {}).length)} เบอร์ (M / ไม่นับ M) ดูที่มุมมอง <b>รวมเบอร์</b> (ทุกแบบแผง) หรือ Total Part</div> : null}
            {v === "merge" ? <div className="rw-muted small bm-edhint">มุมมองนี้ดูอย่างเดียว — แก้ได้ที่ <b>ตารางเต็ม</b> / <b>โครงสร้าง</b> · “รวมในแผง” ไม่นับรายการที่เพิ่มทีหลัง / Site Item (ยอดทั้งใบดูที่ Total Part) · “เส้นใหม่” นับไล่ตามลำดับแผง จำนวนเส้นเบิกจริงดูที่ Total Mat.</div> : null}
            {canEdit && v !== "merge" && !ed.count ? <div className="rw-muted small bm-edhint">{v === "table" ? <>คลิกช่องเพื่อแก้: <b>Description (แผง) · Rev · Code · Description · L · H · Finish · Material · L (ความยาวเส้น) · Quantity · U.M. (สกรู/ยาง)</b> · ที่แก้ไม่ได้: Panel / Quantity แผง (มาจากแท็บ ASSEMBLY) · SUB-01 / SUB-02 (โครงสร้าง — ✎ Modify) · Sum / Wast (คำนวณเอง) · กดหัวคอลัมน์เพื่อเรียง</> : <>คลิกช่องเพื่อแก้: <b>เบอร์ · รายละเอียด · ยาว · MATERIAL · ต่อชุด</b> (FINISH แก้ที่ตารางเต็ม)</>} · Enter = ตกลง · Esc = ยกเลิก · ข้อมูลของเบอร์ (รายละเอียด / ยาว / FINISH / MATERIAL) แก้ที่เดียวมีผลทุกแผง · <b>คลิกขวาที่แถว</b> = เพิ่มลูกใหม่ (พิมพ์ในแถวได้เลย) / แก้ต่อชุด / ยกเลิกลูก</div> : null}

          </>
        ) : <div className="rw-muted small rt-empty">ยังไม่มีแผงในใบนี้</div>}
      </section>
    </div>
  );
}

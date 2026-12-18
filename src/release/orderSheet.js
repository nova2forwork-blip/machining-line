// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-11-10 ใบปะหน้า Release "Release for Production / Order" (ฟอร์ม FM(DE)-03) — อ่านจาก Excel (.xls/.xlsx) หรือ PDF
//   หัวใบ: ชื่อโปรเจค + รหัส (A10035-US) · RELEASE : A10035- P-069 · Location / Zone · NOTE · Issued By · Date
//   ตาราง: Item | Part No. | Description | Qty | Remarks  (Qty อาจเป็น "1 set")
//   ใช้ในหน้า "ปล่อยงานใหม่": วางใบนี้ก่อน → ได้เลข Release / โปรเจค / รายการเบอร์ + จำนวนที่ต้องมีในใบ
//   แล้วค่อยวางแบบ PDF ตามเดิม → ระบบเทียบว่าเบอร์ไหนมีแบบ/อยู่ในคลังแล้ว เบอร์ไหนยังขาด จำนวนตรงไหม
// ══════════════════════════════════════════════════════════════════════════
import { NC, baseOf, normalizeRO, loadPdfJs, modRefsOf } from "./releaseCore.js";

const S = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const roNum = (ro) => { const m = /P\s*-?\s*0*(\d+(?:\.\d+)?)/i.exec(String(ro || "")); return m ? Number(m[1]) : null; };
const num = (v) => { const m = /-?\d+(?:[.,]\d+)?/.exec(String(v ?? "").replace(/,/g, "")); return m ? parseFloat(m[0]) : null; };
// "1 set" / "4" / "2 pcs" → { qty, unit }
const qtyOf = (v) => { const t = S(v); const q = num(t); const u = t.replace(/[-\d.,\s]+/, "").trim().toLowerCase(); return { qty: q, unit: u || "" }; };
// "A10035- P-069" / "A10035-P-069" / "P-069" → { project: "A10035", ro: "P-069" } · ใบ Modify: "A10035 - M-060" → { project, mNo: 60, mVer: "M-060" }
export function splitRelease(raw) {
  const t = S(raw).toUpperCase();
  const m = /^(?:([A-Z0-9]+(?:-[A-Z]{2})?)\s*-\s*)?([PM])\s*-?\s*0*(\d+)(.*)$/i.exec(t);
  if (!m) return { project: "", ro: "" };
  const full = (m[1] || "").trim();   // ★ 2026-11-12 R6: เก็บรหัสเต็ม (A10035-AU) ไว้ด้วย — เดิมตัด -AU/-US ทิ้ง แล้วจับคู่ไปตึก/ประเทศอื่นได้
  const project = full.replace(/-[A-Z]{2}$/, "").trim();
  if (m[2].toUpperCase() === "M") return { project, full, ro: "", mNo: +m[3], mVer: `M-${String(m[3]).padStart(3, "0")}` };
  return { project, full, ro: normalizeRO(`P-${m[3]}${m[4] || ""}`) };
}
// "Sample Plaza - (A10035-US)" → { name, code: "A10035-US" }
const splitTitle = (raw) => { const t = S(raw); const m = /^(.*?)\s*-?\s*\(([A-Z0-9-]+)\)\s*$/i.exec(t); return m ? { name: m[1].trim(), code: m[2].toUpperCase() } : { name: t, code: "" }; };
// วันที่ Excel (serial) หรือข้อความ "16/9/2025" → "YYYY-MM-DD" (ไม่รู้ = "")
const dateOf = (v) => {
  if (v == null || v === "") return "";
  if (typeof v === "number" && v > 20000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000); return d.toISOString().slice(0, 10); }
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(S(v));
  if (m) { let y = +m[3]; if (y < 100) y += 2000; if (y > 2400) y -= 543; return `${y}-${String(+m[2]).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`; }
  return "";
};
// ★ 2026-12-01 replay A10038: หัวคอลัมน์จำนวนเขียน "Qty/Sets" (ใบ Modify M-048 …) / "Sets" (M-070 … M-082) — เดิมรับแค่ "Qty" → ใบนั้นอ่านได้ 0 รายการ
// ★ 2026-12-10 ทดสอบจริง: ใบ Modify พิมพ์วันที่แบบ วัน/เดือน (9/11/26 = 9 พ.ย.) แต่ Excel เก็บเป็น เดือน/วัน (11 ก.ย.) → วันที่มาก่อนใบที่อ้างถึง
//   ถ้าวันที่ < วันที่ขั้นต่ำ (วัน Release / M ก่อนหน้า) และสลับวัน-เดือนแล้วไม่ก่อนขั้นต่ำ + ไม่เกินวันนี้ → ใช้ค่าที่สลับ
export function fixSwappedDate(ymd, floor, today = "") {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || ""); if (!m || !floor || ymd >= floor) return ymd;
  if (+m[3] > 12 || m[2] === m[3]) return ymd;
  const sw = `${m[1]}-${m[3]}-${m[2]}`;
  return sw >= floor && (!today || sw <= today) ? sw : ymd;
}
const QTY_HDR = /^(qty|quantity|sets?)\.?(\s*\/\s*(sets?|units?|pcs\.?))?$/;
const isHdr = (cells) => { const t = cells.map((c) => S(c).toLowerCase()); return t.some((x) => x === "item") && t.some((x) => /^part\s*no\.?$/.test(x)) && t.some((x) => QTY_HDR.test(x)); };

// ตารางเซลล์ (แถว × คอลัมน์ · จาก Excel หรือจัดจาก PDF) → ใบปะหน้า
export function fromGrid(grid, fileName) {   // export ไว้ให้เทสใช้
  const out = { file: fileName, kind: "order", title: "", projectCode: "", projectName: "", ro: "", roRaw: "", zone: "", attention: "", note: "", issuedBy: "", date: "", items: [], warn: [] };
  const rows = grid.map((r) => (r || []).map((c) => c));
  const findLabel = (re) => { for (const r of rows) for (let i = 0; i < r.length; i++) if (re.test(S(r[i]))) return { r, i }; return null; };
  const valueAfter = (re) => { const f = findLabel(re); if (!f) return ""; for (let j = f.i + 1; j < f.r.length; j++) { const v = S(f.r[j]); if (v) return v; } return ""; };
  // "RELEASE :" อาจอยู่ท้ายเซลล์เดียวกับ "( For Action )" · ค่าอยู่เซลล์ถัดไป หรือต่อท้ายในเซลล์เดียวกัน
  const rel = findLabel(/RELEASE\s*:/i);
  let roRaw = "";
  if (rel) { const cell = S(rel.r[rel.i]); const m = /RELEASE\s*:\s*(\S.*)$/i.exec(cell); roRaw = m ? m[1] : ""; if (!roRaw) for (let j = rel.i + 1; j < rel.r.length; j++) { const v = S(rel.r[j]); if (v) { roRaw = v; break; } } }
  if (roRaw) { const sp = splitRelease(roRaw); out.roRaw = roRaw; out.ro = sp.ro; out.projectCode = sp.project; if (sp.full && sp.full !== sp.project) out.projectFull = sp.full; if (sp.mNo) { out.kind = "modify"; out.mNo = sp.mNo; out.mVer = sp.mVer; } }
  // ใบ Modify (FM(DE)-00 "Release for Modification"): อ้างถึงใบปล่อยเดิม "In Reference to the Production Release No. | P-089"
  if (rows.some((r) => r.some((c) => /Release for Modification/i.test(S(c))))) out.kind = "modify";
  // ★ 2026-12-01 replay A10038: ช่องอ้างถึงว่าง = "REF." / "REF.-" → ไม่ใช่เลขใบ (ต้องมีตัวเลข)
  { const f = findLabel(/In Reference to the Production Release/i); if (f) { for (let j = f.i + 1; j < f.r.length; j++) { const v = S(f.r[j]); if (v && /\d/.test(v)) { out.refRo = normalizeRO(v) || v; break; } } if (!out.refRo) { const m = /Release No\.?\s*:?\s*(P\s*-?\s*\d+)/i.exec(S(f.r[f.i])); if (m) out.refRo = normalizeRO(m[1]); } } }
  for (const r of rows.slice(0, 12)) { const t = r.map(S).filter(Boolean).join(" "); const m = splitTitle(t); if (m.code && /^[A-Z]\d{4,}/.test(m.code)) { out.title = t; out.projectName = m.name; if (!out.projectCode) out.projectCode = m.code.replace(/-[A-Z]{2}$/, ""); out.projectFull = m.code; break; } }
  out.zone = valueAfter(/^Location\s*\/?\s*Zone\s*:?$/i);
  out.attention = valueAfter(/^Attention\s*:?$/i);
  out.note = valueAfter(/^NOTE\s*:?$/i);
  out.issuedBy = valueAfter(/^Issued\s*By\s*:?$/i);
  { const f = findLabel(/^Date\s*:?$/i); if (f) for (let j = f.i + 1; j < f.r.length; j++) { const v = f.r[j]; if (v !== "" && v != null) { out.date = dateOf(v); break; } } }
  const hi = rows.findIndex(isHdr);
  if (hi < 0) { out.warn.push("ไม่พบหัวตาราง Item / Part No. / Qty"); return out; }
  const hdr = rows[hi].map((c) => S(c).toLowerCase());
  const col = (re) => hdr.findIndex((x) => re.test(x));
  const cItem = col(/^item$/), cCode = col(/^part\s*no\.?$/), cDesc = col(/^description$/), cQty = col(QTY_HDR), cRem = col(/^remarks?$/);
  // ★ 2026-12-02 A10036 P-095 / A10037 M-013: หัว "Part No." อยู่คอลัมน์ B แต่เบอร์อยู่ C (หัวกว้าง 2 ช่อง · ไฟล์ .xls ไม่เก็บการรวมเซลล์) → อ่านว่าง "ไม่มี Part No." ทั้งใบ
  //   → ค่าของคอลัมน์ = ช่องแรกที่มีค่า ตั้งแต่ใต้หัวจนถึงก่อนหัวคอลัมน์ถัดไป
  const at = (r, c) => { if (c < 0) return ""; if (S(r[c])) return r[c]; for (let j = c + 1; j < hdr.length && !hdr[j]; j++) if (S(r[j])) return r[j]; return r[c]; };
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i]; const cells = r.map(S);
    if (!cells.some(Boolean)) continue;
    if (cells.some((c) => /^(NOTE|Issued By|Approved By|Date)\s*:?$/i.test(c))) break;
    const code = S(at(r, cCode)); const item = num(at(r, cItem));
    if (!code) { if (item == null) continue; out.warn.push(`แถว Item ${item}: ไม่มี Part No.`); continue; }
    const q = qtyOf(at(r, cQty)); const desc = cDesc >= 0 ? S(at(r, cDesc)) : "";
    const remark = cRem >= 0 ? S(at(r, cRem)) : ""; const rv = /REV\.?\s*([A-Z0-9]+)/i.exec(remark); const vr = /VER\.?\s*(\d{1,2})\b/i.exec(remark);   // ★ 2026-12-11 "Rev.A,Ver.1" → ver 1 (เทียบกับ Ver. ในแบบที่วาง)
    out.items.push({ item, code: code.toUpperCase(), d: desc, qty: q.qty, unit: q.unit, remark, ...(rv ? { rev: rv[1].toUpperCase() } : {}), ...(vr ? { ver: String(Number(vr[1])) } : {}) });
    if (q.qty == null && out.kind !== "modify" && !isTakeOff({ code, d: desc }) && !/MARKING/i.test(desc)) out.warn.push(`${code}: ไม่มีจำนวน`);   // แบบ MARKING ไม่มีจำนวนในใบ (แผงอยู่ในแบบ) = ปกติ   // ใบวัตถุดิบไม่มีจำนวน = ปกติ
  }
  // ★ 2026-12-01 replay A10038 M-009: ช่องอ้างถึงว่าง แต่เขียนไว้ในรายการ "30 mm THK DGU GLASS (Ref.P-003)" → ใช้เลขใบจากรายการ
  if (out.kind === "modify" && !out.refRo) {
    const refs = [...new Set(out.items.flatMap((it) => [...`${it.d} ${it.remark}`.matchAll(/REF\.?\s*:?\s*(P\s*-\s*\d+)/gi)].map((m) => normalizeRO(m[1].replace(/\s+/g, "")))).filter(Boolean))];
    if (refs.length) out.refRo = refs.join(", ");
  }
  // ★ 2026-12-03 อ้างถึงหลายใบ ("P-002,P-004,P-005 ,M-001") → refRos = ใบปล่อยงานทุกใบ · refMods = ใบ Modify เดิม
  if (out.kind === "modify" && out.refRo) { const r = modRefsOf(out.refRo); if (r.ps.length > 1 || r.ms.length) { out.refRos = r.ps; out.refMods = r.ms; } }
  return out;
}

export async function readOrderXlsx(file) {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
  // ชีตที่มีหัวตาราง (ปกติ "form-01") — ไม่มี = ชีตแรก
  // ★ 2026-12-02 เล่นซ้ำ Release จริงทุกโปรเจค: 51 / 1,347 ไฟล์มีหลายชีต (SH-1 / SH-2 … ต่อกัน) — เดิมอ่านแค่ชีตแรก → รายการหายเงียบ ๆ
  //   (A10035 P-184 5 ชีต ~200 รายการ อ่านได้ 40 · P-142 8 ชีต · A10036 P-095 CARE PACKET ชีต 2) → อ่านทุกชีตที่มีหัวตารางแล้วรวมกัน (mergeOrderSheets)
  const grids = []; let first = null;
  for (const n of wb.SheetNames) { const g = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, blankrows: false, defval: "" }); if (!first) first = g; if (g.some(isHdr)) grids.push({ n, g }); }
  if (!grids.length) return fromGrid(first || [], file.name);
  return mergeOrderSheets(grids.map((x) => ({ ...fromGrid(x.g, file.name), sheet: x.n })), file.name);
}
// รวมหลายชีตของใบเดียวกัน: หัวใบ (เลขใบ / วันที่ / Zone) = ชีตที่เลขใบตรงกับชื่อไฟล์ (A10035 P-101: ชีต 1-3 หัวกระดาษยังเขียน P-096 ที่ก็อปฟอร์มมา แต่รายการเป็นของ P-101 เลขลำดับต่อกัน 1-128)
//   ไม่มีชีตไหนตรงชื่อไฟล์ = ชีตแรก · แถวซ้ำทุกช่อง (ลำดับ + เบอร์ + จำนวน) = ชีตก็อป (M-141 "information for revised") → นับครั้งเดียว
export function mergeOrderSheets(parts, fileName = "") {
  if (!parts || !parts.length) return null;
  if (parts.length === 1) { const { sheet, ...o } = parts[0]; return o; }
  const fm = /(?:^|[^A-Z])([PM])\s*-?\s*(\d+(?:\.\d+)?)/i.exec(String(fileName).replace(/\.[a-z0-9]+$/i, ""));
  const same = (o) => !!fm && (fm[1].toUpperCase() === "M" ? Number(o.mNo) === Number(fm[2]) : !!o.ro && roNum(o.ro) === Number(fm[2]));
  const head = parts.find(same) || parts[0];
  const { sheet: _s, ...base } = head;
  const out = { ...base, items: [], warn: [], sheets: parts.length };
  const seen = new Set();
  for (const p of parts) {
    for (const it of p.items) { const k = `${it.item ?? ""}|${NC(it.code)}|${it.qty ?? ""}`; if (seen.has(k)) continue; seen.add(k); out.items.push(it); }
    for (const w of p.warn || []) if (!out.warn.includes(w)) out.warn.push(w);
    const pk = p.kind === "modify" ? p.mNo : p.ro; const hk = head.kind === "modify" ? head.mNo : head.ro;
    if (p !== head && pk && hk && String(pk) !== String(hk)) out.warn.push(`ชีต "${p.sheet}" หัวกระดาษเขียน ${p.roRaw || pk} (ไม่ตรงกับ ${head.roRaw || hk}) — อ่านรายการรวมเป็นใบเดียวกันแล้ว ตรวจด้วย`);
  }
  return out;
}
export async function readOrderPdf(file) { return readOrderPdfWith(await loadPdfJs(), file); }
export async function readOrderPdfWith(pdfjsLib, file) {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const page = await doc.getPage(1); const vp = page.getViewport({ scale: 1 }); const tc = await page.getTextContent();
  const ws = [];
  for (const it of tc.items) { const s = it.str; if (!s || !s.trim()) continue; const tx = pdfjsLib.Util.transform(vp.transform, it.transform); const size = Math.hypot(tx[2], tx[3]); ws.push({ s: s.trim(), x0: tx[4], x1: tx[4] + (it.width * vp.scale || s.length * size * 0.5), top: tx[5] - size * 0.78 }); }
  try { doc.destroy(); } catch { /* ignore */ }
  // จัดเป็นบรรทัด → หาหัวตารางเพื่อรู้ขอบคอลัมน์ → แถวใต้หัวตารางแยกเซลล์ตามคอลัมน์ · บรรทัดอื่นแยกด้วยช่องว่างกว้าง
  const lines = []; for (const w of ws.sort((a, b) => a.top - b.top || a.x0 - b.x0)) { const L = lines[lines.length - 1]; if (L && Math.abs(L.top - w.top) <= 3) L.w.push(w); else lines.push({ top: w.top, w: [w] }); }
  lines.forEach((L) => L.w.sort((a, b) => a.x0 - b.x0));
  const hdrLine = lines.find((L) => { const t = L.w.map((w) => w.s.toLowerCase()); return t.includes("item") && t.some((x) => /^part$|^part no\.?$/.test(x)) && t.some((x) => QTY_HDR.test(x)); });
  let cols = null;
  if (hdrLine) {
    // รวม "Part" + "No." · คอลัมน์ = [ชื่อ, x เริ่ม]
    const merged = []; for (const w of hdrLine.w) { const last = merged[merged.length - 1]; if (last && /^part$/i.test(last.s) && /^no\.?$/i.test(w.s)) { last.s = "Part No."; last.x1 = w.x1; } else merged.push({ ...w }); }
    cols = merged.map((w, i) => ({ name: w.s, x0: i ? (merged[i - 1].x1 + w.x0) / 2 : -1e9, x1: i + 1 < merged.length ? (w.x1 + merged[i + 1].x0) / 2 : 1e9 }));
  }
  const grid = lines.map((L) => {
    const below = cols && L.top > hdrLine.top - 1;
    if (below) { const cells = cols.map(() => []); for (const w of L.w) { const cx = (w.x0 + w.x1) / 2; const i = cols.findIndex((c) => cx >= c.x0 && cx < c.x1); (cells[i < 0 ? cols.length - 1 : i]).push(w.s); } return cells.map((c) => c.join(" ")); }
    const cells = []; let cur = null;
    for (const w of L.w) { if (cur && w.x0 - cur.x1 < 14) { cur.s += " " + w.s; cur.x1 = w.x1; } else { cur = { s: w.s, x1: w.x1 }; cells.push(cur); } }
    // "Attention : SATANEE" → แยกป้ายกับค่า
    return cells.flatMap((c) => { const m = /^([A-Za-z /]+?\s*:)\s*(.*)$/.exec(c.s) || /^(In Reference to the Production Release No\.?)\s+(\S.*)$/i.exec(c.s); return m && m[2] ? [m[1], m[2]] : [c.s]; });
  });
  return fromGrid(grid, file.name);
}
export async function readOrderFile(file) {
  if (/\.pdf$/i.test(file.name)) return readOrderPdf(file);
  if (/\.(xlsx?|xlsm)$/i.test(file.name)) return readOrderXlsx(file);
  throw new Error("รองรับ .pdf / .xls / .xlsx");
}
// เทียบรายการในใบปะหน้า กับของที่จะอยู่ในใบ (plan จาก needOf / planRelease) → ต่อรายการ: found / qty ตรงไหม
//   kinds: panels (code=แบบแผง, qty=จำนวนแผง) · subs · parts · hw/glass/other (ใบเบิก)
export function compareOrder(order, plan) {
  if (!order || !plan) return [];
  const idx = new Map();
  const put = (list, kind) => { for (const x of list || []) { const k = NC(x.code); const e = idx.get(k) || { qty: 0, kind }; e.qty += Number(x.qty) || 0; idx.set(k, e); } };
  put(plan.panels, "panel"); put(plan.subs, "sub"); put(plan.parts, "part"); put(plan.hw, "hw"); put(plan.glass, "glass"); put(plan.other, "other");
  // แถวที่เพิ่มแล้วผูกกับบรรทัดใบปะหน้า (extra.ref) → เทียบด้วยบรรทัดนั้น แม้ Code ที่กรอกต่างจากที่ใบเขียน (เช่น "SEE DRAWING") · เทส: test_72_add_item
  const refKey = (r) => `${r.item ?? ""}|${NC(r.code)}`; const refIdx = new Map();
  for (const [list, kind] of [[plan.panels, "panel"], [plan.subs, "sub"], [plan.parts, "part"], [plan.hw, "hw"], [plan.glass, "glass"], [plan.other, "other"]]) for (const x of list || []) if (x.oref) { const k = refKey(x.oref); const e = refIdx.get(k) || { qty: 0, kind }; e.qty += Number(x.qty) || 0; refIdx.set(k, e); }
  return order.items.map((it) => {
    // ★ 2026-11-17 ใบเขียนเบอร์ไม่มี Rev ("MAL132-5001") แต่ในใบเป็น "MAL132-5001 A" → เทียบโดยไม่สน Rev (รวมทุก Rev ของเบอร์นั้น)
    let e = refIdx.get(refKey(it)) || idx.get(NC(it.code));
    if (!e) { const b = baseOf(it.code); let q = 0, kind = null; for (const [k, v] of idx) if (baseOf(k) === b) { q += v.qty; kind = kind || v.kind; } if (kind) e = { qty: q, kind }; }
    if (!e && isTakeOff(it)) return { ...it, status: "mat", have: 0 };   // ★ 2026-12-01 ใบสั่งวัตถุดิบ — ไม่อยู่ใน Release
    if (!e) return { ...it, status: "missing", have: 0 };
    const ok = it.qty == null || Math.abs(e.qty - it.qty) < 1e-9;
    return { ...it, status: ok ? "ok" : e.qty > it.qty ? "more" : "less", have: e.qty, kind: e.kind };
  });
}

// ★ 2026-12-02 ผู้ใช้ (A10042 P-005): "ทำไมไม่บอก ขาด pdf แบบ" — พาร์ทในใบปะหน้าที่ยังไม่อยู่ในใบ เพราะซับยังไม่มีแบบ → บอกว่าขาดแบบซับเบอร์ไหน
//   ชื่อเบอร์จริง: ซับ = "MSA" + ตัวพาร์ทหลักไม่มี M (MSAAT550-5001 ⊃ MAT550-5001 · SAHZ06-001 ⊃ HZ06-001) → ซับที่ลงท้ายด้วยเบอร์พาร์ท (ตัด M หน้า / Rev)
//   ไม่เจอซับที่ชื่อตรง = null (ไม่เดา)
export function subForPart(code, subs) {
  const p = baseOf(code).replace(/^M(?=[A-Z])/, "");
  if (!p || p.length < 4) return null;
  for (const s of subs || []) { const b = baseOf(s); if (b !== baseOf(code) && /^M?SA/.test(b) && b.endsWith(p)) return s; }
  return null;
}

// ★ 2026-11-17 ผู้ใช้: "ดูจากใบปะหน้าได้ไหม ว่ารอบไหนแผง รอบไหน sub รอบไหน part ให้เลือกให้เอง"
//   ใบจริง: แผง = Description "MARKING DRAWING …" · ซับ = Description "ASSEMBLY" (เบอร์ MSA… / SA…) · ที่เหลือ = พาร์ท
// ★ 2026-12-01 replay ใบจริง: ใบ Release ส่วนใหญ่เป็นใบสั่งวัตถุดิบ (A10035 120 / 202 ใบ) — "TAKE OFF EXTRUSION" · "GLASS TAKE OFF" · เบอร์ A10035-TW-INV-M05
//   ไม่มีแผง / ซับ / พาร์ทให้ปล่อย → ชนิด "mat" (ไม่นับเป็นพาร์ทที่ขาด · ไม่เลือกโหมดให้)
export const isTakeOff = (it) => /-INV-|^A1\d{4}-?'?(TW|US|VMU|EMU)?-?INV/i.test(String((it && it.code) || "").replace(/\s+/g, "")) || /TAKE\s*-?\s*OFF/i.test(String((it && it.d) || ""));
export function orderItemKind(it) {
  const d = String((it && it.d) || ""); const c = String((it && it.code) || "").toUpperCase();
  if (isTakeOff(it)) return "mat";
  // ★ 2026-12-01 replay ใบจริง 9 โปรเจค: แผงเขียน "UNIT ASSEMBLY" (US: UA0901 · MUA-601 · EMU-E-3036-A) / "PANEL ASSEMBLY ( EAST )" (AU: FT01-2-23F · CW-VMU-001)
  //   เดิมรู้จักแค่ "MARKING" → ใบแผงถูกมองเป็นพาร์ททั้งใบ แล้วเลือกโหมด "ปล่อยเฉพาะซับ / พาร์ท" ให้ (A10035 197/202 ใบ)
  if (/MARKING/i.test(d) || /\b(UNIT|PANEL)\s+ASSEMBL/i.test(d)) return "panel";
  if (/^\s*(SUB[\s-]*)?ASSEMBLY/i.test(d) || /^M?SA/.test(c)) return "sub";
  return "part";
}
//   → { panel, sub, part, mode } · mode: "panel" ถ้ามีแผงในใบ · ไม่มีแผง = "items" (ปล่อยเฉพาะซับ / พาร์ท)
export function orderKinds(order) {
  const n = { panel: 0, sub: 0, part: 0, mat: 0 };
  for (const it of (order && order.items) || []) n[orderItemKind(it)]++;
  return { ...n, mode: n.panel ? "panel" : n.sub + n.part ? "items" : null };
}

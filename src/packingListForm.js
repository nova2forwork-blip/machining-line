// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-07 ผู้ใช้ "Packing List ใช้ฟอร์มที่ทำอยู่สิ" — Excel / พิมพ์ ของตารางแพ็กกิ้ง ตามฟอร์มจริงที่ใช้อยู่
//   ต้นแบบ: Y:\A10035-US-Barrington Pacific\Packing List Unit\Pack Units Tower B\Pack Unit L9-12.xlsx ชีต "L09 Ship#BB12"
//   1 บั้ง = 1 หน้า A4 แนวตั้ง:
//     BUNK NO. │ ELEVATION │ LEVEL │ PROJECT.            (Arial 18 หนา · ค่าอยู่ช่อง H:J)
//     No. · Unit No. · Bunk Position · Address Sequence · Description · Width mm · Height mm · Sqm · Quantity Unit · Weight (Lbs)
//     แถวรายการ (อย่างน้อย 11 แถว) · TOTAL (Sqm / จำนวน / น้ำหนัก) · Total Kg. / Lbs (N.W.) · Total (G.W.) · Bunk Size
//   packingListPages() ไม่แตะ DOM → ทดสอบใน tests/ ได้
// ══════════════════════════════════════════════════════════════════════════
const nat = (a, b) => String(a || "").localeCompare(String(b || ""), "en", { numeric: true, sensitivity: "base" });
const n = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const r2 = (v) => Math.round(v * 100) / 100;
export const LB_TO_KG = 0.45359237;
export const MIN_ROWS = 11;
const ELEV = { N: "NORTH", S: "SOUTH", E: "EAST", W: "WEST" };

// ★ 2026-12-08 ผู้ใช้ "ให้กรอกเองได้ด้วย" — ท้ายฟอร์ม: กรอกเองต่อกล่อง (packing_box.foot = { nw_kg, nw_lb, gw_kg, gw_lb, size })
//   กรอก Kg. อย่างเดียว → Lbs คิดให้ (และกลับกัน) · N.W. ไม่ได้กรอก = ผลรวมน้ำหนักในตาราง (Lbs) · G.W. ไม่ได้กรอก = ว่าง
//   คืน { nw: [kg, lb] | null, gw: [kg, lb] | null, size, nwAuto } — ใช้ทั้งหน้าจอ / Excel / PDF ให้ตรงกัน
export function packFoot(foot, wtLbs) {
  const f = foot || {}; const num = (v) => { const t = String(v == null ? "" : v).replace(/,/g, "").trim(); return t !== "" && Number.isFinite(Number(t)) ? Number(t) : null; };
  const pair = (kg, lb) => (kg == null && lb == null ? null : [kg != null ? kg : r2(lb * LB_TO_KG), lb != null ? lb : r2(kg / LB_TO_KG)]);
  const nwT = pair(num(f.nw_kg), num(f.nw_lb));
  const wt = Number(wtLbs) || 0;
  return { nw: nwT || (wt ? [r2(wt * LB_TO_KG), r2(wt)] : null), nwAuto: !nwT && !!wt, gw: pair(num(f.gw_kg), num(f.gw_lb)), size: String(f.size || "").trim() };
}

// ★ 2026-12-08 ผู้ใช้ "ทำมัยฟอมไม่เหมือนของจริง" — กล่อง Ship loose วาดคอลัมน์ตามไฟล์จริงของกล่องนั้น (box.cols = [{ h, k }] จากตอนนำเข้า)
//   ไม่มี cols (กล่องเก่า / สร้างเอง) = ฟอร์มมาตรฐานเดิม · ใช้ชุดเดียวกันทั้งหน้าจอ / Excel / PDF
//   k: no · item · desc · len / w / h (mm) · inch / win / hin (นิ้ว · คิดจาก mm ถ้าไฟล์ไม่ได้ให้มา) · sqm · unit · qty · wt · x (ข้อความตามไฟล์ใน item.x[h])
export const LOOSE_COLS = [{ h: "No.", k: "no" }, { h: "Part Name", k: "item" }, { h: "Description", k: "desc" }, { h: "Length (Inch)", k: "inch" }, { h: "Length (mm)", k: "len" },
  { h: "Quantity", k: "qty" }, { h: "UoM", k: "unit" }, { h: "Weight (Lbs)", k: "wt" }];
const COL_W = { no: 6, item: 14, desc: 30, len: 10, w: 10, h: 10, inch: 10, win: 10, hin: 10, sqm: 8, unit: 8, qty: 10, wt: 12, x: 10 };
export const colWeight = (k) => COL_W[k] || 10;
export const DEC2 = new Set(["inch", "win", "hin", "sqm", "wt"]);   // แสดงทศนิยม 2 ตำแหน่ง
export function looseCols(box) {
  const c = Array.isArray(box && box.cols) ? box.cols.filter((x) => x && x.h && x.k) : [];
  return c.length ? c : LOOSE_COLS;   // ไฟล์จริงไม่มีช่องน้ำหนักในพื้นที่พิมพ์ — น้ำหนักรายแถว (ถ้ามี) ไปรวมที่ N.W. ท้ายฟอร์ม
}
// จำนวนของแถว · ช่องจำนวนในไฟล์ว่าง (x[หัว Quantity] = "") = ว่าง / ไม่นับในยอดรวม
export function looseQty(box, i) {
  const qc = looseCols(box).find((c) => c.k === "qty"); if (qc && i && i.x && i.x[qc.h] === "") return 0;
  return n(i && i.qty) ?? 1;
}
// ค่าของช่อง: ตัวเลข (number) หรือข้อความ · no = ลำดับ
export function looseCell(c, i, idx, { deflt = false, toLbs = 1 } = {}) {
  const x = (i && i.x) || {}; const t = x[c.h];
  if (t === "" && (c.k === "inch" || c.k === "win" || c.k === "hin" || c.k === "qty")) return "";   // ว่างตามไฟล์
  if (t != null && t !== "" && c.k !== "no" && c.k !== "item" && c.k !== "desc" && c.k !== "qty" && c.k !== "unit") return String(t);
  const mm = (k) => n(i[k]) ?? (k === "len" ? n(i.w) : k === "w" ? n(i.len) : null);
  switch (c.k) {
    case "no": return idx + 1;
    case "item": return String(i.item || "").trim();
    case "desc": return String(i.desc || "").trim();
    case "len": case "w": case "h": return mm(c.k);
    case "inch": { const v = mm("len"); return v != null ? r2(v / 25.4) : null; }
    case "win": { const v = mm("w"); return v != null ? r2(v / 25.4) : null; }
    case "hin": { const v = n(i.h); return v != null ? r2(v / 25.4) : null; }
    case "sqm": { const w = mm("w"), h = n(i.h); return w != null && h != null ? r2((w * h * (n(i.qty) ?? 1)) / 1e6) : null; }
    case "unit": return String(i.unit || "").trim() || (deflt ? "pcs." : "");
    case "qty": return n(i.qty) ?? 1;
    case "wt": { const w = n(i.wt); return w ? r2(w * toLbs) : null; }
    default: return t == null ? "" : String(t);
  }
}
// ★ 2026-12-08 ผู้ใช้ "แก้คอลัมเองได้ไหม" — แก้คอลัมน์ของกล่อง loose: rename / move / del / add / reset
//   คืน { cols, items } (ของใหม่ · items ย้ายค่าข้อความ x[หัว] ตามชื่อใหม่ / ลบทิ้งตามคอลัมน์ที่ลบ) หรือ { err: "ข้อความ" } · ไม่แตะของเดิม
export const LOOSE_ADD = [["x", "ช่องข้อความ (ตั้งชื่อเอง)", "Column"], ["inch", "Length (Inch)", "Length (Inch)"], ["len", "Length (mm)", "Length (mm)"], ["win", "Width (Inch)", "Width (Inch)"], ["w", "Width (mm)", "Width (mm)"],
  ["hin", "Height (Inch)", "Height (Inch)"], ["h", "Height (mm)", "Height (mm)"], ["sqm", "Sqm (คิดให้)", "SQM."], ["unit", "Unit / UoM", "Unit"], ["wt", "Weight (Lbs)", "Weight (Lbs)"],
  ["item", "Part Name", "Part Name"], ["desc", "Description", "Description"], ["no", "No.", "No."], ["qty", "Quantity", "Quantity"]];
export function editLooseCols(box, op, j, v) {
  const cs = looseCols(box).map((c) => ({ h: c.h, k: c.k })); const items = (box && box.items) || []; const c = cs[j];
  const same = (a, x) => String(a).trim().toUpperCase() === String(x).trim().toUpperCase();
  const dropX = (h) => (i) => { if (!i.x || !(h in i.x)) return i; const rest = { ...i.x }; delete rest[h]; const o = { ...i, x: rest }; if (!Object.keys(rest).length) delete o.x; return o; };
  if (op === "rename") {
    const h = String(v == null ? "" : v).trim().replace(/\s+/g, " ").slice(0, 60);
    if (!c) return { err: "ไม่มีคอลัมน์นี้" }; if (!h) return { err: "ชื่อคอลัมน์ว่างไม่ได้" }; if (h === c.h) return { cols: cs, items };
    if (cs.some((o, k) => k !== j && same(o.h, h))) return { err: `มีคอลัมน์ชื่อ "${h}" อยู่แล้ว` };
    cs[j] = { ...c, h };
    return { cols: cs, items: items.map((i) => { if (!i.x || !(c.h in i.x)) return i; const nx = {}; Object.entries(i.x).forEach(([k2, val]) => { nx[k2 === c.h ? h : k2] = val; }); return { ...i, x: nx }; }) };
  }
  if (op === "move") { const t = j + v; if (!c || t < 0 || t >= cs.length) return { cols: cs, items }; [cs[j], cs[t]] = [cs[t], cs[j]]; return { cols: cs, items }; }
  if (op === "del") {
    if (!c) return { err: "ไม่มีคอลัมน์นี้" };
    if (c.k === "qty") return { err: "ช่องจำนวน (Quantity) ลบไม่ได้ — ใช้รวมยอด TOTAL" };
    if (cs.length <= 3) return { err: "ต้องมีอย่างน้อย 3 คอลัมน์" };
    cs.splice(j, 1); return { cols: cs, items: items.map(dropX(c.h)) };
  }
  if (op === "add") {
    const a = LOOSE_ADD.find((x) => x[0] === v); if (!a) return { err: "ไม่รู้จักชนิดคอลัมน์" };
    if (cs.length >= 20) return { err: "ได้ไม่เกิน 20 คอลัมน์" };
    if (a[0] !== "x" && cs.some((o) => o.k === a[0])) return { err: `มีคอลัมน์ ${a[1]} อยู่แล้ว` };
    let h = a[2]; if (a[0] === "x") { let n = 1; while (cs.some((o) => same(o.h, `${a[2]} ${n}`))) n++; h = `${a[2]} ${n}`; }
    else if (cs.some((o) => same(o.h, h))) h += " 2";
    const at = cs.findIndex((o) => o.k === "qty"); cs.splice(at < 0 ? cs.length : at, 0, { h, k: a[0] });   // แทรกหน้าช่อง Quantity
    return { cols: cs, items };
  }
  if (op === "reset") return { cols: [], items };
  return { err: "op?" };
}

// หัวกล่อง 4 แถวของฟอร์ม loose แบ่งตามจำนวนคอลัมน์: ป้าย │ ค่า (v ช่องท้าย) · แถว PROJECT NO. = ป้าย (th) │ ชื่องาน (title) │ โปรเจค (v)
export function looseHead(nc) { const v = nc >= 8 ? 3 : nc >= 4 ? 2 : 1; const th = nc >= 6 ? 2 : 1; return { v, lab: nc - v, th, title: Math.max(1, nc - v - th) }; }

// LEVEL ในฟอร์มจริงเป็นตัวเลข (9) · "L09" → 9 · หลายชั้น / อื่น ๆ = ตามที่พิมพ์
const levelOf = (s) => { const t = String(s || "").trim(); const m = /^L?0*(\d+)$/i.exec(t); return m ? Number(m[1]) : t; };

// boxes = กล่องในตารางแพ็กกิ้ง [{ box_no, kind, title, location, level, items: [{ item, desc, pos, addr, w, h, len, qty, wt }] }]
// คืน [{ bunk, elev, level, project, rows: [{ no, unit, pos, addr, desc, w, h, sqm, qty, wt }], sqm, qty, wt, kg }] — เรียงตามเลขบั้ง
export function packingListPages(boxes, { project = "", weightUnit = "lbs" } = {}) {
  const toLbs = String(weightUnit).toLowerCase().startsWith("kg") ? 1 / LB_TO_KG : 1;
  return (boxes || []).filter((b) => b && !b._del && b.box_no).slice().sort((a, b) => nat(a.box_no, b.box_no)).map((b) => {
    const panel = b.kind === "panel";
    const items = (b.items || []).filter((i) => i && (i.item || i.addr || i.desc));
    const rows = items.map((i, k) => {
      const w = n(i.w) ?? n(i.len), h = n(i.h), qty = n(i.qty) ?? 1, wt = n(i.wt);
      return { no: k + 1, unit: String(i.item || "").trim(), pos: String(i.pos || "").trim(), addr: String(i.addr || "").trim(), desc: String(i.desc || "").trim() || (panel ? "Curtain Wall Unit" : ""),
        w, h, sqm: w != null && h != null ? r2((w * h * qty) / 1e6) : null, qty, wt: wt ? r2(wt * toLbs) : null };
    });
    const sum = (k) => r2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
    const wt = sum("wt");
    // ★ 2026-12-07 กล่อง Ship loose = ฟอร์มกล่องจริง (Packing list ship Loose\…\Anchor Packing List.xlsx): BOX NO. / LOCATION: / LEVEL / PROJECT NO. (ชื่องาน · โปรเจค)
    //   No. · Part Name · Description · Length (Inch) · Length (mm) · Quantity · UoM · Weight
    if (b.kind === "loose") {
      const cols = looseCols(b); const deflt = cols === LOOSE_COLS;
      const lr = items.map((i, k) => { const len = n(i.len) ?? n(i.w), qty = looseQty(b, i), w2 = n(i.wt);
        return { no: k + 1, unit: String(i.item || "").trim(), desc: String(i.desc || "").trim(), len, inch: len != null ? r2(len / 25.4) : null, qty, uom: String(i.unit || "").trim() || (deflt ? "pcs." : ""), wt: w2 ? r2(w2 * toLbs) : null,
          cells: cols.map((c) => looseCell(c, i, k, { deflt, toLbs })) }; });
      const ls = (k) => r2(lr.reduce((s, r) => s + (Number(r[k]) || 0), 0)); const lw = ls("wt");
      return { loose: true, bunk: String(b.box_no).trim(), elev: String(b.location || "").trim(), level: String(b.level || "").trim(), project: String(project || "").trim(), title: String(b.title || "").trim(),
        cols: cols.map((c) => ({ h: c.h, k: c.k })), rows: lr, sqm: 0, qty: ls("qty"), wt: lw, kg: lw ? r2(lw * LB_TO_KG) : 0, foot: packFoot(b.foot, lw) };
    }
    return { bunk: String(b.box_no).trim(), elev: ELEV[String(b.location || "").trim().toUpperCase()] || String(b.location || "").trim(), level: levelOf(b.level), project: String(project || "").trim() || String(b.title || "").trim(),
      rows, sqm: sum("sqm"), qty: sum("qty"), wt, kg: wt ? r2(wt * LB_TO_KG) : 0, foot: packFoot(b.foot, wt) };
  });
}

const HEAD = ["No.", "Unit  No.", "Bunk Position", "Address Sequence", "Description", " Width mm", " Height mm", "Sqm", "Quantity Unit", "Weight (Lbs)"];
const WIDTHS = [8.3, 13.3, 12, 14.7, 25.7, 12.9, 12.9, 10.7, 12.7, 13.8];
const XL = (c) => String.fromCharCode(64 + c);
// คอลัมน์ของกล่อง loose บนตาราง G ช่อง (Excel) → [{ c: ช่องเริ่ม (1-based), n: กี่ช่อง }] · ช่องที่เหลือให้ช่องกว้าง (Description) ก่อน
export function looseSpans(cols, G) {
  const sp = cols.map(() => 1); let extra = G - cols.length;
  while (extra-- > 0) { let best = 0; cols.forEach((c, j) => { if (colWeight(c.k) / sp[j] > colWeight(cols[best].k) / sp[best]) best = j; }); sp[best]++; }
  let at = 1; return sp.map((n2) => { const o = { c: at, n: n2 }; at += n2; return o; });
}
const looseGrid = (p) => Math.max(10, (p.cols || LOOSE_COLS).length);

// Excel ตามฟอร์ม (ExcelJS) — ชีตเดียว ทุกบั้งต่อกัน ตัดหน้าทุกบั้ง · Sqm / TOTAL เป็นสูตรเหมือนไฟล์จริง
export function buildPackingListWorkbook(ExcelJS, pages, { sheetName = "Packing List" } = {}) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(String(sheetName).replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Packing List", {
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
      margins: { left: 0.43, right: 0.3, top: 0.75, bottom: 0.5, header: 0.3, footer: 0.3 } } });
  const GMAX = Math.max(10, ...pages.filter((p) => p.loose).map(looseGrid));
  WIDTHS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  for (let j = 11; j <= GMAX; j++) ws.getColumn(j).width = 12.9;   // ใบที่คอลัมน์เกิน 10 (เช่น Louver: ช่องจำนวนต่อตำแหน่ง)
  const thin = { style: "thin" };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const big = { name: "Arial", size: 18, bold: true };
  let r = 1;
  pages.forEach((p, pi) => {
    const start = r;
    const L = !!p.loose;
    const G = L ? looseGrid(p) : 10; const lh = looseHead(G);
    // หัว 4 แถว: ป้าย │ ค่า (3 ช่องท้าย) · loose แถว PROJECT NO. = ป้าย │ ชื่องาน │ โปรเจค
    (L ? [["BOX NO.", p.bunk, 45], ["LOCATION:", p.elev, 24.6], ["LEVEL", p.level, 24.6], ["PROJECT NO.", p.project, 26.25]] : [["BUNK NO.", p.bunk, 45], ["ELEVATION", p.elev, 24.6], ["LEVEL", p.level, 24.6], ["PROJECT.", p.project, 26.25]]).forEach(([k, v, ht], hi) => {
      if (L && hi === 3) {
        const t0 = lh.th + 1, v0 = G - lh.v + 1;
        if (lh.th > 1) ws.mergeCells(r, 1, r, lh.th); if (v0 - 1 > t0) ws.mergeCells(r, t0, r, v0 - 1); if (G > v0) ws.mergeCells(r, v0, r, G);
        [[1, k, "left"], [t0, p.title || null, "center"], [v0, v || null, "center"]].forEach(([col, val, al]) => { const c = ws.getCell(r, col); c.value = val; c.font = big; c.alignment = { horizontal: al, vertical: "middle", shrinkToFit: true }; c.border = box; });
        ws.getRow(r).height = ht; r++; return;
      }
      const v0 = L ? lh.lab + 1 : 8;
      ws.mergeCells(r, 1, r, v0 - 1); ws.mergeCells(r, v0, r, G);
      const a = ws.getCell(r, 1); a.value = k; a.font = big; a.alignment = { horizontal: "left", vertical: "middle" }; a.border = box;
      const c = ws.getCell(r, v0); c.value = v === "" || v == null ? null : v; c.font = big; c.alignment = { horizontal: "center", vertical: "middle", shrinkToFit: true }; c.border = box;
      ws.getRow(r).height = ht; r++;
    });
    // หัวตาราง · loose = หัวคอลัมน์ตามไฟล์จริงของกล่อง พื้นเหลือง (FFFF99 เหมือนไฟล์จริง) · บั้งแผง = พื้นเทาตามไฟล์ Pack Unit
    const cols = L ? p.cols || LOOSE_COLS : null; const sp = L ? looseSpans(cols, G) : null;
    const cellAt = (row, s) => { if (s.n > 1) ws.mergeCells(row, s.c, row, s.c + s.n - 1); return ws.getCell(row, s.c); };
    if (L) cols.forEach((col, j) => { const c = cellAt(r, sp[j]); c.value = col.h; c.font = { name: "Arial", size: 16 }; c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      for (let q = sp[j].c; q < sp[j].c + sp[j].n; q++) { ws.getCell(r, q).border = box; ws.getCell(r, q).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF99" } }; } });
    else HEAD.forEach((t, i) => { const c = ws.getCell(r, i + 1); c.value = t; c.font = { name: "Arial", size: 16 }; c.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; c.border = box;
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } }; });
    ws.getRow(r).height = 45; r++;
    const first = r;
    const nRows = Math.max(MIN_ROWS, p.rows.length);
    const lenAt = L ? cols.findIndex((c) => c.k === "len") : -1;
    for (let k = 0; k < nRows; k++) {
      const x = p.rows[k];
      if (L) {
        cols.forEach((col, j) => { const c = cellAt(r, sp[j]); const v = x ? x.cells[j] : null;
          c.value = v === "" || v == null ? null : col.k === "no" ? String(v) : v; c.font = { name: "Calibri", size: 18 }; c.alignment = { horizontal: "center", vertical: "middle", shrinkToFit: col.k === "desc" || col.k === "x" || col.k === "item" };
          for (let q = sp[j].c; q < sp[j].c + sp[j].n; q++) ws.getCell(r, q).border = box;
          if (typeof v === "number" && DEC2.has(col.k)) c.numFmt = "0.00";
          if (x && col.k === "inch" && typeof v === "number" && lenAt >= 0 && typeof x.cells[lenAt] === "number") c.value = { formula: `${XL(sp[lenAt].c)}${r}/25.4`, result: v }; });
      } else {
        const vals = !x ? Array(10).fill(null) : [String(x.no), x.unit, x.pos, x.addr, x.desc, x.w, x.h, null, x.qty, x.wt];
        vals.forEach((v, i) => { const c = ws.getCell(r, i + 1); c.value = v; c.font = { name: "Calibri", size: 18 }; c.alignment = { horizontal: "center", vertical: "middle", shrinkToFit: i === 4 }; c.border = box; });
        if (x && x.w != null && x.h != null) { const c = ws.getCell(r, 8); c.value = { formula: `F${r}*G${r}*I${r}/1000000`, result: x.sqm }; c.numFmt = "0.00"; }
      }
      ws.getRow(r).height = 27; r++;
    }
    const last = r - 1;
    // TOTAL: บั้งแผง = Sqm / จำนวน / น้ำหนัก · loose = จำนวน / น้ำหนัก (ช่องตามไฟล์)
    const tots = L ? cols.map((c, j) => [c.k, sp[j]]).filter(([k2]) => k2 === "qty" || k2 === "wt").map(([k2, s2]) => [s2, k2 === "qty" ? p.qty : p.wt, k2 === "qty" ? "0" : "0.00"])
      : [[{ c: 8, n: 1 }, p.sqm, "0.00"], [{ c: 9, n: 1 }, p.qty, "0"], [{ c: 10, n: 1 }, p.wt, "0.00"]];
    const t0 = tots.length ? Math.min(...tots.map(([s2]) => s2.c)) : G + 1;
    const tAt = t0 > 2 ? 2 : 1; if (t0 - 1 > tAt) ws.mergeCells(r, tAt, r, t0 - 1);
    const tl = ws.getCell(r, tAt); tl.value = "TOTAL"; tl.font = { name: "Arial", size: 18 }; tl.alignment = { horizontal: "center", vertical: "middle" };
    for (let i = 1; i <= G; i++) ws.getCell(r, i).border = box;
    tots.forEach(([s2, res, fmt]) => { const col = XL(s2.c); const c = cellAt(r, s2);
      c.value = { formula: `SUM(${col}${first}:${col}${last})`, result: res }; c.numFmt = fmt; c.font = { name: "Arial", size: 18 }; c.alignment = { horizontal: "center", vertical: "middle" };
      for (let q = s2.c; q < s2.c + s2.n; q++) ws.getCell(r, q).border = box; });
    ws.getRow(r).height = 30; r += 2;
    // น้ำหนักรวม: N.W. (กรอกเอง / ผลรวมน้ำหนักในตาราง) · G.W. (กรอกเอง) · Bunk Size (กรอกเอง)
    const ft = p.foot || packFoot(null, p.wt);
    [["(N.W.)", ft.nw ? ft.nw[0] : null, ft.nw ? ft.nw[1] : null], ["(G.W.)", ft.gw ? ft.gw[0] : null, ft.gw ? ft.gw[1] : null]].forEach(([lab, kg, lb]) => {
      const s = (col, v, al = "center") => { const c = ws.getCell(r, col); c.value = v; c.font = { name: "Arial", size: 18 }; c.alignment = { horizontal: al, vertical: "middle" }; return c; };
      s(2, "  Total"); const k = s(4, kg); k.numFmt = "#,##0.00"; k.border = { bottom: thin }; s(5, "Kg."); const l = s(6, lb); l.numFmt = "#,##0.00"; l.border = { bottom: thin }; s(7, "Lbs"); s(8, lab);
      ws.getRow(r).height = 27; r += 2;
    });
    const bs = ws.getCell(r, 2); bs.value = L ? "Box Size " : "Bunk Size "; bs.font = { name: "Arial", size: 18 }; bs.alignment = { horizontal: "right" };
    ws.mergeCells(r, 5, r, 6); ws.getCell(r, 5).border = { bottom: thin };
    if (ft.size) { const c = ws.getCell(r, 5); c.value = ft.size; c.font = { name: "Arial", size: 18 }; c.alignment = { horizontal: "center", vertical: "middle" }; }
    ws.getRow(r).height = 27;
    r = start + Math.max(48, r - start + 4);   // บั้งละ 48 แถวเท่าไฟล์จริง (รายการเกิน 11 = ยาวขึ้น)
    if (pi < pages.length - 1) ws.getRow(r - 1).addPageBreak();
  });
  ws.pageSetup.printArea = `A1:${XL(GMAX)}${Math.max(1, r - 1)}`;
  return wb;
}

// หน้าพิมพ์ (บันทึกเป็น PDF ได้) — หน้าตาเดียวกับ Excel · 1 บั้ง / หน้า A4
export function packingListHtml(pages, { title = "Packing List" } = {}) {
  const f2 = (v) => (v == null || v === "" ? "" : Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fv = (v) => (v == null || v === "" ? "" : Number.isInteger(Number(v)) ? String(v) : String(Math.round(Number(v) * 100) / 100));
  const page = (p) => {
    const nRows = Math.max(MIN_ROWS, p.rows.length);
    const L = !!p.loose; const ft = p.foot || packFoot(null, p.wt);
    const cols = L ? p.cols || LOOSE_COLS : null; const nc = L ? cols.length : 10; const lh = looseHead(nc);
    const cv = (c, v) => (v == null || v === "" ? "" : typeof v === "number" ? (DEC2.has(c.k) ? f2(v) : fv(v)) : esc(v));
    const body = Array.from({ length: nRows }, (_, k) => { const x = p.rows[k];
      if (L) return `<tr>${cols.map((c, j) => `<td${c.k === "desc" ? ' class="d"' : ""}>${x ? cv(c, x.cells[j]) : ""}</td>`).join("")}</tr>`;
      return x ? `<tr><td>${x.no}</td><td>${esc(x.unit)}</td><td>${esc(x.pos)}</td><td>${esc(x.addr)}</td><td class="d">${esc(x.desc)}</td><td>${fv(x.w)}</td><td>${fv(x.h)}</td><td>${x.sqm != null ? f2(x.sqm) : ""}</td><td>${fv(x.qty)}</td><td>${x.wt != null ? f2(x.wt) : ""}</td></tr>`
        : "<tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>"; }).join("");
    const hd = L ? [["BOX NO.", p.bunk], ["LOCATION:", p.elev], ["LEVEL", p.level]].map(([k, v], i) => `<tr class="h${i ? "" : " h1"}"><th colspan="${lh.lab}">${k}</th><td colspan="${lh.v}">${esc(v)}</td></tr>`).join("") + `<tr class="h"><th colspan="${lh.th}">PROJECT NO.</th><td colspan="${lh.title}">${esc(p.title)}</td><td colspan="${lh.v}">${esc(p.project)}</td></tr>`
      : [["BUNK NO.", p.bunk], ["ELEVATION", p.elev], ["LEVEL", p.level], ["PROJECT.", p.project]].map(([k, v], i) => `<tr class="h${i ? "" : " h1"}"><th colspan="7">${k}</th><td colspan="3">${esc(v)}</td></tr>`).join("");
    return `<section class="pg"><table class="t">
      <colgroup>${(L ? cols.map((c) => colWeight(c.k)) : WIDTHS).map((w, _, a) => `<col style="width:${(w / a.reduce((s2, x2) => s2 + x2, 0)) * 100}%">`).join("")}</colgroup>
      ${hd}
      <tr class="th${L ? " y" : ""}">${(L ? cols.map((c) => c.h) : HEAD).map((t) => `<th>${esc(t.trim())}</th>`).join("")}</tr>
      ${body}
      ${L ? (() => { const t0 = cols.findIndex((c) => c.k === "qty" || c.k === "wt"); const pre = t0 < 0 ? nc : t0;
        return `<tr class="tot">${pre > 1 ? `<td></td><td colspan="${pre - 1}">TOTAL</td>` : pre === 1 ? "<td>TOTAL</td>" : ""}${cols.slice(pre).map((c) => `<td>${c.k === "qty" ? fv(p.qty) : c.k === "wt" && p.wt ? f2(p.wt) : ""}</td>`).join("")}</tr>`; })() : `<tr class="tot"><td></td><td colspan="6">TOTAL</td><td>${f2(p.sqm)}</td><td>${fv(p.qty)}</td><td>${p.wt ? f2(p.wt) : ""}</td></tr>`}
    </table>
    <div class="w"><span>Total</span><b>${ft.nw ? f2(ft.nw[0]) : ""}</b><span>Kg.</span><b>${ft.nw ? f2(ft.nw[1]) : ""}</b><span>Lbs</span><span>(N.W.)</span></div>
    <div class="w"><span>Total</span><b>${ft.gw ? f2(ft.gw[0]) : ""}</b><span>Kg.</span><b>${ft.gw ? f2(ft.gw[1]) : ""}</b><span>Lbs</span><span>(G.W.)</span></div>
    <div class="w bs"><span>${L ? "Box Size" : "Bunk Size"}</span><b class="wide">${esc(ft.size)}</b></div>
    </section>`;
  };
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: A4 portrait; margin: 12mm 9mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; }
    .pg { page-break-after: always; break-after: page; padding: 0; }
    .pg:last-child { page-break-after: auto; break-after: auto; }
    .t { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .t td, .t th { border: 1px solid #000; text-align: center; vertical-align: middle; padding: 1px 3px; overflow: hidden; white-space: nowrap; }
    .h th { text-align: left; font-size: 17px; font-weight: 700; height: 9mm; padding-left: 6px; }
    .h td { font-size: 17px; font-weight: 700; }
    .h1 th, .h1 td { height: 15mm; }
    .th.y th { background: #ffff99; }
    .th th { background: #d9d9d9; font-weight: 400; font-size: 12.5px; height: 15mm; white-space: normal; line-height: 1.15; }
    .t tr:not(.h):not(.th) td { font-family: Calibri, Arial, sans-serif; font-size: 15px; height: 9.3mm; }
    .t td.d { font-size: 13px; text-overflow: ellipsis; }
    .tot td { font-size: 16px !important; height: 10.5mm !important; }
    .w { display: grid; grid-template-columns: 22% 18% 9% 18% 9% 14%; align-items: end; gap: 0 6px; font-size: 16px; margin-top: 7mm; }
    .w span:first-child { text-align: center; }
    .w b { border-bottom: 1px solid #000; text-align: center; font-weight: 400; min-height: 7mm; }
    .w.bs { grid-template-columns: 22% 36%; }
    .w.bs span { text-align: right; }
  </style></head><body>${pages.map(page).join("")}
  <script>window.onload = function () { if (window.__noPrint) return; setTimeout(function () { window.print(); }, 150); };</script></body></html>`;
}

export function printPackingList(pages, opts = {}) {
  const w = window.open("", "_blank", "width=900,height=1000");
  if (!w) return false;
  w.document.write(packingListHtml(pages, opts)); w.document.close();
  return true;
}

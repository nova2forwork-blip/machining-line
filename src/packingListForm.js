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
      const lr = items.map((i, k) => { const len = n(i.len) ?? n(i.w), qty = n(i.qty) ?? 1, w2 = n(i.wt);
        return { no: k + 1, unit: String(i.item || "").trim(), desc: String(i.desc || "").trim(), len, inch: len != null ? r2(len / 25.4) : null, qty, uom: String(i.unit || "").trim() || "pcs.", wt: w2 ? r2(w2 * toLbs) : null }; });
      const ls = (k) => r2(lr.reduce((s, r) => s + (Number(r[k]) || 0), 0)); const lw = ls("wt");
      return { loose: true, bunk: String(b.box_no).trim(), elev: String(b.location || "").trim(), level: String(b.level || "").trim(), project: String(project || "").trim(), title: String(b.title || "").trim(),
        rows: lr, sqm: 0, qty: ls("qty"), wt: lw, kg: lw ? r2(lw * LB_TO_KG) : 0, foot: packFoot(b.foot, lw) };
    }
    return { bunk: String(b.box_no).trim(), elev: ELEV[String(b.location || "").trim().toUpperCase()] || String(b.location || "").trim(), level: levelOf(b.level), project: String(project || "").trim() || String(b.title || "").trim(),
      rows, sqm: sum("sqm"), qty: sum("qty"), wt, kg: wt ? r2(wt * LB_TO_KG) : 0, foot: packFoot(b.foot, wt) };
  });
}

const HEAD = ["No.", "Unit  No.", "Bunk Position", "Address Sequence", "Description", " Width mm", " Height mm", "Sqm", "Quantity Unit", "Weight (Lbs)"];
const HEAD_LOOSE = ["No.", "Part  Name", "Description", "", "", "Length (Inch)", "Length (mm)", "Quantity", "UoM", "Weight (Lbs)"];
const WIDTHS = [8.3, 13.3, 12, 14.7, 25.7, 12.9, 12.9, 10.7, 12.7, 13.8];

// Excel ตามฟอร์ม (ExcelJS) — ชีตเดียว ทุกบั้งต่อกัน ตัดหน้าทุกบั้ง · Sqm / TOTAL เป็นสูตรเหมือนไฟล์จริง
export function buildPackingListWorkbook(ExcelJS, pages, { sheetName = "Packing List" } = {}) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(String(sheetName).replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Packing List", {
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
      margins: { left: 0.43, right: 0.3, top: 0.75, bottom: 0.5, header: 0.3, footer: 0.3 } } });
  WIDTHS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const thin = { style: "thin" };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const big = { name: "Arial", size: 18, bold: true };
  let r = 1;
  pages.forEach((p, pi) => {
    const start = r;
    // หัว 4 แถว: ป้าย A:G · ค่า H:J
    const L = !!p.loose;
    (L ? [["BOX NO.", p.bunk, 45], ["LOCATION:", p.elev, 24.6], ["LEVEL", p.level, 24.6], ["PROJECT NO.", p.project, 26.25]] : [["BUNK NO.", p.bunk, 45], ["ELEVATION", p.elev, 24.6], ["LEVEL", p.level, 24.6], ["PROJECT.", p.project, 26.25]]).forEach(([k, v, ht], hi) => {
      if (L && hi === 3) {   // PROJECT NO. │ ชื่องาน (C:G) │ โปรเจค (H:J)
        ws.mergeCells(r, 1, r, 2); ws.mergeCells(r, 3, r, 7); ws.mergeCells(r, 8, r, 10);
        [[1, k, "left"], [3, p.title || null, "center"], [8, v || null, "center"]].forEach(([col, val, al]) => { const c = ws.getCell(r, col); c.value = val; c.font = big; c.alignment = { horizontal: al, vertical: "middle", shrinkToFit: true }; c.border = box; });
        ws.getRow(r).height = ht; r++; return;
      }
      ws.mergeCells(r, 1, r, 7); ws.mergeCells(r, 8, r, 10);
      const a = ws.getCell(r, 1); a.value = k; a.font = big; a.alignment = { horizontal: "left", vertical: "middle" }; a.border = box;
      const c = ws.getCell(r, 8); c.value = v === "" || v == null ? null : v; c.font = big; c.alignment = { horizontal: "center", vertical: "middle", shrinkToFit: true }; c.border = box;
      ws.getRow(r).height = ht; r++;
    });
    // หัวตาราง
    if (L) ws.mergeCells(r, 3, r, 5);
    (L ? HEAD_LOOSE : HEAD).forEach((t, i) => { const c = ws.getCell(r, i + 1); c.value = t; c.font = { name: "Arial", size: 16 }; c.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; c.border = box;
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } }; });
    ws.getRow(r).height = 45; r++;
    const first = r;
    const nRows = Math.max(MIN_ROWS, p.rows.length);
    for (let k = 0; k < nRows; k++) {
      const x = p.rows[k];
      if (L) ws.mergeCells(r, 3, r, 5);
      const vals = !x ? [null, null, null, null, null, null, null, null, null, null] : L ? [String(x.no), x.unit, x.desc, null, null, x.inch, x.len, x.qty, x.uom, x.wt] : [String(x.no), x.unit, x.pos, x.addr, x.desc, x.w, x.h, null, x.qty, x.wt];
      vals.forEach((v, i) => { const c = ws.getCell(r, i + 1); c.value = v; c.font = { name: "Calibri", size: 18 }; c.alignment = { horizontal: "center", vertical: "middle", shrinkToFit: i === (L ? 2 : 4) }; c.border = box; });
      if (L && x && x.len != null) { const c = ws.getCell(r, 6); c.value = { formula: `G${r}/25.4`, result: x.inch }; c.numFmt = "0.00"; }
      if (!L && x && x.w != null && x.h != null) { const c = ws.getCell(r, 8); c.value = { formula: `F${r}*G${r}*I${r}/1000000`, result: x.sqm }; c.numFmt = "0.00"; }
      ws.getRow(r).height = 27; r++;
    }
    const last = r - 1;
    ws.mergeCells(r, 2, r, 7);
    const tl = ws.getCell(r, 2); tl.value = "TOTAL"; tl.font = { name: "Arial", size: 18 }; tl.alignment = { horizontal: "center", vertical: "middle" };
    for (let i = 1; i <= 10; i++) ws.getCell(r, i).border = box;
    (L ? [[8, p.qty, "0"], [10, p.wt, "0.00"]] : [[8, p.sqm, "0.00"], [9, p.qty, "0"], [10, p.wt, "0.00"]]).forEach(([col, res, fmt]) => { const L = "ABCDEFGHIJ"[col - 1];
      const c = ws.getCell(r, col); c.value = { formula: `SUM(${L}${first}:${L}${last})`, result: res }; c.numFmt = fmt; c.font = { name: "Arial", size: 18 }; c.alignment = { horizontal: "center", vertical: "middle" }; });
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
  ws.pageSetup.printArea = `A1:J${Math.max(1, r - 1)}`;
  return wb;
}

// หน้าพิมพ์ (บันทึกเป็น PDF ได้) — หน้าตาเดียวกับ Excel · 1 บั้ง / หน้า A4
export function packingListHtml(pages, { title = "Packing List" } = {}) {
  const f2 = (v) => (v == null || v === "" ? "" : Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fv = (v) => (v == null || v === "" ? "" : Number.isInteger(Number(v)) ? String(v) : String(Math.round(Number(v) * 100) / 100));
  const page = (p) => {
    const nRows = Math.max(MIN_ROWS, p.rows.length);
    const L = !!p.loose; const ft = p.foot || packFoot(null, p.wt);
    const body = Array.from({ length: nRows }, (_, k) => { const x = p.rows[k];
      if (L) return x ? `<tr><td>${x.no}</td><td>${esc(x.unit)}</td><td class="d" colspan="3">${esc(x.desc)}</td><td>${x.inch != null ? f2(x.inch) : ""}</td><td>${fv(x.len)}</td><td>${fv(x.qty)}</td><td>${esc(x.uom)}</td><td>${x.wt != null ? f2(x.wt) : ""}</td></tr>`
        : '<tr><td></td><td></td><td colspan="3"></td><td></td><td></td><td></td><td></td><td></td></tr>';
      return x ? `<tr><td>${x.no}</td><td>${esc(x.unit)}</td><td>${esc(x.pos)}</td><td>${esc(x.addr)}</td><td class="d">${esc(x.desc)}</td><td>${fv(x.w)}</td><td>${fv(x.h)}</td><td>${x.sqm != null ? f2(x.sqm) : ""}</td><td>${fv(x.qty)}</td><td>${x.wt != null ? f2(x.wt) : ""}</td></tr>`
        : "<tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>"; }).join("");
    const hd = L ? [["BOX NO.", p.bunk], ["LOCATION:", p.elev], ["LEVEL", p.level]].map(([k, v], i) => `<tr class="h${i ? "" : " h1"}"><th colspan="7">${k}</th><td colspan="3">${esc(v)}</td></tr>`).join("") + `<tr class="h"><th colspan="2">PROJECT NO.</th><td colspan="5">${esc(p.title)}</td><td colspan="3">${esc(p.project)}</td></tr>`
      : [["BUNK NO.", p.bunk], ["ELEVATION", p.elev], ["LEVEL", p.level], ["PROJECT.", p.project]].map(([k, v], i) => `<tr class="h${i ? "" : " h1"}"><th colspan="7">${k}</th><td colspan="3">${esc(v)}</td></tr>`).join("");
    return `<section class="pg"><table class="t">
      <colgroup>${[8.3, 13.3, 12, 14.7, 25.7, 12.9, 12.9, 10.7, 12.7, 13.8].map((w) => `<col style="width:${w}%">`).join("")}</colgroup>
      ${hd}
      <tr class="th">${L ? ["No.", "Part Name", "Description", "Length (Inch)", "Length (mm)", "Quantity", "UoM", "Weight (Lbs)"].map((t, i) => `<th${i === 2 ? ' colspan="3"' : ""}>${t}</th>`).join("") : HEAD.map((t) => `<th>${esc(t.trim())}</th>`).join("")}</tr>
      ${body}
      ${L ? `<tr class="tot"><td></td><td colspan="6">TOTAL</td><td>${fv(p.qty)}</td><td></td><td>${p.wt ? f2(p.wt) : ""}</td></tr>` : `<tr class="tot"><td></td><td colspan="6">TOTAL</td><td>${f2(p.sqm)}</td><td>${fv(p.qty)}</td><td>${p.wt ? f2(p.wt) : ""}</td></tr>`}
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

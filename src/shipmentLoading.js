// ══════════════════════════════════════════════════════════════════════════
// แท็บ Shipment Loading — ฟอร์มแผนส่งของแบบไฟล์ Excel "Shipment Loading" ของจริง (ชีต "Shipment Tower B")
//   ★ 2026-12-07 ผู้ใช้ "Shipment Loading … เอาตาม excel" · "ฟอม excel"
//   คอลัมน์: No. | Shipment | LOADING | Description | Pallet No. | Q'ty (Bunk) | Q'ty (Unit) | Q'ty (Box) | Q'ty Container | (Con No.)
//   1 แถว = 1 ตู้ (บั้งในตู้คั่นด้วย ,) · ของที่ไม่ใช่บั้งแผงไม่มีตู้ = 1 แถวต่อชื่องาน · ปิดท้ายแต่ละชิปด้วยแถว TOTAL (สีส้มอ่อน)
//   ชิปย่อย (#BB05-1 / #BB05-2 / #BB08A) อยู่ใน No. เดียวกัน (เลขชิปหลัก) · TOTAL รวมทั้ง No.
//   ข้อมูลมาจากตารางแพ็กกิ้ง (ชิป / ตู้ ของแต่ละบั้ง) + วันที่ชิป — ไม่แตะ DOM / ฐานข้อมูล (ทดสอบตรงใน tests/)
// ══════════════════════════════════════════════════════════════════════════

const natCmp = (a, b) => String(a || "").localeCompare(String(b || ""), "en", { numeric: true, sensitivity: "base" });
const up = (s) => String(s == null ? "" : s).trim().toUpperCase();
// "#BB05-1" / "#BB08A" → "#BB05" (เลขชิปหลัก ใช้จัด No. / TOTAL)
export const baseShip = (s) => { const m = /^(#?[A-Z]*\d+)/.exec(up(s)); return m ? m[1] : up(s); };
// "CNTR-004" → "Con No.4" (แบบที่เขียนในไฟล์)
// ★ 2026-12-08 จำลอง Release ครบวงจร: เลขตู้จริง (ISO เช่น TGHU1234567) เดิมกลายเป็น "Con No.1234567" (ตัดตัวอักษรทิ้ง) → แปลงเฉพาะเลขลำดับตู้ (CNTR-004 / 4)
export const conLabel = (c) => { const m = /^(?:CNTR-?)?0*(\d{1,3})$/i.exec(String(c || "").trim()); return c ? (m ? `Con No.${Number(m[1])}` : String(c).trim()) : ""; };
// ชั้นของบั้ง: ช่อง level ("L01" / "L09 / L10") หรือจากเลขบั้ง (BB-L01-C02 · BB-LOB-L02-C01) → "L1"
function levelsOf(b) {
  const out = []; const add = (n) => { const t = `L${Number(n)}`; if (!out.includes(t)) out.push(t); };
  String(b.level || "").split(/[\s,/]+/).forEach((x) => {
    const m = /^L?0*(\d{1,3})$/i.exec(x); if (m) { add(m[1]); return; }
    // ★ 2026-12-07 ช่วงชั้นของกล่อง loose: "L1-15" / "L01-15" / "1-4" (Bird mesh / Gasket / Door cover)
    const r = /^L?0*(\d{1,3})-L?0*(\d{1,3})$/i.exec(x); if (r && Number(r[1]) <= Number(r[2]) && Number(r[2]) - Number(r[1]) <= 200) for (let n = Number(r[1]); n <= Number(r[2]); n++) add(n);
  });
  if (!out.length) { const m = /-L0*(\d{1,3})(?=-|$)/i.exec(String(b.box_no || "")); if (m) add(m[1]); }
  return out;
}
// ★ 2026-12-07 ชั้นติดกัน 3 ชั้นขึ้นไปเขียนเป็นช่วงแบบฟอร์มทำมือ: L4,L5,L6,L7 → "L4-L7" (2 ชั้นคงเดิม "L4,L5")
export function levelText(lv) {
  const n = [...new Set((lv || []).map((x) => Number(String(x).replace(/^L/i, ""))).filter((x) => x > 0))].sort((a, z) => a - z);
  const out = [];
  for (let i = 0; i < n.length;) { let j = i; while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
    if (j - i >= 2) out.push(`L${n[i]}-L${n[j]}`); else for (let k = i; k <= j; k++) out.push(`L${n[k]}`); i = j + 1; }
  return out.join(",");
}
const isLob = (b) => /(^|-)LOB(-|$)/i.test(String(b.box_no || ""));
// ★ 2026-12-07 ชื่องานของกล่อง: ช่องชื่องาน · ไม่มี = คำอธิบายรายการแรก (BB-LOB-SB1 → SILICONE BOOT · BB-JML-001 → TYPICAL FEMALE VERTICAL)
const nameOf = (b) => String(b.title || "").trim() || String(((b.items || []).find((i) => String(i.desc || "").trim()) || {}).desc || "").trim();
// Description ของแถวของ loose = ชื่องาน + ช่วงชั้น ("ANCHOR L5-L15") · ไม่มีชื่อ = ว่าง (ไม่ใส่แค่ชั้น จะดูเหมือนแถวแผง)
const looseDesc = (k, its) => (k ? [k, levelText(its.flatMap(levelsOf))].filter(Boolean).join(" ") : "");
const units = (b) => (b.items || []).reduce((s, i) => s + (Number(i.qty) > 0 ? Number(i.qty) : 1), 0);

// boxes = กล่องในตารางแพ็กกิ้ง [{ box_no, kind, title, level, ship, cntr, items }] · dates = { "#BB04": "2026-10-29" } · sizes = { "CNTR-004": "1X45'", "#BB01": "1X20'" } · sites = { "#BB04": "Artclad" } (ที่โหลด)
//   → { rows: [{ t: "row" | "total", no, ship, load, desc, pallets, bunk, unit, box, size, con }], ships, bunks, units, boxes, cntrs, noShip }
export function shipmentLoadingModel(boxes = [], dates = {}, sizes = {}, sites = {}) {
  const list = (boxes || []).filter((b) => b && !b._del && b.box_no);
  const byShip = new Map();
  for (const b of list) { const s = up(b.ship); if (!byShip.has(s)) byShip.set(s, []); byShip.get(s).push(b); }
  const ships = [...byShip.keys()].filter(Boolean).sort((a, z) => natCmp(baseShip(a), baseShip(z)) || natCmp(a, z));
  const groups = []; for (const s of ships) { const g = baseShip(s); const last = groups[groups.length - 1]; if (last && last.base === g) last.ships.push(s); else groups.push({ base: g, ships: [s] }); }
  // ★ 2026-12-07 No. = เลขของชิปแบบไฟล์ทำมือ (#BB04 → 4) · ชิปของตึกอื่นที่ไม่มีอักษรนำ (#25 ไปกับ Shipment 25 Tower A)
  //   รวมอยู่ No. เดียวกับชิปถัดไป (ไฟล์ทำมือ: #25 = No. 1 แล้ว #BB01 ต่อใต้ No. เดียวกัน) · ไม่มีเลข = นับต่อ
  const hasPre = (b) => /^#?[A-Z]+\d/.test(b);
  if (groups.some((g) => hasPre(g.base))) for (let i = groups.length - 2; i >= 0; i--) if (!hasPre(groups[i].base) && hasPre(groups[i + 1].base)) { groups[i + 1].ships = [...groups[i].ships, ...groups[i + 1].ships]; groups.splice(i, 1); }
  if (byShip.has("")) groups.push({ base: "", ships: [""] });
  const rows = []; let no = 0, tB = 0, tU = 0, tX = 0; const allC = new Set();
  for (const g of groups) {
    if (g.base) { const m = /(\d+)$/.exec(baseShip(g.ships.find((x) => hasPre(baseShip(x))) || g.base)); no = m ? Number(m[1]) : no + 1; }
    let start = rows.length; let firstOfNo = true; let cs = new Set(); let segShips = [];
    // ★ 2026-12-07 ชิปย่อยเลข (#BB05-1 / -2) ปิด TOTAL เดียว · ชิปต่อตัวอักษร (#BB08A) อยู่ No. เดียวกันแต่ปิด TOTAL ของตัวเอง (แบบฟอร์มทำมือ)
    const segOf = (s) => up(s).replace(/-\d+$/, "");
    const close = () => {
      const part = rows.slice(start);
      const sum = (f) => part.reduce((n, r) => n + (Number(r[f]) || 0), 0);
      const tot = { t: "total", no: "", ship: "", load: "", desc: "", pallets: g.base ? totalLabel(segShips) : "TOTAL (ยังไม่มีชิป)", bunk: sum("bunk"), unit: sum("unit"), box: sum("box"), size: cs.size || "", con: "", from: start };
      rows.push(tot); tB += tot.bunk; tU += tot.unit; tX += tot.box; start = rows.length; cs = new Set(); segShips = [];
    };
    // ★ 2026-12-07 ไฟล์ทำมือ: "Total – Loading at Artclad" / "… at Wangnoi" (ที่โหลดของชิป) · ไม่ได้ระบุ = "TOTAL"
    const totalLabel = (ss) => { const at = [...new Set(ss.map((x) => String((sites || {})[x] || "").trim()).filter(Boolean))]; return at.length ? `Total – Loading at ${at.join(" / ")}` : "TOTAL"; };
    g.ships.forEach((s, si) => {
      const bx = byShip.get(s) || []; let firstOfShip = true; let prevDesc = null; segShips.push(s);
      const push = (r) => {
        rows.push({ t: "row", no: firstOfNo && g.base ? no : "", ship: firstOfShip ? (s || "ยังไม่มีชิป") : "", load: firstOfShip ? (dates || {})[s] || "" : "", ...r,
          desc: r.desc === prevDesc ? "" : r.desc });
        prevDesc = r.desc; firstOfNo = false; firstOfShip = false;
      };
      // ตู้ (เรียงเลขตู้) → ของในตู้ทั้งหมด 1 แถว
      const shipStart = rows.length; const byC = new Map(); for (const b of bx) if (b.cntr) { const c = up(b.cntr); if (!byC.has(c)) byC.set(c, []); byC.get(c).push(b); }
      for (const c of [...byC.keys()].sort(natCmp)) {
        const its = byC.get(c).slice().sort((a, z) => natCmp(a.box_no, z.box_no)); cs.add(c); allC.add(c);
        const pan = its.filter((b) => b.kind === "panel"), oth = its.filter((b) => b.kind !== "panel");
        const lv = [...new Set(pan.flatMap(levelsOf))].sort(natCmp);
        if (!pan.length) { push({ desc: [...new Set(oth.map(nameOf).filter(Boolean))].join(", "), pallets: its.map((b) => b.box_no).join(","), bunk: null, unit: null, box: oth.length, size: (sizes || {})[c] || "", con: conLabel(c) }); continue; }
        push({ desc: pan.every(isLob) ? `LOB ${levelText(lv)}`.trim() : levelText(lv), pallets: pan.map((b) => b.box_no).join(","), bunk: pan.length, unit: pan.reduce((n, b) => n + units(b), 0) || null, box: null, size: (sizes || {})[c] || "", con: conLabel(c) });
        // ★ 2026-12-07 ของอื่นที่ขึ้นตู้เดียวกับแผง (Silicone boot / Door jamb cover / Care Package) = แถวของตัวเองตามชื่องาน แบบไฟล์ทำมือ
        //   (เดิมรวมในแถวแผง → Description เห็นแค่ชั้น) · ยังบอก Con No. ไว้ว่าอยู่ตู้ไหน
        const byT2 = new Map(); for (const b of oth) { const k = nameOf(b); if (!byT2.has(k)) byT2.set(k, []); byT2.get(k).push(b); }
        for (const k of [...byT2.keys()].sort(natCmp)) { const g2 = byT2.get(k);
          push({ desc: looseDesc(k, g2), pallets: g2.map((b) => b.box_no).join(","), bunk: null, unit: null, box: g2.length, size: "", con: conLabel(c) }); }
      }
      // ไม่มีตู้ → แยกตามชื่องาน (บั้งแผงที่ยังไม่มีตู้ = 1 แถว)
      const loose = bx.filter((b) => !b.cntr); const byT = new Map();
      for (const b of loose) { const k = b.kind === "panel" ? "\u0000panel" : nameOf(b); if (!byT.has(k)) byT.set(k, []); byT.get(k).push(b); }
      for (const k of [...byT.keys()].sort((a, z) => (a === "\u0000panel" ? -1 : z === "\u0000panel" ? 1 : natCmp(a, z)))) {
        const its = byT.get(k).slice().sort((a, z) => natCmp(a.box_no, z.box_no));
        if (k === "\u0000panel") push({ desc: levelText(its.flatMap(levelsOf)), pallets: its.map((b) => b.box_no).join(","), bunk: its.length, unit: its.reduce((n, b) => n + units(b), 0) || null, box: null, size: "", con: "" });
        // ★ 2026-12-07 ไฟล์ทำมือเขียนชั้นต่อท้ายชื่องาน: "ANCHOR  L5-15" · "Silicone boot  L1-8" → ชื่องาน + ช่วงชั้นของกล่องในแถว
        else push({ desc: looseDesc(k, its), pallets: its.map((b) => b.box_no).join(","), bunk: null, unit: null, box: its.length, size: "", con: "" });
      }
      // ★ 2026-12-07 ชิปที่ไม่มีเลขตู้เลย (ส่ง loose): ขนาดตู้ของทั้งชิป sizes["#BB01"] = "1X20'" อยู่แถวแรกของชิป แบบไฟล์ทำมือ
      if (!byC.size && rows[shipStart]) rows[shipStart].size = (sizes || {})[s] || "";
      if (si === g.ships.length - 1 || segOf(g.ships[si + 1]) !== segOf(s)) close();
    });
  }
  return { rows, ships: ships.length, bunks: tB, units: tU, boxes: tX, cntrs: allC.size, noShip: (byShip.get("") || []).length };
}

// วันที่แบบในไฟล์: "29 Oct 26"
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const loadText = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${Number(m[3])} ${MON[Number(m[2]) - 1]} ${m[1].slice(2)}` : ""; };
// ★ 2026-12-07 ช่อง LOADING ใน Excel = วันที่จริง (เรียง / กรอง / คำนวณได้) แสดง "29 Oct 26" เหมือนไฟล์ทำมือ
const loadDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null; };

// ── Excel ── ฟอร์มเดียวกับไฟล์จริง: Arial 11 · หัว 2 แถว (ชื่อแผน / หัวคอลัมน์ขอบหนา) · ช่อง LOADING เหลือง · แถว TOTAL ส้มอ่อน + สูตร SUM
//   A4 แนวนอน พอดีหน้ากว้าง · ตรึงหัว 2 แถว + 3 คอลัมน์แรก
export function buildShipmentWorkbook(ExcelJS, model, { title = "Plan Ship", building = "", sheetName = "Shipment Loading" } = {}) {
  const wb = new ExcelJS.Workbook(); wb.creator = "Artclad Production";
  wb.calcProperties = { ...(wb.calcProperties || {}), fullCalcOnLoad: true };   // ★ 2026-12-07 ยอด SUM ที่เป็น 0 ไม่มีค่าเก็บในไฟล์ → ให้ Excel คำนวณใหม่ตอนเปิด
  const ws = wb.addWorksheet(String(sheetName).replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Shipment Loading", {
    views: [{ state: "frozen", xSplit: 3, ySplit: 2, zoomScale: 80 }],
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.2, right: 0.2, top: 0.3, bottom: 0.3, header: 0.3, footer: 0.3 }, printTitlesRow: "1:2" } });
  ws.columns = [8.7, 12, 14.7, 25, 120, 10.7, 10.7, 10.7, 13.3, 13.9].map((width) => ({ width }));
  const F = { name: "Arial", size: 11, family: 2 }; const M = { style: "medium" }, T = { style: "thin" };
  const ORANGE = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8CBAD" } }, YELLOW = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
  ws.getRow(1).height = 30; ws.getRow(2).height = 30;
  ws.getCell("A1").value = title; ws.getCell("E1").value = building || "";
  for (let c = 1; c <= 9; c++) { const x = ws.getRow(1).getCell(c); x.font = { ...F, bold: true }; x.border = { bottom: M }; x.alignment = { horizontal: c === 5 ? "center" : "left", vertical: "middle" }; }
  ["No.", "Shipment", "LOADING", "Description", "Pallet No.", "Q'ty  (Bunk)", "  Q'ty  (Unit)", "Q'ty  (Box)", "Q'ty Container"].forEach((h, i) => {
    const x = ws.getRow(2).getCell(i + 1); x.value = h; x.font = { ...F, bold: true }; x.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; x.border = { left: M, right: M, top: M, bottom: M }; });
  let r = 3;
  for (const it of model.rows || []) {
    const row = ws.getRow(r); row.height = 20.1; const tot = it.t === "total";
    if (tot) {
      const a = it.from + 3, z = r - 1; const f = (col) => (z >= a ? { formula: `SUM(${col}${a}:${col}${z})`, result: it[{ F: "bunk", G: "unit", H: "box" }[col]] } : 0);
      row.values = ["", "", "", "", it.pallets, f("F"), f("G"), f("H"), it.size || null];
    } else row.values = [it.no === "" ? null : it.no, it.ship || null, loadDate(it.load), it.desc || null, it.pallets || null, it.bunk, it.unit, it.box, it.size || null, it.con || null];
    for (let c = 1; c <= 9; c++) {
      const x = row.getCell(c);
      x.font = { ...F, bold: tot || c === 9 }; x.alignment = { horizontal: c === 5 && !tot ? "left" : "center", vertical: "middle" };
      x.border = { left: M, right: M, top: T, bottom: tot ? M : T };
      if (tot) x.fill = ORANGE; else if (c === 3 && it.load) { x.fill = YELLOW; x.numFmt = "d mmm yy"; }
    }
    if (!tot && it.con) row.getCell(10).font = F;
    r++;
  }
  return wb;
}

// ── พิมพ์ / PDF ── ตารางเดียวกับ Excel
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export function shipmentLoadingHtml(model, { title = "Plan Ship", building = "" } = {}) {
  const tr = (it) => it.t === "total"
    ? `<tr class="tot"><td></td><td></td><td></td><td></td><td>${esc(it.pallets)}</td><td>${it.bunk || ""}</td><td>${it.unit || ""}</td><td>${it.box || ""}</td><td>${esc(it.size)}</td><td class="con"></td></tr>`
    : `<tr><td>${esc(it.no)}</td><td>${esc(it.ship)}</td><td class="${it.load ? "ld" : ""}">${esc(loadText(it.load))}</td><td>${esc(it.desc)}</td><td class="pl">${esc(it.pallets)}</td><td>${it.bunk ?? ""}</td><td>${it.unit ?? ""}</td><td>${it.box ?? ""}</td><td><b>${esc(it.size)}</b></td><td class="con">${esc(it.con)}</td></tr>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: A4 landscape; margin: 8mm; }
body { font: 10px Arial, sans-serif; margin: 0; }
table { border-collapse: collapse; width: 100%; }
th, td { border-left: 1.5px solid #000; border-right: 1.5px solid #000; border-bottom: 1px solid #000; padding: 3px 4px; text-align: center; vertical-align: middle; }
th { border: 1.5px solid #000; font-weight: 700; }
td.pl { text-align: left; word-break: break-all; }
td.ld { background: #ff0; }
tr.tot td { background: #f8cbad; font-weight: 700; border-bottom: 1.5px solid #000; }
td.con, th.con { border: 0; text-align: left; white-space: nowrap; }
.h1 { display: flex; justify-content: space-between; font-weight: 700; font-size: 12px; border-bottom: 1.5px solid #000; padding: 4px 2px; margin-bottom: 4px; }
thead { display: table-header-group; } tr { page-break-inside: avoid; }
</style></head><body><div class="h1"><span>${esc(title)}</span><span>${esc(building)}</span><span></span></div>
<table><thead><tr><th>No.</th><th>Shipment</th><th>LOADING</th><th>Description</th><th>Pallet No.</th><th>Q'ty (Bunk)</th><th>Q'ty (Unit)</th><th>Q'ty (Box)</th><th>Q'ty Container</th><th class="con"></th></tr></thead>
<tbody>${(model.rows || []).map(tr).join("")}</tbody></table></body></html>`;
}
export function printShipmentLoading(model, opts = {}) {
  const w = window.open("", "_blank"); if (!w) return false;
  w.document.open(); w.document.write(shipmentLoadingHtml(model, opts)); w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* ปิดไปแล้ว */ } }, 300);
  return true;
}

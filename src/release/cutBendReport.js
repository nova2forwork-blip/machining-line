// ═════════════════════════════════════════════════════════════════════════════
// ★ 2026-12-02 ผู้ใช้: "Daily Cutting & Bending" — รายงานรายวันงานตัด / งานพับ จากการสแกน QR (แทนไฟล์ทำมือบนไดร์ฟ Y:)
//   ไฟล์ต้นแบบ: Y:\A10035-US-Sample Project\Daily Cutting & Bending Report\Machining  Daily Report Tower 1 & 2.xlsx
//     1 ชีตต่อ Release · แถว = เบอร์: Item │ Part No. │ Re'qy Q'ty │ Length │ (Weight/M) │ Weight Total
//     │ คอลัมน์รายวัน (Pcs │ Kg.) … │ Total PCS. │ Total Kg. │ Balance Machine (= ทำแล้ว − ต้องทำ · ติดลบ = ยังขาด)
//   + Summary Cutting & Bending Report: 1 แถวต่อ Release — Q'ty Required / Finish / Balance / % Completion / DONE
//   ที่มาของตัวเลข: แถว Release (เบอร์ · จำนวน · ยาว · unit_weight = กก./ชิ้น) + สแกน (report_logs: op_name · qty · status · rel_id · scanned_at)
//   สายงานของเบอร์ = แท็ก "ใบ: CUTTING / BENDING" ในหมายเหตุแถว → ไม่มีแท็ก (Release แบบเก่า) = กติกาจากรหัสเบอร์ (ruleDest)
//   ไฟล์นี้คำนวณล้วน (ไม่เรียกฐานข้อมูล / DOM) → ทดสอบใน tests/ ได้
// ═════════════════════════════════════════════════════════════════════════════
import { NC, roKey, ruleCat, ruleDest, addrsFromNote, normFloor } from "./releaseCore.js";

// ★ 2026-12-02 (ต่อ) SUB = Sub Ass'y Line Daily Report (Actual): แถว = ซับ · Item │ Part No. │ Length │ Qty │ วัน … │ Total │ Balance (ไม่มี กก.)
//   ซับเสร็จ = บันทึกจบงานของขั้นประกอบ (op_type assembly · ไม่ใช่ติดกระจก) ที่หน้าเครื่องซับเขียนลง machine_records ของ QR ซับ
export const CB_LINES = {
  CUTTING: { op: "ตัด", title: "Machining Line : CUTTING", summary: "Machining", file: "Machining Daily Report", kg: true },
  BENDING: { op: "พับ", title: "Machining Line : BENDING", summary: "Bending", file: "Bending Daily Report", kg: true },
  SUB: { opType: "assembly", op: "ประกอบ", title: "Sub Assembly", summary: "Sub Assembly", file: "Sub Ass'y Line Daily Report", kg: false, kind: "subassembly" },
};
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const tagOf = (note) => ((/ใบ:\s*([^·]+?)\s*(?:·|$)/.exec(String(note || "")) || [])[1] || "").trim().toUpperCase();
// วันที่ไทย (UTC+7) ของเวลาสแกน
export const thaiDay = (iso) => { const t = new Date(iso).getTime(); return Number.isFinite(t) ? new Date(t + 7 * 3600e3).toISOString().slice(0, 10) : ""; };

// แถว Release → สายงาน "CUTTING" / "BENDING" / อื่น ๆ (ซับ / แผง / กระจก = "")
export function cbLineOf(r) {
  const kind = r && r.part_master ? r.part_master.kind || "part" : "part";
  if (kind === "subassembly") return "SUB";
  if (kind !== "part") return "";
  const tag = tagOf(r.note);
  if (tag) return tag.startsWith("CUTTING") ? "CUTTING" : tag.startsWith("BENDING") ? "BENDING" : tag.startsWith("STEEL") ? "STEEL" : "";
  const code = String((r.part_master && r.part_master.part_no) || "");
  const inv = (r.part_master && (r.part_master.inventory_code || r.part_master.material)) || r.material || "";   // หมวดใน Take Off (INV)
  const cat = ruleCat(code, "part", inv);
  if (cat === "GLASS" || cat === "FASTENER & GASKET" || cat === "VENT") return "";
  return ruleDest(cat, code, inv);
}

// ★ 2026-12-02 ผู้ใช้ "ดูตารางนี้ด้วย" (ให้เหมือนไฟล์ Summary เดิม): LEVEL / Description ต่อเลข Release
//   ไฟล์จริง Machining & Bending Tower 2: P-184 │ L13 - L15 │ 558 Units · P-143 │ L01 - L15 │ Anchors · P-180 │ Spare │ Care Package
//   ใบที่มีแผง = ชั้นจากที่อยู่ของแผงในล็อต (ต่ำสุด - สูงสุด) + "<จำนวนแผง> Units" · ไม่มีแผง = โซนในใบปะหน้า (ใบหลัก) / วงเล็บในเลข Release
const LEVEL_RE = /\bL\s*\d{1,3}\b|\bLEVEL\b|\bSPARE\b/i;
const fl2 = (f) => String(f || "").replace(/^L(\d)$/, "L0$1");
export function releaseMeta(releases = [], plans = []) {
  const by = new Map();
  const get = (ro) => { const k = String(ro || "").trim() || "-"; return by.get(k) || by.set(k, { ro: k, units: 0, floors: new Set() }).get(k); };
  for (const r of releases || []) {
    if (!r || r.mod_cancelled_at || (r.part_master && r.part_master.kind) !== "panel") continue;
    const e = get(r.release_order); e.units += Number(r.qty) || 0;
    for (const a of addrsFromNote(r.note)) { const p0 = String(a).split(/[-\s]+/)[0]; if (/^(?:L)?\d{1,3}$/i.test(p0)) e.floors.add(normFloor(p0)); }
  }
  const planOf = (ro) => (plans || []).find((p) => p && p.ro && roKey(p.ro).split(".")[0] === roKey(ro).split(".")[0] && p.status !== "cancelled") || null;
  return (ro) => {
    const e = by.get(String(ro || "").trim() || "-");
    const pl = planOf(ro); const zone = String((pl && ((pl.order && pl.order.zone) || pl.note)) || "").trim();
    const paren = (/\(([^)]+)\)\s*$/.exec(String(ro || "")) || [])[1] || "";
    let level = "", desc = "";
    if (e && e.units) {
      const fs = [...e.floors].map((f) => Number(String(f).replace(/\D/g, ""))).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
      level = fs.length ? (fs[0] === fs[fs.length - 1] ? fl2(`L${fs[0]}`) : `${fl2(`L${fs[0]}`)} - ${fl2(`L${fs[fs.length - 1]}`)}`) : paren;
      desc = `${e.units} Units`;
    } else {
      level = LEVEL_RE.test(paren) ? paren : LEVEL_RE.test(zone) ? zone : "";
      desc = zone && zone !== level ? zone : paren && paren !== level ? paren : "";
    }
    if (/^L\d+\s*-\s*L\d+$/i.test(level)) level = level.toUpperCase().split(/\s*-\s*/).map(fl2).join(" - ");
    return { level, desc };
  };
}
// เลข Release ในคอลัมน์ RELEASE: "P-184 (L13-L15)" → "P-184" (ชั้นอยู่ช่อง LEVEL แล้ว)
export const roPlain = (ro) => String(ro || "").replace(/\s*\([^)]*\)\s*$/, "").trim() || String(ro || "");

// releases = แถวจาก getReleasesFull (ของโปรเจคเดียว) · logs = report_logs · line = "CUTTING" | "BENDING"
// → { line, project, updated, sheets: [{ ro, date, days: [YYYY-MM-DD], rows: [{ no, code, req, len, wpm, kgPc, wTotal, byDay: { day: pcs }, pcs, kg, bal }], total }], summary: [...] }
// ops = [{ name, op_type }] (ตาราง operations) — ใช้กับสาย SUB (ขั้นประกอบใดก็ได้ที่ op_type = assembly) · ไม่ส่ง = ใช้ชื่อ "ประกอบ"
export function cutBendModel({ releases = [], logs = [], line = "CUTTING", project = {}, updated = "", ops = null, plans = [] } = {}) {
  const L = CB_LINES[line] || CB_LINES.CUTTING;
  const asmOps = L.opType && ops && ops.length ? new Set(ops.filter((o) => String(o.op_type || "").toLowerCase() === L.opType).map((o) => String(o.name || "").trim())) : null;
  const opOk = (op) => (asmOps ? asmOps.has(op) : op === L.op);
  const rows = (releases || []).filter((r) => r && !r.mod_cancelled_at && Number(r.qty) > 0 && cbLineOf(r) === line);
  const byId = new Map(rows.map((r) => [r.id, r]));
  // ผลงานต่อแถว Release ต่อวัน (ขั้นตอนของสายงานนี้ · สแกนจบงานแล้ว)
  const done = new Map();   // rel_id → Map(day → pcs)
  // แถวสแกนจาก getScanLogsBetween (report_logs): { release_id, quantity, status, operation: { name }, scanned_at } — รับชื่อแบบตารางตรงด้วย (rel_id / qty / op_name)
  for (const l of logs || []) {
    if (!l) continue;
    const rid = l.release_id ?? l.rel_id; const op = String((l.operation && l.operation.name) ?? l.op_name ?? "").trim();
    if (!byId.has(rid) || !opOk(op)) continue;
    if (l.status && l.status !== "finished") continue;   // ยังทำไม่จบ (inprocess) ไม่นับ · สแกนออฟฟิศแบบเก่าไม่มีสถานะ = นับ
    const q = Number(l.quantity ?? l.qty) || 0; if (!q) continue;
    const d = thaiDay(l.scanned_at); if (!d) continue;
    const m = done.get(rid) || done.set(rid, new Map()).get(rid); m.set(d, (m.get(d) || 0) + q);
  }
  const metaOf = releaseMeta(releases, plans);
  // แยกตามเลข Release (ล็อตเดียวกันที่ปล่อยเพิ่มเข้าล็อตเดิม = รวมเป็นชีตเดียว · เบอร์เดียวกันรวมแถว)
  const groups = new Map();
  for (const r of rows) {
    const ro = String(r.release_order || "").trim() || "-";
    const g = groups.get(ro) || groups.set(ro, { ro, date: r.release_date || "", parts: new Map() }).get(ro);
    if (String(r.release_date || "") < String(g.date || "~")) g.date = r.release_date;
    const code = String(r.part_master?.part_no || "").trim(); const k = NC(code);
    const len = Number(r.length_mm) || null; const kgPc = Number(r.unit_weight) || 0;
    const p = g.parts.get(k) || g.parts.set(k, { code, req: 0, len, kgPc, byDay: new Map() }).get(k);
    p.req += Number(r.qty) || 0; if (!p.len && len) p.len = len; if (!p.kgPc && kgPc) p.kgPc = kgPc;
    for (const [d, q] of done.get(r.id) || []) p.byDay.set(d, (p.byDay.get(d) || 0) + q);
  }
  const sheets = [...groups.values()].sort((a, b) => (roKey(a.ro) < roKey(b.ro) ? -1 : roKey(a.ro) > roKey(b.ro) ? 1 : 0)).map((g) => {
    const days = [...new Set([...g.parts.values()].flatMap((p) => [...p.byDay.keys()]))].sort();
    const list = [...g.parts.values()].sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true })).map((p, i) => {
      const pcs = [...p.byDay.values()].reduce((s, q) => s + q, 0);
      const wpm = p.len && p.kgPc ? r3(p.kgPc / (p.len / 1000)) : null;
      return { no: i + 1, code: p.code, req: p.req, len: p.len, wpm, kgPc: p.kgPc, wTotal: r2(p.req * p.kgPc), byDay: Object.fromEntries([...p.byDay].sort()), pcs, kg: r2(pcs * p.kgPc), bal: pcs - p.req };
    });
    const sum = (f) => list.reduce((s, x) => s + (Number(x[f]) || 0), 0);
    const dayTot = Object.fromEntries(days.map((d) => [d, { pcs: list.reduce((s, x) => s + (x.byDay[d] || 0), 0), kg: r2(list.reduce((s, x) => s + (x.byDay[d] || 0) * x.kgPc, 0)) }]));
    const fin = list.reduce((s, x) => s + Math.min(x.pcs, x.req), 0);   // ทำเกินของเบอร์หนึ่งไม่ชดเชยเบอร์อื่นที่ยังขาด
    const total = { req: sum("req"), wTotal: r2(sum("wTotal")), pcs: sum("pcs"), kg: r2(sum("kg")), bal: sum("pcs") - sum("req"), fin, dayTot };
    const meta = metaOf(g.ro);
    return { ro: g.ro, date: String(g.date || "").slice(0, 10), level: meta.level, desc: meta.desc, days, rows: list, total };
  });
  const summary = sheets.map((s, i) => {
    const req = s.total.req, fin = s.total.fin;
    const kgFin = r2(s.rows.reduce((a, x) => a + Math.min(x.pcs, x.req) * x.kgPc, 0));
    // ไฟล์เดิม: Status = "DONE" เมื่อครบ · ยังไม่ครบ = ว่าง (ดูจาก % Completion)
    return { no: i + 1, ro: s.ro, roShow: s.level ? roPlain(s.ro) : s.ro, level: s.level, desc: s.desc, rev: "", date: s.date, parts: s.rows.length, req, fin, bal: fin - req, kgReq: s.total.wTotal, kgFin, pct: req ? Math.round((fin / req) * 1000) / 10 : 0, status: req && fin >= req ? "DONE" : "", last: s.days[s.days.length - 1] || "" };
  });
  return { line, title: L.title, label: L.summary, file: L.file, kg: L.kg !== false, project: { code: project.code || "", name: project.name || "" }, updated, sheets, summary };
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayLabel = (d) => { const [, m, dd] = String(d).split("-").map(Number); return m ? `${dd}-${MON[m - 1]}` : String(d); };
export const roTag = (s) => { const x = [s.desc, s.level].filter(Boolean).join(" "); return x && !String(s.ro).includes("(") ? `${s.ro} (${x})` : String(s.ro); };
export const sheetNameOfRo = (ro, used = new Set()) => {
  const base = String(ro || "-").replace(/[\\/?*[\]:]/g, "-").trim().slice(0, 31) || "-";
  let n = base; for (let i = 2; used.has(n.toUpperCase()); i++) n = `${base.slice(0, 27)} (${i})`;
  used.add(n.toUpperCase()); return n;
};

// Excel (ExcelJS) หน้าตาเดียวกับไฟล์รายวันเดิม: 1 ชีตต่อ Release (ไม่มีชีตสรุป — สรุปอยู่ไฟล์ Summary แยก แบบเดิม)
export function buildCutBendWorkbook(ExcelJS, model) {
  const wb = new ExcelJS.Workbook(); wb.creator = "Artclad Production";
  const thin = { style: "thin" }; const box = { top: thin, left: thin, bottom: thin, right: thin };
  const bold = { bold: true };
  const used = new Set();
  // ── 1 ชีตต่อ Release ──
  for (const s of model.sheets) {
    const w = wb.addWorksheet(sheetNameOfRo(roTag(s), used), { views: [{ state: "frozen", xSplit: 2, ySplit: 5 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    if (model.kg === false) { subSheet(w, s, model, box, bold); continue; }
    const D = s.days.length; const c0 = 7; const cTot = c0 + D * 2;   // คอลัมน์แรกของวัน · Total PCS.
    w.getCell("A1").value = `Project : ${model.project.name || model.project.code}`; w.getCell("A1").font = bold;
    w.getCell("A2").value = `${model.title} Rel. ${roTag(s)}`; w.getCell("A2").font = bold;
    const h3 = w.getRow(3); ["Item", "Part No.", "Re'qy Q'ty", "Length", "(Weight/M)", "Weight Total"].forEach((t, i) => { h3.getCell(i + 1).value = t; });
    h3.getCell(cTot).value = "Total PCS."; h3.getCell(cTot + 1).value = "Total Kg."; h3.getCell(cTot + 2).value = "Balance Machine";
    // ปีเหนือกลุ่มวัน (รวมเซลล์ตามปี)
    let i0 = 0; while (i0 < D) { const y = s.days[i0].slice(0, 4); let i1 = i0; while (i1 + 1 < D && s.days[i1 + 1].slice(0, 4) === y) i1++; h3.getCell(c0 + i0 * 2).value = Number(y); w.mergeCells(3, c0 + i0 * 2, 3, c0 + i1 * 2 + 1); i0 = i1 + 1; }
    s.days.forEach((d, i) => { const c = c0 + i * 2; w.getRow(4).getCell(c).value = dayLabel(d); w.mergeCells(4, c, 4, c + 1); w.getRow(5).getCell(c).value = "Pcs"; w.getRow(5).getCell(c + 1).value = "Kg."; });
    for (const c of [1, 2, 3, 4, 5, 6, cTot, cTot + 1, cTot + 2]) w.mergeCells(3, c, 5, c);
    for (const r of [3, 4, 5]) { w.getRow(r).font = bold; w.getRow(r).alignment = { horizontal: "center", vertical: "middle", wrapText: true }; }
    let rr = 6;
    for (const x of s.rows) {
      const row = w.getRow(rr++);
      [x.no, x.code, x.req, x.len, x.wpm, x.wTotal].forEach((v, i) => { row.getCell(i + 1).value = v ?? ""; });
      s.days.forEach((d, i) => { const q = x.byDay[d]; if (q) { row.getCell(c0 + i * 2).value = q; row.getCell(c0 + i * 2 + 1).value = r2(q * x.kgPc); } });
      row.getCell(cTot).value = x.pcs; row.getCell(cTot + 1).value = x.kg; row.getCell(cTot + 2).value = x.bal;
      if (x.bal < 0) row.getCell(cTot + 2).font = { color: { argb: "FFC00000" } };
    }
    const tr = w.getRow(rr);
    tr.getCell(2).value = "TOTAL"; tr.getCell(3).value = s.total.req; tr.getCell(6).value = s.total.wTotal;
    s.days.forEach((d, i) => { tr.getCell(c0 + i * 2).value = s.total.dayTot[d].pcs; tr.getCell(c0 + i * 2 + 1).value = s.total.dayTot[d].kg; });
    tr.getCell(cTot).value = s.total.pcs; tr.getCell(cTot + 1).value = s.total.kg; tr.getCell(cTot + 2).value = s.total.bal; tr.font = bold;
    for (let r = 3; r <= rr; r++) for (let c = 1; c <= cTot + 2; c++) {
      const cell = w.getRow(r).getCell(c); cell.border = box;
      if (r >= 6) { if (c === 4) cell.numFmt = "#,##0.00"; else if (c === 5) cell.numFmt = "0.000"; else if (c === 6 || (c >= c0 && c < cTot && (c - c0) % 2 === 1) || c === cTot + 1) cell.numFmt = "#,##0.00"; else if (c >= 3) cell.numFmt = "#,##0"; }
    }
    w.getColumn(1).width = 6; w.getColumn(2).width = 18; [3, 4, 5, 6].forEach((c) => { w.getColumn(c).width = 10; });
    for (let c = c0; c < cTot; c++) w.getColumn(c).width = 7;
    [cTot, cTot + 1, cTot + 2].forEach((c) => { w.getColumn(c).width = 11; });
  }
  return wb;
}
// ชีตซับ (แบบไฟล์ Sub Ass'y Line Daily Report): Item │ Part No. │ Length │ Qty │ วัน (ชุด) … │ Total │ Balance
function subSheet(w, s, model, box, bold) {
  const D = s.days.length; const c0 = 5; const cTot = c0 + D;
  w.getCell("A1").value = `Project : ${model.project.name || model.project.code}`; w.getCell("A1").font = bold;
  w.getCell("A2").value = `${model.title} Rel.${roTag(s)}`; w.getCell("A2").font = bold;
  const h3 = w.getRow(3); ["Item", "Part No.", "Length", "Qty"].forEach((t, i) => { h3.getCell(i + 1).value = t; });
  h3.getCell(cTot).value = "Total"; h3.getCell(cTot + 1).value = "Balance";
  let i0 = 0; while (i0 < D) { const y = s.days[i0].slice(0, 4); let i1 = i0; while (i1 + 1 < D && s.days[i1 + 1].slice(0, 4) === y) i1++; h3.getCell(c0 + i0).value = Number(y); if (i1 > i0) w.mergeCells(3, c0 + i0, 3, c0 + i1); i0 = i1 + 1; }
  s.days.forEach((d, i) => { w.getRow(4).getCell(c0 + i).value = dayLabel(d); });
  for (const c of [1, 2, 3, 4, cTot, cTot + 1]) w.mergeCells(3, c, 4, c);
  for (const r of [3, 4]) { w.getRow(r).font = bold; w.getRow(r).alignment = { horizontal: "center", vertical: "middle", wrapText: true }; }
  let rr = 5;
  for (const x of s.rows) {
    const row = w.getRow(rr++); [x.no, x.code, x.len, x.req].forEach((v, i) => { row.getCell(i + 1).value = v ?? ""; });
    s.days.forEach((d, i) => { if (x.byDay[d]) row.getCell(c0 + i).value = x.byDay[d]; });
    row.getCell(cTot).value = x.pcs; row.getCell(cTot + 1).value = x.bal; if (x.bal < 0) row.getCell(cTot + 1).font = { color: { argb: "FFC00000" } };
  }
  const tr = w.getRow(rr); tr.getCell(2).value = "TOTAL"; tr.getCell(4).value = s.total.req;
  s.days.forEach((d, i) => { tr.getCell(c0 + i).value = s.total.dayTot[d].pcs; });
  tr.getCell(cTot).value = s.total.pcs; tr.getCell(cTot + 1).value = s.total.bal; tr.font = bold;
  for (let r = 3; r <= rr; r++) for (let c = 1; c <= cTot + 1; c++) { const cell = w.getRow(r).getCell(c); cell.border = box; if (r >= 5 && c === 3) cell.numFmt = "#,##0.##"; else if (r >= 5 && c >= 4) cell.numFmt = "#,##0"; }
  w.getColumn(1).width = 6; w.getColumn(2).width = 18; w.getColumn(3).width = 10; w.getColumn(4).width = 8;
  for (let c = c0; c < cTot; c++) w.getColumn(c).width = 8;
  w.getColumn(cTot).width = 9; w.getColumn(cTot + 1).width = 9;
}

// ★ 2026-12-02 ไฟล์ Summary แบบเดิม ("Machining Sumary Report & Bending Sumary Report" / "Sub Assembly Sumary Report")
//   ชีต "Machining & Bending": ตาราง Machining แล้วต่อด้วยตาราง Bending ในชีตเดียวกัน · ชีต "Sub Assembly"
//   ITEM │ RELEASE │ LEVEL │ Description │ Rev. │ Q'ty Required (Pcs) │ Q'ty Finish (Pcs) │ Balance (Pcs) │ % Completion │ Status · TOTAL
const SUM_HEAD = ["ITEM", "RELEASE", "LEVEL", "Description", "Rev.", "Q'ty Required (Pcs)", "Q'ty Finish (Pcs)", "Balance (Pcs)", "% Completion", "Status"];
export function summaryTable(model) {
  const rows = model.summary.map((s) => [s.no, s.roShow || s.ro, s.level, s.desc, s.rev, s.req, s.fin, s.bal, s.req ? s.fin / s.req : 0, s.status]);
  const T = model.summary.reduce((a, s) => ({ req: a.req + s.req, fin: a.fin + s.fin }), { req: 0, fin: 0 });
  return { title: model.label, head: SUM_HEAD, rows, total: ["", "", "", "TOTAL", "", T.req, T.fin, T.fin - T.req, T.req ? T.fin / T.req : 0, ""] };
}
const UPD = (d) => { const [y, m, dd] = String(d || "").split("-").map(Number); return y && m ? `${dd} ${MON[m - 1]} ${y}` : String(d || ""); };
export function buildCutBendSummaryWorkbook(ExcelJS, { project = {}, updated = "", groups = [] } = {}) {
  const wb = new ExcelJS.Workbook(); wb.creator = "Artclad Production";
  const thin = { style: "thin" }; const box = { top: thin, left: thin, bottom: thin, right: thin }; const bold = { bold: true };
  for (const g of groups) {
    const models = (g.models || []).filter(Boolean); if (!models.length) continue;
    const ws = wb.addWorksheet(String(g.name || "Summary").slice(0, 31), { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.getCell("A1").value = `Project ${project.name || project.code || ""}`; ws.getCell("A1").font = { bold: true, size: 13 };
    ws.getCell("A2").value = "UPDATE :"; ws.getCell("B2").value = UPD(updated);
    [7, 14, 12, 26, 6, 13, 13, 11, 12, 9].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    let r = 3;
    for (const m of models) {
      const t = summaryTable(m);
      ws.getRow(r).getCell(1).value = `${t.title}${g.suffix ? " " + g.suffix : ""}`; ws.getRow(r).font = bold; r++;
      const h = ws.getRow(r); h.values = t.head; h.font = bold; h.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; h.height = 30; const r0 = r; r++;
      for (const row of t.rows) ws.getRow(r++).values = row;
      const tr = ws.getRow(r); tr.values = t.total; tr.font = bold;
      for (let i = r0; i <= r; i++) for (let c = 1; c <= t.head.length; c++) { const cell = ws.getRow(i).getCell(c); cell.border = box; if (i > r0) { if (c >= 6 && c <= 8) cell.numFmt = "#,##0"; if (c === 9) cell.numFmt = "0%"; } }
      r += 2;
    }
  }
  if (!wb.worksheets.length) wb.addWorksheet("Summary").getCell("A1").value = "ไม่มีข้อมูล";
  return wb;
}

import * as XLSX from "xlsx";
import { tsvToRows } from "./tsv.js";

// ★ 2026-10-10 ตรวจรอบ 3: เดิมอ่านชีตแรกเสมอ แม้ถูกซ่อน (ชีตข้อมูลอ้างอิง/แม่แบบที่ซ่อนไว้ข้างหน้า)
//   → เลือกชีตแรกที่ไม่ซ่อน (SheetJS: wb.Workbook.Sheets[i].Hidden 0 = แสดง, 1 = ซ่อน, 2 = very hidden)
function firstVisibleSheet(wb) {
  const meta = wb.Workbook && Array.isArray(wb.Workbook.Sheets) ? wb.Workbook.Sheets : null;
  if (meta) {
    for (let i = 0; i < wb.SheetNames.length; i++) {
      if (!(meta[i] && meta[i].Hidden)) return wb.Sheets[wb.SheetNames[i]];
    }
  }
  return wb.Sheets[wb.SheetNames[0]];
}

// ── ฟอร์มบั้ง (packing bunk list) ─────────────────────────────────────────────
// หัว: BUNK NO / ELEVATION / LEVEL / PROJECT (label ซ้าย, ค่าอยู่คอลัมน์ขวา)
// ตาราง: No | Unit No | Bunk Position | Address Sequence | Description | Width | Height | Sqm | Quantity | Weight
// คืน { meta:{bunk_no,elevation,level,project,total_qty,total_sqm,total_weight},
//        units:[{no,unit_no,position,address_seq,description,width,height,sqm,qty,weight}] }
// ★ 2026-11-10 ไฟล์ Pack_Unit จริงมีหลายชีต: ชีตสรุปชั้น (L5, L6 … ไม่มี BUNK NO.) · ชีตบั้งจริง "L5 Ship#BB08" (30 บั้ง) · ชีต Dim / Data / OLD / (2)
//   เดิมอ่านแค่ชีตแรก = ชีตสรุป → ได้บั้งเดียวผิด ๆ · ตอนนี้อ่านทุกชีตที่มีหัว "BUNK NO." · ข้ามชีตชื่อ Dim/Data/OLD/Sheet · บั้งเลขซ้ำข้ามชีต (เช่น "(2)") เก็บชีตแรกไว้
//   คืน { bunks, sheets: [{ name, n, used, skipped?, dup? }], warn }
export async function parseBunkExcel(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const meta = wb.Workbook && Array.isArray(wb.Workbook.Sheets) ? wb.Workbook.Sheets : null;
  const bunks = []; const sheets = []; const warn = []; const seen = new Map();
  const skipRe = /^(dim\b|data\b|sheet\d*\b|new\b)|\bold\b|\(\d+\)\s*$/i;
  wb.SheetNames.forEach((name, i) => {
    if (meta && meta[i] && meta[i].Hidden) { sheets.push({ name, n: 0, used: 0, skipped: "ซ่อนอยู่" }); return; }
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "", raw: true });
    const hasBunk = rows.some((r) => /^BUNK\s*NO/i.test(String((r || [])[0] == null ? "" : r[0]).trim()));
    if (!hasBunk) { sheets.push({ name, n: 0, used: 0, skipped: "ไม่มีหัว BUNK NO. (ชีตสรุป / Dim)" }); return; }
    if (skipRe.test(name.trim())) { sheets.push({ name, n: 0, used: 0, skipped: "ชีตสำเนา/เก่า (ชื่อ OLD · (2) · Dim)" }); return; }
    let list = [];
    try { list = parseBunkSheet(rows).bunks; } catch (e) { sheets.push({ name, n: 0, used: 0, skipped: String(e?.message || e) }); return; }
    let used = 0, dup = 0;
    for (const b of list) {
      const k = String(b.meta?.bunk_no || "").trim().toUpperCase();
      if (k && seen.has(k)) { dup++; continue; }
      if (k) seen.set(k, name);
      b.meta.sheet = name; bunks.push(b); used++;
    }
    if (dup) warn.push(`ชีต "${name}": เลขบั้งซ้ำกับชีตก่อนหน้า ${dup} บั้ง (ใช้ของชีตแรก)`);
    sheets.push({ name, n: list.length, used, dup });
  });
  if (!bunks.length) {
    // ไม่มีชีตที่มี BUNK NO. เลย → ลองชีตแรกที่มองเห็นแบบเดิม (ฟอร์มบั้งเดียวไม่มีหัว)
    const rows = XLSX.utils.sheet_to_json(firstVisibleSheet(wb), { header: 1, defval: "", raw: true });
    const one = parseBunkSheet(rows); return { ...one, sheets, warn };
  }
  return { bunks, sheets, warn };
}
export function parseBunkText(text) {
  return parseBunkSheet(tsvToRows(text));
}
// ไฟล์เดียวมักมีหลายบั้ง (ทั้ง shipment) — แบ่งช่วงที่ขึ้นต้นด้วย "BUNK NO." แล้ว parse ทีละบั้ง
// คืน { bunks: [ { meta, units }, ... ] }
function parseBunkSheet(rows) {
  const c0 = (i) => String(((rows[i] || [])[0]) == null ? "" : (rows[i] || [])[0]).trim();
  const starts = [];
  for (let i = 0; i < rows.length; i++) if (/^BUNK\s*NO/i.test(c0(i))) starts.push(i);
  const bunks = [];
  if (starts.length === 0) {
    const one = parseOneBunk(rows);              // ไม่มี label "BUNK NO." → ลอง parse ทั้งแผ่นเป็นบั้งเดียว
    if (one) bunks.push(one);
  } else {
    starts.push(rows.length);
    for (let b = 0; b < starts.length - 1; b++) {
      const one = parseOneBunk(rows.slice(starts[b], starts[b + 1]));
      if (one) bunks.push(one);
    }
  }
  if (bunks.length === 0) throw new Error("ไม่พบข้อมูลบั้ง — ตรวจว่ามีหัว 'BUNK NO.' + ตาราง Unit No/Weight");
  return { bunks };
}
// parse 1 บั้ง (segment) → { meta, units } หรือ null ถ้าไม่มียูนิต
function parseOneBunk(rows) {
  const norm = (s) => String(s == null ? "" : s).trim();
  const num = (v) => { const n = parseFloat(String(v).replace(/,/g, "")); return isFinite(n) ? n : null; };
  const lastCell = (r) => { for (let i = r.length - 1; i >= 0; i--) { if (norm(r[i]) !== "") return norm(r[i]); } return ""; };
  // ★ 2026-11-10 ค่าของป้าย = เซลล์แรกที่ไม่ว่างถัดจากป้าย (เดิมเอาเซลล์ขวาสุด → ฟอร์ม LOB มีตัวเลขค้างท้ายแถว ได้ "3200.4" แทนเลขบั้ง)
  //   ฟอร์ม Mock-up: "BUNK NO. | BUNK ID:" แล้วเลขบั้งอยู่แถวถัดไป → ค่าเป็นป้ายลงท้าย ":" = ไปเอาแถวถัดไป
  const valueOf = (r, re, next) => {
    const li = r.findIndex((c) => re.test(norm(c).toUpperCase())); if (li < 0) return lastCell(r);
    let v = ""; for (let j = li + 1; j < r.length; j++) { if (norm(r[j]) !== "") { v = norm(r[j]); break; } }
    if (!v || /:$/.test(v) || /BUNK\s*ID/i.test(v)) { const inline = /:\s*(\S.*)$/.exec(norm(r[li])); if (inline && !/^(BUNK\s*NO\.?|BUNK\s*ID)$/i.test(inline[1])) return inline[1]; const n = next || []; for (let j = 0; j < n.length; j++) if (norm(n[j]) !== "") return norm(n[j]); }
    return v;
  };
  const meta = { bunk_no: "", elevation: "", level: "", project: "" };
  let hIdx = -1; const cols = {};
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || [];
    const U = r.map(norm).join(" ").toUpperCase();
    if (!meta.bunk_no && /BUNK\s*NO/.test(U)) meta.bunk_no = valueOf(r, /BUNK\s*NO/, rows[i + 1]);
    if (!meta.elevation && /ELEVATION/.test(U)) meta.elevation = valueOf(r, /ELEVATION/, rows[i + 1]);
    if (!meta.level && /(^|[^A-Z])LEVEL([^A-Z]|$)/.test(U) && !/UNIT/.test(U)) meta.level = valueOf(r, /LEVEL/, rows[i + 1]);
    if (!meta.project && /PROJECT/.test(U)) meta.project = valueOf(r, /PROJECT/, rows[i + 1]);
    if (hIdx < 0 && /UNIT\s*NO/.test(U) && /(POSITION|WEIGHT|WIDTH|DESCRIPTION)/.test(U)) {
      hIdx = i;
      r.forEach((c, ci) => {
        const h = norm(c).toUpperCase();
        if (cols.unit == null && /UNIT\s*NO/.test(h)) cols.unit = ci;
        else if (cols.pos == null && /POSITION/.test(h)) cols.pos = ci;
        else if (cols.addr == null && /ADDRESS/.test(h)) cols.addr = ci;
        else if (cols.desc == null && /DESCRIPTION/.test(h)) cols.desc = ci;
        else if (cols.w == null && /WIDTH/.test(h)) cols.w = ci;
        else if (cols.h == null && /HEIGHT/.test(h)) cols.h = ci;
        else if (cols.sqm == null && /SQ\.?\s*M|SQM|AREA/.test(h)) cols.sqm = ci;
        else if (cols.qty == null && /QUANT|QTY/.test(h)) cols.qty = ci;
        else if (cols.wt == null && /WEIGHT/.test(h)) cols.wt = ci;
        else if (cols.no == null && (h === "NO" || h === "NO." || h === "ITEM")) cols.no = ci;
      });
    }
  }
  const units = [];
  let totalRow = null;
  if (hIdx >= 0 && cols.unit != null) {
    for (let i = hIdx + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const unit_no = norm(r[cols.unit]);
      // แถว TOTAL: บางฟอร์มวาง "TOTAL" ไว้ในคอลัมน์ Unit No เอง → เจอเมื่อไหร่จบ (เก็บ TOTAL ไว้ใช้ยอดรวม)
      if (/^TOTAL\b/i.test(unit_no) || (!unit_no && /\bTOTAL\b/.test(r.map(norm).join(" ").toUpperCase()))) { totalRow = r; break; }
      if (!unit_no) continue;   // แถวว่าง → ข้าม
      units.push({
        no: cols.no != null ? (norm(r[cols.no]) || String(units.length + 1)) : String(units.length + 1),
        unit_no,
        position: cols.pos != null ? norm(r[cols.pos]) : "",
        address_seq: cols.addr != null ? norm(r[cols.addr]) : "",
        description: cols.desc != null ? norm(r[cols.desc]) : "",
        width: cols.w != null ? num(r[cols.w]) : null,
        height: cols.h != null ? num(r[cols.h]) : null,
        sqm: cols.sqm != null ? num(r[cols.sqm]) : null,
        qty: cols.qty != null ? (num(r[cols.qty]) || 1) : 1,
        weight: cols.wt != null ? num(r[cols.wt]) : null,
      });
    }
  }
  if (units.length === 0) return null;   // segment ว่าง (เช่น footer) → ข้าม
  const round2 = (n) => Math.round(n * 100) / 100;
  const tot = (col, sum) => {   // ใช้ค่าจากแถว TOTAL ของฟอร์มถ้ามี ไม่งั้นรวมเอง · ปัด 2 ตำแหน่ง
    let v = null;
    if (totalRow && col != null) { const t = num(totalRow[col]); if (t != null) v = t; }
    if (v == null) v = sum;
    return round2(v);
  };
  meta.total_qty = tot(cols.qty, units.reduce((s, u) => s + (u.qty || 0), 0));
  meta.total_sqm = tot(cols.sqm, units.reduce((s, u) => s + (u.sqm || 0), 0));
  meta.total_weight = tot(cols.wt, units.reduce((s, u) => s + (u.weight || 0), 0));
  return { meta, units };
}

// ── แผนลงตู้จาก Excel (ไฟล์ Pack Unit) → แถวบั้ง / ตู้ / shipment (ดู containerPlan.js) ──
//   ชีตที่ซ่อนอยู่ข้าม · ตัวอ่านจริงอยู่ที่ parseContainerSheets (ไม่แตะ XLSX → ทดสอบแยกได้)
export async function readContainerExcel(file) {
  const { parseContainerSheets } = await import("./containerPlan.js");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const meta = wb.Workbook && Array.isArray(wb.Workbook.Sheets) ? wb.Workbook.Sheets : null;
  const sheets = [];
  wb.SheetNames.forEach((name, i) => {
    if (meta && meta[i] && meta[i].Hidden) return;
    sheets.push({ name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "", raw: true }) });
  });
  return parseContainerSheets(sheets);
}

// ทุกชีตที่มองเห็นของไฟล์ Excel เป็นแถวดิบ [{ name, rows }] — ให้ตัวอ่านใบแพ็ก (packingForms.js) และแผนลงตู้ (containerPlan.js) ใช้ร่วมกัน
export async function readSheetsRaw(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const meta = wb.Workbook && Array.isArray(wb.Workbook.Sheets) ? wb.Workbook.Sheets : null;
  const out = [];
  // ★ 2026-12-08 ใบ ship loose: คอลัมน์คำนวณน้ำหนัก (kg/mm. · kg/pcs · total kg) อยู่ข้างตารางนอกพื้นที่พิมพ์ → ส่งคอลัมน์สุดท้ายของ Print_Area ไปด้วย (printCol · นับจาก 0)
  const pa = {}; ((wb.Workbook && wb.Workbook.Names) || []).forEach((nm) => { if (!/_xlnm\.Print_Area|^Print_Area$/i.test(nm.Name || "") || nm.Sheet == null) return;
    const m = /:\$?([A-Z]{1,3})(?:\$?\d+)?\s*$/.exec(String(nm.Ref || "").split(",")[0]); if (m) pa[nm.Sheet] = XLSX.utils.decode_col(m[1]); });
  wb.SheetNames.forEach((name, i) => { if (meta && meta[i] && meta[i].Hidden) return; out.push({ name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "", raw: true }), ...(pa[i] != null ? { printCol: pa[i] } : {}) }); });
  return out;
}

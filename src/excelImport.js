import * as XLSX from "xlsx";
import { tsvToRows } from "./tsv.js";

// ─── Import Release จากไฟล์ Excel ("Production Release Report") ────────────
// รูปแบบไฟล์ต้นแบบ: หัวเอกสารมี "Release Order:" กับ "Project:" แล้วตามด้วย
// ตารางที่มีคอลัมน์ Code / Total Qty / Length / Weight-per-metre / Material /
// Remark — 1 ไฟล์ = 1 ใบสั่งปล่อยงาน แต่มีได้หลาย Part (หลายแถว)
//
// หมายเหตุหน่วย: คอลัมน์ "Weight/M" ในไฟล์ต้นแบบคือ กก. ต่อ "เมตร" ไม่ใช่ต่อชิ้น
// จึงต้องคูณด้วยความยาว (แปลงมม. → ม.) เพื่อได้น้ำหนักต่อชิ้นก่อนบันทึกลง release
// (unit_weight ในระบบนี้หมายถึง กก./ชิ้นเสมอ)

const LABEL_ALIASES = {
  releaseOrder: [/release\s*order/i, /ใบสั่งปล่อยงาน/],
  project: [/project/i, /โปรเจค/],
};

const COLUMN_ALIASES = {
  code: [/code/i, /เบอร์พาท/],
  qty: [/qty/i, /q'?ty/i, /quantity/i, /จำนวน/],   // ★ 2026-10-10 ตรวจรอบ 3: + "Quantity"
  length: [/length/i, /ความยาว/],
  weightPerM: [/weight/i, /น้ำหนัก/],
  material: [/material/i, /วัตถุดิบ/],
  remark: [/remark/i, /หมายเหตุ/],
};

// ★ 2026-10-10 ตรวจรอบ 3: หัวที่ "เจาะจง" ลองก่อน แล้วค่อย fallback ไป COLUMN_ALIASES
//   เดิม "Material Code" (อยู่ก่อน) ถูกจับเป็น Code · "Total Weight" (อยู่ก่อน) ถูกจับเป็น Weight/M → น้ำหนักผิด
const COLUMN_PREFERRED = {
  code: [/^\s*(part\s*)?code\s*$/i],
  weightPerM: [/weight\s*\/\s*m|kg\s*\/\s*m|ต่อเมตร|\/m\b/i],
};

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

function matches(value, patterns) {
  // ★ 2026-10-09: หัวตารางที่ขึ้นบรรทัดใหม่ในเซลล์ (เช่น "Sum⏎Quantity", "Panel⏎Quantity") → ยุบเป็นช่องว่างเดียวก่อนเทียบ
  const s = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!s) return false;
  return patterns.some((re) => re.test(s));
}

// หาค่าที่อยู่ "ถัดจาก" label ในแถวเดียวกัน เช่น [B4:"Release Order:", C4:"P-012"]
// ★ 2026-10-10 ตรวจรอบ 3: รองรับ "Release Order: P-012" ในเซลล์เดียวกัน · เซลล์ถัดไปที่ลงท้าย ":" = label อื่น
//   (เช่นค่าว่างแล้วตามด้วย "Project:") → หยุด ไม่เอา label อื่น/ค่าของ label อื่นมาเป็นค่า · เซลล์ ":" เดี่ยว = ข้าม
function findLabeledValue(rows, patterns) {
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      if (matches(row[i], patterns)) {
        const same = String(row[i] ?? "").match(/[:：]\s*(.+)$/);
        if (same && same[1].trim()) return same[1].trim();
        for (let j = i + 1; j < row.length; j++) {
          const v = row[j];
          if (v !== undefined && v !== null && String(v).trim() !== "") {
            const t = String(v).trim();
            if (/^[:：]$/.test(t)) continue;
            if (/[:：]$/.test(t)) break;
            return t;
          }
        }
      }
    }
  }
  return "";
}

// หาแถว header ของตาราง (แถวที่มีทั้ง Code และ Qty) แล้วคืนตำแหน่งคอลัมน์ + index แถว
function findHeaderRow(rows) {
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const colMap = {};
    for (const [field, patterns] of Object.entries(COLUMN_ALIASES)) {
      let idx = COLUMN_PREFERRED[field] ? row.findIndex((cell) => matches(cell, COLUMN_PREFERRED[field])) : -1;
      if (idx === -1) idx = row.findIndex((cell) => matches(cell, patterns));
      if (idx !== -1) colMap[field] = idx;
    }
    if (colMap.code !== undefined && colMap.qty !== undefined) {
      return { headerRowIndex: r, colMap };
    }
  }
  return null;
}

function toNumber(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

// file: a browser File object (from <input type="file">)
export async function parseReleaseExcel(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = firstVisibleSheet(wb);
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true });

  const releaseOrder = findLabeledValue(rows, LABEL_ALIASES.releaseOrder);
  const projectCode = findLabeledValue(rows, LABEL_ALIASES.project);

  const header = findHeaderRow(rows);
  if (!header) {
    throw new Error("หาหัวตาราง (คอลัมน์ Code / Qty) ในไฟล์ไม่เจอ — ตรวจสอบว่าเป็นไฟล์ฟอร์มที่ถูกต้อง");
  }
  const { headerRowIndex, colMap } = header;

  const items = [];
  let blankStreak = 0;                    // นับแถว Code ว่างติดกัน — เยอะ = จบตารางจริง
  const END_AFTER_BLANKS = 15;            // ว่างติดกันเกินนี้ = ถือว่าจบ (กันวน footer ยาวๆ)
  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    const code = String(row[colMap.code] ?? "").trim();
    if (!code) {
      // แถว Code ว่าง = ข้ามไป (เผื่อเป็นแถวคั่นกลางตาราง) — ไม่หยุดทันที กัน Part หลังช่องว่างหาย
      // แต่ถ้าว่างติดกันหลายแถว ถือว่าจบตาราง (footer/ท้ายไฟล์) จึงหยุด
      if (++blankStreak >= END_AFTER_BLANKS) break;
      continue;
    }
    blankStreak = 0;
    const qty = toNumber(row[colMap.qty]);
    if (!qty || qty <= 0) continue; // ข้ามแถวที่ไม่มีจำนวนจริง

    const length_mm = colMap.length !== undefined ? toNumber(row[colMap.length]) : null;
    const weightPerM = colMap.weightPerM !== undefined ? toNumber(row[colMap.weightPerM]) : null;
    const material = colMap.material !== undefined ? String(row[colMap.material] ?? "").trim() || null : null;
    const remark = colMap.remark !== undefined ? String(row[colMap.remark] ?? "").trim() || null : null;

    // น้ำหนัก/ชิ้น = (ความยาว มม. → ม.) × น้ำหนัก/เมตร
    const unit_weight = length_mm && weightPerM ? Number(((length_mm / 1000) * weightPerM).toFixed(4)) : null;

    items.push({ code, qty, length_mm, weightPerM, unit_weight, material, remark });
  }

  if (items.length === 0) {
    throw new Error("ไม่พบรายการ Part ในไฟล์ — ตรวจสอบว่ากรอกจำนวน (Qty) ไว้ครบ");
  }

  return { releaseOrder, projectCode, items };
}

// ─── Import "Sub Assembly" release จาก Excel (โครงแม่–ลูก + BOM) ─────────────
// รูปแบบไฟล์: หัวมี PROJECT: / RELEASE: แล้วตารางคอลัมน์
//   Item | Code | Description | L | Quantity(แม่) | Quantity(ลูก) | U.M.I
// - แถว "แม่" = แถวที่มีเลข Item (คอลัมน์ Item) + จำนวนในคอลัมน์ Quantity แรก
// - แถว "ลูก" = ใต้แม่ · ไม่มี Item · มีจำนวนในคอลัมน์ Quantity ที่สอง (จำนวนรวมของทั้ง release)
// - แถวว่าง = คั่นกลุ่ม (แต่เลข Item เป็นตัวเริ่มกลุ่มใหม่อยู่แล้ว)
// คืน { projectName, releaseOrder, groups:[{ parentCode, parentDesc, parentLen, parentQty,
//        children:[{ code, desc, len, totalQty }] }] }

// ดึงค่าท้าย label ที่อาจอยู่ "ในเซลล์เดียวกัน" (เช่น "PROJECT: Barrington") หรือ "เซลล์ถัดไป"
function extractLabeled(rows, patterns) {
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const cell = String(row[i] ?? "");
      if (!cell.trim()) continue;
      if (patterns.some((re) => re.test(cell))) {
        // ในเซลล์เดียวกัน: ตัดข้อความหลัง ":" ออกมา
        const m = cell.split(/[:：]/);
        if (m.length > 1 && m.slice(1).join(":").trim()) return m.slice(1).join(":").trim();
        // ไม่มี → เอาเซลล์ถัดไปที่ไม่ว่าง
        for (let j = i + 1; j < row.length; j++) {
          const v = String(row[j] ?? "").trim();
          if (v) return v;
        }
      }
    }
  }
  return "";
}

// code ขึ้นต้น "SA" = เบอร์ซับ (sub-assembly) — ใช้แยกชั้นในฟอร์มแผง
function isSubAsmCode(code) { return /^\s*sa/i.test(String(code || "")); }

function parseHeaderMeta(rows) {
  const projectName = extractLabeled(rows, [/^\s*project/i, /โปรเจ/]);
  const releaseRaw = extractLabeled(rows, [/^\s*release/i, /ปล่อยงาน/]);
  const roMatch = String(releaseRaw).match(/P[-\s]?\d+/i);
  const releaseOrder = roMatch ? roMatch[0].replace(/\s/g, "").toUpperCase() : "";
  return { projectName, releaseOrder };
}

// รองรับ 2 ฟอร์ม:
//   • Sub Assembly (flat): Item | Code | Description | L | Quantity(แม่) | Quantity(ลูกรวม) | U.M.I
//   • Panel (nested):      Panel | Description | Quantity(แผง) | ... | Code | Description | L | ... | Quantity(ต่อแผง) | Sum(รวม)
//     - แถว Code ขึ้นต้น "SA" = เบอร์ซับ (ลูกตรงของแผง + เปิดกลุ่มซับ) · ลูกของซับ = แถวถัดไปที่ "description ว่าง"
//     - แถว description "มีข้อความ" = ลูกตรงของแผง (ปิดบริบทซับ)
// คืน { projectName, releaseOrder, groups:[{ parentKind, parentCode, parentDesc, parentLen, parentQty, children:[{code,desc,len,totalQty}] }] }
export async function parseSubAssemblyExcel(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = firstVisibleSheet(wb);
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true });
  return parseSubAssemblyRows(rows);
}

// แปลงข้อความ TSV (ก็อปจาก Excel, Ctrl+V) เป็นตาราง array-of-arrays
// ★ 2026-10-09: รองรับเซลล์ที่ Excel ครอบด้วย "..." (เซลล์มีขึ้นบรรทัดใหม่/แท็บ/เครื่องหมาย " ข้างใน)
//   เดิม split ตรงๆ ด้วย \n → หัวตาราง 2 บรรทัด ("Sum⏎Quantity") แตกเป็นหลายแถว → หาคอลัมน์ Sum ไม่เจอ
//   → ตกไปอ่านเป็น "รายชื่อแผง" (ทุกแถวกลายเป็นแผงเปล่า ไม่มี BOM)
// ★ 2026-10-10 ตรวจรอบ 2: ใช้ตัวแปลงตัวเดียวกับหน้าเพิ่ม Release (tsv.js — มีกัน " ตัวเดียว เช่น 6" กลืนหลายแถว)

// วางจาก Excel: ก็อปทั้งตาราง (รวมแถวหัว Code/Quantity/Sum) แล้ววาง → parse เหมือนตอน import ไฟล์
export function parseSubAssemblyText(text) {
  return parseSubAssemblyRows(tsvToRows(text));
}

// core: parse ตาราง array-of-arrays → groups (ใช้ร่วมทั้งไฟล์และ paste)
function parseSubAssemblyRows(rows) {
  const { projectName, releaseOrder } = parseHeaderMeta(rows);

  // หาแถวหัวตาราง: ต้องมี Code + Quantity อย่างน้อย 1
  let headerRowIndex = -1, headerRow = null;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const hasCode = row.some((c) => matches(c, [/^code$/i, /เบอร์/]));
    const hasQty = row.some((c) => matches(c, [/quantity/i, /qty/i, /จำนวน/]));
    if (hasCode && hasQty) { headerRowIndex = r; headerRow = row; break; }
  }
  if (headerRowIndex === -1) throw new Error("หาหัวตาราง (Code / Quantity) ไม่เจอ — ก็อป/เลือกไฟล์ให้มีแถวหัวตาราง (Code, Quantity/Sum) มาด้วย");

  const codeCol = headerRow.findIndex((c) => matches(c, [/^code$/i, /เบอร์/]));
  const sumCol = headerRow.findIndex((c) => matches(c, [/^sum$/i, /^sum\s*(quantity|qty)$/i, /^total\s*(quantity|qty)$/i, /รวม/]));
  const panelCol = headerRow.findIndex((c) => matches(c, [/^panel$/i]) && !matches(c, [/panel\s*no/i]));
  const qtyCols = []; headerRow.forEach((c, i) => { if (matches(c, [/quantity/i, /qty/i, /จำนวน/])) qtyCols.push(i); });
  const descCols = []; headerRow.forEach((c, i) => { if (matches(c, [/description/i, /รายละเอียด/])) descCols.push(i); });
  const lenCols = []; headerRow.forEach((c, i) => { if (matches(c, [/^l$/i, /length/i, /ความยาว/])) lenCols.push(i); });

  const body = rows.slice(headerRowIndex + 1);

  // ── ฟอร์มแผง (มีคอลัมน์ Panel + Sum) → parse แบบ nested ──
  if (panelCol !== -1 && sumCol !== -1) {
    const groups = parsePanelBody(body, { panelCol, codeCol, sumCol, qtyCols, descCols, lenCols });
    return { projectName, releaseOrder, groups };
  }

  // ── ฟอร์ม Sub Assembly (flat) ──
  const itemCol = headerRow.findIndex((c) => matches(c, [/^item$/i, /ลำดับ/]));
  const compDescCol = descCols[descCols.length - 1];
  const compLenCol = lenCols.find((i) => i > codeCol);
  const qtyParentCol = qtyCols[0];
  const qtyChildCol = qtyCols.length >= 2 ? qtyCols[1] : qtyCols[0];

  const groups = [];
  let cur = null, blankStreak = 0;
  for (const row of body) {
    const code = String(row[codeCol] ?? "").trim();
    const itemVal = itemCol !== -1 ? String(row[itemCol] ?? "").trim() : "";
    const qP = toNumber(row[qtyParentCol]);
    const qC = qtyChildCol !== undefined ? toNumber(row[qtyChildCol]) : null;
    if (!code) { if (++blankStreak >= 15) break; continue; }
    blankStreak = 0;
    const looksParent = (itemVal !== "" && itemVal !== "0") || (qP && qP > 0 && qtyParentCol !== qtyChildCol);
    if (looksParent) {
      cur = { parentKind: "subassembly", parentCode: code,
        parentDesc: compDescCol !== undefined ? String(row[compDescCol] ?? "").trim() : "",
        parentLen: compLenCol !== undefined ? toNumber(row[compLenCol]) : null,
        parentQty: qP && qP > 0 ? qP : 1, children: [] };
      groups.push(cur);
    } else if (cur) {
      const total = qC && qC > 0 ? qC : (qP && qP > 0 ? qP : null);
      if (!total) continue;
      cur.children.push({ code,
        desc: compDescCol !== undefined ? String(row[compDescCol] ?? "").trim() : "",
        len: compLenCol !== undefined ? toNumber(row[compLenCol]) : null, totalQty: total });
    }
  }
  const withChildren = groups.filter((g) => g.children.length > 0);
  if (withChildren.length === 0) throw new Error("ไม่พบกลุ่มเบอร์แม่–ลูก — ตรวจว่าแถวแม่มีเลข Item/จำนวน และแถวลูกมีจำนวน");
  return { projectName, releaseOrder, groups: withChildren };
}

// parse ตัวตารางฟอร์มแผง → หลายกลุ่ม (แผง 1 + ซับ N) · ใช้ Sum เป็น "จำนวนรวม" ของทุกแถว
function parsePanelBody(body, cols) {
  const { panelCol, codeCol, sumCol, qtyCols, descCols, lenCols } = cols;
  const panelDescCol = descCols.find((i) => i < codeCol);
  const panelQtyCol = qtyCols.find((i) => i < codeCol);
  const compDescCol = descCols.find((i) => i > codeCol);
  const compLenCol = lenCols.find((i) => i > codeCol);

  const groups = [];
  const panelByCode = new Map();
  let curPanel = null, curSA = null, blankStreak = 0;

  for (const row of body) {
    const panelCode = String(row[panelCol] ?? "").trim();
    const code = String(row[codeCol] ?? "").trim();
    const compDesc = compDescCol !== undefined ? String(row[compDescCol] ?? "").trim() : "";
    const compLen = compLenCol !== undefined ? toNumber(row[compLenCol]) : null;
    const sum = toNumber(row[sumCol]);
    const panelQty = panelQtyCol !== undefined ? toNumber(row[panelQtyCol]) : null;

    if (!code && !panelCode) { if (++blankStreak >= 15) break; continue; }
    blankStreak = 0;

    // เปลี่ยนแผง (panelCode ใหม่) → เปิด/สลับกลุ่มแผง
    if (panelCode && (!curPanel || curPanel.parentCode !== panelCode)) {
      if (panelByCode.has(panelCode)) curPanel = panelByCode.get(panelCode);
      else {
        curPanel = { parentKind: "panel", parentCode: panelCode,
          parentDesc: panelDescCol !== undefined ? String(row[panelDescCol] ?? "").trim() : "",
          parentLen: null, parentQty: panelQty && panelQty > 0 ? panelQty : 1, children: [] };
        groups.push(curPanel); panelByCode.set(panelCode, curPanel);
      }
      curSA = null;
    }
    if (!code || !curPanel) continue;
    const total = sum && sum > 0 ? sum : null;

    if (isSubAsmCode(code)) {
      if (total) curPanel.children.push({ code, desc: compDesc, len: compLen, totalQty: total });
      curSA = { parentKind: "subassembly", parentCode: code, parentDesc: compDesc, parentLen: compLen,
        parentQty: total && total > 0 ? total : 1, children: [] };
      groups.push(curSA);
    } else if (curSA && !compDesc) {
      if (total) curSA.children.push({ code, desc: compDesc, len: compLen, totalQty: total });
    } else {
      if (total) curPanel.children.push({ code, desc: compDesc, len: compLen, totalQty: total });
      curSA = null;   // ลูกที่มี description = ลูกตรงของแผง → ปิดบริบทซับ
    }
  }

  const withChildren = groups.filter((g) => g.children.length > 0);
  if (withChildren.length === 0) throw new Error("อ่านฟอร์มแผงไม่พบรายการ — ตรวจว่ามีคอลัมน์ Code/Sum และกรอกจำนวนใน Sum");
  return withChildren;
}

// ─── Import "release แผง" (form 2 — flat): Item | Panel No | Qty | Level | Remarks ─────
// คืน { projectName, releaseOrder, items:[{ code, qty }] } — เอาไป release เป็นแผง (kind=panel)
export async function parsePanelReleaseExcel(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = firstVisibleSheet(wb);
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true });
  return parsePanelReleaseRows(rows);
}

// วางจาก Excel: ก็อปตาราง (รวมหัว Panel No/Qty) แล้ววาง
export function parsePanelReleaseText(text) {
  return parsePanelReleaseRows(tsvToRows(text));
}

function parsePanelReleaseRows(rows) {
  const { projectName, releaseOrder } = parseHeaderMeta(rows);
  let headerRowIndex = -1, panelNoCol = -1, qtyCol = -1;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const pIdx = row.findIndex((c) => matches(c, [/panel\s*no/i, /panel\s*number/i, /หมายเลขแผง/, /^panel$/i]));
    const qIdx = row.findIndex((c) => matches(c, [/^qty$/i, /quantity/i, /จำนวน/]));
    if (pIdx !== -1 && qIdx !== -1) { headerRowIndex = r; panelNoCol = pIdx; qtyCol = qIdx; break; }
  }
  if (headerRowIndex === -1) throw new Error("หาหัวตาราง (Panel No / Qty) ไม่เจอ — ก็อปให้มีแถวหัว (Panel No + Qty) มาด้วย");

  const items = [];
  let blankStreak = 0;
  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const code = String(rows[r][panelNoCol] ?? "").trim();
    if (!code) { if (++blankStreak >= 15) break; continue; }
    blankStreak = 0;
    const qty = toNumber(rows[r][qtyCol]);
    if (!qty || qty <= 0) continue;
    items.push({ code, qty });
  }
  if (items.length === 0) throw new Error("ไม่พบรายชื่อแผง — ตรวจว่ากรอก Panel No + Qty ครบ");
  return { projectName, releaseOrder, items };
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

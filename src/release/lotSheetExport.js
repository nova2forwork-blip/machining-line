// ใบปล่อย (PRODUCTION ORDER) ของ 1 ล็อต → Excel · 1 ชีต ต่อ 1 ใบงาน — หน้าตาตามใบ Excel เดิมของออฟฟิศ
//   หัวใบ: โลโก้ · PRODUCTION ORDER · RPT/REV · Release Order / Project / Date (วันที่ปล่อยล็อต) / Prepared by · ตาราง (ไม่มีช่องเซ็น)
//   ชีต: MACHINING PART → วัตถุดิบงานตัด · BENDING → วัตถุดิบงานพับ · STEEL → วัตถุดิบงานเหล็ก (วัตถุดิบต่อท้ายใบงานของตัวเอง) · SUB-ASSEMBLY (พับ/เชื่อม/ยิง/Site Item) · ASSEMBLY (แผง) · GLASS · ACCESSORIES (ของล็อตนี้)
//   ใช้ ExcelJS (โหลดตอนกดปุ่มเท่านั้น) · buildLotWorkbook รับ ExcelJS เข้ามา → ทดสอบใน node ได้
import { NC, SHEETS, isStar, addrsFromNote, findKey, lotMaterials, subLines, lineUom, sheetKeyOf, lotOf, ncmp, roKey, needOf, replayMods, addrKey, ADDR_TAG, planDwgRev, markingCodesOf, bomBefore, applyBomEdits, lotModsAfter, touchesM, lotLastMod } from "./releaseCore.js";

// หัวกลางของแต่ละใบ: [บรรทัดอังกฤษ, บรรทัดไทย]
// ★ 2026-10-26 ภาษาใบพิมพ์ = ภาษาที่เลือกในแอป (args.lang "th" | "en") — หัวคอลัมน์ 2 ภาษาอยู่แล้ว · EN = ข้อความไทยล้วนเป็นอังกฤษ + ไม่มีแถวหัวภาษาไทย
let LANG = "th";
const T = (th, en) => (LANG === "en" ? en : th);
// หัวใบที่พิมพ์ = ชื่อใบเดียวกับในแอป (SHEETS: label + ชื่อไทย) · ใบเบิกวัสดุใช้ชื่อตามใบเดิม
const titleOf = (k) => {
  const s = SHEETS.find((x) => x.k === k);
  if (s) return LANG === "en" ? [s.en || s.label, s.thEn || ""] : [s.label, s.th];
  return {
    MAT: ["MATERIAL LIST FOR CUTTING", T("วัตถุดิบงานตัด", "Raw material for cutting")],
    "MAT-BENDING": ["MATERIAL LIST FOR BENDING", T("วัตถุดิบงานพับ", "Raw material for bending")],
    "MAT-STEEL": ["MATERIAL LIST FOR STEEL", T("วัตถุดิบงานเหล็ก", "Raw material for steel work")],
    GLASS: ["GLASS", T("รายการวัสดุกระจก", "Glass list")],
    FIXING: ["ACCESSORIES", "FASTENER, GASKET & SILICONE"],
  }[k];
};
const BLACK = { argb: "FF000000" }, GREY = { argb: "FF8C8C8C" }, RED = { argb: "FFC00000" };
// ตาราง (2026-10-26 จัดใหม่): เส้นในสีเทา · กรอบนอก/ใต้หัวตารางเส้นดำหนา · หัวพื้นเทา · แถวสลับสีอ่อน · แถวซับ (SET) พื้นเทาอ่อน · แถวรวมพื้นเทา
const LINE = { style: "thin", color: { argb: "FFB4B9C0" } }, EDGE = { style: "medium", color: BLACK };
const FILL = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const HEAD_BG = "FFE6E9ED", HEAD2_BG = "FFF2F4F6", ZEBRA_BG = "FFF8F9FB", SET_BG = "FFECEFF3", TOTAL_BG = "FFE6E9ED", INK2 = { argb: "FF4B5563" };
// คอลัมน์ที่จัดกลาง / เบอร์ที่ตัวหนา
const CENTER_COLS = new Set(["NO.", "ITEM", "UOM", "UNIT", "REV."]);
const CODE_COLS = new Set(["CODE", "MATERIAL CODE", "UNIT"]);
const KID_GREY = new Set(["SUB QTY.", "QTY OF PART/SUB"]);   // ช่องของแถวลูกที่เป็นตัวคูณ → สีเทา
const isRm = (h) => /remark/i.test(h || "");
const WRAP = (h) => h === "DESCRIPTION" || h === "MATERIAL DESCRIPTION" || isRm(h);
const hasSet = (kind) => kind === "sub";   // ใบที่มีแถวหัว (SET) + ลูก (ASSEMBLY คงแบบเดิม: 1 แถวต่อที่อยู่ — user สั่ง)
const FONT = "Tahoma";

const fmtDate = (d) => { try { return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`; } catch { return ""; } };
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? "" : Math.round(Number(v) * 100) / 100);

// ใบงานของแถวที่ปล่อย (อ่านจากหมายเหตุ "ใบ: …" เหมือนหน้าล็อต)
export function lotRowSheets(r, need) {
  const m = /ใบ:\s*(.+?)(?:\s*·|$)/.exec(r.note || "");
  if (r.kind === "panel") return ["panel"];
  if (m) return m[1].split(/\s*,\s*/).map(sheetKeyOf);
  return r.kind === "subassembly" ? (need.subs.find((s) => NC(s.code) === NC(r.code))?.procs || []) : [need.parts.find((p) => NC(p.code) === NC(r.code))?.dest || "CUTTING"];
}

// ลูกทุกชั้นตาม BOM (2026-10-26 user: "แสดงลูกทุกเบอร์"): พาร์ท / สกรู-ยาง / ซับย่อย + ลูกของซับย่อยต่อลงไป
//   q = จำนวนต่อ 1 ชุดของแถวบนสุด (คูณสะสมตามชั้น) · lvl 1 = ลูกตรง · กันวน (seen) · ไม่เกิน 8 ชั้น
function bomTree(plan, items, mult = 1, lvl = 1, seen = new Set(), out = []) {
  const bom = plan.bom || {};
  for (const it of items || []) {
    if ((it[4] || "") === "ยกเลิก") continue;
    const [t, c, q0] = it; const q = Number(q0) || 0; if (!c || !(q > 0)) continue;
    const isSub = t === "sub"; const sk = isSub ? findKey(bom.subs, c) : null;
    const d = (isSub ? bom.subs[sk] : bom.parts[findKey(bom.parts, c)]) || {};
    const per = q * mult;
    out.push({ code: c, d: d.d || "", l: d.l ?? null, q: per, uom: lineUom(t, d, q), lvl, isSub });
    if (isSub && sk && !seen.has(sk) && lvl < 8) bomTree(plan, subLines(bom.subs[sk]), per, lvl + 1, new Set([...seen, sk]), out);
  }
  return out;
}
// ลูกของซับ = BOM ระบบ + บรรทัดจาก PDF ที่ไม่มี QR (สกรู/ยาง) — ดู subLines
const subTree = (plan, code) => { const bom = plan.bom || {}; const sk = findKey(bom.subs, code); return sk ? bomTree(plan, subLines(bom.subs[sk]), 1, 1, new Set([sk])) : []; };

// คอลัมน์: { en, th, w, key? }  ·  groups = หัวรวมเหนือหลายคอลัมน์ [ก, ข, ชื่อ] (ตอนนี้ไม่มีชีตไหนใช้)
//   2026-10-26: เอาคอลัมน์ว่าง PRODUCTION QTY ×3 / DATE ×3 ออก (user สั่ง)
function columnsFor(sheet) {
  if (sheet.k === "panel") return { cols: [{ en: "NO.", th: "ลำดับ", w: 7 }, { en: "UNIT", th: "แผง", w: 22 }, { en: "ADDRESS", th: "ที่อยู่", w: 26 }, { en: "QTY", th: "จำนวน", w: 9 }, { en: "REMARK", th: "หมายเหตุ", w: 46 }] };
  if (sheet.kind === "sub") return { cols: [{ en: "ITEM", th: "", w: 7 }, { en: "CODE", th: "", w: 18 }, { en: "DESCRIPTION", th: "", w: 46 }, { en: "LENGTH (mm.)", th: "", w: 12 }, { en: "SUB QTY.", th: "", w: 9 }, { en: "QTY OF PART/SUB", th: "", w: 12, grey: true }, { en: "PART QTY.", th: "", w: 10 }, { en: "UOM", th: "", w: 8 }, { en: "Remark", th: "", w: 26 }] };
  if (sheet.k === "MAT") return { cols: [{ en: "NO.", th: "", w: 6 }, { en: "MATERIAL CODE", th: "", w: 22 }, { en: "MATERIAL DESCRIPTION", th: "", w: 40 }, { en: "LENGTH (mm.)", th: "", w: 12 }, { en: "PARTS / PCS", th: "", w: 14 }, { en: "REQUIRED QTY", th: "", w: 12 }, { en: "ACTUAL ISSUE", th: "", w: 12 }, { en: "OFFCUT ≥500", th: "", w: 11 }, { en: "REMARK", th: "", w: 30 }] };
  // วัตถุดิบของใบงานพับ / เหล็ก: ไม่ได้จัดชิ้นลงแผ่น / เส้น → บอก "กี่เบอร์ / กี่ชิ้น" ต่อรหัสวัตถุดิบ · จำนวนที่เบิกให้สโตร์กรอก
  if (sheet.k === "MAT-BENDING" || sheet.k === "MAT-STEEL") return { cols: [{ en: "NO.", th: "", w: 6 }, { en: "MATERIAL CODE", th: "", w: 24 }, { en: "PARTS / PCS", th: "", w: 14 }, { en: "PART CODES", th: "", w: 52 }, { en: "ACTUAL ISSUE", th: "", w: 13 }, { en: "REMARK", th: "", w: 30 }] };
  if (sheet.k === "GLASS") return { cols: [{ en: "NO.", th: "", w: 6 }, { en: "MATERIAL CODE", th: "", w: 22 }, { en: "MATERIAL DESCRIPTION", th: "", w: 46 }, { en: "LENGTH (mm.)", th: "", w: 12 }, { en: "HEIGHT (mm.)", th: "", w: 12 }, { en: "REQUIRED QTY", th: "", w: 12 }, { en: "REMARK", th: "", w: 22 }] };
  if (sheet.k === "FIXING") return { cols: [{ en: "NO.", th: "", w: 6 }, { en: "MATERIAL CODE", th: "", w: 22 }, { en: "MATERIAL DESCRIPTION", th: "", w: 52 }, { en: "REQUIRED QTY", th: "", w: 13 }, { en: "UNIT", th: "", w: 9 }, { en: "REMARK", th: "", w: 22 }] };
  // MACHINING / BENDING / STEEL
  return { cols: [{ en: "NO.", th: "ลำดับ", w: 7 }, { en: "CODE", th: "เบอร์พาร์ท", w: 22 }, { en: "QTY", th: "จำนวน", w: 9 }, { en: "QTY", th: "สั่งตัดเพิ่ม", w: 11 }, { en: "REV.", th: "แก้ไข", w: 8 }, { en: "MATERIAL", th: "วัตถุดิบ", w: 26 }, { en: "REMARK", th: "หมายเหตุ", w: 32 }] };
}

// แถวข้อมูลของชีต: [{ vals:[...ตามคอลัมน์], bold?, kid?, cancelled? }] + รวมจำนวน
function rowsFor(sheet, lotRows, { plan, need }) {
  const out = []; let total = null;
  const modNote = (r) => (r.mnote ? r.mnote : r.mod_cancelled_at ? T("ยกเลิก", "Cancelled") : r.mod_version ? T(`แก้ ${r.mod_version}`, `Rev ${r.mod_version}`) : "");   // mnote = ใบปล่อยเฉพาะ M (modLotOf)
  if (sheet.k === "panel") {
    let n = 0; total = 0;
    for (const r of lotRows) {
      const addrs = addrsFromNote(r.note);
      const list = addrs.length ? addrs : Array.from({ length: Math.max(1, Number(r.qty) || 1) }, () => "");
      for (const a of list) {
        const isMock = /^MOCK-[A-Z]+-\d+$/.test(a); const row = (plan.units || []).find((u) => String(u.addr || "").trim().toUpperCase() === a);
        const mk = isMock || row?.mock;
        out.push({ chg: !!r.mnote, id: `${r.code}@${a || n}`, vals: [++n, r.code, a, 1, [mk ? "MOCKUP" : "", modNote(r)].filter(Boolean).join(" · ")], cancelled: !!r.mod_cancelled_at }); total += 1;
      }
    }
    return { out, total, totalAt: 4 };
  }
  const sorted = [...lotRows].sort((a, b) => String(a.code).localeCompare(String(b.code), "en", { numeric: true }));
  let n = 0;
  if (sheet.kind === "sub") {
    for (const r of sorted) {
      const q = Number(r.qty) || 0;
      const s = need.subs.find((x) => NC(x.code) === NC(r.code)) || {};
      const others = (s.procs || []).filter((p) => p !== sheet.k);
      const cx = !!r.mod_cancelled_at;
      out.push({ qOld: r.qOld, tag: r.tag, chg: !!r.mnote, id: r.code, vals: [++n, r.code, s.d || "", num(s.l), q, "", "", "SET", [others.length ? T("อยู่ในใบอื่นด้วย: ", "Also on: ") + others.map((k) => (LANG === "en" ? (SHEETS.find((x) => x.k === k) || {}).en || k : k)).join(", ") : "", modNote(r)].filter(Boolean).join(" · ")], bold: true, cancelled: cx });
      for (const k of subTree(plan, r.code)) out.push({ id: `${r.code}>${k.lvl}>${k.code}`, vals: ["", k.code, k.d, num(k.l), q, num(k.q), num(k.q * q), k.uom, ""], kid: true, lvl: k.lvl, sub2: k.isSub, cancelled: cx });
    }
    return { out, total };
  }
  total = 0;
  for (const r of sorted) {
    const q = Number(r.qty) || 0;
    const p = need.parts.find((x) => NC(x.code) === NC(r.code)) || {};
    // ★ 2026-12-10 ทดสอบจริง (ลงใหม่ P-002 → P-005): ล็อตที่ปล่อยก่อน M → แถวในล็อตไม่มี Rev (ช่อง REV ว่างทั้งใบ ทั้งที่ M-005 ทำ MAT550 เป็น Rev A) → ใช้ Rev ล่าสุดของแบบในใบ
    // ★ 2026-12-02 ผู้ใช้ (P-241.1): MMT004-002 A / 003 A ช่อง MATERIAL ว่าง — เพิ่มทีหลังจากแบบ MTG01-001 (ตาราง Site Item ไม่มี INV)
    //   ใบเบิกวัตถุดิบ / ตารางล่างใช้วัสดุของ Part ในระบบ (MT004480D) แต่ใบงานอ่านแค่ BOM ของใบ → ใช้วัสดุของแถว Release เมื่อ BOM ไม่มี
    out.push({ qOld: r.qOld, tag: r.tag, chg: !!r.mnote, id: r.code, vals: [++n, r.code, q, "", r.rev || p.rev || planDwgRev(plan, r.code) || "", p.inv || r.material || "", [isStar(r.code) ? "LOOSE PARTS" : "", p.f || "", p.invOrig && !drawingMat(p) ? T(`เปลี่ยนวัสดุ (แบบ: ${p.invOrig})`, `Material changed (drawing: ${p.invOrig})`) : "", modNote(r)].filter(Boolean).join(" · ")], cancelled: !!r.mod_cancelled_at });
    total += q;
  }
  return { out, total, totalAt: 3 };
}

// INV ที่หน้า Mat ตั้งเบิกจริง = 0 + มีหมายเหตุ → Map เบอร์ → หมายเหตุ (ลง REMARK ของใบ Cutting) · เทส: test_73_cut_remark
export function cutRemarks(lm, iss) {
  const by = new Map();
  for (const m of (lm && lm.mat) || []) {
    const mi = (iss || {})[m.inv || "—"] || {}; const r = String(mi.r || "").trim();
    if (!r || mi.n === "" || mi.n == null || Number(mi.n) !== 0) continue;
    for (const p of m.parts || []) by.set(NC(p.code), r);
  }
  return by;
}

// เศษ ≥ 500 มม.: ความยาวซ้ำรวมกัน → "1230 x2, 640"
const offTxt = (lens) => { const m = new Map(); for (const x of lens || []) m.set(x, (m.get(x) || 0) + 1); return [...m].map(([l, n]) => `${l}${n > 1 ? ` x${n}` : ""}`).join(", "); };
// วัตถุดิบงานตัด / GLASS / ACCESSORIES = ใบเบิกวัสดุของล็อตนี้ (ไม่มี QR) — คิดจาก lotMaterials (2026-10-26: เดิมเป็นยอดทั้ง Release)
//   ACTUAL ISSUE เว้นว่างให้กรอกตอนเบิกจริง
//   iss = ยอดเบิกจริงที่กรอกในแอปของล็อตนี้ (plan.lotIssue[ล็อต][INV] = { n, r }) → ช่อง ACTUAL ISSUE + หมายเหตุ
// พาร์ทของใบงาน (พับ / เหล็ก) รวมตามรหัสวัตถุดิบ (INV) → [{ inv, pcs, codes: [เบอร์], stock, orig }] — ใช้ทั้งใบปะหน้าและใบวัตถุดิบท้ายใบงาน
export function jobMatGroups(rows, need) {
  const by = new Map();
  for (const r of rows || []) {
    if (r.mod_cancelled_at || !(Number(r.qty) > 0)) continue;
    const p = need.parts.find((x) => NC(x.code) === NC(r.code)) || {};
    const k = p.inv || r.material || ""; const g = by.get(k) || by.set(k, { inv: k, pcs: 0, codes: [], d: p.d || "", stock: p.ml || "", orig: p.invOrig }).get(k);
    g.pcs += Number(r.qty); if (!g.codes.includes(r.code)) g.codes.push(r.code);
  }
  return [...by.values()].map((g) => ({ ...g, codes: g.codes.sort(ncmp) })).sort((a, b) => ncmp(a.inv, b.inv));
}
function matRows(sheet, lm, iss = {}) {
  const out = []; let n = 0;
  if (sheet.k === "MAT-BENDING" || sheet.k === "MAT-STEEL") {
    for (const g of sheet.groups || []) out.push({ id: g.inv || "—", vals: [++n, g.inv || T("(ไม่มี INV)", "(no INV)"), `${g.codes.length} / ${g.pcs}`, g.codes.slice(0, 12).join(", ") + (g.codes.length > 12 ? T(` … (+${g.codes.length - 12})`, ` … (+${g.codes.length - 12})`) : ""), "", g.orig != null ? T(`เปลี่ยนจาก ${g.orig || "-"}`, `instead of ${g.orig || "-"}`) : ""] });
    return { out, total: null };
  }
  if (sheet.k === "MAT") { for (const m of lm.mat) { const mi = iss[m.inv || "—"] || {}; const act = mi.n === "" || mi.n == null ? "" : Number(mi.n); out.push({ id: m.inv || "—", vals: [++n, m.inv || T("(ไม่มี INV)", "(no INV)"), m.d || "", num(m.stock), `${m.parts.length} / ${m.pcs}`, num(m.req), act === "" ? num(m.bars) : act, m.off || "", [mi.r || "", m.off ? T(`เศษ (มม.) ${offTxt(m.offLens)}`, `Offcuts (mm) ${offTxt(m.offLens)}`) : "", m.noLen ? T(`ไม่มีความยาว ${m.noLen} ชิ้น`, `No length: ${m.noLen} pcs`) : "", m.over ? T(`ยาวกว่าเส้น ${m.over} ชิ้น`, `Longer than bar: ${m.over} pcs`) : ""].filter(Boolean).join(" · ")] }); } return { out, total: Math.round(lm.mat.reduce((a, m) => a + (Number(m.req) || 0), 0) * 100) / 100, totalAt: 6, total2: lm.mat.reduce((a, m) => { const v = (iss[m.inv || "—"] || {}).n; return a + (v === "" || v == null ? Number(m.bars) || 0 : Number(v) || 0); }, 0) }; }   // ★ 2026-11-24 รวม REQUIRED (ทศนิยม) + รวม ACTUAL ISSUE (เส้น) เหมือนในแอป
  const insteadOf = (p) => { const f = [...new Set([p.from, ...(p.froms || [])].filter((x) => x && x !== p.code))]; return f.length ? T(`ใช้แทน ${f.join(", ")}`, `Instead of ${f.join(", ")}`) : ""; };
  if (sheet.k === "GLASS") for (const p of lm.glass) out.push({ id: p.code, vals: [++n, p.code, p.d || "", num(p.l), num(p.h), num(p.qty), [p.f || "", insteadOf(p)].filter(Boolean).join(" · ")] });
  else for (const p of lm.hw) out.push({ id: p.ret ? `${p.code}#ret` : p.code, vals: [++n, p.code, p.d || "", num(p.u === "m." && p.mm ? p.qty / 1000 : p.qty), p.u || (p.mm ? "mm." : "pcs."), [isStar(p.code) ? "LOOSE PARTS" : "", insteadOf(p), p.rm || ""].filter(Boolean).join(" · ")], cancelled: !!p.ret, chg: !!p.chg, qOld: p.qOld, tag: p.tag });
  return { out, total: null };
}

// ══ ★ 2026-11-04 ใบปะหน้า (INSTRUCTION FORM · ตามฟอร์ม FM(PL)-01/02/03 ของออฟฟิศ · A4 ตั้ง) ══
//   ใส่หน้าแรกของใบ MACHINING / BENDING / STEEL · แก้ได้ที่หน้าล็อต: plan.sheetEdit[ล็อต].__cover[ใบ] = { no, of, remark, approved, name }
export const COVER_FORMS = {
  CUTTING: { form: "FM(PL)-01 REV.00 DATE :20/02/2017", th: "ใบเบิกอลูมิเนียม Extrusion ( ใบสั่งงาน )", en: "CUTTING / MACHINING INSTRUCTION", toEn: "Cutting Section", toTh: "แผนกตัด,สโตร์" },
  BENDING: { form: "FM(PL)-02 REV.00 DATE :20/02/2017", th: "ใบเบิกอลูมิเนียมชีท,สังกะสี ( ใบสั่งงาน )", en: "SHEARING / BENDING  INSTRUCTION", toEn: "Bending Section", toTh: "แผนกพับ,สโตร์" },
  STEEL: { form: "FM(PL)-03 REV.00 DATE :20/02/2017", th: "ใบเบิกเหล็ก Steel ( ใบสั่งงาน )", en: "CUTTING / WELDING INSTRUCTION", toEn: "Cutting Welding Instruction", toTh: "แผนกตัด,สโตร์" },
};
export const COVER_ROWS = 15;
// ครั้งที่ปล่อยในเดือน ของแต่ละใบ: rows = แถว releases ทั้งเดือน (monthReleases) → { CUTTING: n, BENDING: n, STEEL: n }
//   นับเลข Release (ล็อต) ที่มีพาร์ทลงใบนั้น · เรียงตามเวลาที่ปล่อยครั้งแรก (created_at) · ล็อตที่ไม่มีแถวในรายการ = ต่อท้าย
export function coverSeqOf(lotNo, rows) {
  const by = new Map();
  for (const r of rows || []) {
    const ro = String(r.release_order || "").trim(); if (!ro) continue;
    const kind = r.part_master?.kind || r.kind || "part"; if (kind === "panel" || kind === "subassembly") continue;
    const m = /ใบ:\s*(.+?)(?:\s*·|$)/.exec(r.note || "");
    const keys = m ? m[1].split(/\s*,\s*/).map(sheetKeyOf) : ["CUTTING"];   // ปล่อยแบบเก่า (ไม่มี "ใบ:") = งานตัด
    const k = roKey(ro); const g = by.get(k) || by.set(k, { ro, first: "", keys: new Set() }).get(k);
    const t = String(r.created_at || r.release_date || ""); if (!g.first || (t && t < g.first)) g.first = t;
    for (const x of keys) g.keys.add(x);
  }
  const out = {};
  for (const key of Object.keys(COVER_FORMS)) {
    const list = [...by.values()].filter((g) => g.keys.has(key)).sort((a, b) => a.first.localeCompare(b.first) || ncmp(a.ro, b.ro));
    const i = list.findIndex((g) => roKey(g.ro) === roKey(lotNo));
    out[key] = i >= 0 ? i + 1 : list.length + 1;
  }
  return out;
}
const ymdDate = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || "")); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
function coverOf(key, { plan, need, lot, lm, rows, nRows, meta, projectName, coverSeq }) {
  const f = COVER_FORMS[key]; if (!f) return null;
  const ed = (((plan.sheetEdit || {})[lot.no] || {}).__cover || {})[key] || {};
  const d = ymdDate(issueDateOf(plan, lot)) || new Date();
  const items = [];
  if (key === "CUTTING") {
    const iss = (plan.lotIssue || {})[lot.no] || {};
    for (const m of lm.mat) { const n = iss[m.inv || "—"]?.n; items.push({ inv: m.inv || T("(ไม่มี INV)", "(no INV)"), stock: m.stock || "", req: n === "" || n == null ? m.bars : Number(n), rm: [m.d, m.origs && m.origs.length ? T(`เปลี่ยนจาก ${m.origs.join(", ")}`, `instead of ${m.origs.join(", ")}`) : ""].filter(Boolean).join(" · ") }); }
  } else {
    // งานพับ / เหล็ก: รวมพาร์ทในใบตามรหัสวัตถุดิบ (INV) → จำนวนชิ้น
    for (const g of jobMatGroups(rows, need)) items.push({ inv: g.inv || T("(ไม่มี INV)", "(no INV)"), stock: g.stock || "", req: g.pcs, rm: [T(`ชิ้น · ${g.codes.length} เบอร์`, `pcs · ${g.codes.length} codes`), g.orig != null ? T(`เปลี่ยนจาก ${g.orig || "-"}`, `instead of ${g.orig || "-"}`) : ""].filter(Boolean).join(" · ") });
  }
  // แถวรายการ 15 แถว: เกิน = 14 แถว + "SEE ATTACHED FILE" · ไม่มี/ครบ = แถวถัดไปเขียน SEE ATTACHED FILE (เหมือนฟอร์มเดิม)
  let list = items.slice(0, COVER_ROWS);
  if (items.length >= COVER_ROWS) list = [...items.slice(0, COVER_ROWS - 1), { inv: "SEE ATTACHED FILE", rm: T(`+ อีก ${items.length - (COVER_ROWS - 1)} รายการ`, `+ ${items.length - (COVER_ROWS - 1)} more`), see: true }];
  else list = [...items, { inv: "SEE ATTACHED FILE", see: true }];
  const perPage = 24;   // ใบงานพาร์ท (A4 นอน) ≈ 24 แถวต่อหน้า → หน้าทั้งหมด = ใบปะหน้า 1 + ใบงาน
  return {
    key, ...f,
    // Instruction No. = ครั้งที่ปล่อยในเดือน / เดือน (ไม่ได้โหลดข้อมูลเดือน = ใช้เลขล็อตไปก่อน) · แก้เองได้
    no: ed.no || `${String((coverSeq && coverSeq[key]) || lotOf(lot.no) || 1).padStart(3, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`,
    // หน้าทั้งหมด = ใบปะหน้า 1 + หน้าของใบงานที่แนบ (ค่าประมาณ · หน้าตัวอย่างพิมพ์นับจากหน้ากระดาษจริงให้อีกที)
    of: ed.of || String(1 + Math.max(1, Math.ceil((nRows || 0) / perPage))), ofAuto: !ed.of,
    project: plan.projectCode || "", name: ed.name || projectName || "",
    issued: meta.by, date: fmtDate(d), dateEd: meta.dateEd, dateKey: meta.dateKey, rel: lot.no, remark: ed.remark || "", approved: ed.approved || "",
    items: list,
  };
}

// ★ 2026-11-11 ใบปะหน้า 2 แบบ: "full" = มีรายการวัตถุดิบ (แบบเดิม) · "see" = แถวเดียว SEE ATTACHED FILE (ไม่มีรายการ)
export const coverFor = (c, mode) => (!c ? null : mode === "see" ? { ...c, items: [{}, {}, {}, { inv: "SEE ATTACHED FILE", see: true }] } : c);   // แถวที่ 4 (ตามฟอร์มเดิม)

// ══ ★ 2026-12-10 ผู้ใช้ "ใบปล่อยเฉพาะ M" (ใบจริง: ชีต "Cutting M-007" หัวใบ "P-002 (M-007)" มีแค่เบอร์ที่แก้) ══
//   modLotOf(plan, ver) → { lot, need, extraHw } ส่งต่อให้ buildLotModel ได้เลย (หน้าตัวอย่าง / Excel / PDF ตัวเดียวกับใบของล็อต)
//   QTY = จำนวนที่ต้องทำตาม M นี้: เพิ่มใหม่ = ทั้งหมด · ต้องใช้เพิ่ม = ส่วนที่เพิ่ม · ความยาว / วัสดุ / สี เปลี่ยน = ทำใหม่ทั้งจำนวนที่ต้องใช้
//   ลดจำนวน / ยกเลิก = แถวแดงขีดฆ่า (ไม่ต้องทำ) · อุปกรณ์: เพิ่ม = เบิกเพิ่ม · ลด / ยกเลิก = แถวแดง "คืนสโตร์"
export function mergeHw(base, extra) {
  const out = (base || []).map((x) => ({ ...x }));
  for (const e of extra || []) {
    const q = Number(e.qty) || 0; if (!q) continue;
    if (q > 0) {
      const hit = out.find((x) => !x.ret && NC(x.code) === NC(e.code));
      if (hit) { hit.qty += q; hit.rm = [hit.rm, e.rm].filter(Boolean).join(" · "); }
      else out.push({ code: e.code, d: e.d || "", qty: q, u: e.u || "pcs.", mm: !!e.mm, rm: e.rm || "" });
    } else out.push({ code: e.code, d: e.d || "", qty: -q, u: e.u || "pcs.", mm: !!e.mm, rm: e.rm || "", ret: true });
  }
  return out.sort((a, b) => ncmp(a.code, b.code) || (a.ret ? 1 : 0) - (b.ret ? 1 : 0));
}
// ★ 2026-12-10 ผู้ใช้: "ถ้ามี M มา ใบปล่อยจะมี Rev ใหม่ เรียง A B C ไปเรื่อยๆ แล้วแสดงแดง M บนหน้ากระดาษ"
//   REV ของแต่ละใบ (MACHINING / ซับ / ACCESSORIES …) = ลำดับของ M ที่มีงานในใบนั้น (M แรกที่แตะใบนั้น = A, ถัดไป = B …)
// ★ 2026-12-10 ทดสอบจริง M-005 (MAT550 วัสดุ AL01500A → AL01500F1B ตามแบบ Rev A): หมายเหตุขึ้น "เปลี่ยนวัสดุ (แบบ: AL01500A)" ซึ่งผิด — แบบใหม่เป็น F1B แล้ว
//   "เปลี่ยนวัสดุ (แบบ: …)" ใช้กับวัสดุที่เปลี่ยนต่างจากแบบเท่านั้น · เปลี่ยนเพราะแบบเปลี่ยน (Modify / ตามแบบ Rev ใหม่) → ไม่ขึ้น (ประวัติ M บอกไว้แล้ว)
const drawingMat = (p) => /^(Modify |ตามแบบ )/.test(String(p.matNote || ""));
const revLetter = (n) => { let s = ""; let k = n; while (k > 0) { k -= 1; s = String.fromCharCode(65 + (k % 26)) + s; k = Math.floor(k / 26); } return s; };
export function modLotOf(plan, ver, { noRev = false } = {}) {
  const ms = plan.mods || []; const i = ms.findIndex((x) => x.ver === ver); if (i < 0) return null;
  const m = ms[i];
  let need; try { need = needOf(replayMods(plan, ms.slice(0, i + 1))); } catch { need = needOf(plan); }
  const tag = m.ver;
  const by = new Map();   // code|kind → row
  const row = (kind, code) => { const k = `${kind}|${NC(code)}`; if (!by.has(k)) by.set(k, { kind, code, qty: 0, notes: [], cx: false, cxQty: 0 }); return by.get(k); };
  const needQty = (kind, code) => { const list = kind === "subassembly" ? need.subs : need.parts; const x = (list || []).find((y) => NC(y.code) === NC(code)); return x ? Number(x.qty) || 0 : 0; };
  const nfx = (v) => (Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 100) / 100) : String(v ?? "—"));
  const hwOf = (code) => (need.hw || []).find((h) => NC(h.code) === NC(code)) || (plan.bom?.parts || {})[findKey(plan.bom?.parts || {}, code)] || {};
  const extraHw = [];
  const hwAdd = (code, qty, rm) => { const h = hwOf(code); extraHw.push({ code: h.code || code, d: h.d || "", u: h.u || "pcs.", mm: !!h.mm, qty, rm }); };
  for (const it of m.items || []) {
    if (it.kind === "hw") {
      const b = Number(it.before) || 0, a = Number(it.after) || 0;
      if (it.type === "add") hwAdd(it.code, a, T(`${tag} เพิ่มใหม่`, `${tag} new`));
      else if (it.type === "cancel") hwAdd(it.code, -(b || a), T(`${tag} ยกเลิก — คืนสโตร์`, `${tag} cancelled — return to store`));
      else if (it.type === "qty" && a !== b) hwAdd(it.code, a - b, a > b ? T(`${tag} ${nfx(b)} → ${nfx(a)} เบิกเพิ่ม`, `${tag} ${nfx(b)} → ${nfx(a)} issue more`) : T(`${tag} ${nfx(b)} → ${nfx(a)} คืนสโตร์`, `${tag} ${nfx(b)} → ${nfx(a)} return`));
      continue;
    }
    if (it.type === "addr") {
      const r = row("panel", it.unit || it.code); r.cx = true; r.cxQty += 1; r.addrs = [...(r.addrs || []), String(it.addr || it.code || "").toUpperCase()]; r.notes.push(T(`${tag} ยกเลิกที่อยู่`, `${tag} address cancelled`)); continue;
    }
    const kind = it.kind === "sub" ? "subassembly" : it.kind === "panel" ? "panel" : "part";
    // ★ 2026-12-10 ทดสอบจริง M-008: MAL531-5001 A เปลี่ยนความยาว / สี แต่ใบนี้ไม่ใช้แล้ว (M-007 / M-008 เอาออกจาก BOM) → เดิมเอา "ความยาวใหม่" มาเป็น QTY (304.80 ชิ้น)
    //   ความยาว / วัสดุ / สี เปลี่ยน = ทำใหม่เท่าที่ใบนี้ยังต้องใช้ · ไม่ใช้แล้ว = ไม่ต้องทำ ไม่ขึ้นแถว
    if (!["add", "cancel", "qty"].includes(it.type) && !(needQty(kind, it.code) > 0)) continue;
    const r = row(kind, it.code); const b = Number(it.before) || 0, a = Number(it.after) || 0;
    if (it.type === "add") { r.qty = Math.max(r.qty, a); r.notes.push(T(`${tag} เพิ่มใหม่`, `${tag} new`)); }
    else if (it.type === "cancel") { r.cx = true; r.cxQty = Math.max(r.cxQty, b || a); r.notes.push(T(`${tag} ยกเลิก`, `${tag} cancelled`)); }
    else if (it.type === "qty") {
      if (a > b) { r.qty = Math.max(r.qty, a - b); r.notes.push(T(`${tag} ต้องใช้ ${nfx(b)} → ${nfx(a)} · ทำเพิ่ม ${nfx(a - b)}`, `${tag} required ${nfx(b)} → ${nfx(a)} · make ${nfx(a - b)} more`)); }
      else if (a < b) { r.cx = true; r.cxQty = Math.max(r.cxQty, b - a); r.notes.push(T(`${tag} ลด ${nfx(b)} → ${nfx(a)} · ไม่ต้องทำ ${nfx(b - a)}`, `${tag} reduced ${nfx(b)} → ${nfx(a)} · ${nfx(b - a)} not needed`)); }
    } else {
      const q = needQty(kind, it.code); r.qty = Math.max(r.qty, q);
      if (it.type === "len") r.notes.push(T(`${tag} ความยาว ${nfx(it.before)} → ${nfx(it.after)} · ทำใหม่`, `${tag} length ${nfx(it.before)} → ${nfx(it.after)} · remake`));
      else if (it.type === "mat") r.notes.push(T(`${tag} วัสดุ ${it.before || "—"} → ${it.after}${it.fin ? ` · สี ${it.finFrom || "—"} → ${it.fin}` : ""}`, `${tag} material ${it.before || "—"} → ${it.after}${it.fin ? ` · finish ${it.finFrom || "—"} → ${it.fin}` : ""}`));
      else if (it.type === "fin") r.notes.push(T(`${tag} สี ${it.before || "—"} → ${it.after} · ทำสีใหม่`, `${tag} finish ${it.before || "—"} → ${it.after} · refinish`));
      else r.notes.push(tag);
    }
  }
  // อุปกรณ์ที่แก้ใน BOM ของแผง / ซับ (ไม่มีรายการแยกใน items) → คูณจำนวนชุดของเจ้าของ
  const owners = (e) => {
    if (e.scope === "panel") return (plan.units || []).filter((u) => NC(u.unit) === NC(e.owner) && !need.cancelledAddr[addrKey(u.addr)]).length;
    return needQty("subassembly", e.owner);
  };
  const itemHw = new Set((m.items || []).filter((x) => x.kind === "hw").map((x) => NC(x.code)));
  // แผง / ซับที่ M นี้ทำเพิ่ม / ทำใหม่ → อุปกรณ์ของมันออกในใบเบิกจาก BOM อยู่แล้ว (lotMaterials) — ไม่นับ bomEdits ของเจ้าของนั้นซ้ำ
  const made = new Set([...by.values()].filter((r) => r.qty > 0 && (r.kind === "subassembly" || r.kind === "panel")).map((r) => NC(r.code)));
  // แผง / ซับที่ลด / ยกเลิก → อุปกรณ์ที่ติดมาด้วยกลายเป็น "คืนสโตร์"
  for (const r of by.values()) {
    if (!(r.cx && !(r.qty > 0) && r.cxQty > 0 && (r.kind === "subassembly" || r.kind === "panel"))) continue;
    for (const h of lotMaterials(plan, need, [{ kind: r.kind, code: r.code, qty: r.cxQty }], () => []).hw || []) {
      extraHw.push({ code: h.code, d: h.d || "", u: h.u || "pcs.", mm: !!h.mm, qty: -(Number(h.qty) || 0), rm: T(`${tag} ${r.kind === "panel" ? "แผง" : "ซับ"} ${r.code} ลด ${nfx(r.cxQty)} — คืนสโตร์`, `${tag} ${r.kind === "panel" ? "panel" : "sub"} ${r.code} −${nfx(r.cxQty)} — return`) });
    }
  }
  for (const e of m.bomEdits || []) {
    if (e.kind !== "hw" || itemHw.has(NC(e.code)) || made.has(NC(e.owner))) continue;
    const n = owners(e); if (!n) continue;
    const per = Number(e.qty) || 0, before = Number(e.before) || 0, own = `${e.scope === "panel" ? T("แผง", "panel") : T("ซับ", "sub")} ${e.owner} × ${n}`;
    if (e.type === "qty" && per !== before) hwAdd(e.code, (per - before) * n, per > before ? T(`${tag} ${own}: ${nfx(before)} → ${nfx(per)}/ชุด เบิกเพิ่ม`, `${tag} ${own}: ${nfx(before)} → ${nfx(per)}/set issue more`) : T(`${tag} ${own}: ${nfx(before)} → ${nfx(per)}/ชุด คืนสโตร์`, `${tag} ${own}: ${nfx(before)} → ${nfx(per)}/set return`));
    else if (e.type === "cancel") hwAdd(e.code, -before * n, T(`${tag} ${own}: ยกเลิก — คืนสโตร์`, `${tag} ${own}: cancelled — return`));
    else if (e.type === "replace") { hwAdd(e.code, -before * n, T(`${tag} ${own}: เปลี่ยนเป็น ${e.newCode} — คืนสโตร์`, `${tag} ${own}: replaced by ${e.newCode} — return`)); if (e.newCode) hwAdd(e.newCode, per * n, T(`${tag} ${own}: ใช้แทน ${e.code}`, `${tag} ${own}: instead of ${e.code}`)); }
    else if (e.type === "add") hwAdd(e.code, per * n, T(`${tag} ${own}: เพิ่มใหม่`, `${tag} ${own}: new`));
  }
  const rows = [];
  for (const r of by.values()) {
    const note = r.notes.join(" · ");
    if (r.qty > 0) rows.push({ id: `${r.kind}|${r.code}`, kind: r.kind, code: r.code, qty: r.qty, mnote: note, note: "" });
    if (r.cx && !(r.qty > 0)) rows.push({ id: `${r.kind}|${r.code}#cx`, kind: r.kind, code: r.code, qty: r.cxQty || 0, mnote: note, note: r.addrs ? `${ADDR_TAG} ${r.addrs.join(", ")}` : "", mod_cancelled_at: "mod" });
  }
  const ro = String(plan.ro || "").replace(/\s*\(.*\)$/, "");
  const lot = { no: `${ro} (${tag})`, date: m.date || String(m.at || "").slice(0, 10), by: m.by || "", rows, mod: tag };
  if (!noRev) {
    const keep = LANG; const cnt = {};
    for (let j = 0; j <= i; j++) {
      const x = j === i ? { lot, need, extraHw } : modLotOf(plan, ms[j].ver, { noRev: true }); if (!x) continue;
      const keys = buildLotModel({ plan, need: x.need, lot: x.lot, extraHw: x.extraHw, lang: keep }).all.map((a) => a.key);
      for (const k of new Set(keys)) cnt[k] = (cnt[k] || 0) + 1;
    }
    LANG = keep;
    lot.revOf = Object.fromEntries(Object.entries(cnt).map(([k, n]) => [k, revLetter(n)]));
  }
  return { lot, need, extraHw };
}

// ══ ★ 2026-12-10 ผู้ใช้: "ใบ Rev ล่าสุดที่แสดงทุกอย่าง — เบอร์ไหน Rev ไหน แก้แบบ แก้จำนวน ยกเลิก" ══
//   ทั้งใบ ณ ตอนนี้ (หลังทุก M): ทุกเบอร์ + จำนวนที่ต้องใช้ล่าสุด + REV ของแบบล่าสุด · หมายเหตุแดง = ประวัติ M ของเบอร์นั้น · ยกเลิก = แถวแดงขีดฆ่า
//   หัวใบ "P-005 (M-008)" (M ล่าสุด สีแดง) · REV ของแต่ละใบ = จำนวน M ที่แตะใบนั้น (ตัวเดียวกับใบเฉพาะ M ล่าสุด)
// ══ ★ 2026-12-10 ผู้ใช้ (ภาพใบปล่อยของล็อต P-005): "ใบปล่อยไม่ขึ้น M-005" ══
//   ล็อตปล่อยไปแล้ว แล้วใบหลักมี M มาแก้เบอร์ในล็อต → ใบปล่อยของล็อตต้องขึ้นตามหลักเดียวกับใบ Rev:
//   หัวใบ "P-005 (M-005)" (M แดง) · REV ของใบที่ M แตะ = A, B, C … · หมายเหตุแดง = M ไหนแก้อะไร
//   นับเฉพาะ M ที่บันทึก "หลังปล่อยล็อต" (M ก่อนหน้านั้นอยู่ในค่าที่ปล่อยไปแล้ว)
// lotModsAfter / touchesM / lotLastMod ย้ายไป releaseCore.js (2026-12-10 — ตาราง Release ใน App.jsx ใช้ด้วย) · re-export lotLastMod
export { lotLastMod };
// วันที่ออกใบ: ใบ M = วันที่ของ M · ใบล็อต = วันที่ที่แก้ไว้ (plan.lotDate[ล็อต]) หรือวันที่ปล่อยล็อต
export function issueDateOf(plan, lot) {
  if (!lot) return "";
  if (lot.mod) { const m = (plan.mods || []).find((x) => x && x.ver === lot.mod); return (m && m.date) || lot.date || ""; }
  if (lot.orig) return ((plan.lotDate || {})[lot.no]) || plan.date || lot.date || "";
  return ((plan.lotDate || {})[lot.no]) || lot.date || "";
}
// วันที่ที่แก้ในหน้าตัวอย่าง { "L:<ล็อต>" | "M:<M>": "yyyy-mm-dd" } → ใบหลักใหม่ (ล็อต = plan.lotDate · M = plan.mods[].date)
export function withIssueDates(plan, dates) {
  const e = Object.entries(dates || {}); if (!e.length) return plan;
  let next = { ...plan };
  for (const [k, v] of e) {
    if (k.startsWith("M:")) { const ver = k.slice(2); next.mods = (next.mods || []).map((m) => (m && m.ver === ver ? { ...m, date: v } : m)); }
    else if (k.startsWith("L:")) next.lotDate = { ...(next.lotDate || {}), [k.slice(2)]: v };
  }
  return next;
}
// "11/11/2026" · "11/11/26" · "2026-11-11" → "2026-11-11" (ไม่ใช่วันที่ = null)
export function parseIssueDate(t) {
  const v = String(t || "").trim(); let y, m, d, x;
  if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v))) [, y, m, d] = x;
  else if ((x = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(v))) { [, d, m, y] = x; if (y.length === 2) y = "20" + y; if (Number(y) > 2400) y = String(Number(y) - 543); }
  else return null;
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  if (dt.getFullYear() !== Number(y) || dt.getMonth() !== Number(m) - 1 || dt.getDate() !== Number(d)) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
// ★ 2026-12-11 ผู้ใช้: "ใบปล่อย ถ้าไม่มีการแก้ rev จะไม่มี (M)" — ใบที่ช่อง REV ว่าง หัวใบ = เลขล็อตเฉยๆ · มี REV = (M ล่าสุดที่แก้ใบนั้น)
function sheetRo(meta, sh) {
  const base = meta.mod && String(meta.ro).endsWith(` (${meta.mod})`) ? String(meta.ro).slice(0, -(meta.mod.length + 3)) : String(meta.ro);
  const m = sh.rev ? (sh.mod != null ? sh.mod : meta.mod || "") : "";
  return { base, mod: m, text: m ? `${base} (${m})` : base };
}
function applyLotMods(plan, lot, sheets, meta) {
  const after = lotModsAfter(plan, lot); if (!after.length) return;
  const codeOf = (id) => NC(String(id ?? "").split(/[@#]/)[0]);
  const setOf = (sh) => new Set(sh.rows.filter((r) => !r.kid && r.id != null).map((r) => codeOf(r.id)));
  const sets = new Map(sheets.map((sh) => [sh.key, setOf(sh)]));
  const PARENT = { MAT: "CUTTING", "MAT-BENDING": "BENDING", "MAT-STEEL": "STEEL" };
  for (const [k, par] of Object.entries(PARENT)) if (sets.has(k) && sets.has(par)) sets.set(k, new Set([...sets.get(k), ...sets.get(par)]));
  const lotSet = new Set((lot.rows || []).map((r) => NC(r.code))); for (const v of sets.values()) for (const c of v) lotSet.add(c);
  const own = new Set([...lotSet, ...[...markingCodesOf(plan)].map(NC)]);
  const mine = after.filter((m) => touchesM(m, lotSet, own)); if (!mine.length) return;
  const last = mine[mine.length - 1].ver;
  meta.ro = `${meta.ro} (${last})`; meta.mod = last;
  const hist = modHistoryOf({ ...plan, mods: mine.map((m) => ({ ...m, bomEdits: (m.bomEdits || []).filter((e) => own.has(NC(e.owner))) })) });
  for (const sh of sheets) {
    const tm = mine.filter((m) => touchesM(m, sets.get(sh.key) || new Set(), own)); const n = tm.length;
    if (n && !sh.rev) sh.rev = revLetter(n);
    sh.mod = n ? tm[n - 1].ver : "";   // ★ 2026-12-11 หัวใบ = M ล่าสุดที่แก้ใบนี้ (ใบไม่ถูกแก้ = ไม่มี M)
    const rmAt = sh.cols.findIndex((c) => isRm(c.en)); if (rmAt < 0) continue;
    for (const r of sh.rows) {
      if (r.kid || r.id == null || r.edited) continue;
      const h = hist.get(codeOf(r.id)); if (!h || !h.length) continue;
      const cur = r.vals[rmAt] == null ? "" : String(r.vals[rmAt]);
      r.vals[rmAt] = [cur, h.join(" · ")].filter(Boolean).join(" · "); r.chg = true;
    }
  }
}

export function modHistoryOf(plan) {
  const h = new Map(); const add = (code, txt) => { const k = NC(code); if (!k) return; if (!h.has(k)) h.set(k, []); h.get(k).push(txt); };
  const nfx = (v) => (Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 100) / 100) : String(v ?? "—"));
  for (const m of plan.mods || []) {
    const v = m.ver;
    const dwg = new Map(); for (const f of m.files || []) for (const d of f.dwg || []) if (d.code && d.rev) dwg.set(NC(d.code), d.rev);
    const seen = new Set();
    for (const it of m.items || []) {
      const b = it.before, a = it.after; seen.add(NC(it.code));
      const rv = dwg.get(NC(it.code)); const rvT = rv ? ` Rev ${rv}` : "";
      if (it.type === "qty") add(it.code, T(`${v} แก้จำนวน ${nfx(b)} → ${nfx(a)}`, `${v} qty ${nfx(b)} → ${nfx(a)}`));
      else if (it.type === "add") add(it.code, T(`${v} เพิ่มใหม่ ${nfx(a)}`, `${v} new ${nfx(a)}`));
      else if (it.type === "cancel") add(it.code, T(`${v} ยกเลิก`, `${v} cancelled`));
      else if (it.type === "addr") add(it.unit || it.code, T(`${v} ยกเลิกที่อยู่ ${it.addr || it.code}`, `${v} address ${it.addr || it.code} cancelled`));
      else if (it.type === "len") add(it.code, T(`${v} แก้แบบ${rvT} ยาว ${nfx(b)} → ${nfx(a)}`, `${v} drawing${rvT} length ${nfx(b)} → ${nfx(a)}`));
      else if (it.type === "mat") add(it.code, T(`${v} แก้แบบ${rvT} วัสดุ ${b || "—"} → ${a}${it.fin ? ` สี ${it.finFrom || "—"} → ${it.fin}` : ""}`, `${v} drawing${rvT} material ${b || "—"} → ${a}${it.fin ? ` finish ${it.finFrom || "—"} → ${it.fin}` : ""}`));
      else if (it.type === "fin") add(it.code, T(`${v} สี ${b || "—"} → ${a}`, `${v} finish ${b || "—"} → ${a}`));
    }
    for (const [k, rv] of dwg) if (!seen.has(k)) add(k, T(`${v} แบบ Rev ${rv}`, `${v} drawing Rev ${rv}`));
    const addedNow = new Set((m.items || []).filter((x) => x.type === "add").map((x) => NC(x.code)));
    for (const e of m.bomEdits || []) {
      // ซับ / แผงที่เพิ่มใหม่ใน M นี้ = BOM ของมันทั้งชุด (ไม่ต้องเขียนทุกแถว) · เบอร์ที่มีแถว M ของตัวเองแล้วไม่เขียนซ้ำ
      if (addedNow.has(NC(e.owner)) || (seen.has(NC(e.code)) && e.type !== "replace")) continue;
      const own = `${e.scope === "panel" ? T("แผง", "panel") : T("ซับ", "sub")} ${e.owner}`;
      if (e.type === "qty") add(e.code, T(`${v} ${own}: ${nfx(e.before)} → ${nfx(e.qty)}/ชุด`, `${v} ${own}: ${nfx(e.before)} → ${nfx(e.qty)}/set`));
      else if (e.type === "cancel") add(e.code, T(`${v} ${own}: ยกเลิก`, `${v} ${own}: cancelled`));
      else if (e.type === "replace") { add(e.code, T(`${v} ${own}: เปลี่ยนเป็น ${e.newCode}`, `${v} ${own}: replaced by ${e.newCode}`)); if (e.newCode) add(e.newCode, T(`${v} ${own}: ใช้แทน ${e.code}`, `${v} ${own}: instead of ${e.code}`)); }
      else if (e.type === "add") add(e.code, T(`${v} ${own}: เพิ่มใหม่`, `${v} ${own}: new`));
    }
  }
  for (const [k, list] of h) h.set(k, [...new Set(list)]);
  return h;
}
// ★ 2026-12-11 ผู้ใช้: "ใบปล่อยงาน Modify จะมีเฉพาะใบที่แก้ — คนงานเอาใบเก่าออก เอาใบใหม่ที่ rev แทนที่" (ใบจริง P-002 / P-005)
//   → ใบปล่อย M-xxx = เฉพาะชนิดใบที่ M นั้นแตะ (ตัด / ซับ / อุปกรณ์ …) แต่ละใบ "ทั้งใบ" ตามสถานะหลัง M นั้น
//     (จำนวนเดิมขีดฆ่า · หมายเหตุแดงว่าแก้ใน M ไหน) · REV ต่อชนิดใบ = ครั้งที่ใบนั้นถูกออกใหม่ · ใบเบิกวัสดุ = เฉพาะของที่ M ทำเพิ่ม
export function modFullOf(plan, ver) {
  const ms = plan.mods || []; const i = ms.findIndex((x) => x.ver === ver); if (i < 0) return null;
  const x = modLotOf(plan, ver); if (!x) return null;
  const keep = LANG;
  const keys = [...new Set(buildLotModel({ plan, need: x.need, lot: x.lot, extraHw: x.extraHw, lang: keep }).all.map((a) => a.key))];
  LANG = keep;
  const upto = ms.slice(0, i + 1);
  // BOM ลูก ณ M นี้ = ย้อนการแก้ทั้งหมด แล้วแก้ซ้ำเฉพาะ M ถึงตัวนี้ (ไม่งั้น MAL119 ที่ M-008 เพิ่มในซับ โผล่ในใบ M-006)
  let bomI = plan.bom; try { bomI = bomBefore(plan.bom || {}); for (const m of upto) if ((m.bomEdits || []).length) bomI = applyBomEdits(bomI, m.bomEdits, m.ver); } catch { bomI = plan.bom; }
  let pi; try { pi = { ...replayMods({ ...plan, bom: bomI }, upto), bom: bomI, bomEdits: upto.flatMap((m) => m.bomEdits || []), mods: upto }; } catch { pi = plan; }
  const full = latestLotOf(pi); if (!full) return null;
  const ro = String(plan.ro || "").replace(/\s*\(.*\)$/, "");
  const lot = { ...full.lot, latest: false, no: `${ro} (${ver})`, date: ms[i].date || full.lot.date, by: ms[i].by || full.lot.by, mod: ver, revOf: x.lot.revOf || {}, onlyKeys: keys, matRows: x.lot.rows };
  return { plan: pi, need: full.need, lot, hwOverride: full.hwOverride };   // hwOverride = อุปกรณ์ทั้งใบหลัง M (ไม่บวก extraHw ซ้ำ)
}
// ★ 2026-12-10 ผู้ใช้: "ทำปุ่มพิมพ์ใบ M-000 ด้วย" — ใบปล่อยทั้งใบตอนปล่อยครั้งแรก (ก่อนทุก M · ย้อนการแก้ BOM ลูก · สี / ความยาว / วัสดุจาก M ไม่นับ)
//   คืน plan ของสถานะต้นฉบับด้วย (mods ว่าง) → หัวใบ / REV / หมายเหตุไม่มี M · ใช้แสดง / พิมพ์อย่างเดียว ไม่บันทึกกลับ
export function origLotOf(plan) {
  if (!(plan.mods || []).length) return null;
  const bp = { ...replayMods(plan, []), bom: bomBefore(plan.bom || {}), bomEdits: [], mods: [] };
  const need = needOf(bp);
  const rows = [];
  const mk = markingCodesOf(bp); const units = new Map();
  for (const u of bp.units || []) { if (mk.has(NC(u.unit))) continue; (units.get(u.unit) || units.set(u.unit, []).get(u.unit)).push(String(u.addr || "").toUpperCase()); }
  for (const [unit, addrs] of units) rows.push({ kind: "panel", code: unit, qty: addrs.length, note: `${ADDR_TAG} ${addrs.join(", ")}` });
  for (const [list, kind] of [[need.subs, "subassembly"], [need.parts, "part"]]) for (const x of list || []) {
    const q = Number(x.qty) || 0; if (x.cancelled || !(q > 0)) continue;
    rows.push({ kind, code: x.code, qty: q, note: "" });
  }
  const hw = (need.hw || []).filter((x) => !x.cancelled && Number(x.qty) > 0).map((x) => ({ code: x.code, d: x.d || "", qty: Number(x.qty) || 0, u: x.u || "pcs.", mm: !!x.mm }));
  const ro = String(plan.ro || "").replace(/\s*\(.*\)$/, "");
  return { plan: bp, need, lot: { no: ro, date: plan.date || "", by: plan.by || "", rows, orig: true }, hwOverride: hw };
}
export function latestLotOf(plan) {
  const ms = plan.mods || []; if (!ms.length) return null;
  const need = needOf(plan); const hist = modHistoryOf(plan);
  // ยอดตอนปล่อยครั้งแรก (ก่อนทุก M · ย้อนการแก้ BOM ลูกด้วย) → จำนวนเดิมขีดฆ่า + ป้าย ลด / เพิ่ม / SITE
  const base = needOf({ ...replayMods(plan, []), bom: bomBefore(plan.bom || {}), bomEdits: [] });
  const baseQ = new Map(); for (const k of ["parts", "subs", "hw"]) for (const x of base[k] || []) baseQ.set(NC(x.code), Number(x.qty) || 0);
  const lastVer = new Map(); for (const m of ms) { for (const it of m.items || []) lastVer.set(NC(it.code), m.ver); for (const e of m.bomEdits || []) { lastVer.set(NC(e.code), m.ver); if (e.newCode) lastVer.set(NC(e.newCode), m.ver); } }
  // ★ 2026-12-10 ทดสอบจริง M-005..M-008: 250SD ทั้งใบ 56 → 68 ขึ้นป้าย "M-008 เพิ่ม" แต่ M-008 ลด (8 → 4/ชุด) — ที่เพิ่มมาจาก M-006
  //   → ป้ายใช้ M ล่าสุดที่ "ทิศเดียวกับยอดสุทธิ" (เพิ่ม / ลด / เพิ่มใหม่ / ยกเลิก) จากประวัติของเบอร์นั้น · หาไม่เจอ = M ล่าสุดที่แตะเบอร์นั้น (เหมือนเดิม)
  const dirOf = (h) => { const t = String(h); if (/ยาว|length|วัสดุ|material|สี |finish/i.test(t)) return 0; const m = t.match(/(-?\d+(?:\.\d+)?)\s*→\s*(-?\d+(?:\.\d+)?)/); if (m) return Math.sign(Number(m[2]) - Number(m[1])); if (/เพิ่มใหม่|\bnew\b/i.test(t)) return 1; if (/ยกเลิก|cancel/i.test(t)) return -1; return 0; };
  const verFor = (k, dir) => { let v = ""; for (const h of hist.get(k) || []) { const mv = (String(h).match(/^(M-\d+)/) || [])[1]; if (mv && dirOf(h) === dir) v = mv; } return v; };
  const qchg = (code, now, { site = false, cx = false } = {}) => {
    const k = NC(code); const had = baseQ.has(k); const o = had ? baseQ.get(k) : 0;
    const dir = cx ? -1 : had && o !== now ? Math.sign(now - o) : !had && now > 0 ? 1 : 0;
    const v = (dir && verFor(k, dir)) || lastVer.get(k) || ""; const vv = v ? `${v} ` : "";
    if (cx) return { qOld: o || undefined, tag: { t: `${vv}${T("ยกเลิก", "cancelled")}`, tone: "red" } };
    if (had && o !== now) return { qOld: o, tag: { t: `${vv}${now > o ? T("เพิ่ม", "more") : T("ลด", "less")}`, tone: now > o ? "green" : "red" } };
    if (!had && now > 0) return { tag: { t: `${vv}${T("เพิ่มใหม่", "new")}`, tone: "green" } };
    return site ? { tag: { t: "SITE", tone: "site" } } : {};
  };
  const note = (code) => (hist.get(NC(code)) || []).join(" · ");
  const rows = [];
  // แผง: ที่อยู่ที่ใช้อยู่ (แถวละแบบ) + ที่อยู่ที่ยกเลิก (แถวแดง) · แบบ marking ไม่ต้องปล่อย = ไม่ใส่
  const mk = markingCodesOf(plan); const units = new Map();
  for (const u of plan.units || []) { if (mk.has(NC(u.unit))) continue; const g = units.get(u.unit) || units.set(u.unit, { on: [], cx: [] }).get(u.unit); (need.cancelledAddr[addrKey(u.addr)] ? g.cx : g.on).push(String(u.addr || "").toUpperCase()); }
  for (const [unit, g] of units) {
    if (g.on.length) rows.push({ kind: "panel", code: unit, qty: g.on.length, note: `${ADDR_TAG} ${g.on.join(", ")}`, mnote: note(unit) });
    if (g.cx.length) rows.push({ kind: "panel", code: unit, qty: g.cx.length, note: `${ADDR_TAG} ${g.cx.join(", ")}`, mnote: note(unit) || T("ยกเลิก", "cancelled"), mod_cancelled_at: "mod" });
  }
  const cxQty = (code) => { let q = 0; for (const m of ms) for (const it of m.items || []) if (NC(it.code) === NC(code) && it.type === "cancel") q = Number(it.before) || q; return q; };
  for (const [list, kind] of [[need.subs, "subassembly"], [need.parts, "part"]]) for (const x of list || []) {
    const q = Number(x.qty) || 0; const cx = !!x.cancelled || (x.ghost && !(q > 0));
    if (!cx && !(q > 0)) continue;
    const site = x.cat === "SITE ITEM" || Number(x.siteQty) > 0;
    rows.push({ kind, code: x.code, qty: cx ? (cxQty(x.code) || q) : q, rev: planDwgRev(plan, x.code), mnote: note(x.code), note: "", ...qchg(x.code, q, { site, cx }), ...(cx ? { mod_cancelled_at: "mod" } : {}) });
  }
  // อุปกรณ์: ยอดทั้งใบล่าสุด + ตัวที่ M ยกเลิก / ถูกแทน (แถวแดง)
  const hw = (need.hw || []).filter((x) => !x.cancelled && Number(x.qty) > 0).map((x) => ({ code: x.code, d: x.d || "", qty: Number(x.qty) || 0, u: x.u || "pcs.", mm: !!x.mm, rm: note(x.code), chg: hist.has(NC(x.code)), ...qchg(x.code, Number(x.qty) || 0, { site: isStar(x.code) }) }));
  const live = new Set(hw.map((x) => NC(x.code)));
  for (const m of ms) for (const e of m.bomEdits || []) if (e.kind === "hw" && (e.type === "cancel" || e.type === "replace") && !live.has(NC(e.code))) {
    live.add(NC(e.code)); const b = (plan.bom?.parts || {})[findKey(plan.bom?.parts || {}, e.code)] || {};
    hw.push({ code: e.code, d: b.d || "", qty: 0, u: b.u || "pcs.", rm: note(e.code), ret: true, ...qchg(e.code, 0, { cx: true }) });
  }
  hw.sort((a, b) => ncmp(a.code, b.code));
  // ★ 2026-12-10 หมายเหตุซ้ำกับป้าย ("M-008 เพิ่มใหม่ · F51 · M-008 เพิ่มใหม่ 2") → ตัดประวัติที่ซ้ำป้าย (เหลือตัวเลขอย่างเดียว) ออก
  const dedupe = (txt, tg) => (!tg || !txt ? txt : String(txt).split(" · ").filter((h) => !(h.startsWith(tg.t) && /^[\s\d.,]*$/.test(h.slice(tg.t.length)))).join(" · "));
  for (const r of rows) if (r.tag) r.mnote = dedupe(r.mnote, r.tag);
  for (const h of hw) if (h.tag) h.rm = dedupe(h.rm, h.tag);
  const last = ms[ms.length - 1].ver;
  const x = modLotOf(plan, last); const revOf = (x && x.lot.revOf) || {};
  const ro = String(plan.ro || "").replace(/\s*\(.*\)$/, "");
  return { lot: { no: `${ro} (${last})`, date: ms[ms.length - 1].date || "", by: ms[ms.length - 1].by || "", rows, mod: last, latest: true, revOf }, need, hwOverride: hw };
}

// ข้อมูลใบปล่อยของล็อต (ใช้ร่วมกันทั้ง Excel และหน้าตัวอย่าง PDF) — 1 รายการ = 1 ชีต
// only = [key ของใบ] ที่จะเอา (ไม่ส่ง = ทุกใบ) · key = sheet.k (CUTTING / BENDING / … / panel / MAT / GLASS / FIXING / OTHER)
// ★ 2026-12-10 ผู้ใช้ (ใบล็อต P-005 มี MAL119 / MAL132 ที่ปล่อยทีหลังตาม M): "ทำไมปล่อยมาเต็ม"
//   ใบจริง: ของที่ปล่อยเพิ่มตาม Modify ใช้เลขล็อตเดิมแต่ออกเป็นใบ P-005 (M-00x) ของมันเอง (ปุ่ม "ใบปล่อย M-00x")
//   → ใบของล็อต = ของที่ปล่อยครั้งแรก + ที่เพิ่มเข้าล็อตทีหลังโดยไม่มี M คั่น (ยังรวมใบเดียวเหมือนเดิม)
//   แถวที่ปล่อยหลังมี M (M ลงวันที่ระหว่างปล่อยครั้งแรกกับวันที่ปล่อยแถวนั้น) ไม่อยู่ในใบนี้
//   เทียบเป็น "วัน": M ใช้วันที่ในใบ M (m.date — ไม่ใช่เวลาที่กรอก m.at) · แถวใช้วันที่ปล่อย
const dayOf = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export function lotFirstBatch(plan, lot) {
  if (!lot || lot.all || lot.latest || lot.orig || lot.mod || !(plan?.mods || []).length) return lot;   // lot.all = ดูรวมทุกครั้งที่ปล่อย
  const dOf = (r) => (r.at ? dayOf(r.at) : "");
  const days = (lot.rows || []).map(dOf).filter(Boolean).sort(); if (!days.length) return lot;
  const d0 = days[0];
  const md = (plan.mods || []).map((m) => String(m.date || "").slice(0, 10) || (m.at ? dayOf(m.at) : "")).filter((d) => d && d > d0);
  if (!md.length) return lot;
  const rows = lot.rows.filter((r) => { const d = dOf(r); return !d || d === d0 || !md.some((m) => m <= d); });
  return rows.length === lot.rows.length ? lot : { ...lot, rows, laterRows: lot.rows.length - rows.length };
}
export function buildLotModel({ plan, need, lot, userName, printDate, only = null, lang = "th", projectName = "", coverSeq = null, extraHw = null, hwOverride = null }) {
  LANG = lang === "en" ? "en" : "th";
  lot = lotFirstBatch(plan, lot);
  const by = new Map();
  for (const r of lot.rows) for (const k of lotRowSheets(r, need)) (by.get(k) || by.set(k, []).get(k)).push(r);
  const known = SHEETS.filter((s) => by.has(s.k));
  const unknown = [...by.keys()].filter((k) => !SHEETS.some((s) => s.k === k));   // ใบที่ไม่รู้จัก → รวมชีต "อื่นๆ"
  const list = [
    ...known.map((s) => ({ sheet: s, rows: by.get(s.k) })),
    ...(unknown.length ? [{ sheet: { k: "OTHER", kind: "part", label: "OTHER", tab: T("อื่นๆ", "OTHER"), th: T("ใบงานอื่น", "Other sheets") }, rows: unknown.flatMap((k) => by.get(k)) }] : []),
  ];
  // ใบเบิกวัสดุของล็อตนี้
  // ★ 2026-11-24 ผู้ใช้: "mat ต้องมาต่อแต่ละงานเลย ไม่ว่าจะเป็น MACHINING PART หรือ Bending"
  //   → ใบวัตถุดิบของแต่ละใบงานอยู่ "ถัดจากใบงานนั้นทันที": MACHINING PART → วัตถุดิบงานตัด · BENDING → วัตถุดิบงานพับ · STEEL → วัตถุดิบงานเหล็ก
  //   (เดิม: วัตถุดิบงานตัดไปอยู่ท้ายสุดหลังทุกใบ · งานพับ / เหล็กไม่มีใบวัตถุดิบ มีแต่ในใบปะหน้า) · GLASS / ACCESSORIES เป็นของงานประกอบ จึงอยู่ท้ายเหมือนเดิม
  // ★ 2026-12-11 ใบ M แทนใบเดิม: ใบงานทั้งใบ แต่ใบเบิกวัสดุ = เฉพาะของที่ M นั้นทำเพิ่ม (lot.matRows) — ตามใบจริง P-002 (M-001) เบิกแค่วัสดุของ MAL531
  const mRows = lot.matRows || lot.rows;
  const byM = new Map(); if (lot.matRows) for (const r of mRows) for (const k of lotRowSheets(r, need)) (byM.get(k) || byM.set(k, []).get(k)).push(r);
  const jobRows = (job) => (lot.matRows ? byM.get(job) : by.get(job));
  const lm = lotMaterials(plan, need, mRows, (r) => lotRowSheets(r, need), lot.no);
  if (hwOverride) lm.hw = hwOverride.map((x) => ({ ...x }));
  else if (lot.mod) lm.hw = lm.hw.map((x) => ({ ...x, rm: x.rm || T(`${lot.mod} มากับแผง / ซับในใบนี้`, `${lot.mod} comes with panels / subs on this sheet`) }));
  if (extraHw && extraHw.length) lm.hw = mergeHw(lm.hw, extraHw);
  const after = (k, entry) => { const at = list.findIndex((x) => x.sheet.k === k); if (at >= 0) list.splice(at + 1, 0, entry); else list.push(entry); };
  if (lm.mat.length) after("CUTTING", { sheet: { k: "MAT", kind: "mat", tab: T("วัตถุดิบงานตัด", "CUTTING MATERIAL") }, mat: true });
  for (const [job, key, tab] of [["BENDING", "MAT-BENDING", T("วัตถุดิบงานพับ", "BENDING MATERIAL")], ["STEEL", "MAT-STEEL", T("วัตถุดิบงานเหล็ก", "STEEL MATERIAL")]]) {
    const groups = jobRows(job) ? jobMatGroups(jobRows(job), need) : [];
    if (groups.length) after(job, { sheet: { k: key, kind: "mat", tab, groups }, mat: true });
  }
  if (lm.glass.length) list.push({ sheet: { k: "GLASS", kind: "mat", tab: "GLASS" }, mat: true });
  if (lm.hw.length) list.push({ sheet: { k: "FIXING", kind: "mat", tab: "ACCESSORIES" }, mat: true });
  // ★ 2026-11-24 ผู้ใช้: "วันที่ต้องตรงกัน" — ใบปะหน้าใช้วันที่ปล่อยล็อต แต่หัวใบงานเคยใช้วันที่พิมพ์ (เปิดดูวันไหนก็เป็นวันนั้น) → สองใบคนละวัน
  //   ตอนนี้หัวใบงานใช้ "วันที่ปล่อยล็อต" เหมือนใบปะหน้า (ไม่มีวันที่ของล็อต = วันที่พิมพ์) · ป้ายเปลี่ยนจาก Print date เป็น Date
  // ★ 2026-12-11 ผู้ใช้: "ให้แก้วันที่ในใบปล่อยได้ แล้วก็ให้ลิงก์ในแอปด้วย" → ใบล็อต: plan.lotDate[ล็อต] · ใบ M: วันที่ของ M (plan.mods[].date)
  const dOv = issueDateOf(plan, lot);
  const meta = { ro: lot.no, mod: lot.mod || "", dateKey: lot.mod ? `M:${lot.mod}` : `L:${lot.no}`, dateEd: !lot.latest, project: plan.projectCode || "", by: lot.by || plan.by || userName || "", date: fmtDate(ymdDate(dOv) || printDate || new Date()), lang: LANG, laterRows: lot.laterRows || 0 };
  const used = new Set();
  let sheets = list.map(({ sheet, rows, mat }) => {
    const sh0 = SHEETS.find((x) => x.k === sheet.k); const tabName = LANG === "en" && sh0 ? sh0.en || sheet.tab : sheet.tab;
    let name = String(tabName).replace(/[\\/?*[\]:']/g, " ").slice(0, 31); if (used.has(name)) name = name.slice(0, 27) + " (2)"; used.add(name);
    const { cols: cols0, groups } = columnsFor(sheet);
    const [t1, t2] = titleOf(sheet.k) || [`${sheet.label || sheet.k}`, sheet.th || ""];
    const { out, total, totalAt, total2 = null } = mat ? matRows(sheet, lm, (plan.lotIssue || {})[lot.no] || {}) : rowsFor(sheet, rows, { plan, need });
    // ★ 2026-11-04 แก้ใบปล่อยในหน้าล็อต: plan.sheetEdit[ล็อต][ใบ][rowId][คอลัมน์] = ข้อความ · แก้ได้เฉพาะ REMARK / สั่งตัดเพิ่ม / REV. / ADDRESS (ไม่แตะจำนวน/เบอร์ที่ผูก QR)
    const edits = ((plan.sheetEdit || {})[lot.no] || {})[sheet.k] || {};
    cols0.forEach((c, i) => { if (isRm(c.en) || c.th === "สั่งตัดเพิ่ม" || c.en === "REV." || c.en === "ADDRESS") { cols0[i] = { ...c, edit: true }; } });
    // ช่องที่ผู้ใช้พิมพ์ทับหรือลบเอง (มี key ใน sheetEdit แม้เป็น "") ไม่ถูกทับด้วยหมายเหตุจากหน้า Mat · เทส: test_73_cut_remark
    const rmAt0 = cols0.findIndex((c) => isRm(c.en));
    if (sheet.k === "CUTTING" && rmAt0 >= 0) {
      const auto = cutRemarks(lm, (plan.lotIssue || {})[lot.no]);
      if (auto.size) for (const r of out) { const t = r.kid || r.id == null ? "" : auto.get(NC(r.id)); if (t && (edits[r.id] || {})[rmAt0] === undefined) r.vals[rmAt0] = [r.vals[rmAt0], t].filter(Boolean).join(" · "); }
    }
    for (const r of out) { const e = r.id != null ? edits[r.id] : null; if (e) for (const [ci, v] of Object.entries(e)) if (cols0[ci] && cols0[ci].edit && !r.kid) { r.vals[ci] = v; r.edited = true; } }
    const cols = LANG === "en" ? cols0.map((c) => ({ ...c, en: c.th === "สั่งตัดเพิ่ม" ? "EXTRA CUT" : c.en, th: "" })) : cols0;   // EN = ไม่มีแถวหัวภาษาไทย
    // ★ 2026-12-11 ผู้ใช้: "ปล่อยงานแบบ M จะไม่มีใบปะใหม่ มีแค่งานเอาไปแทน" → ใบของ M (lot.mod) ไม่มีใบปะหน้า
    const cover = !mat && !lot.mod && COVER_FORMS[sheet.k] ? coverOf(sheet.k, { plan, need, lot, lm, rows, nRows: out.length, meta, projectName, coverSeq }) : null;
    return { cover, rev: (lot.revOf || {})[sheet.k] || "", key: sheet.k, kind: sheet.kind, name, tab: String(tabName || name), cols, groups, two: cols.some((c) => c.th), t1, t2, line2: sheet.kind === "mat" ? "(ISSUE MATERIAL)" : sheet.kind === "sub" ? "" : "(CONFIRMATION)", rows: out, total, totalAt, total2, note: mat ? T(`${lot.latest ? `ใบเบิกวัสดุทั้งใบ Rev ล่าสุด (หลัง ${lot.mod}) — ยอดทั้งใบ ไม่ใช่ของล็อตเดียว · หมายเหตุแดง = แก้ใน M ไหน · แถวแดงขีดฆ่า = ยกเลิกแล้ว` : lot.mod ? `ใบเบิกวัสดุตาม ${lot.mod} — เฉพาะของที่ ${lot.mod} ทำเพิ่ม / ทำใหม่ · แถวแดงขีดฆ่า = ไม่ต้องใช้แล้ว (คืนสโตร์)` : `ใบเบิกวัสดุของล็อต ${lot.no} — คิดเฉพาะของที่ปล่อยในล็อตนี้`}${sheet.k === "MAT" ? " · REQUIRED QTY = ความยาวที่ต้องใช้คิดเป็นเส้น (ทศนิยม) · ACTUAL ISSUE = จำนวนเส้นที่เบิก (จัดชิ้นลงเส้น · เส้นใหม่ทุกล็อต · หรือยอดที่กรอก) · OFFCUT = เศษที่เหลือ ≥ 500 มม. (เก็บใช้ต่อได้)" : sheet.groups ? " · PARTS / PCS = จำนวนเบอร์ / จำนวนชิ้นที่ใช้วัตถุดิบนี้ · ACTUAL ISSUE = จำนวนที่เบิกจริง (สโตร์กรอก)" : ""}`, `${lot.latest ? `Whole-release material at the latest Rev (after ${lot.mod}) — whole release, not one lot · red remark = changed in which M · red struck row = cancelled` : lot.mod ? `Material issue for ${lot.mod} — only what ${lot.mod} adds / remakes · red struck rows = no longer needed (return to store)` : `Material issue for lot ${lot.no} — this lot only`}${sheet.k === "MAT" ? " · REQUIRED QTY = length needed in bars (decimal) · ACTUAL ISSUE = bars to issue (pieces packed onto bars · new bars per lot · or the entered figure) · OFFCUT = leftover ≥ 500 mm (keep for reuse)" : sheet.groups ? " · PARTS / PCS = part codes / pieces using this material · ACTUAL ISSUE = quantity actually issued (filled in by the store)" : ""}`) : "" };
  });
  if (!lot.mod && !lot.latest) applyLotMods(plan, lot, sheets, meta);   // ★ ล็อตที่มี M ของใบหลักมาแก้หลังปล่อย
  // ★ 2026-12-11 lot.onlyKeys = ออกเฉพาะชนิดใบที่ M แตะ (ใบที่ไม่แก้ไม่ต้องออกใหม่)
  if (lot.onlyKeys) sheets = sheets.filter((sh) => lot.onlyKeys.includes(sh.key));
  const pick = only && only.length ? sheets.filter((sh) => only.includes(sh.key)) : sheets;
  return { meta, sheets: pick, all: sheets.map((sh) => ({ key: sh.key, name: sh.tab || sh.name, kind: sh.kind, t1: sh.t1, rows: sh.rows.filter((r) => !r.kid).length })), file: `${T("ใบปล่อย", "Release sheet")} ${plan.projectCode ? plan.projectCode + " " : ""}${lot.no}`.replace(/[\\/:*?"<>|]/g, "-") };
}

// ใบปะหน้าใน Excel — ชีตแยก "ปะหน้า …" วางก่อนชีตใบงาน · ขนาดคอลัมน์/แถวตามฟอร์มเดิม
function addCoverSheet(wb, sh, logoId, usedNames) {
  const c = sh.cover;
  let nm = `ปะหน้า ${sh.name}`.slice(0, 31); while (usedNames.has(nm)) nm = nm.slice(0, 28) + "_2"; usedNames.add(nm);
  const ws = wb.addWorksheet(nm, { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 1, margins: { left: 0.5, right: 0.4, top: 0.5, bottom: 0.4, header: 0.2, footer: 0.2 } }, views: [{ showGridLines: false }] });
  [12.7, 24.9, 13.1, 16.7, 25.3].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const F = (o = {}) => ({ name: "Tahoma", size: 11, ...o });
  const set = (addr, v, font = {}, al = {}) => { const x = ws.getCell(addr); x.value = v === "" ? null : v; x.font = F(font); x.alignment = { vertical: "middle", ...al }; return x; };
  const thin = { style: "thin", color: BLACK }; const box = { top: thin, left: thin, bottom: thin, right: thin };
  const under = (addr) => { ws.getCell(addr).border = { bottom: thin }; };
  for (let r = 2; r <= 19; r++) ws.getRow(r).height = [5, 6, 9, 11].includes(r) ? 23 : 19;
  if (logoId != null) ws.addImage(logoId, { tl: { col: 0.1, row: 0.4 }, ext: { width: 168, height: 74 } });
  set("C2", "Artclad (Thailand ) Co., Ltd.", { bold: true, size: 13 }); set("C3", "บริษัท อาร์ทแคลด ( ประเทศไทย ) จำกัด", { bold: true, size: 12 });
  set("A5", c.th, { bold: true, size: 12 }); set("A6", c.en, { bold: true, size: 12, underline: true });
  set("A7", "Instruction No.", { size: 10 }); set("A8", "ใบสั่งงาน เลขที่", { size: 9.5 });
  ws.mergeCells("B7:B8"); set("B7", c.no, { bold: true, size: 13 }, { horizontal: "center" });
  set("C7", { richText: [{ text: "Project Name / No. ", font: F({ size: 10 }) }, { text: c.project, font: F({ bold: true, size: 12 }) }] });
  set("C8", { richText: [{ text: "โครงการเลขที่ ", font: F({ size: 9.5 }) }, { text: c.name, font: F({ bold: true, size: 12 }) }] });
  set("E7", `Page   1   of   ${c.of}`, { bold: true }, { horizontal: "center" }); set("E8", `หน้า   1   /   ${c.of}`, { bold: true }, { horizontal: "center" });
  for (const a of ["A7", "A8", "B7", "B8", "E7", "E8"]) ws.getCell(a).border = box;
  ws.getCell("C7").border = { top: thin, left: thin }; ws.getCell("D7").border = { top: thin, right: thin }; ws.getCell("C8").border = { bottom: thin, left: thin }; ws.getCell("D8").border = { bottom: thin, right: thin };
  set("A9", "To :", {}, { horizontal: "right" }); set("B9", c.toEn); under("B9"); set("A10", "ถึง ", { size: 10 }, { horizontal: "right" }); set("B10", c.toTh, { size: 10 }); under("B10");
  set("A11", "Issued by :"); set("B11", c.issued); under("B11"); under("C11"); set("A12", "ออกใบสั่งงาน โดย ", { size: 10 });
  set("D11", "Date :", {}, { horizontal: "right" }); set("E11", c.date, { bold: true, size: 12 }, { horizontal: "center" }); under("E11");
  set("A13", "Approved by :"); set("B13", c.approved); under("B13"); under("C13"); set("A14", "อนุมัติโดย ", { size: 10 });
  set("D13", "Rel No. :", {}, { horizontal: "right" }); set("E13", c.rel, { bold: true, size: 12 }, { horizontal: "center" }); under("E13");
  set("E14", c.remark, { bold: true, size: 12 }, { horizontal: "center" });
  set("A15", "INSTRUCTION  DETAILS", { bold: true, size: 12, underline: true });
  const head = [["Item", "", "", ""], ["Inventory Code", "", "", "รหัสอลูมิเนียม"], ["Stock ", "Length", "จำนวน", "เส้นยาว"], ["Total", "Req'd", "จำนวนที่", "ต้องการ"], ["หมายเหตุ", "", "", ""]];
  head.forEach((h, ci) => h.forEach((t, ri) => { const x = ws.getCell(16 + ri, ci + 1); x.value = t || null; x.font = F({ size: ri >= 2 || ci === 4 ? 9.5 : 11 }); x.alignment = { horizontal: "center", vertical: "middle" }; x.border = { left: thin, right: thin, top: ri === 0 ? thin : undefined, bottom: ri === 3 ? thin : undefined }; }));
  for (let i = 0; i < COVER_ROWS; i++) {
    const r = 20 + i, it = c.items[i] || {}; ws.getRow(r).height = 19;
    const vals = [i + 1, it.inv || "", it.stock ? Number(it.stock) || it.stock : "", it.req != null && it.req !== "" ? it.req : "", it.rm || ""];
    vals.forEach((v, ci) => { const x = ws.getCell(r, ci + 1); x.value = v === "" ? null : v; x.border = box; x.font = F({ size: ci === 4 ? 9.5 : 11, bold: ci === 1 && !!v });
      x.alignment = { vertical: "middle", horizontal: ci === 0 ? "center" : typeof v === "number" ? "right" : "left", indent: ci === 1 || ci === 4 ? 1 : 0, wrapText: ci === 4 };
      if (typeof v === "number" && ci > 1) x.numFmt = "#,##0"; });
  }
  set("E37", c.form, { bold: true, size: 10 }, { horizontal: "right" });
  ws.pageSetup.printArea = "A1:E37";
}

export function buildLotWorkbook(ExcelJS, args) {
  const { logo } = args;
  const model = buildLotModel(args); const { meta } = model; LANG = meta.lang || "th"; const lot = { no: meta.ro }; const plan = { projectCode: meta.project };
  const wb = new ExcelJS.Workbook(); wb.creator = "Artclad Production"; wb.created = new Date();
  const logoId = logo ? wb.addImage({ buffer: logo, extension: "png" }) : null;
  const releaser = meta.by; const today = meta.date;

  const usedNames = new Set(model.sheets.map((x) => x.name));
  for (const sh of model.sheets) {
    if (sh.cover && args.covers !== false) addCoverSheet(wb, { ...sh, cover: coverFor(sh.cover, args.covers) }, logoId, usedNames);
    const { name, cols, groups, two, t1, t2, rows: out, total, totalAt, total2 = null } = sh; const sheet = { kind: sh.kind }; const mat = sh.kind === "mat"; const W = cols.length;
    const ws = wb.addWorksheet(name, { pageSetup: { paperSize: 9, orientation: W > 6 ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } }, views: [{ showGridLines: false }] });
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.w; });
    const tot = cols.reduce((s, c) => s + c.w, 0); void tot;
    const mergeTo = (r, a, b) => { if (b > a) ws.mergeCells(r, a, r, b); return ws.getCell(r, a); };
    const put = (r, a, b, value, font, align) => { const x = mergeTo(r, a, b); x.value = value; x.font = { name: FONT, size: 11, ...font }; x.alignment = { vertical: "middle", ...align }; return x; };

    // ── หัวใบ ──
    ws.getRow(1).height = 22; ws.getRow(2).height = 22; ws.getRow(3).height = 16; ws.getRow(4).height = 16;
    put(1, 3, W, "PRODUCTION ORDER", { bold: true, size: 15 }, { horizontal: "center" });
    put(2, 3, W, sh.line2, { bold: true, size: 13 }, { horizontal: "center" });
    put(3, Math.max(1, W - 1), W, "RPT:", { size: 11 }, { horizontal: "right" });
    put(4, Math.max(1, W - 1), W, sh.rev ? { richText: [{ text: "REV: ", font: { name: FONT, size: 11 } }, { text: sh.rev, font: { name: FONT, size: 12, bold: true, color: RED } }] } : "REV:", { size: 11 }, { horizontal: "right" });
    if (logoId != null) ws.addImage(logoId, { tl: { col: 0.1, row: 0.15 }, ext: { width: 168, height: 74 } });   // โลโก้บริษัทจริง (1200×529 · อัตราส่วน 2.27)
    // แบ่งแถวหัว 3 ช่วง: ซ้าย (Release Order/Project) · กลาง (ชื่อใบ) · ขวา (Print date/Prepared by) ตามความกว้างคอลัมน์
    const needL = Math.max(27, (String(lot.no).length + 16) * 1.2);
    let aEnd = 1; { let acc = 0; for (let i = 0; i < W; i++) { acc += cols[i].w; aEnd = i + 1; if (acc >= needL) break; } }
    let bStart = W; { let acc = 0; for (let i = W - 1; i >= 0; i--) { acc += cols[i].w; bStart = i + 1; if (acc >= 30) break; } }
    if (bStart <= aEnd + 1) { aEnd = Math.max(1, Math.min(aEnd, W - 3)); bStart = Math.min(W, aEnd + 2); }
    const sr = sheetRo(meta, sh); const roText = `Release Order : ${sr.text}`;
    ws.getRow(5).height = 20; ws.getRow(6).height = 20;
    put(5, 1, aEnd, sr.mod ? { richText: [{ text: `Release Order : ${sr.base} `, font: { name: FONT, size: 12, bold: true } }, { text: `(${sr.mod})`, font: { name: FONT, size: 12, bold: true, color: RED } }] } : roText, { bold: true, size: 12 }, { horizontal: "left" });   // ★ M สีแดง
    put(5, aEnd + 1, bStart - 1, t1, { bold: true, size: 12 }, { horizontal: "center" });
    put(5, bStart, W, `Date : ${today}`, { bold: true, size: 12 }, { horizontal: "right" });
    put(6, 1, aEnd, `Project : ${plan.projectCode}`, { bold: true, size: 12 }, { horizontal: "left" });
    put(6, aEnd + 1, bStart - 1, t2, { bold: true, size: 12 }, { horizontal: "center" });
    put(6, bStart, W, `Prepared by : ${releaser}`, { bold: true, size: 12 }, { horizontal: "right" });
    for (let i = 1; i <= W; i++) { ws.getCell(5, i).border = { top: { style: "medium", color: BLACK } }; ws.getCell(6, i).border = { bottom: { style: "medium", color: BLACK } }; }
    if (mat) put(7, 1, W, sh.note, { italic: true, size: 10, color: GREY }, { horizontal: "left" });
    // ── หัวตาราง ──
    void sheet; const hr = 9; const hr2 = two ? hr + 1 : hr;
    ws.getRow(hr).height = two ? 20 : 30; if (two) ws.getRow(hr2).height = 17;
    const edge = (i, top, bottom) => ({ top: top || LINE, bottom: bottom || LINE, left: i === 1 ? EDGE : LINE, right: i === W ? EDGE : LINE });
    cols.forEach((c, i) => {
      const a = ws.getCell(hr, i + 1); a.value = c.en || null; a.fill = FILL(HEAD_BG);
      a.font = { name: FONT, size: 10.5, bold: true, color: c.grey ? GREY : BLACK }; a.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      a.border = edge(i + 1, EDGE, two ? LINE : EDGE);
      if (two) { const b = ws.getCell(hr2, i + 1); b.value = c.th || null; b.fill = FILL(HEAD2_BG); b.font = { name: FONT, size: 9.5, color: INK2 }; b.alignment = { horizontal: "center", vertical: "middle" }; b.border = edge(i + 1, LINE, EDGE); }
    });
    for (const [a, b, label] of groups || []) { ws.mergeCells(hr, a, hr, b); const x = ws.getCell(hr, a); x.value = label; x.alignment = { horizontal: "center", vertical: "middle" }; x.font = { name: FONT, size: 10.5, bold: true }; }
    // ── ข้อมูล ──
    let zebra = 0;
    out.forEach((row, ri) => {
      const rr = hr2 + 1 + ri;
      // ความสูงแถว: ข้อความยาวในช่องที่ตัดบรรทัด → เพิ่มบรรทัด (ประมาณจากความกว้างคอลัมน์)
      const lines = Math.max(1, ...cols.map((c, i) => (WRAP(c.en) && row.vals[i] ? Math.ceil(String(row.vals[i]).length / Math.max(1, c.w * 1.05)) : 1)));
      ws.getRow(rr).height = Math.max(18, 14 * lines + 4);
      if (!row.kid) zebra += 1;   // ซับ/แผง: ลูกใช้สีเดียวกับแถวพ่อ
      const bg = row.bold && hasSet(sh.kind) ? SET_BG : zebra % 2 === 0 ? ZEBRA_BG : null;
      const lastRow = ri === out.length - 1 && total == null;
      for (let i = 0; i < W; i++) {
        const c = cols[i]; const v = row.vals[i]; const x = ws.getCell(rr, i + 1); x.value = v === "" || v == null ? null : v;
        x.border = edge(i + 1, null, lastRow ? EDGE : null); if (bg) x.fill = FILL(bg);
        const numeric = typeof v === "number"; const head = c.en; const rm = isRm(head);
        const kidCode = row.kid && head === "CODE"; const uomCol = head === "UNIT" && sh.kind === "mat";
        const strong = (!!row.bold && !c.grey && !rm) || (CODE_COLS.has(head) && !uomCol && !row.kid && !numeric) || (row.sub2 && (head === "CODE" || head === "UOM"));
        x.font = { name: FONT, size: rm ? 10 : 10.5, bold: strong, color: c.grey || (row.kid && KID_GREY.has(head)) ? GREY : row.bold && head === "LENGTH (mm.)" ? RED : rm ? INK2 : BLACK };
        x.alignment = { vertical: "middle", horizontal: (CENTER_COLS.has(head) && head !== "UNIT") || uomCol ? "center" : numeric ? "right" : "left", wrapText: WRAP(head), indent: kidCode ? 1 + (row.lvl || 1) : CENTER_COLS.has(head) || uomCol ? 0 : 1 };
        if (numeric) x.numFmt = Number.isInteger(v) ? "#,##0" : "#,##0.00";
        if (row.cancelled && head !== "NO." && head !== "ITEM") x.font = { ...x.font, strike: !isRm(head), color: RED };
        else if (row.chg && isRm(head)) x.font = { ...x.font, color: RED };
        if (row.qOld != null && isOldQCol(c) && numeric && !row.kid) {   // ★ จำนวนเดิมขีดฆ่า → จำนวนใหม่
          const f = { name: FONT, size: 10.5 }; x.value = { richText: [{ text: fmtN(row.qOld), font: { ...f, strike: true, color: GREY } }, { text: "  " }, { text: fmtN(v), font: { ...f, bold: true, color: row.cancelled ? RED : BLACK, strike: !!row.cancelled } }] };
        }
        if (row.tag && rm && !row.kid) {   // ★ ป้าย ลด / เพิ่ม / SITE หน้าหมายเหตุ
          const tc = { argb: "FF" + TAG_COL[row.tag.tone].slice(1).toUpperCase() }; const rest = v == null || v === "" ? "" : String(v);
          x.value = { richText: [{ text: row.tag.t, font: { name: FONT, size: 10, bold: true, color: tc } }, ...(rest ? [{ text: " · " + rest, font: { name: FONT, size: 10, color: x.font.color } }] : [])] };
        }   // ★ ใบ Rev ล่าสุด / ใบเฉพาะ M: ประวัติ M สีแดง   // หมายเหตุไม่ขีดฆ่า (อ่านเหตุผล / คืนสโตร์ได้)
      }
    });
    let last = hr2 + out.length;
    if (total != null && out.length) {
      const tr = last + 1; last = tr; ws.getRow(tr).height = 20;
      for (let i = 1; i <= W; i++) { const c = ws.getCell(tr, i); c.border = edge(i, EDGE, EDGE); c.fill = FILL(TOTAL_BG); }
      const x = ws.getCell(tr, totalAt); x.value = total; x.numFmt = Number.isInteger(total) ? "#,##0" : "#,##0.00"; x.font = { name: FONT, size: 11, bold: true }; x.alignment = { horizontal: "right", vertical: "middle", indent: 1 };
      if (total2 != null) { const y = ws.getCell(tr, totalAt + 1); y.value = total2; y.numFmt = Number.isInteger(total2) ? "#,##0" : "#,##0.00"; y.font = { name: FONT, size: 11, bold: true }; y.alignment = { horizontal: "right", vertical: "middle", indent: 1 }; }
      const lab = ws.getCell(tr, totalAt - 1); lab.value = T("รวม", "Total"); lab.font = { name: FONT, size: 11, bold: true }; lab.alignment = { horizontal: "right", vertical: "middle" };
    }
    if (!out.length) { const x = ws.getCell(hr2 + 1, 1); x.value = T("(ไม่มีรายการ)", "(no items)"); x.font = { name: FONT, size: 10, color: GREY }; }
    ws.views = [{ state: "frozen", ySplit: hr2, showGridLines: false }];
    ws.pageSetup.printTitlesRow = `1:${hr2}`;   // ใบยาวหลายหน้า → หัวใบ + หัวตารางซ้ำทุกหน้า
  }
  if (!model.sheets.length) { const ws = wb.addWorksheet(T("ใบปล่อย", "Release sheet")); ws.getCell("A1").value = T("(ล็อตนี้ไม่มีรายการ)", "(this lot has no items)"); }
  return wb;
}

// ── หน้าตัวอย่าง (HTML → พิมพ์ / บันทึกเป็น PDF จากเบราว์เซอร์) — หน้าตาเดียวกับ Excel ──
const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtN = (v) => (typeof v === "number" ? (Number.isInteger(v) ? v.toLocaleString("en-US") : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })) : esc(v));
// ใบปะหน้า 1 หน้า (A4 ตั้ง) — ตำแหน่ง/ขนาดตามฟอร์ม Excel เดิม (คอลัมน์ A–E กว้าง 12.7 / 24.9 / 13.1 / 16.7 / 25.3)
// ★ 2026-12-01 ผู้ใช้: "ให้แก้เนื้อหาในนี้ได้ด้วย แล้วลิงก์ไปข้างนอกได้ด้วย" (หน้าตัวอย่างใบปล่อย) → ช่องที่แก้ได้ (เหมือนหน้าล็อต) ติด data-ed
//   ใบปะหน้า: data-ed="cover" data-sheet=<ใบ> data-k=no|of|name|remark|approved · ตาราง: data-ed="cell" data-sheet data-row=<rowId> data-col=<ลำดับคอลัมน์>
//   หน้าตัวอย่างทำให้แก้ในหน้ากระดาษได้ แล้วบันทึกลง plan.sheetEdit[ล็อต] ที่เดียวกับหน้าล็อต → หน้าล็อต / Excel / พิมพ์ ใช้ค่าเดียวกัน
// ที่แก้ค้าง (draft) ทับลงของเดิม (plan.sheetEdit[ล็อต]) · ใบปะหน้า: "" = ลบ (กลับไปใช้ค่าที่ระบบคิด) · ช่องในตาราง: "" = ว่างจริง
const isObj = (o) => o && typeof o === "object";
export function mergeSheetEdit(base, draft) {
  const out = JSON.parse(JSON.stringify(base || {}));
  for (const [sk, rows] of Object.entries(draft || {})) {
    if (!isObj(rows)) continue;
    if (sk === "__cover") { out.__cover = out.__cover || {}; for (const [s, kv] of Object.entries(rows)) { const c = { ...(out.__cover[s] || {}) }; for (const [k, v] of Object.entries(kv || {})) { if (v === "") delete c[k]; else c[k] = v; } out.__cover[s] = c; } continue; }
    out[sk] = out[sk] || {}; for (const [rid, cols] of Object.entries(rows)) out[sk][rid] = { ...(out[sk][rid] || {}), ...(cols || {}) };
  }
  return out;
}

let EDIT = false; let EDIT_QM = false;
const edA = (attrs) => (EDIT ? ` data-ed="${attrs.ed}" data-sheet="${esc(attrs.sheet)}"${attrs.k ? ` data-k="${attrs.k}"` : ""}${attrs.row != null ? ` data-row="${esc(attrs.row)}" data-col="${attrs.col}"` : ""}${attrs.orig != null ? ` data-orig="${esc(attrs.orig)}"` : ""} contenteditable="plaintext-only" spellcheck="false"` : "");
// ★ 2026-12-01 ผู้ใช้: "จำนวนกับ mat ด้วย" → ช่อง QTY (จำนวน) / MATERIAL ของแถวหลักในใบงาน (ไม่ใช่ใบเบิก) แก้ได้ — แต่ผูกกับ QR / ยอดที่ปล่อย
//   จึงไม่เก็บเป็นข้อความในใบ: หน้าตัวอย่างส่งต่อไปเปิด Modify (M) พร้อมรายการ เพิ่ม/ลดจำนวน · แก้ INV ให้ยืนยัน
const isQtyCol = (c) => c && c.en === "QTY" && c.th !== "สั่งตัดเพิ่ม" && !c.edit;
// ★ ข้อ 4 (ใบจริง: จำนวนเดิมขีดฆ่า แล้วเขียนจำนวนใหม่ · ป้าย "M-007 ลด" แดง / "เพิ่ม" เขียว / SITE) — ช่องจำนวนหลักของแต่ละใบ
const OLDQ_COLS = new Set(["QTY", "SUB QTY.", "REQUIRED QTY"]);
const isOldQCol = (c) => c && OLDQ_COLS.has(c.en) && c.th !== "สั่งตัดเพิ่ม" && !c.edit;
const TAG_COL = { red: "#c00000", green: "#15803d", site: "#1d4ed8" };
const isMatCol = (c) => c && /^MATERIAL$/i.test(c.en) && !c.edit;
export function coverHtml(c, logoUrl = "") {
  const rows = Array.from({ length: COVER_ROWS }, (_, i) => c.items[i] || {});
  const cA = (k) => edA({ ed: "cover", sheet: c.key, k });
  return `<section class="pg port cv">
<div class="cv-top"><div class="cv-logo">${logoUrl ? `<img src="${esc(logoUrl)}" alt="">` : ""}</div><div class="cv-co"><b>Artclad (Thailand ) Co., Ltd.</b><b>บริษัท อาร์ทแคลด ( ประเทศไทย ) จำกัด</b></div></div>
<div class="cv-t1">${esc(c.th)}</div><div class="cv-t2">${esc(c.en)}</div>
<table class="cv-box"><colgroup><col style="width:13.7%"><col style="width:26.9%"><col style="width:32%"><col style="width:27.4%"></colgroup><tr>
<td><span>Instruction No.</span><small>ใบสั่งงาน เลขที่</small></td><td class="cv-no"${cA("no")}>${esc(c.no)}</td>
<td><span>Project Name / No. <b class="big">${esc(c.project)}</b></span><small>โครงการเลขที่ <b class="big"${cA("name")}>${esc(c.name)}</b></small></td>
<td><span class="pgx"><b>Page</b><b>1</b><b>of</b><b class="cv-of"${c.ofAuto ? ' data-auto="1"' : ""}${cA("of")}>${esc(c.of)}</b></span><small class="pgx"><b>หน้า</b><b>1</b><b>/</b><b class="cv-of"${c.ofAuto ? ' data-auto="1"' : ""}${cA("of")}>${esc(c.of)}</b></small></td></tr></table>
<div class="cv-to"><div class="lab"><span>To :</span><small>ถึง</small></div><div class="val"><span class="ul">${esc(c.toEn)}</span><small class="ul">${esc(c.toTh)}</small></div></div>
<div class="cv-row"><div class="l"><span>Issued by : <u class="fill">${esc(c.issued)}</u></span><small>ออกใบสั่งงาน โดย</small></div><div class="r"><span>Date : <u class="fill b"${c.dateEd ? edA({ ed: "date", sheet: c.dateKey }) : ""}>${esc(c.date)}</u></span></div></div>
<div class="cv-row"><div class="l"><span>Approved by : <u class="fill"${cA("approved")}>${esc(c.approved)}</u></span><small>อนุมัติโดย</small></div><div class="r"><span>Rel No. : <u class="fill b">${esc(c.rel)}</u></span><b class="rmk"${cA("remark")}>${esc(c.remark)}</b></div></div>
<div class="cv-t3">INSTRUCTION  DETAILS</div>
<table class="cv-tb"><colgroup><col style="width:13.7%"><col style="width:26.9%"><col style="width:14.1%"><col style="width:18%"><col style="width:27.3%"></colgroup>
<thead><tr><th>Item<br><br><br>&nbsp;</th><th>Inventory Code<br><br><br><small>รหัสอลูมิเนียม</small></th><th>Stock<br>Length<br><small>จำนวน<br>เส้นยาว</small></th><th>Total<br>Req'd<br><small>จำนวนที่<br>ต้องการ</small></th><th><small>หมายเหตุ</small><br><br><br>&nbsp;</th></tr></thead>
<tbody>${rows.map((r, i) => `<tr><td class="c">${i + 1}</td><td class="${r.see ? "see" : "code"}">${esc(r.inv || "")}</td><td class="n">${r.stock ? fmtN(Number(r.stock) || r.stock) : ""}</td><td class="n">${r.req != null && r.req !== "" ? fmtN(r.req) : ""}</td><td class="rm">${esc(r.rm || "")}</td></tr>`).join("")}</tbody></table>
<div class="cv-form">${esc(c.form)}</div>
</section>`;
}
const COVER_CSS = `.cv{font-family:"Noto Sans Thai","Leelawadee UI",Tahoma,sans-serif;font-size:12.5px;padding:12mm 14mm!important}
.cv-top{display:flex;align-items:center;gap:6mm;margin-bottom:7mm}.cv-logo{width:62mm}.cv-logo img{width:58mm;height:auto;display:block}.cv-co{display:flex;flex-direction:column;font-size:15px;line-height:1.45}.cv-co b+b{font-size:14px}
.cv-t1{font-weight:700;font-size:14.5px}.cv-t2{font-weight:700;font-size:14.5px;text-decoration:underline}
.cv-box{width:100%;border-collapse:collapse;table-layout:fixed;margin-bottom:3mm}.cv-box td{border:1px solid #000;padding:1px 4px;vertical-align:middle;line-height:1.35}
.cv-box td>span,.cv-box td>small{display:block;white-space:nowrap;overflow:hidden}.cv-box small{font-size:11.5px}.cv-box .big{font-size:14px}
.cv-box .cv-no{text-align:center;font-weight:700;font-size:15px}.pgx{display:grid!important;grid-template-columns:1.4fr .6fr .6fr .6fr;text-align:center}.pgx b{font-weight:700}
.cv-to{display:flex;gap:2mm;margin:0 0 3mm 20mm;line-height:1.5}.cv-to .lab{text-align:right;display:flex;flex-direction:column}.cv-to .val{display:flex;flex-direction:column;min-width:58mm}
.ul{border-bottom:1px solid #000}.cv-to .lab small,.cv-to .val small{font-size:11.5px}
.cv-row{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:2mm;line-height:1.5}.cv-row .l{display:flex;flex-direction:column}.cv-row .l small{font-size:11.5px}
.cv-row .r{display:flex;flex-direction:column;align-items:flex-end;min-width:80mm}.cv-row .r .rmk{font-size:14px;align-self:center;margin-left:22mm}
u.fill{text-decoration:none;border-bottom:1px solid #000;display:inline-block;min-width:44mm;padding:0 2mm}.cv-row .r u.fill{min-width:52mm;text-align:center}u.fill.b{font-weight:700;font-size:14.5px}
.cv-t3{font-weight:700;font-size:14.5px;text-decoration:underline;margin:1mm 0 0}
.cv-tb{width:100%;border-collapse:collapse;table-layout:fixed;border:1px solid #000}.cv-tb th,.cv-tb td{border:1px solid #000;padding:1px 5px;height:7.2mm;line-height:1.3}
.cv-tb th{font-weight:400;text-align:center;vertical-align:top;font-size:12.5px;padding-top:2px}.cv-tb th small{font-size:11px}
.cv-tb td.c{text-align:center}.cv-tb td.n{text-align:right;font-variant-numeric:tabular-nums}.cv-tb td.code{font-weight:600}.cv-tb td.see{font-weight:700}.cv-tb td.rm{font-size:10.5px}
.cv-form{text-align:right;font-weight:700;font-size:12px;margin-top:14mm}`;
// นับหน้าของใบงานที่แนบจากความสูงจริงบนหน้าจอ (กว้างเท่ากระดาษ) → ใส่ "Page 1 of N" ของใบปะหน้า (เฉพาะที่ไม่ได้แก้เอง)
//   พื้นที่พิมพ์ A4 นอน 194 มม. / ตั้ง 281 มม. (ขอบ 8 มม.) · หัวตารางซ้ำทุกหน้า
const COVER_PAGES_JS = `<script>(function(){function run(){var mm=96/25.4;document.querySelectorAll("section.cv").forEach(function(cv){var sh=cv.nextElementSibling;if(!sh||!sh.classList.contains("pg"))return;var land=sh.classList.contains("land");var P=(land?194:281)*mm;var h=sh.offsetHeight-16*mm;var th=sh.querySelector("thead");var tH=th?th.offsetHeight:0;var n=h<=P?1:1+Math.ceil((h-P)/Math.max(P-tH,1));cv.querySelectorAll(".cv-of[data-auto]").forEach(function(b){b.textContent=String(1+n);});});}if(document.readyState==="complete")run();else window.addEventListener("load",run);})();<\/script>`;
export function lotSheetsHtml(model, { logoUrl = "", covers = true, editable = false, editQtyMat = false } = {}) {
  const { meta } = model; LANG = meta.lang || "th"; EDIT = !!editable; EDIT_QM = !!(editable && editQtyMat);
  const pages = model.sheets.map((sh) => (covers && sh.cover ? coverHtml(coverFor(sh.cover, covers), logoUrl) + "\n" : "") + (() => {
    const W = sh.cols.length; const tot = sh.cols.reduce((n, c) => n + c.w, 0);
    const land = W > 6; const mat = sh.kind === "mat";
    const colgroup = sh.cols.map((c) => `<col style="width:${(c.w / tot * 100).toFixed(2)}%">`).join("");
    const head1 = (() => { const cells = []; for (let i = 0; i < W; i++) { const g = (sh.groups || []).find(([a]) => a === i + 1); if (g) { cells.push(`<th colspan="${g[1] - g[0] + 1}">${esc(g[2])}</th>`); i = g[1] - 1; } else cells.push(`<th${sh.cols[i].grey ? ' class="grey"' : ""}${sh.two ? "" : ' rowspan="1"'}>${esc(sh.cols[i].en)}</th>`); } return cells.join(""); })();
    const head2 = sh.two ? `<tr>${sh.cols.map((c) => `<th>${esc(c.th)}</th>`).join("")}</tr>` : "";
    let zebra = 0;
    const body = sh.rows.map((r) => { if (!r.kid) zebra += 1; return `<tr class="${r.bold ? "b" : ""}${r.bold && hasSet(sh.kind) ? " set" : ""}${r.sub2 ? " s2" : ""}${!r.kid && !(r.bold && hasSet(sh.kind)) && zebra % 2 === 0 ? " z" : ""}${r.kid ? " k" : ""}${r.kid && zebra % 2 === 0 ? " z" : ""}${r.cancelled ? " x" : ""}">${r.vals.map((v, i) => {
      const h = sh.cols[i].en; const uom = h === "UNIT" && sh.kind === "mat"; const cls = [typeof v === "number" ? "n" : "", (CENTER_COLS.has(h) && h !== "UNIT") || uom ? "c" : "", CODE_COLS.has(h) && !uom && typeof v !== "number" ? "code" : "", sh.cols[i].grey || (r.kid && KID_GREY.has(h)) ? "grey" : "", r.bold && h === "LENGTH (mm.)" ? "red" : "", r.kid && h === "CODE" ? "ind" : "", isRm(h) ? "rm" : "", isRm(h) && r.chg && !r.cancelled ? "red" : ""].filter(Boolean).join(" ");
      const okRow = !r.kid && r.id != null && !r.cancelled && sh.kind !== "mat";
      const ea = sh.cols[i].edit && !r.kid && r.id != null ? edA({ ed: "cell", sheet: sh.key, row: r.id, col: i })
        : EDIT_QM && okRow && isQtyCol(sh.cols[i]) && typeof v === "number" ? edA({ ed: "qty", sheet: sh.key, row: r.id, col: i, orig: v })
        // ★ 2026-12-02 ผู้ใช้: "ในแบบดีไซน์เป็น MT003480A แต่แพลนนิ่งปล่อยของจริง MT003480D … ให้แก้ในใบปล่อยได้เลย"
        //   MATERIAL = ช่องสีเหลือง แก้แล้วบันทึกเลย (plan.matOv แบบเดียวกับช่อง MATERIAL หน้า Total · ไม่ต้องผ่าน Modify) · จำนวนยังไป Modify
        : EDIT && okRow && isMatCol(sh.cols[i]) && v !== "SUB" ? edA({ ed: "mat", sheet: sh.key, row: r.id, col: i, orig: v ?? "" }) : "";
      return `<td class="${cls}"${r.kid && h === "CODE" ? ` style="padding-left:${6 + 12 * (r.lvl || 1)}px"` : ""}${ea}>${r.qOld != null && isOldQCol(sh.cols[i]) && typeof v === "number" && !r.kid ? `<s class="qo">${fmtN(r.qOld)}</s> ` : ""}${r.tag && isRm(h) && !r.kid ? `<b class="tg" style="color:${TAG_COL[r.tag.tone]}">${esc(r.tag.t)}</b>${v === "" || v == null ? "" : " · "}` : ""}${v === "" || v == null ? "" : fmtN(v)}</td>`;
    }).join("")}${"<td></td>".repeat(Math.max(0, W - r.vals.length))}</tr>`; }).join("");
    const totRow = sh.total != null && sh.rows.length ? `<tr class="t">${sh.cols.map((c, i) => `<td class="${i + 1 === sh.totalAt || (sh.total2 != null && i === sh.totalAt) ? "n" : i + 2 === sh.totalAt ? "lab" : ""}">${i + 1 === sh.totalAt ? fmtN(sh.total) : sh.total2 != null && i === sh.totalAt ? fmtN(sh.total2) : i + 2 === sh.totalAt ? T("รวม", "Total") : ""}</td>`).join("")}</tr>` : "";
    return `<section class="pg ${land ? "land" : "port"}">
<div class="top"><div class="logo">${logoUrl ? `<img src="${esc(logoUrl)}" alt="">` : ""}</div><div class="ttl"><b>PRODUCTION ORDER</b><br><b class="s">${esc(sh.line2)}</b></div><div class="rr"><table class="rrt"><tr><th>RPT:</th><td></td></tr><tr><th>REV:</th><td${sh.rev ? ' class="rv"' : ""}>${sh.rev ? `<b style="color:#c00000">${esc(sh.rev)}</b>` : ""}</td></tr></table></div></div>
<div class="info"><div class="l"><b>Release Order : ${(() => { const sr = sheetRo(meta, sh); return sr.mod ? `${esc(sr.base)} <span style="color:#c00000">(${esc(sr.mod)})</span>` : esc(sr.text); })()}</b><b>Project : ${esc(meta.project)}</b></div><div class="m"><b>${esc(sh.t1)}</b><b>${esc(sh.t2)}</b></div><div class="r"><b>Date : <span${meta.dateEd ? edA({ ed: "date", sheet: meta.dateKey }) : ""}>${esc(meta.date)}</span></b><b>Prepared by : ${esc(meta.by)}</b></div></div>
${mat ? `<div class="note">${esc(sh.note)}</div>` : ""}
<table><colgroup>${colgroup}</colgroup><thead><tr>${head1}</tr>${head2}</thead><tbody>${body || `<tr><td colspan="${W}" class="grey">${T("(ไม่มีรายการ)", "(no items)")}</td></tr>`}${totRow}</tbody></table>
</section>`;
  })()).join("\n");
  return `<!doctype html><html lang="${LANG}"><head><meta charset="utf-8"><title>${esc(model.file)}</title><style>
@page land{size:A4 landscape;margin:8mm}@page port{size:A4 portrait;margin:8mm}
*{box-sizing:border-box}html,body{margin:0;background:#e5e7eb;font-family:Tahoma,"Noto Sans Thai","Leelawadee UI",sans-serif;color:#000}
.pg{background:#fff;margin:14px auto;padding:8mm;box-shadow:0 1px 8px rgba(0,0,0,.25);font-size:10.5px;break-after:page}
.pg.land{page:land;width:297mm;min-height:210mm}.pg.port{page:port;width:210mm;min-height:297mm}
.top{display:flex;align-items:flex-start;min-height:17mm}.logo{width:52mm}.logo img{height:16mm;max-width:50mm;object-fit:contain}.ttl{flex:1;text-align:center;font-size:15px;line-height:1.5}.ttl .s{font-size:13px}.rr{width:52mm;display:flex;justify-content:flex-end;font-size:11px}.rrt{border-collapse:collapse;border:0;width:auto;margin:0}.rrt th{font-weight:400;text-align:right;padding:1px 4px 1px 0;border:0}.rrt td{min-width:12mm;height:15px;border-bottom:1px solid #000;text-align:center;padding:0 3px}.rrt td.rv{border:1.5px solid #c00000;font-size:13px}
.info{display:flex;justify-content:space-between;align-items:stretch;border-top:2px solid #000;border-bottom:2px solid #000;padding:3px 0;font-size:12px;margin-bottom:6mm}
.info>div{display:flex;flex-direction:column;gap:3px;line-height:1.35}.info .m{text-align:center;flex:1}.info .r{text-align:right}.info .l{min-width:60mm}
.note{font-size:10px;font-style:italic;color:#777;margin:-4mm 0 3mm}
table{width:100%;border-collapse:collapse;table-layout:fixed;border:1.5px solid #000}
th,td{border:1px solid #b4b9c0;padding:3px 6px;vertical-align:middle;word-wrap:break-word;overflow-wrap:anywhere;line-height:1.35}
thead th{background:#e6e9ed;font-weight:700;text-align:center;font-size:10.5px;padding:5px 4px}
thead tr:last-child th{border-bottom:1.5px solid #000}thead tr+tr th{background:#f2f4f6;font-weight:400;font-size:9.5px;color:#4b5563;padding:2px 4px}
td.n{text-align:right;font-variant-numeric:tabular-nums}td.c{text-align:center}td.code{font-weight:700}td.rm{font-size:9.5px;color:#4b5563}
.grey{color:#8c8c8c!important}.red{color:#c00000}td.ind{padding-left:18px}
tr.z td{background:#f8f9fb}tr.set td{background:#eceff3}tr.s2 td.ind,tr.s2 td.c{font-weight:700}
tr.b td{font-weight:700}tr.b td.rm{font-weight:400}tr.k td{font-weight:400}tr.x td{text-decoration:line-through;color:#c00000}tr.x td.rm{text-decoration:none}td.rm.red{color:#c00000}s.qo{color:#6b7280;font-weight:400;margin-right:4px}tr.x td s.qo{color:#6b7280}tr.x td.rm b.tg{text-decoration:none}
tr.t td{font-weight:700;background:#e6e9ed;border-top:1.5px solid #000;padding:4px 6px}td.lab{text-align:right}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
thead{display:table-header-group}tr{break-inside:avoid}
${COVER_CSS}
@media screen{[data-ed]{background:#fff7cc!important;outline:1px dashed #d4a017;outline-offset:-1px;cursor:text;min-width:12mm}[data-ed]:hover{outline:1.5px solid #b7791f}[data-ed]:focus{outline:2px solid #2563eb;background:#fffbe6!important}[data-ed].chg{background:#ffe58a!important}[data-ed=qty]{background:#ede9fe!important;outline-color:#7c5cff}[data-ed=qty].chg,[data-ed=mat].chg{background:#d9cffd!important}}
@media print{html,body{background:#fff}.pg{margin:0;box-shadow:none;width:auto!important;min-height:0!important;padding:0}}
</style></head><body>${pages || `<p style='padding:20px'>${T("(ล็อตนี้ไม่มีรายการ)", "(this lot has no items)")}</p>`}${COVER_PAGES_JS}</body></html>`;
}

export async function downloadLotSheets(args) {
  const mod = await import("exceljs/dist/exceljs.min.js");
  const ExcelJS = (mod && mod.Workbook) ? mod : (mod && mod.default && mod.default.Workbook) ? mod.default : (typeof window !== "undefined" && window.ExcelJS) || mod.default || mod;
  let logo = null;
  try { const base = (import.meta.env && import.meta.env.BASE_URL) || "/"; const r = await fetch(`${base}brand/artclad-company.png`); if (r.ok) logo = await r.arrayBuffer(); } catch { /* ไม่มีโลโก้ก็ยังออกใบได้ */ }
  const wb = buildLotWorkbook(ExcelJS, { ...args, logo });   // args.covers = false → ไม่ใส่ใบปะหน้า
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = `${buildLotModel(args).file}.xlsx`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 0);
}

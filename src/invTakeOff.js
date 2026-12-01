// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-01 ผู้ใช้: "บันทึก Material น้ำหนัก ความยาว พื้นที่พ่นสี ได้ที่ take off ของโปรเจค"
//   ไฟล์ take-off วัตถุดิบ (Z:\Design\Project\<โปรเจค>\5.Material Take Off\Alum Extrusion\<code>-TW-INV-Mxx.xls)
//   ทุกโปรเจคใช้ฟอร์มเดียวกัน — หัวตาราง:
//     Items │ Inventory Code │ I.D. Number │ Rev. │ Supplier Dies No. │ Finish │ Descriptions │ Alloy+Temper
//     │ Weight (Kg/m) │ Painting Perimeter (mm) │ Anodize Area (m²/m) │ Order Length (mm) │ (จำนวนตามชั้น / ล็อต …) │ Total Order …
//   ฟอร์มใบรับของ (stock card): ITEM │ INVENTORY CODE │ … │ Description │ … │ Length │ Unit Weight (Kg/M) │ Painting Perimeter (mm) │ …
//   ใช้แค่ข้อมูลของ "INV" (น้ำหนัก/ม. · ความยาว/เส้น · พื้นที่พ่นสี · Description) — ไม่ใช้จำนวนสั่ง (จำนวนเส้นในหน้า Material = ของในสต็อก)
//   พื้นที่พ่นสี (paint) = ตร.ม. ต่อเมตร = Painting Perimeter เป็นเมตร · ไฟล์จริง 941 / 942 แถวเขียนเป็นเมตร (0.106) แม้หัวเขียน (mm)
//     ค่าที่ ≥ 5 = เขียนเป็นมิลลิเมตร (106) → ÷ 1000
//   ไฟล์ .xls เก่าเก็บภาษาไทยแบบที่ตัวอ่านถอดไม่ได้ (ได้อักษรเพี้ยน) → ตัดอักษรไทยออกจาก Description ของไฟล์ .xls
//   ค่าที่ไม่ใช่ตัวเลข (SH / TBA / -) = ว่าง · INV เดียวกันหลายชีต / หลายไฟล์ = ใช้ค่าแรกที่มี · ค่าไม่ตรงกัน = เตือน
//   ไฟล์นี้ไม่แตะ DOM / ฐานข้อมูล → ทดสอบใน node ได้
// ══════════════════════════════════════════════════════════════════════════

const T = (v) => String(v == null ? "" : v).replace(/\s+/g, " ").trim();
const U = (v) => T(v).toUpperCase();
const num = (v) => {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v * 10000) / 10000 : null;
  const s = T(v).replace(/,/g, ""); if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s); return n > 0 ? Math.round(n * 10000) / 10000 : null;
};
// INV: ตัวอักษร / ตัวเลข / + - _ / . อย่างน้อย 4 ตัว มีตัวเลข (ไม่ใช่ GRAND TOTAL / หัวข้อ / หมายเหตุ)
const looksInv = (s) => /^[A-Z0-9][A-Z0-9+\-_/.]{3,40}$/.test(s) && /\d/.test(s) && /[A-Z]/.test(s);

function headerCols(r) {
  const c = {};
  r.forEach((v0, j) => {
    const v = U(v0);
    if (c.inv == null && /^(INVENTORY|INV\.?)\s*CODE$/.test(v)) c.inv = j;
    else if (c.desc == null && /^DESCRIPTIONS?$/.test(v)) c.desc = j;
    else if (c.wpm == null && /WEIGHT.*KG\s*\/\s*M\b(?!\s*2|²)/.test(v)) c.wpm = j;
    else if (c.paint == null && /PAINT(ING)?\s*PERIMETER/.test(v)) c.paint = j;
    else if (c.len == null && /^(ORDER\s*)?LENGTH(\s*\(MM\.?\))?$/.test(v)) c.len = j;
  });
  return c;
}

// sheets = [{ name, rows }] (แถวดิบจาก Excel) · src = ชื่อไฟล์ → { items: [{ inv, desc, wpm, len, paint, src }], warn: [], sheets: [{ name, n }] }
export function readInvTakeOff(sheets, src = "") {
  const by = new Map(); const warn = []; const info = []; const seenWarn = new Set();
  for (const sh of sheets || []) {
    const rows = sh.rows || []; let hi = -1, col = null;
    for (let i = 0; i < Math.min(rows.length, 80) && hi < 0; i++) { const c = headerCols(rows[i] || []); if (c.inv != null && (c.wpm != null || c.paint != null)) { hi = i; col = c; } }
    if (hi < 0) continue;
    let n = 0;
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i] || []; const inv = U(r[col.inv]).replace(/\s+/g, "");
      if (!looksInv(inv)) continue;
      let desc = col.desc != null ? T(r[col.desc]) : ""; if (/\.xls$/i.test(src)) desc = T(desc.replace(/[\u0E00-\u0E7F]+/g, " ")).replace(/[\s(\-–:,]+$/, "");
      let paint = col.paint != null ? num(r[col.paint]) : null; if (paint != null && paint >= 5) paint = Math.round(paint) / 1000;
      const it = { inv, desc, wpm: col.wpm != null ? num(r[col.wpm]) : null, len: col.len != null ? num(r[col.len]) : null, paint, src };
      if (it.wpm == null && it.len == null && it.paint == null) continue;   // แถวที่ยังไม่มีข้อมูล (เช่น น้ำหนัก SH) ไม่ช่วยอะไร
      n++;
      const o = by.get(inv);
      if (!o) { by.set(inv, it); continue; }
      for (const f of ["wpm", "len", "paint"]) {
        if (o[f] == null && it[f] != null) o[f] = it[f];
        else if (o[f] != null && it[f] != null && Math.abs(o[f] - it[f]) > Math.max(0.0005, 0.005 * o[f]) && !seenWarn.has(inv + f)) {
          seenWarn.add(inv + f); warn.push(`${inv}: ${f === "wpm" ? "Weight/M" : f === "len" ? "ความยาว" : "พื้นที่พ่นสี"} ไม่ตรงกัน (${o[f]} / ${it[f]}${it.src && it.src !== o.src ? " ใน " + it.src : ""}) — ใช้ ${o[f]}`);
        }
      }
      if (!o.desc && it.desc) o.desc = it.desc;
    }
    info.push({ name: sh.name, n });
  }
  return { items: [...by.values()], warn, sheets: info };
}

// รวมหลายไฟล์ (เรียงไฟล์ใหม่ก่อน — ค่าแรกที่มีชนะ) → เหมือน readInvTakeOff
export function mergeInvTakeOff(results) {
  const by = new Map(); const warn = [];
  for (const r of results || []) {
    for (const w of r.warn || []) warn.push(w);
    for (const it of r.items || []) {
      const o = by.get(it.inv); if (!o) { by.set(it.inv, { ...it }); continue; }
      for (const f of ["wpm", "len", "paint"]) if (o[f] == null && it[f] != null) o[f] = it[f];
      if (!o.desc && it.desc) o.desc = it.desc;
    }
  }
  return { items: [...by.values()], warn };
}

// เทียบกับ Material ที่มีอยู่ของโปรเจค → แถวตรวจก่อนบันทึก
//   status: "new" (ยังไม่มี INV นี้) · "fill" (เติมช่องที่ว่าง) · "change" (ค่าไม่ตรงของเดิม) · "same"
//   set = ช่องที่จะบันทึก (fill = เฉพาะช่องว่าง · change = ช่องที่ต่าง)
export function compareTakeOff(items, current) {
  const cur = new Map((current || []).map((m) => [U(m.inv_code).replace(/\s+/g, ""), m]));
  const n = (v) => (v == null || v === "" ? null : Number(v));
  const diff = (a, b) => a != null && b != null && Math.abs(a - b) > Math.max(0.0005, 0.005 * b);
  return (items || []).map((it) => {
    const m = cur.get(it.inv);
    if (!m) return { ...it, status: "new", set: { wpm: it.wpm, len: it.len, paint: it.paint, desc: it.desc || null }, cur: null };
    const set = {}; let chg = false, fill = false;
    for (const [f, k] of [["wpm", "weight_per_m"], ["len", "length_mm"], ["paint", "paint_m2m"]]) {
      const was = n(m[k]); if (it[f] == null) continue;
      if (was == null) { set[f] = it[f]; fill = true; } else if (diff(it[f], was)) { set[f] = it[f]; chg = true; }
    }
    if (!T(m.description) && it.desc) { set.desc = it.desc; fill = true; }
    return { ...it, status: chg ? "change" : fill ? "fill" : "same", set, cur: m };
  });
}

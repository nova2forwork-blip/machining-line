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
//   ★ 2026-12-01 ผู้ใช้: "น้ำหนัก แผ่น ชีสมาไหม" → ไฟล์วัสดุแผ่น (Alum Panel / Galvanized / Zincalume … <code>-TW-INV-Dxx / Kxx.xls) ฟอร์มเดียวกันทุกโปรเจค:
//     หัว 2 แถว: ITEM │ TYPE │ Rev │ SIZE │ Locations …  /  Width (mm) │ Length (mm) │ (จำนวนตามชั้น …) │ Spare │ TOTAL │ AREA (M2) │ WEIGHT(KG)
//     TYPE = INV (DA122350) · กก./ตร.ม. (wpm2) = WEIGHT ÷ AREA (AREA ว่าง = กว้าง × ยาว × TOTAL) · แถวจำนวน 0 = ใช้ค่าของ INV อื่นในชีตเดียวกันที่ขึ้นต้นเหมือนกัน (DA… = แผ่นหนาเดียวกัน)
//     Description = คำอธิบายของตัวขึ้นต้นในตาราง Legend (DA - 3mm thk. Alum SHEET 3003) · item.sheet = true
//   ★ 2026-12-01 ผู้ใช้: "สีมาจาก take off" → ช่อง Finish (Color) ของ INV (A / B / C / D / XA / F1 …) = item.fin
//     + ตาราง "Colour Code Legend" เหนือหัวตาราง (A = (F2) 2-COAT VALSPAR WHITE … · C = ZINC CHROMATE · D = MILL FINISH) = legend [{ code, desc }]
//     อ่าน legend เฉพาะชีตที่มีตาราง INV จริง (ชีต Prototype / แม่แบบเก่าในไฟล์เดียวกันมี legend ของโปรเจคอื่นค้างอยู่)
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
    else if (c.fin == null && /^FINISH\s*\(COLOU?R\)$|^FINISH$|^COLOU?R(\s*CODE)?$/.test(v)) c.fin = j;
    else if (c.wpm == null && /WEIGHT.*KG\s*\/\s*M\b(?!\s*2|²)/.test(v)) c.wpm = j;
    else if (c.paint == null && /PAINT(ING)?\s*PERIMETER/.test(v)) c.paint = j;
    else if (c.len == null && /^(ORDER\s*)?LENGTH(\s*\(MM\.?\))?$/.test(v)) c.len = j;
  });
  return c;
}

// ★ หัวตารางวัสดุแผ่น (2 แถว: แถว TYPE + แถว Width / Length / TOTAL / AREA / WEIGHT)
function sheetHeaderCols(r0, r1) {
  const c = {};
  const scan = (r) => (r || []).forEach((v0, j) => {
    const v = U(v0);
    if (c.inv == null && /^TYPE$/.test(v)) c.inv = j;
    else if (c.wid == null && /^WIDTH(\s*\(MM\.?\))?$/.test(v)) c.wid = j;
    else if (c.len == null && /^LENGTH(\s*\(MM\.?\))?$/.test(v)) c.len = j;
    else if (c.tot == null && /^TOTAL$/.test(v)) c.tot = j;
    else if (c.area == null && /^AREA\s*\(M2\)$|^AREA\s*\(M²\)$/.test(v)) c.area = j;
    else if (c.kg == null && /^WEIGHT(\s*\(KGS?\.?\))?$/.test(v)) c.kg = j;
  });
  scan(r0); scan(r1);
  return c.inv != null && c.wid != null && c.len != null ? c : null;
}
// ตาราง "Colour Code Legend" เหนือหัวตาราง (แถว 0 … hi) → [{ code, desc }] · รหัสที่ไม่มีคำอธิบาย (XA = ว่าง) ข้าม
export function readColorLegend(rows, hi = 40) {
  const out = []; const seen = new Set();
  const li = (rows || []).slice(0, hi).findIndex((r) => (r || []).some((c) => /COLOU?R\s*CODE\s*LEGEND/i.test(String(c))));
  if (li < 0) return out;
  for (let i = li + 1; i < Math.min(hi, li + 14); i++) {
    const r = rows[i] || [];
    for (let j = 0; j < Math.min(r.length, 8); j++) {
      const m = /^([A-Z]{1,2}\d{0,2})\s*=?\s*$/.exec(U(r[j])); if (!m) continue;
      const d = r.slice(j + 1, j + 6).map(T).find((v) => v.length > 2 && !/^[A-Z]{1,2}\d{0,2}\s*=?$/.test(v));
      if (d && !seen.has(m[1])) { seen.add(m[1]); out.push({ code: m[1], desc: d }); }
      break;
    }
  }
  return out;
}
const legendKey = (inv) => (/^([A-Z]{2})\d/.exec(inv) || [])[1] || "";
// กก./ตร.ม. โดยประมาณจาก Description ("3mm thk. Alum SHEET" = 3 × 2.71 · "0.9mm thk. Galvanized" = 0.9 × 7.85) — ไว้เตือนค่าที่ดูผิด (ไม่แก้ให้เอง)
export function sheetKgExpected(desc) {
  const d = T(desc); const t = /(\d+(?:\.\d+)?)\s*mm\.?\s*(thk|thick)/i.exec(d); if (!t) return null;
  if (/composite|\bacp\b/i.test(d)) return null;   // แผ่นคอมโพสิต (ACP) ไม่ใช่อลูมิเนียมตัน
  const rho = /alum/i.test(d) ? 2.71 : /galvani[sz]|zinc|steel|\bgi\b/i.test(d) ? 7.85 : null;
  return rho ? Math.round(Number(t[1]) * rho * 100) / 100 : null;
}

// sheets = [{ name, rows }] (แถวดิบจาก Excel) · src = ชื่อไฟล์ → { items: [{ inv, desc, wpm, len, paint, src } | { inv, desc, wid, len, wpm2, sheet:true, src }], warn: [], sheets: [{ name, n }] }
export function readInvTakeOff(sheets, src = "") {
  const by = new Map(); const warn = []; const info = []; const seenWarn = new Set(); const legend = [];
  const cleanDesc = (d) => (/\.xls$/i.test(src) ? T(T(d).replace(/[\u0E00-\u0E7F]+/g, " ")).replace(/[\s(\-–:,]+$/, "") : T(d));
  const add = (it) => {
    const o = by.get(it.inv);
    if (!o) { by.set(it.inv, it); return; }
    for (const f of ["wpm", "len", "paint", "wid", "wpm2"]) {
      if (o[f] == null && it[f] != null) o[f] = it[f];
      else if (o[f] != null && it[f] != null && Math.abs(o[f] - it[f]) > Math.max(0.0005, 0.005 * o[f]) && !seenWarn.has(it.inv + f)) {
        seenWarn.add(it.inv + f); warn.push(`${it.inv}: ${FLABEL[f]} ไม่ตรงกัน (${o[f]} / ${it[f]}${it.src && it.src !== o.src ? " ใน " + it.src : ""}) — ใช้ ${o[f]}`);
      }
    }
    if (!o.desc && it.desc) o.desc = it.desc;
    if (!o.fin && it.fin) o.fin = it.fin;
  };
  for (const sh of sheets || []) {
    const rows = sh.rows || []; let hi = -1, col = null, sc = null;
    for (let i = 0; i < Math.min(rows.length, 80) && hi < 0; i++) {
      const c = headerCols(rows[i] || []); if (c.inv != null && (c.wpm != null || c.paint != null)) { hi = i; col = c; break; }
      const s = sheetHeaderCols(rows[i], rows[i + 1]); if (s) { hi = i + 1; sc = s; }
    }
    // ★ 2026-12-02 รายการ die ของ Center Stock (CENTRE STOCK\…\Standard Die (Center).xlsx): หัวตารางแยก 3 แถว
    //   Items │ Inventory Code │ │ Supplier │ Length │ Alloy │ Weight  /  │ │ Descriptions │ Dies │ │ + │  /  │ │ │ No │ (mm) │ Temper │ (kg/m)
    //   → รวมข้อความในคอลัมน์เดียวกันของ 3 แถว ("WEIGHT (KG/M)") · ลองหลังหาแบบแถวเดียวไม่เจอเท่านั้น (ไฟล์เดิมอ่านเหมือนเดิม)
    for (let i = 0; i < Math.min(rows.length, 80) && hi < 0; i++) {
      const rs = [rows[i] || [], rows[i + 1] || [], rows[i + 2] || []]; const w = Math.max(...rs.map((r) => r.length));
      const c = headerCols(Array.from({ length: w }, (_, j) => rs.map((r) => T(r[j])).filter(Boolean).join(" ")));
      if (c.inv != null && c.wpm != null) { hi = i + 2; col = c; }
    }
    if (hi < 0) continue;
    let n = 0;
    if (sc) {
      // ตาราง Legend (DA │ - │ 3mm thk. Alum SHEET 3003) เหนือหัวตาราง
      const legend = new Map();
      for (let i = 0; i < hi - 1; i++) { const r = rows[i] || []; for (let j = 0; j < r.length; j++) { const k = U(r[j]); if (/^[A-Z]{2}$/.test(k)) { const d = r.slice(j + 1).map(T).find((v) => v && v !== "-" && v.length > 3); if (d && !legend.has(k)) legend.set(k, cleanDesc(d)); break; } } }
      const got = []; const kgBy = new Map();
      for (let i = hi + 1; i < rows.length; i++) {
        const r = rows[i] || []; const inv = U(r[sc.inv]).replace(/\s+/g, "");
        if (!looksInv(inv)) continue;
        const wid = num(r[sc.wid]), len = num(r[sc.len]);
        const tot = sc.tot != null ? num(r[sc.tot]) : null, kg = sc.kg != null ? num(r[sc.kg]) : null;
        let area = sc.area != null ? num(r[sc.area]) : null; if (area == null && wid && len && tot) area = (wid * len * tot) / 1e6;
        const wpm2 = kg && area ? Math.round((kg / area) * 10000) / 10000 : null;
        if (wid == null && len == null && wpm2 == null) continue;
        const lk = legendKey(inv); if (wpm2 != null && lk && !kgBy.has(lk)) kgBy.set(lk, wpm2);
        got.push({ inv, desc: legend.get(lk) || "", wid, len, wpm2, sheet: true, src, _lk: lk });
      }
      for (const it of got) {
        if (it.wpm2 == null && it._lk && kgBy.has(it._lk)) it.wpm2 = kgBy.get(it._lk); delete it._lk;
        const exp = sheetKgExpected(it.desc);
        if (exp && it.wpm2 && Math.abs(it.wpm2 - exp) > 0.15 * exp) { it.odd = exp; if (!seenWarn.has(it.inv + "odd")) { seenWarn.add(it.inv + "odd"); warn.push(`${it.inv}: กก./ตร.ม. ${it.wpm2} ไม่ตรงกับความหนาใน Description (${it.desc} ≈ ${exp}) — ตรวจไฟล์ ${src}`); } }
        add(it); n++;
      }
      info.push({ name: sh.name, n });
      continue;
    }
    for (const g of readColorLegend(rows, hi)) { const d = cleanDesc(g.desc); if (d && !legend.some((x) => x.code === g.code)) legend.push({ ...g, desc: d, src }); }
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i] || []; const inv = U(r[col.inv]).replace(/\s+/g, "");
      if (!looksInv(inv)) continue;
      const desc = col.desc != null ? cleanDesc(r[col.desc]) : "";
      const fin = col.fin != null ? U(r[col.fin]).replace(/\s+/g, "") : "";
      let paint = col.paint != null ? num(r[col.paint]) : null; if (paint != null && paint >= 5) paint = Math.round(paint) / 1000;
      const it = { inv, desc, wpm: col.wpm != null ? num(r[col.wpm]) : null, len: col.len != null ? num(r[col.len]) : null, paint, src, ...(/^[A-Z0-9-]{1,8}$/.test(fin) && !/^(TBC|TBA|-)$/.test(fin) ? { fin } : {}) };
      if (it.wpm == null && it.len == null && it.paint == null) continue;   // แถวที่ยังไม่มีข้อมูล (เช่น น้ำหนัก SH) ไม่ช่วยอะไร
      n++; add(it);
    }
    info.push({ name: sh.name, n });
  }
  return { items: [...by.values()], warn, sheets: info, legend };
}
const FLABEL = { wpm: "Weight/M", len: "ความยาว", paint: "พื้นที่พ่นสี", wid: "กว้าง/แผ่น", wpm2: "กก./ตร.ม." };

// รวมหลายไฟล์ (เรียงไฟล์ใหม่ก่อน — ค่าแรกที่มีชนะ) → เหมือน readInvTakeOff
export function mergeInvTakeOff(results) {
  const by = new Map(); const warn = []; const legend = [];
  for (const r of results || []) {
    for (const w of r.warn || []) warn.push(w);
    for (const g of r.legend || []) if (!legend.some((x) => x.code === g.code)) legend.push(g);   // ไฟล์ใหม่ก่อน = ชนะ
    for (const it of r.items || []) {
      const o = by.get(it.inv); if (!o) { by.set(it.inv, { ...it }); continue; }
      for (const f of ["wpm", "len", "paint", "wid", "wpm2"]) if (o[f] == null && it[f] != null) o[f] = it[f];
      if (!o.desc && it.desc) o.desc = it.desc;
      if (!o.fin && it.fin) o.fin = it.fin;
    }
  }
  return { items: [...by.values()], warn, legend };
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
    if (!m) return { ...it, status: "new", set: { wpm: it.wpm ?? null, len: it.len ?? null, paint: it.paint ?? null, wid: it.wid ?? null, wpm2: it.wpm2 ?? null, desc: it.desc || null, ...(it.fin ? { fin: it.fin } : {}) }, cur: null };
    const set = {}; let chg = false, fill = false;
    for (const [f, k] of [["wpm", "weight_per_m"], ["len", "length_mm"], ["paint", "paint_m2m"], ["wid", "width_mm"], ["wpm2", "weight_per_m2"]]) {
      const was = n(m[k]); if (it[f] == null) continue;
      if (was == null) { set[f] = it[f]; fill = true; } else if (diff(it[f], was)) { set[f] = it[f]; chg = true; }
    }
    if (!T(m.description) && it.desc) { set.desc = it.desc; fill = true; }
    if (it.fin && U(m.finish) !== it.fin) { set.fin = it.fin; if (T(m.finish)) chg = true; else fill = true; }   // ★ รหัสสีของ INV
    return { ...it, status: chg ? "change" : fill ? "fill" : "same", set, cur: m };
  });
}

// ★ 2026-12-01 ผู้ใช้: "ตอนนำเข้า take off ให้แยกโปรเจคให้เองได้ไหม"
//   รหัสโปรเจคของไฟล์ take-off: ชื่อไฟล์ขึ้นต้นรหัส (A10035-TW-INV-M40 · A10041 TW-INV-M2 · A10042-PMU-INV-M02)
//   CENTRE- / STOCK- = Center Stock ("CENTER") · ชื่อไฟล์ไม่บอก → หาในหัวไฟล์ 6 แถวแรก ("A10035-TW-INV-M40" มุมขวาบน) · ไม่เจอ = null
export function takeOffCode(fileName, sheets) {
  const f = U(String(fileName || "").split(/[\/]/).pop());
  if (/^(CENTRE|CENTER|STOCK)\b/.test(f) || /STANDARD\s*DIE|\(CENT(RE|ER)\)/.test(f)) return "CENTER";   // ★ 2026-12-02 Standard Die (Center).xlsx
  let m = /^([A-Z]\d{5})(?=[^0-9]|$)/.exec(f); if (m) return m[1];
  for (const sh of sheets || []) for (const r of (sh.rows || []).slice(0, 6)) for (const c of r || []) {
    m = /^([A-Z]\d{5})[-_ ]*(TW|US|AU|PMU|VMU)?[-_ ]*INV\b/.exec(U(c)); if (m) return m[1];
    if (/^(CENTRE|STOCK)[-_ ]*(TW[-_ ]*)?INV\b/.test(U(c))) return "CENTER";
    if (/^\d*\s*CENT(RE|ER)\s+STOCK$|^MAT\s*CODE\s*:\s*STANDARD\s*DIE$/.test(U(c))) return "CENTER";
  }
  return null;
}
// รหัสไฟล์ → โปรเจคในระบบ (รหัสโปรเจค A10035-US / SIM-A10035 = แกน A10035) · หลายโปรเจคใช้รหัสเดียวกัน → โปรเจคที่เปิดอยู่ก่อน แล้วค่อยตัวที่ไม่ใช่ SIM-
//   → { id: uuid | null (Center Stock) | "" (หาไม่เจอ), cands: [{ id, code, name }] }
export function takeOffTarget(code, projects, currentId = null) {
  if (code === "CENTER") return { id: null, cands: [] };
  const core = (s) => (/([A-Z]\d{5})/.exec(U(s)) || [])[1] || "";
  const cands = code ? (projects || []).filter((p) => core(p.code) === code).map((p) => ({ id: p.id, code: p.code, name: p.name || "" })) : [];
  if (!cands.length) return { id: code ? "" : currentId || "", cands };
  const pick = cands.find((p) => p.id === currentId) || cands.find((p) => !/^SIM-/i.test(p.code)) || cands[0];
  return { id: pick.id, cands };
}

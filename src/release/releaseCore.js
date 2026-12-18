// ══════════════════════════════════════════════════════════════════════════
// ปล่อยงานแบบใหม่ (2026-10-13) — แกนข้อมูล (ไม่มี UI / ไม่แตะฐานข้อมูล)
//   ① สร้าง Release  ② ลง Address & Unit  ③ อัพ PDF แผง/ซับ/พาร์ท → สร้าง BOM  ④ บันทึก
//   ระบบนับแผงต่อแบบ · แตก BOM ทั้งใบ · เทียบ PDF กับ BOM เดิมในระบบ แล้วเตือนค่าที่ไม่ตรง/ผิด
// รูปแบบรายการใน BOM: [kind, code, qty, rev?, chg?]   kind = "sub" | "part" | "hw"   chg "ยกเลิก" = ข้าม
// ══════════════════════════════════════════════════════════════════════════

export const KERF = 5;
export const NC = (s) => String(s || "").trim().toUpperCase().replace(/\s+/g, " ");
export const ncmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
export const near = (a, b, t = 0.01) => a != null && b != null && Math.abs(a - b) <= t;
export const fnum = (v) => { const n = parseFloat(v); return isNaN(n) ? null : n; };
export const isStar = (code) => /\*$/.test(String(code || "").trim());
const clone = (o) => JSON.parse(JSON.stringify(o || {}));
// ★ 2026-11-30 ไม่เจอตรงตัว → ลองตัวอักษรท้ายเบอร์ที่เขียนติด / เว้นวรรค: "AP2-416A" (BOM ของซับ SAAP2-098) = "AP2-416 A" (แบบพาร์ท) · ไม่แตะเบอร์ที่มีดาว (Site Item)
const gluedAlt = (n) => { let m = /^(.*\d)([A-Z])$/.exec(n); if (m) return `${m[1]} ${m[2]}`; m = /^(.*\d) ([A-Z])$/.exec(n); return m ? m[1] + m[2] : null; };
// ★ 2026-11-30 คลังมีเบอร์คู่ "AP2-416A" (สร้างจาก BOM ซับ · ยังไม่มีวัสดุ) กับ "AP2-416 A" (จากแบบพาร์ท · มี INV / แผ่นคลี่) → เติมช่องที่ว่างของแต่ละตัวจากอีกตัว
//   (ไม่ทับค่าที่มีอยู่แล้ว) · แก้ parts ในที่ · คืน { pairs: คู่ที่เจอ, parts }
export function mergeGluedTwins(parts) {
  const out = []; if (!parts) return { pairs: out, parts };
  const byNC = new Map(Object.keys(parts).map((k) => [NC(k), k]));
  for (const k of Object.keys(parts)) {
    const alt = gluedAlt(NC(k)); const k2 = alt ? byNC.get(alt) : null; if (!k2 || k2 === k) continue;
    const a = parts[k], b = parts[k2];
    for (const f of ["d", "l", "h", "m", "binv", "bm", "bw", "bh", "f", "rev"]) if ((a[f] == null || a[f] === "") && b[f] != null && b[f] !== "") a[f] = b[f];
    if (!out.some((x) => x.includes(k))) out.push([k, k2]);
  }
  return { pairs: out, parts };
}
// ★ 2026-12-02 เล่นซ้ำ Release จริง A10035: เบอร์มีดาว (Site Item / ส่งไซต์ "CA06-001 A*" · ซับ "SAVE01-083*") = ชิ้นเดียวกับเบอร์ไม่มีดาว แต่ถูกเก็บเป็นอีกเบอร์
//   (สร้างจากบรรทัดใน BOM แผง — มีแค่ชื่อ / ยาว) → ไม่มี INV / แผ่นคลี่ / BOM ซับ ทั้งที่เบอร์ไม่มีดาวมีครบจากแบบ → ตรวจก่อนปล่อยหยุด (cutNoInv / subNoBom) ปล่อยแผงไม่ได้
//   → เติมช่องที่ว่างของเบอร์มีดาวจากเบอร์ไม่มีดาว (ไม่ทับค่าที่มีอยู่ เช่นความยาวในบรรทัดของแผง) · ซับมีดาวที่ไม่มีลูก = ใช้ลูกของซับไม่มีดาว · แก้ในที่ · คืน bom เดิม
export function fillStarFromBase(bom) {
  if (!bom) return bom;
  const base = (k) => String(k).replace(/\*$/, "").trim();
  for (const [k, p] of Object.entries(bom.parts || {})) {
    if (!isStar(k) || !p) continue; const bk = findKey(bom.parts, base(k)); const b = bk && bk !== k ? bom.parts[bk] : null; if (!b) continue;
    for (const f of ["m", "binv", "bm", "bw", "bh", "h", "l", "md", "mat"]) if ((p[f] == null || p[f] === "") && b[f] != null && b[f] !== "") p[f] = b[f];
    if (!p.f && b.f) { p.f = b.f; if (b.ff) p.ff = 1; }
    if (b.k === "hw" && p.k !== "hw") p.k = "hw";
  }
  for (const [k, s] of Object.entries(bom.subs || {})) {
    if (!isStar(k) || !s || (s.items && s.items.length)) continue; const bk = findKey(bom.subs, base(k)); const b = bk && bk !== k ? bom.subs[bk] : null; if (!b || !(b.items || []).length) continue;
    s.items = clone(b.items); if (b.full && !s.full) s.full = clone(b.full); if (s.l == null && b.l != null) s.l = b.l; s.fromBase = bk;
  }
  return bom;
}
export const findKey = (obj, c) => { if (!obj || !c) return null; if (obj[c]) return c; const n = NC(c); const keys = Object.keys(obj); const k = keys.find((x) => NC(x) === n); if (k) return k; const alt = gluedAlt(n); return alt ? keys.find((x) => NC(x) === alt) || null : null; };
// ★ 2026-11-03 รุ่น (revision) ของเบอร์: "HZ02-025 A" = เบอร์ HZ02-025 รุ่น A · ผู้ใช้: "ถ้ามีตัวชื่อเหมือนกันอยู่ ให้เลือกตัวที่ revise ล่าสุด"
//   baseOf = เบอร์ไม่รวมตัวรุ่น/ดาว · revRank = A=1 … Z=26 (ไม่มี = 0) · findLatest = คีย์ของเบอร์เดียวกันที่รุ่นสูงสุด (รุ่นเท่ากัน = ตัวที่ตรงตัวสะกด)
const REV_RE = /^(.*?)\s+([A-Z])(\*?)$/;
export const baseOf = (c) => { const n = NC(c).replace(/\*$/, ""); const m = REV_RE.exec(n); return m ? m[1] : n; };
// Rev ของแบบ: ช่อง REV. ของแถวในตาราง (ถ้าไม่ใช่ "-") → ไม่มี = ช่อง REV. ในกรอบชื่อแบบ · "" = ยังไม่มี Rev
export const dwgRev = (d) => { const t = (d && d.title) || {}; const c = (v) => { const x = String(v ?? "").trim().toUpperCase(); return x && x !== "-" && x !== "—" ? x : ""; }; return c(t["REV."]) || c(t.SHEET_REV); };
export const revLetter = (c) => { const m = REV_RE.exec(NC(c).replace(/\*$/, "")); return m ? m[2] : ""; };
// ★ 2026-11-17 ผู้ใช้ยืนยัน: ตัวอักษรท้ายเบอร์ ("MFA183-5001 A") เป็น "ส่วนของเบอร์" ไม่ใช่ Rev — A กับ B คือคนละชิ้น · Rev จริงอยู่ที่ช่อง REV. ในแบบ
//   เดิม (2026-11-03) ถือว่าเป็น Rev: มี "X B" แล้ว = ซ่อน / ไม่รับ "X A" และ BOM ที่เขียน "X A" ถูกเปลี่ยนไปปล่อย "X B" → ผิดเมื่อ A กับ B เป็นคนละชิ้น
//   ตอนนี้: findLatest = เบอร์ตรงตัวเท่านั้น · ยกเว้นเบอร์ที่เขียนมา "ไม่มีตัวอักษรท้าย" (ใบปะหน้าเขียน "MFA183-5001") และในชุดนั้นมีเบอร์ฐานนี้ตัวเดียว → ใช้ตัวนั้น
export function findLatest(obj, c) {
  if (!obj || !c) return null;
  const exact = findKey(obj, c); if (exact) return exact;
  if (REV_RE.test(NC(c).replace(/\*$/, ""))) return null;            // เขียนตัวอักษรท้ายมาแล้ว แต่ไม่มีตัวนั้น → ไม่เดาเป็นตัวอื่น
  const b = baseOf(c); const fam = Object.keys(obj).filter((k) => baseOf(k) === b);
  return fam.length === 1 ? fam[0] : null;
}
// รุ่นที่ใหม่กว่า "ของเบอร์เดียวกัน" ที่มีอยู่แล้ว (ไว้เตือน/ข้ามไฟล์รุ่นเก่า) → คีย์ หรือ null
export const newerRevOf = (_obj, _c) => null;   // ★ 2026-11-17 ตัวอักษรท้ายเบอร์ไม่ใช่ Rev → ไม่มี "รุ่นใหม่กว่า" ของเบอร์อื่น (ไฟล์ที่วางไม่ถูกข้าม / ไม่ถูกสลับเบอร์)
export const nf = (n, d = 0) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const nlen = (n) => (n == null || n === "" ? "" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 }));

// ── Category ตามกติกาเบอร์ (ตรงไฟล์ Excel จริง 1,042/1,042) ──
export const CATS = ["MACHINING PART", "BENDING PART", "STEEL PART", "SUB-ASSEMBLY PART", "SUB-ASSEMBLY BY ENCLOS", "GLASS", "FASTENER & GASKET", "VENT"];
export const QR_CATS = new Set(["MACHINING PART", "BENDING PART", "STEEL PART", "SITE ITEM"]);   // พาร์ทที่ผลิตเอง = มี QR (Site Item = ชิ้นที่มี * ส่งไปไซต์ แต่ยังผลิตเอง)
export const PROCS = ["พับ", "เชื่อม", "ยิง", "Site Item"];   // ลำดับแสดงผล: พับ · เชื่อม · ยิง · Site Item
// หมวดอัตโนมัติ (ปุ่ม Auto): เบอร์ที่มี * = SITE ITEM · ที่เหลือตามรหัสเบอร์ (ruleCatBase)
export function ruleCat(code, kind, inv = "") {
  if (kind !== "sub" && kind !== "enclos" && isStar(code)) return "SITE ITEM";
  return ruleCatBase(code, kind, inv);
}
// ★ 2026-12-11 ผู้ใช้: "ดูที่หมวดหมู่ในใบ Take Off" — INV บอกว่าวัสดุอยู่ Take Off หมวดไหน (PRJ-TW-INV-K01 = Galvanized · D = Alum Panel · ST = Steel)
//   เบอร์ FS… ที่เป็น galvanized backpan (INV KA / KB / KD) = แผ่นพับ → งานพับ (ไม่ใช่งานเหล็ก) · INV แผ่นอลู D… = งานพับ · INV ST / FS = งานเหล็ก
//   ไม่มี INV / INV กลุ่มอื่น (extrusion AL / E / S …) → ใช้กฎเบอร์ตามเดิม
export const invGroup = (inv) => { const v = NC(inv || ""); const m = /-([A-Z]+)\d/.exec(v) || /^([A-Z]+)\d/.exec(v); return m ? m[1] : ""; };
export function invCat(inv) {
  const g = invGroup(inv); if (!g) return null;
  if (/^K/.test(g) || /^D[A-Z]?$/.test(g)) return "BENDING PART";
  if (g === "ST" || g === "FS") return "STEEL PART";
  return null;
}
// ★ 2026-12-11 ผู้ใช้: "งานพับ ทำไมมาอยู่ machine" (MFA183-5001 A = ช่องพับ AA5052 แต่ขึ้น MACHINING PART)
//   บางโปรเจคเติม "M" หน้าเบอร์ทั้งโปรเจค (MAL / MAT / MFA / MSAAT …) → ตัด M ออกก่อนดูหมวด เมื่อที่เหลือเป็นหมวดพับ / เหล็ก / ซับ
export const stripPrjM = (c) => (/^M(SF|AP|SP|FA|FS|SAAL|SAAP|SASF)/.test(c) ? c.slice(1) : c);
export function ruleCatBase(code, kind, inv = "") {
  const c = stripPrjM(NC(code));
  if (kind === "sub") return "SUB-ASSEMBLY PART";
  if (kind === "enclos") return "SUB-ASSEMBLY BY ENCLOS";
  if (kind === "hw") return "FASTENER & GASKET";
  if (c.startsWith("GL")) return "GLASS";
  if (c.startsWith("UA-")) return "VENT";
  if (c.startsWith("HP")) return "FASTENER & GASKET";
  if (c.startsWith("R&D")) return "FASTENER & GASKET";   // R&D-xxx = ของจัดซื้อ/ซิลิโคน/ปะเก็น/อะแดปเตอร์กระจก (เช่น R&D-ACS800, R&D-AA-17) ไม่ผลิตเอง ไม่ต้องมี QR / PDF
  { const ic = kind !== "sub" && kind !== "enclos" && kind !== "hw" ? invCat(inv) : null; if (ic) return ic; }   // หมวดใน Take Off ก่อนกฎเบอร์
  if (/^(SF|AP|SP|FA)/.test(c)) return "BENDING PART";
  if (c.startsWith("FS")) return "STEEL PART";
  return "MACHINING PART";
}
// งานของซับ (1 ซับมีได้หลายงาน เก็บเป็น "เชื่อม, ยิง")
export function ruleProc(code) {
  const c = stripPrjM(NC(code));
  if (isStar(c)) return "Site Item";
  if (/^SAAL/.test(c)) return "เชื่อม";
  if (/^(SAAP|SASF)/.test(c)) return "พับ";
  return "ยิง";
}
export const procList = (v) => String(v || "").split(/\s*,\s*/).filter(Boolean);
// แถวใน BOM ของ PDF → ชนิด
// ★ 2026-12-10 ผู้ใช้: "สกรูมันไม่ไปอยู่ในหมวด Fastener" (A10042-US M-008: 402W / 403N / A26 ลูกใหม่ของซับจากแบบ → ลงเป็นพาร์ท = MACHINING PART)
// ชนิดของลูกใหม่ที่อ่านจากตาราง BOM ในแบบ (แถวในตารางไม่บอกชนิด):
//   1) ชนิดที่รู้อยู่แล้ว — ใบนี้ / ใบอื่นของโปรเจคเดียวกัน (bom.parts[code].k) · 2) เบอร์ซับ (SA… / มีในซับ) · 3) คำอธิบายเป็นสกรู / น็อต / แหวน / ยาง ฯลฯ และไม่มีความยาว = อุปกรณ์
//   ไม่เข้าข้อไหน = "" (ให้ผู้เรียกใช้ค่าเดิม = พาร์ท)
export const HW_DESC = /\b(SCREWS?|NUTS?|WASHERS?|BOLTS?|RIVETS?|ANCHORS? BOLTS?|GASKETS?|TAPES?|SEALANT|SILICONE|SETTING BLOCKS?|INSERTS?|STUDS?|PINS?)\b/i;
export function childKindOf(row, plans = []) {
  if (!row || !row.code) return "";
  if (row._k) return row._k;
  const c = String(row.code).trim();
  if (/^M?SA/i.test(NC(c))) return "sub";
  for (const p of plans) {
    const b = p && (p.bom || (p.plan && p.plan.bom)); if (!b) continue;
    if (findKey(b.subs || {}, c)) return "sub";
    const k = findKey(b.parts || {}, c); const pk = k && b.parts[k].k;
    if (pk === "hw" || pk === "part") return pk;
  }
  const L = Number(row.len);
  if (HW_DESC.test(String(row.desc || row.d || "")) && !(L > 0)) return "hw";
  return "";
}
// ★ 2026-12-10 ผู้ใช้: "ถ้ามีปัญหาอยู่ผิดที่อีก ให้ย้ายได้" — อุปกรณ์ (hw) ที่อ่านผิด → ย้ายกลับเป็นพาร์ทผลิตเองได้ (เดิมย้ายหมวดได้แค่พาร์ท → FASTENER)
// เปลี่ยนชนิดเบอร์ใน BOM ของใบ: bom.parts[code].k + ลูกในแผง / ซับ (items / full) · คืน bom ใหม่ (ไม่แก้ของเดิม) · ไม่มีอะไรเปลี่ยน = bom เดิม
export function setPartKind(bom, codes, kind) {
  if (!bom || !codes || !codes.length || (kind !== "hw" && kind !== "part")) return bom;
  const want = new Set(codes.map((c) => NC(c))); let changed = false;
  const parts = { ...(bom.parts || {}) };
  for (const k of Object.keys(parts)) if (want.has(NC(k)) && (parts[k].k || "part") !== kind) { parts[k] = { ...parts[k], k: kind, ...(kind === "hw" && !parts[k].u ? { u: "pcs." } : {}) }; changed = true; }
  const fixRows = (rows) => { let ch = false; const out = (rows || []).map((it) => { if (Array.isArray(it) && (it[0] === "part" || it[0] === "hw") && it[0] !== kind && want.has(NC(it[1]))) { ch = true; const n = [...it]; n[0] = kind; return n; } return it; }); return ch ? (changed = true, out) : rows; };
  const fixCol = (col) => { const out = {}; for (const [k, v] of Object.entries(col || {})) { const items = fixRows(v.items); const full = v.full ? fixRows(v.full) : v.full; out[k] = items !== v.items || full !== v.full ? { ...v, items, ...(v.full ? { full } : {}) } : v; } return out; };
  const panels = fixCol(bom.panels), subs = fixCol(bom.subs);
  return changed ? { ...bom, parts, panels, subs } : bom;
}
export function guessKind(row) {
  const c = NC(row.code);
  if (/^SA/.test(c)) return "sub";
  if (row.qty_unit) return "hw";
  if (!row.len && !row.fin && !/^GL/.test(c)) return "hw";
  return "part";
}

// ══ อ่าน PDF แบบ shop drawing (text PDF — ไม่ใช่สแกน) ด้วยตำแหน่งคำ ══
//   แผง: ตาราง "UAxxxx BILL OF MATERIALS" · ซับ: หัวกระดาษ + BOM · พาร์ท: หัวกระดาษ PART NO./LENGTH/INV.CODE/DEVELOP
// นิ้วแบบเศษส่วน → มม. (ปัด 0.1) · ไม่ใช่รูปแบบนิ้ว = null (ตัวเลขธรรมดาถือเป็นมม. ตามเดิม)
export function inchToMm(v) {
  const t = String(v ?? "").trim().replace(/[″”]/g, '"').replace(/[′’]/g, "'"); if (!t) return null;
  // ฟุต-นิ้ว: 16'-2" · 7'-11 1/2" · 8'-0" · 3'-5 1/2"  (★ 2026-11-10 แบบซับ US)
  const ft = /^(\d+)'\s*-?\s*(?:(\d+)(?:\s+(\d+)\/(\d+))?|(\d+)\/(\d+))?\s*"?$/.exec(t);
  if (ft) { const inch = (+ft[2] || 0) + (ft[3] ? +ft[3] / +ft[4] : 0) + (ft[5] ? +ft[5] / +ft[6] : 0); return Math.round((+ft[1] * 12 + inch) * 25.4 * 10) / 10; }
  const m = /^(?:(\d+(?:\.\d+)?)(?:\s+|\s*-\s*))?(\d+)\s*\/\s*(\d+)\s*"?$/.exec(t) || (/^(\d+(?:\.\d+)?)\s*"$/.exec(t) ? [null, t.replace(/"/, ""), "0", "1"] : null);
  if (!m) return null;
  const whole = m[1] ? parseFloat(m[1]) : 0, num = +m[2], den = +m[3]; if (!den) return null;
  return Math.round((whole + num / den) * 25.4 * 10) / 10;
}
// ★ 2026-11-11 ความยาวน่าสงสัย: ตัวอ่านรุ่นก่อน 10/11/2569 อ่านความยาวแบบฟุต-นิ้ว (3'-5 1/2") ได้แค่เลขฟุตตัวหน้า → เก็บเป็น 3 มม.
//   ค่าที่เป็นจำนวนเต็ม 1–40 จึงน่าจะเป็น "จำนวนฟุต" ไม่ใช่มม. (ชิ้นงานจริงสั้นขนาดนี้และลงตัวพอดีมีน้อย) — ให้คนตรวจ ไม่แก้เอง
// ★ 2026-12-04 ผู้ใช้: "ต่อเลย" (ตรวจ 8 เบอร์กับแบบจริง = ชิ้นสั้นจริงทุกเบอร์) — เบอร์ที่คลังมีแบบที่เก็บ "หลัง" แก้ตัวอ่านฟุต-นิ้ว
//   (e.at ≥ 11/11/2569) = ความยาวมาจากตัวอ่านใหม่แล้ว → ไม่ต้องเตือนในคลัง / หน้า Release (ตอนอัปแบบยังเตือนให้ดูทีละไฟล์เหมือนเดิม)
const FT_FIX_AT = Date.parse("2026-11-11T00:00:00+07:00");
export const lenFromNewReader = (e) => { const t = e && e.path && e.at ? Date.parse(e.at) : NaN; return Number.isFinite(t) && t >= FT_FIX_AT; };
// ★ 2026-12-04 ผู้ใช้: "ต่อเลย" — เบอร์ที่ไม่มีแบบให้ตัวอ่านเทียบ (แบบ AU / ไม่มีไฟล์) → คนเปิดแบบดูแล้วกด "ยืนยันความยาว"
//   เก็บในแถว LIB: lenOk = { เบอร์: ความยาวที่ยืนยัน } · ความยาวเปลี่ยนภายหลัง = ยืนยันเดิมไม่นับ (เตือนใหม่)
export const lenConfirmed = (lenOk, code, l) => { if (!lenOk) return false; const k = Object.keys(lenOk).find((x) => NC(x) === NC(code)); return k != null && Number(lenOk[k]) === Number(l); };
export const suspectLen = (l) => { const n = Number(l); return Number.isFinite(n) && n >= 1 && n <= 40 && Math.abs(n - Math.round(n)) < 1e-9; };
// ★ 2026-11-11 แถวที่ปล่อยแล้วซึ่งยังเก็บความยาว / วัสดุ "ค่าเดิม" ไม่ตรงกับใบหลัก (หลัง Modify / เปลี่ยนวัสดุ / แก้ความยาวที่อ่านผิด)
//   คืน [{ id, lot, code, kind, qty, len:{from,to}|null, mat:{from,to}|null, toLen, toInv }] — พาร์ท: ความยาว + วัสดุ · ซับ: ความยาว
export function staleReleasedRows(need, lots) {
  const eq = (a, b) => String(a || "").trim().toUpperCase() === String(b || "").trim().toUpperCase();
  const pBy = new Map(need.parts.map((x) => [NC(x.code), x])), sBy = new Map(need.subs.map((x) => [NC(x.code), x]));
  const out = [];
  for (const L of lots || []) {
    if (L.hwOnly) continue;
    for (const r of L.rows || []) {
      if (r.mod_cancelled_at || r.kind === "panel") continue;
      const sub = r.kind === "subassembly"; const p = (sub ? sBy : pBy).get(NC(r.code)); if (!p || p.cancelled) continue;
      const toLen = Number(p.l) > 0 && !suspectLen(p.l) ? Number(p.l) : null, cur = Number(r.length_mm) || 0;   // ความยาวในใบหลักที่ยังน่าสงสัย (เลขฟุต) = ไม่เอาไปเขียนทับแถวที่ปล่อยแล้ว
      const len = toLen != null && Math.abs(cur - toLen) > 0.05 ? { from: cur || null, to: toLen } : null;
      const toInv = !sub && String(p.inv || "").trim() ? String(p.inv).trim().toUpperCase() : "";
      const mat = toInv && !eq(r.material, toInv) ? { from: r.material || "", to: toInv } : null;
      if (len || mat) out.push({ id: r.id, lot: L.no, code: r.code, kind: sub ? "sub" : "part", qty: Number(r.qty) || 0, len, mat, toLen: toLen ?? (cur || null), toInv: toInv || r.material || "", uw: r.unit_weight ?? null });
    }
  }
  return out;
}
// ★ 2026-12-01 ผู้ใช้: "เอามาจาก แบบ" — ขนาดแผง (กว้าง × สูง) จากแบบแผง → คิดตารางเมตรงานประกอบ / แพ็ก (หน้า กำลังการผลิต)
//   แบบ US (A10035): "UNIT DIM. WIDTH = 3'-0 5/8"" · "UNIT DIM. HEIGHT= 10'-3"" (มีคำบอกกว้าง / สูง)
//   แบบ A10036: "UNIT DIM= [1676.4]" (มม. ในวงเล็บ · ไม่บอกกว้าง / สูง) → ข้อความแนวนอน = กว้าง · แนวตั้ง = สูง
//   ค่าเดียวกันหลายจุด / หลายค่า = เอาค่ามากสุด (ขนาดรวมของแผง) · แบบที่ไม่มีป้าย UNIT DIM (AU / VMU) = ไม่มีขนาด
export function unitDimMm(v) {
  const t = String(v ?? "").trim(); if (!t) return null;
  const br = /\[\s*(\d+(?:\.\d+)?)\s*\]/.exec(t); if (br) return Number(br[1]);
  const ft = inchToMm(t.replace(/\s*\[.*$/, "").trim()); if (ft != null) return ft;
  const n = /^(\d{3,5}(?:\.\d+)?)\s*(mm\.?)?$/i.exec(t); return n ? Number(n[1]) : null;
}
// items = [{ str, angle }] (ข้อความในแบบ + มุมของข้อความ) → { w, h } (มม.) | null
export function unitDimsOf(items) {
  const w = [], h = [];
  for (const it of items || []) {
    const m = /UNIT\s*DIM\.?\s*(WIDTH|HEIGHT)?\s*=\s*(.+)$/i.exec(String(it.str || "")); if (!m) continue;
    const v = unitDimMm(m[2]); if (!(v > 0)) continue;
    const a = Math.abs(Number(it.angle) || 0) % 180; const vertical = a > 45 && a < 135;
    ((m[1] ? /^H/i.test(m[1]) : vertical) ? h : w).push(v);
  }
  return w.length || h.length ? { w: w.length ? Math.max(...w) : null, h: h.length ? Math.max(...h) : null } : null;
}
// ★ 2026-12-04 ผู้ใช้: "อ่าน pdf ได้ทุกไฟล์ ไม่ว่าจะมีกี่แบบกี่หน้า ใน 1 ไฟล์" — ตัวอ่านแยกเป็นรายหน้า (readShopPage)
//   readShopPdf = หน้าแรก (เหมือนเดิม · ชุดทดสอบ reader-check ใช้ตัวนี้) · readShopPdfAll = ทุกหน้า → แบบละรายการ (ดู mergePdfPages)
const PDF_OPTS = { isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false };
export async function readShopPdf(pdfjsLib, data, fileName) {
  const doc = await pdfjsLib.getDocument({ data, ...PDF_OPTS }).promise;
  try { const d = await readShopPage(pdfjsLib, doc, 1, fileName); delete d._nameCode; return d; } finally { try { doc.destroy(); } catch { /* ignore */ } }
}
export async function readShopPdfAll(pdfjsLib, data, fileName) {
  const doc = await pdfjsLib.getDocument({ data, ...PDF_OPTS }).promise;
  try {
    const n = doc.numPages || 1;
    if (n <= 1) { const d = await readShopPage(pdfjsLib, doc, 1, fileName); delete d._nameCode; return [d]; }
    const pages = [];
    for (let p = 1; p <= n; p++) {
      try { const d = await readShopPage(pdfjsLib, doc, p, fileName); d.page = p; pages.push(d); }
      catch (e) { pages.push({ file: fileName, kind: "unknown", code: "", title: {}, bom: [], page: p, _nameCode: true, warn_read: [`อ่านหน้า ${p} ไม่ได้: ${e?.message || e}`] }); }
    }
    return mergePdfPages(pages, n);
  } finally { try { doc.destroy(); } catch { /* ignore */ } }
}
// หลายหน้าในไฟล์เดียว → แบบละรายการ:
//   · หน้าที่ไม่มีหัวกระดาษ/ตาราง (ปก · หมายเหตุ · รูปอย่างเดียว) = ข้าม
//   · หน้าที่มีตารางแต่ไม่มีเบอร์ (ตาราง BOM ต่อจากหน้าก่อน) = รวมเข้ากับแบบหน้าก่อน
//   · เบอร์เดียวกันหลายหน้า (SHEET 1 OF 2 · 2 OF 2) = แบบเดียว · ตารางลูกต่อกัน (หน้าซ้ำทั้งตาราง = ไม่นับซ้ำ)
//   ไม่มีหน้าไหนอ่านได้เลย = คืนหน้าแรกแบบเดิม (ให้หน้าจอเตือน "อ่านไม่ได้" เหมือนไฟล์หน้าเดียว)
// แบบที่ตรงกับรายการในคลัง จากผลอ่านไฟล์ที่เก็บไว้ (ไฟล์หลายหน้า = หลายแบบ)
//   เบอร์ตรง → ใช้ · ไม่ตรง: ไฟล์หน้าเดียว = แบบเดียวในไฟล์ (เหมือนเดิม) · ไฟล์หลายหน้า = แบบที่อยู่หน้าเดียวกับที่จำไว้ (ห้ามเดาแบบแรกของไฟล์)
export function docOfFile(docs, code, page, kind) {
  const all = docs || []; const L = kind ? all.filter((y) => y.kind === kind) : all;
  const hit = L.find((y) => NC(y.code) === NC(code)); if (hit) return hit;
  if (all.length <= 1) return L[0];
  const pg = Number(page) || 1;
  return L.find((y) => (y.page || 1) === pg || (y.pages || []).includes(pg));
}
const bomSig = (b) => JSON.stringify((b || []).map((r) => [r.code, r.qty, r.len, r.ht]));
export function mergePdfPages(pages, nPages) {
  const out = []; const byKey = new Map();
  const add = (into, d) => {
    if (d.bom && d.bom.length && bomSig(d.bom) !== bomSig(into.bom)) {
      const have = new Set((into.bom || []).map((r) => bomSig([r])));
      const extra = d.bom.filter((r) => !have.has(bomSig([r])));
      into.bom = [...(into.bom || []), ...extra.map((r, i) => ({ ...r, item: (into.bom || []).length + i + 1 }))];
      if (into.kind === "part" && into.bom.length) into.kind = "sub";
    }
    for (const k of ["site", "hw", "units"]) if (d[k] && d[k].length) into[k] = [...(into[k] || []), ...d[k]];
    if (d.notes) into.notes = { ...(d.notes || {}), ...(into.notes || {}) };
    if (d.noteGen) into.noteGen = [...new Set([...(into.noteGen || []), ...d.noteGen])];
    for (const [k, v] of Object.entries(d.title || {})) if (v != null && v !== "" && (into.title[k] == null || into.title[k] === "")) into.title[k] = v;
    into.warn_read = [...(into.warn_read || []), ...(d.warn_read || []).map((w) => `หน้า ${d.page}: ${w}`)];
    into.pages = [...(into.pages || [into.page]), d.page];
  };
  for (const d of pages) {
    const empty = d.kind === "unknown" && d._nameCode && !(d.bom && d.bom.length);
    if (empty) continue;
    const prev = out[out.length - 1];
    if (d._nameCode && prev) { add(prev, d); continue; }   // ตารางต่อจากหน้าก่อน (ไม่มีหัวกระดาษ)
    const key = `${d.kind}|${String(d.code || "").toUpperCase()}`;
    if (!d._nameCode && byKey.has(key)) { add(byKey.get(key), d); continue; }
    const doc = { ...d, nPages };
    out.push(doc); if (!d._nameCode) byKey.set(key, doc);
  }
  if (!out.length) { const d = { ...pages[0], nPages }; delete d.page; out.push(d); }
  for (const d of out) { delete d._nameCode; if (d.pages && d.pages.length < 2) delete d.pages; }
  return out;
}
// ตราพิมพ์ของ CAD ในแบบ: "<ผู้พิมพ์> - <ด/ว/ปปปป> <ชม:นาที> <AM|PM>" → ข้อความเดิม (ตัดช่องว่างซ้ำ) · ไม่เจอ = ""
export function plotStampOf(texts) {
  for (const t of texts || []) { const m = /([A-Za-z][\w.]*)\s+-\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{1,2}:\d{2})\s*([AP]M)\b/i.exec(String(t || "")); if (m) return `${m[1]} - ${m[2]} ${m[3]} ${m[4].toUpperCase()}`; }
  return "";
}
// ★ 2026-12-09 เส้นแนวนอน (พิกัดเดียวกับ words) จากคำสั่งวาดของหน้า — ใช้หาแถวที่ถูกขีดฆ่าในตาราง BILL OF EXTRUSION
async function hLinesOf(pdfjsLib, page, vp) {
  const ol = await page.getOperatorList(); const O = pdfjsLib.OPS, U = pdfjsLib.Util;
  let ctm = [1, 0, 0, 1, 0, 0]; const st = []; const out = [];
  const P = (x, y) => U.applyTransform(U.applyTransform([x, y], ctm), vp.transform);
  const add = (p, q) => { if (Math.abs(p[1] - q[1]) < 0.8 && Math.abs(p[0] - q[0]) > 8) out.push({ x0: Math.min(p[0], q[0]), x1: Math.max(p[0], q[0]), y: (p[1] + q[1]) / 2 }); };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === O.save) st.push(ctm.slice());
    else if (fn === O.restore) ctm = st.pop() || ctm;
    else if (fn === O.transform) ctm = U.transform(ctm, a);
    else if (fn === O.paintFormXObjectBegin) { st.push(ctm.slice()); if (a && a[0]) ctm = U.transform(ctm, a[0]); }
    else if (fn === O.paintFormXObjectEnd) ctm = st.pop() || ctm;
    else if (fn === O.constructPath) {
      const [sub, co] = a; let k = 0, cur = null, start = null;
      for (const op of sub) {
        if (op === O.moveTo) { cur = start = P(co[k], co[k + 1]); k += 2; }
        else if (op === O.lineTo) { const q = P(co[k], co[k + 1]); if (cur) add(cur, q); cur = q; k += 2; }
        else if (op === O.curveTo) { cur = P(co[k + 4], co[k + 5]); k += 6; }
        else if (op === O.curveTo2 || op === O.curveTo3) { cur = P(co[k + 2], co[k + 3]); k += 4; }
        else if (op === O.rectangle) { const p1 = P(co[k], co[k + 1]), p2 = P(co[k] + co[k + 2], co[k + 1] + co[k + 3]); if (Math.abs(p1[1] - p2[1]) < 1.5) { const ym = (p1[1] + p2[1]) / 2; add([p1[0], ym], [p2[0], ym]); } k += 4; }
        else if (op === O.closePath) { if (cur && start) add(cur, start); cur = start; }
      }
    }
  }
  return out;
}
async function readShopPage(pdfjsLib, doc, pageNo, fileName) {
  const page = await doc.getPage(pageNo);
  // ★ 2026-12-08 ผู้ใช้ (A10042 MTG01-5001 ที่พิมพ์ย่อเป็น A3 · 1191×842 ตัวหนังสือ ~5.7 แทน ~12.6): ระยะห่างที่ใช้แยกคอลัมน์ / แถว ตั้งไว้ตามขนาดตัวหนังสือปกติ
  //   แบบที่พิมพ์ย่อ → ความยาวอ่านได้ครึ่งเดียว (16'-2" → "16") · แถวสกรู 202SD / 250SD หาย
  //   → ตัวหนังสือส่วนใหญ่ (ค่ากลาง) เล็กกว่า 7 = แบบพิมพ์ย่อ → ขยายให้ค่ากลางเป็น ~12.6 ก่อนอ่าน (ค่าในแบบเป็นตัวหนังสือ — ขยายแล้วค่าไม่เปลี่ยน)
  //   (แบบซับขนาดปกติ 1224×792 ตัวหนังสือ ~9.4 · แบบแผงเต็ม 2592×1728 ~12.6 → ไม่ขยาย)
  const vp1 = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const med = (() => { const z = tc.items.filter((it) => it.str && it.str.trim()).map((it) => { const t = pdfjsLib.Util.transform(vp1.transform, it.transform); return Math.hypot(t[2], t[3]); }).sort((a, b) => a - b); return z.length >= 20 ? z[z.length >> 1] : 0; })();
  //   ขยายเฉพาะแผ่นที่มีตาราง BILL OF EXTRUSION (แบบ MARKING / Site Item) — ลองขยายทุกแผ่นที่มีตาราง BILL OF … แล้ว ผลอ่านแบบจริงเปลี่ยน 1,168 แผ่น (ยังไม่ได้ตรวจว่าดีขึ้นหรือแย่ลง) → ยังไม่แตะ
  const hasBill = med > 0 && med < 7 && tc.items.some((it) => /BILL\s+OF\s+EXTRUSION/i.test(it.str || ""));
  const vp = hasBill ? page.getViewport({ scale: 12.6 / med }) : vp1;
  try { page.cleanup(); } catch { /* ignore */ }
  const words = [];
  const rawItems = [];   // ★ 2026-12-01 ข้อความทั้งก้อน + มุม (ขนาดแผง UNIT DIM)
  const noteItems = [];  // ★ 2026-12-07 ข้อความทั้งก้อน + ตำแหน่ง — หาโน้ตในแบบ (ทำสี / ของสำรอง) ตอนจบ (ดู noteBlocks / attachNotes)
  for (const it of tc.items) {
    const s = it.str; if (!s || !s.trim()) continue;
    if (/UNIT\s*DIM/i.test(s)) rawItems.push({ str: s, angle: Math.round((Math.atan2(it.transform[1], it.transform[0]) * 180) / Math.PI) });
    const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
    const size = Math.hypot(tx[2], tx[3]);
    const x = tx[4], base = tx[5], top = base - size * 0.78;
    const W = it.width * vp.scale || s.length * size * 0.5; const cw = W / s.length;
    noteItems.push({ s: s.trim().replace(/\s+/g, " "), x0: x, x1: x + W, base, size });
    let i = 0;
    for (const part of s.split(/(\s+)/)) {
      if (part.trim()) words.push({ text: part, x0: x + i * cw, x1: x + (i + part.length) * cw, top, size });
      i += part.length;
    }
  }
  const num = (v) => { const n = parseFloat(String(v).replace(/,/g, "")); return isNaN(n) ? null : n; };
  const out = { file: fileName, title: {}, bom: [], warn_read: [] };
  // ★ 2026-12-08 ผู้ใช้: Modify ต้องรู้ว่าใช้แบบชุดไหน → เก็บตราพิมพ์ของ CAD ("naluban.h - 11/11/2026 2:43 PM") = ใคร / วันเวลาที่พิมพ์แบบ (แยกชุด 11.11 กับ 11.23 ได้ แม้ชื่อไฟล์เหมือนกัน)
  { const pm = plotStampOf(noteItems.map((x) => x.s)); if (pm) out.plot = pm; }
  { const ud = unitDimsOf(rawItems); if (ud) { if (ud.w) out.title.UNIT_W = ud.w; if (ud.h) out.title.UNIT_H = ud.h; } }
  // ★ 2026-11-05 หัวกระดาษอีกแบบ (งาน US): "INV. CODE" มีเว้นวรรค → รวมเป็นคำเดียว · "PART NO." / "M.D." แยกคำก็รวมเหมือนกัน
  for (let i = 0; i < words.length; i++) {
    const w = words[i]; if (!/^INV\.?$/i.test(w.text)) continue;
    const j = words.findIndex((x) => x !== w && /^CODE:?$/i.test(x.text) && Math.abs(x.top - w.top) < 2 && x.x0 >= w.x1 - 1 && x.x0 - w.x1 < 12);
    if (j >= 0) { words[i] = { ...w, text: "INV.CODE", x1: words[j].x1 }; words.splice(j, 1); if (j < i) i--; }
  }
  // ★ 2026-11-10 แบบ "ตารางเบอร์หลายตัวในแผ่นเดียว" (CA01-001 A…AP) มีหัว PART NO./INV.CODE 3 ชุดเรียงกัน → ยึดชุดซ้ายสุด-บนสุดเป็นหลัก
  const invAll = words.filter((w) => /^INV\.?CODE$/i.test(w.text)).sort((a, b) => (Math.abs(a.top - b.top) < 2 ? a.x0 - b.x0 : a.top - b.top));
  const inv = invAll[0] || null;
  // ★ 2026-11-10 หัวกระดาษแบบซับ US (ไม่มี INV. CODE): "PART NO. | REV. | LENGTH | HEIGHT | NOTE | A | M.D." มุมบนซ้าย — A = ความยาวเป็นมม. (LENGTH เป็นฟุต-นิ้ว)
  const usHdr0 = !inv ? (() => { const a = words.find((w) => w.text === "A" && w.top < vp.height * 0.2 && words.some((x) => /^M\.D\.$/i.test(x.text) && Math.abs(x.top - w.top) < 2 && x.x0 > w.x1) && words.some((x) => x.text === "LENGTH" && Math.abs(x.top - w.top) < 2 && x.x1 < w.x0)); return a || null; })() : null;
  // ★ 2026-11-24 ผู้ใช้: "มีหลายแบบที่อ่านไม่ได้" — หัวกระดาษแบบสั้น "PART NO. | REV. | LENGTH | HEIGHT (WIDTH) | A" ไม่มีทั้ง M.D. และ INV.CODE (SP05-001 · SAST02-5001)
  //   → ยึดป้ายขวาสุดของแถวหัว (นับเฉพาะป้ายที่เรียงติดกัน ไม่ข้ามไปถึงหัวตาราง BOM ด้านขวา) แล้วอ่านค่าใต้ป้ายแบบเดียวกับหัว US
  const shortHdr = !inv && !usHdr0 ? (() => {
    const pn = words.find((w) => w.text === "PART" && w.top < vp.height * 0.2 && w.x0 < vp.width * 0.25 && words.some((x) => x.text === "NO." && Math.abs(x.top - w.top) < 2 && x.x0 > w.x0 && x.x0 - w.x1 < 8));
    if (!pn) return null;
    const line = words.filter((w) => Math.abs(w.top - pn.top) < 2 && w.x0 >= pn.x0).sort((a, b) => a.x0 - b.x0);
    let lastW = pn, hasLen = false;
    for (const w of line.slice(1)) { if (w.x0 - lastW.x1 > 45 || !/^(NO\.|REV\.?|LENGTH|HEIGHT|WIDTH|NOTE|[A-D])$/i.test(w.text)) break; if (/^LENGTH$/i.test(w.text)) hasLen = true; lastW = w; }
    return hasLen ? lastW : null;
  })() : null;
  const usHdr = usHdr0 || shortHdr;
  const anchor = inv || usHdr;
  if (anchor) {
    // ★ 2026-11-30 แบบที่พิมพ์ย่อสเกล (AL04-1008…1012: ตัวหนังสือหัวกระดาษ 3.2 pt แทน 6.68) แถวค่าห่างหัวแค่ ~6 pt → ระยะคงที่ (8–26 pt) ไม่เจอค่าเลย
    //   → ระยะทั้งหมดของหัวกระดาษคูณ sc ตามขนาดตัวหนังสือ · แบบขนาดปกติหรือใหญ่กว่า sc = 1 (ค่าเดิมทุกอย่าง)
    const sc = Math.min(1, anchor.size / 6.68);
    const labs = words.filter((w) => Math.abs(w.top - anchor.top) < 2 && (w.x0 <= anchor.x1 + 1 || (usHdr && /^M\.D\.$/i.test(w.text))) && !/BILL/i.test(w.text) && !/BILL OF MATERIALS/i.test(w.text)).sort((a, b) => a.x0 - b.x0);
    const cols = [];
    for (const w of labs) { if (/^(NO\.|NUMBER)$/.test(w.text) && cols.length && cols[cols.length - 1][0] === "PART") cols[cols.length - 1] = ["PART NO.", cols[cols.length - 1][1], w.x1]; else cols.push([w.text, w.x0, w.x1]); }
    let vals = words.filter((w) => w.top - anchor.top > 8 * sc && w.top - anchor.top < (shortHdr ? 18 : 26) * sc && w.x0 <= (usHdr ? Math.max(...labs.map((l) => l.x1)) + 40 * sc : anchor.x1 + 40 * sc));
    if (usHdr) {   // คำที่ติดกัน (ช่องว่าง < 6) = ค่าเดียวกัน เช่น "SHIP LOOSE" → รวมก่อนจัดคอลัมน์
      const m = []; for (const w of [...vals].sort((a, b) => a.top - b.top || a.x0 - b.x0)) { const L = m[m.length - 1]; if (L && Math.abs(L.top - w.top) < 3 && w.x0 - L.x1 < 6) { L.text += " " + w.text; L.x1 = w.x1; } else m.push({ ...w }); }
      vals = m;
    }
    // ค่าแต่ละคำ → คอลัมน์ที่ใกล้ที่สุด (เดิม: ทุกคอลัมน์ในระยะ 30 → คอลัมน์แคบที่ติดกันแย่งคำกัน เช่น "2" ของ 2 15/16 ไปโผล่ที่ REV.)
    const mids = cols.map(([, a, b]) => (a + b) / 2);
    const pick = cols.map(() => []);
    // หัวแบบ US: แบ่งคอลัมน์ด้วยเส้นกึ่งกลางระหว่างป้าย (ช่อง NOTE กว้าง ค่า "SHIP LOOSE" เริ่มซ้ายกว่าป้ายมาก)
    const bounds = usHdr ? cols.map(([, a], i) => (i ? (cols[i - 1][2] + a) / 2 : -1e9)) : null;
    for (const v of vals) {
      const cx = (v.x0 + v.x1) / 2; let bi = -1, bd = 1e9;
      if (bounds) { for (let i = 0; i < cols.length; i++) if (cx >= bounds[i] && (i + 1 >= cols.length || cx < bounds[i + 1])) { bi = i; bd = 0; } }
      else mids.forEach((m, i) => { const [, a, b] = cols[i]; const d = cx >= a - 3 && cx <= b + 3 ? 0 : Math.abs(cx - m); if (d < bd) { bd = d; bi = i; } });
      if (bi >= 0 && bd < 30 * sc) pick[bi].push(v);
    }
    // คำที่ต่อกันเป็นค่าเดียว (ช่องว่าง < 6) แต่ถูกแบ่งไปคนละคอลัมน์ → ย้ายไปอยู่คอลัมน์ของคำที่อยู่กลางกว่า
    for (let i = 0; i + 1 < cols.length; i++) {
      const L = pick[i], R = pick[i + 1]; if (!L.length || !R.length) continue;
      const lastL = L.reduce((a, b) => (a.x1 > b.x1 ? a : b)), firstR = R.reduce((a, b) => (a.x0 < b.x0 ? a : b));
      if (firstR.x0 - lastL.x1 < 6 && L.length === 1 && /^\d+$/.test(lastL.text) && /^\d+\/\d+"?$/.test(firstR.text)) { R.push(lastL); pick[i] = []; }
    }
    cols.forEach(([lab], i) => { out.title[lab] = pick[i].sort((p, q) => p.x0 - q.x0).map((v) => v.text).join(" ") || null; });
    // ★ 2026-11-30 ช่อง PART NO.: เลขรอบแก้ไขในสามเหลี่ยม ("1") / ป้าย PART NO. ที่ทับช่อง ไม่ใช่ส่วนของเบอร์ — "AN04-003 1 A" → "AN04-003 A" · "SAAN04-002 1" → "SAAN04-002"
    //   (เจอจากเทียบกับเบอร์ในกรอบชื่อแบบ TB_PART ทั้ง 4,433 แบบ)
    if (out.title["PART NO."]) { const tk = out.title["PART NO."].split(/\s+/); const kept = tk.filter((t, j) => !(j > 0 && /^\d$/.test(t)) && !/^(PART|NO\.?)$/i.test(t)); if (kept.length && kept.length < tk.length) out.title["PART NO."] = kept.join(" "); }
    if (out.title["INV. CODE"] != null && out.title["INV.CODE"] == null) out.title["INV.CODE"] = out.title["INV. CODE"];
    // ★ 2026-11-30 หัวกระดาษ "PART NUMBER | DIM.A | DIM.B | DIM.C | INV. CODE" (AN01-5001): หัวสองชั้น ป้าย DIM.A อยู่สูงกว่า แถวล่างแยก (mm) / (in)
    //   → ไม่มีช่อง LENGTH = ใช้ค่าใต้ "(mm)" ของ DIM.A ในแถวเดียวกับเบอร์
    let dimA = null;
    { const pi = cols.findIndex((c) => c[0] === "PART NO."); const pv = pi >= 0 ? pick[pi][0] : null;
      const da = pv && out.title.LENGTH == null ? words.find((w) => /^DIM\.?A$/i.test(w.text) && Math.abs(w.top - anchor.top) < 12 * sc && w.x0 < anchor.x0) : null;
      const mm = da ? words.filter((w) => /^\(mm\)$/i.test(w.text) && w.top > da.top && w.top - da.top < 16 * sc && Math.abs((w.x0 + w.x1) / 2 - (da.x0 + da.x1) / 2) < 45 * sc).sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - (da.x0 + da.x1) / 2) - Math.abs((b.x0 + b.x1) / 2 - (da.x0 + da.x1) / 2))[0] : null;
      const v = mm ? words.find((w) => Math.abs(w.top - pv.top) < 3 && Math.abs((w.x0 + w.x1) / 2 - (mm.x0 + mm.x1) / 2) < 15 * sc && /^\d[\d.,]*$/.test(w.text)) : null;
      if (v) { out.title.LENGTH = v.text; dimA = v.text; } }
    // ความยาว/สูงเป็นนิ้วแบบเศษส่วน (2 15/16 · 3/4" · 2-15/16") → แปลงเป็นมม. (เก็บค่าเดิมไว้ใน *_IN)
    const normTitle = (t) => {
      for (const k of ["LENGTH", "HEIGHT", "M.D."]) { const mm = inchToMm(t[k]); if (mm != null) { t[k + "_IN"] = t[k]; t[k] = String(mm); } }
      // ช่อง "A" = ความยาวตัดเป็นมม. (ตรงกับ LENGTH ที่แปลงจากนิ้ว เช่น 16'-2" = 4927.6) → ใช้ค่านี้เป็นหลักเมื่อมี
      // ★ 2026-11-11 ผู้ใช้: "ถ้ามี 2 อันแบบนี้ ให้ดู A · อันเดียว ให้ดู LENGTH" — "แบบนี้" = LENGTH เป็นนิ้ว + ช่อง A เป็นมม.ของความยาวเดียวกัน
      //   ใช้ A เมื่อ (1) LENGTH เป็นนิ้ว และ (2) A ห่างจากค่าที่แปลงจากนิ้วไม่เกิน 1 มม. (นิ้วในแบบปัดทีละ 1/16" = ±0.8 มม.)
      //   ไม่เข้าเงื่อนไข = ใช้ LENGTH: แบบบางชุดมีช่อง A/B/C/D เป็นระยะอื่น (BL01-001: LENGTH 1363.66 · A 44.45 = ระยะรู ไม่ใช่ความยาว)
      { const a = num(t.A), li = t.LENGTH_IN ? num(t.LENGTH) : null;
        if (a != null && a > 0 && li != null && Math.abs(a - li) <= 1) { t.LENGTH = String(a); t.LENGTH_SRC = "A"; }
        else if (t.LENGTH != null && t.LENGTH !== "") t.LENGTH_SRC = "LENGTH"; }
      return t;
    };
    normTitle(out.title);
    if (dimA != null && out.title.LENGTH === dimA) out.title.LENGTH_SRC = "DIM.A";
    // ★ 2026-11-10 ตารางเบอร์หลายตัวในแผ่นเดียว: ใต้หัว PART NO./REV./LENGTH/…/INV.CODE มีหลายแถว (และอาจมีหัวซ้ำ 2-3 ชุดเรียงข้างกัน)
    //   เช่น CA01-001_A.pdf = CA01-001 A, B, C … AP คนละความยาว → out.family = [title ของแต่ละเบอร์] (readPdfFiles แตกเป็นคนละรายการ)
    if (inv && !usHdr) {
      const fam = [];
      const blocks = invAll.filter((a) => Math.abs(a.top - inv.top) < 2);
      blocks.forEach((a, bi) => {
        const xmin = bi ? blocks[bi - 1].x1 + 1 : -1e9;
        const bl = words.filter((w) => Math.abs(w.top - a.top) < 2 && w.x0 > xmin && w.x0 <= a.x1 + 1 && !/BILL/i.test(w.text)).sort((p, q) => p.x0 - q.x0);
        const bc = []; for (const w of bl) { if (/^(NO\.|NUMBER)$/.test(w.text) && bc.length && bc[bc.length - 1][0] === "PART") bc[bc.length - 1] = ["PART NO.", bc[bc.length - 1][1], w.x1]; else bc.push([w.text, w.x0, w.x1]); }
        if (!bc.some((c) => c[0] === "PART NO.")) return;
        const bx0 = bc[0][1] - 15 * sc, bx1 = a.x1 + 40 * sc;
        const below = words.filter((w) => w.top - a.top > 8 * sc && w.top - a.top < 400 && w.x0 >= bx0 && w.x0 <= bx1 && Math.abs(w.size - a.size) < 1.5);
        const rows = []; for (const w of below.sort((p, q) => p.top - q.top || p.x0 - q.x0)) { const r = rows[rows.length - 1]; if (r && Math.abs(r.top - w.top) < 3) r.w.push(w); else rows.push({ top: w.top, w: [w] }); }
        let prevTop = a.top;
        const dvb = words.filter((w) => w.text === "DEVELOP" && Math.abs(w.top - a.top) < 3 && w.x0 > a.x1 && w.x0 - a.x1 < 120).sort((p, q) => p.x0 - q.x0)[0] || null;
        for (const r of rows) {
          if (r.top - prevTop > 30 * sc) break;
          const t = {}; const mids = bc.map(([, p, q]) => (p + q) / 2);
          for (const v of r.w) { const cx = (v.x0 + v.x1) / 2; let bi2 = -1, bd = 1e9; mids.forEach((m, i) => { const [, p, q] = bc[i]; const d = cx >= p - 3 && cx <= q + 3 ? 0 : Math.abs(cx - m); if (d < bd) { bd = d; bi2 = i; } }); if (bi2 >= 0 && bd < 30 * sc) t[bc[bi2][0]] = (t[bc[bi2][0]] ? t[bc[bi2][0]] + " " : "") + v.text; }
          if (!/[A-Z]{1,}\d+-?\d*/i.test(t["PART NO."] || "")) break;
          // ★ 2026-11-28 บรรทัดหมายเหตุใต้ตาราง ("ใช้เบอร์ HZ02-001 V มาแก้ไขเป็นเบอร์ HZ02-021 A" ในแบบ HZ02-021) เคยถูกอ่านเป็นเบอร์ที่ 2 (ไม่มีความยาว / INV)
          //   → แถวเบอร์จริง: ช่อง PART NO. ขึ้นต้นด้วยเบอร์ · บรรทัดเดียวกันไม่มีภาษาไทย (ตัวไทยพิมพ์ใหญ่กว่า ไม่อยู่ใน below — ดูจากทุกคำ) · ไม่มีเบอร์โผล่ในช่องอื่น
          const lineW = words.filter((w) => Math.abs(w.top - r.top) < 6 * sc && w.x0 >= bx0 && w.x0 <= bx1);
          if (lineW.some((v) => /[฀-๿]/.test(v.text)) || !/^[A-Z]{1,}\d+-?\d*/i.test(t["PART NO."])
            || bc.some(([lab]) => lab !== "PART NO." && /(^|\s)[A-Z]{2,}\d+-\d+/i.test(t[lab] || ""))) break;
          bc.forEach(([lab]) => { if (t[lab] == null) t[lab] = null; });
          // ★ 2026-11-24 ผู้ใช้: "แบบที่มีหลาย part อ่านได้ครบไหม" — คอลัมน์ DEVELOP SIZE อยู่ขวาของ INV.CODE (นอกช่วงที่อ่าน) → ทุกเบอร์ได้ค่ารวมมั่วๆ ("77.1 77.1 x x x 866.78 917.58")
          //   → อ่าน DEVELOP SIZE ของแถวตัวเอง (งานพับ: ขนาดแผ่นคลี่ของแต่ละเบอร์ไม่เท่ากัน)
          if (dvb) { const dz = words.filter((w) => Math.abs(w.top - r.top) < 3 && w.x0 >= dvb.x0 - 20 && w.x0 < dvb.x0 + 90).sort((p, q) => p.x0 - q.x0).map((w) => w.text).join(" ").replace(/(^|\s)[xX](\s+[xX])+(?=\s|$)/g, "$1x"); if (dz) t.DEVELOP = dz; }   // "x x" = ตัว x พิมพ์ซ้ำ (ตัวหนา)
          fam.push(normTitle(t)); prevTop = r.top;
        }
      });
      if (fam.length > 1) out.family = fam;
    }
    const dv = words.find((w) => w.text === "DEVELOP");
    if (dv) {   // ★ 2026-11-24 เฉพาะแถวแรกใต้หัว (แผ่นหลายเบอร์: เดิมกวาดสองแถวมารวมกัน) · ยึดบรรทัดของตัวเลขตัวแรก · ทิ้งเครื่องหมายรอบแก้ไข ("1") / ข้อความมิติที่ทับช่อง
      const dw = words.filter((w) => w.top - dv.top > 8 && w.top - dv.top < 26 && w.x0 >= dv.x0 - 20 && w.x0 < dv.x0 + 90);
      const isN = (w) => /^\d[\d.,]+$/.test(w.text); const n0 = dw.filter(isN).sort((a, b) => a.top - b.top)[0];
      out.title.DEVELOP = n0 ? dw.filter((w) => Math.abs(w.top - n0.top) < 3.5 && (isN(w) || /^x$/i.test(w.text))).sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(" ").replace(/(^|\s)[xX](\s+[xX])+(?=\s|$)/g, "$1x") : dw.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(" ");
    }
  }
  // ★ 2026-10-16: ชื่อชิ้นงาน (DESCRIPTION ในกรอบหัวกระดาษมุมล่างขวา — ใต้ป้าย "DESCRIPTION") → title.DESC ใช้เป็นชื่อพาร์ท/ซับ
  //   เอาเฉพาะป้ายที่อยู่ครึ่งล่างของหน้า (ป้าย DESCRIPTION ของตาราง BOM แผง/ซับอยู่ด้านบน — ไม่เอา)
  {
    const labs = words.filter((w) => w.text.toUpperCase() === "DESCRIPTION" && w.top > vp.height * 0.7 && w.x0 > vp.width * 0.7).sort((a, b) => a.top - b.top);
    const lb = labs[0];
    if (lb) {
      const cx = (lb.x0 + lb.x1) / 2;
      const near = words.filter((w) => w.top > lb.top + 3 && w.top < lb.top + 40 && Math.abs((w.x0 + w.x1) / 2 - cx) < 95 && !/:$/.test(w.text));
      const rows = []; for (const w of near.sort((a, b) => a.top - b.top || a.x0 - b.x0)) { const r = rows[rows.length - 1]; if (r && Math.abs(r.top - w.top) < 3) r.w.push(w); else rows.push({ top: w.top, w: [w] }); }
      const txt = rows.map((r) => r.w.sort((a, b) => a.x0 - b.x0).map((x) => x.text).join(" ")).join(" ").replace(/\s+/g, " ").trim();
      if (txt) out.title.DESC = txt;
    }
  }
  const rightOf = (lab, stop) => {
    const w = words.find((x) => x.text === lab); if (!w) return null;
    const line = words.filter((x) => Math.abs(x.top - w.top) < 3 && x.x0 > w.x1 - 1 && Math.abs(x.size - w.size) < 2.5).sort((a, b) => a.x0 - b.x0);   // ตัดตัวอักษรใหญ่ (สามเหลี่ยม REV "A" ข้างบรรทัด MATERIAL) ออก
    const res = [];
    for (const x of line) { if (stop.includes(x.text) || x.x0 - (res.length ? res[res.length - 1].x1 : w.x1) > 60) break; res.push(x); }
    return res.map((x) => x.text).join(" ") || null;
  };
  // ★ 2026-11-10 โปรเจคของแบบ (ใช้เลือกโปรเจคให้เองตอนเก็บเข้าคลังจากกล่องรับเอกสาร): "PROJECT NO.: A10042-US" · "PROJECT: SAMPLE PLAZA" · path "...\\A10035-US Sample Plaza\\..."
  {
    const pn = words.find((w) => /^PROJECT$/i.test(w.text) && words.some((x) => /^NO\.?:?$/i.test(x.text) && Math.abs(x.top - w.top) < 2 && x.x0 - w.x1 < 8));
    if (pn) { const no = words.find((x) => /^NO\.?:?$/i.test(x.text) && Math.abs(x.top - pn.top) < 2 && x.x0 > pn.x0); const v = words.filter((x) => Math.abs(x.top - pn.top) < 3 && x.x0 > (no || pn).x1 && x.x0 - (no || pn).x1 < 80).sort((a, b) => a.x0 - b.x0)[0]; if (v && /[A-Z0-9]/i.test(v.text)) out.title.PROJECT_NO = v.text.replace(/[:,]$/, ""); }
    const pj = words.find((w) => /^PROJECT:?$/i.test(w.text) && !words.some((x) => /^NO\.?:?$/i.test(x.text) && Math.abs(x.top - w.top) < 2 && x.x0 - w.x1 < 8));
    if (pj) out.title.PROJECT = rightOf(pj.text, ["PROJECT", "STOCK", "FINISH:"]) || null;
    { const m = words.map((w) => w.text).join(" ").match(/\b([A-Z]\d{4,6}-[A-Z]{2})\b/); if (m) out.title.PROJECT_CODE = m[1]; }   // รหัสโปรเจคของเรา (A10035-US) จาก path/ที่ไหนก็ได้ในแบบ — PROJECT NO. บางแบบเป็นเลขของลูกค้า (372-0082)
  }
  // ★ 2026-11-17 ผู้ใช้: "สองอันนี้ แบบเป็น rev. A แล้ว" — Rev ของแบบอยู่ที่ช่อง REV. ในกรอบชื่อแบบมุมล่างขวา (ใต้ป้าย "REV." ข้าง PART NO.)
  //   ช่อง REV. ของตารางด้านบนมักเป็น "-" แม้แบบจะแก้เป็น Rev A แล้ว → เก็บเป็น title.SHEET_REV ("-" = ยังไม่มี Rev)
  {
    const labs = words.filter((w) => /^REV\.?$/i.test(w.text) && w.top > vp.height * 0.8 && w.x0 > vp.width * 0.8).sort((a, b) => b.x0 - a.x0 || b.top - a.top);
    const lb = labs[0];
    if (lb) {
      const cx = (lb.x0 + lb.x1) / 2;
      const v = words.filter((w) => w !== lb && w.top > lb.top + 3 && w.top < lb.top + 40 && Math.abs((w.x0 + w.x1) / 2 - cx) < 22 && /^([A-Z0-9]{1,3}|-)$/i.test(w.text)).sort((a, b) => a.top - b.top)[0];
      if (v) out.title.SHEET_REV = v.text.toUpperCase();
    }
  }
  // ★ 2026-12-11 Ver. ของแบบ → title.SHEET_VER — ไว้เทียบกับ Ver. ที่ใบปะ Modify ระบุ (แบบพิมพ์ใหม่บางครั้งเปลี่ยนแค่ Ver. ไม่เปลี่ยน REV.)
  //   ตารางประวัติแก้ไขมุมล่างขวา: หัว REV. | VER. | DATE | DWN BY · แถวอยู่เหนือหัว (แถวล่าสุดบนสุด) → เอา Ver. สูงสุดในคอลัมน์ VER.
  {
    const lb = words.filter((w) => /^VER\.?$/i.test(w.text) && w.top > vp.height * 0.7 && w.x0 > vp.width * 0.55).sort((a, b) => b.top - a.top)[0];
    if (lb) {
      const cx = (lb.x0 + lb.x1) / 2, h = lb.size || 8;
      const vs = words.filter((w) => w.top < lb.top - 2 && w.top > lb.top - h * 14 && Math.abs((w.x0 + w.x1) / 2 - cx) < h * 1.6 && /^\d{1,2}$/.test(w.text)).map((w) => Number(w.text));
      if (vs.length) out.title.SHEET_VER = String(Math.max(...vs));
    }
  }
  // ★ 2026-12-09 ผู้ใช้ (A10042 M-007 · MTG01-5001): แบบ MARKING ไม่มีช่อง REV. ในกรอบชื่อแบบ — Rev อยู่ในตารางประวัติแก้ไข "REV. # | DATE | DRAWN BY"
  //   (แถว 0 / 1 / 2 + วันที่ · แบบพิมพ์หมุนข้าง ตัวหนังสือแนวตั้ง) → เดิมอ่านเป็น "-" ทุก Rev → แบบ REV 2 ถูกบันทึกเป็น "อัปเดต" แทน M ใหม่
  //   → หาป้าย "REV. #" แล้วอ่านเลขในแถวที่มีวันที่ (ทิศเดียวกับป้าย) · เอา Rev สูงสุด
  if (!dwgRev(out)) {
    const pos = (it) => { const m = pdfjsLib.Util.transform(vp.transform, it.transform); const s = Math.hypot(m[0], m[1]) || 1, u = Math.hypot(m[2], m[3]) || 1; return { x: m[4], y: m[5], dx: m[0] / s, dy: m[1] / s, ux: m[2] / u, uy: m[3] / u, size: u, s: String(it.str || "").trim() }; };
    const hd = tc.items.filter((it) => /^REV\.?\s*#$/i.test(String(it.str || "").trim())).map(pos)[0];
    if (hd) {
      const near = tc.items.map(pos).filter((p) => p.s && Math.abs(p.dx * hd.dx + p.dy * hd.dy - 1) < 0.02 && Math.hypot(p.x - hd.x, p.y - hd.y) < hd.size * 30)
        .map((p) => { const ox = p.x - hd.x, oy = p.y - hd.y; return { ...p, lx: ox * hd.dx + oy * hd.dy, ly: ox * hd.ux + oy * hd.uy }; });   // lx = ตามแนวตัวหนังสือ · ly = ข้ามแถว
      const DATE = /^(\d{1,2}[\s./-]+[A-Z]{3}[\s./-]+\d{2,4}|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})$/i;
      let best = "";
      for (const d of near.filter((p) => DATE.test(p.s) && Math.abs(p.ly) > hd.size * 0.8)) {
        const r = near.filter((p) => Math.abs(p.ly - d.ly) < hd.size * 0.6 && p.lx > -hd.size && p.lx < hd.size * 3 && /^([A-Z]{1,2}|\d{1,2})$/i.test(p.s)).sort((a, b) => Math.abs(a.lx) - Math.abs(b.lx))[0];
        if (r && revOrder(r.s) >= revOrder(best)) best = r.s.toUpperCase();
      }
      if (best && best !== "0") out.title.SHEET_REV = best;
    }
  }
  // ★ 2026-11-30 เบอร์ในกรอบชื่อแบบ (มุมล่างขวา ใต้ป้าย "PART NO.") → title.TB_PART — ไว้เทียบกับเบอร์ในตารางด้านบน (AL04-1008-01 ในตาราง vs AL04-1008 ในกรอบ = ให้ตรวจ)
  {
    const lbs = words.filter((w) => w.text === "PART" && w.top > vp.height * 0.75 && w.x0 > vp.width * 0.6 && words.some((x) => /^NO\.?$/i.test(x.text) && Math.abs(x.top - w.top) < 2 && x.x0 > w.x0 && x.x0 - w.x1 < 8)).sort((a, b) => b.top - a.top || b.x0 - a.x0);
    for (const lb of lbs) {
      const no = words.find((x) => /^NO\.?$/i.test(x.text) && Math.abs(x.top - lb.top) < 2 && x.x0 > lb.x0 && x.x0 - lb.x1 < 8);
      const cx = (lb.x0 + (no ? no.x1 : lb.x1)) / 2;
      const v = words.filter((w) => w.top > lb.top + 1.5 && w.top < lb.top + 40 && Math.abs((w.x0 + w.x1) / 2 - cx) < 60 && /^[A-Z]{1,6}\d*[A-Z]?\d*-[A-Z0-9][A-Z0-9-]*$/i.test(w.text)).sort((a, b) => a.top - b.top || Math.abs((a.x0 + a.x1) / 2 - cx) - Math.abs((b.x0 + b.x1) / 2 - cx))[0];
      if (v) { out.title.TB_PART = v.text.toUpperCase(); break; }
    }
  }
  out.title.FINISH = rightOf("FINISH:", ["STOCK"]);
  out.title.STOCK = (rightOf("STOCK", ["PART"]) || "").replace(/^NO\.:\s*/, "") || null;
  out.title.MATERIAL = rightOf("MATERIAL:", []);
  const bomHdr = words.find((w) => w.text === "BILL");
  if (bomHdr) { const nm = words.filter((w) => Math.abs(w.top - bomHdr.top) < 2 && w.x1 <= bomHdr.x0 + 1).sort((a, b) => b.x0 - a.x0)[0]; if (nm) out.title.BOM_OF = nm.text; }
  const rowsByY = (ws) => { const rows = []; for (const w of [...ws].sort((a, b) => a.top - b.top || a.x0 - b.x0)) { const r = rows[rows.length - 1]; if (r && Math.abs(r.y - w.top) <= 2) r.ws.push(w); else rows.push({ y: w.top, ws: [w] }); } rows.forEach((r) => r.ws.sort((a, b) => a.x0 - b.x0)); return rows; };
  for (const it of words.filter((w) => w.text === "ITEM")) {
    const hdr = words.filter((w) => Math.abs(w.top - it.top) < 2 && w.x0 >= it.x0 - 2).sort((a, b) => a.x0 - b.x0);
    const names = hdr.map((w) => w.text);
    const usBom = !names.includes("NUMBER") && names.includes("PART") && names.includes("NO.");   // ★ 2026-11-10 ตาราง BOM แบบ US: ITEM | PART NO. | QTY. | LENGTH | DESCRIPTION | NOTE
    if ((!names.includes("NUMBER") && !usBom) || !names.includes("QTY.")) continue;
    const cut = hdr.find((w) => w.text === "ITEM" && w.x0 > it.x0 + 5);
    const xmax = cut ? cut.x0 - 2 : Math.max(...hdr.map((w) => w.x1)) + 25;
    const hx = {}; for (const w of hdr) if (w.x0 < xmax && hx[w.text] == null) hx[w.text] = [w.x0, w.x1];
    const numx = {}; for (const k of ["QTY.", "LENGTH", "HEIGHT", "FINISH"]) if (hx[k]) numx[k] = hx[k];
    if (!numx.LENGTH && hx["DIM.A"]) numx.LENGTH = hx["DIM.A"];   // ★ 2026-11-24 แบบซับ SAAN06 บางชุดใช้หัวคอลัมน์ "DIM.A" แทน LENGTH
    // ★ 2026-12-01 แบบแผง A10036 (UA-2036): "QTY. | DIM.A | DIM.B | FINISH" — เดิมไม่รู้จัก DIM.B → ค่าสูงไปรวมกับ Finish ("773.11 F6") · แผ่น / กระจก / ยางเสียขนาดด้านที่ 2
    if (!numx.HEIGHT && hx["DIM.B"]) numx.HEIGHT = hx["DIM.B"];
    if (!numx["QTY."]) continue;
    const qx0 = numx["QTY."][0] - 22;
    // แบบ US: DESCRIPTION / NOTE อยู่ขวาของคอลัมน์ตัวเลข — หัวคอลัมน์จัดกลาง ค่าเริ่มซ้ายกว่าหัวมาก → ขอบ = หลังคอลัมน์ตัวเลขสุดท้าย
    const lastNumX1 = Math.max(...Object.values(numx).map((c) => c[1]));
    const descX = usBom && hx["DESCRIPTION"] ? Math.min(hx["DESCRIPTION"][0] - 14, lastNumX1 + 18) : null;
    const noteX = usBom && hx["NOTE"] ? (hx["NOTE"][0] + hx["DESCRIPTION"]?.[1] || hx["NOTE"][0] * 2) / 2 : null;
    const cells = words.filter((w) => w.x0 >= it.x0 - 4 && w.x0 < xmax && w.top > it.top + 3 && Math.abs(w.size - it.size) < 1.2);   // ★ 2026-11-24 แบบซับ SAAN06 / SAVE01: หัวตาราง + เลข ITEM 7.58 pt แต่เบอร์ / จำนวน 6.68 pt (ต่าง 0.9) → เดิม 0.7 ตัดเบอร์ทิ้ง = "อ่านเบอร์ไม่ได้"   // QTY บางแบบพิมพ์ใหญ่กว่าคอลัมน์อื่นนิดหน่อย (7.01 vs 6.68) — เดิม 0.3 ทำให้จำนวนหาย
    const colof = (w) => { const cx = (w.x0 + w.x1) / 2; let best = null; for (const k in numx) { const [a, b] = numx[k]; const d = a - 3 <= cx && cx <= b + 3 ? 0 : Math.min(Math.abs(cx - a), Math.abs(cx - b)); if (!best || d < best[0]) best = [d, k]; } return best[1]; };
    let last = null;
    // ★ 2026-11-24 ตารางจบแล้ว = หยุดอ่าน: เลขบอลลูน / ข้อความมิติในรูปใต้ตาราง (เช่น "4 SPACE @590" · "9" "3" "2") ที่อยู่แนวเดียวกับคอลัมน์ ITEM
    //   เคยถูกอ่านเป็นแถว → "แถว 4 SPACE: ไม่มีจำนวน" · แถวของตารางเรียงติดกัน (~12.7 pt) → เว้นเกิน 32 pt จากแถว ITEM ล่าสุด (หรือจากหัวตาราง) = ไม่ใช่ตารางแล้ว
    let lastItemY = it.top;
    for (const { ws, y } of rowsByY(cells)) {
      if (y - lastItemY > 32) break;
      // ต้องเป็นเลข ITEM จริง = อยู่ใต้หัวคอลัมน์ ITEM (กันเลขวงกลม/มิติในรูปที่อยู่ขวาตาราง แล้วถูกอ่านเป็นแถว)
      const inItemCol = Math.abs((ws[0].x0 + ws[0].x1) / 2 - (it.x0 + it.x1) / 2) < 10;
      if (!/^\d+$/.test(ws[0].text) || !inItemCol) {
        const ex = ws.map((w) => w.text);
        if (last && ex.length === 1 && /^(M|PCS|MM)\.?$/i.test(ex[0])) last.qty_unit = ex[0].replace(".", "").toLowerCase();
        continue;
      }
      lastItemY = y;
      const r = {}; const txt = []; const descW = []; const noteW = [];
      for (const w of ws.slice(1)) {
        if (noteX != null && w.x0 >= noteX) noteW.push(w.text);
        else if (descX != null && w.x0 >= descX) descW.push(w.text);
        else if (w.x0 >= qx0) (r[colof(w)] = r[colof(w)] || []).push(w.text); else txt.push(w.text);
      }
      if (!txt.length && !Object.keys(r).length) continue;
      if (txt.length && !/[A-Za-z]/.test(txt[0])) continue;   // เบอร์จริงมีตัวอักษรเสมอ — ข้อความมิติในรูป (เช่น 13/32") ที่อยู่แนวเดียวกับเลข ITEM ไม่ใช่แถว BOM
      let code = txt[0] || ""; let rest = txt.slice(1);
      if (rest.length && /^[A-Z]{1,2}\*?$/.test(rest[0])) { code += " " + rest[0]; rest = rest.slice(1); }
      const q = r["QTY."] || [], L = r["LENGTH"] || [], H = r["HEIGHT"] || [], F = r["FINISH"] || [];
      // ความยาวแบบนิ้ว/ฟุต-นิ้ว (16'-2" · 2 5/8") → มม.
      const lenOf = (arr) => { if (!arr.length) return null; const j = arr.join(" "); const mm = inchToMm(j); if (mm != null) return mm; return num(arr[0]); };
      const row = { item: +ws[0].text, code, desc: (usBom ? descW : rest).join(" "), qty: (() => { const v = q.map(num).find((x) => x != null); return v == null ? null : v; })(), len: lenOf(L), ht: lenOf(H), fin: F.join(" ") || null };
      if (usBom && noteW.length) row.note = noteW.join(" ");
      if (usBom && rest.length && !descW.length) row.desc = rest.join(" ");
      if (L.length && /^(MM|M|PCS)\.?$/i.test(L[0])) { row.qty_unit = L[0].replace(".", "").toLowerCase(); row.len = L.length > 1 ? lenOf(L.slice(1)) : null; }
      // ★ 2026-11-24 เครื่องหมายรอบแก้ไข (สามเหลี่ยม "A" / "B") ที่วางทับแถวว่างของตาราง ไม่ใช่เบอร์ — แถวที่มีแต่ตัวอักษร 1–2 ตัว ไม่มีจำนวน / ความยาว = ข้าม
      if (/^[A-Z]{1,2}$/.test(code) && row.qty == null && row.len == null && !row.desc) continue;
      if (!code && [...q, ...L, ...H, ...F].every((x) => /^[A-Z]{1,2}$/.test(x))) continue;
      if (!code) out.warn_read.push(`แถว ${row.item}: อ่านเบอร์ไม่ได้`);
      if (row.qty == null && code) out.warn_read.push(`แถว ${row.item} ${code}: ไม่มีจำนวน`);
      out.bom.push(row); last = row;
    }
  }
  // ★ 2026-11-09 แบบ "Site Item + อุปกรณ์" ของ Release (เช่น MTG01-001 แบบ mock-up): ไม่มี BILL OF MATERIALS แต่มี
  //   "BILL SITE ITEM" (ITEM / UNIT_NAME / LENGTH / HEIGHT / COUNT) = พาร์ทส่งไซต์ (มี QR) ·
  //   "FASTENER COMPONENT LIST" (PART No. / DESCRIPTION / DIM.A / QTY / TOTAL QTY. / REMARK) = สกรู/ยาง (ไม่มี QR · ใบเบิก) ·
  //   "BILL OF UNITS" (ITEM / UNIT_NAME / WIDTH / HEIGHT / COUNT) = แผงที่แบบนี้คลุม (ดูเฉย ๆ)
  //   → kind "loose" · วางใน Modify ของ Release แล้วเพิ่มเป็นเบอร์ของใบ (จำนวนตามตาราง ไม่คูณแผง)
  const lineOf = (w, dy = 2) => words.filter((x) => Math.abs(x.top - w.top) < dy);
  const readCountTable = (hdrRe) => {
    const cands = words.filter((w) => /^UNIT_NAME$/i.test(w.text) && lineOf(w).some((x) => /^COUNT$/i.test(x.text)));
    for (const uh of cands) {
      const above = words.filter((w) => w.top < uh.top && uh.top - w.top < 22 && Math.abs((w.x0 + w.x1) / 2 - (uh.x0 + uh.x1) / 2) < 120).map((w) => w.text.toUpperCase()).join(" ");
      if (!hdrRe.test(above)) continue;
      const hl = lineOf(uh).sort((a, b) => a.x0 - b.x0); const cx = {}; for (const w of hl) cx[w.text.toUpperCase()] = [w.x0, w.x1];
      const itemCol = cx.ITEM; const numCols = ["LENGTH", "WIDTH", "HEIGHT", "COUNT"].filter((k) => cx[k]); if (!itemCol || !cx.COUNT) continue;
      const x0 = itemCol[0] - 6, x1 = cx.COUNT[1] + 12; const rows = [];
      const cells = words.filter((w) => w.top > uh.top + 3 && w.x0 >= x0 && w.x0 < x1 && Math.abs(w.size - uh.size) < 0.6);
      for (const { ws } of rowsByY(cells)) {
        if (ws.some((w) => /^TOTAL$/i.test(w.text))) break;
        const inItem = Math.abs((ws[0].x0 + ws[0].x1) / 2 - (itemCol[0] + itemCol[1]) / 2) < 10;
        if (!/^\d+$/.test(ws[0].text) || !inItem) continue;
        const r = { item: +ws[0].text }; const txt = [];
        for (const w of ws.slice(1)) {
          const c = (w.x0 + w.x1) / 2; let best = null;
          for (const k of numCols) { const [a, b] = cx[k]; const d = a - 4 <= c && c <= b + 4 ? 0 : Math.min(Math.abs(c - a), Math.abs(c - b)); if (d < 14 && (!best || d < best[0])) best = [d, k]; }
          if (best && /^[\d.,]+$/.test(w.text)) r[best[1]] = num(w.text); else txt.push(w.text);
        }
        let code = txt[0] || ""; let rest = txt.slice(1);
        if (rest.length && /^[A-Z]{1,2}\*?$/.test(rest[0])) { code += " " + rest[0]; rest = rest.slice(1); }
        if (!code) continue;
        rows.push({ item: r.item, code, desc: rest.join(" "), qty: r.COUNT ?? null, len: r.LENGTH ?? null, w: r.WIDTH ?? null, ht: r.HEIGHT ?? null });
      }
      return rows;
    }
    return null;
  };
  let site = readCountTable(/BILL\s+SITE\s+ITEM/);
  // ★ 2026-11-10 ตาราง Site Item แบบอื่น ๆ (เช่น MTG01-5001 "BILL OF EXTRUSION") — ไม่ผูกชื่อตาราง / คำหัวคอลัมน์ / ลำดับคอลัมน์:
  //   หาแถวหัวที่มี [เบอร์] + [จำนวน] และ [ความยาว] หรือ [รายละเอียด] · คำที่รับ (ไม่สนตัวพิมพ์ · มี/ไม่มีจุด):
  //   เบอร์ = PART NUMBER / PART NO. / PART # / ITEM NO. / ITEM CODE / MARK NO. / CODE / P/N / PART · จำนวน = QTY / QUANTITY / Q'TY / COUNT / PCS / TOTAL QTY
  //   ความยาว = LENGTH / CUT LENGTH / LEN / LG · รายละเอียด = DESCRIPTION / DESC / DETAIL(S) / NAME / ITEM NAME · หมายเหตุ = REMARK(S) / NOTE(S) / COMMENT
  //   แถวที่ความยาวเป็นตัวเลข/ฟุต-นิ้ว = Site Item (มี QR) · PCS / M / ว่าง = อุปกรณ์ (ไม่มี QR) · ใช้เมื่อแบบไม่มี BOM และไม่ใช่หัวกระดาษพาร์ท
  let extHw = null;
  if (!out.bom.length && !inv && !usHdr && !(site && site.length)) {
    const U = (w) => String(w.text).toUpperCase().replace(/[.:]+$/, "");
    const lines = rowsByY(words);
    const pick = (ws) => {   // คำในบรรทัด → หัวคอลัมน์ [{k, x0, x1}]
      const out2 = []; let i = 0;
      while (i < ws.length) {
        const a1 = U(ws[i]), a2 = ws[i + 1] ? U(ws[i + 1]) : "", near = ws[i + 1] && ws[i + 1].x0 - ws[i].x1 < 14;
        const two = near ? `${a1} ${a2}` : "";
        let k = null, n = 1;
        if (/^(PART|ITEM|MARK|PIECE) (NUMBER|NO|#|CODE|MARK)$/.test(two)) { k = "code"; n = 2; }
        else if (/^(TOTAL|ORDER) (QTY|QUANTITY)$/.test(two)) { k = "qty"; n = 2; }
        else if (/^(CUT|TOTAL) (LENGTH|LEN)$/.test(two)) { k = "len"; n = 2; }
        else if (/^ITEM NAME$/.test(two)) { k = "desc"; n = 2; }
        else if (/^(CODE|P\/N|PART#|PARTNO|MARK)$/.test(a1) || (a1 === "PART" && !k)) k = "code";
        else if (/^(QTY|QUANTITY|Q'TY|COUNT|PCS|QNTY)$/.test(a1)) k = "qty";
        else if (/^(LENGTH|LEN|LG)$/.test(a1)) k = "len";
        else if (/^(DESCRIPTION|DESC|DETAILS?|NAME)$/.test(a1)) k = "desc";
        else if (/^(REMARKS?|NOTES?|COMMENTS?)$/.test(a1)) k = "rem";
        if (k && !out2.some((c) => c.k === k)) out2.push({ k, x0: ws[i].x0, x1: ws[i + n - 1].x1, top: ws[i].top, size: ws[i].size });
        i += n;
      }
      return out2;
    };
    for (const ln of lines) {
      const hs = pick(ln.ws);
      if (!hs.some((c) => c.k === "code") || !hs.some((c) => c.k === "qty") || !hs.some((c) => c.k === "len" || c.k === "desc")) continue;
      const cols = hs.sort((p1, p2) => p1.x0 - p2.x0); const isNum = (c) => c.k === "qty" || c.k === "len";
      cols.forEach((c, i) => { const pv = cols[i - 1]; c.start = !pv ? c.x0 - 60 : isNum(c) ? c.x0 - (isNum(pv) ? 4 : 6) : (isNum(pv) ? Math.min(c.x0 - 20, pv.x1 + 14) : c.x0 - 20); });
      const xEnd = cols[cols.length - 1].x1 + 260, hTop = cols[0].top, hSize = cols.find((c) => c.k === "qty").size;
      const cells = words.filter((w) => w.top > hTop + 5 && w.x0 >= cols[0].start && w.x0 < xEnd && Math.abs(w.size - hSize) < 1.2);
      const siteX = [], hwX = []; let prev = hTop;
      // ★ 2026-12-09 ผู้ใช้ (A10042 M-007 · MTG01-5001 REV 2): แถวที่ถูกขีดฆ่าในตาราง (เส้นลากทับทั้งแถว = เอาออกจากแบบ เช่น MAL531-5001 A เลิกส่งไซต์)
      //   เดิมอ่านเป็นแถวปกติ → Modify ไม่เห็นว่าลูกถูกเอาออก (ยอดเกิน) → หาเส้นแนวนอนที่ลากผ่านกลางตัวหนังสือเกินครึ่งแถว แล้วข้ามแถวนั้น
      const segs = await hLinesOf(pdfjsLib, page, vp).catch(() => []);
      const struckX = [];
      for (const { y, ws } of rowsByY(cells)) {
        if (y - prev > 34) break;
        if (ws.some((w) => /^TOTALS?:?$/i.test(w.text))) break;
        const by = {}; for (const w of ws) { let c = null; for (const cc of cols) if (w.x0 >= cc.start) c = cc; if (c) (by[c.k] = by[c.k] || []).push(w.text); }
        const code = (by.code || []).join(" ").trim();
        if (!code || !/[A-Za-z]/.test(code) || !/\d/.test(code)) { if (siteX.length || hwX.length) break; continue; }
        prev = y;
        const qty = by.qty ? num(by.qty[0]) : null; const lt = (by.len || []).join(" ").trim();
        const row = { code: code.toUpperCase(), desc: (by.desc || []).join(" "), qty, note: (by.rem || []).join(" ") };
        { const rx0 = Math.min(...ws.map((w) => w.x0)), rx1 = Math.max(...ws.map((w) => w.x1)), sz = Math.max(...ws.map((w) => w.size)), base = Math.max(...ws.map((w) => w.top + w.size * 0.78));
          const hit = segs.some((g) => g.y > base - sz * 0.85 && g.y < base + sz * 0.05 && Math.min(g.x1, rx1) - Math.max(g.x0, rx0) > (rx1 - rx0) * 0.6);
          if (hit) { struckX.push({ ...row, len_in: lt }); continue; } }
        if (!lt || /^(PCS?|M|MM|EA|SET|NOS?)\.?$/i.test(lt)) { if (cols.some((c) => c.k === "len")) hwX.push({ ...row, u: /^M\.?$/i.test(lt) ? "m." : "pcs.", len: null }); else siteX.push({ ...row, len: null }); }
        else { const mm = inchToMm(lt); siteX.push({ ...row, len: mm != null ? mm : num(lt), len_in: lt }); }
      }
      if (siteX.length || hwX.length) {
        if (siteX.length) site = [...(site || []), ...siteX]; if (hwX.length) extHw = hwX;
        if (struckX.length) { out.struck = struckX; out.warn_read.push(`แถวที่ขีดฆ่าในตาราง (ไม่นับ): ${struckX.map((r) => r.code).join(", ")}`); }
        break;
      }
    }
  }
  const unitsT = readCountTable(/BILL\s+OF\s+UNITS/);
  let hwList = null;
  {
    const dh = words.find((w) => /^DESCRIPTION$/i.test(w.text) && lineOf(w, 3).some((x) => /^DIM\.?A$/i.test(x.text)) && lineOf(w, 3).some((x) => /^PART$/i.test(x.text)));
    if (dh) {
      const hl = lineOf(dh, 3); const dim = hl.find((x) => /^DIM\.?A$/i.test(x.text)); const part = hl.find((x) => /^PART$/i.test(x.text));
      const near = words.filter((w) => w.top < dh.top && dh.top - w.top < 12);
      const qtyH = near.find((w) => /^QTY\.?$/i.test(w.text) && w.x0 > dim.x1) || hl.find((w) => /^L\.\d$/i.test(w.text));
      const totH = near.find((w) => /^TOTAL$/i.test(w.text)); const remH = near.find((w) => /^REMARK$/i.test(w.text));
      const col = [["QTY", qtyH], ["TOTAL", totH], ["REMARK", remH]].filter(([, w]) => w).map(([k, w]) => [k, w.x0, w.x1]);
      const x0 = part.x0 - 12, x1 = (remH ? remH.x1 : (totH || qtyH || dim).x1) + 40;
      const cells = words.filter((w) => w.top > dh.top + 3 && w.x0 >= x0 && w.x0 < x1 && Math.abs(w.size - dh.size) < 0.6);
      hwList = [];
      for (const { ws } of rowsByY(cells)) {
        const first = ws[0]; if (first.x0 > dim.x0 - 8 || !/[A-Za-z]/.test(first.text)) continue;
        let code = first.text; let rest = ws.slice(1);
        if (rest.length && /^[A-Z]{1,2}\*?$/.test(rest[0].text) && rest.length > 1) { code += " " + rest[0].text; rest = rest.slice(1); }
        const desc = [], dimA = [], r = {};
        for (const w of rest) {
          if (w.x0 < dim.x0 - 8) { desc.push(w.text); continue; }
          const c = (w.x0 + w.x1) / 2;
          if (c <= dim.x1 + 6 && w.x0 < (col[0] ? col[0][1] - 3 : 1e9)) { dimA.push(w.text); continue; }
          let best = null; for (const [k, a, b] of col) { const d = a - 4 <= c && c <= b + 4 ? 0 : Math.min(Math.abs(c - a), Math.abs(c - b)); if (!best || d < best[0]) best = [d, k]; }
          if (best) (r[best[1]] = r[best[1]] || []).push(w.text);
        }
        const q1 = r.QTY ? num(r.QTY[0]) : null, qt = r.TOTAL ? num(r.TOTAL[0]) : null;
        const dim_ = dimA.join(" ").trim(); const mm = /(\d+(?:\.\d+)?)\s*(mm|m)\.?$/i.exec(dim_);
        hwList.push({ code, desc: desc.join(" "), dimA: dim_ === "-" ? "" : dim_, qty: qt != null ? qt : q1, qty1: q1, remark: (r.REMARK || []).join(" "), u: mm ? (mm[2].toLowerCase() === "mm" ? "mm." : "m.") : "pcs.", len: mm ? num(mm[1]) : null });
      }
    }
  }
  if (extHw) hwList = [...(hwList || []), ...extHw];
  if (!out.bom.length && ((site && site.length) || (hwList && hwList.length))) {
    out.kind = "loose"; out.site = site || []; out.hw = hwList || []; out.units = unitsT || [];
    const dw = words.find((w) => /^DWG$/i.test(w.text) && lineOf(w).some((x) => /^NO\.?:?$/i.test(x.text)));
    const dwgNo = dw ? (words.filter((w) => w.top > dw.top + 3 && w.top < dw.top + 24 && w.x0 >= dw.x0 - 10 && w.x0 < dw.x0 + 120).sort((a, b) => a.x0 - b.x0)[0] || {}).text : "";
    out.code = (dwgNo || out.title.BOM_OF || String(fileName).replace(/\.pdf$/i, "")).trim();
    if (!dwgNo && !out.title.BOM_OF) out._nameCode = true;
    const tt = words.find((w) => /^DRAWING$/i.test(w.text) && lineOf(w).some((x) => /^TITLE:?$/i.test(x.text)));
    out.title.DESC = tt ? words.filter((w) => w.top > tt.top + 3 && w.top < tt.top + 52 && w.x0 >= tt.x0 - 45 && w.x0 < tt.x0 + 120).sort((a, b) => a.top - b.top || a.x0 - b.x0).map((w) => w.text).join(" ") : "";
    for (const r of out.site) if (r.qty == null) out.warn_read.push(`Site Item ${r.code}: ไม่มี COUNT`);
    attachNotes(out, noteBlocks(noteItems));
    return out;
  }
  // ★ 2026-11-24 ตารางลูกแบบไม่มีคอลัมน์ ITEM: "PARTNUMBER | QTY. | DESCRIPTION" (แบบซับเหล็ก SAST02-5001) — แถวเรียงติดกันใต้หัว
  if (!out.bom.length) {
    const ph = words.find((w) => /^PARTNUMBER$/i.test(w.text) && words.some((x) => x.text === "QTY." && Math.abs(x.top - w.top) < 3 && x.x0 > w.x1));
    if (ph) {
      const qh = words.filter((x) => x.text === "QTY." && Math.abs(x.top - ph.top) < 3 && x.x0 > ph.x1).sort((a, b) => a.x0 - b.x0)[0];
      const dh = words.find((x) => /^DESCRIPTION$/i.test(x.text) && Math.abs(x.top - ph.top) < 3 && x.x0 > qh.x1);
      let lastY = ph.top, n = 0;
      for (const { ws, y } of rowsByY(words.filter((w) => w.top > ph.top + 3 && w.x0 >= ph.x0 - 20))) {
        if (y - lastY > 20) break;
        const cw = ws.filter((w) => w.x0 < qh.x0 - 8); const qw = ws.filter((w) => w.x0 >= qh.x0 - 8 && w.x0 < (dh ? dh.x0 - 8 : qh.x1 + 20)); const dw = dh ? ws.filter((w) => w.x0 >= dh.x0 - 8) : [];
        if (!cw.length || !/[A-Za-z]/.test(cw[0].text) || !/\d/.test(cw[0].text)) continue;
        lastY = y; const qv = qw.map((w) => num(w.text)).find((v) => v != null);
        const row = { item: ++n, code: cw.map((w) => w.text).join(" "), desc: dw.map((w) => w.text).join(" "), qty: qv == null ? null : qv, len: null, ht: null, fin: null };
        if (row.qty == null) out.warn_read.push(`แถว ${row.item} ${row.code}: ไม่มีจำนวน`);
        out.bom.push(row);
      }
    }
  }
  // ★ 2026-11-24 หัวกระดาษแบบเก่า (Enclos · FA01-5001 / AL05-500x / EP0902-500x …): ไม่มีช่อง PART NO. / LENGTH / INV.CODE
  //   เบอร์อยู่ใต้ป้าย "Sheet No." · ชื่ออยู่ใต้ "Drawing Title" · ช่องติ๊ก "Part" / "Sub Assembly" (X) บอกชนิด · ในไฟล์ไม่มีความยาว / INV → ต้องกรอกเอง
  let oldKind = null;
  if (!inv && !usHdr && !out.bom.length) {
    const sh = words.find((w) => /^Sheet$/i.test(w.text) && words.some((x) => /^No\.?:?$/i.test(x.text) && Math.abs(x.top - w.top) < 2 && x.x0 > w.x0 && x.x0 - w.x1 < 8));
    const v = sh ? words.filter((w) => w.top > sh.top + 3 && w.top < sh.top + 16 && w.x0 > sh.x0 - 12 && w.x0 < sh.x0 + 70 && /^[A-Z]{2,}[A-Z0-9]*-[\w-]*\d/i.test(w.text)).sort((a, b) => a.top - b.top)[0] : null;
    if (v) {
      out.title["PART NO."] = v.text.toUpperCase(); out.title.OLD_FORM = "1";
      const dt = words.find((w) => /^Drawing$/i.test(w.text) && words.some((x) => /^Title:?$/i.test(x.text) && Math.abs(x.top - w.top) < 2 && x.x0 > w.x0 && x.x0 - w.x1 < 8));
      if (dt) { const d = words.filter((w) => w.top > dt.top + 3 && w.top < dt.top + 30 && w.x0 >= dt.x0 - 4 && !/:$/.test(w.text) && !/^[-X]$/i.test(w.text) && w.top < sh.top - 3 && !words.some((l) => /:$/.test(l.text) && Math.abs(l.top - w.top) < 3 && l.x0 >= dt.x0 - 12)).sort((a, b) => a.top - b.top || a.x0 - b.x0).map((w) => w.text).join(" ").trim(); if (d) out.title.DESC = d; }
      out.title.FINISH = rightOf("Finish:", ["Date"]) || out.title.FINISH || null;
      const mk = (re) => { const l = words.find((w) => re.test(w.text)); if (!l) return false; return words.some((x) => /^X$/i.test(x.text) && Math.abs(x.top - l.top) < 4 && x.x0 > l.x1 && x.x0 - l.x1 < 70); };
      oldKind = (mk(/^Sub$/i) || /^SA[A-Z]/i.test(v.text)) && !mk(/^Part$/i) ? "sub" : "part";
    }
  }
  out.kind = /^UA\d/i.test(out.title.BOM_OF || "") || (!inv && !usHdr && out.bom.length) ? "panel" : out.bom.length ? "sub" : (inv || usHdr) ? "part" : oldKind || "unknown";
  out.code = (out.title["PART NO."] || out.title.BOM_OF || String(fileName).replace(/^.*?_?([A-Z]{2,}[\w-]*)\.pdf$/i, "$1")).trim();
  if (!out.title["PART NO."] && !out.title.BOM_OF) out._nameCode = true;
  if (out.kind === "panel" && out.title.BOM_OF) out.code = out.title.BOM_OF;
  // ★ 2026-12-01 replay A10036: เบอร์ลงท้าย "-" (ช่อง Rev ว่างในกรอบชื่อแบบ เช่น "PUA-101-") = เบอร์เดียวกับ "PUA-101" ในใบ Release → ตัดขีดท้ายทิ้ง
  out.code = out.code.replace(/[-_\s]+$/, "");
  // ★ 2026-12-01 แบบแผงเขียนเบอร์พ่วง Rev ("UA2092_A BILL OF MATERIALS" · Rev A) → เบอร์จริง = UA2092 (เดิมหาแบบ / ขนาดแผงไม่เจอ)
  { const rv = dwgRev(out); const m = /^(.+?)_([A-Z]{1,2})$/.exec(out.code); if (rv && m && m[2] === rv) { out.code = m[1]; if (out.title.BOM_OF) out.title.BOM_OF = out.title.BOM_OF.replace(/_[A-Z]{1,2}$/, ""); } }
  if (!words.length) out.noText = true;   // ★ 2026-12-04 ไฟล์สแกน (ภาพล้วน ไม่มีตัวอักษร) — บอกผู้ใช้ให้ชัด ไม่ใช่แค่ "อ่านไม่ออก"
  attachNotes(out, noteBlocks(noteItems));
  return out;
}
// ★ 2026-12-07 ผู้ใช้ (A10042 MTG01-5001): แบบมีโน้ต "+12 X 202SD (PAINT HEADS COLOUR F1B)" · "QUANTITY 8 REQUEST 4 SPARES TOTAL OF 12 X MAL132-5001 A"
//   แอปไม่ได้เก็บ → ตอนนี้เก็บข้อความที่มีคำ PAINT / SPARE / REQUEST / COLOUR และพูดถึงเบอร์ใน BOM (ลูก / Site Item / Hardware)
//   out.notes = { "202SD": "+12 X 202SD (PAINT HEADS COLOUR F1B)" } → ตารางเทียบ Modify เติมช่องหมายเหตุให้ (แก้ได้)
const NOTE_RE = /\b(PAINT(ED)?|SPARES?|REQUEST(ED)?|COLOU?R)\b/i;
// โน้ตที่ขึ้นบรรทัดใหม่ (แบบพาร์ท MAL132-5001: "QUANTITY 8 REQUEST 4 SPARES TOTAL OF" / "12 X MAL132-5001 A +12 X 202SD (PAINT" / "HEADS COLOUR F1B)")
//   → รวมบรรทัดที่ขนาดตัวอักษรเท่ากัน ห่างกันไม่เกิน ~1.7 บรรทัด และซ้อนกันแนวนอน ต่อขึ้น-ลงจากบรรทัดที่มีคำ PAINT / SPARE …
export function noteBlocks(items) {
  const L = (items || []).filter((t) => t && t.s);
  const used = new Set(); const blocks = [];
  const near = (a, b) => Math.abs(a.size - b.size) <= a.size * 0.15 && Math.abs(a.base - b.base) > a.size * 0.3 && Math.abs(a.base - b.base) <= a.size * 1.7 && a.x0 < b.x1 && b.x0 < a.x1;
  L.forEach((t, i) => {
    if (used.has(i) || !NOTE_RE.test(t.s)) return;
    const got = [i]; used.add(i);
    for (let k = 0; k < got.length; k++) L.forEach((u, j) => { if (!used.has(j) && got.length < 8 && near(L[got[k]], u)) { used.add(j); got.push(j); } });
    const text = got.map((j) => L[j]).sort((a, b) => a.base - b.base || a.x0 - b.x0).map((u) => u.s).join(" ");
    if (text.length >= 12) blocks.push(text);
  });
  return blocks;
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// ★ 2026-12-07 (ต่อ) · ช่อง NOTE ของแถวในตาราง BOM ที่เป็นเรื่องทำสี / ของสำรอง (MSAAT550-5004: 250SD "PAINT HEAD F1B") → out.notes ของเบอร์นั้นด้วย
//   · โน้ตที่ไม่พูดถึงเบอร์ไหน ("NOTE : PAINT ALL AROUND" · "PAINT AFTER FABRICATION (PAF)") → out.noteGen (แสดงตอนอ่านแบบ ไม่ผูกกับแถว)
//     ไม่เอา: ประวัติแก้แบบ ("Revised finish colour.") · ค่าเดียวกับช่อง FINISH · ข้อความในช่อง NOTE ของตาราง (อยู่กับแถวแล้ว)
export function attachNotes(out, items) {
  const rows = [...(out.bom || []), ...(out.site || []), ...(out.hw || [])];
  const codes = [...new Set([...rows, { code: out.code }, { code: out.title?.["PART NO."] }].map((r) => NC(r.code)).filter((c) => c.length >= 3))]
    .sort((a, b) => b.length - a.length);   // เบอร์ยาวก่อน: "MAL132-5001 A" ไม่ไปตรง "MAL132-5001"
  const map = {}; const gen = [];
  const add = (c, t) => { if (!String(map[c] || "").split(" · ").includes(t)) map[c] = map[c] ? `${map[c]} · ${t}` : t; };
  for (const r of rows) { const t = String(r.note || "").trim(); if (t && NOTE_RE.test(t) && NC(r.code).length >= 3) add(NC(r.code), t); }
  const cellNotes = rows.map((r) => NC(r.note)).filter((t) => t.length >= 3);
  const fin = NC(out.title?.FINISH);
  for (const t of items || []) {
    let u = NC(t); let hit = false;
    for (const c of codes) {
      const re = new RegExp(`(^|[^A-Z0-9-])${escRe(c)}(?![A-Z0-9-])`);
      if (!re.test(u)) continue;
      add(c, t); hit = true;
      u = u.replace(re, "$1");   // เบอร์ที่ตรงแล้ว ไม่ให้เบอร์สั้นกว่ามาตรงซ้ำ
    }
    const T = NC(t);
    const wds = T.split(" "); const isText = wds.filter((w) => /[A-Z]{2}/.test(w)).length * 2 >= wds.length;   // ตารางตัวเลข ("Paint 4.733 4.654 …") ไม่ใช่โน้ต
    if (!hit && isText && !/^REVISED?\b|^REVISION\b/.test(T) && T !== fin && !cellNotes.some((n) => T.includes(n)) && !gen.includes(t)) gen.push(t);
  }
  if (Object.keys(map).length) out.notes = map;
  if (gen.length) out.noteGen = gen.slice(0, 6);
  return out;
}

// ★ 2026-12-07 ข้อความ "โน้ตในแบบ X: …" ของแบบที่อ่าน (1 บรรทัดต่อแบบ · หลายเบอร์โน้ตเดียวกัน = รวม) — ใช้ทั้งหน้า Modify และหน้าปล่อยงาน
//   skip = เบอร์ที่แสดงโน้ตที่อื่นแล้ว (แถวในตารางเทียบของ Modify)
export function drawingNoteLines(docs, skip) {
  const out = [];
  for (const d of docs || []) {
    if (!d) continue;
    const by = new Map(); for (const [c, t] of Object.entries(d.notes || {})) if (!(skip && skip.has(c))) (by.get(t) || by.set(t, []).get(t)).push(c);
    const g = [...new Set([...[...by].map(([t, cs]) => `${cs.join(", ")}: ${t}`), ...(d.noteGen || [])])];
    if (g.length) out.push(`โน้ตในแบบ ${d.code}: ${g.join(" · ")}`);
  }
  return [...new Set(out)];
}

// pdf.js โหลดเฉพาะตอนอัพ PDF (ไม่ถ่วงหน้าอื่น) · ใช้ worker บน main thread (ไฟล์แบบเล็ก · ไม่ต้องตั้ง URL ของ worker)
let _pdfjs = null;
export function loadPdfJs() {
  if (_pdfjs) return _pdfjs;
  _pdfjs = (async () => {
    const lib = await import("pdfjs-dist/build/pdf.min.js");
    const pdfjsLib = lib.default && lib.default.getDocument ? lib.default : lib;
    if (!globalThis.pdfjsWorker) {
      const w = await import("pdfjs-dist/build/pdf.worker.min.js");
      globalThis.pdfjsWorker = w.default && w.default.WorkerMessageHandler ? w.default : w;
    }
    return pdfjsLib;
  })().catch((e) => { _pdfjs = null; throw e; });
  return _pdfjs;
}
// ══ ★ 2026-12-01 ผู้ใช้: "ทำ CSV ต่อเลย" — BOM จากไฟล์ CSV ที่ CAD export ไว้ข้างแบบ ══
//   แบบแผง AU (FT01-…) ตาราง BOM เป็นเส้นวาด อ่านจาก PDF ไม่ได้ / แบบพาร์ทมีแต่ DWG → แต่มี CSV ตารางเดียวกัน:
//     AU แผง:  "ITEM","PART NUMBER","DESCRIPTION","QYT/UNIT","DIM.A","DIM.B"              (Assembly Drawing\Excel\FT01-01.csv)
//     AU ซับ:  ["ASSEMBLE ON PART"] + ("ITEM","PART NUMBER","QTY","DIM.A","DIM.B") × 2-3 ชุดเรียงข้างกัน
//     US:      "SAAL14-001 BILL OF MATERIALS" + ITEM,PART NUMBER,,QTY.,LENGTH ,,FINISH,ITEM,PART NUMBER,QTY.,LENGTH ,FINISH
//   DIM.A เป็นตัวเลข = ความยาว · "PCS" / "M" / "MM" = อุปกรณ์ (จำนวนเป็นหน่วยนั้น) · DIM.B = สูง
//   คืน doc แบบเดียวกับ readShopPdf (kind panel / sub · code · bom) + src "csv" — ไม่มีไฟล์แบบให้เปิดดู (ไม่เก็บลงที่เก็บไฟล์)
export function csvRows(text) {
  const rows = []; let row = [], cell = "", q = false;
  const t = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim()));
}
export function readBomCsv(text, fileName) {
  const out = { file: fileName, kind: "unknown", code: "", title: {}, bom: [], warn_read: [], src: "csv", csv: true };
  const rows = csvRows(text);
  const U = (c) => String(c || "").toUpperCase().replace(/\s+/g, " ").trim();
  const isHdr = (r) => r.some((c) => U(c) === "ITEM") && r.some((c) => U(c) === "PART NUMBER");
  const hi = rows.findIndex(isHdr);
  const titleTxt = rows.slice(0, hi < 0 ? 3 : hi).map((r) => r.filter(Boolean).join(" ")).filter(Boolean).join(" ").trim();
  const tm = /^(\S+)\s+BILL\s+OF\s+MATERIALS?/i.exec(titleTxt);
  const fromName = dwgFileBase(String(fileName || "").replace(/\.csv$/i, ".pdf")).base;
  const code = NC((tm && tm[1]) || fromName).replace(/[-_\s]+$/, "");
  out.code = code; out.title = { BOM_OF: code, DESC: tm ? "" : titleTxt, FROM_CSV: "1" };
  if (hi < 0) { out.warn_read.push("ไม่พบหัวตาราง ITEM / PART NUMBER ในไฟล์ CSV"); return out; }
  let hasDesc = false;
  const blocksOf = (r) => {
    const starts = r.map((c, i) => (U(c) === "ITEM" ? i : -1)).filter((i) => i >= 0);
    return starts.map((st, k) => {
      const end = k + 1 < starts.length ? starts[k + 1] : r.length; const col = {};
      for (let i = st; i < end; i++) {
        const h = U(r[i]);
        if (h === "PART NUMBER") col.code = i;
        else if (h === "DESCRIPTION") { col.desc = i; hasDesc = true; }
        else if (/^(QTY\.?|QYT\/UNIT|QTY\/UNIT|QUANTITY)$/.test(h)) col.qty = i;
        else if (h === "DIM.A" || h === "LENGTH") col.len = i;
        else if (h === "DIM.B" || h === "HEIGHT") col.ht = i;
        else if (h === "FINISH") col.fin = i;
      }
      return col;
    }).filter((c) => c.code != null);
  };
  let blocks = blocksOf(rows[hi]); const got = [];
  const num = (v) => { const n = parseFloat(String(v || "").replace(/,/g, "")); return Number.isFinite(n) && /^-?[\d.,]+$/.test(String(v).trim()) ? n : null; };
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i];
    if (isHdr(r)) { blocks = blocksOf(r); continue; }
    for (const b of blocks) {
      const c = NC(r[b.code]); if (!c) continue;
      const qty = b.qty != null ? num(r[b.qty]) : null;
      const a = b.len != null ? String(r[b.len] || "").trim() : ""; const au = a.toUpperCase().replace(/\.$/, "");
      const row = { item: got.length + 1, code: c, desc: b.desc != null ? r[b.desc] : "", qty, len: num(a), ht: b.ht != null ? num(r[b.ht]) : null, fin: b.fin != null && r[b.fin] ? r[b.fin] : null };
      if (/^(PCS|PC|EA|SET|NOS)$/.test(au)) row.qty_unit = "pcs"; else if (au === "MM") row.qty_unit = "mm"; else if (au === "M") row.qty_unit = "m";
      if (qty == null) out.warn_read.push(`${c}: ไม่มีจำนวน`);
      got.push(row);
    }
  }
  out.bom = got;
  if (!got.length) { out.warn_read.push("ไม่มีรายการในไฟล์ CSV"); return out; }
  // ชนิด: ซับ = "ASSEMBLE ON PART" / เบอร์ SA… · แผง = มีคอลัมน์ DESCRIPTION (แบบ AU) หรือเบอร์แผง US (UA… · PUA- · MUA- · VUA…)
  const subHint = /ASSEMBLE\s+ON\s+PART/i.test(titleTxt) || /^[MVP]?SA[A-Z]/.test(code);
  out.kind = subHint ? "sub" : hasDesc || /^[MVP]?UA/.test(code) ? "panel" : "sub";
  return out;
}
// ★ 2026-12-01 ค่าที่ถือเป็นรหัสวัตถุดิบ (INV) — ใช้ตอนวางรายการ Code | INV จาก Excel ที่หน้า ซับ / พาร์ท ของโปรเจค
//   ไม่เอา: SUB · OFF / OFFCUT · ข้อความ (ยาง / สกรูเขียนคำอธิบาย) · ค่าที่ไม่มีตัวเลข
// วางจาก Excel: แต่ละบรรทัด = เบอร์ (คอลัมน์แรก) + INV (คอลัมน์ท้ายสุดที่เป็นรหัสวัตถุดิบ) · เทียบกับพาร์ทในคลัง (ไม่สนช่องว่าง)
//   คืน { set: { code(ตามคลัง): inv }, miss: [เบอร์ที่ไม่มีในคลัง], bad: [เบอร์ที่หา INV ในบรรทัดไม่ได้] }
export function pasteInvRows(text, libParts) {
  const idx = new Map(Object.keys(libParts || {}).map((c) => [NC(c).replace(/\*$/, "").replace(/\s+/g, ""), c]));
  const out = { set: {}, miss: [], bad: [] };
  for (const line of String(text || "").split(/\r?\n/)) {
    const cells = line.split("\t").map((x) => x.trim()); if (!cells[0]) continue;
    const code = NC(cells[0]); if (!/\d/.test(code)) continue;   // หัวตาราง / บรรทัดว่าง
    const inv = [...cells.slice(1)].reverse().find((x) => invLike(x));
    const k = idx.get(code.replace(/\*$/, "").replace(/\s+/g, ""));
    if (!k) { out.miss.push(code); continue; }
    if (!inv) { out.bad.push(code); continue; }
    out.set[k] = inv.toUpperCase();
  }
  return out;
}
export const invLike = (v) => { const t = String(v ?? "").trim(); return t.length >= 5 && /\d/.test(t) && /[A-Z]/i.test(t) && /^[A-Z0-9][A-Z0-9+\-./_]*$/i.test(t) && !/^OFF/i.test(t); };
export async function readPdfFiles(files, onEach) { return (await readPdfFilesBy(files, onEach)).flat(); }
// เหมือน readPdfFiles แต่คืนผลแยกตามไฟล์ที่ส่งมา ([[doc…] ของไฟล์ 1, [doc…] ของไฟล์ 2, …]) — ใช้ตอนต้องรู้ว่าแบบมาจากไฟล์ไหน (หาแบบในแชร์ไดร์ฟ)
export async function readPdfFilesBy(files, onEach) {
  // ★ 2026-12-04 ผู้ใช้: "เร็วขึ้น 10 เท่า · อ่านได้ทุกไฟล์ ไม่ว่ากี่แบบกี่หน้า" — อ่านพร้อมกันหลายไฟล์ใน Web Worker (pdfPool.js)
  //   + ทุกหน้าของไฟล์ (readShopPdfAll) + จำผลอ่านตามเนื้อไฟล์ (readCache.js) · worker ใช้ไม่ได้ = อ่านบนหน้าหลักแบบเดิม (ผลเหมือนกัน)
  //   ลำดับผลลัพธ์ = ลำดับไฟล์ที่ส่งมา
  let pool = null, rc = null;
  try { pool = await import("./pdfPool.js"); } catch { pool = null; }
  try { rc = await import("./readCache.js"); } catch { rc = null; }
  let mainLib = null;
  const onMain = async (buf, name) => { mainLib = mainLib || (await loadPdfJs()); return readShopPdfAll(mainLib, new Uint8Array(buf), name); };
  const readOne = async (f) => {
    if (/\.csv$/i.test(f.name)) { const d = readBomCsv(new TextDecoder("utf-8").decode(await f.arrayBuffer()), f.name); return [{ ...d, size: f.size, _file: f }]; }
    let docs;
    try {
      const buf = await f.arrayBuffer();
      const key = rc && pool ? await rc.fileKey(buf, f.name, pool.READER_VER) : null;
      docs = key ? await rc.getRead(key) : null;
      if (!docs) {
        if (pool && pool.poolSize() > 0) { try { docs = await pool.readInPool(buf, f.name); } catch (e) { if (String(e && e.message) !== "NO_WORKER") throw e; docs = await onMain(buf, f.name); } }
        else docs = await onMain(buf, f.name);
        if (key) rc.putRead(key, docs);   // ไม่ต้องรอ
      }
    } catch (e) {
      return [{ file: f.name, kind: "unknown", code: f.name.replace(/\.pdf$/i, ""), title: {}, bom: [], warn_read: [`เปิดไฟล์ไม่ได้: ${e?.message || e}`], src: "upload" }];
    }
    const res = []; const multi = docs.length > 1;
    // ★ 2026-12-04 ไฟล์หลายหน้า = หลายแบบ → เก็บไฟล์เดียว (famOf = ชื่อไฟล์ + รหัสเนื้อไฟล์ · กันไฟล์ชื่อซ้ำทับกัน) แต่ละแบบจำเลขหน้า (page) ไว้เปิดตรงหน้านั้น
    //   (เดิมถ้าเก็บทีละเบอร์ = ไฟล์ทั้งก้อนซ้ำ N ชุด และเปิดดูแบบไหนก็เจอหน้า 1)
    let multiOf = null;
    if (multi) { let h = ""; try { const dg = new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer())); for (const b of dg.slice(0, 4)) h += b.toString(16).padStart(2, "0"); } catch { h = String(f.size); } multiOf = `${f.name.replace(/\.pdf$/i, "")}~${h}`; }
    for (const d0 of docs) {
      const d = typeof structuredClone === "function" ? structuredClone(d0) : JSON.parse(JSON.stringify(d0));   // ผลจากที่จำ = สำเนาใหม่ทุกครั้ง (ผู้เรียกแก้ค่าได้ไม่กระทบกัน)
      const fname = multi ? `${f.name} › ${d.code}` : f.name;
      if (d.kind === "part" && d.family && d.family.length > 1) {
        // แผ่นเดียวมีหลายเบอร์ (CA01-001 A…AP) → แตกเป็นคนละรายการ ใช้ไฟล์เดียวกัน (family = เบอร์ของแผ่น ใช้ตั้งชื่อไฟล์ตอนเก็บ)
        const famCode = (d.title["PART NO."] || d.code || "").replace(/\s+[A-Z]{1,2}$/, "") || d.code;
        d.family.forEach((t, i) => res.push({ ...d, family: undefined, famOf: multiOf || famCode, famN: d.family.length, famI: i, code: String(t["PART NO."]).trim(), file: `${f.name} › ${String(t["PART NO."]).trim()}`, title: { ...d.title, ...t }, src: "upload", size: f.size, _file: f }));
      } else res.push({ ...d, ...(multiOf ? { famOf: multiOf } : {}), file: fname, src: "upload", size: f.size, _file: f });
    }
    return res;
  };
  const slots = new Array(files.length); let done = 0; let next = 0;
  // แจ้งความคืบหน้าไม่เกิน ~6 ครั้ง/วินาที — หน้าที่มีตารางใหญ่วาดใหม่ทุกไฟล์ = ช้ากว่าตัวอ่านเอง (วัดจริง: 299 ไฟล์ที่จำไว้ 1.5 วินาที หมดไปกับการวาดหน้าจอ)
  let lastTick = 0;
  const tick = () => { if (!onEach) return; const now = Date.now(); if (done === files.length || now - lastTick >= 150) { lastTick = now; onEach(done, files.length); } };
  const par = Math.max(1, Math.min(files.length, pool && pool.poolSize() > 0 ? pool.poolSize() * 2 : 1));
  await Promise.all(Array.from({ length: par }, async () => {
    while (next < files.length) { const i = next++; slots[i] = await readOne(files[i]); done++; tick(); }
  }));
  return slots;
}

// ══ สร้าง BOM ที่ใช้จริง: (BOM เดิมในระบบ ถ้าเปิด) + ทับด้วย PDF · ยกเว้นจุดที่เลือก "ใช้ค่าเดิม" ══
//   lib = { panels:{code:{d,items}}, subs:{code:{d,l,f,lvl,items}}, parts:{code:{d,l,h,f,m,k,u,...}} }
//   ack = { "<file>|<key>": "pdf" | "lib" | "ok" }
// ★ 2026-11-18 ผู้ใช้: "MTG01-5001 รายการลูกอยู่ใน BILL OF EXTRUSION" — แบบ MARKING / แบบ Site Item (kind "loose": ตารางเบอร์ + จำนวน SHIP LOOSE
//   + รายการสกรู) ที่ "ถูกใช้เป็นแบบแผงในตาราง Address & Unit" → ถือเป็นแบบแผง: ลูกของแผง = เบอร์ในตารางนั้น (ซับ / พาร์ท) + อุปกรณ์
//   (เดิม: แผงไม่มี BOM → ได้ QR แค่ตัวแผง ตรวจประกอบไม่ได้) · แบบ loose ที่ไม่ได้เป็นแบบของแผงใด = เหมือนเดิม (ใช้เพิ่มรายการที่หน้า Modify)
// ★ 2026-11-18 ผู้ใช้ยืนยัน: QTY ใน BILL OF EXTRUSION = ต่อ 1 แผง → ยอดปล่อย = QTY × จำนวนแผงที่ใช้แบบนี้ (QTY 12 ลง 2 แผง = 24)
export function markingAsPanel(pdfs, unitCodes, lib = null) {
  if (!unitCodes || !unitCodes.size) return pdfs;
  const isSub = (c) => /^M?SA/i.test(NC(c)) || !!(lib && findKey(lib.subs || {}, c));
  let changed = false;
  const out = (pdfs || []).map((d) => {
    if (d && d.csv && d.kind === "sub" && unitCodes.has(NC(d.code))) { changed = true; return { ...d, kind: "panel" }; }   // ★ 2026-12-01 BOM จาก CSV ของแผง
    if (!d || d.kind !== "loose" || !unitCodes.has(NC(d.code))) return d;
    changed = true;
    const bom = [
      ...(d.site || []).filter((r) => r && r.code).map((r, i) => ({ item: i + 1, code: String(r.code).trim().toUpperCase(), desc: r.desc || "", qty: Number(r.qty) || 0, len: r.len ?? null, ht: null, fin: null, _k: isSub(r.code) ? "sub" : "part" })),
      ...(d.hw || []).filter((r) => r && r.code).map((r, i) => ({ item: 900 + i, code: String(r.code).trim().toUpperCase(), desc: r.desc || "", qty: Number(r.qty) || 0, len: null, ht: null, fin: null, qty_unit: r.u === "m." ? "m" : r.u === "mm." ? "mm" : "pcs", _k: "hw" })),
    ];
    return { ...d, kind: "panel", marking: true, bom };
  });
  return changed ? out : pdfs;
}
export function buildBom({ lib, pdfs, ack, useLib }) {
  const L = lib || { panels: {}, subs: {}, parts: {} };
  const kept = (d, key) => ack[d.file + "|" + key] === "lib";
  const libSub = (c) => { const k = findKey(L.subs, c); return k ? L.subs[k] : null; };
  const libHolder = (d) => (d.kind === "panel" ? L.panels[findKey(L.panels, d.code)] || null : d.kind === "sub" ? libSub(d.code) : null);
  const PANELS = useLib ? clone(L.panels) : {}, SUBS = useLib ? clone(L.subs) : {}, PARTS = useLib ? clone(L.parts) : {};
  const order = { panel: 0, sub: 1, part: 2, unknown: 3 };
  for (const d of [...pdfs].sort((a, b) => order[a.kind] - order[b.kind])) {
    if (d.kind === "panel" || d.kind === "sub") {
      const lh = libHolder(d); const items = [];
      for (const b of d.bom) {
        const c = NC(b.code); if (!c) continue;
        if (lh && kept(d, "miss:" + c)) continue;
        const k = b._k === "sub" || b._k === "hw" ? b._k : b._k === "part" ? (findKey(SUBS, b.code) ? "sub" : "part") : guessKind(b);
        if (k === "sub") {
          const sk = findKey(SUBS, b.code);
          if (!sk) SUBS[b.code] = { d: b.desc, l: b.len, f: b.fin || "", lvl: d.kind === "panel" ? 1 : 2, items: [] };
          else { const s = SUBS[sk]; if (!kept(d, "l:" + c) && b.len != null) s.l = b.len; if (!s.d) s.d = b.desc; }
        } else {
          const pk = findKey(PARTS, b.code);
          const p = pk ? PARTS[pk] : (PARTS[b.code] = { d: b.desc, l: null, h: null, f: "", m: "", k });
          if (!p.d) p.d = b.desc;
          if (b.len != null && !kept(d, "l:" + c) && !(pk && p.lp && p.l != null && ack[d.file + "|l:" + c] !== "pdf")) p.l = b.len;   // ★ 2026-11-24 พาร์ทมีแบบของตัวเองในคลัง = ไม่ให้ตารางในแบบแผง / ซับทับความยาว (เว้นแต่เลือกตาม PDF)
          if (b.ht != null && !kept(d, "h:" + c)) p.h = b.ht;
          if (b.fin && !kept(d, "f:" + c) && !p.ff) p.f = b.fin;   // ★ 2026-12-01 ผู้ใช้: สีอ่านจาก "FINISH:" ในหัวกระดาษแบบพาร์ท (p.ff) ไม่ใช่ช่อง FINISH ในตารางของแผง / ซับ
          if (k === "hw") { p.k = "hw"; p.u = b.qty_unit === "pcs" ? "pcs." : "m."; if (b.qty_unit === "mm") p.mm = 1; }
        }
        let q = b.qty || 0;
        if (lh && kept(d, "q:" + c)) q = lh.items.filter((i) => NC(i[1]) === c && (i[4] || "") !== "ยกเลิก").reduce((a, i) => a + i[2], 0);
        const key = findKey(k === "sub" ? SUBS : PARTS, b.code) || b.code;
        const ex = items.find((i) => NC(i[1]) === c); if (ex) ex[2] += q; else items.push([k, key, q]);
      }
      if (lh) for (const it of lh.items) { const c = NC(it[1]); if ((it[4] || "") === "ยกเลิก") continue; if (!d.bom.some((b) => NC(b.code) === c) && kept(d, "gone:" + c) && !items.some((i) => NC(i[1]) === c)) items.push([it[0], it[1], it[2]]); }
      if (d.kind === "panel") { const pk = findKey(PANELS, d.code) || d.code; const o = PANELS[pk] || {}; const tw = fnum(d.title && d.title.UNIT_W), th = fnum(d.title && d.title.UNIT_H);
        PANELS[pk] = { d: o.d || "", items, pdf: d.file, ...(tw || o.w ? { w: tw || o.w } : {}), ...(th || o.h ? { h: th || o.h } : {}) }; }   // ★ 2026-12-01 ขนาดแผง (ตร.ม.)
      else { const sk = findKey(SUBS, d.code) || d.code; const old = SUBS[sk] || {}; const Ln = fnum(d.title.LENGTH); SUBS[sk] = { d: old.d || d.title.DESC || "", l: kept(d, "subL") ? old.l : (Ln ?? old.l), f: old.f || "", lvl: old.lvl || 1, items, pdf: d.file }; }
    } else if (d.kind === "part") {
      if (newerRevOf(PARTS, d.code)) continue;   // ★ 2026-11-03 มีรุ่นใหม่กว่าของเบอร์นี้อยู่แล้ว → ไม่เอาแบบรุ่นเก่าทับ
      const t = d.title; const pk = findKey(PARTS, d.code) || d.code; const p = PARTS[pk] = PARTS[pk] || { d: "", k: "part" };
      const set = (lab, fn) => { if (!kept(d, lab)) fn(); };
      const Ln = fnum(t.LENGTH), H = fnum(t.HEIGHT), inv = (t["INV.CODE"] || "").trim();
      set("LENGTH", () => { if (Ln != null) p.l = Ln; }); set("HEIGHT", () => { if (H != null) p.h = H; }); set("FINISH", () => { if (t.FINISH) { p.f = t.FINISH; p.ff = 1; } });
      const dm = /([\d.]+)\s*x\s*([\d.]+)/.exec(t.DEVELOP || "");
      if (dm) { set("DEVELOP W", () => (p.bw = +dm[1])); set("DEVELOP H", () => (p.bh = +dm[2])); set("INV.CODE", () => { if (inv && inv !== "-") { p.binv = inv; p.bm = p.bm || inv; } }); }
      else set("INV.CODE", () => { if (inv && inv !== "-") p.m = inv; });
      if (t.DESC) p.d = t.DESC;
      p.md = fnum(t["M.D."]); p.pdf = d.file; p.mat = t.MATERIAL || ""; p.rev = dwgRev(d) || p.rev;
    }
  }
  fillStarFromBase({ subs: SUBS, parts: PARTS });   // ★ 2026-12-02 เบอร์มีดาว (Site Item) ได้ INV / แผ่นคลี่ / BOM ซับจากเบอร์ไม่มีดาว
  return { panels: PANELS, subs: SUBS, parts: PARTS };
}

// ══ ตรวจ 1 ไฟล์: เทียบ BOM เดิม + ความถูกต้องในแบบ ══
export function checkPdf(d, { lib, ack }) {
  const L = lib || { panels: {}, subs: {}, parts: {} };
  const kept = (key) => ack[d.file + "|" + key] === "lib";
  const libPart = (c) => { const k = findKey(L.parts, c); return k ? L.parts[k] : null; };
  const libSub = (c) => { const k = findKey(L.subs, c); return k ? L.subs[k] : null; };
  const libHolder = d.kind === "panel" ? L.panels[findKey(L.panels, d.code)] || null : d.kind === "sub" ? libSub(d.code) : null;
  const issues = [], rows = [];
  const add = (lvl, msg, key, opt = {}) => issues.push({ lvl, msg, key: d.file + "|" + key, ...opt });
  {
    const fn = NC(String(d.file || "").replace(/\.pdf$/i, "").replace(/^\d+_/, ""));
    const base = NC(d.code).replace(/\s+[A-Z]{1,2}\*?$/, "");
    if (d.code && fn && !fn.includes(base)) add("warn", `ชื่อไฟล์ "${d.file}" ไม่ตรงกับเบอร์ในแบบ ${d.code} — ตรวจว่าอัพถูกไฟล์`, "fname");
  }
  const t = d.title || {};
  for (const w of d.warn_read || []) add("bad", "อ่านแบบ: " + w, "read:" + w);
  if (d.kind === "unknown") { add("bad", "ไม่พบตาราง BILL OF MATERIALS หรือหัวกระดาษ PART NO. — อาจเป็น PDF สแกน (รูปภาพ) หรือไม่ใช่แบบแผง/ซับ/พาร์ท", "unk"); return { issues, rows }; }
  if (d.kind === "loose") { add("info", `แบบ Site Item + อุปกรณ์ (${(d.site || []).length} Site Item · ${(d.hw || []).length} อุปกรณ์) — ใช้ที่หน้า Release → ✎ Modify → วาง PDF เพื่อเพิ่มเป็นเบอร์ของใบ`, "loose"); return { issues, rows }; }
  if (d.kind === "part") {
    const lp = libPart(d.code);
    const Ln = fnum(t.LENGTH), H = fnum(t.HEIGHT), inv = (t["INV.CODE"] || "").trim(), fin = (t.FINISH || "").trim();
    const dm = /([\d.]+)\s*x\s*([\d.]+)/.exec(t.DEVELOP || ""); const dw = dm ? +dm[1] : null, dh = dm ? +dm[2] : null;
    const lb = lp || {}; const libInv = dm ? (lb.binv || lb.bm || "") : (lb.m || "");
    const F = [["LENGTH", Ln, lb.l, true], ["HEIGHT", H, lb.h, H != null || lb.h], ["FINISH", fin, lb.f || "", true], ["INV.CODE", inv === "-" ? "" : inv, libInv, inv && inv !== "-"], ["DEVELOP W", dw, lb.bw, dw != null], ["DEVELOP H", dh, lb.bh, dh != null]];
    for (const [lab, pv, sv, show] of F) {
      if (!show) continue;
      let ok = null;
      // BOM เดิมไม่มีค่าช่องนี้ (เช่นในระบบยังไม่เก็บ Finish/สูง) = ไม่เทียบ · เทียบเฉพาะเมื่อมีค่าทั้งสองฝั่ง
      if (lp && sv != null && sv !== "") ok = typeof pv === "number" || typeof sv === "number" ? (pv == null ? false : near(pv, Number(sv), 0.02)) : String(pv || "") === String(sv || "");
      rows.push({ field: lab, pv, sv, ok, used: kept(lab) ? "lib" : "pdf" });
      if (ok === false) add("bad", `${lab}: PDF ${pv ?? "—"} ≠ BOM เดิม ${sv ?? "—"}`, lab, { choice: true, code: d.code });
    }
    const md = fnum(t["M.D."]); rows.push({ field: "M.D.", pv: md, sv: null, ok: null, note: "ความยาวตัดเผื่อ" });
    rows.push({ field: "MATERIAL", pv: t.MATERIAL || "", sv: null, ok: null });
    if (t.NOTE && t.NOTE !== "-") rows.push({ field: "NOTE", pv: t.NOTE, sv: null, ok: null });
    for (const k of ["LENGTH", "HEIGHT"]) if (t[k + "_IN"]) add("info", `${k} ในแบบเป็นนิ้ว ${t[k + "_IN"]}" → ใช้ ${t[k]} มม.${k === "LENGTH" && t.A && /^[\d.]+$/.test(t.A) ? ` (ช่อง A ในแบบ = ${t.A})` : ""}`, "inch:" + k);
    if (md != null && Ln != null && md < Ln) add("info", `ในแบบ: M.D. ${md} สั้นกว่า LENGTH ${Ln} (ปกติของชิ้นตัดเฉียง — แบบจริง 313 ไฟล์เป็นแบบนี้)`, "md");   // ★ 2026-11-30 เดิม "bad" = ต้องตัดสินทุกไฟล์ทั้งที่ปกติ
    if (t.STOCK && !/^(N\/A|-)$/.test(t.STOCK) && inv && inv !== "-" && !inv.startsWith(t.STOCK)) add("warn", `ในแบบเอง: STOCK NO. ${t.STOCK} ไม่ตรงกับ INV.CODE ${inv}`, "stock");
    if (!lp) add("info", `${d.code} ใหม่ — ยังไม่มีใน BOM เดิม ใช้ค่าจาก PDF`, "new");
    if (!inv || inv === "-") add("warn", "ในแบบเอง: ไม่มี INV.CODE (ไม่รู้วัตถุดิบ)", "noinv");
    return { issues, rows };
  }
  const lh = libHolder; const Ln = fnum(t.LENGTH);
  if (!lh) add("info", `${d.kind === "panel" ? "แผง" : "ซับ"} ${d.code} ใหม่ — ยังไม่มีใน BOM เดิม ใช้ BOM จาก PDF`, "new");
  const sq = new Map();
  if (lh) for (const it of lh.items) { if ((it[4] || "") === "ยกเลิก") continue; const c = NC(it[1]); const e = sq.get(c) || { q: 0, code: it[1], t: it[0] }; e.q += it[2]; sq.set(c, e); }
  const pq = new Map();
  for (const b of d.bom) { const c = NC(b.code); if (!c) continue; if (pq.has(c)) add("warn", `ในแบบเอง: ${b.code} อยู่ 2 บรรทัด (ITEM ${pq.get(c).b.item} และ ${b.item}) — รวมจำนวนให้`, "dup:" + c); const e = pq.get(c) || { q: 0, b }; e.q += b.qty || 0; pq.set(c, e); }
  const codes = [...pq.keys(), ...[...sq.keys()].filter((c) => !pq.has(c))];
  for (const c of codes) {
    const p = pq.get(c), s = sq.get(c), b = p ? p.b : {};
    const ref = /^SA/.test(c) ? libSub(c) : libPart(c);
    const r = { item: b.item, code: p ? b.code : s.code, desc: b.desc || (ref && ref.d) || "", qp: p ? p.q : null, qs: s ? s.q : null, unit: b.qty_unit || "", lp: b.len ?? null, ls: ref ? ref.l ?? null : null, hp: b.ht ?? null, hs: ref ? ref.h ?? null : null, fp: b.fin || "", fs: ref ? ref.f || "" : "", k: p ? guessKind(b) : s.t, bad: {} };
    rows.push(r);
    if (!lh) {
      // ★ 2026-11-24 แผง / ซับใหม่ แต่ลูกเป็นเบอร์ที่มีในคลังอยู่แล้ว → ความยาวไม่ตรงต้องบอก (เดิมข้ามทั้งหมดเพราะ "ยังไม่มี BOM เดิม")
      if (ref && r.lp != null && r.ls && !near(r.lp, r.ls, 0.02)) { r.bad.l = 1; add(ref.lp ? "warn" : "bad", ref.lp ? `${r.code}: ความยาวในตารางของแบบนี้ ${r.lp} ≠ แบบของเบอร์นั้นเอง ${r.ls} → ใช้ ${r.ls} (ตามแบบพาร์ท) เว้นแต่เลือกตาม PDF นี้` : `${r.code}: ความยาว PDF ${r.lp} ≠ ในคลัง ${r.ls}`, "l:" + c, { choice: true, code: r.code }); }
      continue;
    }
    // ★ 2026-12-01 replay: BOM เดิมของแผงในคลังเก็บแค่ซับ / พาร์ท (อุปกรณ์ · ยาง · สกรู · กระจก ไม่ได้เก็บเป็นลูก) → อัพแบบแผงเดิมซ้ำ ทุกบรรทัดอุปกรณ์ขึ้น "ไม่มีใน BOM เดิม" ให้ตัดสิน (FT01-01-01: 105 จุด)
    if (!s && d.kind === "panel" && (r.k === "hw" || /^GL/.test(c))) { add("info", `${r.code}: ${r.k === "hw" ? "อุปกรณ์" : "กระจก"} — BOM เดิมของแผงไม่ได้เก็บบรรทัดนี้ ใช้ตามแบบ`, "missHw:" + c); continue; }
    if (!s) { r.bad.miss = "lib"; add("bad", `${r.code}: มีใน PDF (จำนวน ${r.qp}) แต่ไม่มีใน BOM เดิม`, "miss:" + c, { choice: true, libLabel: "ไม่เอาบรรทัดนี้", code: r.code }); continue; }
    if (!p) { r.bad.miss = "pdf"; add("bad", `${r.code}: มีใน BOM เดิม (จำนวน ${r.qs}) แต่ไม่มีใน PDF`, "gone:" + c, { choice: true, pdfLabel: "ตัดออก (ตาม PDF)", libLabel: "เก็บไว้ (ตามเดิม)", code: r.code }); continue; }
    if (!near(r.qp, r.qs)) {
      const round = (r.unit === "mm" || r.unit === "m") && Math.abs(r.qp - r.qs) <= Math.max(1.5, 0.006 * r.qs);
      r.bad.q = round ? "round" : "bad";
      add(round ? "info" : "bad", `${r.code}: จำนวน PDF ${r.qp} ${round ? "≈" : "≠"} BOM เดิม ${r.qs}${round ? " " + r.unit + " (ปัดเศษ)" : ""}`, "q:" + c, { choice: !round, code: r.code });
    }
    // ★ 2026-12-10 ทดสอบจริง P-005 (ผู้ใช้: "เคยแก้ไปแล้ว"): กฎ "ตารางในแบบแผง ≠ แบบของเบอร์นั้นเอง → ใช้แบบพาร์ท" (บรรทัดบน) มีแค่ตอนแผงใหม่
    //   แผงที่มี BOM เดิม ยังถาม "PDF ≠ BOM เดิม" เฉยๆ → เลือกตาม PDF แล้วได้ MAL132 74.6 (นิ้ว 2 15/16 ในตารางแผง) แทน 75 (ช่อง A ในแบบ MAL132 เอง)
    //   → ค่าเดิมมาจากแบบของเบอร์นั้นเอง (lp) = ใช้กฎเดียวกัน: ตามแบบพาร์ท เว้นแต่เลือกตาม PDF
    if (r.lp != null && r.ls && !near(r.lp, r.ls, 0.02)) { r.bad.l = 1; const own = ref && ref.lp; add(own ? "warn" : "bad", own ? `${r.code}: ความยาวในตารางของแบบนี้ ${r.lp} ≠ แบบของเบอร์นั้นเอง ${r.ls} → ใช้ ${r.ls} (ตามแบบพาร์ท) เว้นแต่เลือกตาม PDF นี้` : `${r.code}: ความยาว PDF ${r.lp} ≠ BOM เดิม ${r.ls}`, "l:" + c, { choice: true, code: r.code }); }
    if (r.hp != null && r.hs != null && !near(r.hp, r.hs, 0.02)) { r.bad.h = 1; add("bad", `${r.code}: สูง PDF ${r.hp} ≠ BOM เดิม ${r.hs}`, "h:" + c, { choice: true, code: r.code }); }
    if (r.fp && r.fs && r.fp !== r.fs) { r.bad.f = 1; add("bad", `${r.code}: Finish PDF ${r.fp} ≠ BOM เดิม ${r.fs}`, "f:" + c, { choice: true, code: r.code }); }
  }
  for (const b of d.bom) if (b.code && b.qty == null) add("bad", `ในแบบเอง: ${b.code} ไม่มีจำนวน`, "noq:" + b.code);
  if (d.kind === "sub") {
    const ls = libSub(d.code);
    if (ls && Ln != null && ls.l && !near(Ln, ls.l, 0.02)) add("bad", `ความยาวซับ PDF ${Ln} ≠ BOM เดิม ${ls.l}`, "subL", { choice: true, code: d.code });
    const main = d.bom.find((b) => b.len && !b.qty_unit);
    if (main && Ln != null && !near(main.len, Ln, 0.02)) add("warn", `ในแบบเอง: ยาวซับ ${Ln} ≠ ยาวพาร์ทหลัก ${main.code} ${main.len}`, "mainL");
    for (const b of d.bom) if (b.qty_unit === "mm" && Ln && b.qty > Ln) add("bad", `ในแบบเอง: ${b.code} ยาว ${b.qty} มม. มากกว่าความยาวซับ ${Ln}`, "hsL:" + b.code);
  }
  return { issues, rows };
}
// เบอร์เดียวกันใน PDF หลายไฟล์แต่ค่าไม่ตรงกัน (เช่น ยาวในตารางแผง ≠ ยาวในแบบพาร์ท)
export function crossPdf(pdfs) {
  const m = new Map();
  const put = (c, f, field, v, where) => { if (v == null || v === "" || v === "-") return; const k = NC(c) + "|" + field; (m.get(k) || m.set(k, []).get(k)).push({ f, v, where }); };
  for (const d of pdfs) {
    if (d.kind === "part" || d.kind === "sub") { put(d.code, d.file, "ความยาว", fnum(d.title.LENGTH), "หัวกระดาษ"); if (d.kind === "part") { put(d.code, d.file, "สูง", fnum(d.title.HEIGHT), "หัวกระดาษ"); put(d.code, d.file, "Finish", d.title.FINISH, "หัวกระดาษ"); } }
    for (const b of d.bom || []) { put(b.code, d.file, "ความยาว", b.len, "ITEM " + b.item); put(b.code, d.file, "สูง", b.ht, "ITEM " + b.item); put(b.code, d.file, "Finish", b.fin, "ITEM " + b.item); }
  }
  const out = new Map();
  for (const [k, a] of m) {
    if (new Set(a.map((x) => (typeof x.v === "number" ? x.v.toFixed(2) : x.v))).size < 2) continue;
    const [code, field] = k.split("|");
    const hasPart = a.find((x) => x.where === "หัวกระดาษ");
    const msg = `${code}: ${field}ไม่ตรงกันระหว่าง PDF — ${a.map((x) => `${x.f.replace(/\.pdf$/i, "")} (${x.where}) ${typeof x.v === "number" ? nlen(x.v) : x.v}`).join(" · ")}${hasPart ? " → ใช้ค่าจากแบบของเบอร์นั้นเอง" : ""}`;
    for (const x of a) { const l = out.get(x.f) || []; if (!l.includes(msg)) l.push(msg); out.set(x.f, l); }
  }
  return out;
}
export function runChecks(pdfs, { lib, ack }) {
  const cross = crossPdf(pdfs);
  return pdfs.map((d) => {
    const r = checkPdf(d, { lib, ack });
    for (const msg of cross.get(d.file) || []) r.issues.push({ lvl: "bad", msg, key: d.file + "|x:" + msg });
    const open = r.issues.filter((i) => i.lvl !== "info" && !ack[i.key]);
    const lv = open.some((i) => i.lvl === "bad") ? "bad" : open.length ? "warn" : r.issues.some((i) => i.lvl !== "info") ? "done" : r.issues.length ? "info" : "ok";
    return { d, ...r, lv, open: open.length };
  });
}

// ══ นับแผงต่อแบบ (แทนชีต Units) + แตก BOM ทั้งใบ ══
export function countUnits(units, bom) {
  const m = new Map();
  for (const u of units) { const k = String(u.unit || "").trim(); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].sort((a, b) => ncmp(a[0], b[0])).map(([unit, qty]) => ({ unit, qty, has: !!(bom.panels[findKey(bom.panels, unit)] || null) }));
}
// picks = โหมด "เฉพาะซับ/พาร์ท" (ไม่มีแผง): [{ code, kind:"sub"|"part", qty }] — ซับที่เลือกแตกลูกลงไปทุกชั้นเหมือนซับใต้แผง
// ★ 2026-10-26 บรรทัดของซับที่ explode ใช้: BOM ระบบ (items) + บรรทัดจาก PDF ที่มีแต่ใน full และเป็นของไม่มี QR
//   (สกรู/ยาง = hw · กระจก GL…) → Total Mat. (FIXING / GLASS) ครบ · พาร์ท QR / ซับ ที่มีแต่ใน full ไม่เอา (ยอดผลิตยึด BOM ระบบ)
export function explodeLines(sub) {
  const its = sub.items || [];
  if (!sub.full || !sub.full.length) return its;
  const have = new Set(its.map((i) => NC(i[1])));
  const extra = sub.full.filter((f) => (f[4] || "") !== "ยกเลิก" && !have.has(NC(f[1])) && (f[0] === "hw" || (f[0] !== "sub" && /^GL/i.test(String(f[1])))));
  return extra.length ? [...its, ...extra] : its;
}
export function explode(units, bom, picks = null) {
  const subs = new Map(), parts = new Map();
  const walk = (items, mult, depth, parentKind, seen) => {
    for (const it of items) {
      const [t, code, q] = it;
      if ((it[4] || "") === "ยกเลิก") continue;
      const n = mult * (q || 0);
      if (t === "sub") {
        const s = subs.get(code) || { code, qty: 0, depth };
        s.qty += n; s.depth = Math.min(s.depth, depth); subs.set(code, s);
        const sk = findKey(bom.subs, code);
        if (sk && !seen.has(sk)) walk(explodeLines(bom.subs[sk]), n, depth + 1, "sub", new Set([...seen, sk]));
      } else {
        const key = findLatest(bom.parts, code) || code;   // ★ 2026-11-03 BOM เขียนรุ่นเก่า แต่คลังมีรุ่นใหม่กว่า → ปล่อยรุ่นล่าสุด
        const p = parts.get(key) || { code: key, qty: 0, loose: 0, kind: t };
        p.qty += n; if (parentKind === "panel") p.loose += n; parts.set(key, p);
      }
    }
  };
  for (const c of countUnits(units, bom)) if (c.has) walk(bom.panels[findKey(bom.panels, c.unit)].items, c.qty, 1, "panel", new Set());
  for (const pk of picks || []) {
    const q = Number(pk.qty) || 0; if (!(q > 0)) continue;
    if (pk.kind === "sub") {
      const sk = findKey(bom.subs, pk.code); const code = sk || pk.code;
      const s = subs.get(code) || { code, qty: 0, depth: 1 }; s.qty += q; s.depth = 1; subs.set(code, s);
      if (sk) walk(explodeLines(bom.subs[sk]), q, 2, "sub", new Set([sk]));
    } else {
      const code = findLatest(bom.parts, pk.code) || pk.code;
      const p = parts.get(code) || { code, qty: 0, loose: 0, kind: "part" }; p.qty += q; p.loose += q; parts.set(code, p);
    }
  }
  return { subs, parts };
}
// Description ที่คนกรอก + วัสดุตามแบบ (ช่องแยก) → เก็บบรรทัดเดียวใน Description · ตัดของเดิมก่อนต่อท้ายเสมอ บันทึกซ้ำกี่รอบก็ไม่เบิ้ล · เทส: test_72_add_item
const DM_RE = /\s*(?:·\s*)?วัสดุตามแบบ:.*$/su;
export const descWithDm = (d, dm) => { const base = String(d || "").trim(), m = String(dm || "").trim(); if (!m) return base; const b = base.replace(DM_RE, "").trim(); return b ? `${b} · วัสดุตามแบบ: ${m}` : `วัสดุตามแบบ: ${m}`; };
// ชื่อชั่วคราวในใบปะหน้า (SEE DRAWING …) = ไม่ใช่เบอร์จริง → ให้คนกรอกเบอร์เอง
export const isPlaceholderCode = (c) => { const s = String(c || "").trim(); return !s || /SEE\s*DRAW|^[-–—.]+$|^(TBD|N\/?A)$/i.test(s); };
// พาร์ทที่เลือกตรงๆ แต่ซับที่เลือกไว้ (หรือแผง) พ่วงมาให้แล้ว = นับซ้ำ · จับคู่ตามรหัสเต็ม (A กับ B คนละเบอร์) · เทส: test_71_pick_overlap
export function pickOverlap(units, bom, picks) {
  const all = picks || [];
  const direct = all.filter((p) => p.kind !== "sub" && Number(p.qty) > 0);
  if (!direct.length) return [];
  const have = [...explode(units, bom, all.filter((p) => p.kind === "sub")).parts.values()];
  const out = [];
  for (const p of direct) {
    const key = findLatest(bom.parts, p.code) || p.code;
    const e = have.find((x) => NC(x.code) === NC(key));
    if (e && e.qty > 0) out.push({ code: key, pick: p.code, direct: Number(p.qty), have: e.qty, total: e.qty + Number(p.qty) });
  }
  return out;
}
// เช็กลิสต์ PDF ของใบนี้: แผงจาก Unit → ซับจาก BOM แผง → พาร์ท (เฉพาะงานตัด/พับ/เหล็ก)
export function coverage(units, bom, pdfs, catOf) {
  const pdfOf = (kind, c) => pdfs.find((d) => d.kind === kind && NC(d.code) === NC(c));
  const panels = countUnits(units, bom).map((r) => ({ code: r.unit, qty: r.qty, src: pdfOf("panel", r.unit) ? "pdf" : r.has ? "lib" : "none" }));
  const subs = new Map(), parts = new Map();
  const walk = (items, from) => {
    for (const it of items) {
      if ((it[4] || "") === "ยกเลิก") continue;
      const [k, c] = it;
      if (k === "sub") { if (!subs.has(c)) { subs.set(c, from); const sk = findKey(bom.subs, c); if (sk) walk(subLines(bom.subs[sk]), c); } }
      else if (k === "part") { if (QR_CATS.has(catOf(c, "part")) && !parts.has(c)) parts.set(c, from); }
    }
  };
  for (const p of panels) { const pk = findKey(bom.panels, p.code); if (pk) walk(bom.panels[pk].items, p.code); }
  // ★ 2026-12-03 ทดสอบบนจอ (P-005): ซับที่ลงที่หน้า "ซับ / พาร์ท ของโปรเจค" มี BOM ใน full (LIB.subItems) · items ว่าง (ยังไม่มี bom_components)
  //   เดิมดูแค่ items → ขึ้น "ขาด / ยังไม่มีแบบ" ทั้งที่มีแบบแล้ว (พาร์ทในซับเข้าใบครบ) → ใช้ subLines (items + full) เหมือนที่อื่น
  const subL = [...subs].map(([c, from]) => { const s = bom.subs[findKey(bom.subs, c)]; return { code: c, from, src: pdfOf("sub", c) ? "pdf" : s && subLines(s).length ? "lib" : "none" }; });
  const partL = [...parts].map(([c, from]) => { const p = bom.parts[findKey(bom.parts, c)]; return { code: c, from, src: pdfOf("part", c) ? "pdf" : p && (p.m || p.binv || p.bm || p.lp) ? "lib" : "none" }; });   // ★ 2026-11-24 lp = มีแบบ PDF ของเบอร์นี้ในคลังของโปรเจคแล้ว (อัพไว้ก่อน / ทีหลังก็นับ)
  const need = new Set([...panels.map((x) => NC(x.code)), ...subL.map((x) => NC(x.code)), ...partL.map((x) => NC(x.code))]);
  const orphan = pdfs.filter((d) => d.kind !== "unknown" && !need.has(NC(d.code)));
  return { panels, subs: subL, parts: partL, orphan };
}

// สำหรับ pytest (ส่งฟังก์ชัน catOf ข้าม JSON ไม่ได้) — ใช้กฎหมวดมาตรฐาน
export const coverageTest = (units, bom, pdfs) => coverage(units, bom, pdfs, (code, k) => ruleCat(code, k));
// ══ ตรวจ Address & Unit ══
export const UNIT_RE = /^UA\d{4}[A-Z]?$/i;
// ★ Mockup (PMU / VMU / EMU): แผงไม่มีที่อยู่ติดตั้ง → ติดแท็ก mock ได้ ไม่ต้องกรอก Address
//   ระบบออกที่อยู่สมมติ MOCK-EMU-1, MOCK-EMU-2… ให้ (ใช้เป็นกุญแจ QR/ล็อต/ยกเลิก เหมือนที่อยู่จริง · ไม่ซ้ำกับ Release อื่น)
export const MOCK_RE = /^(PMU|VMU|EMU)(?![A-Z0-9])/i;
export const MOCK_ADDR_RE = /^(MOCK[\s-]?UP|MOCK|MU|PMU|VMU|EMU)$/i;
export const mockType = (unit) => (String(unit || "").trim().toUpperCase().match(MOCK_RE) || [])[1] || "";
export const isMockAddr = (a) => /^MOCK-[A-Z]+-\d+$/.test(String(a || "").trim().toUpperCase());
export function normMockUnits(units, usedAddr) {
  const taken = new Set(); units.forEach((u) => { const a = String(u.addr || "").trim().toUpperCase(); if (a && !(u.mock && isMockAddr(a))) taken.add(a); });
  const nextN = new Map();
  return units.map((u0) => {
    let u = u0; const un = String(u.unit || "").trim().toUpperCase(); let a = String(u.addr || "").trim().toUpperCase();
    let mock = u.mock;
    if (mock === undefined && ((!a && mockType(un)) || MOCK_ADDR_RE.test(a))) mock = true;       // auto: ไม่มี Address + ชื่อขึ้นต้น PMU/VMU/EMU, หรือพิมพ์ Mockup ในช่อง Address
    if (mock && MOCK_ADDR_RE.test(a)) a = "";
    if (mock) {
      if (!isMockAddr(a) || taken.has(a) || (usedAddr && usedAddr.has(a))) {
        const t = mockType(un) || "MU"; let n = nextN.get(t) || 1; let k = `MOCK-${t}-${n}`;
        while (taken.has(k) || (usedAddr && usedAddr.has(k))) { n++; k = `MOCK-${t}-${n}`; }
        nextN.set(t, n + 1); a = k;
      }
      taken.add(a);
    } else if (isMockAddr(a) && u.mock === false) a = "";                                   // เอาแท็ก Mockup ออก → ล้างที่อยู่สมมติ ให้กรอกจริง
    return a === u.addr && mock === u.mock ? u : { ...u, addr: a, ...(mock !== undefined ? { mock } : {}) };
  });
}
// ★ 2026-11-03 แผง Mockup ใส่ "จำนวน" ได้ (PMU/VMU ปล่อยเหมือนกันหลายแผง ใช้ PDF ชุดเดียว) — แถวดิบ 1 แถว qty N
//   → กางเป็น N แผง (1 QR ต่อแผง) ก่อนใช้ทุกที่ปลายทาง · ที่อยู่สมมติ MOCK-xxx-n ออกใหม่ตามลำดับหลังกาง
export const mockQty = (u) => (u && u.mock ? Math.max(1, Math.min(999, Math.round(Number(u.qty) || 1))) : 1);
export function expandUnits(units, usedAddr) {
  if (!units.some((u) => u.mock && mockQty(u) > 1)) return units;
  const out = [];
  for (const u of units) { const n = mockQty(u); if (n === 1) out.push(u); else for (let i = 0; i < n; i++) out.push({ ...u, addr: "", qty: undefined, _of: u }); }
  return normMockUnits(out, usedAddr);
}
// ★ 2026-11-04 "เบอร์นี้ใช้ในอะไร / มาจากแผงไหน" — ไล่ขึ้นจาก BOM ของแผน: พาร์ท → ซับ (ทุกชั้น) → แผง
//   คืน fn(code) → { subs:[…], panels:[…] } (ตัดบรรทัด "ยกเลิก" · กันวนซ้ำ) · ใช้ที่หน้าล็อตที่ปล่อยแล้ว
export function originIndex(bom) {
  const par = new Map();
  const add = (child, parent) => { const k = NC(child); if (!par.has(k)) par.set(k, []); par.get(k).push(parent); };
  for (const [pc, p] of Object.entries((bom && bom.panels) || {})) for (const it of p.items || []) if ((it[4] || "") !== "ยกเลิก") add(it[1], { kind: "panel", code: pc });
  for (const [sc, sub] of Object.entries((bom && bom.subs) || {})) for (const it of sub.items || []) if ((it[4] || "") !== "ยกเลิก") add(it[1], { kind: "sub", code: sc });
  return (code) => {
    const subs = [], panels = [], seen = new Set();
    const walk = (c, d) => { if (d > 8) return; for (const q of par.get(NC(c)) || par.get(baseOf(c)) || []) { const k = q.kind + "|" + NC(q.code); if (seen.has(k)) continue; seen.add(k); if (q.kind === "panel") panels.push(q.code); else { subs.push(q.code); walk(q.code, d + 1); } } };
    walk(code, 0);
    return { subs, panels };
  };
}
export function unitIssues(units, usedAddr) {
  const row = {}, block = [], warn = []; const seen = new Map();
  units.forEach((u, i) => { const a = String(u.addr || "").trim().toUpperCase(); if (a) { if (!seen.has(a)) seen.set(a, []); seen.get(a).push(i); } });
  let nInc = 0, nDup = 0, nUsed = 0, nOdd = 0;
  units.forEach((u, i) => {
    const is = []; const a = String(u.addr || "").trim().toUpperCase(); const un = String(u.unit || "").trim();
    const mk = !!u.mock;
    if (!un || (!a && !mk)) { is.push(["bad", "ข้อมูลไม่ครบ"]); nInc++; }
    if (a && seen.get(a).length > 1) { is.push(["bad", `ซ้ำ (แถว ${seen.get(a).map((x) => x + 1).join(", ")})`]); nDup++; }
    if (a && usedAddr && usedAddr.has(a)) { is.push(["bad", `อยู่ใน ${usedAddr.get(a)} แล้ว`]); nUsed++; }
    // ★ 2026-12-01 replay ใบจริง: แผงมีหลายรูปแบบ (MUA-601 · PUA-101 · AMU-201 · FT01-01-01 · FT06-015KP · CW-VMU-001) — เดิมเตือนทุกแบบที่ไม่ใช่ UA#### (AU ทั้งใบขึ้นเตือน)
    //   เตือนเฉพาะที่น่าจะพิมพ์ผิด: ขึ้นต้น UA แต่ไม่ครบรูปแบบ (UA12O1 · UA123) / มีตัว O ปนในตัวเลข / ไม่มีตัวเลขเลย
    // UA-2001 (มีขีด · A10036) = ปกติเหมือน UA2001
    const oddUnit = (x) => (/^UA/i.test(x) && !UNIT_RE.test(x.replace(/^UA-/i, "UA"))) || /\dO|O\d/i.test(x.replace(/^[A-Z]+/i, "")) || !/\d/.test(x);
    if (un && oddUnit(un) && !mk && !mockType(un)) { is.push(["warn", /O/i.test(un.slice(2)) ? "รูปแบบแปลก (ตัว O หรือ 0?)" : "รูปแบบแปลก"]); nOdd++; }
    if (is.length) row[i] = is;
  });
  if (nInc) block.push(`ข้อมูลไม่ครบ ${nInc} แถว`);
  if (nDup) block.push(`ที่อยู่ซ้ำ ${nDup} แถว`);
  if (nUsed) block.push(`ที่อยู่ใช้ใน Release อื่นแล้ว ${nUsed} แถว`);
  if (nOdd) warn.push(`Unit รูปแบบแปลก ${nOdd} แถว`);
  return { row, block, warn };
}
// ★ 2026-11-11 ชั้นของแผง (plan.units[].floor) — แยกตารางตามชั้นเหมือนแท็บ L13 / L14 / LOB ใน Excel
export const FLOOR_RE = /^(?:[A-Z]{0,3}[-\s]?\d{1,3}[A-Z]?|LOB|LOBBY|ROOF|RF|GF?|MZ|PODIUM)$/i;
export const floorKey = (u) => normFloor((u && u.floor) || "");   // ★ S6: "14" กับ "L14" = ชั้นเดียวกัน
// ★ 2026-11-12 S6: ชั้นเขียนได้หลายแบบ → ตัวเดียวกัน: "1" / "01" / "L1" / "L01" / "ชั้น 1" / "Floor 1" / "Level 1" / "LV1" = "L1" · อื่น ๆ (B1 · LOB · ROOF) = ตัวพิมพ์ใหญ่ตามเดิม
export function normFloor(v) {
  const t = String(v ?? "").trim().toUpperCase().replace(/\s+/g, " "); if (!t) return "";
  const m = /^(?:ชั้น|ชั้นที่|FLOOR|FLR|LEVEL|LVL|LV|L)?\s*-?\s*0*(\d{1,3})$/.exec(t);
  return m ? `L${m[1] === "" ? "0" : m[1]}` : t;
}
const floorLike = (v) => FLOOR_RE.test(String(v || "").trim()) || /^(?:ชั้น|ชั้นที่|FLOOR|FLR|LEVEL|LVL)\s*\d{1,3}$/i.test(String(v || "").trim());
export function floorsOf(units) {
  const m = new Map(); for (const u of units || []) { const f = floorKey(u); m.set(f, (m.get(f) || 0) + 1); }
  return [...m.entries()].map(([f, n]) => ({ f, n })).sort((a, b) => (a.f === "" ? 1 : b.f === "" ? -1 : a.f.localeCompare(b.f, "en", { numeric: true })));
}
// วางจาก Excel: 2 คอลัมน์ Address | Unit (สลับลำดับได้ · มีหัวตารางได้ · คอลัมน์เดียว = ข้าม)
export function parseUnitsPaste(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n").filter((l) => l.trim());
  if (!lines.length) return { rows: [], skipped: 0 };
  const cells = lines.map((l) => l.split("\t").map((c) => c.trim()));
  let ui = 0, ai = 1, start = 0;
  const h = cells[0].map((c) => c.toLowerCase());
  const hu = h.findIndex((c) => /unit|แบบ/.test(c)), ha = h.findIndex((c) => /addr|ที่อยู่|ตำแหน่ง/.test(c));
  if (hu >= 0 && ha >= 0) { ui = hu; ai = ha; start = 1; }
  else {
    // ไม่มีหัว: คอลัมน์ไหนหน้าตาเป็น UAxxxx = Unit
    const sample = cells.slice(0, 20);
    const unitLike = (x) => UNIT_RE.test(x || "") || MOCK_RE.test(x || "");
    const score = (i) => sample.filter((r) => unitLike(r[i])).length;
    const w = Math.max(...cells.map((r) => r.length));
    let best = 0; for (let i = 1; i < w; i++) if (score(i) > score(best)) best = i;
    // ★ 2026-11-12 ผู้ใช้: "Address ขึ้นก่อน" → ดูไม่ออกว่าคอลัมน์ไหนเป็น Unit = ถือว่าเรียง Address | Unit (เดิม Unit | Address)
    if (score(best) === 0 && w > 1) best = 1;
    ui = best; ai = ui === 0 ? 1 : 0;
    // ★ 2026-11-18 sim-test S10: วางแถวเดียว (ไม่มีหัวตาราง) ที่ Unit ไม่ใช่รูป UAxxxx (เช่น A-101 | MTG01-5001) เดิมถูกถือเป็นหัวตาราง → "ไม่พบข้อมูล"
    if (sample.length > 1 && !unitLike(cells[0][ui]) && score(ui) >= Math.min(2, sample.length - 1)) start = 1;
  }
  // ★ 2026-11-11 คอลัมน์ "ชั้น" (ไม่บังคับ): หัวตาราง ชั้น/Floor/Level หรือคอลัมน์ที่ 3 ที่หน้าตาเป็นชั้น (L13 · B1 · LOB · 14)
  let fi = h.findIndex((c) => /ชั้น|floor|level|^lv/.test(c)); if (!(hu >= 0 && ha >= 0)) fi = -1;
  // ★ 2026-11-12 S6: ไม่มีหัว + คอลัมน์ชั้นเป็นตัวเลขล้วน (1 2 3) หรือ "ชั้น 2" = ใช้เป็นชั้นด้วย (เดิมต้องมีตัวอักษร → ชั้นหายเงียบ)
  const w0 = Math.max(...cells.map((r) => r.length)); const extra = [];
  if (fi < 0) { for (let i = 0; i < w0; i++) { if (i === ui || i === ai) continue; const vals = cells.slice(start).map((r) => (r[i] || "").trim()).filter(Boolean); if (vals.length && vals.every(floorLike)) { fi = i; break; } } }
  for (let i = 0; i < w0; i++) { if (i === ui || i === ai || i === fi) continue; if (cells.slice(start).some((r) => (r[i] || "").trim())) extra.push(i + 1); }
  const rows = []; let skipped = 0;
  for (const r of cells.slice(start)) {
    const unit = (r[ui] || "").trim().toUpperCase(), addr = (r[ai] || "").trim().toUpperCase();
    const floor = fi >= 0 ? normFloor(r[fi]) : "";
    if (!unit && !addr) { skipped++; continue; }
    if (floor && !(mockType(unit) && /^\d{1,3}$/.test(addr))) { rows.push({ unit, addr, floor }); continue; }
    if (mockType(unit) && /^\d{1,3}$/.test(addr) && Number(addr) >= 1) { rows.push({ unit, addr: "", mock: true, qty: Number(addr) }); continue; }   // ★ "PMU-01 | 4" = Mockup 4 แผง
    rows.push({ unit, addr });
  }
  return { rows, skipped, extraCols: extra };   // extraCols = คอลัมน์ (เริ่ม 1) ที่ไม่รู้ว่าเป็นอะไร → ไม่ได้ใช้ (บอกผู้ใช้)
}
// ★ 2026-10-16: นำเข้า Unit | Address จากไฟล์ PDF (ตารางแบบ text ไม่ใช่สแกน) → ข้อความแท็บคั่น ส่งต่อ parseUnitsPaste
//   จัดแถวตามตำแหน่งแนวตั้ง · แถวที่มี token รูปแบบ UAxxxx = Unit, token ที่เหลือตัวแรกที่หน้าตาเป็นที่อยู่ (มีเลข/ขีด) = Address
// ★ 2026-12-01 replay A10036: ใบ "PANEL MARKING" ไม่มีจำนวน — แผงอยู่ในแบบรูปด้าน (TG100…): ที่อยู่ "02-SOUTH-008" อยู่เหนือแบบแผง "UA-2003"
//   ws = [{ t, x, y }] (y บนลงล่าง) → [{ unit, addr }] จับคู่ที่อยู่กับเบอร์แผงที่อยู่ใต้ลงมาใกล้สุด (คอลัมน์เดียวกัน)
export const ELEV_ADDR_RE = /^[A-Z]?\d{1,2}-(?:N|S|E|W|NORTH|SOUTH|EAST|WEST|[A-Z]{1,6})-\d{2,4}[A-Z]?$/i;
export const ELEV_UNIT_RE = /^[A-Z]{1,4}-?\d{3,5}[A-Z]?$/i;
export function elevationUnits(ws) {
  const addrs = (ws || []).filter((w) => ELEV_ADDR_RE.test(w.t));
  const units = (ws || []).filter((w) => ELEV_UNIT_RE.test(w.t) && !ELEV_ADDR_RE.test(w.t));
  const out = []; const seen = new Set();
  for (const a of addrs) {
    let best = null, bd = 1e9;
    for (const u of units) { const dy = u.y - a.y, dx = Math.abs(u.x - a.x); if (dy <= 0.5 || dy > 30 || dx > 40) continue; const d = dy * 2 + dx; if (d < bd) { bd = d; best = u; } }
    const addr = a.t.toUpperCase(); if (!best || seen.has(addr)) continue;
    seen.add(addr); out.push({ unit: best.t.toUpperCase(), addr });
  }
  return out;
}
export async function readUnitsPdf(pdfjsLib, data) {
  const doc = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
  const lines = []; const allWs = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const ws = [];
      for (const it of tc.items) {
        if (!it.str || !it.str.trim()) continue;
        const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
        ws.push({ t: it.str.trim(), x: tx[4], y: tx[5] });
      }
      for (const w of ws) for (const t of w.t.split(/\s+/)) if (t) allWs.push({ t, x: w.x, y: w.y + p * 10000 });   // หน้าใหม่ = ไม่จับคู่ข้ามหน้า
      ws.sort((a, b) => a.y - b.y || a.x - b.x);
      let cur = null;
      for (const w of ws) {
        if (cur && Math.abs(w.y - cur.y) <= 3) cur.w.push(w); else { cur = { y: w.y, w: [w] }; lines.push(cur); }
      }
    }
  } finally { try { doc.destroy(); } catch { /* ignore */ } }
  const out = []; let skipped = 0;
  for (const ln of lines) {
    const toks = ln.w.sort((a, b) => a.x - b.x).flatMap((w) => w.t.split(/\s+/)).filter(Boolean);
    const ui = toks.findIndex((t) => UNIT_RE.test(t));
    if (ui < 0) { skipped++; continue; }
    const rest = toks.filter((_, i) => i !== ui);
    const addr = rest.find((t) => /\d/.test(t) && /[-_\/]/.test(t)) || rest.find((t) => /\d/.test(t)) || "";
    out.push(`${toks[ui]}\t${addr}`);
  }
  // แบบรูปด้าน (ที่อยู่เหนือเบอร์แผง) — ได้มากกว่าแบบตาราง = ใช้แบบนี้
  const ev = elevationUnits(allWs);
  if (ev.length >= 2 && ev.length > out.length) return { text: ["Unit\tAddress", ...ev.map((r) => `${r.unit}\t${r.addr}`)].join("\n"), found: ev.length, skipped: 0, elevation: true };   // มีหัว = ไม่ต้องเดาคอลัมน์ (UA-2003 ไม่ใช่รูป UA####)
  return { text: out.join("\n"), found: out.length, skipped };
}
// ที่อยู่ที่ใช้ไปแล้ว (เก็บในหมายเหตุของ Release แผง แบบ "ที่อยู่: 25-E-301, 25-E-302")
export const ADDR_TAG = "ที่อยู่:";
export function addrNote(addrs) { return `${ADDR_TAG} ${addrs.join(", ")}`; }
export function addrsFromNote(note) {
  const s = String(note || ""); const i = s.indexOf(ADDR_TAG); if (i < 0) return [];
  return s.slice(i + ADDR_TAG.length).split(/[,\n]/).map((x) => x.trim().toUpperCase()).filter(Boolean);
}

// ══ สรุปสิ่งที่จะสร้างตอนบันทึก (ใช้ทั้งหน้าจอขั้น ④ และตอนบันทึกจริง) ══
//   panels: แบบแผง × จำนวน (QR 1 ต่อที่อยู่) · subs: ซับทุกชั้น (QR ต่อชุด) · parts: งานตัด/พับ/เหล็ก (QR ต่อชิ้น)
//   glass / hw / other = ไม่ทำ QR (ใบเบิก)
export function planRelease(units, bom, catOf, picks = null) {
  // หมวดที่ office ตั้งเอง (Setting) ไม่ใช่หมวดมาตรฐาน → ผลิต/ใบงานคิดจากหมวดอัตโนมัติ (base) · หมวดที่โชว์ = ที่ตั้งเอง
  const cnt = countUnits(units, bom);
  const ex = explode(units, bom, picks);
  const addrOf = new Map();
  for (const u of units) { const k = String(u.unit || "").trim(); if (!k) continue; (addrOf.get(k) || addrOf.set(k, []).get(k)).push(String(u.addr || "").trim().toUpperCase()); }
  const panels = cnt.map((c) => ({ code: c.unit, qty: c.qty, has: c.has, addrs: addrOf.get(c.unit) || [], d: (bom.panels[findKey(bom.panels, c.unit)] || {}).d || "" }));
  const subs = [...ex.subs.values()].map((s) => { const sd = bom.subs[findKey(bom.subs, s.code)] || {}; return { code: s.code, qty: s.qty, depth: s.depth, d: sd.d || "", l: sd.l ?? null, hasBom: !!(sd.items && sd.items.length), proc: null }; }).sort((a, b) => ncmp(a.code, b.code));
  const parts = [], glass = [], hw = [], other = [];
  for (const p of ex.parts.values()) {
    if (!(p.qty > 0)) continue;
    const d = bom.parts[findKey(bom.parts, p.code)] || {};
    const k = d.k === "hw" || p.kind === "hw" ? "hw" : d.k || p.kind || "part";   // บรรทัดจาก PDF ที่อ่านเป็นสกรู/ยาง (hw) → ใบเบิก ไม่ใช่พาร์ท QR
    const cat = catOf(p.code, k);
    const base = PART_CATS.includes(cat) ? cat : ruleCat(p.code, k, d.binv || d.m || "");
    const row = { code: p.code, qty: p.qty, cat, base, k, d: d.d || "", l: d.l ?? null, h: d.h ?? null, f: d.f || "", ...(d.ff ? { ff: 1 } : {}), inv: d.binv || d.m || "", ml: d.ml ?? null, u: d.u || "", mm: !!d.mm, rev: d.rev || "", bw: d.bw ?? null, bh: d.bh ?? null };   // bw × bh = DEVELOP SIZE (แผ่นคลี่)
    if (k === "hw" || base === "FASTENER & GASKET") hw.push(row);
    else if (base === "GLASS") glass.push(row);
    else if (QR_CATS.has(base)) parts.push(row);
    else other.push(row);
  }
  const by = (a, b) => ncmp(a.code, b.code);
  parts.sort(by); glass.sort(by); hw.sort(by); other.sort(by);
  return { panels, subs, parts, glass, hw, other, ex };
}
// BOM ที่จะตั้งในระบบ (ตาราง bom_components) ของแผง/ซับ — ลูก = ซับ + พาร์ทที่มี QR เท่านั้น
//   (กระจก / สกรู / ยาง ไม่มี QR → ใส่ใน BOM จะทำให้หน้าตรวจประกอบรอลูกที่สแกนไม่ได้)
//   BOM เก็บจำนวนเต็มต่อชุด → ปัดเศษ + คืนรายการที่ปัดไว้เตือน
export function bomForSave(bom, plan, catOf) {
  const qrPart = new Set(plan.parts.map((p) => NC(p.code)));
  const subSet = new Set(plan.subs.map((s) => NC(s.code)));
  const out = []; const frac = [];
  const take = (code, kind, items) => {
    const comp = new Map();
    for (const it of items || []) {
      if ((it[4] || "") === "ยกเลิก") continue;
      const [t, c, q] = it; const n = NC(c);
      if (!(t === "sub" ? subSet.has(n) : qrPart.has(n))) continue;
      if (!(q > 0)) continue;
      const e = comp.get(n) || { code: c, qty: 0, kind: t === "sub" ? "sub" : "part" }; e.qty += q; comp.set(n, e);
    }
    const children = [...comp.values()].map((e) => { const r = Math.max(1, Math.round(e.qty)); if (Math.abs(r - e.qty) > 1e-9) frac.push(`${code} › ${e.code}: ${e.qty} → ${r}`); return { ...e, qty: r }; });
    if (children.length) out.push({ code, kind, children });
  };
  for (const p of plan.panels) if (p.has) take(p.code, "panel", bom.panels[findKey(bom.panels, p.code)].items);
  for (const s of plan.subs) { const sk = findKey(bom.subs, s.code); if (sk) take(s.code, "subassembly", bom.subs[sk].items); }
  void catOf;
  return { list: out, frac };
}

// Release / ที่อยู่ที่ใช้แล้วในโปรเจค (จากรายการ Release ที่หน้า "ปล่อยงาน" โหลดไว้แล้ว — ไม่ต้องโหลดซ้ำ)
export function projectContext(releases, projectCode) {
  const orders = new Map(); const usedAddr = new Map();
  for (const r of releases || []) {
    if (projectCode && r.part_master?.projects?.code !== projectCode) continue;
    const ro = String(r.release_order || "").trim(); if (!ro) continue;
    const o = orders.get(ro) || { code: ro, parts: 0, panels: 0, date: r.release_date };
    o.parts++; if (r.part_master?.kind === "panel") o.panels += Number(r.qty) || 0;
    if (String(r.release_date) > String(o.date)) o.date = r.release_date;
    orders.set(ro, o);
    if (r.part_master?.kind === "panel") for (const a of addrsFromNote(r.note)) usedAddr.set(a, ro);
  }
  return { orders: [...orders.values()].sort((a, b) => String(b.date).localeCompare(String(a.date))), usedAddr };
}
// เลข Release: P-ตัวเลข (+ "(…)" ต่อท้ายได้) · เทียบซ้ำแบบเลขเดียวกัน P-9 = P-09 = P-009 (กติกาเดียวกับ releaseOrderKey ใน supabase.js)
export const RELEASE_ORDER_RE = /^P-\d+(\s*\(.*\))?$/i;
export function normalizeRO(raw) {
  let s = String(raw || "").replace(/[‐-―−]/g, "-").trim().toUpperCase();   // ★ 2026-12-10 ขีดยาว (– จาก Word / Excel) = ขีดธรรมดา
  if (!s) return "";
  // ★ 2026-12-11 ใบ Modify จริงเขียน "PRJ01- P-005" / "PRJ01-US P-005" (รหัสโปรเจคนำหน้า) → เดิมจับใบไม่เจอ "ไม่พบ Release" · ตัดรหัสโปรเจคออก
  { const pm = s.match(/^[A-Z]{1,4}\d{2,}(?:-[A-Z]{1,3})?\s*-?\s*(P\s*-?\s*\d+[\s\S]*)$/); if (pm) s = pm[1].trim(); }
  if (/^\d+$/.test(s)) return `P-${s.padStart(3, "0")}`;
  const m = s.match(/^P\s*-?\s*0*(\d+)(\s*\(.*\))?$/);
  if (m) return `P-${m[1].padStart(3, "0")}${m[2] ? " " + m[2].trim() : ""}`;
  return s;
}
export function roKey(raw) {
  const s = String(raw || "").trim().toUpperCase();
  const m = s.match(/^P\s*-?\s*0*(\d+)(?:\.0*(\d+))?\s*(\(.*\))?$/);
  return m ? `P-${Number(m[1])}${m[2] ? "." + Number(m[2]) : ""}${m[3] ? m[3].replace(/\s+/g, "") : ""}` : s.replace(/\s+/g, "");
}

// ══════════════════════════════════════════════════════════════════════════
// ปล่อยเป็นล็อต (P-142.1 / .2 / …) — office เลือกเองว่าจะปล่อยอะไร ไปทำที่ไหน
//   ล็อต = releases.release_order = "P-142.1" (ตารางเดิม) · แผน Release (P-142) เก็บ ที่อยู่ + BOM + งาน/ปลายทาง
// ══════════════════════════════════════════════════════════════════════════
// ใบงาน (ปลายทาง) ที่ office ส่งของไปทำ — ตามชีตในไฟล์จริง (Book1: MACHINING PART · BENDING · STEEL · SUB A'ssy (พับ/เชื่อม/Site Item/ยิง))
//   label = หัวใบสั่งผลิต (เก็บในหมายเหตุ release "ใบ: …" — อย่าเปลี่ยน) · tab = ชื่อชีตใน Excel
// ★ 2026-10-26 ชื่อเดียวกันทุกที่ (การ์ด/แท็บในแอป · ชื่อชีต Excel · หัวใบที่พิมพ์ · ชิปเลือกใบ): label = tab = ชื่อหมวดพาร์ท
//   aka = ชื่อเดิมที่เคยเขียนลงหมายเหตุ "ใบ: …" ของล็อตที่ปล่อยไปแล้ว → ยังอ่านได้ (sheetKeyOf)
export const SHEETS = [
  { k: "CUTTING", kind: "part", label: "MACHINING PART", tab: "MACHINING PART", th: "งานตัด / เจาะ / บาก", en: "MACHINING PART", thEn: "Cutting / drilling / notching" },
  { k: "BENDING", kind: "part", label: "BENDING PART", tab: "BENDING PART", th: "งานพับ", aka: ["BENDING"], en: "BENDING PART", thEn: "Bending" },
  { k: "STEEL", kind: "part", label: "STEEL PART", tab: "STEEL PART", th: "งานเหล็ก", aka: ["STEEL"], en: "STEEL PART", thEn: "Steel work" },
  { k: "พับ", kind: "sub", label: "SUB-ASSEMBLY (พับ)", tab: "SUB-ASSEMBLY (พับ)", th: "ซับงานพับ", aka: ["SUB-ASSEMBLY (งานพับ)", "SUB A'ssy (พับ)"], en: "SUB-ASSEMBLY (Bending)", thEn: "Bending sub-assembly" },
  { k: "เชื่อม", kind: "sub", label: "SUB-ASSEMBLY (เชื่อม)", tab: "SUB-ASSEMBLY (เชื่อม)", th: "ซับงานเชื่อม", aka: ["SUB-ASSEMBLY (งานเชื่อม)", "SUB A'ssy (เชื่อม)"], en: "SUB-ASSEMBLY (Welding)", thEn: "Welding sub-assembly" },
  { k: "ยิง", kind: "sub", label: "SUB-ASSEMBLY (ยิง)", tab: "SUB-ASSEMBLY (ยิง)", th: "ซับงานยิงประกอบ", aka: ["SUB A'ssy (ยิง)", "SUB-ASSEMBLY (งานยิงประกอบ)"], en: "SUB-ASSEMBLY (Fastening)", thEn: "Fastening sub-assembly" },
  { k: "Site Item", kind: "sub", label: "SUB-ASSEMBLY (Site Item)", tab: "SUB-ASSEMBLY (Site Item)", th: "ซับส่งไซต์ · Loose Parts (เบอร์ *)", aka: ["SUB-ASSEMBLY (Loose Parts)", "SUB A'ssy (Site Item)"], en: "SUB-ASSEMBLY (Site Item)", thEn: "Site items · loose parts (codes with *)" },
  { k: "panel", kind: "panel", label: "ASSEMBLY (แผง)", tab: "ASSEMBLY (แผง)", th: "ประกอบแผง · 1 QR ต่อที่อยู่", en: "ASSEMBLY (Panels)", thEn: "Panel assembly · 1 QR per address" },
];
// ชื่อใบ (จากหมายเหตุ "ใบ: …" ของแถวที่ปล่อย) → key ของใบ · รับทั้ง key / ชื่อปัจจุบัน / ชื่อเดิม (aka) · ไม่รู้จัก = คืนชื่อเดิม
export function sheetKeyOf(name) {
  const n = NC(name); const s = SHEETS.find((x) => NC(x.k) === n || NC(x.label) === n || NC(x.tab) === n || (x.aka || []).some((a) => NC(a) === n));
  return s ? s.k : name;
}
export const PART_DESTS = ["CUTTING", "BENDING", "STEEL"];
// ชื่อที่แสดง: ใบ CUTTING = MACHINING PART (ค่าเก็บในระบบยังเป็น CUTTING)
// หมวดผลิตเอง 3 หมวดนี้ = ใบงานเดียวกันเลย (เลือกหมวดก็คือเลือกใบ) · SITE ITEM / หมวดที่ตั้งเอง ต้องเลือกใบแยก
export const CAT_DEST = { "MACHINING PART": "CUTTING", "BENDING PART": "BENDING", "STEEL PART": "STEEL" };
export const destLabel = (d) => (SHEETS.find((s) => s.k === d) || {}).label || d;
export const isPartSheet = (k) => PART_DESTS.includes(k);
export const ruleDest = (cat, code = "", inv = "") => { const c = !PART_CATS.includes(cat) || cat === "SITE ITEM" ? ruleCatBase(code, "part", inv) : cat; return c === "MACHINING PART" ? "CUTTING" : c === "STEEL PART" ? "STEEL" : "BENDING"; };

// ══ หัว Total 3 อย่าง (ตามแท็บ Excel: Total Part · Total Sub-Assembly · Total Mat.) แต่ละอย่างมีหัวข้อย่อย ══
//   Part / Sub = ของที่ปล่อยเป็นล็อต (มี QR) · Mat. = ใบเบิกวัสดุ (ไม่มี QR — วัตถุดิบงานตัด / กระจก / สกรู-ยาง)
export const MAT_SHEETS = [
  { k: "MAT", tab: "วัตถุดิบงานตัด", label: "MATERIAL LIST FOR CUTTING", th: "เส้นวัตถุดิบของพาร์ท CUTTING (คำนวณจากความยาว)" },
  { k: "SHEET", tab: "วัตถุดิบงานพับ (แผ่น)", label: "SHEET MATERIAL", th: "แผ่นวัตถุดิบของพาร์ทที่มี DEVELOP SIZE (จัดแผ่นคลี่ลงแผ่น)" },   // ★ 2026-11-30
  { k: "GLASS", tab: "GLASS", label: "GLASS", th: "รายการวัสดุกระจก" },
  { k: "FIXING", tab: "FIXING", label: "ACCESSORIES", th: "FASTENER, GASKET & SILICONE" },
  { k: "OTHER", tab: "อื่นๆ", label: "OTHER", th: "VENT / ENCLOS / อื่นๆ ที่ไม่มี QR" },
];
// หมวดของพาร์ท (ตามหัวคอลัมน์ในชีต PARTS ของ Excel) — 3 หมวดแรกผลิตเอง (มี QR) · ที่เหลือเป็นรายการอ้างอิง/ใบเบิก
export const PART_CATS = ["MACHINING PART", "BENDING PART", "STEEL PART", "SUB-ASSEMBLY PART", "SUB-ASSEMBLY BY ENCLOS", "GLASS", "FASTENER & GASKET", "VENT", "SITE ITEM"];
// หมวดย่อยของ Total Part: Auto = PART_CATS ตามกติกา · Setting = office สร้างหมวดเอง (plan.partGroups) + ย้ายเบอร์ด้วย catOv
export function partGroupsOf(plan) {
  const custom = (plan.partGroups || []).map((g) => (typeof g === "string" ? g : g.name)).filter(Boolean);
  return plan.partMode === "setting" ? [...new Set([...custom, ...Object.values(plan.catOv || {})])] : PART_CATS;
}
export const TOTALS = [
  { k: "part", label: "Total Part", th: "แยกตามหมวดพาร์ท · ผลิตเองมี QR", sheets: PART_CATS },
  { k: "sub", label: "Total Sub-Assembly", th: "ซับ · 1 เบอร์อยู่ได้หลายใบ", sheets: ["พับ", "เชื่อม", "ยิง", "Site Item"] },
  { k: "mat", label: "Total Mat.", th: "ใบเบิกวัตถุดิบงานตัด · ไม่มี QR", sheets: ["MAT"] },
];
// ความยาวเส้นวัตถุดิบ: จาก BOM (ml) → จากรหัส INV (3 หลักก่อนตัวอักษรท้าย ×10 เช่น 23HZ02600C = 6,000 · 23BL01327B+C = 3,270) → 6,000
export const STOCK_DEFAULT = 6000;
// ★ 2026-11-18 ทะเบียน "ความยาว/เส้น" จากหน้า บันทึก Material ต่อโปรเจค (โหลดโดย matLens.js) — ใช้เมื่อพาร์ทไม่ได้ระบุความยาวเส้นเองในใบ
const MATLEN = new Map();   // projectId → Map(INV → มม.)
const invKeyOf = (v) => String(v || "").trim().toUpperCase().replace(/\s+/g, "");
export function setMatLens(projectId, map) { MATLEN.set(String(projectId || ""), map || new Map()); }
export function matLenOf(projectId, inv) { const m = MATLEN.get(String(projectId || "")); const v = m ? m.get(invKeyOf(inv)) : null; return Number(v) > 0 ? Number(v) : null; }
export function stockLen(inv, ml, projectId = null) {
  if (Number(ml) > 0) return { len: Number(ml), src: "bom" };
  { const pl = projectId ? matLenOf(projectId, inv) : null; if (pl) return { len: pl, src: "material" }; }
  const m = /(\d{3})[A-Z]*(?:\+[A-Z]+)?\d?$/i.exec(String(inv || "").trim());
  if (m && Number(m[1]) >= 100) return { len: Number(m[1]) * 10, src: "code" };
  return { len: STOCK_DEFAULT, src: "default" };
}
// จัดชิ้นลงเส้น (First-Fit Decreasing) · ชิ้นละ len + KERF · เส้นสุดท้ายไม่ต้องเผื่อรอยตัด
export const OFFCUT_MIN = 500;   // เศษที่ยาวเท่านี้ขึ้นไปถือว่าเก็บใช้ต่อได้
export function packBars(pieces, stock, kerf = KERF) {
  const list = pieces.filter((p) => p.len > 0 && p.qty > 0).sort((a, b) => b.len - a.len);
  const rem = []; let over = 0, used = 0;
  for (const p of list) {
    if (p.len > stock + 1e-6) { over += p.qty; continue; }
    const need = p.len + kerf;
    let from = 0;   // เส้นก่อนหน้า from เหลือไม่พอสำหรับความยาวนี้แล้ว (เหลือแต่ลดลง) → ไม่ต้องไล่ซ้ำ
    for (let i = 0; i < p.qty; i++) {
      while (from < rem.length && rem[from] + 1e-6 < need) from++;
      if (from >= rem.length) rem.push(stock + kerf - need); else rem[from] -= need;
      used += p.len;
    }
  }
  const offLens = rem.map((r) => Math.round(r - kerf)).filter((x) => x >= OFFCUT_MIN).sort((a, b) => b - a);   // เศษ ≥ 500 มม. (เก็บใช้ต่อได้) · ยาวจริง
  return { bars: rem.length, over, used, waste: rem.length * stock - used, off: offLens.length, offLens };
}
// รายการวัตถุดิบงานตัด (Total Mat. › วัตถุดิบงานตัด) — รวมพาร์ท MACHINING PART ตาม INV
export function cutMaterials(parts) {
  const by = new Map();
  for (const p of parts || []) {
    if (p.cancelled || !(p.qty > 0) || p.dest !== "CUTTING") continue;
    const inv = String(p.inv || "").trim();
    const key = inv || "—";
    const g = by.get(key) || by.set(key, { inv, stock: 0, src: "", parts: [], pcs: 0, len: 0, noLen: 0, desc: new Map(), origs: new Set(), notes: new Set() }).get(key);
    if (p.invOrig != null) { g.origs.add(p.invOrig || "—"); if (p.matNote) g.notes.add(p.matNote); }
    if (!g.stock) { const s = stockLen(inv, p.ml); g.stock = s.len; g.src = inv ? s.src : "default"; }
    g.parts.push({ code: p.code, l: p.l, qty: p.qty });
    g.pcs += p.qty;
    if (p.l > 0) g.len += p.l * p.qty; else g.noLen += p.qty;
    if (p.d) g.desc.set(p.d, (g.desc.get(p.d) || 0) + p.qty);
  }
  const out = [];
  for (const g of by.values()) {
    const pk = packBars(g.parts.map((x) => ({ len: Number(x.l) || 0, qty: x.qty })), g.stock);
    const req = g.stock ? g.parts.reduce((a, x) => a + (x.l > 0 ? (x.l + KERF) * x.qty : 0), 0) / g.stock : 0;
    const d = [...g.desc.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    out.push({ inv: g.inv, d, stock: g.stock, src: g.src, parts: g.parts.sort((a, b) => ncmp(a.code, b.code)), pcs: g.pcs, len: g.len, noLen: g.noLen, origs: [...g.origs], note: [...g.notes].join(" · "), req: Math.round(req * 100) / 100, bars: pk.bars, over: pk.over, waste: pk.waste, off: pk.off, offLens: pk.offLens });
  }
  return out.sort((a, b) => (a.inv ? 0 : 1) - (b.inv ? 0 : 1) || ncmp(a.inv, b.inv));
}
// ══ วัตถุดิบงานพับ (แผ่น) ══
// ★ 2026-11-30 ผู้ใช้: "part ที่มีความกว้าง ความสูง แล้วค่า DEVELOP SIZE ได้เก็บค่าไหม" → "แสดง + คำนวณแผ่น"
//   พาร์ทที่มี DEVELOP SIZE (แผ่นคลี่ bw × bh จากแบบ) → จัดลงแผ่นวัตถุดิบตามรหัส INV (หมุนชิ้นได้ · เว้นรอยตัด KERF ระหว่างชิ้น)
//   ขนาดแผ่น: หน้า บันทึก Material (กว้าง/แผ่น + ความยาว) > อ่านจากรหัส INV 6 หลักท้าย (DA122350 = 1220 × 3500 · KA122480 = 1220 × 4800)
const MATSHEET = new Map();   // projectId → Map(INV → { w, l })  (โหลดโดย matLens.js)
export function setMatSheets(projectId, map) { MATSHEET.set(String(projectId || ""), map || new Map()); }
export function sheetSizeOf(inv, projectId = null) {
  const k = invKeyOf(inv); if (!k) return null;
  const d = /[A-Z]{2}(\d{3})(\d{3})$/i.exec(k);
  const fromCode = d && Number(d[1]) > 0 && Number(d[2]) > 0 ? [Number(d[1]) * 10, Number(d[2]) * 10] : null;
  const m = projectId ? (MATSHEET.get(String(projectId)) || new Map()).get(k) : null;
  if (m && Number(m.w) > 0) {
    const l = Number(m.l) > 0 ? Number(m.l) : fromCode ? fromCode[1] : null;
    if (l) return { w: Math.min(Number(m.w), l), l: Math.max(Number(m.w), l), src: "material" };
  }
  if (fromCode) return { w: Math.min(...fromCode), l: Math.max(...fromCode), src: "code" };
  return null;
}
// ★ 2026-11-30 วัตถุดิบแผ่น (ไม่ใช่เส้น): พาร์ทมี DEVELOP SIZE หรือรหัส INV บอกขนาดแผ่นได้ (DA122350 · KA122480 · A10041-DA122366)
//   → ไม่ต้องจัดลงเส้น / ไม่มี Stock L (เดิมหน้า BOM อ่าน "2350" ท้ายรหัสเป็นความยาวเส้น แล้วคิดเศษ / เส้นใหม่ให้งานแผ่น)
export function sheetStockOf(inv, bw = null, projectId = null) {
  const s = inv ? sheetSizeOf(inv, projectId) : null;
  if (s) return s;
  return Number(bw) > 0 ? { w: null, l: null, src: null } : null;
}
// จัดแผ่นคลี่ลงแผ่นวัตถุดิบ W × L — MaxRects (Best Short Side Fit) · ชิ้นใหญ่ก่อน · หมุน 90° ได้
//   pieces: [{ w, h, qty, code }] · ชิ้น + kerf / แผ่น + kerf = เว้นรอยตัดระหว่างชิ้น (ขอบแผ่นไม่ต้องเว้น)
//   คืน { sheets, over (ชิ้นที่ใหญ่กว่าแผ่น), overCodes, pcs, used (มม.²), util (สัดส่วนพื้นที่ที่ใช้), minByArea (จำนวนแผ่นขั้นต่ำถ้าไม่มีเศษเลย) }
export function packSheets(pieces, W, L, kerf = KERF) {
  const SW = W + kerf, SL = L + kerf;
  const items = []; let over = 0, used = 0; const overCodes = [];
  for (const p of pieces || []) {
    const a = Number(p.w), b = Number(p.h), q = Math.ceil(Number(p.qty) || 0);
    if (!(a > 0 && b > 0 && q > 0)) continue;
    if (!((a <= W + 1e-6 && b <= L + 1e-6) || (b <= W + 1e-6 && a <= L + 1e-6))) { over += q; if (!overCodes.includes(p.code)) overCodes.push(p.code); continue; }
    for (let i = 0; i < q; i++) items.push({ w: a + kerf, h: b + kerf });
    used += a * b * q;
  }
  items.sort((x, y) => y.w * y.h - x.w * x.h || Math.max(y.w, y.h) - Math.max(x.w, x.h));
  const sheets = [];   // { free: [{x,y,w,h}], left: พื้นที่ว่างรวมโดยประมาณ (ข้ามแผ่นที่เต็มแล้วเร็วขึ้น) }
  const fit = (sh, it) => {
    let best = null;
    for (const f of sh.free) for (const [w, h] of [[it.w, it.h], [it.h, it.w]]) {
      if (w > f.w + 1e-6 || h > f.h + 1e-6) continue;
      const s1 = Math.min(f.w - w, f.h - h), s2 = Math.max(f.w - w, f.h - h);
      if (!best || s1 < best.s1 - 1e-9 || (Math.abs(s1 - best.s1) < 1e-9 && s2 < best.s2)) best = { x: f.x, y: f.y, w, h, s1, s2 };
    }
    return best;
  };
  const put = (sh, r) => {
    const nf = [];
    for (const f of sh.free) {
      if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) { nf.push(f); continue; }
      if (r.x > f.x) nf.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
      if (r.x + r.w < f.x + f.w) nf.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h });
      if (r.y > f.y) nf.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
      if (r.y + r.h < f.y + f.h) nf.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h });
    }
    // ตัดช่องว่างที่อยู่ในช่องอื่นทั้งหมดออก
    sh.free = nf.filter((a, i) => !nf.some((b, j) => j !== i && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (j < i || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h)));
    sh.left -= r.w * r.h;
  };
  for (const it of items) {
    let done = false;
    for (const sh of sheets) { if (sh.left + 1e-6 < it.w * it.h) continue; const r = fit(sh, it); if (r) { put(sh, r); done = true; break; } }
    if (!done) { const sh = { free: [{ x: 0, y: 0, w: SW, h: SL }], left: SW * SL }; sheets.push(sh); const r = fit(sh, it); if (r) put(sh, r); }
  }
  const area = W * L;
  return { sheets: sheets.length, over, overCodes, pcs: items.length, used, util: sheets.length ? used / (sheets.length * area) : 0, minByArea: area ? Math.ceil(used / area - 1e-9) : 0 };
}
// รายการวัตถุดิบงานพับ (Total Mat. › วัตถุดิบงานพับ (แผ่น)) — พาร์ทที่มี DEVELOP SIZE รวมตาม INV
export function sheetMaterials(parts, projectId = null) {
  const by = new Map();
  for (const p of parts || []) {
    if (p.cancelled || !(p.qty > 0) || !(Number(p.bw) > 0 && Number(p.bh) > 0)) continue;
    const inv = String(p.inv || "").trim(); const key = invKeyOf(inv) || "—";
    const g = by.get(key) || by.set(key, { inv, parts: [], pcs: 0, desc: new Map(), origs: new Set() }).get(key);
    if (p.invOrig != null) g.origs.add(p.invOrig || "—");
    g.parts.push({ code: p.code, bw: Number(p.bw), bh: Number(p.bh), qty: p.qty, dest: p.dest || "" });
    g.pcs += p.qty;
    if (p.d) g.desc.set(p.d, (g.desc.get(p.d) || 0) + p.qty);
  }
  const out = [];
  for (const g of by.values()) {
    const size = g.inv ? sheetSizeOf(g.inv, projectId) : null;
    const pk = size ? packSheets(g.parts.map((x) => ({ w: x.bw, h: x.bh, qty: x.qty, code: x.code })), size.w, size.l) : null;
    const area = g.parts.reduce((a, x) => a + x.bw * x.bh * Math.ceil(x.qty), 0);
    const d = [...g.desc.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    out.push({ inv: g.inv, d, w: size ? size.w : null, l: size ? size.l : null, src: size ? size.src : null, parts: g.parts.sort((a, b) => ncmp(a.code, b.code)), pcs: g.pcs,
      area: Math.round(area / 1e4) / 100, sheets: pk ? pk.sheets : null, over: pk ? pk.over : 0, overCodes: pk ? pk.overCodes : [],
      util: pk ? Math.round(pk.util * 1000) / 10 : null, minByArea: pk ? pk.minByArea : null, origs: [...g.origs] });
  }
  return out.sort((a, b) => (a.inv ? 0 : 1) - (b.inv ? 0 : 1) || ncmp(a.inv, b.inv));
}
// ★ วัสดุของ 1 ล็อต (ใบเบิก · ไม่มี QR) — คิดจากของที่ปล่อยในล็อตนี้เท่านั้น
//   วัตถุดิบงานตัด = พาร์ทใบ CUTTING ในล็อต (จัดลงเส้นเหมือน Total Mat.)
//   GLASS / FIXING / OTHER = ลูกตรงใน BOM ของ "แผง" และ "ซับ" ที่ปล่อยในล็อต × จำนวนที่ปล่อย
//     (ลูกตรงเท่านั้น — ซับลูก/ซับหลานถูกปล่อยเป็นแถวของมันเอง จึงไม่นับซ้ำ)
//   sheetsOf(row) = ใบงานของแถว (เหมือนหน้าล็อต) · แถวที่ยกเลิก (mod_cancelled_at) ไม่นับ
export function lotMaterials(plan, need, rows, sheetsOf, lotNo = null) {
  const bom = plan.bom || {};
  const live = (rows || []).filter((r) => !r.mod_cancelled_at && Number(r.qty) > 0);
  const pOf = new Map(need.parts.map((p) => [NC(p.code), p]));
  const cut = [];
  for (const r of live) {
    if (r.kind !== "part" || !sheetsOf(r).includes("CUTTING")) continue;
    const p = pOf.get(NC(r.code)) || { code: r.code };
    // ใบนี้ไม่มี INV ของเบอร์นี้ (BOM ที่เก็บตอนสร้างใบไม่ครบ) → ใช้ INV ที่บันทึกไว้กับแถวที่ปล่อย
    cut.push({ ...p, ...(!p.inv && r.material ? { inv: r.material } : {}), code: r.code, qty: Number(r.qty), dest: "CUTTING", cancelled: false });
  }
  // เบอร์ที่เปลี่ยนวัสดุแล้ว (matSwap) ยังหาได้จากเบอร์เดิมใน BOM (from / froms)
  const keysOf = (x) => [x.code, x.from, ...(x.froms || [])].filter(Boolean).map(NC);
  const mk = (list) => { const m = new Map(); for (const x of list || []) for (const k of keysOf(x)) m.set(k, x); return m; };
  const pick = { GLASS: mk(need.glass), FIXING: mk(need.hw), OTHER: mk(need.other) };
  const swap = plan.matSwap || {};
  const acc = { GLASS: new Map(), FIXING: new Map(), OTHER: new Map() };
  const add = (items, mult) => {
    for (const it of items || []) {
      if ((it[4] || "") === "ยกเลิก" || it[0] === "sub") continue;
      const n = mult * (Number(it[2]) || 0); if (!(n > 0)) continue;
      let hit = false;
      for (const k of ["GLASS", "FIXING", "OTHER"]) {
        const base = pick[k].get(NC(it[1])); if (!base) continue;
        const cur = acc[k].get(base.code) || { ...base, qty: 0 }; cur.qty += n; acc[k].set(base.code, cur); hit = true; break;
      }
      if (hit) continue;
      // บรรทัดที่มีแต่ใน PDF ซับ (full) ไม่อยู่ใน need — สกรู/ยาง → ACCESSORIES · GL… → GLASS · พาร์ทอื่นไม่นับ (เป็นของผลิตเอง)
      const d = bom.parts?.[findKey(bom.parts, it[1])] || {};
      const k = it[0] === "hw" || d.k === "hw" ? "FIXING" : /^GL/i.test(String(it[1])) ? "GLASS" : null; if (!k) continue;
      const u = lineUom(it[0], d, it[2]);
      const o = swap[it[1]]; const code = o && String(o.to || "").trim() ? String(o.to).trim().toUpperCase() : it[1];
      const cur = acc[k].get(code) || { code, from: code !== it[1] ? it[1] : undefined, qty: 0, d: (code !== it[1] && o.d) || d.d || "", l: d.l ?? null, h: d.h ?? null, f: d.f || "", u: u === "mm." ? "mm." : d.u || u, mm: false };
      cur.qty += n; acc[k].set(code, cur);
    }
  };
  for (const r of live) {
    if (r.kind === "panel") { const pk = findKey(bom.panels, r.code); if (pk) add(bom.panels[pk].items, Number(r.qty)); }
    else if (r.kind === "subassembly") { const sk = findKey(bom.subs, r.code); if (sk) add(subLines(bom.subs[sk]), Number(r.qty)); }
  }
  // ★ 2026-11-09 อุปกรณ์ที่เลือกเบิกในล็อตนี้เอง (ไม่มี QR · plan.lotHw[ล็อต].items) — เช่น สกรู/ยางของ Site Item จากแบบ mock-up
  for (const it of lotHwItems(plan, lotNo)) {
    const base = pick.FIXING.get(NC(it.code)); const code = base ? base.code : String(it.code).trim().toUpperCase();
    const cur = acc.FIXING.get(code) || { ...(base || { code, d: it.d || "", l: null, h: null, f: "", u: it.u || "pcs.", mm: false }), qty: 0 };
    cur.qty += Number(it.qty) || 0; cur.picked = true; acc.FIXING.set(code, cur);
  }
  const list = (m) => [...m.values()].sort((a, b) => ncmp(a.code, b.code));
  return { mat: cutMaterials(cut), glass: list(acc.GLASS), hw: list(acc.FIXING), other: list(acc.OTHER) };
}
const roNum = (ro) => { const m = /^P\s*-?\s*0*(\d+)/i.exec(String(ro || "").trim()); return m ? Number(m[1]) : null; };
export const lotOf = (ro) => { const m = /^P\s*-?\s*0*\d+\.0*(\d+)/i.exec(String(ro || "").trim()); return m ? Number(m[1]) : 0; };
export const inPlan = (lotRo, planRo) => roNum(lotRo) != null && roNum(lotRo) === roNum(planRo);
// เลขล็อต: P-7 / p 0007 / P-7.01 → P-007 / P-007 / P-007.1 (ส่วนหลังจุด = เลขล็อตย่อย ตัดศูนย์นำหน้า)
export function normalizeLotNo(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^(.*?)\.(\d+)$/);
  return m ? `${normalizeRO(m[1])}.${parseInt(m[2], 10)}` : normalizeRO(s);
}
// ★ 2026-12-10 skip = เลขล็อตที่ห้ามใช้ (เคยมีประวัติ Modify ของใบที่ลบไปแล้ว — ดู oldModLots ใน releaseApi)
export function nextLotNo(planRo, lots, skip = null) {
  const base = normalizeRO(planRo).replace(/\s*\(.*\)$/, "");
  const bad = new Set([...(skip || [])].map((x) => normalizeRO(x)));
  let n = 1; const used = new Set(lots.map((l) => lotOf(l.no)));
  while (used.has(n) || bad.has(`${base}.${n}`)) n++;
  return `${base}.${n}`;
}
// เลขล็อตแรกของใบ: เลขเต็ม (P-005) — ถ้าเลขเต็มติดประวัติ Modify ของใบที่ลบไป = เลขย่อยถัดไป (P-005.1)
export function firstLotNo(planRo, lots, skip = null) {
  const plain = normalizeRO(planRo).replace(/\s*\(.*\)$/, "");
  if (lots.length) return nextLotNo(planRo, lots, skip);
  return [...(skip || [])].some((x) => normalizeRO(x) === plain) ? nextLotNo(planRo, lots, skip) : plain;
}
// ของที่ปล่อยไปแล้วของแผนนี้ (จากรายการ releases) → ยอดต่อเบอร์ · ที่อยู่แผงที่ปล่อยแล้ว · รายการล็อต
// ★ 2026-11-09 อุปกรณ์ (ไม่มี QR) ที่เบิกเป็นล็อต — plan.lotHw = { [เลขล็อต]: { date, by, items: [{ code, qty, u?, d? }] } }
//   ล็อตที่มีแต่อุปกรณ์ (ไม่มีแถวใน releases) ก็เป็นล็อตได้ (เลขล็อตถูกจอง · มีใบเบิก ACCESSORIES ของตัวเอง)
const lotHwKey = (plan, lotNo) => Object.keys(plan.lotHw || {}).find((k) => roKey(k) === roKey(lotNo));
export function lotHwItems(plan, lotNo) { if (!lotNo) return []; const k = lotHwKey(plan, lotNo); return (k && plan.lotHw[k] && plan.lotHw[k].items) || []; }
// ยอดอุปกรณ์ที่เบิกไปแล้วทั้ง Release (ติดแผง/ซับที่ปล่อย + ที่เลือกเบิกเอง) → Map(NC(code) → { qty, lots: [เลขล็อต] })
export function hwIssuedOf(plan, need, rel) {
  const m = new Map();
  for (const L of rel.lots) {
    const lm = lotMaterials(plan, need, L.rows, () => [], L.no);
    for (const x of [...(lm.hw || []), ...(lm.glass || []), ...(lm.other || [])]) { const k = NC(x.code); const e = m.get(k) || { qty: 0, lots: [] }; e.qty += Number(x.qty) || 0; if (!e.lots.includes(L.no)) e.lots.push(L.no); m.set(k, e); }   // ★ 2026-11-18 + กระจก / อื่นๆ (เดิมนับเฉพาะ FIXING → ช่อง "ปล่อยแล้ว" ของกระจกว่าง)
  }
  return m;
}
export function releasedOf(releases, plan) {
  const lots = new Map(); const byCode = new Map(); const addrLot = new Map(); const other = new Map();
  for (const r of releases || []) {
    if (plan.projectCode && r.part_master?.projects?.code && r.part_master.projects.code !== plan.projectCode) continue;
    // ★ 2026-12-08 ผู้ใช้ "QR บั้งไม่นับรวม" — ใบ QR บั้ง (สร้างที่ Packing List) ได้เลขล็อตของแผง แต่ไม่ใช่ของที่ปล่อยผลิต → ไม่นับในล็อต / ยอดพาร์ท
    if (r.part_master?.kind === "package") continue;
    const no = String(r.release_order || "").trim();
    const gq = glassOfNote(r.note);   // ★ 2026-11-19 แถว QR กระจกของแผง — ไม่ใช่พาร์ทที่ต้องผลิต (ไม่นับยอด / ไม่เป็น "ปล่อยไว้ในใบอื่น")
    if (gq) {
      if (inPlan(no, plan.ro)) {
        const L = lots.get(no) || { no, date: r.release_date, rows: [], panels: 0, subs: 0, parts: 0, qty: 0 };
        (L.glassQr || (L.glassQr = [])).push({ id: r.id, code: String(r.part_master?.part_no || "").trim(), qty: Number(r.qty) || 0, unit: gq.unit, addr: gq.addr, mod_cancelled_at: r.mod_cancelled_at || null });
        if (String(r.release_date) < String(L.date)) L.date = r.release_date;
        lots.set(no, L);
      }
      continue;
    }
    if (!inPlan(no, plan.ro)) {
      // ปล่อยไว้แล้วใน Release อื่นของโปรเจคเดียวกัน → ใช้เป็นเบอร์ลูกได้เลย ไม่ต้องปล่อยใหม่
      const k = r.part_master?.kind || "part";
      if (k !== "panel" && !r.mod_cancelled_at && Number(r.qty) > 0) {
        const c = NC(r.part_master?.part_no); const e = other.get(c) || { qty: 0, ros: [] };
        e.qty += Number(r.qty); const ro = String(no).replace(/\.\d+$/, ""); if (ro && !e.ros.includes(ro)) e.ros.push(ro); other.set(c, e);
      }
      continue;
    }
    const L = lots.get(no) || { no, date: r.release_date, rows: [], panels: 0, subs: 0, parts: 0, qty: 0 };
    const kind = r.part_master?.kind || "part"; const code = String(r.part_master?.part_no || "").trim();
    L.rows.push({ id: r.id, code, kind, qty: Number(r.qty) || 0, note: r.note || "", material: r.material || r.part_master?.material || null, unit_weight: r.unit_weight ?? null, length_mm: r.length_mm ?? null, mod_version: r.mod_version || null, mod_cancelled_at: r.mod_cancelled_at || null, at: r.release_date || null });
    if (!L.by && r.employee?.name) L.by = r.employee.name;   // ผู้ปล่อยล็อต (ใส่ในใบปล่อย)
    if (kind === "panel") { L.panels += Number(r.qty) || 0; for (const a of addrsFromNote(r.note)) addrLot.set(a, no); }
    else {
      if (kind === "subassembly") L.subs++; else L.parts++;
      const e = byCode.get(NC(code)) || { qty: 0, lots: [] }; e.qty += Number(r.qty) || 0; if (!e.lots.includes(no)) e.lots.push(no); byCode.set(NC(code), e);
    }
    L.qty += Number(r.qty) || 0;
    if (String(r.release_date) < String(L.date)) L.date = r.release_date;
    lots.set(no, L);
  }
  for (const [no, h] of Object.entries(plan.lotHw || {})) {
    const items = (h && h.items) || []; if (!items.length) continue;
    const key = [...lots.keys()].find((k) => roKey(k) === roKey(no));
    if (key) { lots.get(key).hw = items; continue; }
    lots.set(no, { no, date: h.date || h.at || plan.date, rows: [], panels: 0, subs: 0, parts: 0, qty: 0, hw: items, hwOnly: true, by: h.by || "" });
  }
  return { lots: [...lots.values()].sort((a, b) => lotOf(a.no) - lotOf(b.no)), byCode, addrLot, other };
}
// ★ 2026-11-18 sim-test: Site Item ที่เพิ่มจากแบบ mock-up (plan.extra) ไม่มี INV ในใบ → Total Mat. ขึ้น "ไม่มี INV" ทั้งที่ตอนปล่อยล็อตใส่วัสดุไว้แล้ว
//   พาร์ทที่ใบไม่รู้ INV → ใช้วัสดุของแถวที่ปล่อยแล้วของเบอร์นั้นในใบนี้ (ล็อตล่าสุดที่มีค่า · ไม่นับแถวที่ยกเลิก) · invSrc = "released" ไว้บอกที่มา
export function fillInvFromReleased(need, rel, plan = null) {
  const mat = new Map();
  for (const L of (rel && rel.lots) || []) for (const r of L.rows || []) { const m = String(r.material || "").trim().toUpperCase(); if (r.kind === "part" && !r.mod_cancelled_at && m && m !== "-") mat.set(NC(r.code), m); }
  if (!mat.size) return need;
  for (const p of need.parts || []) {
    if (String(p.inv || "").trim()) continue;
    const m = mat.get(NC(p.code)); if (!m) continue;
    p.inv = m; p.invSrc = "released";
    if (!(Number(p.ml) > 0) && plan && plan.projectId) { const v = matLenOf(plan.projectId, m); if (v) { p.ml = v; p.mlSrc = "material"; } }
  }
  return need;
}
// ของเบอร์นี้ที่ปล่อยไว้แล้วใน Release อื่น (ใช้เป็นลูก) → { qty, ros } หรือ null
export function otherOf(rel, code) {
  const e = rel && rel.other && rel.other.get(NC(code)); return e && e.qty > 0 ? e : null;
}
// ★ 2026-12-03 ผู้ใช้: "พาร์ทใช้ เบอร์ที่ปล่อยมาแล้ว มันควรจะไม่เหลือสิ" — ยอด "เหลือ N รายการ" ของใบ (รายการ Release / การ์ดใบงาน)
//   คิดแบบเดียวกับแผงข้างในหน้าใบงาน: ไม่นับที่ยกเลิก · หักที่ปล่อยในใบนี้ + ที่ปล่อยไว้แล้วในใบอื่น (ใช้ของ P-xxx)
// ★ 2026-12-03 ผู้ใช้: "อันนี้คือมาร์กกิ้ง ไม่จำเป็นต้องปล่อย" — แผงที่แบบเป็น MARKING DRAWING (plan.pdfs[].marking · เช่น MTG01-5001)
//   ไม่นับเป็นแผงที่ต้องปล่อย (ยอด "เหลือ" / สถานะใบนี้) · ซับ / พาร์ทของแบบนั้นยังนับตามปกติ · จะปล่อยแผงก็ยังทำได้
// ★ 2026-12-03 ผู้ใช้: "ให้เลือกเองได้ไหม ว่าอันไหน marking แผง" — plan.markOv = { แบบแผง: true | false } (ติ๊กในแท็บ ASSEMBLY (แผง)) ทับค่าจากแบบ
export const markingCodesOf = (plan) => {
  const s = new Set((plan && plan.pdfs || []).filter((d) => d && d.marking && d.code).map((d) => NC(d.code)));
  for (const [c, v] of Object.entries((plan && plan.markOv) || {})) { if (v) s.add(NC(c)); else s.delete(NC(c)); }
  return s;
};

// ★ 2026-12-10 SIM1 (ย้ายจาก ReleaseLots 2026-12-14 ให้ pytest ทดสอบการคำนวณได้จริง): อุปกรณ์ที่จะมากับแผง / ซับที่ยังไม่ปล่อย
//   เดิมเบิกอุปกรณ์ "เหลือ" ไปก่อน แล้วค่อยปล่อยแผง → สกรูของแผงถูกเบิกซ้ำ (ใบมี 31 · ปล่อยแล้ว 42)
//   คืน Map(รหัส NC → จำนวน) · .src = Map(รหัส → [{ kind, code, qty, n }]) = มากับแผง / ซับไหน (หน้าล็อตโชว์แทน ✓)
//   แผง: ไม่นับที่อยู่ที่ยกเลิก / แผง marking / ที่อยู่ที่ปล่อยแล้ว · ซับ: ยอดที่ยังไม่ปล่อย (หักที่ปล่อยในใบนี้ + ใบอื่น)
export function pendingLotHw(plan, need, rel) {
  const rows = [];
  const mk = markingCodesOf(plan); const pq = new Map();
  for (const u of plan.units || []) { const a = String(u.addr || "").toUpperCase(); if (need.cancelledAddr[addrKey(u.addr)] || mk.has(NC(u.unit)) || rel.addrLot.has(a)) continue; pq.set(u.unit, (pq.get(u.unit) || 0) + 1); }
  for (const [code, qty] of pq) rows.push({ kind: "panel", code, qty });
  for (const x of need.subs || []) {
    if (x.cancelled) continue;
    const q = Math.max(0, Math.round((x.qty - (rel.byCode.get(NC(x.code))?.qty || 0) - (otherOf(rel, x.code)?.qty || 0)) * 1000) / 1000);
    if (q > 0) rows.push({ kind: "subassembly", code: x.code, qty: q });
  }
  const m = new Map(); m.src = new Map(); if (!rows.length) return m;
  for (const r of rows) for (const x of lotMaterials(plan, need, [r], () => []).hw || []) {
    const k = NC(x.code), n = Number(x.qty) || 0; if (!(n > 0)) continue;
    m.set(k, (m.get(k) || 0) + n);
    if (!m.src.has(k)) m.src.set(k, []); m.src.get(k).push({ kind: r.kind, code: r.code, qty: r.qty, n });
  }
  return m;
}
// อุปกรณ์ที่ "เหลือ" ให้เบิกเองได้ = ยอดใบ − เบิกแล้ว − ที่จะมากับแผง / ซับที่ยังไม่ปล่อย (หรือที่เลือกในล็อตนี้ ถ้ามากกว่า)
export const looseHwLeft = (qty, done, pending, withSel) => Math.max(0, Math.round((qty - (done || 0) - Math.max(pending || 0, withSel || 0)) * 1000) / 1000);
export function planLeftOf(plan, releases, need0 = null) {
  const need = need0 || needOf(plan); const rel = releasedOf(releases, plan); const mk = markingCodesOf(plan);
  const live = (plan.units || []).filter((u) => !need.cancelledAddr[addrKey(u.addr)] && !mk.has(NC(u.unit)));
  const addr = live.filter((u) => rel.addrLot.has(String(u.addr).toUpperCase())).length;
  const open = (x) => !x.cancelled && Math.round((x.qty - (rel.byCode.get(NC(x.code))?.qty || 0) - (otherOf(rel, x.code)?.qty || 0)) * 1000) / 1000 > 0;
  const left = need.parts.filter(open).length + need.subs.filter(open).length + (live.length - addr);
  return { need, rel, addr, units: live.length, left };
}
// ★ 2026-12-03 ผู้ใช้: ใบ Modify อ้างถึงหลายใบ ("In Reference to … A10042- P-002,P-004,P-005 ,M-001") — วางครั้งเดียวที่หน้าปล่อยงาน
//   แอปแยกเบอร์ตามใบที่ปล่อย QR ไว้ แล้วให้กดยืนยัน → เปิด Modify ทีละใบเฉพาะเบอร์ของใบนั้น (เลข M เดียวกัน)
// เลขใบที่อ้างถึง → { ps: ["P-002", …] (ใบปล่อยงาน), ms: ["M-001", …] (ใบ Modify เดิม — ดูอย่างเดียว) }
export function modRefsOf(raw) {
  const ps = [], ms = [];
  for (const m of String(raw || "").toUpperCase().matchAll(/(?:^|[^A-Z0-9])([PM])\s*-\s*0*(\d+)/g)) {
    const k = `${m[1]}-${m[2].padStart(3, "0")}`; const arr = m[1] === "P" ? ps : ms; if (!arr.includes(k)) arr.push(k);
  }
  return { ps, ms };
}
// แยกรายการในใบ Modify ไปตามใบ: ① ใบที่ปล่อย QR ของเบอร์นั้นไว้ (released: Map baseOf(code) → Set ของเลขใบ เช่น "P-2")
//   ② ยังไม่เคยปล่อย = ใบแรก (เลขน้อยสุด) ที่ BOM มีเบอร์นั้น · ③ ไม่เจอในใบที่อ้างถึงเลย = none (ให้ผู้ใช้เลือกเอง)
//   คืน { groups: [{ plan, items }] (เรียงตามเลขใบ), none: [items] }
// ★ 2026-12-11 ผู้ใช้: "เวลา Modify ลิ้งค์ part ด้วย บางทีใบปะ reference ใส่ไม่ครบทุก P" (M-006 / M-007 / M-008 อ้างแค่ P-005 แต่ MAL132 / MAL531 ทำที่ P-002)
//   plans = ทุกใบของโปรเจค (ไม่ใช่แค่ใบที่อ้างถึง) · refs = เลขใบที่ใบปะหน้าอ้างถึง (Set ของ roKey)
//   1) ปล่อย QR แล้ว → ใบที่ปล่อยจริง  2) ยังไม่ปล่อย → ใบที่อ้างถึงที่ BOM ใช้  3) ไม่มี → ใบไหนก็ได้ที่ BOM ใช้
//   แถวที่ไปใบที่ใบปะหน้าไม่ได้อ้าง → it.xref = true (หน้าจอบอกให้เห็น)
// เลขใบที่ใบปะหน้าอ้างถึง → roKey ของใบหลัก ("PRJ01- P-005" / "P-005.1" → P-005)
export function refRoKey(r) { const m = String(r || "").match(/P[\s-]*\d+/i); return roKey(m ? m[0] : String(r || "").split(".")[0]); }
// ห่างกัน 1 ตัวอักษร (แทน / เพิ่ม / ลบ) · ส่วนตัวเลขท้าย (หลัง "-" ตัวสุดท้าย) ต้องเหมือนกัน
export function oneEditApart(a, b) {
  a = String(a || ""); b = String(b || ""); if (!a || !b || a === b) return false;
  const t = (x) => (x.match(/-(\d+)$/) || [])[1] || ""; if (t(a) !== t(b) || !t(a)) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
export function splitModify(items, plans, released = null, refs = null) {
  const cands = [...(plans || [])].sort((a, b) => (Number((roKey(a.ro).match(/\d+/) || [0])[0]) - Number((roKey(b.ro).match(/\d+/) || [0])[0])));
  const baseRo = (p) => roKey(p.ro).split(".")[0];
  const inBom = (p, c) => { const b = baseOf(c); const bom = p.bom || {}; return ["panels", "subs", "parts"].some((k) => Object.keys(bom[k] || {}).some((x) => baseOf(x) === b)); };
  const by = new Map(); const none = [];
  const put = (p, it) => { const e = by.get(p.id) || by.set(p.id, { plan: p, items: [] }).get(p.id); e.items.push(it); };
  // เบอร์ในใบพิมพ์ผิด 1 ตัว (M-007 "MAL31-5001" = MAL531-5001) → ใช้เบอร์ใกล้ที่มีตัวเดียวใน BOM ของโปรเจค
  const allBase = [...new Set(cands.flatMap((p) => ["panels", "subs", "parts"].flatMap((k) => Object.keys((p.bom || {})[k] || {}).map(baseOf))))];
  const near = (c) => { const b = baseOf(c); if (allBase.includes(b)) return null; const hit = allBase.filter((x) => oneEditApart(x, b)); return hit.length === 1 ? hit[0] : null; };
  for (const it0 of items || []) {
    const nb = near(it0.code); const it = nb ? { ...it0, typoOf: nb } : it0; const key = nb || it0.code;
    const rs = released && (released.get(baseOf(key)) || released.get(baseOf(it0.code)));
    const isRef = (x) => !refs || refs.has(baseRo(x));
    const p = (rs && (cands.find((x) => rs.has(baseRo(x)) && isRef(x)) || cands.find((x) => rs.has(baseRo(x))))) || cands.find((x) => isRef(x) && inBom(x, key)) || cands.find((x) => inBom(x, key));
    if (!p) { none.push(it); continue; }
    const mark = (x, row) => (refs && !isRef(x) ? { ...row, xref: true } : row);
    put(p, mark(p, it));
    // ★ 2026-12-10 ทดสอบจริง M-005 (อ้างถึง P-002, P-004, P-005): MAL132 Rev B (สี F1 → F1B) ไปแค่ P-002 ที่ปล่อยก่อน
    //   แต่ P-005 ก็ใช้ MAL132 (ปล่อยในล็อต P-005 4 ชิ้น) → ใบ P-005 ยังขึ้นสี F1 · แถวที่ไม่มีจำนวน (แก้แบบ / Rev / สี) = แบบเดียวกันทั้งโปรเจค
    //   → ส่งให้ทุกใบที่อ้างถึงและ BOM ใช้เบอร์นั้น · แถวที่มีจำนวน ยังไปใบเดียว (กันนับซ้ำ)
    //   (ใบที่ใบปะหน้าไม่ได้อ้าง: ไปเฉพาะเมื่อปล่อยเบอร์นั้นจริง — ไม่กระจายไปทุกใบที่ BOM มี)
    if (!(Number(it.qty) > 0)) for (const x of cands) if (x !== p && inBom(x, key) && (isRef(x) || (rs && rs.has(baseRo(x))))) put(x, mark(x, it));
  }
  return { groups: cands.filter((p) => by.has(p.id)).map((p) => by.get(p.id)), none };
}
// แตกลูกของแผง/ซับที่เลือก (ใช้ "เลือกแผง/ซับแล้วดึงลูกมาด้วย") → Map code→qty (ซับทุกชั้น + พาร์ท)
export function explodeFrom(bom, panelQty, subQty) {
  const subs = new Map(), parts = new Map();
  const walk = (items, mult, seen) => {
    for (const it of items || []) {
      if ((it[4] || "") === "ยกเลิก") continue;
      const [t, code, q] = it; const n = mult * (q || 0); if (!(n > 0)) continue;
      if (t === "sub") { subs.set(code, (subs.get(code) || 0) + n); const sk = findKey(bom.subs, code); if (sk && !seen.has(sk)) walk(bom.subs[sk].items, n, new Set([...seen, sk])); }
      else { const key = findLatest(bom.parts, code) || code; parts.set(key, (parts.get(key) || 0) + n); }
    }
  };
  for (const [code, q] of panelQty || []) { const pk = findKey(bom.panels, code); if (pk) walk(bom.panels[pk].items, q, new Set()); }
  for (const [code, q] of subQty || []) { const sk = findKey(bom.subs, code); if (sk) walk(bom.subs[sk].items, q, new Set([sk])); }
  return { subs, parts };
}

// Category ของเบอร์ (แก้ได้ต่อใบ) · ใบงานของพาร์ท (CUTTING / BENDING) · งานของซับ (หลายงานได้)
export const UNCAT = "ยังไม่จัดหมวด";   // Setting: เบอร์ที่ไม่เข้าตัวหน้าของหมวดไหน → รอคนจัดเอง
// หมวดจาก "ตัวหน้า" ของหมวดที่ตั้งเอง: ตัวหน้ายาวสุดชนะ · "*" = เบอร์ที่ลงท้ายด้วย * · ไม่เข้าพวก = UNCAT
export function groupCatOf(groups, code) {
  const c = NC(code); let best = null, bl = -1;
  for (const g of groups || []) for (const pf of g.prefixes || []) {
    const P = NC(pf); if (!P) continue;
    const ok = P === "*" ? isStar(c) : c.startsWith(P);
    const L = P === "*" ? 99 : P.length;   // "*" ชนะทุกตัวหน้า · ตัวหน้ายาวกว่าชนะ · ยาวเท่ากัน = หมวดที่สร้างทีหลังชนะ
    if (ok && L >= bl) { best = g.name; bl = L; }
  }
  return best || UNCAT;
}
// ตัวหน้าเริ่มต้นของแต่ละหมวด (ตอนกด Setting ครั้งแรก) = ตัวอักษรหน้าของเบอร์ที่อยู่ในหมวดนั้นตอน Auto
export function seedPartGroups(bom) {
  const pre = (code) => { const m = /^([A-Z]+)/.exec(NC(code)); return m ? m[1] : NC(code).slice(0, 2); };
  const m = new Map(PART_CATS.filter((k) => k !== "SUB-ASSEMBLY PART").map((k) => [k, new Set()]));
  for (const [code, p] of Object.entries(bom.parts || {})) { const cat = ruleCat(code, p.k || "part", p.binv || p.m || ""); if (!m.has(cat)) continue; m.get(cat).add(isStar(code) ? "*" : pre(code)); }
  return [...m.entries()].map(([name, set]) => ({ name, prefixes: [...set].sort() }));
}
export function makeCatOf(bom, catOv = {}, plan = null) {
  const kindOf = (code, kind) => (kind === "sub" ? "sub" : (bom.parts[findKey(bom.parts, code)] || {}).k || kind);
  if (plan && plan.partMode === "setting") return (code, kind) => { const k = kindOf(code, kind); if (k === "sub") return "SUB-ASSEMBLY PART"; return catOv[code] || groupCatOf(plan.partGroups, code); };
  const invOf = (code) => { const p = bom.parts[findKey(bom.parts, code)] || {}; return p.binv || p.m || ""; };
  return (code, kind) => catOv[code] || ruleCat(code, kindOf(code, kind), invOf(code));
}
// ★ 2026-12-02 ผู้ใช้: "part แยกพับ กับ machine ได้เองได้ไหม หลังเห็นข้อมูลแล้ว แต่ยังให้แก้ได้เหมือนเดิม"
//   กติกาตัวหน้าเบอร์ถูก 99.5% (เทียบรายงานทำมือ A10035 3,125 เบอร์) · ที่ผิดคือเบอร์ที่คนย้ายเอง (เช่น MI03-300 ตะแกรงกันนก → พับ)
//   → ย้ายหมวดในใบไหน จำไว้ที่คลังของโปรเจค (แถว LIB catOv) · Release ใบต่อไปของโปรเจคได้หมวดนั้นเอง · ยังแก้ได้เหมือนเดิม
//   oldOv / newOv = catOv ของใบก่อน / หลังแก้ · libOv = catOv ในคลัง · คืน catOv ใหม่ของคลัง (null = ไม่ต้องบันทึก)
//   เรียนเฉพาะหมวดมาตรฐาน (หมวดที่ตั้งเองในโหมด Setting ไม่ใช่ของทั้งโปรเจค) · noDrop = ไม่ลบของในคลัง (ใบใหม่จากหน้าปล่อยงาน)
// ★ 2026-12-10 ผู้ใช้: "ทำให้จำด้วยเลย" — ย้ายเบอร์ อุปกรณ์ ↔ พาร์ท ในใบ → จำในคลังของโปรเจค (แถว LIB: kinds + ลูกของซับ subItems) ให้ใบต่อไปได้ชนิดที่ย้ายแล้ว
//   kindsOf(bom) = { เบอร์: "hw" | "part" } ของใบ · learnKindPatch(เดิม, ใหม่, lib) = { kinds, subItems } ใหม่ของคลัง · ไม่มีอะไรเปลี่ยน = null
export function kindsOf(bom) { const out = {}; for (const [c, p] of Object.entries((bom && bom.parts) || {})) out[c] = p && p.k === "hw" ? "hw" : "part"; return out; }
export function learnKindPatch(oldKinds = {}, newKinds = {}, lib = {}) {
  const moved = Object.entries(newKinds || {}).filter(([c, k]) => (oldKinds || {})[c] && oldKinds[c] !== k);
  if (!moved.length) return null;
  const kinds = { ...((lib && lib.kinds) || {}) }; let changed = false;
  for (const [c, k] of moved) { const lk = Object.keys(kinds).find((x) => NC(x) === NC(c)) || c; if (kinds[lk] !== k) { kinds[lk] = k; changed = true; } }
  const want = new Map(moved.map(([c, k]) => [NC(c), k]));
  const subItems = {}; for (const [sc, its] of Object.entries((lib && lib.subItems) || {})) subItems[sc] = (its || []).map((it) => { const k = Array.isArray(it) && (it[0] === "part" || it[0] === "hw") ? want.get(NC(it[1])) : null; if (k && it[0] !== k) { changed = true; const n = [...it]; n[0] = k; return n; } return it; });
  return changed ? { kinds, subItems } : null;
}
export function learnCatPatch(oldOv = {}, newOv = {}, libOv = {}, { noDrop = false } = {}) {
  const o = oldOv || {}, n = newOv || {}, out = { ...(libOv || {}) }; let changed = false;
  for (const [c, v] of Object.entries(n)) { if (v === o[c] || !PART_CATS.includes(v) || out[c] === v) continue; out[c] = v; changed = true; }
  if (!noDrop) for (const [c, v] of Object.entries(o)) { if (c in n || out[c] !== v) continue; delete out[c]; changed = true; }   // คืนตามกติกาเบอร์ในใบ = ลบที่เคยจำ (ถ้ายังเป็นค่าเดียวกัน)
  return changed ? out : null;
}
// ยอดที่ต้องปล่อยทั้งใบของแผน + ใบงานต่อเบอร์
//   + Modify ของ Release: plan.adj { code:{qty,ver} } · plan.cancel { code: ver } · plan.cancelAddr { addr: ver } · plan.extra [เบอร์เพิ่ม]
//   แถวที่ถูกแก้: orig = ยอดเดิม (โชว์ขีดฆ่า) · modVer = M ล่าสุดที่แก้ · cancelled = ยกเลิกใน M ไหน · added = เพิ่มใน M ไหน
export const addrKey = (a) => String(a || "").trim().toUpperCase();
export function needOf(plan) {
  const catOf = makeCatOf(plan.bom, plan.catOv || {}, plan);
  const cAddr = plan.cancelAddr || {};
  const units = (plan.units || []).filter((u) => !cAddr[addrKey(u.addr)]);
  const p = planRelease(units, plan.bom, catOf, plan.picks);
  // ป้าย "เพิ่ม …": จาก Modify = เลข M · จาก "เพิ่มรายการ" (ไม่นับ Modify) = ชื่อแบบที่มา หรือ "ใหม่"
  const addTag = (x) => x.mod || (x.src ? `จากแบบ ${x.src}` : "ใหม่");
  const partMerge = [];
  for (const x of plan.extra || []) {
    if (x.kind === "sub") { if (!p.subs.some((s) => NC(s.code) === NC(x.code))) p.subs.push({ code: x.code, qty: x.qty, depth: 1, d: x.d || "", l: x.l ?? null, hasBom: false, added: addTag(x), oref: x.ref || null }); }
    else if (x.kind === "hw") {
      // ★ 2026-11-09 อุปกรณ์เพิ่ม (สกรู/ยาง · ไม่มี QR · ใบเบิก) — เบอร์เดิมมีอยู่แล้ว (จาก BOM แผง) → บวกจำนวนเพิ่ม
      const ex = p.hw.find((h) => NC(h.code) === NC(x.code));
      if (ex) { ex.qty += Number(x.qty) || 0; ex.added = ex.added || addTag(x); ex.extraQty = (ex.extraQty || 0) + (Number(x.qty) || 0); }
      else p.hw.push({ code: x.code, qty: Number(x.qty) || 0, cat: "FASTENER & GASKET", base: "FASTENER & GASKET", k: "hw", d: x.d || "", l: x.l ?? null, h: null, f: "", inv: x.inv || "", ml: null, u: x.u || "pcs.", mm: false, rev: "", added: addTag(x), oref: x.ref || null });
    }
    else if (!p.parts.some((s) => NC(s.code) === NC(x.code))) p.parts.push({ code: x.code, qty: x.qty, cat: x.cat || ruleCat(x.code, "part", x.inv), base: x.cat && PART_CATS.includes(x.cat) ? x.cat : ruleCat(x.code, "part", x.inv), k: "part", d: x.d || "", l: x.l ?? null, h: null, f: "", inv: x.inv || ((plan.bom.parts || {})[findKey(plan.bom.parts, x.code)] || {}).binv || ((plan.bom.parts || {})[findKey(plan.bom.parts, x.code)] || {}).m || "", u: "", mm: false, rev: "", bw: ((plan.bom.parts || {})[findKey(plan.bom.parts, x.code)] || {}).bw ?? null, bh: ((plan.bom.parts || {})[findKey(plan.bom.parts, x.code)] || {}).bh ?? null, added: addTag(x), oref: x.ref || null });
    else partMerge.push(x);   // ★ 2026-11-09 เบอร์มีอยู่แล้ว (เช่น อยู่ใน BOM แผง) → บวกจำนวนเพิ่ม (เช่น Site Item ส่งไซต์เพิ่มจากแบบ mock-up) — ใส่หลังปรับ adj/cancel
  }
  const adj = plan.adj || {}, cancel = plan.cancel || {};
  // ยอดเดิมก่อน Modify (ก่อนยกเลิกที่อยู่ด้วย) — ใช้โชว์ขีดฆ่า
  const hasBE = !!(plan.bomEdits && plan.bomEdits.length);
  const base = Object.keys(cAddr).length || hasBE ? planRelease(plan.units || [], hasBE ? bomBefore(plan.bom) : plan.bom, catOf, plan.picks) : null;
  const baseQty = new Map(); if (base) for (const r of [...base.subs, ...base.parts, ...base.glass, ...base.hw, ...base.other]) baseQty.set(NC(r.code), r.qty);
  // แก้ BOM ลูก (ซับ/แผง) แล้วเบอร์นั้นไม่ถูกใช้อีก → คงแถวไว้ qty 0 + ป้ายยกเลิก (ล็อตที่ปล่อยไปแล้วยังอ้างถึงได้)
  if (hasBE) {
    const base2 = planRelease(units, bomBefore(plan.bom), catOf, plan.picks);
    const verOf = (code) => { const e = [...plan.bomEdits].reverse().find((x) => NC(x.code) === NC(code) || NC(x.newCode) === NC(code)); return e ? e.ver : ""; };
    for (const [key, list] of [["subs", base2.subs], ["parts", base2.parts]]) for (const r of list) if (!p[key].some((x) => NC(x.code) === NC(r.code))) p[key].push({ ...r, qty: 0, ghost: true, cancelled: verOf(r.code), modVer: verOf(r.code) });
  }
  for (const r of [...p.subs, ...p.parts]) {
    r.orig = base && baseQty.has(NC(r.code)) ? baseQty.get(NC(r.code)) : r.qty;
    const a = adj[r.code]; if (a) { r.qty = a.qty; r.modVer = a.ver; }
    if (cancel[r.code]) { r.cancelled = cancel[r.code]; r.modVer = cancel[r.code]; r.qty = 0; }
  }
  for (const x of partMerge) {
    const r = p.parts.find((s) => NC(s.code) === NC(x.code)); if (!r || r.cancelled) continue;
    const q = Number(x.qty) || 0; r.qty += q; r.orig = (r.orig ?? 0) + q;   // orig ขยับตาม = ไม่ขึ้นขีดฆ่า (ไม่ใช่การแก้จำนวน)
    r.extraQty = (r.extraQty || 0) + q; r.added = r.added || addTag(x);
    if (x.cat === "SITE ITEM") r.siteQty = (r.siteQty || 0) + q;
  }
  p.panels.forEach((x) => { x.orig = (plan.units || []).filter((u) => u.unit === x.code).length; });
  p.subs.forEach((s) => { s.procs = procList((plan.procOv || {})[s.code] ?? ruleProc(s.code)); });
  p.parts.forEach((x) => { x.dest = (plan.destOv || {})[x.code] || (plan.extra || []).find((e) => e.code === x.code)?.dest || ruleDest(x.cat, x.code, x.inv); });
  p.cancelledAddr = cAddr;
  applyMatOv(p, plan);
  // ★ 2026-11-10 ความยาวที่ Modify เปลี่ยนตามแบบ (plan.lenOv) — ล็อตถัดไปใช้ค่าใหม่ · lOrig = ค่าเดิม (โชว์ขีดฆ่า)
  for (const r of [...p.parts, ...p.subs]) { const o = (plan.lenOv || {})[r.code]; if (o && Number(o.to) > 0) { r.lOrig = r.l; r.l = Number(o.to); r.lenVer = o.ver; } }
  // ★ 2026-12-10 ทดสอบจริง M-005: สีที่ Modify เปลี่ยนตามแบบ (F1 → F1B) เดิมลงแค่คลังโปรเจค → ใบ P-002 (BOM เก็บสีตอนสร้างใบ) ช่อง REMARK ยังขึ้น F1 · plan.finOv = สีใหม่ของใบนี้
  //   ใบที่บันทึกก่อนมี finOv → อ่านจากประวัติ Modify (สี / วัสดุที่มีสี) ตามลำดับ
  const finOv = plan.finOv || (() => { const o = {}; for (const m of plan.mods || []) for (const it of m.items || []) { const to = it.type === "fin" ? it.after : it.type === "mat" ? it.fin : ""; if (String(to || "").trim()) o[it.code] = { to: String(to).trim().toUpperCase(), ver: m.ver }; } return o; })();
  for (const r of [...p.parts, ...p.subs]) { const o = finOv[r.code]; if (o && String(o.to || "").trim()) { r.fOrig = r.f; r.f = String(o.to).trim(); r.finVer = o.ver; } }
  return p;
}
// ★ 2026-11-04 เปลี่ยนวัสดุ (วัสดุตามแบบไม่มี / หมด → ใช้ตัวอื่น) — เก็บกับแผน · ใบปล่อย / Total / วัสดุของล็อต ใช้ค่าใหม่
//   plan.matOv[เบอร์พาร์ท]   = { to: INV ใหม่, ml?: ความยาวเส้น, r?: เหตุผล, at, by }   (พาร์ทงานตัด → วัตถุดิบ INV)
//   plan.matSwap[เบอร์วัสดุ] = { to: เบอร์ใหม่, d?: รายละเอียดใหม่, r?, at, by }        (GLASS / ACCESSORIES / อื่นๆ → ใช้เบอร์อื่นแทน)
// ★ 2026-12-03 ผู้ใช้: "material ให้เอาตัวล่าสุด … ทำไมขึ้นของเก่า ทั้งที่แบบเป็น rev A" — Modify ของใบอื่นในโปรเจคเดียวกัน
//   (เช่น M-001 ของ P-002 เปลี่ยน MAL132-5001 A → A10031-AL39700D) = แบบเปลี่ยน → ใบอื่นที่ใช้เบอร์นั้น (P-005) ใช้วัสดุใหม่ด้วย
//   ★ ผู้ใช้: "เอา m 001 ออก" — M ของใบอื่นไม่ขึ้นป้าย M ที่ช่องวัสดุ (r ขึ้นต้น "จากใบ P-002:" ไม่ใช่ "Modify") · ดูที่มาได้ที่คำอธิบาย
//   plan._projMat[เบอร์] = matOv ล่าสุดจาก Modify ของใบอื่น (ไม่บันทึกลงใบ — planRpc ตัดออก) · ของใบนี้เองใหม่กว่า = ใช้ของใบนี้
export function attachProjMat(plans) {
  const byProj = new Map();
  for (const p of plans || []) if (p && p.projectId) (byProj.get(p.projectId) || byProj.set(p.projectId, []).get(p.projectId)).push(p);
  for (const list of byProj.values()) {
    for (const plan of list) {
      const parts = (plan.bom && plan.bom.parts) || {}; let out = null;
      for (const o of list) {
        if (o === plan || o.status === "cancelled" || !o.matOv) continue;
        for (const [code, e] of Object.entries(o.matOv)) {
          if (!e || !String(e.to || "").trim() || !/^Modify /.test(String(e.r || ""))) continue;
          const k = findKey(parts, code); if (!k) continue;
          const cur = out && out[k];
          if (!cur || String(cur.at || "") < String(e.at || "")) (out = out || {})[k] = { to: e.to, ...(e.ml ? { ml: e.ml } : {}), r: `จากใบ ${o.ro}: ${e.r}`, at: e.at || "", ...(e.by ? { by: e.by } : {}), from: o.ro };
        }
      }
      if (out) plan._projMat = out; else if (plan._projMat) delete plan._projMat;
    }
  }
  return plans;
}
// วัสดุที่เปลี่ยนของใบ (matOv ของใบนี้ + Modify ใบอื่นที่ใหม่กว่า) — ใช้แสดง / คิดยอด ไม่ใช้บันทึก
export function effMatOv(plan) {
  const own = (plan && plan.matOv) || {}, pm = plan && plan._projMat;
  if (!pm) return own;
  const out = { ...own };
  for (const [k, o] of Object.entries(pm)) { const ok = findKey(out, k); const cur = ok ? out[ok] : null; if (!cur || !String(cur.to || "").trim() || String(cur.at || "") < String(o.at || "")) { if (ok) delete out[ok]; out[k] = o; } }
  return out;
}
export function applyMatOv(p, plan) {
  const ov = effMatOv(plan), sw = plan.matSwap || {};
  for (const r of p.parts) {
    const o = ov[r.code]; if (!o || !String(o.to || "").trim()) continue;
    r.invOrig = r.inv; r.inv = String(o.to).trim().toUpperCase(); r.matNote = o.r || "";
    // ความยาวเส้น: ที่ใส่เอง > ของพาร์ทอื่นในแบบที่ใช้ INV นี้ > อ่านจากรหัส (stockLen)
    r.ml = Number(o.ml) > 0 ? Number(o.ml) : mlOfInv(plan, r.inv);
  }
  // ความยาวเส้นที่ยังไม่มี (ไม่ได้ใส่ในใบ และไม่มีพาร์ทอื่นของ INV นี้บอกไว้) → ใช้ของหน้า บันทึก Material
  if (plan.projectId) for (const r of p.parts) { if (Number(r.ml) > 0 || !r.inv) continue; const v = mlOfInv(plan, r.inv) || matLenOf(plan.projectId, r.inv); if (v) { r.ml = v; r.mlSrc = "material"; } }
  for (const key of ["glass", "hw", "other"]) {
    const out = new Map();
    for (const r of p[key] || []) {
      const o = sw[r.code]; let x = r;
      if (o && String(o.to || "").trim() && NC(o.to) !== NC(r.code)) x = { ...r, from: r.code, code: String(o.to).trim().toUpperCase(), d: o.d || r.d, matNote: o.r || "" };
      const k = NC(x.code); const cur = out.get(k);
      if (cur) { cur.qty += x.qty; cur.froms = [...new Set([...(cur.froms || [cur.from || cur.code]), x.from || x.code])]; } else out.set(k, { ...x });
    }
    p[key] = [...out.values()].sort((a, b) => ncmp(a.code, b.code));
  }
  return p;
}
function mlOfInv(plan, inv) {
  for (const d of Object.values(plan.bom?.parts || {})) if (NC(d.m || d.binv || "") === NC(inv) && Number(d.ml) > 0) return Number(d.ml);
  return null;
}
// รหัสวัตถุดิบที่รู้จัก (ให้เลือกตอนเปลี่ยนวัสดุ) — จาก library ของแผน + ที่ใช้อยู่
export function knownInvs(plan, need) {
  const s = new Set();
  for (const d of Object.values(plan.bom?.parts || {})) for (const v of [d.m, d.binv, d.bm]) if (v && v !== "-") s.add(String(v).trim().toUpperCase());
  for (const r of need?.parts || []) { if (r.inv) s.add(r.inv); if (r.invOrig) s.add(r.invOrig); }
  return [...s].filter(Boolean).sort(ncmp);
}
// ══ Modify ══
//   changes: [{ kind:"part"|"sub", code, type:"qty"|"cancel", qty }] (qty = ยอดต้องใช้ใหม่ทั้งใบ)
//   ของที่ปล่อยไปแล้วเกินยอดใหม่ → ลด/ยกเลิกในล็อต (ล็อตล่าสุดก่อน) ด้วย Modify เดิมของระบบ (apply_release_modify)
//     กติกาเดียวกับ DB: ลดได้ไม่ต่ำกว่าที่ทำแล้ว · ลดได้ไม่เกิน QR ที่ยังไม่ใช้ · ลดจนเหลือ 0 = ยกเลิกเบอร์ในล็อตนั้น
//   limits: Map(release_id → { produced, free_qr, cancelled }) จาก get_release_modify_info
// ★ 2026-12-02 ใบที่บันทึกไว้ก่อนแก้บั๊ก DIM.B (หัว "QTY. | DIM.A | DIM.B | FINISH" — A10036 แผง, A10035 PMU):
//   ค่าสูงไปรวมในช่อง Finish ("1020.76 F2" / "5136.7" ล้วน) และไม่มีค่าสูง → แยกกลับ h = ตัวเลข · f = รหัสสีที่เหลือ
//   แก้เฉพาะเมื่อ h ว่าง · ตัวเลข ≥ 20 (เป็นขนาด ไม่ใช่ "2 COAT") · ที่เหลือเป็นคำเดียว (F2 / F-81 / PT-02 / MILL) · Finish จากหัวกระดาษแบบพาร์ท (ff) ไม่แตะ
//   ทำตอนโหลดใบ (listPlans) → ใบเก่าทุกใบ (รวมบนเว็บจริง) ถูกเองโดยไม่ต้องรัน migration · บันทึกใบครั้งถัดไปค่าที่ถูกก็ถูกเก็บ
const DIMB_RX = /^\s*(\d+(?:\.\d+)?)(?:\s+(\S+))?\s*$/;
export function healDimB(bom) {
  const parts = bom && bom.parts; if (!parts || typeof parts !== "object") return bom;   // แก้ในที่ (คืน bom เดิม)
  for (const p of Object.values(parts)) {
    if (!p || p.ff || (p.h != null && p.h !== "") || typeof p.f !== "string") continue;
    const m = DIMB_RX.exec(p.f); if (!m) continue;
    const v = Number(m[1]); if (!(v >= 20)) continue;
    p.h = v; p.f = m[2] || "";
  }
  return bom;
}

// ★ 2026-12-01 preferLot = ล็อตที่เปิด Modify มาจากหน้าล็อต / ใบปล่อย → ลดจากล็อตนั้นก่อน (แล้วค่อยล็อตล่าสุด)
export function modifyOps(need, rel, changes, limits = new Map(), preferLot = null) {
  const items = [], errors = []; const lotOps = new Map();
  const push = (lot, op) => (lotOps.get(lot) || lotOps.set(lot, []).get(lot)).push(op);
  for (const c of changes) {
    const row = (c.kind === "sub" ? need.subs : need.parts).find((x) => NC(x.code) === NC(c.code));
    if (!row) continue;
    const target = c.type === "cancel" ? 0 : Math.max(0, Math.round(Number(c.qty) || 0));
    const rrows = [];
    for (const L of rel.lots) for (const r of L.rows) if (NC(r.code) === NC(c.code) && r.kind !== "panel" && !r.mod_cancelled_at && r.qty > 0) rrows.push({ lot: L.no, r });
    rrows.sort((a, b) => (preferLot ? (roKey(b.lot) === roKey(preferLot)) - (roKey(a.lot) === roKey(preferLot)) : 0) || lotOf(b.lot) - lotOf(a.lot));
    const relTotal = rrows.reduce((s, x) => s + x.r.qty, 0);
    let reduce = Math.max(0, relTotal - target);
    const lotsChg = [];
    for (const { lot, r } of rrows) {
      if (reduce <= 0) break;
      const lim = limits.get(r.id) || {}; const produced = Number(lim.produced) || 0; const free = lim.free_qr != null ? Number(lim.free_qr) : r.qty;
      const canCut = Math.max(0, Math.min(r.qty - produced, free));
      if (c.type === "cancel" || (reduce >= r.qty && canCut >= r.qty)) {
        push(lot, { release_id: r.id, type: "cancel", keep: "spare", code: r.code, before: r.qty, after: produced });
        lotsChg.push({ lot, before: r.qty, after: produced, cancel: true });
        reduce -= r.qty - produced;
        continue;
      }
      const n = Math.min(reduce, canCut, r.qty - 1);
      if (n > 0) { push(lot, { release_id: r.id, type: "qty", dir: "sub", n, code: r.code, before: r.qty, after: r.qty - n }); lotsChg.push({ lot, before: r.qty, after: r.qty - n }); reduce -= n; }
    }
    if (reduce > 0 && c.type !== "cancel") errors.push(`${c.code}: ปล่อยไปแล้ว ${nf(relTotal)} · ทำแล้ว/ใช้ QR ไปแล้วจนลดได้ถึง ${nf(relTotal - (relTotal - target - reduce))} เท่านั้น`);
    items.push({ kind: c.kind, code: row.code, type: c.type, before: row.qty, after: target, orig: row.orig, lots: lotsChg });
  }
  return { items, lotOps, errors };
}
// ══ สรุปก่อนบันทึก Modify ══
// ★ 2026-11-30 ผู้ใช้: ข้อ 5 — เห็นก่อน-หลังทุกเบอร์ในตารางเดียว + ผลต่อล็อตที่ปล่อยไปแล้ว ก่อนกดยืนยัน
//   items = mod.items (ที่จะบันทึก) · opsItems = modifyOps().items (มี lots: [{lot, before, after, cancel}]) · rel = releasedOf()
//   คืน [{ code, kind, what, before, after, released, impact, lvl ("bad" = ตัด / ยกเลิก QR ในล็อต · "warn" = ล็อตที่ปล่อยแล้วยังเป็นค่าเดิม · ""), derived }]
export function modReviewRows(items, opsItems = [], rel = null) {
  const KIND = { part: "พาร์ท", sub: "ซับ", panel: "แผง", hw: "อุปกรณ์" };
  const relQty = (code) => { const e = rel && rel.byCode ? rel.byCode.get(NC(code)) : null; return e ? Number(e.qty) || 0 : 0; };
  const fmt = (v) => (v == null || v === "" ? "—" : typeof v === "number" ? nf(v, Number.isInteger(v) ? 0 : 2) : String(v));
  const out = [];
  for (const it of items || []) {
    const op = (opsItems || []).find((o) => NC(o.code) === NC(it.code) && o.type === it.type);
    const released = it.kind === "panel" || it.kind === "hw" ? 0 : relQty(it.code);
    let what = "", impact = "", lvl = "";
    const lotTxt = (op && op.lots || []).map((l) => (l.cancel ? `${l.lot}: ยกเลิก ${fmt(l.before - l.after)} ชิ้น${l.after ? ` (คงไว้ที่ทำแล้ว ${fmt(l.after)})` : ""}` : `${l.lot}: ${fmt(l.before)} → ${fmt(l.after)}`));
    if (it.type === "qty") {
      what = "จำนวนทั้งใบ";
      if (lotTxt.length) { impact = `ลด QR ในล็อต — ${lotTxt.join(" · ")}`; lvl = "bad"; }
      else if (released > 0 && Number(it.after) > released) impact = `ปล่อยแล้ว ${fmt(released)} · ปล่อยเพิ่มได้อีก ${fmt(Number(it.after) - released)} ในล็อตถัดไป`;
      else if (released > 0) impact = `ปล่อยแล้ว ${fmt(released)} — ไม่ต้องแก้ล็อต`;
      else impact = "ยังไม่ได้ปล่อย";
    } else if (it.type === "cancel") {
      what = "ยกเลิกเบอร์";
      if (lotTxt.length) { impact = `ยกเลิกในล็อต — ${lotTxt.join(" · ")}`; lvl = "bad"; } else impact = released ? `ปล่อยแล้ว ${fmt(released)}` : "ยังไม่ได้ปล่อย";
    } else if (it.type === "add") { what = "เพิ่มเบอร์ใหม่"; impact = "ปล่อยในล็อตถัดไป"; }
    else if (it.type === "addr") { what = "ยกเลิกที่อยู่แผง"; impact = "ที่อยู่นี้ยังไม่ได้ปล่อย"; }
    else if (it.type === "mat" || it.type === "len") {
      what = it.type === "mat" ? "วัสดุ (INV)" : "ความยาว";
      if (released > 0) { impact = `ล็อตที่ปล่อยแล้ว (${fmt(released)} ชิ้น) ยังเป็นค่าเดิม — ล็อตถัดไปใช้ค่าใหม่ · เปลี่ยนด้วย = ติ๊กด้านล่าง`; lvl = "warn"; } else impact = "ล็อตถัดไปใช้ค่าใหม่";
    } else if (it.type === "fin") { what = "สี (FINISH)"; impact = "ตามแบบ — ช่อง REMARK / ส่งสี ใช้ค่าใหม่"; }
    else what = it.type || "";
    if (it.derived) what += " (ผลจากแก้ BOM ลูก)";
    out.push({ code: it.code, type: it.type, kind: KIND[it.kind] || it.kind || "", what, before: it.type === "add" ? "—" : fmt(it.before), after: it.type === "cancel" || it.type === "addr" ? "ยกเลิก" : fmt(it.after), released, impact, lvl, derived: !!it.derived });
  }
  const rank = { bad: 0, warn: 1, "": 2 };
  return out.sort((a, b) => rank[a.lvl] - rank[b.lvl] || (a.derived ? 1 : 0) - (b.derived ? 1 : 0) || ncmp(a.code, b.code));
}
// บันทึก Modify ลงแผน (ประวัติ M + ยอดใหม่ + เบอร์ยกเลิก/ที่อยู่ยกเลิก/เบอร์เพิ่ม)
export function applyModToPlan(plan, mod) {
  const p = { ...plan, adj: { ...(plan.adj || {}) }, cancel: { ...(plan.cancel || {}) }, cancelAddr: { ...(plan.cancelAddr || {}) }, extra: [...(plan.extra || [])], mods: [...(plan.mods || []), mod] };
  if (mod.bomEdits && mod.bomEdits.length) {
    p.bom = applyBomEdits(plan.bom, mod.bomEdits, mod.ver);
    p.bomEdits = [...(plan.bomEdits || []), ...mod.bomEdits.map((e) => ({ ...e, ver: mod.ver }))];
  }
  for (const it of mod.items) {
    if (it.derived) continue;   // ผลจากการแก้ BOM ลูก — ยอดมาจาก BOM ที่แก้แล้ว ไม่ต้องซ้ำใน adj/cancel/extra
    if (it.type === "cancel") p.cancel[it.code] = mod.ver;
    else if (it.type === "qty") p.adj[it.code] = { qty: it.after, ver: mod.ver };
    else if (it.type === "add") p.extra.push({ kind: it.kind, code: it.code, qty: it.after, d: it.d || "", l: it.l ?? null, inv: it.inv || "", dest: it.dest, mod: mod.ver, ...(it.cat ? { cat: it.cat } : {}), ...(it.u ? { u: it.u } : {}), ...(it.src ? { src: it.src } : {}) });
    else if (it.type === "addr") p.cancelAddr[addrKey(it.code)] = mod.ver;
    else if (it.type === "fin" && String(it.after || "").trim()) p.finOv = { ...(p.finOv || {}), [it.code]: { to: String(it.after).trim().toUpperCase(), ver: mod.ver } };
    else if (it.type === "len" && Number(it.after) > 0) p.lenOv = { ...(p.lenOv || {}), [it.code]: { to: Number(it.after), ver: mod.ver, file: it.file || "" } };   // ★ 2026-11-10 ความยาวใหม่ตามแบบ (Modify)
    else if (it.type === "mat" && String(it.after || "").trim()) { const cur = (p.matOv || {})[it.code]; const prev = cur ? (/^Modify /.test(String(cur.r || "")) ? cur.prev : cur) : undefined; p.matOv = { ...(p.matOv || {}), [it.code]: { to: String(it.after).trim().toUpperCase(), r: `Modify ${mod.ver}${it.file ? ` · แบบ ${it.file}` : ""}`, at: mod.at, by: mod.by, ...(prev ? { prev } : {}) } }; }   // prev = ค่าที่ตั้งเองก่อน Modify (แก้ M เอาออก → คืนค่านี้)   // ★ 2026-11-10 เปลี่ยนวัสดุผ่าน Modify (แบบ Rev ใหม่ INV ต่างจากเดิม)
    if (it.type === "mat" && String(it.fin || "").trim()) p.finOv = { ...(p.finOv || {}), [it.code]: { to: String(it.fin).trim().toUpperCase(), ver: mod.ver } };
    if (it.type === "add" && it.kind === "sub" && it.procs) p.procOv = { ...(p.procOv || {}), [it.code]: it.procs };
  }
  return p;
}

// ★ 2026-11-10 แก้ Modify ที่บันทึกไปแล้ว (บันทึกผิด): คำนวณผลของ Modify ทุกครั้งใหม่จากฐานที่ไม่มีผล Modify
//   ล้าง adj / cancel / cancelAddr / extra ที่มาจาก Modify / matOv-lenOv ที่มาจาก Modify แล้ว replay mods (ไม่แตะ BOM ลูก — bomEdits อยู่ใน BOM แล้ว)
//   mods = รายการ Modify ใหม่ทั้งชุด (แก้แล้ว) · คืนแผนใหม่
export function replayMods(plan, mods) {
  const fromMod = (o) => /^Modify /.test(String(o?.r || "")) || !!o?.ver;
  const keep = (ov) => Object.fromEntries(Object.entries(ov || {}).map(([k, o]) => [k, fromMod(o) ? o.prev : o]).filter(([, o]) => o && !fromMod(o)));
  let p = { ...plan, adj: {}, cancel: {}, cancelAddr: {}, extra: (plan.extra || []).filter((x) => !x.mod), matOv: keep(plan.matOv), lenOv: keep(plan.lenOv), finOv: keep(plan.finOv), mods: [] };
  for (const m of mods) { const r = applyModToPlan(p, { ...m, bomEdits: [] }); p = { ...r, bom: p.bom, bomEdits: plan.bomEdits, mods: [...p.mods, m] }; }
  return { ...p, bom: plan.bom, bomEdits: plan.bomEdits };
}

// ══ Modify BOM ลูก (ซับ / แผง) ══
//   edit = { scope:"sub"|"panel", owner, idx, type:"qty"|"cancel"|"replace"|"add", kind?:"sub"|"part", code (ลูกเดิม), qty?, newCode?, d? }
//   ลูกในรายการ BOM = [type, code, qty, ?, "ยกเลิก"?, ver, qtyเดิม, แทนด้วย, "add"?] — แก้แบบต่อท้าย (ไม่ลบ) เพื่อโชว์ประวัติ
//   แก้ BOM ของแผงแบบไหน = มีผลกับแผงทุกใบของแบบนั้น · แก้ซับ = มีผลกับทุกที่ที่ใช้ซับนั้น
// ★ 2026-12-08 ผู้ใช้ (A10042 P-005 M-006): "MAL531-5001 A ทำไมไม่มี Material" — พาร์ทใหม่ที่ Modify เพิ่มจากตารางในแบบแผงมีแค่เบอร์/จำนวน/คำอธิบาย
//   → ตอนบันทึก Modify แนบข้อมูลจากคลัง (e.lib) มากับ edit · สร้างแถวพาร์ทใหม่ = เติมช่องที่ว่างจากคลัง (ไม่ทับค่าที่มี)
export const LIB_FILL_KEYS = ["d", "m", "l", "h", "f", "bm", "bw", "bh", "binv", "u", "mm"];
export function libFillOf(lp) { if (!lp) return null; const o = {}; for (const k of LIB_FILL_KEYS) { const v = lp[k]; if (v != null && v !== "") o[k] = v; } return Object.keys(o).length ? o : null; }
const withLib = (row, lib) => { if (!lib) return row; const o = { ...row }; for (const [k, v] of Object.entries(lib)) if (o[k] == null || o[k] === "") o[k] = v; return o; };
const pad9 = (it) => { const a = [...it]; while (a.length < 9) a.push(undefined); return a; };
export function applyBomEdits(bom, edits, ver = "") {
  const out = { ...bom, panels: { ...bom.panels }, subs: { ...bom.subs }, parts: { ...bom.parts } };
  const done = new Set();
  const own = (scope, code) => {
    const col = scope === "panel" ? out.panels : out.subs; const k = findKey(col, code); if (!k) return null;
    if (!done.has(scope + k)) { col[k] = { ...col[k], items: (col[k].items || []).map(pad9) }; done.add(scope + k); }
    return col[k];
  };
  for (const e of edits || []) {
    // ★ 2026-12-08 ผู้ใช้ (A10042 P-005 M-006): ซับใหม่ที่ Modify เพิ่มเข้าแผง (MSAAT550-5003) ยังไม่มีแถวใน BOM ซับ → ใส่ลูกให้ไม่ได้ (ยอดพาร์ทลูกขาด)
    //   → ลูกที่เพิ่มเข้า "ซับ" ที่ยังไม่มีแถว = สร้างแถวซับว่างให้ก่อน แล้วค่อยเพิ่มลูก
    if (e.type === "add" && e.scope === "sub" && !findKey(out.subs, e.owner)) { out.subs[e.owner] = { d: e.ownerD || "", l: e.ownerL ?? null, f: "", lvl: 1, items: [] }; done.add("sub" + e.owner); }
    const o = own(e.scope, e.owner); if (!o) continue;
    const it = o.items[e.idx];
    if (e.type === "add") {
      // ★ 2026-11-18 ลูกใหม่ที่เป็นอุปกรณ์ (สกรู / ยาง จากแบบ MARKING) = hw ไม่มี QR — เดิมทุกอย่างที่ไม่ใช่ซับถูกเพิ่มเป็นพาร์ท (ได้ QR)
      const kind = e.kind === "sub" ? "sub" : e.kind === "hw" ? "hw" : "part";
      o.items.push([kind, e.code, Number(e.qty) || 0, "", "", ver, null, undefined, "add"]);
      if (kind !== "sub" && !findKey(out.parts, e.code)) out.parts[e.code] = withLib(kind === "hw" ? { k: "hw", d: e.d || "", u: e.u || "pcs." } : { k: "part", d: e.d || "" }, e.lib);
      continue;
    }
    if (!it) continue;
    if (it[6] == null && it[8] !== "add") it[6] = it[2];
    if (e.type === "qty") { it[2] = Number(e.qty) || 0; it[5] = ver; }
    else if (e.type === "cancel") { it[4] = "ยกเลิก"; it[5] = ver; }
    else if (e.type === "replace") {
      it[4] = "ยกเลิก"; it[5] = ver; it[7] = e.newCode;
      const q = e.qty != null && e.qty !== "" ? Number(e.qty) : it[6];
      o.items.push([it[0], e.newCode, q, "", "", ver, null, undefined, "add"]);
      if (it[0] !== "sub" && !findKey(out.parts, e.newCode)) { const src = out.parts[findKey(out.parts, it[1])] || {}; out.parts[e.newCode] = withLib({ ...src, d: e.d || src.d || "" }, e.lib); }
    }
  }
  return out;
}
// ★ 2026-12-08 ผู้ใช้ (A10042 P-005 MTG01-5001): "เป็นการอัพเดท ไม่ใช่ modify" — แบบพิมพ์ใหม่ที่ REV. เท่าเดิม (OLD 23/10 → 6/11 ยัง REV. -)
//   แก้ BOM ลูกเป็น "ของใบเอง" (ไม่มีเลข M · ไม่มีเครื่องหมายแก้) · ไม่ลบแถว (index ของ M เก่าใน bomEdits ยังชี้ถูก) — เอาออก = ยกเลิกไม่มีเลข M
export function applyBomUpdate(bom, edits) {
  const out = { ...bom, panels: { ...bom.panels }, subs: { ...bom.subs }, parts: { ...bom.parts } };
  const done = new Set();
  const own = (scope, code) => {
    const col = scope === "panel" ? out.panels : out.subs; const k = findKey(col, code); if (!k) return null;
    if (!done.has(scope + k)) { col[k] = { ...col[k], items: (col[k].items || []).map((x) => [...x]) }; done.add(scope + k); }
    return col[k];
  };
  for (const e of edits || []) {
    const o = own(e.scope, e.owner); if (!o) continue;
    if (e.type === "add") {
      const kind = e.kind === "sub" ? "sub" : e.kind === "hw" ? "hw" : "part";
      o.items.push([kind, e.code, Number(e.qty) || 0]);
      if (kind !== "sub" && !findKey(out.parts, e.code)) out.parts[e.code] = withLib(kind === "hw" ? { k: "hw", d: e.d || "", u: e.u || "pcs." } : { k: "part", d: e.d || "" }, e.lib);
      continue;
    }
    const it = o.items[e.idx]; if (!it) continue;
    if (e.type === "qty") it[2] = Number(e.qty) || 0;
    else if (e.type === "cancel") it[4] = "ยกเลิก";
    else if (e.type === "replace") {
      const from = it[1]; it[1] = e.newCode; if (e.qty != null && e.qty !== "") it[2] = Number(e.qty);
      if (it[0] !== "sub" && !findKey(out.parts, e.newCode)) { const src = out.parts[findKey(out.parts, from)] || {}; out.parts[e.newCode] = withLib({ ...src, d: e.d || src.d || "" }, e.lib); }
    }
  }
  return out;
}
// Rev ล่าสุดของแบบเบอร์นี้ที่ใบรู้ (BOM ของใบ · แบบที่ Modify ก่อน ๆ ใช้ · ใบ Modify) — "" = ยังไม่มี Rev
export function planDwgRev(plan, code) {
  const c = (v) => { const x = String(v ?? "").trim().toUpperCase(); return x && x !== "-" && x !== "—" ? x : ""; };
  const b = (plan && plan.bom) || {}; let best = "";
  const take = (r) => { const x = c(r); if (x && revOrder(x) > revOrder(best)) best = x; };
  for (const col of [b.panels, b.subs, b.parts]) { const k = findKey(col || {}, code); if (k) take(col[k].rev); }
  for (const m of (plan && plan.mods) || []) {
    for (const f of m.files || []) for (const d of f.dwg || []) if (NC(d.code) === NC(code)) take(d.rev);
    for (const it of (m.sheet && m.sheet.items) || []) if (NC(it.code) === NC(code) || baseOf(it.code) === baseOf(code)) take(it.rev);
    // ★ 2026-12-10 ทดสอบจริง M-005: MAL132 / MAL530 Rev B · MAT551 Rev A อยู่ใน "เบอร์ของใบอื่น" (ปล่อยที่ P-002 / P-004) แต่ใบนี้ก็ใช้
    //   หน้าจอขึ้น B (แบบในคลัง) แต่ใบปล่อยช่อง REV ว่าง → นับ Rev ของ others ด้วย (แบบเดียวกันทั้งโปรเจค)
    for (const it of (m.sheet && m.sheet.others) || []) if (NC(it.code) === NC(code) || baseOf(it.code) === baseOf(code)) take(it.rev);
  }
  return best;
}
// BOM ก่อนถูกแก้ (ย้อนเครื่องหมายแก้) — ใช้คำนวณยอดเดิมโชว์ขีดฆ่า
export function bomBefore(bom) {
  const fix = (col) => { const o = {}; for (const [k, v] of Object.entries(col || {})) o[k] = v.items && v.items.some((it) => it[6] !== undefined || it[8] === "add") ? { ...v, items: v.items.filter((it) => it[8] !== "add").map((it) => (it[6] != null ? [it[0], it[1], it[6], it[3], ""] : it)) } : v; return o; };
  return { ...bom, panels: fix(bom.panels), subs: fix(bom.subs) };
}
// ผลของการแก้ BOM ต่อยอดต้องปล่อยทั้งใบ → changes (ใช้กับ modifyOps ลดล็อต) + adds (เบอร์ใหม่ที่ถูกใช้)
export function bomEditEffects(plan, edits) {
  const before = needOf(plan);
  const bom2 = applyBomEdits(plan.bom, edits, "");
  const after = needOf({ ...plan, bom: bom2, bomEdits: [...(plan.bomEdits || []), ...edits.map((e) => ({ ...e, ver: "" }))] });
  const changes = [], adds = [];
  for (const [kind, key] of [["sub", "subs"], ["part", "parts"]]) {
    for (const r2 of after[key]) {
      const r1 = before[key].find((x) => NC(x.code) === NC(r2.code));
      const q1 = r1 && !r1.cancelled ? r1.qty : 0; const q2 = r2.cancelled ? 0 : r2.qty;
      if (Math.abs(q1 - q2) < 1e-9) continue;
      if (!r1) adds.push({ kind, code: r2.code, qty: q2, d: r2.d || "", l: r2.l ?? null, inv: r2.inv || "" });
      else if (q2 === 0) changes.push({ kind, code: r2.code, type: "cancel", qty: 0 });
      else changes.push({ kind, code: r2.code, type: "qty", qty: q2 });
    }
  }
  return { changes, adds, after };
}

// ══ ดึง BOM จาก Release อื่นของโปรเจคเดียวกัน ══
//   ปล่อยแผง/ซับบางส่วนโดยยังไม่มี BOM → พอ Release อื่นมี BOM ของเบอร์นั้น ดึงมาเติมให้เองเฉพาะที่ยังว่าง (ไม่ทับของเดิม)
const hasItems = (e) => !!(e && e.items && e.items.some((it) => (it[4] || "") !== "ยกเลิก"));
export function bomGaps(plan) {
  const need = needOf(plan);
  const panels = [...new Set((plan.units || []).filter((u) => !(plan.cancelAddr || {})[addrKey(u.addr)]).map((u) => String(u.unit || "").trim()).filter(Boolean))]
    .filter((u) => !hasItems(plan.bom.panels[findKey(plan.bom.panels, u)]));
  // ★ 2026-12-08 ผู้ใช้ "นับซับที่ยังไม่มี BOM ให้ถูก": ซับที่ในแบบมีแต่อุปกรณ์ (สกรู / พุก — ไม่มีพาร์ทที่มี QR) เดิมนับเป็น "ยังไม่มี BOM"
  //   หน้า Release ขึ้น ซับ 3 เบอร์ แต่ตอนปล่อยล็อต (lotReadiness) ขึ้น 1 เบอร์ → ใช้กติกาเดียวกับ lotReadiness (subLines: items + บรรทัดจากแบบ)
  const subs = need.subs.filter((s) => !s.cancelled && !s.added && !subLines(plan.bom.subs[findKey(plan.bom.subs, s.code)]).length).map((s) => s.code);
  return { panels, subs };
}
export function pullBomFromPlans(plan, others) {
  const src = (others || []).filter((o) => o.id !== plan.id && (!plan.projectCode || o.projectCode === plan.projectCode) && o.bom);
  if (!src.length) return { plan, filled: [] };
  const clean = (e, ro) => ({ ...e, items: (e.items || []).filter((it) => (it[4] || "") !== "ยกเลิก").map((it) => [it[0], it[1], it[2], it[3] ?? ""]), _from: ro });
  const find = (kind, code) => { for (const o of src) { const col = kind === "panel" ? o.bom.panels : o.bom.subs; const e = col[findKey(col, code)]; if (hasItems(e)) return clean(e, o.ro); } return null; };
  const bom = { ...plan.bom, panels: { ...plan.bom.panels }, subs: { ...plan.bom.subs }, parts: { ...plan.bom.parts } };
  const filled = []; const queue = [];
  const gaps = bomGaps(plan);
  for (const c of gaps.panels) queue.push(["panel", c]);
  for (const c of gaps.subs) queue.push(["sub", c]);
  const seen = new Set();
  while (queue.length) {
    const [kind, code] = queue.shift(); const key = kind + NC(code); if (seen.has(key)) continue; seen.add(key);
    const e = find(kind, code); if (!e) continue;
    const from = e._from; delete e._from;
    (kind === "panel" ? bom.panels : bom.subs)[findKey(kind === "panel" ? bom.panels : bom.subs, code) || code] = e;
    filled.push({ code, kind, from });
    for (const it of e.items) {
      if (it[0] === "sub") { if (!hasItems(bom.subs[findKey(bom.subs, it[1])])) queue.push(["sub", it[1]]); }
      else if (!findKey(bom.parts, it[1])) for (const o of src) { const pk = findKey(o.bom.parts, it[1]); if (pk) { bom.parts[it[1]] = o.bom.parts[pk]; break; } }
    }
  }
  return { plan: filled.length ? { ...plan, bom, bomFrom: { ...(plan.bomFrom || {}), ...Object.fromEntries(filled.map((f) => [f.code, f.from])) } } : plan, filled };
}
export const modVer = (n) => "M-" + String(n).padStart(3, "0");
// ★ 2026-11-12 M ที่ย้อน (Ctrl+Z) แล้ว ไม่ใช้เลขซ้ำ — นับ modUndone ด้วย (เดิมย้อน M ที่ไม่แตะล็อตแล้ว M ถัดไปได้เลขเดิม ประวัติ "ย้อนแล้ว" ชนเลข)
export function nextModNo(plan, dbNext = 0) { return Math.max(dbNext || 0, ...[...(plan.mods || []), ...(plan.modUndone || [])].map((m) => (Number(m.no) || 0) + 1), 1); }
// ล็อตนี้ถูก Modify อะไรบ้าง (จากประวัติในแผน) → Map code → { orig, cur, ver, cancel }
export function lotModMap(plan, lotNo) {
  const m = new Map();
  for (const mod of plan.mods || []) for (const it of mod.items) for (const l of it.lots || []) {
    if (l.lot !== lotNo) continue;
    const e = m.get(NC(it.code)) || { orig: l.before, cur: l.after, ver: mod.ver, cancel: false };
    e.cur = l.after; e.ver = mod.ver; if (l.cancel) e.cancel = true; m.set(NC(it.code), e);
  }
  return m;
}
// เก็บเฉพาะ BOM ที่ใบนี้ใช้ (แผนเล็กลง)
export function trimBom(bom, need) {
  const keep = (obj, codes) => { const o = {}; for (const c of codes) { const k = findKey(obj, c); if (k) o[k] = obj[k]; } return o; };
  const subs = keep(bom.subs, need.subs.map((s) => s.code));
  // + พาร์ทที่อยู่แค่ใน "full" ของซับ (สกรู/ยางจาก PDF ที่ไม่อยู่ใน BOM ระบบ) → เก็บรายละเอียด/หน่วยไว้ให้ใบปล่อย
  const fullCodes = Object.values(subs).flatMap((x) => (x.full || []).filter((i) => i[0] !== "sub").map((i) => i[1]));
  return {
    panels: keep(bom.panels, need.panels.map((p) => p.code)),
    subs,
    parts: keep(bom.parts, [...need.parts, ...need.glass, ...need.hw, ...need.other].map((p) => p.code).concat(fullCodes)),
  };
}
// ลูกของซับ "ครบทุกบรรทัด" สำหรับแสดง/ใบเบิก (2026-10-26):
//   items = BOM ในระบบ (มีแต่ซับ/พาร์ทที่มี QR · มีผล Modify) · full = ทุกบรรทัดจาก PDF ซับ (รวมสกรู/ยาง/กระจก ที่ไม่มี QR)
//   เรียงตาม PDF (full) · เบอร์ที่อยู่ใน items ใช้จำนวน/สถานะจาก items · บรรทัดที่มีแต่ใน full ต่อท้ายตามลำดับ · ยกเลิก = ไม่เอา
export function subLines(sub) {
  if (!sub) return [];
  const its = sub.items || []; const byCode = new Map(its.map((i) => [NC(i[1]), i]));
  const out = []; const used = new Set();
  for (const f of sub.full || []) {
    const k = NC(f[1]); if (!k || used.has(k) || (f[4] || "") === "ยกเลิก") continue; used.add(k);
    const it = byCode.get(k); if (!it) out.push(f); else if ((it[4] || "") !== "ยกเลิก") out.push(it);
  }
  for (const it of its) { const k = NC(it[1]); if (!k || used.has(k) || (it[4] || "") === "ยกเลิก") continue; used.add(k); out.push(it); }
  return out;
}
// หน่วยของพาร์ทลูก: ซับ = SET · สกรู/ยางวัดเป็นมม. = mm. · อื่น = หน่วยใน BOM / pcs.
export function lineUom(t, d, q) {
  if (t === "sub") return "SET";
  if (d && d.mm) return "mm.";
  if ((d && d.k === "hw") || t === "hw") return (d && d.u) || (Number.isInteger(Number(q)) ? "pcs." : "mm.");
  return "pcs.";
}
// ★ 2026-10-26 อัปเดต BOM ของ Release จากคลังโปรเจค (ปุ่ม "อัปเดต BOM จากคลัง") — เติมอย่างเดียว ไม่แตะจำนวน/Modify:
//   • ซับ: ตั้ง full (ทุกบรรทัดจาก PDF) ตามคลัง · ซับที่ยังไม่มีลูก (items ว่าง) → ใช้ลูกจากคลัง · ซับลูกที่ยังไม่มีในแผน → เพิ่มจากคลัง
//   • พาร์ท: เบอร์ที่ถูกอ้างแต่ยังไม่มี record → เพิ่มจากคลัง · record ที่ไม่มีรายละเอียด/หน่วย → เติม
//   คืน { plan, changes:{ full:[ซับ], filled:[ซับ], addedSubs:[ซับ], parts:[พาร์ท] }, n }
// ★ 2026-12-03 ผู้ใช้: "อัปเดต BOM จากคลัง แล้วเบอร์ที่เปลี่ยน (บันทึกตรง) ควรเป็นแบบที่แก้แล้ว"
//   sub.fullRen = { [เบอร์เดิมตามแบบ (NC)]: เบอร์ใหม่ } — จดตอนเปลี่ยนเบอร์ในตาราง BOM · ใช้กับ full ที่มาจากคลังทุกครั้ง
export function fullRenSet(ren, from, to) {
  const out = {}; const f = NC(from);
  for (const [k, v] of Object.entries(ren || {})) out[k] = NC(v) === f ? to : v;   // ต่อทอด: A→B แล้ว B→C = A→C
  if (!Object.values(ren || {}).some((v) => NC(v) === f)) out[f] = to;
  for (const [k, v] of Object.entries(out)) if (NC(v) === k) delete out[k];          // เปลี่ยนกลับเป็นเบอร์เดิม = ไม่ต้องจด
  return out;
}
export function applyFullRen(full, ren) {
  if (!Array.isArray(full) || !ren || !Object.keys(ren).length) return full;
  return full.map((f) => { const to = ren[NC(f[1])]; return to ? [f[0], to, ...f.slice(2)] : f; });
}
export function refreshBomFromLib(plan, lib) {
  const bom = plan.bom || { panels: {}, subs: {}, parts: {} };
  const L = lib || { subs: {}, parts: {} };
  const subs = { ...bom.subs }, parts = { ...bom.parts };
  const ch = { full: [], filled: [], addedSubs: [], parts: [] };
  const same = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
  // ซับที่ถูกอ้างจากแผง/ซับในแผน (ไล่ลงทุกชั้น) — เพิ่มที่ขาดจากคลัง
  const queue = [...Object.values(bom.panels || {}).flatMap((p) => (p.items || []).filter((i) => i[0] === "sub").map((i) => i[1])), ...Object.keys(subs)];
  const seen = new Set();
  while (queue.length) {
    const c = queue.shift(); const k0 = NC(c); if (seen.has(k0)) continue; seen.add(k0);
    let sk = findKey(subs, c); const lk = findKey(L.subs || {}, c); const ls = lk ? L.subs[lk] : null;
    if (!sk) { if (!ls) continue; subs[lk] = { ...ls, items: (ls.items || []).map((i) => [...i]), full: ls.full ? ls.full.map((i) => [...i]) : undefined }; sk = lk; ch.addedSubs.push(lk); }
    else if (ls) {
      const cur = subs[sk]; let nx = cur;
      const lf = ls.full && ls.full.length ? applyFullRen(ls.full, cur.fullRen) : null;   // เบอร์ที่เปลี่ยนในใบนี้แล้ว คงเป็นเบอร์ใหม่
      if (lf && !same(cur.full, lf)) { nx = { ...nx, full: lf.map((i) => [...i]) }; ch.full.push(sk); }
      if (!(cur.items || []).length && (ls.items || []).length) { nx = { ...nx, items: ls.items.map((i) => [...i]) }; ch.filled.push(sk); }
      if (!nx.d && ls.d) nx = { ...nx, d: ls.d };
      if (nx !== cur) subs[sk] = nx;
    }
    for (const i of [...(subs[sk].items || []), ...(subs[sk].full || [])]) if (i[0] === "sub") queue.push(i[1]);
  }
  // พาร์ทที่ถูกอ้าง
  const refs = new Set();
  for (const p of Object.values(bom.panels || {})) for (const i of p.items || []) if (i[0] !== "sub") refs.add(i[1]);
  for (const x of Object.values(subs)) for (const i of [...(x.items || []), ...(x.full || [])]) if (i[0] !== "sub") refs.add(i[1]);
  for (const c of Object.keys(parts)) refs.add(c);
  for (const c of refs) {
    const pk = findKey(parts, c); const lk = findKey(L.parts || {}, c); if (!lk) continue; const lp = L.parts[lk];
    if (!pk) { parts[lk] = { ...lp }; ch.parts.push(lk); continue; }
    const cur = parts[pk]; const nx = { ...cur }; let mod = false;
    if (!cur.d && lp.d) { nx.d = lp.d; mod = true; }
    if (lp.k === "hw" && cur.k !== "hw") { nx.k = "hw"; mod = true; }
    if (lp.u && !cur.u) { nx.u = lp.u; mod = true; }
    if (lp.mm && !cur.mm) { nx.mm = lp.mm; mod = true; }
    // ★ 2026-11-11 ช่องที่ใบนี้ไม่มีแต่คลังมี (INV / ความยาว / สูง / Finish / วัสดุแผ่น) → เติม (ไม่ทับค่าที่มีอยู่)
    for (const k of ["m", "l", "h", "f", "bm", "bw", "bh", "binv"]) { const v = lp[k]; if (v != null && v !== "" && (cur[k] == null || cur[k] === "")) { nx[k] = v; mod = true; } }
    if (mod) { parts[pk] = nx; ch.parts.push(pk); }
  }
  const n = ch.full.length + ch.filled.length + ch.addedSubs.length + ch.parts.length;
  return { plan: n ? { ...plan, bom: { ...bom, subs, parts }, bomRefreshedAt: new Date().toISOString() } : plan, changes: ch, n };
}
// ★ 2026-11-19 ผู้ใช้: "QR code กระจก ต้องมี เบอร์กระจก เบอร์แผง และชื่อและรหัสโปรเจค" · เลือก 1 QR ต่อแผ่น · เบอร์แผง = แบบแผง + ที่อยู่
//   ปล่อยแผง (ที่อยู่) ในล็อตไหน → ล็อตนั้นออก QR ให้กระจกทุกแผ่นของแผงนั้นด้วย: 1 แถวปล่อยต่อ (เบอร์กระจก · ที่อยู่แผง) จำนวน = กระจกเบอร์นั้นต่อ 1 แผง
//   หมายเหตุของแถว "ใบ: GLASS · กระจกของแผง: UA1001 @ 25-E-301" = ป้ายรู้ว่าเป็นกระจกของแผงไหน (ฐานข้อมูลไม่ต้องมีช่องใหม่)
//   แถวกระจกไม่นับเป็นพาร์ทของล็อต (releasedOf แยกไว้ที่ lot.glassQr) · ใบเบิก GLASS คิดจากแผงที่ปล่อยเหมือนเดิม
// ★ 2026-11-19 ผู้ใช้: "ผูกทีละใบ" — QR แผงใบที่ n ของแถวปล่อย = ที่อยู่ลำดับที่ n ในหมายเหตุ "ที่อยู่: a, b, c" ของแถวนั้น
//   (แถวแผง 1 แถว = แบบแผงเดียว หลายที่อยู่ · QR ออกเรียง 1..N ตามจำนวน) · ใช้ได้กับแผงที่ปล่อยไปแล้วด้วย ไม่ต้องแก้ฐานข้อมูล
//   ลำดับเกินจำนวนที่อยู่ / ไม่มีที่อยู่ในหมายเหตุ = "" (ไม่เดา)
export function unitAddrOf(note, unitNo) {
  const n = Math.floor(Number(unitNo) || 0); if (n < 1) return "";
  return addrsFromNote(note)[n - 1] || "";
}
export const GLASS_TAG = "กระจกของแผง:";
export function glassOfNote(note) {
  const s = String(note || ""); const i = s.indexOf(GLASS_TAG); if (i < 0) return null;
  const t = s.slice(i + GLASS_TAG.length).split("·")[0].trim(); const j = t.lastIndexOf("@");
  return j < 0 ? { unit: t, addr: "" } : { unit: t.slice(0, j).trim(), addr: t.slice(j + 1).trim() };
}
//   rows = แถวของล็อต (lotRows) · คืนแถวกระจกของแผงที่อยู่ใน rows (ไม่มีแผง / แผงไม่มีกระจก = [])
export function glassQrRows(plan, need, rows) {
  const bom = plan.bom || {}; const out = [];
  const gmap = new Map(); for (const g of need.glass || []) for (const k of [g.code, g.from, ...(g.froms || [])].filter(Boolean)) gmap.set(NC(k), g.code);
  if (!gmap.size) return out;
  const perPanel = (unit) => {
    const acc = new Map(); const pk = findKey(bom.panels, unit); if (!pk) return acc;
    const walk = (items, mult, seen) => { for (const it of items || []) {
      if ((it[4] || "") === "ยกเลิก") continue; const n = mult * (Number(it[2]) || 0); if (!(n > 0)) continue;
      if (it[0] === "sub") { const sk = findKey(bom.subs, it[1]); if (sk && !seen.has(sk)) walk(explodeLines(bom.subs[sk]), n, new Set([...seen, sk])); continue; }
      const g = gmap.get(NC(it[1])); if (g) acc.set(g, (acc.get(g) || 0) + n);
    } };
    walk(bom.panels[pk].items, 1, new Set()); return acc;
  };
  for (const r of rows || []) {
    if (r.kind !== "panel") continue;
    const addrs = r.addrs && r.addrs.length ? r.addrs : addrsFromNote(r.remark); if (!addrs.length) continue;
    const g = perPanel(r.code); if (!g.size) continue;
    for (const a of addrs) for (const [code, q] of [...g.entries()].sort((x, y) => ncmp(x[0], y[0])))
      out.push({ kind: "glass", code, qty: Math.max(1, Math.round(q)), length_mm: null, material: null, remark: `ใบ: GLASS · ${GLASS_TAG} ${r.code} @ ${a}`, sheet: ["GLASS"], glassOf: { unit: r.code, addr: a } });
  }
  return out;
}
// แถวที่จะส่งให้ create_release_batch ของ 1 ล็อต
//   sel = { addrs:Set, subs:Map(code→qty), parts:Map(code→qty) } · หมายเหตุ "ใบ: …" = ใบงานที่ส่งไป (ดูย้อนหลังได้)
// ══ หาแบบที่ขาดจากโฟลเดอร์โปรเจค (แชร์ไดร์ฟ Z:\Design\Project\<รหัส ชื่อ>) ══
// ★ 2026-11-30 ผู้ใช้: "ตัวช่วยหาแบบที่ขาด pdf ที่ใช้จริงอยู่ในแชร์ไดร์ฟ แยกเป็นโปรเจค" · เลือกโฟลเดอร์เองตอนสร้าง Release ใหม่
//   ไฟล์เบอร์เดียวกันมีหลายที่ (For Design… / Assembly Drawing\7. For Plangrid / 0. OLD …) → ข้ามโฟลเดอร์ OLD · อ่านเบอร์ + Rev ในไฟล์
//   เอา Rev สูงสุด → Rev เท่ากัน = ไฟล์ที่แก้ล่าสุด · ค่าในไฟล์ (ยาว / INV / แผ่นคลี่ / BOM) ไม่ตรงกัน = ให้ผู้ใช้เลือกเอง
// โฟลเดอร์ / ไฟล์ที่ชื่อมีคำว่า OLD เป็นคำ ("0. OLD", "01_Old", "SAHZ03-002_OLD.1-Fab.pdf") = รุ่นเก่า ไม่ใช้
export const isOldDwgPath = (p) => String(p || "").split(/[\/]/).some((seg) => /(^|[^a-z])old([^a-z]|$)/i.test(seg));
// ชื่อไฟล์ → เบอร์ (ไว้หาไฟล์ที่น่าจะใช่ก่อนเปิดอ่าน): "SAHZ03-075_A-Fab.pdf" → SAHZ03-075 (tag A = รุ่นของแบบ) · "AN01-5001--Fab.pdf" → AN01-5001 · "AP2-464_A.pdf" → AP2-464
export function dwgFileBase(name) {
  let n = String(name || "").replace(/\.(pdf|csv)$/i, "").trim();
  n = n.replace(/[-_\s]*fab$/i, "").replace(/[-_\s]+$/, "");
  // ★ 2026-12-01 replay โปรเจคจริง: ชื่อไฟล์ลงท้าย " Rev.A" / "_Rev.A" / " REV.D" / " Rev A" (A10040 · A10041) → Rev = tag
  const r = /^(.*?)[-_\s]+REV\.?\s*([A-Z]{1,2}|\d{1,2})$/i.exec(n);
  if (r && r[1]) return { base: NC(r[1].replace(/[-_\s]+$/, "")), tag: r[2].toUpperCase() };
  const m = /^(.*?)_([A-Z]{1,2}|\d{1,2})$/i.exec(n);
  return { base: NC(m ? m[1] : n), tag: m ? m[2].toUpperCase() : "" };
}
// ลำดับ Rev: ว่าง / "-" = 0 · A=1 … Z=26 · AA=27 … · ตัวเลข = ตามค่า
export const revOrder = (r) => { const x = String(r ?? "").trim().toUpperCase(); if (!x || x === "-" || x === "—") return 0; if (/^\d+$/.test(x)) return Number(x); if (!/^[A-Z]{1,3}$/.test(x)) return 0; let v = 0; for (const ch of x) v = v * 26 + (ch.charCodeAt(0) - 64); return v; };
const cleanRevTxt = (r) => { const x = String(r ?? "").trim().toUpperCase(); return x && x !== "-" && x !== "—" ? x : "—"; };
// ไฟล์นี้น่าจะเป็นแบบของเบอร์ want ไหม (จากชื่อไฟล์) · want ไม่มีตัวอักษรท้าย = เทียบฐาน
// ★ เบอร์ที่เขียนติดกัน "AP2-416A" (ใน BOM ของซับ) = "AP2-416 A" ในแบบ → ลองฐานที่ตัดตัวอักษรท้ายด้วย (ไฟล์ชื่อ AP2-416.pdf)
const glued = (w) => { const m = /^(.*\d)([A-Z])$/.exec(NC(w).replace(/\*$/, "")); return m ? m[1] : null; };
// ★ 2026-12-01 replay โปรเจคจริง: เบอร์ชิ้น "HZ20-502-01" (ท้าย -01 · -02 …) อยู่ในแบบชื่อ HZ20-502.pdf (ในแบบเขียน PART NO. HZ20-502-01) → ลองฐานที่ตัด -0N ด้วย
const pieceBase = (w) => { const m = /^(.*\d[A-Z]{0,3})-\d{2}$/.exec(NC(w).replace(/\*$/, "")); return m ? m[1] : null; };
export const dwgNameMatches = (fileName, want) => { const b = dwgFileBase(fileName).base; return !!b && (b === NC(want).replace(/\*$/, "") || b === baseOf(want) || b === glued(want) || b === pieceBase(want)); };
// เบอร์ในแบบตรงกับเบอร์ที่ต้องการไหม: ตรงตัว · หรือ want ไม่มีตัวอักษรท้าย แล้วในแบบเป็น "<want> A"
export const dwgCodeMatches = (code, want) => { const c = NC(code).replace(/\*$/, ""), w = NC(want).replace(/\*$/, ""); return !!c && (c === w || c.replace(/\s+/g, "") === w.replace(/\s+/g, "") || (!REV_RE.test(w) && baseOf(c) === w)); };
// ลายเซ็นค่าที่ไหลเข้าแอป — ไฟล์ Rev เดียวกันแต่ลายเซ็นต่างกัน = ค่าในแบบไม่ตรงกัน (ให้ผู้ใช้เลือก)
export function dwgSig(d) {
  const t = (d && d.title) || {};
  return JSON.stringify([NC(d && d.code), t.LENGTH ?? null, t.HEIGHT ?? null, t["INV.CODE"] ?? null, t.DEVELOP ?? null,
    (d && d.bom || []).map((r) => [NC(r.code), r.qty ?? null, r.len ?? null]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))]);
}
// เลือกไฟล์ของเบอร์ want จากไฟล์ที่อ่านแล้ว: cands = [{ path, mtime, code, rev, tag, sig }]
//   คืน { best, ok (ไฟล์ที่เบอร์ตรง เรียงแล้ว), wrong (ชื่อไฟล์คล้ายแต่ในแบบเป็นเบอร์อื่น), conflict (Rev สูงสุดมีหลายไฟล์ค่าไม่ตรงกัน), top (ไฟล์ Rev สูงสุดทั้งหมด) }
export function pickDwg(want, cands) {
  let ok = (cands || []).filter((c) => dwgCodeMatches(c.code, want));
  const isCsv = (c) => /\.csv$/i.test(String(c.path || ""));
  if (ok.some((c) => !isCsv(c))) ok = ok.filter((c) => !isCsv(c));   // ★ 2026-12-01 มีแบบ PDF แล้ว = ไม่ใช้ BOM จาก CSV (CSV ไม่มีหัวกระดาษ)
  const wrong = (cands || []).filter((c) => !ok.includes(c) && !(isCsv(c) && dwgCodeMatches(c.code, want)));
  ok.sort((a, b) => revOrder(b.rev) - revOrder(a.rev) || revOrder(b.tag) - revOrder(a.tag) || (Number(b.mtime) || 0) - (Number(a.mtime) || 0) || (a.path < b.path ? -1 : 1));
  const best = ok[0] || null;
  const top = best ? ok.filter((c) => revOrder(c.rev) === revOrder(best.rev)) : [];
  const conflict = new Set(top.map((c) => c.sig)).size > 1;
  return { best, ok, wrong, conflict, top };
}
// เบอร์ลูกในแบบซับที่ยังไม่มีในคลัง (ไว้หาต่อเป็นรอบถัดไป) — เฉพาะเบอร์รูปแบบพาร์ท/ซับ (มี "-ตัวเลข") ไม่เอาสกรู / ยาง (HS104 · 401EF)
// ★ เทียบเบอร์กับรายการไฟล์แบบในคลัง: ไม่สนช่องว่าง / ดาว (Site Item) — "AP2-416A" = "AP2-416 A" · "CA06-001 A*" = "CA06-001 A"
export const dwgKey = (c) => NC(c).replace(/\*$/, "").replace(/\s+/g, "");
export const dwgChildCodes = (d) => [...new Set((d && d.bom || []).map((r) => String(r.code || "").trim()).filter((c) => /^[A-Z]{1,6}\d*[A-Z]?\d*-\d/i.test(c)))];
// ══ ไฟล์แบบตาม Rev / ตามเวลา ══
// ★ 2026-11-30 ผู้ใช้: "แก้เลย" (อัพแบบ Rev ใหม่ทับไฟล์ Rev เก่า → ใบ / ล็อตเก่าเปิดเจอ Rev ใหม่)
//   คลังเก็บไฟล์แยกตาม Rev + ประวัติ (pdfHist) · แต่ละรายการมี at (เวลาเก็บ) และ ro (ใบที่ Modify แล้วเก็บไฟล์นี้)
//   เปิดแบบจากล็อต = ไฟล์ล่าสุด ณ วันที่ปล่อยล็อต · จากหน้า Release = ณ เวลาที่สร้างใบ / Modify ล่าสุด + ไฟล์ที่ใบนี้เก็บเอง
//   entries = [{ code, path, rev, at?, ro? }] (ทั้งตัวปัจจุบันและประวัติ) · ไม่มี at (เก็บก่อนมีระบบนี้) = ถือว่าเก่าสุด
const tAt = (e) => (e && e.at ? Date.parse(e.at) || 0 : 0);
export function dwgAsOf(entries, code, asOf = null, ro = null) {
  const k = dwgKey(code);
  const list = (entries || []).filter((e) => e && e.path && dwgKey(e.code) === k);
  if (!list.length) return null;
  if (asOf == null) return list.slice().sort((a, b) => tAt(b) - tAt(a))[0];
  const lim = typeof asOf === "number" ? asOf : Date.parse(asOf);
  const ok = list.filter((e) => tAt(e) <= lim || (ro && e.ro && roKey(e.ro) === roKey(ro)));
  if (ok.length) return ok.slice().sort((a, b) => tAt(b) - tAt(a))[0];
  return list.slice().sort((a, b) => tAt(a) - tAt(b))[0];   // ทุกไฟล์ใหม่กว่าเวลานั้น (เพิ่งเก็บทีหลัง) → ตัวเก่าสุดที่มี
}
// เวลาที่ใบ Release "ใช้แบบชุดนั้น": สร้างใบ / Modify ครั้งล่าสุด
export function planDwgAsOf(plan) {
  const ts = [plan && plan.createdAt, ...((plan && plan.mods) || []).map((m) => m && m.at)].map((x) => (x ? Date.parse(x) : NaN)).filter(Number.isFinite);
  return ts.length ? Math.max(...ts) : null;
}
// เวลาปล่อยล็อต (releases.release_date เป็นวันที่) → สิ้นวันนั้น
// ★ 2026-12-04 ผู้ใช้: "ข้อ 2" ตรวจก่อนปล่อย — เบอร์ที่คลังมีแบบ Rev ใหม่กว่าแบบที่ใบนี้ใช้อยู่
//   ปล่อยล็อตวันนี้ → หน้าเครื่องเปิดแบบ ณ วันปล่อย = Rev ใหม่ · แต่ความยาว / วัสดุ / BOM ในใบยังเป็นของ Rev เดิม
//   entries = รายการจาก libPdfsWithFallback({ hist: true }) (ของตึกนี้ก่อน · ของตึกอื่นมี from)
//   คืน [{ code, used, latest, ro }] · Rev ที่ไม่รู้ (null — ไฟล์เก็บก่อนมีระบบ Rev) = ไม่ตัดสิน
export function dwgNewerThanPlan(plan, entries, codes) {
  const asOf = planDwgAsOf(plan);
  const all = (entries || []).filter((e) => e && e.path);
  const mine = all.filter((e) => !e.from), theirs = all.filter((e) => e.from);
  const cur = (l, k) => l.filter((e) => !e.hist && dwgKey(e.code) === k).sort((a, b) => revOrder(b.rev) - revOrder(a.rev))[0] || null;
  const out = [];
  for (const c of new Set(codes || [])) {
    const k = dwgKey(c);
    const used = dwgAsOf(mine, c, asOf, plan && plan.ro) || dwgAsOf(theirs, c, asOf, plan && plan.ro);
    const latest = cur(mine, k) || cur(theirs, k);
    if (!used || !latest || used.path === latest.path || used.rev == null || latest.rev == null) continue;
    if (revOrder(latest.rev) > revOrder(used.rev)) out.push({ code: c, used: used.rev, latest: latest.rev, ro: latest.ro || null });
  }
  return out.sort((a, b) => ncmp(a.code, b.code));
}
export const lotDwgAsOf = (releaseDate) => { const t = Date.parse(String(releaseDate || "").slice(0, 10) + "T23:59:59"); return Number.isFinite(t) ? t : null; };
// ชื่อไฟล์ในคลัง: <เบอร์>.pdf · มี Rev = <เบอร์>_rev<Rev>.pdf (Rev ใหม่ไม่ทับไฟล์ Rev เก่า)
export const libPdfName = (code, rev) => { const s = (x) => String(x || "").trim().replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120) || "x"; const r = String(rev || "").trim().toUpperCase(); return `${s(code)}${r && r !== "-" ? "_rev" + s(r) : ""}.pdf`; };
// รวมรายการไฟล์ของคลัง: ตัวใหม่แทนตัวเดิมของเบอร์เดียวกัน · ตัวเดิมที่เป็นไฟล์อื่น (Rev อื่น) ย้ายไปประวัติ (pdfHist) ไม่ทิ้ง
// ★ 2026-12-04 ผู้ใช้: "ลงแบบ แล้ว rev ไม่เปลี่ยนเป็นแบบใหม่" (A10042 M-005: แบบเป็นสแกน อ่านไม่ได้ · MAL132-5001 Rev.B เป็นของใบ P-002)
//   Rev ตามใบ Modify (กระดาษที่ออกแบบสั่ง) ของทุกใบในโปรเจค → Map(เบอร์ → { rev, ver, ro, at, other })
//   ใบล่าสุด (เวลา Modify) ชนะ · other = เบอร์อยู่ในใบ Modify แต่เป็นของใบอื่นที่ยังไม่ได้ Modify ตาม
const revKey = (v) => { const t = String(v ?? "").trim().toUpperCase(); return t && t !== "-" && t !== "—" ? t : ""; };
export const revNewer = (a, b) => revOrder(a) > revOrder(b);   // a ใหม่กว่า b ? ("" < A < B … < Z < AA · ตัวเลขเทียบเป็นตัวเลข)
export function modSheetRevs(plans) {
  const m = new Map();
  // ใบ Modify เดียวกัน: รายการของใบเจ้าของ ชนะแถว "ใบอื่น" เสมอ (ไม่ว่าบันทึกใบไหนก่อน — เช่น Modify P-002 แล้วค่อย P-004 ซึ่งมีเบอร์ของ P-002 ติดมาเป็นแถวใบอื่น)
  const wins = (n, o) => (n.ver && n.ver === o.ver && n.other !== o.other) ? !n.other : n.at >= o.at;
  const put = (code, rev, ver, ro, at, other) => { const k = NC(code), r = revKey(rev); if (!k || !r) return; const o = m.get(k); const n = { rev: r, ver, ro, at, other }; if (!o || wins(n, o)) m.set(k, n); };
  for (const p of plans || []) for (const md of (p && p.status !== "cancelled" && p.mods) || []) {   // ★ 2026-12-10 ใบที่ลบแล้วไม่นับ (A10042: M-008 ของ P-005 ที่ลบไป ทำ MAL531 ขึ้น Rev B ทั้งที่ใบ M-005 = A)
    const sh = md && md.sheet; if (!sh) continue; const at = Date.parse(md.at || "") || 0; const ver = sh.mVer || md.ver || "";
    for (const it of sh.items || []) put(it.code, it.rev, ver, p.ro, at, false);
    for (const it of sh.others || []) put(it.code, it.rev, ver, it.ro || "", at - 1, true);   // ใบอื่น: แพ้ Modify ของใบนั้นที่เวลาเดียวกัน
  }
  return m;
}
// เบอร์ในใบ ("MAL132-5001 A") ↔ เบอร์ในใบ Modify (มักไม่มีตัวอักษรท้าย "MAL132-5001") — ตัวอักษรท้ายเป็นส่วนของเบอร์ จึงลองตัดออกเมื่อไม่ตรงตัว
export function sheetRevOf(map, code) { if (!map || !map.size) return null; const k = NC(code); return map.get(k) || map.get(k.replace(/\s+[A-Z]$/, "")) || null; }
// ★ 2026-12-08 ไฟล์ที่ถูกทับ (แบบพิมพ์ใหม่ REV. เดิม · ชื่อไฟล์เดียวกัน) ถูกสำเนาไว้ที่ path ใหม่ → รายการคลังเดิมชี้ไปสำเนา แล้ว mergeLibPdfs ย้ายไปประวัติ
export const libHistPath = (path, at) => { const t = String(at || new Date().toISOString()).replace(/[^0-9]/g, "").slice(0, 14) || "0"; return String(path).replace(/(\.pdf)?$/i, `@${t}.pdf`); };
export function remapLibPaths(lib, moves) {
  if (!lib || !moves || !moves.size) return lib;
  const fix = (l) => (l || []).map((d) => (d && d.path && moves.has(d.path) ? { ...d, path: moves.get(d.path) } : d));
  return { ...lib, pdfs: fix(lib.pdfs), pdfHist: fix(lib.pdfHist) };
}
export function mergeLibPdfs(old, out) {
  const same = (a, b) => NC(a.code) === NC(b.code) && a.kind === b.kind;
  // ★ 2026-12-04 รอบเดียวกันมีเบอร์ซ้ำ (เช่น ไฟล์หลายหน้าถูกส่งซ้ำ) → เก็บรายการเดียว (ตัวหลังสุด)
  { const m = new Map(); for (const n of out || []) m.set(n.kind + "|" + NC(n.code), n); out = [...m.values()]; }
  const replaced = ((old && old.pdfs) || []).filter((d) => out.some((n) => same(n, d)));
  const curPaths = new Set(out.map((n) => n.path).filter(Boolean));
  const hist = [...((old && old.pdfHist) || []), ...replaced.filter((d) => d.path && !curPaths.has(d.path))];
  const seen = new Set(); const pdfHist = [];
  for (const d of hist) { if (!d || !d.path || curPaths.has(d.path) || seen.has(d.path + "|" + NC(d.code))) continue; seen.add(d.path + "|" + NC(d.code)); pdfHist.push(d); }
  return { pdfs: [...((old && old.pdfs) || []).filter((d) => !out.some((n) => same(n, d))), ...out], pdfHist };
}
// ══ ตรวจแบบที่อัพ (ก่อนเก็บเข้าคลัง) ══
// ★ 2026-11-30 ผู้ใช้: ข้อ 3 "ลง pdf ถูกต้องแม่นยำ" — ไฮไลต์ค่าที่น่าสงสัยในแบบซับ / พาร์ทแต่ละไฟล์ ก่อนบันทึก (หน้า ซับ / พาร์ท ของโปรเจค · ตัวช่วยหาแบบ)
//   คืน [{ lvl: "bad" | "warn", msg }] · bad = อ่านเบอร์ไม่ได้ (ใช้ไม่ได้) · warn = ตรวจก่อนใช้
export function pdfDocWarnings(d, projectId = null) {
  const out = []; if (!d) return out;
  const t = d.title || {}; const num = (v) => { const n = parseFloat(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : null; };
  if (d.kind === "unknown" || !String(t["PART NO."] || t.BOM_OF || "").trim() && d.kind !== "panel") { out.push({ lvl: "bad", msg: "อ่านเบอร์ในแบบไม่ได้ (ไม่มีข้อความ PART NO. ในไฟล์ — หัวกระดาษอาจเป็นเส้นวาด) — กรอกเอง" }); return out; }
  // เบอร์ในตาราง ≠ เบอร์ในกรอบชื่อแบบ (ยกเว้นแบบที่ต่อท้าย -01 / -02 ซึ่งเป็นปกติของแบบชุดนี้ และแผ่นหลายเบอร์)
  const tb = NC(t.TB_PART || ""), pn = NC(d.code || t["PART NO."] || "");
  if (tb && pn && !d.famN && !(d.family && d.family.length > 1)) {   // famN = แผ่นหลายเบอร์ (famOf อย่างเดียว = ไฟล์หลายหน้า ยังตรวจตามปกติ)
    const okTb = (c) => { const n = NC(c).replace(/\*$/, ""); return n === tb || baseOf(n) === tb || n.replace(/\s+/g, "") === tb.replace(/\s+/g, "") || (n.startsWith(tb) && /^-0\d( [A-Z])?$/.test(n.slice(tb.length))); };
    if (!okTb(pn)) out.push({ lvl: "warn", msg: `เบอร์ในตาราง "${d.code}" ไม่ตรงกับเบอร์ในกรอบชื่อแบบ "${t.TB_PART}" — ตรวจว่าเบอร์ไหนถูก` });
  }
  if (d.kind === "part") {
    const L = num(t.LENGTH), inv = String(t["INV.CODE"] || "").trim();
    const dm = /([\d.]+)\s*x\s*([\d.]+)/i.exec(t.DEVELOP || "");
    if (L == null && !dm) out.push({ lvl: "warn", msg: t.OLD_FORM ? "แบบฟอร์มเก่า (Enclos) ไม่มีความยาวในไฟล์ — ต้องกรอกความยาวเอง" : "ไม่มีความยาวในแบบ — ต้องกรอกเอง" });
    else if (L != null && suspectLen(L)) out.push({ lvl: "warn", msg: `ความยาว ${L} น่าสงสัย (เลขจำนวนเต็มน้อย ๆ อาจเป็นจำนวนฟุตที่อ่านผิด) — เทียบกับแบบ` });
    if (!inv || inv === "-") out.push({ lvl: "warn", msg: t.OLD_FORM ? "แบบฟอร์มเก่าไม่มี INV ในไฟล์ — ต้องใส่รหัสวัตถุดิบเอง" : "ไม่มีรหัสวัตถุดิบ (INV.CODE) — ต้องใส่เอง" });
    // ★ 2026-12-01 replay A10035 เทียบไฟล์ planning บน Y: — INV ของพาร์ทอะลูมิเนียมรีดขึ้นต้นด้วยแม่พิมพ์เดียวกับเบอร์ (HZ01-030 → 23HZ01600A+B)
    //   927 เบอร์ ไม่ตรงแค่ 7 (HZ01-030 B ใช้ 23HA01… · HZ04-078 A ใช้ 23HZ01… · VE02-029 A ใช้ 23VE01…) และ planning ยืนยันว่าเป็นแบบพิมพ์ผิด
    const pdie = /^([A-Z]{2,3}\d{2})-/.exec(NC(d.code || "")), idie = /^\d{2}([A-Z]{2,3}\d{2})\d{3}/.exec(inv.toUpperCase());
    if (pdie && idie && pdie[1] !== idie[1]) out.push({ lvl: "warn", msg: `INV ${inv} เป็นแม่พิมพ์ ${idie[1]} แต่เบอร์เป็น ${pdie[1]} — ตรวจรหัสวัตถุดิบในแบบ` });
    if (dm && inv && inv !== "-") { const s = sheetSizeOf(inv, projectId); const a = +dm[1], b = +dm[2]; if (s && !((a <= s.w && b <= s.l) || (b <= s.w && a <= s.l))) out.push({ lvl: "warn", msg: `แผ่นคลี่ ${a} × ${b} ใหญ่กว่าแผ่นวัตถุดิบ ${inv} (${s.w} × ${s.l}) — ตรวจ INV / แบบ` }); }
  }
  for (const w of d.warn_read || []) out.push({ lvl: "warn", msg: "อ่านแบบ: " + w });
  return out;
}
// ไฟล์ในชุดเดียวกันที่เป็นเบอร์เดียวกัน: Rev ต่างกัน → ไฟล์ Rev ต่ำกว่าควรเอาออก · Rev เดียวกันแต่ค่าไม่ตรงกัน → ให้เลือก
//   คืน Map(file → [{ lvl, msg }])
export function pdfBatchWarnings(docs) {
  const out = new Map(); const add = (f, w) => { const l = out.get(f) || []; l.push(w); out.set(f, l); };
  const by = new Map(); for (const d of docs || []) { if (!d || !d.code || d.kind === "unknown") continue; const k = d.kind + "|" + dwgKey(d.code); (by.get(k) || by.set(k, []).get(k)).push(d); }
  for (const ds of by.values()) {
    if (ds.length < 2) continue;
    const top = Math.max(...ds.map((d) => revOrder(dwgRev(d))));
    const best = ds.filter((d) => revOrder(dwgRev(d)) === top);
    for (const d of ds) if (revOrder(dwgRev(d)) < top) add(d.file, { lvl: "warn", msg: `มีไฟล์ Rev ใหม่กว่าของ ${d.code} ในชุดนี้ (${best.map((x) => `${x.file} Rev ${dwgRev(x) || "—"}`).join(", ")}) — เอาไฟล์นี้ออก` });
    if (best.length > 1 && new Set(best.map((d) => dwgSig(d))).size > 1) for (const d of best) add(d.file, { lvl: "warn", msg: `${d.code} มี ${best.length} ไฟล์ Rev เดียวกันแต่ค่าในแบบไม่ตรงกัน (${best.map((x) => x.file).join(", ")}) — เลือกไฟล์ที่ถูก` });
  }
  return out;
}
// ══ ตรวจความพร้อมก่อนปล่อยล็อต ══
// ★ 2026-11-30 ผู้ใช้: "ข้อ 1" — ก่อนกดปล่อย บอกสิ่งที่ยังไม่พร้อม · เรื่องที่ทำให้นับของ / วัตถุดิบผิด = หยุดไว้ก่อน
//   stop = ปล่อยไม่ได้จนกว่าจะแก้ หรือผู้ใช้ติ๊ก "ตรวจแล้ว ปล่อยทั้งที่ยังไม่ครบ" · warn = ควรดู (ถามยืนยันตอนกดปล่อย)
//   ขอบเขต = ของในล็อตนี้: ที่อยู่ (แผง) ที่เลือก + ซับ/พาร์ทที่เลือก + ซับทุกชั้นที่อยู่ในแผง/ซับเหล่านั้น
//   sel = { addrs: Set, subs: Map(code→qty), parts: Map(code→qty) } (เหมือน lotRows) · pdfCodes = Set(NC เบอร์ที่มีไฟล์แบบในคลัง) — null = ไม่ตรวจเรื่องไฟล์
export function lotReadiness(plan, need, sel, { pdfCodes = null, projectId = null, dwgs = null } = {}) {
  const bom = plan.bom || {}; const out = [];
  const list = (a, n = 6) => a.slice(0, n).join(", ") + (a.length > n ? ` … (+${a.length - n})` : "");
  const selSubs = new Map([...(sel.subs || new Map())].filter(([, q]) => q > 0));
  const pq = new Map(); for (const u of plan.units || []) { const a = String(u.addr || "").trim().toUpperCase(); if (sel.addrs && sel.addrs.has(a)) pq.set(u.unit, (pq.get(u.unit) || 0) + 1); }
  const ex = explodeFrom(bom, pq, selSubs);
  // 0) ★ 2026-12-01 replay A10044 P-004: แผงที่ยังไม่มี BOM (ไม่มีแบบแผง / แบบอ่านไม่ได้) → ปล่อยได้แค่ QR แผง ไม่มีซับ / พาร์ทให้ผลิต · เดิมไม่เตือนอะไรเลย
  const noPanelBom = [...pq.keys()].filter((u) => { const pk = findKey(bom.panels || {}, u); return !pk || !subLines(bom.panels[pk]).length; }).sort(ncmp);
  if (noPanelBom.length) out.push({ lvl: "stop", key: "panelNoBom", codes: noPanelBom, msg: `แผง ${noPanelBom.length} แบบยังไม่มี BOM (ไม่มีแบบแผง / อ่านแบบไม่ได้) — ล็อตนี้จะได้แค่ QR แผง ไม่มีซับ / พาร์ทให้ผลิต: ${list(noPanelBom)} · อัพแบบแผงที่หน้า Release นี้ (เพิ่มรายการ) หรือแก้ BOM แผง` });
  // 1) ซับที่ยังไม่มี BOM → ไม่รู้ว่ามีพาร์ทอะไรข้างใน: พาร์ทลูกไม่ถูกนับ / ไม่ถูกดึงมาปล่อย / ตรวจประกอบไม่ได้
  const subCodes = [...new Set([...ex.subs.keys(), ...selSubs.keys()])];
  const noBom = subCodes.filter((c) => { const sk = findKey(bom.subs || {}, c); return !sk || !subLines(bom.subs[sk]).length; }).sort(ncmp);
  if (noBom.length) out.push({ lvl: "stop", key: "subNoBom", codes: noBom, msg: `ซับ ${noBom.length} เบอร์ยังไม่มี BOM (ไม่รู้ว่ามีพาร์ทอะไรข้างใน) — พาร์ทลูกจะไม่ถูกนับและไม่ถูกปล่อย: ${list(noBom)} · อัพแบบซับที่ "ซับ / พาร์ท ของโปรเจค" แล้วกด "อัปเดต BOM จากคลัง"` });
  // 2) พาร์ทงานตัด (ใบ MACHINING) ในล็อต: ไม่มีความยาว / ไม่มี INV → ใบปล่อยไม่มีความยาวตัด · ใบเบิกวัตถุดิบคิดเส้นไม่ได้
  const lotParts = (need.parts || []).filter((p) => !p.cancelled && (sel.parts?.get(p.code) || 0) > 0);
  const cut = lotParts.filter((p) => p.dest === "CUTTING" && !sheetStockOf(p.inv, p.bw, projectId));
  const noLen = cut.filter((p) => !(Number(p.l) > 0)).map((p) => p.code).sort(ncmp);
  const noInv = cut.filter((p) => !String(p.inv || "").trim() || String(p.inv).trim() === "-").map((p) => p.code).sort(ncmp);
  if (noLen.length) out.push({ lvl: "stop", key: "cutNoLen", codes: noLen, msg: `พาร์ทงานตัด ${noLen.length} เบอร์ไม่มีความยาว — ใบปล่อยไม่มีความยาวตัด และคิดเส้นวัตถุดิบไม่ได้: ${list(noLen)} · ใส่ความยาวที่ Total Part` });
  if (noInv.length) out.push({ lvl: "stop", key: "cutNoInv", codes: noInv, msg: `พาร์ทงานตัด ${noInv.length} เบอร์ไม่มีรหัสวัตถุดิบ (INV) — ใบเบิกวัตถุดิบของล็อตนี้จะขาด: ${list(noInv)} · กดช่อง MATERIAL ที่ Total Part เพื่อใส่ INV` });
  // 3) งานแผ่น (มี DEVELOP SIZE): ไม่รู้ขนาดแผ่น / แผ่นคลี่ใหญ่กว่าแผ่นวัตถุดิบ
  const sheetParts = lotParts.filter((p) => Number(p.bw) > 0 && Number(p.bh) > 0);
  const noSize = sheetParts.filter((p) => !(p.inv && sheetSizeOf(p.inv, projectId))).map((p) => p.code).sort(ncmp);
  const tooBig = sheetParts.filter((p) => { const s = p.inv ? sheetSizeOf(p.inv, projectId) : null; if (!s) return false; const a = Number(p.bw), b = Number(p.bh); return !((a <= s.w && b <= s.l) || (b <= s.w && a <= s.l)); }).map((p) => p.code).sort(ncmp);
  if (noSize.length) out.push({ lvl: "warn", key: "sheetNoSize", codes: noSize, msg: `งานแผ่น ${noSize.length} เบอร์ไม่รู้ขนาดแผ่นวัตถุดิบ (รหัส INV ไม่บอกขนาด / ไม่มี INV): ${list(noSize)} · กรอก กว้าง/แผ่น + ความยาว ที่หน้า บันทึก Material` });
  if (tooBig.length) out.push({ lvl: "warn", key: "sheetTooBig", codes: tooBig, msg: `งานแผ่น ${tooBig.length} เบอร์แผ่นคลี่ใหญ่กว่าแผ่นวัตถุดิบ — ตรวจรหัส INV / แบบ: ${list(tooBig)}` });
  // 4) เบอร์ที่จะได้ QR ในล็อตนี้แต่ยังไม่มีไฟล์แบบในคลัง (หน้าเครื่องเปิดดูแบบไม่ได้)
  if (pdfCodes) {
    const qr = [...lotParts.map((p) => p.code), ...[...selSubs.keys()]];
    const noPdf = [...new Set(qr)].filter((c) => !pdfCodes.has(dwgKey(c))).sort(ncmp);
    if (noPdf.length) out.push({ lvl: "warn", key: "noPdf", codes: noPdf, msg: `${noPdf.length} เบอร์ในล็อตนี้ยังไม่มีไฟล์แบบ PDF ในคลัง (หน้าเครื่องเปิดดูแบบไม่ได้): ${list(noPdf)}` });
  }
  // 5) ★ 2026-12-04 คลังมีแบบ Rev ใหม่กว่าที่ใบนี้ใช้ (อัพมากับใบอื่น / Modify ใบอื่น) → หน้าเครื่องเห็นแบบใหม่ แต่ค่าในใบเป็นของ Rev เดิม
  if (dwgs) {
    const qr = [...lotParts.map((p) => p.code), ...selSubs.keys()];
    const newer = dwgNewerThanPlan(plan, dwgs, qr);
    if (newer.length) out.push({ lvl: "warn", key: "dwgNewer", codes: newer.map((x) => x.code), msg: `${newer.length} เบอร์มีแบบ Rev ใหม่กว่าที่ใบนี้ใช้ — หน้าเครื่องจะเปิดเจอแบบใหม่ แต่ความยาว / วัสดุในใบยังเป็นของ Rev เดิม: ${list(newer.map((x) => `${x.code} (ใบใช้ Rev ${cleanRevTxt(x.used)} · คลังมี Rev ${cleanRevTxt(x.latest)}${x.ro ? ` จาก ${x.ro}` : ""})`), 4)} · Modify ใบนี้ตามแบบใหม่ก่อน หรือปล่อยถ้าตรวจแล้วค่าไม่เปลี่ยน` });
  }
  return out;
}
export function lotRows(plan, need, sel, note = "") {
  const rows = [];
  const subLabel = (k) => (SHEETS.find((s) => s.k === k) || {}).label || k;
  for (const p of need.parts) { const q = sel.parts.get(p.code); if (q > 0) rows.push({ kind: "part", code: p.code, qty: Math.round(q), length_mm: p.l ?? null, material: p.inv || null, remark: `ใบ: ${p.dest}`, sheet: [p.dest] }); }
  for (const s of need.subs) { const q = sel.subs.get(s.code); if (q > 0) rows.push({ kind: "subassembly", code: s.code, qty: Math.round(q), length_mm: s.l ?? null, material: null, remark: `ใบ: ${s.procs.map(subLabel).join(", ")}`, sheet: s.procs }); }
  const byUnit = new Map();
  for (const u of plan.units) { const a = String(u.addr || "").trim().toUpperCase(); if (sel.addrs.has(a)) (byUnit.get(u.unit) || byUnit.set(u.unit, []).get(u.unit)).push(a); }
  for (const [unit, addrs] of byUnit) rows.push({ kind: "panel", code: unit, qty: addrs.length, length_mm: null, material: null, remark: [note, addrNote(addrs)].filter(Boolean).join(" · "), sheet: ["panel"], addrs });
  return rows;
}

// ── M ของล็อต (ย้ายมาจาก lotSheetExport.js 2026-12-10) ─────────────────────────
export function lotModsAfter(plan, lot) {
  const ms = plan.mods || []; if (!ms.length) return [];
  const ts = (lot.rows || []).map((r) => Date.parse(r.at || "") || 0).filter(Boolean);
  const relAt = ts.length ? Math.min(...ts) :   // ★ ปล่อยครั้งแรกของล็อต (ของที่ M เพิ่มเข้าล็อตเดิมทีหลัง ไม่ทำให้ M หายจากหัวใบ)
    (Date.parse(`${String(lot.date || "").slice(0, 10)}T23:59:59`) || 0);
  return ms.filter((m) => (Date.parse(m.at || "") || Date.parse(`${String(m.date || "").slice(0, 10)}T12:00:00`) || 0) > relAt);
}
// แก้ BOM ลูก: นับเมื่อแผง / ซับเจ้าของอยู่ในล็อตนี้ (หรือเป็นแผง marking ที่อุปกรณ์ออกเบิกแยก) — ไม่ใช่แค่รหัสอุปกรณ์ตรงกัน
export const touchesM = (m, set, own) => (m.items || []).some((it) => !it.derived && set.has(NC(it.code)))
  || (m.bomEdits || []).some((e) => own.has(NC(e.owner)) && (set.has(NC(e.code)) || set.has(NC(e.newCode)) || set.has(NC(e.owner))));
// ★ 2026-12-10 ผู้ใช้: การ์ดล็อต "เพิ่ม M-008 ข้างๆ ด้วย" → M ล่าสุดที่แก้ของในล็อตนี้ (กติกาเดียวกับหัวใบ P-005 (M-008))
// ★ 2026-12-11 ผู้ใช้: "แยกสี M ได้ไหม จะได้ดูง่าย" → คลาสสีตามเลข M (M-001 = mt1 … วนทุก 8) · ใช้คู่กับ .m-tag
export const mToneClass = (ver) => { const n = Number((/(\d+)\s*$/.exec(String(ver || "")) || [])[1]); return n > 0 ? `m-tag mt${((n - 1) % 8) + 1}` : "m-tag"; };
export function lotLastMod(plan, lot) {
  const after = lotModsAfter(plan, lot); if (!after.length) return "";
  const lotSet = new Set((lot.rows || []).map((r) => NC(r.code)));
  const own = new Set([...lotSet, ...[...markingCodesOf(plan)].map(NC)]);
  const mine = after.filter((m) => touchesM(m, lotSet, own));
  return mine.length ? mine[mine.length - 1].ver : "";
}

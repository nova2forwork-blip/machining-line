// ══════════════════════════════════════════════════════════════════════════
// ตารางแพ็กกิ้ง — อ่าน "ใบแพ็ก" (ฟอร์ม BOX NO. / BUNK NO.) จาก Excel และ PDF → กล่อง / บั้ง + รายการของข้างใน
//   ★ 2026-11-23 ผู้ใช้: "ให้ลงข้อมูลคล้าย ๆ ปล่อยงาน แต่เป็น packing ให้ลงไฟล์ pdf หรือ excel แล้วจะได้ตารางแพ็กกิ้งมา
//      ให้แก้ตารางได้ แล้วเลือกว่าจะแก้เป็น modify หรือแก้ธรรมดาได้"
//   ฟอร์มที่ใช้อยู่ (ทุกชนิดหน้าตาเดียวกัน):
//     BOX NO. / BUNK NO.  │ เลขกล่อง        LOCATION / ELEVATION │ …     LEVEL │ …     PROJECT NO. │ (ชื่องาน เช่น ANCHOR) │ ชื่อโปรเจค
//     No. │ Part Name / Unit No. / LV Name │ Description │ Length / Width / Height (mm) │ … │ Quantity / Qty. / TOTAL │ Unit / UoM │ Weight
//     … รายการ …  แล้วจบด้วยแถว TOTAL
//   1 ชีต / 1 หน้า มีได้หลายกล่องต่อกัน · ไฟล์ PDF คือฟอร์มเดียวกันที่พิมพ์ออกมา (อ่านตามตำแหน่งคอลัมน์ — ให้ตรวจตารางอีกครั้ง)
//   กล่อง: { box_no, kind: "panel" | "loose", title, location, level, ship, items: [{ item, desc, pos, addr, len, w, h, unit, qty, wt }] }
//   ฟังก์ชันในไฟล์นี้ไม่แตะ DOM / ฐานข้อมูล → ทดสอบจาก tests/ ได้
// ══════════════════════════════════════════════════════════════════════════
const up = (s) => String(s == null ? "" : s).trim().toUpperCase();
const txt = (s) => String(s == null ? "" : s).trim().replace(/\s+/g, " ");
export const boxKey = (s) => up(s).replace(/\s+/g, "");
// ★ 2026-12-01 แผนส่งของ / แบบลงตู้จริง (A10035) เขียนเลขบั้งต่างจากใบแพ็กเล็กน้อย — เดิมไม่ตรง = สร้างกล่องเปล่าเพิ่ม
//   BB-LOB-L02-C01 ↔ BB-L02-LOB-C01 · BP-06-W04 ↔ BP-L06-W04 · BP-08-W010 ↔ BP-L08-W10 · "BP-CPG-002ใส่ลังเดียวกัน" ↔ BP-CPG-002
//   ชื่อเทียบ: ตัดข้อความไทยท้าย · ช่องที่ 2 เป็นเลขชั้น (06 / L6 / L06 = L6) · เลขนำหน้าศูนย์ (W010 = W10) · LOB ไว้หลังเลขชั้น
//   ใช้เฉพาะตอนไม่ตรงตัว และชื่อเทียบตรงกับกล่องเดียวเท่านั้น
export const cleanBoxNo = (s) => up(s).replace(/\s+/g, "").replace(/[^\x21-\x7E].*$/, "");
export function boxAlias(s) {
  const seg = cleanBoxNo(s).split("-").filter(Boolean)
    .map((g, i) => { const m = /^L?0*(\d{1,3})$/.exec(g); return i === 1 && m ? "L" + Number(m[1]) : g.replace(/(\D|^)0+(\d)/g, "$1$2"); });
  // ★ 2026-12-07 แผนส่งของจริงเขียน "BB-L15-C-10A" (ขีดเกิน) ↔ BB-L15-C10A → ตัวอักษรเดี่ยวตามด้วยช่องตัวเลข = ช่องเดียวกัน
  for (let i = seg.length - 2; i >= 1; i--) if (/^[A-Z]$/.test(seg[i]) && /^\d/.test(seg[i + 1])) seg.splice(i, 2, seg[i] + seg[i + 1]);
  const li = seg.indexOf("LOB"); const lv = seg.findIndex((g) => /^L\d+$/.test(g));
  if (li >= 0 && lv > li) { const [x] = seg.splice(lv, 1); seg.splice(li, 0, x); }
  return seg.join("-");
}
const numOf = (v) => { if (v == null || v === "") return null; const n = Number(String(v).replace(/,/g, "").trim()); return isFinite(n) ? Math.round(n * 1000) / 1000 : null; };
const ITEM_FIELDS = ["item", "desc", "pos", "addr", "len", "w", "h", "unit", "qty", "wt"];
export const blankItem = () => ({ item: "", desc: "", pos: "", addr: "", len: null, w: null, h: null, unit: "", qty: 1, wt: null });

// หัวคอลัมน์ → ช่องข้อมูล (เรียงตามความเจาะจง: "Unit No." ต้องมาก่อน "Unit")
// เทส: test_63_src_sync (ข้อ 5)
function fieldOf(h) {
  const t = up(h).replace(/\s+/g, " ").replace(/[.:]+$/, "");
  if (!t) return null;
  if (/^NO$/.test(t)) return "no";
  if (/^(PART NO|UNIT NO|ITEM|ITEM NO|([A-Z]+ )?NAME)$/.test(t)) return "item";   // Part Name / LV Name / Mesh Name …
  if (/^DESCRIPTION$/.test(t)) return "desc";
  if (/^(BUNK )?POSITION$/.test(t)) return "pos";
  if (/^ADDRESS( SEQUENCE| #)?$/.test(t)) return "addr";
  if (/^(LENGTH|DIM)\b.*\(?MM\)?$/.test(t) || /^LENGTH$/.test(t)) return "len";
  if (/^WIDTH\b.*MM\)?$/.test(t) || /^WIDTH$/.test(t)) return "w";
  if (/^HEIGHT\b.*MM\)?$/.test(t) || /^HEIGHT$/.test(t)) return "h";
  if (/^(UNIT|UOM)$/.test(t)) return "unit";
  if (/^(QUANTITY|QTY|QUANTITY UNIT|Q'TY|TOTAL (QUANTITY|QTY))$/.test(t)) return "qty";   // ★ 2026-12-01 "Total Quantity" (ใบ Anchor A10035) — เดิมไม่รู้จัก = จำนวน 1 ทุกแถว
  if (/^TOTAL$/.test(t)) return "total";
  if (/^(WEIGHT.*|TOTAL KG)$/.test(t)) return "wt";
  return null;
}
// ★ 2026-12-08 หัวคอลัมน์ตามไฟล์ → [{ h: หัวตามไฟล์, k: ช่อง, j: คอลัมน์ }] · k: no / item / desc / len / w / h / inch / win / hin / sqm / unit / qty / wt / x (ข้อความอื่น ๆ)
const cellText = (v) => { if (v == null || v === "") return ""; if (typeof v === "number") return String(Math.round(v * 1000) / 1000); return txt(v); };
function colsOf(hdr, lastCol) {
  const out = []; const used = new Set();
  for (let j = 0; j <= lastCol; j++) {
    const h = txt(hdr[j]); if (!h) continue;
    const t = up(h).replace(/[.:]+$/, "");
    let k = fieldOf(h);
    if (/^(LENGTH|DIM)\b.*\bINC(H|HES)?\b/.test(t)) k = "inch";
    else if (/^WIDTH\b.*\bINC(H|HES)?\b/.test(t)) k = "win";
    else if (/^HEIGHT\b.*\bINC(H|HES)?\b/.test(t)) k = "hin";
    else if (/^SQM$/.test(t)) k = "sqm";
    else if (k === "total") k = out.some((c) => c.k === "qty") || hdr.slice(j + 1, lastCol + 1).some((v) => fieldOf(v) === "qty") ? "x" : "qty";
    if (!k || k === "pos" || k === "addr") k = "x";
    if (k !== "x" && used.has(k)) k = "x";   // ช่องซ้ำ (เช่น 2 คอลัมน์ Quantity) = ข้อความ
    if (k !== "x") used.add(k);
    out.push({ h, k, j });
  }
  return out.length >= 3 && out.some((c) => c.k === "qty") ? out : null;
}
const isBoxHead = (v) => /^(BOX|BUNK)\s*(NO|ID)\b/.test(up(v));

// ── Excel ── rows = แถวของ 1 ชีต ([[เซลล์…]…]) → กล่องทั้งหมดในชีต
const levelOf = (v) => { const t = txt(v); return /^\d{1,2}$/.test(t) ? "L" + t.padStart(2, "0") : t; };   // ใบ Louver / Silicone boot เขียนแค่ "1" → L01 เหมือนใบอื่น
// ★ 2026-12-07 ใบ Louver / Silicone boot / Door cover ไม่มีชื่องาน → ช่อง Description ใน Shipment Loading ว่าง
//   ทุกรายการในกล่องคำอธิบายเดียวกัน = ใช้เป็นชื่องาน (SILICONE BOOT · LOUVER ASSEMBLY) · แก้เองในตารางได้
export function autoTitle(box) {
  if (!box || box.kind !== "loose" || txt(box.title)) return box;
  const ds = [...new Set((box.items || []).map((i) => txt(i.desc).toUpperCase()).filter(Boolean))];
  if (ds.length === 1 && (box.items || []).every((i) => txt(i.desc))) box.title = ds[0];
  return box;
}
export function parseBoxRows(rows, src = "", { printCol = null } = {}) {
  const out = []; const starts = [];
  for (let i = 0; i < (rows || []).length; i++) if (isBoxHead((rows[i] || [])[0])) starts.push(i);
  for (let b = 0; b < starts.length; b++) {
    const seg = rows.slice(starts[b], b + 1 < starts.length ? starts[b + 1] : rows.length);
    const firstVal = (r) => { for (let j = 1; j < (r || []).length; j++) { const v = txt(r[j]); if (v && !/:$/.test(v) && !isBoxHead(v)) return v; } return ""; };
    const noCol = (() => { for (let j = 1; j < (seg[0] || []).length; j++) { const v = txt(seg[0][j]); if (v && !/:$/.test(v) && !isBoxHead(v)) return j; } return -1; })();   // คอลัมน์ของเลขกล่อง
    const box = { box_no: up(firstVal(seg[0])), kind: /^BUNK/.test(up(seg[0][0])) ? "panel" : "loose", title: "", location: "", level: "", ship: "", items: [], src };
    // ฟอร์ม Mock-up: เลขอยู่แถวถัดไป (แถวนั้นช่องแรกว่าง) — แถวถัดไปที่เป็นหัวข้ออื่น / หัวตาราง ไม่ใช่เลขกล่อง
    if (!box.box_no && seg[1] && !txt(seg[1][0])) box.box_no = up(firstVal(seg[1]));
    let hi = -1;
    for (let i = 1; i < Math.min(seg.length, 12) && hi < 0; i++) {
      const r = seg[i] || []; const k = up(r[0]).replace(/[.:\s]+$/, "");
      if (/^(LOCATION|ELEVATION)$/.test(k)) box.location = firstVal(r);
      else if (/^LEVEL$/.test(k)) box.level = levelOf(firstVal(r));   // ใบ Louver / Silicone boot เขียนแค่ "1" → L01 เหมือนใบอื่น
      else if (/^PROJECT( NO)?$/.test(k)) { const vals = r.slice(1).map(txt).filter(Boolean); if (vals.length > 1) box.title = vals[0];
        const same = noCol > 0 ? txt(r[noCol]) : ""; box.project = same || (vals.length > 1 ? vals[1] : vals[0] || ""); }
      else if (/^NO$/.test(k)) hi = i;
    }
    if (!box.box_no) continue;
    if (hi < 0) { out.push(box); continue; }
    // คอลัมน์: ช่องแรกที่เจอของแต่ละชนิด · มีทั้ง Quantity และ TOTAL = ใช้ Quantity · ไม่มี Quantity = ใช้ TOTAL
    const col = {}; const hdr = seg[hi] || [];
    for (let j = 0; j < hdr.length; j++) { const f = fieldOf(hdr[j]); if (f && col[f] == null) col[f] = j; }
    if (col.qty == null && col.total != null) col.qty = col.total;
    if (col.pos != null || col.addr != null) box.kind = "panel";
    // ★ 2026-12-01 ใบจริง A10035 (Pack Ship Anchor): ด้านขวาของชีตมีตารางสรุป (PART No. │ DESCRIPTION │ … │ TOTAL) วางข้างกัน
    //   เดิมเจอคำ TOTAL ของตารางข้าง ๆ = จบตาราง → ได้รายการไม่ครบ / ว่าง · ดูเฉพาะคอลัมน์ของตารางหลัก (ถึงหัวคอลัมน์สุดท้าย)
    let lastCol = 0; for (let j = 0; j < hdr.length; j++) if (txt(hdr[j])) lastCol = j;
    // ★ 2026-12-08 ผู้ใช้ "ทำมัยฟอมไม่เหมือนของจริง" — ใบ ship loose แต่ละชนิดคอลัมน์ไม่เหมือนกัน (Care Package: Length (ข้อความ) / Unit / Quantity ·
    //   Boot Gasket: Unit / Quantity · Anchor: Length (Inch) / (mm) / ช่องจำนวนต่อตำแหน่ง TG05-101B … / Quantity / UoM · Louver: LV Name / Length / Height (mm) …)
    //   → เก็บหัวคอลัมน์ตามไฟล์ไว้ที่กล่อง (cols) แล้วฟอร์มบนจอ / Excel / PDF วาดตามนั้น · ค่าที่ไม่ใช่ช่องหลัก / ไม่ใช่ตัวเลข ("Continuous", 4" TYP) เก็บเป็นข้อความใน item.x[หัวคอลัมน์]
    //   ช่องหัวว่างติดกัน ≥ 3 ช่อง = จบตารางที่พิมพ์ (ใบ Gasket & Tape มีช่องจดเอง "ลูกค้าต้องการ" ห่างออกไปที่ K) · Description รวมเซลล์ C:E เว้นแค่ 2
    let tblEnd = 0; for (let j = 0, gap = 0; j <= lastCol; j++) { if (txt(hdr[j])) { tblEnd = j; gap = 0; } else if (++gap >= 3 && tblEnd) break; }
    if (printCol != null && printCol >= 2) tblEnd = Math.min(tblEnd, printCol);   // นอกพื้นที่พิมพ์ = ไม่ใช่ฟอร์ม
    const cols = box.kind === "loose" ? colsOf(hdr, tblEnd) : null;
    for (let i = hi + 1; i < seg.length; i++) {
      const r = seg[i] || [];
      if (r.slice(0, lastCol + 1).some((c) => /^TOTAL$/.test(up(c)))) break;   // แถวรวมท้ายตาราง
      const item = txt(r[col.item ?? 1]);
      if (!item && !(cols && col.desc != null && txt(r[col.desc]) && col.no != null && /^\d+(\.0+)?$/.test(txt(r[col.no])))) continue;   // แถวไม่มีเบอร์แต่มีคำอธิบาย + มีเลขลำดับ (PROTECTION FILM 6") = รายการ
      if (col.no != null && !/^\d+(\.0+)?$/.test(txt(r[col.no]))) continue;
      const it = blankItem();
      it.item = up(item); it.desc = col.desc != null ? txt(r[col.desc]) : ""; it.pos = col.pos != null ? up(r[col.pos]) : ""; it.addr = col.addr != null ? txt(r[col.addr]) : "";
      it.len = col.len != null ? numOf(r[col.len]) : null; it.w = col.w != null ? numOf(r[col.w]) : null; it.h = col.h != null ? numOf(r[col.h]) : null;
      it.unit = col.unit != null ? txt(r[col.unit]) : ""; it.wt = col.wt != null ? numOf(r[col.wt]) : null;
      const q = col.qty != null ? numOf(r[col.qty]) : null; it.qty = q != null && q > 0 ? q : 1;
      if (cols) { const x = {};
        cols.forEach((c) => { const v = r[c.j]; const t = cellText(v);
          if (!t) { if (c.k === "inch" || c.k === "win" || c.k === "hin" || c.k === "qty") x[c.h] = ""; return; }   // ★ ช่องว่างในไฟล์ = ว่างในฟอร์ม (ไม่คิดนิ้วจาก mm / ไม่ใส่จำนวน 1)
          if (c.k === "x" || c.k === "inch" || c.k === "win" || c.k === "hin") x[c.h] = t;
          else if ((c.k === "len" || c.k === "w" || c.k === "h") && numOf(v) == null) x[c.h] = t; });   // "Continuous" / 4" TYP(8" AS NOTED)
        if (Object.keys(x).length) it.x = x; }
      box.items.push(it);
    }
    if (cols) box.cols = cols.map(({ h, k }) => ({ h, k }));
    out.push(autoTitle(box));
  }
  return out;
}
// ★ 2026-12-01 ผู้ใช้: "ไฟล์ใหม่กว่าชนะ" — วางหลายไฟล์พร้อมกัน กล่องเดียวกันอยู่หลายไฟล์ (ใบเดิม + REV.1 · BB-Lxx-Sx.pdf + BB-Lxx-Sx 2026.06.01.pdf)
//   เดิมไฟล์ที่อ่านทีหลังทับ (ตามลำดับที่เลือก) → ใบเก่าทับ REV.1 ได้ · เรียงอ่านจากเก่า → ใหม่ ไฟล์ใหม่สุดเลยเป็นตัวที่ใช้
//   ใหม่กว่า = REV สูงกว่า (REV.1 / Rev A · ไม่มี = 0) → วันที่ในชื่อไฟล์ (2026.06.01 · ไม่มี = เก่าสุด) → เวลาแก้ไขไฟล์
const REV_IN_NAME = /\bREV(?:ISION)?[\s._-]*([0-9]+|[A-Z])\b/i;
export function fileNewness(name, mtime) {
  const n = String(name || ""); const m = REV_IN_NAME.exec(n);
  const rev = m ? (/^\d+$/.test(m[1]) ? Number(m[1]) : m[1].toUpperCase().charCodeAt(0) - 64) : 0;
  const d = /(20\d\d)[.\-_ ]?(0[1-9]|1[0-2])[.\-_ ]?(0[1-9]|[12]\d|3[01])(?!\d)/.exec(n);
  return { rev, date: d ? Number(d[1] + d[2] + d[3]) : 0, mtime: Number(mtime) || 0 };
}
export function oldestFirst(files) {
  return (files || []).map((f, i) => ({ f, i, k: fileNewness(f && f.name, f && f.lastModified) }))
    .sort((a, b) => a.k.rev - b.k.rev || a.k.date - b.k.date || a.k.mtime - b.k.mtime || a.i - b.i).map((x) => x.f);
}

// ★ 2026-12-01 รายงานสถานะบั้ง (แบบที่ส่ง ENCLOS ทุกสัปดาห์ "BUNK STORAGE LOCATION STATUS" — เดิมทำมือ)
//   1 แถว = 1 บั้งแผง: Project │ Level │ Type │ Number │ Bunk No. │ ARTCLAD Warehouse (วันที่แพ็กเสร็จ จากสแกน QR) │ WANGNOI Warehouse (ยังไม่มีข้อมูลในแอป = ว่าง)
//   │ Shipping Date (วันที่ของชิป เมื่อถึงวันแล้ว) │ Remark (เลขชิป) · แถวแรก TOTAL = จำนวนบั้ง / ที่มีวันที่ในแต่ละช่อง
//   boxes = packing_list (kind · box_no · ship · packed_at) · dates = { "#BB04": "2026-11-28" } · today = "YYYY-MM-DD"
const bkkYmd = (t) => { if (!t) return ""; const d = new Date(t); return isNaN(d) ? "" : new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10); };
export function bunkStatusRows(boxes, dates, today) {
  const rows = (boxes || []).filter((b) => b && b.kind === "panel").map((b) => {
    const no = cleanBoxNo(b.box_no); const seg = no.split("-");
    // ★ 2026-12-08 บั้งที่ระบบตั้งชื่อให้ (แผงไม่มีบั้งในไฟล์ Build Sheet: "L25-C01") เดิมได้ Project = L25 · Level ว่าง → ส่วนแรกเป็นชั้น = ไม่มีรหัสโปรเจค
    const lead = seg.length > 1 && /^L\d+$/.test(seg[0]);
    const lv = seg.find((g, i) => (i > 0 || lead) && /^L\d/.test(g)) || ""; const last = seg.length > 1 ? seg[seg.length - 1] : "";
    const m = /^([A-Z]*)(\d.*)$/.exec(last) || ["", last, ""];
    // ★ 2026-12-08 ผู้ใช้ "Only when packed": บั้งที่ยังไม่แพ็ก (ไม่มีวันที่แพ็กจากสแกน QR) ไม่ขึ้น Shipping Date แม้ชิปถึงวันโหลดแล้ว (เดิมขึ้น = ดูเหมือนส่งไปแล้ว)
    const ship = b.ship || ""; const sd = (dates || {})[ship] || "";
    return { Project: seg.length > 1 && !lead ? seg[0] : "", Level: lv, Type: (seg.includes("LOB") ? "LOB " : "") + m[1], Number: m[2], "Bunk No.": no,
      "ARTCLAD Warehouse": bkkYmd(b.packed_at), "WANGNOI Warehouse": "", "Shipping Date": sd && today && sd <= today && b.packed_at ? sd : "", Remark: ship };
  }).sort((a, b) => a["Bunk No."].localeCompare(b["Bunk No."], "en", { numeric: true }));
  const cnt = (k) => rows.filter((r) => r[k]).length;
  return [{ Project: "TOTAL", Level: "", Type: "", Number: "", "Bunk No.": rows.length, "ARTCLAD Warehouse": cnt("ARTCLAD Warehouse"), "WANGNOI Warehouse": cnt("WANGNOI Warehouse"), "Shipping Date": cnt("Shipping Date"), Remark: "" }, ...rows];
}

// sheets = [{ name, rows }] → { boxes, warn, sheets: [{ name, n }] } · เลขกล่องซ้ำข้ามชีต = เก็บตัวแรก (เตือน) · ชีตชื่อ OLD ข้าม
//   ชื่อชีตมี "Ship#BB06" = ชิปของทุกกล่องในชีตนั้น
// ★ 2026-12-01 ชีตสรุป (Sum / SUM (2) / SUM SW L2-13 / Estimate Weight) = รวมจากชีตอื่น ไม่ใช่กล่องจริง — ใบ Anchor เขียนเลขต่างจากชีตจริง
//   (BP-2-A1 แทน BP-L2-A1) → เดิมได้กล่องเกินมา 25 ใบ · ข้ามเมื่อชีตอื่นในไฟล์มีกล่องแล้ว (ไฟล์ที่มีแต่ชีตสรุป = ยังอ่าน)
const SUMMARY_SHEET = /^\s*(SUM|SUMMARY|TOTAL|ESTIMATE)\b/i;
// ★ 2026-12-07 เลือกทั้งโฟลเดอร์ (Packing list ship Loose\Tower 2\01. Anchor, 02. Starter Sill …) → ไฟล์ที่จะอ่าน
//   เฉพาะ Excel / PDF · ข้ามไฟล์ล็อกของ Excel (~$…) · โฟลเดอร์ย่อยที่มี Excel แล้ว ข้าม PDF (ใบพิมพ์ของ Excel เดียวกัน)
export function folderFiles(files = []) {
  const dirOf = (f) => String(f.webkitRelativePath || f.path || f.name || "").replace(/\\/g, "/").replace(/\/[^/]*$/, "");
  const ok = [...files].filter((f) => /\.(pdf|xlsx?|xlsm)$/i.test(f.name || "") && !/^~\$/.test(f.name || ""));
  const hasXls = new Set(ok.filter((f) => !/\.pdf$/i.test(f.name)).map(dirOf));
  return ok.filter((f) => !/\.pdf$/i.test(f.name) || !hasXls.has(dirOf(f)));
}
export function parseBoxSheets(sheets) {
  const list = sheets || [];
  const hasReal = list.some((sh) => !SUMMARY_SHEET.test(String(sh.name || "")) && !/\bOLD\b/i.test(String(sh.name || "")) && parseBoxRows(sh.rows || []).length);
  const boxes = []; const warn = []; const info = []; const seen = new Map();
  for (const sh of list) {
    const name = String(sh.name || "");
    if (/\bOLD\b/i.test(name)) { info.push({ name, n: 0, skipped: "OLD" }); continue; }
    if (hasReal && SUMMARY_SHEET.test(name)) { info.push({ name, n: 0, skipped: "SUM" }); continue; }
    const m = /SHIP\s*#\s*([A-Z0-9-]+)/i.exec(name); const ship = m ? "#" + up(m[1]).replace(/^#/, "") : "";
    let n = 0;
    for (const b of parseBoxRows(sh.rows || [], name, { printCol: sh.printCol ?? null })) {
      const k = boxKey(b.box_no);
      if (seen.has(k)) { if (!seen.get(k)._w) { seen.get(k)._w = true; warn.push(`${b.box_no} มีมากกว่า 1 ใบ (ชีต ${seen.get(k).src.trim()} และ ${name.trim()}) — ใช้ใบแรก`); } continue; }
      if (ship) b.ship = ship;
      seen.set(k, b); boxes.push(b); n++;
    }
    info.push({ name, n });
  }
  boxes.forEach((b) => { delete b._w; });
  return { boxes, warn, sheets: info };
}

// ── PDF ── items = ข้อความ 1 หน้า [{ s, x, y }] (y จากบนลงล่าง) → กล่องในหน้านั้น
//   รวมข้อความเป็นบรรทัด (y ห่างไม่เกิน 4.5 pt) · บรรทัดหัวตาราง = มี "No." และ "Description" · หัวที่อยู่คนละบรรทัด (Length / Height ด้านบน) เก็บมาด้วย
//   ค่าในแต่ละแถวเข้าคอลัมน์ที่หัวอยู่ใกล้ที่สุดในแนวนอน
export function parseBoxPdfPage(items, src = "") {
  const its = (items || []).map((i) => ({ s: txt(i.s), x: Number(i.x) || 0, y: Number(i.y) || 0 })).filter((i) => i.s).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = []; for (const it of its) { const l = lines[lines.length - 1]; if (l && Math.abs(it.y - l.y) <= 4.5) { l.c.push(it); } else lines.push({ y: it.y, c: [it] }); }
  lines.forEach((l) => l.c.sort((a, b) => a.x - b.x));
  const out = []; let box = null, cols = null, done = false, headY = 0, noX = 0;
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li]; const first = l.c[0];
    if (isBoxHead(first.s)) {
      const rest = first.s.replace(/^(?:BOX|BUNK)\s*(?:NO|ID)[.:\s]*/i, "");
      box = { box_no: up(rest || (l.c[1] || {}).s), kind: /^BUNK/i.test(first.s) ? "panel" : "loose", title: "", location: "", level: "", ship: "", items: [], src };
      noX = rest ? first.x : (l.c[1] || first).x;
      cols = null; done = false; if (box.box_no) out.push(box); else box = null; continue;
    }
    if (!box || done) continue;
    const k = up(first.s).replace(/[.:\s]+$/, "");
    if (!cols) {
      if (/^(LOCATION|ELEVATION)$/.test(k)) { box.location = l.c.slice(1).map((c) => c.s).join(" "); continue; }
      if (/^LEVEL$/.test(k)) { box.level = levelOf((l.c[1] || {}).s || ""); continue; }
      if (/^PROJECT( NO)?$/.test(k)) { if (l.c.length > 2) box.title = l.c[1].s; if (l.c.length > 1) box.project = l.c.slice(1).sort((a, b) => Math.abs(a.x - noX) - Math.abs(b.x - noX))[0].s; continue; }
      if (k === "NO" && l.c.some((c) => /^DESCRIPTION$/i.test(c.s))) {
        // หัวตาราง: บรรทัดนี้ + หัวที่อยู่บรรทัดบน / ล่างภายใน 14 pt (เช่น "Length" บน "(mm)")
        const hs = lines.filter((x) => Math.abs(x.y - l.y) <= 14 && !isBoxHead(x.c[0].s) && !/^\d+$/.test(x.c[0].s)).flatMap((x) => x.c.map((c) => ({ ...c, y: x.y })));
        const groups = [];   // กลุ่มหัวคอลัมน์ตามแนวตั้ง (x ห่างไม่เกิน 16 pt)
        for (const c of hs.sort((a, b) => a.x - b.x || a.y - b.y)) { const g = groups.find((q) => Math.abs(q.x - c.x) <= 16); if (g) g.c.push(c); else groups.push({ x: c.x, c: [c] }); }
        cols = groups.map((g) => ({ x: g.x, f: fieldOf(g.c.sort((a, b) => a.y - b.y).map((c) => c.s).join(" ")) || "skip" }));
        headY = l.y;
        if (cols.some((c) => c.f === "pos" || c.f === "addr")) box.kind = "panel";
        continue;
      }
      continue;
    }
    if (l.c.some((c) => /^TOTAL$/i.test(c.s)) && !/^\d+$/.test(first.s)) { done = true; continue; }
    if (Math.abs(l.y - headY) <= 14) continue;   // บรรทัดที่เป็นส่วนของหัวตาราง ("(mm)" ใต้ "Length")
    if (cols.some((c) => c.f === "no") && !/^\d+$/.test(first.s)) continue;   // แถวรายการต้องขึ้นต้นด้วยเลขลำดับ (บรรทัดที่ตัดคำลงมาไม่นับ)
    const row = {}; for (const c of l.c) { let best = null; for (const q of cols) if (!best || Math.abs(q.x - c.x) < Math.abs(best.x - c.x)) best = q; if (best && row[best.f] == null) row[best.f] = c.s; }
    if (!row.item) continue;
    const it = blankItem(); it.item = up(row.item); it.desc = row.desc || ""; it.pos = up(row.pos || ""); it.addr = row.addr || "";
    it.len = numOf(row.len); it.w = numOf(row.w); it.h = numOf(row.h); it.unit = row.unit || ""; it.wt = numOf(row.wt);
    const q = numOf(row.qty != null ? row.qty : row.total); it.qty = q != null && q > 0 ? q : 1;
    box.items.push(it);
  }
  return out;
}
export function parseBoxPdfPages(pages, src = "") {
  const boxes = []; const warn = []; const seen = new Set();
  (pages || []).forEach((items, pi) => { for (const b of parseBoxPdfPage(items, src).map(autoTitle)) { const k = boxKey(b.box_no); if (seen.has(k)) { warn.push(`${b.box_no} มีมากกว่า 1 ใบ (หน้า ${pi + 1}) — ใช้ใบแรก`); continue; } seen.add(k); boxes.push(b); } });
  return { boxes, warn };
}
export async function readBoxPdfWith(pdfjsLib, data, src = "") {
  const doc = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise; const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p); const vp = page.getViewport({ scale: 1 }); const tc = await page.getTextContent();
    pages.push(tc.items.filter((it) => it.str && it.str.trim()).map((it) => { const tx = pdfjsLib.Util.transform(vp.transform, it.transform); return { s: it.str.trim(), x: tx[4], y: tx[5] }; }));
  }
  return { ...parseBoxPdfPages(pages, src), pages: doc.numPages, raw: pages };
}

// ── รวมกล่องที่นำเข้าเข้ากับตารางที่มี (เทียบด้วยเลขกล่อง) ──
//   กล่องใหม่ = เพิ่ม · กล่องเดิม = แทนรายการข้างในด้วยของไฟล์ (หัวกล่องที่ไฟล์ไม่มีค่า คงของเดิม) · คืน { boxes, added, replaced, same }
export const itemsEqual = (a, b) => (a || []).length === (b || []).length && (a || []).every((x, i) => ITEM_FIELDS.every((f) => String(x[f] ?? "") === String(b[i][f] ?? "")) && JSON.stringify(x.x || {}) === JSON.stringify(b[i].x || {}));
const colsEqual = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
export function mergeBoxes(cur, incoming) {
  const boxes = (cur || []).map((b) => ({ ...b, items: (b.items || []).map((i) => ({ ...i })) })); const idx = new Map();
  boxes.forEach((b, i) => { if (!b._del) idx.set(boxKey(b.box_no), i); });
  let added = 0, replaced = 0, same = 0;
  for (const n of incoming || []) {
    const k = boxKey(n.box_no); if (!k) continue;
    if (!idx.has(k)) { idx.set(k, boxes.length); boxes.push({ ...n, items: (n.items || []).map((i) => ({ ...i })), _dirty: true, _new: true }); added++; continue; }
    const o = boxes[idx.get(k)]; let diff = false;
    for (const f of ["title", "location", "level", "ship", "cntr", "kind"]) if (n[f] && n[f] !== o[f]) { o[f] = n[f]; diff = true; }
    if (Array.isArray(n.cols) && n.cols.length && !colsEqual(n.cols, o.cols)) { o.cols = n.cols.map((c) => ({ ...c })); diff = true; }   // ★ 2026-12-08 คอลัมน์ตามไฟล์จริง
    if ((n.items || []).length && !itemsEqual(o.items, n.items)) { o.items = n.items.map((i) => ({ ...i })); diff = true; }
    if (diff) { o._dirty = true; replaced++; } else same++;
  }
  return { boxes, added, replaced, same };
}

// ── เดาโปรเจคจากชื่อในใบแพ็ก (ค่าท้ายแถว PROJECT NO.) ──
//   projects = [{ id, code, name }] · names = ข้อความชื่อโปรเจคจากไฟล์ · คืน id เมื่อมี "โปรเจคเดียว" ที่เข้าได้ ไม่งั้น null (ไม่เดาเมื่อกำกวม)
//   เข้าได้ = ข้อความมีรหัสโปรเจค · หรือชื่อโปรเจคกับข้อความมีคำเดียวกันที่ยาว ≥ 4 ตัวอักษร (ไม่นับคำทั่วไป เช่น TOWER / BUILDING / PROJECT)
const COMMON = new Set(["TOWER", "BUILDING", "BLDG", "PROJECT", "PLAZA", "CENTER", "CENTRE", "HOTEL", "OFFICE", "RESIDENCE", "RESIDENTIAL", "PHASE", "BLOCK"]);
export function guessProject(projects, names) {
  const words = (s) => new Set(up(s).split(/[^A-Z0-9]+/).filter((w) => w.length >= 4 && !COMMON.has(w) && !/^\d+$/.test(w)));
  const texts = [...new Set((names || []).map((n) => up(n)).filter(Boolean))]; if (!texts.length) return null;
  const hit = new Set();
  for (const p of projects || []) {
    const code = up(p.code), pw = words(p.name);
    if (texts.some((t) => (code.length >= 4 && t.includes(code)) || [...words(t)].some((w) => pw.has(w)))) hit.add(p.id);
  }
  return hit.size === 1 ? [...hit][0] : null;
}

// ── สิ่งที่เปลี่ยน (ใช้ทำบันทึก Modify) ── before / after = [{ box_no, ship, cntr, items }] → [{ type, box, text }]
const itemKey = (i) => [up(i.item), up(i.pos), txt(i.addr)].join("|");
export function diffPacking(before, after) {
  const A = new Map((before || []).map((b) => [boxKey(b.box_no), b])), B = new Map((after || []).filter((b) => !b._del).map((b) => [boxKey(b.box_no), b]));
  const out = []; const gone = []; const came = [];   // รายการที่หาย / โผล่ (ไว้จับคู่เป็น "ย้าย")
  for (const [k, b] of B) if (!A.has(k)) { out.push({ type: "box_add", box: b.box_no, text: `เพิ่มกล่อง ${b.box_no} (${(b.items || []).length} รายการ)` }); }
  for (const [k, a] of A) if (!B.has(k)) out.push({ type: "box_del", box: a.box_no, text: `ลบกล่อง ${a.box_no} (${(a.items || []).length} รายการ)` });
  for (const [k, b] of B) {
    const a = A.get(k); if (!a) continue;
    if ((a.ship || "") !== (b.ship || "") || (a.cntr || "") !== (b.cntr || "")) out.push({ type: "box_move", box: b.box_no, text: `ย้าย ${b.box_no}: ${a.ship || "(ไม่ระบุชิป)"} · ${a.cntr || "(ไม่ระบุตู้)"} → ${b.ship || "(ไม่ระบุชิป)"} · ${b.cntr || "(ไม่ระบุตู้)"}` });
    for (const f of [["title", "ชื่องาน"], ["location", "ตำแหน่ง"], ["level", "ชั้น"]]) if ((a[f[0]] || "") !== (b[f[0]] || "")) out.push({ type: "box_edit", box: b.box_no, text: `${b.box_no}: ${f[1]} ${a[f[0]] || "(ว่าง)"} → ${b[f[0]] || "(ว่าง)"}` });
    const am = new Map(), bm = new Map();
    for (const i of a.items || []) { const q = itemKey(i); am.set(q, (am.get(q) || []).concat(i)); }
    for (const i of b.items || []) { const q = itemKey(i); bm.set(q, (bm.get(q) || []).concat(i)); }
    for (const [q, la] of am) { const lb = bm.get(q) || []; const qa = la.reduce((s, i) => s + (Number(i.qty) || 0), 0), qb = lb.reduce((s, i) => s + (Number(i.qty) || 0), 0);
      if (!lb.length) gone.push({ box: a.box_no, i: la[0], qty: qa });
      else if (qa !== qb) out.push({ type: "qty", box: b.box_no, text: `${b.box_no}: ${la[0].item} จำนวน ${qa} → ${qb}` }); }
    for (const [q, lb] of bm) if (!am.has(q)) came.push({ box: b.box_no, i: lb[0], qty: lb.reduce((s, i) => s + (Number(i.qty) || 0), 0) });
  }
  // จับคู่ "หายจากกล่องหนึ่ง + โผล่อีกกล่อง" (เบอร์ + ที่อยู่เดียวกัน) = ย้าย
  for (const g of gone) {
    const at = came.findIndex((c) => !c.used && up(c.i.item) === up(g.i.item) && txt(c.i.addr) === txt(g.i.addr) && c.box !== g.box);
    if (at >= 0) { came[at].used = true; out.push({ type: "move", box: came[at].box, text: `ย้าย ${g.i.item}${g.i.addr ? ` (${g.i.addr})` : ""}: ${g.box} → ${came[at].box}` }); }
    else out.push({ type: "item_del", box: g.box, text: `${g.box}: เอา ${g.i.item}${g.i.addr ? ` (${g.i.addr})` : ""} ออก (จำนวน ${g.qty})` });
  }
  for (const c of came) if (!c.used) out.push({ type: "item_add", box: c.box, text: `${c.box}: เพิ่ม ${c.i.item}${c.i.addr ? ` (${c.i.addr})` : ""} (จำนวน ${c.qty})` });
  return out;
}

// ตรวจก่อนบันทึก → รายการข้อผิดพลาด (ว่าง = ผ่าน)
export function validateBoxes(boxes) {
  const errs = []; const seen = new Set();
  for (const b of (boxes || []).filter((x) => !x._del)) {
    const k = boxKey(b.box_no);
    if (!k) { errs.push("มีกล่องที่ไม่มีเลขกล่อง"); continue; }
    if (k.length > 60) errs.push(`เลขกล่องยาวเกิน 60 ตัวอักษร: ${b.box_no}`);
    if (seen.has(k)) errs.push(`เลขกล่องซ้ำ: ${up(b.box_no)}`); seen.add(k);
    (b.items || []).forEach((i, n) => {
      if (!txt(i.item) && !(b.kind === "loose" && txt(i.desc))) errs.push(`${up(b.box_no)}: แถวที่ ${n + 1} ไม่มีเบอร์`);   // ★ 2026-12-08 กล่อง loose: แถวไม่มีเบอร์แต่มีคำอธิบายได้ (PROTECTION FILM 6" / FOIL TAPE)
      if (!(Number(i.qty) > 0 && Number(i.qty) <= 1000000)) errs.push(`${up(b.box_no)}: ${i.item || `แถวที่ ${n + 1}`} จำนวนต้องมากกว่า 0`);
      for (const f of ["len", "w", "h", "wt"]) if (i[f] != null && i[f] !== "" && !(Number(i[f]) >= 0 && Number(i[f]) <= 1000000)) errs.push(`${up(b.box_no)}: ${i.item} ตัวเลขไม่ถูกต้อง`);
    });
  }
  return [...new Set(errs)];
}

// ── ★ 2026-12-07 ผู้ใช้ "แพ็กกิ้ง (Packing) แอพทำให้เลย ตาม Bunk Position" → สร้างบั้งแผงจาก Build Sheet ──
//   rows = แถว Build Sheet (buildSheetModel: addr / unit / floor / elev / bunk / pos / seq · บั้งจากใบบั้ง · ไฟล์ที่นำเข้า · หรือจัดอัตโนมัติ)
//   1 Bunk # = 1 กล่อง kind "panel" · รายการ = แผงในบั้ง เรียงตามตำแหน่ง A B C D (ตำแหน่งเดียวกัน = ลำดับติดตั้ง)
//   ไม่แตะของที่มีในตารางแล้ว: บั้งที่มีอยู่ (ชื่อตรง / ชื่อใกล้เคียง) และแผงที่อยู่ในกล่องไหนแล้ว (ที่อยู่ตรง) → ข้าม
//   คืน { boxes, panels, skippedBoxes: [เลขบั้ง], skippedPanels, auto: จำนวนบั้งที่มาจากการจัดอัตโนมัติ }
const ELEV_FULL = { N: "NORTH", S: "SOUTH", E: "EAST", W: "WEST" };
const natCmp = (a, b) => String(a || "").localeCompare(String(b || ""), "en", { numeric: true, sensitivity: "base" });
export function boxesFromBuild(rows, cur = []) {
  const have = new Set(), haveAlias = new Set(), packed = new Map(), emptyAlias = new Map();   // ที่อยู่แผง → เลขบั้งที่แผงอยู่ตอนนี้
  for (const b of cur || []) {
    if (!b || b._del || !b.box_no) continue;
    // ★ 2026-12-07 ผู้ใช้ "นำเข้า Build Sheet แล้ว Packing ไม่สร้าง" — บั้งเปล่า (ลง CNTR PDF ก่อน = มีชิป / ตู้ ไม่มีแผง) ไม่นับว่ามีแล้ว → สร้างแผงให้ แล้วหน้าจอรวมเข้าบั้งเดิม (ชิป / ตู้อยู่ครบ)
    if ((b.items || []).length) { have.add(boxKey(b.box_no)); haveAlias.add(boxAlias(b.box_no)); }
    else { const al = boxAlias(b.box_no); emptyAlias.set(al, emptyAlias.has(al) ? null : b.box_no); }   // บั้งเปล่าชื่อใกล้เคียง (ตรงใบเดียว) = ใส่แผงในชื่อเดิม ไม่สร้างซ้ำ
    for (const i of b.items || []) if (i && i.addr) packed.set(boxKey(i.addr), b.box_no);
  }
  // ★ 2026-12-07 ผู้ใช้ "บางทีก็มีการย้ายบั้ง … ย้ายสลับแผง ย้ายแผง" → Build Sheet Rev ใหม่ให้แผงอยู่คนละบั้งกับในตาราง = รายการย้าย (moves) ให้หน้าจอถามก่อนย้าย
  const moves = [];
  const by = new Map(); const skippedBoxes = new Set(); let skippedPanels = 0;
  for (const x of rows || []) {
    if (!x || !x.bunk || !x.addr) continue;
    if (packed.has(boxKey(x.addr))) {
      const from = packed.get(boxKey(x.addr));
      if (boxKey(from) !== boxKey(x.bunk) && boxAlias(from) !== boxAlias(x.bunk)) moves.push({ addr: up(x.addr), unit: up(x.unit), pos: up(x.pos), from: up(from), to: up(x.bunk), w: Number(x.w) > 0 ? Number(x.w) : null, h: Number(x.h) > 0 ? Number(x.h) : null });
      skippedPanels++; continue; }
    if (have.has(boxKey(x.bunk)) || haveAlias.has(boxAlias(x.bunk))) { skippedPanels++; skippedBoxes.add(up(x.bunk)); continue; }
    const ea = emptyAlias.get(boxAlias(x.bunk)); const name = ea && boxKey(ea) !== boxKey(x.bunk) && !cur.some((b) => b && boxKey(b.box_no) === boxKey(x.bunk)) ? ea : x.bunk;
    const k = boxKey(name);
    if (!by.has(k)) by.set(k, { bunk: up(name), rows: [], auto: false });
    const g = by.get(k); g.rows.push(x); if (x.autoBunk) g.auto = true;
  }
  const boxes = [...by.values()].sort((a, b) => natCmp(a.bunk, b.bunk)).map((g) => {
    const xs = g.rows.slice().sort((a, b) => natCmp(a.pos, b.pos) || (Number(a.seq) || 0) - (Number(b.seq) || 0) || natCmp(a.addr, b.addr));
    const floors = [...new Set(xs.map((x) => String(x.floor || "").replace(/^L(\d)$/, "L0$1")).filter(Boolean))];
    const elevs = [...new Set(xs.map((x) => ELEV_FULL[x.elev] || x.elev || "").filter(Boolean))];
    return { box_no: g.bunk, kind: "panel", title: "", location: elevs.join(" / "), level: floors.join(" / "), ship: "", cntr: "",
      items: xs.map((x) => ({ ...blankItem(), item: up(x.unit), pos: up(x.pos), addr: up(x.addr), w: Number(x.w) > 0 ? Number(x.w) : null, h: Number(x.h) > 0 ? Number(x.h) : null, qty: 1 })), _auto: g.auto };
  });
  return { boxes, panels: boxes.reduce((s, b) => s + b.items.length, 0), skippedBoxes: [...skippedBoxes], skippedPanels, auto: boxes.filter((b) => b._auto).length, moves };
}
// ย้ายแผงตาม Build Sheet (moves จาก boxesFromBuild) → { boxes, made: บั้งใหม่ที่ต้องสร้าง }
//   ถอดแผงออกจากบั้งเดิม → ใส่บั้งปลายทาง (มีอยู่ = ตรงตัว / ชื่อเทียบ · ไม่มี = สร้างบั้งแผงใหม่ ยังไม่มีชิป / ตู้) · ตำแหน่ง A B C D ตาม Build Sheet · เรียงตามตำแหน่ง
export function applyMoves(cur = [], moves = []) {
  if (!moves.length) return { boxes: cur, made: 0 };
  const out = (cur || []).map((b) => b);
  const byAddr = new Map(moves.map((m) => [boxKey(m.addr), m]));
  const taken = new Map();   // ที่อยู่แผง → รายการเดิม (เก็บขนาด / น้ำหนักที่กรอกไว้)
  for (let i = 0; i < out.length; i++) {
    const b = out[i]; if (!b || b._del) continue;
    const keep = (b.items || []).filter((it) => { const m = it && it.addr ? byAddr.get(boxKey(it.addr)) : null; if (m && boxKey(m.from) === boxKey(b.box_no)) { taken.set(boxKey(it.addr), it); return false; } return true; });
    if (keep.length !== (b.items || []).length) out[i] = { ...b, items: keep, _dirty: true };
  }
  let made = 0;
  const find = (no) => { let i = out.findIndex((b) => b && !b._del && boxKey(b.box_no) === boxKey(no)); if (i < 0) { const a = out.filter((b) => b && !b._del && boxAlias(b.box_no) === boxAlias(no)); if (a.length === 1) i = out.indexOf(a[0]); } return i; };
  for (const m of moves) {
    const old = taken.get(boxKey(m.addr)); if (!old) continue;
    let i = find(m.to);
    if (i < 0) { out.push({ box_no: m.to, kind: "panel", title: "", location: "", level: "", ship: "", cntr: "", items: [], _dirty: true, _new: true }); i = out.length - 1; made++; }
    const t = out[i];
    const it = { ...old, pos: m.pos || old.pos || "", w: old.w ?? m.w, h: old.h ?? m.h };
    out[i] = { ...t, _dirty: true, items: [...(t.items || []), it].sort((a, z) => natCmp(a.pos, z.pos) || natCmp(a.addr, z.addr)) };
  }
  return { boxes: out, made };
}

// ★ 2026-12-07 ผู้ใช้ "ทำไมไม่มีขนาด" → เติมกว้าง / สูง ที่ยังว่างของแผงในตาราง จากขนาดแผงในใบหลัก (sizes = { เบอร์แผง: { w, h } })
//   แก้เฉพาะช่องว่าง (ที่พิมพ์เองไว้ไม่ทับ) · คืน { boxes, n: จำนวนแถวที่เติม } · กล่องที่เปลี่ยน = สำเนาใหม่ (_dirty)
export function fillSizes(boxes = [], sizes = {}) {
  const idx = new Map(Object.entries(sizes || {}).map(([c, v]) => [boxKey(c), v]));
  let n = 0;
  const out = (boxes || []).map((b) => {
    if (!b || b._del) return b;
    let ch = false;
    const items = (b.items || []).map((i) => {
      const v = i && i.item ? idx.get(boxKey(i.item)) : null; if (!v) return i;
      const w = i.w == null || i.w === "" ? v.w : i.w, h = i.h == null || i.h === "" ? v.h : i.h;
      if (w === i.w && h === i.h) return i; ch = true; n++; return { ...i, w, h };
    });
    return ch ? { ...b, items, _dirty: true } : b;
  });
  return { boxes: out, n };
}

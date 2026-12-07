// ═════════════════════════════════════════════════════════════════════════════
// ★ 2026-12-02 ผู้ใช้ "ต่อเลย" (หลัง Daily Cutting & Bending): Build Sheet + Production Status ของแผง จากการสแกน QR
//   ไฟล์ต้นแบบบนไดร์ฟ Y: (A10035 Barrington):
//   - 00. Weekly Report to ENCLOS\<วันที่>\Build Sheet Report\(BLDG B) Build Sheet Report.xlsx — 1 ชีตต่อชั้น (L01 …)
//       Address # │ Unit # │ Floor │ Elevation │ Bunk # │ Bunk Position │ Install Sequence │ Unit QTY │ Unit Assembly (Date)
//       │ Unit Glazing (Date) │ Unit Bunked (Date) │ Load Date │ Shipment Number │ NCR / Missing Material │ Comments
//   - Production Status Report.xls — ต่อชั้น: Release │ Unit Code │ Qty of Unit Req │ Qty Issue Release │ Bal to Rel.
//       │ Ass'd │ Bal to Ass'd │ Glazed │ Bal to Glaze │ Packed │ Bal to Pack │ Shipped │ Bal to Ship
//   ที่มา: แผนแผง (plans.units: addr / unit / floor) · แถว Release แผง (ที่อยู่ในหมายเหตุ "ที่อยู่:" ตามลำดับ QR) · QR แผง (unit_no)
//     ประกอบเสร็จ / ติดกระจก = บันทึกจบงานของ QR แผง (op_type panel / glazing) · ลงบั้ง = ลิงก์แผง → บั้ง (report_assembly)
//     บั้ง / ตำแหน่ง / ลำดับ ตามแผน = pkg_manifest ของบั้ง (bunk_board) · Shipment / Load Date = แผนลงตู้ + วันโหลดของชิป
//   ไฟล์นี้คำนวณล้วน (ไม่เรียกฐานข้อมูล / DOM) → ทดสอบใน tests/ ได้
// ═════════════════════════════════════════════════════════════════════════════
import { NC, addrsFromNote, normFloor, findKey } from "./releaseCore.js";

const AK = (a) => String(a || "").trim().toUpperCase().replace(/\s+/g, "");
const thaiDay = (iso) => { const t = new Date(iso).getTime(); return Number.isFinite(t) ? new Date(t + 7 * 3600e3).toISOString().slice(0, 10) : ""; };
const minDay = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
// ที่อยู่ "01-E-234" → ชั้น L1 · ด้าน E · "09-LO-248" → L9 · LO · "L1-PMU-01" → L1 (PMU ไม่ใช่ด้าน — ด้าน = ตัวอักษร 1-2 ตัว)
export function addrInfo(addr) {
  const p = String(addr || "").trim().toUpperCase().split(/[-\s]+/).filter(Boolean);
  const floor = p.length >= 2 && /^(?:L|LV|LEVEL)?\d{1,3}$/.test(p[0]) ? normFloor(p[0]) : "";
  const elev = floor && p[1] && /^[A-Z]{1,2}$/.test(p[1]) ? p[1] : "";
  return { floor, elev };
}
// ชั้นแสดงผล 2 หลัก (ชื่อชีต L01 แบบไฟล์เดิม)
// ★ 2026-12-04 ด้านแบบไฟล์จริง: E → EAST (ด้านอื่นเช่น LO คงเดิม)
const ELEV_NAME = { N: "NORTH", S: "SOUTH", E: "EAST", W: "WEST" };
const ELEV_CODE = { NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W" };
export const elevCode = (e) => { const s = String(e || "").trim().toUpperCase(); return ELEV_CODE[s] || s; };
export const elevName = (e) => ELEV_NAME[String(e || "").toUpperCase()] || String(e || "");
export const fl2 = (f) => String(f || "").replace(/^L(\d)$/, "L0$1");
const flNum = (f) => { const m = /^L(\d+)$/.exec(String(f || "")); return m ? Number(m[1]) : 1e6; };
export const floorCmp = (a, b) => flNum(a) - flNum(b) || String(a).localeCompare(String(b));

// ★ 2026-12-04 ผู้ใช้: Build Sheet เรียงตาม Bunk # (A→Z) แล้ว Bunk Position (A→Z) แบบไฟล์จริง
//   แผงที่ยังไม่มีบั้ง ไปท้ายสุด เรียงตามชั้น → ที่อยู่
const nat = (a, b) => String(a || "").localeCompare(String(b || ""), "en", { numeric: true, sensitivity: "base" });
export function buildRowCmp(a, b) {
  const ab = !!a.bunk, bb = !!b.bunk;
  if (ab !== bb) return ab ? -1 : 1;
  if (ab) { const c = nat(a.bunk, b.bunk) || nat(a.pos, b.pos); if (c) return c; }
  return floorCmp(a.floor, b.floor) || nat(a.addr, b.addr);
}
// ช่องที่ยังไม่มีข้อมูลในระบบ (นับแผงที่ช่องนั้นว่าง / จัดให้อัตโนมัติ) — บอกผู้ใช้ใต้ตาราง
export function buildSheetGaps(rows = []) {
  const n = rows.length; const g = [];
  const miss = (k, f) => { const c = rows.filter(f).length; if (c) g.push({ key: k, count: c, all: c === n }); };
  miss("elev", (x) => !x.elev); miss("auto", (x) => x.autoBunk); miss("packing", (x) => x.fromPacking); miss("sheet", (x) => x.fromSheet); miss("sheetOnly", (x) => x.sheetOnly); miss("seq", (x) => x.seq == null || x.seq === "");
  return g;
}

// ★ 2026-12-04 ผู้ใช้ "ตำแหน่ง แผง ABCD": แผงที่ยังไม่มีบั้งจริง → จัดบั้ง / ตำแหน่ง / ลำดับติดตั้งให้อัตโนมัติ ตามกฎของ Build Sheet จริง
//   (A10035 BLDG B ชั้น L09: ลำดับติดตั้ง = ด้าน N → E → S → W → อื่นๆ (LO …) · ในด้านเรียงเลขที่อยู่ · บั้งละ 4 แผง ตำแหน่ง A B C D
//    BB-L09-C01 = 09-N-254 A · 255 B · 256 C · 257 D … ตรงไฟล์จริง C01–C18 ทุกแผง · ช่วงท้ายด้าน W ไฟล์จริงใช้บั้งอีกขนาด (W01…) เดาไม่ได้)
//   ชื่อบั้งอัตโนมัติ = "L09-C01" (ไม่มีตัวนำหน้าอาคารแบบ BB-) · แต่ละชั้นแยกกัน · ที่อยู่ที่อ่านด้านไม่ได้ ไปท้ายชั้น
export const BUNK_SIZE = 4;
const ELEV_ORDER = { N: 0, E: 1, S: 2, W: 3 };
const addrNo = (a) => { const m = /(\d+)[A-Z]*$/i.exec(String(a || "")); return m ? Number(m[1]) : 1e9; };
export function installCmp(a, b) {
  const ea = a.elev ? (ELEV_ORDER[a.elev] ?? 4) : 5, eb = b.elev ? (ELEV_ORDER[b.elev] ?? 4) : 5;
  return ea - eb || String(a.elev || "").localeCompare(String(b.elev || "")) || addrNo(a.addr) - addrNo(b.addr) || nat(a.addr, b.addr);
}
export function autoBunks(rows = [], size = BUNK_SIZE) {
  const byFloor = new Map();
  for (const x of rows) if (!x.bunk) (byFloor.get(x.floor || "-") || byFloor.set(x.floor || "-", []).get(x.floor || "-")).push(x);
  for (const [f, xs] of byFloor) {
    xs.sort(installCmp);
    const tag = f === "-" ? "NA" : fl2(f);
    xs.forEach((x, i) => {
      x.bunk = `${tag}-C${String(Math.floor(i / size) + 1).padStart(2, "0")}`; x.pos = "ABCDEFGH"[i % size]; x.autoBunk = true;
      if (x.seq == null || x.seq === "") { x.seq = i + 1; x.autoSeq = true; }
    });
  }
  return rows;
}

// ★ 2026-12-07 ผู้ใช้ "Build Sheet ให้ลงไฟล์ excel ให้ดูข้อมูลตามนี้": นำเข้าไฟล์ Build Sheet จริง (บั้ง / ตำแหน่ง / ลำดับติดตั้ง / หมายเหตุ)
//   รองรับ 2 แบบบนไดร์ฟ Y: — BLDG B: Address # │ Unit # │ Floor │ Elevation │ Bunk # │ Bunk Position │ Install Sequence │ … │ Comment / Unique Unit ID
//   · Tower A รุ่นเก่า: Unit # │ Address # │ Elevation │ Floor │ Bunk # │ Bunk Position │ QA/QC # … (จับคอลัมน์ตามชื่อหัว ไม่ใช่ตำแหน่ง)
//   หัวกระดาษ: แถว 2 "BLDG B - Build Sheet" · แถว 3 วันที่ + Rev "R2" · ชีตซ้ำ (เช่น "L25 (2)") ที่อยู่ซ้ำ = ใช้ชีตแรก
//   sheets = [{ name, rows: [[ค่าเซลล์ …], …] }] (อ่านจาก ExcelJS ฝั่งหน้าเว็บ) → { rows: { AK: { addr, unit, bunk, pos, seq, comment, sheet } }, sheets, title, rev, dup, skipped }
const HK = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9#]/g, "");
export function parseBuildSheet(sheets = []) {
  const out = {}; const info = []; let title = "", rev = "", dup = 0, skipped = [];
  for (const sh of sheets || []) {
    const rows = (sh && sh.rows) || [];
    const hi = rows.slice(0, 20).findIndex((r) => (r || []).some((c) => HK(c) === "ADDRESS#"));
    if (hi < 0) { skipped.push(sh.name); continue; }
    const h = rows[hi].map(HK); const col = (f) => h.findIndex(f);
    const cA = col((x) => x === "ADDRESS#"), cU = col((x) => x === "UNIT#"), cB = col((x) => x === "BUNK#"), cP = col((x) => x === "BUNKPOSITION"),
      cS = col((x) => x === "INSTALLSEQUENCE"), cC = col((x) => x.startsWith("COMMENT")), cE = col((x) => x === "ELEVATION");
    for (const r of rows.slice(0, hi)) for (const c of r || []) {
      const s = String(c ?? "").trim();
      if (!title && /BUILD\s*SHEET/i.test(s)) title = s;
      if (!rev && /^R\d{1,2}$/i.test(s)) rev = s.toUpperCase();
    }
    let n = 0;
    for (const r of rows.slice(hi + 1)) {
      const addr = String((r || [])[cA] ?? "").trim().toUpperCase();
      if (!addr || !/\d/.test(addr) || HK(addr) === "ADDRESS#") continue;
      const k = AK(addr); if (out[k]) { dup++; continue; }
      const seq = Number(r[cS]); const txt = (i) => (i >= 0 ? String(r[i] ?? "").trim() : "");
      out[k] = { addr, unit: txt(cU).toUpperCase(), bunk: txt(cB).toUpperCase(), pos: txt(cP).toUpperCase(), elev: txt(cE).toUpperCase(), seq: cS >= 0 && r[cS] !== "" && r[cS] != null && Number.isFinite(seq) ? seq : null, comment: txt(cC), sheet: sh.name };
      n++;
    }
    info.push({ name: sh.name, count: n });
  }
  return { rows: out, sheets: info, title, rev, dup, skipped };
}

// plans = ใบหลักของโปรเจค (units) · releases = แถว Release ของโปรเจค (getReleasesFull) · units = QR แผง [{ id, release_id, unit_no }]
// logs = report_logs · ops = operations [{ name, op_type }] · links = report_assembly · bunks = bunk_board · shipDates = { "#BB04": "2026-10-29" }
export function buildSheetModel({ plans = [], releases = [], units = [], logs = [], ops = [], links = [], bunks = [], shipDates = {}, today = "", project = {}, sheet = null, packing = [] } = {}) {
  const opType = new Map((ops || []).map((o) => [String(o.name || "").trim(), String(o.op_type || "").toLowerCase()]));
  const rows = new Map();   // AK(addr) → แถว
  const get = (addr, unit) => { const k = AK(addr); let r = rows.get(k); if (!r) { r = { addr: String(addr).trim().toUpperCase(), unit: String(unit || "").trim().toUpperCase(), floor: "", elev: "", planned: false, ro: "", released: false, unitId: null, asm: "", glz: "", bunked: "", bunk: "", pos: "", seq: null, shipment: "", load: "", shipped: false, cancelled: false }; rows.set(k, r); } if (!r.unit && unit) r.unit = String(unit).trim().toUpperCase(); return r; };
  // 1) แผนแผง (ยอดที่ต้องผลิต) — ใบที่ยกเลิก / ที่อยู่ที่ยกเลิกด้วย Modify ไม่นับ
  for (const p of plans || []) {
    if (!p || p.status === "cancelled") continue;
    const cancelled = new Set();
    for (const m of p.mods || []) for (const it of m.items || []) if (it.type === "addr") cancelled.add(AK(it.code));
    for (const u of p.units || []) { if (!u || !u.addr) continue; const r = get(u.addr, u.unit); r.planned = true; if (!r.planRo && p.ro) r.planRo = String(p.ro).trim(); if (cancelled.has(AK(u.addr))) r.cancelled = true; if (u.floor) r.floor = normFloor(u.floor); }
  }
  // 2) ปล่อยแล้ว: แถว Release แผง → ที่อยู่ตามลำดับ QR (unit_no 1 = ที่อยู่แรกในหมายเหตุ)
  const relById = new Map(); const addrOfUnit = new Map();
  for (const r of releases || []) {
    if (!r || (r.part_master && r.part_master.kind) !== "panel" || r.mod_cancelled_at) continue;
    relById.set(r.id, r);
    addrsFromNote(r.note).forEach((a) => { const x = get(a, r.part_master.part_no); x.released = true; x.ro = String(r.release_order || "").trim(); });
  }
  for (const u of units || []) {
    const r = relById.get(u.release_id); if (!r) continue;
    const a = addrsFromNote(r.note)[(Number(u.unit_no) || 0) - 1]; if (!a) continue;
    const x = get(a, r.part_master.part_no); x.unitId = u.id; addrOfUnit.set(u.id, AK(a));
  }
  // 3) ประกอบเสร็จ / ติดกระจก (บันทึกจบงานของ QR แผง)
  for (const l of logs || []) {
    if (!l || (l.status && l.status !== "finished")) continue;
    const k = addrOfUnit.get(l.part_unit_id); if (!k) continue; const x = rows.get(k); const d = thaiDay(l.scanned_at); if (!d) continue;
    const op = String((l.operation && l.operation.name) ?? l.op_name ?? "").trim(); const ty = opType.get(op) || "";
    if (ty === "glazing") x.glz = minDay(x.glz, d); else if (ty === "panel" || (!ty && /แผง|panel/i.test(op))) x.asm = minDay(x.asm, d);
  }
  // 4) ลงบั้ง (ลิงก์แผง → บั้ง) — บั้งจริงที่ลง
  const bunkOfPart = new Map((bunks || []).map((b) => [NC(b.part_no), b]));
  for (const l of links || []) {
    if (!l || l.parent_kind !== "package") continue;
    const k = addrOfUnit.get(l.child_unit_id); if (!k) continue; const x = rows.get(k);
    x.bunked = minDay(x.bunked, thaiDay(l.recorded_at)); const b = bunkOfPart.get(NC(l.parent_no)); x.bunk = (b && b.bunk_no) || l.parent_no || x.bunk;
  }
  // 5) บั้ง / ตำแหน่ง / ลำดับตามแผน (manifest) · ชิป / วันโหลด จากแผนลงตู้
  // ลำดับติดตั้ง (install_seq) — แผนบั้งปัจจุบันไม่มี (no = ลำดับในบั้ง ไม่ใช่ลำดับติดตั้ง) → ว่าง
  const planOf = new Map();   // AK(addr) → { bunk, pos, seq }
  for (const b of bunks || []) for (const m of b.manifest || []) { const a = AK(m.address_seq); if (a && !planOf.has(a)) planOf.set(a, { bunk: b.bunk_no || b.part_no, pos: m.position || "", seq: m.install_seq ?? m.seq ?? null, plan: b.plan || null }); }
  const shipOfBunk = new Map((bunks || []).filter((b) => b.plan && b.plan.shipment).map((b) => [NC(b.bunk_no || b.part_no), b.plan.shipment]));
  for (const x of rows.values()) {
    const pl = planOf.get(AK(x.addr));
    if (pl) { if (!x.bunk) x.bunk = pl.bunk; if (NC(pl.bunk) === NC(x.bunk)) { x.pos = pl.pos; x.seq = pl.seq; } }
    const sh = x.bunk ? shipOfBunk.get(NC(x.bunk)) : ""; if (sh) { x.shipment = sh; x.load = (shipDates || {})[sh] || ""; x.shipped = !!(x.load && x.bunked && x.bunked <= x.load && (!today || x.load <= today)); }   // ลงบั้งหลังวันโหลด = ไม่ได้ไปกับชิปนั้น
    if (!x.floor) x.floor = addrInfo(x.addr).floor; x.elev = addrInfo(x.addr).elev;
  }
  // 5b) ★ 2026-12-07 ตารางแพ็กกิ้งที่บันทึกแล้ว (กล่องบั้งแผง: รายการ = ที่อยู่ + ตำแหน่ง) — ชนะไฟล์ที่นำเข้า / จัดอัตโนมัติ
  for (const b of packing || []) {
    if (!b || !b.box_no) continue;
    for (const it of b.items || []) {
      const x = it && it.addr ? rows.get(AK(it.addr)) : null; if (!x || x.bunk) continue;
      x.bunk = String(b.box_no).trim().toUpperCase(); x.pos = String(it.pos || "").trim().toUpperCase(); x.fromPacking = true;
      const sh = b.ship || shipOfBunk.get(NC(x.bunk)) || ""; if (sh) { x.shipment = sh; x.load = (shipDates || {})[sh] || ""; x.shipped = !!(x.load && x.bunked && x.bunked <= x.load && (!today || x.load <= today)); }
    }
  }
  // 6) ไฟล์ Build Sheet ที่นำเข้า (แถว LIB.bsheet) — บั้งจริงจากการสแกน / ใบบั้งชนะเสมอ · ที่อยู่ที่ไม่มีในใบหลัก = เพิ่มเป็นแถว (sheetOnly)
  for (const e of Object.values((sheet && sheet.rows) || {})) {
    if (!e || !e.addr) continue;
    const had = rows.has(AK(e.addr)); const x = get(e.addr, e.unit);
    if (!had) { x.sheetOnly = true; x.floor = addrInfo(x.addr).floor; x.elev = addrInfo(x.addr).elev; }
    if (e.comment) x.comment = e.comment;
    // ★ 2026-12-07 ทดลองลงข้อมูลจริง: บั้งล็อบบี้ "02-LO-248" เดิมได้ด้าน "LO" (เดาจากที่อยู่) แต่ไฟล์บอก Elevation = NORTH → ใช้ค่าในไฟล์
    if (e.elev) x.elev = elevCode(e.elev);
    if (!x.bunk && e.bunk) {
      x.bunk = e.bunk; x.pos = e.pos || ""; x.fromSheet = true; if (e.seq != null) x.seq = e.seq;
      const sh = shipOfBunk.get(NC(x.bunk)); if (sh) { x.shipment = sh; x.load = (shipDates || {})[sh] || ""; x.shipped = !!(x.load && x.bunked && x.bunked <= x.load && (!today || x.load <= today)); }
    } else if ((x.seq == null || x.seq === "") && e.seq != null) x.seq = e.seq;
  }
  const live = [...rows.values()].filter((x) => !x.cancelled);
  // ★ 2026-12-07 ผู้ใช้ "ทำไมไม่มีขนาด" (ตารางแพ็กกิ้ง) → ขนาดแผง กว้าง × สูง (มม.) จาก BOM แผงของใบหลัก (UNIT DIM ในแบบ / ปุ่ม "หาขนาดแผง")
  const sizes = {};
  for (const p of plans || []) { if (!p || p.status === "cancelled") continue; for (const [c, v] of Object.entries((p.bom && p.bom.panels) || {})) if (v && Number(v.w) > 0 && Number(v.h) > 0 && !sizes[c]) sizes[c] = { w: Number(v.w), h: Number(v.h) }; }
  const noSize = new Set();
  for (const x of live) { const k = x.unit ? findKey(sizes, x.unit) : null; if (k) { x.w = sizes[k].w; x.h = sizes[k].h; } else if (x.unit) noSize.add(x.unit); }
  autoBunks(live);
  const list = live.sort(buildRowCmp);
  // ต่อชั้น (Production Status) — ★ 2026-12-02 ผู้ใช้ "ทำไมไม่เหมือนเดิม": Bal to … ทุกช่อง = ยอดต้องผลิต (Qty of Unit Req) − ยอดของขั้นนั้น
  //   ตามไฟล์จริง Production Status Report Tower B L5: Req 123 · Ass'd 117 / Bal 6 · Glazed 117 / Bal 6 · Packed 117 / Bal 6 · Shipped 64 / Bal 59 (เดิมคิดเป็นขั้นก่อนหน้า − ขั้นนี้ ผิด)
  const fm = new Map();
  for (const x of list) {
    const f = x.floor || "-"; const e = fm.get(f) || fm.set(f, { floor: f, ros: new Set(), units: new Set(), req: 0, rel: 0, asm: 0, glz: 0, pack: 0, ship: 0 }).get(f);
    // ★ 2026-12-02 ผู้ใช้ "เบอร์ไม่มี": ชั้นที่ยังไม่ปล่อย ช่อง Release ว่าง → ใช้เลขใบหลัก (แบบไฟล์เดิม เลข Release ขึ้นตั้งแต่ยังไม่ปล่อย)
    if (x.ro || x.planRo) e.ros.add(x.ro || x.planRo); if (x.unit) e.units.add(x.unit.replace(/[-\s]*\d.*$/, "") || x.unit);   // "UA0123" → UA · "PUA-1001" → PUA
    e.req += 1; if (x.released) e.rel += 1; if (x.asm) e.asm += 1; if (x.glz) e.glz += 1; if (x.bunked) e.pack += 1; if (x.shipped) e.ship += 1;
  }
  const status = [...fm.values()].sort((a, b) => floorCmp(a.floor, b.floor)).map((e) => ({ floor: e.floor, ros: [...e.ros].sort().join(", "), unitCode: [...e.units].sort().join(", "), req: e.req, rel: e.rel, balRel: e.req - e.rel, asm: e.asm, balAsm: e.req - e.asm, glz: e.glz, balGlz: e.req - e.glz, pack: e.pack, balPack: e.req - e.pack, ship: e.ship, balShip: e.req - e.ship }));
  return { project: { code: project.code || "", name: project.name || "" }, today, rows: list, status, sizes, noSize: [...noSize].sort() };
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dmy = (d) => { const [y, m, dd] = String(d || "").split("-").map(Number); return y && m ? `${String(dd).padStart(2, "0")}-${MON[m - 1]}-${String(y).slice(2)}` : ""; };

// Excel: ชีต "Production Status" + 1 ชีตต่อชั้น (Build Sheet)
export function buildBuildSheetWorkbook(ExcelJS, model) {
  const wb = new ExcelJS.Workbook(); wb.creator = "Artclad Production";
  const thin = { style: "thin" }; const box = { top: thin, left: thin, bottom: thin, right: thin }; const bold = { bold: true };
  const head = (row) => { row.font = bold; row.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; row.height = 32; };
  // ── Production Status ──
  const ws = wb.addWorksheet("Production Status", { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.getCell("A1").value = `Project ${model.project.name || model.project.code}`; ws.getCell("A1").font = { bold: true, size: 13 };
  ws.getCell("A2").value = "Production Status Report (จากการสแกน QR)"; ws.getCell("A2").font = bold; ws.getCell("L2").value = `UPDATE : ${dmy(model.today)}`;
  const sh = ["Level / area", "Release", "Unit Code", "Qty of Unit Req", "Qty Issue Release", "Bal to Rel.", "Ass'd - (Qty)", "Bal to Ass'd", "Glazed (Qty)", "Bal to Glaze", "Packed (Qty)", "Bal to Pack", "Shipped Qty", "Bal to Ship"];
  ws.getRow(4).values = sh; head(ws.getRow(4));
  [12, 18, 10, 10, 10, 9, 10, 9, 10, 9, 10, 9, 10, 9].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  let ri = 5; const T = { req: 0, rel: 0, asm: 0, glz: 0, pack: 0, ship: 0 };
  for (const s of model.status) { ws.getRow(ri++).values = [fl2(s.floor), s.ros, s.unitCode, s.req, s.rel, s.balRel, s.asm, s.balAsm, s.glz, s.balGlz, s.pack, s.balPack, s.ship, s.balShip]; for (const k of Object.keys(T)) T[k] += s[k]; }
  ws.getRow(ri).values = ["TOTAL", "", "", T.req, T.rel, T.req - T.rel, T.asm, T.req - T.asm, T.glz, T.req - T.glz, T.pack, T.req - T.pack, T.ship, T.req - T.ship]; ws.getRow(ri).font = bold;
  for (let r = 4; r <= ri; r++) for (let c = 1; c <= sh.length; c++) { const cell = ws.getRow(r).getCell(c); cell.border = box; if (r > 4 && c >= 4) cell.numFmt = "#,##0"; }
  // ── Build Sheet ต่อชั้น ──
  const cols = ["Address #", "Unit #", "Floor", "Elevation", "Bunk #", "Bunk Position", "Install Sequence", "Unit QTY", "Unit Assembly (Date)", "Unit Glazing (Date)", "Unit Bunked (Date)", "Load Date", "Shipment Number", "NCR / Missing Material", "Comments"];
  const byFloor = new Map(); for (const x of model.rows) (byFloor.get(x.floor || "-") || byFloor.set(x.floor || "-", []).get(x.floor || "-")).push(x);
  const used = new Set(["PRODUCTION STATUS"]);
  for (const f of [...byFloor.keys()].sort(floorCmp)) {
    let name = String(f === "-" ? "No floor" : fl2(f)).replace(/[\\/?*[\]:]/g, "-").slice(0, 31); for (let i = 2; used.has(name.toUpperCase()); i++) name = `${name.slice(0, 27)} (${i})`; used.add(name.toUpperCase());
    const w = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    const xs = byFloor.get(f);
    w.getCell("A1").value = model.project.name || model.project.code; w.getCell("A1").font = bold;
    w.getCell("A2").value = "Build Sheet"; w.getCell("A2").font = bold; w.getCell("C2").value = dmy(model.today);
    // แถว 2: ยอดของแต่ละคอลัมน์วันที่ (แบบไฟล์เดิม: จำนวนแผง · ประกอบ · กระจก · ลงบั้ง · โหลด)
    w.getRow(2).getCell(8).value = xs.length; w.getRow(2).getCell(9).value = xs.filter((x) => x.asm).length; w.getRow(2).getCell(10).value = xs.filter((x) => x.glz).length;
    w.getRow(2).getCell(11).value = xs.filter((x) => x.bunked).length; w.getRow(2).getCell(12).value = xs.filter((x) => x.shipped).length;
    w.getRow(4).values = cols; head(w.getRow(4));
    [11, 9, 7, 9, 13, 8, 9, 6, 12, 12, 12, 11, 11, 14, 16].forEach((wd, i) => { w.getColumn(i + 1).width = wd; });
    let rr = 5;
    for (const x of xs) {
      w.getRow(rr++).values = [x.addr, x.unit, fl2(x.floor), elevName(x.elev), x.bunk, x.pos, x.seq ?? "", 1, dmy(x.asm), dmy(x.glz), dmy(x.bunked), x.shipped ? dmy(x.load) : "", x.shipped ? x.shipment : (x.shipment ? `(${x.shipment})` : ""), "", [x.comment || "", x.released ? "" : "ยังไม่ปล่อย", x.autoBunk ? "บั้ง / ตำแหน่งอัตโนมัติ (ยังไม่จัดบั้งจริง)" : ""].filter(Boolean).join(" · ")];
    }
    for (let r = 4; r < rr; r++) for (let c = 1; c <= cols.length; c++) w.getRow(r).getCell(c).border = box;
  }
  return wb;
}

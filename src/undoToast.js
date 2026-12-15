// undoToast.js — ลบทันที + ข้อความแจ้งพร้อมปุ่ม "ย้อน" (ตัวกลาง · open-questions #3 · 2026-12-15)
//   ใช้แทนการถามยืนยันกับของที่ย้อนได้และกดบ่อย (แถวที่ยังไม่บันทึก ฯลฯ) — ไม่เพิ่มคลิก
//   คู่กับ askConfirm (src/confirm.jsx) ซึ่งใช้กับของที่ลบแล้วกระทบมาก / ย้อนไม่ได้
//
// วิธีใช้:
//   removeWithUndo({ text: `ลบแถว ${code} แล้ว`, scope: "bom:" + planId, undo: () => { ...ใส่กลับ... } });
//   cancelUndo("bom:" + planId)   // บันทึก / ปิดหน้าต่าง / เปลี่ยนใบ → ปิดข้อความ + ปุ่มย้อนใช้ไม่ได้แล้ว
//
// กติกา (ผู้ใช้อนุมัติ 2026-12-15):
//   - undo ต้องเป็นฟังก์ชัน — ไม่ใช่ = โยน error ทันที (กันเรียกผิดแล้วปุ่มย้อนกดแล้วไม่เกิดอะไร)
//   - ปุ่ม "ย้อน" กดได้ครั้งเดียว แล้วข้อความปิดเอง (กันใส่ของกลับซ้ำ)
//   - ค้าง 8 วินาที · หมดเวลา / ปิด / cancelUndo = ย้อนไม่ได้แล้ว (Ctrl+Z ยังใช้ได้ตามปกติ)
//   - undo คืน false = ใส่กลับไม่ได้ (บริบทเปลี่ยน) · โยน error / คืน { ok:false, error } = แจ้ง error สีแดง
export const UNDO_TTL = 8000;

const live = new Map();   // id → { scope, used }
let seq = 0;

function emit(name, detail) {
  try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch { /* ไม่มี window */ }
}

export function removeWithUndo({ text, undo, scope = "", failText = "" } = {}) {
  if (typeof undo !== "function") throw new TypeError("removeWithUndo: ต้องส่งฟังก์ชัน undo");
  if (!text || typeof text !== "string") throw new TypeError("removeWithUndo: ต้องมีข้อความ (บอกชื่อของที่ลบ)");
  const id = `undo-${++seq}`;
  const ent = { scope: String(scope || ""), used: false };
  live.set(id, ent);
  const run = async () => {
    if (ent.used) return false;          // กดซ้ำ / กดหลังยกเลิก = ไม่ทำอะไร
    ent.used = true;
    live.delete(id);
    emit("mls-toast-close", { id });
    try {
      const r = await undo();
      if (r && r.ok === false) { emit("mls-toast", { text: `${failText || "ย้อนไม่สำเร็จ"}${r.error ? ": " + r.error : ""}`, tone: "error" }); return false; }
      return r !== false;
    } catch (e) {
      emit("mls-toast", { text: `${failText || "ย้อนไม่สำเร็จ"}: ${String((e && e.message) || e)}`, tone: "error" });
      return false;
    }
  };
  emit("mls-toast", { id, text, tone: "info", ttl: UNDO_TTL, action: { kind: "undo", run } });
  setTimeout(() => { if (live.get(id) === ent) { ent.used = true; live.delete(id); } }, UNDO_TTL + 50);
  return { id, run, cancel: () => cancelId(id) };
}

function cancelId(id) {
  const ent = live.get(id);
  if (ent) { ent.used = true; live.delete(id); }
  emit("mls-toast-close", { id });
}

// ปิดข้อความ "ย้อน" ของบริบทนี้ (ไม่ส่ง scope = ทุกอัน) — เรียกตอนบันทึก / ปิดหน้าต่าง / เปลี่ยนใบ / เปลี่ยนโปรเจค
export function cancelUndo(scope) {
  for (const [id, ent] of [...live]) if (scope == null || ent.scope === String(scope)) cancelId(id);
}

// ใส่ของกลับที่ตำแหน่งเดิม — clamp ตำแหน่ง (แถวอื่นถูกลบ / ย้ายไปแล้วก็ไม่พัง)
export function insertAt(arr, index, item) {
  const a = Array.isArray(arr) ? arr.slice() : [];
  const i = Math.max(0, Math.min(Number.isFinite(index) ? Math.trunc(index) : a.length, a.length));
  a.splice(i, 0, item);
  return a;
}
// ตำแหน่งเดิมจาก "เพื่อนบ้าน" ตอนลบ (แถวอื่นถูกลบ / ย้ายไปแล้วลำดับยังถูก):
//   เดิมเป็นแถวแรก = หัว · ยังมีแถวก่อนหน้าเดิม = ต่อหลังแถวนั้น · ยังมีแถวถัดไปเดิม = ก่อนแถวนั้น · ไม่เหลือทั้งคู่ = index (clamp)
//   near = { index, prev, next } (prev / next = ตัวระบุของแถวข้างเคียงตอนลบ · null = ไม่มี) · idOf = ดึงตัวระบุจากแถว
export function nearOf(arr, index, idOf = (x) => x) {
  const a = arr || [];
  return { index, prev: index > 0 ? idOf(a[index - 1]) : null, next: index + 1 < a.length ? idOf(a[index + 1]) : null };
}
export function insertNear(arr, item, near, idOf = (x) => x) {
  const a = Array.isArray(arr) ? arr : [];
  const find = (id) => (id == null ? -1 : a.findIndex((x) => idOf(x) === id));
  let i;
  if (near.prev == null) i = 0;
  else if (find(near.prev) >= 0) i = find(near.prev) + 1;
  else if (find(near.next) >= 0) i = find(near.next);
  else i = near.index;
  return insertAt(a, i, item);
}
// แบบ object (ลำดับ key = ลำดับที่แสดง) — key ซ้ำ = คืนของเดิม (ไม่ใส่ซ้ำ)
export function insertKeyAt(obj, near, key, val) {
  const src = obj || {};
  if (Object.prototype.hasOwnProperty.call(src, key)) return src;
  const nr = typeof near === "number" ? { index: near, prev: undefined, next: null } : near;
  const ent = nr.prev === undefined ? insertAt(Object.entries(src), nr.index, [key, val]) : insertNear(Object.entries(src), [key, val], nr, (e) => e[0]);
  return Object.fromEntries(ent);
}

// คืนหมวด Part ที่ลบ: ใส่หมวดกลับที่ตำแหน่งเดิม (ถ้ามีชื่อนี้แล้ว = ไม่ใส่ซ้ำ)
//   + คืนการจัดพาร์ทด้วยมือเฉพาะพาร์ทที่ยังไม่ถูกจัดใหม่ (จัดไปหมวดอื่นหลังลบแล้ว = เคารพค่าใหม่)
export function restoreGroup({ groups, catOv }, removed) {
  const name = removed.group && (removed.group.name || removed.group);
  const gs = groups || [];
  const has = gs.some((g) => (g.name || g) === name);
  const nextGroups = has ? gs : insertAt(gs, removed.index, removed.group);
  const nextOv = { ...(catOv || {}) };
  let back = 0;
  for (const [code, v] of Object.entries(removed.ov || {})) if (!(code in nextOv)) { nextOv[code] = v; back++; }
  return { partGroups: nextGroups, catOv: nextOv, back, already: has && !back };
}

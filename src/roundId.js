// client_id ของ 1 รอบสแกน (ขั้นหลัก + ขั้นที่ติ๊กร่วม): UUID v8 ที่ 34 ตัวแรกเหมือนกัน · 2 ตัวท้าย = ลำดับในรอบ (00–7f · 80–ff เป็นของฐาน)
//   ฐานใช้ผูกรอบโดยไม่ดูเวลา (_scan_rounds ใน go-live-4.sql) · เทส: test_sc_044
const isRound = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-8/i.test(id || "");

export function fillRoundIds(map, opIds, newId) {
  const out = { ...(map || {}) };
  const ids = Object.values(out).filter(Boolean);
  const mine = ids.filter(isRound);
  const old = ids.length > 0 && !mine.length;   // งานค้างจากเว็บรุ่นก่อน → รอบเดิมไม่มีรหัส ใช้แบบเดิมทั้งรอบ
  const id = newId();
  const base = mine.length ? mine[0].slice(0, 34) : id.slice(0, 14) + "8" + id.slice(15, 34);
  let n = mine.reduce((m, x) => Math.max(m, parseInt(x.slice(34), 16) + 1), 0);
  for (const op of opIds) {
    const k = String(op);
    if (!out[k]) out[k] = old ? newId() : base + (n++).toString(16).padStart(2, "0");
  }
  return out;
}

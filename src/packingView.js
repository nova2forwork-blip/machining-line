// หน้า Packing List — การ์ดขั้นงานของแท็บ Build sheet (นับ + กรองตาราง) · เทส: test_66_packing_page
// กดการ์ดขั้นไหน = เหลือเฉพาะแผงที่ "ยังไม่ถึง" ขั้นนั้น (ของที่ต้องตามต่อ) · ตัวเลขบนการ์ดนับตามชั้นที่เลือก ไม่ถูกตัวกรองนี้ตัดเอง

export const BS_STAGES = [
  { k: "released", th: "ปล่อยงาน", en: "Released", notTh: "ยังไม่ปล่อยงาน", notEn: "Not released" },
  { k: "asm", th: "ประกอบ", en: "Assembled", notTh: "ยังไม่ประกอบ", notEn: "Not assembled" },
  { k: "glz", th: "ติดกระจก", en: "Glazed", notTh: "ยังไม่ติดกระจก", notEn: "Not glazed" },
  { k: "bunked", th: "ลงบั้ง", en: "Bunked", notTh: "ยังไม่ลงบั้ง", notEn: "Not bunked" },
  { k: "shipped", th: "ชิปแล้ว", en: "Shipped", notTh: "ยังไม่ชิป", notEn: "Not shipped" },
];

export function bsStageCounts(rows = []) {
  const total = rows.length;
  return BS_STAGES.map((s) => {
    const done = rows.filter((x) => x && x[s.k]).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    return { k: s.k, done, left: total - done, pct, tone: !total || !done ? "zero" : done >= total ? "done" : "part" };
  });
}

export function bsStageRows(rows = [], stage = null) {
  if (!stage || !BS_STAGES.some((s) => s.k === stage)) return rows;
  return rows.filter((x) => x && !x[stage]);
}

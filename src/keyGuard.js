// การ์ดยืนยันแบบ guard (หน้าเครื่อง): ปุ่มที่กด → ต้องทำอะไร · แยกไว้เป็นฟังก์ชันล้วนให้เทสได้ · เทส: test_67_pack_unbuilt_confirm
// สแกนเนอร์แบบคีย์บอร์ดยิงตัวอักษรรัว ๆ ตามด้วย Enter ได้ตลอดเวลา → ต้องไม่ถูกนับเป็นคำตอบ และเตือนแค่ 1 ครั้งต่อการยิง 1 รอบ
export const STRAY_GAP_MS = 600;   // เงียบนานกว่านี้ = การยิงรอบใหม่ (เตือนอีกครั้ง)
export const SCAN_ENTER_MS = 300;  // Enter ที่ตามตัวอักษรมาติด ๆ = Enter ท้ายรหัสสแกน ไม่ใช่คนกด

// คืน { act: "cancel" | "swallow" | "pass", beep? } · lastStray = เวลาตัวอักษรหลงตัวล่าสุด (ms)
export function guardKeyAction(key, now, lastStray, { repeat = false, early = false } = {}) {
  if (key === "Escape") return { act: "cancel" };
  if (key === "Enter") return { act: repeat || early || now - lastStray < SCAN_ENTER_MS ? "swallow" : "cancel" };
  if (key && key.length === 1) return { act: "swallow", beep: now - lastStray > STRAY_GAP_MS };
  return { act: "pass" };
}

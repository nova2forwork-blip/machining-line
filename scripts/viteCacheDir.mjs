// ที่เก็บแคช dependency ของ vite dev server แยกต่อ "ตัวที่เปิดอยู่"
//   เปิด dev server หลายตัวพร้อมกัน (npm run dev · dev:https ให้แท็บเล็ต · ของเซสชันอื่น) แล้วใช้แคชที่เดียวกัน
//   → ตัวหนึ่งสร้างแคชใหม่ทับ อีกตัวยังชี้ไฟล์ชุดเก่า → 504 Outdated Optimize Dep (ตัวอ่าน QR หน้าเครื่องโหลดไม่ขึ้น)
//   แต่ละโหมดมีช่อง 0..7 · ช่องที่เจ้าของ (pid) ยังทำงานอยู่ = ข้าม · ช่องของตัวที่ปิดไปแล้ว = ใช้ซ้ำ (ไม่สร้างแคชใหม่ทุกครั้ง)
//   เทส: test_70_cam_qr_reader
import fs from "node:fs";
import path from "node:path";

export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

export function pickCacheDir(root, mode, pid = process.pid, alive = pidAlive) {
  const safe = String(mode || "dev").replace(/[^a-z0-9_-]/gi, "_");
  for (let i = 0; i < 8; i++) {
    const dir = path.join(root, "node_modules", ".vite-srv", `${safe}-${i}`);
    const lock = path.join(dir, ".owner");
    let owner = 0;
    try { owner = Number(fs.readFileSync(lock, "utf8")) || 0; } catch { /* ยังไม่มีเจ้าของ */ }
    if (owner && owner !== pid && alive(owner)) continue;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(lock, String(pid));
    return dir;
  }
  return path.join(root, "node_modules", ".vite-srv", `${safe}-${pid}`);
}

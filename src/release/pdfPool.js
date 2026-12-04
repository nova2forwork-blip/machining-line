// ★ 2026-12-04 กลุ่ม Web Worker อ่าน PDF พร้อมกันหลายไฟล์ (จำนวน = แกน CPU − 1 · สูงสุด 12)
//   readInPool(ArrayBuffer, ชื่อไฟล์) → [doc, …] (ไฟล์หลายหน้า = หลายแบบ) · worker ใช้ไม่ได้ (เบราว์เซอร์เก่า / โหลดไม่ขึ้น) → reject "NO_WORKER" ให้ผู้เรียกอ่านบนหน้าหลักแทน
const MAX = Math.max(1, Math.min((globalThis.__pdfPoolMax || 12), ((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4) - 1));
let workers = null; let broken = false; let seq = 0; let idleT = null;
const waiting = new Map();   // id → { resolve, reject }
const queue = [];            // งานที่ยังไม่ได้ส่ง

function spawn() {
  const w = new Worker(new URL("./pdfReadWorker.js", import.meta.url), { type: "module" });
  const slot = { w, busy: null, ready: false };
  w.onmessage = (e) => {
    const m = e.data || {};
    if (m.ready) { slot.ready = true; pump(); return; }
    const t = waiting.get(m.id); waiting.delete(m.id); slot.busy = null;
    if (t) { if (m.error) t.reject(new Error(m.error)); else t.resolve(m.docs || []); }
    pump();
  };
  w.onerror = (ev) => {
    if (ev && ev.preventDefault) ev.preventDefault();
    // worker โหลดไม่ขึ้น (ยังไม่ ready) = ใช้ worker ไม่ได้ทั้งหมด → ทุกงานกลับไปอ่านบนหน้าหลัก
    if (!slot.ready) { killAll(); return; }
    const t = slot.busy != null ? waiting.get(slot.busy) : null; if (t) { waiting.delete(slot.busy); t.reject(new Error((ev && ev.message) || "worker error")); }
    slot.busy = null; pump();
  };
  return slot;
}
function killAll() {
  broken = true;
  for (const s of workers || []) { try { s.w.terminate(); } catch { /* ignore */ } }
  workers = null;
  const err = new Error("NO_WORKER");
  for (const [, t] of waiting) t.reject(err); waiting.clear();
  while (queue.length) queue.shift().reject(err);
}
function pump() {
  if (!workers) return;
  // ว่างครบ 60 วินาที = ปิด worker ทั้งหมด (คืนหน่วยความจำ) · อ่านครั้งหน้าสร้างใหม่
  if (idleT) { clearTimeout(idleT); idleT = null; }
  if (!queue.length && workers.every((s) => s.busy == null)) idleT = setTimeout(() => { if (workers && !queue.length && workers.every((s) => s.busy == null)) { for (const s of workers) { try { s.w.terminate(); } catch { /* ignore */ } } workers = null; } }, 60000);
  for (const s of workers) {
    if (!s.ready || s.busy != null || !queue.length) continue;
    const job = queue.shift(); s.busy = job.id; waiting.set(job.id, job);
    try { s.w.postMessage({ id: job.id, buf: job.buf, name: job.name }); } catch (e) { waiting.delete(job.id); s.busy = null; job.reject(e); }
  }
}
// ชุดของตัวอ่าน (ใช้เป็นกุญแจที่จำผลอ่าน) — build จริง: รหัส build (vite.config.js define __BUILD_ID__ · build ใหม่ = จำใหม่หมด กันผลจากตัวอ่านเก่า) · dev: null (ไม่จำ)
// eslint-disable-next-line no-undef
export const READER_VER = import.meta.env && import.meta.env.DEV ? null : (typeof __BUILD_ID__ !== "undefined" ? __BUILD_ID__ : null);
export function poolSize() { return broken || typeof Worker === "undefined" ? 0 : MAX; }
export function readInPool(buf, name) {
  if (broken || typeof Worker === "undefined") return Promise.reject(new Error("NO_WORKER"));
  if (!workers) { try { workers = Array.from({ length: MAX }, spawn); } catch { killAll(); return Promise.reject(new Error("NO_WORKER")); } }
  return new Promise((resolve, reject) => { queue.push({ id: ++seq, buf, name, resolve, reject }); pump(); });
}

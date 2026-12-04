// ★ 2026-12-04 ผู้ใช้: "เพิ่มความเร็วการอ่าน ใบปะ pdf ให้เร็วขึ้น 10 เท่า" — ตัวอ่านแบบทำงานใน Web Worker (หลายตัวพร้อมกัน · ดู pdfPool.js)
//   หน้าจอไม่ค้างระหว่างอ่าน · แต่ละ worker อ่านทีละไฟล์ด้วยตัวอ่านเดียวกับเดิม (readShopPdfAll ใน releaseCore.js)
import * as pdfMod from "pdfjs-dist/build/pdf.min.js";
import * as workerMod from "pdfjs-dist/build/pdf.worker.min.js";
import { readShopPdfAll } from "./releaseCore.js";

const pick = (m, key) => (m && m[key] ? m : m && m.default && m.default[key] ? m.default : m && m.default ? m.default : m);
const pdfjsLib = pick(pdfMod, "getDocument");
if (!globalThis.pdfjsWorker) globalThis.pdfjsWorker = pick(workerMod, "WorkerMessageHandler");   // pdf.js ทำงานในตัว worker นี้เลย (ไม่สร้าง worker ซ้อน)

self.onmessage = async (e) => {
  const { id, buf: ab, name } = e.data || {};
  try {
    const buf = new Uint8Array(ab);
    const docs = await readShopPdfAll(pdfjsLib, buf, name);
    self.postMessage({ id, docs });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
self.postMessage({ ready: true });

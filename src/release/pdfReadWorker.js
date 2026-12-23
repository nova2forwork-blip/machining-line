// อ่าน PDF ใน Web Worker (หน้าจอไม่ค้าง · ดู pdfPool.js) · แต่ละ worker อ่านทีละไฟล์ด้วย readShopPdfAll ใน releaseCore.js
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

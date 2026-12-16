// สร้าง SVG ของ QR นอกเธรดหลัก (ป้ายหลักหมื่นใบ: ตัวเข้ารหัสใช้ CPU หนัก) · รับ [[id, value], …] ส่งกลับ [svg, …] ตามลำดับเดิม
import { qrSvgString } from "./qrSvgString.js";

self.onmessage = (e) => {
  const { job, items } = e.data;
  self.postMessage({ job, svgs: items.map(([id, value]) => qrSvgString(id, value)) });
};

// SVG ของ QR เป็นข้อความ (ไม่ผ่าน React DOM) — ใช้ตัวเข้ารหัส + path ของ qrcode.react ตัวเดียวกับการ์ดบนจอ
//   ข้อความต้องเหมือน outerHTML ของ <QRCodeSVG> ในหน้าจอทุกตัวอักษร · เทส: test_lblfit_005_qr_string_same_as_dom
import { QRCodeSVG } from "qrcode.react";

const ATTR = { shapeRendering: "shape-rendering" };
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function toHtml(el) {
  if (el == null || el === false) return "";
  const { children, ...props } = el.props || {};
  const attrs = Object.entries(props).filter(([, v]) => v != null && v !== false).map(([k, v]) => ` ${ATTR[k] || k}="${esc(v)}"`).join("");
  const kids = (Array.isArray(children) ? children : [children]).map(toHtml).join("");
  return `<${el.type}${attrs}>${kids}</${el.type}>`;
}

// QRCodeSVG (v3) เป็นฟังก์ชันล้วน ไม่มี hook จึงเรียกตรงได้นอก React
export function qrSvgString(id, value) {
  return toHtml(QRCodeSVG({ id, value, size: 82, fgColor: "#000000", bgColor: "#ffffff" }));
}

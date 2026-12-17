// กล้องหน้าเครื่อง (src/Station.jsx · CameraScan) กับกล้องจำลอง (canvas ที่วาด QR → captureStream)
//   mode "ok"   : ตัวอ่าน QR โหลดได้ → สแกนได้ตรงรหัส · ไม่มีกล่องเตือน
//   mode "fail" : jsqr โหลดไม่ขึ้น (ui_browser.mjs args.block) → กล่องเตือน TH + ปุ่มโหลดหน้าใหม่สูง ≥ 44px · ไม่มีอะไรถูกสแกน
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { CameraScan } from "/src/Station.jsx";
import { qrSvgString } from "/src/qrSvgString.js";

const CODE = "ZZTEST-CAM-0001";

async function fakeCamera() {
  const svg = qrSvgString("cam", CODE).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
  const img = new Image();
  await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); });
  const c = document.createElement("canvas"); c.width = 640; c.height = 480;
  const g = c.getContext("2d");
  const paint = () => { g.fillStyle = "#fff"; g.fillRect(0, 0, 640, 480); g.imageSmoothingEnabled = false; g.drawImage(img, 200, 120, 240, 240); requestAnimationFrame(paint); };
  paint();
  navigator.mediaDevices.enumerateDevices = async () => [];
  navigator.mediaDevices.getUserMedia = async () => c.captureStream(15);
}

const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

export async function run(args = {}) {
  const mode = args.mode || "ok";
  await fakeCamera();
  const host = document.createElement("div"); host.style.width = "768px"; document.body.appendChild(host);
  let got = null;
  createRoot(host).render(createElement(CameraScan, {
    onDecoded: (code) => { got = code; return true; }, onManualEntry: async () => ({}), onPickUnit: () => {}, busy: false, onClose: () => {},
  }));
  const box = () => host.querySelector(".stn-qr-fail");
  if (mode === "fail") {
    const shown = await until(box, 8000);
    const btn = box()?.querySelector("button");
    const h = btn ? btn.getBoundingClientRect().height : 0;
    const ok = shown && /โหลดตัวอ่าน QR ไม่สำเร็จ/.test(box().textContent) && btn?.textContent === "โหลดหน้าใหม่" && h >= 44 && got === null;
    return [{ name: "reader_fail_shows_warning", ok, info: { shown, btn: btn?.textContent, h, got } }];
  }
  const read = await until(() => got !== null, 8000);
  return [{ name: "reader_ok_scans_code", ok: read && got === CODE && !box(), info: { got, warn: !!box() } }];
}

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { pickCacheDir } from "./scripts/viteCacheDir.mjs";

// แยก vendor เป็นก้อนๆ เพื่อให้ browser cache แยกและโหลดขนาน:
//  - xlsx ถูก dynamic-import อยู่แล้ว (โหลดเฉพาะตอนนำเข้า Excel)
//  - qrcode/supabase แยกก้อน ทำให้หน้า Login เบาลง
// ★ 2026-10-15 ทดลองบนคอม: npm run dev -- --host + .env.local VITE_SUPABASE_URL=same-origin
//   → คำขอ API ผ่านพอร์ต 5173 แล้วส่งต่อไป Supabase ในเครื่อง (supabase start) · ไม่ต้องเปิดพอร์ต 54321 ให้วง LAN
//   (มีผลเฉพาะ dev server · build ขึ้น Vercel ไม่เกี่ยว)
const LOCAL_SUPABASE = process.env.LOCAL_SUPABASE_TARGET || "http://127.0.0.1:54321";
const devProxy = Object.fromEntries(
  ["/rest/v1", "/storage/v1", "/functions/v1", "/auth/v1"].map((p) => [p, { target: LOCAL_SUPABASE, changeOrigin: true }])
);
devProxy["/realtime/v1"] = { target: LOCAL_SUPABASE, changeOrigin: true, ws: true };

// ★ 2026-12-02 ทดสอบความเร็ว: ข้อมูลจาก Supabase ในเครื่องผ่าน proxy ไม่บีบอัด — รายการ Release 9,444 แถว = 6.2 MB ต่อการโหลด
//   (หลายหน้าโหลดชุดนี้) · gzip แล้วเหลือ ~1/10 → บีบอัดคำตอบ /rest/v1 ก่อนส่งให้เครื่องในวง (ใช้ zlib ของ node ไม่เพิ่มแพ็กเกจ)
//   ข้าม: เบราว์เซอร์ไม่รับ gzip · ต้นทางบีบอัดมาแล้ว · HEAD / 204 / 304
function gzipApi(req, res, next) {
  if (!String(req.url || "").startsWith("/rest/v1") || !/gzip/.test(String(req.headers["accept-encoding"] || ""))) return next();
  const write = res.write.bind(res), end = res.end.bind(res);
  let gz = null;
  const start = () => {
    if (gz !== null) return;
    if (req.method === "HEAD" || res.statusCode === 204 || res.statusCode === 304 || res.getHeader("content-encoding")) { gz = false; return; }
    res.removeHeader("content-length"); res.setHeader("content-encoding", "gzip"); res.setHeader("vary", "Accept-Encoding");
    gz = zlib.createGzip({ level: 6 }); gz.on("data", (c) => write(c)); gz.on("end", () => end());
  };
  res.write = (chunk, enc, cb) => { start(); if (!gz) return write(chunk, enc, cb); gz.write(chunk, typeof enc === "string" ? enc : undefined, typeof enc === "function" ? enc : cb); return true; };
  res.end = (chunk, enc, cb) => {
    start(); if (!gz) return end(chunk, enc, cb);
    if (typeof chunk === "function") { cb = chunk; chunk = null; } else if (typeof enc === "function") { cb = enc; enc = undefined; }
    if (cb) gz.on("end", cb);
    if (chunk) gz.end(chunk, enc); else gz.end();
    return res;
  };
  next();
}
const gzipApiPlugin = { name: "gzip-api", configureServer: (s) => { s.middlewares.use(gzipApi); }, configurePreviewServer: (s) => { s.middlewares.use(gzipApi); } };

// ★ 2026-10-26 npm run dev:https (= vite --host --mode https) → เปิดแบบ https ใบรับรองทำเอง
//   ให้ iPad/แท็บเล็ตในวง LAN ใช้ได้ (Chrome บน iPad บังคับ https · กล้องสแกน QR ใช้ได้เฉพาะ https)
//   ครั้งแรกเบราว์เซอร์จะเตือน "ไม่ปลอดภัย" → กด แสดงรายละเอียด/ขั้นสูง → เข้าชมเว็บไซต์ · ไม่มีผลกับ build/Vercel
// dev server หลายตัวพร้อมกัน = แคช dependency คนละที่ (กันแคชชนกันจน 504 Outdated Optimize Dep) · build / preview ไม่ใช้
//   jsqr ถูก import ตอนเปิดกล้องเท่านั้น → เตรียมไว้ตั้งแต่เปิดเซิร์ฟเวอร์ ไม่ต้องสร้างแคชใหม่กลางทาง · เทส: test_70_cam_qr_reader
const ROOT = fileURLToPath(new URL(".", import.meta.url));
export default defineConfig(async ({ mode, command, isPreview }) => ({
  ...(command === "serve" && !isPreview ? { cacheDir: pickCacheDir(ROOT, mode) } : {}),
  optimizeDeps: { include: ["jsqr"] },
  plugins: [react(), gzipApiPlugin, ...(mode === "https" ? [(await import("@vitejs/plugin-basic-ssl")).default()] : [])],
  server: { proxy: devProxy },
  // ★ 2026-12-04 รหัส build — ผลอ่าน PDF ที่จำไว้ในเครื่อง (src/release/readCache.js) ผูกกับ build · build ใหม่ = อ่านใหม่ (กันผลจากตัวอ่านเก่า)
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  // ★ 2026-12-02 ผู้ใช้: "ลองของจริง แล้วเครื่องอื่นใช้มันช้า" — dev server ส่งโค้ดดิบให้ทุกเครื่อง (App.jsx 6 MB ต่อการโหลด + React โหมด dev)
  //   npm run lan = build แล้วเปิดตัวที่ build แล้ว (บีบอัด ~0.35 MB) ที่พอร์ตเดิม 5173 · ต่อ Supabase ในเครื่องผ่าน proxy เดียวกัน
  preview: { proxy: devProxy },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom"],
          qr: ["qrcode.react", "jsqr"],
          supabase: ["@supabase/supabase-js"],
        },
      },
    },
  },
}));

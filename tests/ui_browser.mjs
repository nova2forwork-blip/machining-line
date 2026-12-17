// เปิดหน้าเปล่าบนเว็บ dev ในเครื่อง แล้ว import โมดูลเทส (ผ่าน Vite) เรียก run() — คอมโพเนนต์จริง ข้อมูลจำลอง ไม่แตะฐาน
// ใช้ (pytest เรียก): node tests/ui_browser.mjs <base url> <path ของโมดูล เช่น /tests/browser/undo_cases.jsx>
//        node tests/ui_browser.mjs <base> <module> '<JSON args>'   (args.session → localStorage mls-session)
//   พิมพ์ JSON บรรทัดสุดท้าย: { ok, out: [{ name, ok, info }], console: [error ในหน้า] }
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function need(name) {
  for (const base of [path.join(ROOT, "package.json"), path.join(ROOT, ".sim", "package.json")]) {
    try { return createRequire(base)(name); } catch { /* ลองที่ถัดไป */ }
  }
  console.log(JSON.stringify({ skip: `ไม่มีแพ็กเกจ ${name}` }));
  process.exit(0);
}
const { chromium } = need("playwright");
const [base, mod, argJson] = process.argv.slice(2);
const args = argJson ? JSON.parse(argJson) : {};   // ส่งให้ run(args) · args.session = ใส่เป็น mls-session ก่อนโหลด
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) { console.log(JSON.stringify({ error: "ใช้ได้เฉพาะเว็บในเครื่อง" })); process.exit(1); }
const browser = await chromium.launch();
const errs = [];
try {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  if (args.session) await ctx.addInitScript((v) => { try { localStorage.setItem("mls-session", v); } catch { /* ignore */ } }, JSON.stringify(args.session));
  const page = await ctx.newPage();
  // args.block = รูปแบบ URL ที่ให้โหลดไม่ได้ (จำลองไฟล์หาย / เซิร์ฟเวอร์ตอบ error) เช่น ["**/jsqr.js*"]
  for (const pat of args.block || []) await page.route(pat, (rt) => rt.abort());
  page.on("pageerror", (e) => { if (!/WebSocket/i.test(String(e))) errs.push(String(e).slice(0, 300)); });
  // ตัด error ของ HMR (websocket ของ Vite) — ไม่ใช่ของแอป
  page.on("console", (m) => { if (m.type() === "error" && !/WebSocket|\[vite\]/i.test(m.text())) errs.push(m.text().slice(0, 300)); });
  await page.route("**/__ui_test__", (rt) => rt.fulfill({ contentType: "text/html", body: "<!doctype html><meta charset=utf-8><title>ui test</title><body></body>" }));
  await page.goto(base + "/__ui_test__", { waitUntil: "domcontentloaded" });
  // React dev ต้องมี preamble ของ @vitejs/plugin-react ก่อนโหลด .jsx
  await page.addScriptTag({ type: "module", content: `import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (t) => t; window.__vite_plugin_react_preamble_installed__ = true;` });
  const out = await page.evaluate(async ([m, a]) => (await import(m)).run(a), [mod, args]);
  console.log(JSON.stringify({ ok: true, out, console: errs }));
} catch (e) {
  console.log(JSON.stringify({ error: String((e && e.stack) || e).slice(0, 1200), console: errs }));
} finally {
  await browser.close();
}

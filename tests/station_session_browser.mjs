// เปิดหน้าเครื่องจริง (/station · Station.jsx ทั้งแอป) บนเว็บ dev ในเครื่อง แล้วดูว่าหน้าเครื่องทำอย่างไรเมื่อ session ถูกแทน / บัญชีถูกปิด
//   (ต่างจาก queue_browser.mjs ที่โหลดแค่โมดูลคิว — ตัวนี้ต้องมีตัวฟัง heartbeat / mls-session-invalid ของหน้าเครื่องจริง)
// ใช้ (pytest เรียก): node tests/station_session_browser.mjs <ไฟล์ JSON>   → พิมพ์ JSON ผลลัพธ์บรรทัดสุดท้าย
//   JSON = { base, profile, steps: [{ op, ... }] }  · profile = โฟลเดอร์โปรไฟล์เบราว์เซอร์ (คิวในเครื่องอยู่ข้ามรอบ → แก้ฐานระหว่างรอบได้)
//   op: open {session} (ตั้ง session ในเครื่องแล้วเปิด /station) | reload | offline | online | block (ตัดคำขอ record_machine_work)
//       | unblock | work {args} (recordMachineWork ของแอป) | invalid (ยิง mls-session-invalid แบบที่ฟังก์ชันเรียกสดยิง)
//       | wait {ms} | state → { queue, session (ยังล็อกอินอยู่ไหม), notice (ข้อความที่หน้าเครื่องฝากให้หน้าล็อกอิน) }
// ต้องมี: dev server (npm run dev:https) + supabase start · playwright (ใน .sim/node_modules หรือ node_modules)
import fs from "node:fs";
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
const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const host = new URL(job.base).hostname;
if (!["localhost", "127.0.0.1"].includes(host)) { console.log(JSON.stringify({ error: `ใช้ได้เฉพาะเว็บในเครื่อง — ได้ ${host}` })); process.exit(1); }

const out = [];
const BLOCK = "**/rest/v1/rpc/record_machine_work";
const blocker = (rt) => rt.abort("internetdisconnected");
let ctx = null;
try {
  ctx = await chromium.launchPersistentContext(job.profile, { ignoreHTTPSErrors: true });
  // ข้อความที่หน้าเครื่องฝากให้หน้าล็อกอิน: จดไว้ตอนฝาก (หน้าล็อกอินหยิบแล้วลบทันที · dev ที่ StrictMode เรนเดอร์ 2 รอบจะไม่เห็นบนจอ)
  await ctx.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === "mls-login-notice") set.call(localStorage, "__s2_notice", v); return set.call(this, k, v); };
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.route("**/__station_test__", (rt) => rt.fulfill({ contentType: "text/html", body: "<!doctype html><title>station test</title>" }));
  const mls = () => page.evaluate(async () => { window.__mls = await import("/src/supabase.js"); });
  for (const st of job.steps) {
    let r = null;
    if (st.op === "open") {
      await page.goto(job.base + "/__station_test__", { waitUntil: "domcontentloaded" });
      await page.evaluate((s) => { localStorage.setItem("mls-session", JSON.stringify(s)); localStorage.removeItem("__s2_notice"); }, st.session);
      await page.goto(job.base + "/station", { waitUntil: "domcontentloaded" });
      await mls();
      await page.waitForTimeout(st.settle ?? 2500);
    } else if (st.op === "reload") {
      await page.reload({ waitUntil: "domcontentloaded" });
      await mls();
      await page.waitForTimeout(st.settle ?? 2500);
    } else if (st.op === "offline") await ctx.setOffline(true);
    else if (st.op === "online") { await ctx.setOffline(false); await page.waitForTimeout(st.settle ?? 2500); }
    else if (st.op === "block") await page.route(BLOCK, blocker);
    else if (st.op === "unblock") await page.unroute(BLOCK, blocker);
    else if (st.op === "work") r = await page.evaluate((a) => window.__mls.recordMachineWork(a), st.args);
    else if (st.op === "invalid") { await page.evaluate(() => window.dispatchEvent(new Event("mls-session-invalid"))); await page.waitForTimeout(st.settle ?? 2500); }
    else if (st.op === "wait") await page.waitForTimeout(st.ms || 1000);
    else if (st.op === "state") {
      r = await page.evaluate(() => ({
        queue: JSON.parse(localStorage.getItem("mls-scan-queue") || "[]").length,
        session: !!localStorage.getItem("mls-session"),
        notice: localStorage.getItem("__s2_notice") || "",
      }));
    }
    out.push({ op: st.op, r });
  }
  console.log(JSON.stringify({ ok: true, out }));
} catch (e) {
  console.log(JSON.stringify({ error: String((e && e.stack) || e).slice(0, 800), out }));
} finally {
  if (ctx) await ctx.close();
}

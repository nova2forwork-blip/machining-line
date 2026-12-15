// เปิดแท็บเล็ตจำลองหลายเครื่อง (browser context แยก = localStorage แยก) บนเว็บ dev ในเครื่อง แล้วเรียกโค้ดคิวจริงของแอป
//   (src/supabase.js ผ่าน Vite: await import("/src/supabase.js")) — ทดสอบคิวออฟไลน์ / ซิงค์ ทั้งทาง ไม่ใช่แค่ RPC
// ใช้ (pytest เรียก): node tests/queue_browser.mjs <ไฟล์ JSON>   → พิมพ์ JSON ผลลัพธ์บรรทัดสุดท้าย
//   JSON = { base, devices: [{ session: {...mls-session}, }], steps: [{ dev, op, ... }] }
//   op: offline | online | batch (recordAssemblyBatch) | work (recordMachineWork · #5) | flush | ack (รับทราบรายการชน) | state (คิว / ซิงค์ไม่สำเร็จ / ชนกับเครื่องอื่น)
//   mod: path ของโมดูลคิวที่จะโหลด (ตั้งต้น /src/supabase.js) — ใช้ลองโค้ดเว็บรุ่นที่แช่แข็งกับฐานรุ่นใหม่ (ถอยกลับ)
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

const browser = await chromium.launch();
const out = [];
try {
  const devs = [];
  for (const d of job.devices) {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    await ctx.addInitScript((s) => { try { localStorage.setItem("mls-session", JSON.stringify(s)); } catch { /* ignore */ } }, d.session);
    const page = await ctx.newPage();
    // หน้าเปล่าบน origin ของเว็บ (ไม่โหลดตัวแอป — มีแค่โมดูลคิว) · localStorage ของ context นี้ = แท็บเล็ตเครื่องหนึ่ง
    await page.route("**/__queue_test__", (rt) => rt.fulfill({ contentType: "text/html", body: "<!doctype html><title>queue test</title>" }));
    await page.goto(job.base + "/__queue_test__", { waitUntil: "domcontentloaded" });
    await page.evaluate(async (m) => { window.__mls = await import(m); }, job.mod || "/src/supabase.js");   // mod = โค้ดรุ่นอื่น (เช่น เว็บที่แช่แข็ง)
    devs.push({ ctx, page });
  }
  for (const st of job.steps) {
    const { ctx, page } = devs[st.dev];
    let r = null;
    if (st.op === "offline") await ctx.setOffline(true);
    else if (st.op === "online") await ctx.setOffline(false);
    else if (st.op === "batch") r = await page.evaluate((a) => window.__mls.recordAssemblyBatch(a), st.args);
    else if (st.op === "work") r = await page.evaluate((a) => window.__mls.recordMachineWork(a), st.args);
    else if (st.op === "flush") {   // ส่งจนคิวว่าง (หรือ 10 วิ) — ตัวจับ "online" ของแอปอาจกำลังส่งอยู่แล้ว
      r = await page.evaluate(async () => {
        for (let i = 0; i < 30; i++) {
          await window.__mls.flushScanQueue();
          if (!JSON.parse(localStorage.getItem("mls-scan-queue") || "[]").length) return i + 1;
          await new Promise((ok) => setTimeout(ok, 350));
        }
        return -1;
      });
    }
    else if (st.op === "ack") r = await page.evaluate(() => { window.__mls.clearSyncConflicts(); return true; });   // กด "รับทราบ" บนแท็บเล็ต
    else if (st.op === "state") {
      r = await page.evaluate(() => ({
        queue: JSON.parse(localStorage.getItem("mls-scan-queue") || "[]").length,
        rejected: JSON.parse(localStorage.getItem("mls-scan-rejected") || "[]").map((x) => x.reason),
        conflicts: (window.__mls.listSyncConflicts ? window.__mls.listSyncConflicts() : []).map((c) => ({ qr: c.qr, reason: c.reason, box: c.box, holder: c.holder && c.holder.box, machine: c.holder && c.holder.machine, kind: c.kind || null })),
      }));
    }
    out.push({ dev: st.dev, op: st.op, r });
  }
  console.log(JSON.stringify({ ok: true, out }));
} catch (e) {
  console.log(JSON.stringify({ error: String((e && e.stack) || e).slice(0, 800), out }));
} finally {
  await browser.close();
}

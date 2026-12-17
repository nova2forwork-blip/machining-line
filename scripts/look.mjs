// npm run look — เปิดแอปในเครื่องนี้ ถ่ายภาพหน้าจอหลายขนาด แล้ววัดปัญหาหน้าตาแบบเดิมทุกครั้ง (สั่งซ้ำได้ เทียบก่อน/หลังได้)
//
// ใช้:
//   npm run look -- <หน้า> <ชื่อชุด> [ตัวเลือก]
//     หน้า  = path ของแอป เช่น /  /station  /dashboard  (หรือ url เต็มของเครื่องนี้)
//   npm run look -- all <ชื่อชุด>          ชุดมาตรฐาน: ทุกเมนูหน้าออฟฟิศ + จอ TV + หน้าเครื่อง (login)
//   npm run look -- smoke <ชื่อชุด>        ชุดเล็ก 4 หน้า (ใช้ใน npm run verify)
//   npm run look -- all หลังแก้ --compare=ก่อนแก้   เทียบกับชุดที่ถ่ายไว้ก่อน (ตัวเลข + ภาพคู่ ก่อน|หลัง)
//
// ตัวเลือก:
//   --tab=release          หน้าออฟฟิศ: เปิดเมนูนี้ (projects release labels report verify packing daily machines parts machinereports materials setup)
//   --click="fill:<selector>|ข้อความ"  พิมพ์ลงช่อง (เช่น ช่องค้นหา) ตามลำดับเดียวกับคลิก
//   --click="select:<selector>|ข้อความ"  เลือกตัวเลือกใน <select> ที่มีข้อความนี้ (เช่น เลือกโปรเจค)
//   --click="text=xxx"     คลิกตามลำดับหลังหน้าโหลด (ใส่ได้หลายครั้ง · selector แบบ Playwright)
//   --machine=CT-001       หน้าเครื่อง: ล็อกอินเป็นพนักงานชั่วคราวของเครื่องนั้น (ไม่ใส่ = ถ่ายแค่หน้า login)
//   --only=desktop,ipad    เลือกขนาด (desktop 1440 · ipad 1180 · ipadv = iPad แนวตั้ง 820 · mobile 390)
//   --wait=3000            รอหลังโหลด / หลังคลิก (ms) · --full ถ่ายทั้งหน้า · --dark ธีมมืด (night) · --lang=en
//   --role=admin           บทบาทบัญชีชั่วคราวของหน้าออฟฟิศ (ตั้งต้น admin — เห็นทุกเมนู)
//   --compare=<ชุดเดิม>    เทียบผลกับชุดเดิม
//   --eval="<js>"          รัน JS ในหน้าหลังคลิก ก่อนถ่าย (หลายครั้งได้ · เช่น ส่ง event mls-toast ถ่ายข้อความแจ้ง) — ห้ามใช้บันทึก / ลบ
//   --ls="<key>|<ค่า>"     ใส่ localStorage ก่อนโหลด (หลายครั้งได้ · เช่น --ls='mls-sync-conflicts|[...]' ถ่ายหน้าเครื่องตอนมีรายการชน)
//   --css="<css>"          ใส่ CSS ชั่วคราวก่อนถ่าย / วัด (ลองหน้าตาโดยไม่แก้ไฟล์ · ใช้พิสูจน์ว่าการวัดจับได้)
//
// วัด: ล้นจอ · ปุ่ม < 44px / < 32px (นับพื้นที่แตะ ::before/::after) · พื้นที่แตะทับกัน (จิ้ม 9 จุดในปุ่ม ดูว่าเบราว์เซอร์ส่งให้ปุ่มอื่น
//      ที่กล่องตัวเองไม่ครอบจุดนั้นไหม = พื้นที่แตะที่ขยายออกทับปุ่มข้างๆ · เฉพาะส่วนที่อยู่ในจอ) · ข้อความล้น · NaN · console error · request พัง
// ผล: .sim/look/<ชื่อชุด>/<หน้า>-<ขนาด>.png + report.json + summary.md  (.sim ไม่ขึ้น git — ภาพอาจมีข้อมูลจริง)
//
// ความปลอดภัย:
//   - เปิดได้เฉพาะเว็บในเครื่องนี้ (localhost / 127.0.0.1 / ชื่อเครื่องนี้) — ไม่ยอมเปิดเว็บจริงบน Vercel
//   - บัญชีชั่วคราวสร้างใน Supabase ในเครื่อง (ต่อได้เฉพาะ 127.0.0.1 / localhost) และลบทิ้งตอนจบเสมอ
//   - ห้ามใช้ --click กดสแกน / บันทึก / ลบ (จะเกิดข้อมูลค้าง)
// ต้องมี: dev server (npm run dev หรือ dev:https) + supabase start · playwright + pg (ใน .sim/node_modules หรือ node_modules)
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function need(name) {
  for (const base of [path.join(ROOT, "package.json"), path.join(ROOT, ".sim", "package.json")]) {
    try { return createRequire(base)(name); } catch { /* ลองที่ถัดไป */ }
  }
  console.error(`ไม่พบแพ็กเกจ ${name} — ติดตั้งใน .sim:  cd .sim && npm install ${name}${name === "playwright" ? " && npx playwright install chromium" : ""}`);
  process.exit(2);
}
const { chromium } = need("playwright");
const pg = need("pg");

// ── อาร์กิวเมนต์ ──
const argv = process.argv.slice(2);
const pos = argv.filter((a) => !a.startsWith("--"));
const opt = (k, d) => { const a = argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const flag = (k) => argv.includes(`--${k}`);
const clicks = argv.filter((x) => x.startsWith("--click=")).map((x) => x.slice(8));
if (pos.length < 2) {
  console.log("ใช้: npm run look -- <หน้า|all> <ชื่อชุด> [--tab=…] [--click=…] [--machine=CT-001] [--only=desktop,ipad] [--compare=<ชุดเดิม>]");
  console.log("ตัวอย่าง: npm run look -- all ก่อนแก้   ·   npm run look -- / release-หลัง --tab=release --compare=release-ก่อน");
  process.exit(1);
}
// Git Bash แปลง /station → C:/Program Files/Git/station เอง — แปลงกลับ
const target = pos[0].replace(/^[A-Za-z]:[\\/](?:.*?[\\/])?Git(?:[\\/]|$)/i, "/");
const setName = pos[1].replace(/[^\w฀-๿.-]+/g, "_");
const WAIT = +opt("wait", target === "all" ? 2500 : 3000);
const OFFICE_ROLE = opt("role", "admin");
const MACHINE = opt("machine", "");
const COMPARE = opt("compare", "");
const OUT_ROOT = path.join(ROOT, ".sim", "look");
const outDir = path.join(OUT_ROOT, setName);

const SIZES = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "ipad", viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: false,
    userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" },
  { name: "ipadv", viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: false,
    userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" },
  { name: "mobile", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" },
];
const FLOOR_RE = /^\/(station|assembly|panel|packing|packing-panel|packing-site|glazing)(\/|$)/i;
const OFFICE_TABS = ["projects", "release", "labels", "report", "verify", "packing", "daily", "machines", "parts", "machinereports", "materials", "setup"];

// ── รายการหน้าที่จะถ่าย ──
//   หน้าออฟฟิศ = desktop + ipad (หัวหน้าเปิดบน iPad ด้วย) · หน้าเครื่อง = ipad + mobile · จอ TV = desktop
function plan() {
  const only = opt("only") ? opt("only").split(",") : null;
  const pick = (names) => SIZES.filter((s) => (only ? only : names).includes(s.name));
  if (target === "all") {
    const shots = OFFICE_TABS.map((t) => ({ id: `office-${t}`, path: "/", tab: t, sizes: pick(["desktop", "ipad"]) }));
    shots.push({ id: "dashboard", path: "/dashboard", sizes: pick(["desktop"]) });
    shots.push({ id: MACHINE ? `station-${MACHINE}` : "station-login", path: "/station", machine: MACHINE, sizes: pick(["ipad", "mobile"]) });
    return shots;
  }
  if (target === "smoke") {   // ชุดเล็กสำหรับ npm run verify: หน้าหลักออฟฟิศ + Release + จอ TV + หน้าเครื่อง
    return [
      { id: "office-projects", path: "/", tab: "projects", sizes: pick(["desktop"]) },
      { id: "office-release", path: "/", tab: "release", sizes: pick(["desktop"]) },
      { id: "dashboard", path: "/dashboard", sizes: pick(["desktop"]) },
      { id: MACHINE ? `station-${MACHINE}` : "station-login", path: "/station", machine: MACHINE, sizes: pick(["ipad"]) },
    ];
  }
  const p = /^https?:/i.test(target) ? new URL(target).pathname : (target.startsWith("/") ? target : "/" + target);
  const tab = opt("tab", "");
  const id = (p === "/" ? "office" : p.replace(/^\/|\/$/g, "").replace(/\//g, "_")) + (tab ? "-" + tab : "");
  return [{ id, path: p, tab, machine: MACHINE, clicks, sizes: pick(["desktop", "ipad", "mobile"]) }];
}

// ── เว็บในเครื่องนี้เท่านั้น ──
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", os.hostname().toLowerCase()]);
function assertLocal(u, what) {
  const h = new URL(u).hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(h) && !h.endsWith(".localhost")) {
    console.error(`${what} ต้องอยู่ในเครื่องนี้ (localhost / ${os.hostname()}) — ได้ ${h} · npm run look ห้ามเปิดเว็บจริง`);
    process.exit(2);
  }
}
// ใบรับรอง dev ของ vite เป็นแบบเซ็นเอง → ข้ามการตรวจใบรับรองเฉพาะคำขอนี้ (localhost เท่านั้น)
function probe(u) {
  return new Promise((ok) => {
    const mod = u.startsWith("https:") ? https : http;
    const req = mod.get(u, { rejectUnauthorized: false, timeout: 2500 }, (r) => { r.resume(); ok(r.statusCode < 400); });
    req.on("error", () => ok(false)); req.on("timeout", () => { req.destroy(); ok(false); });
  });
}
async function findBase() {
  if (/^https?:/i.test(target)) { assertLocal(target, "url"); return new URL(target).origin; }
  const cands = [process.env.LOOK_URL, "https://localhost:5173", "http://localhost:5173", "https://localhost:5174", "http://localhost:5175"].filter(Boolean);
  for (const c of cands) {
    assertLocal(c, "LOOK_URL");
    if (await probe(c)) return c.replace(/\/$/, "");
  }
  console.error(`ไม่พบ dev server ที่ ${cands.join(" / ")} — เปิดด้วย npm run dev:https (หรือตั้ง LOOK_URL)`);
  process.exit(2);
}

// ── บัญชีชั่วคราวใน Supabase เครื่องนี้ ──
//   ค่าตั้งต้น = ค่ามาตรฐานของ supabase start (ไม่ใช่รหัสของเว็บจริง) · เปลี่ยนได้ด้วย LOOK_DB_URL แต่ต้องเป็น 127.0.0.1 / localhost
const DB_URL = process.env.LOOK_DB_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
let db = null;
const accounts = new Map();   // role|machine → { code, pw }
async function tempAccount(role, machineCode) {
  const key = role + "|" + (machineCode || "");
  if (accounts.has(key)) return accounts.get(key);
  if (!db) {
    const h = new URL(DB_URL.replace(/^postgresql:/, "http:")).hostname;
    if (!["127.0.0.1", "localhost"].includes(h)) { console.error(`LOOK_DB_URL ต้องเป็น Supabase ในเครื่อง (127.0.0.1) — ได้ ${h}`); process.exit(2); }
    db = new pg.Client(DB_URL);
    try { await db.connect(); } catch (e) { console.error("ต่อ Supabase ในเครื่องไม่ได้ (supabase start แล้วหรือยัง?):", e.message); process.exit(2); }
  }
  let machineId = null;
  if (machineCode) {
    machineId = (await db.query("select id from machines where code=$1", [machineCode])).rows[0]?.id;
    if (!machineId) throw new Error(`ไม่พบเครื่องรหัส ${machineCode} ในฐานข้อมูลเครื่องนี้`);
  }
  const code = "TMP-LOOK-" + crypto.randomBytes(3).toString("hex");
  const pw = crypto.randomBytes(9).toString("base64url");
  await db.query("insert into employees(code,name,role,active,password_hash,multi_session,machine_id) values($1,'ทดสอบหน้าตา (npm run look)',$3,true,extensions.crypt($2,extensions.gen_salt('bf',10)),true,$4)",
    [code, pw, role, machineId]);
  const a = { code, pw };
  accounts.set(key, a);
  return a;
}
async function cleanup() {
  if (!db) return;
  for (const a of accounts.values()) {
    try {
      const id = (await db.query("select id from employees where code=$1", [a.code])).rows[0]?.id;
      if (!id) continue;
      await db.query("delete from sessions where employee_id=$1", [id]);
      await db.query("delete from audit_log where actor_id=$1", [id]);
      await db.query("delete from employees where id=$1", [id]);
    } catch (e) { console.log("⚠ ลบบัญชีชั่วคราวไม่สำเร็จ:", a.code, e.message); }
  }
  await db.end().catch(() => {});
}

// ── การวัดในหน้า (รันใน browser) ── เหมือน .sim/uitest/shots.mjs
function measure(touchMin) {
  const W = window.innerWidth;
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const cs = getComputedStyle(el); return cs.visibility !== "hidden" && cs.display !== "none" && +cs.opacity > 0.05; };
  const label = (el) => {
    let s = el.tagName.toLowerCase(); if (el.id) s += "#" + el.id;
    const c = (typeof el.className === "string" ? el.className : "").trim().split(/\s+/).filter(Boolean).slice(0, 2); if (c.length) s += "." + c.join(".");
    const t = (el.innerText || el.value || el.getAttribute("aria-label") || el.title || el.placeholder || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return t ? `${s} "${t}"` : s;
  };
  // ถูกตัดโดยกล่องที่เลื่อนแนวนอนได้เอง (ตารางกว้าง) = ไม่นับว่าล้นจอ
  const inScroller = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true; } return false; };
  const pageW = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  const overflow = [];
  for (const el of document.body.querySelectorAll("*")) {
    if (overflow.length >= 12) break;
    const r = el.getBoundingClientRect(); if (r.right <= W + 1 || !vis(el) || inScroller(el)) continue;
    const parentOver = el.parentElement && el.parentElement !== document.body && el.parentElement.getBoundingClientRect().right > W + 1;
    if (parentOver) continue;
    overflow.push({ el: label(el), right: Math.round(r.right), width: Math.round(r.width) });
  }
  const sel = "button, a[href], [role=button], [onclick], input:not([type=hidden]), select, textarea, summary, label[for]";
  const small = []; let tapCount = 0;
  const targets = new Set(document.querySelectorAll(sel));
  for (const el of document.body.querySelectorAll("div, span, li, img, svg")) {
    if (getComputedStyle(el).cursor !== "pointer" || el.closest(sel) || el.closest("tr")) continue;
    const pa = el.parentElement; if (pa && getComputedStyle(pa).cursor === "pointer") continue;
    targets.add(el);
  }
  for (const el of targets) {
    if (!vis(el) || el.disabled) continue;
    let r = el.getBoundingClientRect();
    const lab = el.matches("input, select, textarea") && el.closest("label");
    if (lab) { const lr = lab.getBoundingClientRect(); if (lr.width * lr.height > r.width * r.height) r = lr; }
    else if (el.matches("input, textarea") && el.parentElement && el.parentElement.querySelectorAll(sel).length === 1) {
      const pr = el.parentElement.getBoundingClientRect(); if (pr.height > r.height && pr.height < 120) r = pr;
    }
    if (r.bottom < 0 || r.top > window.innerHeight * 3) continue;
    tapCount++;
    let w = r.width, h = r.height, hit = false;
    for (const ps of ["::after", "::before"]) {
      const c = getComputedStyle(el, ps);
      if (!c.content || c.content === "none" || c.position !== "absolute" || c.display === "none") continue;
      const px = (v) => (v && v.endsWith("px") ? parseFloat(v) : NaN);
      const ph = px(c.height), pw = px(c.width), mw = px(c.minWidth), mh = px(c.minHeight), L = px(c.left), R = px(c.right);
      const ew = Math.max(isNaN(pw) ? 0 : pw, isNaN(mw) ? 0 : mw, !isNaN(L) && !isNaN(R) ? r.width - L - R : 0);
      const eh = Math.max(isNaN(ph) ? 0 : ph, isNaN(mh) ? 0 : mh);
      if (ew > w || eh > h) { hit = true; w = Math.max(w, ew); h = Math.max(h, eh); }
    }
    const m = Math.min(w, h);
    if (m < touchMin) small.push({ el: label(el) + (hit ? " (+พื้นที่แตะ ::after)" : ""), w: Math.round(w), h: Math.round(h), m });
  }
  small.sort((a, b) => a.m - b.m);
  const tiny = small.filter((o) => o.m < 32).length;
  // ★ 2026-12-14 พื้นที่แตะทับกัน: จิ้ม 9 จุดในตัวปุ่ม A (ส่วนที่อยู่ในจอ) แล้วถามเบราว์เซอร์ว่าใครได้แตะจริง (elementFromPoint)
  //   ได้ปุ่ม B ที่ "กล่องของตัวเองไม่ครอบจุดนั้น" = พื้นที่แตะที่ขยายออก (::before/::after) ของ B ทับ A → กด A แล้วไปโดน B
  //   (หน้าต่าง / เมนูที่เปิดทับ: ปุ่มบนหน้าต่างมีกล่องครอบจุดนั้นเอง จึงไม่นับ)
  const hitOverlap = []; const seenPair = new Set();
  const owner = (n) => { for (let p = n; p && p !== document.body; p = p.parentElement) if (targets.has(p)) return p; return null; };
  for (const el of targets) {
    if (!vis(el) || el.disabled) continue;
    const r = el.getBoundingClientRect();
    const L = Math.max(r.left, 0), R = Math.min(r.right, W), T = Math.max(r.top, 0), B = Math.min(r.bottom, window.innerHeight);
    if (R - L < 4 || B - T < 4) continue;
    let stolenBy = null, hits = 0;
    for (const fx of [0.15, 0.5, 0.85]) for (const fy of [0.2, 0.5, 0.8]) {
      const x = L + (R - L) * fx, y = T + (B - T) * fy;
      const o = owner(document.elementFromPoint(x, y));
      if (!o || o === el || el.contains(o) || o.contains(el)) continue;
      const or = o.getBoundingClientRect();
      if (x >= or.left && x <= or.right && y >= or.top && y <= or.bottom) continue;   // B อยู่ตรงนั้นจริง (ซ้อนกันทั้งกล่อง / หน้าต่างเปิดทับ)
      stolenBy = o; hits++;
    }
    if (!stolenBy) continue;
    const key = label(el) + "|" + label(stolenBy); if (seenPair.has(key)) continue; seenPair.add(key);
    hitOverlap.push({ el: label(el), by: label(stolenBy), points: hits });
  }
  const textClip = [];
  for (const el of document.querySelectorAll("button, td, th, label, .btn, h1, h2, h3, span, div")) {
    if (textClip.length >= 12) break;
    if (!vis(el) || !el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const cs = getComputedStyle(el);
    if (cs.textOverflow === "ellipsis" || cs.overflowX === "auto" || cs.overflowX === "scroll") continue;
    if (!(el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0)) continue;
    const rg = document.createRange(); rg.selectNodeContents(el);
    const tr = rg.getBoundingClientRect(), er = el.getBoundingClientRect();
    if (tr.right > er.right + 1 || tr.left < er.left - 1 || tr.bottom > er.bottom + 1 || tr.top < er.top - 1)
      textClip.push({ el: label(el), need: el.scrollWidth, has: el.clientWidth });
  }
  const bodyText = (document.body.innerText || "");
  return { viewport: `${W}x${window.innerHeight}`, pageWidth: pageW, hScroll: pageW > W + 1, overflow, tapCount,
    smallTargets: small.length, tinyTargets: tiny, small: small.slice(0, 25).map(({ m, ...o }) => o), textClip,
    hitOverlaps: hitOverlap.length, hitOverlap: hitOverlap.slice(0, 20),
    nanOnScreen: /\bNaN\b|\bundefined\b/.test(bodyText) };
}

// ── ถ่าย ──
async function shoot(browser, base, shot, size) {
  const ctx = await browser.newContext({ viewport: size.viewport, hasTouch: !!size.hasTouch, isMobile: !!size.isMobile, deviceScaleFactor: size.deviceScaleFactor || 1,
    userAgent: size.userAgent, ignoreHTTPSErrors: true, colorScheme: flag("dark") ? "dark" : "light" });
  if (shot.tab) await ctx.addInitScript((t) => { try { sessionStorage.setItem("mls.nav", JSON.stringify({ tab: t })); } catch { /* ignore */ } }, shot.tab);
  // แอปจำธีมเองใน localStorage "mls-theme" (soft / night · src/theme.js) ไม่ได้ดูค่ามืดของเครื่อง → ตั้งให้ตรง ๆ
  await ctx.addInitScript((t) => { try { localStorage.setItem("mls-theme", t); } catch { /* ignore */ } }, flag("dark") ? "night" : "soft");
  // ★ 2026-12-15 --ls="<key>|<ค่า>" ใส่ localStorage ก่อนโหลด (ใส่ได้หลายครั้ง) — ถ่ายสถานะที่มาจากเครื่อง เช่น รายการชนตอนซิงค์ (ข้อมูลทดสอบในเบราว์เซอร์เท่านั้น)
  for (const kv of argv.filter((x) => x.startsWith("--ls=")).map((x) => x.slice(5))) {
    const i = kv.indexOf("|");
    if (i > 0) await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } }, [kv.slice(0, i), kv.slice(i + 1)]);
  }
  const p = await ctx.newPage();
  const errors = [], badReq = [];
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  p.on("pageerror", (e) => errors.push("pageerror: " + String(e.message).slice(0, 200)));
  p.on("response", (r) => { if (r.status() >= 400) badReq.push(`${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, "").slice(0, 120)}`); });
  p.on("requestfailed", (r) => { const f = r.failure()?.errorText || ""; if (!/ERR_ABORTED/.test(f)) badReq.push(`FAIL ${r.url().slice(0, 120)} ${f}`); });
  let note = "";
  try {
    await p.goto(base + shot.path, { waitUntil: "domcontentloaded" });
    await p.waitForTimeout(1500);
    const isFloor = FLOOR_RE.test(shot.path);
    const login = p.locator('input[placeholder="รหัสพนักงาน"]');
    if (await login.count()) {
      if (isFloor && !shot.machine) note = "หน้า login (ใส่ --machine=<รหัสเครื่อง> เพื่อเข้าหน้าเครื่องจริง)";
      else {
        const a = await tempAccount(isFloor ? "operator" : OFFICE_ROLE, isFloor ? shot.machine : "");
        await login.fill(a.code); await p.fill("input[type=password]", a.pw);
        await p.click("text=เข้าสู่ระบบ");
        const lg = opt("lang");
        if (lg) { await p.waitForTimeout(1500); await p.evaluate((t) => { try { localStorage.setItem("mls-lang", t); } catch { /* ignore */ } }, lg); await p.reload(); }
      }
    }
    await p.waitForLoadState("networkidle", { timeout: WAIT + 6000 }).catch(() => {});
    await p.waitForTimeout(WAIT);
    for (const c of shot.clicks || []) {
      // "fill:<selector>|<ข้อความ>" = พิมพ์ลงช่อง (เช่น ช่องค้นหา) แทนการคลิก
      const fill = c.startsWith("fill:") ? c.slice(5).split("|") : null;
      const sel = c.startsWith("select:") ? c.slice(7).split("|") : null;
      try {
        if (sel) {   // "select:<selector>|<ข้อความบางส่วนของตัวเลือก>" = เลือกใน <select> (เช่น เลือกโปรเจค)
          const box = p.locator(sel[0]).first();
          const want = sel.slice(1).join("|");
          const val = await box.evaluate((el, w) => ([...el.options].find((o) => o.text.includes(w)) || {}).value, want);
          if (val === undefined) throw new Error("ไม่มีตัวเลือก " + want);
          await box.selectOption(val, { timeout: 8000 });
        } else if (fill) await p.locator(fill[0]).first().fill(fill.slice(1).join("|"), { timeout: 8000 });
        else await p.locator(c).first().click({ timeout: 8000 });
        await p.waitForTimeout(WAIT);
      }
      catch (e) { errors.push(`click ไม่ได้: ${c} (${e.message.split("\n")[0]})`); }
    }
    if (opt("css")) { await p.addStyleTag({ content: opt("css") }); await p.waitForTimeout(300); }   // ลอง CSS ชั่วคราว (ไม่แก้ไฟล์)
    // ★ 2026-12-15 --eval="<js>" รันในหน้าหลังคลิก (เช่น ส่ง event "mls-toast" / "mls-confirm" เพื่อถ่ายข้อความแจ้ง / การ์ดยืนยัน) — ห้ามใช้บันทึก / ลบข้อมูล
    for (const code of argv.filter((x) => x.startsWith("--eval=")).map((x) => x.slice(7))) {
      try { await p.evaluate(code); await p.waitForTimeout(600); } catch (e) { errors.push(`eval ไม่ได้: ${e.message.split("\n")[0]}`); }
    }
    const file = path.join(outDir, `${shot.id}-${size.name}.png`);
    await p.screenshot({ path: file, fullPage: flag("full") });
    const m = await p.evaluate(measure, 44);
    return { file, note, ...m, consoleErrors: [...new Set(errors)].slice(0, 15), badRequests: [...new Set(badReq)].slice(0, 15) };
  } finally { await ctx.close(); }
}

// ── เทียบกับชุดเดิม: ภาพคู่ ก่อน | หลัง ──
async function sideBySide(browser, before, after, out) {
  const img = (f) => "data:image/png;base64," + fs.readFileSync(f).toString("base64");
  const html = `<body style="margin:0;background:#777;display:grid;grid-template-columns:1fr 1fr;gap:6px;font:bold 15px sans-serif">
    <div><div style="background:#ffd;padding:4px 8px">ก่อน · ${path.basename(path.dirname(before))}</div><img src="${img(before)}" style="width:100%;display:block"></div>
    <div><div style="background:#dfd;padding:4px 8px">หลัง · ${path.basename(path.dirname(after))}</div><img src="${img(after)}" style="width:100%;display:block"></div></body>`;
  const p = await browser.newPage({ viewport: { width: 1600, height: 400 } });
  await p.setContent(html); await p.waitForTimeout(200);
  await p.screenshot({ path: out, fullPage: true }); await p.close();
}

const base = await findBase();
fs.mkdirSync(outDir, { recursive: true });
const shots = plan();
const report = { set: setName, base, at: new Date().toISOString(), argv, shots: {} };
const browser = await chromium.launch();
try {
  for (const shot of shots) {
    report.shots[shot.id] = {};
    for (const size of shot.sizes) {
      process.stdout.write(`  ${shot.id} · ${size.name} … `);
      try { report.shots[shot.id][size.name] = await shoot(browser, base, shot, size); console.log("ok"); }
      catch (e) { report.shots[shot.id][size.name] = { error: e.message.split("\n")[0] }; console.log("พัง: " + e.message.split("\n")[0]); }
    }
  }
  if (COMPARE) {
    const prevFile = path.join(OUT_ROOT, COMPARE.replace(/[^\w฀-๿.-]+/g, "_"), "report.json");
    if (!fs.existsSync(prevFile)) console.log(`⚠ ไม่พบชุดเดิม ${prevFile}`);
    else {
      report.compare = { with: COMPARE, prev: JSON.parse(fs.readFileSync(prevFile, "utf8")).shots };
      for (const [id, bySize] of Object.entries(report.shots)) for (const [sz, r] of Object.entries(bySize)) {
        const b = report.compare.prev[id]?.[sz];
        if (b?.file && r.file && fs.existsSync(b.file)) { r.pair = path.join(outDir, `${id}-${sz}-ก่อนหลัง.png`); await sideBySide(browser, b.file, r.file, r.pair); }
      }
    }
  }
} finally {
  await browser.close();
  await cleanup();
}
fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));

// ── สรุป (จอ + summary.md) ──
const lines = [`# npm run look · ${setName}`, "", `${report.at} · ${base}${COMPARE ? ` · เทียบกับ ${COMPARE}` : ""}`, ""];
const n = (v) => (v === undefined ? "–" : String(v));
const delta = (a, b) => (b === undefined || a === undefined || a === b ? n(a) : `${b} → ${a}`);
lines.push("| หน้า | ขนาด | ล้นจอ | ปุ่ม < 44px | < 32px | พื้นที่แตะทับ | ข้อความล้น | NaN | console error | request พัง |", "|---|---|---|---|---|---|---|---|---|---|");
let problems = 0;
for (const [id, bySize] of Object.entries(report.shots)) for (const [sz, r] of Object.entries(bySize)) {
  if (r.error) { lines.push(`| ${id} | ${sz} | ถ่ายไม่ได้: ${r.error} |||||||`); problems++; continue; }
  const b = report.compare?.prev?.[id]?.[sz];
  const err = r.consoleErrors.length, bad = r.badRequests.length;

  lines.push(`| ${id} | ${sz} | ${delta(r.hScroll ? "ล้น" : "–", b ? (b.hScroll ? "ล้น" : "–") : undefined)} | ${delta(r.smallTargets, b?.smallTargets)} | ${delta(r.tinyTargets, b?.tinyTargets)} | ${delta(r.hitOverlaps ?? 0, b ? b.hitOverlaps ?? 0 : undefined)} | ${delta(r.textClip.length, b?.textClip?.length)} | ${r.nanOnScreen ? "มี" : "–"} | ${delta(err, b?.consoleErrors?.length)} | ${delta(bad, b?.badRequests?.length)} |`);
}
lines.push("", "ปุ่ม < 44px ของ desktop ดูประกอบเท่านั้น (ใช้เมาส์) · หน้าเครื่อง / iPad ต้องกดด้วยถุงมือได้", "");
for (const [id, bySize] of Object.entries(report.shots)) for (const [sz, r] of Object.entries(bySize)) {
  if (r.error) continue;
  const det = [];
  if (r.note) det.push(`- ${r.note}`);
  r.overflow.slice(0, 5).forEach((o) => det.push(`- ล้นจอ: ${o.el} ขอบขวา ${o.right}px`));
  if (sz !== "desktop") r.small.slice(0, 6).forEach((o) => det.push(`- ปุ่มเล็ก: ${o.el} ${o.w}x${o.h}`));
  (r.hitOverlap || []).slice(0, 6).forEach((o) => det.push(`- พื้นที่แตะทับ: กด ${o.el} แล้วไปโดน ${o.by} (${o.points}/9 จุด)`));
  r.textClip.slice(0, 4).forEach((o) => det.push(`- ข้อความล้น: ${o.el} ต้องการ ${o.need}px มี ${o.has}px`));
  r.consoleErrors.slice(0, 4).forEach((e) => det.push(`- console: ${e}`));
  r.badRequests.slice(0, 4).forEach((e) => det.push(`- request: ${e}`));
  lines.push(`## ${id} · ${sz}`, "", `ภาพ: ${path.relative(ROOT, r.file)}${r.pair ? ` · ก่อน|หลัง: ${path.relative(ROOT, r.pair)}` : ""}`, "", ...(det.length ? det : ["- ไม่พบปัญหาที่วัดได้"]), "");
}
fs.writeFileSync(path.join(outDir, "summary.md"), lines.join("\n"));
console.log("\n" + lines.slice(0, 6 + Object.values(report.shots).reduce((a, s) => a + Object.keys(s).length, 0)).join("\n"));
console.log(`\nสรุปเต็ม: ${path.relative(ROOT, path.join(outDir, "summary.md"))} · ภาพ ${path.relative(ROOT, outDir)}${accounts.size ? " · ลบบัญชีชั่วคราวแล้ว" : ""}`);
process.exitCode = problems ? 1 : 0;   // 1 = มีหน้าที่ถ่ายไม่ได้ (ปัญหาหน้าตาดูใน summary.md ไม่ทำให้ล้ม)

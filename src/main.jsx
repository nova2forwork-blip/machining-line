import React from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";
import { applyTheme } from "./theme.js";
applyTheme();   // ★ 2026-12-09 ตั้งธีมก่อนวาด (กันจอกะพริบ)
import { installThTips } from "./th-tips.js";

// ★ 2026-10-15: กันจอพัง "Failed to execute 'removeChild' on 'Node'" (เจอที่แท็บเล็ตหน้าเครื่องที่เปิด "แปลหน้านี้" ของ Chrome)
//   ตัวแปลของเบราว์เซอร์/ส่วนขยาย ย้ายข้อความไปห่อใน <font> → React จะลบ/แทรก node ที่ไม่ได้อยู่ที่เดิมแล้ว → โยน error ทั้งหน้า
//   index.html ปิดการแปลแล้ว (translate="no") · ชั้นนี้กันอีกชั้น: node ไม่ได้เป็นลูกแล้ว = ข้ามเงียบๆ แทนที่จะพังทั้งจอ
//   (วิธีมาตรฐานจาก facebook/react#11538)
if (typeof Node === "function" && Node.prototype && !Node.prototype.__mlsSafeDom) {
  try {
    const origRemove = Node.prototype.removeChild;
    Node.prototype.removeChild = function (child) {
      if (child && child.parentNode !== this) {
        if (child.parentNode) { try { return child.parentNode.removeChild(child); } catch { /* ignore */ } }
        return child;
      }
      return origRemove.call(this, child);
    };
    const origInsert = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function (newNode, ref) {
      if (ref && ref.parentNode !== this) return origInsert.call(this, newNode, null);
      return origInsert.call(this, newNode, ref);
    };
    Node.prototype.__mlsSafeDom = true;
  } catch { /* ignore */ }
}

// ─── Route split: /station = machine terminal (หน้าเครื่อง) ──────────────
//    ทุก path อื่น = แอปปกติ (สำนักงาน)  ·  ทั้งสองใช้ Supabase/ฐานข้อมูลเดียวกัน
//    (vercel.json rewrite ทุก path → index.html อยู่แล้ว จึงไม่ต้องตั้ง route เพิ่ม)
const path = window.location.pathname.replace(/\/+$/, "").toLowerCase();
// เทียบแบบเป๊ะ/มีขอบเขต — กัน /stationery, /dashboard-foo เผลอเข้าหน้าเครื่อง/แดชบอร์ด
const isStation = path === "/station" || path.startsWith("/station/");
const isAssembly = path === "/assembly" || path.startsWith("/assembly/");   // หน้าประกอบ (ซับ/subassembly)
const isPanel = path === "/panel" || path.startsWith("/panel/");            // หน้าแผง (แผนกแผง)
const isPacking = path === "/packing" || path.startsWith("/packing/");      // หน้าแพ็ก (รวม — บัญชีเดิม เห็นทุกบั้ง)
const isPackPanel = path === "/packing-panel" || path.startsWith("/packing-panel/");   // หน้าแพ็กแผง (บั้ง pack_type=panel)
const isPackSite  = path === "/packing-site"  || path.startsWith("/packing-site/");    // หน้าแพ็กไซต์ไอเทม (บั้ง pack_type=site)
const isGlazing = path === "/glazing" || path.startsWith("/glazing/");      // ★ รอบ 22: หน้าติดกระจก (หน้าต่าง/แผงที่ประกอบเสร็จ)
const isDashboard = path === "/dashboard" || path.startsWith("/dashboard/");

// ── auto-heal: render error จาก chunk ที่ไม่ตรงกัน (deploy ใหม่ทับของเก่า / แคชค้าง) ──
//    เช่น React error #130 (component undefined) — ต่างจาก chunk "โหลดไม่ได้" (onChunkError)
//    ตรงที่ chunk โหลดสำเร็จแต่ "เนื้อในไม่ตรงเวอร์ชัน" → เรนเดอร์แล้วพัง
//    วิธีกู้: ล้าง cache ของ service worker + ถอน SW แล้วโหลดใหม่ "ครั้งเดียว" (กันวนซ้ำด้วย sessionStorage)
//    ถ้าโหลดใหม่แล้วยัง error = ปล่อยให้เห็น error จริง (ไม่วนไม่รู้จบ)
if (typeof window !== "undefined") {
  const healOnce = () => {
    let healed = false;
    try { healed = sessionStorage.getItem("mls-healed") === "1"; } catch { /* ignore */ }
    if (healed) return;
    // ★ ออฟไลน์: อย่าล้างแคช/ถอน service worker + reload — จะทำให้แอปออฟไลน์พังถาวร (ไม่มีอะไรให้เสิร์ฟ)
    //   การ heal ช่วยได้เฉพาะตอนออนไลน์ (ดึงเวอร์ชันใหม่ได้) · ออฟไลน์ปล่อยให้ error ไปโผล่ที่ ErrorBoundary
    // เทส: test_63_src_sync (ข้อ 4)
    try { if (typeof navigator !== "undefined" && navigator.onLine === false) return; } catch { /* ignore */ }
    try { sessionStorage.setItem("mls-healed", "1"); } catch { /* ignore */ }
    const reload = () => { try { location.reload(); } catch { /* ignore */ } };
    // ★ 2026-10-10 ตรวจรอบ 2: service worker รุ่นใหม่ (มี /__mls-shell-meta) เก็บแอป "ครบชุด" ไว้แล้ว → แค่โหลดใหม่ ไม่ล้างแคช
    //   (Wi-Fi โรงงานที่ขึ้นว่าออนไลน์แต่เน็ตกระตุก → เดิมล้างแอปออฟไลน์ทิ้งทั้งชุด แล้วเปิดไม่ได้จนกว่าเน็ตจะกลับ)
    if (window.caches && caches.match) {
      caches.match("/__mls-shell-meta").then((m) => { if (m) reload(); else wipe(); }, () => wipe());
      return;
    }
    wipe();
    function wipe() {
    const clearCaches = () =>
      (window.caches && caches.keys)
        ? caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => {})
        : Promise.resolve();
    const unregSW = () =>
      (navigator.serviceWorker && navigator.serviceWorker.getRegistrations)
        ? navigator.serviceWorker.getRegistrations().then((rs) => Promise.all(rs.map((r) => r.unregister()))).catch(() => {})
        : Promise.resolve();
    Promise.all([clearCaches(), unregSW()]).finally(reload);
    }
  };
  const looksStale = (msg) =>
    /Minified React error #130|React error #130|Loading chunk|ChunkLoadError|Importing a module script failed|Unable to preload CSS|dynamically imported module|error loading dynamically/i.test(String(msg || ""));
  window.addEventListener("error", (ev) => {
    const msg = (ev && (ev.message || (ev.error && ev.error.message))) || "";
    if (looksStale(msg)) healOnce();
  });
  // ★ 2026-12-03 ผู้ใช้ (อีกเครื่อง): "Unable to preload CSS for /assets/i18n-release-….css" — เว็บในเครื่อง (npm run lan) build ใหม่ระหว่างที่หน้าเปิดค้าง
  //   ไฟล์ JS / CSS รุ่นเก่าถูกลบไปแล้ว → เปิดหน้าที่ยังไม่เคยโหลดพัง (ข้อความนี้ไม่เข้ากติกาเดิม) · Vite แจ้ง vite:preloadError → โหลดรุ่นใหม่เอง 1 ครั้ง
  window.addEventListener("vite:preloadError", () => healOnce());
  window.addEventListener("unhandledrejection", (ev) => {
    const msg = (ev && ev.reason && (ev.reason.message || ev.reason)) || "";
    if (looksStale(msg)) healOnce();
  });
}

// ─── Service worker: แคช app shell ให้เปิดแอปได้แม้ไม่มีเน็ต + แจ้งเวอร์ชันใหม่ ──
// ★ 2026-10-16: ตอนรันทดสอบในเครื่อง (npm run dev) ไม่ใช้ service worker — กันหน้าเว็บค้างโค้ดเก่าในแคช
if (import.meta.env.DEV && "serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
  if (window.caches) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => {});
} else if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js")
      .then((reg) => import("./updatePrompt.js").then(({ setupUpdateWatcher }) => setupUpdateWatcher(reg)))
      .catch(() => { /* ไม่รองรับก็ข้ามไป */ });
  });
}

installThTips();   // คำอธิบายหัวตาราง (ชี้เมาส์) ทั้งฝั่งออฟฟิศ
const root = ReactDOM.createRoot(document.getElementById("root"));

// ปิดหน้าโหลดชั่วคราว (boot-splash) หลังแอปเรนเดอร์แล้ว — เฟดออกนุ่มๆ กันจอมืด
function hideBootSplash() {
  // เรนเดอร์สำเร็จแล้ว → รีเซ็ตตัวกันวนของ auto-heal (เผื่อ deploy หน้าเจอปัญหาใหม่จะกู้ได้อีก)
  try { sessionStorage.removeItem("mls-load-retry"); sessionStorage.removeItem("mls-healed"); } catch { /* ignore */ }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const s = document.getElementById("boot-splash");
    if (!s) return;
    s.style.opacity = "0";
    setTimeout(() => { try { s.remove(); } catch { /* ignore */ } }, 400);
  }));
}

// H7: ถ้าโหลดโค้ด (chunk) พลาด เช่นกลาง deploy/เน็ตกระตุก → อย่าค้างสปินเนอร์
//     ลองรีโหลดอัตโนมัติสูงสุด 3 ครั้ง แล้วค่อยขึ้นข้อความให้ผู้ใช้
function onChunkError(e) {
  console.warn("chunk load failed", e);
  let tries = 0;
  try { tries = Number(sessionStorage.getItem("mls-load-retry") || "0"); } catch { /* ignore */ }
  const s = document.getElementById("boot-splash");
  const reloadNow = () => { try { location.reload(); } catch { /* ignore */ } };
  // ครั้งแรก = อาจแค่เน็ตกระตุก → reload เฉยๆ (คงแคชออฟไลน์ไว้)
  // ครั้งที่ 2+ = น่าจะ chunk ค้างไม่ตรงเวอร์ชัน → ล้างแคช service worker + ถอน SW ก่อน reload (กัน loop)
  const hardHeal = tries >= 1;
  const go = () => {
    // ★ รอบ 12 (D): ออฟไลน์ = ห้ามล้างแคช/ถอน service worker (ล้างแล้วไม่มีอะไรให้เสิร์ฟ → หน้าเครื่องเปิดไม่ขึ้นถาวร)
    //   รอเน็ตกลับแล้วค่อยโหลดใหม่
    // เทส: test_63_src_sync (ข้อ 4)
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        window.addEventListener("online", () => reloadNow(), { once: true });
        return;
      }
    } catch { /* ignore */ }
    if (!hardHeal) return reloadNow();
    // ★ 2026-10-10 ตรวจรอบ 2: มีชุดแอปครบในแคชของ service worker รุ่นใหม่ → ไม่ล้าง (แค่โหลดใหม่) · กันแอปออฟไลน์หายตอนเน็ตกระตุก
    if (window.caches && caches.match) {
      caches.match("/__mls-shell-meta").then((m) => { if (m) reloadNow(); else hardWipe(); }, () => hardWipe());
      return;
    }
    hardWipe();
    function hardWipe() {
    const cc = (window.caches && caches.keys)
      ? caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => {})
      : Promise.resolve();
    const sw = (navigator.serviceWorker && navigator.serviceWorker.getRegistrations)
      ? navigator.serviceWorker.getRegistrations().then((rs) => Promise.all(rs.map((r) => r.unregister()))).catch(() => {})
      : Promise.resolve();
    Promise.all([cc, sw]).finally(reloadNow);
    }
  };
  if (tries < 3) {
    try { sessionStorage.setItem("mls-load-retry", String(tries + 1)); } catch { /* ignore */ }
    setTimeout(go, 2500);
  } else {
    let en = false; try { en = localStorage.getItem("mls-lang") === "en"; } catch { /* ignore */ }
    if (s) s.innerHTML = '<div style="color:#9db1a8;font-family:system-ui,sans-serif;text-align:center;font-size:16px;line-height:1.6">' + (en ? "The app didn't load<br>Retrying automatically…" : "โหลดแอปไม่สำเร็จ<br>กำลังลองใหม่อัตโนมัติ…") + '</div>';
    // จอเปิดทิ้ง 24 ชม. (เช่น Dashboard/หน้าเครื่อง) — อย่าหยุดถาวร ลองใหม่เป็นระยะจนกว่าจะสำเร็จ
    try { sessionStorage.removeItem("mls-load-retry"); } catch { /* ignore */ }
    setTimeout(go, 30000);
  }
}

if (isDashboard) {
  document.body.classList.add("dash-body");
  import("./Dashboard.jsx").then(({ default: Dashboard }) => {
    root.render(<React.StrictMode><Dashboard /></React.StrictMode>);
    hideBootSplash();
  }).catch(onChunkError);
} else if (isStation || isAssembly || isPanel || isPacking || isPackPanel || isPackSite || isGlazing) {
  // ทุกแผนกใช้เอนจิน Station.jsx ตัวเดียวกัน — แยกด้วย prop dept (คนละ URL / คนละหน้าจอ)
  const dept = isAssembly ? "assembly" : isPanel ? "panel" : isPackPanel ? "packpanel" : isPackSite ? "packsite" : isPacking ? "packing" : isGlazing ? "glazing" : "machine";
  import("./Station.jsx").then(({ default: StationApp }) => {
    root.render(<React.StrictMode><StationApp dept={dept} /></React.StrictMode>);
    hideBootSplash();
  }).catch(onChunkError);
} else {
  import("./App.jsx").then(({ default: App }) => {
    root.render(<React.StrictMode><App /></React.StrictMode>);
    hideBootSplash();
  }).catch(onChunkError);
}

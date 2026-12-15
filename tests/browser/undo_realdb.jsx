// เทสต่อฐานในเครื่องจริง (#3 รอยต่อสุดท้าย): หน้าใบหลักจริง (ReleasePlanPage ใน App.jsx) + บันทึกจริง (release_plan_save)
//   ลบหมวด → บันทึกลงฐาน → "ย้อน" → บันทึกคืนลงฐาน · และกรณีบันทึกคืนพัง (จำลองเน็ตหลุดเฉพาะคำขอบันทึกใบ 1 ครั้ง)
//   pytest (test_51) สร้างโปรเจค / ใบทดสอบ PYT-* ให้ แล้วลบทิ้งเอง — ไฟล์นี้อ่านฐานผ่าน RPC ของแอป (release_plan_list_ids)
import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ConfirmHost } from "/src/confirm.jsx";
import { Toaster } from "/src/Toaster.jsx";
import { ReleasePlanPage } from "/src/App.jsx";
import { supabase } from "/src/supabase.js";
import { listPlans, invalidatePlans } from "/src/release/releaseApi.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(40); } return fn(); };
const log = { toasts: [] };
window.addEventListener("mls-toast", (e) => log.toasts.push(e.detail));

// อ่านใบจากฐานตรงๆ (ไม่ผ่านแคช)
async function dbPlan(id, token) {
  const { data, error } = await supabase.rpc("release_plan_list_ids", { p_token: token, p_ids: [id] });
  if (error) throw error;
  const row = (data || [])[0]; const p = row && (row.plan || row.body || row.data || row);
  return { groups: (p.partGroups || []).map((g) => g.name).join(","), catOv: p.catOv || {}, at: row.updated_at };
}

export async function run({ planId, projectId, user }) {
  const steps = [];
  const note = (name, v) => steps.push({ name, ...v });
  invalidatePlans();
  const r = await listPlans(projectId); const plan0 = (r.plans || []).find((p) => p.id === planId);
  if (!plan0) throw new Error("ไม่พบใบทดสอบ");
  localStorage.setItem("mls.grpEdit", "1");
  let setViewOut;
  function Host() {
    const [view, setView] = useState({ plan: plan0 }); setViewOut = setView;
    const [plans, setPlans] = useState([plan0]);
    return h("div", null, h(ReleasePlanPage, { view, setView, releases: [], plans, user, setPlans, onReload: async () => {}, goTo: () => {} }), h(Toaster), h(ConfirmHost));
  }
  const box = document.createElement("div"); document.body.appendChild(box);
  const root = createRoot(box); flushSync(() => root.render(h(Host)));
  const q = (sel) => box.querySelector(sel);
  const btnText = (t) => [...box.querySelectorAll("button")].find((b) => b.textContent.trim() === t);

  const head = await until(() => q("button.rt-head.part"), 15000);
  if (!head) throw new Error("ไม่เจอหัว PART — " + box.textContent.slice(0, 200));
  head.click();
  const del = await until(() => q('[aria-label="ลบหมวด B"]'));
  if (!del) throw new Error("ไม่เจอปุ่มลบหมวด B");
  note("before", { db: await dbPlan(planId, user.token) });

  // 1) ลบ (มีพาร์ทจัดมือ → ถาม) → บันทึกลงฐาน → ขึ้น "ย้อน"
  del.click();
  const yes = await until(() => btnText("ลบหมวด")); if (!yes) throw new Error("ไม่ขึ้นการ์ดยืนยัน");
  yes.click();
  const undo1 = await until(() => q("[data-undo]"));
  note("deleted", { undoShown: !!undo1, db: await dbPlan(planId, user.token), screen: !q('[aria-label="ลบหมวด B"]') });

  // 2) ย้อน → บันทึกคืนลงฐาน
  undo1.click();
  await until(() => q('[aria-label="ลบหมวด B"]'));
  await sleep(1500);
  note("undone", { db: await dbPlan(planId, user.token), screen: !!q('[aria-label="ลบหมวด B"]'), red: !!box.querySelector('[role="alert"]'), undoLeft: !!q("[data-undo]") });

  // 3) ลบอีกครั้ง → ย้อน แต่บันทึกคืนพัง (เน็ตหลุดเฉพาะคำขอบันทึกใบครั้งถัดไป)
  q('[aria-label="ลบหมวด B"]').click(); (await until(() => btnText("ลบหมวด"))).click();
  const undo2 = await until(() => q("[data-undo]"));
  const dbAfterDel2 = await dbPlan(planId, user.token);
  const realFetch = window.fetch; let broke = 0;
  window.fetch = (url, opt) => (String(url).includes("/rpc/release_plan_save") && broke++ === 0 ? Promise.reject(new TypeError("Failed to fetch")) : realFetch(url, opt));
  log.toasts.length = 0;
  undo2.click();
  const alert = await until(() => box.querySelector('[role="alert"]'));
  await sleep(300);
  note("undo_failed", {
    dbAfterDel2, broke, db: await dbPlan(planId, user.token),
    screenHasB: !!q('[aria-label="ลบหมวด B"]'),
    red: alert ? alert.textContent.replace(/\s+/g, " ").slice(0, 160) : "",
    errToasts: log.toasts.filter((t) => t.tone === "error").map((t) => t.text),
  });

  // 4) กด "ลองบันทึกอีกครั้ง" (เน็ตกลับมา) → ฐานตรงกับหน้าจอ แถบแดงหาย
  window.fetch = realFetch;
  btnText("ลองบันทึกอีกครั้ง").click();
  await until(() => !box.querySelector('[role="alert"]'));
  await sleep(300);
  note("retried", { db: await dbPlan(planId, user.token), red: !!box.querySelector('[role="alert"]'), screenHasB: !!q('[aria-label="ลบหมวด B"]') });

  flushSync(() => root.unmount()); box.remove(); void setViewOut;
  return steps;
}

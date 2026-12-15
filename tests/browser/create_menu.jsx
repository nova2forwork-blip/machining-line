// #1 (2026-12-15) หลังลบหน้าต่างที่ไม่มีเมนูเปิด: ทางที่ยังใช้ต้องเปิดได้เหมือนเดิม — โค้ดจริงจาก App.jsx
//   เมนู "+ เพิ่ม / นำเข้า" = ปล่อยงานใหม่ (wizard) + แพ็กกิ้ง · กล่องรับเอกสาร → บั้ง (bunk) · ค่าที่ลบไป = ไม่เปิดอะไร
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ReleaseCreateModals, releaseCreateItems } from "/src/App.jsx";
import { setLang, translateText } from "/src/i18n-dom.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(40); } return fn(); };

export async function run({ user, projects }) {
  const out = [];
  const t = async (name, fn) => { try { out.push({ name, ok: true, info: (await fn()) ?? null }); } catch (e) { out.push({ name, ok: false, info: String((e && e.stack) || e).slice(0, 500) }); } };
  const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
  const mount = (props) => { const box = document.createElement("div"); document.body.appendChild(box); const root = createRoot(box); flushSync(() => root.render(h(ReleaseCreateModals, { onClose() {}, user, projects, ...props }))); return { box, done: () => { flushSync(() => root.unmount()); box.remove(); } }; };

  await t("menu_items_pick_wizard_and_packing", () => {
    const got = []; const items = releaseCreateItems((k) => got.push(k));
    eq(items.map((i) => i.key), ["wizard", "packing"], "เมนู");
    eq(items.map((i) => i.label), ["ปล่อยงานใหม่", "แพ็กกิ้ง (Packing)"], "ชื่อปุ่ม");
    items.forEach((i) => i.onClick()); eq(got, ["wizard", "packing"], "กดแล้วเปิดค่าที่ถูก");
    eq(releaseCreateItems(() => {}, true).every((i) => i.disabled), true, "ปิดปุ่มได้ (หน้าโปรเจคยังโหลดไม่เสร็จ)");
  });
  await t("packing_opens", async () => {
    const m = mount({ open: "packing" });
    const ok = await until(() => [...document.querySelectorAll(".modal-title, h2, h3")].some((e) => /Packing/.test(e.textContent)));
    m.done(); if (!ok) throw new Error("ไม่เปิดหน้าต่างแพ็กกิ้ง");
  });
  await t("bunk_from_inbox_opens", async () => {
    const m = mount({ open: "bunk", bunkFiles: [] });
    const ok = await until(() => document.body.textContent.includes("นำเข้าฟอร์มบั้ง (Packing List)"));
    m.done(); if (!ok) throw new Error("ไม่เปิดหน้าต่างนำเข้าฟอร์มบั้ง");
  });
  await t("removed_values_open_nothing", async () => {
    for (const v of ["add", "import", "subasm", "cntr", "board"]) {
      const m = mount({ open: v }); await sleep(60);
      const n = m.box.innerHTML.length + document.querySelectorAll(".modal-backdrop, .modal").length; m.done();
      if (n) throw new Error(`open="${v}" ยังแสดงอะไรบางอย่าง`);
    }
  });
  await t("project_list_error_translated", () => {
    setLang("en");
    try { const e = translateText("โหลดรายการโปรเจคสำหรับสร้างงานไม่สำเร็จ: timeout"); if (/[\u0E00-\u0E7F]/.test(e)) throw new Error("ยังเป็นไทย: " + e); return e; }
    finally { setLang("th"); }
  });
  return out;
}

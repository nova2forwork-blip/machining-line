// เลือกซับ / พาร์ท (PicksStep): พาร์ทที่ซับที่เลือกไว้พ่วงมาแล้ว ถูกเลือกตรงซ้ำ → แบนเนอร์แดง + ยอดรวม + ปุ่มเอาออก
//   ทั้งสองลำดับ (เลือกซับก่อน / เลือกพาร์ทก่อน) · ไม่ซ้ำ = ไม่เตือน · คำแปล EN ครบ · ใช้ข้อมูลจำลองในหน่วยความจำ ไม่แตะฐาน
import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { PicksStep } from "/src/release/ReleaseWizard.jsx";
import { setLang, translateText } from "/src/i18n-dom.js";
import "/src/release/i18n-release.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BOM = {
  panels: {},
  subs: { "SAAN04-001": { d: "SUB A", items: [["part", "AN04-001 A", 1], ["part", "AN04-003 A", 1]] } },
  parts: { "AN04-001 A": { k: "part", d: "PLATE A", l: 100 }, "AN04-003 A": { k: "part", d: "PLATE B", l: 100 }, "AN05-002 A": { k: "part", d: "WASHER", l: 10 } },
};
function mount(initial) {
  const box = document.createElement("div"); document.body.appendChild(box);
  const root = createRoot(box);
  let set;
  function W() {
    const [picks, setPicks] = useState(initial); set = setPicks;
    return h(PicksStep, { project: { id: "x", code: "DEMO" }, picks, setPicks, bom: BOM, lib: null, libState: { s: "ok", key: "k" }, catOf: () => "MACHINING PART", onReloadLib: () => {}, api: {}, userName: "t" });
  }
  flushSync(() => root.render(h(W)));
  return { box, set: (v) => { flushSync(() => set(v)); }, unmount: () => { flushSync(() => root.unmount()); box.remove(); } };
}
const setQty = async (box, label, v) => {
  const el = box.querySelector(`[aria-label="${label}"]`); if (!el) throw new Error("ไม่เจอช่อง " + label);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true })); await sleep(40);
};

export async function run() {
  const out = [];
  const t = async (name, fn) => { try { const info = await fn(); out.push({ name, ok: true, info: info ?? null }); } catch (e) { out.push({ name, ok: false, info: String((e && e.stack) || e).slice(0, 400) }); } };
  const ok = (v, m) => { if (!v) throw new Error(m); };
  const SUB = { kind: "sub", code: "SAAN04-001", qty: 12 };

  await t("sub_first_then_part_warns_with_totals", async () => {
    const m = mount([SUB, { kind: "part", code: "AN04-001 A", qty: 1 }, { kind: "part", code: "AN05-002 A", qty: 48 }]);
    try {
      const b = m.box.querySelector('[data-testid="pick-overlap"]');
      ok(b && b.getAttribute("role") === "alert", "ไม่มีแบนเนอร์เตือน");
      ok(/1 เบอร์/.test(b.textContent) && b.textContent.includes("AN04-001 A") && /12 \+ เลือกตรงอีก 1 = 13/.test(b.textContent), "ยอดไม่ถูก: " + b.textContent);
      ok(!b.textContent.includes("AN05-002"), "พาร์ทที่ไม่อยู่ในซับต้องไม่ถูกเตือน");
      const chips = [...m.box.querySelectorAll(".rw-pick-chip.dup")];
      ok(chips.length === 1 && chips[0].textContent.includes("AN04-001 A"), "chip แดงไม่ตรง");
    } finally { m.unmount(); }
  });
  await t("part_first_then_sub_warns", async () => {
    const m = mount([{ kind: "part", code: "AN04-003 A", qty: 1 }]);
    try {
      ok(!m.box.querySelector('[data-testid="pick-overlap"]'), "ยังไม่เลือกซับ ต้องไม่เตือน");
      await setQty(m.box, "จำนวน SAAN04-001", "12");
      const b = m.box.querySelector('[data-testid="pick-overlap"]');
      ok(b && /12 \+ เลือกตรงอีก 1 = 13/.test(b.textContent), "เลือกซับทีหลังแล้วไม่เตือน");
    } finally { m.unmount(); }
  });
  await t("remove_button_clears_warning_and_keeps_sub", async () => {
    const m = mount([SUB, { kind: "part", code: "AN04-001 A", qty: 1 }]);
    try {
      [...m.box.querySelectorAll('[data-testid="pick-overlap"] button')].find((x) => x.textContent.includes("เอาที่เลือกตรงออก")).click(); await sleep(40);
      ok(!m.box.querySelector('[data-testid="pick-overlap"]'), "เอาออกแล้วแบนเนอร์ยังอยู่");
      ok(m.box.textContent.includes("SAAN04-001"), "ซับต้องยังอยู่");
    } finally { m.unmount(); }
  });
  await t("no_overlap_no_warning", async () => {
    const m = mount([SUB, { kind: "part", code: "AN05-002 A", qty: 48 }]);
    try { ok(!m.box.querySelector('[data-testid="pick-overlap"]') && !m.box.querySelector(".rw-pick-chip.dup"), "ไม่ซ้ำแต่เตือน"); } finally { m.unmount(); }
  });
  await t("english_texts_translated", async () => {
    setLang("en");
    try {
      const TH = /[\u0E00-\u0E7F]/;
      const cases = ["⚠ พาร์ทนับซ้ำ 2 เบอร์ — ซับที่เลือกมีพาร์ทนี้อยู่แล้ว", "AN04-001 A · ซับพ่วงมา 12 + เลือกตรงอีก 1 = 13", "เอาที่เลือกตรงออก",
        "ถ้าตั้งใจเบิกเพิ่มเป็นอะไหล่ ยังบันทึกต่อได้ (จะถามยืนยันตอนบันทึก)", "ซ้ำกับซับ", "ซับที่เลือกไว้พ่วงพาร์ทนี้มาแล้ว — เลือกตรงอีกจะนับซ้ำ", "พาร์ทนับซ้ำ",
        "ไม่ได้เลือกพาร์ท 2 เบอร์ที่อยู่ในซับที่เลือกแล้ว (AN04-001 A, AN04-003 A)", "1 เบอร์: AN04-001 A 12+1=13 — ซับที่เลือกพ่วงพาร์ทนี้มาแล้ว (ถ้าเบิกเป็นอะไหล่ตั้งใจ ไม่ต้องแก้)"];
      const bad = cases.map((c) => [c, translateText(c)]).filter(([, e]) => TH.test(e));
      if (bad.length) throw new Error("ยังมีไทยเหลือ: " + JSON.stringify(bad));
    } finally { setLang("th"); }
  });
  return out;
}

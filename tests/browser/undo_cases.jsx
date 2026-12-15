// เทสในเบราว์เซอร์ (โหลดผ่าน Vite ของเว็บ dev) — ปุ่มลบ + "ย้อน" (#3 · src/undoToast.js)
//   tests/ui_browser.mjs เปิดหน้าเปล่าแล้ว import ไฟล์นี้ เรียก run() → คืนผลแต่ละกรณี { name, ok, info }
//   ใช้คอมโพเนนต์จริง (PartGroupBar · useBomEdit · UnitsStep) กับข้อมูลจำลองในหน่วยความจำ — ไม่แตะฐานข้อมูล
import { createElement as h, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ConfirmHost } from "/src/confirm.jsx";
import { removeWithUndo, cancelUndo, insertAt, insertKeyAt, insertNear, nearOf, restoreGroup, UNDO_TTL } from "/src/undoToast.js";
import { PartGroupBar } from "/src/release/releaseUi.jsx";
import { useBomEdit } from "/src/release/bomEdit.jsx";
import { UnitsStep } from "/src/release/ReleaseWizard.jsx";
import { Toaster } from "/src/Toaster.jsx";
import { setLang, translateText } from "/src/i18n-dom.js";
import "/src/release/i18n-release.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(20); } return fn(); };

// เก็บ event ของข้อความแจ้ง
const log = { toasts: [], closes: [] };
window.addEventListener("mls-toast", (e) => log.toasts.push(e.detail));
window.addEventListener("mls-toast-close", (e) => log.closes.push(e.detail));
const reset = () => { cancelUndo(); log.toasts.length = 0; log.closes.length = 0; };
const undoToasts = () => log.toasts.filter((t) => t.action);
const errToasts = () => log.toasts.filter((t) => t.tone === "error");

function mount(el) {
  const box = document.createElement("div"); document.body.appendChild(box);
  const root = createRoot(box);
  flushSync(() => root.render(el));
  return { box, root, unmount: () => { flushSync(() => root.unmount()); box.remove(); } };
}
const click = async (box, sel) => { const b = typeof sel === "string" ? box.querySelector(sel) : sel; if (!b) throw new Error("ไม่เจอปุ่ม " + sel); b.click(); await sleep(30); };

export async function run() {
  const out = [];
  const t = async (name, fn) => { reset(); try { const info = await fn(); out.push({ name, ok: true, info: info ?? null }); } catch (e) { out.push({ name, ok: false, info: String((e && e.stack) || e).slice(0, 600) }); } };
  const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
  const ok = (v, m) => { if (!v) throw new Error(m); };
  const host = mount(h(ConfirmHost));

  // ── ข้อ 4: กันหลอก ──
  await t("guard_requires_function", () => {
    for (const bad of [undefined, null, "", 0, {}, "() => 1"]) {
      let threw = false; try { removeWithUndo({ text: "ลบ X แล้ว", undo: bad }); } catch { threw = true; }
      ok(threw, "undo = " + JSON.stringify(bad) + " ต้องไม่ผ่าน");
    }
    let threw = false; try { removeWithUndo({ text: "", undo: () => true }); } catch { threw = true; }
    ok(threw, "ข้อความว่างต้องไม่ผ่าน");
    eq(undoToasts().length, 0, "ไม่ผ่าน = ไม่ขึ้นข้อความ");
  });

  // ── ข้อ 2: กดครั้งเดียว ──
  await t("undo_runs_once", async () => {
    let n = 0;
    const u = removeWithUndo({ text: "ลบ A แล้ว", undo: () => { n++; return true; } });
    const r1 = await u.run(); const r2 = await u.run(); await undoToasts()[0].action.run();
    eq([n, r1, r2], [1, true, false], "undo ต้องทำครั้งเดียว");
    ok(log.closes.some((c) => c.id === u.id), "กดแล้วต้องปิดข้อความ");
    eq(undoToasts()[0].ttl, UNDO_TTL, "ค้าง 8 วิ"); eq(UNDO_TTL, 8000, "8 วิ");
  });

  // ── ข้อ 1: เปลี่ยนบริบท ──
  await t("cancel_scope_blocks_undo", async () => {
    let a = 0, b = 0;
    const ua = removeWithUndo({ text: "ลบ A แล้ว", scope: "plan:1", undo: () => { a++; return true; } });
    const ub = removeWithUndo({ text: "ลบ B แล้ว", scope: "plan:2", undo: () => { b++; return true; } });
    cancelUndo("plan:1");
    eq([await ua.run(), a], [false, 0], "ยกเลิกแล้ว ย้อนไม่ได้");
    ok(log.closes.some((c) => c.id === ua.id), "ยกเลิก = ปิดข้อความ");
    eq([await ub.run(), b], [true, 1], "บริบทอื่นไม่โดน");
  });

  await t("undo_error_reported", async () => {
    const u1 = removeWithUndo({ text: "ลบ A แล้ว", failText: "คืน A ไม่สำเร็จ", undo: () => { throw new Error("พัง"); } });
    eq(await u1.run(), false, "โยน error = false");
    const u2 = removeWithUndo({ text: "ลบ B แล้ว", failText: "คืน B ไม่สำเร็จ", undo: async () => ({ ok: false, error: "เน็ตหลุด" }) });
    eq(await u2.run(), false, "ok:false = false");
    eq(errToasts().map((x) => x.text), ["คืน A ไม่สำเร็จ: พัง", "คืน B ไม่สำเร็จ: เน็ตหลุด"], "แจ้งสีแดง");
  });

  // ── ข้อ 2: clamp ตำแหน่ง / ไม่ใส่ซ้ำ ──
  await t("insert_clamp_and_no_dup_key", () => {
    eq(insertAt(["a", "b"], 9, "x"), ["a", "b", "x"], "เกินท้าย = ต่อท้าย");
    eq(insertAt(["a", "b"], -3, "x"), ["x", "a", "b"], "ติดลบ = หัว");
    eq(insertAt(null, 1, "x"), ["x"], "ว่าง");
    eq(insertAt(["a"], NaN, "x"), ["a", "x"], "NaN = ท้าย");
    const o = { k1: 1, k2: 2 };
    eq(Object.keys(insertKeyAt(o, 1, "k9", 9)), ["k1", "k9", "k2"], "ใส่ตำแหน่งเดิม");
    const a0 = ["a", "b", "c", "d"]; const nb = nearOf(a0, 2);                       // ลบ c (ข้างเคียง b / d)
    eq(insertNear(["a", "d"], "c", nb), ["a", "c", "d"], "b หายแล้ว → ก่อน d");
    eq(insertNear(["d", "b", "a"], "c", nb), ["d", "b", "c", "a"], "b ยังอยู่ (ย้ายที่) → ต่อหลัง b");
    eq(insertNear(["x"], "c", nb), ["x", "c"], "ไม่เหลือทั้งคู่ → index clamp");
    eq(insertNear(["b", "c2"], "a", nearOf(a0, 0)), ["a", "b", "c2"], "เดิมเป็นแถวแรก → หัว");
    ok(insertKeyAt(o, 0, "k1", 5) === o, "key ซ้ำ = ไม่ใส่ซ้ำ");
  });

  await t("restore_group_respects_reassigned", () => {
    const removed = { group: { name: "B", prefixes: ["BB"] }, index: 1, ov: { P1: "B", P2: "B" } };
    const r = restoreGroup({ groups: [{ name: "A" }, { name: "C" }], catOv: { P2: "C", P3: "A" } }, removed);
    eq(r.partGroups.map((g) => g.name), ["A", "B", "C"], "กลับตำแหน่งเดิม");
    eq(r.catOv, { P2: "C", P3: "A", P1: "B" }, "P2 ถูกจัดใหม่แล้ว = ไม่ทับ");
    const r2 = restoreGroup({ groups: [{ name: "B" }], catOv: {} }, { group: { name: "B" }, index: 0, ov: {} });
    eq([r2.partGroups.length, r2.already], [1, true], "มีหมวดชื่อนี้แล้ว = ไม่ใส่ซ้ำ");
  });

  // ── ลบหมวด (บันทึกลงฐาน) ──
  // ตัวห่อ: state ของใบ + onChange คืนผลบันทึกตามคิว saves (true = สำเร็จ · "ข้อความ" = พัง)
  function GroupHarness({ init, saves, calls, scope = "grp:P1", ctl = {} }) {
    const [p, setP] = useState(init);
    ctl.set = setP;
    const onChange = (patch) => { calls.push(patch); setP((x) => ({ ...x, ...patch })); const s = saves.shift(); return Promise.resolve(s === true || s === undefined ? { ok: true } : { ok: false, error: s }); };
    useEffect(() => { localStorage.setItem("mls.grpEdit", "1"); }, []);
    return h("div", { "data-groups": (p.partGroups || []).map((g) => g.name).join(","), "data-ov": JSON.stringify(p.catOv || {}) },
      h(PartGroupBar, { mode: "setting", groups: p.partGroups, catOv: p.catOv, bom: { panels: {}, subs: {} }, counts: new Map(), onChange, undoScope: scope }));
  }
  localStorage.setItem("mls.grpEdit", "1");
  const G0 = { partGroups: [{ name: "A", prefixes: [] }, { name: "B", prefixes: ["BB"] }, { name: "C", prefixes: [] }], catOv: {} };
  const groupsOf = (m) => m.box.firstChild.getAttribute("data-groups");
  const ovOf = (m) => JSON.parse(m.box.firstChild.getAttribute("data-ov"));

  await t("group_empty_delete_then_undo", async () => {
    const calls = []; const m = mount(h(GroupHarness, { init: G0, saves: [true, true], calls }));
    await click(m.box, '[aria-label="ลบหมวด B"]');
    const u = await until(() => undoToasts()[0]); ok(u, "บันทึกสำเร็จ = ขึ้นย้อน");
    eq(groupsOf(m), "A,C", "ลบแล้ว"); ok(/ลบหมวด B แล้ว/.test(u.text), "ข้อความบอกชื่อ");
    await u.action.run(); await sleep(50);
    eq(groupsOf(m), "A,B,C", "ย้อน = ตำแหน่งเดิม"); eq(calls.length, 2, "บันทึกคืน 1 ครั้ง");
    await u.action.run(); await sleep(30); eq(calls.length, 2, "กดซ้ำไม่บันทึกซ้ำ");
    m.unmount();
  });

  await t("group_delete_save_fails_no_undo", async () => {
    const calls = []; const m = mount(h(GroupHarness, { init: G0, saves: ["เน็ตหลุด"], calls }));
    await click(m.box, '[aria-label="ลบหมวด B"]'); await sleep(150);
    eq([calls.length, undoToasts().length], [1, 0], "บันทึกพัง = ไม่ขึ้นย้อน");
    m.unmount();
  });

  await t("group_undo_save_fails_shows_error", async () => {
    const calls = []; const m = mount(h(GroupHarness, { init: G0, saves: [true, "session หมดอายุ"], calls }));
    await click(m.box, '[aria-label="ลบหมวด B"]');
    const u = await until(() => undoToasts()[0]); await u.action.run(); await sleep(50);
    const e = errToasts()[0]; ok(e && /คืนหมวด B ยังไม่ได้บันทึกลงฐาน: session หมดอายุ/.test(e.text), "แจ้ง error: " + JSON.stringify(errToasts()));
    m.unmount();
  });

  await t("group_with_manual_parts_asks_and_restores", async () => {
    const init = { ...G0, catOv: { P1: "B", P2: "B", P3: "A" } };
    const calls = [], ctl = {}; const m = mount(h(GroupHarness, { init, saves: [true, true, true], calls, ctl }));
    await click(m.box, '[aria-label="ลบหมวด B"]');
    const card = await until(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "ลบหมวด"));
    ok(card, "ต้องถามก่อน (มีพาร์ทจัดมือ)");
    ok(/พาร์ท 2 ตัว/.test(document.body.textContent), "บอกจำนวนพาร์ท");
    eq(calls.length, 0, "ยังไม่ลบก่อนตอบ");
    card.click(); const u = await until(() => undoToasts()[0]);
    eq(ovOf(m), { P3: "A" }, "ล้างการจัดมือของหมวด B");
    // ระหว่างรอ: จัด P2 ไปหมวด C เอง → ย้อนต้องไม่ทับ P2
    flushSync(() => ctl.set((x) => ({ ...x, catOv: { ...x.catOv, P2: "C" } })));
    await sleep(20);
    await u.action.run(); await sleep(50);
    eq(ovOf(m), { P3: "A", P2: "C", P1: "B" }, "คืนเฉพาะที่ยังไม่ถูกจัดใหม่");
    m.unmount();
  });

  await t("group_cancel_asking_keeps_all", async () => {
    const calls = []; const m = mount(h(GroupHarness, { init: { ...G0, catOv: { P1: "B" } }, saves: [true], calls }));
    await click(m.box, '[aria-label="ลบหมวด B"]');
    const no = await until(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "ยกเลิก"));
    no.click(); await sleep(60);
    eq([calls.length, groupsOf(m), undoToasts().length], [0, "A,B,C", 0], "ยกเลิก = ไม่ลบ");
    m.unmount();
  });

  await t("group_context_change_cancels", async () => {
    const calls = []; const m = mount(h(GroupHarness, { init: G0, saves: [true, true], calls, scope: "grp:P1" }));
    await click(m.box, '[aria-label="ลบหมวด B"]');
    const u = await until(() => undoToasts()[0]);
    m.root.render(h(GroupHarness, { init: G0, saves: [true], calls, scope: "grp:P2" }));   // เปลี่ยนใบ
    await sleep(40);
    ok(log.closes.some((c) => c.id === u.id), "เปลี่ยนใบ = ปิดข้อความ");
    eq(await u.action.run(), false, "ย้อนไม่ได้แล้ว"); eq(calls.length, 1, "ไม่บันทึกคืนลงใบอื่น");
    m.unmount();
  });

  // ── แถวใหม่ในตาราง BOM ──
  let api = null;
  function BomHarness({ planId }) {
    const [plan] = useState(() => ({ id: planId, v: 1, units: [], bom: { panels: {}, subs: {} }, extra: [], mods: [] }));
    if (plan.id !== planId) plan.id = planId;
    api = useBomEdit({ plan, onSaveDirect: async () => {} });
    return h("div", { "data-n": api.drafts.map((d) => d.code).join(",") });
  }
  const draftsOf = (m) => m.box.firstChild.getAttribute("data-n");
  await t("bom_draft_delete_undo_position_and_once", async () => {
    const m = mount(h(BomHarness, { planId: "P1" }));
    const ids = [];
    for (const c of ["X1", "X2", "X3"]) { flushSync(() => { ids.push(api.addDraft({ code: c })); }); await sleep(5); }
    eq(draftsOf(m), "X1,X2,X3", "เพิ่ม 3 แถว");
    flushSync(() => api.delDraft(ids[1])); await sleep(20);
    const u = await until(() => undoToasts()[0]); ok(/ลบแถวใหม่ X2 แล้ว/.test(u.text), "บอกชื่อ");
    flushSync(() => api.delDraft(ids[0])); await sleep(20);            // ลบแถวอื่นต่อ (ตำแหน่งเพี้ยน)
    const u2 = undoToasts()[1];
    await u.action.run(); await sleep(30);
    eq(draftsOf(m), "X2,X3", "ตำแหน่ง clamp (แถวหน้าหายไปแล้ว)");
    await u.action.run(); await sleep(30); eq(draftsOf(m), "X2,X3", "กดซ้ำไม่ใส่ซ้ำ");
    await u2.action.run(); await sleep(30); eq(draftsOf(m), "X1,X2,X3", "คืนอีกแถว ตำแหน่งเดิม");
    m.unmount();
  });

  await t("bom_draft_save_or_plan_change_cancels", async () => {
    const m = mount(h(BomHarness, { planId: "P1" }));
    let id; flushSync(() => { id = api.addDraft({ code: "Y1" }); }); await sleep(5);
    flushSync(() => api.delDraft(id)); const u = await until(() => undoToasts()[0]);
    flushSync(() => api.clear());                                       // บันทึกสำเร็จ / ล้างที่แก้ เรียก clear()
    eq(await u.action.run(), false, "หลังบันทึก ย้อนไม่ได้");
    let id2; flushSync(() => { id2 = api.addDraft({ code: "Y2" }); }); await sleep(5);
    flushSync(() => api.delDraft(id2)); const u3 = await until(() => undoToasts()[1]);
    m.root.render(h(BomHarness, { planId: "P2" })); await sleep(30);      // เปลี่ยนใบ
    eq(await u3.action.run(), false, "เปลี่ยนใบ ย้อนไม่ได้");
    eq(draftsOf(m), "", "ไม่มีแถวแทรกเข้าใบใหม่");
    m.unmount();
  });

  // ── แถวที่อยู่ในตัวช่วยปล่อยงาน ──
  function UnitsHarness({ init }) {
    const [u, setU] = useState(init);
    return h("div", { "data-u": u.map((r) => r.addr).join(",") },
      h(UnitsStep, { units: u, total: u.length, setUnits: setU, usedAddr: new Set(), ui: { row: {}, block: [], warn: [] }, cnt: [], pdfs: [], go: () => {} }));
  }
  const rows = (k) => ["A-01", "A-02", "A-03", "A-04"].slice(0, k).map((a, i) => ({ addr: a, unit: "U" + (i + 1) }));
  const unitsOf = (m) => m.box.firstChild.getAttribute("data-u");
  await t("wizard_row_delete_undo_clamp_once", async () => {
    const m = mount(h(UnitsHarness, { init: rows(4) }));
    await click(m.box, '[aria-label="ลบแถว 4"]');
    const u = await until(() => undoToasts()[0]); ok(/ลบแถว A-04 แล้ว/.test(u.text), "บอกชื่อ");
    await click(m.box, '[aria-label="ลบแถว 1"]'); await click(m.box, '[aria-label="ลบแถว 1"]');   // ลบแถวหน้าอีก 2 แถว
    eq(unitsOf(m), "A-03", "เหลือแถวเดียว");
    await u.action.run(); await sleep(30);
    eq(unitsOf(m), "A-03,A-04", "ตำแหน่งเดิม (4) clamp เป็นท้าย");
    await u.action.run(); await sleep(30); eq(unitsOf(m), "A-03,A-04", "กดซ้ำไม่ใส่ซ้ำ");
    const keys = [...m.box.querySelectorAll('[aria-label^="ลบแถว "]')].map((b) => b.getAttribute("aria-label"));
    eq(new Set(keys).size, keys.length, "ปุ่ม/แถวไม่ซ้ำ");
    m.unmount();
  });

  await t("wizard_leave_step_cancels", async () => {
    const m = mount(h(UnitsHarness, { init: rows(2) }));
    await click(m.box, '[aria-label="ลบแถว 1"]');
    const u = await until(() => undoToasts()[0]);
    m.unmount();                                                        // ไปขั้นอื่น / ปิดตัวช่วย / บันทึก
    ok(log.closes.some((c) => c.id === u.id), "ออกจากขั้น = ปิดข้อความ");
    eq(await u.action.run(), false, "ย้อนไม่ได้แล้ว");
  });

  // ── ตัวแสดงข้อความแจ้ง (Toaster จริง) ──
  const toastEv = (d) => flushSync(() => window.dispatchEvent(new CustomEvent("mls-toast", { detail: d })));
  await t("toaster_tap_text_keeps_undo", async () => {
    const m = mount(h(Toaster)); let n = 0;
    toastEv({ id: "u1", text: "ลบแถว A-01 แล้ว", ttl: 60000, action: { run: () => { n++; } } });
    toastEv({ text: "บันทึกแล้ว", tone: "success" });
    await sleep(20);
    const cards = () => [...m.box.querySelectorAll(".mls-toast")];
    eq(cards().length, 2, "2 ใบ");
    cards()[0].querySelector("span").click(); await sleep(20);
    eq(cards().length, 2, "แตะข้อความของใบที่มีย้อน = ไม่ปิด (ถุงมือแตะพลาด)");
    cards()[1].click(); await sleep(20);
    eq(cards().length, 1, "ใบธรรมดา แตะ = ปิดเหมือนเดิม");
    const btn = m.box.querySelector("[data-undo]"); ok(btn && btn.textContent === "ย้อน", "ปุ่มย้อน");
    btn.click(); await sleep(20);
    eq([n, cards().length], [1, 0], "กดย้อน = ทำ + ปิด");
    flushSync(() => window.dispatchEvent(new CustomEvent("mls-toast-close", { detail: { id: "nope" } })));
    m.unmount();
  });

  await t("toaster_cap_keeps_undo_cards", async () => {
    const m = mount(h(Toaster));
    toastEv({ id: "u1", text: "ลบแถว A-01 แล้ว", ttl: 60000, action: { run() {} } });
    toastEv({ id: "u2", text: "ลบแถว A-02 แล้ว", ttl: 60000, action: { run() {} } });
    for (const k of [1, 2, 3, 4]) toastEv({ text: "แจ้ง " + k, ttl: 60000 });
    await sleep(20);
    const txt = [...m.box.querySelectorAll(".mls-toast span")].map((x) => x.textContent);
    eq(txt, ["ลบแถว A-01 แล้ว", "ลบแถว A-02 แล้ว", "แจ้ง 3", "แจ้ง 4"], "เกิน 4 ใบ ทิ้งใบธรรมดาเก่าก่อน ใบย้อนอยู่ต่อ");
    flushSync(() => window.dispatchEvent(new CustomEvent("mls-toast-close", { detail: { id: "u1" } }))); await sleep(20);
    eq(m.box.querySelectorAll("[data-undo]").length, 1, "ปิดตาม id");
    m.unmount();
  });

  await t("english_texts_translated", async () => {
    setLang("en");
    try {
      const m = mount(h(Toaster));
      toastEv({ id: "u1", text: "ลบแถว A-01 แล้ว", ttl: 60000, action: { run() {} } }); await sleep(20);
      eq(m.box.querySelector("[data-undo]").textContent, "Undo", "ปุ่ม EN");
      m.unmount();
      const TH = /[\u0E00-\u0E7F]/;
      const cases = ["ลบหมวด ACCESSORY แล้ว", "ลบหมวด ACCESSORY แล้ว · พาร์ทที่จัดเอง 12 ตัวกลับไปแยกอัตโนมัติ", "ลบหมวด ACCESSORY?",
        'พาร์ท 12 ตัวที่จัดเข้าหมวด ACCESSORY เอง จะกลับไปแยกหมวดอัตโนมัติ — ลบแล้วกด "ย้อน" ได้ 8 วินาที',
        "คืนหมวด ACCESSORY ยังไม่ได้บันทึกลงฐาน", "คืนหมวด ACCESSORY ยังไม่ได้บันทึกลงฐาน: timeout", "ย้อนไม่สำเร็จ", "ย้อนไม่สำเร็จ: timeout",
        "ลบแถวใหม่ AL01-002 แล้ว", "ลบแถวใหม่ (ยังไม่ใส่เบอร์) แล้ว", "ลบแถว 25-W-201 แล้ว", "ลบหมวด", "ยกเลิก"];
      const bad = cases.map((c) => [c, translateText(c)]).filter(([, e]) => TH.test(e));
      eq(bad, [], "ยังมีไทยเหลือ");
    } finally { setLang("th"); }
  });

  host.unmount();
  return out;
}

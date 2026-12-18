// "+ เพิ่มรายการ": แก้ความยาวของเบอร์ที่เพิ่มเองในตาราง Total Part แล้วต้องถูกบันทึก (ใช้ useBomEdit จริง) · ชื่อเบอร์ (Description) เข้า part_master ตอนปล่อยล็อต — ว่าง / เท่าเลขเบอร์ = ใส่ให้ · มีชื่ออื่นอยู่แล้ว = คงเดิม + เตือน
//   ใช้ I/O จำลองในหน่วยความจำ ไม่แตะฐาน · อีกครึ่ง (ยอดใบปะหน้า / Site Item / วัสดุตามแบบ) เทสใน test_72_add_item.py
import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { fillExtraNames } from "/src/release/releaseApi.js";
import { needOf } from "/src/release/releaseCore.js";
import { useBomEdit } from "/src/release/bomEdit.jsx";
import { ConfirmHost } from "/src/confirm.jsx";
import { setLang, translateText } from "/src/i18n-dom.js";
import "/src/release/i18n-release.js";

export async function run() {
  const out = [];
  const t = async (name, fn) => { try { out.push({ name, ok: true, info: (await fn()) ?? null }); } catch (e) { out.push({ name, ok: false, info: String((e && e.stack) || e).slice(0, 400) }); } };
  const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
  const run1 = async (pms, extra, rows) => {
    const saved = [];
    const notes = await fillExtraNames({ projectId: "x", extra }, rows, { load: async () => pms, save: async (pm, name) => { saved.push([pm.part_no, name]); } });
    return { notes, saved };
  };
  const part = (code, d, kind = "part") => ({ kind, code, qty: 5, d });
  const row = (code) => ({ code, kind: "part", qty: 5 });


  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(20); } return fn(); };
  const mount = (el) => { const box = document.createElement("div"); document.body.appendChild(box); const root = createRoot(box); flushSync(() => root.render(el)); return { box, unmount: () => { root.unmount(); box.remove(); } }; };
  const confirmHost = mount(h(ConfirmHost));
  const click = async (el) => { el.click(); await sleep(30); };
  const lenCase = async (extraRow) => {
    const saved = [];
    const plan0 = { ro: "P-X", units: [], picks: [], bom: { panels: {}, subs: {}, parts: {} }, extra: [extraRow] };
    function Harness() {
      const [plan] = useState(plan0);
      const ed = useBomEdit({ plan, onSaveDirect: async (np) => { saved.push(np); } });
      const r = needOf(plan).parts[0];
      return h("div", null, ed.eCell({ ...r, kind: "part" }, "l", "p0", h("span", null, String(r.l ?? "—"))), ed.barEl);
    }
    const m = mount(h(Harness));
    await click(m.box.querySelector("button.bm-qbtn"));
    const inp = m.box.querySelector("input.bm-in"); if (!inp) throw new Error("ไม่มีช่องกรอกความยาว");
    inp.value = "203.2"; inp.blur(); await sleep(60);
    const bar = m.box.querySelector(".rt-edbar"); if (!bar) throw new Error("แก้ความยาวแล้วไม่มีแถบบันทึก (ที่แก้ค้างถูกทิ้ง)");
    await click([...bar.querySelectorAll("button")].find((b) => b.classList.contains("bm-nom")));
    const ok = await until(() => document.querySelector(".mls-confirm-btn.ok")); await click(ok);
    await until(() => saved.length);
    m.unmount(); return saved[0];
  };
  await t("extra_row_length_edit_in_total_part_is_saved", async () => {
    const np = await lenCase({ kind: "part", code: "LL-1", qty: 40, d: "Lug", l: null, inv: "A1", dest: "CUTTING" });
    eq(np.extra[0].l, 203.2, "ความยาวต้องลง plan.extra");
    eq(needOf(np).parts[0].l, 203.2, "แล้วใบปล่อย / ล็อตต้องเห็นความยาว");
    eq(Object.keys(np.bom.parts), [], "ต้องไม่สร้างเบอร์ปลอมใน BOM");
  });
  await t("extra_row_other_fields_keep_other_data", async () => {
    const np = await lenCase({ kind: "part", code: "LL-1", qty: 40, d: "Lug · วัสดุตามแบบ: 6063", l: 100, inv: "A1", dest: "CUTTING", cat: "SITE ITEM", dm: "6063", ref: { item: 4, code: "SEE DRAWING" }, src: "x.pdf", at: "T", by: "U" });
    const x = np.extra[0];
    eq([x.qty, x.d, x.inv, x.dm, x.ref, x.cat, x.dest, x.src, x.at, x.by, x.l], [40, "Lug · วัสดุตามแบบ: 6063", "A1", "6063", { item: 4, code: "SEE DRAWING" }, "SITE ITEM", "CUTTING", "x.pdf", "T", "U", 203.2], "ช่องอื่นไม่หาย (หมวด / ลิงก์ใบปะหน้า / วัสดุตามแบบ)");
    eq(np.extra.length, 1, "ไม่เพิ่มแถวซ้ำ");
  });

  await t("empty_or_same_as_code_gets_description", async () => {
    const r = await run1([{ id: 1, part_no: "LL-1", part_name: "" }, { id: 2, part_no: "LL-2", part_name: "ll-2" }], [part("LL-1", "Lug A"), part("LL-2", "Lug B")], [row("LL-1"), row("LL-2")]);
    eq(r.saved, [["LL-1", "Lug A"], ["LL-2", "Lug B"]], "บันทึกชื่อ"); eq(r.notes, [], "ไม่มีเตือน");
  });
  await t("existing_other_name_kept_with_note", async () => {
    const r = await run1([{ id: 1, part_no: "LL-1", part_name: "Old name" }], [part("LL-1", "New text")], [row("LL-1")]);
    eq(r.saved, [], "ต้องไม่ทับ"); eq(r.notes.length, 1, "ต้องเตือน 1 ข้อ");
    if (!r.notes[0].startsWith("LL-1:")) throw new Error("เตือนไม่ขึ้นด้วยเบอร์: " + r.notes[0]);
  });
  await t("same_name_no_note_no_write", async () => {
    const r = await run1([{ id: 1, part_no: "LL-1", part_name: "Same" }], [part("LL-1", "same")], [row("LL-1")]);
    eq(r.saved, [], "ชื่อเดียวกันไม่ต้องเขียน"); eq(r.notes, [], "ไม่ต้องเตือน");
  });
  await t("skips_hw_blank_and_rows_not_in_lot", async () => {
    const r = await run1([{ id: 1, part_no: "LL-1", part_name: "" }, { id: 2, part_no: "LL-3", part_name: "" }], [part("SCREW", "x", "hw"), part("LL-1", "  "), part("LL-3", "Other")], [row("LL-1")]);
    eq(r.saved, [], "hw / ชื่อว่าง / เบอร์ที่ไม่ได้อยู่ในล็อต ต้องไม่ถูกแตะ");
  });
  await t("english_texts_translated", async () => {
    setLang("en");
    try {
      const TH = /[\u0E00-\u0E7F]/;
      const cases = ["LL-1: แก้ L วัตถุดิบ ของเบอร์ที่เพิ่มเองตรงนี้ไม่ได้ — ลบแถวแล้วเพิ่มใหม่ที่ \"+ เพิ่มรายการ\"", "+ เพิ่ม SEE DRAWING ×40", "ตามใบปะหน้า: SEE DRAWING", "• แนบไฟล์แบบ PDF 1 ไฟล์ (เก็บบนเซิร์ฟเวอร์ในวง LAN)", "LL-1: คงชื่อเดิมของเบอร์ไว้ — ชื่อที่พิมพ์ในรายการเพิ่มต่างจากชื่อในระบบ",
        "วัสดุตามแบบ (ถ้าต่างจาก INV)", "วัสดุตามแบบ", "แบบ PDF", "แนบ PDF", "แนบไฟล์แบบ PDF เป็นแบบอ้างอิง (เก็บบนเซิร์ฟเวอร์ในวง LAN)", "เอาไฟล์แนบออก", "SITE ITEM (ส่งไซต์)",
        "ผูกกับบรรทัดนี้ในใบปะหน้า — แก้ Code แล้วคำเตือนใบปะหน้ายังหายเมื่อจำนวนครบ",
        "ไฟล์ที่แนบเก็บบนเซิร์ฟเวอร์ในวง LAN — แนบ / เปิดดูได้เฉพาะเมื่อต่อเซิร์ฟเวอร์ · ถ้าเก็บไฟล์ไม่สำเร็จ ระบบยังบันทึกรายการให้",
        "บันทึกรายการแล้ว แต่แนบไฟล์แบบไม่สำเร็จ — แนบไฟล์ได้เฉพาะเมื่อต่อเซิร์ฟเวอร์ในวง LAN"];
      const bad = cases.map((c) => [c, translateText(c)]).filter(([, e]) => TH.test(e));
      if (bad.length) throw new Error("ยังมีไทยเหลือ: " + JSON.stringify(bad));
    } finally { setLang("th"); }
  });
  confirmHost.unmount();
  return out;
}

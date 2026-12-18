// "+ เพิ่มรายการ": ชื่อเบอร์ (Description) เข้า part_master ตอนปล่อยล็อต — ว่าง / เท่าเลขเบอร์ = ใส่ให้ · มีชื่ออื่นอยู่แล้ว = คงเดิม + เตือน
//   ใช้ I/O จำลองในหน่วยความจำ ไม่แตะฐาน · อีกครึ่ง (ยอดใบปะหน้า / Site Item / วัสดุตามแบบ) เทสใน test_72_add_item.py
import { fillExtraNames } from "/src/release/releaseApi.js";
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
      const cases = ["+ เพิ่ม SEE DRAWING ×40", "ตามใบปะหน้า: SEE DRAWING", "• แนบไฟล์แบบ PDF 1 ไฟล์ (เก็บบนเซิร์ฟเวอร์ในวง LAN)", "LL-1: คงชื่อเดิมของเบอร์ไว้ — ชื่อที่พิมพ์ในรายการเพิ่มต่างจากชื่อในระบบ",
        "วัสดุตามแบบ (ถ้าต่างจาก INV)", "วัสดุตามแบบ", "แบบ PDF", "แนบ PDF", "แนบไฟล์แบบ PDF เป็นแบบอ้างอิง (เก็บบนเซิร์ฟเวอร์ในวง LAN)", "เอาไฟล์แนบออก", "SITE ITEM (ส่งไซต์)",
        "ผูกกับบรรทัดนี้ในใบปะหน้า — แก้ Code แล้วคำเตือนใบปะหน้ายังหายเมื่อจำนวนครบ",
        "ไฟล์ที่แนบเก็บบนเซิร์ฟเวอร์ในวง LAN — แนบ / เปิดดูได้เฉพาะเมื่อต่อเซิร์ฟเวอร์ · ถ้าเก็บไฟล์ไม่สำเร็จ ระบบยังบันทึกรายการให้",
        "บันทึกรายการแล้ว แต่แนบไฟล์แบบไม่สำเร็จ — แนบไฟล์ได้เฉพาะเมื่อต่อเซิร์ฟเวอร์ในวง LAN"];
      const bad = cases.map((c) => [c, translateText(c)]).filter(([, e]) => TH.test(e));
      if (bad.length) throw new Error("ยังมีไทยเหลือ: " + JSON.stringify(bad));
    } finally { setLang("th"); }
  });
  return out;
}

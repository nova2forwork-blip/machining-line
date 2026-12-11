"""TC-REDO — แก้จากการลบแล้วลงใหม่ P-002 → P-005 + M-001 / M-005..M-008 ด้วยไฟล์จริงบนหน้าจอ 2026-12-10
ข้อมูลในเทสเป็นโปรเจกต์สมมติ (PYT-*)
"""
import json
import subprocess
from pathlib import Path

import pytest

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
CORE = (ROOT / "src" / "release" / "releaseCore.js").as_uri()
ORDER = (ROOT / "src" / "release" / "orderSheet.js").as_uri()
SHEET = (ROOT / "src" / "release" / "lotSheetExport.js").as_uri()
SRC = lambda p: (ROOT / "src" / "release" / p).read_text(encoding="utf-8")  # noqa: E731


def _node(script):
    out = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True).stdout
    return json.loads(out)


@R
def test_swapped_day_month_date_is_fixed_only_when_before_reference():
    """TC-REDO-001 ใบ Modify พิมพ์ 9/11/26 (9 พ.ย.) แต่ Excel เก็บเป็น 11 ก.ย. → มาก่อนใบที่อ้างถึง = สลับวัน/เดือนให้"""
    d = _node("""
const O = await import(%s);
const f = O.fixSwappedDate;
process.stdout.write(JSON.stringify([
  f("2026-09-11", "2026-11-03", "2026-12-10"),   // สลับได้ → 2026-11-09
  f("2026-11-11", "2026-11-03", "2026-12-10"),   // ไม่ก่อนขั้นต่ำ → คงเดิม
  f("2026-09-25", "2026-11-03", "2026-12-10"),   // วัน > 12 สลับไม่ได้ → คงเดิม
  f("2026-03-02", "2026-11-03", "2026-12-10"),   // สลับแล้ว (3 ก.พ.) ยังก่อนขั้นต่ำ → คงเดิม
  f("2026-01-12", "2026-11-03", "2026-12-10"),   // สลับเป็น 1 ธ.ค. (หลังขั้นต่ำ ไม่เกินวันนี้) → ใช้ค่าที่สลับ
  f("2026-09-11", "", "2026-12-10"),             // ไม่มีขั้นต่ำ → คงเดิม
]));
""" % json.dumps(ORDER))
    assert d == ["2026-11-09", "2026-11-11", "2026-09-25", "2026-03-02", "2026-12-01", "2026-09-11"]


@R
def test_drawing_only_rows_go_to_every_referenced_release_using_the_code():
    """TC-REDO-002 M อ้างถึงหลายใบ: แถวที่ไม่มีจำนวน (Rev / สี) → ทุกใบที่ BOM ใช้เบอร์นั้น · แถวที่มีจำนวน → ใบเดียว (กันนับซ้ำ)"""
    d = _node("""
const C = await import(%s);
const P = (id, ro, parts) => ({ id, ro, bom: { panels: {}, subs: {}, parts: Object.fromEntries(parts.map((c) => [c, {}])) } });
const plans = [P(2, "P-902", ["PA1-001 A", "PA2-001 A"]), P(4, "P-904", ["PB1-001 A"]), P(5, "P-905", ["PA1-001 A", "PB1-001 A", "PC1-001 A"])];
const rel = new Map([["PA1-001", new Set(["P-902"])], ["PB1-001", new Set(["P-904"])], ["PC1-001", new Set(["P-905"])]]);
const items = [{ code: "PA1-001", rev: "B" }, { code: "PA2-001", rev: "A" }, { code: "PB1-001", rev: "A" }, { code: "PC1-001", rev: "A" }, { code: "PA1-001", qty: 4 }];
const r = C.splitModify(items, plans, rel);
process.stdout.write(JSON.stringify(r.groups.map((g) => [g.plan.ro, g.items.map((i) => i.code + (i.qty ? "x" + i.qty : ""))])));
""" % json.dumps(CORE))
    assert d == [["P-902", ["PA1-001", "PA2-001", "PA1-001x4"]], ["P-904", ["PB1-001"]], ["P-905", ["PA1-001", "PB1-001", "PC1-001"]]]


@R
def test_finish_change_from_modify_reaches_the_sheet():
    """TC-REDO-003 Modify เปลี่ยนสี (F1 → F1B) → ใบของใบนั้นใช้สีใหม่ (finOv · ใบเก่าที่ยังไม่มี finOv อ่านจากประวัติ M) + replay ล้างได้"""
    d = _node("""
const C = await import(%s);
const base = { ro: "P-902", units: [{ addr: "A1", unit: "U1" }],
  bom: { parts: { "PA1-001 A": { d: "ANGLE", l: 75, f: "F1", u: "pcs." } }, subs: {}, panels: { U1: { items: [["part", "PA1-001 A", 2]] } } } };
const m = { no: 5, ver: "M-005", date: "2026-11-09", by: "t", items: [{ code: "PA1-001 A", kind: "part", type: "fin", before: "F1", after: "F1B" }], bomEdits: [] };
const p1 = C.applyModToPlan(base, m);
const legacy = { ...base, mods: [m] };                 // บันทึกก่อนมี finOv
const back = C.replayMods(p1, []);                     // ย้อน M ทั้งหมด → กลับเป็นสีเดิม
const f = (p) => C.needOf(p).parts.find((x) => x.code === "PA1-001 A").f;
process.stdout.write(JSON.stringify([f(base), f(p1), f(legacy), f(back), p1.finOv]));
""" % json.dumps(CORE))
    assert d[:4] == ["F1", "F1B", "F1B", "F1"]
    assert d[4] == {"PA1-001 A": {"to": "F1B", "ver": "M-005"}}


@R
def test_lot_sheet_rev_falls_back_to_latest_drawing_rev():
    """TC-REDO-004 ล็อตที่ปล่อยก่อน M → แถวในล็อตไม่มี Rev → ช่อง REV ของใบปล่อยใช้ Rev ล่าสุดของแบบ (เดิมว่างทั้งใบ)"""
    src = SRC("lotSheetExport.js")
    assert 'r.rev || p.rev || planDwgRev(plan, r.code) || ""' in src
    d = _node("""
const C = await import(%s);
const plan = { bom: { parts: { "PA1-001 A": { rev: "" } }, subs: {}, panels: {} },
  mods: [{ ver: "M-005", items: [], sheet: { items: [{ code: "PA1-001", rev: "A" }] } }] };
process.stdout.write(JSON.stringify(C.planDwgRev(plan, "PA1-001 A")));
""" % json.dumps(CORE))
    assert d == "A"


@R
def test_wizard_and_modify_dialog_rules_in_source():
    """TC-REDO-005 กฎในหน้าจอ: ใบปะหน้าใบใหม่ทับเลข / วันที่ที่ระบบเติม · ใบสั่งวัตถุดิบไม่เติมเลข · M พิมพ์เบอร์ผิด 1 ตัว ·
    เบอร์ที่เป็นลูกใหม่ใน BOM ไม่ต้องใส่จำนวน · เลือกทั้งหมดรวมอุปกรณ์ · เข้าล็อตเดิมจาก M ไม่ถามยืนยันซ้ำ · สรุป M ไม่ขึ้น NaN"""
    wiz, lots = SRC("ReleaseWizard.jsx"), SRC("ReleaseLots.jsx")
    assert "autoRo.current" in wiz and "autoDate.current" in wiz and "const takeOff = ok0.mat && !ok0.mode" in wiz
    assert "const oneEdit = (x, y)" in lots and "typo: n" in lots
    assert "const viaBom = (a) =>" in lots and "addsQ.some((a) => !(Number(a.qty) > 0))" in lots
    assert "hwList.filter((h) => hwLeft(h) > 0 && !selHw.has(h.code)).map((h) => [h.code, hwLeft(h)])" in lots
    assert 'w.push([viaMod ? "info" : "warn", `เพิ่มเข้าล็อตเดิม ' in lots
    assert 'it.type === "fin" ? `สี ${it.before || "—"} → ${it.after || "—"}`' in lots
    assert "fixSwappedDate(o.date, floor, todayYmd())" in lots
    assert "!touched.has(baseOf(x.code))" in lots


@R
def test_cover_ok_is_a_small_line_in_status_box():
    """TC-REDO-006 ผู้ใช้: แถบเขียว "ครบตามใบปะหน้า" เต็มจอ "ตรงนี้รก" → บรรทัดเล็กในกล่องสถานะใบนี้ · แถบเตือนตอนไม่ตรงยังอยู่"""
    lots = SRC("ReleaseLots.jsx")
    assert '<div className="rw-msg ok" role="status">✓ ครบตามใบปะหน้า' not in lots
    assert 'className="rl-sok small" role="status">✓ ครบตามใบปะหน้า' in lots
    assert '<div className="rw-msg warn" role="status">⚠ ตามใบปะหน้า' in lots


@R
def test_orig_sheet_m000_is_the_first_release_before_every_m():
    """TC-REDO-007 ผู้ใช้: "ทำปุ่มพิมพ์ใบ M-000 ด้วย" → ใบทั้งใบตอนปล่อยครั้งแรก: จำนวน / สีเดิม · เบอร์ที่ M เพิ่มไม่ขึ้น · ไม่มี M ในหัวใบ / REV"""
    d = _node("""
const C = await import(%s); const L = await import(%s);
const plan = { ro: "P-902", date: "2026-10-27", units: [{ addr: "A1", unit: "U1" }],
  bom: { parts: { "PA1-001 A": { d: "ANGLE", l: 75, f: "F1", m: "INV1", u: "pcs." }, "PA2-001 A": { d: "ANGLE", l: 300, f: "", m: "INV1", u: "pcs." } }, subs: {},
         panels: { U1: { items: [["part", "PA1-001 A", 2]] } } } };
const m1 = { no: 1, ver: "M-001", date: "2026-10-28", by: "t", items: [{ code: "PA2-001 A", kind: "part", type: "add", before: 0, after: 2 }], bomEdits: [] };
const m5 = { no: 5, ver: "M-005", date: "2026-11-09", by: "t", items: [{ code: "PA1-001 A", kind: "part", type: "fin", before: "F1", after: "F1B" }], bomEdits: [] };
const cur = C.applyModToPlan(C.applyModToPlan(plan, m1), m5);
const x = L.origLotOf(cur);
const mdl = L.buildLotModel({ plan: x.plan, need: x.need, lot: x.lot, hwOverride: x.hwOverride });
const cut = mdl.sheets.find((s) => s.key === "CUTTING");
process.stdout.write(JSON.stringify({ none: L.origLotOf(plan), rows: cut.rows.filter((r) => !r.kid).map((r) => [r.vals[1], r.vals[2], r.vals[4], r.vals[6]]), ro: mdl.meta ? mdl.meta.ro : x.lot.no, rev: cut.rev || "" }));
""" % (json.dumps(CORE), json.dumps(SHEET)))
    assert d["none"] is None                                   # ใบที่ยังไม่มี M ไม่ต้องมีปุ่ม
    assert d["rows"] == [["PA1-001 A", 2, "", "F1"]]           # PA2 (M-001 เพิ่ม) ไม่อยู่ในต้นฉบับ · สีเดิม F1 · REV ว่าง
    assert "M-" not in d["ro"] and d["rev"] == ""
    lots = SRC("ReleaseLots.jsx")
    assert 'data-testid="rl-mod-orig"' in lots and "origLotOf(plan)" in lots


@R
def test_lot_sheet_keeps_only_first_release_not_rows_released_later_by_a_modify():
    """TC-REDO-008 ผู้ใช้ (ใบล็อต P-005 มีของที่ปล่อยทีหลังตาม M-006 / M-008): "ทำไมปล่อยมาเต็ม"
    ใบของล็อต = ปล่อยครั้งแรก (+ เพิ่มทีหลังที่ไม่มี M คั่น) · ปล่อยหลังวันที่ M → ไปอยู่ใบ M-00x · ไม่มี M = ไม่ตัด"""
    d = _node("""
const L = await import(%s);
const rows = [{ code: "PA1", at: "2026-11-03T09:29:00Z" }, { code: "PA2", at: "2026-11-03T09:31:00Z" },
              { code: "PA3", at: "2026-11-05T09:00:00Z" },     // เพิ่มเข้าล็อตเดิมก่อนมี M → ยังอยู่ใบนี้
              { code: "PA4", at: "2026-11-11T09:30:00Z" },     // ปล่อยหลัง M-006 (11/11) → ใบ M
              { code: "PA5", at: "2026-12-01T09:30:00Z" }];    // ปล่อยหลัง M-008 → ใบ M
const plan = { mods: [{ ver: "M-006", date: "2026-11-11", at: "2026-12-10T08:00:00Z" }, { ver: "M-008", date: "2026-12-01", at: "2026-12-10T08:00:00Z" }] };
const a = L.lotFirstBatch(plan, { no: "P-905", rows });
const b = L.lotFirstBatch({ mods: [] }, { no: "P-905", rows });
const c = L.lotFirstBatch(plan, { no: "P-905 (M-008)", rows, latest: true });
const e = L.lotFirstBatch(plan, { no: "P-905", rows, all: true });   // ปุ่ม "ดูรวมทุกเบอร์ที่ปล่อย"
process.stdout.write(JSON.stringify([a.rows.map((r) => r.code), a.laterRows, b.rows.length, c.rows.length, e.rows.length]));
""" % json.dumps(SHEET))
    assert d == [["PA1", "PA2", "PA3"], 2, 5, 5, 5]
    assert 'data-testid="lp-allrel"' in SRC("LotSheetPreview.jsx")
    assert "lot = lotFirstBatch(plan, lot);" in SRC("lotSheetExport.js")
    assert 'data-testid="lp-view"' in SRC("LotSheetPreview.jsx")   # 2026-12-11 ข้อความยาว → ปุ่มเลือก ปล่อยครั้งแรก / M / รวมทั้งหมด


@R
def test_lot_card_shows_last_m_of_the_lot():
    """TC-REDO-009 ผู้ใช้: การ์ดล็อต "เพิ่ม M-008 ข้างๆ ด้วย" → M ล่าสุดที่แก้ของในล็อต (M ที่ไม่แตะของในล็อต / ก่อนปล่อย ไม่นับ)"""
    d = _node("""
const L = await import(%s);   // lotSheetExport re-export จาก releaseCore
const lot = { no: "P-905", date: "2026-11-03", rows: [{ code: "PA1", at: "2026-11-03T09:00:00Z" }] };
const mk = (ver, date, code) => ({ ver, date, items: [{ code, type: "qty" }], bomEdits: [] });
process.stdout.write(JSON.stringify([
  L.lotLastMod({ mods: [mk("M-005", "2026-11-09", "PA1"), mk("M-006", "2026-11-11", "PZ9")] }, lot),   // M-006 ไม่แตะของในล็อต
  L.lotLastMod({ mods: [mk("M-001", "2026-10-01", "PA1")] }, lot),                                     // M ก่อนปล่อย
  L.lotLastMod({ mods: [] }, lot)]));
""" % json.dumps(SHEET))
    assert d == ["M-005", "", ""]
    assert 'data-testid="rl-slot-m"' in SRC("ReleaseLots.jsx")
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")                  # ตาราง Release: แถวล็อตที่กางออก
    assert "lotLastMod as relLotLastMod" in app and app.count('className={`prj-lot-m ${relMTone(') == 3   # ล็อต 2 ที่ + แถวใบหลัก (TC-REDO-013 · สีตาม M TC-REDO-017)


@R
def test_modify_links_parts_to_the_release_that_made_them_even_if_cover_does_not_reference_it():
    """TC-REDO-010 ผู้ใช้: "เวลา Modify ลิ้งค์ part ด้วย บางทีใบปะ reference ใส่ไม่ครบทุก P"
    ใบจริง M-008 อ้างแค่ P-005 แต่ MAL531 ปล่อยที่ P-002 → P-002 (xref) · เบอร์พิมพ์ผิด 1 ตัว (MAL31) ก็ตามไป · ใบอ้างถึงยังได้แถวแก้แบบ"""
    d = _node("""
const C = await import(%s);
const P = (id, ro, parts) => ({ id, ro, bom: { panels: {}, subs: {}, parts: Object.fromEntries(parts.map((c) => [c, {}])) } });
const plans = [P(2, "P-902", ["PA5-001 A", "PA1-001 A"]), P(5, "P-905", ["PA5-001 A", "PS1-001"])];
const rel = new Map([["PA5-001", new Set(["P-902"])], ["PA1-001", new Set(["P-902"])]]);
const refs = new Set(["A10-  P-905"].map(C.refRoKey));
const a = C.splitModify([{ code: "PA5-001", rev: "B" }, { code: "PS1-001", rev: "A" }, { code: "PA1-001", qty: 4 }], plans, rel, refs);
const b = C.splitModify([{ code: "PX5-001", rev: "A" }], plans, rel, refs);         // พิมพ์ผิด 1 ตัว (PA5 → PX5) · ใกล้ได้ตัวเดียว
const out = (r) => r.groups.map((g) => [g.plan.ro, g.items.map((i) => i.code + (i.typoOf ? "=" + i.typoOf : "") + (i.xref ? "*" : ""))]);
process.stdout.write(JSON.stringify([out(a), out(b), [...refs], C.oneEditApart("MAL531-5001", "MAL31-5001"), C.oneEditApart("MAL531-5001", "MAL532-5002")]));
""" % json.dumps(CORE))
    assert d[0] == [["P-902", ["PA5-001*", "PA1-001*"]], ["P-905", ["PA5-001", "PS1-001"]]]
    assert d[1] == [["P-902", ["PX5-001=PA5-001*"]], ["P-905", ["PX5-001=PA5-001"]]]
    assert d[2] == ["P-905"] and d[3] is True and d[4] is False
    inbox, lots = SRC("ReleaseInbox.jsx"), SRC("ReleaseLots.jsx")
    assert "refs.length > 1 || outside" in inbox and "ใบปะหน้าไม่ได้อ้าง · ทำที่ใบนี้จริง" in inbox
    assert "refs.length === 1 && sp.groups.every((g) => g.plan.id === plan.id)" in lots


@R
def test_modify_sheet_replaces_only_the_touched_sheets_whole_with_rev_per_sheet():
    """TC-REDO-011 ผู้ใช้: "ใบปล่อยงาน Modify จะมีเฉพาะใบที่แก้ … เอาใบเก่าออก เอาใบใหม่ที่ rev แทนที่"
    ใบ M = ชนิดใบที่ M แตะเท่านั้น · ทั้งใบ ณ หลัง M นั้น (ไม่มีของที่ M ถัดไปเพิ่ม) · REV ต่อชนิดใบ · ใบเบิกวัสดุ = เฉพาะของที่ M ทำเพิ่ม"""
    d = _node("""
const C = await import(%s); const L = await import(%s);
const plan0 = { ro: "P-902", date: "2026-10-27", units: [{ addr: "A1", unit: "U1" }],
  bom: { parts: { "PA1-001 A": { d: "ANGLE", l: 500, m: "INV1", u: "pcs." }, "PA2-001 A": { d: "ANGLE", l: 300, m: "INV1", u: "pcs." }, "PA3-001 A": { d: "ANGLE", l: 200, m: "INV2", u: "pcs." } },
         subs: {}, panels: { U1: { items: [["part", "PA1-001 A", 4], ["part", "PA2-001 A", 2]] } } } };
const m1 = { no: 1, ver: "M-001", date: "2026-10-28", by: "t", items: [{ code: "PA2-001 A", kind: "part", type: "qty", before: 2, after: 3 }], bomEdits: [] };
const m2 = { no: 2, ver: "M-002", date: "2026-11-02", by: "t", items: [{ code: "PA3-001 A", kind: "part", type: "add", before: 0, after: 2 }], bomEdits: [] };
const plan = C.applyModToPlan(C.applyModToPlan(plan0, m1), m2);
const x = L.modFullOf(plan, "M-001"); const y = L.modFullOf(plan, "M-002");
const mdl = (z) => L.buildLotModel({ plan: z.plan, need: z.need, lot: z.lot, hwOverride: z.hwOverride });
const sum = (m) => ({ ro: m.meta.ro, sheets: m.sheets.map((s) => [s.key, s.rev, s.rows.filter((r) => !r.kid).map((r) => [r.vals[1], r.vals[2]])]) });
process.stdout.write(JSON.stringify([sum(mdl(x)), sum(mdl(y))]));
""" % (json.dumps(CORE), json.dumps(SHEET)))
    m1, m2 = d
    assert m1["ro"] == "P-902 (M-001)"
    cut1 = dict((k, (rev, rows)) for k, rev, rows in m1["sheets"])
    assert cut1["CUTTING"][0] == "A" and [r[0] for r in cut1["CUTTING"][1]] == ["PA1-001 A", "PA2-001 A"]   # ทั้งใบ · ไม่มี PA3 (M-002 เพิ่มทีหลัง)
    assert [r[1] for r in cut1["MAT"][1]] != [] and all(r[0] == "INV1" for r in cut1["MAT"][1])         # เบิกเฉพาะวัสดุของที่ M-001 ทำเพิ่ม
    cut2 = dict((k, (rev, rows)) for k, rev, rows in m2["sheets"])
    assert cut2["CUTTING"][0] == "B" and [r[0] for r in cut2["CUTTING"][1]] == ["PA1-001 A", "PA2-001 A", "PA3-001 A"]
    assert set(cut1) <= {"CUTTING", "MAT"}                                                                 # ใบที่ไม่แก้ไม่ออกใหม่
    assert "const x = modFullOf(plan, m.ver)" in SRC("ReleaseLots.jsx")


@R
def test_print_one_modify_across_every_release_it_touched():
    """TC-REDO-012 ผู้ใช้: "อยากได้ปุ่มปล่อย M นั้น ไม่ว่าจะอยู่ P ไหนก็ปริ้นได้เลย"
    ปุ่ม "M-xxx ทุกใบ" ในประวัติ Modify → ใบ M นั้นของทุกใบ (P) ในโปรเจคที่มี M เลขนี้ ต่อกันในหน้าเดียว · Excel ไฟล์ละใบ"""
    lots, prev = SRC("ReleaseLots.jsx"), SRC("LotSheetPreview.jsx")
    assert 'data-testid="rl-mod-sheet-all"' in lots and "modPlans(m.ver).length > 1" in lots
    assert "p.projectId === plan.projectId" in lots and "(p.mods || []).some((m) => m && m.ver === ver)" in lots
    assert "export function ModSheetsAll" in prev and 'data-testid="mod-sheets-all"' in prev
    assert "for (const x of on) await downloadLotSheets" in prev


@R
def test_project_release_rows_show_latest_modify_per_release():
    """TC-REDO-013 ผู้ใช้: "เพิ่ม M ในนี้ด้วย อยากรู้ว่าปล่อยจริงถึง M ไหนแล้วในแต่ละ P" — แถวใบหลักในหน้าโปรเจค = M ล่าสุดตามวันที่เอกสาร"""
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    i = app.index("function PlanOrderCell("); blk = app[i:i + 1600]
    assert 'data-testid="prj-plan-m"' in blk and "localeCompare(String(b.date" in blk and "{last.ver}</span>" in blk


@R
def test_project_wide_m_prefix_does_not_hide_bending_parts():
    """TC-REDO-014 ผู้ใช้: "งานพับ ทำไมมาอยู่ machine" — โปรเจคที่เติม M หน้าเบอร์ทั้งโปรเจค: MFA… = งานพับ (FA…) · MAL… ยังเป็นงานตัด"""
    d = _node("""
const C = await import(%s);
process.stdout.write(JSON.stringify(["MFA1-001 A", "MSF2-001", "MFS3-001", "MAL1-001 A", "MAT5-001", "FA1-001", "MT-01"].map((c) => C.ruleCatBase(c, "part")).concat([C.ruleProc("MSAAP1-001"), C.ruleProc("MSAAT1-001")])));
""" % json.dumps(CORE))
    assert d == ["BENDING PART", "BENDING PART", "STEEL PART", "MACHINING PART", "MACHINING PART", "BENDING PART", "MACHINING PART", "พับ", "ยิง"]


@R
def test_take_off_group_from_inv_decides_bending_or_steel():
    """TC-REDO-015 ผู้ใช้: "ดูที่หมวดหมู่ในใบ Take Off" — INV K… (Galvanized) / D… (Alum Panel) = งานพับ · ST / FS = งานเหล็ก
    เช่น FS… "22 GA GALVANIZED STEEL BACKPAN" INV KD… = งานพับ (เดิมตามเบอร์ FS = งานเหล็ก) · ไม่มี INV = กฎเบอร์เดิม"""
    d = _node("""
const C = await import(%s);
const r = [
  C.ruleCat("FS115-1001 A", "part", "PRJ-KD122380"), C.ruleCat("FS115-1001 A", "part", ""), C.ruleCat("FS01-001", "part", "FS1200C"),
  C.ruleCat("SB01-001", "part", "DA180450"), C.ruleCat("ST03-001", "part", "PRJ-ST03"), C.ruleCat("HZ02-001", "part", "PRJ-AL39700D"),
  C.ruleCat("SA01-001", "sub", "DA180450"), C.ruleCat("HP01-001", "part", "DA1"), C.ruleCat("SF2-001 A", "part", "KA122480"),
];
const bom = { panels: {}, subs: {}, parts: { "FS9-001 A": { k: "part", m: "KB120240" } } };
r.push(C.makeCatOf(bom, {})("FS9-001 A", "part"), C.ruleDest("", "FS9-001 A", "KB120240"));
process.stdout.write(JSON.stringify(r));
""" % json.dumps(CORE))
    assert d == ["BENDING PART", "STEEL PART", "STEEL PART", "BENDING PART", "STEEL PART", "MACHINING PART",
                 "SUB-ASSEMBLY PART", "FASTENER & GASKET", "BENDING PART", "BENDING PART", "BENDING"]


@R
def test_sheet_header_shows_m_only_when_that_sheet_has_a_rev():
    """TC-REDO-016 ผู้ใช้: "ใบปล่อย ถ้าไม่มีการแก้ rev จะไม่มี (M)" — หัวใบ (PDF + Excel) ใช้ sheetRo: REV ว่าง = เลขล็อตเฉยๆ · มี REV = M ล่าสุดที่แก้ใบนั้น"""
    ex = SRC("lotSheetExport.js")
    assert "function sheetRo(meta, sh)" in ex and 'const m = sh.rev ? (sh.mod != null ? sh.mod : meta.mod || "") : "";' in ex
    assert ex.count("sheetRo(meta, sh)") >= 3   # นิยาม + HTML + Excel
    assert 'sh.mod = n ? tm[n - 1].ver : "";' in ex


@R
def test_m_tags_get_a_colour_per_m_number():
    """TC-REDO-017 ผู้ใช้: "แยกสี M ได้ไหม จะได้ดูง่าย" — mToneClass: M-001 = mt1 … วนทุก 8 · สีเป็นตัวแปรกลาง --m1..--m8"""
    d = _node("""
const C = await import(%s);
process.stdout.write(JSON.stringify(["M-001", "M-005", "M-008", "M-009", "M-016", "", null].map(C.mToneClass)));
""" % json.dumps(CORE))
    assert d == ["m-tag mt1", "m-tag mt5", "m-tag mt8", "m-tag mt1", "m-tag mt8", "m-tag", "m-tag"]
    css = (ROOT / "src" / "styles.css").read_text(encoding="utf-8")
    assert "--m8:" in css and ".m-tag.mt8 { --mc: var(--m8); }" in css
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    assert app.count("relMTone(") == 6 and "mToneClass(lm)" in SRC("ReleaseLots.jsx")


@R
def test_modify_release_sheets_have_no_cover():
    """TC-REDO-018 ผู้ใช้: "ปล่อยงานแบบ M จะไม่มีใบปะใหม่ มีแค่งานเอาไปแทน" — ใบของ M (lot.mod) ไม่มีใบปะหน้า · ตัวเลือกใบปะหน้าไม่โชว์"""
    ex, prev = SRC("lotSheetExport.js"), SRC("LotSheetPreview.jsx")
    assert "const cover = !mat && !lot.mod && COVER_FORMS[sheet.k]" in ex
    assert "!(args.lot && args.lot.mod) && (model.sheets.some((x) => x.cover)" in prev
    i = prev.index("export function ModSheetsAll"); blk = prev[i:]
    assert "const covers = false;" in blk and 'aria-label="ใบปะหน้า"' not in blk


@R
def test_issue_date_editable_and_linked():
    """TC-REDO-019 ผู้ใช้: "ให้แก้วันที่ในใบปล่อยได้ แล้วก็ให้ลิงก์ในแอปด้วย"
    ใบล็อต → plan.lotDate[ล็อต] · ใบ M → plan.mods[].date (+ ประวัติ Modify ใน DB) · การ์ดล็อต / ตาราง Release โชว์วันที่เดียวกัน"""
    ex, prev, rl = SRC("lotSheetExport.js"), SRC("LotSheetPreview.jsx"), SRC("ReleaseLots.jsx")
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    assert "export function issueDateOf(plan, lot)" in ex and "export function withIssueDates(plan, dates)" in ex
    assert "export function parseIssueDate(t)" in ex
    assert 'edA({ ed: "date", sheet: meta.dateKey })' in ex and 'edA({ ed: "date", sheet: c.dateKey })' in ex
    assert "latest: false, no: `${ro} (${ver})`" in ex   # ใบ M แก้วันที่ได้ · ใบล่าสุดไม่ได้
    assert 'el.dataset.ed === "date"' in prev and "withIssueDates(cur, dateDraft.current)" in prev
    assert "fmtD(issueDateOf(plan, L))" in rl and "api.syncModDate({ plan, lots: rel.lots.map((L) => L.no), mod: nm, date: nm.date })" in rl
    assert "(t.plan?.lotDate || {})[x.releaseOrder] || x.date" in app


@R
def test_lot_preview_print_m_in_one_click():
    """TC-REDO-020 ผู้ใช้: "จะปริ้น M 8 ไปปล่อย ใช้ยังไงยุ่งยากจัง · คำอธิบายยาวมาก"
    หน้าตัวอย่างใบล็อตมีปุ่ม ปล่อยครั้งแรก / M-xxx / รวมทั้งหมด · ป้าย M บนการ์ดล็อตเปิดใบ M นั้นเลย · คำอธิบายสั้น"""
    prev, rl = SRC("LotSheetPreview.jsx"), SRC("ReleaseLots.jsx")
    assert 'data-testid="lp-view"' in prev and 'data-testid="lp-view-m"' in prev and 'data-testid="lp-allrel"' in prev
    assert 'useState(() => args0.view || "first")' in prev and "modFullOf(basePlan, m.ver)" in prev
    assert "setSel(keys)" in prev   # เปลี่ยนใบ = เลือกทุกใบงานของชุดใหม่
    assert 'view: lm })' in rl and '<button type="button" className={`rl-slot-m' in rl
    hint = prev[prev.index('<div className="lp-hint">'):]; hint = hint[:hint.index("</div>")]
    assert "Save as PDF" not in hint and "MATERIAL ที่แก้" not in hint


@R
def test_lot_preview_print_m_for_every_p():
    """TC-REDO-021 ผู้ใช้: "ให้ปริ้น M ทุก P ที่แก้ด้วย ในแต่ละ M" — ดูใบ M ในหน้าตัวอย่างใบล็อต → ปุ่ม "M-xxx ทุก P (n)" เปิดใบ M นั้นของทุก P"""
    prev, rl = SRC("LotSheetPreview.jsx"), SRC("ReleaseLots.jsx")
    assert 'data-testid="lp-mod-all"' in prev and "onModAll(mv.ver)" in prev and "allRos.length > 1" in prev
    assert "modAllRos={(ver) => modAllItems(ver).map((x) => x.plan.ro)} onModAll={openModAll}" in rl
    assert "setModAll({ ver, items, back:" in rl and "setSheetPrev(null); } };" in rl


@R
def test_mod_sheets_all_editable_and_back():
    """TC-REDO-022 ผู้ใช้: หน้า "M ทุกใบ" "แก้ได้ด้วย" + "กดทุกใบแล้วกลับไปใบปล่อยไม่ได้"
    ช่องเหลืองแก้ได้ เก็บแยกตาม P (data-plan) · วันที่ M เปลี่ยนทุกใบพร้อมกัน · ปุ่ม ← กลับ ไปหน้าใบล็อตที่ใบ M นั้น"""
    prev, rl = SRC("LotSheetPreview.jsx"), SRC("ReleaseLots.jsx")
    blk = prev[prev.index("export function ModSheetsAll"):]
    assert "editable: true" in blk and 'data-plan="' in blk and 'data-testid="msa-save"' in blk
    assert "withIssueDates(cur, dates)" in blk and 'data-testid="msa-back"' in blk
    assert "back: sheetPrev ? { ...sheetPrev, view: ver } : null" in rl and "setSheetPrev(b)" in rl
    assert "releasedOf(releases, before).lots.map((L) => L.no)" in rl


@R
def test_lot_modify_history_cards_open_m_sheet():
    """TC-REDO-023 ผู้ใช้: ประวัติการแก้ไข (Modify) ของล็อต "กดดูได้ และออกแบบให้สวย"
    การ์ด M สีตามเลข M · กด = เปิดใบปล่อยของล็อตที่ใบ M นั้น · M ที่ไม่มีใบงานของใบนี้ = เปิดใบครั้งแรก"""
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8"); prev = SRC("LotSheetPreview.jsx")
    css = (ROOT / "src" / "styles.css").read_text(encoding="utf-8")
    assert 'data-testid="lot-pm-card"' in app and "onClick={() => exportReleaseSheet(m.ver)}" in app
    assert "async function exportReleaseSheet(view = null)" in app and "onClick={exportReleaseSheet}" not in app
    assert 'className="lot-pm-now"' in app and ".lot-pm-m.mt8 { --mc: var(--m8); }" in css
    assert 'if (view !== "first" && view !== "all" && !mv) setView("first")' in prev


@R
def test_modify_ref_with_project_prefix_finds_the_release():
    """TC-REDO-024 ใบ Modify จริงเขียนอ้างถึง "PRJ01- P-005" (รหัสโปรเจค + ขีด + เว้นวรรค) → เดิม "ไม่พบ Release" ในกล่องรับเอกสาร"""
    d = _node("""
const C = await import(%s);
process.stdout.write(JSON.stringify(["PRJ01- P-005", "PRJ01-P-005", "PRJ01-US P-005", "P-005", "5", "P-005 (VMU)", "AB123", "M-001"].map((v) => C.normalizeRO(v))));
""" % json.dumps(CORE))
    assert d == ["P-005", "P-005", "P-005", "P-005", "P-005", "P-005 (VMU)", "AB123", "M-001"]


@R
def test_modify_sheet_ver_vs_dropped_drawing_ver():
    """TC-REDO-025 ใบ Modify ระบุ "Rev.A,Ver.1" แต่วางแบบ Ver.2 (ของ Modify ครั้งถัดไป) → ของ M ถัดไปไปตกที่ M นี้ → อ่าน Ver. ทั้งสองฝั่งแล้วเตือน"""
    d = _node("""
const O = await import(%s);
const g = [["ITEM", "PART NO.", "DESCRIPTION", "QTY", "REMARKS"], [1, "PRJ01-5003", "SUB", 1, "Rev.A,Ver.1"], [2, "PRJ01-5004", "SUB", 1, "Ver.2"], [3, "PRJ01-5005", "PART", 2, ""]];
const o = O.fromGrid(g, "PRJ01-M-008.xlsx");
process.stdout.write(JSON.stringify(o.items.map((i) => [i.code, i.rev || "", i.ver || ""])));
""" % json.dumps(ORDER))
    assert d == [["PRJ01-5003", "A", "1"], ["PRJ01-5004", "", "2"], ["PRJ01-5005", "", ""]]
    core, lots, inbox = SRC("releaseCore.js"), SRC("ReleaseLots.jsx"), SRC("ReleaseInbox.jsx")
    assert "out.title.SHEET_VER = String(Math.max(...vs))" in core          # Ver. สูงสุดในคอลัมน์ VER. ของตารางประวัติแก้ไข
    assert "dv[NC(d.code)] = String(d.title.SHEET_VER)" in lots and 'data-testid="rl-ver-bad"' in lots and 'data-testid="rl-ver-row"' in lots
    assert "!x.drop || x.verBad" in lots                                    # Ver. ไม่ตรง = เปิดตารางให้เห็นเอง
    assert 'data-testid="inbox-ver-bad"' in inbox and "dw?.data?.title?.SHEET_VER" in inbox
    assert inbox.count('data-testid="inbox-ver-bad"') == 2 and "const vb = dvOf(i)" in inbox   # ใบที่แยกหลาย Release ก็เตือน


@R
def test_sub_panel_child_code_and_length_warnings():
    """TC-REDO-026 ผู้ใช้: "เบอร์ ความยาว ในแบบซับ แผง ด้วย ให้แจ้งเตือน"
    (1) ลูกในแบบซับ/แผงเป็นเบอร์ใหม่ / ความยาวเปลี่ยน แต่ใบ Modify ไม่มีเบอร์นี้ (2) ความยาวลูกในตารางไม่ตรงกับหัวแบบพาร์ทที่วาง · อุปกรณ์ (ไม่มีความยาว) ไม่เตือน"""
    lots, css = SRC("ReleaseLots.jsx"), SRC("release-wizard.css")
    assert 'e.k !== "hw" && (bl.get(c) > 0 || e.k === "part" || e.k === "sub")' in lots
    assert "isNew: !seen.has(c) && !fullQ.has(c)" in lots
    assert "mod && !onSheet(k.code) && (k.isNew || lenChg)" in lots
    assert "Math.abs(k.l - dlv) > 2" in lots and "Math.abs(k.l - cl) > 2" in lots
    assert "{sheetEl}{kidWarnEl}" in lots and 'data-testid="rl-kid-warn"' in lots
    assert ".rl-kid-warn" in css

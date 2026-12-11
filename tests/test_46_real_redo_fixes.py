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
    assert 'data-testid="lp-later"' in SRC("LotSheetPreview.jsx")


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
    assert "lotLastMod as relLotLastMod" in app and app.count('className="prj-lot-m"') == 2

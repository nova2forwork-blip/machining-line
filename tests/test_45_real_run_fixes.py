"""TC-REALRUN — แก้จากการลงข้อมูลจริงบนหน้าจอ (ลบ → สร้างใหม่ → ปล่อย → M-005..M-008 → ปล่อยงานใหม่) 2026-12-10
ข้อมูลในเทสเป็นโปรเจกต์สมมติ (PYT-*)
"""
import json
import subprocess
from pathlib import Path

import pytest

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
MOD = (ROOT / "src" / "release" / "lotSheetExport.js").as_uri()
SRC = lambda p: (ROOT / "src" / "release" / p).read_text(encoding="utf-8")  # noqa: E731

SCRIPT = """
const L = await import(%s);
const plan = { ro: "P-902", projectCode: "PYT-Y", units: [{ addr: "A1", unit: "U1" }, { addr: "A2", unit: "U1" }],
  bom: { parts: { "P1": { d: "ANGLE", l: 500, m: "INV1", u: "pcs." }, "P2": { d: "TUBE", l: 800, m: "INV2", u: "pcs." },
                  "S1": { d: "SCREW", k: "hw", u: "pcs." } },
         subs: {}, panels: { U1: { items: [["part", "P1", 2], ["part", "P2", 1], ["hw", "S1", 4]] } } },
  mods: [{ no: 1, ver: "M-001", date: "2026-12-01", by: "t", items: [{ code: "P1", kind: "part", type: "qty", before: 4, after: 8 }], bomEdits: [] },
         { no: 2, ver: "M-002", date: "2026-12-02", by: "t", items: [{ code: "P1", kind: "part", type: "qty", before: 8, after: 6 },
                                                                     { code: "P2", kind: "part", type: "cancel", before: 2, after: 0 }], bomEdits: [] },
         { no: 3, ver: "M-003", date: "2026-12-03", by: "t", items: [{ code: "P2", kind: "part", type: "len", before: 800, after: 900 },
                                                                     { code: "P1", kind: "part", type: "len", before: 500, after: 450 }], bomEdits: [] }] };
plan.adj = { P1: { qty: 6, ver: "M-002" } }; plan.cancel = { P2: "M-002" };   // สถานะปัจจุบันของใบ (ตามที่ M บันทึกไว้)
const x = L.modLotOf(plan, "M-003");
const m3 = L.buildLotModel({ plan, need: x.need, lot: x.lot, extraHw: x.extraHw });
const lt = L.latestLotOf(plan);
const ml = L.buildLotModel({ plan, need: lt.need, lot: lt.lot, hwOverride: lt.hwOverride });
const rows = (m, k) => (m.sheets.find((s) => s.key === k)?.rows || []).filter((r) => !r.kid).map((r) => r.vals);
process.stdout.write(JSON.stringify({ cut3: rows(m3, "CUTTING"), mat3: rows(m3, "MAT"), cutL: rows(ml, "CUTTING"), tags: lt.lot.rows.map((r) => [r.code, r.tag && r.tag.t]) }));
"""


def _run():
    out = subprocess.run(["node", "--input-type=module", "-e", SCRIPT % json.dumps(MOD)], capture_output=True, text=True, encoding="utf-8", check=True).stdout
    return json.loads(out)


@R
def test_remake_row_uses_need_and_skips_codes_no_longer_used():
    """TC-REALRUN-001 ใบ M: เปลี่ยนความยาว = ทำใหม่ตามจำนวนที่ใบยังใช้ (ไม่ใช่เอาความยาวมาเป็น QTY) · เบอร์ที่ไม่ใช้แล้วไม่ขึ้นแถว"""
    d = _run()
    assert [(r[1], r[2]) for r in d["cut3"]] == [("P1", 6)]       # P2 ยกเลิกไปแล้วใน M-002 → ไม่ต้องทำ
    assert [r[1] for r in d["mat3"]] == ["INV1"]


@R
def test_latest_sheet_tag_names_the_m_that_moved_it_that_way():
    """TC-REALRUN-002 ใบ Rev ล่าสุด: P1 4 → 6 (M-001 เพิ่ม 4→8, M-002 ลด 8→6) ป้าย = "M-001 เพิ่ม" ไม่ใช่ M ล่าสุดที่แตะ"""
    d = _run()
    assert dict(d["tags"])["P1"] == "M-001 เพิ่ม"


@R
def test_release_all_and_marking_rules_in_source():
    """TC-REALRUN-003 "ปล่อยทั้งหมด" ไม่เอาของที่ปล่อยในใบอื่นแล้ว / แผง MARKING · แท็บแผงไม่นับ MARKING · ป้าย "รอปล่อย" """
    wiz, lots, tot = SRC("ReleaseWizard.jsx"), SRC("ReleaseLots.jsx"), SRC("ReleaseTotals.jsx")
    assert "const allSel = useMemo(" in wiz and "lotRows(saved, plan, allSel" in wiz
    assert "leftAddrReal" in lots and "<small>เหลือ" not in lots and "<small>รอปล่อย" in lots
    assert "เติมช่องที่ว่างจากแบบ" in tot


@R
def test_part_drawing_length_rule_and_other_sheet_revs():
    """TC-REALRUN-004 ผู้ใช้ "เคยแก้แล้ว": แผงที่มี BOM เดิม ตารางแผง (นิ้ว 2 15/16 = 74.6) ≠ แบบพาร์ทเอง (A = 75) → บอกว่าใช้ตามแบบพาร์ท
    · Rev ของเบอร์ใบอื่นในใบ Modify (others) นับเป็น REV ของใบนี้ด้วย · หัวใบ RPT / REV เป็นช่องกรอก"""
    core = SRC("releaseCore.js")
    i = core.index('ความยาว PDF ${r.lp} ≠ BOM เดิม ${r.ls}')
    assert "const own = ref && ref.lp" in core[i - 400:i] and "(ตามแบบพาร์ท)" in core[i - 400:i]
    assert "(m.sheet && m.sheet.others)" in core
    out = subprocess.run(["node", "--input-type=module", "-e", """
const C = await import(%s);
const plan = { bom: { parts: { "MAL132-5001 A": { l: 75 } } }, mods: [{ ver: "M-005", sheet: { items: [], others: [{ code: "MAL132-5001", rev: "B", ro: "P-002" }] } }] };
process.stdout.write(C.planDwgRev(plan, "MAL132-5001 A"));
""" % json.dumps((ROOT / "src" / "release" / "releaseCore.js").as_uri())], capture_output=True, text=True, encoding="utf-8", check=True).stdout
    assert out == "B"
    assert 'class="rrt"' in SRC("lotSheetExport.js")

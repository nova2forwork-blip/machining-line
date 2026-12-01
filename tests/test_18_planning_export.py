"""TC-PXLS — Excel แบบไฟล์ planning เดิม (planningRows · wholeReleaseLot · buildPlanningWorkbook)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01: "planning จะให้ทำงานผ่านแอปเลย … จะ export excel แทน" · เลือก "เหมือนไฟล์ planning เดิม"
- ไฟล์จริง Y:\\A10035-US-Barrington Pacific\\Release Production\\Release P- L24.xlsx ชีต L24:
    VE03-003 A  L 3162.3  23VE03345A  เส้น 3450  Qty 1  Sum 1  → A 1.09  B 1  C 3162.3  D 287.7  USE 1
    CC01-001 A  L 208.2   23CC01600C  เส้น 6000  Qty 10 Sum 10 → A 28.82 B 28 C 5829.6  D 170.4  USE 0.36
    SAVE03-003  (ซับ) Material = SUB
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


def types_one(n=1):
    return [{"unit": "UA1201", "desc": "UNIT ASSEMBLY", "n": n, "rows": [
        {"code": "SAVE03-003", "kind": "sub", "d": "OUTSIDE 90 CORNER FEMALE VERTICAL", "l": 3162.3, "per": 1},
        {"code": "VE03-003 A", "kind": "part", "d": "OUTSIDE 90 CORNER FEMALE VERTICAL", "l": 3162.3, "m": "23VE03345A", "per": 1},
        {"code": "CC01-001 A", "kind": "part", "d": "ANTI-BUCKLING CLIP", "l": 208.2, "m": "23CC01600C", "per": 10},
        {"code": "HA103", "kind": "hw", "d": "PRIMARY BULB AIRSEAL GASKET", "per": 1106.79, "uom": "mm."},
        {"code": "XX-OLD", "kind": "part", "l": 100, "m": "23CC01600C", "per": 2, "cx": True},
    ]}]


@R
def test_rows_match_real_file(js):
    """TC-PXLS-001 ค่า A / B / C / D / USE ตรงกับไฟล์ planning จริง (L24) · ซับ = Material "SUB" · แถวที่ยกเลิกไม่อยู่ในไฟล์"""
    rows = js("planningRows", types_one(), {"projectId": None}, m="plan")
    by = {r[5]: r for r in rows}
    assert set(by) == {"SAVE03-003", "VE03-003 A", "CC01-001 A", "HA103"}
    assert by["SAVE03-003"][9] == "SUB" and by["SAVE03-003"][13] == "SET"
    assert by["VE03-003 A"][9:19] == ["23VE03345A", 3450, 1, 1, "PCS", 1.09, 1, 3162.3, 287.7, 1]
    assert by["CC01-001 A"][9:19] == ["23CC01600C", 6000, 10, 10, "PCS", 28.82, 28, 5829.6, 170.4, 0.36]
    assert by["HA103"][9] == "PRIMARY BULB AIRSEAL GASKET" and by["HA103"][13] == "MM" and by["HA103"][14] == ""


@P
def test_rows_sum_by_panel_count(js):
    """TC-PXLS-002 Sum = Quantity × จำนวนแผง · USE = Sum ÷ B (จำนวนเส้น)"""
    by = {r[5]: r for r in js("planningRows", types_one(4), {"projectId": None}, m="plan")}
    assert by["CC01-001 A"][2] == 4 and by["CC01-001 A"][11] == 10 and by["CC01-001 A"][12] == 40 and by["CC01-001 A"][18] == 1.43


PLAN = {
    "ro": "P-101", "projectCode": "A10035-US", "note": "L24", "date": "2026-03-01", "by": "planner", "projectId": None,
    "units": [{"addr": "24-E-001", "unit": "UA1201"}, {"addr": "24-E-002", "unit": "UA1201"}],
    "bom": {"panels": {"UA1201": {"d": "UNIT ASSEMBLY", "items": [["part", "CC01-001 A", 10]]}}, "subs": {}, "parts": {"CC01-001 A": {"d": "ANTI-BUCKLING CLIP", "l": 208.2, "m": "23CC01600C", "k": "part"}}},
}
NEED = {"cancelledAddr": {}, "subs": [], "parts": [{"code": "CC01-001 A", "qty": 20, "dest": "CUTTING", "l": 208.2, "inv": "23CC01600C", "d": "ANTI-BUCKLING CLIP"}], "glass": [], "hw": [], "other": [], "panels": [{"code": "UA1201", "qty": 2}]}


@P
def test_whole_release_lot(js):
    """TC-PXLS-003 ล็อตสมมติ = ทั้งใบ: แผงทุกที่อยู่ + พาร์ททั้งยอด (ใช้ตัวสร้างใบปล่อยเดิมของแอป)"""
    lot = js("wholeReleaseLot", PLAN, NEED, m="plan")
    assert lot["no"] == "P-101"
    got = {(r["kind"], r["code"]): r["qty"] for r in lot["rows"]}
    assert got == {("part", "CC01-001 A"): 20, ("panel", "UA1201"): 2}


@R
def test_workbook_sheets(js):
    """TC-PXLS-004 ไฟล์จริง (ExcelJS): ชีตเรียง Unit → Release → ใบปล่อย ชื่อแบบไฟล์ planning · หัว 4 บรรทัด + หัวตาราง"""
    types = [{"unit": "UA1201", "desc": "UNIT ASSEMBLY", "n": 2, "rows": [{"code": "CC01-001 A", "kind": "part", "d": "ANTI-BUCKLING CLIP", "l": 208.2, "m": "23CC01600C", "per": 10}]}]
    sheets = js("workbookSheets", {"plan": PLAN, "need": NEED, "types": types, "projectName": "BARRINGTON"}, m="plan")
    names = [s["name"] for s in sheets]
    assert names[:2] == ["Unit", "P-101"]
    assert "Cutting" in names and "Material Ext." in names and "Assembly" in names
    unit = sheets[0]["rows"]
    assert unit[0] == ["PANEL", "L24"] and unit[1] == ["UA1201", 2]
    rel = sheets[1]["rows"]
    assert [r[0] for r in rel[:4]] == ["PROJECT NAME : BARRINGTON", "PROJECT CODE : A10035-US", "RELEASE: P-101", "Location/Zone: L24"]
    assert rel[4][:10] == ["Panel", "Description", "Quantity", "U.M.1", "Rev", "Code", "Description", "L", "H", "Material"]
    assert rel[5][5] == "CC01-001 A" and rel[5][12] == 20


@R
def test_workbook_glass_and_fixing(js):
    """TC-PXLS-005 ใบมีกระจก + อุปกรณ์: ชื่อชีต GLASS → Glass (ExcelJS ไม่สนตัวพิมพ์ — เดิมชนกับชื่อตัวเอง สร้างไฟล์ไม่ได้)"""
    plan = {**PLAN, "bom": {**PLAN["bom"], "panels": {"UA1201": {"d": "UNIT", "items": [["part", "CC01-001 A", 10], ["part", "GL1-5000", 1], ["part", "100SD", 4]]}},
            "parts": {**PLAN["bom"]["parts"], "GL1-5000": {"d": "28mm. VISION GLASS", "l": 876.3, "h": 558.8, "k": "part"}, "100SD": {"d": "SCREW", "k": "hw", "u": "pcs."}}}}
    need = {**NEED, "glass": [{"code": "GL1-5000", "qty": 2, "d": "28mm. VISION GLASS", "l": 876.3, "h": 558.8}], "hw": [{"code": "100SD", "qty": 8, "d": "SCREW", "u": "pcs."}]}
    names = [s["name"] for s in js("workbookSheets", {"plan": plan, "need": need, "types": [], "projectName": "X"}, m="plan")]
    assert "Glass" in names and "Fixing" in names and len(names) == len({n.lower() for n in names})

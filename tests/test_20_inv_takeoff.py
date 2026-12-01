"""TC-TO — บันทึก Material จากไฟล์ take-off วัตถุดิบ (…-TW-INV-Mxx.xls)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01: "บันทึก Material น้ำหนัก ความยาว พื้นที่พ่นสี ได้ที่ take off ของโปรเจค"
- ไฟล์จริงทุกโปรเจค (5.Material Take Off › Alum Extrusion): หัว Inventory Code │ Descriptions │ Weight (Kg/m) │ Painting Perimeter (mm) │ Order Length (mm)
  · ใบรับของ (stock card): INVENTORY CODE │ Description │ Length │ Unit Weight (Kg/M) │ Painting Perimeter (mm)
- Painting Perimeter ในไฟล์จริง 941 / 942 แถวเขียนเป็นเมตร (0.106) แม้หัวเขียน (mm) → เก็บเป็น ตร.ม./ม. · ค่าที่ ≥ 5 = มม. → ÷ 1000
- น้ำหนัก "SH" (ยังไม่มี) = ว่าง · ไม่ใช้จำนวนสั่ง (จำนวนเส้นในหน้า Material = ของในสต็อก)
- เทียบ A10035 จริง: Weight/M ตรงกับที่ฝ่ายวางแผนกรอกเอง 105 / 113 (ที่เหลือส่วนใหญ่ปัดทศนิยม)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


def to(js, fn, *args):
    return js(fn, *args, m="to")


SHEET = [
    ["", "", "Project", "A10037_US SAMPLE", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "A10037", "-TW-INV-M1"],
    [],
    ["", "Items", "Inventory Code", "I.D. Number", "Rev.", "Supplier Dies No_", "Finish (Color)", "Descriptions", "Alloy+Temper", "Weight (Kg/m)", "Painting Perimeter (mm)", "Anodize Area (m²/m)", "Order Length (mm)", "QTY.", "Spare", "Total Order"],
    ["", 1, "VE21620A", "VE21", "", "VE21", "A", "FEMALE VERTICAL MULLION", "6063-T6", 2.345, 0.312, "", 6200, 8, 1.4, 9.4],
    ["", 2, "BL21620A", "BL21", "", "BL21", "A", "VERTICAL BLADE", "6063-T6", "SH", "", "", 6200, 13, 1.65, 14.65],      # น้ำหนักยังไม่มี (SH)
    ["", 3, "S05300600C", "S05300", "", "S05300", "C", "EQUAL ANGLE 25X25X3MMT.", "6063-T5", 0.382, 106, "", 6000, 15, 1.75, 16.75],   # เขียนเป็น มม.
    ["", "G R A N D T O T A L", "", "", "", "", "", "", "", "", "", "", "", 94, "", 118.7],
]


@P
def test_read_takeoff_sheet(js):
    """TC-TO-001 ฟอร์ม INV-M: INV · Description · Weight/M · ความยาว · พื้นที่พ่นสี (เมตร = ตร.ม./ม. · มม. ÷ 1000) · SH = ว่าง · แถวรวมข้าม"""
    out = to(js, "readInvTakeOff", [{"name": "EXTRUSION", "rows": SHEET}], "A10037-TW-INV-M01.xlsx")
    got = {i["inv"]: (i["desc"], i["wpm"], i["len"], i["paint"]) for i in out["items"]}
    assert got == {
        "VE21620A": ("FEMALE VERTICAL MULLION", 2.345, 6200, 0.312),
        "BL21620A": ("VERTICAL BLADE", None, 6200, None),
        "S05300600C": ("EQUAL ANGLE 25X25X3MMT.", 0.382, 6000, 0.106),
    }


@P
def test_read_stock_card_form(js):
    """TC-TO-002 ฟอร์มใบรับของ: INVENTORY CODE │ Description │ Length │ Unit Weight (Kg/M) │ Painting Perimeter (mm)"""
    rows = [["ITEM", "INVENTORY CODE", "REV.", "Supplier Dies No", "Description", "Finish", "Alloy", "Length", "Unit Weight (Kg/M)", "Painting Perimeter (mm)", "Total Paint Area m2"],
            [1, "27AL01450F6", "", "S1", "ALUM ANGLE", "F6", "6063", 4500, 1.105, 0.2, 9]]
    out = to(js, "readInvTakeOff", [{"name": "Stock", "rows": rows}], "card.xlsx")
    assert [(i["inv"], i["desc"], i["wpm"], i["len"], i["paint"]) for i in out["items"]] == [("27AL01450F6", "ALUM ANGLE", 1.105, 4500, 0.2)]


@R
def test_xls_thai_dropped(js):
    """TC-TO-003 ไฟล์ .xls เก่า: อักษรไทยถอดไม่ได้ (เพี้ยน) → ตัดออกจาก Description"""
    rows = [SHEET[2], ["", 1, "23AN01600C", "", "", "", "C", "ANCHOR โณฆธ", "6061-T6", 3.543, "", "", 6000]]
    out = to(js, "readInvTakeOff", [{"name": "EXTRUSION", "rows": rows}], "A10035-TW-INV-M37 Rev-B.xls")
    assert out["items"][0]["desc"] == "ANCHOR"


@R
def test_merge_newest_file_first_and_warn(js):
    """TC-TO-004 หลายไฟล์: ไฟล์ใหม่ (มาก่อน) ชนะ · ช่องว่างเติมจากไฟล์เก่า · ค่าไม่ตรงกัน = เตือนในไฟล์เดียวกัน"""
    a = {"items": [{"inv": "X100600A", "desc": "", "wpm": 1.2, "len": None, "paint": None, "src": "new.xls"}], "warn": []}
    b = {"items": [{"inv": "X100600A", "desc": "BAR", "wpm": 1.5, "len": 6000, "paint": 0.1, "src": "old.xls"}], "warn": ["w"]}
    out = to(js, "mergeInvTakeOff", [a, b])
    assert out["items"] == [{"inv": "X100600A", "desc": "BAR", "wpm": 1.2, "len": 6000, "paint": 0.1, "src": "new.xls"}]
    assert out["warn"] == ["w"]


@P
def test_compare_with_current(js):
    """TC-TO-005 เทียบกับ Material เดิม: ใหม่ · เติมช่องว่าง · ต่างจากเดิม (ต่างไม่ถึง 0.5% = เหมือน) · เหมือนเดิม"""
    items = [
        {"inv": "A1", "desc": "N", "wpm": 1.0, "len": 6000, "paint": 0.1, "src": "f"},
        {"inv": "B2", "desc": "D", "wpm": 2.0, "len": 6000, "paint": 0.2, "src": "f"},
        {"inv": "C3", "desc": "", "wpm": 4.203, "len": 6000, "paint": None, "src": "f"},
        {"inv": "D4", "desc": "", "wpm": 1.922, "len": 6000, "paint": None, "src": "f"},
    ]
    cur = [
        {"inv_code": "b2", "weight_per_m": None, "length_mm": 6000, "paint_m2m": None, "description": "OLD"},
        {"inv_code": "C3", "weight_per_m": 4.573, "length_mm": 6000, "paint_m2m": None, "description": ""},
        {"inv_code": "D4", "weight_per_m": 1.92, "length_mm": 6000, "paint_m2m": None, "description": "X"},
    ]
    out = {r["inv"]: (r["status"], r["set"]) for r in to(js, "compareTakeOff", items, cur)}
    assert out["A1"] == ("new", {"wpm": 1.0, "len": 6000, "paint": 0.1, "desc": "N"})
    assert out["B2"] == ("fill", {"wpm": 2.0, "paint": 0.2})          # Description เดิมมีแล้ว ไม่ทับ
    assert out["C3"] == ("change", {"wpm": 4.203})
    assert out["D4"] == ("same", {})                                   # 1.92 กับ 1.922 = ปัดทศนิยม


@N
def test_sheet_without_inv_table(js):
    """TC-TO-006 ชีตที่ไม่มีหัว Inventory Code + Weight / Painting = ไม่อ่าน"""
    out = to(js, "readInvTakeOff", [{"name": "Part List", "rows": [["PART NUMBER", "DESCRIPTION", "DIM.'A'"], ["A10040-B05", "GASKET", "M"]]}], "x.xlsx")
    assert out["items"] == []

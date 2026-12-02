"""TC-LSE — แก้ใบปล่อยในหน้าตัวอย่าง (พิมพ์ / PDF) แล้วลิงก์กับหน้าล็อต

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01 (รูปหน้าตัวอย่างใบปะหน้า CUTTING / MACHINING INSTRUCTION ของ P-005): "ให้แก้เนื้อหาในนี้ได้ด้วย แล้วลิงก์ไปข้างนอกได้ด้วย"
  + (รูปตาราง MACHINING PART): "พวกในนี้ก็แก้ได้ด้วย"
- ช่องที่แก้ได้ = ช่องเดียวกับ "ใบปล่อยของล็อต" ในหน้าล็อต: ใบปะหน้า Instruction No. · หน้า (of) · ชื่อโครงการ · หมายเหตุใต้ Rel No. · Approved by
  ตาราง: สั่งตัดเพิ่ม · REV. · REMARK · ADDRESS (แถวลูกแก้ไม่ได้) · จำนวน / วัสดุ แก้ที่ Modify (ผูกกับ QR)
- เก็บที่เดียวกัน plan.sheetEdit[ล็อต] → หน้าล็อต / Excel / พิมพ์ ใช้ค่าเดียวกัน
"""
import pytest

P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression


def lot(js, fn, *args):
    return js(fn, *args, m="lot")


COVER = {"key": "CUTTING", "items": [], "no": "001/11", "of": "3", "ofAuto": True, "project": "A10042-US", "name": "(NSB) Nvidia Starbase",
         "remark": "", "approved": "", "th": "ใบเบิกอลูมิเนียม Extrusion ( ใบสั่งงาน )", "en": "CUTTING / MACHINING INSTRUCTION",
         "toEn": "Cutting Section", "toTh": "แผนกตัด,สโตร์", "issued": "ผู้ดูแลระบบ", "date": "03/11/2026", "rel": "P-005", "form": "FM(PL)-01"}
MODEL = {"meta": {"lang": "th", "ro": "P-005", "project": "A10042-US", "date": "03/11/2026", "by": "x"}, "file": "f",
         "sheets": [{"key": "CUTTING", "kind": "part", "cover": COVER, "t1": "MACHINING PART", "t2": "", "line2": "(CONFIRMATION)",
                     "cols": [{"en": "NO.", "w": 1}, {"en": "CODE", "w": 3}, {"en": "QTY", "w": 1}, {"en": "REMARK", "w": 3, "edit": True}],
                     "rows": [{"id": "MAT550-5001 A", "vals": [1, "MAT550-5001 A", 2, ""]}, {"id": "K1", "kid": True, "vals": ["", "kid", 1, ""]}]}]}


@P
def test_preview_marks_editable_boxes(js):
    """TC-LSE-001 หน้าตัวอย่าง (editable): ใบปะหน้า 5 ช่อง (หน้า 2 จุด = 6) + ช่อง REMARK ของแถวหลัก · แถวลูก / CODE / QTY แก้ไม่ได้"""
    html = lot(js, "lotSheetsHtml", MODEL, {"covers": "full", "editable": True})
    assert html.count('data-ed="cover"') == 6
    for k in ["no", "of", "name", "remark", "approved"]:
        assert f'data-k="{k}"' in html
    assert html.count('data-ed="cell"') == 1
    assert 'data-row="MAT550-5001 A" data-col="3"' in html
    assert "@media screen{[data-ed]" in html                      # สีเหลืองเฉพาะบนจอ ไม่ติดไปตอนพิมพ์


@N
def test_print_html_has_no_edit_marks(js):
    """TC-LSE-002 ไม่ได้ขอแก้ (Excel / พิมพ์แบบเดิม) = ไม่มีช่องแก้ในใบ"""
    html = lot(js, "lotSheetsHtml", MODEL, {"covers": "full"})
    assert 'data-ed="' not in html and 'contenteditable="' not in html


@R
def test_merge_sheet_edit(js):
    """TC-LSE-003 รวมที่แก้ทับของเดิม (ที่เดียวกับหน้าล็อต): ช่องตาราง "" = ว่างจริง · ใบปะหน้า "" = ลบ (กลับไปใช้ค่าที่ระบบคิด) · ของเดิมที่ไม่ได้แตะคงอยู่"""
    base = {"CUTTING": {"A": {"3": "เดิม"}, "B": {"3": "คงไว้"}}, "__cover": {"CUTTING": {"approved": "สมชาย", "no": "009/11"}}}
    draft = {"CUTTING": {"A": {"3": ""}, "C": {"4": "R1"}}, "__cover": {"CUTTING": {"approved": "", "remark": "L5-8"}}, "BENDING": {"X": {"5": "พับใหม่"}}}
    out = lot(js, "mergeSheetEdit", base, draft)
    assert out == {"CUTTING": {"A": {"3": ""}, "B": {"3": "คงไว้"}, "C": {"4": "R1"}}, "__cover": {"CUTTING": {"no": "009/11", "remark": "L5-8"}}, "BENDING": {"X": {"5": "พับใหม่"}}}
    assert base["__cover"]["CUTTING"]["approved"] == "สมชาย"       # ไม่แก้ของเดิมที่ส่งเข้ามา


@P
def test_qty_material_boxes_only_when_asked(js):
    """TC-LSE-004 ผู้ใช้: "จำนวนกับ mat ด้วย" → ช่อง QTY (จำนวน) / MATERIAL ของแถวหลัก (data-ed="qty" / "mat" + ค่าเดิม) เฉพาะเมื่อขอ editQtyMat
       (ผูกกับ QR → ไปเปิด Modify ให้ยืนยัน) · แถวลูก / ใบเบิก / ช่อง SUB ไม่มี"""
    model = {**MODEL, "sheets": [{**MODEL["sheets"][0], "cover": None,
             "cols": [{"en": "NO.", "w": 1}, {"en": "CODE", "w": 3}, {"en": "QTY", "th": "จำนวน", "w": 1}, {"en": "QTY", "th": "สั่งตัดเพิ่ม", "w": 1, "edit": True}, {"en": "MATERIAL", "w": 2}, {"en": "REMARK", "w": 3, "edit": True}],
             "rows": [{"id": "MAT550-5001 A", "vals": [1, "MAT550-5001 A", 2, "", "AL01500A", ""]}, {"id": "SA1", "vals": [2, "SA1", 1, "", "SUB", ""]}, {"id": "K1", "kid": True, "vals": ["", "kid", 1, "", "AL1", ""]}]}]}
    plain = lot(js, "lotSheetsHtml", model, {"covers": False, "editable": True})
    # ★ 2026-12-02 ผู้ใช้: "แพลนนิ่งปล่อยของจริง MT003480D … ให้แก้ในใบปล่อยได้เลย" → MATERIAL แก้ได้ทุกครั้งที่แก้ใบได้ (บันทึกเป็นการเปลี่ยนวัสดุ ไม่ผ่าน Modify)
    assert 'data-ed="qty"' not in plain and plain.count('data-ed="mat"') == 1
    html = lot(js, "lotSheetsHtml", model, {"covers": False, "editable": True, "editQtyMat": True})
    assert html.count('data-ed="qty"') == 2                                   # MAT550-5001 A + SA1 (แถวลูกไม่มี)
    assert html.count('data-ed="mat"') == 1                                   # SA1 = SUB ไม่ใช่วัสดุ
    assert 'data-ed="mat" data-sheet="CUTTING" data-row="MAT550-5001 A" data-col="4" data-orig="AL01500A"' in html
    assert html.count('data-ed="cell"') == 4                                  # สั่งตัดเพิ่ม + REMARK ของแถวหลัก 2 แถว


# ───────────────────────── Excel ใช้ค่าที่แก้ ─────────────────────────
from test_09_lot_sheet import PLAN, NEED, ROWS   # noqa: E402


@R
def test_excel_uses_preview_edits(js):
    """TC-LSE-005 ปุ่ม Excel ในหน้าตัวอย่าง: ส่งใบที่รวมที่แก้แล้ว (mergeSheetEdit) → ชีต MACHINING มี REMARK ที่แก้ · ใบปะหน้ามี Approved by ที่แก้
       (ทดสอบตัวสร้างไฟล์ตัวเดียวกับปุ่ม — downloadLotSheets = buildLotWorkbook + ดาวน์โหลด)"""
    lt = {"no": "P-005", "date": "2026-11-03", "rows": ROWS}
    args = {"need": NEED, "lot": lt, "userName": "ผู้ทดสอบ"}
    m0 = js("buildLotModel", {"plan": PLAN, **args}, m="lot")
    cut = next(s for s in m0["sheets"] if s["key"] == "CUTTING")
    rm = next(i for i, c in enumerate(cut["cols"]) if c["en"] == "REMARK")
    rid = cut["rows"][0]["id"]
    draft = {"CUTTING": {rid: {str(rm): "ตัดเพิ่มหน้างาน"}}, "__cover": {"CUTTING": {"approved": "หัวหน้าแผนก"}}}
    plan = {**PLAN, "sheetEdit": {"P-005": lot(js, "mergeSheetEdit", {}, draft)}}
    sheets = js("workbookSheets", {"plan": plan, "covers": "full", **args}, m="lot")
    flat = "\n".join(" | ".join(str(v) for v in r if v is not None) for s in sheets for r in s["rows"])
    assert "ตัดเพิ่มหน้างาน" in flat
    assert "หัวหน้าแผนก" in flat
    plain = js("workbookSheets", {"plan": PLAN, "covers": "full", **args}, m="lot")
    assert "ตัดเพิ่มหน้างาน" not in "\n".join(" | ".join(str(v) for v in r if v is not None) for s in plain for r in s["rows"])

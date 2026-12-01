"""TC-LINV — แก้ INV ของพาร์ทในคลังโปรเจค (pasteInvRows · invLike)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01: "planning จะให้ทำงานผ่านแอปเลย ไม่นำเอาไฟล์ แต่จะ export excel แทน" → เอาปุ่มนำเข้าไฟล์ planning ออก
  + แก้ INV ในแอป: กดที่ช่อง · หรือก๊อป Code | INV จาก Excel มาวาง (พาร์ทโปรเจค AU มีแต่ DWG ไม่มี INV ให้อ่าน)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression

LIB = {"SM76-101-01": {"k": "part"}, "BL01-003 A": {"k": "part"}, "DA01-101W-01": {"k": "part", "bw": 900, "bh": 1200}}


@P
def test_paste_two_columns(js):
    """TC-LINV-001 วาง 2 คอลัมน์ Code | INV · เบอร์เว้นวรรค / ติดกัน = เบอร์เดียวกัน (ใช้ชื่อตามคลัง)"""
    r = js("pasteInvRows", "SM76-101-01\tSM76575A\nBL01-003A\t23bl01327b+c\r\n", LIB)
    assert r == {"set": {"SM76-101-01": "SM76575A", "BL01-003 A": "23BL01327B+C"}, "miss": [], "bad": []}


@R
def test_paste_planning_rows(js):
    """TC-LINV-002 ก๊อปทั้งแถวจากตาราง (เบอร์ … L … Material …) = ใช้คอลัมน์ท้ายสุดที่เป็นรหัสวัตถุดิบ · ข้ามหัวตาราง"""
    text = "Code\tDescription\tL\tMaterial\tL\nSM76-101-01\tMALE MULLION\t5447\tSM76575A\t5750\n"
    assert js("pasteInvRows", text, LIB)["set"] == {"SM76-101-01": "SM76575A"}


@N
def test_paste_miss_and_bad(js):
    """TC-LINV-003 เบอร์ที่ไม่มีในคลัง / บรรทัดที่ไม่มี INV (SUB · OFFCUT) = แจ้ง ไม่ตั้งค่า"""
    r = js("pasteInvRows", "XX99-001-01\tSM76575A\nSM76-101-01\tSUB\nBL01-003 A\tOFFCUT\n", LIB)
    assert r == {"set": {}, "miss": ["XX99-001-01"], "bad": ["SM76-101-01", "BL01-003 A"]}


@P
@pytest.mark.parametrize("v,ok", [("SM76575A", True), ("23HZ01600A+B", True), ("A10009-E03620D", True), ("DA122350", True), ("SUB", False), ("OFFCUT", False), ("PRIMARY BULB", False), ("", False), (None, False), ("ABCDE", False), ("5447", False), ("54470", False)])
def test_inv_like(js, v, ok):
    """TC-LINV-004 ค่าที่ถือเป็นรหัสวัตถุดิบ (ต้องมีตัวอักษร + ตัวเลข · ไม่ใช่ SUB / OFF / ข้อความ)"""
    assert js("invLike", v) is ok

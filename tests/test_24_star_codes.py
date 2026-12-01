"""TC-STAR — เบอร์มีดาว (Site Item / ส่งไซต์) ได้ข้อมูลจากเบอร์เดียวกันที่ไม่มีดาว

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-02: "สามารถลงข้อมูล release ครบ modify ครบ ปล่อยงานครบไหม ลองทดสอบทั้งหมด ทุกขั้นตอนอย่างละเอียด ทุกโปรเจค"
- เล่นซ้ำ Release จริง A10035 (SIMR-A10035): คลังมี "CA06-001 A" (จากแบบ: INV 23CA06560A) กับ "CA06-001 A*" (จากบรรทัดใน BOM แผง: ไม่มี INV)
  · ซับ "SAVE01-083" มีลูก 3 รายการ แต่ "SAVE01-083*" ลูกว่าง → ตรวจก่อนปล่อยหยุด (cutNoInv / subNoBom) ทั้งที่ข้อมูลมีอยู่
- ดาวท้ายเบอร์ = ชิ้นเดียวกันที่ส่งไซต์แยก (หมวด SITE ITEM — ruleCat) · baseOf / dwgKey ก็ตัดดาวทิ้งอยู่แล้วตอนหาแบบ
"""
import pytest

P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression


def core(js, fn, *args):
    return js(fn, *args)


BOM = {
    "parts": {
        "CA06-001 A": {"d": "INTERIOR COVER AT DOOR FRAME", "l": 1040.4, "m": "23CA06560A", "k": "part", "f": "F2", "ff": 1},
        "CA06-001 A*": {"d": "INTERIOR COVER AT DOOR FRAME", "l": 1041, "m": "", "k": "part"},
        "AP2-001 A": {"d": "PANEL", "bw": 882.65, "bh": 927.1, "binv": "DA122350", "k": "part"},
        "AP2-001 A*": {"d": "PANEL", "k": "part"},
        "ONLY-STAR*": {"d": "X", "k": "part"},
        "250SD": {"d": "SCREW", "k": "hw"},
        "250SD*": {"d": "SCREW", "k": "part"},
    },
    "subs": {
        "SAVE01-083": {"d": "SUB", "l": 2168.52, "items": [["part", "VE01-068 A", 1], ["part", "CC01-001 A", 4]], "full": [["part", "VE01-068 A", 1], ["part", "CC01-001 A", 4], ["hw", "250SD", 8]]},
        "SAVE01-083*": {"d": "SUB LOOSE", "l": 2173.28, "items": []},
        "SAVE01-090*": {"d": "HAS OWN", "items": [["part", "X-1", 2]]},
    },
}


@R
def test_star_part_gets_inv_from_base(js):
    """TC-STAR-001 พาร์ทมีดาว: INV / แผ่นคลี่ / Finish มาจากเบอร์ไม่มีดาว · ความยาวของตัวเอง (บรรทัดในแผง) ไม่ถูกทับ · อุปกรณ์มีดาว = อุปกรณ์"""
    out = core(js, "fillStarFromBase", BOM)
    p = out["parts"]
    assert p["CA06-001 A*"]["m"] == "23CA06560A" and p["CA06-001 A*"]["l"] == 1041 and p["CA06-001 A*"]["f"] == "F2" and p["CA06-001 A*"].get("ff") == 1
    assert (p["AP2-001 A*"]["bw"], p["AP2-001 A*"]["bh"], p["AP2-001 A*"]["binv"]) == (882.65, 927.1, "DA122350")
    assert p["250SD*"]["k"] == "hw"
    assert p["ONLY-STAR*"] == {"d": "X", "k": "part"}                      # ไม่มีเบอร์ไม่มีดาว = ไม่แตะ
    assert p["CA06-001 A"]["m"] == "23CA06560A"                            # เบอร์ไม่มีดาวไม่เปลี่ยน


@R
def test_star_sub_gets_children_from_base(js):
    """TC-STAR-002 ซับมีดาวที่ไม่มีลูก = ใช้ลูก (items + full) ของซับไม่มีดาว · ความยาวของตัวเองคงไว้ · ซับมีดาวที่มีลูกเองไม่แตะ"""
    s = core(js, "fillStarFromBase", BOM)["subs"]
    assert s["SAVE01-083*"]["items"] == BOM["subs"]["SAVE01-083"]["items"]
    assert s["SAVE01-083*"]["full"] == BOM["subs"]["SAVE01-083"]["full"]
    assert s["SAVE01-083*"]["l"] == 2173.28 and s["SAVE01-083*"]["fromBase"] == "SAVE01-083"
    assert s["SAVE01-090*"]["items"] == [["part", "X-1", 2]]


@P
def test_build_bom_star_ready_for_lot(js):
    """TC-STAR-003 สร้างใบจากคลัง (buildBom useLib) → แผงที่มีซับ / พาร์ทมีดาว: ซับมีดาวมี BOM · พาร์ทลูกนับยอด · พาร์ทมีดาวมี INV"""
    lib = {"panels": {"UA0908": {"items": [["sub", "SAVE01-083*", 1], ["part", "CA06-001 A*", 2]]}}, "subs": BOM["subs"], "parts": BOM["parts"]}
    bom = core(js, "buildBom", {"lib": lib, "pdfs": [], "ack": {}, "useLib": True})
    need = core(js, "needOf", {"v": 1, "units": [{"addr": "L1-01", "unit": "UA0908"}], "bom": bom})
    subs = {s["code"]: s for s in need["subs"]}
    parts = {p["code"]: p for p in need["parts"]}
    assert subs["SAVE01-083*"]["hasBom"] is True
    assert parts["VE01-068 A"]["qty"] == 1 and parts["CC01-001 A"]["qty"] == 4
    assert parts["CA06-001 A*"]["inv"] == "23CA06560A" and parts["CA06-001 A*"]["qty"] == 2

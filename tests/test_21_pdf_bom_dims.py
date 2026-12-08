"""TC-PDFDIM — อ่านตาราง BOM ในแบบ PDF: คอลัมน์ขนาด DIM.A / DIM.B

ที่มาของผลที่คาด
- แบบแผงจริง A10036 UA-2036 / A10035 VUA-103: หัวตาราง ITEM │ PART NUMBER │ DESCRIPTION │ QTY. │ DIM.A │ DIM.B │ FINISH
- เดิมรู้จักแค่ DIM.A (= ความยาว) → ค่า DIM.B ไปรวมกับ Finish: AP2-1201-01 ได้ Finish "773.11 F6" · สูงหาย
  (SIM-A10036 215 เบอร์ · SIM-A10035 4 เบอร์ — แผ่นพับ / กระจก / ยาง)
- ผู้ใช้ 2026-12-01: "ดูข้อมูลในแชร์ไดร์ฟ production ต้องปรับอะไรอีกไหม ดูการปล่อยงานต่างๆ"
"""
import pytest

P, R = pytest.mark.positive, pytest.mark.regression


def _row(y, cells):
    return [{"str": s, "x": x, "y": y, "size": 6} for x, s in cells]


HDR = _row(100, [(760, "ITEM"), (790, "PART"), (812, "NUMBER"), (940, "DESCRIPTION"), (1078, "QTY."), (1106, "DIM.A"), (1135, "DIM.B"), (1159, "FINISH")])


@R
def test_dim_b_is_height_not_finish(js):
    """TC-PDFDIM-001 DIM.B = สูง · Finish เหลือแค่รหัสผิว (เดิม "773.11 F6")"""
    items = HDR + _row(112, [(764, "18"), (790, "AP2-1201-01"), (940, "PANEL"), (1080, "1"), (1104, "1574.8"), (1132, "773.11"), (1162, "F6")]) \
        + _row(124, [(764, "19"), (790, "GL1-2002"), (940, "GLASS"), (1080, "1"), (1104, "1123.92"), (1132, "5213.69")]) \
        + _row(136, [(764, "20"), (790, "SAVE04-1204-01"), (940, "MULLION"), (1080, "1"), (1104, "6248.49"), (1160, "F2,F3")])
    out = js("shopPdfFromItems", items, "UA-2036.pdf")
    got = {r["code"]: (r["qty"], r["len"], r["ht"], r["fin"]) for r in out["bom"]}
    assert got == {
        "AP2-1201-01": (1, 1574.8, 773.11, "F6"),
        "GL1-2002": (1, 1123.92, 5213.69, None),
        "SAVE04-1204-01": (1, 6248.49, None, "F2,F3"),
    }


@P
def test_length_height_headers_unchanged(js):
    """TC-PDFDIM-002 หัว LENGTH / HEIGHT แบบเดิม อ่านเหมือนเดิม"""
    hdr = _row(100, [(760, "ITEM"), (790, "PART"), (812, "NUMBER"), (940, "DESCRIPTION"), (1078, "QTY."), (1104, "LENGTH"), (1135, "HEIGHT"), (1159, "FINISH")])
    items = hdr + _row(112, [(764, "1"), (790, "AP2-001"), (940, "PANEL"), (1080, "2"), (1106, "882.65"), (1136, "927.1"), (1162, "SF2")])
    out = js("shopPdfFromItems", items, "UA-001.pdf")
    assert [(r["code"], r["qty"], r["len"], r["ht"], r["fin"]) for r in out["bom"]] == [("AP2-001", 2, 882.65, 927.1, "SF2")]


# ───────── ใบที่บันทึกไว้ก่อนแก้บั๊ก (ผู้ใช้ 2026-12-02 "ต่อเลย" → ข้อ 3 ข้อมูลที่บันทึกไว้ก่อนแก้บั๊ก DIM.B) ─────────
# ข้อมูลจริงในเครื่อง: SIM-A10036 / A10035 / A10037 8 ใบ ~150 เบอร์ — f = "1020.76 F2" · "886.95 F-81" · "930.28 PT-02" · "931.45 MILL" · "5136.7" (ล้วน) · h ว่างทุกตัว


@R
def test_heal_old_plans_dim_b_in_finish(js):
    """TC-PDFDIM-003 โหลดใบเก่า: ค่าสูงที่ปนในช่อง Finish แยกกลับเป็น h · f เหลือรหัสสี (หรือว่างถ้ามีแต่ตัวเลข)"""
    bom = {"parts": {
        "AP2-1201-01": {"f": "1020.76 F2", "h": None, "l": 1574.8},
        "FS50-1101-01": {"f": "886.95 F-81"},
        "FS01-501-01": {"f": "930.28 PT-02", "h": ""},
        "X-MILL": {"f": "931.45 MILL"},
        "GL1-2002": {"f": "5136.7", "h": None},
    }}
    out = js("healDimB", bom)["parts"]
    assert {k: (v["h"], v["f"]) for k, v in out.items()} == {
        "AP2-1201-01": (1020.76, "F2"), "FS50-1101-01": (886.95, "F-81"), "FS01-501-01": (930.28, "PT-02"),
        "X-MILL": (931.45, "MILL"), "GL1-2002": (5136.7, "")}
    assert out["AP2-1201-01"]["l"] == 1574.8


@R
def test_heal_leaves_real_finishes_alone(js):
    """TC-PDFDIM-004 ไม่แตะ: มีค่าสูงอยู่แล้ว · Finish จากหัวกระดาษแบบพาร์ท (ff) · "2 COAT PVDF" (ตัวเลขเล็ก / หลายคำ) · รหัสสีปกติ · ใบไม่มี BOM"""
    bom = {"parts": {
        "A": {"f": "773.11 F6", "h": 500},
        "B": {"f": "999 F2", "ff": 1},
        "C": {"f": "2 COAT PVDF"},
        "D": {"f": "F2"},
        "E": {"f": "12 F2"},
        "F": {"f": "1500 2-COAT WHITE"},
    }}
    out = js("healDimB", bom)["parts"]
    assert out == bom["parts"]
    assert js("healDimB", None) is None and js("healDimB", {"panels": {}}) == {"panels": {}}


def _txt(n, size, bill=True):
    return [{"str": f"W{i}", "x": 10 + i * 30, "y": 100, "size": size} for i in range(n)] +         ([{"str": "MTG01-5001 BILL OF EXTRUSION", "x": 10, "y": 80, "size": size}] if bill else [])


@R
def test_shrunk_print_is_scaled_up(js):
    """TC-PDFDIM-SCALE ผู้ใช้ 2026-12-08: แบบ MTG01-5001 ที่พิมพ์ย่อเป็น A3 (ตัวหนังสือ ~5.7 แทน ~12.6) → ความยาวอ่านครึ่งเดียว · สกรูหาย
    ตัวหนังสือค่ากลาง < 7 → ขยายหน้าให้ค่ากลาง ~12.6 ก่อนอ่าน · แบบซับปกติ (~9.4) / แบบแผงเต็ม (~12.6) ไม่ขยาย · ตัวหนังสือน้อย (< 20 คำ) / ไม่มีตารางรายการ ไม่ขยาย"""
    asked = js("shopPdfScaleAsked", _txt(30, 5.7))
    assert len(asked) == 2 and asked[0] == 1 and abs(asked[1] - 12.6 / 5.7) < 1e-6
    assert js("shopPdfScaleAsked", _txt(30, 9.4)) == [1]
    assert js("shopPdfScaleAsked", _txt(30, 12.6)) == [1]
    assert js("shopPdfScaleAsked", _txt(10, 5.7)) == [1]
    assert js("shopPdfScaleAsked", _txt(30, 5.7, bill=False)) == [1]   # แบบพาร์ท (ไม่มีตารางรายการ) ตัวหนังสือเล็กโดยปกติ = ไม่ขยาย

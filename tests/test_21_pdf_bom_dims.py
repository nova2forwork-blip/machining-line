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

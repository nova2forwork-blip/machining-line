r"""TC-SL — แท็บ Shipment Loading = ฟอร์มแผนส่งของแบบไฟล์ Excel

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-07: "Shipment Loading … เอาตาม excel" · "ฟอม excel"
- ไฟล์จริง Y:\A10035-US-Barrington Pacific\Shipment Loding.xlsx ชีต "Shipment Tower B":
  หัว No. / Shipment / LOADING / Description / Pallet No. / Q'ty (Bunk) / Q'ty (Unit) / Q'ty (Box) / Q'ty Container · ท้ายแถว Con No.
  แถว 18: 4 │ #BB04 │ 29 Oct 26 │ L1 ,L3 │ BB-L01-C01,… │ 6 │ 24 │ │ 1X45' │ Con No.4
  ชิปย่อย #BB05-1 / #BB05-2 อยู่ใต้ No. 5 เดียวกัน แล้วปิดด้วย TOTAL (SUM) 1 แถว · ของอื่น (Care Package) ไม่มีตู้ นับใน Q'ty (Box)
"""
import pytest

P = pytest.mark.positive


def panel(no, ship, cntr, n=4, level=""):
    return {"box_no": no, "kind": "panel", "level": level, "ship": ship, "cntr": cntr, "items": [{"addr": f"{no}-{i}", "qty": 1} for i in range(n)]}


BOXES = [panel("BB-L01-C02", "#BB04", "CNTR-004"), panel("BB-L03-C01", "#BB04", "CNTR-004"), panel("BB-L01-C01", "#BB04", "CNTR-004"),
         panel("BB-L01-W03", "#BB04", "CNTR-007", 3), panel("BB-L02-C01", "#BB04", "CNTR-007", 4, "L02"),
         {"box_no": "BB-CPG-001", "kind": "loose", "title": "Care Package", "ship": "#BB04", "cntr": "", "items": []},
         {"box_no": "BB-CPG-002", "kind": "loose", "title": "Care Package", "ship": "#BB04", "cntr": "", "items": []},
         panel("BB-L02-C14", "#BB05-2", "CNTR-010"), panel("BB-L02-C02", "#BB05-1", "CNTR-008"), panel("BB-L02-C03", "#BB05-1", "CNTR-008"),
         panel("BB-LOB-L02-C01", "#BB20", "CNTR-071", 3), panel("BB-L09-C01", "", "")]


@P
def test_rows_like_excel(js):
    """TC-SL-001 1 แถว = 1 ตู้ (บั้งเรียงชื่อ) · Description = ชั้น · Care Package ไม่มีตู้ = แถวชื่องาน นับเป็นกล่อง ·
    ชิปย่อยใต้ No. เดียวกัน + TOTAL เดียว · LOB · บั้งที่ยังไม่มีชิปอยู่ท้ายสุด"""
    m = js("shipmentLoadingModel", BOXES, {"#BB04": "2026-10-29", "#BB05-1": "2026-11-05"}, m="sl")
    rows = [(r["t"], r["no"], r["ship"], r["load"], r["desc"], r["pallets"], r["bunk"], r["unit"], r["box"], r["con"]) for r in m["rows"]]
    assert rows[:4] == [
        ("row", 1, "#BB04", "2026-10-29", "L1,L3", "BB-L01-C01,BB-L01-C02,BB-L03-C01", 3, 12, None, "Con No.4"),
        ("row", "", "", "", "L1,L2", "BB-L01-W03,BB-L02-C01", 2, 7, None, "Con No.7"),
        ("row", "", "", "", "Care Package", "BB-CPG-001,BB-CPG-002", None, None, 2, ""),
        ("total", "", "", "", "", "TOTAL", 5, 19, 2, "")]
    assert m["rows"][3]["size"] == 2   # 2 ตู้ในชิปนี้
    assert rows[4:7] == [
        ("row", 2, "#BB05-1", "2026-11-05", "L2", "BB-L02-C02,BB-L02-C03", 2, 8, None, "Con No.8"),
        ("row", "", "#BB05-2", "", "L2", "BB-L02-C14", 1, 4, None, "Con No.10"),
        ("total", "", "", "", "", "TOTAL", 3, 12, 0, "")]
    assert rows[7][1:6] == (3, "#BB20", "", "LOB L2", "BB-LOB-L02-C01")
    assert rows[9][2] == "ยังไม่มีชิป" and rows[10][5] == "TOTAL (ยังไม่มีชิป)"
    assert (m["ships"], m["cntrs"], m["bunks"], m["noShip"]) == (4, 5, 10, 1)


@P
def test_workbook_like_excel(js):
    """TC-SL-002 Excel: แถว 1 ชื่อแผน · แถว 2 หัวคอลัมน์ · วันที่แบบ "29 Oct 26" · TOTAL เป็นสูตร SUM (ค่าเท่ากับที่รวม) · Con No. ท้ายแถว"""
    m = js("shipmentLoadingModel", BOXES[:7], {"#BB04": "2026-10-29"}, m="sl")
    ws = js("workbookSheets", m, m="sl")[0]
    assert ws["rows"][0][0] == "Plan Ship T"
    assert ws["rows"][1][:9] == ["No.", "Shipment", "LOADING", "Description", "Pallet No.", "Q'ty  (Bunk)", "  Q'ty  (Unit)", "Q'ty  (Box)", "Q'ty Container"]
    assert ws["rows"][2] == [1, "#BB04", "29 Oct 26", "L1,L3", "BB-L01-C01,BB-L01-C02,BB-L03-C01", 3, 12, None, None, "Con No.4"]
    assert ws["rows"][5][4:9] == ["TOTAL", 5, 19, 2, 2]

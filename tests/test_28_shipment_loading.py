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
        ("row", 4, "#BB04", "2026-10-29", "L1,L3", "BB-L01-C01,BB-L01-C02,BB-L03-C01", 3, 12, None, "Con No.4"),
        ("row", "", "", "", "L1,L2", "BB-L01-W03,BB-L02-C01", 2, 7, None, "Con No.7"),
        ("row", "", "", "", "Care Package", "BB-CPG-001,BB-CPG-002", None, None, 2, ""),
        ("total", "", "", "", "", "TOTAL", 5, 19, 2, "")]
    assert m["rows"][3]["size"] == 2   # 2 ตู้ในชิปนี้
    assert rows[4:7] == [
        ("row", 5, "#BB05-1", "2026-11-05", "L2", "BB-L02-C02,BB-L02-C03", 2, 8, None, "Con No.8"),
        ("row", "", "#BB05-2", "", "L2", "BB-L02-C14", 1, 4, None, "Con No.10"),
        ("total", "", "", "", "", "TOTAL", 3, 12, 0, "")]
    assert rows[7][1:6] == (20, "#BB20", "", "LOB L2", "BB-LOB-L02-C01")
    assert rows[9][2] == "ยังไม่มีชิป" and rows[10][5] == "TOTAL (ยังไม่มีชิป)"
    assert (m["ships"], m["cntrs"], m["bunks"], m["noShip"]) == (4, 5, 10, 1)


@P
def test_workbook_like_excel(js):
    """TC-SL-002 Excel: แถว 1 ชื่อแผน · แถว 2 หัวคอลัมน์ · วันที่แบบ "29 Oct 26" · TOTAL เป็นสูตร SUM (ค่าเท่ากับที่รวม) · Con No. ท้ายแถว"""
    m = js("shipmentLoadingModel", BOXES[:7], {"#BB04": "2026-10-29"}, m="sl")
    ws = js("workbookSheets", m, m="sl")[0]
    assert ws["rows"][0][0] == "Plan Ship T"
    assert ws["rows"][1][:9] == ["No.", "Shipment", "LOADING", "Description", "Pallet No.", "Q'ty  (Bunk)", "  Q'ty  (Unit)", "Q'ty  (Box)", "Q'ty Container"]
    r = ws["rows"][2]
    assert r[0:2] == [4, "#BB04"] and "Oct 29 2026" in r[2]   # วันที่จริงของ Excel (รูปแบบ d mmm yy)
    assert r[3:] == ["L1,L3", "BB-L01-C01,BB-L01-C02,BB-L03-C01", 3, 12, None, None, "Con No.4"]
    assert ws["rows"][5][4:9] == ["TOTAL", 5, 19, 2, 2]


@P
def test_level_ranges(js):
    """TC-SL-003 ชั้นติดกัน 3 ชั้นขึ้นไปเป็นช่วงแบบฟอร์มทำมือ "LOB L2-L15" · 2 ชั้นคงเดิม"""
    assert js("levelText", ["L4", "L5", "L6", "L7"], m="sl") == "L4-L7"
    assert js("levelText", ["L1", "L3"], m="sl") == "L1,L3"
    assert js("levelText", ["L5", "L4"], m="sl") == "L4,L5"
    assert js("levelText", ["L1", "L2", "L3", "L5", "L10", "L11", "L12"], m="sl") == "L1-L3,L5,L10-L12"
    assert js("levelText", [], m="sl") == ""


@P
def test_letter_subship_own_total(js):
    """TC-SL-004 ไฟล์ทำมือ: #BB08 ปิด TOTAL แล้ว #BB08A (Extra Parts) ต่อใน No. เดียวกันแต่มี TOTAL ของตัวเอง ·
    #BB05-1 / #BB05-2 ยังปิด TOTAL เดียว"""
    bx = [panel("BB-L05-C02", "#BB08", "CNTR-022"),
          {"box_no": "BB-EPT-001", "kind": "loose", "title": "Extra Parts", "ship": "#BB08A", "cntr": "", "items": []},
          panel("BB-L02-C02", "#BB05-1", "CNTR-008"), panel("BB-L02-C14", "#BB05-2", "CNTR-010")]
    m = js("shipmentLoadingModel", bx, {}, m="sl")
    rows = [(r["t"], r["no"], r["ship"], r["pallets"], r["bunk"], r["box"]) for r in m["rows"]]
    assert rows == [
        ("row", 5, "#BB05-1", "BB-L02-C02", 1, None), ("row", "", "#BB05-2", "BB-L02-C14", 1, None), ("total", "", "", "TOTAL", 2, 0),
        ("row", 8, "#BB08", "BB-L05-C02", 1, None), ("total", "", "", "TOTAL", 1, 0),
        ("row", "", "#BB08A", "BB-EPT-001", None, 1), ("total", "", "", "TOTAL", 0, 1)]
    assert m["rows"][4]["size"] == 1 and m["rows"][6]["size"] == ""   # จำนวนตู้ของแต่ละ TOTAL


@P
def test_loose_ship_size(js):
    """TC-SL-005 ไฟล์ทำมือ #BB01 (Anchor ไม่มีเลขตู้) ช่อง Q'ty Container = 1X20' ที่แถวแรกของชิป ·
    ขนาดเก็บตามเลขชิป sizes["#BB01"] · ชิปที่มีตู้ไม่ใช้ขนาดระดับชิป"""
    bx = [{"box_no": "BB-05-A1", "kind": "loose", "title": "ANCHOR", "ship": "#BB01", "cntr": "", "items": []},
          {"box_no": "BB-CPG-001", "kind": "loose", "title": "Care Package", "ship": "#BB01", "cntr": "", "items": []},
          panel("BB-L01-C01", "#BB04", "CNTR-004"),
          {"box_no": "BB-CPG-002", "kind": "loose", "title": "Care Package", "ship": "#BB04", "cntr": "", "items": []}]
    m = js("shipmentLoadingModel", bx, {}, {"#BB01": "1X20'", "#BB04": "1X40'", "CNTR-004": "1X45'"}, m="sl")
    assert [(r["pallets"], r["size"]) for r in m["rows"]] == [
        ("BB-05-A1", "1X20'"), ("BB-CPG-001", ""), ("TOTAL", ""),
        ("BB-L01-C01", "1X45'"), ("BB-CPG-002", ""), ("TOTAL", 1)]


@P
def test_total_loading_at(js):
    """TC-SL-006 ไฟล์ทำมือแถวปิดชิป: "Total – Loading at Artclad" (#BB04) / "Total – Loading at Wangnoi" (#BB07-2) ·
    ชิปย่อย -1/-2 ใช้ที่โหลดของชิปใดก็ได้ในกลุ่ม · ไม่ระบุ = TOTAL"""
    bx = [panel("BB-L01-C01", "#BB04", "CNTR-004"), panel("BB-L04-C01", "#BB07-1", "CNTR-018"), panel("BB-L04-C09", "#BB07-2", "CNTR-020"),
          panel("BB-L05-C02", "#BB08", "CNTR-022")]
    m = js("shipmentLoadingModel", bx, {}, {}, {"#BB04": "Artclad", "#BB07-2": "Wangnoi"}, m="sl")
    assert [r["pallets"] for r in m["rows"] if r["t"] == "total"] == ["Total – Loading at Artclad", "Total – Loading at Wangnoi", "TOTAL"]



@P
def test_no_is_ship_number(js):
    """TC-SL-008 ไฟล์ทำมือ: No. = เลขชิป (#BB04 = 4, #BB11 = 11) · #25 (ไปกับ Shipment 25 ของ Tower A) = No. 1 แล้ว #BB01 ต่อใต้ No. เดียวกัน ·
    โปรเจคที่ชิปเป็นเลขล้วน (#20) ใช้เลขนั้น"""
    lo = lambda no, ship: {"box_no": no, "kind": "loose", "title": "ANCHOR", "ship": ship, "cntr": "", "items": []}
    m = js("shipmentLoadingModel", [lo("BB-01-A1", "#25"), lo("BB-05-A1", "#BB01"), lo("BB-L01-SW", "#BB02"), panel("BB-L09-C01", "#BB11", "CNTR-040")], {}, m="sl")
    assert [(r["no"], r["ship"]) for r in m["rows"] if r["t"] == "row"] == [(1, "#25"), ("", "#BB01"), (2, "#BB02"), (11, "#BB11")]
    m = js("shipmentLoadingModel", [panel("BP-L10-C01", "#20", "CNTR-001"), panel("BP-L11-C01", "#21", "CNTR-002")], {}, m="sl")
    assert [r["no"] for r in m["rows"] if r["t"] == "row"] == [20, 21]


@P
def test_loose_desc_levels(js):
    """TC-SL-009 ไฟล์ทำมือ "ANCHOR  L5-15": แถวของ loose = ชื่องาน + ช่วงชั้น (ช่อง level "L05" หรือช่วง "L1-15" / "1-4") · ไม่มีชั้น = ชื่องานอย่างเดียว"""
    lo = lambda no, lv, t="ANCHOR": {"box_no": no, "kind": "loose", "title": t, "level": lv, "ship": "#BB01", "cntr": "", "items": []}
    m = js("shipmentLoadingModel", [lo("BB-L05-A1", "L05"), lo("BB-L06-A1", "L06"), lo("BB-L07-A1", "L07"), lo("BB-BM-01", "L1-15", "BIRD MESH"),
                                    lo("BB-DJC-001", "1-4", "DOOR COVER"), lo("BB-CPG-001", "", "Care Package")], {}, m="sl")
    assert [r["desc"] for r in m["rows"] if r["t"] == "row"] == ["ANCHOR L5-L7", "BIRD MESH L1-L15", "Care Package", "DOOR COVER L1-L4"]


@P
def test_loose_in_panel_container(js):
    """TC-SL-010 ไฟล์ทำมือ #BB20: แถว Con No.75 = แผง LOB แล้ว " Silicone boot LOB" / "Door jamb covers" เป็นแถวของตัวเอง ·
    กล่องไม่มีชื่องานใช้คำอธิบายรายการแรก (BB-LOB-SB1 → SILICONE BOOT) · กล่องว่างไม่มีชื่อ = Description ว่าง"""
    bx = [panel("BB-LOB-L15-C01", "#BB20", "CNTR-075", 3),
          {"box_no": "BB-LOB-SB1", "kind": "loose", "title": "", "level": "2-15", "ship": "#BB20", "cntr": "CNTR-075", "items": [{"desc": "SILICONE BOOT", "qty": 85}, {"desc": "NUT", "qty": 5}]},
          {"box_no": "BB-DJC-001", "kind": "loose", "title": "DOOR COVER", "level": "1-4", "ship": "#BB20", "cntr": "CNTR-075", "items": []},
          {"box_no": "BB-X-001", "kind": "loose", "title": "", "level": "", "ship": "#BB20", "cntr": "CNTR-075", "items": []}]
    m = js("shipmentLoadingModel", bx, {}, {"CNTR-075": "1X40'"}, m="sl")
    rows = [(r["t"], r["desc"], r["pallets"], r["bunk"], r["unit"], r["box"], r["size"], r["con"]) for r in m["rows"]]
    assert rows == [
        ("row", "LOB L15", "BB-LOB-L15-C01", 1, 3, None, "1X40'", "Con No.75"),
        ("row", "", "BB-X-001", None, None, 1, "", "Con No.75"),
        ("row", "DOOR COVER L1-L4", "BB-DJC-001", None, None, 1, "", "Con No.75"),
        ("row", "SILICONE BOOT L2-L15", "BB-LOB-SB1", None, None, 1, "", "Con No.75"),
        ("total", "", "TOTAL", 1, 3, 3, 1, "")]

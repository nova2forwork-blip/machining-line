"""TC-PINV — นำเข้า INV ของพาร์ทจากไฟล์ planning (planningInv · planningInvFill)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01: "ทำนำเข้า INV" — พาร์ทโปรเจค AU มีแต่ DWG ไม่มี INV ให้อ่าน แต่ planner ลงไว้ในไฟล์ Release P-xxx.xlsx บน Y:
  ชีตที่หัว "RELEASE: P-022" · หัวตาราง ELEVATION / Panel | … | Code | Description | L | h | Material | L | Quantity …  (ตัดจากไฟล์จริง A10041 P-022 · A10035 L24)
- เติมเฉพาะพาร์ทที่ยังไม่มี INV · INV ในคลังที่ต่างจากไฟล์ = แจ้ง ไม่เปลี่ยน · ไฟล์มีหลายค่า = ให้เลือกเอง (ไม่ติ๊กให้)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression

HDR = ["ELEVATION", "Description", "Quantity", "U.M.1", "Rev", "Code", "Description", "L", "h", "Material", "L", "Quantity", "Sum"]
AU = {"name": "P-022", "rows": [
    ["PROJECT NAME : Maddington"], ["PROJECT CODE : A10041-AU"], ["RELEASE: P-022"], ["Location/Zone: "],
    HDR,
    ["FT01-01-01", "CW GROUND", 1, None, None, "SM76-101-01", "MALE MULLION", 5447, None, "SM76575A", 5750, 1, 1],
    ["FT01-01-01", "CW GROUND", 1, None, None, "SM76-111S-01", "MALE MULLION", 5447, None, "SUB", None, 1, 1],
    ["FT01-01-01", "CW GROUND", 1, None, None, "DA01-101W-01", "3 mm Alum Pressing", 2959.5, None, None, None, 1, 1],
    ["FT01-01-02", "CW GROUND", 1, None, None, "SM76-101-01", "MALE MULLION", 5447, None, "SM76575A", 5750, 1, 1],
    ["FT01-01-02", "CW GROUND", 1, None, None, "BL01-003 A", "BLADE", 3000, None, "23BL01510B+C", 5100, 1, 1],
    ["FT01-01-03", "CW GROUND", 1, None, None, "BL01-003 A", "BLADE", 3000, None, "23BL01327B+C", 3270, 1, 1],
    ["FT01-01-03", "CW GROUND", 1, None, None, "HA103", "GASKET", None, None, "PRIMARY BULB AIRSEAL GASKET", None, 1, 1],
    ["FT01-01-03", "CW GROUND", 1, None, None, "CC07-001 A", "CLIP", 100, None, "OFFCUT", None, 1, 1],
]}
OTHER = {"name": "Cutting", "rows": [["Release Order: P-022"], ["No.", "Code", "Total", "REV.", "Material"], ["1", "E03-001W-01", 3, None, "S05112600C"]]}


@R
def test_planning_rows(js):
    """TC-PINV-001 อ่านชีต RELEASE: P-xxx · ไม่เอา SUB / ข้อความ / OFFCUT · เบอร์เดียวหลายแถว = รวม · ชีตอื่น (Cutting) ไม่อ่าน"""
    r = js("planningInv", [AU, OTHER])
    assert r["sheets"] == ["P-022"]
    by = {x["code"]: x for x in r["rows"]}
    assert by["SM76-101-01"]["inv"] == "SM76575A" and by["SM76-101-01"]["n"] == 2 and by["SM76-101-01"]["l"] == 5447 and by["SM76-101-01"]["ros"] == ["P-022"]
    assert by["DA01-101W-01"]["inv"] == "" and by["DA01-101W-01"]["l"] == 2959.5
    assert sorted(by["BL01-003 A"]["invs"]) == ["23BL01327B+C", "23BL01510B+C"]
    assert by["SM76-111S-01"]["inv"] == "" and "HA103" not in by and by["CC07-001 A"]["inv"] == ""


@P
def test_planning_panel_header(js):
    """TC-PINV-002 หัวตารางขึ้นต้น "Panel" (US) ก็อ่านได้"""
    sh = {"name": "L24", "rows": [["RELEASE: P-101"], ["Panel"] + HDR[1:], ["UA1201", "UNIT", 1, "SET", None, "VE03-003 A", "VERTICAL", 3162.3, None, "23VE03345A", 3450, 1, 1]]}
    assert js("planningInv", [sh])["rows"][0]["inv"] == "23VE03345A"


@P
@pytest.mark.parametrize("v,ok", [("SM76575A", True), ("23HZ01600A+B", True), ("A10009-E03620D", True), ("SUB", False), ("OFFCUT", False), ("OFF", False), ("PRIMARY BULB AIRSEAL", False), ("", False), (None, False), ("ABCDE", False)])
def test_planning_inv_ok(js, v, ok):
    """TC-PINV-003 ค่าที่ถือเป็นรหัสวัตถุดิบ"""
    assert js("planningInvOk", v) is ok


@R
def test_fill_only_blank(js):
    """TC-PINV-004 เติมเฉพาะพาร์ทที่ยังไม่มี INV (ติ๊กให้) · มี INV แล้วแต่ต่าง = แจ้ง ไม่ติ๊ก · หลายค่า = ไม่ติ๊ก ให้เลือก · อุปกรณ์ / ไม่มีในไฟล์ = ข้าม"""
    plan = js("planningInv", [AU])
    lib = {
        "SM76-101-01": {"k": "part", "m": "", "l": 5447},
        "DA01-101W-01": {"k": "part", "m": ""},
        "BL01-003 A": {"k": "part", "m": ""},
        "SM76-112W-01": {"k": "part", "m": ""},
        "HA103": {"k": "hw", "m": ""},
    }
    lib2 = dict(lib); lib2["SM76-101-01"] = {"k": "part", "m": "SM76600A", "l": 5447}
    out = {x["code"]: x for x in js("planningInvFill", lib, plan)}
    assert set(out) == {"SM76-101-01", "BL01-003 A"}
    assert (out["SM76-101-01"]["why"], out["SM76-101-01"]["use"], out["SM76-101-01"]["inv"]) == ("fill", True, "SM76575A")
    assert (out["BL01-003 A"]["why"], out["BL01-003 A"]["use"]) == ("multi", False)
    d = {x["code"]: x for x in js("planningInvFill", lib2, plan)}["SM76-101-01"]
    assert (d["why"], d["use"], d["have"]) == ("diff", False, "SM76600A")


@B
def test_fill_code_spacing(js):
    """TC-PINV-005 เบอร์เว้นวรรค / ติดกัน ("BL01-003A" ในคลัง = "BL01-003 A" ในไฟล์)"""
    sh = {"name": "x", "rows": [["RELEASE: P-1"], HDR, ["U", "", 1, None, None, "BL01-003 A", "B", 3000, None, "23BL01327B+C", 3270, 1, 1]]}
    out = js("planningInvFill", {"BL01-003A": {"k": "part", "m": ""}}, js("planningInv", [sh]))
    assert [(x["code"], x["inv"]) for x in out] == [("BL01-003A", "23BL01327B+C")]

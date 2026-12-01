"""TC-CSV — BOM จากไฟล์ CSV ที่ CAD export ไว้ข้างแบบ (readBomCsv · markingAsPanel · pickDwg · dwgFileBase)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01: "ทำ CSV ต่อเลย" — replay โปรเจค AU (A10038 / A10040 / A10041) ปล่อยแผงไป 1,500+ แผงโดยไม่มีซับ / พาร์ท
  เพราะตาราง BOM ในแบบ PDF เป็นเส้นวาด · แต่มีไฟล์ CSV ตารางเดียวกันใน 11.Fabication Drawing\\Assembly Drawing\\Excel*
- ตัวอย่างตัดมาจากไฟล์จริง: FT01-01.csv (แผง AU) · DA01-201S-01.csv / SM97-104S.csv (ซับ AU) · SAAL14-001.csv (ซับ US)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression

AU_PANEL = '''"ITEM","PART NUMBER","DESCRIPTION","QYT/UNIT","DIM.A","DIM.B"
"1","SM97-160-01","MALE MULLION","1","3525.5",
"2","SM101-020-01","SILL TRANSOM","1","1080.0",
"17","DA01-001-01","3 mm. THK ALUM BACKPAN","1","1078.0","2054.0"
"24", , , , ,
"30","GL03B-001","VISION GLASS","1","1124.0","1355 "
"37","A10040-FS1235a","#12x35MM SS PAN HEAD SELF TAPPING SCREW","24","PCS","Frame"
"48","A10040-B08","A-70 Polypropylene Spacer","3.80","M","  "
'''
AU_SUB = '''"ASSEMBLE ON PART", , , , , , , , ,
"ITEM","PART NUMBER","QTY","DIM.A","DIM.B","ITEM","PART NUMBER","QTY","DIM.A","DIM.B"
"1","SM97-105W-01","1","1534", ,"6","A10040-FS0813a","10","PCS",
"2","SM168-111W-01","1","1534", ,"7", , , ,
'''
US_SUB = '''SAAL14-001 BILL OF MATERIALS, ,, , ,, , , , , ,
ITEM,PART NUMBER,,QTY.,LENGTH ,,FINISH,ITEM,PART NUMBER,QTY.,LENGTH ,FINISH
1,AL14-001 A,,1,177.8,,F5,6, , , ,
2,FA01-005 A,,2,114.3,,F5,7, , , ,
'''


def rows(d):
    return [(r["code"], r["qty"], r.get("len"), r.get("ht"), r.get("qty_unit")) for r in d["bom"]]


@R
def test_csv_au_panel(js):
    """TC-CSV-001 แผง AU: มีคอลัมน์ DESCRIPTION = แผง · DIM.A ตัวเลข = ยาว · DIM.B = สูง (ข้อความ "Frame" ไม่ใช่) · PCS / M = อุปกรณ์ · แถวว่างข้าม"""
    d = js("readBomCsv", AU_PANEL, "FT01-01.csv")
    assert (d["kind"], d["code"], d["src"]) == ("panel", "FT01-01", "csv")
    assert rows(d) == [
        ("SM97-160-01", 1, 3525.5, None, None),
        ("SM101-020-01", 1, 1080, None, None),
        ("DA01-001-01", 1, 1078, 2054, None),
        ("GL03B-001", 1, 1124, 1355, None),
        ("A10040-FS1235A", 24, None, None, "pcs"),
        ("A10040-B08", 3.8, None, None, "m"),
    ]
    assert d["warn_read"] == []


@P
def test_csv_au_sub_two_blocks(js):
    """TC-CSV-002 ซับ AU: "ASSEMBLE ON PART" + ตารางเรียงข้างกัน 2 ชุด → อ่านทั้งสองชุด"""
    d = js("readBomCsv", AU_SUB, "SM97-104S.csv")
    assert (d["kind"], d["code"]) == ("sub", "SM97-104S")
    assert rows(d) == [("SM97-105W-01", 1, 1534, None, None), ("A10040-FS0813A", 10, None, None, "pcs"), ("SM168-111W-01", 1, 1534, None, None)]


@P
def test_csv_us_bill_of_materials(js):
    """TC-CSV-003 US: เบอร์จากหัว "SAAL14-001 BILL OF MATERIALS" · คอลัมน์ LENGTH / FINISH"""
    d = js("readBomCsv", US_SUB, "whatever.csv")
    assert (d["kind"], d["code"]) == ("sub", "SAAL14-001")
    assert [(r["code"], r["qty"], r["len"], r["fin"]) for r in d["bom"]] == [("AL14-001 A", 1, 177.8, "F5"), ("FA01-005 A", 2, 114.3, "F5")]


@B
def test_csv_code_from_file_name(js):
    """TC-CSV-004 ไม่มีหัวชื่อ → เบอร์จากชื่อไฟล์ (ตัดขีดท้าย / Rev) · ไม่มี DESCRIPTION / ไม่ใช่ SA = ซับ"""
    d = js("readBomCsv", AU_SUB.split("\n", 1)[1], "DA01-104S-.csv")
    assert (d["kind"], d["code"]) == ("sub", "DA01-104S")
    assert js("readBomCsv", AU_SUB.split("\n", 1)[1], "DA01-201S-01 Rev.B.csv")["code"] == "DA01-201S-01"


@N
def test_csv_without_table(js):
    """TC-CSV-005 CSV ที่ไม่ใช่ BOM (แผนผังวาง bracket) = unknown + บอกเหตุผล"""
    d = js("readBomCsv", '"UNDERSIDE STEEL BRACKET LAYOUT LEVEL 22", , , , \n"A", "B"\n', "BK-22.csv")
    assert d["kind"] == "unknown" and d["bom"] == [] and d["warn_read"]


@P
def test_csv_quotes_and_commas(js):
    """TC-CSV-006 ช่องที่มีจุลภาค / อัญประกาศซ้อน อยู่ในเครื่องหมายคำพูด"""
    assert js("csvRows", 'a,"b, c","say ""hi"""\r\n1,2,3') == [["a", "b, c", 'say "hi"'], ["1", "2", "3"]]


@R
def test_csv_sub_used_as_panel(js):
    """TC-CSV-007 CSV ที่อ่านเป็นซับ แต่เบอร์อยู่ในตาราง Address & Unit = แบบของแผง"""
    d = js("readBomCsv", AU_SUB.split("\n", 1)[1], "FT09-001.csv")
    out = js("markingAsPanel", [d], {"$set": ["FT09-001"]})
    assert out[0]["kind"] == "panel"
    assert js("markingAsPanel", [d], {"$set": ["FT09-002"]})[0]["kind"] == "sub"


@R
def test_csv_name_and_pick(js):
    """TC-CSV-008 ชื่อไฟล์ .csv จับคู่เบอร์ได้ · มีแบบ PDF ของเบอร์เดียวกัน = ใช้ PDF (CSV ไม่มีหัวกระดาษ) · มีแต่ CSV = ใช้ CSV"""
    assert js("dwgNameMatches", "SM97-104S.csv", "SM97-104S") is True
    pdf = {"path": "a/SM97-104S.pdf", "mtime": 1, "code": "SM97-104S", "rev": "", "tag": "", "sig": "p"}
    csv = {"path": "b/SM97-104S.csv", "mtime": 9, "code": "SM97-104S", "rev": "", "tag": "", "sig": "c"}
    r = js("pickDwg", "SM97-104S", [csv, pdf])
    assert r["best"]["path"] == "a/SM97-104S.pdf" and r["conflict"] is False and r["wrong"] == []
    assert js("pickDwg", "SM97-104S", [csv])["best"]["path"] == "b/SM97-104S.csv"


@P
def test_csv_bom_builds_parts(js):
    """TC-CSV-009 BOM จาก CSV → buildBom: แผงมีลูก · พาร์ทได้ความยาวจาก DIM.A · สกรูเป็นอุปกรณ์"""
    d = js("readBomCsv", AU_PANEL, "FT01-01.csv")
    b = js("buildBom", {"lib": None, "pdfs": [d], "ack": {}, "useLib": True})
    assert [i[1] for i in b["panels"]["FT01-01"]["items"]][:2] == ["SM97-160-01", "SM101-020-01"]
    assert b["parts"]["SM97-160-01"]["l"] == 3525.5
    assert b["parts"]["A10040-FS1235A"]["k"] == "hw"


@R
def test_reupload_panel_hw_not_a_decision(js):
    """TC-CSV-010 อัพแบบแผงที่มีในคลังแล้วซ้ำ: อุปกรณ์ / กระจก ที่คลังไม่ได้เก็บเป็นลูก = แค่แจ้ง (ไม่ต้องตัดสิน) · พาร์ทที่ไม่มีใน BOM เดิม = ยังต้องตัดสิน"""
    d = js("readBomCsv", AU_PANEL, "FT01-01.csv")
    lib = {"panels": {"FT01-01": {"items": [["part", "SM97-160-01", 1], ["part", "DA01-001-01", 1]]}}, "subs": {}, "parts": {}}
    out = js("checkPdf", d, {"lib": lib, "ack": {}})
    bad = sorted(i["msg"].split(":")[0] for i in out["issues"] if i["lvl"] == "bad")
    assert bad == ["SM101-020-01"]
    info = [i["msg"].split(":")[0] for i in out["issues"] if i["lvl"] == "info"]
    assert {"GL03B-001", "A10040-FS1235A", "A10040-B08"} <= set(info)

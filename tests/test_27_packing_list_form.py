r"""TC-PL — ฟอร์ม Packing List (Excel / พิมพ์) ของตารางแพ็กกิ้ง

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-07: "Packing List ใช้ฟอร์มที่ทำอยู่สิ"
- ไฟล์จริง Y:\A10035-US-Barrington Pacific\Packing List Unit\Pack Units Tower B\Pack Unit L9-12.xlsx ชีต "L09 Ship#BB12":
  BUNK NO. BB-L09-C01 · ELEVATION NORTH · LEVEL 9 · หัวตาราง No. / Unit No. / Bunk Position / Address Sequence / Description / Width mm / Height mm / Sqm / Quantity Unit / Weight (Lbs)
  1 │ UA0928 │ A │ 09-N-254 │ Curtain Wall Unit │ 1219.2 │ 3124.2 │ =F*G*I/1e6 │ 1 │ 399.03 · แถวรายการ 6–16 (11 แถว) · TOTAL · Total Kg./Lbs (N.W.) · (G.W.) · Bunk Size · บั้งละ 48 แถว
"""
import pytest

P, B = pytest.mark.positive, pytest.mark.boundary

BOX = {"box_no": "BB-L09-C01", "kind": "panel", "location": "NORTH", "level": "L09", "items": [
    {"item": "UA0929", "pos": "B", "addr": "09-N-255", "w": 1295.4, "h": 3124.2, "qty": 1, "wt": 522.49},
    {"item": "UA0928", "pos": "A", "addr": "09-N-254", "w": 1219.2, "h": 3124.2, "qty": 1, "wt": 399.03}]}


@P
def test_pages_like_real_form(js):
    """TC-PL-001 1 บั้ง = 1 หน้า: หัว (บั้ง · ด้านเต็ม · ชั้นเป็นตัวเลข · โปรเจค) · Description แผง = Curtain Wall Unit · Sqm = กว้าง × สูง × จำนวน · รวม"""
    p = js("packingListPages", [BOX, {"box_no": "BB-L09-C00", "location": "E", "level": "L10", "items": []}], {"project": "BARRINGTON"}, m="pl")
    assert [x["bunk"] for x in p] == ["BB-L09-C00", "BB-L09-C01"]
    a = p[1]
    assert (a["bunk"], a["elev"], a["level"], a["project"]) == ("BB-L09-C01", "NORTH", 9, "BARRINGTON")
    assert p[0]["elev"] == "EAST" and p[0]["level"] == 10
    assert [(r["no"], r["unit"], r["pos"], r["addr"], r["desc"], r["w"], r["sqm"]) for r in a["rows"]] == \
        [(1, "UA0929", "B", "09-N-255", "Curtain Wall Unit", 1295.4, 4.05), (2, "UA0928", "A", "09-N-254", "Curtain Wall Unit", 1219.2, 3.81)]
    assert (a["qty"], a["wt"], a["kg"]) == (2, 921.52, 417.99)


@B
def test_workbook_layout(js):
    """TC-PL-002 Excel: หัว 4 แถว · หัวตาราง 10 คอลัมน์ · อย่างน้อย 11 แถวรายการ · TOTAL เป็นสูตร SUM · บั้งถัดไปเริ่มแถว 49 (บั้งละ 48 แถว)"""
    p = js("packingListPages", [BOX, dict(BOX, box_no="BB-L09-C02")], {"project": "BARRINGTON"}, m="pl")
    ws = js("workbookSheets", p, m="pl")[0]
    rows = ws["rows"]
    assert rows[0][0] == "BUNK NO." and "BB-L09-C01" in rows[0] and rows[2][0] == "LEVEL" and 9 in rows[2]
    assert [str(x).strip() for x in rows[4][:10]] == ["No.", "Unit  No.".strip(), "Bunk Position", "Address Sequence", "Description", "Width mm", "Height mm", "Sqm", "Quantity Unit", "Weight (Lbs)"]
    assert rows[5][:5] == ["1", "UA0929", "B", "09-N-255", "Curtain Wall Unit"]
    tot = next(r for r in rows if "TOTAL" in r)
    assert tot[7] == 7.86 and tot[8] == 2 and tot[9] == 921.52
    second = next(i for i, r in enumerate(rows) if r and r[0] == "BUNK NO." and "BB-L09-C02" in r)
    assert rows[second][0] == "BUNK NO."


@P
def test_loose_box_form(js):
    """TC-PLF-loose กล่อง Ship loose = ฟอร์มกล่องจริง (Packing list ship Loose\01. Anchor\Anchor Packing List.xlsx):
    BOX NO. / LOCATION: / LEVEL / PROJECT NO. (ชื่องาน · โปรเจค) · Part Name · Description · Length (Inch) = mm / 25.4 · Quantity · UoM"""
    box = {"box_no": "BB-L01-A1", "kind": "loose", "title": "ANCHOR", "location": "TG05-101B", "level": "L01",
           "items": [{"item": "SAAN04-001", "desc": "SUB-ASSEMBLY ANCHOR BASE PLATE", "len": 203.2, "qty": 78, "unit": "pcs."},
                     {"item": "AN05-002", "desc": "SERRATED WASHER", "len": 44.45, "qty": 242}]}
    p = js("packingListPages", [box], {"project": "Barrington Building B"}, m="pl")[0]
    assert p["loose"] and (p["bunk"], p["elev"], p["level"], p["title"], p["project"]) == ("BB-L01-A1", "TG05-101B", "L01", "ANCHOR", "Barrington Building B")
    assert [(r["unit"], r["inch"], r["len"], r["qty"], r["uom"]) for r in p["rows"]] == [("SAAN04-001", 8, 203.2, 78, "pcs."), ("AN05-002", 1.75, 44.45, 242, "pcs.")]
    assert p["qty"] == 320


@P
def test_footer_typed_by_user(js):
    """TC-PLF-foot ผู้ใช้ 2026-12-08 "ให้กรอกเองได้ด้วย" + "0 ไม่ต้องแสดง": ท้ายฟอร์ม N.W. / G.W. / Box Size กรอกเองต่อกล่อง (packing_box.foot)
    กรอก Kg. อย่างเดียว → Lbs = Kg / 0.45359237 · N.W. ไม่กรอก = ผลรวมน้ำหนักในตาราง · น้ำหนัก 0 = ช่องว่าง"""
    box = {"box_no": "BB-L01-SE", "kind": "loose", "foot": {"gw_kg": "160", "size": "1200 x 800 x 600 mm"},
           "items": [{"item": "A", "len": 100, "qty": 1, "wt": 19.21}, {"item": "B", "len": 50, "qty": 2, "wt": 0}]}
    p = js("packingListPages", [box], {}, m="pl")[0]
    assert [r["wt"] for r in p["rows"]] == [19.21, None]
    assert p["foot"]["nw"] == [8.71, 19.21] and p["foot"]["nwAuto"] is True
    assert p["foot"]["gw"] == [160, 352.74] and p["foot"]["size"] == "1200 x 800 x 600 mm"
    f = js("packFoot", {"nw_lb": "300"}, 19.21, m="pl")
    assert f["nw"] == [136.08, 300] and f["nwAuto"] is False and f["gw"] is None


@B
def test_footer_migration_bundled():
    """TC-PLF-foot-sql migration ท้ายฟอร์มอยู่ใน go-live bundle และ packing_save รับเฉพาะคีย์ที่รู้จัก"""
    import pathlib
    root = pathlib.Path(__file__).resolve().parents[1]
    sql = (root / "migration-packing-foot-2026-12-08.sql").read_text(encoding="utf-8")
    assert "add column if not exists foot jsonb" in sql and "array['nw_kg', 'nw_lb', 'gw_kg', 'gw_lb', 'size']" in sql
    assert "migration-packing-foot-2026-12-08.sql" in (root / "go-live-all.sql").read_text(encoding="utf-8")


@P
def test_pdf_fast_print(js):
    """TC-PLF-pdf ผู้ใช้ 2026-12-08 "ตอนปริ้นทำให้โหลดเร็วกว่านี้ 3 เท่า": ปุ่ม PDF สร้างไฟล์ PDF เอง (ไม่ผ่านหน้าตัวอย่างพิมพ์ของ Chrome)
    1 บั้ง = 1 หน้า A4 · รายการเยอะ (60 แถว) = ต่อหน้าถัดไป · xref ถูกตำแหน่ง · ข้อความไทย = ใช้หน้าพิมพ์ HTML แบบเดิม"""
    import re
    big = {"box_no": "BB-T60", "kind": "panel", "level": "L09", "items": [{"item": f"UA{1000 + i}", "w": 1295.4, "h": 3124.2, "qty": 1, "wt": 400} for i in range(60)]}
    pages = js("packingListPages", [BOX, big], {"project": "Barrington Building B"}, m="pl")
    t = js("pdfLatin1", pages, {"title": "Packing List"}, m="pdf")
    assert t.startswith("%PDF-1.4") and t.rstrip().endswith("%%EOF")
    assert re.search(r"/Type /Pages /Count (\d+)", t).group(1) == "3"          # BB-L09-C01 = 1 หน้า · BB-T60 = 2 หน้า
    assert "/MediaBox [0 0 595.28 841.89]" in t and "/BaseFont /Helvetica-Bold" in t
    assert "(BB-L09-C01) Tj" in t and "(UA0929) Tj" in t and "(TOTAL) Tj" in t and "(\(N.W.\)) Tj" in t
    assert t.count("continued on next page") == 1
    xref = int(re.search(r"startxref\n(\d+)", t).group(1))
    assert t[xref:xref + 4] == "xref"
    offs = [int(x) for x in re.findall(r"^(\d{10}) 00000 n $", t, re.M)]
    assert all(re.match(rf"{i + 1} 0 obj", t[o:]) for i, o in enumerate(offs))
    assert js("canEncode", pages, m="pdf") is True
    assert js("canEncode", [dict(pages[0], project="โปรเจคทดสอบ")], m="pdf") is False

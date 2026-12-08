"""★ 2026-12-07 โน้ตในแบบ (ทำสี / ของสำรอง) ที่พูดถึงเบอร์ใน BOM — ตัวอ่านแบบเก็บไว้ใน out.notes
ที่มา: แบบ MTG01-5001 (A10042) "+12 X 202SD (PAINT HEADS COLOUR F1B)" · "QUANTITY 8 REQUEST 4 SPARES TOTAL OF 12 X MAL132-5001 A"
→ ตารางเทียบ Modify เติมช่องหมายเหตุของแถวนั้นให้
"""

LOOSE = {"bom": [], "site": [{"code": "MAL132-5001 A", "qty": 12}, {"code": "MAL132-5001", "qty": 2}],
         "hw": [{"code": "202SD", "qty": 12}, {"code": "250SD", "qty": 12}]}
NOTES = ["QUANTITY 8 REQUEST 4 SPARES TOTAL OF 12 X MAL132-5001 A", "+12 X 202SD (PAINT HEADS COLOUR F1B)"]


def test_TC_PDFN_001_notes_tied_to_codes(js):
    """โน้ตผูกกับเบอร์ที่พูดถึง · เบอร์ยาว (MAL132-5001 A) ไม่ไปตรงเบอร์สั้น (MAL132-5001) · เบอร์ที่ไม่พูดถึง = ไม่มีโน้ต"""
    out = js("attachNotes", dict(LOOSE), NOTES)
    n = out["notes"]
    assert n["202SD"] == "+12 X 202SD (PAINT HEADS COLOUR F1B)"
    assert n["MAL132-5001 A"].startswith("QUANTITY 8 REQUEST 4 SPARES")
    assert "MAL132-5001" not in n and "250SD" not in n


def test_TC_PDFN_002_no_partial_code_match(js):
    """202SD ไม่ไปตรงกับ 1202SD / 202SD-1 · ไม่มีโน้ต = ไม่มีช่อง notes"""
    out = js("attachNotes", {"bom": [{"code": "202SD"}]}, ["PAINT 1202SD AND 202SD-1 COLOUR F1B"])
    assert "notes" not in out or not out["notes"]
    out = js("attachNotes", {"bom": [{"code": "202SD"}]}, [])
    assert "notes" not in out or not out["notes"]


def test_TC_PDFN_003_merge_pages_keeps_notes(js):
    """แบบหลายหน้า (ตารางต่อจากหน้าก่อน) → โน้ตของทุกหน้ารวมกัน"""
    p1 = {"file": "a.pdf", "kind": "sub", "code": "SA1", "title": {}, "bom": [{"code": "X1", "qty": 1}], "page": 1, "notes": {"X1": "PAINT X1 F1B"}}
    p2 = {"file": "a.pdf", "kind": "unknown", "code": "", "title": {}, "bom": [{"code": "X2", "qty": 2}], "page": 2, "_nameCode": True, "notes": {"X2": "2 SPARES X2"}}
    out = js("mergePdfPages", [p1, p2], 2)
    assert out[0]["notes"] == {"X1": "PAINT X1 F1B", "X2": "2 SPARES X2"}


def _it(s, x0, x1, base, size=20.0):
    return {"s": s, "x0": x0, "x1": x1, "base": base, "size": size}


def test_TC_PDFN_004_wrapped_note_joined(js):
    """แบบพาร์ท MAL132-5001 (A10042 15.VMU/00 Parts): โน้ตขึ้น 3 บรรทัด (ตรงกลาง x ไม่เท่ากัน ห่างกัน ~25) → รวมเป็นก้อนเดียว
    ข้อความอื่นที่อยู่ไกล / ขนาดตัวอักษรต่าง ไม่ถูกรวม"""
    items = [_it("QUANTITY 8 REQUEST 4 SPARES TOTAL OF", 731, 1120, 540), _it("12 X MAL132-5001 A +12 X 202SD (PAINT", 767, 1150, 564),
             _it("HEADS COLOUR F1B)", 840, 1020, 589), _it("PART NO.", 1113, 1150, 752, 7.9), _it("[279.4]", 1300, 1360, 560),
             _it("PAINT AFTER FABRICATION (PAF)", 241, 420, 111, 10.9)]
    b = js("noteBlocks", items)
    assert "QUANTITY 8 REQUEST 4 SPARES TOTAL OF 12 X MAL132-5001 A +12 X 202SD (PAINT HEADS COLOUR F1B)" in b
    assert "PAINT AFTER FABRICATION (PAF)" in b and not any("[279.4]" in x or "PART NO." in x for x in b)


def test_TC_PDFN_005_own_code_of_part_drawing(js):
    """แบบพาร์ท (ไม่มี BOM): โน้ตที่พูดถึงเบอร์ของแบบเอง → ผูกกับเบอร์แบบ · เบอร์อื่น (202SD) ที่ไม่อยู่ในแบบ = ไม่ผูก"""
    out = js("attachNotes", {"bom": [], "code": "MAL132-5001 A", "title": {"PART NO.": "MAL132-5001 A"}},
             ["QUANTITY 8 REQUEST 4 SPARES TOTAL OF 12 X MAL132-5001 A +12 X 202SD (PAINT HEADS COLOUR F1B)"])
    assert list(out["notes"]) == ["MAL132-5001 A"]


def test_TC_PDFN_006_bom_row_note_paint(js):
    """แบบซับ MSAAT550-5004: ช่อง NOTE ของแถว 250SD = "PAINT HEAD F1B" → โน้ตของ 250SD · "S.S." (ไม่ใช่เรื่องสี/สำรอง) ไม่เอา
    ข้อความในช่อง NOTE ของตาราง ไม่ไปซ้ำเป็นโน้ตทั่วไป"""
    d = {"bom": [{"code": "250SD", "note": "PAINT HEAD F1B"}, {"code": "A26", "note": "S.S."}], "code": "MSAAT550-5004"}
    out = js("attachNotes", d, ["PAINT HEAD F1B S.S."])
    assert out["notes"] == {"250SD": "PAINT HEAD F1B"}
    assert not out.get("noteGen")


def test_TC_PDFN_007_general_notes(js):
    """โน้ตที่ไม่พูดถึงเบอร์ → noteGen · ไม่เอาประวัติแก้แบบ / ค่า FINISH / ตารางตัวเลข"""
    d = {"bom": [], "code": "X1", "title": {"FINISH": "PAINT F1B"}}
    out = js("attachNotes", d, ["NOTE : PAINT ALL AROUND", "Revised finish colour.", "PAINT F1B", "Paint 4.733 4.654 4.541 5.221 0.918"])
    assert out["noteGen"] == ["NOTE : PAINT ALL AROUND"]
    assert "notes" not in out or not out["notes"]


def test_TC_PDFN_008_note_lines(js):
    """ข้อความ "โน้ตในแบบ X: …" (หน้า Modify / หน้าปล่อยงาน): 1 บรรทัดต่อแบบ · เบอร์ที่ใช้โน้ตเดียวกันรวมกัน · ข้ามเบอร์ที่แสดงที่อื่นแล้ว"""
    n = "QUANTITY 8 REQUEST 4 SPARES TOTAL OF 12 X MAL132-5001 A +12 X 202SD (PAINT HEADS COLOUR F1B)"
    docs = [{"code": "MTG01-5001", "notes": {"MAL132-5001 A": n, "202SD": n}},
            {"code": "MSAAT550-5004", "notes": {"250SD": "PAINT HEAD F1B"}, "noteGen": ["NOTE : PAINT ALL AROUND"]},
            {"code": "X9"}]
    assert js("drawingNoteLines", docs) == [f"โน้ตในแบบ MTG01-5001: MAL132-5001 A, 202SD: {n}",
                                           "โน้ตในแบบ MSAAT550-5004: 250SD: PAINT HEAD F1B · NOTE : PAINT ALL AROUND"]
    assert js("drawingNoteLines", docs[:1], {"$set": ["MAL132-5001 A", "202SD"]}) == []


def test_TC_PDFN_plot_stamp(js):
    """★ 2026-12-08 ตราพิมพ์ของ CAD ในแบบ → แยกชุดแบบที่ชื่อไฟล์เหมือนกันได้ (MTG01-5001 ชุด 11.11 กับ 11.23)"""
    assert js("plotStampOf", ["GENERAL NOTES", "naluban.h - 11/24/2026 10:15 AM"]) == "naluban.h - 11/24/2026 10:15 AM"
    assert js("plotStampOf", ["x  naluban.h  -  11/11/2026  2:43 pm"]) == "naluban.h - 11/11/2026 2:43 PM"
    assert js("plotStampOf", ["16'-2\" - 4927.6", "REV. A 11/11/2026"]) == ""


def test_TC_PDFN_modify_keeps_files():
    """Modify บันทึกไฟล์ที่ใช้ (ชื่อ · วันที่ไฟล์ · เบอร์ · Rev · ตราพิมพ์) ไปกับ M และโชว์ในประวัติ"""
    from pathlib import Path
    src = (Path(__file__).resolve().parents[1] / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")
    assert "files: srcFiles" in src and 'data-testid="rl-mod-files"' in src

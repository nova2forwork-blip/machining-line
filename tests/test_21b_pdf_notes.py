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

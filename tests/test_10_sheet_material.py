"""TC-SHEET — วัตถุดิบงานพับ (แผ่น): ขนาดแผ่นจากรหัส INV / หน้า บันทึก Material · จัดแผ่นคลี่ลงแผ่น · รวมตาม INV · ช่อง กว้าง/แผ่น ในฐานข้อมูล

ที่มาของผลที่คาด
- ผู้ใช้ 30/11/2026: "part ที่มีค่าความกว้าง ความสูง แล้วค่า DEVELOP SIZE ได้เก็บค่าไหม" → "แสดง + คำนวณแผ่น"
  เลือก: จัดชิ้นลงแผ่นจริง (หมุนได้ · เว้นรอยตัด) · ขนาดแผ่นอ่านจากรหัส INV + แก้ได้ที่หน้า บันทึก Material · แสดงที่ Total Mat.
- รหัส INV แผ่น: 6 หลักท้าย = กว้าง/ยาว ÷ 10 (DA122350 = 1220 × 3500) — ตรงกับแผ่นคลี่ในแบบจริง 1,235 จาก 1,249 ชิ้น
- รอยตัด KERF = 5 มม. (ค่าเดียวกับงานตัดเส้น) · ขอบแผ่นไม่ต้องเว้น
"""
import pytest

from conftest import has_fn, one

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


# ───────────────────────── ขนาดแผ่น ─────────────────────────
@P
@pytest.mark.parametrize("tid,inv,exp", [
    ("TC-SHEET-001", "DA122350", {"w": 1220, "l": 3500, "src": "code"}),
    ("TC-SHEET-002", "KA122480", {"w": 1220, "l": 4800, "src": "code"}),
    ("TC-SHEET-003", "A10041-DA122366", {"w": 1220, "l": 3660, "src": "code"}),
    ("TC-SHEET-004", " da200480 ", {"w": 2000, "l": 4800, "src": "code"}),
])
def test_sheet_size_from_code(js, tid, inv, exp):
    assert js("sheetSizeOf", inv) == exp, tid


@N
@pytest.mark.parametrize("tid,inv", [("TC-SHEET-005", "A10036-KD15240"), ("TC-SHEET-006", ""), ("TC-SHEET-007", None), ("TC-SHEET-008", "23HZ02600C")])
def test_sheet_size_unknown(js, tid, inv):
    assert js("sheetSizeOf", inv) is None, tid


@P
def test_sheet_size_material_page_wins(js):
    """TC-SHEET-009 ช่อง กว้าง/แผ่น ที่หน้า บันทึก Material มาก่อนรหัส · ไม่มีความยาว = ใช้ยาวจากรหัส"""
    got = js.steps([
        {"fn": "setMatSheets", "args": ["P1", {"$map": [["DA122350", {"w": 1500, "l": 3000}], ["KA122480", {"w": 1250, "l": None}]]}]},
        {"fn": "sheetSizeOf", "args": ["da122350", "P1"]},
        {"fn": "sheetSizeOf", "args": ["KA122480", "P1"]},
        {"fn": "sheetSizeOf", "args": ["DA122350", "P2"]},
    ])
    assert got[1] == {"w": 1500, "l": 3000, "src": "material"}
    assert got[2] == {"w": 1250, "l": 4800, "src": "material"}
    assert got[3] == {"w": 1220, "l": 3500, "src": "code"}


# ───────────────────────── จัดแผ่นคลี่ลงแผ่น ─────────────────────────
@P
@pytest.mark.parametrize("tid,pieces,sheets", [
    ("TC-SHEET-010", [{"w": 600, "h": 1700, "qty": 4}], 1),        # 600+5+600 ≤ 1220 · 1700+5+1700 ≤ 3500
    ("TC-SHEET-011", [{"w": 600, "h": 1700, "qty": 5}], 2),
    ("TC-SHEET-012", [{"w": 3500, "h": 1220, "qty": 1}], 1),       # หมุนแล้วพอดีแผ่น
    ("TC-SHEET-013", [{"w": 1555.75, "h": 927.1, "qty": 2}], 1),   # AP2-025 A: ยาว 1555.75 > กว้างแผ่น → วางตามยาว 2 ชิ้น/แผ่น (1555.75 + 5 + 1555.75 ≤ 3500)
    ("TC-SHEET-014", [{"w": 1555.75, "h": 927.1, "qty": 3}], 2),
])
def test_pack_sheets(js, tid, pieces, sheets):
    r = js("packSheets", pieces, 1220, 3500)
    assert r["sheets"] == sheets and r["over"] == 0, (tid, r)


@B
def test_pack_sheets_kerf_between_pieces(js):
    """TC-SHEET-015 สองชิ้นกว้าง 610 วางคู่ไม่ได้ (610 + 5 + 610 > 1220) → 2 แผ่น · ขั้นต่ำตามพื้นที่ = 1"""
    r = js("packSheets", [{"w": 610, "h": 3500, "qty": 2}], 1220, 3500)
    assert r["sheets"] == 2 and r["minByArea"] == 1


@N
def test_pack_sheets_piece_bigger_than_sheet(js):
    """TC-SHEET-016 แผ่นคลี่ใหญ่กว่าแผ่น (AP2-024 A 1555.75 × 1401.77 บน 1220 × 3500) = ไม่นับ + บอกเบอร์"""
    r = js("packSheets", [{"w": 1555.75, "h": 1401.77, "qty": 2, "code": "AP2-024 A"}, {"w": 500, "h": 500, "qty": 1, "code": "X"}], 1220, 3500)
    assert r["over"] == 2 and r["overCodes"] == ["AP2-024 A"] and r["sheets"] == 1


@B
@pytest.mark.parametrize("tid,pieces", [("TC-SHEET-017", []), ("TC-SHEET-018", [{"w": 0, "h": 100, "qty": 3}]), ("TC-SHEET-019", [{"w": 100, "h": 100, "qty": 0}])])
def test_pack_sheets_nothing(js, tid, pieces):
    r = js("packSheets", pieces, 1220, 3500)
    assert r["sheets"] == 0 and r["pcs"] == 0, tid


@R
def test_pack_sheets_never_below_area_minimum(js):
    """TC-SHEET-020 ผลจัดแผ่นต้องไม่น้อยกว่าขั้นต่ำตามพื้นที่ · ทุกชิ้นถูกวาง"""
    pieces = [{"w": 80 + (i * 37) % 1100, "h": 200 + (i * 91) % 2800, "qty": 1 + i % 7} for i in range(120)]
    r = js("packSheets", pieces, 1220, 3500)
    assert r["pcs"] == sum(p["qty"] for p in pieces)
    assert r["sheets"] >= r["minByArea"] > 0
    assert 0 < r["util"] <= 1


# ───────────────────────── รวมตาม INV ─────────────────────────
@P
def test_sheet_materials_group_by_inv(js):
    """TC-SHEET-021 รวมพาร์ทที่มี DEVELOP SIZE ตาม INV · ไม่มี DEVELOP / ยกเลิก / จำนวน 0 = ไม่นับ"""
    parts = [
        {"code": "AP2-025 A", "qty": 4, "inv": "DA122350", "bw": 1555.75, "bh": 927.1, "d": "AIRSEAL PANEL"},
        {"code": "AP2-043 A", "qty": 2, "inv": "da122350", "bw": 1130.3, "bh": 927.1, "d": "AIRSEAL PANEL"},
        {"code": "SF2-507 A", "qty": 1, "inv": "KA122460", "bw": 1257.3, "bh": 1914.52},
        {"code": "HZ02-021 A", "qty": 9, "inv": "23HZ02600C", "l": 1663.7},
        {"code": "AP2-999 A", "qty": 5, "inv": "DA122350", "bw": 500, "bh": 500, "cancelled": "M-001"},
        {"code": "AP2-998 A", "qty": 0, "inv": "DA122350", "bw": 500, "bh": 500},
    ]
    out = js("sheetMaterials", parts)
    assert [m["inv"] for m in out] == ["DA122350", "KA122460"]
    da = out[0]
    assert da["w"] == 1220 and da["l"] == 3500 and da["pcs"] == 6 and [p["code"] for p in da["parts"]] == ["AP2-025 A", "AP2-043 A"]
    assert da["sheets"] >= da["minByArea"] >= 1 and da["over"] == 0
    assert abs(da["area"] - round((1555.75 * 927.1 * 4 + 1130.3 * 927.1 * 2) / 1e6, 2)) < 0.011
    ka = out[1]
    assert ka["over"] == 1 and ka["overCodes"] == ["SF2-507 A"] and ka["sheets"] == 0   # 1257.3 กว้างกว่าแผ่น 1220 ทั้งสองด้าน


@N
def test_sheet_materials_unknown_size(js):
    """TC-SHEET-022 INV ไม่บอกขนาด / ไม่มี INV = ยังขึ้นในรายการ แต่ไม่คำนวณแผ่น"""
    out = js("sheetMaterials", [{"code": "X1", "qty": 2, "inv": "A10036-KD15240", "bw": 300, "bh": 400}, {"code": "X2", "qty": 1, "inv": "", "bw": 300, "bh": 400}])
    assert [m["inv"] for m in out] == ["A10036-KD15240", ""]
    assert all(m["w"] is None and m["sheets"] is None for m in out)


@R
def test_plan_release_keeps_develop_size(js):
    """TC-SHEET-023 planRelease ส่ง DEVELOP SIZE (bw / bh) ของพาร์ทต่อให้ Total"""
    bom = {"panels": {"UA1": {"items": [["part", "AP2-025 A", 2]]}}, "subs": {}, "parts": {"AP2-025 A": {"d": "P", "l": 1555.75, "h": 866.77, "bw": 1555.75, "bh": 927.1, "binv": "DA122350", "k": "part"}}}
    got = js.steps([
        {"fn": "makeCatOf", "args": [bom, {}]},
        {"fn": "planRelease", "args": [[{"unit": "UA1", "addr": "A1"}, {"unit": "UA1", "addr": "A2"}], bom, {"$ref": 0}]},
    ])
    rows = [r for k in ("parts", "other") for r in got[1][k] if r["code"] == "AP2-025 A"]
    assert rows and rows[0]["bw"] == 1555.75 and rows[0]["bh"] == 927.1 and rows[0]["inv"] == "DA122350" and rows[0]["qty"] == 4


# ───────────────────────── ฐานข้อมูล: ช่อง กว้าง/แผ่น ─────────────────────────
def _need(db):
    if not one(db, "select exists (select 1 from information_schema.columns where table_schema='public' and table_name='materials' and column_name='width_mm') as ok"):
        pytest.skip("ยังไม่ได้รัน migration-sheet-width-2026-11-30.sql")


SAVE = "select public.material_save(%s::text, %s::uuid, %s::uuid, %s::text, null, %s::text, null, null, null, %s::text) as r"


@pytest.mark.db
def test_material_save_width(db, actors, project):
    """TC-SHEET-024 บันทึก / แก้ กว้าง/แผ่น · แก้ช่องอื่นโดยไม่ส่ง width = ค่าเดิมอยู่ · '' = ล้าง · materials_list คืน width_mm"""
    _need(db)
    tok = actors.tok["office"]
    r = one(db, SAVE, (tok, None, project, "PYT-DA122350", "3500", "1220"))
    assert r["ok"] and float(r["row"]["width_mm"]) == 1220, r
    mid = r["row"]["id"]
    r2 = one(db, SAVE, (tok, mid, None, "PYT-DA122350", "3000", None))
    assert r2["ok"] and float(r2["row"]["width_mm"]) == 1220 and float(r2["row"]["length_mm"]) == 3000
    lst = one(db, "select public.materials_list(%s::uuid) as r", (project,))
    row = [x for x in lst["project"] if x["inv_code"] == "PYT-DA122350"][0]
    assert float(row["width_mm"]) == 1220
    r3 = one(db, SAVE, (tok, mid, None, "PYT-DA122350", "3000", ""))
    assert r3["ok"] and r3["row"]["width_mm"] is None


@pytest.mark.db
@pytest.mark.parametrize("tid,wid", [("TC-SHEET-025", "-5"), ("TC-SHEET-026", "abc")])
def test_material_save_width_bad(db, actors, project, tid, wid):
    _need(db)
    r = one(db, SAVE, (actors.tok["office"], None, project, "PYT-BAD-" + tid, "3500", wid))
    assert not r["ok"] and r["reason"] == "bad_number", (tid, r)


@pytest.mark.db
def test_material_upsert_many_width(db, actors, project):
    """TC-SHEET-027 วางจาก Excel: width ลงช่อง · อัปเดตทับ (update) ช่องว่าง = ไม่ลบค่าเดิม"""
    _need(db)
    import json
    tok = actors.tok["office"]
    up = "select public.materials_upsert_many(%s::text, %s::uuid, %s::jsonb, %s::text) as r"
    r = one(db, up, (tok, project, json.dumps([{"inv": "PYT-KA122480", "len": "4800", "width": "1220"}]), "skip"))
    assert r["ok"] and r["added"] == 1
    r = one(db, up, (tok, project, json.dumps([{"inv": "PYT-KA122480", "len": "4000"}]), "update"))
    assert r["ok"] and r["updated"] == 1
    row = one(db, "select jsonb_build_object('w', width_mm, 'l', length_mm) from public.materials where project_id = %s and inv_code = 'PYT-KA122480'", (project,))
    assert float(row["w"]) == 1220 and float(row["l"]) == 4000
    assert has_fn(db, "material_save")


# ───────────────────────── แยกวัตถุดิบแผ่น / เส้น (หน้า BOM) ─────────────────────────
@R
@pytest.mark.parametrize("tid,inv,bw,exp", [
    ("TC-SHEET-028", "DA122350", None, {"w": 1220, "l": 3500, "src": "code"}),          # รหัสแผ่น — เดิมหน้า BOM อ่านเป็นเส้น 2,350
    ("TC-SHEET-029", "A10041-DA122366", None, {"w": 1220, "l": 3660, "src": "code"}),
    ("TC-SHEET-030", "", 927.1, {"w": None, "l": None, "src": None}),                   # มี DEVELOP SIZE แต่ไม่มี INV = ยังเป็นงานแผ่น
    ("TC-SHEET-031", "A10036-KD15240", 300, {"w": None, "l": None, "src": None}),
])
def test_sheet_stock_of_sheet(js, tid, inv, bw, exp):
    assert js("sheetStockOf", inv, bw) == exp, tid


@N
@pytest.mark.parametrize("tid,inv", [("TC-SHEET-032", "23HZ02600C"), ("TC-SHEET-033", "A10011-E02600D"), ("TC-SHEET-034", "ST01600C"), ("TC-SHEET-035", "23BL01327B+C")])
def test_sheet_stock_of_bar(js, tid, inv):
    """รหัสเส้น (ลงท้ายตัวอักษร) ไม่มี DEVELOP SIZE = ยังคิดเป็นเส้นตามเดิม"""
    assert js("sheetStockOf", inv, None) is None, tid

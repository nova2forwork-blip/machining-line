"""TC-TO — บันทึก Material จากไฟล์ take-off วัตถุดิบ (…-TW-INV-Mxx.xls)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01: "บันทึก Material น้ำหนัก ความยาว พื้นที่พ่นสี ได้ที่ take off ของโปรเจค"
- ไฟล์จริงทุกโปรเจค (5.Material Take Off › Alum Extrusion): หัว Inventory Code │ Descriptions │ Weight (Kg/m) │ Painting Perimeter (mm) │ Order Length (mm)
  · ใบรับของ (stock card): INVENTORY CODE │ Description │ Length │ Unit Weight (Kg/M) │ Painting Perimeter (mm)
- Painting Perimeter ในไฟล์จริง 941 / 942 แถวเขียนเป็นเมตร (0.106) แม้หัวเขียน (mm) → เก็บเป็น ตร.ม./ม. · ค่าที่ ≥ 5 = มม. → ÷ 1000
- น้ำหนัก "SH" (ยังไม่มี) = ว่าง · ไม่ใช้จำนวนสั่ง (จำนวนเส้นในหน้า Material = ของในสต็อก)
- เทียบ A10035 จริง: Weight/M ตรงกับที่ฝ่ายวางแผนกรอกเอง 105 / 113 (ที่เหลือส่วนใหญ่ปัดทศนิยม)
- ผู้ใช้ 2026-12-01: "น้ำหนัก แผ่น ชีสมาไหม" → ไฟล์วัสดุแผ่น (Alum Panel / Galvanized … -INV-Dxx / Kxx) ทุกโปรเจคฟอร์มเดียวกัน:
  หัว 2 แถว TYPE │ SIZE / Width (mm) │ Length (mm) │ TOTAL │ AREA (M2) │ WEIGHT(KG) · กก./ตร.ม. = WEIGHT ÷ AREA (A10035 DA = 8.121 · KA 0.9 มม. = 7.0731)
  ชิ้นงานพับ น้ำหนัก/ชิ้น = แผ่นคลี่ (DEVELOP SIZE) กว้าง × ยาว ÷ 1,000,000 × กก./ตร.ม. (SIM-A10035 AP2-001 A: 882.65 × 927.1 × 8.121 = 6.6455)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


def to(js, fn, *args):
    return js(fn, *args, m="to")


SHEET = [
    ["", "", "Project", "A10037_US SAMPLE", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "A10037", "-TW-INV-M1"],
    [],
    ["", "Items", "Inventory Code", "I.D. Number", "Rev.", "Supplier Dies No_", "Finish (Color)", "Descriptions", "Alloy+Temper", "Weight (Kg/m)", "Painting Perimeter (mm)", "Anodize Area (m²/m)", "Order Length (mm)", "QTY.", "Spare", "Total Order"],
    ["", 1, "VE21620A", "VE21", "", "VE21", "A", "FEMALE VERTICAL MULLION", "6063-T6", 2.345, 0.312, "", 6200, 8, 1.4, 9.4],
    ["", 2, "BL21620A", "BL21", "", "BL21", "A", "VERTICAL BLADE", "6063-T6", "SH", "", "", 6200, 13, 1.65, 14.65],      # น้ำหนักยังไม่มี (SH)
    ["", 3, "S05300600C", "S05300", "", "S05300", "C", "EQUAL ANGLE 25X25X3MMT.", "6063-T5", 0.382, 106, "", 6000, 15, 1.75, 16.75],   # เขียนเป็น มม.
    ["", "G R A N D T O T A L", "", "", "", "", "", "", "", "", "", "", "", 94, "", 118.7],
]


@P
def test_read_takeoff_sheet(js):
    """TC-TO-001 ฟอร์ม INV-M: INV · Description · Weight/M · ความยาว · พื้นที่พ่นสี (เมตร = ตร.ม./ม. · มม. ÷ 1000) · SH = ว่าง · แถวรวมข้าม"""
    out = to(js, "readInvTakeOff", [{"name": "EXTRUSION", "rows": SHEET}], "A10037-TW-INV-M01.xlsx")
    got = {i["inv"]: (i["desc"], i["wpm"], i["len"], i["paint"]) for i in out["items"]}
    assert got == {
        "VE21620A": ("FEMALE VERTICAL MULLION", 2.345, 6200, 0.312),
        "BL21620A": ("VERTICAL BLADE", None, 6200, None),
        "S05300600C": ("EQUAL ANGLE 25X25X3MMT.", 0.382, 6000, 0.106),
    }


@P
def test_read_stock_card_form(js):
    """TC-TO-002 ฟอร์มใบรับของ: INVENTORY CODE │ Description │ Length │ Unit Weight (Kg/M) │ Painting Perimeter (mm)"""
    rows = [["ITEM", "INVENTORY CODE", "REV.", "Supplier Dies No", "Description", "Finish", "Alloy", "Length", "Unit Weight (Kg/M)", "Painting Perimeter (mm)", "Total Paint Area m2"],
            [1, "27AL01450F6", "", "S1", "ALUM ANGLE", "F6", "6063", 4500, 1.105, 0.2, 9]]
    out = to(js, "readInvTakeOff", [{"name": "Stock", "rows": rows}], "card.xlsx")
    assert [(i["inv"], i["desc"], i["wpm"], i["len"], i["paint"]) for i in out["items"]] == [("27AL01450F6", "ALUM ANGLE", 1.105, 4500, 0.2)]


@R
def test_xls_thai_dropped(js):
    """TC-TO-003 ไฟล์ .xls เก่า: อักษรไทยถอดไม่ได้ (เพี้ยน) → ตัดออกจาก Description"""
    rows = [SHEET[2], ["", 1, "23AN01600C", "", "", "", "C", "ANCHOR โณฆธ", "6061-T6", 3.543, "", "", 6000]]
    out = to(js, "readInvTakeOff", [{"name": "EXTRUSION", "rows": rows}], "A10035-TW-INV-M37 Rev-B.xls")
    assert out["items"][0]["desc"] == "ANCHOR"


@R
def test_merge_newest_file_first_and_warn(js):
    """TC-TO-004 หลายไฟล์: ไฟล์ใหม่ (มาก่อน) ชนะ · ช่องว่างเติมจากไฟล์เก่า · ค่าไม่ตรงกัน = เตือนในไฟล์เดียวกัน"""
    a = {"items": [{"inv": "X100600A", "desc": "", "wpm": 1.2, "len": None, "paint": None, "src": "new.xls"}], "warn": []}
    b = {"items": [{"inv": "X100600A", "desc": "BAR", "wpm": 1.5, "len": 6000, "paint": 0.1, "src": "old.xls"}], "warn": ["w"]}
    out = to(js, "mergeInvTakeOff", [a, b])
    assert out["items"] == [{"inv": "X100600A", "desc": "BAR", "wpm": 1.2, "len": 6000, "paint": 0.1, "src": "new.xls"}]
    assert out["warn"] == ["w"]


@P
def test_compare_with_current(js):
    """TC-TO-005 เทียบกับ Material เดิม: ใหม่ · เติมช่องว่าง · ต่างจากเดิม (ต่างไม่ถึง 0.5% = เหมือน) · เหมือนเดิม"""
    items = [
        {"inv": "A1", "desc": "N", "wpm": 1.0, "len": 6000, "paint": 0.1, "src": "f"},
        {"inv": "B2", "desc": "D", "wpm": 2.0, "len": 6000, "paint": 0.2, "src": "f"},
        {"inv": "C3", "desc": "", "wpm": 4.203, "len": 6000, "paint": None, "src": "f"},
        {"inv": "D4", "desc": "", "wpm": 1.922, "len": 6000, "paint": None, "src": "f"},
    ]
    cur = [
        {"inv_code": "b2", "weight_per_m": None, "length_mm": 6000, "paint_m2m": None, "description": "OLD"},
        {"inv_code": "C3", "weight_per_m": 4.573, "length_mm": 6000, "paint_m2m": None, "description": ""},
        {"inv_code": "D4", "weight_per_m": 1.92, "length_mm": 6000, "paint_m2m": None, "description": "X"},
    ]
    out = {r["inv"]: (r["status"], r["set"]) for r in to(js, "compareTakeOff", items, cur)}
    assert out["A1"] == ("new", {"wpm": 1.0, "len": 6000, "paint": 0.1, "wid": None, "wpm2": None, "desc": "N"})
    assert out["B2"] == ("fill", {"wpm": 2.0, "paint": 0.2})          # Description เดิมมีแล้ว ไม่ทับ
    assert out["C3"] == ("change", {"wpm": 4.203})
    assert out["D4"] == ("same", {})                                   # 1.92 กับ 1.922 = ปัดทศนิยม


@N
def test_sheet_without_inv_table(js):
    """TC-TO-006 ชีตที่ไม่มีหัว Inventory Code + Weight / Painting = ไม่อ่าน"""
    out = to(js, "readInvTakeOff", [{"name": "Part List", "rows": [["PART NUMBER", "DESCRIPTION", "DIM.'A'"], ["A10040-B05", "GASKET", "M"]]}], "x.xlsx")
    assert out["items"] == []


# ───────────────────────── น้ำหนักเพิ่มทีหลัง (apply_material_weights) ─────────────────────────
# ผู้ใช้ 2026-12-01: "น้ำหนักเพิ่มที่หลัง release ได้ไหม" — ปล่อยตอน INV ยังไม่มี Weight/M = น้ำหนัก 0 ทั้งแถว Release · QR · Part
# รายงาน (report_summary_t) อ่านน้ำหนักจาก QR / Part → ต้องเติมให้ครบ ไม่ใช่แค่แถว Release
from conftest import has_fn, one, q   # noqa: E402

dbm = pytest.mark.db


@pytest.fixture()
def need_aw(db):
    if not has_fn(db, "apply_material_weights"):
        pytest.skip("ยังไม่ได้รัน migration-material-paint-2026-12-01.sql")


def _part(db, pid, no, inv, length, qty, w=0):
    pm = one(db, "insert into part_master(project_id, part_no, part_name, kind, material, unit_weight) values(%s,%s,'p','part',%s,%s) returning id", (pid, no, inv, w))
    rel = one(db, "insert into releases(part_master_id, qty, release_order, length_mm, unit_weight) values(%s,%s,'P-100',%s,%s) returning id", (pm, qty, length, w))
    for i in range(qty):
        db.execute("insert into part_units(release_id, part_master_id, unit_no, qr_code, weight) values(%s,%s,%s,%s,%s)", (rel, pm, i + 1, f"PYT-{no}-{str(rel)[:8]}-{i}", w))
    return pm, rel


@dbm
@R
def test_db_fill_weights_after_release(db, actors, project, need_aw):
    """TC-TO-010 กรอก Weight/M ทีหลัง → นับก่อน (ไม่แก้) → ใส่น้ำหนัก/ชิ้น = W/M × ยาว ÷ 1000 ให้แถว Release · QR ทุกชิ้น · Part · ไม่ทับที่มีอยู่แล้ว"""
    tok = actors.tok["office"]
    pm1, r1 = _part(db, project, "PYT-A1", "PYT-INV1", 1500, 3)          # น้ำหนัก 0 → จะได้ 2.0 × 1.5 = 3.0
    pm2, r2 = _part(db, project, "PYT-A2", "PYT-INV1", 1000, 1, w=9.9)  # มีน้ำหนักแล้ว — ห้ามทับ
    pm3, r3 = _part(db, project, "PYT-A3", "PYT-NOW", 1000, 1)          # INV ไม่มี Weight/M
    db.execute("insert into materials(project_id, inv_code, weight_per_m) values(%s,'PYT-INV1',2.0)", (project,))
    dry = one(db, "select public.apply_material_weights(%s::text,%s,true)", (tok, project))
    assert (dry["ok"], dry["releases"], dry["units"], dry["parts"], dry["missing_inv"]) == (True, 1, 3, 1, ["PYT-NOW"])
    assert one(db, "select unit_weight from releases where id=%s", (r1,)) == 0               # นับอย่างเดียวไม่แก้
    out = one(db, "select public.apply_material_weights(%s::text,%s,false)", (tok, project))
    assert (out["releases"], out["units"], out["parts"]) == (1, 3, 1)
    assert float(one(db, "select unit_weight from releases where id=%s", (r1,))) == 3.0
    assert [float(x[0]) for x in q(db, "select weight from part_units where release_id=%s", (r1,))] == [3.0, 3.0, 3.0]
    assert float(one(db, "select unit_weight from part_master where id=%s", (pm1,))) == 3.0
    assert float(one(db, "select unit_weight from releases where id=%s", (r2,))) == 9.9      # ไม่ทับ
    assert float(one(db, "select unit_weight from releases where id=%s", (r3,))) == 0
    again = one(db, "select public.apply_material_weights(%s::text,%s,true)", (tok, project))
    assert again["releases"] == 0                                                              # ทำซ้ำไม่มีอะไรเหลือ


@dbm
@N
def test_db_fill_weights_operator_forbidden(db, actors, project, need_aw):
    """TC-TO-011 พนักงานหน้าเครื่องใส่น้ำหนักไม่ได้ (ออฟฟิศ / หัวหน้า / แอดมินเท่านั้น)"""
    out = one(db, "select public.apply_material_weights(%s::text,%s,false)", (actors.tok["operator"], project))
    assert out == {"ok": False, "reason": "forbidden"}


# ───────────────────────── วัสดุแผ่น (Alum Panel / Galvanized) ─────────────────────────
PANEL = [
    ["", "", "Project", "", "BARRINGTON PLAZA", "", "", "", "", "", "", "", "", "A10035-TW-INV-D03"],
    ["", "MATERIAL :", "", "ALUMINIUM SHEET"],
    ["", "Alum Sheet Legend"],
    ["", "DA", "-", "3mm thk. Alum SHEET 3003 H14"],
    ["", "DB", "-", "1.5mm thk. Alum SHEET 3003 H14"],
    [],
    ["ITEM", "TYPE", "", "", "", "Rev", "SIZE", "", "Locations"],
    ["", "", "", "", "", "", "Width (mm)", "Length (mm)", "L1", "L2", "Spare", "TOTAL", "AREA (M2)", "WEIGHT(KG)", "REMARK"],
    [1, "DA122350", "", "", "", "", 1220, 3500, 44, 46, "", 90, 384.3, 3124.359, ""],
    [2, "DA150350", "", "", "", "", 1500, 3500, "", "", "", 0, 0, 0, ""],             # ยังไม่สั่ง → ใช้กก./ตร.ม. ของ DA ในชีตเดียวกัน
    [3, "DB120244", "", "", "", "", 1220, 2440, 10, "", "", 10, 29.768, 241.746, ""],   # 1.5 มม. แต่น้ำหนักเท่า 3 มม. → เตือน
    ["", "", "", "", "", "", "Total Qty", "", "", "", "", 100, 414.07, 3366.1, ""],
]


@P
def test_read_sheet_takeoff(js):
    """TC-TO-007 ไฟล์วัสดุแผ่น: INV (TYPE) · กว้าง × ยาว · กก./ตร.ม. = WEIGHT ÷ AREA · จำนวน 0 = ใช้ค่าของตัวขึ้นต้นเดียวกัน · Description จาก Legend"""
    out = to(js, "readInvTakeOff", [{"name": "3mm alum", "rows": PANEL}], "A10035-TW-INV-D03.xlsx")
    got = {i["inv"]: (i["desc"], i["wid"], i["len"], i["wpm2"], i["sheet"]) for i in out["items"]}
    assert got == {
        "DA122350": ("3mm thk. Alum SHEET 3003 H14", 1220, 3500, 8.13, True),
        "DA150350": ("3mm thk. Alum SHEET 3003 H14", 1500, 3500, 8.13, True),
        "DB120244": ("1.5mm thk. Alum SHEET 3003 H14", 1220, 2440, 8.121, True),
    }


@R
def test_sheet_weight_vs_thickness_warn(js):
    """TC-TO-008 กก./ตร.ม. ไม่ตรงกับความหนาใน Description (สูตรในไฟล์ก็อปผิด) → เตือน + ติดธง odd (ไม่แก้ค่าให้เอง)"""
    out = to(js, "readInvTakeOff", [{"name": "3mm alum", "rows": PANEL}], "A10035-TW-INV-D03.xlsx")
    odd = {i["inv"]: i.get("odd") for i in out["items"]}
    assert odd == {"DA122350": None, "DA150350": None, "DB120244": 4.06}   # 1.5 × 2.71 = 4.065 (ปัด 2 ตำแหน่ง)
    assert len(out["warn"]) == 1 and out["warn"][0].startswith("DB120244")
    assert to(js, "sheetKgExpected", "0.9mm thk. Galvanized sheet.") == 7.07
    assert to(js, "sheetKgExpected", "4mm thk.Alum COMPOSITE") is None       # ACP ไม่ใช่อลูมิเนียมตัน


@P
def test_compare_sheet_fields(js):
    """TC-TO-009 เทียบวัสดุแผ่นกับของเดิม: กว้าง/แผ่น + กก./ตร.ม. เติมช่องว่าง (ความยาวเดิมเท่ากัน = ไม่แตะ)"""
    items = [{"inv": "KA122480", "desc": "0.9mm thk. Galvanized sheet.", "wid": 1220, "len": 4800, "wpm2": 7.0731, "sheet": True, "src": "K02.xls"}]
    cur = [{"inv_code": "KA122480", "weight_per_m": None, "length_mm": 4800, "width_mm": None, "weight_per_m2": None, "paint_m2m": None, "description": ""}]
    (r,) = to(js, "compareTakeOff", items, cur)
    assert (r["status"], r["set"]) == ("fill", {"wid": 1220, "wpm2": 7.0731, "desc": "0.9mm thk. Galvanized sheet."})


@dbm
@P
def test_db_sheet_part_weight(db, actors, project, need_aw):
    """TC-TO-012 ชิ้นงานพับ: น้ำหนัก/ชิ้น = แผ่นคลี่ (LIB dev) กว้าง × ยาว ÷ 1e6 × กก./ตร.ม. · ไม่มีแผ่นคลี่ = ไม่เติม · ชิ้นเส้นยังคิดแบบเดิม"""
    if not one(db, "select count(*) from information_schema.columns where table_name='materials' and column_name='weight_per_m2'"):
        pytest.skip("ยังไม่ได้รัน migration-material-paint-2026-12-01.sql (weight_per_m2)")
    tok = actors.tok["office"]
    pm1, r1 = _part(db, project, "PYT-S1 A", "PYT-SHT", None, 2)        # แผ่นคลี่ 1000 × 500 → 0.5 × 8.13 = 4.065
    pm2, r2 = _part(db, project, "PYT-S2", "PYT-SHT", None, 1)          # ไม่มีแผ่นคลี่ → 0
    pm3, r3 = _part(db, project, "PYT-E1", "PYT-EXT", 2000, 1)          # เส้น 1.5 × 2 = 3.0
    db.execute("insert into materials(project_id, inv_code, weight_per_m2, width_mm, length_mm) values(%s,'PYT-SHT',8.13,1220,3500)", (project,))
    db.execute("insert into materials(project_id, inv_code, weight_per_m) values(%s,'PYT-EXT',1.5)", (project,))
    db.execute("""insert into release_plans(project_id, release_order, plan) values(%s,'LIB','{"kind":"lib","dev":{"PYT-S1A":[1000,500,"PYT-SHT"],"PYT-X":"bad"}}')""", (project,))
    out = one(db, "select public.apply_material_weights(%s::text,%s,false)", (tok, project))
    assert (out["ok"], out["releases"], out["units"], out["parts"]) == (True, 2, 3, 2)
    assert float(one(db, "select unit_weight from releases where id=%s", (r1,))) == 4.065
    assert [float(x[0]) for x in q(db, "select weight from part_units where release_id=%s", (r1,))] == [4.065, 4.065]
    assert float(one(db, "select unit_weight from part_master where id=%s", (pm1,))) == 4.065
    assert float(one(db, "select unit_weight from releases where id=%s", (r2,))) == 0
    assert float(one(db, "select unit_weight from releases where id=%s", (r3,))) == 3.0
    assert out["missing_inv"] == ["PYT-SHT"]                                 # PYT-S2 ยังไม่มีแผ่นคลี่


@dbm
@N
def test_db_material_save_wpm2(db, actors, project, need_aw):
    """TC-TO-013 บันทึก กก./ตร.ม.: ค่าติดลบ = bad_number · เศษ (OFF CUT) ไม่เก็บ · ไม่ส่ง = ไม่แตะค่าเดิม"""
    tok = actors.tok["office"]
    bad = one(db, "select public.material_save(%s::text, null, %s, 'PYT-SH1', p_wpm2 => '-1')", (tok, project))
    assert bad == {"ok": False, "reason": "bad_number"}
    ok = one(db, "select public.material_save(%s::text, null, %s, 'PYT-SH1', p_wpm2 => '7.0731')", (tok, project))
    assert ok["ok"] and float(ok["row"]["weight_per_m2"]) == 7.0731
    keep = one(db, "select public.material_save(%s::text, %s, null, 'PYT-SH1', p_len => '4800')", (tok, ok["row"]["id"]))
    assert float(keep["row"]["weight_per_m2"]) == 7.0731
    scrap = one(db, "select public.material_save(%s::text, null, %s, 'OFF CUT SH', p_wpm2 => '8')", (tok, project))
    assert scrap["row"]["weight_per_m2"] is None


# ───────────────────────── แยกโปรเจคให้เอง ─────────────────────────
# ผู้ใช้ 2026-12-01: "ตอนนำเข้า take off ให้แยกโปรเจคให้เองได้ไหม"
#   ชื่อไฟล์จริง: A10035-TW-INV-M40.xls · A10041 TW-INV-M2 REV-E.xls · A10042-PMU-INV-M02.xls · CENTRE-INV-D01.xls · STOCK-TW-INV-M05 revB.xls
#   · Artclad Material Take off - Extrusion_A.xls (ไม่มีรหัสในชื่อ — หัวไฟล์มี "A10036-TW-INV-M01")
#   รหัสโปรเจคในระบบ: A10035-US · SIM-A10035 (ใช้รหัสเดียวกัน — โปรเจคที่เปิดอยู่ก่อน แล้วค่อยตัวที่ไม่ใช่ SIM-)


@P
def test_takeoff_code_from_name_or_header(js):
    """TC-TO-020 รหัสโปรเจคจากชื่อไฟล์ · CENTRE / STOCK = Center Stock · ไม่มีในชื่อ → หัวไฟล์ · ไม่เจอ = None"""
    assert to(js, "takeOffCode", "A10035-TW-INV-M40.xls", []) == "A10035"
    assert to(js, "takeOffCode", "A10041 TW-INV-M2 REV-E.xls", []) == "A10041"
    assert to(js, "takeOffCode", "A10042-PMU-INV-M02.xls", []) == "A10042"
    assert to(js, "takeOffCode", "CENTRE-INV-D01.xls", []) == "CENTER"
    assert to(js, "takeOffCode", "STOCK-TW-INV-M05 revB.xls", []) == "CENTER"
    hdr = [{"name": "EXTRUSION", "rows": [["", "", "Project : GILEAD", "", "A10036-TW-INV-M01"]]}]
    assert to(js, "takeOffCode", "Artclad Material Take off - Extrusion_A.xls", hdr) == "A10036"
    assert to(js, "takeOffCode", "11122018-EPS-PMU-INV-M01_A.xls", []) is None
    assert to(js, "takeOffCode", "A100355-x.xls", []) is None                  # 6 หลัก ไม่ใช่รหัสโปรเจค


@P
def test_takeoff_target_project(js):
    """TC-TO-021 รหัส → โปรเจค: โปรเจคที่เปิดอยู่ก่อน · ไม่งั้นตัวที่ไม่ใช่ SIM- · Center Stock = None · ไม่มีในระบบ = "" (ให้เลือกเอง) · ไฟล์ไม่มีรหัส = โปรเจคที่เปิดอยู่"""
    ps = [{"id": "p1", "code": "A10035-US", "name": "B"}, {"id": "p2", "code": "SIM-A10035", "name": "Replay"}, {"id": "p3", "code": "SIM-A10036", "name": "R36"}]
    t = to(js, "takeOffTarget", "A10035", ps, "p2")
    assert (t["id"], [c["id"] for c in t["cands"]]) == ("p2", ["p1", "p2"])
    assert to(js, "takeOffTarget", "A10035", ps, "p3")["id"] == "p1"
    assert to(js, "takeOffTarget", "A10036", ps, "p1")["id"] == "p3"
    assert to(js, "takeOffTarget", "CENTER", ps, "p1") == {"id": None, "cands": []}
    assert to(js, "takeOffTarget", "A10099", ps, "p1") == {"id": "", "cands": []}
    assert to(js, "takeOffTarget", None, ps, "p1") == {"id": "p1", "cands": []}


# ───────────────────────── รายการ die ของ Center Stock (Standard Die (Center).xlsx) ─────────────────────────
# ผู้ใช้ 2026-12-02 "ทำเลย" (หาน้ำหนัก INV ที่ยืม die โปรเจคอื่น) — Z:\Design\Project\CENTRE STOCK\Center Stock Update on 2026.03.13\Standard Die (Center).xlsx
#   หัวตารางแยก 3 แถว · เดิมอ่านไม่ได้ (0 รายการ) · ไฟล์จริง 182 INV (A10009-E03620D 0.813 · A10005-E04670C 0.549 · A10017-E03620D 3.414)
STD_DIE = [
    ["PROJECT FINISH PROJECT", "", "", "", "", "", "", "WHTO1801-00007"],
    ["MAT CODE: STANDARD DIE", "", "", "", "", "", "", "WHTI1801-00007"],
    ["", "", "650 CENTER STOCK"],
    ["", "", "", "", "", "", "", "SMU"],
    ["Items", "Inventory Code", "", "Supplier", "Length", "Alloy", "Weight", "Stock 26/1/18"],
    ["", "", "Descriptions", "Dies", "", "+", "", ""],
    ["", "", "", "No", "(mm)", "Temper", "(kg/m)", ""],
    ["1", "A10010-E05500C", "23.8x23.8x0.8 mm ALUM BOX", "S09214", 5000, "6063-T5", 0.195, ""],
    ["9", "A10009-E03620D", "100x3 mmt ALUM FLAT BAR", "S04467", 6200, "6063-T5", 0.813, ""],
    ["18", "A10017-E03620D", "210X6mm ALUM FLAT BAR", "S03009", 6200, "6061-T6", 3.414, ""],
]


@R
def test_center_standard_die_list(js):
    """TC-TO-020 Standard Die (Center).xlsx: หัว 3 แถว → อ่าน INV / Description / ความยาว / Weight/M · ไฟล์ไปที่ Center Stock"""
    out = to(js, "readInvTakeOff", [{"name": "Stock", "rows": STD_DIE}], "Standard Die (Center).xlsx")
    got = {i["inv"]: (i["desc"], i["len"], i["wpm"]) for i in out["items"]}
    assert got == {"A10010-E05500C": ("23.8x23.8x0.8 mm ALUM BOX", 5000, 0.195), "A10009-E03620D": ("100x3 mmt ALUM FLAT BAR", 6200, 0.813),
                   "A10017-E03620D": ("210X6mm ALUM FLAT BAR", 6200, 3.414)}
    assert to(js, "takeOffCode", "Standard Die (Center).xlsx", []) == "CENTER"
    assert to(js, "takeOffCode", "die list.xlsx", [{"name": "Stock", "rows": STD_DIE}]) == "CENTER"
    assert to(js, "takeOffTarget", "CENTER", [])["id"] is None

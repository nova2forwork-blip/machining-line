"""TC-PP — ใบ DO Post Paint (ส่งพ่นสี / ชุบ Chromate) + สีจาก take-off

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01: "DO Post Paint ทำเลย" · "สีมาจาก take off"
- ไฟล์จริง Y:\\<โปรเจค>\\Post Paint\\DO Post Paint *.xlsx (A10035 32 ไฟล์ · NSB / EMU-1):
  ชีต Chromate: Item │ Part No. │ Description │ Dim A │ Dim B │ Kg/pc │ Qty (Pcs) │ Total Kg. │ Remark (คิดน้ำหนัก)
  ชีตพ่นสี F1 / F2 / PC: … │ Dim A │ Dim B │ Qty (Pcs) │ Total Area │ Remark · ท้ายชีต "Painting : <สี>"
  P-184 SMS: AP2-442 A 1085.85 × 1953.86 → Kg/pc 17.2295 = แผ่นคลี่ × 8.121 (กก./ตร.ม. ของ DA)
- take-off A10035-TW-INV-M40 ชีต EXTRUSION: Colour Code Legend "A = (F2) 2-COAT VALSPAR WHITE …" · "C = ZINC CHROMATE" · "D = MILL FINISH"
  + ช่อง Finish (Color) ต่อ INV · ไฟล์ M25: "F5 = ZINC CHROMATE" · "F4 = MILL FINISH"
- ผู้ใช้: "แต่สีสุดท้ายจะดูที่แบบ ต้องให้สั่งมาเป็น D ก็ตาม" → ชีต / สี = Finish ในแบบ · INV สั่งมาสีอื่น / MILL / ไม่รู้ = ส่งพ่น · ไม่ส่งเฉพาะ INV ที่มาเป็นผิวเดียวกับแบบ
- เทียบ P-184 จริง: ระบบติ๊ก F5 ตรงกับ DO 34 เบอร์ เกิน 2 · ที่ DO มีแต่ระบบไม่ติ๊ก 14 = แบบไม่ระบุ Finish (ผู้ใช้ติ๊กเอง)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


def pp(js, fn, *args):
    return js(fn, *args, m="pp")


def to(js, fn, *args):
    return js(fn, *args, m="to")


LEGEND = [
    {"code": "A", "desc": "(F2) 2-COAT VALSPAR WHITE (391C0380-TH1)"},
    {"code": "B", "desc": "(F1) 2-COAT VALSPAR FLUROPON CLASSIC II EVENING SHADE"},
    {"code": "C", "desc": "ZINC CHROMATE"},
    {"code": "D", "desc": "MILL FINISH"},
    {"code": "F5", "desc": "ZINC CHROMATE"},
    {"code": "XB", "desc": "PVF2 (POST)"},
]


@P
def test_finish_info_from_legend(js):
    """TC-PP-001 Finish ของแบบ → คำอธิบายจาก legend: ตรงรหัส · รหัสในวงเล็บ (F2 → A) · CHROMATE = กก. · MILL = ไม่ส่ง · ไม่มีใน legend = unknown"""
    f2 = pp(js, "finishInfo", "F2", LEGEND)
    assert (f2["desc"], f2["kind"], f2["mode"]) == ("(F2) 2-COAT VALSPAR WHITE (391C0380-TH1)", "paint", "area")
    assert pp(js, "finishInfo", "F5", LEGEND)["mode"] == "kg"
    assert pp(js, "finishInfo", "D", LEGEND)["mode"] == "skip"
    assert pp(js, "finishInfo", "SF2", LEGEND)["kind"] == "unknown"
    assert pp(js, "finishInfo", "XB", LEGEND)["post"] is True
    own = pp(js, "finishInfo", "D", LEGEND + [{"code": "D", "desc": "", "mode": "area"}])   # ตั้งเองต่อโปรเจค ชนะ
    assert own["mode"] == "area"
    assert pp(js, "finishCodeOf", "F2,F3") == "F2"


PARTS = [
    {"code": "AP2-001 A", "d": "3mm FORMED ALUMINUM PANEL", "l": 882.65, "inv": "A10035-DA122350", "bw": 882.65, "bh": 927.1, "f": "F5"},
    {"code": "AL06-001 A", "d": "ALUM FLAT BAR", "l": 300, "inv": "AL06600D", "f": "F5"},
    {"code": "CC07-001 A", "d": "CLIP", "l": 100, "inv": "CC07600C", "f": "F5"},          # INV มาชุบแล้ว (C)
    {"code": "HZ01-039 A", "d": "SILL HORIZONTAL", "l": 1500, "inv": "HZ01600A", "f": "F2"},  # INV มาเป็นสีแล้ว (A = F2 PRE)
    {"code": "AL09-006 A", "d": "ALUM TUBE", "l": 1047.4, "inv": "AL09560D", "f": "F1"},  # INV MILL → ต้องพ่น F1
    {"code": "MT02-001 A", "d": "FRAME", "l": 800, "inv": "MT02600XB", "f": "F1"},       # INV POST PAINT → ต้องพ่น
    {"code": "SF2-342 A", "d": "20 GA STEEL BACKPAN", "l": 700, "inv": "KA122460", "bw": 723.9, "bh": 2336.8, "f": "SF2"},
    {"code": "AP2-373 A", "d": "3mm FORMED ALUMINUM PANEL", "l": 1085.85, "inv": "DA150350", "bw": 1085.85, "bh": 698.5, "f": ""},
    {"code": "MF01-001", "d": "MILL BAR", "l": 500, "inv": "AL06600D", "f": "D"},
    {"code": "HZ05-001 A", "d": "HORIZONTAL", "l": 1200, "inv": "HZ05600A", "f": "F1"},  # INV สั่งมาเป็นสี F2 (A) แต่แบบ F1 → พ่นใหม่ตามแบบ
    {"code": "CC09-001 A", "d": "CLIP", "l": 90, "inv": "CC09600C", "f": ""},             # แบบไม่ระบุ Finish → ไม่ยืมสี INV (C)
    {"code": "VE09-001 A", "d": "MULLION", "l": 3000, "inv": "VE09NEW", "f": "F2"},        # ไม่รู้สี INV → ถือว่าต้องพ่นตามแบบ
]
MATS = {"$map": [
    ["DA122350", {"wpm2": 8.121, "finish": None}], ["DA150350", {"wpm2": 8.121}],
    ["AL06600D", {"wpm": 1.2, "finish": "D"}], ["CC07600C", {"wpm": 0.5, "finish": "C"}],
    ["HZ01600A", {"wpm": 2.0, "paint": 0.3, "finish": "A"}], ["AL09560D", {"wpm": 0.6, "paint": 0.127, "finish": "D"}],
    ["MT02600XB", {"wpm": 1.0, "paint": 0.2, "finish": "XB"}], ["KA122460", {"wpm2": 7.0731}],
    ["HZ05600A", {"wpm": 2.0, "paint": 0.3, "finish": "A"}], ["CC09600C", {"wpm": 0.5, "finish": "C"}],
]}


def _rows():
    return [{"code": p["code"], "kind": "part", "qty": 2, "material": p["inv"], "length_mm": p["l"], "unit_weight": 0} for p in PARTS] + [
        {"code": "UA-001", "kind": "panel", "qty": 1}, {"code": "AP2-001 A", "kind": "part", "qty": 3, "material": "A10035-DA122350", "length_mm": 882.65, "mod_cancelled_at": "2026-11-01"}]


@P
def test_build_groups_and_default_ticks(js):
    """TC-PP-002 แยกชีตตาม Finish ในแบบ + ติ๊กให้ก่อน: ส่งทุกตัวที่แบบมีสี / Chromate (INV MILL / POST / สีอื่น / ไม่รู้สี) · ไม่ส่งเฉพาะ INV ที่มาเป็นผิวเดียวกับแบบ · แบบ MILL / ไม่มีใน legend / ไม่ระบุ Finish ไม่ติ๊ก (ไม่ยืมสี INV)"""
    out = pp(js, "buildPostPaint", {"rows": _rows(), "parts": PARTS, "mats": MATS, "legend": LEGEND})
    g = {x["key"]: x for x in out["groups"]}
    on = {r["code"]: r["on"] for x in out["groups"] for r in x["rows"]}
    assert on == {"AP2-001 A": True, "AL06-001 A": True, "CC07-001 A": False, "HZ01-039 A": False, "AL09-006 A": True, "MT02-001 A": True,
                  "SF2-342 A": False, "AP2-373 A": False, "MF01-001": False, "HZ05-001 A": True, "CC09-001 A": False, "VE09-001 A": True}
    assert "C" not in g and any(r["code"] == "CC09-001 A" for r in g["-"]["rows"])   # ไม่ระบุ Finish → ชีต "-" ไม่ใช่ชีต C ของ INV
    assert g["F5"]["mode"] == "kg" and g["F2"]["mode"] == "area" and g["D"]["skip"] is True
    assert [x["key"] for x in out["groups"]][:1] == ["F5"]                      # Chromate ขึ้นก่อน
    assert sum(r["qty"] for r in g["F5"]["rows"] if r["code"] == "AP2-001 A") == 2   # แถวที่ยกเลิก (Modify) ไม่นับ · แผงไม่อยู่ในใบ


@P
def test_sizes_weight_and_area(js):
    """TC-PP-003 แผ่น: Dim A × B = แผ่นคลี่ · Kg/pc = แผ่นคลี่ × กก./ตร.ม. (INV ในแบบมีรหัสโปรเจคนำหน้าก็หาเจอ) · เส้น: Dim A = ยาว · Dim B = ขอบพ่นสี มม. · Kg = W/M × ยาว"""
    out = pp(js, "buildPostPaint", {"rows": _rows(), "parts": PARTS, "mats": MATS, "legend": LEGEND})
    r = {x["code"]: x for g in out["groups"] for x in g["rows"]}
    assert (r["AP2-001 A"]["a"], r["AP2-001 A"]["b"], r["AP2-001 A"]["kg"]) == (882.65, 927.1, 6.6455)
    assert (r["AL09-006 A"]["a"], r["AL09-006 A"]["b"], r["AL09-006 A"]["kg"]) == (1047.4, 127, 0.6284)
    f1 = next(g for g in out["groups"] if g["key"] == "F1")
    t = pp(js, "postPaintTotals", f1)
    assert t == {"n": 3, "qty": 6, "kg": 7.66, "area": 1.306, "noKg": 0, "noB": 0}   # (1047.4×127 + 800×200 + 1200×300) × 2 ÷ 1e6


@P
def test_workbook_format(js):
    """TC-PP-004 Excel: 1 ชีตต่อ Finish ที่มีแถวติ๊ก · Chromate มี Kg/pc + Total Kg. · พ่นสีมี Total Area · ท้ายชีต Painting : สี"""
    out = pp(js, "buildPostPaint", {"rows": _rows(), "parts": PARTS, "mats": MATS, "legend": LEGEND})
    sheets = pp(js, "workbookSheets", {"meta": {"project": "SIM", "ro": "P-184", "date": "01/12/26", "doNo": "031", "po": "2610-032"}, "groups": out["groups"]})
    names = [s["name"] for s in sheets]
    assert names == ["Chromate F5", "F1", "F2"]
    chrom = sheets[0]["rows"]
    hdr = next(r for r in chrom if r and r[0] == "Item")
    assert hdr == ["Item", "Part No.", "Description", "Dim A", "Dim B", "Kg/pc", "Qty (Pcs)", "Total Kg.", "Remark"]
    ap = next(r for r in chrom if len(r) > 1 and r[1] == "AP2-001 A")
    assert ap[3:9] == [882.65, 927.1, 6.6455, 2, 13.29, "P-184"]
    assert any(r and str(r[0]).startswith("Painting : ZINC CHROMATE") for r in chrom)
    f1hdr = next(r for r in sheets[1]["rows"] if r and r[0] == "Item")
    assert f1hdr[5:7] == ["Qty (Pcs)", "Total Area"]
    assert any(r and "EVENING SHADE" in str(r[0]) for r in sheets[1]["rows"])


@N
def test_nothing_ticked_still_makes_file(js):
    """TC-PP-005 ไม่มีแถวติ๊กเลย → ไฟล์มีชีตเดียวบอกว่าไม่มีรายการ (ไม่พัง)"""
    sheets = pp(js, "workbookSheets", {"meta": {}, "groups": []})
    assert sheets == [{"name": "DO", "rows": [["ไม่มีรายการที่เลือก"]]}]


# ───────────────────────── สีจาก take-off ─────────────────────────
EXT = [
    ["", "MATERIAL : EXTRUSION"],
    ["", "Colour Code Legend", "", "", "", "", "", "", "", "", "Inventory code Legend"],
    ["", "A =", "(F2) 2-COAT VALSPAR WHITE (391C0380-TH1) OR EQUIVALENT", "", "", "", "", "", "", "", "", "", "C - Project Code"],
    ["", "XA ="],
    ["", "B =", "(F1) 2-COAT VALSPAR FLUROPON CLASSIC II EVENING SHADE"],
    ["", "C =", "ZINC CHROMATE"],
    ["", "D =", "MILL FINISH"],
    [],
    ["", "Items", "Inventory Code", "I.D. Number", "Rev.", "Supplier Dies No.", "Finish (Color)", "Descriptions", "Alloy+Temper", "Weight (Kg/m)", "Painting Perimeter (mm)", "Anodize Area (m2/m)", "Order Length (mm)"],
    ["", 1, "23CC06600D", "23CC06", "", "S53958", "D", "INTERIOR SILL TRIM", "6063-T6", 1.156, 0, "", 6000],
    ["", 2, "23TR01600A", "23TR01", "", "S53966", "A", "HORIZONTAL SILL TRIM", "6063-T6", 1.753, 0.285, "", 6000],
    ["", 3, "23TR09600A", "23TR09", "", "S1", "TBC", "TRIM", "6063-T6", 1.0, 0.2, "", 6000],
]
PROTO = [["", "Colour Code Legend"], ["", "A =", "POWDER COATED (1 COAT) ABBEY WHITE - PRE PAINT"], ["", "Items", "Inventory Code", "Supplier", "Weight", "Painting"]]


@P
def test_takeoff_reads_colour_legend_and_finish(js):
    """TC-PP-010 take-off: Colour Code Legend (รหัสว่าง XA ข้าม) + Finish (Color) ต่อ INV (TBC = ว่าง) · ชีตแม่แบบที่ไม่มีตาราง INV ไม่อ่าน legend"""
    out = to(js, "readInvTakeOff", [{"name": "Prototype", "rows": PROTO}, {"name": "EXTRUSION", "rows": EXT}], "A10035-TW-INV-M40.xlsx")
    assert [(g["code"], g["desc"]) for g in out["legend"]] == [
        ("A", "(F2) 2-COAT VALSPAR WHITE (391C0380-TH1) OR EQUIVALENT"), ("B", "(F1) 2-COAT VALSPAR FLUROPON CLASSIC II EVENING SHADE"),
        ("C", "ZINC CHROMATE"), ("D", "MILL FINISH")]
    assert {i["inv"]: i.get("fin") for i in out["items"]} == {"23CC06600D": "D", "23TR01600A": "A", "23TR09600A": None}


@R
def test_compare_sets_finish(js):
    """TC-PP-011 เทียบกับของเดิม: รหัสสีว่าง → เติม · ต่าง → ต่างจากเดิม · merge หลายไฟล์ legend ไฟล์ใหม่ชนะ"""
    items = [{"inv": "X1", "desc": "", "wpm": 1.0, "fin": "A", "src": "f"}, {"inv": "X2", "desc": "", "wpm": 1.0, "fin": "B", "src": "f"}]
    cur = [{"inv_code": "X1", "weight_per_m": 1.0, "finish": None, "description": "d"}, {"inv_code": "X2", "weight_per_m": 1.0, "finish": "A", "description": "d"}]
    out = {r["inv"]: (r["status"], r["set"]) for r in to(js, "compareTakeOff", items, cur)}
    assert out == {"X1": ("fill", {"fin": "A"}), "X2": ("change", {"fin": "B"})}
    m = to(js, "mergeInvTakeOff", [{"items": [], "legend": [{"code": "A", "desc": "NEW"}]}, {"items": [], "legend": [{"code": "A", "desc": "OLD"}, {"code": "C", "desc": "ZINC CHROMATE"}]}])
    assert m["legend"] == [{"code": "A", "desc": "NEW"}, {"code": "C", "desc": "ZINC CHROMATE"}]


# ───────────────────────── ฐานข้อมูล ─────────────────────────
from conftest import has_fn, one   # noqa: E402

dbm = pytest.mark.db


@pytest.fixture()
def need_fin(db):
    if not has_fn(db, "finishes_save"):
        pytest.skip("ยังไม่ได้รัน migration-material-paint-2026-12-01.sql (finishes)")


@dbm
@P
def test_db_finishes_save_list(db, actors, project, need_fin):
    """TC-PP-020 บันทึกสีของโปรเจค: เพิ่ม · desc ว่างไม่ลบของเดิม · ตั้ง mode · mode '' = ล้าง · รหัสเป็นตัวใหญ่"""
    tok = actors.tok["office"]
    r = one(db, "select public.finishes_save(%s::text,%s,%s::jsonb)", (tok, project, '[{"code":"a","desc":"(F2) WHITE","source":"M40.xls"},{"code":"C","desc":"ZINC CHROMATE"}]'))
    assert r == {"ok": True, "saved": 2}
    one(db, "select public.finishes_save(%s::text,%s,%s::jsonb)", (tok, project, '[{"code":"A","desc":"","mode":"area"}]'))
    lst = {x["code"]: (x["desc"], x["mode"], x["source"]) for x in one(db, "select public.finishes_list(%s)", (project,))}
    assert lst == {"A": ("(F2) WHITE", "area", "M40.xls"), "C": ("ZINC CHROMATE", None, None)}
    one(db, "select public.finishes_save(%s::text,%s,%s::jsonb)", (tok, project, '[{"code":"A","mode":""}]'))
    assert {x["code"]: x["mode"] for x in one(db, "select public.finishes_list(%s)", (project,))}["A"] is None


@dbm
@N
def test_db_finishes_rights_and_bad_mode(db, actors, project, need_fin):
    """TC-PP-021 พนักงานหน้าเครื่องบันทึกไม่ได้ · mode แปลก = bad_mode"""
    assert one(db, "select public.finishes_save(%s::text,%s,'[]'::jsonb)", (actors.tok["operator"], project)) == {"ok": False, "reason": "forbidden"}
    bad = one(db, "select public.finishes_save(%s::text,%s,%s::jsonb)", (actors.tok["office"], project, '[{"code":"A","mode":"paint"}]'))
    assert bad == {"ok": False, "reason": "bad_mode", "code": "A"}


@dbm
@P
def test_db_material_finish_from_takeoff(db, actors, project, need_fin):
    """TC-PP-022 materials_upsert_many เก็บรหัสสีของ INV (fin) · ไม่ส่ง = ไม่ลบของเดิม · materials_list คืน finish"""
    tok = actors.tok["office"]
    one(db, "select public.materials_upsert_many(%s::text,%s,%s::jsonb,'update')", (tok, project, '[{"inv":"PYT-F1","wpm":"1.2","fin":"A","src":"takeoff"}]'))
    one(db, "select public.materials_upsert_many(%s::text,%s,%s::jsonb,'update')", (tok, project, '[{"inv":"PYT-F1","len":"6000"}]'))
    lst = one(db, "select public.materials_list(%s)", (project,))
    row = next(m for m in lst["project"] if m["inv_code"] == "PYT-F1")
    assert (row["finish"], float(row["length_mm"])) == ("A", 6000.0)


@R
def test_colour_from_inv_code(js):
    """TC-PP-006 สีจากรหัส INV (ตัวอักษรท้าย = Colour Code): 23HZ01600A+B = A + B · AL09560D = D · DA122350 = ไม่มี · รหัสที่ไม่อยู่ใน legend ไม่นับ
       → แบบ F2 + INV 23HZ01600A+B (ไม่อยู่ในหน้า Material) = มาเป็นสีแล้ว ไม่ส่ง · แบบ F1 + INV ...A+B = ไม่มี F1 → พ่นตามแบบ"""
    assert pp(js, "invColours", "23HZ01600A+B", LEGEND) == ["A", "B"]
    assert pp(js, "invColours", "AL09560D", LEGEND) == ["D"]
    assert pp(js, "invColours", "DA122350", LEGEND) == []
    assert pp(js, "invColours", "S10344600Q", LEGEND) == []
    parts = [{"code": "HZ01-039 A", "l": 1500, "inv": "23HZ01600A+B", "f": "F2"}, {"code": "HZ01-040 A", "l": 1500, "inv": "23HZ01600A+C", "f": "F1"}]
    rows = [{"code": p["code"], "kind": "part", "qty": 1, "material": p["inv"], "length_mm": 1500} for p in parts]
    out = pp(js, "buildPostPaint", {"rows": rows, "parts": parts, "mats": {"$map": []}, "legend": LEGEND})
    assert {r["code"]: r["on"] for g in out["groups"] for r in g["rows"]} == {"HZ01-039 A": False, "HZ01-040 A": True}


# ───────────────────────── สีจาก "FINISH:" ในหัวกระดาษแบบพาร์ท ─────────────────────────
# ผู้ใช้ 2026-12-01 (รูปหัวกระดาษ "FINISH: F1"): "สีไม่ได้อ่านจากตรงนั้น จากตรงนี้" — สีสุดท้าย = FINISH: ของแบบพาร์ท ไม่ใช่ช่อง FINISH ในตารางของแผง / ซับ
#   แบบจริง A10035: AP2-373 A FINISH: F5 · HZ01-039 A F1,F2 · CA06-001 A F2 · SF2-342 A SF2 — แต่ใน P-184 ที่บันทึกไว้ AP2-373 A ไม่มี Finish
#   (พาร์ทมาจากคลัง part_master ไม่มีช่อง Finish) → เก็บ FINISH ของแบบพาร์ทในแถว LIB (fin)


@R
def test_part_drawing_finish_wins(js):
    """TC-PP-007 FINISH: ของแบบพาร์ท (fin) ชนะช่อง FINISH ในตารางของแผง · ยังไม่ได้อ่านแบบพาร์ท = ใช้ของตารางไปก่อน + บอกในเหตุผล"""
    parts = [{"code": "AP2-373 A", "l": 1085.85, "inv": "DA150350", "bw": 1085.85, "bh": 698.5, "f": ""},
             {"code": "HZ01-041 A", "l": 1500, "inv": "AL09560D", "f": "F2"},        # ตารางของแผงบอก F2 แต่แบบพาร์ทบอก F1
             {"code": "HZ01-042 A", "l": 1500, "inv": "AL09560D", "f": "F2"}]        # ยังไม่ได้อ่านแบบพาร์ท
    rows = [{"code": p["code"], "kind": "part", "qty": 1, "material": p["inv"], "length_mm": p["l"]} for p in parts]
    out = pp(js, "buildPostPaint", {"rows": rows, "parts": parts, "mats": MATS, "legend": LEGEND, "fin": {"AP2-373A": "F5", "HZ01-041 A": "F1"}})
    where = {r["code"]: (g["key"], r["fsrc"]) for g in out["groups"] for r in g["rows"]}
    assert where == {"AP2-373 A": ("F5", "part"), "HZ01-041 A": ("F1", "part"), "HZ01-042 A": ("F2", "table")}
    why = {r["code"]: r["why"] for g in out["groups"] for r in g["rows"]}
    assert "ยังไม่ได้อ่าน FINISH ของแบบพาร์ท" in why["HZ01-042 A"] and "ยังไม่ได้อ่าน" not in why["HZ01-041 A"]


@R
def test_build_bom_part_finish_over_table(js):
    """TC-PP-008 buildBom: แบบพาร์ท FINISH: F5 ชนะช่อง FINISH ในตารางแผง (F2,F3) แม้แผงอ่านทีหลัง (พาร์ทจากคลังที่มี ff) · ไม่มีแบบพาร์ท = ใช้ของตาราง"""
    panel = {"kind": "panel", "code": "UA-001", "file": "UA-001.pdf", "title": {},
             "bom": [{"item": 1, "code": "AP2-001 A", "desc": "PANEL", "qty": 1, "len": 882.65, "ht": 927.1, "fin": "F2,F3", "_k": "part"},
                     {"item": 2, "code": "HZ09-001 A", "desc": "HZ", "qty": 1, "len": 1000, "ht": None, "fin": "F1", "_k": "part"}]}
    part = {"kind": "part", "code": "AP2-001 A", "file": "AP2-001.pdf", "title": {"FINISH": "F5", "LENGTH": "882.65", "INV.CODE": "DA122350"}, "bom": []}
    bom = js("buildBom", {"lib": None, "pdfs": [panel, part], "ack": {}, "useLib": False})
    assert (bom["parts"]["AP2-001 A"]["f"], bom["parts"]["AP2-001 A"].get("ff")) == ("F5", 1)
    assert bom["parts"]["HZ09-001 A"]["f"] == "F1"
    lib = {"panels": {}, "subs": {}, "parts": {"AP2-001 A": {"d": "PANEL", "l": 882.65, "f": "F5", "ff": 1, "k": "part"}}}
    bom2 = js("buildBom", {"lib": lib, "pdfs": [panel], "ack": {}, "useLib": True})
    assert bom2["parts"]["AP2-001 A"]["f"] == "F5"                          # ของคลัง (จากแบบพาร์ท) ไม่ถูกตารางแผงทับ


# ───────── แก้ทีละแถวในหน้าต่าง (ผู้ใช้ 2026-12-02 "ต่อเลย" → ข้อ 5 แก้ Dim A / B / จำนวนในหน้าต่าง DO Post Paint) ─────────
def _row_of(js, code):
    out = pp(js, "buildPostPaint", {"rows": _rows(), "parts": PARTS, "mats": MATS, "legend": LEGEND})
    return next(x for g in out["groups"] for x in g["rows"] if x["code"] == code)


@P
def test_edit_row_recalculates_weight(js):
    """TC-PP-030 แก้ Dim A / B ของแผ่น → Kg/pc คิดใหม่ (แผ่นคลี่ × กก./ตร.ม.) · เส้น: แก้ Dim A → Kg = W/M × ยาว · ช่องที่แก้ติด ed"""
    r = _row_of(js, "AP2-001 A")
    assert (r["kb"], r["kr"]) == ("m2", 8.121)
    r2 = pp(js, "editPostPaintRow", r, "a", "1,000")
    assert r2["a"] == 1000 and r2["kg"] == round(1000 * 927.1 / 1e6 * 8.121, 4) and r2["ed"] == {"a": 1}
    r3 = pp(js, "editPostPaintRow", r2, "b", "900")
    assert r3["kg"] == round(1000 * 900 / 1e6 * 8.121, 4) and r3["o"]["b"] == 927.1
    s = _row_of(js, "AL09-006 A")
    assert s["kb"] == "m"
    s2 = pp(js, "editPostPaintRow", s, "a", "2000")
    assert s2["kg"] == round(0.6 * 2000 / 1000, 4)


@P
def test_edit_row_manual_kg_qty_remark_and_restore(js):
    """TC-PP-031 แก้ Kg/pc เอง = ไม่คิดทับเมื่อแก้ขนาด · Qty / Remark · ลบให้ว่าง = กลับค่าที่ระบบคิด · ตัวเลขผิด / ติดลบ = ไม่รับ"""
    r = _row_of(js, "AP2-001 A")
    k = pp(js, "editPostPaintRow", r, "kg", "7.5")
    k = pp(js, "editPostPaintRow", k, "a", "1000")
    assert k["kg"] == 7.5 and k["ed"] == {"kg": 1, "a": 1}
    k = pp(js, "editPostPaintRow", k, "kg", "")            # ลบ kg → คิดจากขนาดปัจจุบัน
    assert k["kg"] == round(1000 * 927.1 / 1e6 * 8.121, 4) and "kg" not in k["ed"]
    k = pp(js, "editPostPaintRow", k, "a", "")             # ลบ Dim A → ค่าเดิมทั้งหมด
    assert (k["a"], k["kg"], k["ed"]) == (r["a"], r["kg"], {})
    q = pp(js, "editPostPaintRow", r, "qty", "5")
    q = pp(js, "editPostPaintRow", q, "rm", "  ส่งก่อน ")
    assert (q["qty"], q["rm"], q["ed"]) == (5, "ส่งก่อน", {"qty": 1, "rm": 1})
    assert pp(js, "editPostPaintRow", r, "qty", "abc") == r and pp(js, "editPostPaintRow", r, "a", "-5") == r


@R
def test_edited_rows_reach_excel(js):
    """TC-PP-032 Excel ใช้ค่าที่แก้: Dim A / Qty / Kg/pc / Total · Remark ของแถวแทนเลขล็อต"""
    out = pp(js, "buildPostPaint", {"rows": _rows(), "parts": PARTS, "mats": MATS, "legend": LEGEND})
    g = next(x for x in out["groups"] if x["key"] == "F5")
    i = next(j for j, x in enumerate(g["rows"]) if x["code"] == "AP2-001 A")
    r = pp(js, "editPostPaintRow", g["rows"][i], "a", "1000")
    r = pp(js, "editPostPaintRow", r, "qty", "4")
    r = pp(js, "editPostPaintRow", r, "rm", "ด่วน")
    g["rows"][i] = r
    sheets = pp(js, "workbookSheets", {"meta": {"project": "SIM", "ro": "P-184"}, "groups": [g]})
    flat = [[c for c in row] for row in sheets[0]["rows"]]
    line = next(row for row in flat if "AP2-001 A" in row)
    assert 1000 in line and 4 in line and "ด่วน" in line and r["kg"] in line
    assert round(r["kg"] * 4, 2) in line

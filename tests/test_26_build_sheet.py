r"""TC-BS — Build Sheet + Production Status ของแผง จากการสแกน QR (แทนไฟล์ทำมือที่ส่ง ENCLOS)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-02: "ต่อเลย" หลัง Daily Cutting & Bending (เสนอ Build Sheet + Status เป็นงานถัดไป)
- ไฟล์จริง Y:\A10035-US-Barrington Pacific\00. Weekly Report to ENCLOS\2026.11.30 ...\(BLDG B) Build Sheet Report.xlsx ชีต L01:
  01-E-234 │ UA0123 │ B01 │ EAST │ BB-L01-C02 │ D │ 8 │ 1 │ 22-Jul-26 │ 23-Oct-26 │ 24-Oct-26 │ 29-Oct-26 │ #BB04
- Production Status Report.xls ชีต Tower B: L2 │ P-165 │ UA │ 125 │ 125 │ 0 │ 119 │ 6 │ 119 │ 6 │ 119 │ 6 │ 119 │ 6
"""
import pytest

P, B, R = pytest.mark.positive, pytest.mark.boundary, pytest.mark.regression


def bs(js, fn, *args):
    return js(fn, *args, m="bs")


PLANS = [{"ro": "P-165", "status": "active", "units": [
    {"addr": "01-E-234", "unit": "UA0123"}, {"addr": "01-E-235", "unit": "UA0124"}, {"addr": "01-E-236", "unit": "UA0125"},
    {"addr": "02-E-264", "unit": "UA0238"}, {"addr": "02-E-265", "unit": "UA0239"}],
    "mods": [{"items": [{"type": "addr", "code": "02-E-265"}]}]}]   # ยกเลิกที่อยู่ด้วย Modify
RELEASES = [
    {"id": "r1", "release_order": "P-165", "qty": 2, "note": "ที่อยู่: 01-E-234, 01-E-235", "part_master": {"part_no": "UA0123", "kind": "panel"}},
    {"id": "r2", "release_order": "P-165", "qty": 1, "note": "ที่อยู่: 02-E-264", "part_master": {"part_no": "UA0238", "kind": "panel"}},
    {"id": "r3", "release_order": "P-165", "qty": 5, "note": "ใบ: CUTTING", "part_master": {"part_no": "VE01-001 A", "kind": "part"}},
]
UNITS = [{"id": "u1", "release_id": "r1", "unit_no": 1}, {"id": "u2", "release_id": "r1", "unit_no": 2}, {"id": "u3", "release_id": "r2", "unit_no": 1}]
OPS = [{"name": "แผง", "op_type": "panel"}, {"name": "ติดกระจก", "op_type": "glazing"}, {"name": "แพ็ก", "op_type": "packing"}]


def lg(unit, op, at, status="finished"):
    return {"part_unit_id": unit, "operation": {"name": op}, "scanned_at": at, "status": status, "quantity": 1}


LOGS = [lg("u1", "แผง", "2026-07-22T03:00:00Z"), lg("u1", "ติดกระจก", "2026-10-23T03:00:00Z"), lg("u2", "แผง", "2026-07-24T03:00:00Z"),
        lg("u2", "ติดกระจก", "2026-10-22T03:00:00Z", status="inprocess"), lg("u3", "แผง", "2026-07-31T03:00:00Z")]
LINKS = [{"child_unit_id": "u1", "parent_no": "BB-L01-C02", "parent_kind": "package", "recorded_at": "2026-10-24T03:00:00Z"},
         {"child_unit_id": "u3", "parent_no": "SUB-X", "parent_kind": "subassembly", "recorded_at": "2026-10-24T03:00:00Z"}]
BUNKS = [{"part_no": "BB-L01-C02", "bunk_no": "BB-L01-C02", "manifest": [{"no": 4, "position": "D", "address_seq": "01-E-234", "unit_no": "UA0123", "install_seq": 8}, {"no": 1, "position": "A", "address_seq": "01-E-235", "unit_no": "UA0124"}],
          "plan": {"shipment": "#BB04", "container_no": "CNTR-001"}}]
ARGS = {"plans": PLANS, "releases": RELEASES, "units": UNITS, "logs": LOGS, "ops": OPS, "links": LINKS, "bunks": BUNKS, "shipDates": {"#BB04": "2026-10-29"}, "today": "2026-11-30", "project": {"name": "Barrington Plaza"}}


@P
def test_build_sheet_rows(js):
    """TC-BS-001 ต่อที่อยู่: QR ↔ ที่อยู่ตามลำดับในหมายเหตุ · วันประกอบ / กระจก (จบงานแล้ว) / ลงบั้ง · บั้ง ตำแหน่ง ลำดับจาก manifest · ชิป + วันโหลด"""
    m = bs(js, "buildSheetModel", ARGS)
    r = {x["addr"]: x for x in m["rows"]}
    assert set(r) == {"01-E-234", "01-E-235", "01-E-236", "02-E-264"}          # 02-E-265 ยกเลิกด้วย Modify
    a = r["01-E-234"]
    assert (a["unit"], a["floor"], a["elev"], a["bunk"], a["pos"], a["seq"], a["asm"], a["glz"], a["bunked"], a["shipment"], a["load"], a["shipped"]) == \
        ("UA0123", "L1", "E", "BB-L01-C02", "D", 8, "2026-07-22", "2026-10-23", "2026-10-24", "#BB04", "2026-10-29", True)
    b = r["01-E-235"]
    assert (b["asm"], b["glz"], b["bunked"], b["bunk"], b["pos"], b["shipped"]) == ("2026-07-24", "", "", "BB-L01-C02", "A", False)   # กระจกยังไม่จบ · ยังไม่ลงบั้ง = บั้งตามแผน
    assert r["01-E-236"]["released"] is False and r["02-E-264"]["bunked"] == ""   # ลิงก์เข้าซับไม่ใช่ลงบั้ง


@P
def test_production_status_per_floor(js):
    """TC-BS-002 ต่อชั้น: ต้องผลิต / ปล่อย / ประกอบ / กระจก / แพ็ก / ส่ง + ยอดคงเหลือ (แบบ Production Status Report)
       Bal to … ทุกช่อง = ยอดต้องผลิต − ยอดของขั้นนั้น (ไฟล์จริง L5: Req 123 · Shipped 64 → Bal to Ship 59 · Glazed 117 → Bal to Glaze 6)"""
    st = {s["floor"]: s for s in bs(js, "buildSheetModel", ARGS)["status"]}
    assert [*st] == ["L1", "L2"]
    l1 = st["L1"]
    assert (l1["req"], l1["rel"], l1["balRel"], l1["asm"], l1["balAsm"], l1["glz"], l1["balGlz"], l1["pack"], l1["balPack"], l1["ship"], l1["balShip"]) == (3, 2, 1, 2, 1, 1, 2, 1, 2, 1, 2)
    assert l1["ros"] == "P-165" and (st["L2"]["req"], st["L2"]["rel"], st["L2"]["asm"]) == (1, 1, 1)


@B
def test_not_shipped_before_load_date(js):
    """TC-BS-003 วันโหลดยังไม่ถึง (วันนี้ก่อนวันโหลด) = ยังไม่นับว่าส่งแล้ว · ที่อยู่ "01-E-234" → ชั้น L1 ด้าน E"""
    m = bs(js, "buildSheetModel", {**ARGS, "today": "2026-10-28"})
    assert next(x for x in m["rows"] if x["addr"] == "01-E-234")["shipped"] is False
    # ลงบั้งหลังวันโหลดของชิป (SIM-A10035: ลงบั้ง 1 ธ.ค. แต่ #BB04 โหลด 29 ต.ค.) = ไม่ได้ไปกับชิปนั้น
    late = [{**l, "recorded_at": "2026-11-05T03:00:00Z"} if l["child_unit_id"] == "u1" else l for l in LINKS]
    m2 = bs(js, "buildSheetModel", {**ARGS, "links": late})
    assert next(x for x in m2["rows"] if x["addr"] == "01-E-234")["shipped"] is False
    assert bs(js, "addrInfo", "09-LO-248") == {"floor": "L9", "elev": "LO"}
    assert bs(js, "addrInfo", "P-178-UA2510A-1") == {"floor": "", "elev": ""}
    assert bs(js, "addrInfo", "L1-PMU-01") == {"floor": "L1", "elev": ""}          # SIM-A10035 แผง PMU 873 ที่อยู่
    # ลำดับในบั้ง (no) ไม่ใช่ลำดับติดตั้ง → ไม่มี install_seq = ว่าง
    assert next(x for x in bs(js, "buildSheetModel", ARGS)["rows"] if x["addr"] == "01-E-235")["seq"] is None


@R
def test_workbook(js):
    """TC-BS-004 Excel: ชีต Production Status + 1 ชีตต่อชั้น (L01 …) หัวคอลัมน์เดียวกับ Build Sheet เดิม"""
    sheets = bs(js, "workbookSheets", bs(js, "buildSheetModel", ARGS))
    assert [s["name"] for s in sheets] == ["Production Status", "L01", "L02"]
    l1 = [[v for v in r if v not in (None, "")] for r in sheets[1]["rows"]]
    assert l1[2][:4] == ["Address #", "Unit #", "Floor", "Elevation"] and l1[2][-3:] == ["Shipment Number", "NCR / Missing Material", "Comments"]
    assert [r[0] for r in l1[3:5]] == ["01-E-235", "01-E-234"]          # ★ 2026-12-04 เรียง Bunk # → Bunk Position (A ก่อน D)
    assert next(r for r in l1 if r[0] == "01-E-234") == ["01-E-234", "UA0123", "L01", "EAST", "BB-L01-C02", "D", 8, 1, "22-Jul-26", "23-Oct-26", "24-Oct-26", "29-Oct-26", "#BB04"]
    ps = [[v for v in r if v not in (None, "")] for r in sheets[0]["rows"]]
    assert ps[2][:4] == ["Level / area", "Release", "Unit Code", "Qty of Unit Req"]
    assert ps[3][:3] == ["L01", "P-165", "UA"] and ps[-1][0] == "TOTAL"


@R
def test_release_number_before_release(js):
    """TC-BS-005 ผู้ใช้ "เบอร์ไม่มี": ชั้นที่ยังไม่ปล่อยเลย (ปล่อย 0) ช่อง Release = เลขใบหลัก ไม่ใช่ว่าง"""
    plans = PLANS + [{"ro": "P-173", "status": "active", "units": [{"addr": "09-E-301", "unit": "UA0901"}, {"addr": "09-E-302", "unit": "UA0902"}]}]
    st = {s["floor"]: s for s in bs(js, "buildSheetModel", {**ARGS, "plans": plans})["status"]}
    assert (st["L9"]["ros"], st["L9"]["req"], st["L9"]["rel"]) == ("P-173", 2, 0)
    assert st["L1"]["ros"] == "P-165"                                          # ปล่อยแล้ว = เลขล็อต



@R
def test_sort_by_bunk_then_position(js):
    """TC-BS-010 ผู้ใช้ 2026-12-04 "สร้างให้เอง … แสดงเป็นตารางเลย": เรียง Bunk # → Bunk Position แบบไฟล์จริง · ไม่มีบั้ง = ท้าย (ชั้น → ที่อยู่)"""
    rows = [{"addr": "13-E-266", "floor": "L13", "bunk": "BB-L13-C04", "pos": "A"},
            {"addr": "13-E-265", "floor": "L13", "bunk": "BB-L13-C03", "pos": "D"},
            {"addr": "02-E-001", "floor": "L2", "bunk": "", "pos": ""},
            {"addr": "13-E-264", "floor": "L13", "bunk": "BB-L13-C03", "pos": "C"},
            {"addr": "01-E-009", "floor": "L1", "bunk": "", "pos": ""},
            {"addr": "13-N-254", "floor": "L13", "bunk": "BB-L13-C10", "pos": "A"}]
    got = [r["addr"] for r in bs(js, "sortRows", rows)]
    assert got == ["13-E-264", "13-E-265", "13-E-266", "13-N-254", "01-E-009", "02-E-001"]   # C10 หลัง C04 (เรียงเลขแบบธรรมชาติ)


@R
def test_gaps_report_blank_columns(js):
    """TC-BS-011 ช่องที่ระบบยังไม่มี → บอกผู้ใช้ว่าช่องไหนว่างกี่แถว (ลำดับติดตั้งยังไม่มีในระบบ = ว่างทุกแถว)"""
    m = bs(js, "buildSheetModel", ARGS)
    g = {x["key"]: x for x in bs(js, "buildSheetGaps", m["rows"])}
    assert g["seq"]["count"] < len(m["rows"]) or g["seq"]["all"]
    assert "elev" not in g                                       # ที่อยู่ 01-E-… อ่านด้านได้ทุกแถว
    assert bs(js, "elevName", "E") == "EAST" and bs(js, "elevName", "LO") == "LO"


@R
def test_suffix_letters_kept(js):
    """TC-BS-012 ผู้ใช้ 2026-12-04 "ABCD หายไปไหน": ไฟล์จริงชั้น L15 ที่อยู่ / Unit / บั้ง มีตัวอักษรท้าย (15-N-261A · UA1531A · BB-L15-C01A)
    → ระบบต้องเก็บตัวอักษรไว้ครบ ไม่ตัดทิ้ง · Bunk Position มาจากใบบั้ง · เรียง Bunk # → Position แบบไฟล์จริง"""
    args = {"plans": [{"ro": "P-300", "status": "active", "units": [
                {"addr": "15-N-261B", "unit": "UA1531B"}, {"addr": "15-N-261A", "unit": "UA1531A"}, {"addr": "15-N-262A", "unit": "UA1532A"}]}],
            "releases": [{"id": "r9", "release_order": "P-300", "qty": 3, "note": "ที่อยู่: 15-N-261A, 15-N-261B, 15-N-262A", "part_master": {"part_no": "UA1531A", "kind": "panel"}}],
            "bunks": [{"part_no": "BB-L15-C01A", "bunk_no": "BB-L15-C01A", "manifest": [{"address_seq": "15-N-261A", "position": "A"}, {"address_seq": "15-N-262A", "position": "B"}]},
                      {"part_no": "BB-L15-C01B", "bunk_no": "BB-L15-C01B", "manifest": [{"address_seq": "15-N-261B", "position": "A"}]}],
            "today": "2026-12-04", "project": {"code": "T"}}
    rows = bs(js, "buildSheetModel", args)["rows"]
    got = [(x["addr"], x["unit"], x["floor"], x["elev"], x["bunk"], x["pos"]) for x in rows]
    assert got == [("15-N-261A", "UA1531A", "L15", "N", "BB-L15-C01A", "A"),
                   ("15-N-262A", "UA1532A", "L15", "N", "BB-L15-C01A", "B"),
                   ("15-N-261B", "UA1531B", "L15", "N", "BB-L15-C01B", "A")]


@R
def test_auto_bunk_positions(js):
    """TC-BS-013 ผู้ใช้ 2026-12-04 "หมายถึงตำแหน่ง แผง ABCD": ยังไม่มีบั้งจริง → ระบบจัดให้ตามกฎ Build Sheet จริง
    ที่มา: Build sheet (BLDG B L09-L12) ชีต L09 — ลำดับติดตั้ง N 254-263 → E 264-307 → S 308-323 → W 201-247 → LO 248-253
    บั้งละ 4 ตำแหน่ง A-D: BB-L09-C01 = 09-N-254 A … · C03 = 262 A · 263 B · 09-E-264 C · 265 D · C18 = 09-S-322 A · 323 B · 09-W-201 C · 202 D"""
    import random
    addrs = [f"09-N-{n}" for n in range(254, 264)] + [f"09-E-{n}" for n in range(264, 308)] + [f"09-S-{n}" for n in range(308, 324)] \
        + [f"09-W-{n}" for n in range(201, 248)] + [f"09-LO-{n}" for n in range(248, 254)]
    assert len(addrs) == 123
    shuffled = addrs[:]; random.Random(7).shuffle(shuffled)
    args = {"plans": [{"ro": "P-173", "status": "active", "units": [{"addr": a, "unit": "UA0901"} for a in shuffled]}], "today": "2026-12-04", "project": {"code": "T"}}
    r = {x["addr"]: x for x in bs(js, "buildSheetModel", args)["rows"]}
    pick = lambda a: (r[a]["bunk"], r[a]["pos"], r[a]["seq"], r[a].get("autoBunk"))
    assert pick("09-N-254") == ("L09-C01", "A", 1, True)
    assert pick("09-N-263") == ("L09-C03", "B", 10, True) and pick("09-E-264") == ("L09-C03", "C", 11, True)
    assert pick("09-S-323") == ("L09-C18", "B", 70, True) and pick("09-W-201") == ("L09-C18", "C", 71, True)
    assert pick("09-LO-253") == ("L09-C31", "C", 123, True)                      # 123 แผง → 31 บั้ง (บั้งสุดท้าย 3 แผง)
    assert all(x["pos"] in "ABCD" for x in r.values())
    # บั้งจริงมีแล้ว → ใช้บั้งจริง ไม่จัดทับ
    args["bunks"] = [{"part_no": "BB-L09-C01", "bunk_no": "BB-L09-C01", "manifest": [{"address_seq": "09-N-254", "position": "D"}]}]
    r2 = {x["addr"]: x for x in bs(js, "buildSheetModel", args)["rows"]}
    assert (r2["09-N-254"]["bunk"], r2["09-N-254"]["pos"], r2["09-N-254"].get("autoBunk")) == ("BB-L09-C01", "D", None)
    assert (r2["09-N-255"]["bunk"], r2["09-N-255"]["pos"]) == ("L09-C01", "A")      # ที่เหลือจัดต่อจากแผงที่ยังไม่มีบั้ง


BLDG_B_SHEET = {"name": "L09", "rows": [
    ["Barrington Plaza", "", "", "", "", "", "", ""],
    ["BLDG B - Build Sheet", "", "", "", "", "", "", 4],
    [46000, "", "R1", "", "", "", "", ""],
    ["Address #", "Unit #", "Floor", "Elevation ", "Bunk #", "Bunk Position", "Install Sequence", "Unit QTY", "Unit Assembly (Date)", "Comment / Unique Unit ID"],
    ["09-N-254", "UA0928", "B09", "NORTH", "BB-L09-C01", "A", 1, 1, "", "CW-CORNER UNIT"],
    ["09-N-255", "UA0929", "B09", "NORTH", "BB-L09-C01", "B", 2, 1, "", "CW"],
    ["09-W-214", "UA0950", "B09", "WEST", "BB-L09-W03", "A", 84, 1, "", "CW"],
    ["15-N-261A", "UA1531A", "B15", "NORTH", "BB-L15-C01A", "A", 1, 1, "", ""],
    ["", "", "", "", "", "", "", ""]]}
TOWER_A_SHEET = {"name": "L02", "rows": [   # Tower A รุ่นเก่า: Unit # มาก่อน Address # · ไม่มี Install Sequence (QA/QC # เป็นที่อยู่)
    ["BLDG A - Build Sheet"], [45900, "", "R6"],
    ["Unit #", "Address #", "Elevation ", "Floor", "Bunk #", "Bunk Position", "QA/QC #", "Unit QTY"],
    ["UA2001", "02-LO-001", "WEST", "LEVEL 02", "BP-L02-LOB-C01", "A", "02-LO-001", 1]]}


@R
def test_parse_build_sheet_both_layouts(js):
    """TC-BS-014 ผู้ใช้ 2026-12-07 "Build Sheet ให้ลงไฟล์ excel": อ่านไฟล์ Build Sheet จริง 2 แบบ (จับคอลัมน์ตามชื่อหัว) · ชีตซ้ำใช้ชีตแรก"""
    dup = {"name": "L09 (2)", "rows": BLDG_B_SHEET["rows"]}
    p = bs(js, "parseBuildSheet", [BLDG_B_SHEET, TOWER_A_SHEET, dup, {"name": "Chart", "rows": [["x"]]}])
    assert p["title"] == "BLDG B - Build Sheet" and p["rev"] == "R1"
    assert p["skipped"] == ["Chart"] and p["dup"] == 4
    a = p["rows"]["09-N-254"]
    assert (a["unit"], a["bunk"], a["pos"], a["seq"], a["comment"], a["sheet"]) == ("UA0928", "BB-L09-C01", "A", 1, "CW-CORNER UNIT", "L09")
    o = p["rows"]["02-LO-001"]
    assert (o["unit"], o["bunk"], o["pos"], o["seq"]) == ("UA2001", "BP-L02-LOB-C01", "A", None)   # ไม่มีคอลัมน์ Install Sequence
    assert p["rows"]["15-N-261A"]["bunk"] == "BB-L15-C01A"


@R
def test_imported_sheet_priority(js):
    """TC-BS-015 ลำดับความสำคัญ: บั้งจริง (ใบบั้ง / สแกน) > ไฟล์ Build Sheet ที่นำเข้า > จัดอัตโนมัติ · ที่อยู่ที่มีแต่ในไฟล์ = แถว sheetOnly"""
    p = bs(js, "parseBuildSheet", [BLDG_B_SHEET])
    args = {"plans": [{"ro": "P-173", "status": "active", "units": [{"addr": a, "unit": "UA0900"} for a in ("09-N-254", "09-N-255", "09-W-214", "09-N-256")]}],
            "bunks": [{"part_no": "BB-L09-C09", "bunk_no": "BB-L09-C09", "manifest": [{"address_seq": "09-N-255", "position": "C"}]}],
            "sheet": p, "today": "2026-12-07", "project": {"code": "T"}}
    r = {x["addr"]: x for x in bs(js, "buildSheetModel", args)["rows"]}
    src = lambda a: (r[a]["bunk"], r[a]["pos"], r[a]["seq"], bool(r[a].get("fromSheet")), bool(r[a].get("autoBunk")))
    assert src("09-N-254") == ("BB-L09-C01", "A", 1, True, False) and r["09-N-254"]["comment"] == "CW-CORNER UNIT"
    assert src("09-N-255") == ("BB-L09-C09", "C", 2, False, False)          # ใบบั้งจริงชนะ · ลำดับติดตั้งเอาจากไฟล์
    assert src("09-W-214") == ("BB-L09-W03", "A", 84, True, False)
    assert src("09-N-256")[3:] == (False, True)                              # ไม่มีในไฟล์ → จัดอัตโนมัติ
    assert r["15-N-261A"]["sheetOnly"] is True and r["15-N-261A"]["floor"] == "L15"
    g = {x["key"]: x["count"] for x in bs(js, "buildSheetGaps", list(r.values()))}
    assert g["sheet"] == 3 and g["sheetOnly"] == 1 and g["auto"] == 1


@R
def test_packing_boxes_from_build_sheet(js):
    """TC-BS-016 ผู้ใช้ 2026-12-07 "แพ็กกิ้ง (Packing) แอพทำให้เลย ตาม Bunk Position":
    1 Bunk # = 1 บั้งแผง · รายการเรียง A B C D · บั้ง / แผงที่มีในตารางแพ็กกิ้งแล้วไม่แตะ"""
    rows = [{"addr": "09-N-255", "unit": "UA0929", "floor": "L9", "elev": "N", "bunk": "BB-L09-C01", "pos": "B", "seq": 2},
            {"addr": "09-N-254", "unit": "UA0928", "floor": "L9", "elev": "N", "bunk": "BB-L09-C01", "pos": "A", "seq": 1},
            {"addr": "09-E-264", "unit": "UA0901", "floor": "L9", "elev": "E", "bunk": "BB-L09-C03", "pos": "C", "seq": 11},
            {"addr": "09-N-263", "unit": "UA0923", "floor": "L9", "elev": "N", "bunk": "BB-L09-C03", "pos": "B", "seq": 10},
            {"addr": "09-W-214", "unit": "UA0911", "floor": "L9", "elev": "W", "bunk": "BB-L09-W03", "pos": "A", "seq": 84},
            {"addr": "09-S-310", "unit": "UA0925", "floor": "L9", "elev": "S", "bunk": "L09-C15", "pos": "A", "seq": 57, "autoBunk": True},
            {"addr": "09-S-311", "unit": "UA0926", "floor": "L9", "elev": "S", "bunk": "", "pos": ""}]          # ไม่มีบั้ง = ข้าม
    cur = [{"box_no": "BB-09-W03", "kind": "panel", "items": []},                                           # บั้งเปล่าชื่อใกล้เคียงของ BB-L09-W03 → ใส่แผงในชื่อเดิม ไม่สร้างซ้ำ (2026-12-07)
           {"box_no": "BB-L09-C99", "kind": "panel", "items": [{"item": "UA0923", "pos": "D", "addr": "09-N-263"}]}]   # แผงนี้อยู่ในบั้งอื่นแล้ว
    r = js("boxesFromBuild", rows, cur, m="pf")
    got = [(b["box_no"], b["kind"], b["level"], b["location"], [(i["pos"], i["addr"], i["item"], i["qty"]) for i in b["items"]]) for b in r["boxes"]]
    assert got == [("BB-09-W03", "panel", "L09", "WEST", [("A", "09-W-214", "UA0911", 1)]),
                   ("BB-L09-C01", "panel", "L09", "NORTH", [("A", "09-N-254", "UA0928", 1), ("B", "09-N-255", "UA0929", 1)]),
                   ("BB-L09-C03", "panel", "L09", "EAST", [("C", "09-E-264", "UA0901", 1)]),
                   ("L09-C15", "panel", "L09", "SOUTH", [("A", "09-S-310", "UA0925", 1)])]
    assert r["panels"] == 5 and r["auto"] == 1 and r["skippedPanels"] == 1 and r["skippedBoxes"] == []


@R
def test_saved_packing_feeds_build_sheet(js):
    """TC-BS-017 บั้งที่บันทึกในตารางแพ็กกิ้งแล้ว → Build Sheet ใช้บั้ง / ตำแหน่งนั้น (ชนะไฟล์ที่นำเข้า และการจัดอัตโนมัติ)"""
    p = bs(js, "parseBuildSheet", [BLDG_B_SHEET])
    args = {"plans": [{"ro": "P-173", "status": "active", "units": [{"addr": a, "unit": "UA0900"} for a in ("09-N-254", "09-N-255", "09-N-256")]}],
            "packing": [{"box_no": "BB-L09-C01", "ship": "#BB09", "items": [{"item": "UA0900", "pos": "D", "addr": "09-N-254"}]}],
            "sheet": p, "shipDates": {"#BB09": "2026-11-01"}, "today": "2026-12-07", "project": {"code": "T"}}
    r = {x["addr"]: x for x in bs(js, "buildSheetModel", args)["rows"]}
    assert (r["09-N-254"]["bunk"], r["09-N-254"]["pos"], r["09-N-254"]["seq"], r["09-N-254"].get("fromPacking"), r["09-N-254"]["shipment"]) == ("BB-L09-C01", "D", 1, True, "#BB09")
    assert r["09-N-255"].get("fromSheet") is True and r["09-N-256"].get("autoBunk") is True


@R
def test_panel_size_into_packing(js):
    """TC-BS-018 ผู้ใช้ 2026-12-07 "ทำไมไม่มีขนาด": ขนาดแผง (BOM แผงของใบหลัก w × h) → แถว Build Sheet → บั้งที่สร้าง
    + เติมช่องกว้าง / สูง ที่ยังว่างของบั้งที่บันทึกไปแล้ว (ที่พิมพ์เองไม่ทับ) · แผงที่ไม่มีขนาดบอกใน noSize"""
    args = {"plans": [{"ro": "P-173", "status": "active", "bom": {"panels": {"UA0928": {"w": 1520, "h": 3810}, "UA0929": {}}},
                       "units": [{"addr": "09-N-254", "unit": "UA0928"}, {"addr": "09-N-255", "unit": "UA0929"}]}], "project": {"code": "T"}}
    m = bs(js, "buildSheetModel", args)
    r = {x["addr"]: x for x in m["rows"]}
    assert (r["09-N-254"]["w"], r["09-N-254"]["h"]) == (1520, 3810) and "w" not in r["09-N-255"]
    assert m["noSize"] == ["UA0929"]
    bx = js("boxesFromBuild", m["rows"], [], m="pf")["boxes"]
    assert [(i["item"], i["w"], i["h"]) for b in bx for i in b["items"]] == [("UA0928", 1520, 3810), ("UA0929", None, None)]
    cur = [{"box_no": "BB-L09-C01", "items": [{"item": "UA0928", "w": None, "h": None}, {"item": "ua 0928", "w": 1500, "h": None}, {"item": "UA0929", "w": None, "h": None}]},
           {"box_no": "X", "items": [{"item": "UA0928", "w": 1520, "h": 3810}]}]
    f = js("fillSizes", cur, m["sizes"], m="pf")
    assert f["n"] == 2
    assert [(i["w"], i["h"]) for i in f["boxes"][0]["items"]] == [(1520, 3810), (1500, 3810), (None, None)]
    assert f["boxes"][0].get("_dirty") is True and not f["boxes"][1].get("_dirty")


def test_build_sheet_panel_moves(js):
    """TC-BS-019 ผู้ใช้ 2026-12-07 "บางทีก็มีการย้ายบั้ง … ย้ายสลับแผง ย้ายแผง": Build Sheet Rev ใหม่ให้แผงอยู่คนละบั้งกับในตาราง
    → moves (สลับ 2 แผงระหว่างบั้ง + ย้ายไปบั้งใหม่) · applyMoves ถอดจากบั้งเดิม ใส่บั้งปลายทาง (ขนาดที่กรอกไว้ตามไปด้วย) · ชื่อเทียบ (LOB) ไม่นับว่าย้าย"""
    cur = [{"box_no": "BB-L09-C01", "items": [{"addr": "09-N-1", "item": "U1", "pos": "A", "w": 1500}, {"addr": "09-N-2", "item": "U2", "pos": "B"}]},
           {"box_no": "BB-L09-C02", "items": [{"addr": "09-N-3", "item": "U3", "pos": "A"}]},
           {"box_no": "BB-L09-LOB-C01", "items": [{"addr": "09-L-1", "item": "U9", "pos": "A"}]}]
    rows = [{"addr": "09-N-1", "unit": "U1", "bunk": "BB-L09-C02", "pos": "B"},
            {"addr": "09-N-2", "unit": "U2", "bunk": "BB-L09-C01", "pos": "B"},
            {"addr": "09-N-3", "unit": "U3", "bunk": "BB-L09-C01", "pos": "A"},
            {"addr": "09-L-1", "unit": "U9", "bunk": "BB-LOB-L09-C01", "pos": "A"},
            {"addr": "09-N-4", "unit": "U4", "bunk": "BB-L09-C09", "pos": "A"}]
    r = js("boxesFromBuild", rows, cur, m="pf")
    assert sorted((x["addr"], x["from"], x["to"]) for x in r["moves"]) == [("09-N-1", "BB-L09-C01", "BB-L09-C02"), ("09-N-3", "BB-L09-C02", "BB-L09-C01")]
    assert [b["box_no"] for b in r["boxes"]] == ["BB-L09-C09"]
    cur[1]["items"].append({"addr": "09-N-5", "item": "U5", "pos": "B"})
    mv = js("applyMoves", cur, r["moves"] + [{"addr": "09-N-5", "unit": "U5", "pos": "A", "from": "BB-L09-C02", "to": "BB-L10-C01"}], m="pf")
    by = {b["box_no"]: b for b in mv["boxes"]}
    assert [(i["addr"], i["pos"]) for i in by["BB-L09-C01"]["items"]] == [("09-N-3", "A"), ("09-N-2", "B")]
    assert [(i["addr"], i["pos"], i.get("w")) for i in by["BB-L09-C02"]["items"]] == [("09-N-1", "B", 1500)]
    assert [i["addr"] for i in by["BB-L10-C01"]["items"]] == ["09-N-5"] and by["BB-L10-C01"]["_new"] and mv["made"] == 1
    assert not by["BB-L09-LOB-C01"].get("_dirty")


@P
def test_build_sheet_fills_empty_pdf_bunks(js):
    """TC-BS-020 ผู้ใช้ 2026-12-07 "นำเข้า Build Sheet แล้ว Packing ไม่สร้าง": ลง CNTR PDF ก่อน = บั้งเปล่า (มีชิป / ตู้ ไม่มีแผง)
    → ① ต้องสร้างแผงให้บั้งนั้น (บั้งเปล่าไม่นับว่ามีแล้ว) · mergeBoxes ใส่แผง + เป็นบั้งแผง โดยชิป / ตู้เดิมอยู่ครบ · บั้งที่มีแผงแล้วยังข้ามเหมือนเดิม"""
    cur = [{"box_no": "BB-L01-C01", "kind": "loose", "ship": "#BB04", "cntr": "CNTR-004", "items": []},
           {"box_no": "BB-L01-C02", "kind": "panel", "ship": "#BB04", "cntr": "CNTR-004", "items": [{"addr": "01-N-231", "item": "UA0120", "pos": "A"}]}]
    rows = [{"addr": "01-N-227", "unit": "UA0117", "bunk": "BB-L01-C01", "pos": "A", "floor": "L01", "elev": "N"},
            {"addr": "01-N-228", "unit": "UA0118", "bunk": "BB-L01-C01", "pos": "B", "floor": "L01", "elev": "N"},
            {"addr": "01-N-232", "unit": "UA0121", "bunk": "BB-L01-C02", "pos": "B", "floor": "L01", "elev": "N"}]
    r = js("boxesFromBuild", rows, cur, m="pf")
    assert [b["box_no"] for b in r["boxes"]] == ["BB-L01-C01"] and r["skippedPanels"] == 1
    m = js("mergeBoxes", cur, r["boxes"], m="pf")
    b = next(x for x in m["boxes"] if x["box_no"] == "BB-L01-C01")
    assert (b["kind"], b["ship"], b["cntr"], [i["item"] for i in b["items"]]) == ("panel", "#BB04", "CNTR-004", ["UA0117", "UA0118"])


@R
def test_sheet_elevation_wins_over_address(js):
    """TC-BS-019 ผู้ใช้ 2026-12-07 ทดลองลงข้อมูล Packing List จริง: บั้งล็อบบี้ 02-LO-248 ได้ด้าน "LO" (เดาจากที่อยู่)
    แต่ไฟล์ Build Sheet คอลัมน์ Elevation = NORTH → ใช้ค่าในไฟล์ · บั้งที่สร้างได้ location NORTH"""
    p = bs(js, "parseBuildSheet", [TOWER_A_SHEET])
    assert p["rows"]["02-LO-001"]["elev"] == "WEST"
    args = {"plans": [{"ro": "P-1", "status": "active", "units": [{"addr": "02-LO-001", "unit": "UA2001"}, {"addr": "02-LO-002", "unit": "UA2002"}]}],
            "sheet": p, "today": "2026-12-07", "project": {"code": "T"}}
    r = {x["addr"]: x for x in bs(js, "buildSheetModel", args)["rows"]}
    assert r["02-LO-001"]["elev"] == "W"        # จากไฟล์
    assert r["02-LO-002"]["elev"] == "LO"       # ไม่มีในไฟล์ → เดาจากที่อยู่เหมือนเดิม
    box = js("boxesFromBuild", [r["02-LO-001"]], [], m="pf")["boxes"][0]
    assert box["location"] == "WEST"

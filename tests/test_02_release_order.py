"""TC-RO — เลข Release / เลขล็อต / ใบปะหน้า

ที่มาของผลที่คาด: หมายเหตุในโค้ด "P-9 = P-09 = P-009 เลขเดียวกัน" · ล็อต = P-142.1 / .2 · R6 (2026-11-12) เก็บรหัสโปรเจคเต็ม
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


@P
@pytest.mark.parametrize("tid,raw,exp", [
    ("TC-RO-001", "7", "P-007"),
    ("TC-RO-002", "p-12", "P-012"),
    ("TC-RO-003", "P-12 (A)", "P-012 (A)"),
    ("TC-RO-004", "P 9", "P-009"),
    ("TC-RO-005", " p-0009 ", "P-009"),
])
def test_normalize_ro(js, tid, raw, exp):
    assert js("normalizeRO", raw) == exp, tid


@B
@pytest.mark.parametrize("tid,raw,exp", [
    ("TC-RO-006", "", ""),
    ("TC-RO-007", None, ""),
    ("TC-RO-008", "P-1234", "P-1234"),      # เกิน 3 หลัก ไม่ตัด
    ("TC-RO-009", "0", "P-000"),
])
def test_normalize_ro_edges(js, tid, raw, exp):
    assert js("normalizeRO", raw) == exp, tid


@N
def test_normalize_ro_non_release_text_kept(js):
    """TC-RO-010 ข้อความที่ไม่ใช่เลข Release → คืนตามเดิม (ตัวพิมพ์ใหญ่) ไม่แต่งเป็น P-xxx"""
    assert js("normalizeRO", "abc") == "ABC"


@P
def test_ro_key_same_number_same_key(js):
    """TC-RO-011 P-9 = P-09 = P-009 (กันสร้างใบซ้ำ)"""
    keys = js.steps([{"fn": "roKey", "args": [x]} for x in ("P-9", "P-09", "P-009", "p - 009")])
    assert len(set(keys)) == 1, keys


@P
@pytest.mark.parametrize("tid,a,b,same", [
    ("TC-RO-012", "P-002.01", "P-2.1", True),
    ("TC-RO-013", "P-002.1", "P-002.10", False),
    ("TC-RO-014", "P-002", "P-020", False),
    ("TC-RO-015", "P-002 (A)", "P-2(A)", True),
    ("TC-RO-016", "P-002 (A)", "P-002", False),
])
def test_ro_key_compare(js, tid, a, b, same):
    ka, kb = js.steps([{"fn": "roKey", "args": [a]}, {"fn": "roKey", "args": [b]}])
    assert (ka == kb) is same, (tid, ka, kb)


@P
@pytest.mark.parametrize("tid,ro,exp", [
    ("TC-RO-020", "P-002", 0),
    ("TC-RO-021", "P-002.3", 3),
    ("TC-RO-022", "P-002.03", 3),
    ("TC-RO-023", "P-002.12", 12),
    ("TC-RO-024", "", 0),
])
def test_lot_of(js, tid, ro, exp):
    assert js("lotOf", ro) == exp, tid


@P
@pytest.mark.parametrize("tid,lot,plan,exp", [
    ("TC-RO-030", "P-002.1", "P-002", True),
    ("TC-RO-031", "P-2.1", "P-002", True),
    ("TC-RO-032", "P-002", "P-002", True),
])
def test_in_plan_true(js, tid, lot, plan, exp):
    assert js("inPlan", lot, plan) is exp, tid


@R
@N
@pytest.mark.parametrize("tid,lot,plan", [
    ("TC-RO-033", "P-020.1", "P-002"),     # เลขขึ้นต้นเหมือนกัน แต่คนละใบ
    ("TC-RO-034", "P-0021", "P-002"),
    ("TC-RO-035", "", "P-002"),
    ("TC-RO-036", "ABC", "P-002"),
])
def test_in_plan_false(js, tid, lot, plan):
    assert js("inPlan", lot, plan) is False, tid


@P
@pytest.mark.parametrize("tid,plan,lots,exp", [
    ("TC-RO-040", "P-002", [], "P-002.1"),
    ("TC-RO-041", "P-002", [{"no": "P-002.1"}, {"no": "P-002.2"}], "P-002.3"),
    ("TC-RO-042", "P-002", [{"no": "P-002.1"}, {"no": "P-002.3"}], "P-002.2"),     # ใช้เลขที่ว่าง
    ("TC-RO-043", "P-002 (A)", [{"no": "P-002.1"}], "P-002.2"),
    ("TC-RO-044", "2", [], "P-002.1"),
])
def test_next_lot_no(js, tid, plan, lots, exp):
    assert js("nextLotNo", plan, lots) == exp, tid


# ── ใบปะหน้า ──
@P
def test_split_release_production(js):
    """TC-RO-050"""
    r = js("splitRelease", "A10042- P-002", m="order")
    assert (r["project"], r["ro"]) == ("A10042", "P-002")


@P
def test_split_release_modify(js):
    """TC-RO-051 ใบ Modify: A10035 - M-060"""
    r = js("splitRelease", "A10035 - M-060", m="order")
    assert (r["project"], r["ro"], r["mNo"], r["mVer"]) == ("A10035", "", 60, "M-060")


@R
def test_split_release_keeps_full_project_code(js):
    """TC-RO-052 (R6 2026-11-12) A10035-AU ต้องเก็บรหัสเต็มไว้ ไม่ปนกับ -US"""
    r = js("splitRelease", "A10035-AU- P-069", m="order")
    assert (r["project"], r["full"], r["ro"]) == ("A10035", "A10035-AU", "P-069")


@B
def test_split_release_ro_only(js):
    """TC-RO-053 มีแต่เลขใบ"""
    r = js("splitRelease", "P-69", m="order")
    assert (r["project"], r["ro"]) == ("", "P-069")


@N
@pytest.mark.parametrize("tid,raw", [("TC-RO-054", ""), ("TC-RO-055", "ไม่ใช่เลขใบ"), ("TC-RO-056", None)])
def test_split_release_garbage(js, tid, raw):
    r = js("splitRelease", raw, m="order")
    assert (r["project"], r["ro"]) == ("", ""), tid


@P
def test_addr_note_round_trip(js):
    """TC-RO-060 ที่อยู่แผงเก็บในหมายเหตุ แล้วอ่านกลับได้ครบ (ตัวพิมพ์ใหญ่)"""
    note = js("addrNote", ["25-E-301", "25-e-302"])
    assert js("addrsFromNote", "ใบ: ASSEMBLY · " + note) == ["25-E-301", "25-E-302"]


@N
def test_addrs_from_note_without_tag(js):
    """TC-RO-061"""
    assert js("addrsFromNote", "หมายเหตุทั่วไป 25-E-301") == []
    assert js("addrsFromNote", None) == []


@P
@pytest.mark.parametrize("tid,item,exp", [
    ("TC-RO-070", {"code": "MTG01-5001", "d": "MARKING DRAWING TYPE 1"}, "panel"),
    ("TC-RO-071", {"code": "MSA101-5001", "d": "ASSEMBLY"}, "sub"),
    ("TC-RO-072", {"code": "SA01-001", "d": ""}, "sub"),
    ("TC-RO-073", {"code": "MFA183-5001 A", "d": "MULLION"}, "part"),
    ("TC-RO-074", {"code": "X-1", "d": "SUB-ASSEMBLY"}, "sub"),
    ("TC-RO-075", {"code": "UA0901", "d": "UNIT ASSEMBLY"}, "panel"),             # ★ 2026-12-01 replay A10035 P-173
    ("TC-RO-076", {"code": "FT01-2-23F", "d": "PANEL ASSEMBLY"}, "panel"),        # A10040
    ("TC-RO-077", {"code": "FT06-015KP", "d": "PANEL ASSEMBLY ( EAST )"}, "panel"),  # A10038
    ("TC-RO-078", {"code": "DA01-260S-01", "d": "3MM THK ALUM PANEL"}, "part"),   # แผ่นอะลูมิเนียม ≠ แผง
    ("TC-RO-079", {"code": "SABL02-1201", "d": "UHPC VERTICAL SUPPORT"}, "sub"),
])
def test_order_item_kind(js, tid, item, exp):
    assert js("orderItemKind", item, m="order") == exp, tid


@P
def test_order_kinds_mode(js):
    """TC-RO-080..082 ผู้ใช้ 2026-11-17: ดูจากใบปะหน้าว่ารอบนี้เป็นแผง / ซับ / พาร์ท แล้วเลือกให้เอง"""
    panel = {"items": [{"code": "MTG01-5001", "d": "MARKING DRAWING"}, {"code": "MFA1", "d": "MULLION"}]}
    items = {"items": [{"code": "MSA101-5001", "d": "ASSEMBLY"}, {"code": "MFA1", "d": "MULLION"}]}
    assert js("orderKinds", panel, m="order") == {"panel": 1, "sub": 0, "part": 1, "mat": 0, "mode": "panel"}
    assert js("orderKinds", items, m="order") == {"panel": 0, "sub": 1, "part": 1, "mat": 0, "mode": "items"}
    assert js("orderKinds", {"items": []}, m="order")["mode"] is None
    assert js("orderKinds", None, m="order")["mode"] is None


MOD_HEAD = [
    ["Little National Hotel Adelaide (A10038-AU)"],
    ["Release for Modification", None, None, None, None, None, None, " "],
    ["Attention :", None, "X", None, "  ( For Action )                           RELEASE :", None, "A10038-M-048"],
]


@R
def test_modify_sheet_qty_sets_header(js):
    """TC-RO-090 replay A10038 M-048 (2026-12-01): หัวคอลัมน์ "Qty/Sets" — เดิมอ่านได้ 0 รายการ"""
    grid = MOD_HEAD + [
        ["In Reference to the Production Release No.", None, None, None, " P-067"],
        ["Item", "Part No.", None, "Description", None, "Qty/Sets", "Remarks"],
        [1, "FT01A-002S", None, "PANEL ASSEMBLY", None, 1],
        [2, "FT01A-004S", None, "PANEL ASSEMBLY", None, 4, "Rev.A"],
    ]
    o = js("fromGrid", grid, "A10038-M-048.xls", m="order")
    assert o["kind"] == "modify" and o["refRo"] == "P-067"
    assert [(x["code"], x["qty"], x.get("rev")) for x in o["items"]] == [("FT01A-002S", 1, None), ("FT01A-004S", 4, "A")]


@R
def test_modify_sheet_ref_from_items(js):
    """TC-RO-091 replay A10038 M-009: ช่องอ้างถึงเป็น "REF." (ว่าง) → ไม่ใช่เลขใบ · ใช้ "(Ref.P-003)" ในรายการแทน"""
    grid = MOD_HEAD + [
        ["In Reference to the Production Release No.", None, None, None, "REF."],
        ["Item", "Part No.", None, "Description", None, "Qty", "Remarks"],
        [1, "GL102-VMU-001", None, "30 mm THK DGU GLASS (Ref.P-003)", None, None],
        [2, "GL102A-VMU-001", None, "24 mm THK DGU GLASS (Ref.P-009)", None, None],
    ]
    o = js("fromGrid", grid, "A10038-M-009.xls", m="order")
    assert o["refRo"] == "P-003, P-009"


@N
def test_modify_sheet_empty_ref(js):
    """TC-RO-092 ช่องอ้างถึง "REF.-" และรายการไม่มี Ref = ไม่มีเลขใบ (เดิมได้ "REF.-")"""
    grid = MOD_HEAD + [
        ["In Reference to the Production Release No.", None, None, None, "REF.-"],
        ["Item", "Part No.", None, "Description", None, "Qty", "Remarks"],
        [1, "X1-001", None, "BRACKET", None, 2],
    ]
    assert js("fromGrid", grid, "M.xls", m="order").get("refRo") in (None, "")


@R
@pytest.mark.parametrize("tid,item,exp", [
    ("TC-RO-095", {"code": "A10035-TW-INV-M05", "d": "TAKE OFF EXTRUSION"}, "mat"),     # ★ 2026-12-01 ใบสั่งวัตถุดิบ
    ("TC-RO-096", {"code": "A10040-TW-GL01", "d": "GLASS TAKE OFF"}, "mat"),
    ("TC-RO-097", {"code": "A10035-'TW-INV-B23", "d": "TAKE OFF NYLON SHEET"}, "mat"),
    ("TC-RO-098", {"code": "A10041", "d": "TAKE OFF FASTENER"}, "mat"),
    ("TC-RO-099", {"code": "FA01-350 A", "d": "3mmt.ALUMINUMSHEET"}, "part"),
])
def test_order_item_take_off(js, tid, item, exp):
    assert js("orderItemKind", item, m="order") == exp, tid


@R
def test_order_take_off_only_sheet(js):
    """TC-RO-100 ใบสั่งวัตถุดิบล้วน = ไม่เลือกโหมด · เทียบกับใบ = สถานะ mat (ไม่ใช่ "ยังไม่อยู่ในใบ")"""
    o = {"items": [{"code": "A10035-TW-INV-M05", "d": "TAKE OFF EXTRUSION", "qty": 1}, {"code": "A10035-TW-INV-B05", "d": "TAKE OFF GASKET", "qty": 1}]}
    assert js("orderKinds", o, m="order") == {"panel": 0, "sub": 0, "part": 0, "mat": 2, "mode": None}
    need = {"panels": [], "subs": [], "parts": [], "hw": [], "glass": [], "other": []}
    assert [x["status"] for x in js("compareOrder", o, need, m="order")] == ["mat", "mat"]


@R
def test_modify_sheet_sets_header(js):
    """TC-RO-093 replay A10038 M-070..082: หัวคอลัมน์จำนวน "Sets" """
    grid = MOD_HEAD + [
        ["In Reference to the Production Release No.", None, None, None, "P-077"],
        ["Item", "Part No.", None, "Description", None, "Sets", "Remarks"],
        [1, "UA01-001", None, "DOOR PANEL", None, 17, "Rev.A"],
    ]
    o = js("fromGrid", grid, "A10038-M-070.xls", m="order")
    assert [(x["code"], x["qty"], x.get("rev")) for x in o["items"]] == [("UA01-001", 17, "A")]


# ───────── เล่นซ้ำ Release / Modify จริงทุกโปรเจค 2026-12-02 (ผู้ใช้: "ลงข้อมูล release ครบ modify ครบ ปล่อยงานครบไหม ลองทดสอบทั้งหมด") ─────────
def _sheet(ro, rows, head=("Item", "Part No.", None, "Description", None, "Qty", "UNIT")):
    return [["US GILEAD NRC 331 - (A10036)"], ["Release for Production / Order"],
            ["Attention :", None, "SATANEE", None, "  ( For Action )                 RELEASE :", None, ro],
            ["Location / Zone :", None, "CARE PACKET"], list(head)] + rows + [["NOTE :", None, "CARE PACKET"], ["Issued By  :  ", None, "ARTIT"]]


@R
def test_part_no_header_spans_two_columns(js):
    """TC-RO-110 A10036 P-095 / A10037 M-013: หัว "Part No." อยู่คอลัมน์ B แต่เบอร์อยู่ C (.xls ไม่เก็บการรวมเซลล์) — เดิมได้ 0 รายการ "ไม่มี Part No." ทุกแถว"""
    g = _sheet("A10036-P-095", [[1, None, "AN01-1003-01", "ANCHOR FIST", None, 5, "PCS"], [2, None, "AN01-1004-01", "ANCHOR FIST", None, 5, "PCS"]])
    o = js("fromGrid", g, "P-095.xls", m="order")
    assert [(x["code"], x["qty"], x["d"]) for x in o["items"]] == [("AN01-1003-01", 5, "ANCHOR FIST"), ("AN01-1004-01", 5, "ANCHOR FIST")]
    assert not any("ไม่มี Part No." in w for w in o["warn"])


@R
def test_part_no_normal_column_unchanged(js):
    """TC-RO-111 ใบปกติ (เบอร์อยู่ใต้หัวพอดี) อ่านเหมือนเดิม · ช่องถัดไปที่มีหัวของตัวเองไม่ถูกยืมมา"""
    g = _sheet("A10035- P-069", [[1, "UA1201", None, "UNIT ASSEMBLY", None, 9, "SET"], [2, None, None, "NO CODE", None, 1, ""]], head=("Item", "Part No.", None, "Description", None, "Qty", "Remarks"))
    o = js("fromGrid", g, "A10035-P-069.xls", m="order")
    assert [(x["code"], x["qty"]) for x in o["items"]] == [("UA1201", 9)]
    assert any("แถว Item 2: ไม่มี Part No." in w for w in o["warn"])


@R
def test_merge_multi_sheet_release(js):
    """TC-RO-112 51 / 1,347 ไฟล์มีหลายชีต (SH-1 / SH-2 …) — เดิมอ่านแค่ชีตแรก (A10035 P-142 8 ชีต 154 รายการ อ่านได้ 20) → รวมทุกชีต
       หัวใบ = ชีตที่เลขใบตรงชื่อไฟล์ (P-101: ชีต 1-3 หัวกระดาษเขียน P-096 ที่ก็อปฟอร์มมา) · แถวซ้ำทุกช่อง (ชีตก็อป) นับครั้งเดียว"""
    s1 = js("fromGrid", _sheet("A10035- P-096", [[1, "UA1201", None, "UNIT", None, 9, "SET"], [2, "UA1202", None, "UNIT", None, 26, "SET"]]), "A10035-P-101.XLS", m="order")
    s2 = js("fromGrid", _sheet("A10035- P-101", [[89, "UA1421", None, "UNIT", None, 3, "SET"], [2, "UA1202", None, "UNIT", None, 26, "SET"]]), "A10035-P-101.XLS", m="order")
    o = js("mergeOrderSheets", [{**s1, "sheet": "form-01"}, {**s2, "sheet": "form-04"}], "A10035-P-101.XLS", m="order")
    assert o["ro"] == "P-101" and o["sheets"] == 2
    assert [(x["code"], x["qty"]) for x in o["items"]] == [("UA1201", 9), ("UA1202", 26), ("UA1421", 3)]
    assert any("form-01" in w and "P-096" in w for w in o["warn"])


@B
def test_merge_single_sheet_passthrough(js):
    """TC-RO-113 ชีตเดียว = เหมือนเดิม (ไม่มีช่อง sheets / sheet ติดมา)"""
    s1 = js("fromGrid", _sheet("A10035- P-069", [[1, "UA1201", None, "UNIT", None, 9, "SET"]]), "A10035-P-069.xls", m="order")
    o = js("mergeOrderSheets", [{**s1, "sheet": "form-01"}], "A10035-P-069.xls", m="order")
    assert "sheet" not in o and "sheets" not in o and o["items"] == s1["items"]

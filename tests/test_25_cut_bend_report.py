"""TC-CB — รายงาน Daily Cutting & Bending จากการสแกน QR (แทนไฟล์ทำมือบน Y:)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-02: เลือก "Daily Cutting & Bending" หลังดูรายงานบนไดร์ฟ Production
- ไฟล์จริง Y:\\A10035-US-Barrington Pacific\\Daily Cutting & Bending Report\\Machining  Daily Report Tower A & B.xlsx
  ชีต "P-038 (ANCHORS L2-7)": Item │ Part No. │ Re'qy Q'ty │ Length │ (Weight/M) │ Weight Total │ วัน (Pcs │ Kg.) … │ Total PCS. │ Total Kg. │ Balance Machine
  AN04-001A 588 ชิ้น × 203.20 มม. × 11.747 กก./ม. = 1,403.55 กก. · ทำครบ Balance 0 · ชีต M-003 ยังไม่ทำ: Total 0 / Re'qy 12 → Balance -12
- Summary Cutting & Bending Report: Q'ty Required / Q'ty Finish / Balance / % Completion / DONE ต่อ Release
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


def cb(js, fn, *args):
    return js(fn, *args, m="cb")


def rel(id_, ro, code, qty, ln, kg, note="", kind="part", cancelled=None, date="2025-05-20T03:00:00Z"):
    return {"id": id_, "release_order": ro, "qty": qty, "length_mm": ln, "unit_weight": kg, "note": note, "release_date": date,
            "mod_cancelled_at": cancelled, "part_master": {"part_no": code, "kind": kind}}


def log(rid, op, qty, at, status="finished"):
    """แถวสแกนรูปเดียวกับ getScanLogsBetween (report_logs) จริง"""
    return {"release_id": rid, "operation": {"name": op}, "quantity": qty, "scanned_at": at, "status": status}


KG = 203.2 / 1000 * 11.747               # กก./ชิ้น ของ AN04-001A (ค่าเต็ม เหมือนสูตรในไฟล์เดิม)
RELS = [
    rel("r1", "P-038", "AN04-001A", 588, 203.2, KG, "ใบ: CUTTING"),
    rel("r2", "P-038", "AN04-002A", 10, 304.8, 3.5805, "ใบ: CUTTING"),
    rel("r3", "P-074", "FA32-001 A", 720, None, 0, "ใบ: BENDING"),
    rel("r4", "M-003", "AN08-5001", 12, 93.7, 0.3215),                        # ไม่มีแท็ก (Release เก่า) → ตามรหัสเบอร์
    rel("r5", "P-038", "SAAN04-001", 588, 203.2, 0, kind="subassembly"),        # ซับ ไม่อยู่ในรายงานตัด
    rel("r6", "P-038", "AN04-009A", 40, 200, 1, "ใบ: CUTTING", cancelled="2025-06-01"),   # ยกเลิกด้วย Modify
    rel("r7", "P-038", "GL1-001", 4, 1000, 10),                                 # กระจก ไม่ใช่งานตัด
]
LOGS = [
    log("r1", "ตัด", 90, "2025-06-17T02:00:00Z"), log("r1", "ตัด", 180, "2025-06-22T03:00:00Z"), log("r1", "ตัด", 196, "2025-06-23T01:00:00Z"),
    log("r1", "ตัด", 122, "2025-06-23T18:30:00Z"),          # 01:30 วันที่ 24 เวลาไทย
    log("r1", "เจาะ", 588, "2025-06-25T02:00:00Z"),          # ขั้นตอนอื่น ไม่นับ
    log("r2", "ตัด", 10, "2025-05-30T02:00:00Z"), log("r2", "ตัด", 5, "2025-05-31T02:00:00Z", status="inprocess"),
    log("r3", "พับ", 705, "2025-10-06T02:00:00Z"), log("r3", "พับ", 15, "2025-10-07T02:00:00Z"),
]


@P
def test_line_of_release_row(js):
    """TC-CB-001 สายงาน: แท็ก "ใบ:" ก่อน · ไม่มีแท็ก = ตามรหัสเบอร์ · ซับ = สาย SUB (Sub Ass'y) · กระจก ไม่อยู่ในรายงาน"""
    got = [cb(js, "cbLineOf", r) for r in RELS]
    assert got == ["CUTTING", "CUTTING", "BENDING", "CUTTING", "SUB", "CUTTING", ""]


@P
def test_cutting_sheet_matches_manual_layout(js):
    """TC-CB-002 ชีตต่อ Release: Weight/M = กก./ชิ้น ÷ ยาว (11.747) · Weight Total · รายวันตามวันไทย · Balance = ทำแล้ว − ต้องทำ"""
    m = cb(js, "cutBendModel", {"releases": RELS, "logs": LOGS, "line": "CUTTING", "project": {"name": "Barrington Plaza"}})
    ros = [s["ro"] for s in m["sheets"]]
    assert ros == ["M-003", "P-038"] or ros == ["P-038", "M-003"]
    s = next(x for x in m["sheets"] if x["ro"] == "P-038")
    assert s["days"] == ["2025-05-30", "2025-06-17", "2025-06-22", "2025-06-23", "2025-06-24"]
    a = s["rows"][0]
    assert (a["code"], a["req"], a["len"], a["wpm"], a["wTotal"]) == ("AN04-001A", 588, 203.2, 11.747, 1403.55)
    assert a["byDay"] == {"2025-06-17": 90, "2025-06-22": 180, "2025-06-23": 196, "2025-06-24": 122}
    assert (a["pcs"], a["kg"], a["bal"]) == (588, 1403.55, 0)
    b = s["rows"][1]
    assert (b["code"], b["pcs"], b["bal"]) == ("AN04-002A", 10, 0)            # สแกนยังไม่จบ (inprocess) ไม่นับ
    assert [r["code"] for r in s["rows"]] == ["AN04-001A", "AN04-002A"]       # แถวที่ยกเลิกด้วย Modify ไม่อยู่
    m3 = next(x for x in m["sheets"] if x["ro"] == "M-003")
    assert (m3["rows"][0]["pcs"], m3["rows"][0]["bal"], m3["days"]) == (0, -12, [])


@P
def test_bending_and_summary(js):
    """TC-CB-003 งานพับนับเฉพาะขั้น "พับ" · Summary: Required / Finish / Balance / % / DONE"""
    m = cb(js, "cutBendModel", {"releases": RELS, "logs": LOGS, "line": "BENDING"})
    assert [s["ro"] for s in m["sheets"]] == ["P-074"]
    s = m["summary"][0]
    assert (s["ro"], s["req"], s["fin"], s["bal"], s["pct"], s["status"]) == ("P-074", 720, 720, 0, 100.0, "DONE")
    c = cb(js, "cutBendModel", {"releases": RELS, "logs": LOGS, "line": "CUTTING"})["summary"]
    m3 = next(x for x in c if x["ro"] == "M-003")
    assert (m3["fin"], m3["bal"], m3["pct"], m3["status"]) == (0, -12, 0, "")          # ไฟล์เดิม: ยังไม่ครบ = Status ว่าง


@B
def test_over_scan_does_not_cover_other_parts(js):
    """TC-CB-004 สแกนเกินยอดของเบอร์หนึ่ง ไม่ไปชดเชยเบอร์อื่นที่ยังขาดใน Summary (Balance Machine ของแถวยังโชว์ +เกิน ตามไฟล์เดิม)"""
    rels = [rel("a", "P-001", "AL01-001 A", 10, 1000, 1, "ใบ: CUTTING"), rel("b", "P-001", "AL01-002 A", 10, 1000, 1, "ใบ: CUTTING")]
    logs = [log("a", "ตัด", 15, "2026-01-05T02:00:00Z"), log("b", "ตัด", 5, "2026-01-05T02:00:00Z")]
    m = cb(js, "cutBendModel", {"releases": rels, "logs": logs, "line": "CUTTING"})
    assert [r["bal"] for r in m["sheets"][0]["rows"]] == [5, -5]
    s = m["summary"][0]
    assert (s["req"], s["fin"], s["bal"], s["status"]) == (20, 15, -5, "")


@R
def test_workbook_layout(js):
    """TC-CB-005 Excel: ชีต Summary + ชีตต่อ Release · หัวตาราง / วัน "17-Jun" / Pcs Kg. / แถว TOTAL"""
    m = cb(js, "cutBendModel", {"releases": RELS, "logs": LOGS, "line": "CUTTING", "project": {"name": "Barrington Plaza"}, "updated": "2026-12-02"})
    sheets = cb(js, "workbookSheets", m)
    assert {s["name"] for s in sheets} == {"P-038", "M-003"}                 # ไฟล์รายวันเดิมไม่มีชีตสรุป (สรุปอยู่ไฟล์ Summary แยก)
    p = next(s for s in sheets if s["name"] == "P-038")
    flat = [[v for v in r if v not in (None, "")] for r in p["rows"]]
    assert flat[0] == ["Project : Barrington Plaza"] and flat[1] == ["Machining Line : CUTTING Rel. P-038"]
    assert flat[2][:6] == ["Item", "Part No.", "Re'qy Q'ty", "Length", "(Weight/M)", "Weight Total"] and flat[2][-3:] == ["Total PCS.", "Total Kg.", "Balance Machine"]
    assert "17-Jun" in flat[3] and "Pcs" in flat[4] and "Kg." in flat[4]      # หัวคอลัมน์ซ้าย / ขวา รวมเซลล์ 3 แถว
    assert flat[5][:6] == [1, "AN04-001A", 588, 203.2, 11.747, 1403.55] and flat[5][-3:] == [588, 1403.55, 0]
    assert flat[-1][0] == "TOTAL" and flat[-1][-3:] == [598, 1439.36, 0]


@R
def test_accepts_table_style_log_keys(js):
    """TC-CB-006 แถวสแกนแบบชื่อคอลัมน์ตรง (rel_id / op_name / qty) ก็นับได้เหมือนกัน"""
    logs = [{"rel_id": "r2", "op_name": "ตัด", "qty": 10, "scanned_at": "2025-05-30T02:00:00Z", "status": None}]
    m = cb(js, "cutBendModel", {"releases": RELS, "logs": logs, "line": "CUTTING"})
    s = next(x for x in m["sheets"] if x["ro"] == "P-038")
    assert next(r for r in s["rows"] if r["code"] == "AN04-002A")["pcs"] == 10


# ───────── Sub Ass'y Line Daily Report (Actual) — ผู้ใช้ 2026-12-02 "ต่อเลย" ─────────
# ไฟล์จริง Sub Ass'y Report\Sub Ass'y  Line Daily Report (Actual).xlsx ชีต "P-038 (Anchor L2-7)":
#   Item │ Part No. │ Length │ Qty │ 3-Jun … │ Total │ Balance — SAAN04-001 203.2 × 588 ทำ 40/90/90/90/90/90/98 → 588 · Balance 0
SUB_LOGS = [log("r5", "ประกอบ", q, f"2025-06-{d:02d}T02:00:00Z") for d, q in [(3, 40), (4, 90), (5, 90), (6, 90), (7, 90), (9, 90), (10, 98)]] + [
    log("r5", "ติดกระจก", 588, "2025-06-11T02:00:00Z"),                       # ติดกระจกไม่ใช่งานซับเสร็จ
    log("r5", "ประกอบ", 5, "2025-06-11T02:00:00Z", status="inprocess")]
OPS = [{"name": "ประกอบ", "op_type": "assembly"}, {"name": "ประกอบ-2", "op_type": "assembly"}, {"name": "ติดกระจก", "op_type": "glazing"}, {"name": "ตัด", "op_type": "machining"}]


@P
def test_sub_assembly_daily(js):
    """TC-CB-007 สาย SUB: แถวซับ · นับบันทึกจบงานของขั้นประกอบ (op_type assembly) · ติดกระจก / ยังไม่จบ ไม่นับ"""
    m = cb(js, "cutBendModel", {"releases": RELS, "logs": SUB_LOGS, "line": "SUB", "ops": OPS})
    assert [s["ro"] for s in m["sheets"]] == ["P-038"] and m["kg"] is False
    r = m["sheets"][0]["rows"][0]
    assert (r["code"], r["len"], r["req"], r["pcs"], r["bal"]) == ("SAAN04-001", 203.2, 588, 588, 0)
    assert list(r["byDay"].values()) == [40, 90, 90, 90, 90, 90, 98]
    assert m["summary"][0]["status"] == "DONE"
    # ขั้นประกอบชื่ออื่นที่เป็น op_type assembly ก็นับ
    m2 = cb(js, "cutBendModel", {"releases": RELS, "logs": [log("r5", "ประกอบ-2", 3, "2025-06-03T02:00:00Z")], "line": "SUB", "ops": OPS})
    assert m2["sheets"][0]["rows"][0]["pcs"] == 3


@R
def test_sub_workbook_layout(js):
    """TC-CB-008 Excel สาย SUB: Item │ Part No. │ Length │ Qty │ วัน │ Total │ Balance (ไม่มีคอลัมน์ กก.)"""
    m = cb(js, "cutBendModel", {"releases": RELS, "logs": SUB_LOGS, "line": "SUB", "ops": OPS, "project": {"name": "Barrington Plaza"}})
    p = next(s for s in cb(js, "workbookSheets", m) if s["name"] == "P-038")
    flat = [[v for v in r if v not in (None, "")] for r in p["rows"]]
    assert flat[1] == ["Sub Assembly Rel.P-038"]
    assert flat[2][:4] == ["Item", "Part No.", "Length", "Qty"] and flat[2][-2:] == ["Total", "Balance"]
    assert "3-Jun" in flat[3] and "Kg." not in flat[3]
    assert flat[4] == [1, "SAAN04-001", 203.2, 588, 40, 90, 90, 90, 90, 90, 98, 588, 0]


# ───────── ให้เหมือนไฟล์ Summary เดิม — ผู้ใช้ 2026-12-02 "Daily Cutting & Bending · Sub Ass'y ดูตารางนี้ด้วย" ─────────
# ไฟล์จริง Summary Cutting & Bending Report\Machining Sumary Report & Bending  Sumary Report.xlsx ชีต "Machining & Bending Tower B":
#   ITEM │ RELEASE │ LEVEL │ Description │ Rev. │ Q'ty Required (Pcs) │ Q'ty Finish (Pcs) │ Balance (Pcs) │ % Completion │ Status
#   P-184 │ L13 - L15 │ 558 Units │ │ 18769 │ 18,769 │ 0 │ 100% │ DONE   ·   (Bending) P-184 │ L13 - L15 │ 558 Units │ │ 2,660 │ 2,151 │ -509 │ 81% │ (ว่าง)
PANEL_RELS = RELS + [
    {"id": "p1", "release_order": "P-184", "qty": 2, "note": "ที่อยู่: 13-E-301, 15-W-320", "part_master": {"part_no": "UA1301", "kind": "panel"}},
    {"id": "p2", "release_order": "P-184", "qty": 1, "note": "ที่อยู่: 14-N-310", "part_master": {"part_no": "UA1401", "kind": "panel"}},
    rel("c1", "P-184", "VE01-139 A", 133, 3086.1, 7.66, "ใบ: CUTTING"),
    rel("s9", "P-180", "AN04-002A", 6, 304.8, 3.58, "ใบ: CUTTING"),
]
PLANS = [{"ro": "P-180", "status": "active", "note": "Spare", "order": {"zone": "Care Package"}}, {"ro": "P-038", "status": "active", "order": {"zone": "ANCHORS L2-7"}}]


@R
def test_level_and_description_like_manual(js):
    """TC-CB-009 LEVEL / Description: ใบแผง = ชั้นจากที่อยู่แผงในล็อต (L13 - L15) + "3 Units" · ใบอื่น = โซนในใบปะหน้า (ANCHORS L2-7 / Care Package)"""
    m = cb(js, "cutBendModel", {"releases": PANEL_RELS, "logs": [], "line": "CUTTING", "plans": PLANS})
    s = {x["ro"]: x for x in m["summary"]}
    assert (s["P-184"]["level"], s["P-184"]["desc"]) == ("L13 - L15", "3 Units")
    assert (s["P-038"]["level"], s["P-038"]["desc"]) == ("ANCHORS L2-7", "")
    assert (s["P-180"]["level"], s["P-180"]["desc"]) == ("", "Care Package")
    assert all(x["rev"] == "" for x in m["summary"])
    names = {x["name"] for x in cb(js, "workbookSheets", m)}
    assert "P-184 (3 Units L13 - L15)" in names and "P-180 (Care Package)" in names     # ชื่อชีตแบบ "P-038 (ANCHORS L2-7)"


@R
def test_summary_workbook_like_manual(js):
    """TC-CB-010 ไฟล์ Summary: ชีต "Machining & Bending" ตาราง Machining ต่อด้วย Bending · หัวคอลัมน์เดียวกับไฟล์เดิม · % / DONE / TOTAL · ชีต Sub Assembly"""
    cut = cb(js, "cutBendModel", {"releases": RELS, "logs": LOGS, "line": "CUTTING", "plans": PLANS})
    bend = cb(js, "cutBendModel", {"releases": RELS, "logs": LOGS, "line": "BENDING", "plans": PLANS})
    sub = cb(js, "cutBendModel", {"releases": RELS, "logs": SUB_LOGS, "line": "SUB", "ops": OPS})
    wb = js("workbookSummary", {"project": {"name": "Barrington Plaza"}, "updated": "2026-11-30",
                                "groups": [{"name": "Machining & Bending", "models": [cut, bend]}, {"name": "Sub Assembly", "models": [sub]}]}, m="cb")
    assert [s["name"] for s in wb] == ["Machining & Bending", "Sub Assembly"]
    flat = [[v for v in r if v not in (None, "")] for r in wb[0]["rows"]]
    assert flat[0] == ["Project Barrington Plaza"] and flat[1] == ["UPDATE :", "30 Nov 2026"]
    heads = [i for i, r in enumerate(flat) if r[:2] == ["ITEM", "RELEASE"]]
    assert len(heads) == 2 and flat[heads[0] - 1] == ["Machining"] and flat[heads[1] - 1] == ["Bending"]
    assert flat[heads[0]] == ["ITEM", "RELEASE", "LEVEL", "Description", "Rev.", "Q'ty Required (Pcs)", "Q'ty Finish (Pcs)", "Balance (Pcs)", "% Completion", "Status"]
    p038 = next(r for r in flat if "P-038" in r)
    assert p038[-5:] == [598, 598, 0, 1, "DONE"]
    m003 = next(r for r in flat if "M-003" in r)
    assert m003[-3:] == [0, -12, 0]                                           # ยังไม่ทำ: Balance ติดลบ · % 0 · Status ว่าง
    assert any(r[:1] == ["TOTAL"] for r in flat)
    sflat = [[v for v in r if v not in (None, "")] for r in wb[1]["rows"]]
    assert ["Sub Assembly"] in sflat and any("SAAN04-001" in r or "P-038" in r for r in sflat)


@R
def test_release_with_level_in_parentheses(js):
    """TC-CB-011 ข้อมูลจริงในเครื่อง (A10035-US) เลข Release = "P-184 (L13-L15)" → RELEASE "P-184" · LEVEL "L13 - L15" (แบบไฟล์ Summary เดิม)"""
    rels = [rel("x1", "P-184 (L13-L15)", "VE01-139 A", 133, 3086.1, 7.66, "")]
    s = cb(js, "cutBendModel", {"releases": rels, "logs": [], "line": "CUTTING"})["summary"][0]
    assert (s["roShow"], s["level"], s["ro"]) == ("P-184", "L13 - L15", "P-184 (L13-L15)")


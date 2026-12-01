"""TC-READY — ตรวจความพร้อมก่อนปล่อยล็อต (lotReadiness)

ที่มาของผลที่คาด
- ผู้ใช้ 30/11/2026: "ข้อ 1" — ก่อนกดปล่อยล็อต บอกสิ่งที่ยังไม่พร้อม · เรื่องที่ทำให้นับของ / วัตถุดิบผิด หยุดไว้ก่อน (ติ๊กยืนยันเพื่อปล่อยทั้งที่ยังไม่ครบได้)
- เจอจริงในข้อมูลเครื่อง: P-173 ซับทั้ง 45 เบอร์ไม่มี BOM แต่ไม่มีอะไรเตือน · งานแผ่น AP2-024 A แผ่นคลี่ 1555.75 × 1401.77 ใหญ่กว่าแผ่น 1220 × 3500
- stop = ซับไม่มี BOM · พาร์ทงานตัดไม่มีความยาว / ไม่มี INV   ·   warn = งานแผ่นไม่รู้ขนาดแผ่น / ใหญ่กว่าแผ่น · ไม่มีไฟล์แบบ
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


def plan_of(subs=None, parts=None):
    """ใบทดสอบ: แผง UA1 (ที่อยู่ A1, A2) = ซับ SA1 ×1 + พาร์ท P-CUT ×2 · SA1 = ตาม subs"""
    return {
        "ro": "P-900", "projectId": None,
        "units": [{"unit": "UA1", "addr": "A1"}, {"unit": "UA1", "addr": "A2"}],
        "bom": {
            "panels": {"UA1": {"items": [["sub", "SA1", 1], ["part", "P-CUT", 2]]}},
            "subs": subs if subs is not None else {"SA1": {"items": [["part", "P-IN", 3]]}},
            "parts": parts or {},
        },
    }


def need_of(parts):
    return {"parts": parts, "subs": [], "glass": [], "hw": [], "other": []}


def sel(addrs=(), subs=None, parts=None):
    return {"addrs": {"$set": list(addrs)}, "subs": {"$map": list((subs or {}).items())}, "parts": {"$map": list((parts or {}).items())}}


def keys(out):
    return {(r["lvl"], r["key"]): r["codes"] for r in out}


GOOD_CUT = {"code": "P-CUT", "qty": 4, "dest": "CUTTING", "l": 1200, "inv": "23HZ02600C"}


@P
def test_ready_all_good(js):
    """TC-READY-001 ทุกอย่างครบ = ไม่มีเรื่อง"""
    out = js("lotReadiness", plan_of(), need_of([GOOD_CUT]), sel(["A1"], parts={"P-CUT": 2}), {"pdfCodes": {"$set": ["P-CUT"]}})
    assert out == []


@R
def test_ready_sub_without_bom_from_panel(js):
    """TC-READY-002 แผงที่เลือกมีซับที่ไม่มี BOM (แบบ P-173) = stop · บอกเบอร์ซับ"""
    out = js("lotReadiness", plan_of(subs={"SA1": {"items": []}}), need_of([]), sel(["A1"]))
    assert keys(out) == {("stop", "subNoBom"): ["SA1"]}


@R
def test_ready_sub_not_in_bom_at_all(js):
    """TC-READY-003 แผงอ้างซับที่ไม่มีในรายการซับเลย = ไม่มี BOM เหมือนกัน"""
    out = js("lotReadiness", plan_of(subs={}), need_of([]), sel(["A2"]))
    assert keys(out) == {("stop", "subNoBom"): ["SA1"]}


@P
def test_ready_sub_selected_directly(js):
    """TC-READY-004 เลือกปล่อยซับตรง ๆ (ไม่ผ่านแผง) ที่ไม่มี BOM = stop"""
    out = js("lotReadiness", plan_of(subs={"SA1": {"items": []}}), need_of([]), sel(subs={"SA1": 2}))
    assert keys(out) == {("stop", "subNoBom"): ["SA1"]}


@N
def test_ready_unselected_panel_ignored(js):
    """TC-READY-005 ไม่ได้เลือกแผง / ซับ = ไม่ตรวจซับในนั้น (ตรวจเฉพาะของในล็อตนี้)"""
    out = js("lotReadiness", plan_of(subs={"SA1": {"items": []}}), need_of([GOOD_CUT]), sel(parts={"P-CUT": 1}))
    assert out == []


@P
@pytest.mark.parametrize("tid,patch,key", [
    ("TC-READY-006", {"l": None}, "cutNoLen"),
    ("TC-READY-007", {"l": 0}, "cutNoLen"),
    ("TC-READY-008", {"inv": ""}, "cutNoInv"),
    ("TC-READY-009", {"inv": "-"}, "cutNoInv"),
])
def test_ready_cutting_part_missing(js, tid, patch, key):
    out = js("lotReadiness", plan_of(), need_of([{**GOOD_CUT, **patch}]), sel(parts={"P-CUT": 1}))
    assert keys(out) == {("stop", key): ["P-CUT"]}, tid


@N
def test_ready_bending_part_without_length_not_stopped(js):
    """TC-READY-010 พาร์ทงานพับไม่มีความยาว = ไม่หยุด (ข้อ 2 ตรวจเฉพาะงานตัด)"""
    out = js("lotReadiness", plan_of(), need_of([{"code": "AP2-X", "qty": 1, "dest": "BENDING", "l": None, "inv": ""}]), sel(parts={"AP2-X": 1}))
    assert out == []


@N
def test_ready_cancelled_or_unselected_part_ignored(js):
    """TC-READY-011 เบอร์ยกเลิก / ไม่ได้เลือก = ไม่นับ"""
    parts = [{**GOOD_CUT, "l": None, "cancelled": "M-001"}, {**GOOD_CUT, "code": "P-OTHER", "l": None}]
    out = js("lotReadiness", plan_of(), need_of(parts), sel(parts={"P-CUT": 1}))
    assert out == []


@R
def test_ready_sheet_part_on_cutting_not_bar(js):
    """TC-READY-012 งานแผ่น (รหัส INV แผ่น) ที่ถูกส่งไปใบงานตัด ไม่ต้องมีความยาวเส้น"""
    p = {"code": "AP2-043 A", "qty": 6, "dest": "CUTTING", "l": None, "inv": "DA122350", "bw": 1130.3, "bh": 927.1}
    assert js("lotReadiness", plan_of(), need_of([p]), sel(parts={"AP2-043 A": 6})) == []


@P
def test_ready_sheet_too_big_and_unknown_size(js):
    """TC-READY-013 งานแผ่น: ใหญ่กว่าแผ่น (AP2-024 A) / ไม่รู้ขนาดแผ่น = warn"""
    parts = [
        {"code": "AP2-024 A", "qty": 1, "dest": "BENDING", "inv": "DA122350", "bw": 1555.75, "bh": 1401.77},
        {"code": "SF2-X", "qty": 1, "dest": "BENDING", "inv": "A10036-KD15240", "bw": 300, "bh": 400},
        {"code": "AP2-025 A", "qty": 1, "dest": "BENDING", "inv": "DA122350", "bw": 1555.75, "bh": 927.1},
    ]
    out = js("lotReadiness", plan_of(), need_of(parts), sel(parts={"AP2-024 A": 1, "SF2-X": 1, "AP2-025 A": 1}))
    assert keys(out) == {("warn", "sheetNoSize"): ["SF2-X"], ("warn", "sheetTooBig"): ["AP2-024 A"]}


@P
def test_ready_missing_pdf(js):
    """TC-READY-014 เบอร์ที่จะได้ QR แต่ไม่มีไฟล์แบบในคลัง = warn · ไม่ส่งรายชื่อไฟล์ (null) = ไม่ตรวจ"""
    plan, need = plan_of(), need_of([GOOD_CUT])
    out = js("lotReadiness", plan, need, sel(subs={"SA1": 1}, parts={"P-CUT": 1}), {"pdfCodes": {"$set": ["SA1"]}})
    assert keys(out) == {("warn", "noPdf"): ["P-CUT"]}
    assert js("lotReadiness", plan, need, sel(subs={"SA1": 1}, parts={"P-CUT": 1})) == []


@B
def test_ready_many_codes_message_is_short(js):
    """TC-READY-015 เบอร์เยอะ (45 ซับแบบ P-173) → ข้อความโชว์ 6 เบอร์แรก + จำนวนที่เหลือ · codes ครบทุกเบอร์"""
    subs = {f"SAHZ03-{i:03d}": {"items": []} for i in range(1, 46)}
    plan = plan_of(subs=subs)
    plan["bom"]["panels"]["UA1"]["items"] = [["sub", c, 1] for c in subs]
    out = js("lotReadiness", plan, need_of([]), sel(["A1"]))
    assert len(out) == 1 and len(out[0]["codes"]) == 45 and "(+39)" in out[0]["msg"]


@R
def test_ready_pdf_codes_ignore_space_and_star(js):
    """TC-READY-016 รายการไฟล์แบบในคลังเก็บ "AP2-416 A" / "CA06-001 A" แต่ในใบเป็น "AP2-416A" / "CA06-001 A*" (Site Item) = มีไฟล์แล้ว (เจอจริงใน P-173)"""
    parts = [{"code": "AP2-416A", "qty": 1, "dest": "BENDING"}, {"code": "CA06-001 A*", "qty": 1, "dest": "BENDING"}]
    keys_ = js.steps([{"fn": "dwgKey", "args": ["AP2-416 A"]}, {"fn": "dwgKey", "args": ["CA06-001 A"]}])
    out = js("lotReadiness", plan_of(), need_of(parts), sel(parts={"AP2-416A": 1, "CA06-001 A*": 1}), {"pdfCodes": {"$set": keys_}})
    assert out == []



@R
def test_ready_panel_without_bom(js):
    """TC-READY-030 replay A10044 P-004 (2026-12-01): แผงที่ไม่มีแบบ / BOM ถูกปล่อยได้โดยไม่เตือน → stop panelNoBom"""
    plan = plan_of(); plan["bom"]["panels"] = {}
    out = js("lotReadiness", plan, need_of([]), sel(["A1", "A2"]))
    assert keys(out) == {("stop", "panelNoBom"): ["UA1"]}


@N
def test_ready_panel_bom_all_cancelled(js):
    """TC-READY-031 แผงที่ลูกถูกยกเลิกหมด = ไม่มี BOM เหมือนกัน · แผงที่ไม่ได้เลือกไม่ตรวจ"""
    plan = plan_of(); plan["bom"]["panels"]["UA1"]["items"] = [["part", "P-CUT", 2, None, "ยกเลิก"]]
    assert ("stop", "panelNoBom") in keys(js("lotReadiness", plan, need_of([]), sel(["A1"])))
    assert js("lotReadiness", plan, need_of([GOOD_CUT]), sel(parts={"P-CUT": 1})) == []

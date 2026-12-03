"""TC-PM — วัสดุจาก Modify ของใบอื่นในโปรเจคเดียวกัน (2026-12-03)

ที่มาของผลที่คาด: ผู้ใช้ "material ให้เอาตัวล่าสุด … ทำไมขึ้นของเก่า ทั้งที่แบบเป็น rev A"
— M-001 ของ P-002 เปลี่ยน MAL132-5001 A / MAL530-5001 A → A10031-AL39700D (แบบ Rev A)
  P-005 ใช้เบอร์เดียวกัน แต่ยังขึ้น AL03500D (วัสดุเดิมใน BOM ของใบ) → ต้องใช้ A10031-AL39700D
"""
import pytest

P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
NEW, OLD = "A10031-AL39700D", "AL03500D"
MOD = {"to": NEW, "r": "Modify M-001 · แบบ MAL132-5001.pdf", "at": "2026-12-02T07:25:45.841Z"}


def _plan(pid, ro, parts, matOv=None, proj="pA", status="active"):
    return {"id": pid, "ro": ro, "projectId": proj, "status": status, "matOv": matOv or {},
            "bom": {"panels": {}, "subs": {}, "parts": {c: {"d": "", "m": OLD} for c in parts}}}


def _attach(js, plans):
    return js("attachProjMat", plans)


@P
def test_sibling_modify_applies(js):
    """TC-PM-001 Modify ของ P-002 → P-005 ได้วัสดุใหม่ (บอกว่ามาจากใบไหน)"""
    p2 = _plan("p2", "P-002", ["MAL132-5001 A"], {"MAL132-5001 A": MOD})
    p5 = _plan("p5", "P-005", ["MAL132-5001 A", "MAT550-5001 A"])
    out = _attach(js, [p2, p5])
    eff = js("effMatOv", out[1])
    assert eff["MAL132-5001 A"]["to"] == NEW
    assert eff["MAL132-5001 A"]["r"].startswith("จากใบ P-002:")   # ไม่ขึ้นต้น "Modify" = ไม่มีป้าย M-001 ของใบอื่น
    assert "MAT550-5001 A" not in eff
    assert "_projMat" not in out[0]   # P-002 ไม่มีใบอื่นเปลี่ยนให้


@P
def test_own_newer_wins(js):
    """TC-PM-002 ใบนี้เปลี่ยนเองทีหลัง → ใช้ของใบนี้"""
    own = {"to": "AL99999", "r": "เปลี่ยนเอง", "at": "2026-12-03T00:00:00Z"}
    p2 = _plan("p2", "P-002", ["MAL132-5001 A"], {"MAL132-5001 A": MOD})
    p5 = _plan("p5", "P-005", ["MAL132-5001 A"], {"MAL132-5001 A": own})
    out = _attach(js, [p2, p5])
    assert js("effMatOv", out[1])["MAL132-5001 A"]["to"] == "AL99999"


@P
def test_sibling_newer_beats_own_old(js):
    """TC-PM-003 ใบนี้เปลี่ยนไว้ก่อน แล้วใบอื่นทำ Modify ทีหลัง → ใช้ค่าล่าสุด"""
    own = {"to": "AL11111", "r": "เปลี่ยนเอง", "at": "2026-11-01T00:00:00Z"}
    p2 = _plan("p2", "P-002", ["MAL132-5001 A"], {"MAL132-5001 A": MOD})
    p5 = _plan("p5", "P-005", ["MAL132-5001 A"], {"MAL132-5001 A": own})
    out = _attach(js, [p2, p5])
    assert js("effMatOv", out[1])["MAL132-5001 A"]["to"] == NEW


@N
@pytest.mark.parametrize("tid,why,p2kw", [
    ("TC-PM-004", "เปลี่ยนเอง (ไม่ใช่ Modify) = เรื่องของใบนั้น", {"matOv": {"MAL132-5001 A": {**MOD, "r": "เปลี่ยนเอง"}}}),
    ("TC-PM-005", "คนละโปรเจค", {"matOv": {"MAL132-5001 A": MOD}, "proj": "pB"}),
    ("TC-PM-006", "ใบที่ยกเลิก", {"matOv": {"MAL132-5001 A": MOD}, "status": "cancelled"}),
])
def test_not_applied(js, tid, why, p2kw):
    p2 = _plan("p2", "P-002", ["MAL132-5001 A"], **p2kw)
    p5 = _plan("p5", "P-005", ["MAL132-5001 A"])
    out = _attach(js, [p2, p5])
    assert js("effMatOv", out[1]).get("MAL132-5001 A") is None, f"{tid} {why}"


@R
def test_letter_is_part_of_code(js):
    """TC-PM-007 ตัวท้ายเบอร์เป็นส่วนของเบอร์ — MAL132-5001 B ไม่ได้วัสดุของ MAL132-5001 A"""
    p2 = _plan("p2", "P-002", ["MAL132-5001 A"], {"MAL132-5001 A": MOD})
    p5 = _plan("p5", "P-005", ["MAL132-5001 B"])
    out = _attach(js, [p2, p5])
    assert js("effMatOv", out[1]).get("MAL132-5001 B") is None


@R
def test_not_written_into_plan(js):
    """TC-PM-008 วัสดุจากใบอื่นใช้แสดง / คิดยอด — ไม่เขียนลง matOv ของใบ (planRpc ตัด _projMat ออกก่อนบันทึก)"""
    p2 = _plan("p2", "P-002", ["MAL132-5001 A"], {"MAL132-5001 A": MOD})
    p5 = _plan("p5", "P-005", ["MAL132-5001 A"])
    out = _attach(js, [p2, p5])
    eff = js("effMatOv", out[1])
    assert eff["MAL132-5001 A"]["to"] == NEW and out[1]["matOv"] == {}   # ไม่เขียนลง matOv ของใบ

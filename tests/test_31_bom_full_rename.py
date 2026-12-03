"""TC-FR — ตาราง BOM: สกรู / ยางของซับที่มาจากแบบในคลัง (sub.full) เปลี่ยนเบอร์แล้ว "อัปเดต BOM จากคลัง" ต้องยังเป็นเบอร์ที่แก้

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-03 (P-005 ซับ MSAAT550-5004): "ช่องข้างบนแก้ได้แต่ตั้งแต่ช่องนี้ไม่ให้แก้" (250SD 308HC 400N 400W TP01)
- ผู้ใช้ 2026-12-03: "บันทึกตรงแล้วกดอัปเดต BOM จากคลังทีหลัง เบอร์ที่เปลี่ยน ... ควรจะเป็นแบบที่แก้แล้ว"
- จำนวนจากแบบซับจริง: 250SD 24 · 308HC 8 · 400N 8 · 400W 16 · TP01 8 ต่อชุด
"""
import pytest

P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
ITEMS = [["part", "MAT550-5004 A", 1], ["part", "MAL530-5001 A", 8]]
FULL = ITEMS + [["hw", "250SD", 24], ["hw", "308HC", 8], ["hw", "400N", 8], ["hw", "400W", 16], ["hw", "TP01", 8]]
LIB = {"subs": {"S": {"items": ITEMS, "full": FULL}}, "parts": {"250SD": {"k": "hw", "d": "#12-14 X 1\""}}}


def plan_with(sub):
    return {"bom": {"panels": {"P": {"items": [["sub", "S", 2]]}}, "subs": {"S": sub}, "parts": {"250SD": {"k": "hw"}, "251SD": {"k": "hw"}}}}


def lines(js, sub):
    return [f"{x[1]}x{x[2]}" for x in js("subLines", sub)]


@P
def test_fr_001_rename_survives_lib_refresh(js):
    """เปลี่ยน 250SD → 251SD (24 → 30) บันทึกตรง แล้วอัปเดตจากคลัง → ยังเป็น 251SD × 30 · ไม่มี 250SD โผล่กลับ"""
    ren = js("fullRenSet", {}, "250SD", "251SD")
    sub = {"items": ITEMS + [["hw", "251SD", 30]], "full": js("applyFullRen", FULL, ren), "fullRen": ren}
    out = js("refreshBomFromLib", plan_with(sub), LIB)
    s = out["plan"]["bom"]["subs"]["S"]
    assert lines(js, s) == ["MAT550-5004 Ax1", "MAL530-5001 Ax8", "251SDx30", "308HCx8", "400Nx8", "400Wx16", "TP01x8"]
    assert out["changes"]["full"] == []


@R
def test_fr_002_rename_chain_and_back(js):
    """A→B แล้ว B→C = A→C · เปลี่ยนกลับเป็นเบอร์เดิม = ไม่ต้องจด"""
    r1 = js("fullRenSet", {}, "250SD", "251SD")
    assert js("fullRenSet", r1, "251SD", "252SD") == {"250SD": "252SD"}
    assert js("fullRenSet", r1, "251SD", "250SD") == {}


@N
def test_fr_003_no_rename_refresh_unchanged(js):
    """ใบที่ไม่เคยเปลี่ยนเบอร์ → อัปเดตจากคลังได้รายการตามแบบเหมือนเดิม"""
    out = js("refreshBomFromLib", plan_with({"items": ITEMS, "full": FULL[:3]}), LIB)
    assert [x[1] for x in js("subLines", out["plan"]["bom"]["subs"]["S"])] == ["MAT550-5004 A", "MAL530-5001 A", "250SD", "308HC", "400N", "400W", "TP01"]

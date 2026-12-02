"""TC-LC — ย้ายหมวดพาร์ทในใบ (ตัด / พับ / เหล็ก) → จำไว้ในคลังของโปรเจค ให้ Release ใบต่อไปแยกเอง

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-02: "แล้ว part แยกพับ กับ machine ได้เองได้ไหม หลังเห็นข้อมูลแล้ว แต่ยังให้แก้ได้เหมือนเดิม"
- เทียบรายงานทำมือ A10035 (ชีต Machining = ตัดจริง · ชีต Bending = พับจริง) 3,125 เบอร์: กติกาตัวหน้าเบอร์ถูก 3,110
  ที่ผิด 15 เบอร์ = MI03-300 / 301 / 302 (ตะแกรงกันนก) จริงไปพับ แต่ตัวหน้า MI ปนกัน (MI01 = แผ่นรอง) → ตั้งกติกาทั้งตัวหน้าไม่ได้
  → ใช้กติกาเดิม + จำเบอร์ที่คนย้ายเอง (learnCatPatch) · แก้ได้เหมือนเดิม (catOv ของใบ / ของคลัง)
"""
import pytest

P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression


@P
def test_lc_001_move_is_learned(js):
    """ย้าย MI03-300 A จากตัดไปพับในใบ → คลังจำ BENDING PART"""
    out = js("learnCatPatch", {}, {"MI03-300 A": "BENDING PART"}, {})
    assert out == {"MI03-300 A": "BENDING PART"}


@P
def test_lc_002_learned_used_by_next_release(js):
    """คลังจำแล้ว → makeCatOf ของใบใหม่ (catOv จากคลัง) ให้ BENDING PART · เบอร์อื่นยังตามกติกา"""
    bom = {"parts": {"MI03-300 A": {"k": "part"}, "MI01-001 A": {"k": "part"}, "SF01-001 A": {"k": "part"}}, "subs": {}, "panels": {}}
    lib = js("learnCatPatch", {}, {"MI03-300 A": "BENDING PART"}, {})
    cats = [js("makeCatOfCall", bom, lib, c) for c in ("MI03-300 A", "MI01-001 A", "SF01-001 A")]
    assert cats == ["BENDING PART", "MACHINING PART", "BENDING PART"]


@R
def test_lc_003_no_change_returns_null(js):
    """แก้อย่างอื่นในใบ (หมวดเท่าเดิม) / คลังมีค่าเดียวกันแล้ว → ไม่ต้องบันทึกคลัง"""
    assert js("learnCatPatch", {"A": "BENDING PART"}, {"A": "BENDING PART"}, {}) is None
    assert js("learnCatPatch", {}, {"A": "BENDING PART"}, {"A": "BENDING PART"}) is None


@P
def test_lc_004_reset_drops_learned(js):
    """ในใบกด "คืนตามกติกาเบอร์" (ลบ catOv) → ลบที่เคยจำในคลัง ถ้ายังเป็นค่าเดียวกัน"""
    out = js("learnCatPatch", {"A": "BENDING PART"}, {}, {"A": "BENDING PART", "B": "STEEL PART"})
    assert out == {"B": "STEEL PART"}


@N
def test_lc_005_reset_keeps_other_value(js):
    """คลังถูกตั้งเป็นค่าอื่นไว้แล้ว (หน้า ซับ / พาร์ท ของโปรเจค) → คืนในใบไม่ลบของคลัง"""
    assert js("learnCatPatch", {"A": "BENDING PART"}, {}, {"A": "STEEL PART"}) is None


@N
def test_lc_006_custom_group_not_learned(js):
    """หมวดที่ตั้งเองในโหมด Setting (ไม่ใช่หมวดมาตรฐาน) → ไม่จำเข้าคลัง"""
    assert js("learnCatPatch", {}, {"A": "กลุ่มของฉัน"}, {}) is None


@P
def test_lc_007_new_release_no_drop(js):
    """ปล่อยงานใหม่ (noDrop): จำที่ย้าย · ไม่ลบของในคลังแม้ใบไม่มี"""
    out = js("learnCatPatch", {}, {"C": "STEEL PART"}, {"A": "BENDING PART"}, {"noDrop": True})
    assert out == {"A": "BENDING PART", "C": "STEEL PART"}

"""TC-OS — ใบปะหน้า: พาร์ทที่ยังไม่อยู่ในใบเพราะซับยังไม่มีแบบ → บอกว่าขาดแบบซับเบอร์ไหน (subForPart)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-02 (A10042 P-005): "ลงครบแต่มันขึ้นแบบนี้" · "ทำไมไม่บอก ขาด pdf แบบ แล้วจำนวนทำไมไม่ขึ้น"
  วางแค่แบบแผง MTG01-5001 → MAT550-5001 / 5002 / 5004 ขึ้น "ยังไม่อยู่ในใบ"
- แบบซับจริง (Z:\\…\\15.VMU\\01 SA): MSAAT550-5001 มี MAT550-5001 A · MSAAT550-5002 มี MAT550-5002 A · MSAAT550-5004 มี MAT550-5004 A
"""
import pytest

P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
SUBS = ["MSAAT550-5001", "MSAAT550-5002", "MSAAT550-5004"]


def sub_for(js, code, subs=SUBS):
    return js("subForPart", code, subs, m="order")


@P
def test_os_001_part_maps_to_its_sub(js):
    """MAT550-5001 / 5002 / 5004 → ซับที่ชื่อตรง (มี / ไม่มี Rev ก็ได้)"""
    assert [sub_for(js, c) for c in ("MAT550-5001", "MAT550-5002 A", "MAT550-5004")] == SUBS


@N
def test_os_002_no_matching_sub(js):
    """MAT550-5003 ไม่มีซับชื่อตรงในรายการ (MSAAT550-5003 ไม่อยู่ในใบ) → null ไม่เดา"""
    assert sub_for(js, "MAT550-5003") is None
    assert sub_for(js, "MAT550-5001", []) is None


@P
def test_os_003_sa_without_m(js):
    """ซับขึ้นต้น SA (ไม่มี M): SAHZ06-001 ⊃ HZ06-001"""
    assert sub_for(js, "HZ06-001 A", ["SAHZ06-001"]) == "SAHZ06-001"


@N
def test_os_004_not_a_sub_name(js):
    """เบอร์ที่ลงท้ายเหมือนกันแต่ไม่ใช่ซับ (ไม่ขึ้นต้น SA / MSA) → ไม่จับคู่"""
    assert sub_for(js, "MAT550-5001", ["UAT550-5001"]) is None


@R
def test_os_005_lib_sub_bom_in_full_counts_as_drawing(js):
    """ซับที่ลงที่หน้า "ซับ / พาร์ท ของโปรเจค": BOM อยู่ใน full (LIB.subItems) · items ว่าง → coverage ถือว่ามีแบบ (lib) + นับพาร์ทลูก
       (ทดสอบบนจอ 2026-12-03 P-005: ใบปะหน้าครบ 8 แต่ซับยังขึ้น "ซับ · ยังไม่มีแบบ")"""
    bom = {"panels": {"MTG01-5001": {"d": "", "items": [["sub", "MSAAT550-5001", 2]]}},
           "subs": {"MSAAT550-5001": {"d": "", "items": [], "full": [["part", "MAT550-5001 A", 1], ["hw", "202SD", 8]]}},
           "parts": {"MAT550-5001 A": {"d": "TUBE", "l": 4927.6, "m": "AL01500F1B", "k": "part"}}}
    out = js("coverageCall", [{"unit": "MTG01-5001", "addr": "MOCK-MU-1"}], bom)
    assert out["subs"] == [{"code": "MSAAT550-5001", "from": "MTG01-5001", "src": "lib"}]
    assert [p["code"] for p in out["parts"]] == ["MAT550-5001 A"]

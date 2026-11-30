"""TC-MREV — สรุปก่อนบันทึก Modify: ก่อน-หลังทุกเบอร์ + ผลต่อล็อตที่ปล่อยแล้ว (modReviewRows)

ที่มาของผลที่คาด
- ผู้ใช้ 30/11/2026: ข้อ 5 "Modify ให้เห็นก่อน-หลังเป็นตาราง · บอกผลกระทบต่อล็อตที่ปล่อยไปแล้วก่อนยืนยัน"
- เรียง: ตัด / ยกเลิก QR ในล็อต (แดง) ก่อน → ล็อตที่ปล่อยแล้วยังเป็นค่าเดิม (เหลือง) → ที่เหลือ
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression

REL = {"byCode": {"$map": [["P-A", {"qty": 10}], ["P-B", {"qty": 4}], ["P-C", {"qty": 6}]]}}


def rows(js, items, ops=()):
    return {r["code"]: r for r in js("modReviewRows", items, list(ops), REL)}


@P
def test_reduce_cuts_lot(js):
    """TC-MREV-001 ลดจำนวนต่ำกว่าที่ปล่อย → แดง + บอกล็อตที่ถูกตัด"""
    it = {"kind": "part", "type": "qty", "code": "P-A", "before": 10, "after": 6}
    op = {"code": "P-A", "type": "qty", "lots": [{"lot": "P-900.2", "before": 5, "after": 1}]}
    r = rows(js, [it], [op])["P-A"]
    assert r["lvl"] == "bad" and "P-900.2: 5 → 1" in r["impact"] and r["before"] == "10" and r["after"] == "6" and r["released"] == 10


@P
def test_increase_after_release(js):
    """TC-MREV-002 เพิ่มจำนวนเบอร์ที่ปล่อยแล้ว → ปล่อยเพิ่มได้ในล็อตถัดไป (ไม่แดง)"""
    r = rows(js, [{"kind": "part", "type": "qty", "code": "P-B", "before": 4, "after": 9}])["P-B"]
    assert r["lvl"] == "" and "ปล่อยเพิ่มได้อีก 5" in r["impact"]


@P
def test_cancel_with_produced(js):
    """TC-MREV-003 ยกเลิกเบอร์ที่ทำไปแล้วบางส่วน → แดง + คงไว้ที่ทำแล้ว"""
    op = {"code": "P-C", "type": "cancel", "lots": [{"lot": "P-900.1", "before": 6, "after": 2, "cancel": True}]}
    r = rows(js, [{"kind": "part", "type": "cancel", "code": "P-C", "before": 6, "after": 0}], [op])["P-C"]
    assert r["lvl"] == "bad" and r["after"] == "ยกเลิก" and "คงไว้ที่ทำแล้ว 2" in r["impact"]


@P
def test_material_change_released_is_warn(js):
    """TC-MREV-004 เปลี่ยนวัสดุเบอร์ที่ปล่อยแล้ว → เหลือง (ล็อตที่ปล่อยแล้วยังเป็นค่าเดิม) · ยังไม่ปล่อย = ไม่เตือน"""
    got = rows(js, [{"kind": "part", "type": "mat", "code": "P-A", "before": "23HZ02600C", "after": "23HZ02600D"},
                    {"kind": "part", "type": "len", "code": "P-NEW", "before": 100, "after": 120}])
    assert got["P-A"]["lvl"] == "warn" and got["P-A"]["before"] == "23HZ02600C" and got["P-A"]["after"] == "23HZ02600D"
    assert got["P-NEW"]["lvl"] == "" and got["P-NEW"]["impact"] == "ล็อตถัดไปใช้ค่าใหม่"


@P
def test_add_addr_and_order(js):
    """TC-MREV-005 เพิ่มเบอร์ / ยกเลิกที่อยู่ · เรียงแดงก่อน เหลือง แล้วที่เหลือ · ผลจากแก้ BOM ลูกมีป้าย"""
    items = [
        {"kind": "part", "type": "add", "code": "P-Z", "before": 0, "after": 3},
        {"kind": "panel", "type": "addr", "code": "09-E-264", "before": 1, "after": 0},
        {"kind": "part", "type": "mat", "code": "P-B", "before": "X", "after": "Y"},
        {"kind": "part", "type": "qty", "code": "P-A", "before": 10, "after": 6, "derived": True},
    ]
    ops = [{"code": "P-A", "type": "qty", "lots": [{"lot": "P-900.2", "before": 5, "after": 1}]}]
    out = js("modReviewRows", items, ops, REL)
    assert [r["code"] for r in out] == ["P-A", "P-B", "09-E-264", "P-Z"]
    assert "(ผลจากแก้ BOM ลูก)" in out[0]["what"] and out[3]["what"] == "เพิ่มเบอร์ใหม่" and out[2]["after"] == "ยกเลิก"

"""TC-DN — ตรวจก่อนปล่อยล็อต: คลังมีแบบ Rev ใหม่กว่าที่ใบนี้ใช้ (2026-12-04)

ที่มาของผลที่คาด: ผู้ใช้ "ข้อ 2" (ตรวจความครบก่อนปล่อย · Rev ในแบบไม่ตรงกับใน BOM)
— ปล่อยล็อตวันนี้ หน้าเครื่องเปิดแบบ ณ วันปล่อย (Rev ใหม่) แต่ความยาว / วัสดุในใบเป็นของแบบที่ใบใช้ตอนสร้าง / Modify ล่าสุด
"""
import pytest

from conftest import jmap, jset

P, N = pytest.mark.positive, pytest.mark.negative
PLAN = {"id": "p5", "ro": "P-005", "createdAt": "2026-11-20T00:00:00Z", "mods": [], "bom": {"parts": {}, "subs": {}, "panels": {}}}


def _e(code, rev, at, path=None, hist=False, ro=None, frm=None):
    d = {"code": code, "rev": rev, "at": at, "path": path or f"{code}_{rev}.pdf", "kind": "part"}
    if hist: d["hist"] = True
    if ro: d["ro"] = ro
    if frm: d["from"] = frm
    return d


@P
def test_dn_001_newer_rev_after_plan(js):
    """Rev A ตอนสร้างใบ → ใบอื่นเก็บ Rev B ทีหลัง = เตือน (บอกใบที่มา)"""
    ents = [_e("MAL132-5001 A", "A", "2026-11-01T00:00:00Z", hist=True), _e("MAL132-5001 A", "B", "2026-12-02T00:00:00Z", ro="P-002")]
    out = js("dwgNewerThanPlan", PLAN, ents, ["MAL132-5001 A"])
    assert out == [{"code": "MAL132-5001 A", "used": "A", "latest": "B", "ro": "P-002"}]


@N
def test_dn_002_same_file_no_warn(js):
    ents = [_e("MAL132-5001 A", "A", "2026-11-01T00:00:00Z")]
    assert js("dwgNewerThanPlan", PLAN, ents, ["MAL132-5001 A"]) == []


@N
def test_dn_003_plan_modified_after_new_rev(js):
    """ใบนี้ Modify หลังมี Rev B แล้ว = ใช้ Rev B อยู่ → ไม่เตือน"""
    plan = {**PLAN, "mods": [{"at": "2026-12-03T00:00:00Z"}]}
    ents = [_e("X-1", "A", "2026-11-01T00:00:00Z", hist=True), _e("X-1", "B", "2026-12-02T00:00:00Z")]
    assert js("dwgNewerThanPlan", plan, ents, ["X-1"]) == []


@N
def test_dn_004_unknown_rev_not_judged(js):
    """ไฟล์เก่าที่ไม่รู้ Rev (เก็บก่อนมีระบบ Rev) → ไม่ตัดสิน (กันเตือนผิด)"""
    ents = [_e("X-1", None, None, path="X-1.pdf", hist=True), _e("X-1", "A", "2026-12-02T00:00:00Z")]
    assert js("dwgNewerThanPlan", PLAN, ents, ["X-1"]) == []


@P
def test_dn_005_no_rev_to_rev_a(js):
    """แบบเดิมไม่มี Rev ("-") → คลังมี Rev A = เตือน"""
    ents = [_e("X-1", "-", "2026-11-01T00:00:00Z", hist=True), _e("X-1", "A", "2026-12-02T00:00:00Z")]
    out = js("dwgNewerThanPlan", PLAN, ents, ["X-1"])
    assert [(x["used"], x["latest"]) for x in out] == [("-", "A")]


@N
def test_dn_006_own_building_first(js):
    """ตึกนี้มีแบบของตัวเอง → ไม่เอา Rev ของตึกอื่นมาเทียบ"""
    ents = [_e("X-1", "A", "2026-11-01T00:00:00Z"), _e("X-1", "C", "2026-12-02T00:00:00Z", path="o/X-1_C.pdf", frm="A10042-UK")]
    assert js("dwgNewerThanPlan", PLAN, ents, ["X-1"]) == []


@P
def test_dn_007_readiness_message(js):
    """lotReadiness ส่งเรื่องนี้เป็น warn (ถามยืนยัน ไม่หยุด) เฉพาะเบอร์ที่อยู่ในล็อต"""
    plan = {**PLAN, "units": [], "bom": {"parts": {"X-1": {}, "Y-1": {}}, "subs": {}, "panels": {}}}
    need = {"parts": [{"code": "X-1", "dest": "BENDING", "qty": 2}, {"code": "Y-1", "dest": "BENDING", "qty": 2}], "subs": []}
    ents = [_e("X-1", "A", "2026-11-01T00:00:00Z", hist=True), _e("X-1", "B", "2026-12-02T00:00:00Z"),
            _e("Y-1", "A", "2026-11-01T00:00:00Z", hist=True), _e("Y-1", "B", "2026-12-02T00:00:00Z")]
    out = js("lotReadiness", plan, need, {"addrs": jset([]), "subs": jmap([]), "parts": jmap([("X-1", 2)])}, {"dwgs": ents})
    w = [r for r in out if r["key"] == "dwgNewer"]
    assert len(w) == 1 and w[0]["lvl"] == "warn" and w[0]["codes"] == ["X-1"]
    assert "ใบใช้ Rev A · คลังมี Rev B" in w[0]["msg"]

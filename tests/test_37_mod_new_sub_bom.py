"""★ 2026-12-08 Modify เพิ่มซับใหม่เข้าแผง (แบบ A10042 MTG01-5001 rev 2026.11.23: แยก MSAAT550-5002 ×2 → 5002 ×1 + 5003 ×1)
ซับใหม่ยังไม่มีแถวใน BOM ซับ → ลูกที่เพิ่มเข้าซับนั้น (จากแบบซับ) ต้องสร้างแถวซับให้ แล้วยอดพาร์ทลูกกลับมาครบ
"""
import copy
from pathlib import Path

BOM = {
    "panels": {"MTG01": {"d": "", "items": [["sub", "MSA-5002", 2]]}},
    "subs": {"MSA-5002": {"d": "TUBE ASSY", "l": 2463.8, "items": [["part", "MAT-A", 1], ["part", "MAT-B", 1]]}},
    "parts": {"MAT-A": {"d": "TUBE", "k": "part"}, "MAT-B": {"d": "TUBE", "k": "part"}},
}


def plan_of():
    return {"ro": "P-905", "units": [{"unit": "MTG01", "addr": "MOCK-1"}], "bom": copy.deepcopy(BOM)}


def qty(rows):
    return {r["code"]: r["qty"] for r in rows if not r.get("cancelled")}


def test_split_sub_then_fill_new_sub(js):
    """5002 2 → 1 + เพิ่ม 5003 ×1 (ยังไม่มี BOM = ยอด MAT-A ขาด) · ใส่ลูกให้ 5003 → MAT-A / MAT-B กลับเป็น 2 + MAL119 ×2"""
    p = plan_of()
    split = [{"scope": "panel", "owner": "MTG01", "idx": 0, "type": "qty", "kind": "sub", "code": "MSA-5002", "before": 2, "qty": 1},
             {"scope": "panel", "owner": "MTG01", "type": "add", "kind": "sub", "code": "MSA-5003", "qty": 1, "before": 0}]
    bom1 = js("applyBomEdits", p["bom"], split, "M-006")
    p1 = {**p, "bom": bom1}
    assert qty(js("needOf", p1)["parts"]) == {"MAT-A": 1, "MAT-B": 1}
    assert js("bomGaps", p1)["subs"] == ["MSA-5003"]
    kids = [{"scope": "sub", "owner": "MSA-5003", "type": "add", "kind": k, "code": c, "qty": q, "before": 0, "ownerD": "TUBE ASSY + CHAIR", "ownerL": 2425.7}
            for k, c, q in [("part", "MAT-A", 1), ("part", "MAT-B", 1), ("part", "MAL119", 2), ("hw", "T1", 5)]]
    bom2 = js("applyBomEdits", bom1, kids, "M-007")
    assert bom2["subs"]["MSA-5003"]["l"] == 2425.7 and bom2["subs"]["MSA-5003"]["d"] == "TUBE ASSY + CHAIR"
    p2 = {**p, "bom": bom2}
    q = qty(js("needOf", p2)["parts"])
    assert q["MAT-A"] == 2 and q["MAT-B"] == 2 and q["MAL119"] == 2
    assert js("bomGaps", p2)["subs"] == []


def test_child_add_to_unknown_panel_still_ignored(js):
    """ลูกที่เพิ่มเข้า "แผง" ที่ไม่มีในใบ = ไม่สร้างแผงใหม่ให้ (สร้างแถวให้เฉพาะซับ)"""
    p = plan_of()
    bom = js("applyBomEdits", p["bom"], [{"scope": "panel", "owner": "NOPE", "type": "add", "kind": "part", "code": "X1", "qty": 1, "before": 0}], "M-001")
    assert "NOPE" not in bom["panels"]


def test_modify_warns_new_sub_without_bom():
    """หน้า Modify: เพิ่มซับใหม่ที่ยังไม่มีลูก → มีคำเตือน · วางแบบซับที่ยังไม่มีแถว → ใส่ลูกตามแบบ"""
    src = (Path(__file__).resolve().parents[1] / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")
    assert "noBomSubs" in src and 'data-testid="mod-nobom-sub"' in src
    assert "subNoRow" in src


def test_renamed_codes_compare_as_renamed():
    """★ 2026-12-08 A10042 MSAAT550-5004: เบอร์สกรูที่เปลี่ยนชื่อในใบ (fullRen 308HC → 307HC …) วางแบบใน Modify = เทียบเป็นเบอร์ในใบ
    (เดิมขึ้น ลูกถูกเอาออก 4 + ลูกใหม่ 4 ทั้งที่จำนวนเท่าเดิม) · เปลี่ยนชื่อในแผงก็จด fullRen"""
    root = Path(__file__).resolve().parents[1] / "src" / "release"
    src = (root / "ReleaseLots.jsx").read_text(encoding="utf-8")
    assert "const ren = ent.fullRen || {}" in src and "เปลี่ยนชื่อในใบไว้แล้ว" in src
    be = (root / "bomEdit.jsx").read_text(encoding="utf-8")
    assert 'if (scope === "panel") { o.fullRen = fullRenSet(' in be


def test_new_part_takes_library_fields(js):
    """★ 2026-12-08 MAL531-5001 A (M-006) ไม่มี Material: ตารางในแบบแผงมีแค่เบอร์/จำนวน → ตอนบันทึกแนบข้อมูลคลัง (e.lib) · เติมเฉพาะช่องที่ว่าง"""
    lib = js("libFillOf", {"d": "ANGLE (lib)", "m": "A10031-AL39700D", "l": 304.8, "f": "", "k": "part", "from": "X"})
    assert lib == {"d": "ANGLE (lib)", "m": "A10031-AL39700D", "l": 304.8}
    p = plan_of()
    add = [{"scope": "panel", "owner": "MTG01", "type": "add", "kind": "part", "code": "MAL531-5001 A", "qty": 2, "d": "38.1 X 25.4 ANGLE", "lib": lib}]
    part = js("applyBomEdits", p["bom"], add, "M-006")["parts"]["MAL531-5001 A"]
    assert part == {"k": "part", "d": "38.1 X 25.4 ANGLE", "m": "A10031-AL39700D", "l": 304.8}
    # ไม่มีในคลัง = เหมือนเดิม
    plain = js("applyBomEdits", p["bom"], [{**add[0], "lib": None}], "M-006")["parts"]["MAL531-5001 A"]
    assert plain == {"k": "part", "d": "38.1 X 25.4 ANGLE"}
    assert js("libFillOf", {"m": "", "f": None}) is None

"""★ 2026-12-08 แบบพิมพ์ใหม่ที่ REV. ไม่เปลี่ยน (A10042 P-005: MTG01-5001 OLD 23/10 → พิมพ์ 6/11 ยัง REV. -) = อัปเดต ไม่ใช่ Modify
applyBomUpdate แก้ BOM ของใบเป็นของใบเอง (ไม่มีเลข M / เครื่องหมายแก้) · planDwgRev = Rev ล่าสุดที่ใบรู้ (ใช้ตัดสินว่า REV. เปลี่ยนไหม)
"""
import copy
from pathlib import Path

BOM = {
    "panels": {"MTG01-5001": {"d": "", "items": [["sub", "MSA-5001", 2], ["part", "MAL132-5001 A", 8], ["hw", "202SD", 8]]}},
    "subs": {"MSA-5001": {"d": "", "l": 100, "items": [["part", "MAT-A", 1]]}},
    "parts": {"MAT-A": {"d": "TUBE", "k": "part"}, "MAL132-5001 A": {"d": "ANGLE", "k": "part"}, "202SD": {"k": "hw", "d": "SCREW", "u": "pcs."}},
}


def plan_of():
    return {"ro": "P-905", "units": [{"unit": "MTG01-5001", "addr": "A-1"}], "bom": copy.deepcopy(BOM)}


def test_update_adds_base_rows(js):
    p = plan_of()
    ed = [{"scope": "panel", "owner": "MTG01-5001", "type": "add", "kind": "part", "code": "MAL531-5001 A", "qty": 2, "d": "ANGLE", "lib": {"m": "A10031-AL39700D", "l": 304.8, "f": "F1"}},
          {"scope": "panel", "owner": "MTG01-5001", "type": "add", "kind": "hw", "code": "250SD", "qty": 12, "d": "SCREW", "u": "pcs."},
          {"scope": "panel", "owner": "MTG01-5001", "idx": 1, "type": "qty", "kind": "part", "code": "MAL132-5001 A", "before": 8, "qty": 10}]
    bom = js("applyBomUpdate", p["bom"], ed)
    items = bom["panels"]["MTG01-5001"]["items"]
    assert items[1] == ["part", "MAL132-5001 A", 10]          # ไม่มีค่าเดิม / เลข M
    assert items[3] == ["part", "MAL531-5001 A", 2] and items[4] == ["hw", "250SD", 12]
    assert bom["parts"]["MAL531-5001 A"] == {"k": "part", "d": "ANGLE", "m": "A10031-AL39700D", "l": 304.8, "f": "F1"}
    assert p["bom"]["panels"]["MTG01-5001"]["items"][1][2] == 8   # ของเดิมไม่ถูกแก้ทับ
    need = {r["code"]: r["qty"] for r in js("needOf", {**p, "bom": bom})["parts"]}
    assert need["MAL531-5001 A"] == 2 and need["MAL132-5001 A"] == 10


def test_update_cancel_keeps_index(js):
    p = plan_of()
    bom = js("applyBomUpdate", p["bom"], [{"scope": "panel", "owner": "MTG01-5001", "idx": 0, "type": "cancel", "kind": "sub", "code": "MSA-5001", "before": 2}])
    items = bom["panels"]["MTG01-5001"]["items"]
    assert len(items) == 3 and items[0][4] == "ยกเลิก" and items[0][1] == "MSA-5001"


def test_plan_dwg_rev(js):
    p = plan_of()
    assert js("planDwgRev", p, "MTG01-5001") == ""
    p["mods"] = [{"ver": "M-001", "files": [{"dwg": [{"code": "MTG01-5001", "rev": "A"}]}]},
                 {"ver": "M-002", "sheet": {"items": [{"code": "MTG01-5001", "rev": "B"}]}}]
    assert js("planDwgRev", p, "MTG01-5001") == "B"
    assert js("planDwgRev", p, "MSA-5001") == ""


def test_modify_drawer_wires_update():
    src = (Path(__file__).resolve().parents[1] / "src/release/ReleaseLots.jsx").read_text(encoding="utf-8")
    assert "saveUpdate" in src and "applyBomUpdate(plan.bom" in src and "bomFix" in src
    assert "!revNewer(dr, cr)" in src            # REV. ไม่ใหม่กว่า = อัปเดต
    assert 'data-testid="rl-upd-hist"' in src     # ประวัติอัปเดตขึ้นในแผงประวัติ

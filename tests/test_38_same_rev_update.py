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


def test_overwritten_drawing_kept_in_history(js):
    """★ 2026-12-08 "กดดูแบบเดิมได้ไหม": แบบพิมพ์ใหม่ REV. เดิม (ชื่อไฟล์เดียวกัน) เคยทับไฟล์ OLD หาย → สำเนาไฟล์เดิมไว้ แล้วรายการเดิมย้ายไปประวัติ"""
    p = "A10042-US/sub/MTG01-5001.pdf"
    hp = js("libHistPath", p, "2026-11-24T04:30:00.000Z")
    assert hp == "A10042-US/sub/MTG01-5001@20261124043000.pdf"
    old = {"pdfs": [{"code": "MTG01-5001", "kind": "panel", "path": p, "at": "2026-11-24T04:30:00.000Z"}], "pdfHist": []}
    src = (Path(__file__).resolve().parents[1] / "src/release/releaseApi.js").read_text(encoding="utf-8")
    assert "remapLibPaths(old, takeLibMoves())" in src and ".copy(path, hp)" in src
    # remap ด้วยมือ (Map ส่งผ่าน js ไม่ได้) → merge แล้วตัวเดิมอยู่ในประวัติ
    old2 = {"pdfs": [{**old["pdfs"][0], "path": hp}], "pdfHist": []}
    out = js("mergeLibPdfs", old2, [{"code": "MTG01-5001", "kind": "panel", "path": p, "at": "2026-12-08T04:20:00.000Z"}])
    assert [d["path"] for d in out["pdfs"]] == [p]
    assert [d["path"] for d in out["pdfHist"]] == [hp]
    assert js("dwgAsOf", out["pdfs"] + out["pdfHist"], "MTG01-5001", "2026-12-01T00:00:00.000Z")["path"] == hp


def test_update_history_open_buttons():
    src = (Path(__file__).resolve().parents[1] / "src/release/ReleaseLots.jsx").read_text(encoding="utf-8")
    assert 'data-testid="rl-upd-old"' in src and "openDrawingAt(plan.projectId, o, u.at, \"before\"" in src


def test_plan_trash_wired():
    """★ 2026-12-08 "ให้หายไปได้ แต่ก็สามารถกู้คืนได้" — ลบใบ = ถังขยะ (ไฟล์แบบยังอยู่) · กู้คืน / ลบถาวรจากหน้าโปรเจค"""
    root = Path(__file__).resolve().parents[1]
    api = (root / "src/release/releaseApi.js").read_text(encoding="utf-8")
    i = api.index("export async function deletePlan("); body = api[i:api.index("\n}\n", i)]
    assert "removePdfFiles" not in body and "planOnlyPdfs" not in body      # ลบใบไม่ลบไฟล์แบบแล้ว
    assert "realReleaseApi = { listDeletedPlans, restorePlan, purgePlan," in api
    app = (root / "src/App.jsx").read_text(encoding="utf-8")
    assert "function DeletedPlansModal(" in app and "<DeletedPlansModal project={project}" in app
    sql = (root / "migration-plan-trash-2026-12-08.sql").read_text(encoding="utf-8")
    for f in ["release_plan_list_deleted", "release_plan_restore", "release_plan_purge", "ro_taken"]:
        assert f in sql
    assert "migration-plan-trash-2026-12-08.sql" in (root / "scripts/go-live-bundle.mjs").read_text(encoding="utf-8")

"""TC-UNDO — ปุ่มลบ 4 จุดของหน้าปล่อยงาน: ลบทันที + "ย้อน" 8 วิ / ลบหมวดถามเมื่อมีพาร์ทจัดมือ (open-questions #3 · 2026-12-15)

รันคอมโพเนนต์จริงในเบราว์เซอร์ (tests/browser/undo_cases.jsx ผ่าน Vite ของเว็บ dev) — ข้อมูลจำลองในหน่วยความจำ ไม่แตะฐาน
ขอบเคสที่ผู้ใช้สั่ง (2026-12-15):
  1. เปลี่ยนบริบท (บันทึก / ปิดหน้าต่าง / ออกจากขั้น / เปลี่ยนใบ) = ปิดข้อความ ย้อนไม่ได้แล้ว
  2. "ย้อน" กดได้ครั้งเดียว · ใส่กลับตำแหน่งเดิมแบบ clamp · ไม่ใส่ซ้ำ / key ไม่ซ้ำ
  3. ลบหมวด: บันทึกพัง = ไม่ขึ้น "ย้อน" · ย้อนแล้วบันทึกพัง = แจ้งสีแดง · คืนการจัดมือเฉพาะที่ยังไม่ถูกจัดใหม่
  4. removeWithUndo ไม่รับ undo ที่ไม่ใช่ฟังก์ชัน / ข้อความว่าง
ui-reviewer (2026-12-15): แตะข้อความของใบที่มี "ย้อน" ไม่ปิดใบ · เกิน 4 ใบ ใบ "ย้อน" อยู่ต่อ · ข้อความใหม่มีคำแปล EN
"""
import json
import subprocess
from pathlib import Path

import pytest
from test_50_packing_qty import _web

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
CASES = ["guard_requires_function", "undo_runs_once", "cancel_scope_blocks_undo", "undo_error_reported",
         "insert_clamp_and_no_dup_key", "restore_group_respects_reassigned",
         "group_empty_delete_then_undo", "group_delete_save_fails_no_undo", "group_undo_save_fails_shows_error",
         "group_with_manual_parts_asks_and_restores", "group_cancel_asking_keeps_all", "group_context_change_cancels",
         "bom_draft_delete_undo_position_and_once", "bom_draft_save_or_plan_change_cancels",
         "wizard_row_delete_undo_clamp_once", "wizard_leave_step_cancels",
         "toaster_tap_text_keeps_undo", "toaster_cap_keeps_undo_cards", "english_texts_translated"]


@pytest.fixture(scope="module")
def results():
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสในเบราว์เซอร์")
    r = subprocess.run(["node", str(ROOT / "tests" / "ui_browser.mjs"), base, "/tests/browser/undo_cases.jsx"],
                       capture_output=True, text=True, encoding="utf-8", timeout=180)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), (res.get("error") or r.stderr[-800:], res.get("console"))
    return res


@R
@pytest.mark.parametrize("name", CASES)
def test_undo_case(results, name):
    got = {o["name"]: o for o in results["out"]}
    assert name in got, f"ไม่มีกรณี {name} ในผล ({list(got)})"
    assert got[name]["ok"], got[name]["info"]


@R
def test_undo_cases_all_listed_and_no_page_errors(results):
    assert sorted(o["name"] for o in results["out"]) == sorted(CASES), "รายชื่อกรณีในไฟล์เทสเบราว์เซอร์ไม่ตรงกับ CASES"
    assert not results["console"], results["console"]


# ───────── ต่อฐานในเครื่องจริง: หน้าใบหลักจริงใน App.jsx (applyPlan → release_plan_save) ─────────
def _realdb(db, actors, project):
    from conftest import one, q
    tok = actors.tok["admin"]
    body = {"ro": "P-951", "units": [], "bom": {"panels": {}, "subs": {}}, "extra": [], "mods": [], "partMode": "setting",
            "partGroups": [{"name": "A", "prefixes": ["PYA"]}, {"name": "B", "prefixes": ["PYB"]}, {"name": "C", "prefixes": ["PYC"]}],
            "catOv": {"PYT-X1": "B", "PYT-X2": "B", "PYT-X3": "A"}}
    res = one(db, "select public.release_plan_save(%s,%s,%s,%s::jsonb,%s,%s)", (tok, project, "P-951", json.dumps(body), None, None))
    pid = res["id"]
    emp, code, name = q(db, "select id::text, code, name from employees where id = %s", (actors.emp["admin"],))[0]
    user = {"token": str(tok), "id": emp, "code": code, "name": name, "role": "admin"}
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสต่อฐานผ่านเว็บ")
    args = {"planId": pid, "projectId": str(project), "user": user, "session": user}
    r = subprocess.run(["node", str(ROOT / "tests" / "ui_browser.mjs"), base, "/tests/browser/undo_realdb.jsx", json.dumps(args)],
                       capture_output=True, text=True, encoding="utf-8", timeout=240)
    out = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if out.get("skip"):
        pytest.skip(out["skip"])
    assert out.get("ok"), (out.get("error") or r.stderr[-800:], out.get("console"))
    plan = one(db, "select plan from release_plans where id = %s", (pid,))
    return {s["name"]: s for s in out["out"]}, plan, out["console"]


@R
def test_undo_real_db_group_delete_restore_and_failed_save(db, actors, project):
    """ลบหมวด B (มีพาร์ทจัดมือ 2 ตัว) → ฐานไม่มี B → "ย้อน" → ฐานมี B ตำแหน่งเดิม + การจัดมือกลับ
       → ลบอีกครั้ง แล้ว "ย้อน" ตอนเน็ตหลุด: ไม่บอกว่าสำเร็จ — ข้อความแดง "คืนหมวด B ยังไม่ได้บันทึกลงฐาน" + แถบแดงค้าง
         ("ยังไม่ได้บันทึกการแก้ใบ" + ปุ่มลองใหม่) · ฐานยังไม่มี B → กดลองใหม่ = ฐานตรงกับหน้าจอ แถบแดงหาย"""
    st, plan, console = _realdb(db, actors, project)
    ov0 = {"PYT-X1": "B", "PYT-X2": "B", "PYT-X3": "A"}
    assert st["before"]["db"]["groups"] == "A,B,C" and st["before"]["db"]["catOv"] == ov0, st["before"]
    d = st["deleted"]
    assert d["undoShown"] and d["screen"], d                                       # บันทึกสำเร็จแล้วถึงขึ้น "ย้อน"
    assert d["db"]["groups"] == "A,C" and d["db"]["catOv"] == {"PYT-X3": "A"}, d    # ลงฐานจริง
    u = st["undone"]
    assert u["db"]["groups"] == "A,B,C" and u["db"]["catOv"] == ov0, u              # คืนลงฐานจริง ตำแหน่งเดิม
    assert u["screen"] and not u["red"] and not u["undoLeft"], u
    f = st["undo_failed"]
    assert f["dbAfterDel2"]["groups"] == "A,C" and f["broke"] >= 1, f
    assert f["db"]["groups"] == "A,C", f                                            # ฐานยังไม่มี B
    assert "ยังไม่ได้บันทึกการแก้ใบ" in f["red"] and "ลองบันทึกอีกครั้ง" in f["red"], f   # หน้าจอบอกชัดว่ายังไม่ลงฐาน
    assert any(t.startswith("คืนหมวด B ยังไม่ได้บันทึกลงฐาน") for t in f["errToasts"]), f
    assert not any("คืนหมวด B แล้ว" in t for t in f["errToasts"]), f
    rt = st["retried"]
    assert rt["db"]["groups"] == "A,B,C" and rt["db"]["catOv"] == ov0 and not rt["red"] and rt["screenHasB"], rt
    assert [g["name"] for g in plan["partGroups"]] == ["A", "B", "C"] and plan["catOv"] == ov0   # SQL ตรงอีกชั้น
    assert not console, console

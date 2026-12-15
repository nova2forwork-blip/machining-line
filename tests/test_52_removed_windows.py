"""TC-RMW — ลบโค้ดหน้าต่างที่ไม่มีเมนูเปิด (open-questions #1 · 2026-12-15)

หน้าเว็บอย่างเดียว: ทางที่ยังใช้ต้องเปิดได้เหมือนเดิม (เทสในเบราว์เซอร์ · tests/browser/create_menu.jsx)
และ RPC ที่หน้าต่างเดิมเรียก ต้องยังอยู่ในฐาน (เว็บ tag go-live-sec-1 ที่แช่แข็งไว้ยังมีโค้ดเดิม — ห้ามลบใน migration ชุด 3)
(หน้าต่างที่ลบห้ามกลับมา: test_47 · test_removed_windows_stay_removed)
"""
import json
import subprocess
from pathlib import Path

import pytest
from conftest import q
from test_50_packing_qty import _web

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
CASES = ["menu_items_pick_wizard_and_packing", "packing_opens", "bunk_from_inbox_opens", "removed_values_open_nothing", "project_list_error_translated"]

# RPC ที่ไม่มีโค้ดเว็บชุด 3 เรียกแล้ว (เดิมใช้ในหน้าต่างแผนลงตู้ / จัดบั้ง) — เก็บไว้ให้เว็บ go-live-sec-1
KEEP_RPC = {
    "container_plan_list": "p_token uuid, p_project_id uuid",
    "container_plan_save": "p_token uuid, p_project_id uuid, p_rows jsonb, p_delete jsonb",
    "bunk_move_units": "p_token uuid, p_project_id uuid, p_from uuid, p_to uuid, p_moves jsonb",
}


@R
def test_rmw_001_old_rpcs_still_in_db(db):
    rows = q(db, """select p.proname, pg_get_function_identity_arguments(p.oid), has_function_privilege('anon', p.oid, 'execute')
                    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname = any(%s)""", (list(KEEP_RPC),))
    got = {r[0]: (r[1], r[2]) for r in rows}
    assert got == {k: (v, True) for k, v in KEEP_RPC.items()}, got


@R
def test_rmw_002_rpcs_not_dropped_in_batch3_sql():
    for f in [ROOT / "go-live-3.sql", *sorted(ROOT.glob("migration-*2026-12-1[4-9]*.sql"))]:
        if f.exists():
            t = f.read_text(encoding="utf-8").lower()
            for name in KEEP_RPC:
                assert f"drop function if exists public.{name}" not in t and f"drop function public.{name}" not in t, f"{f.name} ลบ {name}"


@pytest.fixture(scope="module")
def results(db, actors):
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสในเบราว์เซอร์")
    emp, code, name = q(db, "select id::text, code, name from employees where id = %s", (actors.emp["admin"],))[0]
    user = {"token": str(actors.tok["admin"]), "id": emp, "code": code, "name": name, "role": "admin"}
    args = {"user": user, "session": user, "projects": []}
    r = subprocess.run(["node", str(ROOT / "tests" / "ui_browser.mjs"), base, "/tests/browser/create_menu.jsx", json.dumps(args)],
                       capture_output=True, text=True, encoding="utf-8", timeout=180)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), (res.get("error") or r.stderr[-800:], res.get("console"))
    return res


@R
@pytest.mark.parametrize("name", CASES)
def test_rmw_003_kept_paths_open(results, name):
    got = {o["name"]: o for o in results["out"]}
    assert name in got and got[name]["ok"], got.get(name)


@R
def test_rmw_004_all_listed_no_page_errors(results):
    assert sorted(o["name"] for o in results["out"]) == sorted(CASES)
    assert not results["console"], results["console"]

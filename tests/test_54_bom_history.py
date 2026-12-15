"""TC-BH — ประวัติแก้ BOM แบบ ก่อน → หลัง (open-questions #2 · migration-bom-history-2026-12-15.sql · ชุด go-live-3)

กติกา (ผู้ใช้อนุมัติ 2026-12-15 · D1–D5 = ก + 3 จุดที่สั่งเพิ่ม):
  - authz_set_bom เขียน bom_history เฉพาะลูกที่จำนวนเปลี่ยนจริง (add / remove / qty) · ไม่เปลี่ยน = 0 แถว · สลับลำดับ = 0 แถว
  - เทียบค่าที่เก็บจริง (0 / ว่าง / ติดลบ → 1 · ลูกซ้ำ = ค่าสุดท้าย) · กดบันทึกครั้งแรกบน BOM ที่มีอยู่ก่อนชุด 3 เทียบกับ BOM นั้น
  - ผู้แก้จากตั๋ว · ที่มา (p_source) 5 ค่า อื่น ๆ = unknown · เลข Part เก็บค่า ณ ตอนบันทึก (แก้เลขทีหลังไม่เปลี่ยน)
  - ล็อกต่อ Part แม่ → บันทึกพร้อมกัน "ก่อน" ของครั้งถัดไป = "หลัง" ของครั้งก่อนเสมอ
  - bom_history: RLS เปิด ไม่มี policy · anon / authenticated ไม่มีสิทธิ์ตาราง · อ่านผ่าน authz_bom_history (admin / office / supervisor)
  - ลบ Part แม่ / โปรเจกต์ = ประวัติลบตาม · ลบลูก = ประวัติยังอยู่
ข้อมูลจำลองทั้งหมด (PYT-) ลบทิ้งหลังจบ
"""
import json
import os
import re
import secrets
import subprocess
import threading
import urllib.error
import urllib.request

import psycopg
import pytest
from conftest import DSN, PREFIX, one, q
from test_30_multi_station import _OPEN, _anon, api  # noqa: F401 — fixture ใช้ร่วม

pytestmark = pytest.mark.db
P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SB4 = "authz_set_bom(text,uuid,jsonb,text)"
BH4 = "authz_bom_history(text,uuid,integer,bigint)"
SOURCES = ("part_master", "bunk_import", "release", "plan", "library")
OLD_MD5 = "cfd836caffc6d15095427f832a793e0d"   # authz_set_bom 3 พารามิเตอร์ ตามสำเนาฐานจริง


@pytest.fixture(autouse=True)
def _need(db):
    if not one(db, f"select to_regprocedure('public.{SB4}') is not null"):
        pytest.skip("ยังไม่ได้รัน migration-bom-history-2026-12-15.sql")


def _part(db, project, no, kind="part"):
    return str(one(db, "insert into part_master(project_id, part_no, part_name, kind) values(%s,%s,%s,%s) returning id",
                   (project, no, f"pytest {no}", kind)))


@pytest.fixture()
def tree(db, project):
    """Part แม่ 1 (ซับ) + ลูก 4 ในโปรเจกต์จำลอง"""
    t = secrets.token_hex(2).upper()
    par = _part(db, project, f"{PREFIX}BH{t}-SUB", "subassembly")
    kids = [_part(db, project, f"{PREFIX}BH{t}-C{i}") for i in range(1, 5)]
    return {"parent": par, "kids": kids, "project": str(project), "tag": t}


@pytest.fixture()
def supervisor(db):
    e = one(db, "insert into employees(code,name,role,active,password_hash,multi_session) values(%s,%s,'supervisor',true,extensions.crypt(%s,extensions.gen_salt('bf',6)),true) returning id",
            (f"{PREFIX}SUP-{secrets.token_hex(3).upper()}", "pytest supervisor", secrets.token_urlsafe(12)))
    tok = one(db, "insert into sessions(employee_id, role) values(%s,'supervisor') returning token", (e,))
    yield str(tok)
    for sql in ("delete from sessions where employee_id=%s", "delete from employees where id=%s"):
        db.execute(sql, (e,))


def _set(db, tok, parent, comps, source=None):
    """comps = [(child, qty), ...] · qty None = ไม่ส่ง"""
    arr = [{"child_pm_id": c} if qn is None else {"child_pm_id": c, "qty": qn} for c, qn in comps]
    return one(db, "select public.authz_set_bom(%s,%s,%s::jsonb,%s)", (str(tok), parent, json.dumps(arr), source))


def _bom(db, parent):
    return {str(c): n for c, n in q(db, "select child_pm_id, qty from bom_components where parent_pm_id=%s", (parent,))}


def _hist(db, parent):
    return q(db, """select id, save_id, change, child_pm_id::text, child_part_no, qty_before, qty_after, source,
                           actor_id, actor_code, actor_name, parent_part_no, project_id::text
                      from bom_history where parent_pm_id=%s order by id""", (parent,))


def _replay(start, rows):
    """เล่นประวัติตามลำดับ id: ทุกแถว "ก่อน" ต้องตรงสถานะ ณ ตอนนั้น · คืนสถานะสุดท้าย"""
    s = dict(start)
    for r in rows:
        _, _, change, child, _, qb, qa = r[:7]
        assert s.get(child) == qb, ("ก่อน ไม่ตรง", r, s.get(child))
        assert change == ("add" if qb is None else "remove" if qa is None else "qty"), r
        if qa is None:
            s.pop(child)
        else:
            s[child] = qa
    return s


# ── 1. เขียนเฉพาะที่เปลี่ยน ─────────────────────────────────────

@P
def test_bh_001_add_qty_remove_rows(db, actors, tree):
    """เพิ่ม 3 ลูก → 3 แถว add · แก้จำนวน 1 + เอาออก 1 + เพิ่ม 1 → 3 แถว (qty / remove / add) · save_id เดียวกันต่อครั้ง · ผู้แก้ / ที่มาถูก"""
    p, (c1, c2, c3, c4) = tree["parent"], tree["kids"]
    tok, emp = actors.tok["office"], actors.emp["office"]
    r = _set(db, tok, p, [(c1, 2), (c2, 1), (c3, 5)], "part_master")
    assert r["ok"] and r["count"] == 3 and r["changes"] == 3, r
    h = _hist(db, p)
    assert [(x[2], x[3], x[5], x[6]) for x in h] == [("add", c1, None, 2), ("add", c2, None, 1), ("add", c3, None, 5)]   # เรียงตามเลขลูก
    assert len({x[1] for x in h}) == 1 and {x[7] for x in h} == {"part_master"}
    assert {(str(x[8]), x[9], x[10]) for x in h} == {(str(emp), one(db, "select code from employees where id=%s", (emp,)), "pytest office")}
    assert {x[11] for x in h} == {one(db, "select part_no from part_master where id=%s", (p,))} and {x[12] for x in h} == {tree["project"]}
    r = _set(db, tok, p, [(c1, 4), (c3, 5), (c4, 1)], "release")
    assert r["ok"] and r["changes"] == 3, r
    h2 = _hist(db, p)[3:]
    assert {(x[2], x[3], x[5], x[6]) for x in h2} == {("qty", c1, 2, 4), ("remove", c2, 1, None), ("add", c4, None, 1)}
    assert len({x[1] for x in h2}) == 1 and h2[0][1] != h[0][1] and {x[7] for x in h2} == {"release"}
    assert _replay({}, _hist(db, p)) == _bom(db, p) == {c1: 4, c3: 5, c4: 1}


@P
def test_bh_002_no_change_zero_rows(db, actors, tree):
    """บันทึกซ้ำค่าเดิม 2 รอบ = 0 แถว · สลับลำดับอย่างเดียว = 0 แถว (ลำดับในตารางเปลี่ยนจริง)"""
    p, (c1, c2, c3, _) = tree["parent"], tree["kids"]
    tok = actors.tok["office"]
    _set(db, tok, p, [(c1, 2), (c2, 3), (c3, 1)])
    n0 = len(_hist(db, p))
    for _ in range(2):
        assert _set(db, tok, p, [(c1, 2), (c2, 3), (c3, 1)])["changes"] == 0
    assert _set(db, tok, p, [(c3, 1), (c1, 2), (c2, 3)])["changes"] == 0
    assert one(db, "select seq from bom_components where parent_pm_id=%s and child_pm_id=%s", (p, c3)) == 1   # ลำดับเปลี่ยนจริง
    assert len(_hist(db, p)) == n0


@P
def test_bh_003_clear_all_removes_each(db, actors, tree):
    """ล้าง BOM ทั้งชุด (ส่ง []) → แถว remove ครบทุกลูก (qty_after ว่าง) · BOM ว่าง · ล้างซ้ำ = 0"""
    p, (c1, c2, _, _) = tree["parent"], tree["kids"]
    tok = actors.tok["admin"]
    _set(db, tok, p, [(c1, 2), (c2, 7)])
    r = _set(db, tok, p, [])
    assert r["ok"] and r["count"] == 0 and r["changes"] == 2
    assert {(x[2], x[3], x[5], x[6]) for x in _hist(db, p)[2:]} == {("remove", c1, 2, None), ("remove", c2, 7, None)}
    assert _bom(db, p) == {} and _set(db, tok, p, [])["changes"] == 0


@R
def test_bh_004_normalized_qty_no_fake_diff(db, actors, tree):
    """จำนวน 0 / ว่าง / ติดลบ เก็บเป็น 1 → ประวัติเก็บ 1 · ส่งแบบนั้นซ้ำบน BOM ที่เป็น 1 อยู่ = 0 แถว (ไม่มีแก้ปลอม)"""
    p, (c1, c2, c3, _) = tree["parent"], tree["kids"]
    tok = actors.tok["office"]
    _set(db, tok, p, [(c1, 0), (c2, None), (c3, -4)])
    assert {(x[3], x[6]) for x in _hist(db, p)} == {(c1, 1), (c2, 1), (c3, 1)}
    assert _set(db, tok, p, [(c1, 1), (c2, 0), (c3, None)])["changes"] == 0
    assert _bom(db, p) == {c1: 1, c2: 1, c3: 1}


@R
def test_bh_005_duplicate_child_uses_stored_value(db, actors, tree):
    """ลูกซ้ำในรายการเดียวกัน → ตารางเก็บค่าสุดท้าย · ประวัติเทียบค่าที่เก็บจริง (1 แถว ไม่ซ้ำ) · ส่งซ้ำ = 0 แถว"""
    p, (c1, c2, _, _) = tree["parent"], tree["kids"]
    tok = actors.tok["office"]
    r = _set(db, tok, p, [(c1, 2), (c2, 1), (c1, 3)])
    assert r["ok"] and r["changes"] == 2, r
    assert _bom(db, p) == {c1: 3, c2: 1}
    assert {(x[3], x[6]) for x in _hist(db, p)} == {(c1, 3), (c2, 1)}
    assert _set(db, tok, p, [(c1, 5), (c2, 1), (c1, 3)])["changes"] == 0


@P
def test_bh_006_first_save_on_existing_bom(db, actors, tree):
    """(ผู้ใช้ข้อ 1) BOM ที่มีอยู่ก่อนชุด 3 (ประวัติว่าง) → กดบันทึกโดยไม่แก้ = 0 แถว · แก้ 1 ลูก = 1 แถว ก่อน = ค่าที่มีอยู่"""
    p, (c1, c2, c3, _) = tree["parent"], tree["kids"]
    for i, (c, n) in enumerate(((c1, 2), (c2, 6), (c3, 1)), 1):   # เขียนตรงแบบข้อมูลเก่า (ไม่ผ่าน RPC = ไม่มีประวัติ)
        db.execute("insert into bom_components(parent_pm_id, child_pm_id, qty, seq) values(%s,%s,%s,%s)", (p, c, n, i))
    assert _hist(db, p) == []
    tok = actors.tok["office"]
    assert _set(db, tok, p, [(c1, 2), (c2, 6), (c3, 1)], "part_master")["changes"] == 0
    assert _hist(db, p) == []
    assert _set(db, tok, p, [(c1, 2), (c2, 4), (c3, 1)], "part_master")["changes"] == 1
    assert [(x[2], x[3], x[5], x[6]) for x in _hist(db, p)] == [("qty", c2, 6, 4)]


@R
def test_bh_007_part_no_snapshot_kept_after_rename(db, actors, tree):
    """(ผู้ใช้ข้อ 2) แก้เลข Part แม่ / ลูกทีหลัง → เลขในประวัติเดิมไม่เปลี่ยน · ครั้งใหม่ใช้เลขใหม่"""
    p, (c1, _, _, _) = tree["parent"], tree["kids"]
    tok = actors.tok["office"]
    old_p, old_c = (one(db, "select part_no from part_master where id=%s", (x,)) for x in (p, c1))
    _set(db, tok, p, [(c1, 2)])
    db.execute("update part_master set part_no = part_no || '-REN' where id = any(%s::uuid[])", ([p, c1],))
    h = _hist(db, p)
    assert (h[0][4], h[0][11]) == (old_c, old_p)
    _set(db, tok, p, [(c1, 3)])
    h = _hist(db, p)
    assert (h[0][4], h[0][11]) == (old_c, old_p) and (h[1][4], h[1][11]) == (old_c + "-REN", old_p + "-REN")


# ── 2. ทางที่ล้ม = ไม่มีประวัติ BOM ไม่เปลี่ยน ─────────────────────────

@N
def test_bh_008_failures_leave_no_history(db, actors, tree, project):
    """ข้ามโปรเจกต์ / ใส่ตัวเอง / ลูกไม่มีจริง / Part แม่ไม่มีจริง → ok:false · ตั๋วเสีย / ช่างหน้าเครื่อง → ถูกปฏิเสธ · ทุกกรณี BOM เดิม ไม่มีประวัติเพิ่ม"""
    p, (c1, c2, _, _) = tree["parent"], tree["kids"]
    tok = actors.tok["office"]
    _set(db, tok, p, [(c1, 2)])
    before, n0 = _bom(db, p), len(_hist(db, p))
    other = one(db, "insert into projects(code,name) values(%s,'pytest other') returning id", (f"{PREFIX}{secrets.token_hex(3).upper()}",))
    try:
        foreign = _part(db, other, f"{PREFIX}BH-FOREIGN")
        for comps, reason in (([(c2, 1), (foreign, 1)], "cross_project"), ([(c2, 1), (p, 1)], "self_component"),
                              ([(c2, 1), ("00000000-0000-0000-0000-000000000000", 1)], "child_not_found")):
            r = _set(db, tok, p, comps)
            assert r["ok"] is False and r["reason"] == reason, r
        r = one(db, "select public.authz_set_bom(%s,%s,'[]'::jsonb,'plan')", (str(tok), "00000000-0000-0000-0000-000000000000"))
        assert r["reason"] == "parent_not_found"
        for t, msg in (("00000000-0000-0000-0000-000000000000", "unauthorized"), (actors.tok["operator"], "forbidden")):
            with pytest.raises(psycopg.errors.RaiseException, match=msg):
                _set(db, t, p, [])
        assert _bom(db, p) == before and len(_hist(db, p)) == n0
        assert one(db, "select count(*) from bom_history where parent_pm_id = '00000000-0000-0000-0000-000000000000'") == 0
    finally:
        db.execute("delete from part_master where project_id=%s", (other,))
        db.execute("delete from projects where id=%s", (other,))


# ── 3. บันทึกพร้อมกัน ───────────────────────────────────────────

def _race(parent, tok, sets, src="plan"):
    gate = threading.Barrier(len(sets))
    errs = []

    def go(comps):
        try:
            with psycopg.connect(DSN, autocommit=True) as c:
                gate.wait(10)
                arr = [{"child_pm_id": ch, "qty": n} for ch, n in comps]
                c.execute("select public.authz_set_bom(%s,%s,%s::jsonb,%s)", (str(tok), parent, json.dumps(arr), src))
        except Exception as e:  # noqa: BLE001
            errs.append(repr(e))

    ts = [threading.Thread(target=go, args=(s,)) for s in sets]
    for t in ts:
        t.start()
    for t in ts:
        t.join(60)
    return errs


@R
def test_bh_009_parallel_saves_chain(db, actors, tree):
    """10 คนบันทึก BOM ตัวเดียวกันพร้อมกัน (ชุดลูกต่างกัน) → เล่นประวัติตามลำดับ: "ก่อน" ทุกแถว = "หลัง" ของครั้งก่อน · ได้ BOM สุดท้ายตรงตาราง
       (เอาล็อกออก → ข้อนี้ต้องล้ม)"""
    p, kids = tree["parent"], tree["kids"]
    tok = actors.tok["office"]
    start = {kids[0]: 1}
    _set(db, tok, p, [(kids[0], 1)])
    n0 = len(_hist(db, p))
    sets = [[(kids[j], i + j + 1) for j in range(4) if (i >> j) & 1 or j == i % 4] for i in range(10)]
    assert _race(p, tok, sets) == []
    rows = _hist(db, p)[n0:]
    assert len({r[1] for r in rows}) >= 5   # มีหลายครั้งที่เปลี่ยนจริง
    assert _replay(start, rows) == _bom(db, p)


# ── 4. ที่มา (source) ────────────────────────────────────────────

@P
def test_bh_010_sources(db, actors, tree):
    """5 ที่มาเก็บตามที่ส่ง · ค่าอื่น / ว่าง = unknown"""
    p, (c1, *_ ) = tree["parent"], tree["kids"]
    tok = actors.tok["office"]
    for i, s in enumerate((*SOURCES, "hacker", None), 1):
        _set(db, tok, p, [(c1, i)], s)
    assert [x[7] for x in _hist(db, p)] == [*SOURCES, "unknown", "unknown"]


@R
def test_bh_011_web_callers_pass_source():
    """เว็บ: ทุกที่ที่เรียก setBom ส่งที่มา (5 จุด ไม่ซ้ำกัน) · setBom ส่ง p_source + ถอยเรียกแบบเดิมถ้าฐานยังไม่มี"""
    found = []
    for f in ("src/App.jsx", "src/release/releaseApi.js"):
        src = open(os.path.join(ROOT, f), encoding="utf-8").read()
        for m in re.finditer(r"(?<![\w.])setBom\(", src):
            line = src[m.start():src.index("\n", m.start())]
            sm = re.match(r"setBom\([^;]*?,\s*\"(\w+)\"\)", line)
            assert sm, (f, line[:120])
            found.append(sm.group(1))
    assert sorted(found) == sorted(SOURCES), found
    sb = open(os.path.join(ROOT, "src/supabase.js"), encoding="utf-8").read()
    body = sb[sb.index("export async function setBom("):sb.index("export async function getBomHistory(")]
    assert "p_source: source || null" in body and 'isMissingFnErr(error, "authz_set_bom")' in body


@R
def test_bh_012_frozen_web_call_works(db, actors, tree, api):
    """เว็บที่แช่แข็ง (go-live-sec-1) เรียก authz_set_bom 3 ชื่ออาร์กิวเมนต์ ผ่าน PostgREST → บันทึกได้ · ที่มา unknown"""
    old = subprocess.run(["git", "show", "go-live-sec-1:src/supabase.js"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8").stdout
    line = next(x for x in old.splitlines() if '"authz_set_bom"' in x)
    assert re.findall(r"(p_\w+):", line) == ["p_token", "p_parent_pm_id", "p_components"], line
    p, (c1, *_ ) = tree["parent"], tree["kids"]
    r = api("authz_set_bom", {"p_token": str(actors.tok["office"]), "p_parent_pm_id": p, "p_components": [{"child_pm_id": c1, "qty": 2}]})
    assert r["ok"], r
    assert [(x[2], x[6], x[7]) for x in _hist(db, p)] == [("add", 2, "unknown")]


# ── 5. สิทธิ์ ───────────────────────────────────────────────────

@N
def test_bh_013_table_closed_and_grants(db, api):
    """bom_history: RLS เปิด ไม่มี policy · anon / authenticated ไม่มีสิทธิ์ตาราง · อ่านตรงผ่าน REST ไม่ได้
       ฟังก์ชัน: ตัวละ 1 แบบ (ไม่มี overload) · ไม่ให้ PUBLIC · anon / authenticated / service_role เรียกได้"""
    assert one(db, "select relrowsecurity from pg_class where oid='public.bom_history'::regclass")
    assert one(db, "select count(*) from pg_policies where schemaname='public' and tablename='bom_history'") == 0
    for role in ("anon", "authenticated"):
        assert not one(db, f"select has_table_privilege('{role}','public.bom_history','select,insert,update,delete')"), role
    req = urllib.request.Request(f"{api.base}/rest/v1/bom_history?select=id&limit=1", headers={"apikey": _anon()})
    with pytest.raises(urllib.error.HTTPError) as e:
        _OPEN.open(req, timeout=10).read()
    assert e.value.code in (401, 403)
    for fn, sig in (("authz_set_bom", SB4), ("authz_bom_history", BH4)):
        assert one(db, "select count(*) from pg_proc where pronamespace='public'::regnamespace and proname=%s", (fn,)) == 1
        acl = one(db, f"select proacl::text from pg_proc where oid = 'public.{sig}'::regprocedure")
        assert not re.search(r"[{,]=X", acl) and all(f"{r}=X" in acl for r in ("anon", "authenticated", "service_role")), acl


@P
def test_bh_014_read_rpc_roles_and_paging(db, actors, tree, supervisor):
    """authz_bom_history: admin / office / supervisor อ่านได้ · ช่าง = forbidden · ตั๋วเสีย = unauthorized
       ใหม่ก่อน · ทีละ N ครั้ง (แถวของครั้งเดียวกันมาครบ) · more + p_before ไล่ครบทุกครั้งไม่ซ้ำไม่ขาด"""
    p, kids = tree["parent"], tree["kids"]
    tok = actors.tok["office"]
    for i in range(5):
        _set(db, tok, p, [(k, i + 1) for k in kids[: 2 + (i % 3)]], "plan")
    saves = [s for s, in q(db, "select save_id from bom_history where parent_pm_id=%s group by save_id order by max(id) desc", (p,))]
    assert len(saves) == 5
    for t in (actors.tok["admin"], tok, supervisor):
        assert one(db, "select public.authz_bom_history(%s,%s)", (str(t), p))["ok"]
    for t, msg in ((actors.tok["operator"], "forbidden"), ("00000000-0000-0000-0000-000000000000", "unauthorized")):
        with pytest.raises(psycopg.errors.RaiseException, match=msg):
            one(db, "select public.authz_bom_history(%s,%s)", (str(t), p))
    got, before, pages = [], None, 0
    while True:
        r = one(db, "select public.authz_bom_history(%s,%s,2,%s)", (str(tok), p, before))
        pages += 1
        ids = [x["save_id"] for x in r["rows"]]
        page = list(dict.fromkeys(ids))
        assert len(page) <= 2
        for s in page:   # ครั้งเดียวกันมาครบทุกแถว
            assert ids.count(s) == one(db, "select count(*) from bom_history where save_id=%s", (s,))
        got += page
        if not r["more"]:
            break
        assert pages < 5, "หน้าถัดไปไม่ขยับ (p_before ไม่ทำงาน)"
        before = min(x["id"] for x in r["rows"])
    assert pages == 3 and [str(s) for s in saves] == got
    row = one(db, "select public.authz_bom_history(%s,%s,1)", (str(tok), p))["rows"][0]
    assert set(row) >= {"id", "save_id", "at", "change", "child_part_no", "qty_before", "qty_after", "source", "actor_code", "actor_name"}


# ── 6. ลบ / ถอยกลับ ─────────────────────────────────────────────

@P
def test_bh_015_delete_cascades(db, actors, tree):
    """ลบลูก (หลังเอาออกจาก BOM) = ประวัติยังอยู่ เลขลูกยังอ่านได้ · ลบ Part แม่ = ประวัติลบตาม · ลบโปรเจกต์ (authz_delete_project) ไม่ถูกขวาง ประวัติลบตาม"""
    p, (c1, c2, c3, _) = tree["parent"], tree["kids"]
    tok = actors.tok["admin"]
    _set(db, tok, p, [(c1, 1), (c2, 2)])
    _set(db, tok, p, [(c2, 2)])
    c1_no = one(db, "select part_no from part_master where id=%s", (c1,))
    db.execute("delete from part_master where id=%s", (c1,))
    assert one(db, "select count(*) from bom_history where child_pm_id=%s and child_part_no=%s", (c1, c1_no)) == 2
    p2 = _part(db, tree["project"], f"{PREFIX}BH{tree['tag']}-SUB2", "subassembly")
    _set(db, tok, p2, [(c3, 1)])
    db.execute("delete from part_master where id=%s", (p2,))
    assert one(db, "select count(*) from bom_history where parent_pm_id=%s", (p2,)) == 0
    assert one(db, "select count(*) from bom_history where project_id=%s", (tree["project"],)) > 0
    one(db, "select public.authz_delete_project(%s,%s)", (str(tok), tree["project"]))
    assert one(db, "select count(*) from projects where id=%s", (tree["project"],)) == 0
    assert one(db, "select count(*) from bom_history where project_id=%s", (tree["project"],)) == 0


@R
def test_bh_016_rollback_file(db, actors, tree):
    """rollback-bom-history.sql (ในทรานแซกชันแล้วยกเลิก): authz_set_bom กลับเป็นตัวเดิมตามฐานจริง (md5 + สิทธิ์รวม PUBLIC) · ไม่มี overload
       authz_bom_history หาย · ตาราง + ข้อมูลประวัติยังอยู่ · เว็บแช่แข็งเรียก 3 อาร์กิวเมนต์ได้ (ไม่เขียนประวัติ) → ยกเลิก = กลับเป็นชุด 3"""
    p, (c1, c2, *_ ) = tree["parent"], tree["kids"]
    _set(db, actors.tok["office"], p, [(c1, 1)])
    n_all = one(db, "select count(*) from bom_history")
    sql = open(os.path.join(ROOT, "rollback-bom-history.sql"), encoding="utf-8").read()
    assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1
    body = sql.replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")
    with psycopg.connect(DSN) as c:
        c.execute("set local lock_timeout = '10s'")
        c.execute(body)
        rows = c.execute("select md5(replace(prosrc, chr(13), '')), proacl::text, pg_get_function_identity_arguments(oid) from pg_proc where pronamespace='public'::regnamespace and proname='authz_set_bom'").fetchall()
        assert len(rows) == 1 and rows[0][0] == OLD_MD5 and rows[0][2] == "p_token text, p_parent_pm_id uuid, p_components jsonb", rows
        assert re.search(r"[{,]=X", rows[0][1]) and all(f"{r}=X" in rows[0][1] for r in ("anon", "authenticated", "service_role"))
        assert c.execute("select to_regprocedure('public.authz_bom_history(text,uuid,integer,bigint)')").fetchone()[0] is None
        assert c.execute("select count(*) from bom_history").fetchone()[0] == n_all
        r = c.execute("select public.authz_set_bom(%s,%s,%s::jsonb)", (str(actors.tok["office"]), p, json.dumps([{"child_pm_id": c2, "qty": 3}]))).fetchone()[0]
        assert r["ok"] and c.execute("select count(*) from bom_history").fetchone()[0] == n_all
        c.rollback()
    assert one(db, f"select to_regprocedure('public.{SB4}') is not null and to_regprocedure('public.{BH4}') is not null")
    assert _bom(db, p) == {c1: 1}

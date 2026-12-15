"""ไฟล์ 42 migration-backup-closed-2026-12-15.sql (correction-log 11 · เจอจากเทส #7 ข้อ 1)

A) สำรองรายวันไม่ล้มเมื่อมีโปรเจกต์ปิด: ข้อห้าม project_backups_kind_check รับ 'closed'
   + ผลปลายน้ำ: prune ไม่ลบชุดปิด · list_backups คืนชนิด closed · restore_backup กู้จากชุดปิดได้ · หน้าเว็บ 2 รุ่นแสดงชุดปิด
B) backup_extra_export / backup_extra_import ใช้ _mls_require_admin: session ที่ถูกแทน / ถูกบังคับออก / หมดอายุ / ปิดบัญชี / ไม่ใช่ admin เรียกไม่ได้
   + ชื่อ / พารามิเตอร์ / สิทธิ์ / timeout เดิม · เว็บปัจจุบันและ go-live-sec-1 เรียกแบบเดียวกัน
ไฟล์ถอย rollback-backup-closed.sql: คืน 2 ฟังก์ชันเป็นตัวเดิม · คงข้อห้ามที่กว้างขึ้น · ไม่ล้มแม้มีแถว 'closed' แล้ว

ทุกอย่างที่เขียนรันใน transaction ของเทสแล้ว rollback (ยกเว้นแถว session ที่ต้องเห็นผ่านเว็บ — ลบเองตอนจบ)
"""
import gzip
import os
import re
import subprocess
import uuid
from urllib.error import HTTPError

import psycopg
import pytest

from conftest import DSN, one, q
from test_30_multi_station import api, stations  # noqa: F401

pytestmark = pytest.mark.db
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILE42 = "migration-backup-closed-2026-12-15.sql"
ROLLBACK = "rollback-backup-closed.sql"
NEW = {"backup_extra_export": "6e9f77ee86868b649fabaffe0432b308", "backup_extra_import": "6d54d08a11ad80ee66c9ce622aef837c"}
# ตัวเดิม: export = ฐานจริง (ไม่อยู่ใน migration ไหน) · import = ไฟล์ 36 ของชุด 2 (migration-backup-coverage)
OLD = {"backup_extra_export": "0df0ea829feb3ebc4b6709d0ab48c04b", "backup_extra_import": "cd4e3e03e3c474db0289d8dcf96ad556"}
TODAY = "(now() at time zone 'utc')::date"


def _read(name):
    return open(os.path.join(ROOT, name), encoding="utf-8").read().replace("\r\n", "\n")


def _body(name):
    """ไฟล์ SQL แบบไม่มี begin / commit / notify (รันในทรานแซกชันของเทส)"""
    sql = _read(name)
    return sql.replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")


def _md5(c):
    return dict(q(c, "select proname, md5(replace(prosrc, chr(13), '')) from pg_proc where pronamespace = 'public'::regnamespace and proname = any(%s)",
                  (list(NEW),)))


def _chk(c):
    return one(c, "select pg_get_constraintdef(oid) || case when convalidated then '' else ' NOT VALID' end from pg_constraint "
                  "where conrelid = 'public.project_backups'::regclass and conname = 'project_backups_kind_check'")


def _fp(c):
    """ลายนิ้วมือของสิ่งที่เทสนี้แตะ (จุดกู้คืน · สถานะโปรเจกต์ · 2 ฟังก์ชัน · ข้อห้าม)"""
    return (one(c, "select md5(coalesce(string_agg(id::text || kind, ',' order by id), '')) from project_backups"),
            one(c, "select md5(coalesce(string_agg(id::text || coalesce(status, ''), ',' order by id), '')) from projects"),
            _md5(c), _chk(c))


def _txn():
    c = psycopg.connect(DSN)
    c.execute("set local lock_timeout = '10s'")
    return c


def _err(c, sql, args):
    c.execute("savepoint e")
    try:
        c.execute(sql, args).fetchall()
        c.execute("release savepoint e")
        return "ok"
    except psycopg.Error as e:
        c.execute("rollback to savepoint e")
        return str(e).split("\n")[0]


def _kinds(c, pid):
    return sorted(r[0] for r in q(c, "select kind from project_backups where project_id = %s", (pid,)))


# ── A) โปรเจกต์ปิด ──────────────────────────────────────────────────────

@pytest.mark.positive
def test_bc_001_daily_backup_with_closed_project(db, actors, project):
    """มีโปรเจกต์ปิด → สำรองรายวันไม่ล้ม: โปรเจกต์ปิดได้ชุด 'closed' 1 ชุด (ไม่ใช่ auto) · โปรเจกต์อื่นได้ auto ครบ ·
       วันถัดไป (ลบชุด auto ของวันนี้ = จำลองวันใหม่) ไม่ทำชุดปิดซ้ำ · เปิดโปรเจกต์กลับ → ได้ auto และลบชุดปิดทิ้ง ·
       cron_daily_backup (งานรายคืน) ทางเดียวกัน · rollback แล้วไม่มีอะไรเปลี่ยน"""
    before = _fp(db)
    adm = str(actors.tok["admin"])
    with _txn() as c:
        c.execute("update projects set status = 'closed' where id = %s", (project,))
        c.execute(f"delete from project_backups where kind = 'auto' and taken_day = {TODAY}")
        r1 = one(c, "select public.ensure_daily_backup(%s)", (adm,))
        k1 = _kinds(c, project)
        open_ = one(c, "select count(*) from projects where coalesce(status, '') <> 'closed'")
        auto1 = one(c, f"select count(distinct project_id) from project_backups where kind = 'auto' and taken_day = {TODAY}")
        r2 = one(c, "select public.ensure_daily_backup(%s)", (adm,))
        c.execute(f"delete from project_backups where kind = 'auto' and taken_day = {TODAY}")   # วันถัดไป
        r3 = one(c, "select public.cron_daily_backup()")
        k3 = _kinds(c, project)
        c.execute("update projects set status = 'active' where id = %s", (project,))
        c.execute(f"delete from project_backups where kind = 'auto' and taken_day = {TODAY}")
        one(c, "select public.cron_daily_backup()")
        k4 = _kinds(c, project)
        c.rollback()
    assert r1["already"] is False and r1["closed_kept"] >= 1 and r1["created"] == open_ == auto1, r1
    assert k1 == ["closed"], k1
    assert r2["already"] is True and r2["created"] == 0, r2
    assert r3["closed_kept"] == 0 and k3 == ["closed"], (r3, k3)   # ชุดปิดมีแล้ว ไม่ทำซ้ำ
    assert k4 == ["auto"], k4                                     # เปิดกลับ: ได้ auto · ชุดปิดถูกลบ
    assert _fp(db) == before


@pytest.mark.positive
def test_bc_002_closed_rows_downstream(db, actors, project):
    """แถวชนิด 'closed': prune_backups ไม่ลบ (แม้เก่า 40 วัน) แต่ลบ auto เก่า · list_backups คืนชนิด closed ·
       restore_backup จากชุดปิด ได้ทั้ง merge / replace · rollback"""
    before = _fp(db)
    adm = str(actors.tok["admin"])
    with _txn() as c:
        one(c, "select public._mls_snapshot_project_core(%s, 'closed')", (project,))
        bid = one(c, "select id from project_backups where project_id = %s and kind = 'closed'", (project,))
        mk = lambda kind, days: one(c, """insert into project_backups(project_id, project_code, project_name, kind, taken_at, taken_day, data, row_counts, total_rows)
                                          select project_id, project_code, project_name, %s, now() - make_interval(days => %s), (now() - make_interval(days => %s))::date,
                                                 data, row_counts, total_rows from project_backups where id = %s returning id""", (kind, days, days, bid))  # noqa: E731
        old_closed, old_auto = mk("closed", 40), mk("auto", 40)
        n = one(c, "select public.prune_backups()")
        left = {r[0] for r in q(c, "select id from project_backups where id = any(%s)", ([bid, old_closed, old_auto],))}
        listed = {(str(r[0]), r[1]) for r in q(c, "select id, kind from public.list_backups(%s)", (adm,))}
        m = one(c, "select public.restore_backup(%s, %s, 'merge')", (adm, bid))
        r = one(c, "select public.restore_backup(%s, %s, 'replace')", (adm, bid))
        c.rollback()
    assert left == {bid, old_closed} and n >= 1
    assert (str(bid), "closed") in listed and (str(old_closed), "closed") in listed
    assert m.get("ok") and r.get("ok"), (m, r)
    assert _fp(db) == before


def test_bc_003_web_shows_closed_kind_both_versions():
    """หน้าจุดกู้คืน (ปัจจุบัน + go-live-sec-1) แสดงชนิด closed เป็น "ชุดปิดโปรเจค" อยู่แล้ว · ไม่มีที่ไหนกรองทิ้ง"""
    cur = _read("src/App.jsx")
    old = subprocess.run(["git", "show", "go-live-sec-1:src/App.jsx"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8").stdout
    for name, src in (("ปัจจุบัน", cur), ("go-live-sec-1", old)):
        assert 'b.kind === "closed" ? "ชุดปิดโปรเจค"' in src, name


# ── B) ตัวตรวจ admin ตัวเต็ม ────────────────────────────────────────────

@pytest.mark.negative
def test_bc_004_backup_extra_full_admin_guard(db, actors, stations):
    """backup_extra_export / import: admin ปกติผ่าน · ถูกเครื่องอื่นแทน · ถูก authz_force_logout · หมดอายุ · บัญชีปิด ·
       office · operator · พนักงานหน้าเครื่อง · ไม่มี session = ถูกปฏิเสธ (unauthorized / forbidden) · rollback"""
    before = _fp(db)
    adm = str(actors.tok["admin"])
    with _txn() as c:
        tag = uuid.uuid4().hex[:6].upper()
        a2 = one(c, "insert into employees(code, name, role, active, password_hash, multi_session) values(%s, 'pytest admin 2', 'admin', true, '!', true) returning id",
                 (f"PYT-AD2-{tag}",))
        mk = lambda: str(one(c, "insert into sessions(employee_id, role) values(%s, 'admin') returning token", (a2,)))  # noqa: E731
        sup, exp, kicked = mk(), mk(), mk()   # authz_force_logout เตะทุกเซสชันของบัญชี a2 (ไม่แตะบัญชี admin ของเทส)
        c.execute("update sessions set superseded_at = now() where token = %s::uuid", (sup,))
        c.execute("update sessions set expires_at = now() - interval '1 minute' where token = %s::uuid", (exp,))
        ok_before = _err(c, "select public.backup_extra_export(%s)", (kicked,))
        fl = one(c, "select public.authz_force_logout(%s, md5(%s))", (adm, kicked))
        dis = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest disabled admin', 'admin', false, '!') returning id", (f"PYT-AD3-{tag}",))
        dis_tok = str(one(c, "insert into sessions(employee_id, role) values(%s, 'admin') returning token", (dis,)))
        bad = {"ถูกแทน": sup, "ถูกบังคับออก": kicked, "หมดอายุ": exp, "บัญชีปิด": dis_tok, "office": str(actors.tok["office"]),
               "operator": str(actors.tok["operator"]), "หน้าเครื่อง": stations[0]["token"], "ไม่มี session": str(uuid.uuid4())}
        got = {}
        for who, tok in bad.items():
            got[("export", who)] = _err(c, "select public.backup_extra_export(%s)", (tok,))
            got[("import", who)] = _err(c, "select public.backup_extra_import(%s, '{}'::jsonb)", (tok,))
        good = (_err(c, "select public.backup_extra_export(%s)", (adm,)), _err(c, "select public.backup_extra_import(%s, '{}'::jsonb)", (adm,)),
                one(c, "select public.backup_extra_import(%s, '{}'::jsonb)", (adm,)),
                one(c, "select public.backup_extra_import(%s, '[]'::jsonb)", (adm,)))
        c.rollback()
    assert ok_before == "ok" and fl.get("ok"), (ok_before, fl)
    wrong = {k: v for k, v in got.items() if not re.match(r"(unauthorized|forbidden)", v)}
    assert not wrong, wrong
    assert good[:2] == ("ok", "ok") and good[2]["ok"] is True and good[3] == {"ok": False, "reason": "bad_data"}, good
    assert good[2]["tables"] and all(t["inserted"] == 0 and t["failed"] == 0 for t in good[2]["tables"].values()), good[2]   # ก้อนว่าง = ไม่เพิ่มอะไร
    assert _fp(db) == before


@pytest.mark.negative
def test_bc_005_superseded_rejected_through_web(db, actors, api):
    """ผ่านเว็บจริง (anon key): session admin ที่ถูกแทน → backup_extra_export / import ถูกปฏิเสธ · session admin ปกติเรียกได้"""
    sup = one(db, "insert into sessions(employee_id, role) values(%s, 'admin') returning token", (actors.emp["admin"],))
    try:
        db.execute("update sessions set superseded_at = now() where token = %s", (sup,))
        for fn, args in (("backup_extra_export", {}), ("backup_extra_import", {"p_data": {}})):
            with pytest.raises(HTTPError) as e:
                api(fn, {"p_token": str(sup), **args})
            raw = e.value.read()
            body = (gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw).decode("utf-8", "replace")
            assert "unauthorized" in body, (fn, body[:200])
        assert api("backup_extra_import", {"p_token": str(actors.tok["admin"]), "p_data": {}})["ok"] is True
    finally:
        db.execute("delete from sessions where token = %s", (sup,))


def test_bc_006_signature_grants_web_compat(db):
    """2 ฟังก์ชัน: ตัวเดียว (ไม่มี overload) · security definer · search_path / timeout เดิม (20s / 60s) · anon / authenticated เรียกได้ ·
       เนื้อโค้ด = ไฟล์ 42 · เว็บปัจจุบันและ go-live-sec-1 ส่งอาร์กิวเมนต์ชุดเดียวกัน (p_token / p_token + p_data)"""
    rows = q(db, """select proname, pg_get_function_identity_arguments(oid), prosecdef, proconfig,
                           has_function_privilege('anon', oid, 'execute'), has_function_privilege('authenticated', oid, 'execute')
                      from pg_proc where pronamespace = 'public'::regnamespace and proname = any(%s) order by 1""", (list(NEW),))
    assert [(r[0], r[1]) for r in rows] == [("backup_extra_export", "p_token text"), ("backup_extra_import", "p_token text, p_data jsonb")]
    assert all(r[2] and r[4] and r[5] for r in rows), rows
    assert rows[0][3] == ["search_path=public", "statement_timeout=20s"] and rows[1][3] == ["search_path=public", "statement_timeout=60s"]
    assert _md5(db) == NEW
    for ref in (None, "go-live-sec-1"):
        src = _read("src/supabase.js") if ref is None else subprocess.run(["git", "show", f"{ref}:src/supabase.js"], cwd=ROOT,
                                                                           capture_output=True, text=True, encoding="utf-8").stdout
        assert 'rpc("backup_extra_export", { p_token: authToken() })' in src, ref
        assert 'rpc("backup_extra_import", { p_token: authToken(), p_data: extra })' in src, ref


def test_bc_007_no_backup_admin_fn_on_weak_session_check(db):
    """กวาด: ฟังก์ชันกลุ่มสำรอง / กู้ / Export / นำเข้า / snapshot ที่รับ p_token ต้องไม่ตรวจผู้เรียกด้วย _mls_session_employee
       (ตัวนั้นไม่ดู superseded_at) — ต้องใช้ _mls_require_admin หรือ _require"""
    rows = q(db, """select proname, prosrc from pg_proc where pronamespace = 'public'::regnamespace
                     and proname ~ '(backup|restore|snapshot|import|export|prune)' and proname !~ '^_'
                     and pg_get_function_identity_arguments(oid) ~ 'p_token'""")
    assert len(rows) >= 9, [r[0] for r in rows]
    weak = [n for n, s in rows if "_mls_session_employee" in s]
    assert not weak, weak
    none = [n for n, s in rows if not re.search(r"_mls_require_admin|public\._require\(", s)]
    assert not none, none


# ── ไฟล์ 42 รันซ้ำ / ไฟล์ถอย ─────────────────────────────────────────────

@pytest.mark.boundary
def test_bc_008_rerun_and_rollback_with_closed_rows(db, project):
    """มีแถว 'closed' อยู่แล้ว (ในทรานแซกชัน):
       - ไฟล์ 42 รันซ้ำได้ (ตรวจแถวเดิมผ่าน) · ผลเท่าเดิม
       - ไฟล์ถอยรัน 2 รอบไม่ล้ม · 2 ฟังก์ชันกลับเป็นตัวเดิม (md5) · ข้อห้ามยังรับ 'closed' และตรวจแถวเดิมแล้ว (ไม่ใช่ NOT VALID) · แถวเดิมอยู่ครบ
       - ไฟล์ถอยไม่มีคำสั่งหดข้อห้าม / ลบข้อมูล · ใส่ไฟล์ 42 กลับได้ → md5 ใหม่
       rollback ทั้งหมด"""
    before = _fp(db)
    rb = _body(ROLLBACK)
    assert _read(ROLLBACK).count("\nbegin;") == 1 and _read(ROLLBACK).count("\ncommit;") == 1
    assert not re.search(r"(?im)^\s*(alter\s+table|delete|drop|truncate|update)\b", rb), "ไฟล์ถอยต้องไม่แตะข้อห้าม / ข้อมูล"
    with _txn() as c:
        one(c, "select public._mls_snapshot_project_core(%s, 'closed')", (project,))
        n0 = one(c, "select count(*) from project_backups where kind = 'closed'")
        c.execute(_body(FILE42))
        a = (_md5(c), _chk(c))
        c.execute(rb)
        c.execute(rb)
        b = (_md5(c), _chk(c), one(c, "select count(*) from project_backups where kind = 'closed'"))
        c.execute(_body(FILE42))
        d = _md5(c)
        c.rollback()
    closed_ok = "CHECK ((kind = ANY (ARRAY['auto'::text, 'manual'::text, 'closed'::text])))"
    assert n0 >= 1 and a == (NEW, closed_ok), a
    assert b == (OLD, closed_ok, n0), b
    assert d == NEW
    assert _fp(db) == before


def test_bc_009_rollback_bodies_match_production():
    """เนื้อโค้ดในไฟล์ถอย = ตัวเดิมจริง: export = สำเนาฐานจริง (.sim/prod-dump ถ้ามี) · import = ไฟล์ 36 ของชุด 2"""
    import hashlib
    rb = _read(ROLLBACK)
    bodies = dict(re.findall(r"create or replace function public\.(backup_extra_\w+)\(.*?as \$\$(.*?)\$\$;", rb, re.S))
    assert {k: hashlib.md5(v.encode()).hexdigest() for k, v in bodies.items()} == OLD
    b2 = _read("migration-backup-coverage-2026-12-14.sql")
    assert bodies["backup_extra_import"] in b2
    dump = os.path.join(ROOT, ".sim", "prod-dump", "schema.sql")
    if os.path.exists(dump):
        d = open(dump, encoding="utf-8").read().replace("\r\n", "\n")
        m = re.search(r'FUNCTION "public"\."backup_extra_export"\("p_token" "text"\) RETURNS "jsonb".*?AS \$\$(.*?)\$\$;', d, re.S)
        assert m and m.group(1) == bodies["backup_extra_export"]


def test_bc_010_batch2_rows_replaced_by_batch3_are_exactly_known():
    """แถวของ go-live-2-check ที่ชุด 3 ประกาศว่าแทนแล้ว (gone_fn / fn ใน go-live-3-check) ต้องเป็นชุดที่รู้จักพอดี
       → เพิ่มแถว fn ชื่อเดียวกับของชุด 2 โดยไม่ตั้งใจ (กลบ ✗ ของชุด 2) = เทสตก ต้องมาเติมที่นี่พร้อมเหตุผล"""
    rx = r"\('(?:gone_fn|fn)',\s*'([^']+)'"
    b2 = set(re.findall(r"\('fn',\s*'([^']+)'", _read("go-live-2-check.sql")))
    b3 = set(re.findall(rx, _read("go-live-3-check.sql")))
    assert b2 & b3 == {
        "record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, "
        "p_status text, p_client_id uuid, p_recorded_at timestamp with time zone, p_operation_id uuid)",   # ไฟล์ 38 (#5) ลบตัว 9 พารามิเตอร์
        "backup_extra_import(p_token text, p_data jsonb)",                                                 # ไฟล์ 42 แทนเนื้อโค้ด
        "session_takeover(p_token uuid)",                                                                  # ไฟล์ 43 แทนเนื้อโค้ด
    }, b2 & b3
    n = 176 - len(b2 & b3)
    assert f"{n}/176" in _read("scripts/go-live-bundle.mjs") and f"{n}/176" in _read("GO-LIVE.md"), n

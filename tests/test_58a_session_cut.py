"""ไฟล์ 43 migration-session-cut-2026-12-15.sql (correction-log 12 · เจอจากเทส #7 ข้อ 2 · ผู้ใช้อนุมัติ D1)

F1) change_my_password สำเร็จ → session อื่นของบัญชีเดียวกันถูกแทน + หมดอายุทันที
    (_mls_session_employee / _mls_require_admin ไม่รับ · heartbeat บอก superseded + expired → หน้าเว็บ / หน้าเครื่องเด้งล็อกอิน)
    session ที่กดเปลี่ยนใช้ต่อได้ · จำนวนที่ตัดคืนใน signed_out
F2) token ที่ถูกแทน / ถูกบังคับออก เปลี่ยนรหัสไม่ได้ (unauthorized · รหัสเดิมไม่เปลี่ยน)
F3) token ที่ถูกแทน takeover ไม่ได้ (session ตัวจริงไม่ถูกตัด) · ล็อกอินใหม่ปกติ takeover ได้เหมือนเดิม
ไฟล์ถอย rollback-session-cut.sql: คืน 2 ฟังก์ชันเป็นตัวก่อนชุด 3 · ไม่แตะข้อมูล

ทุกอย่างรันใน transaction ของเทสแล้ว rollback ยกเว้นเทสผ่านเว็บ (บัญชี PYT- ที่สร้างเอง — ลบเองตอนจบ · ตรวจความสะอาดท้ายไฟล์)
"""
import gzip
import hashlib
import os
import re
import subprocess
import uuid
from urllib.error import HTTPError

import psycopg
import pytest

from conftest import DSN, PREFIX, after_sec2, one, q
from test_30_multi_station import api  # noqa: F401

pytestmark = pytest.mark.db
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILE43 = "migration-session-cut-2026-12-15.sql"
ROLLBACK = "rollback-session-cut.sql"
NEW = {"change_my_password": "30e4e85aa27ab4bb86ce4edf278ad2bb", "session_takeover": "d1e4d74f2eb4579e4d5472ea50cf9acf"}
# ตัวก่อนชุด 3: change_my_password = ฐานจริง (+ search_path ของ go-live-1) · session_takeover = go-live-1
OLD = {"change_my_password": "01a10752c072005ca8ed33b452e7cfc0", "session_takeover": "965aa478170ad9fa15504dbda154c4f9"}


def _read(name):
    return open(os.path.join(ROOT, name), encoding="utf-8").read().replace("\r\n", "\n")


def _body(name):
    return _read(name).replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")


def _git(ref, path):
    return subprocess.run(["git", "show", f"{ref}:{path}"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8").stdout


def _md5(c):
    return dict(q(c, "select proname, md5(replace(prosrc, chr(13), '')) from pg_proc where pronamespace = 'public'::regnamespace and proname = any(%s)",
                  (list(NEW),)))


def _txn():
    c = psycopg.connect(DSN)
    c.execute("set local lock_timeout = '10s'")
    return c


def _err(c, sql, args=None):
    c.execute("savepoint e")
    try:
        r = c.execute(sql, args).fetchall()
        c.execute("release savepoint e")
        return r
    except psycopg.Error as e:
        c.execute("rollback to savepoint e")
        return str(e).split("\n")[0]


def _emp(c, role="admin", pw=None, machine=None, multi=True):
    """บัญชี PYT- รหัส bcrypt (ในทรานแซกชันของผู้เรียก)"""
    pw = pw or uuid.uuid4().hex
    code = f"{PREFIX}SC-{uuid.uuid4().hex[:6].upper()}"
    e = one(c, "insert into employees(code, name, role, active, password_hash, multi_session, machine_id) "
               "values(%s, 'pytest session cut', %s, true, extensions.crypt(%s, extensions.gen_salt('bf', 6)), %s, %s) returning id",
            (code, role, pw, multi, machine))
    return e, code, pw


def _sess(c, e, role="admin"):
    return str(one(c, "insert into sessions(employee_id, role) values(%s, %s) returning token", (e, role)))


def _hb(c, tok):
    r = one(c, "select public.session_heartbeat(%s)", (tok,))
    return (r["exists"], r["superseded"], r["expired"])


def _emp_ok(c, tok):
    return one(c, "select (public._mls_session_employee(%s)).id", (tok,)) is not None


def _admin_ok(c, tok):
    r = _err(c, "select public._mls_require_admin(%s)", (tok,))
    return not isinstance(r, str)


def _hash(c, e):
    return one(c, "select password_hash from employees where id = %s", (e,))


# ── F1) เปลี่ยนรหัส = ตัด session อื่น ──────────────────────────────────────────

@pytest.mark.positive
def test_sc_001_change_password_cuts_other_sessions(db):
    """บัญชี admin มี 4 session: A (กดเปลี่ยน) · B / C ปกติ · D ถูกแทนไว้ก่อนแล้วแต่ยังไม่หมดอายุ
       → ok + signed_out = 3 · B / C / D: ถูกแทน + หมดอายุ · ตัวตรวจทั้งสองแบบไม่รับ · heartbeat บอก superseded + expired (เว็บเด้ง)
       · A ใช้ต่อได้ทุกตัวตรวจ · heartbeat ของ A ปกติ · เปลี่ยนซ้ำ signed_out = 0 · บัญชีอื่นไม่โดน
       · รหัสใหม่ใช้ล็อกอินได้ รหัสเดิมไม่ได้"""
    with _txn() as c:
        e, code, pw = _emp(c)
        other, _, _ = _emp(c)
        a, b, cc, d = (_sess(c, e) for _ in range(4))
        o = _sess(c, other)
        c.execute("update sessions set superseded_at = now() - interval '1 minute' where token = %s", (d,))
        assert all(_emp_ok(c, t) for t in (a, b, cc)) and _admin_ok(c, b)
        r = one(c, "select public.change_my_password(%s, %s, 'new-pass-1')", (a, pw))
        assert r == {"ok": True, "signed_out": 3}, r
        for t in (b, cc, d):
            assert _hb(c, t) == (True, True, True), t
            assert not _emp_ok(c, t) and not _admin_ok(c, t), t
        # D ถูกแทนไว้ก่อน → เวลาที่ถูกแทนเดิมไม่ถูกทับ
        assert one(c, "select superseded_at < now() from sessions where token = %s", (d,)) is True
        assert _hb(c, a) == (True, False, False) and _emp_ok(c, a) and _admin_ok(c, a)
        assert _hb(c, o) == (True, False, False) and _emp_ok(c, o)
        r2 = one(c, "select public.change_my_password(%s, 'new-pass-1', 'new-pass-2')", (a, ))
        assert r2 == {"ok": True, "signed_out": 0}, r2
        assert one(c, "select count(*) from public.verify_login(%s, 'new-pass-2')", (code,)) == 1
        assert _err(c, "select * from public.verify_login(%s, %s)", (code, pw)) == []
        c.rollback()


@pytest.mark.negative
def test_sc_002_failed_change_cuts_nothing(db):
    """รหัสเดิมผิด / รหัสใหม่สั้น → ไม่ตัดใคร · hash เดิม"""
    with _txn() as c:
        e, _, pw = _emp(c)
        a, b = _sess(c, e), _sess(c, e)
        h0 = _hash(c, e)
        assert one(c, "select public.change_my_password(%s, 'wrong', 'new-pass-1')", (a,)) == {"ok": False, "reason": "wrong_old"}
        assert one(c, "select public.change_my_password(%s, %s, 'abc')", (a, pw)) == {"ok": False, "reason": "too_short"}
        assert _hash(c, e) == h0 and _hb(c, b) == (True, False, False) and _admin_ok(c, b)
        c.rollback()


# ── F2) token ที่ถูกแทน / ถูกบังคับออก เปลี่ยนรหัสไม่ได้ ───────────────────────────

@pytest.mark.negative
def test_sc_003_superseded_token_cannot_change_password(db, actors):
    """3 ทางที่ทำให้ token ถูกแทน: ตั้ง superseded ตรง · authz_force_logout (admin ตัวจริง) · ล็อกอินเครื่องใหม่ (บัญชีหน้าเครื่อง single session)
       → change_my_password ไม่รับ (unauthorized) · hash เดิม · session ตัวจริงไม่ถูกตัด
       + token หมดอายุ / บัญชีปิด ก็ไม่รับ (เหมือนเดิม)"""
    with _txn() as c:
        e, _, pw = _emp(c)
        bad, good = _sess(c, e), _sess(c, e)
        c.execute("update sessions set superseded_at = now() where token = %s", (bad,))
        h0 = _hash(c, e)
        r = _err(c, "select public.change_my_password(%s, %s, 'new-pass-1')", (bad, pw))
        assert isinstance(r, str) and "unauthorized" in r, r
        assert _hash(c, e) == h0 and _hb(c, good) == (True, False, False)

        # authz_force_logout โดย admin จริง (actors) → เป้าหมายถูกแทนทุกตัว
        e2, _, pw2 = _emp(c, role="office")
        t2 = _sess(c, e2, "office")
        fl = one(c, "select public.authz_force_logout(%s, md5(%s))", (str(actors.tok["admin"]), t2))
        assert fl.get("ok") is True, fl
        r = _err(c, "select public.change_my_password(%s, %s, 'new-pass-1')", (t2, pw2))
        assert isinstance(r, str) and "unauthorized" in r, r

        # บัญชีหน้าเครื่อง single session: ล็อกอินเครื่องใหม่ → token เก่าถูกแทน → เปลี่ยนรหัสไม่ได้ · token ใหม่เปลี่ยนได้
        m = one(c, "insert into machines(code, name, active) values(%s, 'pytest sc', true) returning id", (f"{PREFIX}SC-M{uuid.uuid4().hex[:4]}",))
        e3, _, pw3 = _emp(c, role="operator", machine=m, multi=False)
        old3 = _sess(c, e3, "operator")
        new3 = _sess(c, e3, "operator")
        assert _hb(c, old3)[1] is True
        r = _err(c, "select public.change_my_password(%s, %s, 'new-pass-1')", (old3, pw3))
        assert isinstance(r, str) and "unauthorized" in r, r
        assert one(c, "select public.change_my_password(%s, %s, 'new-pass-1')", (new3, pw3))["ok"] is True

        # หมดอายุ / บัญชีปิด (พฤติกรรมเดิม)
        e4, _, pw4 = _emp(c)
        t4 = _sess(c, e4)
        c.execute("update sessions set expires_at = now() - interval '1 second' where token = %s", (t4,))
        assert "unauthorized" in _err(c, "select public.change_my_password(%s, %s, 'new-pass-1')", (t4, pw4))
        t5 = _sess(c, e4)
        c.execute("update employees set active = false where id = %s", (e4,))
        assert "unauthorized" in _err(c, "select public.change_my_password(%s, %s, 'new-pass-1')", (t5, pw4))
        c.rollback()


# ── F3) takeover ───────────────────────────────────────────────────────────

@pytest.mark.negative
def test_sc_004_superseded_token_cannot_take_over(db):
    """token ที่ถูกแทน → session_takeover = unauthorized · session ตัวจริงยังใช้ได้ (ไม่ถูกเตะกลับ)
       + token หมดอายุ / ไม่มีอยู่ → unauthorized เหมือนเดิม"""
    with _txn() as c:
        e, _, _ = _emp(c)
        bad, good = _sess(c, e), _sess(c, e)
        c.execute("update sessions set superseded_at = now() where token = %s", (bad,))
        assert one(c, "select public.session_takeover(%s::uuid)", (bad,)) == {"ok": False, "reason": "unauthorized"}
        assert _hb(c, good) == (True, False, False) and _admin_ok(c, good)
        c.execute("update sessions set expires_at = now() - interval '1 second' where token = %s", (good,))
        assert one(c, "select public.session_takeover(%s::uuid)", (good,)) == {"ok": False, "reason": "unauthorized"}
        assert one(c, "select public.session_takeover(%s::uuid)", (str(uuid.uuid4()),)) == {"ok": False, "reason": "unauthorized"}
        c.rollback()


@pytest.mark.positive
def test_sc_005_fresh_login_takeover_unchanged(db):
    """ล็อกอินใหม่ตามปกติ (verify_login) แล้วกด "ใช้เครื่องนี้แทน" → ok + removed = จำนวน session อื่นที่ยังไม่ถูกแทน
       ตัวที่ถูกแทนไว้ก่อนไม่นับซ้ำ · session ใหม่ใช้ได้ · ตัวเก่า heartbeat superseded (ไม่หมดอายุ → หน้าเครื่องยังส่งคิวค้างได้ก่อนเด้ง)
       · บัญชีหน้าเครื่อง single session: ล็อกอินใหม่ takeover ได้ (removed 0 เพราะ trigger แทนให้แล้ว)"""
    with _txn() as c:
        e, code, pw = _emp(c)
        s1, s2, s3 = _sess(c, e), _sess(c, e), _sess(c, e)
        c.execute("update sessions set superseded_at = now() where token = %s", (s3,))
        tok = str(one(c, "select token from public.verify_login(%s, %s)", (code, pw)))
        assert one(c, "select public.session_takeover(%s::uuid)", (tok,)) == {"ok": True, "removed": 2}
        for t in (s1, s2):
            assert _hb(c, t) == (True, True, False), t
        assert _hb(c, tok) == (True, False, False) and _admin_ok(c, tok)

        m = one(c, "insert into machines(code, name, active) values(%s, 'pytest sc', true) returning id", (f"{PREFIX}SC-M{uuid.uuid4().hex[:4]}",))
        e3, code3, pw3 = _emp(c, role="operator", machine=m, multi=False)
        old = _sess(c, e3, "operator")
        tok3 = str(one(c, "select token from public.verify_login(%s, %s)", (code3, pw3)))
        assert one(c, "select public.session_takeover(%s::uuid)", (tok3,)) == {"ok": True, "removed": 0}
        assert _hb(c, old)[1] is True and _hb(c, tok3) == (True, False, False)
        assert one(c, "select public.session_takeover(%s::uuid)", (old,)) == {"ok": False, "reason": "unauthorized"}
        c.rollback()


# ── ผ่านเว็บจริง (anon key) ───────────────────────────────────────────────────

@pytest.mark.negative
def test_sc_006_through_web(db, api):
    """ผ่าน PostgREST: token ที่ถูกแทนเปลี่ยนรหัสไม่ได้ (unauthorized) · takeover ไม่ได้ · token ตัวจริงเปลี่ยนรหัสได้ + signed_out
       · หลังเปลี่ยน heartbeat ของเครื่องอื่นบอก superseded + expired · บัญชี PYT- ลบเองตอนจบ"""
    e, _, pw = _emp(db)
    try:
        bad, good, other = _sess(db, e), _sess(db, e), _sess(db, e)
        db.execute("update sessions set superseded_at = now() where token = %s", (bad,))
        with pytest.raises(HTTPError) as ex:
            api("change_my_password", {"p_token": bad, "p_old": pw, "p_new": "new-pass-1"})
        raw = ex.value.read()
        body = (gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw).decode("utf-8", "replace")
        assert "unauthorized" in body, body[:200]
        assert api("session_takeover", {"p_token": bad}) == {"ok": False, "reason": "unauthorized"}
        assert _hb(db, good) == (True, False, False)
        assert api("change_my_password", {"p_token": good, "p_old": pw, "p_new": "new-pass-1"}) == {"ok": True, "signed_out": 2}   # other + bad (ถูกแทนแต่ยังไม่หมดอายุ → หมดอายุด้วย)
        hb = api("session_heartbeat", {"p_token": other})
        assert hb["superseded"] is True and hb["expired"] is True, hb
        assert api("session_heartbeat", {"p_token": good})["superseded"] is False
    finally:
        db.execute("delete from sessions where employee_id = %s", (e,))
        db.execute("delete from audit_log where actor_id = %s", (e,))
        db.execute("delete from employees where id = %s", (e,))


# ── ความเข้ากันได้ / สิทธิ์ ────────────────────────────────────────────────────

def test_sc_007_signature_grants_web_compat(db):
    """2 ฟังก์ชัน: ตัวเดียว · security definer · search_path เดิม · anon / authenticated เรียกได้ · เนื้อโค้ด = ไฟล์ 43
       เว็บปัจจุบันและ go-live-sec-1: เรียกด้วยอาร์กิวเมนต์ชุดเดิม · ใช้แค่ ok / reason (คีย์ signed_out ใหม่ไม่กระทบ)
       · หน้าเครื่องเช็ก expired ก่อน superseded (หมดอายุ = ล็อกอินใหม่ คิวค้างไม่หาย) · หน้าออฟฟิศ expired / superseded = ออก"""
    rows = q(db, """select proname, pg_get_function_identity_arguments(oid), prosecdef, proconfig,
                           has_function_privilege('anon', oid, 'execute'), has_function_privilege('authenticated', oid, 'execute')
                      from pg_proc where pronamespace = 'public'::regnamespace and proname = any(%s) order by 1""", (list(NEW),))
    assert [(r[0], r[1]) for r in rows] == [("change_my_password", "p_token text, p_old text, p_new text"), ("session_takeover", "p_token uuid")]
    assert all(r[2] and r[4] and r[5] for r in rows), rows
    assert rows[0][3] == ["search_path=public, extensions"] and rows[1][3] == ["search_path=public"], rows
    assert _md5(db) == after_sec2(NEW)
    for ref in (None, "go-live-sec-1"):
        rd = (lambda p: _read(p)) if ref is None else (lambda p, ref=ref: _git(ref, p).replace("\r\n", "\n"))
        sb, au, st, app = rd("src/supabase.js"), rd("src/auth.js"), rd("src/Station.jsx"), rd("src/App.jsx")
        assert 'rpc("change_my_password", { p_token: authToken(), p_old: oldPw, p_new: newPw })' in sb, ref
        assert 'rpc("session_takeover", { p_token: token })' in au, ref
        i_exp, i_sup = st.find("r.expired || r.exists === false))"), st.find("if (r && r.superseded)")
        assert 0 < i_exp < i_sup, (ref, i_exp, i_sup)
        assert "signed_out" not in sb + app, ref


def test_sc_008_rollback_rerun_restores_old(db):
    """ในทรานแซกชัน: ไฟล์ 43 รันซ้ำได้ · ไฟล์ถอยรัน 2 รอบ → md5 เดิม (ตัวเก่ารับ token ที่ถูกแทน = พฤติกรรมเดิมกลับมาจริง)
       · ใส่ไฟล์ 43 กลับ → md5 ใหม่ · ไฟล์ถอยไม่มีคำสั่งแตะข้อมูล / สิทธิ์ · ฐานไม่เปลี่ยนหลัง rollback"""
    rb = _body(ROLLBACK)
    assert _read(ROLLBACK).count("\nbegin;") == 1 and _read(ROLLBACK).count("\ncommit;") == 1
    outside = re.sub(r"(?s)\$function\$.*?\$function\$", "", rb)                  # นอกเนื้อฟังก์ชัน
    assert not re.search(r"(?im)^\s*(alter|delete|drop|truncate|update|insert|grant|revoke)\b", outside), "ไฟล์ถอยต้องมีแค่ create or replace"
    assert len(re.findall(r"(?im)^create or replace function", rb)) == 2
    before = _md5(db)
    with _txn() as c:
        c.execute(_body(FILE43))
        a = _md5(c)
        c.execute(rb)
        c.execute(rb)
        b = _md5(c)
        e, _, pw = _emp(c)
        bad = _sess(c, e)
        c.execute("update sessions set superseded_at = now() where token = %s", (bad,))
        old_take = one(c, "select public.session_takeover(%s::uuid)", (bad,))
        c.execute(_body(FILE43))
        d = _md5(c)
        c.rollback()
    assert a == NEW and b == OLD and d == NEW, (a, b, d)
    assert old_take["ok"] is True                       # ตัวเดิม: token ที่ถูกแทน takeover ได้ (= F3)
    assert _md5(db) == before == after_sec2(NEW)


def test_sc_009_rollback_bodies_match_pre_batch3():
    """เนื้อโค้ดในไฟล์ถอย = ตัวก่อนชุด 3: session_takeover = go-live-1.sql · change_my_password = สำเนาฐานจริง (ถ้ามี .sim/prod-dump)"""
    rb = _read(ROLLBACK)
    bodies = dict(re.findall(r"(?is)create or replace function public\.(\w+)\(.*?as \$function\$(.*?)\$function\$", rb))
    assert {k: hashlib.md5(v.encode()).hexdigest() for k, v in bodies.items()} == OLD
    g1 = _read("go-live-1.sql")
    m = re.search(r"create or replace function public\.session_takeover\(p_token uuid\).*?as \$function\$(.*?)\$function\$;", g1, re.S)
    assert m and m.group(1) == bodies["session_takeover"]
    dump = os.path.join(ROOT, ".sim", "prod-dump", "schema.sql")
    if os.path.exists(dump):
        d = open(dump, encoding="utf-8").read().replace("\r\n", "\n")
        m = re.search(r'FUNCTION "public"\."change_my_password"\("p_token" "text", "p_old" "text", "p_new" "text"\) RETURNS "jsonb".*?AS \$_\$(.*?)\$_\$;', d, re.S)
        assert m and m.group(1) == bodies["change_my_password"]


@pytest.mark.boundary
def test_sc_011_station_queue_survives_password_cut(db):
    """หน้าเครื่องที่มีคิวค้าง ถูกตัดเพราะเจ้าของบัญชีเปลี่ยนรหัสจากอีกเครื่อง:
       - record_machine_work ด้วย token ที่ถูกตัด = {ok:false, reason:'unauthorized'} (ไม่ใช่ error → คิวในเว็บหยุดส่ง เก็บงานไว้)
       - ล็อกอินใหม่ด้วยรหัสใหม่ → token ใหม่ผ่านด่านตรวจ session (ไปถึงขั้นหา QR) = ส่งคิวต่อได้
       - โค้ดเว็บ (ปัจจุบัน + go-live-sec-1): คิวเจอ unauthorized = หยุดและเก็บ · heartbeat expired = ล็อกอินใหม่ก่อนทาง superseded"""
    with _txn() as c:
        m = one(c, "insert into machines(code, name, active) values(%s, 'pytest sc', true) returning id", (f"{PREFIX}SC-M{uuid.uuid4().hex[:4]}",))
        e, code, pw = _emp(c, role="operator", machine=m, multi=True)
        station, office = _sess(c, e, "operator"), _sess(c, e, "operator")
        args = ("PYT-SC-NOQR", 1, 1000, 10, "finished", str(uuid.uuid4()), None, None, False)
        rmw = "select public.record_machine_work(%s, %s, %s, %s, %s, %s, %s::uuid, %s, %s, %s)"
        assert one(c, rmw, (station, *args)).get("reason") != "unauthorized"      # ก่อนตัด: ผ่านด่าน session
        assert one(c, "select public.change_my_password(%s, %s, 'new-pass-1')", (office, pw))["ok"] is True
        assert _hb(c, station) == (True, True, True)
        assert one(c, rmw, (station, *args)) == {"ok": False, "reason": "unauthorized"}
        tok = str(one(c, "select token from public.verify_login(%s, 'new-pass-1')", (code,)))
        assert one(c, rmw, (tok, *args)).get("reason") != "unauthorized"
        c.rollback()
    for ref in (None, "go-live-sec-1"):
        sb = _read("src/supabase.js") if ref is None else _git(ref, "src/supabase.js").replace("\r\n", "\n")
        assert 'if (data.reason === "unauthorized") { authExpired = true; break; }' in sb, ref


def test_sc_010_no_leftovers(db):
    """ท้ายไฟล์: ไม่มีบัญชี / session / เครื่อง / ล็อกอินผิด ของ PYT-SC ค้าง"""
    like = f"{PREFIX}SC-%"
    assert one(db, "select count(*) from employees where code like %s", (like,)) == 0
    assert one(db, "select count(*) from machines where code like %s", (like,)) == 0
    assert one(db, "select count(*) from login_attempts where code like lower(%s)", (like,)) == 0
    assert one(db, "select count(*) from sessions s left join employees e on e.id = s.employee_id where e.id is null") == 0

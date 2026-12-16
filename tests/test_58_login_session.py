"""#7 ข้อ 2 — ล็อกอิน / session ครบวงจร (ต่อจาก test_58a ไฟล์ 43 · test_58b ไฟล์ 44)

1) ล็อกอิน: สำเร็จ / รหัสผิด / ไม่มีบัญชี / บัญชีปิด / รหัสแบบเก่า (sha256 → bcrypt ตอนล็อกอิน) / ช่องว่างหัวท้าย
2) ล็อกรหัสผิด: ผิด 8 ครั้งใน 15 นาที → ล็อก 5 นาที (verify_login + session_probe_auth) · ตัวพิมพ์เล็ก/ใหญ่ใช้ตัวนับเดียวกัน
   · หมดเวลาแล้วเข้าได้ + ล้างตัวนับ · เกิน 15 นาทีเริ่มนับใหม่
3) บัญชีหน้าเครื่อง 1 เครื่อง 1 session (ล็อกอินใหม่ = ตัวเก่าถูกแทน) · ออฟฟิศ / multi_session ไม่ตัด · session_probe_auth บอก "ใช้อยู่ที่อื่น"
4) ตารางจุดตัด: สถานะ session 8 แบบ × ตัวตรวจทุกตัว (heartbeat · _mls_require_admin · _mls_session_employee · _require
   · _mls_queue_employee (คิวออฟไลน์) · change_my_password · session_takeover · รายชื่อ session) + กฎเด้งของหน้าเว็บ
   (หลังแพตช์ go-live-sec2.sql #15: ตัวที่ถูกแทน = รับเฉพาะคิว · บัญชีปิด = ไม่รับเลย · ละเอียดใน test_62)
5) authz_force_logout / authz_list_sessions: admin เท่านั้น · ตัวเองไม่ได้ · ไม่คืน token จริง
6) logout / ล็อกอินล้าง session หมดอายุ → heartbeat exists=false → หน้าเว็บ + หน้าเครื่องเด้งล็อกอิน
7) ผ่านเว็บจริง (anon key): ล็อกรหัสผิด · ล็อกอิน → heartbeat → logout · anon อ่าน / เขียน / ลบ ตาราง sessions / login_attempts ตรงๆ ไม่ได้
8) multi_session: ตั้งได้เฉพาะ admin
ท้ายไฟล์: ไม่มีบัญชี / session / ตัวนับรหัสผิด / ล็อก ของ PYT-LS ค้าง

ทุกอย่างรันในทรานแซกชันแล้ว rollback ยกเว้นเทสผ่านเว็บ (บัญชี / ตัวนับ PYT-LS ที่สร้างเอง — ลบเองตอนจบ)
"""
import gzip
import hashlib
import json
import os
import re
import urllib.request
import uuid
from urllib.error import HTTPError

import psycopg
import pytest

from conftest import DSN, PREFIX, one, q
from test_30_multi_station import _OPEN, _anon, api  # noqa: F401

pytestmark = pytest.mark.db
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIKE = f"{PREFIX}LS-%"


def _src(name):
    return open(os.path.join(ROOT, name), encoding="utf-8").read().replace("\r\n", "\n")


def _txn():
    c = psycopg.connect(DSN)
    c.execute("set local lock_timeout = '10s'")
    return c


def _try(c, sql, args=None):
    """รันใน savepoint แล้วถอยเสมอ (ไม่ทิ้งผลไว้) → ('ok', แถวแรก) หรือ ('err', ข้อความบรรทัดแรก)"""
    c.execute("savepoint t")
    try:
        r = c.execute(sql, args).fetchall()
        return ("ok", r[0][0] if r and len(r[0]) == 1 else r)
    except psycopg.Error as e:
        return ("err", str(e).split("\n")[0])
    finally:
        c.execute("rollback to savepoint t")


def _err(c, sql, args=None):
    """เหมือน _try แต่ผลที่สำเร็จคงไว้ · คืนแถว หรือข้อความ error"""
    c.execute("savepoint e")
    try:
        r = c.execute(sql, args).fetchall()
        c.execute("release savepoint e")
        return r
    except psycopg.Error as e:
        c.execute("rollback to savepoint e")
        return str(e).split("\n")[0]


def _code():
    return f"{PREFIX}LS-{uuid.uuid4().hex[:6].upper()}"


def _emp(c, role="admin", pw=None, machine=None, multi=False, legacy=False, active=True, code=None):
    """บัญชี PYT-LS (ในทรานแซกชันของผู้เรียก) · legacy = รหัสแบบเก่า sha256 hex"""
    pw = pw or uuid.uuid4().hex[:12]
    code = code or _code()
    h = hashlib.sha256(pw.encode()).hexdigest() if legacy else None
    e = one(c, "insert into employees(code, name, role, active, password_hash, multi_session, machine_id) "
               "values(%s, 'pytest login', %s, %s, coalesce(%s, extensions.crypt(%s, extensions.gen_salt('bf', 6))), %s, %s) returning id",
            (code, role, active, h, pw, multi, machine))
    return e, code, pw


def _sess(c, e, role="admin"):
    return str(one(c, "insert into sessions(employee_id, role) values(%s, %s) returning token", (e, role)))


def _machine(c):
    return one(c, "insert into machines(code, name, active) values(%s, 'pytest login', true) returning id", (_code(),))


def _login(c, code, pw):
    """verify_login → token (str) หรือ None (ไม่ผ่าน) หรือข้อความ error (ถูกล็อก)"""
    r = _err(c, "select token from public.verify_login(%s, %s)", (code, pw))
    if isinstance(r, str):
        return r
    return str(r[0][0]) if r else None


def _attempt(c, code):
    r = q(c, "select fails, locked_until > now(), extract(epoch from locked_until - now())::int from login_attempts where code = lower(btrim(%s))", (code,))
    return tuple(r[0]) if r else None


def _hb(c, tok):
    r = one(c, "select public.session_heartbeat(%s)", (tok,))
    return (r["exists"], r["superseded"], r["expired"])


def _web_kicks(hb):
    """กฎเด้งของหน้าเว็บออฟฟิศ (App.jsx: exists === false || superseded || expired) — ตรวจว่าโค้ดยังเป็นแบบนี้ใน ls_006"""
    exists, sup, exp = hb
    return exists is False or sup is True or exp is True


# ── 1) ล็อกอิน ─────────────────────────────────────────────────────────────────

def test_ls_001_login_success_and_failures():
    """สำเร็จ = 1 แถว + session 30 วัน · ช่องว่างหัวท้ายตัดให้ · รหัสแบบเก่า sha256 ผ่านแล้วเปลี่ยนเป็น bcrypt
       · รหัสผิด / ไม่มีบัญชี / บัญชีปิด = ไม่มีแถว ไม่มี session + นับ 1 · สำเร็จแล้วล้างตัวนับ"""
    with _txn() as c:
        e, code, pw = _emp(c)
        n0 = one(c, "select count(*) from sessions where employee_id = %s", (e,))
        tok = _login(c, f"  {code}  ", pw)
        assert tok and re.fullmatch(r"[0-9a-f-]{36}", tok), tok
        days = one(c, "select extract(epoch from expires_at - now()) / 86400 from sessions where token = %s::uuid", (tok,))
        assert 29.9 < float(days) < 30.1, days
        assert one(c, "select role from sessions where token = %s::uuid", (tok,)) == "admin"
        tok2 = _login(c, code, pw)
        assert tok2 and tok2 != tok
        assert one(c, "select count(*) from sessions where employee_id = %s", (e,)) == n0 + 2

        assert _login(c, code, "wrong-pass") is None
        assert _attempt(c, code) == (1, None, None)
        assert _login(c, code, pw)                                    # สำเร็จ → ล้างตัวนับ
        assert _attempt(c, code) is None

        el, codel, pwl = _emp(c, legacy=True)
        assert one(c, "select password_hash from employees where id = %s", (el,)).startswith("$2") is False
        assert _login(c, codel, pwl)
        assert one(c, "select password_hash from employees where id = %s", (el,)).startswith("$2")
        assert _login(c, codel, pwl) and _login(c, codel, "x") is None

        ghost = _code()
        assert _login(c, ghost, "anything") is None
        assert _attempt(c, ghost) == (1, None, None)

        ed, coded, pwd = _emp(c, active=False)
        assert _login(c, coded, pwd) is None
        assert one(c, "select count(*) from sessions where employee_id = %s", (ed,)) == 0
        assert _attempt(c, coded) == (1, None, None)
        c.rollback()


# ── 2) ล็อกรหัสผิด ────────────────────────────────────────────────────────────

@pytest.mark.negative
def test_ls_002_lockout_after_8_fails():
    """ผิด 7 ครั้งยังไม่ล็อก · ครั้งที่ 8 ล็อก 5 นาที (ตัวนับกลับเป็น 0) · ระหว่างล็อก รหัสถูกก็เข้าไม่ได้ ไม่เกิด session
       · ตัวพิมพ์เล็กของรหัสพนักงานติดล็อกเดียวกัน · session_probe_auth ก็ติดล็อก · หมดเวลาแล้วเข้าได้ + ล้างตัวนับ"""
    with _txn() as c:
        e, code, pw = _emp(c)
        for i in range(7):
            assert _login(c, code, f"bad-{i}") is None
        assert _attempt(c, code) == (7, None, None)
        assert _login(c, code, "bad-7") is None
        fails, locked, secs = _attempt(c, code)
        assert fails == 0 and locked is True and 299 <= secs <= 300, (fails, locked, secs)

        n0 = one(c, "select count(*) from sessions where employee_id = %s", (e,))
        for who in (code, code.lower(), f" {code} "):
            r = _login(c, who, pw)
            assert isinstance(r, str) and "too_many_attempts" in r and "5 นาที" in r, (who, r)
        r = _err(c, "select public.session_probe_auth(%s, %s)", (code, pw))
        assert isinstance(r, str) and "too_many_attempts" in r, r
        assert one(c, "select count(*) from sessions where employee_id = %s", (e,)) == n0

        c.execute("update login_attempts set locked_until = now() - interval '1 second' where code = lower(%s)", (code,))
        assert _login(c, code, pw)
        assert _attempt(c, code) is None
        c.rollback()


@pytest.mark.boundary
def test_ls_003_lockout_window_and_probe_counts():
    """ผิดครั้งล่าสุดเกิน 15 นาทีหลังครั้งแรก → เริ่มนับ 1 ใหม่ (ไม่ล็อก) · session_probe_auth รหัสผิด / ไม่มีบัญชี นับรวมกับ verify_login
       → ผิดรวม 8 ครั้งล็อก · บัญชีอื่นไม่ติดล็อก"""
    with _txn() as c:
        e, code, pw = _emp(c)
        c.execute("insert into login_attempts(code, fails, first_at) values(lower(%s), 7, now() - interval '16 minutes')", (code,))
        assert _login(c, code, "bad") is None
        assert _attempt(c, code) == (1, None, None)

        for i in range(4):
            assert one(c, "select public.session_probe_auth(%s, %s)", (code, f"bad-{i}")) == {"ok": True, "auth": False}
        for i in range(3):
            assert _login(c, code, f"bad-{i}") is None
        assert _attempt(c, code)[0] == 0 and _attempt(c, code)[1] is True     # 1 + 4 + 3 = 8 → ล็อก

        ghost = _code()
        assert one(c, "select public.session_probe_auth(%s, 'x')", (ghost,)) == {"ok": True, "auth": False}
        assert _attempt(c, ghost) == (1, None, None)

        e2, code2, pw2 = _emp(c)
        assert _login(c, code2, pw2)
        c.rollback()


# ── 3) หน้าเครื่อง 1 session ──────────────────────────────────────────────────

def test_ls_004_single_session_and_probe():
    """บัญชีหน้าเครื่อง (ผูกเครื่อง · ไม่ใช่ multi): ล็อกอินใหม่ → ตัวเก่าถูกแทน (ยังไม่หมดอายุ → ส่งคิวค้างได้)
       · บัญชีออฟฟิศ / multi_session: ล็อกอินซ้อนได้ ไม่ตัดกัน
       · session_probe_auth: มี session ใช้อยู่ภายใน 3 นาที = held · เก่ากว่า / ถูกแทน / หมดอายุ / multi = ไม่ held
       · session_probe (ไม่มีรหัสผ่าน) ไม่บอกอะไรเลย"""
    with _txn() as c:
        m = _machine(c)
        e, code, pw = _emp(c, role="operator", machine=m)
        t1 = _login(c, code, pw)
        assert one(c, "select public.session_probe_auth(%s, %s)", (code, pw))["held"] is True
        t2 = _login(c, code, pw)
        assert _hb(c, t1) == (True, True, False) and _hb(c, t2) == (True, False, False)

        c.execute("update sessions set last_seen = now() - interval '4 minutes' where token = %s::uuid", (t2,))
        assert one(c, "select public.session_probe_auth(%s, %s)", (code, pw)) == {"ok": True, "auth": True, "held": False}
        c.execute("update sessions set last_seen = now(), expires_at = now() - interval '1 second' where token = %s::uuid", (t2,))
        assert one(c, "select public.session_probe_auth(%s, %s)", (code, pw))["held"] is False

        eo, codeo, pwo = _emp(c, role="office")
        a, b = _login(c, codeo, pwo), _login(c, codeo, pwo)
        assert _hb(c, a) == (True, False, False) and _hb(c, b) == (True, False, False)

        em, codem, pwm = _emp(c, role="operator", machine=m, multi=True)
        a, b = _login(c, codem, pwm), _login(c, codem, pwm)
        assert _hb(c, a) == (True, False, False) and _hb(c, b) == (True, False, False)
        assert one(c, "select public.session_probe_auth(%s, %s)", (codem, pwm)) == {"ok": True, "auth": True, "held": False}

        assert one(c, "select public.session_probe(%s)", (code,)) == {"ok": True, "held": False}
        assert one(c, "select public.session_probe(%s)", (_code(),)) == {"ok": True, "held": False}
        c.rollback()


# ── 4) ตารางจุดตัด ─────────────────────────────────────────────────────────────

# หลัง sec2 (#15): ตัวที่ถูกแทน (ไม่ใช่เปลี่ยนรหัส) = รับเฉพาะคิวออฟไลน์ (D4: ส่งงานที่ค้างในเครื่องได้) · บัญชีปิด = ถูกตัดทุกช่อง
# คอลัมน์: hb=(exists, superseded, expired) · kick=หน้าเว็บเด้ง · admin=_mls_require_admin · emp=_mls_session_employee
#          req=_require(token,'admin') · queue=_mls_queue_employee (12 ฟังก์ชันคิว) · pw=change_my_password
#          take=session_takeover · listed=อยู่ในรายชื่อ session ของแอดมิน
EXPECTED = {
    "ปกติ":                 dict(hb=(True, False, False), kick=False, admin=True,  emp=True,  req=True,  queue=True,  pw=True,  take=True,  listed=True),
    "ล็อกอินที่เครื่องอื่น": dict(hb=(True, True, False),  kick=True,  admin=False, emp=False, req=False, queue=True,  pw=False, take=False, listed=False),
    "แอดมินบังคับออก":       dict(hb=(True, True, False),  kick=True,  admin=False, emp=False, req=False, queue=True,  pw=False, take=False, listed=False),
    "ใช้เครื่องนี้แทน":       dict(hb=(True, True, False),  kick=True,  admin=False, emp=False, req=False, queue=True,  pw=False, take=False, listed=False),
    "เปลี่ยนรหัสที่อื่น":     dict(hb=(True, True, True),   kick=True,  admin=False, emp=False, req=False, queue=False, pw=False, take=False, listed=False),  # ไฟล์ 43
    "หมดอายุ":              dict(hb=(True, False, True),  kick=True,  admin=False, emp=False, req=False, queue=False, pw=False, take=False, listed=False),
    "ออกจากระบบแล้ว":        dict(hb=(False, False, False), kick=True, admin=False, emp=False, req=False, queue=False, pw=False, take=False, listed=False),
    "บัญชีถูกปิด":           dict(hb=(True, True, True),   kick=True,  admin=False, emp=False, req=False, queue=False, pw=False, take=False, listed=False),  # sec2: trigger ตัด session
}


def _cells(c, tok, pw, boss):
    hb = _hb(c, tok)
    ok = lambda r: r[0] == "ok"  # noqa: E731
    pw_r = _try(c, "select public.change_my_password(%s, %s, 'new-pass-ls')", (tok, pw))
    take = _try(c, "select public.session_takeover(%s::uuid)", (tok,))
    sids = one(c, "select coalesce(jsonb_agg(x->>'sid'), '[]') from jsonb_array_elements(public.authz_list_sessions(%s)) x", (boss,))
    return dict(
        hb=hb, kick=_web_kicks(hb),
        admin=ok(_try(c, "select public._mls_require_admin(%s)", (tok,))),
        emp=_try(c, "select (public._mls_session_employee(%s)).id is not null", (tok,)) == ("ok", True),   # คืน 1 แถวเสมอ (ไม่พบ = แถว null)
        req=ok(_try(c, "select public._require(%s::uuid, 'admin')", (tok,))),
        queue=_try(c, "select (public._mls_queue_employee(%s)).id is not null", (tok,)) == ("ok", True),
        pw=ok(pw_r) and pw_r[1].get("ok") is True,
        take=ok(take) and take[1].get("ok") is True,
        listed=hashlib.md5(tok.encode()).hexdigest() in sids,
    )


@pytest.mark.negative
def test_ls_005_cut_points_matrix():
    """session 8 สถานะ × ตัวตรวจทุกตัว ต้องตรงตาราง EXPECTED (หลัง sec2: ตัวที่ถูกแทนรับเฉพาะคิว · บัญชีปิดไม่รับเลย)"""
    with _txn() as c:
        boss = _sess(c, _emp(c)[0])
        got, toks = {}, {}

        m = _machine(c)                                                    # ก่อน: ล็อกอินใหม่ล้าง session ที่หมดอายุทั้งฐาน
        e, code, pw = _emp(c, machine=m)
        toks["ล็อกอินที่เครื่องอื่น"] = (_sess(c, e), pw)
        assert _login(c, code, pw)

        e, _, pw = _emp(c)
        toks["ปกติ"] = (_sess(c, e), pw)

        e, _, pw = _emp(c)
        t = _sess(c, e)
        toks["แอดมินบังคับออก"] = (t, pw)
        assert one(c, "select public.authz_force_logout(%s, md5(%s))", (boss, t)) == {"ok": True, "kicked": 1}

        e, _, pw = _emp(c)
        old, new = _sess(c, e), _sess(c, e)
        toks["ใช้เครื่องนี้แทน"] = (old, pw)
        assert one(c, "select public.session_takeover(%s::uuid)", (new,)) == {"ok": True, "removed": 1}

        e, _, pw = _emp(c)
        other, me = _sess(c, e), _sess(c, e)
        assert one(c, "select public.change_my_password(%s, %s, 'changed-1')", (me, pw)) == {"ok": True, "signed_out": 1}
        toks["เปลี่ยนรหัสที่อื่น"] = (other, "changed-1")

        e, _, pw = _emp(c)
        t = _sess(c, e)
        c.execute("update sessions set expires_at = now() - interval '1 second' where token = %s::uuid", (t,))
        toks["หมดอายุ"] = (t, pw)

        e, _, pw = _emp(c)
        t = _sess(c, e)
        c.execute("select public.logout(%s::uuid)", (t,))
        toks["ออกจากระบบแล้ว"] = (t, pw)

        e, _, pw = _emp(c)
        toks["บัญชีถูกปิด"] = (_sess(c, e), pw)
        c.execute("select public.set_employee_active(%s::uuid, %s, false)", (boss, e))

        for k, (t, p) in toks.items():
            got[k] = _cells(c, t, p, boss)
        bad = {k: {f: (got[k][f], v) for f, v in EXPECTED[k].items() if got[k][f] != v} for k in EXPECTED}
        assert not any(bad.values()), {k: v for k, v in bad.items() if v}
        c.rollback()


# ── 5) บังคับออก / รายชื่อ session ────────────────────────────────────────────

@pytest.mark.negative
def test_ls_006_force_logout_and_list():
    """authz_force_logout: ออฟฟิศ = forbidden · แอดมินที่ถูกแทน / token มั่ว = unauthorized · ตัวเอง / sid ว่าง = self
       · sid ไม่มี = not_found · เตะทุก session ของคนนั้น (ยกเว้นของผู้กด) · กดซ้ำ ok false kicked 0
       authz_list_sessions: ไม่มี token จริง (sid = md5 32 ตัว) · is_self เฉพาะของผู้กด · ตัวที่ถูกเตะไม่ขึ้น · ออฟฟิศเรียกไม่ได้"""
    with _txn() as c:
        ea = _emp(c)[0]
        boss, boss2 = _sess(c, ea), _sess(c, ea)
        office = _sess(c, _emp(c, role="office")[0], "office")
        et = _emp(c, role="office")[0]
        t1, t2 = _sess(c, et, "office"), _sess(c, et, "office")

        sid = lambda t: hashlib.md5(t.encode()).hexdigest()  # noqa: E731
        r = _err(c, "select public.authz_force_logout(%s, %s)", (office, sid(t1)))
        assert isinstance(r, str) and "forbidden" in r, r
        r = _err(c, "select public.authz_force_logout(%s, %s)", (str(uuid.uuid4()), sid(t1)))
        assert isinstance(r, str) and "unauthorized" in r, r
        assert one(c, "select public.authz_force_logout(%s, %s)", (boss, sid(boss))) == {"ok": False, "reason": "self"}
        assert one(c, "select public.authz_force_logout(%s, null)", (boss,)) == {"ok": False, "reason": "self"}
        assert one(c, "select public.authz_force_logout(%s, %s)", (boss, "0" * 32)) == {"ok": False, "reason": "not_found"}

        lst = one(c, "select public.authz_list_sessions(%s)", (boss,))
        assert all("token" not in x and re.fullmatch(r"[0-9a-f]{32}", x["sid"]) for x in lst)
        assert [x["sid"] for x in lst if x["is_self"]] == [sid(boss)]
        assert {sid(t1), sid(t2), sid(boss2)} <= {x["sid"] for x in lst}
        assert not any(str(v) in json.dumps(lst) for v in (boss, boss2, t1, t2, office))

        assert one(c, "select public.authz_force_logout(%s, %s)", (boss, sid(t1))) == {"ok": True, "kicked": 2}
        assert _hb(c, t1)[1] is True and _hb(c, t2)[1] is True
        assert one(c, "select public.authz_force_logout(%s, %s)", (boss, sid(t2))) == {"ok": False, "kicked": 0}
        assert not ({sid(t1), sid(t2)} & {x["sid"] for x in one(c, "select public.authz_list_sessions(%s)", (boss,))})

        assert one(c, "select public.authz_force_logout(%s, %s)", (boss, sid(boss2))) == {"ok": True, "kicked": 1}   # เครื่องอื่นของตัวเอง
        assert _hb(c, boss) == (True, False, False) and _hb(c, boss2)[1] is True
        r = _err(c, "select public.authz_force_logout(%s, %s)", (boss2, sid(boss)))
        assert isinstance(r, str) and "unauthorized" in r, r
        r = _err(c, "select public.authz_list_sessions(%s)", (office,))
        assert isinstance(r, str) and "forbidden" in r, r
        c.rollback()


# ── 6) ออกจากระบบ / ล้าง session หมดอายุ ──────────────────────────────────────

def test_ls_007_logout_and_expired_cleanup():
    """logout ลบเฉพาะ token นั้น · token มั่ว ไม่มีผล · ล็อกอินใครก็ตาม ล้าง session ที่หมดอายุแล้วทั้งฐาน
       → heartbeat exists=false → หน้าเว็บ (App.jsx) และหน้าเครื่อง (Station.jsx) เด้งล็อกอินด้วยกฎ exists === false"""
    with _txn() as c:
        e, code, pw = _emp(c)
        a, b = _sess(c, e), _sess(c, e)
        c.execute("select public.logout(%s::uuid)", (a,))
        assert _hb(c, a) == (False, False, False) and _hb(c, b) == (True, False, False)
        n = one(c, "select count(*) from sessions")
        c.execute("select public.logout(%s::uuid)", (str(uuid.uuid4()),))
        assert one(c, "select count(*) from sessions") == n

        x = _sess(c, _emp(c)[0])
        c.execute("update sessions set expires_at = now() - interval '1 second' where token = %s::uuid", (x,))
        assert _hb(c, x) == (True, False, True)
        assert _login(c, code, pw)
        assert _hb(c, x) == (False, False, False) and _web_kicks(_hb(c, x))
        c.rollback()

    app = _src("src/App.jsx")
    assert "r.exists === false || r.superseded === true || r.expired === true" in app
    st = _src("src/Station.jsx")
    assert re.search(r"r\.expired \|\| r\.exists === false", st)
    assert st.index("r.expired || r.exists === false") < st.index("r.superseded")


# ── 7) ผ่านเว็บจริง ────────────────────────────────────────────────────────────

def _body(e):
    raw = e.read()
    return (gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw).decode("utf-8", "replace")


def _rest(api, method, path, data=None):
    anon = _anon()
    req = urllib.request.Request(f"{api.base}/rest/v1/{path}", method=method, data=None if data is None else json.dumps(data).encode(),
                                 headers={"apikey": anon, "Content-Type": "application/json", "Accept-Encoding": "identity"})
    with _OPEN.open(req, timeout=30) as r:
        raw = r.read()
        return json.loads(raw) if raw else None


@pytest.mark.negative
def test_ls_008_through_web(db, api):
    """anon key: รหัสผิด 8 ครั้ง → ครั้งที่ 9 ขึ้น too_many_attempts · ล็อกอินถูก → heartbeat → logout → exists=false
       · anon อ่านตาราง sessions / login_attempts ตรงๆ ไม่เห็นแถว · เพิ่ม / ลบ ไม่ได้ (แถวยังอยู่)
       · บัญชี / ตัวนับ PYT-LS ที่สร้าง ลบเองตอนจบ"""
    ghost = _code()
    e, code, pw = _emp(db)
    try:
        for i in range(8):
            assert api("verify_login", {"p_code": ghost, "p_password": f"bad-{i}"}) == []
        with pytest.raises(HTTPError) as ex:
            api("verify_login", {"p_code": ghost, "p_password": "bad-9"})
        assert "too_many_attempts" in _body(ex.value)
        assert one(db, "select locked_until > now() from login_attempts where code = lower(%s)", (ghost,)) is True

        rows = api("verify_login", {"p_code": code, "p_password": pw})
        assert len(rows) == 1 and rows[0]["code"] == code
        tok = rows[0]["token"]
        assert api("session_heartbeat", {"p_token": tok}) == {"ok": True, "exists": True, "superseded": False, "expired": False, "disabled": False}
        api("logout", {"p_token": tok})
        assert api("session_heartbeat", {"p_token": tok})["exists"] is False

        for path in ("sessions?select=*&limit=5", "login_attempts?select=*&limit=5"):
            try:
                assert _rest(api, "GET", path) == [], path
            except HTTPError as e2:                                    # ฐานจริงหลังแพตช์ sec: ไม่มีสิทธิ์เลย ก็ถือว่าผ่าน
                assert e2.code in (401, 403), (path, e2.code)
        with pytest.raises(HTTPError) as ex:
            _rest(api, "POST", "login_attempts", {"code": ghost + "-x", "fails": 0})
        assert ex.value.code in (401, 403), ex.value.code
        try:
            _rest(api, "DELETE", f"login_attempts?code=eq.{ghost.lower()}")
        except HTTPError as e2:
            assert e2.code in (401, 403), e2.code
        assert one(db, "select count(*) from login_attempts where code = lower(%s)", (ghost,)) == 1
        assert one(db, "select count(*) from login_attempts where code = lower(%s)", (ghost + "-x",)) == 0
    finally:
        db.execute("delete from login_attempts where code like lower(%s)", (LIKE,))
        db.execute("delete from sessions where employee_id = %s", (e,))
        db.execute("delete from audit_log where actor_id = %s", (e,))
        db.execute("delete from employees where id = %s", (e,))


# ── 8) multi_session ───────────────────────────────────────────────────────────

@pytest.mark.negative
def test_ls_009_multi_session_rights():
    """ตั้ง multi_session: ออฟฟิศ = forbidden · token มั่ว = unauthorized · แอดมิน = ok · ไม่มีคนนั้น = not_found · ไม่ส่ง id = bad_request
       · รายชื่อ multi_session ต้องมี session (token มั่ว = unauthorized) · ตั้งแล้วล็อกอินซ้อนบนเครื่องไม่ตัดกัน"""
    with _txn() as c:
        admin = _sess(c, _emp(c)[0])
        office = _sess(c, _emp(c, role="office")[0], "office")
        m = _machine(c)
        e, code, pw = _emp(c, role="operator", machine=m)
        r = _err(c, "select public.authz_set_employee_multi_session(%s::uuid, %s, true)", (office, e))
        assert isinstance(r, str) and "forbidden" in r, r
        r = _err(c, "select public.authz_set_employee_multi_session(%s::uuid, %s, true)", (str(uuid.uuid4()), e))
        assert isinstance(r, str) and "unauthorized" in r, r
        assert one(c, "select public.authz_set_employee_multi_session(%s::uuid, %s, null)", (admin, str(uuid.uuid4()))) == {"ok": False, "reason": "not_found"}
        assert one(c, "select public.authz_set_employee_multi_session(%s::uuid, null, true)", (admin,)) == {"ok": False, "reason": "bad_request"}
        assert one(c, "select public.authz_set_employee_multi_session(%s::uuid, %s, true)", (admin, e)) == {"ok": True, "multi_session": True}
        assert str(e) in [str(x) for x in one(c, "select public.authz_list_multi_session(%s::uuid)", (office,))]
        r = _err(c, "select public.authz_list_multi_session(%s::uuid)", (str(uuid.uuid4()),))
        assert isinstance(r, str) and "unauthorized" in r, r
        a, b = _login(c, code, pw), _login(c, code, pw)
        assert _hb(c, a) == (True, False, False) and _hb(c, b) == (True, False, False)
        c.rollback()


# ── เอกสาร / ความสะอาด ────────────────────────────────────────────────────────

def test_ls_010_open_question_15_closed_by_sec2():
    """ตาราง ls_005 ไม่มีช่องที่ตัวถูกแทน / บัญชีปิด ผ่านตัวตรวจออฟฟิศแล้ว → open-questions ข้อ 15 อยู่ใต้ "ปิดแล้ว" และอ้างแพตช์ sec2"""
    gaps = any(v["emp"] or v["req"] for k, v in EXPECTED.items() if k != "ปกติ")
    assert not gaps
    oq = _src("open-questions.md")
    i, done = oq.find("### 15."), oq.find("\n## ปิดแล้ว")
    assert 0 <= done < i, "open-questions ข้อ 15 ต้องย้ายไปใต้ \"ปิดแล้ว\" หลังแก้ด้วย go-live-sec2.sql"
    sec = oq[i:oq.find("\n### ", i + 5)]
    for word in ("go-live-sec2.sql", "_mls_queue_employee", "_require", "test_62"):
        assert word in sec, word


# ── 5) สแกน QR ส่งซ้ำ (record_scan_by_qr_idem · คิวออฟไลน์ส่ง client_id = qid เดิม) ──────────────

IDEM = "select public.record_scan_by_qr_idem(%s::uuid, %s, %s::uuid)"


def _station(c, code=None):
    from test_58c_old_qr_scan import S
    return S(c, code or _code())


def _drop_station(db, code):
    """ลบโปรเจกต์ PYT-LS ที่ commit จริง (สแกน / ผลที่จำ / พนักงาน / เครื่อง) ด้วยทางลบโปรเจกต์ของแอป"""
    from test_59a_revert_produced import _drop
    boss = _sess(db, _emp(db)[0])
    db.execute("delete from scan_logs where part_unit_id in (select u.id from part_units u join part_master pm on pm.id = u.part_master_id "
               "join projects pj on pj.id = pm.project_id where pj.code = %s)", (code,))
    db.execute("delete from scan_idem where result->>'part_no' like %s", (code + "%",))
    db.execute("delete from employees where code like %s and role = 'operator'", (code + "%",))
    _drop(db, code, boss)
    db.execute("delete from sessions where token = %s", (boss,))
    db.execute("delete from employees where code like %s", (LIKE,))


@pytest.mark.positive
def test_ls_012_scan_resend_same_client_id():
    """client_id เดิมส่งซ้ำ = ผลเดิม บันทึกครั้งเดียว (คำตอบหายระหว่างทางแล้วคิวส่งใหม่) · client_id ใหม่ป้ายเดิม = duplicate ไม่จำ
       · ไม่สำเร็จ (not_found) ไม่จำ → ออฟฟิศกู้ป้ายคืนแล้วส่ง client_id เดิมซ้ำ = บันทึกได้ · ไม่มี client_id = เรียกตรง ไม่จำ
       · client_id ที่ใช้แล้วกับป้ายอื่น = ผลเดิมของ client_id นั้น (1 client_id = 1 งานในคิว · ป้ายอื่นไม่ถูกบันทึก)"""
    with _txn() as c:
        s = _station(c)
        cid = str(uuid.uuid4())
        first = one(c, IDEM, (s.tok, s.qr(s.a), cid))
        assert first.get("ok") and s.logs() == 1 and s.cached(cid) == 1
        for _ in range(2):
            assert one(c, IDEM, (s.tok, s.qr(s.a), cid)) == first
        assert s.logs() == 1 and s.cached(cid) == 1
        cid2 = str(uuid.uuid4())
        assert one(c, IDEM, (s.tok, s.qr(s.a), cid2))["reason"] == "duplicate" and s.cached(cid2) == 0
        assert one(c, IDEM, (s.tok, s.qr(s.a, 1), cid)) == first and s.logs() == 1
        gone = f"{s.p.code}-LATE"
        cid3 = str(uuid.uuid4())
        assert one(c, IDEM, (s.tok, gone, cid3)) == {"ok": False, "reason": "not_found"} and s.cached(cid3) == 0
        c.execute("insert into part_units(release_id, part_master_id, unit_no, qr_code, status) values(%s, %s, 9, %s, 'released')",
                  (s.a, s.p.pm[s.a], gone))
        assert one(c, IDEM, (s.tok, gone, cid3)).get("ok") and s.logs() == 2 and s.cached(cid3) == 1
        before = one(c, "select count(*) from scan_idem")
        assert one(c, IDEM, (s.tok, s.qr(s.a, 2), None)).get("ok") and s.logs() == 3
        assert one(c, IDEM, (s.tok, s.qr(s.a, 2), None))["reason"] == "duplicate"
        assert one(c, "select count(*) from scan_idem") == before
        c.rollback()


@pytest.mark.regression
def test_ls_013_scan_same_client_id_concurrent(db):
    """client_id เดียวกันส่งพร้อมกัน 2 ทาง (ตัวแรกยังไม่ commit): ตัวที่ 2 รอ แล้วได้ duplicate (ไม่บันทึกซ้ำ · ไม่จำผลเสีย)
       → ส่งซ้ำทีหลังได้ผลเดิมของตัวแรก · พฤติกรรมนี้จดไว้ใน open-questions (ไฟล์ 46 "ยังเหลือ") — ถ้าแก้ให้ตอบผลเดิม ต้องแก้เทสนี้"""
    import threading
    import time
    code = _code()
    setup = psycopg.connect(DSN, autocommit=True)
    c1 = c2 = None
    try:
        s = _station(setup, code)
        cid, qr = str(uuid.uuid4()), s.qr(s.a)
        c1, c2 = psycopg.connect(DSN), psycopg.connect(DSN)
        first = one(c1, IDEM, (s.tok, qr, cid))
        out = {}

        def second():
            out["r"] = one(c2, IDEM, (s.tok, qr, cid))
            c2.commit()
        th = threading.Thread(target=second)
        th.start()
        time.sleep(0.6)
        waited = th.is_alive()
        c1.commit()
        th.join(15)
        assert first.get("ok") and waited and not th.is_alive()
        assert out["r"]["reason"] == "duplicate", out
        assert s.logs() == 1 and s.cached(cid) == 1
        assert one(setup, IDEM, (s.tok, qr, cid)) == first
        oq = _src("open-questions.md")
        assert "client_id เดียวกันส่งพร้อมกัน 2 ทาง" in oq                       # จดไว้ใต้ "ไฟล์ 46" ใน open-questions
    finally:
        for x in (c1, c2):
            if x is not None:
                x.rollback()
                x.close()
        _drop_station(setup, code)
        setup.close()


@pytest.mark.positive
def test_ls_014_scan_resend_through_web(db, api):
    """ผ่าน anon key แบบที่คิวออฟไลน์ของเว็บเรียก: idem ส่งซ้ำ 2 ครั้ง = ผลเดิม บันทึกครั้งเดียว · ตัวเดิม (ทางสำรอง) ใช้ได้
       · ตั๋วมั่วกับ client_id ที่เคยสำเร็จ = unauthorized (ไม่คืนผลที่จำไว้ · ไฟล์ 46) · anon อ่าน scan_idem ตรงไม่ได้"""
    code = _code()
    setup = psycopg.connect(DSN, autocommit=True)
    try:
        s = _station(setup, code)
        cid = str(uuid.uuid4())
        body = {"p_token": s.tok, "p_qr": s.qr(s.a), "p_client_id": cid}
        r1 = _rest(api, "POST", "rpc/record_scan_by_qr_idem", body)
        r2 = _rest(api, "POST", "rpc/record_scan_by_qr_idem", body)
        assert r1.get("ok") and r1 == r2 and s.logs() == 1 and s.cached(cid) == 1, (r1, r2)
        assert _rest(api, "POST", "rpc/record_scan_by_qr_idem", {**body, "p_token": str(uuid.uuid4())}) == {"ok": False, "reason": "unauthorized"}
        assert _rest(api, "POST", "rpc/record_scan_by_qr", {"p_token": s.tok, "p_qr": s.qr(s.a, 1)}).get("ok") and s.logs() == 2
        try:
            rows = _rest(api, "GET", "scan_idem?select=client_id&limit=1")
        except HTTPError as e:
            rows = e.code
        assert rows in ([], 401, 403, 404), rows
    finally:
        _drop_station(setup, code)
        setup.close()


def test_ls_011_no_leftovers(db):
    """ท้ายไฟล์: ไม่มีบัญชี / เครื่อง / ตัวนับรหัสผิด / ล็อก ของ PYT-LS ค้าง · ไม่มี session ที่ไม่มีเจ้าของ"""
    assert one(db, "select count(*) from employees where code like %s", (LIKE,)) == 0
    assert one(db, "select count(*) from machines where code like %s", (LIKE,)) == 0
    assert one(db, "select count(*) from scan_idem where result->>'part_no' like %s", (LIKE,)) == 0
    assert one(db, "select count(*) from projects where code like %s", (LIKE,)) == 0
    assert one(db, "select count(*) from login_attempts where code like lower(%s)", (LIKE,)) == 0
    assert one(db, "select count(*) from login_attempts where code like 'pyt-%%' and locked_until > now()") == 0
    assert one(db, "select count(*) from sessions s left join employees e on e.id = s.employee_id where e.id is null") == 0

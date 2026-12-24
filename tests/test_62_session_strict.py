"""#15 แพตช์ความปลอดภัย sec2 (go-live-sec2.sql · ขึ้นหลังชุด 3: 1 → 2 → sec → 3 → sec2)

ปัญหาเดิม (เจอจากเทส #7 ข้อ 1 · open-questions 15): session ที่ถูกแทน (ล็อกอินที่เครื่องอื่น / แอดมินบังคับออก / ใช้เครื่องนี้แทน)
  และ session ของบัญชีที่ถูกปิด ยังเรียกฟังก์ชันฝั่งออฟฟิศได้ (_mls_session_employee ไม่ดู superseded_at · _require ไม่ดูทั้งคู่)
  + _require อ่าน role จาก sessions (ค่าตอนล็อกอิน) → ลดสิทธิ์แล้วยังใช้สิทธิ์เดิมได้จนล็อกอินใหม่ (D2)
แก้: ตัวตรวจกลาง 3 ตัวไม่รับ session ที่ถูกแทน / บัญชีปิด · _require อ่าน employees.role สด
  · 12 ฟังก์ชันคิวออฟไลน์ใช้ _mls_queue_employee (ตัวถูกแทนยังส่งงานที่ค้างได้ · บัญชีปิดไม่ได้) · report_dead_letter ดู active
  · trigger ปิดบัญชี: ตัดทุก session (superseded + expires) + ลบตั๋วอัปโหลด · heartbeat บอก disabled · takeover ไม่รับบัญชีปิด
หน้าเว็บ (รุ่นปัจจุบัน): หน้าเครื่องถูกปฏิเสธตอนเรียกสด → ถาม heartbeat ก่อน (ถูกแทน = ซิงค์คิวให้หมดแล้วค่อยออก)
  · บัญชีปิด = ข้อความของตัวเอง คิวค้างอยู่ในเครื่อง (D4: เปิดบัญชีคืน → ล็อกอิน → ซิงค์)
ทุกอย่างในทรานแซกชันแล้ว rollback ยกเว้นเทสผ่านเว็บ (ใช้ fixture stations / project ที่ลบตัวเองตอนจบ)
"""
import json
import re
import shutil
import subprocess
import tempfile
import uuid
from pathlib import Path

import psycopg
import pytest

from conftest import DSN, PREFIX, one, q
from test_30_multi_station import _release, _work, api, stations  # noqa: F401 — fixture ใช้ร่วม
from test_50_packing_qty import _session, _web
from test_53_scan_dup import _mw, _rel

pytestmark = pytest.mark.db
ROOT = Path(__file__).resolve().parent.parent
TAG = f"{PREFIX}S2"
SEC2, ROLLBACK, CHECK = "go-live-sec2.sql", "go-live-sec2-rollback.sql", "go-live-sec2-check.sql"

QUEUE = {"record_assembly", "record_assembly_batch", "record_machine_work", "record_scan_by_qr", "record_scan_by_qr_idem",
         "machine_ready", "machine_ready_at", "report_machine_stop", "report_machine_stop_at",
         "set_scan_slow_reason", "set_scan_slow_reason_by_client", "station_job_set"}
LIVE = {"assembly_log_removal", "get_open_downtime", "list_machine_reports", "machine_day", "machine_ops",
        "record_packing_photos", "remove_assembly_child", "station_day_ops", "station_ping", "station_typical_time"}
LENIENT = QUEUE | {"report_dead_letter"}                          # ตัวถูกแทนยังส่งงานค้างได้
OWN = {"authz_bom_history", "authz_set_bom", "change_my_password", "logout", "packing_upload_ticket",   # ตรวจ token เอง (ไม่ผ่านตัวตรวจกลาง)
       "release_pdf_ticket", "report_dead_letter", "session_heartbeat", "session_takeover"}
SPECIAL = {"get_column_prefs", "machine_ops", "logout", "session_heartbeat"}   # token ไม่ผ่าน = คืนค่าว่าง ไม่ใช่ unauthorized → ตรวจแยก
SEC2_IN_G3 = {"record_assembly_batch", "record_machine_work", "record_scan_by_qr", "record_scan_by_qr_idem", "session_takeover"}
KINDS = ("bogus", "normal", "superseded", "disabled_raw", "disabled")


def _read(name):
    return (ROOT / name).read_text(encoding="utf-8").replace("\r\n", "\n")


def _body(name):
    return _read(name).replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")


def _txn():
    c = psycopg.connect(DSN)
    c.execute("set local lock_timeout = '10s'")
    return c


def _emp(c, role="admin", machine=None, op=None):
    code = f"{TAG}-{uuid.uuid4().hex[:6].upper()}"
    e = one(c, """insert into employees(code, name, role, active, password_hash, machine_id, operation_id)
                  values(%s, 'pytest sec2', %s, true, extensions.crypt('pw-s2', extensions.gen_salt('bf', 4)), %s, %s) returning id""",
            (code, role, machine, op))
    return e, code


def _sess(c, e, role="admin"):
    return str(one(c, "insert into sessions(employee_id, role) values(%s, %s) returning token", (e, role)))


def _tokens(c, role="admin", machine=None, op=None):
    """bogus · normal · superseded · disabled_raw (ปิดโดยไม่ผ่าน trigger = ทดสอบตัวตรวจตรงๆ) · disabled (ปิดผ่าน trigger)"""
    tok = {"bogus": str(uuid.uuid4())}
    for k in KINDS[1:]:
        e, _ = _emp(c, role, machine, op)
        tok[k] = _sess(c, e, role)
        tok[k + ":emp"] = e
    c.execute("update sessions set superseded_at = now() where token = %s", (tok["superseded"],))
    c.execute("alter table employees disable trigger employees_disabled_cut")
    c.execute("update employees set active = false where id = %s", (tok["disabled_raw:emp"],))
    c.execute("alter table employees enable trigger employees_disabled_cut")
    c.execute("update employees set active = false where id = %s", (tok["disabled:emp"],))
    return tok


def _fns(c):
    rows = q(c, """select p.proname, coalesce(array_to_string(p.proargnames, ','), ''), oidvectortypes(p.proargtypes), p.prosrc
                   from pg_proc p where p.pronamespace = 'public'::regnamespace and 'p_token' = any(p.proargnames)
                    and p.proname !~ '^_' order by 1""")
    out = []
    for n, a, ty, src in rows:
        types = [t.strip() for t in ty.split(",")]
        out.append((n, a.split(",")[:len(types)], types, src))
    return out


def _args(names, types, tok):
    out = []
    for n, ty in zip(names, types):
        if n == "p_token":
            out.append(tok)
        elif n == "p_tbl":
            out.append("projects")
        elif ty == "uuid":
            out.append(str(uuid.uuid4()))
        elif ty in ("uuid[]",):
            out.append([str(uuid.uuid4())])
        elif ty == "jsonb":
            out.append(json.dumps({}))
        elif ty == "boolean":
            out.append(True)
        elif ty in ("integer", "bigint", "numeric"):
            out.append(1)
        elif ty.startswith("timestamp") or ty == "date":
            out.append(None)
        elif ty == "text[]":
            out.append([TAG])
        else:
            out.append(TAG)
    return out


def _call(c, fn, names, types, tok):
    """U = unauthorized · F = forbidden · g = ผ่านด่านตัวตน (สำเร็จ หรือตกที่ตรวจข้อมูล / ข้อมูลไม่พบ)"""
    sql = f"select public.{fn}(" + ",".join(f"%s::{ty}" for ty in types) + ")"
    c.execute("savepoint s2")
    try:
        r = c.execute(sql, _args(names, types, tok)).fetchone()
        r = r[0] if r else None
        txt = json.dumps(r, ensure_ascii=False, default=str) if isinstance(r, (dict, list)) else str(r)
        return "U" if '"unauthorized"' in txt else ("F" if '"forbidden"' in txt else "g")
    except Exception as e:  # noqa: BLE001
        m = str(e).split("\n")[0]
        return "U" if "unauthorized" in m else ("F" if "forbidden" in m else "g")
    finally:
        c.execute("rollback to savepoint s2")


def _expect(fn, admin):
    sup = "g" if fn in LENIENT else "U"
    raw = "F" if admin else "U"                                     # _mls_require_admin: บัญชีปิดที่ session ยังอยู่ = forbidden (แบบเดิม)
    return {"bogus": "U", "normal": "g", "superseded": sup, "disabled_raw": raw, "disabled": "U"}


# ── 1) ทะเบียน: ทุกฟังก์ชันที่รับ token อยู่ในกลุ่มที่รู้จัก ───────────────────────────

def test_s2_001_registry(db):
    """ทุกฟังก์ชันที่รับ p_token ผ่านตัวตรวจกลาง 1 ใน 4 ตัว หรืออยู่ในรายการตรวจเอง (OWN) · ตัวใหม่ที่ไม่ผ่านอะไรเลย = ตก
       · คิวออฟไลน์ (_mls_queue_employee) = 12 ตัวพอดี ไม่มีตัวอื่นใช้ · 10 ตัวหน้าเครื่องเรียกสดใช้ตัวเข้ม"""
    fns = _fns(db)
    assert len(fns) >= 120
    grp = {}
    for n, _, _, src in fns:
        g = {k for k, rx in (("Q", r"_mls_queue_employee\("), ("R", r"(?<![a-z_])_require\("), ("A", r"_mls_require_admin\("),
                             ("E", r"(_mls_session_employee|_mls_require_office|_mls_report_guard)\(")) if re.search(rx, src)}
        grp[n] = g
    assert {n for n, g in grp.items() if "Q" in g} == QUEUE
    assert all(grp[n] == {"Q"} for n in QUEUE), {n: grp[n] for n in QUEUE}
    assert {n for n, g in grp.items() if not g} == OWN - {"report_dead_letter"} | ({"report_dead_letter"} if not grp["report_dead_letter"] else set())
    assert all(grp[n] == {"E"} for n in LIVE), {n: grp[n] for n in LIVE}
    users = {r[0] for r in q(db, r"""select proname from pg_proc where pronamespace = 'public'::regnamespace
                                     and prosrc ~ '_mls_queue_employee\(' and proname <> '_mls_queue_employee'""")}
    assert users == QUEUE
    src = dict(q(db, """select proname, prosrc from pg_proc where pronamespace = 'public'::regnamespace
                        and proname in ('_require', '_mls_session_employee', '_mls_require_admin', '_mls_queue_employee')"""))
    for f in ("_require", "_mls_session_employee", "_mls_require_admin"):
        assert "superseded_at is null" in src[f] and "active" in src[f], f
    assert "superseded_at" not in src["_mls_queue_employee"] and "e.active" in src["_mls_queue_employee"]
    assert "e.role" in src["_require"] and "s.role" not in src["_require"]          # D2: role สดจาก employees


# ── 2) ตารางผล: ทุกฟังก์ชัน × 5 แบบ session ────────────────────────────────────────

@pytest.mark.negative
def test_s2_002_every_token_function_matrix(db):
    """ทุกฟังก์ชันที่รับ token (ยกเว้น SPECIAL) × token มั่ว / ปกติ / ถูกแทน / บัญชีปิด (ไม่ผ่าน trigger) / บัญชีปิด (ผ่าน trigger)
       ในฐานะ anon (แบบเว็บ) · คิว 12 ตัว + report_dead_letter: ถูกแทนยังรับ · ตัวอื่นทั้งหมด: ถูกแทน / บัญชีปิด = unauthorized"""
    bad, n = [], 0
    with _txn() as c:
        tok = _tokens(c)
        admin = {r[0] for r in q(c, r"select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ '_mls_require_admin\('")}
        c.execute("set local role anon")
        c.execute("set local statement_timeout = '20s'")
        for fn, names, types, _ in _fns(c):
            if fn in SPECIAL:
                continue
            got = {k: _call(c, fn, names, types, tok[k]) for k in KINDS}
            exp = _expect(fn, fn in admin)
            n += 1
            if got != exp:
                bad.append((fn, {k: f"{got[k]}≠{exp[k]}" for k in KINDS if got[k] != exp[k]}))
        c.rollback()
    assert n >= 118 and bad == [], bad


@pytest.mark.negative
def test_s2_003_empty_reply_functions(db):
    """get_column_prefs / machine_ops: token ที่ไม่ผ่านได้ค่าว่าง (ไม่ใช่ error) → ถูกแทน / บัญชีปิด ต้องได้ค่าว่างเหมือน token มั่ว"""
    with _txn() as c:
        m = one(c, "insert into machines(code, name, active) values(%s, 'pytest s2', true) returning id", (f"{TAG}-M",))
        op = one(c, "insert into operations(name, seq, is_assembly, op_type) values(%s, 992, false, 'machining') returning id", (f"{TAG}-OP",))
        c.execute("insert into machine_operations(machine_id, operation_id) values(%s, %s)", (m, op))
        tok = _tokens(c, "operator", m, op)
        for k in KINDS[1:]:
            c.execute("insert into column_prefs(scope, employee_id, table_id, col_order) values('user', %s, %s, '[\"a\"]'::jsonb)",
                      (tok[k + ":emp"], f"{TAG}-tbl"))
        c.execute("set local role anon")
        prefs = {k: one(c, "select public.get_column_prefs(%s)", (tok[k],))["user"] for k in KINDS}
        ops = {k: len(q(c, "select * from public.machine_ops(%s)", (tok[k],))) for k in KINDS}
        c.rollback()
    assert prefs == {"bogus": {}, "normal": {f"{TAG}-tbl": ["a"]}, "superseded": {}, "disabled_raw": {}, "disabled": {}}, prefs
    assert ops == {"bogus": 0, "normal": 1, "superseded": 0, "disabled_raw": 0, "disabled": 0}, ops


# ── 3) trigger ปิดบัญชี ────────────────────────────────────────────────────────

def _live(c, e):
    return one(c, "select count(*) from sessions where employee_id = %s and superseded_at is null and expires_at > now()", (e,))


def _tickets(c, e):
    return one(c, "select count(*) from upload_tickets where employee_id = %s", (e,))


@pytest.mark.negative
def test_s2_004_disable_trigger_cuts_sessions_and_tickets(db):
    """ปิดบัญชีทั้ง 3 ทาง (set_employee_active · upsert_employee · UPDATE ตรง) → ทุก session ถูกแทน + หมดอายุ · ตั๋วอัปโหลดทั้ง 2 ถังถูกลบ
       · บัญชีอื่นไม่โดน · เปิดคืนแล้ว token / ตั๋วเดิมไม่ฟื้น · แก้ช่องอื่น / ปิดซ้ำ = ไม่เปลี่ยนเวลาตัดเดิม · สร้างบัญชีปิดใหม่ = trigger ไม่ทำ"""
    with _txn() as c:
        boss_e, _ = _emp(c)
        boss = _sess(c, boss_e)
        other, _ = _emp(c, "operator")
        t_other = _sess(c, other, "operator")
        one(c, "select public.packing_upload_ticket(%s)", (t_other,))
        ways = {
            "set_employee_active": lambda e, code: one(c, "select public.set_employee_active(%s::uuid, %s, false)", (boss, e)),
            "upsert_employee": lambda e, code: one(c, "select public.upsert_employee(%s::uuid, %s, %s, 'pytest sec2', null, 'office', null, null, null, false)",
                                                   (boss, e, code)),
            "update": lambda e, code: c.execute("update employees set active = false where id = %s", (e,)),
        }
        for name, way in ways.items():
            e, code = _emp(c, "office")
            t1, t2 = _sess(c, e, "office"), _sess(c, e, "office")
            assert one(c, "select (public.packing_upload_ticket(%s))->>'ok'", (t1,)) == "true"
            assert one(c, "select (public.release_pdf_ticket(%s))->>'ok'", (t2,)) == "true"
            assert _live(c, e) == 2 and _tickets(c, e) == 2
            way(e, code)
            assert one(c, "select active from employees where id = %s", (e,)) is False, name
            assert _live(c, e) == 0 and _tickets(c, e) == 0, name
            assert one(c, "select count(*) from sessions where employee_id = %s and superseded_at is not null and expires_at <= now()", (e,)) == 2, name
            cut = one(c, "select max(superseded_at) from sessions where employee_id = %s", (e,))
            c.execute("update employees set name = 'pytest sec2 x' where id = %s", (e,))
            c.execute("update employees set active = false where id = %s", (e,))
            assert one(c, "select max(superseded_at) from sessions where employee_id = %s", (e,)) == cut, name
            c.execute("update employees set active = true where id = %s", (e,))
            assert _live(c, e) == 0, name
            assert one(c, "select public.session_heartbeat(%s)", (t1,))["expired"] is True, name
            assert one(c, "select (public.packing_upload_ticket(%s))->>'reason'", (t1,)) == "unauthorized", name
        assert _live(c, other) == 1 and _tickets(c, other) == 1 and _live(c, boss_e) == 1
        e = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest sec2', 'operator', false, 'x') returning id",
                (f"{TAG}-INS",))
        t = _sess(c, e, "operator")
        assert _live(c, e) == 1                                      # insert ไม่ผ่าน trigger → ตัวตรวจกลางต้องกันเอง (ดู s2_002 disabled_raw)
        c.rollback()


# ── 4) heartbeat / takeover / ล็อกอินใหม่ / dead letter ────────────────────────────

def test_s2_005_heartbeat_reports_disabled(db):
    """heartbeat: ปกติ / ถูกแทน → disabled false · บัญชีปิด (ไม่ผ่าน trigger) → disabled + expired · ผ่าน trigger → ถูกแทน + expired + disabled
       · token มั่ว → exists false (คีย์เดิมของเว็บที่แช่แข็งไว้ยังอยู่ครบ)"""
    with _txn() as c:
        tok = _tokens(c)
        c.execute("set local role anon")
        hb = {k: one(c, "select public.session_heartbeat(%s)", (tok[k],)) for k in KINDS}
        c.rollback()
    keys = ("exists", "superseded", "expired", "disabled")
    got = {k: tuple(hb[k].get(x) for x in keys) for k in KINDS}
    assert got == {"bogus": (False, False, False, False), "normal": (True, False, False, False), "superseded": (True, True, False, False),
                   "disabled_raw": (True, False, True, True), "disabled": (True, True, True, True)}, got
    assert all(hb[k]["ok"] is True for k in KINDS)


@pytest.mark.negative
def test_s2_006_takeover_relogin_dead_letter(db):
    """session_takeover ไม่รับบัญชีปิด (ทั้งที่ session ยังอยู่) · ปิดอยู่ล็อกอินไม่ได้ · เปิดคืน → ล็อกอินใหม่ได้ token ใหม่ใช้ได้ (เดิมไม่ฟื้น)
       · report_dead_letter: ถูกแทนยังแจ้งได้ (ส่งของค้าง) · บัญชีปิดไม่รับ"""
    with _txn() as c:
        tok = _tokens(c, "operator")
        e_raw, e_dis = tok["disabled_raw:emp"], tok["disabled:emp"]
        nt = _sess(c, e_raw, "operator")
        assert one(c, "select public.session_takeover(%s::uuid)", (nt,))["ok"] is False
        code = one(c, "select code from employees where id = %s", (e_dis,))
        login = lambda: q(c, "select * from public.verify_login(%s, 'pw-s2')", (code,))  # noqa: E731
        assert login() == []
        c.execute("update employees set active = true where id = %s", (e_dis,))
        rows = login()
        assert len(rows) == 1
        new_tok = str(rows[0][0])
        assert one(c, "select public.session_heartbeat(%s)", (tok["disabled"],))["expired"] is True
        assert one(c, "select (public._mls_session_employee(%s)).id", (new_tok,)) == e_dis
        items = json.dumps([{"kind": "scan", "reason": "pytest sec2", "payload": {}}])
        c.execute("savepoint d")
        sup = one(c, "select public.report_dead_letter(%s, %s::jsonb)", (tok["superseded"], items))
        with pytest.raises(psycopg.errors.RaiseException, match="unauthorized"):
            c.execute("select public.report_dead_letter(%s, %s::jsonb)", (tok["disabled_raw"], items))
        c.rollback()
    assert "unauthorized" not in json.dumps(sup), sup


@pytest.mark.negative
def test_s2_007_role_change_takes_effect_now(db):
    """D2: _require อ่าน employees.role สด — ลดแอดมินเป็น operator แล้ว session เดิมทำงานแอดมินไม่ได้ทันที · เลื่อนขึ้นก็มีผลทันที"""
    with _txn() as c:
        e, _ = _emp(c, "admin")
        t = _sess(c, e, "admin")
        assert one(c, "select public._require(%s::uuid, 'admin')", (t,)) == "admin"
        c.execute("update employees set role = 'operator' where id = %s", (e,))
        c.execute("savepoint a")
        with pytest.raises(psycopg.errors.RaiseException, match="forbidden"):
            c.execute("select public._require(%s::uuid, 'admin')", (t,))
        c.execute("rollback to savepoint a")
        with pytest.raises(psycopg.errors.RaiseException, match="forbidden"):
            c.execute("select public.authz_set_employee_multi_session(%s::uuid, %s::uuid, true)", (t, e))
        c.execute("rollback to savepoint a")
        assert one(c, "select role from sessions where token = %s", (t,)) == "admin"      # ค่าเก่าใน sessions ไม่ถูกใช้แล้ว
        e2, _ = _emp(c, "operator")
        t2 = _sess(c, e2, "operator")
        c.execute("update employees set role = 'office' where id = %s", (e2,))
        assert one(c, "select public._require(%s::uuid, 'office')", (t2,)) == "office"
        c.rollback()


# ── 5) ผ่าน PostgREST แบบแท็บเล็ต ────────────────────────────────────────────────

@pytest.mark.negative
def test_s2_008_queue_through_web(db, actors, project, stations, api):
    """ผ่านเว็บ (anon): ตัวถูกแทนส่งงานค้าง record_machine_work ได้จริง (นับ 1) แต่หน้าเครื่องสด machine_day ไม่รับ
       · บัญชีปิด → ทั้งคู่ unauthorized ไม่มีแถวใหม่"""
    qrs = _release(db, actors, project, f"{TAG}-Q", 3)
    a, b = stations[0], stations[1]
    db.execute("update sessions set superseded_at = now() where token = %s", (a["token"],))
    r = api("record_machine_work", _work(a, qrs[0]))
    assert r.get("ok") is True, r
    assert api("machine_day", {"p_token": a["token"]}).get("reason") == "unauthorized"
    eb = one(db, "select employee_id from sessions where token = %s", (b["token"],))
    db.execute("update employees set active = false where id = %s", (eb,))
    try:
        assert api("record_machine_work", _work(b, qrs[1])).get("reason") == "unauthorized"
        assert one(db, "select count(*) from machine_records r join part_master m on m.id = r.part_master_id where m.project_id = %s", (project,)) == 1
    finally:
        db.execute("update employees set active = true where id = %s", (eb,))


# ── 6) หน้าเครื่องจริงในเบราว์เซอร์ ─────────────────────────────────────────────────

def _station(profile, steps):
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as f:
        json.dump({"base": _web(), "profile": str(profile), "steps": steps}, f)
    try:
        r = subprocess.run(["node", str(Path(__file__).with_name("station_session_browser.mjs")), f.name],
                           capture_output=True, text=True, encoding="utf-8", timeout=240)
    finally:
        Path(f.name).unlink(missing_ok=True)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), res.get("error") or r.stderr[-800:]
    return res["out"]


def _states(out):
    return [o["r"] for o in out if o["op"] == "state"]


def _queued(db, st, qr):
    """งาน 1 รายการเข้าคิวในเครื่อง (ออฟไลน์) บนหน้าเครื่องจริง · คืน (โฟลเดอร์โปรไฟล์, client_id)"""
    if not _web():
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสหน้าเครื่องผ่านเว็บ")
    prof = Path(tempfile.mkdtemp(prefix="s2-station-"))
    args = _mw(st, qr, _rel(db, qr))
    out = _station(prof, [{"op": "open", "session": _session(db, st)}, {"op": "offline"}, {"op": "work", "args": args}, {"op": "state"}])
    assert out[2]["r"].get("queued") is True and _states(out) == [{"queue": 1, "session": True, "notice": ""}], out
    return prof, args["clientId"]


def _rows(db, cid):
    return one(db, "select count(*) from machine_records where client_id = %s", (cid,))


KICKED = "บัญชีนี้ถูกใช้ล็อกอินที่เครื่องอื่น"
DISABLED = "บัญชีนี้ถูกปิดใช้งาน"


@pytest.mark.regression
def test_s2_009_station_superseded_syncs_then_leaves(db, actors, project, stations):
    """หน้าเครื่องจริง (/station): งานค้างในคิว → เครื่องอื่นเข้าแทน → เปิดหน้า / เรียกสดถูกปฏิเสธ (mls-session-invalid)
       ส่งคิวไม่ได้ (ตัดเฉพาะ record_machine_work) → ยังไม่ออก คิวอยู่ครบ · ส่งได้แล้ว → ซิงค์ก่อน (นับ 1) → ค่อยออกพร้อมข้อความ"""
    st = stations[0]
    prof, cid = _queued(db, st, _release(db, actors, project, f"{TAG}-W", 1)[0])
    try:
        db.execute("update sessions set superseded_at = now() where token = %s", (st["token"],))
        out = _station(prof, [{"op": "block"}, {"op": "open", "session": _session(db, st)}, {"op": "state"},
                              {"op": "invalid"}, {"op": "state"},
                              {"op": "unblock"}, {"op": "invalid", "settle": 5000}, {"op": "state"}])
        s1, s2, s3 = _states(out)
        assert s1 == s2 == {"queue": 1, "session": True, "notice": ""}, (s1, s2)
        assert s3["queue"] == 0 and s3["session"] is False and KICKED in s3["notice"], s3
        assert _rows(db, cid) == 1
    finally:
        shutil.rmtree(prof, ignore_errors=True)


@pytest.mark.regression
def test_s2_010_station_disabled_keeps_queue_until_relogin(db, actors, project, stations):
    """D4 ผ่านหน้าเครื่องจริง: งานค้างในคิว → บัญชีถูกปิด → เปิดหน้า: ไปหน้าล็อกอินพร้อมข้อความบัญชีปิด · คิวยังอยู่ · ไม่มีแถวเข้าฐาน
       → เปิดบัญชีคืน + ล็อกอินใหม่ (token ใหม่) → คิวซิงค์เข้าฐาน 1 แถว (ซิงค์ใช้ token ของคนที่ล็อกอินอยู่ ไม่ใช่ token ในคิว)"""
    st = stations[1]
    prof, cid = _queued(db, st, _release(db, actors, project, f"{TAG}-D", 1)[0])
    e = one(db, "select employee_id from sessions where token = %s", (st["token"],))
    try:
        db.execute("update employees set active = false where id = %s", (e,))
        s1 = _states(_station(prof, [{"op": "open", "session": _session(db, st), "settle": 5000}, {"op": "state"}]))[0]
        assert s1["queue"] == 1 and s1["session"] is False and DISABLED in s1["notice"], s1
        assert _rows(db, cid) == 0
        db.execute("update employees set active = true where id = %s", (e,))
        new = dict(st, token=str(one(db, "insert into sessions(employee_id, role) values(%s, 'operator') returning token", (e,))))
        s2 = _states(_station(prof, [{"op": "open", "session": _session(db, new), "settle": 5000}, {"op": "state"}]))[0]
        assert s2 == {"queue": 0, "session": True, "notice": ""}, s2
        assert _rows(db, cid) == 1
    finally:
        db.execute("update employees set active = true where id = %s", (e,))
        shutil.rmtree(prof, ignore_errors=True)


# ── 7) โค้ดเว็บ ─────────────────────────────────────────────────────────────────

def _git(ref, path):
    return subprocess.run(["git", "show", f"{ref}:{path}"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8").stdout.replace("\r\n", "\n")


def test_s2_011_web_code(db):
    """หน้าเครื่อง: ฟัง mls-session-invalid → ถาม heartbeat (ไม่เด้งตรง) · โหลดตารางได้ unauthorized → ถาม heartbeat · บัญชีปิด = ข้อความของตัวเอง
       · ออฟฟิศ: บัญชีปิด = ข้อความของตัวเอง + คำแปล EN · คิวซิงค์ด้วย token ของคนที่ล็อกอินอยู่ เฉพาะงานของคนนั้น ทั้งเว็บปัจจุบันและ go-live-sec-1 (D4 runbook ใช้ได้)"""
    stn, app, sb, i18n = (_read(p) for p in ("src/Station.jsx", "src/App.jsx", "src/supabase.js", "src/i18n-app.js"))
    hb = stn[stn.index("async function beat()"):stn.index("flushScanQueue เจอ token หมดอายุ")]
    assert 'window.addEventListener("mls-session-invalid", check)' in hb and "await beat()" in hb
    assert 'leave(onExpired, r.disabled ? "disabled" : undefined)' in hb and "leave(onKicked)" in hb
    exp = stn[stn.index('window.addEventListener("mls-session-expired"') - 400:stn.index('window.addEventListener("mls-session-expired"')]
    assert "if (leftRef.current) return;" in exp and 'leave(onExpired, r?.disabled ? "disabled" : undefined)' in exp   # ออกครั้งเดียว
    rl = stn[stn.index("const reload = useCallback("):stn.index("useEffect(() => { reload(); }, [reload]);")]
    assert "checkSessionRef.current()" in rl and "onKicked" not in rl.split("checkSessionRef.current()")[0].split('reason === "unauthorized"')[1]
    assert DISABLED in stn and 'why === "disabled"' in stn
    assert f'"{DISABLED} — ติดต่อหัวหน้า"' in app
    assert "forceOut(r?.disabled ? DISABLED : undefined)" in app          # ถูกปฏิเสธกลางทาง → ถาม heartbeat → บอกเหตุ
    assert "if (r?.disabled) { forceOut(DISABLED); return; }" in app      # heartbeat ตามรอบ
    assert f'"{DISABLED} — ติดต่อหัวหน้า": "This account has been disabled' in i18n
    for ref, src in ((None, sb), ("go-live-sec-1", _git("go-live-sec-1", "src/supabase.js"))):
        for fn in ("async function _flushScanQueue()", "async function _flushStationEvents()"):
            body = src[src.index(fn):src.index("\n}\n", src.index(fn))]
            assert "authToken()" in body and "p_token: it" not in body and ".token ||" not in body, (ref, fn)
            assert "ownedByMe(it, me)" in body, (ref, fn)          # ส่งเฉพาะงานของคนที่ล็อกอิน (คนอื่นล็อกอินไม่ส่งงานค้างของบัญชีที่ปิด)
        own = src[src.index("function ownedByMe(it, me)"):src.index("\n}\n", src.index("function ownedByMe(it, me)"))]
        assert "it.owner.emp === me.id" in own, ref


# ── 8) ไฟล์ SQL: รันซ้ำ / ถอย / ยาม / ไฟล์ตรวจชุดก่อน ──────────────────────────────────

def _chk(c, name):
    return [tuple(x for x in r if x not in (None, "")) for r in c.execute(_read(name)).fetchall()]


def _names(sql):
    return {m.group(1) for m in re.finditer(r"\('(?:gone_fn|fn)',\s*'([^']+)'", sql)}


def test_s2_012_install_twice_rollback_twice_restores(db):
    """ในทรานแซกชัน: sec2 รัน 2 รอบได้ · sec2-check ✓ · ถอย 2 รอบ → go-live-3-check ✓ 60/60 · go-live-2-check ✗ เฉพาะ 3 ตัวที่ชุด 3 แทน
       · go-live-sec-check 8/8 · ตัวช่วย / trigger หาย · ใส่ sec2 กลับ → ✓ · ฐานจริงไม่เปลี่ยน"""
    with _txn() as c:
        c.execute(_body(SEC2))
        c.execute(_body(SEC2))
        assert _chk(c, CHECK)[0][0].startswith("✓ ครบ")
        c.execute(_body(ROLLBACK))
        c.execute(_body(ROLLBACK))
        c.execute(_body("go-live-4-rollback.sql"))      # ตัวเช็กชุดก่อนนับตัวที่ชุด 4 แทนเป็น ✗ → ถอยชุด 4 ก่อนดูผลของ sec2 ล้วน
        g3, g2, sec = _chk(c, "go-live-3-check.sql"), _chk(c, "go-live-2-check.sql"), _chk(c, "go-live-sec-check.sql")
        left = one(c, """select count(*) from pg_proc where pronamespace = 'public'::regnamespace
                          and proname in ('_mls_queue_employee', '_mls_employee_disabled_cut')""")
        trg = one(c, "select count(*) from pg_trigger where tgname = 'employees_disabled_cut'")
        s2 = _chk(c, CHECK)[0][0]
        hb = one(c, "select public.session_heartbeat(%s)", (str(uuid.uuid4()),))
        c.execute(_body(SEC2))
        back = _chk(c, CHECK)[0][0]
        c.rollback()
    assert g3[0][0] == "✓ ครบ 60/60", g3[:6]
    b3 = _names(_read("go-live-3-check.sql"))
    assert g2[0][0] == "✗ ได้ 173/176" and all(r[-1] in b3 for r in g2[1:] if r[0].startswith("✗")), g2[:5]
    assert "✓ ครบ 8/8" in sec[-1], sec[-1]
    assert left == 0 and trg == 0 and s2.startswith("✗") and "disabled" not in hb
    assert back.startswith("✓ ครบ")
    assert _chk(db, CHECK)[0][0].startswith("✓ ครบ")


def _tamper(c, sig):
    d = one(c, "select pg_get_functiondef(%s::regprocedure)", (f"public.{sig}",))
    c.execute(d.replace("$function$\n", "$function$\n-- pytest sec2 แก้มือ\n", 1))


@pytest.mark.negative
def test_s2_013_guards_refuse_unknown_versions(db):
    """ฟังก์ชันที่ sec2 แทน ไม่ใช่ทั้งตัวชุด 3 และตัว sec2 (มีคนแก้ / ยังไม่ขึ้นชุด 3) → sec2 และไฟล์ถอย ไม่ทำอะไร บอกชื่อ"""
    for name in (SEC2, ROLLBACK):
        with _txn() as c:
            _tamper(c, "_require(uuid, text)")
            with pytest.raises(psycopg.errors.RaiseException, match="_require"):
                c.execute(_body(name))
            c.rollback()
    head = _read(SEC2)[:4000]
    assert "upload_tickets" in head and "session_token" in head             # ยามหัวไฟล์: ต้องขึ้นชุด 3 (ไฟล์ 47) ก่อน


def test_s2_014_older_checks_know_sec2(db):
    """ชื่อที่ sec2 แทน: ชนกับ go-live-3-check = 5 ตัวนี้พอดี · ชนกับ go-live-2-check / go-live-sec-check ได้เฉพาะตัวที่ชุด 3 แทนอยู่แล้ว
       · ฐานในเครื่องตอนนี้: go-live-3-check ✗ เฉพาะ 5 ตัว · ตัวเช็กทุกชั้น (verify / rehearse / restore-check / b2-check) รู้จัก sec2"""
    s2 = _names(_read(CHECK))
    g3, g2, sec = (_names(_read(f)) for f in ("go-live-3-check.sql", "go-live-2-check.sql", "go-live-sec-check.sql"))
    assert {n.split("(")[0] for n in s2 & g3} == SEC2_IN_G3 and len(s2 & g3) == 5
    assert s2 & g2 <= g3 and s2 & sec <= g3, (s2 & g2) - g3
    live = _chk(db, "go-live-3-check.sql")
    b4 = _names(_read("go-live-4-check.sql"))
    assert {n.split("(")[0] for n in b4 & g3} == {"edit_scan", "remove_assembly_child"} and not b4 & s2
    assert live[0][0] == "✗ ได้ 53/60" and {r[-1] for r in live[1:]} == (s2 | b4) & g3, live[:9]
    vf, rh, rc, b2 = (_read(p) for p in ("scripts/verify.mjs", "scripts/rehearse.mjs", "deploy/local/restore-check.sh", "deploy/local/b2-check.sh"))
    assert "go-live-sec2-check.sql" in vf and 'checkAfterReplaced(b3Rows, [...sec2Replaced(ROOT), ...batch4Replaced(ROOT)], " sec2 / ชุด 4 ")' in vf
    assert 'b2AfterBatch3(rows, [...batch3Replaced(ROOT), ...sec2Replaced(ROOT), ...batch4Replaced(ROOT)])' in vf
    for sid in ('id: "sec2"', 'id: "sec2-rollback"', 'id: "sec2-session"', 'id: "web2-db4"'):
        assert sid in rh, sid
    assert "go-live-sec2-check.sql" in rc and 'b3_after_sec2 "$O3" "$S2" "$S4"' in rc and 'b2_after_b3 "$OUT" "$REPO/go-live-3-check.sql" "$S2" "$S4"' in rc
    bash = shutil.which("bash")
    if not bash:
        return
    def run(fn, out, *files):
        r = subprocess.run([bash, "-c", f'. "$1"; shift; {fn} "$@"', "_", (ROOT / "deploy/local/b2-check.sh").as_posix(), out, *files],
                           capture_output=True, text=True, encoding="utf-8")
        return r.returncode, r.stdout.strip()
    rows = "✗ ได้ 55/60\t\t\n" + "\n".join(f"✗ เวอร์ชันเก่า\tfn\t{n}" for n in sorted(s2 & g3))
    assert run("b3_after_sec2", rows, str(ROOT / CHECK)) == (0, "ครบ 55/60 + 5 ตัวที่ sec2 แทนแล้ว")
    assert run("b3_after_sec2", rows.replace("|", "\t"), str(ROOT / "ไม่มีไฟล์นี้.sql"))[0] == 1
    assert run("b3_after_sec2", rows.replace("55/60", "54/60"), str(ROOT / CHECK))[0] == 1
    assert run("b3_after_sec2", rows + "\n✗ เวอร์ชันเก่า\tfn\tedit_scan(p_token text)", str(ROOT / CHECK))[0] == 1
    all4 = "✗ ได้ 53/60\t\t\n" + "\n".join(f"✗ เวอร์ชันเก่า\tfn\t{n}" for n in sorted((s2 | b4) & g3))
    assert run("b3_after_sec2", all4, str(ROOT / CHECK), str(ROOT / "go-live-4-check.sql"))[0] == 0
    assert run("b3_after_sec2", all4, str(ROOT / CHECK))[0] == 1
    g2rows = "✗ ได้ 170/176\t\t\n" + "\n".join(f"✗ เวอร์ชันเก่า\tfn\t{n}" for n in sorted(r[-1] for r in _chk(db, "go-live-2-check.sql")[1:] if r[0].startswith("✗")))
    assert run("b2_after_b3", g2rows, str(ROOT / "go-live-3-check.sql"), str(ROOT / CHECK), str(ROOT / "go-live-4-check.sql")) == (0, "ครบ 170/176 + 6 ตัวที่ชุด 3 แทนแล้ว")


def test_s2_015_go_live_docs():
    """GO-LIVE: ลำดับ 1 → 2 → sec → 3 → sec2 · ถอย sec2 ก่อนถอยชุด 3 / sec · วิธีส่งคิวที่ค้างของบัญชีที่ถูกปิด · เว็บที่แช่แข็งไว้เห็นข้อความทั่วไป"""
    g = _read("GO-LIVE.md")
    for w in (SEC2, CHECK, ROLLBACK, "sec → 3 → sec2", "เปิดบัญชีคืน", "test_62"):
        assert w in g, w
    i = g.index(ROLLBACK)
    assert g.index("ก่อน", i) < i + 400
    h = _read(SEC2)[:3000]
    assert "go-live-sec.sql → go-live-3.sql → go-live-sec2.sql" in h and ROLLBACK in h


def test_s2_016_no_leftovers(db):
    like = f"{TAG}%"
    assert one(db, "select count(*) from employees where code like %s", (like,)) == 0
    assert one(db, "select count(*) from machines where code like %s", (like,)) == 0
    assert one(db, "select count(*) from column_prefs where table_id like %s", (like,)) == 0

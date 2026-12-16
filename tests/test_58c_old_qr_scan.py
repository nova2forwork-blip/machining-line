"""ไฟล์ 46 — ทางสแกน QR เก่า (record_scan_by_qr / record_scan_by_qr_idem) ใช้กฎเดียวกับการสแกนหลัก (correction-log 15)

เดิม: รับสแกนของโปรเจกต์ปิด / รีลีสที่ยกเลิกใน Modify / บัญชีพนักงานที่ปิดใช้ · idem คืนผลที่จำไว้โดยไม่ตรวจตั๋ว
ตอนนี้: ทั้ง 2 ตัว (เรียกตรงผ่าน PostgREST ได้ทั้งคู่) ไม่รับ · ตรวจจากแถวที่ล็อก FOR SHARE (กดพร้อมออฟฟิศก็ไม่หลุด)
ไม่เปลี่ยน: ผลเมื่อสำเร็จ · duplicate / not_found / no_station · ตั๋วที่ถูกแทนยังส่งงานค้างได้ (เหมือน record_machine_work)
ทุกอย่างอยู่ในทรานแซกชันแล้ว rollback · เคสล็อกพร้อมกันใช้โปรเจกต์ PYT- ที่ commit จริงแล้วลบด้วยทางลบโปรเจกต์ของแอป
"""
import hashlib
import os
import re
import subprocess
import uuid

import psycopg
import pytest

from conftest import DSN, PREFIX, after_sec2, one, q
from test_59a_revert_produced import ROOT, P, _drop, _txn

pytestmark = pytest.mark.db
FILE46 = "migration-old-qr-scan-guard-2026-12-16.sql"
ROLLBACK = "rollback-old-qr-scan-guard.sql"
FNS = ("record_scan_by_qr", "record_scan_by_qr_idem")
SIGS = {"record_scan_by_qr": "p_token uuid, p_qr text", "record_scan_by_qr_idem": "p_token uuid, p_qr text, p_client_id uuid"}
OLD = {"record_scan_by_qr": "0b7de40955173939ebe09186ddbe3c21",          # ตัวฐานจริง (ก่อนชุด 3 · ตัด CR)
       "record_scan_by_qr_idem": "65abfe768efd4b07d7e8a14d69bb3f55"}
SCAN = "select public.record_scan_by_qr(%s::uuid, %s)"
IDEM = "select public.record_scan_by_qr_idem(%s::uuid, %s, %s::uuid)"
NO_TOKEN = "00000000-0000-0000-0000-000000000000"


def _read(name):
    return open(os.path.join(ROOT, name), encoding="utf-8").read().replace("\r\n", "\n")


def _body(name):
    return _read(name).replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")


def _md5s(c):
    return dict(q(c, "select proname, md5(replace(prosrc, chr(13), '')) from pg_proc "
                     "where pronamespace = 'public'::regnamespace and proname = any(%s)", (list(FNS),)))


def _new_md5s():
    chk = _read("go-live-3-check.sql")
    return {f: re.search(r"\('fn', '%s\(%s\)', '([0-9a-f]{32})'\)" % (f, re.escape(SIGS[f])), chk).group(1) for f in FNS}


class S:
    """โปรเจกต์จำลอง + พนักงานหน้าเครื่อง (เครื่อง + ขั้นตอน A) · ป้ายใบละชิ้น A (3) · ป้ายล็อต B (2)"""

    def __init__(self, c, code=None):
        self.c = c
        self.p = P(c, commit_code=code or f"{PREFIX}OQ-{uuid.uuid4().hex[:6].upper()}")
        self.a, self.b = self.p.rel("A", 3, "unit"), self.p.rel("B", 2, "lot")
        self.emp = one(c, """insert into employees(code, name, role, active, password_hash, machine_id, operation_id)
                             values(%s, 'pytest oq', 'operator', true, 'x', %s, %s) returning id""",
                       (f"{self.p.code}-OP", self.p.m, self.p.op[0]))
        self.tok = self.session()

    def session(self):
        return str(one(self.c, "insert into sessions(employee_id, role) values(%s, 'operator') returning token", (self.emp,)))

    def qr(self, rid, i=0):
        return one(self.c, "select qr_code from part_units where release_id = %s order by unit_no offset %s limit 1", (rid, i))

    def logs(self):
        return one(self.c, """select count(*) from scan_logs s join part_units u on u.id = s.part_unit_id
                               join part_master pm on pm.id = u.part_master_id where pm.project_id = %s""", (self.p.pid,))

    def cached(self, cid):
        return one(self.c, "select count(*) from scan_idem where client_id = %s", (cid,))

    def both(self, qr, tok=""):
        """ยิงทั้ง 2 ทาง (ตัวเดิม · idem ด้วย client_id ใหม่) → (ผลตัวเดิม, ผล idem, client_id) · tok=None = ไม่ส่งตั๋ว"""
        cid, tok = str(uuid.uuid4()), (self.tok if tok == "" else tok)
        return one(self.c, SCAN, (tok, qr)), one(self.c, IDEM, (tok, qr, cid)), cid


# ── โปรเจกต์ปิด / รีลีสยกเลิก / บัญชีปิด ──────────────────────────────────────

@pytest.mark.negative
def test_oq_001_closed_project(actors):
    """โปรเจกต์ปิด → project_closed ทั้ง 2 ทาง · ไม่บันทึก · ไม่จำผล → เปิดโปรเจกต์คืนแล้วส่ง client_id เดิมซ้ำ = บันทึกได้"""
    with _txn() as c:
        s = S(c)
        c.execute("update projects set status = 'closed' where id = %s", (s.p.pid,))
        for qr in (s.qr(s.a), s.qr(s.b)):
            r1, r2, cid = s.both(qr)
            assert r1 == r2 == {"ok": False, "reason": "project_closed"}, (r1, r2)
            assert s.cached(cid) == 0
        assert s.logs() == 0
        c.execute("update projects set status = 'active' where id = %s", (s.p.pid,))
        assert one(c, IDEM, (s.tok, s.qr(s.a), cid)).get("ok") and s.logs() == 1 and s.cached(cid) == 1
        c.rollback()


@pytest.mark.negative
def test_oq_002_cancelled_release(actors):
    """รีลีสถูกยกเลิกใน Modify (ผ่าน apply_release_modify จริง) → release_cancelled + M / Part / ข้อความ ทั้ง 2 ทาง · ไม่บันทึก
       รีลีสอื่นในโปรเจกต์เดียวกันยังสแกนได้"""
    with _txn() as c:
        s = S(c)
        v = s.p.apply(actors.tok["admin"], [{"type": "cancel", "keep": "scrap", "release_id": str(s.a)}])
        c.execute("insert into part_units(release_id, part_master_id, unit_no, qr_code, status) values(%s, %s, 9, %s, 'released')",
                  (s.a, s.p.pm[s.a], f"{s.p.code}-A-KEEP"))                 # ป้ายที่ยังอยู่ในรีลีสที่ยกเลิก
        pn = f"{s.p.code}-A"
        want = {"ok": False, "reason": "release_cancelled", "version": v, "part_no": pn,
                "message": f"{pn} ถูกยกเลิกใน {v} — หยุดทำ · บันทึกไม่ได้"}
        r1, r2, cid = s.both(f"{s.p.code}-A-KEEP")
        assert r1 == r2 == want, (r1, r2)
        assert s.cached(cid) == 0 and s.logs() == 0
        assert one(c, SCAN, (s.tok, s.qr(s.b))).get("ok") and s.logs() == 1
        c.rollback()


@pytest.mark.negative
def test_oq_003_disabled_account(actors):
    """บัญชีถูกปิด (set_employee_active จริง) → unauthorized ทั้ง 2 ทาง · client_id ที่เคยสำเร็จก็ไม่คืนผล
       → เปิดบัญชีคืน: token เดิมไม่ฟื้น (sec2 ตัด session ตอนปิด) · ล็อกอินใหม่ = ได้ผลเดิมจาก client_id เดิม (ไม่บันทึกซ้ำ)"""
    with _txn() as c:
        s = S(c)
        cid = str(uuid.uuid4())
        first = one(c, IDEM, (s.tok, s.qr(s.a), cid))
        assert first.get("ok") and s.logs() == 1
        c.execute("select public.set_employee_active(%s::uuid, %s, false)", (str(actors.tok["admin"]), s.emp))
        assert one(c, "select active from employees where id = %s", (s.emp,)) is False
        r1, r2, _ = s.both(s.qr(s.a, 1))
        assert r1 == r2 == {"ok": False, "reason": "unauthorized"}
        assert one(c, IDEM, (s.tok, s.qr(s.a), cid)) == {"ok": False, "reason": "unauthorized"}
        c.execute("update employees set active = true where id = %s", (s.emp,))
        assert one(c, IDEM, (s.tok, s.qr(s.a), cid)) == {"ok": False, "reason": "unauthorized"}
        assert one(c, IDEM, (s.session(), s.qr(s.a), cid)) == first and s.logs() == 1
        c.rollback()


@pytest.mark.negative
def test_oq_004_tokens(actors):
    """ตั๋วมั่ว / ไม่มี / หมดอายุ / ออกจากระบบแล้ว → unauthorized ทั้ง 2 ทาง และไม่คืนผลที่จำไว้ (เดิมคืนให้ใครก็ได้ที่รู้ client_id)
       ตั๋วที่ถูกแทน (ล็อกอินที่เครื่องอื่น) ยังส่งงานได้ = เหมือน record_machine_work · พนักงานไม่มีเครื่อง → no_station"""
    with _txn() as c:
        s = S(c)
        cid = str(uuid.uuid4())
        first = one(c, IDEM, (s.tok, s.qr(s.a), cid))
        assert first.get("ok")
        expired = s.session()
        c.execute("update sessions set expires_at = now() - interval '1 minute' where token = %s", (expired,))
        gone = s.session()
        c.execute("delete from sessions where token = %s", (gone,))
        for bad in (NO_TOKEN, None, expired, gone):
            r1, r2, _ = s.both(s.qr(s.a, 1), tok=bad)
            assert r1 == r2 == {"ok": False, "reason": "unauthorized"}, (bad, r1, r2)
            assert one(c, IDEM, (bad, s.qr(s.a), cid)) == {"ok": False, "reason": "unauthorized"}, bad
        assert s.logs() == 1
        old = s.tok
        c.execute("update sessions set superseded_at = now() where token = %s", (old,))
        assert one(c, IDEM, (old, s.qr(s.a), cid)) == first
        assert one(c, SCAN, (old, s.qr(s.a, 1))).get("ok") and s.logs() == 2
        c.execute("update employees set machine_id = null where id = %s", (s.emp,))
        r1, r2, _ = s.both(s.qr(s.a, 2))
        assert r1 == r2 == {"ok": False, "reason": "no_station"}
        c.rollback()


@pytest.mark.positive
def test_oq_005_success_unchanged(actors):
    """สแกนผ่าน: รูปผลเดิม (ok / finished / out_of_order / step / total / op / part_no) · scan_logs ลงคน / เครื่อง / ขั้นตอน ถูก
       · สถานะป้ายเดิน · ส่งซ้ำ client_id เดิม = ผลเดิม ไม่บันทึกซ้ำ · client_id ใหม่ป้ายเดิม = duplicate · ไม่มีป้าย = not_found"""
    with _txn() as c:
        s = S(c)
        c.execute("update part_master set routing = %s where id = %s", ('["%s-A", "%s-B"]' % (s.p.code, s.p.code), s.p.pm[s.a]))
        cid = str(uuid.uuid4())
        r = one(c, IDEM, (s.tok, s.qr(s.a), cid))
        assert r == {"ok": True, "finished": False, "out_of_order": False, "step": 1, "total": 2,
                     "op": f"{s.p.code}-A", "part_no": f"{s.p.code}-A"}, r
        assert one(c, IDEM, (s.tok, s.qr(s.a), cid)) == r and s.logs() == 1 and s.cached(cid) == 1
        assert q(c, """select s.employee_id, s.machine_id, s.operation_id, u.status, u.steps_done from scan_logs s
                         join part_units u on u.id = s.part_unit_id where u.qr_code = %s""", (s.qr(s.a),)) == \
            [(s.emp, s.p.m, s.p.op[0], "in_progress", 1)]
        r1, r2, cid2 = s.both(s.qr(s.a))
        assert r1["reason"] == r2["reason"] == "duplicate" and s.cached(cid2) == 0
        r1, r2, _ = s.both(f"{s.p.code}-NOPE")
        assert r1 == r2 == {"ok": False, "reason": "not_found"}
        assert one(c, SCAN, (s.tok, f"  {s.qr(s.b)} ")).get("ok") and s.logs() == 2     # ช่องว่างหัวท้ายยังตัดเหมือนเดิม
        c.rollback()


# ── กดพร้อมกับออฟฟิศ (ล็อกแถว) ───────────────────────────────────────────────

def _lock_wait(conn, sql, args):
    """True = ต้องรอล็อก (หมดเวลา 300 ms) · ผลจริงถ้าไม่ต้องรอ"""
    conn.execute("set lock_timeout = '300ms'")
    try:
        return one(conn, sql, args)
    except psycopg.errors.LockNotAvailable:
        conn.rollback()
        return True


@pytest.mark.regression
@pytest.mark.parametrize("office", ["close_project", "cancel_release"])
def test_oq_006_waits_for_office_lock(office, actors):
    """ออฟฟิศถือแถวไว้ยังไม่ commit (ปิดโปรเจกต์ = UPDATE projects · ยกเลิกรีลีส = Modify จริง FOR UPDATE) → สแกนทั้ง 2 ทางต้องรอ
       → ออฟฟิศ commit แล้วได้เหตุผลใหม่ · กลับกัน: สแกนถือก่อน (ยังไม่ commit) → ออฟฟิศต้องรอ"""
    tok = str(actors.tok["admin"])
    code = f"{PREFIX}OQ-{uuid.uuid4().hex[:6].upper()}"
    setup = psycopg.connect(DSN, autocommit=True)
    off = scan = None
    try:
        s = S(setup, code)
        s.p.rec(s.b, 1, unit=0)                                         # ป้ายแรกของล็อตทำแล้ว → ยกเลิกแล้วป้ายนี้ยังอยู่
        off, scan = psycopg.connect(DSN), psycopg.connect(DSN)
        if office == "close_project":
            hold = lambda: off.execute("update projects set status = 'closed' where id = %s", (s.p.pid,))  # noqa: E731
            want = "project_closed"
        else:
            hold = lambda: one(off, "select public.apply_release_modify(%s::text, %s::uuid, 'R-PYT', null::int, 'pytest #46', %s::jsonb, null::date)",  # noqa: E731
                               (tok, s.p.pid, '[{"type": "cancel", "keep": "scrap", "release_id": "%s"}]' % s.b))
            want = "release_cancelled"
        hold()
        assert _lock_wait(scan, SCAN, (s.tok, s.qr(s.b))) is True
        assert _lock_wait(scan, IDEM, (s.tok, s.qr(s.b), str(uuid.uuid4()))) is True
        off.commit()
        assert one(scan, SCAN, (s.tok, s.qr(s.b)))["reason"] == want
        assert one(scan, IDEM, (s.tok, s.qr(s.b), str(uuid.uuid4())))["reason"] == want
        scan.rollback()
        assert s.logs() == 0
        if office == "close_project":                                  # กลับกัน: สแกนถือก่อน → ออฟฟิศปิดโปรเจกต์ต้องรอ
            setup.execute("update projects set status = 'active' where id = %s", (s.p.pid,))
            assert one(scan, IDEM, (s.tok, s.qr(s.a), str(uuid.uuid4()))).get("ok")
            off.execute("set lock_timeout = '300ms'")
            with pytest.raises(psycopg.errors.LockNotAvailable):
                off.execute("update projects set status = 'closed' where id = %s", (s.p.pid,))
            off.rollback()
            scan.rollback()
    finally:
        for x in (off, scan):
            if x is not None:
                x.rollback()
                x.close()
        setup.execute("update projects set status = 'active' where code = %s", (code,))
        setup.execute("delete from scan_logs where part_unit_id in (select u.id from part_units u join part_master pm on pm.id = u.part_master_id "
                      "join projects pj on pj.id = pm.project_id where pj.code = %s)", (code,))
        setup.execute("delete from machine_records where machine_id in (select id from machines where code like %s)", (code + "%",))
        setup.execute("delete from employees where code like %s", (code + "%",))
        _drop(setup, code, tok)
        setup.close()


# ── ตัวฟังก์ชัน / ไฟล์ถอย ─────────────────────────────────────────────────────

def test_oq_007_signature_grants_md5(db):
    """ชื่อ / พารามิเตอร์ / security definer / search_path เดิม · anon / authenticated เรียกได้ · md5 = แถว fn ใน go-live-3-check
       · เว็บปัจจุบันและ go-live-sec-1 เรียก idem ด้วยชื่ออาร์กิวเมนต์ชุดเดิม (และตัวเดิมเป็นทางสำรอง)"""
    rows = q(db, """select proname, pg_get_function_identity_arguments(oid), prosecdef, proconfig,
                           has_function_privilege('anon', oid, 'execute'), has_function_privilege('authenticated', oid, 'execute')
                      from pg_proc where pronamespace = 'public'::regnamespace and proname = any(%s) order by 1""", (list(FNS),))
    assert rows == [(f, SIGS[f], True, ["search_path=public"], True, True) for f in FNS], rows
    assert _md5s(db) == after_sec2(_new_md5s())
    for ref in (None, "go-live-sec-1"):
        src = _read("src/supabase.js") if ref is None else subprocess.run(
            ["git", "show", f"{ref}:src/supabase.js"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8").stdout
        assert 'supabase.rpc("record_scan_by_qr_idem", { p_token: tok, p_qr: item.qr, p_client_id: item.qid })' in src, ref
        assert 'supabase.rpc("record_scan_by_qr", { p_token: tok, p_qr: item.qr })' in src, ref


def test_oq_008_rollback_rerun_restores_old(db, actors):
    """ในทรานแซกชัน: ไฟล์ 46 รันซ้ำได้ · ไฟล์ถอยรัน 2 รอบ → md5 ตัวฐานจริง (โปรเจกต์ปิดกลับไปสแกนผ่านจริง) · ไฟล์ถอยมีแค่ create or replace"""
    rb = _body(ROLLBACK)
    assert _read(ROLLBACK).count("\nbegin;") == 1 and _read(ROLLBACK).count("\ncommit;") == 1
    outside = re.sub(r"(?s)\$function\$.*?\$function\$", "", rb)
    assert not re.search(r"(?im)^\s*(alter|delete|drop|truncate|update|insert|grant|revoke)\b", outside)
    new = _new_md5s()
    with _txn() as c:
        c.execute(_body(FILE46))
        c.execute(_body(FILE46))
        a = _md5s(c)
        c.execute(rb)
        c.execute(rb)
        b = _md5s(c)
        s = S(c)
        c.execute("update projects set status = 'closed' where id = %s", (s.p.pid,))
        old_r = one(c, IDEM, (s.tok, s.qr(s.a), str(uuid.uuid4())))
        c.rollback()
    assert a == new and b == OLD, (a, b)
    assert old_r.get("ok") is True                       # ตัวเดิม: โปรเจกต์ปิดยังสแกนผ่าน (สิ่งที่ไฟล์ 46 แก้)
    assert _md5s(db) == after_sec2(new)


def test_oq_009_rollback_body_matches_production():
    """เนื้อโค้ดในไฟล์ถอย = ตัวฐานจริง (.sim/prod-dump ถ้ามี · ตัด CR) · md5 = OLD"""
    rb = _read(ROLLBACK)
    dump = os.path.join(ROOT, ".sim", "prod-dump", "schema.sql")
    d = open(dump, encoding="utf-8").read().replace("\r\n", "\n") if os.path.exists(dump) else None
    for f in FNS:
        m = re.search(r"(?s)CREATE OR REPLACE FUNCTION public\.%s\(.*?AS \$function\$(.*?)\$function\$" % f, rb)
        assert m and hashlib.md5(m.group(1).encode()).hexdigest() == OLD[f], f
        if d is not None:
            mm = re.search(r'CREATE OR REPLACE FUNCTION "public"\."%s"\([^$]*?AS \$\$(.*?)\$\$;' % f, d, re.S)
            assert mm and mm.group(1) == m.group(1), f


def test_oq_010_no_leftovers(db):
    like = f"{PREFIX}OQ-%"
    for t, col in (("projects", "code"), ("machines", "code"), ("operations", "name"), ("part_units", "qr_code"),
                   ("part_master", "part_no"), ("employees", "code"), ("release_cancelled_qr", "part_no")):
        assert one(db, f"select count(*) from {t} where {col} like %s", (like,)) == 0, t

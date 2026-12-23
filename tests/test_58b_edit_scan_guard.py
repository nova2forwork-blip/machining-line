"""ไฟล์ 44 migration-edit-scan-guard-2026-12-15.sql (correction-log 13 · เจอจากเทส #7 ข้อ 2 · ผู้ใช้อนุมัติ D2 / D3)

F4) เพดานจำนวน: ป้ายใบละชิ้นรับ 0 / 1 · ยอดของรีลีสในขั้นตอนนั้น (ทุกเครื่อง) ≤ releases.qty เฉพาะตอนยอดเพิ่ม
    (ไม่เพิ่ม = ผ่านเสมอ · ย้ายขั้นตอน = ขั้นตอนใหม่ได้เพิ่มทั้งจำนวน · ป้ายเก่าไม่ระบุชนิด / ล็อต ใช้เพดานเดียวกัน)
F5) น้ำหนัก / ความยาวติดลบไม่รับ · NULL / 0 รับ
F6) โปรเจกต์ปิด / รีลีสยกเลิก แก้ / ลบไม่ได้ (เปิดโปรเจกต์กลับแล้วแก้ได้)
ล็อก: แก้สแกนรอสแกนหน้าเครื่องของรีลีส + ขั้นตอนเดียวกัน · ไม่ deadlock กับสแกน / ปิดโปรเจกต์ / แก้สแกนอีกคน
หน้าออฟฟิศ: ทุกเหตุผลที่ edit_scan คืน มีข้อความ TH และ EN (ไม่ขึ้นรหัสดิบ)
ไฟล์ถอย rollback-edit-scan-guard.sql

ข้อมูลทดสอบสร้างในทรานแซกชันแล้ว rollback (เทสล็อกต้อง commit — ใช้โปรเจกต์ PYT- ลบเองตอนจบ · ตรวจความสะอาดท้ายไฟล์)
"""
import hashlib
import os
import re
import subprocess
import threading
import time
import uuid

import psycopg
import pytest

from conftest import DSN, PREFIX, after_sec2, one, q

pytestmark = pytest.mark.db
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILE44 = "migration-edit-scan-guard-2026-12-15.sql"
ROLLBACK = "rollback-edit-scan-guard.sql"
OLD = "75e8c3df42313239ac54f9743288c415"         # ตัวฐานจริง (ก่อนชุด 3)
SIG = ("p_token text, p_part_unit_id uuid, p_scanned_at timestamp with time zone, p_new_qty integer, p_weight numeric, "
       "p_process_seconds integer, p_status text, p_recorded_at timestamp with time zone, p_operation_ids uuid[], "
       "p_material_length_mm numeric, p_slow_reason text, p_slow_note text, p_machine_id uuid")
ES = ("select public.edit_scan(%(tok)s::text, %(u)s::uuid, null::timestamptz, %(n)s::int, p_weight => %(w)s::numeric, "
      "p_material_length_mm => %(ml)s::numeric, p_operation_ids => %(ops)s::uuid[], p_machine_id => %(m)s::uuid)")


def _read(name):
    return open(os.path.join(ROOT, name), encoding="utf-8").read().replace("\r\n", "\n")


def _body(name):
    return _read(name).replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")


def _md5(c):
    return one(c, "select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = 'public.edit_scan'::regproc")


def _new_md5():
    return re.search(r"('fn', 'edit_scan\(.*?\)', ')([0-9a-f]{32})'", _read("go-live-3-check.sql")).group(2)


def _txn():
    c = psycopg.connect(DSN)
    c.execute("set local lock_timeout = '10s'")
    return c


class W:
    """งานจำลอง 1 รีลีส: ป้าย n ใบ · ขั้นตอน A / B · เครื่อง M1 / M2 (ในทรานแซกชันของผู้เรียก)"""

    def __init__(self, c, qty, scope, units=None, commit_code=None):
        self.c = c
        tag = commit_code or f"{PREFIX}ES-{uuid.uuid4().hex[:6].upper()}"
        self.code = tag
        self.pid = one(c, "insert into projects(code, name) values(%s, 'pytest edit_scan') returning id", (tag,))
        self.pm = one(c, "insert into part_master(project_id, part_no, part_name, unit_weight) values(%s, %s, 'pytest', 2.0) returning id", (self.pid, f"{tag}-P"))
        self.rel = one(c, "insert into releases(part_master_id, qty, label_scope) values(%s, %s, %s) returning id", (self.pm, qty, scope))
        n = units if units is not None else (qty if scope == "unit" else 1)
        self.u = [one(c, "insert into part_units(release_id, part_master_id, unit_no, qr_code) values(%s, %s, %s, %s) returning id",
                      (self.rel, self.pm, i + 1, f"{tag}-Q{i + 1}")) for i in range(n)]
        self.op = [one(c, "insert into operations(name, seq, is_assembly, op_type) values(%s, 992, false, 'machining') returning id", (f"{tag}-{x}",)) for x in "AB"]
        self.m = [one(c, "insert into machines(code, name, active) values(%s, 'pytest es', true) returning id", (f"{tag}-M{i}",)) for i in (1, 2)]

    def rec(self, unit=0, qty=1, op=0, m=0, mins=0):
        return one(self.c, """insert into machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id, quantity, weight, status, recorded_at)
                              values(%s, %s, %s, %s, %s, %s, %s, 'finished', now() - make_interval(mins => %s)) returning id""",
                   (self.m[m], self.op[op], self.pm, self.rel, self.u[unit], qty, qty * 2.0, 60 + mins * 10))

    def edit(self, tok, unit=0, n=1, w=None, ml=None, ops=None, m=0):
        self.c.execute("savepoint e")
        try:
            r = one(self.c, ES, {"tok": str(tok), "u": self.u[unit], "n": n, "w": w, "ml": ml, "ops": ops, "m": self.m[m]})
            self.c.execute("release savepoint e")
            return r
        except psycopg.Error as e:
            self.c.execute("rollback to savepoint e")
            return str(e).split("\n")[0]

    def qty(self, rid):
        return one(self.c, "select quantity from machine_records where id = %s", (rid,))


def _sup(c):
    """session หัวหน้างาน (supervisor) ในทรานแซกชัน"""
    e = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest sup', 'supervisor', true, 'x') returning id",
            (f"{PREFIX}ES-S{uuid.uuid4().hex[:6].upper()}",))
    return one(c, "insert into sessions(employee_id, role) values(%s, 'supervisor') returning token", (e,))


def _reason(r):
    return r.get("reason") if isinstance(r, dict) else r


# ── F4) เพดานจำนวน ───────────────────────────────────────────────────────────

@pytest.mark.negative
def test_es_001_lot_and_legacy_ceiling(db, actors):
    """ล็อต / ป้ายเก่าไม่ระบุชนิด (รีลีสสั่ง 5): ยอดขั้นตอน A = 2 (M1) + 1 (M2)
       → แก้แถว M1 เป็น 4 (รวม 5) ผ่าน · เป็น 5 (รวม 6) = over_qty + done / total · 99 = over_qty
       · ขั้นตอน B ไม่นับรวม A · แถวที่ไม่ถูกแก้ไม่เปลี่ยน"""
    for scope in ("lot", None):
        with _txn() as c:
            w = W(c, 5, scope)
            r1, r2 = w.rec(qty=2), w.rec(qty=1, m=1, mins=1)
            w.rec(qty=5, op=1, mins=2)                                     # ขั้นตอน B เต็มแล้ว ไม่เกี่ยว
            r = w.edit(actors.tok["office"], n=5)
            assert r == {"ok": False, "reason": "over_qty", "done": 3, "total": 5, "qty": 5}, (scope, r)
            assert _reason(w.edit(actors.tok["office"], n=99)) == "over_qty"
            assert w.qty(r1) == 2 and w.qty(r2) == 1
            assert w.edit(actors.tok["office"], n=4)["ok"] is True, scope
            assert w.qty(r1) == 4 and w.qty(r2) == 1
            c.rollback()


@pytest.mark.boundary
def test_es_002_not_increasing_always_passes(db, actors):
    """แถวที่เกินอยู่แล้ว (ข้อมูลเก่า: 7 บนรีลีสสั่ง 2): แก้เป็น 7 (เท่าเดิม) / 3 (ลด) / ลบ (0) ผ่าน · เพิ่มเป็น 8 = over_qty
       · แก้แค่น้ำหนัก / ความยาว (จำนวนเท่าเดิม) ผ่าน"""
    with _txn() as c:
        w = W(c, 2, "lot")
        rid = w.rec(qty=7)
        assert _reason(w.edit(actors.tok["office"], n=8)) == "over_qty"
        assert w.edit(actors.tok["office"], n=7, w=1.5, ml=1200)["ok"] is True
        assert tuple(q(c, "select quantity, weight::float, material_length_mm::float from machine_records where id = %s", (rid,))[0]) == (7, 1.5, 1200)
        assert w.edit(actors.tok["office"], n=3)["ok"] is True and w.qty(rid) == 3
        assert w.edit(actors.tok["admin"], n=0)["mode"] == "delete"
        c.rollback()


@pytest.mark.negative
def test_es_003_unit_label_zero_or_one(db, actors):
    """ป้ายใบละชิ้น (รีลีสสั่ง 3 · 3 ป้าย): แก้เป็น 2 / 5 = unit_qty · 1 ผ่าน · 0 = ลบ ผ่าน
       แถวเก่าที่มี 5 อยู่แล้ว: ลดเป็น 2 ก็ไม่รับ (ใบละชิ้น) · ลดเป็น 1 ผ่าน"""
    with _txn() as c:
        w = W(c, 3, "unit")
        rid = w.rec(unit=0, qty=1)
        for n in (2, 5):
            assert _reason(w.edit(actors.tok["office"], unit=0, n=n)) == "unit_qty", n
        assert w.qty(rid) == 1
        assert w.edit(actors.tok["office"], unit=0, n=1)["ok"] is True
        old = w.rec(unit=1, qty=5)
        assert _reason(w.edit(actors.tok["office"], unit=1, n=2)) == "unit_qty"
        assert w.edit(actors.tok["office"], unit=1, n=1)["ok"] is True and w.qty(old) == 1
        assert w.edit(actors.tok["admin"], unit=0, n=0)["mode"] == "delete"
        c.rollback()


@pytest.mark.boundary
def test_es_004_move_operation_counts_full_qty(db, actors):
    """ย้ายสแกน 2 ชิ้นจากขั้นตอน A ไป B (รีลีสสั่ง 3 · B มี 2 แล้ว) → over_qty (2 + 2 > 3) แม้จำนวนไม่เพิ่ม
       · B มี 1 → ย้ายได้ · ไม่มีรีลีสสั่ง (qty ว่างไม่ได้ในตาราง → ใช้ part_unit ที่ไม่มีรีลีส) ไม่ตรวจ"""
    with _txn() as c:
        w = W(c, 3, "lot")
        rid = w.rec(qty=2)
        b = w.rec(qty=2, op=1, m=1, mins=1)
        r = w.edit(actors.tok["office"], n=2, ops=[w.op[1]])
        assert r == {"ok": False, "reason": "over_qty", "done": 2, "total": 3, "qty": 2}, r
        c.execute("update machine_records set quantity = 1 where id = %s", (b,))
        assert w.edit(actors.tok["office"], n=2, ops=[w.op[1]])["ok"] is True
        assert one(c, "select operation_id from machine_records where id = %s", (rid,)) == w.op[1]
        # ป้ายไม่มีรีลีส (ของเก่า) → ไม่มีเพดาน
        u = one(c, "insert into part_units(part_master_id, unit_no, qr_code) values(%s, 9, %s) returning id", (w.pm, f"{w.code}-NR"))
        r0 = one(c, """insert into machine_records(machine_id, operation_id, part_master_id, part_unit_id, quantity, status, recorded_at)
                       values(%s, %s, %s, %s, 1, 'finished', now() - interval '3 hours') returning id""", (w.m[0], w.op[0], w.pm, u))
        assert one(c, ES, {"tok": str(actors.tok["office"]), "u": u, "n": 50, "w": None, "ml": None, "ops": None, "m": w.m[0]})["ok"] is True
        assert w.qty(r0) == 50
        c.rollback()


# ── F5) ค่าติดลบ ──────────────────────────────────────────────────────────────

@pytest.mark.negative
def test_es_005_negative_weight_length(db, actors):
    """น้ำหนัก -1 = bad_weight · ความยาว -0.5 = bad_length · NaN ไม่รับ · แถวไม่เปลี่ยน
       NULL (คิดอัตโนมัติ / ไม่แตะ) และ 0 ผ่าน · จำนวนติดลบ = bad_qty (เดิม)"""
    with _txn() as c:
        w = W(c, 5, "lot")
        rid = w.rec(qty=2)
        before = tuple(q(c, "select quantity, weight::float, material_length_mm::float from machine_records where id = %s", (rid,))[0])
        assert _reason(w.edit(actors.tok["office"], n=2, w=-1)) == "bad_weight"
        assert _reason(w.edit(actors.tok["office"], n=2, ml=-0.5)) == "bad_length"
        assert _reason(w.edit(actors.tok["office"], n=2, w=float("nan"))) == "bad_weight"
        assert _reason(w.edit(actors.tok["office"], n=-1)) == "bad_qty"
        assert tuple(q(c, "select quantity, weight::float, material_length_mm::float from machine_records where id = %s", (rid,))[0]) == before
        assert w.edit(actors.tok["office"], n=3, w=None, ml=None)["ok"] is True
        assert one(c, "select weight from machine_records where id = %s", (rid,)) == 6.0          # 3 × 2.0 อัตโนมัติ
        assert w.edit(actors.tok["office"], n=3, w=0, ml=0)["ok"] is True
        assert tuple(q(c, "select weight::float, material_length_mm::float from machine_records where id = %s", (rid,))[0]) == (0, 0)
        c.rollback()


# ── F6) โปรเจกต์ปิด / รีลีสยกเลิก ─────────────────────────────────────────────

@pytest.mark.negative
def test_es_006_closed_project_and_cancelled_release(db, actors):
    """โปรเจกต์ปิด: แก้ / ลบ = project_closed (แถวไม่เปลี่ยน) → เปิดกลับแล้วแก้ได้
       รีลีสยกเลิก: แก้ / ลบ = release_cancelled + version"""
    with _txn() as c:
        w = W(c, 5, "lot")
        rid = w.rec(qty=2)
        c.execute("update projects set status = 'closed' where id = %s", (w.pid,))
        assert _reason(w.edit(actors.tok["office"], n=1)) == "project_closed"
        assert _reason(w.edit(actors.tok["admin"], n=0)) == "project_closed"
        assert w.qty(rid) == 2
        c.execute("update projects set status = 'active' where id = %s", (w.pid,))
        assert w.edit(actors.tok["office"], n=1)["ok"] is True
        c.execute("update releases set mod_cancelled_at = now(), mod_version = 'M-PYT' where id = %s", (w.rel,))
        assert w.edit(actors.tok["office"], n=2) == {"ok": False, "reason": "release_cancelled", "version": "M-PYT"}
        assert _reason(w.edit(_sup(c), n=0)) == "release_cancelled"
        assert w.qty(rid) == 1
        c.rollback()


@pytest.mark.negative
def test_es_007_roles_and_sessions_unchanged(db, actors):
    """บทบาทเดิม: admin / office / supervisor แก้ได้ · operator = forbidden · token ไม่ถูกต้อง = unauthorized · ไม่พบแถว = not_found"""
    with _txn() as c:
        w = W(c, 9, "lot")
        w.rec(qty=1)
        for i, tok in enumerate((actors.tok["admin"], actors.tok["office"], _sup(c))):
            assert w.edit(tok, n=2 + i)["ok"] is True, i
        assert _reason(w.edit(actors.tok["operator"], n=1)) == "forbidden"
        assert _reason(w.edit(uuid.uuid4(), n=1)) == "unauthorized"
        assert _reason(w.edit(actors.tok["office"], n=1, m=1)) == "not_found"
        c.rollback()


# ── ล็อก ─────────────────────────────────────────────────────────────────────

def _committed_work(db, qty, scope):
    w = W(db, qty, scope)
    w.c = db
    return w


def _release(conn, th):
    """เทสล้มกลางทาง: ปล่อยทรานแซกชันที่ค้าง (ไม่งั้นการลบข้อมูลทดสอบรอล็อกไม่จบ) แล้วรอเธรดจบ"""
    if conn is not None and not conn.closed:
        try:
            conn.rollback()
        finally:
            conn.close()
    if th is not None:
        th.join(15)


def _drop(db, w):
    db.execute("set lock_timeout = '20s'")
    for sql in ("delete from machine_records where release_id = %s", ):
        db.execute(sql, (w.rel,))
    db.execute("delete from machine_records where part_master_id = %s", (w.pm,))
    db.execute("delete from part_units where part_master_id = %s", (w.pm,))
    db.execute("delete from releases where part_master_id = %s", (w.pm,))
    db.execute("delete from part_master where id = %s", (w.pm,))
    db.execute("delete from machines where id = any(%s)", (w.m,))
    db.execute("delete from operations where id = any(%s)", (w.op,))
    db.execute("delete from projects where id = %s", (w.pid,))


@pytest.mark.boundary
def test_es_008_waits_for_scan_lock_then_sees_its_rows(db, actors):
    """สแกนหน้าเครื่องถือล็อก advisory ของ (รีลีส + ขั้นตอน A) ยังไม่ commit (ใส่ 2 ชิ้น) → แก้สแกนรอ
       เมื่อสแกน commit → แก้สแกนเห็นยอดใหม่ → แก้ 1 → 2 (รวม 4 > 3) = over_qty (ไม่ใช่ผ่านเพราะอ่านค่าเก่า)
       · ไม่มี deadlock (จบใน lock_timeout)"""
    w = _committed_work(db, 3, "lot")
    scan, th = None, None
    try:
        rid = w.rec(qty=1)
        key = f"{w.rel}:{w.op[0]}"
        scan = psycopg.connect(DSN)
        scan.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", (key,))
        scan.execute("""insert into machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id, quantity, status, recorded_at)
                        values(%s, %s, %s, %s, %s, 2, 'finished', now())""", (w.m[1], w.op[0], w.pm, w.rel, w.u[0]))
        out = {}

        def run():
            with psycopg.connect(DSN, autocommit=True) as e:
                e.execute("set lock_timeout = '10s'")
                t0 = time.time()
                out["r"] = one(e, ES, {"tok": str(actors.tok["office"]), "u": w.u[0], "n": 2, "w": None, "ml": None, "ops": None, "m": w.m[0]})
                out["t"] = time.time() - t0

        th = threading.Thread(target=run)
        th.start()
        time.sleep(1.0)
        assert th.is_alive(), "แก้สแกนต้องรอล็อกของสแกน"
        assert one(db, "select count(*) from pg_locks where locktype = 'advisory' and not granted") >= 1
        scan.commit()
        scan.close()
        th.join(15)
        assert not th.is_alive() and out["t"] >= 0.9, out
        assert out["r"] == {"ok": False, "reason": "over_qty", "done": 3, "total": 3, "qty": 2}, out
        assert w.qty(rid) == 1
    finally:
        _release(scan, th)
        _drop(db, w)


@pytest.mark.boundary
def test_es_009_close_project_waits_for_edit_no_deadlock(db, actors):
    """แก้สแกนถือ FOR SHARE โปรเจกต์ (ยังไม่ commit) → ออฟฟิศปิดโปรเจกต์รอ → แก้สแกน commit → ปิดได้
       · แก้สแกน 2 คนบนขั้นตอนต่างกัน (ย้าย A↔B ไขว้กัน) ไม่ deadlock (ล็อกเรียงลำดับ)"""
    w = _committed_work(db, 9, "lot")
    ed, th = None, None
    try:
        ra = w.rec(qty=1, unit=0)
        w.rec(qty=1, unit=0, op=1, m=1, mins=1)
        ed = psycopg.connect(DSN)
        ed.execute("set lock_timeout = '10s'")
        assert one(ed, ES, {"tok": str(actors.tok["office"]), "u": w.u[0], "n": 2, "w": None, "ml": None, "ops": None, "m": w.m[0]})["ok"] is True
        out = {}

        def close():
            with psycopg.connect(DSN, autocommit=True) as e:
                e.execute("set lock_timeout = '10s'")
                t0 = time.time()
                e.execute("update projects set status = 'closed' where id = %s", (w.pid,))
                out["t"] = time.time() - t0

        th = threading.Thread(target=close)
        th.start()
        time.sleep(1.0)
        assert th.is_alive(), "ปิดโปรเจกต์ต้องรอแก้สแกน"
        ed.commit()
        th.join(15)
        assert not th.is_alive() and out["t"] >= 0.9
        ed.close()
        assert w.qty(ra) == 2
        db.execute("update projects set status = 'active' where id = %s", (w.pid,))

        # ไขว้กัน: คนที่ 1 ย้ายแถว M1 (A→B) · คนที่ 2 ย้ายแถว M2 (B→A) พร้อมกัน — ล็อกชุดเดียวกัน {A,B} เรียงลำดับเดียวกัน
        errs = []
        barrier = threading.Barrier(2)

        def mv(m, op):
            try:
                with psycopg.connect(DSN) as e:
                    e.execute("set lock_timeout = '10s'")
                    barrier.wait()
                    one(e, ES, {"tok": str(actors.tok["office"]), "u": w.u[0], "n": 1, "w": None, "ml": None, "ops": [op], "m": m})
                    time.sleep(0.3)
                    e.commit()
            except Exception as x:  # noqa: BLE001
                errs.append(str(x))

        ts = [threading.Thread(target=mv, args=(w.m[0], w.op[1])), threading.Thread(target=mv, args=(w.m[1], w.op[0]))]
        for t in ts:
            t.start()
        for t in ts:
            t.join(20)
        assert not errs, errs
    finally:
        _release(ed, th)
        _drop(db, w)


@pytest.mark.boundary
def test_es_015_rereads_row_after_waiting(db, actors):
    """ออฟฟิศ 2 คนแก้สแกนแถวเดียวกัน: คนแรกลบ (จำนวน 0) ยังไม่ commit → คนที่สองแก้จำนวนรอ
       คนแรก commit → คนที่สองอ่านแถวใหม่หลังได้ล็อก = not_found (ไม่ใช่ "สำเร็จ" ทั้งที่ไม่มีอะไรถูกแก้)"""
    w = _committed_work(db, 9, "lot")
    first, th = None, None
    try:
        w.rec(qty=2)
        first = psycopg.connect(DSN)
        first.execute("set lock_timeout = '10s'")
        assert one(first, ES, {"tok": str(actors.tok["admin"]), "u": w.u[0], "n": 0, "w": None, "ml": None, "ops": None, "m": w.m[0]})["mode"] == "delete"
        out = {}

        def second():
            with psycopg.connect(DSN, autocommit=True) as e:
                e.execute("set lock_timeout = '10s'")
                out["r"] = one(e, ES, {"tok": str(actors.tok["admin"]), "u": w.u[0], "n": 1, "w": None, "ml": None, "ops": None, "m": w.m[0]})

        th = threading.Thread(target=second)
        th.start()
        time.sleep(1.0)
        assert th.is_alive(), "คนที่สองต้องรอล็อก"
        first.commit()
        th.join(15)
        assert out.get("r") == {"ok": False, "reason": "not_found"}, out
        assert one(db, "select count(*) from machine_records where release_id = %s", (w.rel,)) == 0
    finally:
        _release(first, th)
        _drop(db, w)


@pytest.mark.boundary
def test_es_016_move_locks_target_op(db, actors):
    """ย้ายสแกนจากขั้นตอน A ไป B (ยังไม่ commit) → ถือล็อกคิวของทั้ง A และ B (กุญแจเดียวกับ record_machine_work)
       → สแกนหน้าเครื่องขั้นตอน B ต้องรอ ไม่แทรกจนยอดของ B เกินจำนวนสั่ง · commit แล้วล็อกปล่อย"""
    w = _committed_work(db, 3, "lot")
    ed = None
    try:
        w.rec(qty=2)
        ed = psycopg.connect(DSN)
        ed.execute("set lock_timeout = '10s'")
        r = one(ed, ES, {"tok": str(actors.tok["office"]), "u": w.u[0], "n": 2, "w": None, "ml": None, "ops": [w.op[1]], "m": w.m[0]})
        assert r["ok"] is True, r
        with psycopg.connect(DSN) as probe:
            for i in (0, 1):
                got = one(probe, "select pg_try_advisory_xact_lock(hashtextextended(%s || ':' || %s, 0))", (str(w.rel), str(w.op[i])))
                assert got is False, f"ขั้นตอน {'AB'[i]} ต้องถูกล็อกระหว่างย้าย"
            probe.rollback()
        ed.commit()
        with psycopg.connect(DSN) as probe:
            assert one(probe, "select pg_try_advisory_xact_lock(hashtextextended(%s || ':' || %s, 0))", (str(w.rel), str(w.op[1]))) is True
            probe.rollback()
        assert one(db, "select operation_id from machine_records where release_id = %s", (w.rel,)) == w.op[1]
    finally:
        _release(ed, None)
        _drop(db, w)


# ── ข้อความหน้าออฟฟิศ / ความเข้ากันได้ ───────────────────────────────────────

def test_es_010_every_reason_has_office_text():
    """ทุกเหตุผลที่ edit_scan คืน (ดึงจากเนื้อโค้ดไฟล์ 44) มีข้อความ TH + EN ใน editScanText (src/reasonText.js)
       · supabase.js โยนข้อความจาก editScanText (ไม่ใช่รหัสดิบ) · หน้าออฟฟิศมีแม่แบบ EN ของ "ไม่สำเร็จ: {1}" """
    body = _read(FILE44)
    codes = set(re.findall(r"'reason', '(\w+)'", body))
    assert {"over_qty", "unit_qty", "bad_weight", "bad_length", "project_closed", "release_cancelled", "bad_qty", "forbidden"} <= codes, codes
    js = r"""
import { editScanText } from './src/reasonText.js';
const out = {};
for (const c of JSON.parse(process.argv[1])) out[c] = [editScanText({ reason: c, done: 3, total: 5, version: 'M-1' }, (th, en) => th),
                                                        editScanText({ reason: c, done: 3, total: 5, version: 'M-1' }, (th, en) => en)];
console.log(JSON.stringify(out));
"""
    import json
    r = subprocess.run(["node", "--input-type=module", "-e", js, json.dumps(sorted(codes))], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    out = json.loads(r.stdout or "{}")
    assert set(out) == codes, r.stderr
    th_re = re.compile(r"[฀-๿]")
    for c, (th, en) in out.items():
        assert th and th_re.search(th) and c not in th, (c, th)
        assert en and not th_re.search(en) and c not in en, (c, en)
    assert "3/5" in out["over_qty"][0] and "M-1" in out["release_cancelled"][0]
    sb = _read("src/supabase.js")
    assert "throw new Error(editScanText(data" in sb
    assert re.search(r'\["ไม่สำเร็จ: \{1\}", "Failed: \{1\}"\]', _read("src/i18n-app.js"))


def test_es_011_signature_grants_md5(db):
    """ตัวเดียว · ชื่อ / พารามิเตอร์ / security definer / search_path เดิม · anon / authenticated เรียกได้ · md5 = แถว fn ใน go-live-3-check
       · เว็บปัจจุบันและ go-live-sec-1 เรียกด้วยชื่ออาร์กิวเมนต์ชุดเดิม"""
    rows = q(db, """select pg_get_function_identity_arguments(oid), prosecdef, proconfig,
                           has_function_privilege('anon', oid, 'execute'), has_function_privilege('authenticated', oid, 'execute')
                      from pg_proc where pronamespace = 'public'::regnamespace and proname = 'edit_scan'""")
    assert rows == [(SIG, True, ["search_path=public"], True, True)], rows
    assert _md5(db) == after_sec2({"edit_scan": _new_md5()})["edit_scan"]
    for ref in (None, "go-live-sec-1"):
        src = _read("src/supabase.js") if ref is None else subprocess.run(["git", "show", f"{ref}:src/supabase.js"], cwd=ROOT,
                                                                           capture_output=True, text=True, encoding="utf-8").stdout
        for k in re.findall(r"p_\w+", src[src.index("export async function editScan"):src.index('supabase.rpc("edit_scan"')]):
            assert k in SIG, (ref, k)
        assert 'p_machine_id: machineId' in src, ref


def test_es_012_rollback_rerun_restores_old(db):
    """ในทรานแซกชัน: ไฟล์ 44 รันซ้ำได้ · ไฟล์ถอยรัน 2 รอบ → md5 ตัวฐานจริง (เพดานหายจริง) · ใส่ไฟล์ 44 กลับได้ · ไฟล์ถอยมีแค่ create or replace"""
    rb = _body(ROLLBACK)
    assert _read(ROLLBACK).count("\nbegin;") == 1 and _read(ROLLBACK).count("\ncommit;") == 1
    outside = re.sub(r"(?s)\$function\$.*?\$function\$", "", rb)
    assert not re.search(r"(?im)^\s*(alter|delete|drop|truncate|update|insert|grant|revoke)\b", outside)
    new = _new_md5()
    with _txn() as c:
        c.execute(_body(FILE44))
        a = _md5(c)
        c.execute(rb)
        c.execute(rb)
        b = _md5(c)
        c.rollback()
    with _txn() as c:
        c.execute(rb)
        w = W(c, 2, "lot")
        w.rec(qty=1)
        old_r = one(c, ES, {"tok": None, "u": w.u[0], "n": 99, "w": -1, "ml": None, "ops": None, "m": w.m[0]})
        c.rollback()
    assert a == new and b == OLD, (a, b)
    assert old_r["reason"] == "unauthorized"          # ตัวเดิม: token ว่าง (ตรวจว่าเรียกได้จริง)
    assert _md5(db) == after_sec2({"edit_scan": new})["edit_scan"]


def test_es_013_rollback_body_matches_production():
    """เนื้อโค้ดในไฟล์ถอย = ตัวฐานจริง (.sim/prod-dump ถ้ามี) · md5 = OLD"""
    rb = _read(ROLLBACK)
    m = re.search(r"(?s)CREATE OR REPLACE FUNCTION public\.edit_scan\(.*?AS \$function\$(.*?)\$function\$", rb)
    assert m and hashlib.md5(m.group(1).encode()).hexdigest() == OLD
    dump = os.path.join(ROOT, ".sim", "prod-dump", "schema.sql")
    if os.path.exists(dump):
        d = open(dump, encoding="utf-8").read().replace("\r\n", "\n")
        mm = re.search(r'CREATE OR REPLACE FUNCTION "public"\."edit_scan"\([^)]*\) RETURNS "jsonb"\s+LANGUAGE "plpgsql" SECURITY DEFINER\s+SET "search_path" TO \'public\'\s+AS \$\$(.*?)\$\$;', d, re.S)
        assert mm and mm.group(1) == m.group(1)


def test_es_014_no_leftovers(db):
    like = f"{PREFIX}ES-%"
    for t, col in (("projects", "code"), ("machines", "code"), ("operations", "name"), ("part_units", "qr_code"), ("employees", "code")):
        assert one(db, f"select count(*) from {t} where {col} like %s", (like,)) == 0, t

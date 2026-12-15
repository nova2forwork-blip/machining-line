"""TC-PL — แพ็กรอออฟฟิศปิดโปรเจกต์ / ยกเลิกรีลีส (open-questions #12 · migration-pack-lock-2026-12-15.sql · ชุด go-live-3 ไฟล์ 41)
       + ไฟล์ถอยของ #4 (open-questions #11 · rollback-packing-qty.sql) และของ #12 (rollback-pack-lock.sql)

ปัญหาเดิม: record_assembly_batch ตรวจ "ปิดโปรเจกต์" / "ยกเลิกใน Modify" ของบั้งแม่ก่อนได้ล็อก และล็อกบั้ง (advisory) ออฟฟิศไม่ได้ถือ
  → ออฟฟิศปิด / ยกเลิกค้างใน transaction ขณะแพ็ก = แพ็กผ่าน (ช่องเดียวกับ #10 · test_55)
แก้: หลังล็อกบั้ง + ลูก ล็อกแถว projects → releases ของบั้งแม่ด้วย FOR SHARE แล้วตรวจซ้ำ · แถวหายระหว่างรอ = parent_not_found
วิธีทดสอบ: connection หนึ่งถือ "ออฟฟิศ" ไว้ไม่ commit แล้วแพ็กจากอีกทาง (PostgREST แบบแท็บเล็ต · โค้ดเว็บจริงทั้งรุ่นปัจจุบันและ go-live-sec-1)
  → เห็นแพ็กรอ → ออฟฟิศ commit → ดูคำตอบ · anon มี statement_timeout 3 วิ → commit ทันทีที่เห็นรอ
ข้อมูลจำลองทั้งหมด (PYT-) ลบทิ้งหลังจบ
"""
import json
import os
import re
import subprocess
import threading
import time
import uuid

import psycopg
import pytest
from conftest import DSN, one, q
from test_30_multi_station import _par, _release, api  # noqa: F401 — fixture ใช้ร่วม
from test_32_station_more import _kind, asm  # noqa: F401
from test_50_packing_qty import _boxes, _kids, _old_web_module, _pack, _session, _tablets, _web
from test_55_scan_cancel_race import _cancel, _close, _psql, _sql_body

pytestmark = pytest.mark.db
P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MD5_FILE37 = "555daf7aa580b16d426c0022a2ff024d"        # record_assembly_batch ของไฟล์ 37 (#4 · go-live-3-check ก่อน #12)
MD5_RAC_FILE37 = "fc8e8ad3a165ab094a9f471252ae4300"    # remove_assembly_child ของไฟล์ 37
MD5_PROD_RAB = "2bf7926250bab13421d8ceee29d2280c"      # record_assembly_batch 7 พารามิเตอร์ ตามสำเนาฐานจริง (ก่อนชุด 3)
MD5_PROD_RAC = "b3ddc8993a20455f0f4fe8dbb009e436"      # remove_assembly_child ตามสำเนาฐานจริง
RAB8 = "public.record_assembly_batch(text,text,integer,jsonb,uuid,uuid,timestamp with time zone,boolean)"
RAB7 = "public.record_assembly_batch(text,text,integer,jsonb,uuid,uuid,timestamp with time zone)"
FNS = ("select proname, md5(replace(prosrc,chr(13),'')), pg_get_function_identity_arguments(oid), proacl::text from pg_proc "
       "where pronamespace='public'::regnamespace and proname in ('record_assembly_batch','remove_assembly_child') order by 1, 3")
HELPERS = ("_asm_lock_units", "_pkg_lot_packed", "_pkg_holders")


def _pack7(st, box, children):
    """แบบเว็บ go-live-sec-1 (7 อาร์กิวเมนต์ ไม่มี p_partial)"""
    return _pack(st, box, children)


def _n_links(db, box):
    return int(one(db, "select count(*) from assembly_links l join part_units p on p.id = l.parent_unit_id where p.qr_code=%s", (box,)))


def _n_batches(db, box):
    return int(one(db, "select count(*) from assembly_batches b join part_units p on p.id = b.parent_unit_id where p.qr_code=%s", (box,)))


def _rel_of(db, qr):
    return str(one(db, "select release_id from part_units where qr_code=%s", (qr,)))


WAIT_SQL = """select count(*) from pg_stat_activity
                where pid <> %s and cardinality(pg_blocking_pids(pid)) > 0
                  and query ~ '(record_assembly_batch|update projects|apply_release_modify|authz_delete_project)'"""


def _race(db, hold, calls, wait=15.0, finish="commit"):
    """hold(c) ใน transaction ที่ยังไม่ commit → calls พร้อมกันใน thread → รอจนทุกตัวติดรอหรือจบ → commit (หรือ rollback) hold
       → (ผลแต่ละตัว, error แต่ละตัว, จำนวนที่ติดรอ)"""
    res, err = [None] * len(calls), [None] * len(calls)
    with psycopg.connect(DSN) as c:
        hold(c)
        pid = c.info.backend_pid
        ths = []
        for i, fn in enumerate(calls):
            def run(i=i, fn=fn):
                try:
                    res[i] = fn()
                except Exception as e:  # noqa: BLE001
                    body = getattr(e, "read", None)
                    err[i] = f"{e} {body().decode('utf-8', 'replace')[:300]}" if body else e
            t = threading.Thread(target=run, daemon=True)
            t.start()
            ths.append(t)
        blocked, end = 0, time.time() + wait
        while time.time() < end:
            blocked = int(one(db, WAIT_SQL, (pid,)))
            if blocked + sum(not t.is_alive() for t in ths) >= len(calls):
                break
            time.sleep(0.05)
        c.commit() if finish == "commit" else c.rollback()
    for t in ths:
        t.join(120)
    return res, err, blocked


@pytest.fixture()
def pk(db, actors, project, asm):
    """บั้ง 2 ล็อต (ล็อตละ 2 ใบ · คนละรีลีส) + ลูก 6 ป้าย (ป้ายเก่า · คุมระดับล็อต)"""
    tag = uuid.uuid4().hex[:4].upper()
    b1 = _boxes(db, actors, project, f"PYT-PLB{tag}", 2)
    b2 = _boxes(db, actors, project, f"PYT-PLC{tag}", 2)
    k = _kids(db, actors, project, f"PYT-PLK{tag}", 6)
    return b1, b2, k


# ── 1. ออฟฟิศถือก่อน → แพ็กต้องรอแล้วได้ค่าใหม่ ─────────────────────

@N
def test_pl_001_close_in_flight_rejects_pack(db, actors, project, asm, api, pk):
    """ปิดโปรเจกต์ค้างใน transaction · แพ็ก 2 ตัว (เว็บปัจจุบันส่ง p_partial=false · เว็บ go-live-sec-1 ส่ง 7 ค่า)
       → ทั้งคู่ติดรอ → project_closed · ไม่มีบั้ง / link ใหม่"""
    (b1, _, k), s1, s2 = pk, asm[3], asm[0]
    res, err, blocked = _race(db, lambda c: _close(c, project),
                              [lambda: api("record_assembly_batch", _pack(s1, b1[0], [(k[0], 1)], partial=False)),
                               lambda: api("record_assembly_batch", _pack7(s2, b1[1], [(k[1], 1)]))])
    assert err == [None, None], err
    assert [r.get("reason") for r in res] == ["project_closed", "project_closed"], res
    assert blocked == 2
    assert _n_links(db, b1[0]) == _n_links(db, b1[1]) == _n_batches(db, b1[0]) == _n_batches(db, b1[1]) == 0


@N
def test_pl_002_cancel_in_flight_rejects_pack(db, actors, project, asm, api, pk):
    """ยกเลิกรีลีสของบั้งใน Modify (apply_release_modify ตัวจริง) ค้างใน transaction → แพ็กทั้ง 2 แบบติดรอ → release_cancelled"""
    (b1, _, k), s1, s2 = pk, asm[3], asm[0]
    rel = _rel_of(db, b1[0])
    res, err, blocked = _race(db, lambda c: _cancel(c, actors.tok["office"], project, rel),
                              [lambda: api("record_assembly_batch", _pack(s1, b1[0], [(k[0], 1)], partial=False)),
                               lambda: api("record_assembly_batch", _pack7(s2, b1[1], [(k[1], 1)]))])
    assert err == [None, None], err
    assert [r.get("reason") for r in res] == ["release_cancelled", "release_cancelled"], res
    assert blocked == 2
    assert int(one(db, "select count(*) from assembly_links l join part_units p on p.id=l.parent_unit_id where p.release_id=%s", (rel,))) == 0


@N
def test_pl_003_real_web_code_current_and_frozen(db, actors, project, asm, pk):
    """โค้ดเว็บจริง (src/supabase.js ปัจจุบัน + go-live-sec-1) แพ็กออนไลน์ระหว่างออฟฟิศค้าง
       ยกเลิกรีลีสบั้งล็อต 1: ทั้ง 2 รุ่นได้ release_cancelled · ปิดโปรเจกต์ (บั้งล็อต 2): project_closed · ไม่เข้าคิว ไม่มี link ใหม่"""
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสผ่านเว็บ")
    old = _old_web_module()
    (b1, b2, k), s1, s2 = pk, asm[3], asm[0]

    def tab(st, box, kid, mod):
        job = {"base": base, "devices": [{"session": _session(db, st)}],
               "steps": [{"dev": 0, "op": "batch", "args": {"parentQr": box, "children": [{"qr": kid, "qty": 1}], "parentQty": 0, "operationId": st["op"]}}]}
        if mod:
            job["mod"] = mod
        return [o["r"] for o in _tablets(job) if o["op"] == "batch"][0]

    rel = _rel_of(db, b1[0])
    res, err, blocked = _race(db, lambda c: _cancel(c, actors.tok["office"], project, rel),
                              [lambda: tab(s1, b1[0], k[0], None), lambda: tab(s2, b1[1], k[1], old)], wait=60)
    assert err == [None, None], err
    assert [r.get("reason") for r in res] == ["release_cancelled", "release_cancelled"], res
    assert not any(r.get("ok") or r.get("queued") for r in res), res
    assert blocked == 2

    res, err, blocked = _race(db, lambda c: _close(c, project), [lambda: tab(s1, b2[0], k[2], None), lambda: tab(s2, b2[1], k[3], old)], wait=60)
    assert err == [None, None], err
    assert [r.get("reason") for r in res] == ["project_closed", "project_closed"], res
    assert not any(r.get("ok") or r.get("queued") for r in res), res
    assert blocked == 2
    assert sum(_n_links(db, b) for b in (*b1, *b2)) == 0


# ── 2. แพ็กถือก่อน → ออฟฟิศรอ · ไม่มี deadlock ──────────────────────

@R
def test_pl_004_pack_first_then_close_waits(db, actors, project, asm, pk):
    """แพ็ก (SQL ใน transaction ยังไม่ commit) ถือแถวโปรเจกต์ FOR SHARE → ปิดโปรเจกต์ (แบบเว็บ) ต้องรอ → แพ็ก commit → ปิดได้ · ข้อมูลแพ็กครบ"""
    (b1, _, k), st = pk, asm[3]
    p = _pack(st, b1[0], [(k[0], 2)], partial=False)

    def hold(c):
        r = c.execute("select public.record_assembly_batch(%s,%s,%s,%s::jsonb,%s::uuid,%s::uuid,%s::timestamptz,false)",
                      (p["p_token"], p["p_parent_qr"], 0, json.dumps(p["p_children"]), p["p_operation_id"], p["p_client_id"], p["p_recorded_at"])).fetchone()[0]
        assert r["ok"], r

    def close():
        with psycopg.connect(DSN, autocommit=True) as c2:
            c2.execute("update projects set status='closed' where id=%s", (project,))
        return "closed"

    res, err, blocked = _race(db, hold, [close])
    assert err == [None] and res == ["closed"] and blocked == 1, (res, err, blocked)
    assert _n_links(db, b1[0]) == 1 and _n_batches(db, b1[0]) == 1
    assert one(db, "select status from projects where id=%s", (project,)) == "closed"


@R
def test_pl_005_delete_project_and_parallel_packers(db, actors, project, asm, api, pk):
    """ลบโปรเจกต์ค้าง → แพ็กรอ → ยกเลิกการลบ → แพ็กผ่าน · แพ็กพร้อมกัน 4 เครื่องคนละบั้ง (ลูกล็อตเดียวกัน) ผ่านทุกตัว ไม่ deadlock · โควตาล็อตยังกันเกิน
       ท้ายสุด: ลบโปรเจกต์ commit ระหว่างแพ็กรอ → parent_not_found (ไม่ใช่ error FK)"""
    (b1, b2, k), st = pk, asm[3]
    admin = actors.tok["admin"]

    def hold_delete(c):
        c.execute("select public.authz_delete_project(%s,%s)", (admin, project))
        assert c.execute("select count(*) from projects where id=%s", (project,)).fetchone()[0] == 0

    res, err, blocked = _race(db, hold_delete, [lambda: api("record_assembly_batch", _pack(st, b1[0], [(k[0], 1)], partial=False))], finish="rollback")
    assert err == [None] and blocked == 1 and res[0]["ok"], (res, err)

    boxes = [b1[1], b2[0], b2[1]]
    calls = [lambda s=asm[i], b=boxes[i], c=k[1 + i]: api("record_assembly_batch", _pack(s, b, [(c, 1)], partial=False)) for i in range(3)]
    calls.append(lambda: api("record_assembly_batch", _pack(asm[0], b1[0], [(k[4], 1)], partial=False)))
    out, errs = [None] * 4, [None] * 4

    def go(i):
        try:
            out[i] = calls[i]()
        except Exception as e:  # noqa: BLE001
            errs[i] = e
    ths = [threading.Thread(target=go, args=(i,)) for i in range(4)]
    [t.start() for t in ths]
    [t.join(60) for t in ths]
    assert errs == [None] * 4 and all(r["ok"] for r in out), (out, errs)
    assert sum(_n_links(db, b) for b in (*b1, *b2)) == 5
    over = api("record_assembly_batch", _pack(st, b2[0], [(k[5], 2)], partial=False))   # ล็อต 6 ชิ้น ใส่แล้ว 5 → ใส่อีก 2 = เกิน
    assert over["ok"] is False, over

    res, err, blocked = _race(db, hold_delete, [lambda: api("record_assembly_batch", _pack(st, b2[1], [(k[5], 1)], partial=False))])
    assert err == [None] and blocked == 1, (res, err)
    assert res[0]["ok"] is False and res[0]["reason"] == "parent_not_found", res


# ── 3. ตัวฟังก์ชัน / สิทธิ์ / ไฟล์ถอย ──────────────────────────────

def test_pl_006_signature_grants_and_frozen_web_call(db):
    """ตัวเดียว 8 พารามิเตอร์ · สิทธิ์เดิม (PUBLIC / anon / authenticated / service_role · ไฟล์ 41 ไม่แตะ) · เนื้อไม่ใช่ของไฟล์ 37
       · เว็บ go-live-sec-1 เรียก record_assembly_batch ด้วย 7 ค่าเป๊ะ (ไม่มี p_partial) · remove_assembly_child 3 ค่า"""
    rows = [r for r in q(db, FNS) if r[0] == "record_assembly_batch"]
    assert len(rows) == 1 and rows[0][2].endswith("p_partial boolean"), rows
    assert rows[0][1] != MD5_FILE37
    acl = rows[0][3]
    assert re.search(r"[{,]=X", acl) and all(f"{r}=X" in acl for r in ("anon", "authenticated", "service_role")), acl
    src = subprocess.run(["git", "show", "go-live-sec-1:src/supabase.js"], cwd=ROOT, capture_output=True, check=True).stdout.decode("utf-8")
    m = re.search(r'rpc\("record_assembly_batch", \{(.*?)\}\);', src, re.S)
    keys = sorted(re.findall(r"\b(p_\w+)\s*:", m.group(1)))
    assert keys == sorted(["p_token", "p_parent_qr", "p_parent_qty", "p_children", "p_operation_id", "p_client_id", "p_recorded_at"]), keys
    m = re.search(r'rpc\("remove_assembly_child", \{(.*?)\}\);', src, re.S)
    assert sorted(re.findall(r"\b(p_\w+)\s*:", m.group(1))) == ["p_child_unit_id", "p_parent_unit_id", "p_token"]


@N
def test_pl_007_rollback_pack_lock_and_order_guard(db):
    """rollback-pack-lock.sql (ในทรานแซกชันแล้วยกเลิก): record_assembly_batch กลับเป็นตัวของไฟล์ 37 · สิทธิ์เดิม · ตัวเดียว
       ถอย #4 (rollback-packing-qty) ไปแล้ว → ไฟล์นี้หยุดเอง (ในทรานแซกชัน + psql จริงแบบไม่ตั้ง ON_ERROR_STOP) ไม่สร้างตัว 8 พารามิเตอร์ซ้อน"""
    before = q(db, FNS)
    with psycopg.connect(DSN) as c:
        c.execute("set local lock_timeout = '10s'")
        c.execute(_sql_body("rollback-pack-lock.sql"))
        rows = c.execute(FNS).fetchall()
        rab = [r for r in rows if r[0] == "record_assembly_batch"]
        assert len(rab) == 1 and rab[0][1] == MD5_FILE37 and rab[0][3] == [r for r in before if r[0] == "record_assembly_batch"][0][3], rab
        c.rollback()
    with psycopg.connect(DSN) as c:
        c.execute("set local lock_timeout = '10s'")
        c.execute(_sql_body("rollback-packing-qty.sql"))
        with pytest.raises(psycopg.errors.RaiseException, match="rollback-pack-lock"):
            c.execute(_sql_body("rollback-pack-lock.sql"))
        c.rollback()
    assert q(db, FNS) == before

    full = open(os.path.join(ROOT, "rollback-pack-lock.sql"), encoding="utf-8").read().replace("\r\n", "\n")
    script = "set lock_timeout = '10s';\nbegin;\n" + _sql_body("rollback-packing-qty.sql") + "\n" + full
    try:
        r = _psql(script, stop=False)
        assert "rollback-pack-lock: ไม่พบ" in r.stderr and "current transaction is aborted" in r.stderr, r.stderr[-800:]
        assert q(db, FNS) == before
    finally:
        if q(db, FNS) != before:   # guard ไม่ทำงาน → ซ่อมฐานกลับเป็นชุด 3 (ไฟล์ 37 สร้าง list_pack_conflicts ตัวเก่า → ต้องตามด้วย 38 · 38 ทับ record_machine_work → ตามด้วย 40)
            for f in ("migration-packing-qty-2026-12-14.sql", "migration-scan-dup-2026-12-15.sql", "migration-scan-lock-2026-12-15.sql", "migration-pack-lock-2026-12-15.sql"):
                _psql(open(os.path.join(ROOT, f), encoding="utf-8").read(), stop=True)


def _check_rows(c, name):
    return c.execute(open(os.path.join(ROOT, name), encoding="utf-8").read()).fetchall()


@N
def test_pl_008_rollback_packing_qty_restores_prod(db, actors, project, asm, pk):
    """rollback-packing-qty.sql (#11 · ในทรานแซกชันแล้วยกเลิก · รัน 2 รอบ):
       record_assembly_batch = ตัว 7 พารามิเตอร์ตามฐานจริง (md5) ตัวเดียว · remove_assembly_child = ตัวฐานจริง
       สิทธิ์ = ฐานจริงหลัง go-live-sec (PUBLIC + anon / authenticated / service_role — go-live-sec ไม่ได้ revoke 2 ตัวนี้ · เท่ากับตอนนี้)
       ตัวช่วย 3 ตัวหาย · list_pack_conflicts ยังอยู่ · ข้อมูลไม่เปลี่ยน · go-live-sec-check ✓ · go-live-anon-check ผลเท่าเดิมทุกแถว
       แพ็กแบบเว็บ go-live-sec-1 (7 ค่า) ใช้ได้ · แล้ว rollback → ตัวชุด 3 กลับมา"""
    (b1, _, k), st = pk, asm[3]
    before = q(db, FNS)
    acl_before = {r[0]: r[3] for r in before}
    counts = "select (select count(*) from assembly_links), (select count(*) from assembly_batches), (select count(*) from sync_dead_letter)"
    with psycopg.connect(DSN) as c:
        c.execute("set local lock_timeout = '10s'")
        sec0, anon0, n0 = _check_rows(c, "go-live-sec-check.sql"), _check_rows(c, "go-live-anon-check.sql"), c.execute(counts).fetchone()
        sql = open(os.path.join(ROOT, "rollback-packing-qty.sql"), encoding="utf-8").read()
        assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1
        c.execute(_sql_body("rollback-packing-qty.sql"))
        c.execute(_sql_body("rollback-packing-qty.sql"))      # รันซ้ำได้
        rows = c.execute(FNS).fetchall()
        assert [(r[0], r[1]) for r in rows] == [("record_assembly_batch", MD5_PROD_RAB), ("remove_assembly_child", MD5_PROD_RAC)], rows
        assert rows[0][2].endswith("p_recorded_at timestamp with time zone"), rows
        for r in rows:
            assert r[3] == acl_before[r[0]], (r, acl_before)
            assert re.search(r"[{,]=X", r[3]) and all(f"{x}=X" in r[3] for x in ("anon", "authenticated", "service_role")), r
        assert c.execute(f"select to_regprocedure('{RAB8}')").fetchone()[0] is None
        for h in HELPERS:
            assert c.execute("select count(*) from pg_proc where proname=%s and pronamespace='public'::regnamespace", (h,)).fetchone()[0] == 0, h
        assert c.execute("select to_regprocedure('public.list_pack_conflicts(uuid,text)')").fetchone()[0] is not None
        assert c.execute(counts).fetchone() == n0
        sec1, anon1 = _check_rows(c, "go-live-sec-check.sql"), _check_rows(c, "go-live-anon-check.sql")
        assert [r[1] for r in sec1 if r[0] == 99][0].startswith("✓ ครบ") and sec1 == sec0, sec1
        assert anon1 == anon0
        p = _pack7(st, b1[0], [(k[0], 1)])
        r = c.execute("select public.record_assembly_batch(p_token=>%s,p_parent_qr=>%s,p_parent_qty=>%s,p_children=>%s::jsonb,"
                      "p_operation_id=>%s::uuid,p_client_id=>%s::uuid,p_recorded_at=>%s::timestamptz)",
                      (p["p_token"], p["p_parent_qr"], 0, json.dumps(p["p_children"]), p["p_operation_id"], p["p_client_id"], p["p_recorded_at"])).fetchone()[0]
        assert r["ok"], r
        c.rollback()
    assert q(db, FNS) == before
    assert _n_links(db, b1[0]) == 0

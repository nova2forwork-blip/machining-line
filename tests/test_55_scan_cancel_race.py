"""TC-SR — สแกนผ่านในเสี้ยววินาทีที่ออฟฟิศยกเลิกรีลีส / ปิดโปรเจกต์ (open-questions #10 · migration-scan-lock-2026-12-15.sql · ชุด go-live-3 ไฟล์ 40)

ปัญหาเดิม: record_machine_work ตรวจ "ปิดโปรเจกต์" / "ยกเลิกใน Modify" ก่อนได้ล็อก และ advisory lock ที่ใช้มีแต่สแกนที่ถือ
  → ออฟฟิศยกเลิก / ปิด ค้างใน transaction ขณะสแกน = สแกนผ่าน (อ่านซ้ำเฉยๆ หลัง advisory lock ไม่พอ — ยังเห็นค่าเดิม)
แก้: หลัง advisory lock ล็อกแถว projects → releases ด้วย FOR SHARE แล้วตรวจซ้ำ
วิธีทดสอบ: connection หนึ่งถือ "ออฟฟิศ" ไว้ไม่ commit (apply_release_modify ตัวจริง / UPDATE projects แบบที่เว็บทำ)
  แล้วสแกนจากอีกทาง (PostgREST แบบแท็บเล็ต · โค้ดเว็บจริงทั้งรุ่นปัจจุบันและ go-live-sec-1) → เห็นสแกนรอ → ออฟฟิศ commit → ดูคำตอบ
  anon มี statement_timeout 3 วิ → commit ทันทีที่เห็นสแกนรอ (ไม่ถือนาน)
ข้อมูลจำลองทั้งหมด (PYT-) ลบทิ้งหลังจบ
"""
import json
import os
import re
import subprocess
import threading
import time
import uuid
from datetime import datetime, timezone

import psycopg
import pytest
from conftest import DSN, one, q
from test_30_multi_station import _par, api, stations  # noqa: F401 — fixture ใช้ร่วม
from test_50_packing_qty import _old_web_module, _session, _tablets, _web
from test_53_scan_dup import RMW10, _lot, _mw, _rel, _w

pytestmark = pytest.mark.db
P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MD5_FILE38 = "2a4f35291cf3381efb70c0aa4587217c"   # record_machine_work ของไฟล์ 38 (go-live-3-check ก่อน #10)


def _n_rel(db, rel):
    return int(one(db, "select count(*) from machine_records where release_id=%s", (rel,)))


def _cancel(c, tok, project, rel):
    """ยกเลิก Part ในรีลีสนี้ด้วย apply_release_modify ตัวจริง (ใน transaction ของ c — ยังไม่ commit)"""
    ro = one_c(c, "select release_order from releases where id=%s", (rel,))
    r = one_c(c, "select public.apply_release_modify(%s::text,%s::uuid,%s::text,null::int,%s::text,%s::jsonb,null::date)",
              (str(tok), project, ro, "pytest #10 race", json.dumps([{"type": "cancel", "release_id": rel, "keep": "spare"}])))
    assert r.get("ok"), r
    return r


def _close(c, project):
    """ปิดโปรเจกต์แบบที่เว็บทำ (updateRow → UPDATE projects) — ยังไม่ commit"""
    c.execute("update projects set status='closed' where id=%s", (project,))


def one_c(c, sql, args=()):
    return c.execute(sql, args).fetchone()[0]


WAIT_SQL = """select count(*) from pg_stat_activity
                where pid <> %s and cardinality(pg_blocking_pids(pid)) > 0
                  and query ~ '(record_machine_work|apply_release_modify|authz_delete_project)'"""


def _waiting(db, hold_pid):
    """จำนวนคำสั่งที่ติดรอล็อก (รอ hold ตรงๆ หรือรอสแกนอีกตัวที่รอ hold อยู่ — สแกนรีลีส + ขั้นตอนเดียวกันต่อคิว advisory lock กัน)"""
    return int(one(db, WAIT_SQL, (hold_pid,)))


def _race(db, hold, calls, wait=15.0):
    """hold(c) ใน transaction ที่ยังไม่ commit → เรียก calls พร้อมกันใน thread → รอจนทุกตัว "ติดรอ hold" หรือ "จบแล้ว"
       → commit hold → คืน (ผลแต่ละตัว, error แต่ละตัว, จำนวนที่เคยติดรอ hold)"""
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
            blocked = _waiting(db, pid)
            if blocked + sum(not t.is_alive() for t in ths) >= len(calls):
                break
            time.sleep(0.05)
        c.commit()
    for t in ths:
        t.join(120)
    return res, err, blocked


@pytest.fixture()
def lot3(db, actors, project, stations, api):
    """รีลีส 3 ป้าย (ป้ายเก่าไม่ระบุชนิด) · ป้ายแรก In Process แล้ว (ยกเลิกแล้วป้ายนี้ไม่ถูกลบ) · ป้าย 2–3 ว่าง (ยกเลิก = ลบ QR)"""
    k = _lot(db, actors, project, f"PYT-SR{uuid.uuid4().hex[:4].upper()}", 3)
    assert api("record_machine_work", _w(stations[0], k[0], status="inprocess"))["ok"]
    return k, _rel(db, k[0])


# ── 1. ออฟฟิศถือก่อน → สแกนต้องรอแล้วได้ค่าใหม่ ─────────────────────

@N
def test_sr_001_cancel_in_flight_rejects_scan(db, actors, project, stations, api, lot3):
    """ยกเลิกใน Modify ค้างอยู่ (ยังไม่ commit) → สแกน 2 ทาง (10 พารามิเตอร์แบบเว็บปัจจุบัน · 9 พารามิเตอร์แบบ go-live-sec-1)
       ต้องรอ → ออฟฟิศ commit → ทั้งคู่ได้ release_cancelled + ข้อความ · ไม่มีแถวใหม่ · ยอดตอนยกเลิก = ที่ทำจริง (1)"""
    a, b = stations[0], stations[1]
    k, rel = lot3
    n0 = _n_rel(db, rel)
    p_new, p_old = _w(a, k[0], queued=False), _w(b, k[1])
    assert "p_queued" in p_new and "p_queued" not in p_old
    res, err, blocked = _race(db, lambda c: _cancel(c, actors.tok["office"], project, rel),
                              [lambda: api("record_machine_work", p_new), lambda: api("record_machine_work", p_old)])
    assert err == [None, None], err
    for r in res:
        assert r["ok"] is False and r["reason"] == "release_cancelled" and r["message"], res
    assert blocked == 2, blocked
    assert _n_rel(db, rel) == n0
    assert one(db, "select qty from releases where id=%s", (rel,)) == 1


@N
def test_sr_002_close_in_flight_rejects_scan(db, actors, project, stations, api, lot3):
    """ปิดโปรเจกต์ค้างอยู่ → สแกน 2 ทาง ต้องรอ (เดิมไม่รอ = ผ่าน) → commit → project_closed ทั้งคู่ · ไม่มีแถวใหม่"""
    a, b = stations[0], stations[1]
    k, rel = lot3
    n0 = _n_rel(db, rel)
    res, err, blocked = _race(db, lambda c: _close(c, project),
                              [lambda: api("record_machine_work", _w(a, k[0], queued=False)),
                               lambda: api("record_machine_work", _w(b, k[1]))])
    assert err == [None, None], err
    assert [r["reason"] for r in res] == ["project_closed", "project_closed"] and not any(r["ok"] for r in res), res
    assert blocked == 2, blocked
    assert _n_rel(db, rel) == n0


@N
def test_sr_003_real_web_code_current_and_frozen(db, actors, project, stations, lot3):
    """โค้ดเว็บจริง (src/supabase.js รุ่นปัจจุบัน + go-live-sec-1 ที่แช่แข็ง) บนแท็บเล็ตจำลอง — สแกนออนไลน์ระหว่างออฟฟิศค้าง
       ปิดโปรเจกต์: ทั้ง 2 รุ่นได้ project_closed · ยกเลิก (โปรเจกต์ใหม่): release_cancelled · ไม่มีแถวใหม่"""
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสผ่านเว็บ")
    old = _old_web_module()
    a, b = stations[0], stations[1]
    k, rel = lot3

    def tab(st, qr, mod):
        job = {"base": base, "devices": [{"session": _session(db, st)}], "steps": [{"dev": 0, "op": "work", "args": _mw(st, qr, rel)}]}
        if mod:
            job["mod"] = mod
        return [o["r"] for o in _tablets(job) if o["op"] == "work"][0]

    n0 = _n_rel(db, rel)
    res, err, blocked = _race(db, lambda c: _cancel(c, actors.tok["office"], project, rel),
                              [lambda: tab(a, k[0], None), lambda: tab(b, k[1], old)], wait=60)
    assert err == [None, None], err
    assert [r.get("reason") for r in res] == ["release_cancelled", "release_cancelled"], res
    assert not any(r.get("ok") or r.get("queued") for r in res), res        # ออนไลน์ ไม่เข้าคิว
    assert blocked == 2 and _n_rel(db, rel) == n0

    # ปิดโปรเจกต์ (รีลีสใหม่ในโปรเจกต์เดียวกัน ยังไม่ถูกยกเลิก)
    k2 = _lot(db, actors, project, f"PYT-SR{uuid.uuid4().hex[:4].upper()}", 2)
    rel2 = _rel(db, k2[0])

    def tab2(st, qr, mod):
        job = {"base": base, "devices": [{"session": _session(db, st)}], "steps": [{"dev": 0, "op": "work", "args": _mw(st, qr, rel2)}]}
        if mod:
            job["mod"] = mod
        return [o["r"] for o in _tablets(job) if o["op"] == "work"][0]

    res, err, blocked = _race(db, lambda c: _close(c, project), [lambda: tab2(a, k2[0], None), lambda: tab2(b, k2[1], old)], wait=60)
    assert err == [None, None], err
    assert [r.get("reason") for r in res] == ["project_closed", "project_closed"], res
    assert not any(r.get("ok") or r.get("queued") for r in res), res
    assert blocked == 2 and _n_rel(db, rel2) == 0


# ── 2. สแกนถือก่อน → ออฟฟิศรอ แล้วนับชิ้นนี้ ──────────────────────────

def _sql_scan(c, st, qr):
    return one_c(c, f"select public.{RMW10.split('(')[0]}(%s,%s,1,6000,30,'finished',%s,now(),%s,false)",
                 (st["token"], qr, str(uuid.uuid4()), st["op"]))


@R
def test_sr_004_scan_first_then_cancel_counts_it(db, actors, project, stations, lot3):
    """สแกนบันทึกค้างอยู่ (ยังไม่ commit) → ยกเลิกใน Modify ต้องรอ → สแกน commit → Modify นับชิ้นนี้ในยอดที่ทำจริง (qty = 2)"""
    a = stations[0]
    k, rel = lot3
    out = {}

    def hold(c):
        assert _sql_scan(c, a, k[1])["ok"]

    def office():
        with psycopg.connect(DSN, autocommit=True) as c2:
            out["r"] = _cancel(c2, actors.tok["office"], project, rel)
        return out["r"]

    res, err, blocked = _race(db, hold, [office])
    assert err == [None], err
    assert blocked == 1 and res[0]["ok"], res
    assert one(db, "select qty from releases where id=%s", (rel,)) == 2          # ในProcess ป้าย 1 + Finished ป้าย 2


@R
def test_sr_005_no_deadlock_with_delete_and_parallel_scans(db, actors, project, stations, api):
    """ลบโปรเจกต์ค้างอยู่ → สแกนรอ (ล็อกโปรเจกต์ก่อน = ลำดับเดียวกับการลบ) → ยกเลิกการลบ → สแกนผ่าน ไม่ deadlock
       · สแกนหลายเครื่องพร้อมกันบนรีลีสเดียวกัน (FOR SHARE ไม่บล็อกกันเอง) ผ่านครบ"""
    k = _lot(db, actors, project, f"PYT-SR{uuid.uuid4().hex[:4].upper()}", 12)
    rel = _rel(db, k[0])
    with psycopg.connect(DSN) as c:
        one_c(c, "select public.authz_delete_project(%s,%s)", (actors.tok["admin"], project))
        assert one_c(c, "select count(*) from projects where id=%s", (project,)) == 0     # ลบแล้ว (ใน transaction นี้)
        pid = c.info.backend_pid
        t_res = {}
        t = threading.Thread(target=lambda: t_res.setdefault("r", api("record_machine_work", _w(stations[0], k[0]))), daemon=True)
        t.start()
        end = time.time() + 2.5
        while time.time() < end and not _waiting(db, pid):
            time.sleep(0.05)
        waited = _waiting(db, pid)
        c.rollback()
    t.join(30)
    assert waited == 1, "สแกนต้องรอการลบโปรเจกต์"
    assert t_res["r"]["ok"], t_res
    sts = list(stations)
    res = _par(lambda i: api("record_machine_work", _w(sts[i % len(sts)], k[1 + i])), range(11))
    assert all(r["ok"] for r in res), res
    assert _n_rel(db, rel) == 12


# ── 3. รูปแบบ / สิทธิ์ / เว็บที่แช่แข็ง / ไฟล์ถอย ──────────────────────────

def test_sr_006_signature_grants_and_frozen_web_call(db):
    """ชื่อ / พารามิเตอร์ / สิทธิ์ ไม่เปลี่ยนจากไฟล์ 38 (ตัวเดียว · anon เรียกได้ · ไม่มี PUBLIC)
       · โค้ดเว็บ go-live-sec-1 เรียก record_machine_work ด้วย 9 พารามิเตอร์ชุดเดียวกับที่ test_sr_001 / 002 ยิง (ไม่มี p_queued)"""
    rows = q(db, "select pg_get_function_identity_arguments(oid), proacl::text, md5(replace(prosrc,chr(13),'')) from pg_proc "
                 "where pronamespace='public'::regnamespace and proname='record_machine_work'")
    assert len(rows) == 1 and rows[0][0].endswith("p_operation_id uuid, p_queued boolean"), rows
    assert "anon=X" in rows[0][1] and not re.search(r"[{,]=X", rows[0][1]), rows
    assert rows[0][2] != MD5_FILE38, "ยังเป็นตัวของไฟล์ 38 — ยังไม่ได้รันไฟล์ 40"
    src = subprocess.run(["git", "show", "go-live-sec-1:src/supabase.js"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    if src.returncode:
        pytest.skip("ไม่มี tag go-live-sec-1")
    m = re.search(r"export async function recordMachineWork\(.*?const payload = \{(.*?)\n  \};.*?rpc\(\"record_machine_work\", payload\)",
                  src.stdout, re.S)
    assert m, "หา payload ของ recordMachineWork ในเว็บ go-live-sec-1 ไม่เจอ"
    keys = sorted(set(re.findall(r"\b(p_\w+)\s*:", m.group(1))))
    assert keys == sorted(["p_token", "p_qr", "p_quantity", "p_material_length", "p_process_seconds", "p_status",
                           "p_client_id", "p_recorded_at", "p_operation_id"]), keys


def test_sr_007_rollback_file_restores_file38(db):
    """rollback-scan-lock.sql (ในทรานแซกชันแล้วยกเลิก): record_machine_work กลับเป็นตัวของไฟล์ 38 (md5) · สิทธิ์เดิม · ตัวเดียว
       แล้ว rollback → ตัวของไฟล์ 40 ยังอยู่"""
    sql = open(os.path.join(ROOT, "rollback-scan-lock.sql"), encoding="utf-8").read()
    assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1
    body = sql.replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")
    now = one(db, "select md5(replace(prosrc,chr(13),'')) from pg_proc where proname='record_machine_work'")
    with psycopg.connect(DSN) as c:
        c.execute("set local lock_timeout = '10s'")
        c.execute(body)
        rows = c.execute("select md5(replace(prosrc,chr(13),'')), proacl::text from pg_proc "
                         "where pronamespace='public'::regnamespace and proname='record_machine_work'").fetchall()
        assert len(rows) == 1 and rows[0][0] == MD5_FILE38, rows
        assert "anon=X" in rows[0][1] and not re.search(r"[{,]=X", rows[0][1]), rows
        c.rollback()
    assert one(db, "select md5(replace(prosrc,chr(13),'')) from pg_proc where proname='record_machine_work'") == now != MD5_FILE38


DBC = "supabase_db_machining-line"
RMW_FNS = ("select md5(replace(prosrc,chr(13),'')), pg_get_function_identity_arguments(oid) from pg_proc "
           "where pronamespace='public'::regnamespace and proname='record_machine_work' order by 2")


def _sql_body(name):
    """ไฟล์ถอยแบบไม่มี begin / commit / notify (ไว้รันในทรานแซกชันของเทส)"""
    sql = open(os.path.join(ROOT, name), encoding="utf-8").read().replace("\r\n", "\n")
    assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1, name
    return sql.replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")


def _psql(script, stop):
    import shutil
    docker = shutil.which("docker")
    assert docker, "ต้องมี docker (supabase start)"
    return subprocess.run([docker, "exec", "-i", DBC, "psql", "-X", "-q", "-U", "postgres", "-v", f"ON_ERROR_STOP={1 if stop else 0}"],
                          input=script, capture_output=True, text=True, encoding="utf-8", timeout=120)


@N
def test_sr_008_rollback_after_scan_dup_refuses(db):
    """ถอย #5 (rollback-scan-dup) ไปแล้ว → rollback-scan-lock ต้องหยุดเอง ไม่สร้างตัว 10 พารามิเตอร์ซ้อน (ฟังก์ชันชื่อซ้ำ = เว็บเลือกไม่ได้)
       1) ในทรานแซกชันของเทส: RAISE EXCEPTION พร้อมข้อความ
       2) psql จริงแบบ **ไม่ตั้ง ON_ERROR_STOP**: คำสั่งหลัง guard ล้มหมด · commit ท้ายไฟล์ = ROLLBACK · ฐานไม่เปลี่ยน (รวมของ rollback-scan-dup ที่รันก่อนในทรานแซกชันเดียวกัน)"""
    before = q(db, RMW_FNS)
    assert len(before) == 1 and before[0][1].endswith("p_queued boolean"), before
    with psycopg.connect(DSN) as c:
        c.execute("set local lock_timeout = '10s'")
        c.execute(_sql_body("rollback-scan-dup.sql"))
        mid = c.execute(RMW_FNS).fetchall()
        assert len(mid) == 1 and mid[0][1].endswith("p_operation_id uuid"), mid
        with pytest.raises(psycopg.errors.RaiseException, match="rollback-scan-lock"):
            c.execute(_sql_body("rollback-scan-lock.sql"))
        c.rollback()
    assert q(db, RMW_FNS) == before

    full = open(os.path.join(ROOT, "rollback-scan-lock.sql"), encoding="utf-8").read().replace("\r\n", "\n")
    script = "set lock_timeout = '10s';\nbegin;\n" + _sql_body("rollback-scan-dup.sql") + "\n" + full
    try:
        r = _psql(script, stop=False)
        assert "rollback-scan-lock: ไม่พบ" in r.stderr and "current transaction is aborted" in r.stderr, r.stderr[-800:]
        assert q(db, RMW_FNS) == before
    finally:
        if q(db, RMW_FNS) != before:   # guard ไม่ทำงาน → ซ่อมฐานกลับเป็นไฟล์ 38 + 40 ก่อนเทสอื่น
            for f in ("migration-scan-dup-2026-12-15.sql", "migration-scan-lock-2026-12-15.sql"):
                _psql(open(os.path.join(ROOT, f), encoding="utf-8").read(), stop=True)

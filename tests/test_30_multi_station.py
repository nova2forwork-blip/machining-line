"""TC-MS — หลายเครื่องพร้อมกัน (ออนไลน์ · ออฟไลน์แล้วส่งคิวพร้อมกัน · แจ้งหยุด · รายงาน)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-03: "ทดสอบการใช้งานหลายเครื่อง พร้อมกัน ทั้ง ออนไลน์ ออฟไลน์ รายงาน ทุกอย่าง"
- แท็บเล็ตใช้แค่หน้าเครื่อง (/station) · ยิงผ่านเว็บจริง https://localhost:5173 (npm run lan → proxy + gzip) เหมือนแท็บเล็ตในโรงงาน
  ไม่มีเว็บ 5173 = ยิงตรง Supabase ในเครื่อง (127.0.0.1:54321)
- ออฟไลน์ฝั่งเครื่อง = คิวในเครื่อง (src/supabase.js) · ต่อเน็ตแล้วส่งทีละรายการพร้อม p_client_id + p_recorded_at (เวลาทำจริง)
  เน็ตกระพริบ = ส่งซ้ำได้ → เซิร์ฟเวอร์ต้องกันซ้ำด้วย client_id และเก็บเวลาทำจริง
"""
import json
import os
import ssl
import statistics
import time
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from conftest import has_fn, one, q

pytestmark = pytest.mark.db
P, R = pytest.mark.positive, pytest.mark.regression
N_ST = int(os.environ.get("MS_STATIONS", "6"))   # จำนวนเครื่องพร้อมกัน (ทดสอบหนัก: MS_STATIONS=30)
ROOT = os.path.join(os.path.dirname(__file__), "..")
CHECKED = "select public.create_release_batch_checked(%s,%s,%s,now(),%s,%s,%s::jsonb,%s,%s::jsonb)"


def _anon():
    try:
        for line in open(os.path.join(ROOT, ".env.local"), encoding="utf-8"):
            if line.startswith("VITE_SUPABASE_ANON_KEY="):
                return line.split("=", 1)[1].strip()
    except OSError:
        pass
    return None


_CTX = ssl.create_default_context(); _CTX.check_hostname = False; _CTX.verify_mode = ssl.CERT_NONE
_OPEN = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=_CTX))


def _base(anon):
    for url in (os.environ.get("LAN_URL", "https://localhost:5173"), "http://127.0.0.1:54321"):
        try:
            _OPEN.open(urllib.request.Request(url + "/rest/v1/", headers={"apikey": anon}), timeout=4).read()
            return url
        except Exception:  # noqa: BLE001
            continue
    return None


@pytest.fixture(scope="module")
def api():
    anon = _anon()
    if not anon:
        pytest.skip("ไม่มี .env.local (VITE_SUPABASE_ANON_KEY) — ข้ามเทสต์ผ่านเว็บ")
    base = _base(anon)
    if not base:
        pytest.skip("ต่อเว็บ 5173 / Supabase ในเครื่องไม่ได้")
    times = []

    def rpc(fn, args):
        body = json.dumps(args).encode()
        req = urllib.request.Request(f"{base}/rest/v1/rpc/{fn}", data=body, method="POST",
                                     headers={"apikey": anon, "Content-Type": "application/json", "Accept-Encoding": "gzip"})
        t0 = time.perf_counter()
        with _OPEN.open(req, timeout=30) as r:
            raw = r.read()
            if r.headers.get("Content-Encoding") == "gzip":
                import gzip
                raw = gzip.decompress(raw)
        times.append(time.perf_counter() - t0)
        return json.loads(raw) if raw else None
    rpc.base, rpc.times = base, times
    return rpc


@pytest.fixture()
def stations(db, actors):
    """N_ST เครื่องงานตัดจำลอง + บัญชีหน้าเครื่องคนละเครื่อง (session ของตัวเอง) — ลบทั้งหมดเมื่อจบ"""
    if not has_fn(db, "report_machine_stop_at"):
        pytest.skip("ยังไม่ได้รัน migration ของแจ้งหยุดออฟไลน์ (report_machine_stop_at)")
    tag = uuid.uuid4().hex[:6].upper()
    op = one(db, "insert into operations(name, seq, is_assembly, op_type) values(%s, 991, false, 'machining') returning id", (f"PYT-{tag}-cut",))
    out, ms, es = [], [], []
    for i in range(N_ST):
        m = one(db, "insert into machines(code, name, active) values(%s, %s, true) returning id", (f"PYT-{tag}-M{i}", f"pytest machine {i}"))
        db.execute("insert into machine_operations(machine_id, operation_id) values(%s,%s)", (m, op))
        e = one(db, "insert into employees(code,name,role,active,password_hash,multi_session,machine_id,operation_id) values(%s,%s,'operator',true,extensions.crypt(%s,extensions.gen_salt('bf',6)),true,%s,%s) returning id",
                (f"PYT-{tag}-E{i}", f"pytest op {i}", uuid.uuid4().hex, m, op))
        tok = one(db, "insert into sessions(employee_id, role) values(%s,'operator') returning token", (e,))
        out.append({"token": str(tok), "machine": str(m), "code": f"PYT-{tag}-M{i}", "op": str(op)}); ms.append(m); es.append(e)
    yield out
    for sql, ids in (("delete from machine_active_jobs where machine_id = any(%s)", ms), ("delete from machine_records where machine_id = any(%s)", ms),
                     ("delete from machine_downtime where machine_id = any(%s)", ms), ("delete from station_status where machine_id = any(%s)", ms),
                     ("delete from sync_dead_letter where machine_id = any(%s)", ms),
                     ("delete from sessions where employee_id = any(%s)", es), ("delete from audit_log where actor_id = any(%s)", es), ("delete from employees where id = any(%s)", es),
                     ("delete from machine_operations where machine_id = any(%s)", ms), ("delete from machines where id = any(%s)", ms)):
        try:
            db.execute(sql, (ids,))
        except Exception:  # noqa: BLE001
            pass
    try:
        db.execute("delete from operations where id=%s", (op,))
    except Exception:  # noqa: BLE001
        pass


def _release(db, actors, project, code, qty):
    one(db, CHECKED, (actors.tok["office"], project, "P-930.1", actors.emp["office"], True,
                      json.dumps([{"code": code, "qty": qty, "unit_weight": 2.0, "length_mm": 1000}]), "P-930", None))
    return [r[0] for r in q(db, "select u.qr_code from part_units u join part_master m on m.id=u.part_master_id where m.project_id=%s and m.part_no=%s order by u.unit_no", (project, code))]


def _work(st, qr, client=None, at=None, status="finished", qty=1):
    return {"p_token": st["token"], "p_qr": qr, "p_quantity": qty, "p_material_length": 6000, "p_process_seconds": 30, "p_status": status,
            "p_client_id": client or str(uuid.uuid4()), "p_recorded_at": at or datetime.now(timezone.utc).isoformat(), "p_operation_id": st["op"]}


def _par(fn, jobs, workers=N_ST * 2):
    with ThreadPoolExecutor(max_workers=workers) as ex:
        return list(ex.map(fn, jobs))


@P
def test_ms_001_online_all_machines_at_once(db, actors, project, stations, api):
    """6 เครื่องบันทึกงานพร้อมกันคนละ 10 ชิ้น (ชิ้นของ Release เดียวกัน 60 QR) → บันทึกครบ 60 · ไม่หาย ไม่ซ้ำ
       · ยอดวันนี้ของแต่ละเครื่อง = 10 ชิ้น / 20 กก. · เวลาตอบต่อคำขอ (p95) ต่ำกว่า 3 วินาที"""
    qrs = _release(db, actors, project, "PYT-MS1", N_ST * 10)
    jobs = [(stations[i % N_ST], qr) for i, qr in enumerate(qrs)]
    api.times.clear()
    res = _par(lambda j: api("record_machine_work", _work(*j)), jobs)
    assert all(r and r.get("ok") for r in res), [r for r in res if not (r and r.get("ok"))][:3]
    assert one(db, "select count(*) from machine_records r join part_master m on m.id=r.part_master_id where m.project_id=%s", (project,)) == N_ST * 10
    assert one(db, "select count(distinct part_unit_id) from machine_records r join part_master m on m.id=r.part_master_id where m.project_id=%s", (project,)) == N_ST * 10
    days = _par(lambda st: api("machine_day", {"p_token": st["token"]}), stations)
    assert [(d["daily"]["quantity"], float(d["daily"]["weight"])) for d in days] == [(10, 20.0)] * N_ST
    p95 = sorted(api.times)[int(len(api.times) * 0.95) - 1]
    print(f"\n[{api.base}] {len(api.times)} requests, mean {statistics.mean(api.times)*1000:.0f} ms, p95 {p95*1000:.0f} ms")
    assert p95 < 3.0


@R
def test_ms_002_same_part_race_no_lost_count(db, actors, project, stations, api):
    """6 เครื่องสแกนเบอร์เดียวกัน (Release 6 ชิ้น) วินาทีเดียวกัน คนละป้าย → ยอดรวม 6 พอดี
       · ยอดสะสม (PROCESS) ในตารางหน้าเครื่องไม่ซ้ำกัน เรียง 1..6 (ไม่มีนับทับกัน)"""
    qrs = _release(db, actors, project, "PYT-MS2", N_ST)
    res = _par(lambda j: api("record_machine_work", _work(*j)), list(zip(stations, qrs)))
    bad = [r for r in res if not r.get("ok")]
    assert not bad, json.dumps(bad[:3], ensure_ascii=True)[:600]
    assert one(db, "select coalesce(sum(quantity),0) from machine_records r join part_master m on m.id=r.part_master_id where m.project_id=%s and m.part_no='PYT-MS2'", (project,)) == N_ST
    cums = sorted(int(r["process_cum"]) for d in _par(lambda st: api("machine_day", {"p_token": st["token"]}), stations) for r in d["records"] if r["part_no"] == "PYT-MS2")
    assert cums == list(range(1, N_ST + 1))


@R
def test_ms_003_offline_backlog_storm_with_retries(db, actors, project, stations, api):
    """เน็ตหลุด 3 ชั่วโมง ทุกเครื่องทำงานค้างคิวคนละ 15 ชิ้น → ต่อเน็ตแล้วส่งพร้อมกันทุกเครื่อง และเน็ตกระพริบส่งซ้ำทั้งชุด
       → บันทึก 90 รายการพอดี (client_id กันซ้ำ) · เวลาที่บันทึก = เวลาทำจริงตอนออฟไลน์ (ไม่ใช่เวลาที่ซิงค์)"""
    qrs = _release(db, actors, project, "PYT-MS3", N_ST * 15)
    base = datetime.now(timezone.utc) - timedelta(hours=3)
    step = timedelta(minutes=170) / len(qrs)                                   # กระจายในช่วงที่เน็ตหลุด (ไม่ล้ำเวลาปัจจุบัน — เวลาในอนาคตเซิร์ฟเวอร์ปัดเป็นตอนนี้)
    items = [_work(stations[i % N_ST], qr, at=(base + step * i).isoformat()) for i, qr in enumerate(qrs)]
    res = _par(lambda p: api("record_machine_work", p), items + items)          # ส่งซ้ำทั้งชุดพร้อมกัน
    bad = [r for r in res if not r.get("ok")]
    assert not bad, json.dumps(bad[:3], ensure_ascii=True)[:600]
    rows = q(db, "select r.client_id::text, r.recorded_at from machine_records r join part_master m on m.id=r.part_master_id where m.project_id=%s and m.part_no='PYT-MS3'", (project,))
    assert len(rows) == N_ST * 15
    sent = {p["p_client_id"]: datetime.fromisoformat(p["p_recorded_at"]) for p in items}
    off = sorted(((rec - sent[cid]).total_seconds(), sent[cid].isoformat()) for cid, rec in rows if abs((rec - sent[cid]).total_seconds()) >= 1)
    assert not off, f"{len(off)} rows moved: {off[:4]} ... {off[-2:]}"


@R
def test_ms_004_stops_and_slow_reasons_all_machines(db, actors, project, stations, api):
    """ทุกเครื่องแจ้งหยุด (ตอนออฟไลน์ — เวลาย้อนหลัง) + พร้อมทำงาน ส่งพร้อมกันและส่งซ้ำ → เครื่องละ 1 รายการ เวลาเริ่ม / จบตรงที่แจ้ง
       · เหตุผลรอบช้าผูกกับงานด้วย client_id · รายงานปัญหาเครื่องฝั่ง office เห็นครบทุกเครื่อง"""
    qrs = _release(db, actors, project, "PYT-MS4", N_ST)
    t0 = datetime.now(timezone.utc) - timedelta(minutes=50)
    stops = [{"p_token": s["token"], "p_machine_id": s["machine"], "p_reason": "ไฟดับ / ไฟตก", "p_note": None, "p_operation_id": s["op"],
              "p_at": t0.isoformat(), "p_client_id": str(uuid.uuid4())} for s in stations]
    readies = [{"p_token": s["token"], "p_machine_id": s["machine"], "p_at": (t0 + timedelta(minutes=12)).isoformat(), "p_client_id": str(uuid.uuid4())} for s in stations]
    _par(lambda p: api("report_machine_stop_at", p), stops + stops)
    _par(lambda p: api("machine_ready_at", p), readies + readies)
    dts = q(db, "select machine_id::text, started_at, ended_at from machine_downtime where machine_id = any(%s::uuid[])", ([s["machine"] for s in stations],))
    assert len(dts) == N_ST and len({d[0] for d in dts}) == N_ST
    assert all(abs((d[1] - t0).total_seconds()) < 1 and d[2] and abs((d[2] - d[1]).total_seconds() - 720) < 2 for d in dts)
    works = [_work(s, qr) for s, qr in zip(stations, qrs)]
    _par(lambda p: api("record_machine_work", p), works)
    slow = _par(lambda p: api("set_scan_slow_reason_by_client", {"p_token": p[0]["token"], "p_client_id": p[1]["p_client_id"], "p_reason": "ดอก/ใบมีดสึก", "p_note": None}), list(zip(stations, works)))
    assert all(r is None or r.get("ok", True) for r in slow)
    assert one(db, "select count(*) from machine_records where client_id = any(%s::uuid[]) and slow_reason='ดอก/ใบมีดสึก'", ([w["p_client_id"] for w in works],)) == N_ST
    since = (t0 - timedelta(minutes=1)).isoformat()
    rep = api("machine_report_summary", {"p_token": str(actors.tok["office"]), "p_since": since})
    mine = {s["code"] for s in stations}
    assert len([d for d in rep["downtime"] if d.get("machine") in mine]) == N_ST
    assert len([s for s in rep["slow"] if s.get("machine") in mine]) == N_ST


@R
def test_ms_005_many_pieces_per_scan_all_machines(db, actors, project, stations, api):
    """ใส่ทีละหลายชิ้น (ผู้ใช้ 2026-12-03: "ลอง ใส่ทีละหลายชิ้น หลายเครื่องรึยัง") — Release เดียว 1 เบอร์ ทุกเครื่องทำพร้อมกัน
       · ออนไลน์: เครื่อง i บันทึก 1 ครั้ง จำนวน i+2 ชิ้น (สแกนป้ายเดียว = หลายชิ้น)
       · กำลังทำ → เสร็จ: บันทึก "กำลังทำ" 3 ชิ้น แล้ว "เสร็จแล้ว" อีก 4 ชิ้น
       · ออฟไลน์: คิวคนละ 2 รายการ × 5 ชิ้น ส่งพร้อมกันและส่งซ้ำ
       → ยอดรวมตรงทุกชิ้น · น้ำหนัก = จำนวน × 2 กก. · ยอดสะสม (PROCESS) สุดท้าย = ผลรวมทั้งหมด · ยอดวันนี้แต่ละเครื่องตรง"""
    qrs = _release(db, actors, project, "PYT-MS5", N_ST * 4)
    # ★ 2026-12-15 (#5 · D3): ป้ายเดิมบันทึกซ้ำจน "เกินจำนวนสั่ง" = ไม่รับแล้ว — เทสนี้ใช้ป้ายซ้ำหลายชิ้น (ยอดรวม 105) จึงตั้งจำนวนสั่งให้พอ
    db.execute("update releases set qty = 1000 where part_master_id = (select id from part_master where project_id=%s and part_no='PYT-MS5')", (project,))
    online = [_work(s, qrs[i], qty=i + 2) for i, s in enumerate(stations)]
    partial = [(_work(s, qrs[N_ST + i], status="inprocess", qty=3), _work(s, qrs[N_ST + i], qty=4)) for i, s in enumerate(stations)]
    base = datetime.now(timezone.utc) - timedelta(hours=2)
    offline = [_work(s, qrs[2 * N_ST + (i * 2 + k) % (2 * N_ST)], qty=5, at=(base + timedelta(seconds=30 * (i * 2 + k))).isoformat()) for i, s in enumerate(stations) for k in range(2)]
    res = _par(lambda p: api("record_machine_work", p), online + [p for p, _ in partial] + offline + offline)
    res += _par(lambda p: api("record_machine_work", p), [f for _, f in partial])
    bad = [r for r in res if not r.get("ok")]
    assert not bad, json.dumps(bad[:3], ensure_ascii=True)[:600]
    exp = {s["machine"]: (i + 2) + 3 + 4 + 10 for i, s in enumerate(stations)}             # ต่อเครื่อง: ออนไลน์ + กำลังทำ + เสร็จ + ออฟไลน์ 2×5
    total = sum(exp.values())
    rows = q(db, "select r.machine_id::text, sum(r.quantity), sum(r.weight), count(*) from machine_records r join part_master m on m.id=r.part_master_id where m.project_id=%s and m.part_no='PYT-MS5' group by 1", (project,))
    got = {mid: (int(qs), float(w), int(n)) for mid, qs, w, n in rows}
    assert {k: v[0] for k, v in got.items()} == exp
    assert all(abs(v[1] - v[0] * 2.0) < 1e-6 for v in got.values())                         # น้ำหนัก = ชิ้น × 2 กก.
    assert all(v[2] == 5 for v in got.values())                                               # ต่อเครื่อง 5 รายการ (ออฟไลน์ส่งซ้ำไม่เพิ่ม)
    days = _par(lambda st: api("machine_day", {"p_token": st["token"]}), stations)
    cum_max = max(int(r["process_cum"]) for d in days for r in d["records"] if r["part_no"] == "PYT-MS5")
    assert cum_max == total
    today = {st["machine"]: d["daily"]["quantity"] for st, d in zip(stations, days)}
    bkk = timezone(timedelta(hours=7))                                                        # งานออฟไลน์ (2 ชม. ก่อน) นับเป็นยอดวันนี้ถ้ายังเป็นวันเดียวกันตามเวลาไทย
    same_day = base.astimezone(bkk).date() == datetime.now(bkk).date()
    assert today == {k: v - (0 if same_day else 10) for k, v in exp.items()}

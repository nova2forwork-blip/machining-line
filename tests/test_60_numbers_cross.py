"""#7 ข้อ 4 — ตัวเลขข้ามหน้า: สแกนชุดเดียวกัน → ออฟฟิศ / หน้าเครื่อง / จอ TV ต้องได้ตัวเลขที่ตรงกันตามความหมายของแต่ละหน้า

ที่มาของตัวเลข (อ่านจากโค้ด 2026-12-16):
  ออฟฟิศ   release_stats_bulk (หน้า Release / โปรเจกต์ · คำขอเดียว) = release_unit_stats + release_op_progress + release_finished_pieces
           (ทางสำรองเมื่อไม่มี bulk เรียก 3 ตัวนี้ตรงๆ — ต้องได้เท่ากัน)
  หน้าเครื่อง station_progress (ยอดของ รีลีส + ขั้นตอน) · ผลของ record_machine_work (process_cum / balance / daily)
  จอ TV    report_logs_today_since (แถวสแกนวันนี้ + ลายนิ้วมือ fp) → Dashboard.jsx รวมต่อเครื่อง / ขั้นตอน · tv_machine_status = สถานะเครื่อง (ไม่มียอด)

ความหมายที่ต่างกันโดยตั้งใจ (เทสล็อกไว้ — ถ้าจะเปลี่ยน ต้องแก้เทสพร้อมเหตุผล):
  - ยอด "ต่อขั้นตอน" ของออฟฟิศ (release_op_progress.done) = ชิ้นของป้ายที่ผ่านขั้นตอนนั้น = ยอดสูงสุดข้ามขั้นตอนของป้าย
    (เพื่อให้ขั้นตอนที่ติ๊กร่วม (co-tick จำนวน 0) ได้เครดิตเท่าชิ้นที่ทำจริง) · หน้าเครื่อง / TV = ชิ้นที่บันทึกในขั้นตอนนั้นจริง
    → ป้ายใบละชิ้นตรงกันทุกหน้า · ป้ายล็อต / ป้ายเก่าที่ทำแต่ละขั้นตอนไม่เท่ากัน ออฟฟิศต่อขั้นตอน ≥ หน้าเครื่อง
    หน้าออฟฟิศใช้ค่าต่อขั้นตอนแค่ "มีงาน (> 0)" กับ "สูงสุดของรีลีส" (relProgress) — ไม่ได้โชว์เป็นตัวเลขต่อขั้นตอน
  - สแกนทางออฟฟิศเก่า (scan_logs · record_scan_by_qr) ขึ้นจอ TV + เปลี่ยนสถานะป้าย แต่ไม่เข้ายอดต่อขั้นตอนของออฟฟิศ / หน้าเครื่อง
ทุกข้อทำในทรานแซกชันแล้ว rollback (ไม่มีอะไรค้าง)
"""
import uuid
from collections import defaultdict

import psycopg
import pytest

from conftest import DSN, PREFIX, one, q
from test_59a_revert_produced import P

pytestmark = pytest.mark.db
LIKE = f"{PREFIX}NC-%"
RMW = ("select public.record_machine_work(p_token => %s, p_qr => %s, p_quantity => %s, p_material_length => null, "
       "p_process_seconds => 60, p_status => %s, p_client_id => gen_random_uuid(), p_recorded_at => now(), p_operation_id => %s)")
ES = ("select public.edit_scan(%(tok)s::text, %(u)s::uuid, null::timestamptz, %(n)s::int, p_weight => null::numeric, "
      "p_material_length_mm => null::numeric, p_operation_ids => %(ops)s::uuid[], p_machine_id => %(m)s::uuid)")


def _txn():
    c = psycopg.connect(DSN)
    c.execute("set local lock_timeout = '10s'")
    return c


class N(P):
    """โปรเจกต์จำลอง (จาก test_59a) + เครื่องที่ 2 · พนักงานหน้าเครื่อง (เครื่อง × ขั้นตอน) · ทุกอย่างในทรานแซกชันของผู้เรียก"""

    def __init__(self, c):
        super().__init__(c, f"{PREFIX}NC-{uuid.uuid4().hex[:6].upper()}")
        self.ms = [self.m, one(c, "insert into machines(code, name, active) values(%s, 'pytest nc', true) returning id", (f"{self.code}-M2",))]
        self.toks = {}

    def tok(self, mi, oi):
        if (mi, oi) not in self.toks:
            e = one(self.c, """insert into employees(code, name, role, active, password_hash, machine_id, operation_id)
                               values(%s, 'pytest nc', 'operator', true, 'x', %s, %s) returning id""",
                    (f"{self.code}-E{mi}{oi}", self.ms[mi], self.op[oi]))
            self.toks[(mi, oi)] = str(one(self.c, "insert into sessions(employee_id, role) values(%s, 'operator') returning token", (e,)))
        return self.toks[(mi, oi)]

    def qr(self, rid, i=0):
        return one(self.c, "select qr_code from part_units where release_id = %s order by unit_no offset %s limit 1", (rid, i))

    def scan(self, rid, i, n, mi, oi, st="finished"):
        """สแกนจริงผ่าน record_machine_work (เครื่อง mi · ขั้นตอน oi) → ผลของหน้าเครื่อง"""
        r = one(self.c, RMW, (self.tok(mi, oi), self.qr(rid, i), n, st, self.op[oi]))
        assert r.get("ok"), r
        return r

    def opname(self, name):
        return {f"{self.code}-A": 0, f"{self.code}-B": 1}.get(name)


def _views(c, p, rids):
    """ตัวเลขของทุกหน้าจากฐานเดียวกัน (ในทรานแซกชันเดียวกัน)"""
    rids = [str(r) for r in rids]
    office = one(c, "select public.release_op_progress(%s::uuid[])", (rids,))
    bulk = one(c, "select public.release_stats_bulk(%s::uuid[])", ([p.pid],))
    fin = one(c, "select public.release_finished_pieces(%s::uuid[])", (rids,))
    units = {str(r[0]): [r[1], r[2], r[3]] for r in q(c, "select * from public.release_unit_stats(%s::uuid[])", (rids,))}
    tv = one(c, "select public.report_logs_today_since(null)")
    st = {(r, oi): int(one(c, "select (public.station_progress(%s, %s, null, null, null))->>'done'", (r, p.op[oi])))
          for r in rids for oi in (0, 1)}
    tvq, tvm, old = defaultdict(int), defaultdict(int), []
    for row in tv["rows"]:
        if row.get("release_id") in rids:
            if row["id"].startswith("s:"):            # สแกนทางออฟฟิศเก่า (scan_logs) — แยกไว้ ดู nc_005
                old.append(row)
                continue
            oi = p.opname((row.get("operation") or {}).get("name"))
            tvq[(row["release_id"], oi)] += row["quantity"]
            tvm[(row["machine"] or {}).get("code")] += row["quantity"]
    return dict(office=office, bulk=bulk, fin=fin, units=units, tv=tv, st=st, tvq=tvq, tvm=tvm, old=old)


def _mirror(c, rids):
    """คิดเองจากแถว machine_records ดิบ (ไม่ใช้ SQL ของแอป) — ไว้เทียบความหมายของแต่ละหน้า
       raw[(rid, op)] = ชิ้นที่บันทึกในขั้นตอนนั้นจริง (ทุกเครื่อง ทุกสถานะ)
       lab[(rid, label)] = ยอดสูงสุดข้ามขั้นตอนของป้าย (ขั้นตอนเดียวรวมข้ามเครื่อง) · labfin = เฉพาะเครื่องที่กด Finished กับป้ายนั้นแล้ว
       touched[(rid, op)] = ป้ายที่ผ่านขั้นตอนนี้ (รวม co-tick จำนวน 0)"""
    rows = q(c, """select release_id::text, part_unit_id::text, machine_id::text, operation_id::text, quantity, status
                     from machine_records where release_id = any(%s::uuid[])""", ([str(r) for r in rids],))
    raw, q_ulo, fin_um, touched = defaultdict(int), defaultdict(int), set(), defaultdict(set)
    for rid, u, m, o, n, s in rows:
        raw[(rid, o)] += n
        if u is None:
            continue
        touched[(rid, o)].add(u)
        if n > 0:
            q_ulo[(rid, u, o, m)] += n
            if s == "finished":
                fin_um.add((rid, u, m))
    per_uo, per_uo_fin = defaultdict(int), defaultdict(int)
    for (rid, u, o, m), n in q_ulo.items():
        per_uo[(rid, u, o)] += n
        if (rid, u, m) in fin_um:
            per_uo_fin[(rid, u, o)] += n
    lab, labfin = defaultdict(int), defaultdict(int)
    for (rid, u, o), n in per_uo.items():
        lab[(rid, u)] = max(lab[(rid, u)], n)
        labfin[(rid, u)] = max(labfin[(rid, u)], per_uo_fin[(rid, u, o)])
    return raw, lab, labfin, touched


def _check(c, p, rids):
    """กฎข้ามหน้าทั้งหมด · คืน views ไว้ให้เทสตรวจค่าที่คาดต่อ"""
    v = _views(c, p, rids)
    raw, lab, labfin, touched = _mirror(c, rids)
    # 1) ออฟฟิศ: bulk (คำขอเดียว) = ทางสำรอง 3 ตัว
    assert v["bulk"]["ops"] == {k: x for k, x in v["office"].items()}, "release_stats_bulk.ops ≠ release_op_progress"
    assert v["bulk"]["fin"] == v["fin"], "release_stats_bulk.fin ≠ release_finished_pieces"
    assert v["bulk"]["units"] == v["units"], "release_stats_bulk.units ≠ release_unit_stats"
    for rid in map(str, rids):
        ops = {p.opname(o["op"]): o for o in v["office"].get(rid, [])}
        for oi in (0, 1):
            oid = str(p.op[oi])
            # 2) หน้าเครื่อง = จอ TV = แถวดิบ (ชิ้นที่บันทึกในขั้นตอนนี้)
            assert v["st"][(rid, oi)] == v["tvq"].get((rid, oi), 0) == raw.get((rid, oid), 0), (rid, oi, v["st"][(rid, oi)], dict(v["tvq"]))
            # 3) ออฟฟิศต่อขั้นตอน = Σ ยอดสูงสุดของป้ายที่ผ่านขั้นตอนนี้ (ความหมายที่ตั้งใจ · ดูหัวไฟล์)
            us = touched.get((rid, oid), set())
            want = sum(lab[(rid, u)] for u in us)
            got = ops[oi]["done"] if oi in ops else 0
            assert got == want, (rid, oi, got, want)
            if oi in ops:
                assert ops[oi]["finished"] == sum(labfin[(rid, u)] for u in us), (rid, oi, ops[oi])
                assert ops[oi]["done"] >= v["st"][(rid, oi)] or not us
        # 4) ยอดของรีลีส: สูงสุดข้ามขั้นตอน (relProgress) = release_finished_pieces.done = Σ ป้าย
        labels = {u: n for (r, u), n in lab.items() if r == rid}
        tot = sum(labels.values())
        f = v["fin"].get(rid, {"done": 0, "finished": 0})
        assert f["done"] == tot, (rid, f, tot)
        assert f["finished"] == sum(n for (r, u), n in labfin.items() if r == rid)
        if ops:
            assert max(o["done"] for o in ops.values()) == tot or len(labels) > 1
    # 5) จอ TV: ลายนิ้วมือ = แถวที่ส่งมา (ทั้งวัน)
    fp, rows = v["tv"]["fp"], v["tv"]["rows"]
    assert fp["n"] == len(rows) and float(fp["q"]) == sum(r["quantity"] for r in rows), (fp, len(rows))
    return v


# ── ป้ายทุกชนิด × 2 เครื่อง × 2 ขั้นตอน ────────────────────────────────────────

@pytest.mark.positive
@pytest.mark.parametrize("scope", ["unit", "lot", None])
def test_nc_001_same_scans_every_page(scope):
    """สแกนจริงชุดเดียว (2 เครื่อง · 2 ขั้นตอน · ทำครบ / บางส่วน / START ค้าง) → ทุกหน้าตรงตามกฎ _check
       + ค่าที่คาดเขียนมือ (ไม่พึ่งตัวคิด): ป้ายใบละชิ้นตรงกันทุกหน้า · ล็อต / ป้ายเก่า ออฟฟิศต่อขั้นตอน = ยอดสูงสุดของป้าย"""
    with _txn() as c:
        p = N(c)
        r = p.rel("R", 4, scope)
        if scope == "unit":
            p.scan(r, 0, 1, 0, 0); p.scan(r, 1, 1, 1, 0); p.scan(r, 2, 1, 0, 0, "inprocess")     # A: 3 ป้าย (1 ยัง START)
            p.scan(r, 0, 1, 1, 1)                                                                    # B: ป้ายแรก
            want = {"st": (3, 1), "office": (3, 1), "fin": (3, 2)}
        else:
            p.scan(r, 0, 3, 0, 0)                     # A: เครื่อง 1 ทำ 3
            p.scan(r, 0, 1, 1, 1)                     # B: เครื่อง 2 ทำ 1
            p.scan(r, 0, 1, 1, 1, "inprocess")        # B: เครื่อง 2 START อีก 1
            want = {"st": (3, 2), "office": (3, 3), "fin": (3, 3)}
        v = _check(c, p, [r])
        assert (v["st"][(str(r), 0)], v["st"][(str(r), 1)]) == want["st"]
        ops = {p.opname(o["op"]): o["done"] for o in v["office"][str(r)]}
        assert (ops[0], ops[1]) == want["office"]
        assert (v["fin"][str(r)]["done"], v["fin"][str(r)]["finished"]) == want["fin"]
        assert v["units"][str(r)][0] == 4
        c.rollback()


@pytest.mark.positive
def test_nc_002_station_reply_matches_pages():
    """ผลที่หน้าเครื่องเห็นทันทีหลังสแกน (process_cum / balance / daily ของเครื่องนี้) = station_progress = จอ TV (ต่อเครื่อง)"""
    with _txn() as c:
        p = N(c)
        r, o = p.rel("R", 5, "lot"), p.rel("O", 3, "lot")
        p.scan(o, 0, 3, 1, 0)                     # เครื่องอื่นวันเดียวกัน — ต้องไม่ปนใน daily ของเครื่องนี้
        a = p.scan(r, 0, 2, 0, 0)
        b = p.scan(r, 0, 2, 0, 0)
        assert a["row"]["process_cum"] == 2 and b["row"]["process_cum"] == 4 and b["row"]["balance"] == 4 - 5
        v = _check(c, p, [r, o])
        assert v["st"][(str(r), 0)] == b["row"]["process_cum"] == 4
        mcode = one(c, "select code from machines where id = %s", (p.ms[0],))
        assert v["tvm"][mcode] == 4
        day = one(c, """select coalesce(sum(quantity), 0) from machine_records
                         where machine_id = %s and (recorded_at at time zone 'Asia/Bangkok')::date = (now() at time zone 'Asia/Bangkok')::date""", (p.ms[0],))
        assert b["daily"]["quantity"] == day == 4
        c.rollback()


@pytest.mark.regression
def test_nc_003_cotick_credit():
    """เครื่องเดียวทำ 2 ขั้นตอน (co-tick: ขั้นตอนหลักจำนวนจริง + ขั้นตอนร่วมจำนวน 0 แบบที่ Station.jsx ส่ง)
       → ออฟฟิศ: ขั้นตอนร่วมได้เครดิตเท่าชิ้นที่ทำ (B = 3) · หน้าเครื่อง / TV: B = 0 (ไม่มีชิ้นที่บันทึกในขั้นตอนนี้) · รีลีส = 3"""
    with _txn() as c:
        p = N(c)
        r = p.rel("R", 4, "lot")
        p.scan(r, 0, 3, 0, 0)
        p.scan(r, 0, 0, 0, 1)
        v = _check(c, p, [r])
        ops = {p.opname(o["op"]): o["done"] for o in v["office"][str(r)]}
        assert ops == {0: 3, 1: 3}
        assert (v["st"][(str(r), 0)], v["st"][(str(r), 1)]) == (3, 0) and v["tvq"].get((str(r), 1), 0) == 0
        assert v["fin"][str(r)]["done"] == 3
        c.rollback()


@pytest.mark.regression
def test_nc_004_office_edit_follows_every_page(actors):
    """ออฟฟิศแก้สแกน (edit_scan: ลดจำนวน แล้วย้ายขั้นตอน) → ทุกหน้าตามพร้อมกัน (ไม่มีหน้าใดค้างค่าเก่า)
       (p_machine_id ของ edit_scan = เลือกสแกนของเครื่องไหน ไม่ใช่ย้ายเครื่อง)"""
    with _txn() as c:
        p = N(c)
        r = p.rel("R", 4, "lot")
        p.scan(r, 0, 3, 0, 0)
        u = one(c, "select id from part_units where release_id = %s order by unit_no limit 1", (r,))
        tok = actors.tok["admin"]
        res = one(c, ES, dict(tok=tok, u=u, n=2, ops=[str(p.op[0])], m=str(p.ms[0])))
        assert res.get("ok"), res
        v = _check(c, p, [r])
        assert v["st"][(str(r), 0)] == 2 and v["fin"][str(r)]["done"] == 2
        res = one(c, ES, dict(tok=tok, u=u, n=2, ops=[str(p.op[1])], m=str(p.ms[0])))
        assert res.get("ok"), res
        v = _check(c, p, [r])
        assert (v["st"][(str(r), 0)], v["st"][(str(r), 1)]) == (0, 2)
        ops = {p.opname(o["op"]): o["done"] for o in v["office"][str(r)]}
        assert ops == {1: 2} and v["fin"][str(r)]["done"] == 2
        assert v["tvm"][one(c, "select code from machines where id = %s", (p.ms[0],))] == 2
        c.rollback()


@pytest.mark.regression
def test_nc_005_old_office_scan_path():
    """สแกนทางออฟฟิศเก่า (record_scan_by_qr → scan_logs): จอ TV เห็น 1 แถว (1 ชิ้น) · สถานะป้ายเปลี่ยน (ออฟฟิศนับจากสถานะป้าย)
       · ไม่เข้ายอดต่อขั้นตอนของออฟฟิศ / หน้าเครื่อง (อ่าน machine_records อย่างเดียว) — ความหมายเดิมของระบบเก่า"""
    with _txn() as c:
        p = N(c)
        r = p.rel("R", 2, "unit")
        res = one(c, "select public.record_scan_by_qr(%s::uuid, %s)", (p.tok(0, 0), p.qr(r, 0)))
        assert res.get("ok"), res
        v = _check(c, p, [r])
        assert v["st"][(str(r), 0)] == 0 and v["office"].get(str(r)) is None
        assert len(v["old"]) == 1 and v["old"][0]["quantity"] == 1 and not v["tvq"]
        st = one(c, "select status from part_units where qr_code = %s", (p.qr(r, 0),))
        assert v["units"][str(r)] == [2, int(st == "finished"), int(st == "in_progress")] and st in ("finished", "in_progress"), (st, v["units"])
        c.execute("update part_units set status = 'finished' where qr_code = %s", (p.qr(r, 1),))
        assert _views(c, p, [r])["units"][str(r)] == [2, 1 + int(st == "finished"), int(st == "in_progress")]
        c.rollback()


@pytest.mark.positive
def test_nc_006_many_releases_one_request():
    """หลายรีลีส / หลายชนิดป้ายในโปรเจกต์เดียว → bulk ครั้งเดียว = ทีละรีลีส · รีลีสที่ไม่มีสแกนไม่โผล่ใน ops / fin (หน้าแสดง 0)"""
    with _txn() as c:
        p = N(c)
        a, b, z = p.rel("A", 3, "unit"), p.rel("B", 6, "lot"), p.rel("Z", 2, "lot")
        p.scan(a, 0, 1, 0, 0); p.scan(a, 1, 1, 1, 1)
        p.scan(b, 0, 4, 1, 0); p.scan(b, 0, 2, 0, 1)
        v = _check(c, p, [a, b, z])
        assert str(z) not in v["office"] and str(z) not in v["fin"] and v["units"][str(z)][0] == 2
        for rid in (a, b):
            solo = one(c, "select public.release_op_progress(%s::uuid[])", ([str(rid)],))
            assert solo[str(rid)] == v["office"][str(rid)]
        c.rollback()


@pytest.mark.positive
def test_nc_007_tv_since_and_machine_status():
    """จอ TV ดึงเฉพาะของใหม่ (p_since) = แถวที่ลงฐานหลังเวลานั้น · fp ยังเป็นของทั้งวัน
       · tv_machine_status: เครื่องในเทสขึ้นครบ · ไม่มีสัญญาณ = off · มีงานค้าง (machine_active_jobs) = running + เบอร์ · หยุดเครื่อง = stopped + เหตุผล"""
    with _txn() as c:
        p = N(c)
        r = p.rel("R", 3, "lot")
        before = one(c, "select now() - interval '1 second'")
        p.scan(r, 0, 2, 0, 0)
        full = one(c, "select public.report_logs_today_since(null)")
        new = one(c, "select public.report_logs_today_since(%s)", (before,))
        none = one(c, "select public.report_logs_today_since(now())")
        assert new["full"] is False and new["fp"] == full["fp"]
        assert [x["id"] for x in none["rows"]] == []
        ids_new = {x["id"] for x in new["rows"]}
        mine = {x["id"] for x in full["rows"] if x.get("release_id") == str(r)}
        assert mine and mine <= ids_new
        codes = {one(c, "select code from machines where id = %s", (m,)): m for m in p.ms}

        def tvm():
            return {x["code"]: x for x in one(c, "select public.tv_machine_status()") if x["code"] in codes}
        t = tvm()
        assert set(t) == set(codes) and all(x["state"] == "off" and x["part_no"] is None for x in t.values())
        m1, m2 = list(codes)
        emp = one(c, "select id from employees where code = %s", (f"{p.code}-E00",))
        c.execute("insert into machine_active_jobs(employee_id, machine_id, release_id, part_master_id, started_at) values(%s, %s, %s, %s, now())",
                  (emp, codes[m1], r, p.pm[r]))
        c.execute("insert into machine_downtime(machine_id, reason) values(%s, 'pytest stop')", (codes[m2],))
        t = tvm()
        assert t[m1]["state"] == "running" and t[m1]["part_no"] == f"{p.code}-R"
        assert t[m2]["state"] == "stopped" and t[m2]["reason"] == "pytest stop" and t[m2]["part_no"] is None
        c.execute("insert into machine_downtime(machine_id, reason) values(%s, 'pytest stop 2')", (codes[m1],))
        t = tvm()
        assert t[m1]["state"] == "stopped" and t[m1]["reason"] == "pytest stop 2" and t[m1]["part_no"] is None   # หยุดเครื่องชนะงานค้าง
        c.rollback()


def test_nc_008_no_leftovers(db):
    """ท้ายไฟล์: ไม่มีโปรเจกต์ / เครื่อง / ขั้นตอน / พนักงาน PYT-NC ค้าง"""
    for t in ("projects", "machines", "employees"):
        assert one(db, f"select count(*) from {t} where code like %s", (LIKE,)) == 0, t
    assert one(db, "select count(*) from operations where name like %s", (LIKE,)) == 0

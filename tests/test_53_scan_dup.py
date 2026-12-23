"""TC-SD — กันสแกนจบงานซ้ำ 2 เครื่อง (open-questions #5 · migration-scan-dup-2026-12-15.sql · ชุด go-live-3)

กติกา (ผู้ใช้อนุมัติ 2026-12-15 · D1–D4 = ก + 4 จุดที่สั่งเพิ่ม):
  - ป้ายใบละชิ้น (label_scope 'unit'): ครั้งละ 1 ชิ้น · ป้าย + ขั้นตอน บันทึกได้ครั้งเดียว ทุกเครื่อง
  - ป้ายรวมล็อต ('lot'): ยอดสะสมของล็อตในขั้นตอน + ครั้งนี้ ≤ releases.qty ตั้งแต่ครั้งแรก
  - ป้ายเก่าไม่ระบุชนิด: เคยบันทึกป้ายนี้ขั้นตอนนี้แล้ว + ยอดจะเกินจำนวนสั่ง → ไม่รับ (ป้ายใหม่เกิน = สแปร์ ยังรับ)
  - ปิดงาน In Process → Finished: เครื่องเดิม · ก่อนหน้าเป็น In Process จริง · ยังไม่มี Finished → รับ แต่ไม่นับเบิ้ล
  - ขั้นตอนถัดไปไม่ถูกบล็อก · จำนวน 0 (ติ๊กร่วม) ไม่ตรวจ
  - ออนไลน์: ไม่บันทึก + บอกเครื่อง / เวลา · คิวออฟไลน์ (p_queued): ลง sync_dead_letter + reported (ส่งซ้ำ = คำตอบเดิม)
ยิงผ่านเว็บ / Supabase ในเครื่องเหมือนแท็บเล็ต (fixture api) · ข้อมูลจำลองทั้งหมด (PYT-) ลบทิ้งหลังจบ
"""
import json
import os
import re
import uuid

import pytest
from conftest import DSN, one, q
from test_30_multi_station import _par, _release, _work, api, stations  # noqa: F401 — fixture ใช้ร่วม

pytestmark = pytest.mark.db
P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RMW10 = "record_machine_work(text,text,integer,numeric,integer,text,uuid,timestamp with time zone,uuid,boolean)"


def _lot(db, actors, project, code, n, scope=None, qty=None):
    """Release n ป้าย · scope = label_scope ('unit' / 'lot' / None = ป้ายเก่า) · qty = จำนวนสั่ง (ค่าเริ่ม = n)"""
    qrs = _release(db, actors, project, code, n)
    pm = "(select id from part_master where project_id=%s and part_no=%s)"
    if scope:
        db.execute(f"update releases set label_scope=%s where part_master_id = {pm}", (scope, project, code))
    if qty is not None:
        db.execute(f"update releases set qty=%s where part_master_id = {pm}", (qty, project, code))
    return qrs


def _w(st, qr, qty=1, status="finished", op=None, queued=None, client=None):
    p = _work(st, qr, client=client, status=status, qty=qty)
    if op:
        p["p_operation_id"] = op
    if queued is not None:
        p["p_queued"] = queued
    return p


def _done(db, qr, op):
    return int(one(db, """select coalesce(sum(mr.quantity),0) from machine_records mr
                          where mr.release_id = (select release_id from part_units where qr_code=%s) and mr.operation_id=%s""", (qr, op)))


def _n_label(db, qr, op):
    return int(one(db, """select count(*) from machine_records mr join part_units u on u.id = mr.part_unit_id
                          where u.qr_code=%s and mr.operation_id=%s and mr.quantity > 0""", (qr, op)))


@pytest.fixture()
def op2(db, stations):
    """ขั้นตอนที่ 2 ที่ทุกเครื่องทำได้ (ไว้ทดสอบว่าขั้นตอนถัดไปไม่ถูกบล็อก)"""
    op = one(db, "insert into operations(name, seq, is_assembly, op_type) values(%s, 992, false, 'machining') returning id",
             (f"PYT-{uuid.uuid4().hex[:6].upper()}-bend",))
    for s in stations:
        db.execute("insert into machine_operations(machine_id, operation_id) values(%s,%s)", (s["machine"], op))
    yield str(op)
    for sql in ("delete from machine_records where operation_id=%s", "delete from machine_operations where operation_id=%s", "delete from operations where id=%s"):
        try:
            db.execute(sql, (op,))
        except Exception:  # noqa: BLE001
            pass


# ── 1. ป้ายใบละชิ้น ─────────────────────────────────────────────

@N
def test_sd_001_unit_second_machine_rejected(db, actors, project, stations, api):
    """ป้ายใบละชิ้น: เครื่อง A จบงาน → เครื่อง B ป้ายเดียวกัน ขั้นตอนเดียวกัน = already_recorded + บอกเครื่อง A / เวลา · มีแถวเดียว"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD1", 3, scope="unit")
    assert api("record_machine_work", _w(a, k[0]))["ok"]
    r = api("record_machine_work", _w(b, k[0]))
    assert r["ok"] is False and r["reason"] == "already_recorded", r
    assert r["holder"]["machine"] == a["code"] and r["holder"]["at"] and r["holder"]["qty"] == 1, r
    assert a["code"] in r["message"] and "ไม่บันทึกซ้ำ" in r["message"]
    assert _n_label(db, k[0], a["op"]) == 1 and _done(db, k[0], a["op"]) == 1
    assert not one(db, "select count(*) from sync_dead_letter where qr=%s", (k[0],))   # ออนไลน์ ไม่ลงรายการออฟฟิศ
    assert api("record_machine_work", _w(b, k[1]))["ok"]                                  # ป้ายอื่นของล็อตเดียวกัน ผ่าน


@P
def test_sd_002_next_step_not_blocked(db, actors, project, stations, op2, api):
    """ป้ายเดิมไปขั้นตอนถัดไปได้ (กันเฉพาะ ป้าย + ขั้นตอนเดียวกัน) · แล้วขั้นตอนนั้นก็กันซ้ำของมันเอง"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD2", 1, scope="unit")
    assert api("record_machine_work", _w(a, k[0]))["ok"]
    assert api("record_machine_work", _w(b, k[0], op=op2))["ok"]
    r = api("record_machine_work", _w(a, k[0], op=op2))
    assert r["ok"] is False and r["reason"] == "already_recorded" and r["holder"]["machine"] == b["code"], r


@N
def test_sd_003_unit_qty_over_one_rejected_first_scan(db, actors, project, stations, api):
    """ป้ายใบละชิ้น: สแกนครั้งแรกใส่ 2 ชิ้น = unit_qty · ไม่บันทึก"""
    k = _lot(db, actors, project, "PYT-SD3", 3, scope="unit")
    r = api("record_machine_work", _w(stations[0], k[0], qty=2))
    assert r["ok"] is False and r["reason"] == "unit_qty", r
    assert _done(db, k[0], stations[0]["op"]) == 0


@P
def test_sd_004_unit_close_inprocess_counts_once(db, actors, project, stations, api):
    """ป้ายใบละชิ้น: In Process → Finished เครื่องเดิม = ผ่าน (นับ 0 · ป้ายนับไปแล้วตอน In Process) · ยอดไม่เบิ้ล
       Finished ซ้ำอีกรอบ (เครื่องเดิม) / เครื่องอื่น = ไม่ผ่าน"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD4", 2, scope="unit")
    assert api("record_machine_work", _w(a, k[0], status="inprocess"))["ok"]
    r = api("record_machine_work", _w(a, k[0], status="finished"))
    assert r["ok"] and r["counted"] == 0 and r["entered"] == 1, r
    assert _done(db, k[0], a["op"]) == 1                                                    # ไม่นับเบิ้ล
    assert one(db, "select count(*) from machine_records mr join part_units u on u.id=mr.part_unit_id where u.qr_code=%s and mr.status='finished'", (k[0],)) == 1
    r = api("record_machine_work", _w(a, k[0], status="finished"))
    assert r["ok"] is False and r["reason"] == "already_recorded", r                       # Finished ซ้ำ 2 รอบ ไม่ได้
    r = api("record_machine_work", _w(b, k[0], status="finished"))
    assert r["ok"] is False and r["reason"] == "already_recorded", r
    assert _done(db, k[0], a["op"]) == 1


@N
def test_sd_005_unit_close_only_from_real_inprocess(db, actors, project, stations, api):
    """ข้อยกเว้นปิดงานใช้ได้เฉพาะ "ก่อนหน้าเป็น In Process จริง":
       Finished แล้ว Finished ซ้ำ (เครื่องเดิม) = ไม่ผ่าน · In Process ของเครื่อง B แล้ว A กด Finished = ไม่ผ่าน"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD5", 2, scope="unit")
    assert api("record_machine_work", _w(a, k[0], status="finished"))["ok"]
    r = api("record_machine_work", _w(a, k[0], status="finished"))
    assert r["ok"] is False and r["reason"] == "already_recorded", r
    assert api("record_machine_work", _w(b, k[1], status="inprocess"))["ok"]
    r = api("record_machine_work", _w(a, k[1], status="finished"))
    assert r["ok"] is False and r["reason"] == "already_recorded" and r["holder"]["machine"] == b["code"], r
    assert _done(db, k[0], a["op"]) == 2


# ── 2. ป้ายรวมล็อต / ป้ายเก่า ────────────────────────────────────

@N
def test_sd_006_lot_capped_from_first_scan(db, actors, project, stations, api):
    """ป้ายรวมล็อต qty 5: ครั้งแรก 6 ชิ้น = over_lot · 3 + 2 (คนละเครื่อง) ผ่าน · ครบแล้ว +1 = over_lot
       · เครื่องที่ค้าง In Process ปิดงาน = ผ่านแต่นับ 0 (ไม่เบิ้ล) · ปิดซ้ำ = over_lot"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD6", 1, scope="lot", qty=5)
    r = api("record_machine_work", _w(a, k[0], qty=6))
    assert r["ok"] is False and r["reason"] == "over_lot" and (r["done"], r["total"]) == (0, 5), r
    assert api("record_machine_work", _w(a, k[0], qty=3, status="inprocess"))["ok"]
    assert api("record_machine_work", _w(b, k[0], qty=2))["ok"]
    r = api("record_machine_work", _w(stations[2], k[0], qty=1))                     # เครื่องที่ไม่ได้ค้าง In Process
    assert r["ok"] is False and r["reason"] == "over_lot" and (r["done"], r["total"]) == (5, 5), r
    r = api("record_machine_work", _w(a, k[0], qty=1))                               # A ปิด In Process ของตัวเอง: ล็อตเต็มแล้ว = นับ 0
    assert r["ok"] and (r["counted"], r["entered"]) == (0, 1), r
    r = api("record_machine_work", _w(a, k[0], qty=1))                               # ปิดซ้ำ = ไม่มีข้อยกเว้นแล้ว
    assert r["ok"] is False and r["reason"] == "over_lot", r
    assert _done(db, k[0], a["op"]) == 5


@P
def test_sd_007_old_label_spare_rule_kept(db, actors, project, stations, api):
    """ป้ายเก่า (ไม่ระบุชนิด) สั่ง 3: ป้าย L 2 ชิ้น · L ซ้ำ 1 ชิ้น (ยังไม่เกิน) ผ่าน · L ซ้ำจนเกิน = already_recorded
       · ป้ายใหม่เกินจำนวน (สแปร์) ยังผ่าน (ตกลงไว้ 2026-12-10)"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD7", 3)
    assert api("record_machine_work", _w(a, k[0], qty=2))["ok"]
    assert api("record_machine_work", _w(b, k[0], qty=1))["ok"]
    r = api("record_machine_work", _w(b, k[0], qty=1))
    assert r["ok"] is False and r["reason"] == "already_recorded" and r["holder"]["machine"] == a["code"], r
    assert api("record_machine_work", _w(b, k[1], qty=1))["ok"]                         # ป้ายใหม่ = สแปร์
    assert _done(db, k[0], a["op"]) == 4


@P
def test_sd_008_old_label_close_inprocess_no_double(db, actors, project, stations, api):
    """ป้ายเก่า สั่ง 5: In Process 2 ชิ้น → Finished ป้ายเดิม (พนักงานใส่ 5 = ยอดทั้งหมด) → นับเพิ่มแค่ 3 · ยอด 5 ไม่เบิ้ล
       Finished ซ้ำ (เครื่องเดิม ป้ายเดิม) = already_recorded"""
    a = stations[0]
    k = _lot(db, actors, project, "PYT-SD8", 5)
    assert api("record_machine_work", _w(a, k[0], qty=2, status="inprocess"))["ok"]
    r = api("record_machine_work", _w(a, k[0], qty=5, status="finished"))
    assert r["ok"] and (r["counted"], r["entered"]) == (3, 5) and r["row"]["qty"] == 3, r
    assert _done(db, k[0], a["op"]) == 5
    r = api("record_machine_work", _w(a, k[0], qty=1, status="finished"))
    assert r["ok"] is False and r["reason"] == "already_recorded", r
    assert _done(db, k[0], a["op"]) == 5


@P
def test_sd_009_cotick_zero_and_resend_not_checked(db, actors, project, stations, api):
    """จำนวน 0 (ติ๊กร่วม) ไม่ตรวจ · ส่ง client_id เดิมของงานที่บันทึกแล้วซ้ำ = deduped (ไม่ถือว่าสแกนซ้ำ)"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD9", 1, scope="unit")
    cid = str(uuid.uuid4())
    assert api("record_machine_work", _w(a, k[0], client=cid))["ok"]
    r = api("record_machine_work", _w(a, k[0], client=cid))
    assert r["ok"] and r.get("deduped"), r
    assert api("record_machine_work", _w(b, k[0], qty=0))["ok"]
    assert _done(db, k[0], a["op"]) == 1


# ── 3. คิวออฟไลน์ → ระบบแจ้งชนชุดเดียวกับ #4 ──────────────────────

@N
def test_sd_010_queued_conflict_reported_once_and_replay(db, actors, project, stations, actors_office_token, api):
    """คิวออฟไลน์ (p_queued) ชน: ลง sync_dead_letter 1 แถว (type scan_conflict) + reported · ไม่บันทึกงาน
       ส่ง client_id เดิมซ้ำ (คำตอบรอบแรกหาย) = ยังได้ {ok:false, reported:true, conflicts:[…]} · ไม่ลงซ้ำ
       แม้ออฟฟิศล้างการสแกนเดิมไปแล้ว คำตอบก็ยังเดิม (เครื่องเอางานออกจากคิวได้แน่นอน)
       แถบออฟฟิศ (list_pack_conflicts p_type = scan_conflict) เห็น 1 รายการ · ค่าเริ่ม (แพ็ก) ไม่ปน"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD10", 2, scope="unit")
    assert api("record_machine_work", _w(a, k[0]))["ok"]
    cid = str(uuid.uuid4())
    for i in range(3):
        r = api("record_machine_work", _w(b, k[0], queued=True, client=cid))
        assert r["ok"] is False and r["reported"] is True and r["reason"] == "already_recorded", r
        c = r["conflicts"]
        assert len(c) == 1 and c[0]["qr"] == k[0] and c[0]["holders"][0]["machine"] == a["code"], r
        assert one(db, "select count(*) from sync_dead_letter where qr=%s", (k[0],)) == 1
        if i == 0:
            assert r.get("replayed") is None
            row = q(db, "select kind, reason, detail->>'type', machine_code, qid from sync_dead_letter where qr=%s", (k[0],))[0]
            assert row[:4] == ("machine_work", "already_recorded", "scan_conflict", b["code"]) and row[4] == cid + ":scan", row
            db.execute("delete from machine_records where part_unit_id = (select id from part_units where qr_code=%s)", (k[0],))   # ออฟฟิศล้างการสแกน
        else:
            assert r["replayed"] is True
    assert _done(db, k[0], a["op"]) == 0                                                    # งานที่ชนไม่ถูกบันทึก
    tok = actors_office_token
    rows = api("list_pack_conflicts", {"p_token": tok, "p_type": "scan_conflict"})
    mine = [x for x in rows if x["qr"] == k[0]]
    assert len(mine) == 1 and mine[0]["detail"]["holders"][0]["machine"] == a["code"] and mine[0]["detail"]["part_no"] == "PYT-SD10"
    assert not [x for x in api("list_pack_conflicts", {"p_token": tok}) if x["qr"] == k[0]]     # ค่าเริ่ม = ชนตอนแพ็กเท่านั้น
    r = api("record_machine_work", _w(b, k[1], queued=True))                                   # ป้ายที่ไม่ชน ผ่านปกติ
    assert r["ok"] and not r.get("reported"), r


@pytest.fixture()
def actors_office_token(actors):
    return str(actors.tok["office"])


# ── 4. พร้อมกัน 2 เครื่อง ───────────────────────────────────────

@R
def test_sd_011_two_machines_same_label_at_once(db, actors, project, stations, api):
    """2 เครื่องจบงานป้ายใบละชิ้นตัวเดียวกันพร้อมกัน 20 รอบ → ผ่าน 1 ไม่ผ่าน 1 ทุกรอบ · ไม่ค้าง (ไม่มี deadlock)
       + ป้ายเก่าที่สั่ง 1 ชิ้น (เคสที่เจอจริงใน #5) 10 รอบ → ผ่าน 1 ทุกรอบ"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD11", 20, scope="unit")
    for qr in k:
        res = _par(lambda p: api("record_machine_work", p), [_w(a, qr), _w(b, qr)], workers=2)
        assert sorted(bool(r.get("ok")) for r in res) == [False, True], json.dumps(res, ensure_ascii=True)[:400]
        assert next(r for r in res if not r.get("ok"))["reason"] == "already_recorded"
        assert _n_label(db, qr, a["op"]) == 1
    for i in range(10):
        one_qr = _lot(db, actors, project, f"PYT-SD11O{i}", 1)
        res = _par(lambda p: api("record_machine_work", p), [_w(a, one_qr[0]), _w(b, one_qr[0], queued=True)], workers=2)
        assert sum(bool(r.get("ok")) for r in res) == 1, json.dumps(res, ensure_ascii=True)[:400]
        assert _done(db, one_qr[0], a["op"]) == 1


@R
def test_sd_012_lot_cap_at_once(db, actors, project, stations, api):
    """ป้ายรวมล็อต qty 5 · 2 เครื่องใส่คนละ 3 ชิ้นพร้อมกัน 10 รอบ → ผ่าน 1 ทุกรอบ · ยอดไม่เกิน 5"""
    a, b = stations[0], stations[1]
    for i in range(10):
        k = _lot(db, actors, project, f"PYT-SD12L{i}", 1, scope="lot", qty=5)
        res = _par(lambda p: api("record_machine_work", p), [_w(a, k[0], qty=3), _w(b, k[0], qty=3)], workers=2)
        assert sorted(bool(r.get("ok")) for r in res) == [False, True], json.dumps(res, ensure_ascii=True)[:400]
        assert _done(db, k[0], a["op"]) == 3


# ── 5. ลายเซ็น / สิทธิ์ / เว็บเก่า / หน้าเครื่อง ─────────────────────

def test_sd_013_signatures_no_overload_and_grants(db):
    """ไม่มี overload ค้าง: record_machine_work / list_pack_conflicts / station_progress มีตัวเดียว
       สิทธิ์: anon เรียกได้ · PUBLIC (ทุก role) ไม่ได้รับเปล่าๆ"""
    rows = q(db, """select p.proname, pg_get_function_identity_arguments(p.oid), p.proacl::text from pg_proc p
                    where p.pronamespace='public'::regnamespace and p.proname in ('record_machine_work','list_pack_conflicts','station_progress')""")
    by = {}
    for n, args, acl in rows:
        by.setdefault(n, []).append((args, acl))
    assert {k: len(v) for k, v in by.items()} == {"record_machine_work": 1, "list_pack_conflicts": 1, "station_progress": 1}, by
    assert by["record_machine_work"][0][0].endswith("p_queued boolean")
    assert by["list_pack_conflicts"][0][0] == "p_token uuid, p_type text"
    for n in ("record_machine_work", "list_pack_conflicts"):
        acl = by[n][0][1]
        assert "anon=X" in acl and not re.search(r"[{,]=X", acl), (n, acl)
    assert one(db, f"select has_function_privilege('anon', 'public.{RMW10}', 'execute')")


@P
def test_sd_014_old_web_args_still_work(db, actors, project, stations, api):
    """เว็บ go-live-sec-1 เรียก record_machine_work 9 พารามิเตอร์ (ไม่มี p_queued) + list_pack_conflicts (p_token อย่างเดียว) ได้
       · คิวของเว็บเก่า (ไม่ส่ง p_queued) ชน = ตอบแบบออนไลน์ (ok:false + message ภาษาไทย ที่เว็บเก่าแสดงได้)"""
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD14", 1, scope="unit")
    p = _w(a, k[0])
    assert "p_queued" not in p and api("record_machine_work", p)["ok"]
    r = api("record_machine_work", _w(b, k[0]))
    assert r["ok"] is False and r["message"] and not r.get("reported"), r
    assert isinstance(api("list_pack_conflicts", {"p_token": str(actors.tok["office"])}), list)


@P
def test_sd_015_station_progress_holder_and_scope(db, actors, project, stations, api):
    """station_progress คืน unit_holder (เครื่อง / เวลา / จำนวน / สถานะ ของคนแรก) + label_scope → หน้าเครื่องเตือนตั้งแต่สแกนรอบ 1"""
    a = stations[0]
    k = _lot(db, actors, project, "PYT-SD15", 2, scope="unit")
    rel, uid = q(db, "select release_id, id from part_units where qr_code=%s", (k[0],))[0]
    args = {"p_release_id": str(rel), "p_operation_id": a["op"], "p_machine_id": a["machine"], "p_part_unit_id": str(uid)}
    r = api("station_progress", args)
    assert r["unit_holder"] is None and r["label_scope"] == "unit", r
    assert api("record_machine_work", _w(a, k[0], status="inprocess"))["ok"]
    r = api("station_progress", args)
    h = r["unit_holder"]
    assert h["machine"] == a["code"] and h["machine_id"] == a["machine"] and h["qty"] == 1 and h["status"] == "inprocess", r


def test_sd_016_rollback_file_restores_batch2(db):
    """rollback-scan-dup.sql (ในทรานแซกชันแล้วยกเลิก): go-live-2-check กลับ ✓ ครบ · ไม่มี overload · เว็บเรียก 9 พารามิเตอร์ได้
       แล้ว rollback ทรานแซกชัน → ฐานกลับเป็นแบบชุด 3 (ตัวใหม่ยังอยู่)"""
    import psycopg
    sql = open(os.path.join(ROOT, "rollback-scan-dup.sql"), encoding="utf-8").read()
    assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1
    body = sql.replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")
    # ไฟล์ 42 / 43 แทนเนื้อ backup_extra_import / session_takeover ของชุด 2 ด้วย (correction-log 11 / 12)
    # → ถอยไฟล์นี้อย่างเดียวได้ 174/176 เหลือ 2 แถวนั้น · ถอยครบทุกตัว (ลำดับใดก็ได้ ไม่แตะฟังก์ชันเดียวกัน) ต้องกลับ ✓ ครบ
    def _rb(name):
        t = open(os.path.join(ROOT, name), encoding="utf-8").read()
        assert t.count("\nbegin;") == 1 and t.count("\ncommit;") == 1, name
        return t.replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")
    others = [_rb("rollback-backup-closed.sql"), _rb("rollback-session-cut.sql")]
    chk2 = open(os.path.join(ROOT, "go-live-2-check.sql"), encoding="utf-8").read()
    with psycopg.connect(DSN) as c:   # autocommit ปิด = ทั้งหมดอยู่ในทรานแซกชันเดียว
        c.execute("set local lock_timeout = '10s'")
        if c.execute("select to_regproc('public.scan_clear')").fetchone()[0]:     # ชุด 4 ขึ้นแล้ว → ถอยก่อน (ลำดับถอยจริง)
            c.execute(_rb("go-live-4-rollback.sql"))
        c.execute(body)
        rows = c.execute(chk2).fetchall()
        assert rows[0][0].startswith("✗ ได้ 174/176"), rows[0][0]
        assert sorted(r[2] for r in rows[1:] if not r[0].startswith("✓")) == [
            "backup_extra_import(p_token text, p_data jsonb)", "session_takeover(p_token uuid)"], rows
        for rb in others:
            c.execute(rb)
        head = c.execute(chk2).fetchall()[0][0]
        assert head.startswith("✓ ครบ 176/176"), head
        n = c.execute("""select count(*) from pg_proc where pronamespace='public'::regnamespace
                         and proname in ('record_machine_work','list_pack_conflicts','station_progress')""").fetchone()[0]
        assert n == 3
        args = c.execute("select pg_get_function_identity_arguments('public.list_pack_conflicts'::regproc)").fetchone()[0]
        assert args == "p_token uuid"
        for fn in ("record_machine_work", "list_pack_conflicts"):            # สิทธิ์ตามฐานจริง: ไม่มี PUBLIC · anon เรียกได้
            acl = c.execute(f"select proacl::text from pg_proc where proname='{fn}' and pronamespace='public'::regnamespace").fetchone()[0]
            assert "anon=X" in acl and not re.search(r"[{,]=X", acl), (fn, acl)
        c.rollback()
    assert one(db, f"select to_regprocedure('public.{RMW10}') is not null")


# ── 6. คิวจริงของแอปบนแท็บเล็ตจำลอง (เบราว์เซอร์) ──────────────────────

def _mw(st, qr, rel, qty=1, status="finished"):
    return {"qr": qr, "quantity": qty, "materialLengthMm": None, "processSeconds": 0, "status": status,
            "releaseId": rel, "clientId": str(uuid.uuid4()), "operationId": st["op"], "weight": 2.0 * qty}


def _rel(db, qr):
    return str(one(db, "select release_id from part_units where qr_code=%s", (qr,)))


@R
def test_sd_017_two_tablets_offline_real_queue(db, actors, project, stations):
    """คิวจริงของแอป (src/supabase.js) บน 2 แท็บเล็ต: ออฟไลน์ทั้งคู่ จบงานป้ายใบละชิ้นตัวเดียวกัน แล้วต่อเน็ต
       → เครื่องแรกนับ · เครื่องที่ 2: คิวว่าง (ไม่ค้าง ไม่วน) · ไม่เข้า "ซิงค์ไม่สำเร็จ" · ขึ้นรายการชน (บอกเครื่องแรก)
         งานถัดไปในคิวซิงค์ได้ · ยอดในฐาน = 1 (ไม่เบิ้ล) · ออฟฟิศเห็น 1 รายการ (scan_conflict)"""
    from test_50_packing_qty import _session, _tablets, _web
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสคิวผ่านเว็บ")
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD17", 3, scope="unit")
    rel = _rel(db, k[0])
    out = _tablets({"base": base, "devices": [{"session": _session(db, a)}, {"session": _session(db, b)}], "steps": [
        {"dev": 0, "op": "offline"}, {"dev": 1, "op": "offline"},
        {"dev": 0, "op": "work", "args": _mw(a, k[0], rel)},
        {"dev": 1, "op": "work", "args": _mw(b, k[0], rel)},                   # ป้ายเดียวกัน = ชน
        {"dev": 1, "op": "work", "args": _mw(b, k[1], rel)},                   # งานถัดไป ต้องซิงค์ได้
        {"dev": 0, "op": "online"}, {"dev": 0, "op": "flush"},
        {"dev": 1, "op": "online"}, {"dev": 1, "op": "flush"},
        {"dev": 0, "op": "state"}, {"dev": 1, "op": "state"},
    ]})
    works = [o["r"] for o in out if o["op"] == "work"]
    assert all(r.get("queued") for r in works), works
    assert all(n > 0 for n in [o["r"] for o in out if o["op"] == "flush"])
    s0, s1 = [o["r"] for o in out if o["op"] == "state"]
    assert s0["queue"] == 0 and s0["rejected"] == [] and s0["conflicts"] == [], s0
    assert s1["queue"] == 0 and s1["rejected"] == [], s1
    assert s1["conflicts"] == [{"qr": k[0], "reason": "already_recorded", "box": None, "holder": None, "machine": a["code"], "kind": "scan"}], s1
    assert _n_label(db, k[0], a["op"]) == 1 and _done(db, k[0], a["op"]) == 2           # k0 (เครื่อง A) + k1 (เครื่อง B)
    rows = q(db, "select machine_id::text, detail->>'type' from sync_dead_letter where qr=%s and resolved_at is null", (k[0],))
    assert rows == [(b["machine"], "scan_conflict")], rows


@R
def test_sd_018_rollback_frozen_web_on_batch3_db(db, actors, project, stations):
    """ถอยกลับ: โค้ดเว็บที่แช่แข็ง (go-live-sec-1 · เรียก record_machine_work 9 อาร์กิวเมนต์ ไม่มี p_queued) บนฐานหลังชุด 3
       → บันทึกออนไลน์ได้ · ออนไลน์ชน = ok:false + ข้อความ (ไม่บันทึกซ้ำ) · คิวออฟไลน์ที่ชน = เข้า "ซิงค์ไม่สำเร็จ" แบบเดิมของเว็บนั้น (ไม่ค้างในคิว)
         งานไม่ชนในคิวซิงค์ได้"""
    from test_50_packing_qty import _old_web_module, _session, _tablets, _web
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสคิวผ่านเว็บ")
    mod = _old_web_module()
    a, b = stations[0], stations[1]
    k = _lot(db, actors, project, "PYT-SD18", 3, scope="unit")
    rel = _rel(db, k[0])
    out = _tablets({"base": base, "mod": mod, "devices": [{"session": _session(db, a)}, {"session": _session(db, b)}], "steps": [
        {"dev": 0, "op": "work", "args": _mw(a, k[0], rel)},
        {"dev": 1, "op": "work", "args": _mw(b, k[0], rel)},                   # ออนไลน์ ชน
        {"dev": 1, "op": "offline"},
        {"dev": 1, "op": "work", "args": _mw(b, k[0], rel)},                   # ออฟไลน์ ชน
        {"dev": 1, "op": "work", "args": _mw(b, k[1], rel)},
        {"dev": 1, "op": "online"}, {"dev": 1, "op": "flush"},
        {"dev": 1, "op": "state"},
    ]})
    w = [o["r"] for o in out if o["op"] == "work"]
    assert w[0]["ok"] and w[1]["ok"] is False and w[1]["reason"] == "already_recorded" and w[1]["message"], w
    assert w[2].get("queued") and w[3].get("queued"), w
    st = [o["r"] for o in out if o["op"] == "state"][0]
    assert st["queue"] == 0 and st["rejected"] == ["already_recorded"], st
    assert _n_label(db, k[0], a["op"]) == 1 and _done(db, k[0], a["op"]) == 2



@R
def test_sd_019_same_client_id_at_once_is_resend_not_dup(db, actors, project, stations, api):
    """คิวส่ง client_id เดิมซ้ำพร้อมกัน (ตัวแรกยังไม่ commit) — ป้ายใบละชิ้น 10 ป้าย + ป้ายเก่าที่บันทึกจนครบจำนวนพอดี 10 ป้าย
       → ok ทั้งคู่ทุกรอบ (ตัวหลัง = deduped) · ป้ายละ 1 แถว · ไม่ลงรายการชนให้ออฟฟิศ
       (เจอจาก verify: test_off2_001 — ตัวหลังเคยผ่านด่านกันซ้ำก่อนล็อก แล้วโดนกฎใหม่ว่า "สแกนซ้ำ")"""
    a = stations[0]
    for scope, code in (("unit", "PYT-SD19U"), (None, "PYT-SD19O")):
        k = _lot(db, actors, project, code, 10, scope=scope)
        for qr in k:
            p = _w(a, qr, queued=True)
            res = _par(lambda x: api("record_machine_work", x), [p, dict(p)], workers=2)
            assert all(r.get("ok") for r in res), json.dumps(res, ensure_ascii=True)[:400]
            assert _n_label(db, qr, a["op"]) == 1
        assert _done(db, k[0], a["op"]) == 10
        assert not one(db, "select count(*) from sync_dead_letter where qr = any(%s)", (k,))

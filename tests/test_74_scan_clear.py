"""ชุด 4 go-live-4.sql — ล้างสแกนเฉพาะขั้นตอน (docs/plan-rework-scrap.md ข้อ 9)

ล้างได้เฉพาะ admin / supervisor + ต้องมีเหตุผล · ทุกแถวที่หายเก็บทั้งแถวใน scan_archive (transaction เดียวกัน)
ปลายน้ำ: อยู่ในแม่ / ยังมีลูก / มีขั้นหลัง → ไม่ให้ล้าง · ทางลบเดิม (edit_scan · ล้างทั้งชิ้น) ใช้กติกาเดียวกัน
ข้อมูลทดสอบอยู่ในทรานแซกชันแล้ว rollback (เทสล็อกต้อง commit — โปรเจกต์ PYT- ลบเองตอนจบ)
"""
import json
import re
import subprocess
import threading
import time
import uuid

import psycopg
import pytest

from conftest import DSN, PREFIX, ROOT, one, q
from test_30_multi_station import stations  # noqa: F401  (fixture)

pytestmark = pytest.mark.db
SQL4 = ROOT / "go-live-4.sql"
CHECK4 = ROOT / "go-live-4-check.sql"
ROLLBACK4 = ROOT / "go-live-4-rollback.sql"
KINDS = ("machining", "machining", "assembly", "packing")      # ขั้นตอน A · B · ประกอบ · แพ็ก


class W:
    """1 โปรเจกต์: พาร์ท P (ป้าย scope ตามที่ส่ง) · ซับ S · บั้ง K · ขั้นตอน 4 ขั้น · เครื่อง 2 ตัว"""

    def __init__(self, c, qty=5, scope="lot", units=1):
        self.c = c
        self.code = f"{PREFIX}SC-{uuid.uuid4().hex[:6].upper()}"
        self.pid = one(c, "insert into projects(code, name) values(%s, 'pytest scan_clear') returning id", (self.code,))
        self.op = [one(c, "insert into operations(name, seq, is_assembly, op_type) values(%s, %s, false, %s) returning id",
                       (f"{self.code}-{i}", 900 - (i == 3) * 500 + i, k)) for i, k in enumerate(KINDS)]
        self.m = [one(c, "insert into machines(code, name, active) values(%s, 'pytest sc', true) returning id", (f"{self.code}-M{i}",)) for i in (1, 2)]
        self.pm, self.rel, self.u = self.part("P", None, qty, scope, units)
        _, _, (self.s,) = self.part("S", "subassembly", 1, "unit", 1)
        _, _, (self.k,) = self.part("K", "package", 1, "unit", 1)

    def part(self, name, kind, qty, scope, units):
        pm = one(self.c, "insert into part_master(project_id, part_no, part_name, kind, unit_weight) values(%s, %s, 'pytest', coalesce(%s, 'part'), 2.0) returning id",
                 (self.pid, f"{self.code}-{name}", kind))
        rel = one(self.c, "insert into releases(part_master_id, qty, label_scope) values(%s, %s, %s) returning id", (pm, qty, scope))
        u = [one(self.c, "insert into part_units(release_id, part_master_id, unit_no, qr_code) values(%s, %s, %s, %s) returning id",
                 (rel, pm, i + 1, f"{self.code}-{name}{i + 1}")) for i in range(units)]
        return pm, rel, u

    def rec(self, unit=None, op=0, qty=1, m=0, mins=0, status="finished"):
        """mins มาก = เก่ากว่า"""
        unit = unit or self.u[0]
        pm, rel = q(self.c, "select part_master_id, release_id from part_units where id = %s", (unit,))[0]
        self.c.execute("update part_units set status = 'finished' where id = %s and %s = 'finished'", (unit, status))
        return one(self.c, """insert into machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id, quantity, weight, status, recorded_at)
                              values(%s, %s, %s, %s, %s, %s, %s, %s, now() - make_interval(mins => %s)) returning id""",
                   (self.m[m], self.op[op], pm, rel, unit, qty, qty * 2.0, status, mins))

    def link(self, parent, child, n=1):
        self.c.execute("insert into assembly_links(parent_unit_id, child_unit_id, qty) values(%s, %s, %s)", (parent, child, n))

    def clear(self, tok, rid, unit=None, reason="wrong_step", note=None, later=False, cid=None):
        return one(self.c, "select public.scan_clear(%s::text, %s, %s, %s, %s, %s, %s)", (str(tok), unit or self.u[0], rid, reason, note, later, cid))

    def left(self, unit=None):
        return {r[0] for r in q(self.c, "select id from machine_records where part_unit_id = %s", (unit or self.u[0],))}

    def arch(self, unit=None):
        return q(self.c, "select row_id, source, qty_removed, reason_code, note, actor_id, row_data, why from scan_archive where part_unit_id = %s", (unit or self.u[0],))

    def status(self, unit=None):
        return one(self.c, "select status from part_units where id = %s", (unit or self.u[0],))


@pytest.fixture()
def c(db, actors):
    with psycopg.connect(DSN) as conn:
        conn.execute("set local lock_timeout = '10s'")
        yield conn
        conn.rollback()


def sup(c):
    e = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest sup', 'supervisor', true, 'x') returning id",
            (f"{PREFIX}SC-S{uuid.uuid4().hex[:6].upper()}",))
    return one(c, "insert into sessions(employee_id, role) values(%s, 'supervisor') returning token", (e,))


# ── สิทธิ์ / เหตุผล ──

@pytest.mark.negative
def test_sc_001_roles(c, actors):
    w = W(c)
    rid = w.rec()
    for tok, why in ((actors.tok["office"], "forbidden"), (actors.tok["operator"], "forbidden"), (uuid.uuid4(), "unauthorized")):
        assert w.clear(tok, rid)["reason"] == why
        assert one(c, "select public.scan_clear_preview(%s::text, null, %s)", (str(tok), w.u[0]))["reason"] == why
    assert w.left() == {rid} and not w.arch()
    assert w.clear(sup(c), rid)["ok"] is True
    rid = w.rec()
    assert w.clear(actors.tok["admin"], rid)["ok"] is True


@pytest.mark.negative
@pytest.mark.parametrize("reason,note", [(None, None), ("", None), ("xyz", "ก"), ("other", None), ("other", "  "), ("legacy_web", None), ("admin_tool", None)])
def test_sc_002_reason_required(c, actors, reason, note):
    w = W(c)
    rid = w.rec()
    assert w.clear(actors.tok["admin"], rid, reason=reason, note=note) == {"ok": False, "reason": "reason_required"}
    assert w.left() == {rid}


# ── ล้าง + ประวัติ ──

@pytest.mark.positive
def test_sc_003_clear_archives_whole_row(c, actors):
    """แถวหาย · ทั้งแถวอยู่ใน scan_archive · สถานะกลับเป็น released · ยอดรีลีสต่อขั้น (release_station_fin) ลดตาม · audit_log 1 แถว"""
    w = W(c)
    rid = w.rec(qty=3)
    row = one(c, "select to_jsonb(m) from machine_records m where id = %s", (rid,))
    fin = "select coalesce(sum(done), 0)::int from release_station_fin where release_id = %s"
    assert one(c, fin, (w.rel,)) == 3
    r = w.clear(actors.tok["admin"], rid, reason="other", note=" ลองพิมพ์ ")
    assert r["ok"] and r["removed"] == 1 and r["qty"] == 3
    assert w.left() == set() and w.status() == "released"
    (a,) = w.arch()
    assert a[:6] == (rid, "machine_records", 3, "other", "ลองพิมพ์", actors.emp["admin"]) and a[6] == row and a[7] == "clear"
    assert one(c, fin, (w.rel,)) == 0
    assert one(c, "select count(*) from audit_log where action = 'clear_scan_step' and detail->>'action_id' = %s", (r["action_id"],)) == 1


@pytest.mark.boundary
def test_sc_004_co_ticked_and_other_rows(c, actors):
    """ขั้นที่ติ๊กร่วมในรอบเดียวกัน (จำนวน 0) ไปด้วย · รอบอื่น / เครื่องอื่นในเวลาเดียวกันอยู่ครบ"""
    w = W(c, qty=9)
    main, co = w.rec(op=0, qty=2), w.rec(op=1, qty=0)
    other_round, other_m = w.rec(op=0, qty=1, mins=30), w.rec(op=0, qty=1, m=1)
    r = w.clear(actors.tok["admin"], main)
    assert r["ok"] and r["removed"] == 2, r
    assert w.left() == {other_round, other_m} and w.status() == "finished"
    assert {a[0] for a in w.arch()} == {main, co}


@pytest.mark.boundary
def test_sc_005_unit_label_inprocess_then_finished(c, actors):
    """ป้ายใบละชิ้น: เริ่ม (In Process นับ 1) → ปิดงาน (Finished นับ 0) = ขั้นตอนเดียว ล้างแล้วไปทั้งคู่ ไม่เหลือแถวกำพร้า"""
    w = W(c, qty=1, scope="unit")
    start, end = w.rec(qty=1, mins=60, status="inprocess"), w.rec(qty=0)
    r = w.clear(actors.tok["admin"], start)
    assert r["ok"] and w.left() == set() and w.status() == "released", r
    assert {a[0] for a in w.arch()} == {start, end}


@pytest.mark.positive
def test_sc_025_tv_and_office_totals_drop(c, actors):
    """จอ TV วันนี้ · ยอดหน้าเครื่อง · ยอดรีลีสหน้าออฟฟิศ ลดตรงกันหลังล้าง 2 จาก 5"""
    w = W(c, qty=9)
    keep, wrong = w.rec(qty=3, mins=1), w.rec(qty=2)

    def seen():
        tv = one(c, "select public.report_logs_today_since(null)")["rows"]
        office = one(c, "select public.release_finished_pieces(%s::uuid[])", ([str(w.rel)],))
        return (sum(r["quantity"] for r in tv if r.get("release_id") == str(w.rel)),
                int(one(c, "select (public.station_progress(%s, %s, null, null, null))->>'done'", (w.rel, w.op[0]))), office[str(w.rel)]["done"])
    c.execute("update machine_records set recorded_at = greatest(recorded_at, date_trunc('day', now() at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok') where id = %s", (keep,))
    assert seen() == (5, 5, 5)
    assert w.clear(actors.tok["admin"], wrong)["ok"] is True
    assert seen() == (3, 3, 3)


# ── ปลายน้ำ ──

@pytest.mark.negative
def test_sc_006_inside_parent_refused_outermost_first(c, actors):
    """ชิ้นอยู่ในซับ และซับอยู่ในบั้ง → ปฏิเสธ + รายชื่อชั้นนอกสุด (บั้ง) ก่อน · เอาออกจากซับแล้วล้างได้"""
    w = W(c, qty=1, scope="unit")
    rid = w.rec()
    w.link(w.s, w.u[0]); w.link(w.k, w.s)
    r = w.clear(actors.tok["admin"], rid, later=True)
    assert (r["ok"], r["reason"]) == (False, "in_parent")
    assert [p["part_no"] for p in r["parents"]] == [f"{w.code}-K", f"{w.code}-S"]
    assert w.left() == {rid} and not w.arch()
    c.execute("delete from assembly_links where child_unit_id = %s", (w.u[0],))
    assert w.clear(actors.tok["admin"], rid)["ok"] is True


@pytest.mark.boundary
def test_sc_007_multi_piece_keeps_what_parent_uses(c, actors):
    """ป้ายหลายชิ้น ทำ 2 รอบ (3 + 2) · ใส่ซับไป 3: ล้างรอบ 2 ชิ้นได้ (เหลือ 3) · ล้างรอบ 3 ชิ้นไม่ได้ (เหลือ 2)"""
    w = W(c, qty=5)
    a, b = w.rec(qty=3, mins=60), w.rec(qty=2)
    w.link(w.s, w.u[0], 3)
    assert w.clear(actors.tok["admin"], a)["reason"] == "in_parent"
    assert w.clear(actors.tok["admin"], b)["ok"] is True
    assert w.left() == {a}


@pytest.mark.negative
def test_sc_008_parent_with_children(c, actors):
    """ล้างขั้นประกอบของซับที่ยังมีลูก → ปฏิเสธ · ขั้นตัดเฉือนของซับเอง (ไม่ใช่ประกอบ) ล้างได้ · เอาลูกออกแล้วล้างประกอบได้"""
    w = W(c)
    asm = w.rec(unit=w.s, op=2)
    w.link(w.s, w.u[0])
    r = w.clear(actors.tok["admin"], asm, unit=w.s)
    assert (r["reason"], r["children"]) == ("has_children", 1)
    c.execute("delete from assembly_links where parent_unit_id = %s", (w.s,))
    assert w.clear(actors.tok["admin"], asm, unit=w.s)["ok"] is True


@pytest.mark.negative
def test_sc_009_later_steps_all_or_nothing(c, actors):
    """มีขั้น B และแพ็กต่อจาก A → ล้าง A อย่างเดียวไม่ได้ (บอกขั้นหลัง) · ล้างตั้งแต่ A ไปทั้งหมด · แพ็กมาทีหลังแม้ seq น้อยกว่า"""
    w = W(c, qty=1, scope="unit")
    a, b, p = w.rec(op=0, mins=90), w.rec(op=1, mins=60), w.rec(op=3)
    r = w.clear(actors.tok["admin"], a)
    assert r["reason"] == "has_later" and r["can_include"] is True
    assert [x["operation_id"] for x in r["later"]] == [str(w.op[1]), str(w.op[3])]
    assert w.clear(actors.tok["admin"], b)["reason"] == "has_later"
    assert w.left() == {a, b, p}
    r = w.clear(actors.tok["admin"], b, later=True)
    assert r["ok"] and w.left() == {a}
    assert {x[0] for x in w.arch()} == {b, p}


@pytest.mark.boundary
def test_sc_010_last_step_and_old_out_of_order_data(c, actors):
    """ขั้นสุดท้ายล้างได้ตรงๆ · ข้อมูลเก่าที่ขั้นหลังมากกว่าขั้นก่อนอยู่แล้ว: ล้างบางส่วนได้ · ล้างจนไม่เหลือขั้นก่อน = เตือนการล้าง"""
    w = W(c, qty=9)
    a, a2, b = w.rec(op=0, qty=1, mins=90), w.rec(op=0, qty=1, mins=60), w.rec(op=1, qty=4)
    assert w.clear(actors.tok["admin"], a)["ok"] is True
    assert w.clear(actors.tok["admin"], a2)["reason"] == "has_later"
    assert w.clear(actors.tok["admin"], b)["ok"] is True and w.clear(actors.tok["admin"], a2)["ok"] is True


@pytest.mark.negative
def test_sc_011_closed_and_cancelled(c, actors):
    w = W(c)
    rid = w.rec()
    c.execute("update projects set status = 'closed' where id = %s", (w.pid,))
    assert w.clear(actors.tok["admin"], rid)["reason"] == "project_closed"
    c.execute("update projects set status = 'active' where id = %s", (w.pid,))
    c.execute("update releases set mod_cancelled_at = now(), mod_version = 'M-1' where id = %s", (w.rel,))
    assert w.clear(actors.tok["admin"], rid) == {"ok": False, "reason": "release_cancelled", "version": "M-1"}
    assert w.left() == {rid}


@pytest.mark.boundary
def test_sc_012_same_client_id_twice(c, actors):
    w = W(c, qty=9)
    a, b = w.rec(mins=60), w.rec()
    cid = uuid.uuid4()
    assert w.clear(actors.tok["admin"], a, cid=cid)["removed"] == 1
    assert w.clear(actors.tok["admin"], b, cid=cid) ["already"] is True
    assert w.left() == {b}


@pytest.mark.boundary
def test_sc_013_old_scan_logs(c, actors):
    """สแกนทางเก่า (scan_logs): ล้างแถวเดี่ยวได้ · ล้างขั้นเดียวกันของหน้าเครื่องจนหมด → scan_logs ขั้นนั้นไปด้วย · steps_done ลดตาม"""
    w = W(c)
    lone = one(c, "insert into scan_logs(part_unit_id, operation_id) values(%s, %s) returning id", (w.u[0], w.op[1]))
    pair = one(c, "insert into scan_logs(part_unit_id, operation_id) values(%s, %s) returning id", (w.u[0], w.op[0]))
    c.execute("update part_units set steps_done = 2 where id = %s", (w.u[0],))
    rid = w.rec(op=0)
    r = w.clear(actors.tok["admin"], rid)
    assert r["ok"] and r["removed"] == 2, r
    assert {x[0] for x in w.arch()} == {rid, pair}
    assert one(c, "select steps_done from part_units where id = %s", (w.u[0],)) == 1
    assert w.clear(actors.tok["admin"], lone)["ok"] is True
    assert one(c, "select count(*) from scan_logs where part_unit_id = %s", (w.u[0],)) == 0 and w.status() == "released"


@pytest.mark.positive
def test_sc_014_preview(c, actors):
    """หา QR → ทุกขั้นพร้อมผลตรวจ + ประวัติ · ผลตรวจในพรีวิว = ผลจริงตอนกดล้าง"""
    w = W(c, qty=1, scope="unit")
    a, b = w.rec(op=0, mins=60), w.rec(op=1)
    pv = lambda: one(c, "select public.scan_clear_preview(%s::text, %s)", (str(actors.tok["admin"]), f" {w.code}-P1 "))  # noqa: E731
    r = pv()
    assert r["ok"] and [x["id"] for x in r["rows"]] == [str(a), str(b)] and r["history"] == []
    assert [x["check"].get("reason") for x in r["rows"]] == ["has_later", None]
    assert w.clear(actors.tok["admin"], b, note="n")["ok"] is True
    r = pv()
    assert [x["check"].get("reason") for x in r["rows"]] == [None]
    assert [(h["qty"], h["reason"], h["note"], h["machine"]) for h in r["history"]] == [(1, "wrong_step", "n", f"{w.code}-M1")]
    assert one(c, "select public.scan_clear_preview(%s::text, 'ไม่มี')", (str(actors.tok["admin"]),))["reason"] == "not_found"


# ── ทางลบเดิม ──

EDIT = "select public.edit_scan(%s::text, %s, null, %s, p_operation_ids => %s::uuid[], p_machine_id => %s)"


@pytest.mark.negative
def test_sc_015_edit_scan_same_rules(c, actors):
    """edit_scan 0 = ล้าง: office ห้าม · ปลายน้ำกัน · ผ่านแล้วเก็บประวัติ · ลดจำนวน / ย้ายขั้นต่ำกว่าที่แม่ใช้ ไม่ได้ · เพิ่ม / เท่าเดิมได้"""
    w = W(c, qty=9)
    rid = w.rec(qty=3)
    adm, off = str(actors.tok["admin"]), str(actors.tok["office"])
    ed = lambda t, n, ops=None: one(c, EDIT, (t, w.u[0], n, ops, w.m[0]))  # noqa: E731
    assert ed(off, 0)["reason"] == "forbidden"
    w.link(w.s, w.u[0], 2)
    assert ed(adm, 0)["reason"] == "in_parent"
    assert ed(off, 1)["reason"] == "in_parent" and ed(off, 3, [w.op[1]])["reason"] == "in_parent"
    assert not w.arch()
    assert ed(off, 3)["ok"] and ed(off, 4)["ok"] and not w.arch()
    assert ed(off, 2)["ok"] is True
    (a,) = w.arch()
    assert (a[0], a[2], a[3], a[7], a[6]["quantity"]) == (rid, 2, "edit_scan", "edit", 4)
    c.execute("delete from assembly_links where child_unit_id = %s", (w.u[0],))
    assert ed(adm, 0) ["removed"] == 1
    assert [x[3] for x in w.arch() if x[7] == "clear"] == ["legacy_web"]


@pytest.mark.negative
def test_sc_026_edit_drops_co_ticked_step(c, actors):
    """แก้รายการขั้น A + B (ติ๊กร่วม) เหลือ A = ยอด B หาย → กันถ้าอยู่ในแม่ · ผ่านแล้วเก็บแถว B · สลับลำดับ B + A = ไม่มีอะไรหาย"""
    w = W(c, qty=1, scope="unit")
    main, co = w.rec(op=0), w.rec(op=1, qty=0)
    ed = lambda ops: one(c, EDIT, (str(actors.tok["office"]), w.u[0], 1, ops, w.m[0]))  # noqa: E731
    w.link(w.s, w.u[0])
    assert ed([w.op[0]])["reason"] == "in_parent" and w.left() == {main, co}
    assert ed([w.op[1], w.op[0]])["ok"] is True and not w.arch()
    c.execute("delete from assembly_links where child_unit_id = %s", (w.u[0],))
    assert ed([w.op[1]])["ok"] is True
    (a,) = w.arch()
    assert (a[1], a[2], a[7], a[6]["operation_id"]) == ("machine_records", 0, "edit", str(w.op[0]))
    assert q(c, "select operation_id, quantity from machine_records where part_unit_id = %s", (w.u[0],)) == [(w.op[1], 1)]


@pytest.mark.positive
def test_sc_027_edit_moves_and_reduces(c, actors):
    """ย้ายไปขั้นที่อยู่หลังกว่าได้ (ขั้นปลายทางไม่ใช่ปลายน้ำของตัวเอง) · ลดจำนวนสแกนติ๊กร่วมได้ (ขั้นที่ติ๊กร่วมลดตาม)"""
    w = W(c, qty=9)
    ed = lambda n, ops=None: one(c, EDIT, (str(actors.tok["office"]), w.u[0], n, ops, w.m[0]))  # noqa: E731
    w.rec(op=0, qty=5)
    assert ed(5, [w.op[1]])["ok"] is True
    c.execute("delete from machine_records where part_unit_id = %s", (w.u[0],))
    w.rec(op=0, qty=5); w.rec(op=1, qty=0)
    assert ed(4)["ok"] is True and ed(3, [w.op[0], w.op[1]])["ok"] is True
    assert [a[2] for a in w.arch()] == [5, 1, 1]
    w.rec(op=3, qty=3, m=1)
    assert ed(2)["reason"] == "has_later"


@pytest.mark.negative
def test_sc_028_glazing_round_with_glass_inside(c, actors):
    """รอบติดกระจกที่ลูกของรอบนั้นยังอยู่ข้างใน → ล้างไม่ได้ · เอาออกแล้วล้างได้"""
    w = W(c)
    c.execute("update operations set op_type = 'glazing' where id = %s", (w.op[2],))
    rid = w.rec(unit=w.s, op=2)
    b = one(c, "insert into assembly_batches(client_id, parent_unit_id, kind, parent_qty) values(gen_random_uuid(), %s, 'add', 1) returning id", (w.s,))
    c.execute("insert into assembly_batch_items(batch_id, child_unit_id, child_part_no, qty) values(%s, %s, 'X', 1)", (b, w.u[0]))
    c.execute("update machine_records set client_id = %s where id = %s", (b, rid))
    w.link(w.s, w.u[0])
    assert w.clear(actors.tok["admin"], rid, unit=w.s)["reason"] == "has_children"
    c.execute("delete from assembly_links where parent_unit_id = %s", (w.s,))
    assert w.clear(actors.tok["admin"], rid, unit=w.s)["ok"] is True


@pytest.mark.negative
def test_sc_029_same_seq_later_by_time(c, actors):
    """ลำดับขั้นเท่ากัน → ดูเวลา: ขั้นที่ทำทีหลังคือปลายน้ำ"""
    w = W(c, qty=1, scope="unit")
    c.execute("update operations set seq = 900 where id = %s", (w.op[1],))
    a, b = w.rec(op=0, mins=60), w.rec(op=1)
    assert [x["operation_id"] for x in w.clear(actors.tok["admin"], a)["later"]] == [str(w.op[1])]
    assert w.clear(actors.tok["admin"], b)["ok"] and w.clear(actors.tok["admin"], a)["ok"]


@pytest.mark.boundary
def test_sc_030_queue_resend_does_not_bring_back(c, actors, stations):
    """คำตอบหาย งานค้างคิว → หัวหน้าล้าง → เครื่องส่ง client_id เดิมซ้ำ = deduped ไม่กลับมา · สแกนใหม่ (client_id ใหม่) บันทึกได้"""
    try:
        w, st = W(c, qty=1, scope="unit"), stations[0]
        cols = "p_token => %s, p_qr => %s, p_quantity => 1, p_material_length => null, p_process_seconds => 0, p_status => 'finished', p_operation_id => %s::uuid, p_client_id => %s::uuid"
        send = lambda cid: one(c, f"select public.record_machine_work({cols})", (str(st["token"]), f"{w.code}-P1", st["op"], cid))  # noqa: E731
        cid = uuid.uuid4()
        assert send(cid)["ok"] is True
        (rid,) = w.left()
        assert w.clear(actors.tok["admin"], rid)["ok"] is True
        r = send(cid)
        assert (r["ok"], r["deduped"]) == (True, True) and w.left() == set(), r
        assert send(uuid.uuid4())["ok"] is True and len(w.left()) == 1
    finally:
        c.rollback()      # fixture stations ลบเครื่อง / บัญชีก่อน c ปิด → ต้องปล่อยล็อกก่อน


@pytest.mark.negative
def test_sc_016_whole_unit_clear(c, actors):
    """ล้างทั้งชิ้น (เครื่องมือแอดมิน): อยู่ในแม่ = error ที่อ่านออก · ผ่าน = เก็บทุกแถว"""
    w = W(c)
    rids = {w.rec(op=0, mins=60), w.rec(op=1)}
    call = lambda pv: one(c, "select public.authz_clear_scans_unit(%s::text, %s, %s)", (str(actors.tok["admin"]), w.u[0], pv))  # noqa: E731
    w.link(w.s, w.u[0])
    for pv in (True, False):
        with pytest.raises(psycopg.Error, match="เอาออกก่อน"), c.transaction():
            call(pv)
    c.execute("delete from assembly_links where child_unit_id = %s", (w.u[0],))
    assert call(True)["machine_records"] == 2 and w.left() == rids
    r = call(False)
    assert (r["ok"], r["deleted"], r["machine_records"]) == (True, True, 2)
    assert w.left() == set() and {a[0] for a in w.arch()} == rids and w.status() == "released"


@pytest.mark.positive
def test_sc_017_remove_child_logged(c, actors):
    w = W(c)
    w.link(w.s, w.u[0])
    n = "select count(*) from audit_log where action = 'remove_child' and entity_id = %s"
    call = "select public.remove_assembly_child(%s::text, %s, %s)"
    c.execute(call, (str(actors.tok["office"]), w.s, w.u[0]))
    assert one(c, n, (str(w.s),)) == 1 and one(c, "select count(*) from assembly_links where child_unit_id = %s", (w.u[0],)) == 0
    c.execute(call, (str(actors.tok["office"]), w.s, w.u[0]))
    assert one(c, n, (str(w.s),)) == 1


# ── สำรอง / ลบโปรเจกต์ ──

@pytest.mark.positive
def test_sc_018_backup_restore_delete(c, actors):
    """สำรอง → ล้าง → กู้ (replace) = สแกนกลับมา · ประวัติที่มีตอนสำรองอยู่ในไฟล์ · ลบโปรเจกต์ = ประวัติของโปรเจกต์หายด้วย"""
    w = W(c, qty=9)
    a, b = w.rec(mins=60), w.rec()
    adm = actors.tok["admin"]
    w.clear(adm, a)
    bid = one(c, "select public._mls_snapshot_project_core(%s, 'manual')", (w.pid,))
    assert one(c, "select jsonb_array_length(data->'scan_archive') from project_backups where id = %s", (bid,)) == 1
    w.clear(adm, b)
    assert one(c, "select public.restore_backup(%s::text, %s, 'replace')", (str(adm), bid))["ok"] is True
    assert w.left() == {b} and {x[0] for x in w.arch()} == {a, b}      # ประวัติที่เกิดหลังจุดสำรองไม่หาย
    c.execute("select public.authz_delete_project(%s, %s)", (adm, w.pid))
    assert one(c, "select count(*) from scan_archive where project_id = %s or part_unit_id = %s", (w.pid, w.u[0])) == 0


# ── ล็อก ──

def _run(sql, args, out, key):
    try:
        with psycopg.connect(DSN, autocommit=True) as e:
            e.execute("set lock_timeout = '10s'")
            out[key] = one(e, sql, args)
    except Exception as x:  # noqa: BLE001
        out[key] = str(x)


def _drop(db, w):
    db.execute("set lock_timeout = '20s'")
    pms = [r[0] for r in q(db, "select id from part_master where project_id = %s", (w.pid,))]
    db.execute("delete from assembly_links where parent_unit_id in (select id from part_units where part_master_id = any(%s))", (pms,))
    for t in ("machine_records", "part_units", "releases"):
        db.execute(f"delete from {t} where part_master_id = any(%s)", (pms,))
    db.execute("delete from part_master where project_id = %s", (w.pid,))
    db.execute("delete from projects where id = %s", (w.pid,))
    db.execute("delete from machines where id = any(%s)", (w.m,))
    db.execute("delete from operations where id = any(%s)", (w.op,))
    db.execute("set lock_timeout = 0")


@pytest.mark.boundary
def test_sc_019_waits_for_assembly_then_refuses(db, actors):
    """หน้าเครื่องกำลังใส่ชิ้นนี้ในซับ (ถือล็อกชิ้น ยังไม่ commit) → ล้างสแกนรอ แล้วเห็นว่าอยู่ในแม่ = ปฏิเสธ"""
    w = W(db, qty=1, scope="unit")
    hold = psycopg.connect(DSN)
    try:
        rid = w.rec()
        hold.execute("select public._asm_lock_units(%s::uuid[])", ([w.u[0], w.s],))
        hold.execute("insert into assembly_links(parent_unit_id, child_unit_id, qty) values(%s, %s, 1)", (w.s, w.u[0]))
        out = {}
        th = threading.Thread(target=_run, args=("select public.scan_clear(%s::text, %s, %s, 'wrong_step')", (str(actors.tok["admin"]), w.u[0], rid), out, "r"))
        th.start()
        time.sleep(0.8)
        assert th.is_alive(), "ต้องรอล็อกชิ้น"
        hold.commit()
        th.join(15)
        assert isinstance(out["r"], dict) and out["r"]["reason"] == "in_parent", out
        assert w.left() == {rid}
    finally:
        hold.close()
        _drop(db, w)


@pytest.mark.boundary
def test_sc_020_parallel_no_deadlock_one_archive(db, actors):
    """2 คนล้างแถวเดียวกัน + แก้จำนวน + สแกนหน้าเครื่องขั้นเดียวกัน พร้อมกัน 6 รอบ → ไม่มี deadlock · ประวัติของแถวที่ล้างมีแถวเดียว"""
    w = W(db, qty=99)
    try:
        for _ in range(6):
            rid = w.rec(qty=2, m=0)
            w.rec(op=1, qty=1, m=1)
            out, adm = {}, str(actors.tok["admin"])
            clr = "select public.scan_clear(%s::text, %s, %s, 'duplicate', null, true)"
            jobs = [(clr, (adm, w.u[0], rid)), (clr, (adm, w.u[0], rid)), (EDIT, (str(actors.tok["office"]), w.u[0], 2, [w.op[0]], w.m[1])),
                    ("select public.authz_clear_scans_unit(%s::text, %s, true)", (adm, w.u[0]))]
            ts = [threading.Thread(target=_run, args=(s, a, out, i)) for i, (s, a) in enumerate(jobs)]
            [t.start() for t in ts]
            [t.join(20) for t in ts]
            assert all(isinstance(v, dict) for v in out.values()) and len(out) == 4, out
            assert one(db, "select count(*) from scan_archive where row_id = %s and why = 'clear'", (rid,)) == 1, out
            db.execute("delete from machine_records where part_unit_id = %s", (w.u[0],))
    finally:
        _drop(db, w)


# ── ไฟล์ขึ้นจริง ──

def _body(p):
    return re.sub(r"(?m)^(begin;|commit;|notify pgrst.*)$", "", p.read_text(encoding="utf-8"))


def test_sc_021_table_closed_and_grants(db):
    assert one(db, "select relrowsecurity from pg_class where oid = 'public.scan_archive'::regclass") is True
    assert one(db, "select count(*) from pg_policies where tablename = 'scan_archive'") == 0
    for role in ("anon", "authenticated"):
        assert one(db, "select has_table_privilege(%s, 'public.scan_archive', 'select, insert, update, delete')", (role,)) is False
        for fn, want in (("scan_clear", True), ("scan_clear_preview", True), ("_scan_clear_core", False), ("_scan_guard", False), ("_scan_drop_ids", False), ("_scan_op_rank", False), ("_scan_archived_skip", False), ("_scan_rounds", False), ("_scan_round_id", False), ("_scan_status_fix", False), ("_scan_lock_ops", False), ("_asm_lot_hold", False), ("_scan_cleared_info", False)):
            assert one(db, "select has_function_privilege(%s, %s::regproc::oid, 'execute')", (role, f"public.{fn}")) is want, (role, fn)


def test_sc_022_check_rollback_rerun(c, actors):
    """ไฟล์ตรวจ ✓ · ถอย 2 รอบ → ฟังก์ชันเดิมทั้ง 6 ตรงกับชุดก่อน + ประวัติไม่หาย · ขึ้นซ้ำ → ✓ อีก"""
    chk = lambda: q(c, CHECK4.read_text(encoding="utf-8"))  # noqa: E731
    assert chk()[0][0].startswith("✓"), chk()
    w = W(c)
    w.clear(actors.tok["admin"], w.rec())
    c.execute(_body(ROLLBACK4)); c.execute(_body(ROLLBACK4))
    assert chk()[0][0].startswith("✗")
    assert len(w.arch()) == 1 and one(c, "select to_regproc('public.scan_clear')") is None and one(c, "select count(*) from pg_trigger where tgname = 'al_lot_hold'") == 0
    old = {}
    for f in ("go-live-2-check.sql", "go-live-3-check.sql"):
        old.update(re.findall(r"\('fn', '(\w+)\([^']*\)', '([0-9a-f]{32})'", (ROOT / f).read_text(encoding="utf-8")))
    for fn in ("edit_scan", "_backup_project_tables", "_backup_extra_tables", "restore_backup"):
        assert one(c, "select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = %s::regproc", (f"public.{fn}",)) == old[fn], fn
    c.execute(_body(SQL4))
    assert chk()[0][0].startswith("✓"), chk()


def test_sc_023_reasons_match_web():
    """รหัสเหตุผลในเว็บ = ที่ RPC รับ · ทุกเหตุผลที่ RPC ปฏิเสธมีข้อความ TH / EN"""
    sql = SQL4.read_text(encoding="utf-8")
    codes = re.findall(r"'(\w+)'", re.search(r"p_reason_code, ''\) not in \(([^)]*)\)", sql).group(1))
    js = """import { CLEAR_REASONS, editScanText } from './src/reasonText.js';
const e = (c) => ['in_parent','has_children','has_later','reason_required','not_found','forbidden','unauthorized','project_closed','release_cancelled'].map((r) =>
  editScanText({ reason: r, version: 'M-1', parents: [{ part_no: 'S1' }], children: 2, later: [{ op_name: 'X' }] }, c)).concat(['in_parent','has_later'].map((r) => editScanText({ reason: r, lot: true, used: 9, left: 0, parents: [{ part_no: 'S1' }], later: [{ op_name: 'X' }] }, c)));
console.log(JSON.stringify({ r: CLEAR_REASONS, th: e((t) => t), en: e((t, n) => n) }));"""
    r = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    out = json.loads(r.stdout or "{}")
    assert [x[0] for x in out["r"]] == codes, r.stderr
    th = re.compile("[\u0e00-\u0e7f]")
    assert all(th.search(t) for t in out["th"]) and not any(th.search(t) for t in out["en"])
    assert all(th.search(x[1]) and not th.search(x[2]) for x in out["r"])


# ── รอบสแกนเดียวกัน (ขั้นที่ติ๊กร่วม) ──

SCAN = ("select public.record_machine_work(p_token => %s, p_qr => %s, p_quantity => %s, p_material_length => null, p_process_seconds => 5, p_status => %s,"
        " p_client_id => %s::uuid, p_recorded_at => now() - make_interval(secs => %s), p_operation_id => %s::uuid, p_queued => %s)")


def _rnd():
    """client_id 3 ตัวของรอบเดียวกัน แบบที่หน้าเครื่องสร้าง (src/roundId.js)"""
    b = str(uuid.uuid4())
    return [f"{b[:14]}8{b[15:34]}{i:02x}" for i in range(3)]


class Floor(W):
    """W + บัญชีหน้าเครื่อง 2 เครื่อง ยิงผ่าน record_machine_work ตัวจริง"""

    def __init__(self, c, **k):
        super().__init__(c, **k)
        self.tok = []
        for m in self.m:
            e = one(c, "insert into employees(code, name, role, active, password_hash, machine_id, operation_id) values(%s, 'pytest', 'operator', true, 'x', %s, %s) returning id",
                    (f"{PREFIX}SC-F{uuid.uuid4().hex[:6].upper()}", m, self.op[0]))
            self.tok.append(str(one(c, "insert into sessions(employee_id, role) values(%s, 'operator') returning token", (e,))))

    def scan(self, m, op, n, cid=None, ago=60, u=0, st="finished", queued=False, name="P"):
        return one(self.c, SCAN, (self.tok[m], f"{self.code}-{name}{u + 1}", n, st, str(cid or uuid.uuid4()), ago, self.op[op], queued))

    def rows(self):
        """[(ขั้น, เครื่อง, จำนวน)] ทุกป้ายของพาร์ท P"""
        return [tuple(r) for r in q(self.c, "select array_position(%s::uuid[], operation_id) - 1, array_position(%s::uuid[], machine_id) - 1, quantity from machine_records"
                                            " where part_master_id = %s order by 1, 2, 3", (self.op, self.m, self.pm))]

    def rid(self, m, op, unit=None):
        return one(self.c, "select id from machine_records where part_unit_id = %s and machine_id = %s and operation_id = %s order by recorded_at limit 1",
                   (unit or self.u[0], self.m[m], self.op[op]))


OLD, NEW = pytest.param(False, id="old_client_id"), pytest.param(True, id="round_id")


def _ids(new):
    return _rnd() if new else [str(uuid.uuid4()) for _ in range(3)]


@pytest.mark.regression
@pytest.mark.parametrize("new", [OLD, NEW])
@pytest.mark.parametrize("gap", [1, 20])
def test_sc_031_never_touches_other_machine(c, actors, new, gap):
    """ป้ายใบละชิ้น: M1 ติ๊ก A + B · M2 สแกน B ซ้ำ → ล้าง B ของ M2 แล้วงานของ M1 อยู่ครบทั้งสองขั้น"""
    w = Floor(c, qty=1, scope="unit")
    a, b, _ = _ids(new)
    assert w.scan(0, 0, 1, a, ago=600)["ok"] and w.scan(0, 1, 0, b, ago=600 - gap)["ok"] and w.scan(1, 1, 1, ago=300)["ok"]
    assert [x["drop"] for x in one(c, "select public.scan_clear_preview(%s::text, null, %s)", (str(actors.tok["admin"]), w.u[0]))["rows"] if x["qty"] == 1 and x["machine"].endswith("M2")] \
        == [[str(w.rid(1, 1))]]
    r = w.clear(actors.tok["admin"], w.rid(1, 1))
    assert r["ok"] and r["removed"] == 1, r
    assert w.rows() == [(0, 0, 1), (1, 0, 0)]


@pytest.mark.regression
@pytest.mark.parametrize("new,gap", [(False, 1), (False, 20), (False, 55), (True, 1), (True, 20), (True, 900)])
def test_sc_032_slow_co_tick_goes_with_its_round(c, actors, new, gap):
    """เน็ตช้า ขั้นร่วมห่างจากขั้นหลัก → ล้างแล้วไม่เหลือขั้นร่วมกำพร้า · สแกน B ใหม่ที่เครื่องอื่น In Process → Finished ปิดงานได้"""
    w = Floor(c, qty=1, scope="unit")
    a, b, _ = _ids(new)
    assert w.scan(0, 0, 1, a, ago=2000)["ok"] and w.scan(0, 1, 0, b, ago=2000 - gap)["ok"]
    r = w.clear(actors.tok["admin"], w.rid(0, 0))
    assert r["ok"] and r["removed"] == 2 and w.rows() == [], r
    assert w.scan(1, 1, 1, ago=100, st="inprocess")["ok"] is True
    assert w.scan(1, 1, 1, ago=50)["ok"] is True


@pytest.mark.regression
@pytest.mark.parametrize("new", [OLD, NEW])
def test_sc_033_co_tick_still_in_queue(c, actors, new):
    """ขั้นหลักเข้าฐานแล้ว ขั้นร่วมยังค้างคิว → หัวหน้าล้าง → ขั้นร่วมที่ส่งตามมาไม่ถูกบันทึก · รอบใหม่ติ๊กสองขั้นบันทึกได้ครบ"""
    w = Floor(c, qty=1, scope="unit")
    a, b, _ = _ids(new)
    w.scan(0, 0, 1, a, ago=600)
    assert w.clear(actors.tok["admin"], w.rid(0, 0))["ok"] is True
    r = w.scan(0, 1, 0, b, ago=595, queued=True)
    assert r["ok"] and r["deduped"] and w.rows() == [], r
    a, b, _ = _ids(new)
    assert w.scan(0, 0, 1, a, ago=590)["ok"] and w.scan(0, 1, 0, b, ago=589)["ok"]
    assert w.rows() == [(0, 0, 1), (1, 0, 0)]


@pytest.mark.boundary
def test_sc_034_rounds_with_same_time_stay_apart(c, actors):
    """คิวเก่าซิงค์รวดเดียว (เวลาเครื่องเพี้ยน → ฐานใช้เวลาเดียวกัน): มีรหัสรอบ = ล้างรอบเดียว อีกรอบอยู่ครบ"""
    w = Floor(c, qty=9)
    r1, r2 = _rnd(), _rnd()
    for r, n in ((r1, 2), (r2, 3)):
        assert w.scan(0, 0, n, r[0])["ok"] and w.scan(0, 1, 0, r[1])["ok"]
    rid = one(c, "select id from machine_records where client_id = %s", (r1[0],))
    assert w.clear(actors.tok["admin"], rid)["removed"] == 2
    assert w.rows() == [(0, 0, 3), (1, 0, 0)]


@pytest.mark.boundary
def test_sc_035_closing_row_is_not_a_co_tick(c, actors):
    """แถวเก่า: B In Process (นับ 1) → ทำ A → ปิดงาน B (นับ 0) ใน 60 วิ · ล้าง A แล้วแถวปิดงานของ B ยังอยู่"""
    w = Floor(c, qty=9)
    assert w.scan(0, 1, 1, ago=300, st="inprocess")["ok"] and w.scan(0, 0, 1, ago=100)["ok"]
    b = w.rec(op=1, qty=0)
    c.execute("update machine_records set recorded_at = now() - interval '70 seconds' where id = %s", (b,))
    a = w.rid(0, 0)
    pv = one(c, "select public.scan_clear_preview(%s::text, null, %s)", (str(actors.tok["admin"]), w.u[0]))
    assert [x["drop"] for x in pv["rows"] if x["id"] == str(a)] == [[str(a)]]


# ── ป้ายรุ่นเก่า / ป้ายรวมล็อต: ตรวจทั้งล็อต ──

@pytest.mark.regression
@pytest.mark.parametrize("scope", [None, "lot"])
def test_sc_036_lot_parts_used_by_other_labels(c, actors, scope):
    """สั่ง 10 · สแกนใบแรก 10 ชิ้น · ประกอบด้วยใบที่ 2–10 → ล้าง / ลดยอดใบแรกต่ำกว่า 9 ไม่ได้ บอกว่าอยู่ในไหน · เอาออกครบแล้วล้างได้"""
    w = Floor(c, qty=10, scope=scope, units=10)
    w.scan(0, 0, 10)
    for u in w.u[1:]:
        w.link(w.s, u)
    rid = w.rid(0, 0)
    r = w.clear(actors.tok["admin"], rid)
    assert (r["ok"], r["reason"], r["lot"], r["used"], r["left"], r["parents"][0]["part_no"]) == (False, "in_parent", True, 9, 0, f"{w.code}-S"), r
    ed = lambda n: one(c, EDIT, (str(actors.tok["office"]), w.u[0], n, None, w.m[0]))  # noqa: E731
    assert ed(8)["reason"] == "in_parent" and ed(9)["ok"] is True
    c.execute("delete from assembly_links where child_unit_id = any(%s)", (w.u,))
    assert w.clear(actors.tok["admin"], rid)["ok"] is True


@pytest.mark.regression
def test_sc_037_lot_later_step_on_other_label(c, actors):
    """ป้ายเก่า: ตัดสแกนที่ใบ 1 · เจาะสแกนที่ใบ 2 → ล้างตัดไม่ได้ (ขั้นหลังอยู่ใบอื่น ล้างไปด้วยจากใบนี้ไม่ได้) · ล้างเจาะก่อนแล้วผ่าน"""
    w = Floor(c, qty=10, scope=None, units=2)
    w.scan(0, 0, 10, ago=600); w.scan(1, 1, 4, u=1, ago=300)
    r = w.clear(actors.tok["admin"], w.rid(0, 0), later=True)
    assert (r["reason"], r["lot"], r["can_include"], [x["qty"] for x in r["later"]]) == ("has_later", True, False, [4]), r
    assert w.clear(actors.tok["admin"], w.rid(1, 1, w.u[1]), unit=w.u[1])["ok"] is True
    assert w.clear(actors.tok["admin"], w.rid(0, 0))["ok"] is True


@pytest.mark.boundary
def test_sc_038_lot_wrong_extra_step_can_be_cleared(c, actors):
    """ล็อตตัดครบ 10 ใส่ซับไป 9 · เผลอสแกนเจาะ 1 ชิ้น → ล้างเจาะได้ (ยอดตัดยังพอกับที่ใช้) · ลดตัดเหลือ 9 ก็ยังได้"""
    w = Floor(c, qty=10, scope=None, units=10)
    w.scan(0, 0, 9, ago=600); w.scan(0, 0, 1, ago=500); w.scan(1, 1, 1, ago=300)
    for u in w.u[1:]:
        w.link(w.s, u)
    assert w.clear(actors.tok["admin"], w.rid(1, 1))["ok"] is True
    rid = one(c, "select id from machine_records where part_unit_id = %s and quantity = 1", (w.u[0],))
    assert w.clear(actors.tok["admin"], rid)["ok"] is True and w.rows() == [(0, 0, 9)]


@pytest.mark.regression
@pytest.mark.parametrize("scope,n,extra", [("unit", 1, 1), ("lot", 5, 3), (None, 5, 3)])
def test_sc_039_first_step_gone_but_later_remains(c, actors, scope, n, extra):
    """M1 ติ๊ก A + B · M2 ทำ B เพิ่ม → ล้างรอบของ M1 จะเหลือ B โดยไม่มี A = เตือน · ยอมล้างไปด้วยกันได้"""
    w = Floor(c, qty=n + extra if scope != "unit" else 1, scope=scope)
    a, b, _ = _rnd()
    w.scan(0, 0, n, a, ago=600); w.scan(0, 1, 0, b, ago=599); assert w.scan(1, 1, extra, ago=300)["ok"]
    r = w.clear(actors.tok["admin"], w.rid(0, 0))
    assert (r["ok"], r["reason"], r["can_include"]) == (False, "has_later", True), r
    assert len(w.rows()) == 3
    assert w.clear(actors.tok["admin"], w.rid(0, 0), later=True)["ok"] is True and w.rows() == []


# ── ล้าง / เอาออกแล้วไม่กลับมา ──

@pytest.mark.regression
@pytest.mark.parametrize("ids", ["round", "none"])
def test_sc_040_merge_restore_skips_cleared(c, actors, ids):
    """สำรอง → ล้าง → สแกนใหม่ → "กู้เฉพาะที่หายไป": แถวที่ล้างไม่กลับมา ยอดยังเป็น 1 · แถวที่หายจริงกลับมา (รวมแถวเก่าที่ไม่มี client_id)"""
    w = Floor(c, qty=1, scope="unit", units=2)
    a, b, _ = _rnd()
    w.scan(0, 0, 1, a, ago=600); w.scan(0, 1, 0, b, ago=599); w.scan(0, 0, 1, u=1, ago=500)
    if ids == "none":
        c.execute("update machine_records set client_id = null where part_master_id = %s", (w.pm,))
    bid = one(c, "select public._mls_snapshot_project_core(%s, 'manual')", (w.pid,))
    assert w.clear(actors.tok["admin"], w.rid(0, 0))["removed"] == 2
    assert w.scan(1, 0, 1, ago=100)["ok"] is True
    c.execute("delete from machine_records where part_unit_id = %s", (w.u[1],))
    assert one(c, "select public.restore_backup(%s::text, %s, 'merge')", (str(actors.tok["admin"]), bid))["ok"] is True
    assert q(c, "select part_unit_id, machine_id, quantity from machine_records where part_master_id = %s order by machine_id = %s", (w.pm, w.m[1])) \
        == [(w.u[1], w.m[0], 1), (w.u[0], w.m[1], 1)]


@pytest.mark.boundary
def test_sc_041_replace_restore_then_lost_then_merge(c, actors):
    """ย้อนทั้งโปรเจคเอาแถวที่ล้างกลับมา = ไม่ถือว่าล้างแล้ว → ถ้าหายทีหลัง "กู้เฉพาะที่หายไป" เอากลับได้ และล้างใหม่ได้"""
    w = W(c, qty=1, scope="unit")
    rid, adm = w.rec(), str(actors.tok["admin"])
    bid = one(c, "select public._mls_snapshot_project_core(%s, 'manual')", (w.pid,))
    res = lambda m: one(c, "select public.restore_backup(%s::text, %s, %s)", (adm, bid, m))  # noqa: E731
    w.clear(adm, rid)
    assert res("replace")["ok"] and w.left() == {rid}
    c.execute("delete from machine_records where id = %s", (rid,))
    assert res("merge")["ok"] and w.left() == {rid}
    assert w.clear(adm, rid)["removed"] == 1 and res("merge")["ok"] and w.left() == set()


@pytest.mark.regression
@pytest.mark.parametrize("new", [OLD, NEW])
def test_sc_042_edit_removed_step_not_back_from_queue(c, actors, new):
    """แก้ A + B เหลือ A → คิวส่ง B ตัวเดิมซ้ำ = ไม่กลับมา · แก้กลับเป็น A + B ได้ แล้วคิวส่งซ้ำก็ไม่เพิ่มแถว"""
    w = Floor(c, qty=1, scope="unit")
    a, b, _ = _ids(new)
    w.scan(0, 0, 1, a, ago=600); w.scan(0, 1, 0, b, ago=580 if new else 599)
    ed = lambda ops: one(c, EDIT, (str(actors.tok["office"]), w.u[0], 1, [w.op[i] for i in ops], w.m[0]))  # noqa: E731
    again = lambda: (w.scan(0, 0, 1, a, ago=600, queued=True), w.scan(0, 1, 0, b, ago=599, queued=True))  # noqa: E731
    assert ed([0])["ok"] and w.rows() == [(0, 0, 1)]
    assert all(r["ok"] and r["deduped"] for r in again()) and w.rows() == [(0, 0, 1)]
    assert ed([0, 1])["ok"] and w.rows() == [(0, 0, 1), (1, 0, 0)]
    again()
    assert w.rows() == [(0, 0, 1), (1, 0, 0)]
    assert ed([1, 0])["ok"] and w.rows() == [(0, 0, 0), (1, 0, 1)]
    again()
    assert w.rows() == [(0, 0, 0), (1, 0, 1)]
    assert w.clear(actors.tok["admin"], w.rid(0, 1))["ok"] and w.rows() == []


@pytest.mark.regression
def test_sc_043_clear_again_after_timeout(c, actors):
    """ฐานล้างแล้วแต่คำตอบหาย → กดล้างซ้ำ (clientId ใหม่) = บอกว่าล้างไปแล้ว ใคร เมื่อไร · ทาง edit_scan จำนวน 0 เหมือนกัน · แถวที่ไม่เคยมี = not_found"""
    w = W(c, qty=9)
    adm = str(actors.tok["admin"])
    rid = w.rec(qty=2)
    at = one(c, "select recorded_at from machine_records where id = %s", (rid,))
    first = w.clear(adm, rid)
    r = w.clear(adm, rid)
    assert (r["ok"], r["already"], r["removed"], r["cleared"], r["action_id"]) == (True, True, 0, 1, first["action_id"]) and r["by"] and r["at"]
    e = lambda t: one(c, "select public.edit_scan(%s::text, %s, %s, 0, p_machine_id => %s)", (t, w.u[0], at, w.m[0]))  # noqa: E731
    assert (e(adm)["already"], e(adm)["mode"]) == (True, "delete") and e(str(actors.tok["office"]))["reason"] == "not_found"
    assert len(w.arch()) == 1 and w.clear(adm, uuid.uuid4())["reason"] == "not_found"


def test_sc_044_round_ids_from_station():
    """หน้าเครื่อง: ทุกขั้นของรอบเดียวกัน 34 ตัวแรกเหมือนกัน เป็น v8 ไม่ซ้ำ · กดซ้ำได้ชุดเดิม · เพิ่มขั้นได้เลขถัดไป · งานค้างจากเว็บรุ่นก่อนใช้แบบเดิมทั้งรอบ"""
    js = """import { fillRoundIds } from './src/roundId.js'; import { randomUUID } from 'node:crypto';
const a = fillRoundIds({}, ['x', 'y'], randomUUID), b = fillRoundIds(a, ['x', 'y', 'z'], randomUUID), o = fillRoundIds({ x: randomUUID() }, ['x', 'y'], randomUUID);
console.log(JSON.stringify([a, b, fillRoundIds(null, ['x'], randomUUID), o]));"""
    r = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    a, b, other, old = json.loads(r.stdout or "[]") or pytest.fail(r.stderr)
    assert {k: b[k] for k in a} == a and len(set(b.values())) == 3 and len({v[:34] for v in b.values()}) == 1
    assert all(str(uuid.UUID(v)) == v and v[14] == "8" for v in b.values()) and other["x"][:34] != a["x"][:34]
    assert old["y"][14] == "4" and "fillRoundIds(clientIdMapRef.current, opIds" in (ROOT / "src/Station.jsx").read_text(encoding="utf-8")


# ── สถานะ / ติดกระจก / ถอย ──

@pytest.mark.regression
def test_sc_045_sub_with_its_own_cut_goes_back(c, actors):
    """ซับมีงานตัดของตัวเอง (Finished) + ประกอบ → ล้างขั้นประกอบ = released · ล้างงานตัดก่อน ซับที่ประกอบแล้วยัง finished"""
    w = W(c, qty=9)
    adm = actors.tok["admin"]
    cut, asm = w.rec(unit=w.s, op=0, mins=60), w.rec(unit=w.s, op=2)
    assert w.clear(adm, asm, unit=w.s)["ok"] is True
    assert w.left(w.s) == {cut} and w.status(w.s) == "released"
    c.execute("delete from machine_records where id = %s", (cut,))
    w.rec(unit=w.s, op=2, mins=60)
    wrong = w.rec(unit=w.s, op=3)
    assert w.clear(adm, wrong, unit=w.s)["ok"] is True and w.status(w.s) == "finished"


@pytest.mark.regression
def test_sc_046_glazing_round_cannot_be_moved(c, actors):
    """รอบติดกระจกที่กระจกยังอยู่ข้างใน: ย้ายไปขั้นอื่นไม่ได้ เหมือนล้างไม่ได้ · แก้โดยขั้นเดิมยังอยู่ = ได้ · เอากระจกออกแล้วย้ายได้"""
    w = W(c)
    c.execute("update operations set op_type = 'glazing' where id = %s", (w.op[2],))
    rid = w.rec(unit=w.s, op=2)
    b = one(c, "insert into assembly_batches(client_id, parent_unit_id, kind, parent_qty) values(gen_random_uuid(), %s, 'add', 1) returning id", (w.s,))
    c.execute("insert into assembly_batch_items(batch_id, child_unit_id, child_part_no, qty) values(%s, %s, 'X', 1)", (b, w.u[0]))
    c.execute("update machine_records set client_id = %s where id = %s", (b, rid))
    w.link(w.s, w.u[0])
    ed = lambda n, ops: one(c, EDIT, (str(actors.tok["admin"]), w.s, n, ops, w.m[0]))  # noqa: E731
    assert ed(0, None)["reason"] == "has_children" and ed(1, [w.op[0]])["reason"] == "has_children"
    assert ed(1, [w.op[2], w.op[1]])["ok"] is True
    assert ed(1, [w.op[1], w.op[0]])["reason"] == "has_children"
    c.execute("delete from assembly_links where parent_unit_id = %s", (w.s,))
    assert ed(1, [w.op[0]])["ok"] is True


@pytest.mark.regression
def test_sc_047_rollback_keeps_cleared_scans_out(c, actors):
    """ล้าง → ถอยชุด 4 → คิวส่งซ้ำ (แถวเดิม + ขั้นร่วมที่ค้างคิว) = ไม่กลับมา · สแกนใหม่หลังถอยบันทึกได้ · ไฟล์ถอยเขียนข้อจำกัดไว้"""
    w = Floor(c, qty=1, scope="unit")
    a, b, _ = _rnd()
    w.scan(0, 0, 1, a, ago=600)
    w.clear(actors.tok["admin"], w.rid(0, 0))
    c.execute(_body(ROLLBACK4))
    assert w.scan(0, 0, 1, a, ago=600, queued=True)["ok"] and w.scan(0, 1, 0, b, ago=599, queued=True)["ok"] and w.rows() == []
    assert w.scan(1, 0, 1, ago=100)["ok"] is True and w.rows() == [(0, 1, 1)]
    head = ROLLBACK4.read_text(encoding="utf-8")[:2000]
    assert "mr_archived" in head and "กู้เฉพาะที่หายไป" in head


@pytest.mark.boundary
def test_sc_048_other_label_assembled_while_clearing(db, actors):
    """ป้ายเก่า: หน้าเครื่องกำลังใส่ป้ายใบที่ 2 ของล็อตในซับ (ยังไม่ commit) → ล้างสแกนใบแรกรอ แล้วเห็นว่าถูกใช้แล้ว = ปฏิเสธ"""
    w = W(db, qty=2, scope=None, units=2)
    hold = psycopg.connect(DSN)
    try:
        rid = w.rec(qty=2)
        hold.execute("insert into assembly_links(parent_unit_id, child_unit_id, qty) values(%s, %s, 1)", (w.s, w.u[1]))
        out = {}
        th = threading.Thread(target=_run, args=("select public.scan_clear(%s::text, %s, %s, 'wrong_step')", (str(actors.tok["admin"]), w.u[0], rid), out, "r"))
        th.start()
        time.sleep(0.8)
        assert th.is_alive(), "ต้องรอการใส่ลูกของล็อตเดียวกัน"
        hold.commit()
        th.join(15)
        assert isinstance(out["r"], dict) and out["r"].get("reason") == "in_parent" and out["r"]["lot"] is True, out
        assert w.left() == {rid}
    finally:
        hold.close()
        _drop(db, w)


@pytest.mark.regression
def test_sc_049_whole_label_tool_checks_the_lot(c, actors):
    """เครื่องมือล้างสแกนทั้งใบ (แอดมิน): ใบอื่นของล็อตใส่ซับ / ทำขั้นหลังไปแล้ว → ล้างไม่ได้ ทั้งตอนดูก่อนและตอนลบ"""
    w = Floor(c, qty=10, scope=None, units=2)
    w.scan(0, 0, 10, ago=600)
    whole = "select public.authz_clear_scans_unit(%s::text, %s, %s)"
    adm = str(actors.tok["admin"])

    def refused(word):
        for pv in (True, False):
            with pytest.raises(psycopg.errors.RaiseException, match=word), c.transaction():
                c.execute(whole, (adm, w.u[0], pv))
    w.link(w.s, w.u[1])
    refused("ประกอบไปแล้ว 1 ชิ้น")
    c.execute("delete from assembly_links where child_unit_id = %s", (w.u[1],))
    w.scan(1, 1, 4, u=1, ago=300)
    refused("ขั้นตอนถัดไป")
    assert one(c, whole, (adm, w.u[1], False))["machine_records"] == 1 and one(c, whole, (adm, w.u[0], False))["machine_records"] == 1


@pytest.mark.boundary
def test_sc_050_same_round_resaved_with_right_step(c, actors):
    """บันทึกติดแต่คำตอบหาย → หัวหน้าล้าง (ผิดขั้น) → พนักงานเลือกขั้นที่ถูกในงานเดิม (รหัสรอบเดิม เลขใหม่) = บันทึกได้ รวมขั้นที่ติ๊กร่วม"""
    w = Floor(c, qty=1, scope="unit")
    a, b, d = _rnd()
    w.scan(0, 0, 1, a, ago=600)
    w.clear(actors.tok["admin"], w.rid(0, 0))
    assert w.scan(0, 1, 1, b, ago=100)["ok"] and w.scan(0, 2, 0, d, ago=99)["ok"]
    assert w.rows() == [(1, 0, 1), (2, 0, 0)]


def test_sc_051_reruns_over_earlier_draft(c):
    """ฐานทดสอบที่เคยรันรุ่นก่อนของไฟล์นี้ (ตารางประวัติยังไม่มีคอลัมน์ gone) → รันซ้ำได้ ไฟล์ตรวจ ✓"""
    c.execute("alter table scan_archive drop column gone cascade")
    c.execute("create index scan_archive_client on scan_archive ((row_data->>'client_id'))")
    c.execute(_body(SQL4))
    assert q(c, CHECK4.read_text(encoding="utf-8"))[0][0].startswith("✓")


@pytest.mark.boundary
def test_sc_052_fast_old_rounds_stay_apart(c, actors):
    """แถวเก่าไม่มีรหัสรอบ: 2 รอบใน 1 นาทีบนป้าย + เครื่องเดียวกัน → ล้างรอบแรก รอบสองอยู่ครบ · รอบที่มียอดของตัวเองไม่ถูกกวาดรวมแม้คนละขั้น"""
    w = Floor(c, qty=20)
    w.scan(0, 0, 3, ago=50); w.scan(0, 1, 0, ago=49)
    w.scan(0, 0, 2, ago=20); w.scan(0, 1, 0, ago=19)
    first = one(c, "select id from machine_records where part_unit_id = %s and quantity = 3", (w.u[0],))
    r = w.clear(actors.tok["admin"], first)
    assert r["ok"] and r["removed"] == 2 and w.rows() == [(0, 0, 2), (1, 0, 0)], r
    w.scan(0, 2, 1, ago=10); w.scan(0, 3, 1, ago=5)
    mid = w.rid(0, 2)
    pv = one(c, "select public.scan_clear_preview(%s::text, null, %s)", (str(actors.tok["admin"]), w.u[0]))
    assert [x["drop"] for x in pv["rows"] if x["id"] == str(mid)] == [[str(mid)]]
    main = w.rid(0, 0)
    drop = next(x["drop"] for x in pv["rows"] if x["id"] == str(main))
    assert set(drop) == {str(main), str(w.rid(0, 1))}


def test_sc_053_orange_button_readable():
    """ปุ่มยืนยันสีส้ม: ตัวหนังสือบนพื้นส้ม ≥ 4.5:1 ทั้งธีมสว่างและมืด"""
    css = (ROOT / "src/styles.css").read_text(encoding="utf-8")
    warns, on = re.findall(r"(?m)^  --warn: (#[0-9a-f]{6});", css), re.findall(r"(?m)^  --on-warn: (#[0-9a-f]{6});", css)

    def lum(h):
        v = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        return sum(k * (x / 12.92 if x <= .03928 else ((x + .055) / 1.055) ** 2.4) for k, x in zip((.2126, .7152, .0722), v))
    assert len(warns) == 2 and len(on) == 1
    assert all((lum(b) + .05) / (lum(on[0]) + .05) >= 4.5 for b in warns), warns
    for f in ("src/styles.css", "src/station.css"):
        assert not re.search(r"background: var\(--warn\); color: var\(--warn-fg\)", (ROOT / f).read_text(encoding="utf-8")), f


def test_sc_024_no_leftovers(db):
    like = f"{PREFIX}SC-%"
    for t, col in (("projects", "code"), ("machines", "code"), ("operations", "name"), ("employees", "code"), ("scan_archive", "qr_code")):
        assert one(db, f"select count(*) from {t} where {col} like %s", (like,)) == 0, t

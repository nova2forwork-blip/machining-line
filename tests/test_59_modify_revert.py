"""#7 ข้อ 3 — Modify ลงฐาน: apply_release_modify → revert_release_modify (เพิ่มเทสอย่างเดียว · ไม่เปลี่ยนพฤติกรรม)

ทำแล้วย้อน = กลับเท่าเดิมทุกชนิดรายการ (เพิ่ม / ลดจำนวน · INV · ยกเลิก Part · ย้ายไปเบอร์ใหม่ / เบอร์เดิม)
ขาทำ: ลดต่ำกว่ายอดที่ทำแล้ว / ลดจนหมด / ย้ายชิ้นที่ทำแล้ว ถูกกัน · ผิด 1 รายการ = ไม่บันทึกเลย
ขาย้อน: สแกนหลัง Modify (ผ่านสแกนจริง record_machine_work) แล้วย้อน → ถูกกัน (ป้ายใหม่ถูกสแกน / ต่ำกว่ายอดที่ทำแล้ว — ไฟล์ 45)
        ชนกับ M ที่ใหม่กว่า (ใบเดียวกัน / ข้ามใบผ่าน Transfer) · แก้ต่อหลัง M · สถานะ M · วันที่ · บทบาท · ดูผลก่อนไม่เปลี่ยนอะไร
ทุกอย่างอยู่ในทรานแซกชันแล้ว rollback · โปรเจกต์ข้างเคียงในทรานแซกชันเดียวกันต้องไม่เปลี่ยน
"""
import contextlib
import json
import uuid

import psycopg
import pytest

from conftest import DSN, PREFIX, one, q
from test_59a_revert_produced import RO, P, _add, _drop, _move, _txn

pytestmark = pytest.mark.db
RMW = ("select public.record_machine_work(p_token => %s, p_qr => %s, p_quantity => %s, p_material_length => null, "
       "p_process_seconds => 60, p_status => 'finished', p_client_id => gen_random_uuid(), p_recorded_at => now(), p_operation_id => %s)")


def _fp(c, p):
    """สภาพของโปรเจกต์ที่การย้อนต้องคืน (ไม่รวม mod_version / mod_note / mod_at / mdf_no — ประวัติ M ยังอยู่ตามออกแบบ)"""
    return (q(c, """select pm.part_no, pm.material, r.id, r.qty, r.label_scope, r.mod_cancelled_at is null, r.mod_cancel_keep
                      from part_master pm left join releases r on r.part_master_id = pm.id
                     where pm.project_id = %s order by pm.part_no, r.release_order""", (p.pid,)),
            q(c, """select pu.id, pu.qr_code, pu.release_id, pu.part_master_id, pu.unit_no, pu.status
                      from part_units pu join part_master pm on pm.id = pu.part_master_id
                     where pm.project_id = %s order by pu.qr_code""", (p.pid,)),
            )


def _cancelled(c, p):
    return one(c, "select count(*) from release_cancelled_qr where part_no like %s", (p.code + "%",))


def _neighbour(c):
    """โปรเจกต์ข้างเคียง (ล็อตชื่อเดียวกัน) — Modify / ย้อนของอีกโปรเจกต์ต้องไม่แตะ"""
    n = P(c)
    n.rel("A", 4, "unit")
    n.rel("B", 3, "lot")
    n.rec(n.rel("C", 2, None), 1, unit=0)
    return n, _fp(c, n)


def _operator(c, p, op=0):
    """พนักงานหน้าเครื่องของโปรเจกต์จำลอง (เครื่อง + ขั้นตอน) → token สำหรับสแกนจริง"""
    e = one(c, """insert into employees(code, name, role, active, password_hash, machine_id, operation_id)
                  values(%s, 'pytest op', 'operator', true, 'x', %s, %s) returning id""",
            (f"{p.code}-OP{op}", p.m, p.op[op]))
    return str(one(c, "insert into sessions(employee_id, role) values(%s, 'operator') returning token", (e,)))


def _role(c, p, role):
    e = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest', %s, true, 'x') returning id",
            (f"{p.code}-{role[:3].upper()}", role))
    return str(one(c, "insert into sessions(employee_id, role) values(%s, %s) returning token", (e, role)))


@contextlib.contextmanager
def _committed(tok):
    """M หลายตัวต้องอยู่คนละทรานแซกชัน (created_at = now() ของทรานแซกชัน · ลำดับ "M ที่ใหม่กว่า" อ่านจากเวลา — เหมือนเว็บที่เรียกทีละครั้ง)
       → ใช้โปรเจกต์ PYT- ที่ commit จริง แล้วลบด้วยทางลบโปรเจกต์ของแอปตอนจบ"""
    code = f"{PREFIX}MR-{uuid.uuid4().hex[:6].upper()}"
    c = psycopg.connect(DSN, autocommit=True)
    try:
        yield P(c, commit_code=code)
    finally:
        c.execute("update projects set status = 'active' where code = %s", (code,))
        _drop(c, code, tok)
        c.close()


def _qr(c, rid, i):
    return one(c, "select qr_code from part_units where release_id = %s order by unit_no offset %s limit 1", (rid, i))


# ── ทำแล้วย้อน = กลับเท่าเดิม ─────────────────────────────────────────────────

ITEMS = {
    "add_unit": lambda p, r: _add(r["A"], 2),
    "add_lot": lambda p, r: _add(r["B"], 2),
    "sub_unit": lambda p, r: [{"type": "qty", "dir": "sub", "n": 2, "release_id": str(r["A"])}],
    "inv": lambda p, r: [{"type": "inv", "inv": "PYT-INV-NEW", "release_id": str(r["A"])}],
    "cancel": lambda p, r: [{"type": "cancel", "keep": "scrap", "release_id": str(r["A"])}],
    "move_new": lambda p, r: _move(r["A"], 2, f"{p.code}-NEW"),
    "move_existing": lambda p, r: _move(r["A"], 2, f"{p.code}-B"),
    "move_other_ro": lambda p, r: _move(r["A"], 2, f"{p.code}-B2", "R-PYT2"),
    "mixed": lambda p, r: (_add(r["A"], 1) + [{"type": "inv", "inv": "PYT-INV-NEW", "release_id": str(r["B"])}]
                           + _move(r["A"], 1, f"{p.code}-B")),
}


@pytest.mark.positive
@pytest.mark.parametrize("kind", list(ITEMS))
@pytest.mark.parametrize("mode", ["cancel", "rollback"])
def test_mr_001_apply_then_revert_restores(kind, mode, actors):
    """ทำ M-001 แล้วย้อน (ยกเลิก M-001 / ย้อนกลับไป M-000) → จำนวน / ป้าย (id เดิม) / INV / สถานะยกเลิก กลับเท่าเดิม
       เบอร์ / รีลีสที่ Transfer สร้างถูกลบ · M ยังอยู่ในประวัติ + มีแถวย้อน 1 แถว · โปรเจกต์ข้างเคียงไม่เปลี่ยน
       ป้ายที่ M เพิ่ม (ทุกชนิดป้าย) ย้ายไปเก็บใน release_cancelled_qr · ป้ายที่ M ยกเลิก / ลด กลับมาครบ (ไม่ค้างในที่เก็บ)"""
    with _txn() as c:
        nb, nb_before = _neighbour(c)
        p = P(c)
        r = {"A": p.rel("A", 5, "unit"), "B": p.rel("B", 3, "lot"), "B2": p.rel("B2", 2, "unit", ro="R-PYT2")}
        c.execute("update part_master set material = 'PYT-INV-OLD' where project_id = %s", (p.pid,))
        before = _fp(c, p)
        v = p.apply(actors.tok["admin"], ITEMS[kind](p, r))
        assert v == "M-001" and _fp(c, p) != before
        res = p.revert(actors.tok["admin"], mode, v if mode == "cancel" else "M-000")
        assert res.get("ok") and res["current"] == "M-000", res
        assert _fp(c, p) == before
        assert _cancelled(c, p) == {"add_unit": 2, "add_lot": 2, "mixed": 1}.get(kind, 0)
        assert one(c, "select count(*) from release_modifications where project_id = %s and kind = 'modify'", (p.pid,)) == 1
        assert one(c, "select count(*) from release_mod_reverts where project_id = %s and mode = %s", (p.pid, mode)) == 1
        assert {x for (x,) in q(c, """select r.mdf_no from releases r join part_master pm on pm.id = r.part_master_id
                                       where pm.project_id = %s and r.release_order = %s""", (p.pid, RO))} == {"M-000"}
        assert _fp(c, nb) == nb_before
        c.rollback()


# ── ขาทำ: ข้อห้าม ───────────────────────────────────────────────────────────

@pytest.mark.negative
def test_mr_002_apply_guards_all_or_nothing(actors):
    """ลดต่ำกว่าที่ทำแล้ว (below_produced) · ลดจนหมด (use_cancel) · ย้ายเกินชิ้นที่ยังไม่ทำ (transfer_produced)
       · รีลีสที่ยกเลิกแล้ว (release_cancelled) · ผิดรายการเดียว = ไม่บันทึกเลยทั้ง M"""
    with _txn() as c:
        p = P(c)
        a, b = p.rel("A", 5, "unit"), p.rel("B", 4, "lot")
        for i in range(3):
            p.rec(a, 1, unit=i)
        p.rec(b, 3, unit=0)
        before = _fp(c, p)
        tok = actors.tok["admin"]
        cases = [
            ([{"type": "qty", "dir": "sub", "n": 3, "release_id": str(a)}], "below_produced", f"{p.code}-A:3"),
            ([{"type": "qty", "dir": "sub", "n": 2, "release_id": str(b)}], "below_produced", f"{p.code}-B:3"),
            ([{"type": "qty", "dir": "sub", "n": 4, "release_id": str(b)}], "use_cancel", f"{p.code}-B"),
            (_move(a, 3, f"{p.code}-X"), "transfer_produced", f"{p.code}-A:2"),
            (_add(b, 1) + [{"type": "qty", "dir": "sub", "n": 3, "release_id": str(a)}], "below_produced", f"{p.code}-A:3"),
        ]
        for items, reason, tail in cases:
            res = one(c, "select public.apply_release_modify(%s::text, %s::uuid, %s::text, null::int, 'pytest', %s::jsonb, null::date)",
                      (str(tok), p.pid, RO, json.dumps(items)))
            assert res.get("ok") is False and res["reason"] == reason and res["detail"].endswith(tail), (reason, res)
        assert _fp(c, p) == before
        assert one(c, "select count(*) from release_modifications where project_id = %s", (p.pid,)) == 0
        p.apply(tok, [{"type": "cancel", "keep": "spare", "release_id": str(b)}])
        res = one(c, "select public.apply_release_modify(%s::text, %s::uuid, %s::text, null::int, 'pytest', %s::jsonb, null::date)",
                  (str(tok), p.pid, RO, json.dumps(_add(b, 1))))
        assert res["reason"] == "release_cancelled", res
        assert p.qty(b) == 3                                            # ยกเลิกแล้ว = จำนวนเท่าที่ทำแล้ว
        c.rollback()


# ── ขาย้อน: สแกนจริงหลัง Modify แล้วกดย้อน (ตามที่ตกลงกับผู้ใช้) ────────────────

@pytest.mark.negative
@pytest.mark.parametrize("mode", ["cancel", "rollback"])
def test_mr_003_real_scan_after_modify_then_revert(mode, actors):
    """สแกนผ่าน record_machine_work จริงหลัง Modify:
       ป้ายใบละชิ้น: สแกนป้ายใหม่ที่ M เพิ่ม → revert_used · ป้ายล็อต: สแกนเกินจำนวนเดิม (เพดานใหม่ 5) → revert_below_produced
       Transfer: สแกนป้ายที่ย้ายไปปลายทาง → revert_used · ดูผลก่อน (dry run) ได้เหตุผลเดียวกัน · ไม่มีอะไรเปลี่ยน · M ยังใช้อยู่"""
    with _txn() as c:
        p = P(c)
        a, b, m = p.rel("A", 3, "unit"), p.rel("B", 3, "lot"), p.rel("M", 4, "unit")
        op = _operator(c, p)
        tok = actors.tok["admin"]
        target = "M-000" if mode == "rollback" else None
        for rid, items, scan, reason in (
            (a, _add(a, 2), lambda: (_qr(c, a, 3), 1), "revert_used"),
            (b, _add(b, 2), lambda: (_qr(c, b, 0), 5), "revert_below_produced"),
            (m, _move(m, 2, f"{p.code}-NEW"), None, "revert_used"),
        ):
            c.execute("savepoint s")
            v = p.apply(tok, items)
            if scan is None:
                t = one(c, """select r.id from releases r join part_master pm on pm.id = r.part_master_id
                               where pm.project_id = %s and pm.part_no = %s""", (p.pid, f"{p.code}-NEW"))
                qr, n = _qr(c, t, 0), 1
            else:
                qr, n = scan()
            sres = one(c, RMW, (op, qr, n, p.op[0]))
            assert sres.get("ok"), sres
            before = _fp(c, p)
            for dry in (True, False):
                res = p.revert(tok, mode, target or v, dry=dry)
                assert res.get("ok") is False and res["reason"] == reason, (rid, dry, res)
            assert _fp(c, p) == before and p.reverted() == 0
            c.execute("rollback to savepoint s")
        c.rollback()


@pytest.mark.positive
def test_mr_004_scan_old_units_only_then_revert(actors):
    """สแกนจริงเฉพาะป้ายเดิม (ไม่เกินจำนวนเดิม) หลัง Modify → ย้อนได้ ป้ายใหม่ถูกยกเลิก · สแกนเดิมไม่ถูกแตะ"""
    with _txn() as c:
        p = P(c)
        a, b = p.rel("A", 3, "unit"), p.rel("B", 3, "lot")
        op = _operator(c, p)
        tok = actors.tok["admin"]
        v = p.apply(tok, _add(a, 2) + _add(b, 2))
        for i in range(3):
            assert one(c, RMW, (op, _qr(c, a, i), 1, p.op[0])).get("ok")
        assert one(c, RMW, (op, _qr(c, b, 0), 3, p.op[0])).get("ok")
        recs = q(c, "select id, quantity, part_unit_id from machine_records where release_id in (%s, %s) order by id", (a, b))
        res = p.revert(tok, "cancel", v)
        assert res.get("ok") and res["cancelled_qr"] == 4 and (p.qty(a), p.qty(b)) == (3, 3), res
        assert q(c, "select id, quantity, part_unit_id from machine_records where release_id in (%s, %s) order by id", (a, b)) == recs
        c.rollback()


# ── ขาย้อน: ชน / แก้ต่อ / สถานะ M ──────────────────────────────────────────

@pytest.mark.negative
def test_mr_005_conflicts_and_state_changes(actors):
    """M-002 แก้ Part เดียวกับ M-001 → ยกเลิก M-001 ไม่ได้ (revert_conflict บอก M-002) · ย้อนกลับไป M-000 ได้ทั้งคู่ (ใหม่ก่อน)
       Transfer จากใบอื่นเข้ารีลีสของ M-001 (ข้ามใบ) ก็ชน · จำนวน / INV ถูกแก้ตรงหลัง M → revert_state_changed / revert_inv_changed"""
    tok = actors.tok["admin"]
    with _committed(tok) as p:
        a, b = p.rel("A", 5, "unit"), p.rel("B", 3, "lot")
        v1 = p.apply(tok, _add(a, 1))
        v2 = p.apply(tok, [{"type": "qty", "dir": "sub", "n": 2, "release_id": str(a)}])
        res = p.revert(tok, "cancel", v1)
        assert res["reason"] == "revert_conflict" and res["detail"] == f"revert_conflict:{v1}:{v2}", res
        res = p.revert(tok, "rollback", "M-000")
        assert res.get("ok") and [x["version"] for x in res["reverted"]] == [v2, v1] and p.qty(a) == 5, res
    with _committed(tok) as p:
        a = p.rel("A", 5, "unit")
        o = p.rel("O", 4, "unit", ro="R-PYT2")
        v1 = p.apply(tok, _add(a, 1))
        vo = p.apply(tok, _move(o, 1, f"{p.code}-A", RO), ro="R-PYT2")
        res = p.revert(tok, "cancel", v1)
        assert res["reason"] == "revert_conflict" and res["detail"] == f"revert_conflict:{v1}:{vo} · R-PYT2", res
        assert p.revert(tok, "cancel", vo, ro="R-PYT2").get("ok")      # ยกเลิกตัวที่ใหม่กว่าก่อน → แล้วยกเลิก M-001 ได้
        assert p.revert(tok, "cancel", v1).get("ok") and p.qty(a) == 5
    with _txn() as c:
        p = P(c)
        a, b = p.rel("A", 5, "unit"), p.rel("B", 3, "lot")
        v = p.apply(tok, _add(b, 1) + [{"type": "inv", "inv": "PYT-INV-NEW", "release_id": str(a)}])
        c.execute("savepoint s")
        c.execute("update releases set qty = qty + 1 where id = %s", (b,))
        assert p.revert(tok, "cancel", v)["reason"] == "revert_state_changed"
        c.execute("rollback to savepoint s")
        c.execute("update part_master set material = 'PYT-INV-OTHER' where id = %s", (p.pm[a],))
        res = p.revert(tok, "cancel", v)
        assert res["reason"] == "revert_inv_changed" and res["detail"].endswith(":PYT-INV-OTHER"), res
        assert p.qty(b) == 4 and p.reverted() == 0
        c.rollback()


@pytest.mark.negative
def test_mr_006_revert_status_errors(actors):
    """already_reverted · target_reverted · nothing_to_revert · not_found · bad_version (ยกเลิก M-000 / เลขผิด) · bad_mode
       · no_reason (ยกเว้นดูผลก่อน) · future_date · bad_date · project_closed · no_release_order"""
    tok = str(actors.tok["admin"])
    with _committed(tok) as p:
        c = p.c
        a = p.rel("A", 5, "unit")
        v1 = p.apply(tok, _add(a, 1))
        v2 = p.apply(tok, _add(a, 1))

        def rv(mode, ver, reason="pytest", dry=False, date=None, ro=RO):
            return one(c, "select public.revert_release_modify(%s, %s, %s, %s, %s, %s, %s, %s::date)",
                       (tok, p.pid, ro, mode, ver, reason, dry, date))
        assert rv("cancel", v2).get("ok")
        assert rv("cancel", v2)["reason"] == "already_reverted"
        assert rv("rollback", v2)["reason"] == "target_reverted"
        assert rv("rollback", v1)["reason"] == "nothing_to_revert"
        assert rv("cancel", "M-009")["reason"] == "not_found"
        assert rv("cancel", "M-000")["reason"] == "bad_version"
        assert rv("cancel", "xyz")["reason"] == "bad_version"
        assert rv("undo", v1)["reason"] == "bad_mode"
        assert rv("cancel", v1, reason="  ")["reason"] == "no_reason"
        assert rv("cancel", v1, reason="", dry=True).get("dry_run") is True
        assert rv("cancel", v1, date="2999-01-01")["reason"] == "future_date"
        assert rv("cancel", v1, date="1999-12-31")["reason"] == "bad_date"
        assert rv("cancel", v1, ro=" ")["reason"] == "no_release_order"
        c.execute("update projects set status = 'closed' where id = %s", (p.pid,))
        assert rv("cancel", v1)["reason"] == "project_closed"
        assert p.qty(a) == 6 and p.reverted() == 1


@pytest.mark.negative
def test_mr_007_roles(actors):
    """apply / revert: admin · office · supervisor ทำได้ · operator = forbidden · token มั่ว / ไม่มี = unauthorized"""
    with _txn() as c:
        p = P(c)
        a = p.rel("A", 5, "unit")
        toks = {r: _role(c, p, r) for r in ("office", "supervisor", "operator")}
        for bad, want in ((toks["operator"], "forbidden"), (str(uuid.uuid4()), "unauthorized"), (None, "unauthorized")):
            res = one(c, "select public.apply_release_modify(%s::text, %s::uuid, %s::text, null::int, 'pytest', %s::jsonb, null::date)",
                      (bad, p.pid, RO, json.dumps(_add(a, 1))))
            assert res["reason"] == want, res
        for r in ("office", "supervisor"):
            v = p.apply(toks[r], _add(a, 1))
            for bad, want in ((toks["operator"], "forbidden"), (str(uuid.uuid4()), "unauthorized")):
                assert one(c, "select public.revert_release_modify(%s, %s, %s, 'cancel', %s, 'pytest', false, null)",
                           (bad, p.pid, RO, v))["reason"] == want
            assert p.revert(toks[r], "cancel", v).get("ok")
        assert p.qty(a) == 5
        c.rollback()


@pytest.mark.positive
def test_mr_008_dry_run_changes_nothing(actors):
    """ดูผลก่อน (dry run): ตอบสิ่งที่จะเกิด (จำนวน QR ที่ยกเลิก / คืน / ย้ายกลับ) แต่ไม่เปลี่ยนอะไรเลย · ทำจริงได้ผลเท่ากัน"""
    tok = actors.tok["admin"]
    with _txn() as c:
        p = P(c)
        a, b = p.rel("A", 5, "unit"), p.rel("B", 3, "lot")
        v = p.apply(tok, _add(a, 2) + [{"type": "qty", "dir": "sub", "n": 1, "release_id": str(b)}] + _move(a, 1, f"{p.code}-B"))
        before = (_fp(c, p), q(c, "select mod_version, mdf_no, mod_note from releases where id in (%s, %s) order by id", (a, b)))
        dry = p.revert(tok, "cancel", v, dry=True)
        assert dry.get("ok") and dry["dry_run"] is True, dry
        assert (dry["cancelled_qr"], dry["restored_qr"], dry["moved_back"]) == (2, 1, 1)
        assert (_fp(c, p), q(c, "select mod_version, mdf_no, mod_note from releases where id in (%s, %s) order by id", (a, b))) == before
        assert p.reverted() == 0
        real = p.revert(tok, "cancel", v)
        assert real.get("ok") and (real["cancelled_qr"], real["restored_qr"], real["moved_back"]) == (2, 1, 1), real
        assert (p.qty(a), p.qty(b)) == (5, 3)
        c.rollback()


def test_mr_009_no_leftovers(db):
    like = f"{PREFIX}MR-%"
    for t, col in (("projects", "code"), ("machines", "code"), ("operations", "name"), ("part_units", "qr_code"),
                   ("part_master", "part_no"), ("employees", "code"), ("release_cancelled_qr", "part_no")):
        assert one(db, f"select count(*) from {t} where {col} like %s", (like,)) == 0, t

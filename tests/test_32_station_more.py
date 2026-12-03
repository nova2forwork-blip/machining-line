"""TC-SM — หน้าเครื่อง: เรื่องที่ยังไม่เคยทดสอบ (สเตชันประกอบ / แพ็ก · งานที่ถูกปฏิเสธตอนส่ง · สแกนผิดเครื่อง · ออฟไลน์ข้ามวัน)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-03: "กลับมาที่หน้าเครื่อง มีอะไรอีกไหมที่ยังไม่ได้ทดสอบ" → "ทดสอบเลย"
- สเตชันจริงในระบบ: Sub-Assembly / Assembly / Glazing (ประกอบ) · Packing / Packing-2 (แพ็ก) — บันทึกด้วย record_assembly_batch
  (เบอร์แม่ + ลูก · กันซ้ำด้วย client_id · ยอดผลิต = parent_qty)
- คิวออฟไลน์ส่งด้วยเวลาทำจริง (p_recorded_at) · ส่งซ้ำได้ (เน็ตกระพริบ) · งานที่เซิร์ฟเวอร์ปฏิเสธ → คิว "ถูกปฏิเสธ" ในเครื่อง
  แล้วรายงานขึ้น office (report_dead_letter) — src/supabase.js reportDeadLetter
- ยอด "วันนี้" ตามเวลาไทย (Asia/Bangkok)
ยิงผ่านเว็บ https://localhost:5173 (npm run lan) เหมือนแท็บเล็ต · ไม่มีเว็บ = ยิงตรง Supabase ในเครื่อง
"""
import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from conftest import one, q
from test_30_multi_station import _par, _release, _work, api, stations  # noqa: F401 — fixture ใช้ร่วม

pytestmark = pytest.mark.db
P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
BKK = timezone(timedelta(hours=7))


@pytest.fixture()
def asm(db, actors):
    """สเตชันประกอบ 3 เครื่อง + แพ็ก 1 เครื่อง (บัญชีหน้าเครื่องของตัวเอง) — ลบทั้งหมดเมื่อจบ"""
    tag = uuid.uuid4().hex[:6].upper()
    ops = {k: one(db, "insert into operations(name, seq, is_assembly, op_type) values(%s, 992, true, %s) returning id", (f"PYT-{tag}-{k}", k)) for k in ("assembly", "packing")}
    out, ms, es = [], [], []
    for i, k in enumerate(["assembly"] * 3 + ["packing"]):
        m = one(db, "insert into machines(code, name, active) values(%s, %s, true) returning id", (f"PYT-{tag}-A{i}", f"pytest {k} {i}"))
        db.execute("insert into machine_operations(machine_id, operation_id) values(%s,%s)", (m, ops[k]))
        e = one(db, "insert into employees(code,name,role,active,password_hash,multi_session,machine_id,operation_id) values(%s,%s,'operator',true,extensions.crypt(%s,extensions.gen_salt('bf',6)),true,%s,%s) returning id",
                (f"PYT-{tag}-AE{i}", f"pytest {k} op {i}", uuid.uuid4().hex, m, ops[k]))
        tok = one(db, "insert into sessions(employee_id, role) values(%s,'operator') returning token", (e,))
        out.append({"token": str(tok), "machine": str(m), "code": f"PYT-{tag}-A{i}", "op": str(ops[k]), "kind": k}); ms.append(m); es.append(e)
    yield out
    for sql, ids in (("delete from assembly_links where parent_unit_id in (select parent_unit_id from assembly_batches where machine_id = any(%s))", ms),
                     ("delete from assembly_batch_items where batch_id in (select id from assembly_batches where machine_id = any(%s))", ms),
                     ("delete from assembly_batches where machine_id = any(%s)", ms),
                     ("delete from machine_active_jobs where machine_id = any(%s)", ms), ("delete from machine_records where machine_id = any(%s)", ms),
                     ("delete from station_status where machine_id = any(%s)", ms), ("delete from sync_dead_letter where machine_id = any(%s)", ms),
                     ("delete from sessions where employee_id = any(%s)", es), ("delete from audit_log where actor_id = any(%s)", es), ("delete from employees where id = any(%s)", es),
                     ("delete from machine_operations where machine_id = any(%s)", ms), ("delete from machines where id = any(%s)", ms)):
        try:
            db.execute(sql, (ids,))
        except Exception:  # noqa: BLE001
            pass
    for o in ops.values():
        try:
            db.execute("delete from operations where id=%s", (o,))
        except Exception:  # noqa: BLE001
            pass


def _kind(db, project, code, kind):
    db.execute("update part_master set kind=%s where project_id=%s and part_no=%s", (kind, project, code))


def _batch(st, parent, children, pq=1, at=None, client=None):
    return {"p_token": st["token"], "p_parent_qr": parent, "p_parent_qty": pq, "p_children": [{"qr": c, "qty": 1} for c in children],
            "p_operation_id": st["op"], "p_client_id": client or str(uuid.uuid4()), "p_recorded_at": at or datetime.now(timezone.utc).isoformat()}


def _installed(api, parent):
    st = api("get_assembly_state", {"p_parent_qr": parent})
    return sum(int(i.get("qty") or 1) for i in st.get("installed") or [])


@P
def test_sm_001_assembly_stations_online_at_once(db, actors, project, asm, api):
    """3 สเตชันประกอบทำพร้อมกัน คนละเบอร์แม่ (ซับละ 4 ลูก) + ทั้ง 3 เครื่องใส่ลูกเข้าเบอร์แม่เดียวกันวินาทีเดียวกัน
       → ลูกครบทุกตัว (ไม่ทับกัน) · ยอดประกอบของแต่ละเครื่อง = 1 ชุด · เบอร์แม่ที่ประกอบเป็น "เสร็จ\""""
    st3 = asm[:3]
    parents = _release(db, actors, project, "PYT-SA1", 4); _kind(db, project, "PYT-SA1", "subassembly")
    kids = _release(db, actors, project, "PYT-SAK1", 18)
    jobs = [_batch(s, parents[i], kids[i * 4:(i + 1) * 4]) for i, s in enumerate(st3)]
    shared = [_batch(s, parents[3], kids[12 + i * 2:14 + i * 2], pq=0) for i, s in enumerate(st3)]
    res = _par(lambda p: api("record_assembly_batch", p), jobs + shared)
    assert all(r.get("ok") for r in res), json.dumps(res, ensure_ascii=True)[:600]
    assert [_installed(api, p) for p in parents] == [4, 4, 4, 6]
    done = q(db, "select r.machine_id::text, sum(r.quantity) from machine_records r where r.machine_id = any(%s::uuid[]) group by 1", ([s["machine"] for s in st3],))
    assert sorted(int(n) for _, n in done) == [1, 1, 1]
    assert one(db, "select count(*) from part_units where qr_code = any(%s) and status='finished'", (parents[:3],)) == 3
    days = _par(lambda s: api("machine_day", {"p_token": s["token"]}), st3)
    assert [d["daily"]["quantity"] for d in days] == [1, 1, 1]


@R
def test_sm_002_assembly_offline_backlog_sent_twice(db, actors, project, asm, api):
    """สเตชันประกอบเน็ตหลุด 2 ชม. ประกอบไว้ 3 ชุด (ชุดละ 2 ลูก) → ต่อเน็ตแล้วส่งพร้อมกันและส่งซ้ำ
       → บันทึกชุดละครั้งเดียว (ลูกไม่เบิ้ล) · เวลาที่บันทึก = เวลาประกอบจริง"""
    s = asm[0]
    parents = _release(db, actors, project, "PYT-SA2", 3); _kind(db, project, "PYT-SA2", "subassembly")
    kids = _release(db, actors, project, "PYT-SAK2", 6)
    t0 = datetime.now(timezone.utc) - timedelta(hours=2)
    items = [_batch(s, parents[i], kids[i * 2:i * 2 + 2], at=(t0 + timedelta(minutes=20 * i)).isoformat()) for i in range(3)]
    res = _par(lambda p: api("record_assembly_batch", p), items + items + items)
    assert all(r.get("ok") for r in res)
    assert sum(1 for r in res if r.get("deduped")) == 6
    assert [_installed(api, p) for p in parents] == [2, 2, 2]
    rows = q(db, "select client_id::text, recorded_at from assembly_batches where machine_id=%s", (s["machine"],))
    sent = {p["p_client_id"]: datetime.fromisoformat(p["p_recorded_at"]) for p in items}
    assert len(rows) == 3 and all(abs((rec - sent[c]).total_seconds()) < 1 for c, rec in rows)
    assert one(db, "select coalesce(sum(quantity),0) from machine_records where machine_id=%s", (s["machine"],)) == 3


@R
def test_sm_003_packing_station_offline_and_cycle(db, actors, project, asm, api):
    """สเตชันแพ็ก: บั้งใส่ของได้ทุกชนิด (พาร์ท / ซับ / แผง) · คิวออฟไลน์ส่งซ้ำไม่เบิ้ล · บั้งซ้อนวนกัน (A ใน B แล้ว B ใน A) = ปฏิเสธ"""
    s = asm[3]
    bunks = _release(db, actors, project, "PYT-BK", 2); _kind(db, project, "PYT-BK", "package")
    part = _release(db, actors, project, "PYT-BKP", 1)
    sub = _release(db, actors, project, "PYT-BKS", 1); _kind(db, project, "PYT-BKS", "subassembly")
    pan = _release(db, actors, project, "PYT-BKU", 1); _kind(db, project, "PYT-BKU", "panel")
    at = (datetime.now(timezone.utc) - timedelta(minutes=40)).isoformat()
    b1 = _batch(s, bunks[0], [part[0], sub[0], pan[0]], pq=0, at=at)
    res = _par(lambda p: api("record_assembly_batch", p), [b1, b1, b1])
    assert all(r.get("ok") for r in res) and sum(1 for r in res if r.get("deduped")) == 2
    assert _installed(api, bunks[0]) == 3
    assert api("record_assembly_batch", _batch(s, bunks[1], [bunks[0]], pq=0)).get("ok")          # บั้ง 1 อยู่ในบั้ง 2
    r = api("record_assembly_batch", _batch(s, bunks[0], [bunks[1]], pq=0))                      # บั้ง 2 ใส่กลับเข้าบั้ง 1 = วน
    assert r == {**r, "ok": False, "reason": "cycle"}


@N
def test_sm_004_rejected_at_sync_reaches_office(db, actors, project, stations, asm, api):
    """งานที่ทำตอนออฟไลน์ แต่ระหว่างนั้นออฟฟิศยกเลิก Release / ปิดโปรเจค → ตอนส่ง เซิร์ฟเวอร์ปฏิเสธพร้อมเหตุผลที่ชัด
       (ไม่บันทึกยอด) · เครื่องรายงานขึ้น office (report_dead_letter) → admin เห็นราย "เครื่อง + เบอร์ + เหตุผล" · ส่งรายงานซ้ำไม่เบิ้ล"""
    cut, a = stations[0], asm[0]
    qa = _release(db, actors, project, "PYT-RJ1", 2)
    pa = _release(db, actors, project, "PYT-RJS", 1); _kind(db, project, "PYT-RJS", "subassembly")
    at = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
    db.execute("update releases set mod_cancelled_at=now() where part_master_id=(select id from part_master where project_id=%s and part_no='PYT-RJ1')", (project,))
    w = _work(cut, qa[0], at=at)
    r1 = api("record_machine_work", w)
    assert r1.get("ok") is False and r1.get("reason") == "release_cancelled"
    db.execute("update projects set status='closed' where id=%s", (project,))
    b = _batch(a, pa[0], [qa[1]], at=at)
    r2 = api("record_assembly_batch", b)
    assert r2.get("ok") is False and r2.get("reason") == "project_closed"
    db.execute("update projects set status='active' where id=%s", (project,))
    assert one(db, "select count(*) from machine_records where client_id = any(%s::uuid[])", ([w["p_client_id"], b["p_client_id"]],)) == 0
    # เครื่องรายงานคิวที่ถูกปฏิเสธ (รูปเดียวกับ reportDeadLetter ในแอป) — ส่งซ้ำ 2 รอบ
    dl_cut = [{"qid": "q-" + w["p_client_id"], "kind": "machine_work", "qr": qa[0], "reason": r1["reason"], "client_ts": "1764730000000",
               "detail": {"qr": qa[0], "quantity": 1, "status": "finished", "recorded_at": at}}]
    dl_asm = [{"qid": "q-" + b["p_client_id"], "kind": "qr", "qr": pa[0], "reason": r2["reason"], "client_ts": "1764730000000",
               "detail": {"type": "assembly", "parent_qr": pa[0], "child_count": 1}}]
    for _ in range(2):
        api("report_dead_letter", {"p_token": cut["token"], "p_items": dl_cut})
        api("report_dead_letter", {"p_token": a["token"], "p_items": dl_asm})
    lst = api("authz_list_dead_letter", {"p_token": str(actors.tok["admin"]), "p_include_resolved": False})   # รายการนี้ดูได้เฉพาะ admin
    rows = lst if isinstance(lst, list) else lst.get("rows") or lst.get("items") or []
    mine = sorted((x.get("machine_code"), x.get("qr"), x.get("reason")) for x in rows if x.get("machine_code") in (cut["code"], a["code"]))
    assert mine == sorted([(cut["code"], qa[0], "release_cancelled"), (a["code"], pa[0], "project_closed")])


@N
def test_sm_005_wrong_station(db, actors, project, stations, asm, api):
    """สแกนผิดที่ → ปฏิเสธพร้อมเหตุผล ไม่บันทึกยอด:
       แผงสแกนที่เครื่องตัด (wrong_station) · ขั้นตอนที่เครื่องนี้ทำไม่ได้ (machine_cannot) · พาร์ทธรรมดาเป็นเบอร์แม่ที่สเตชันประกอบ (bad_parent_kind)
       · แผงเป็นลูกของซับ (bad_child_kind)"""
    cut, a = stations[0], asm[0]
    pan = _release(db, actors, project, "PYT-WS-U", 1); _kind(db, project, "PYT-WS-U", "panel")
    part = _release(db, actors, project, "PYT-WS-P", 2)
    sub = _release(db, actors, project, "PYT-WS-S", 1); _kind(db, project, "PYT-WS-S", "subassembly")
    assert api("record_machine_work", _work(cut, pan[0])).get("reason") == "wrong_station"
    assert api("record_machine_work", {**_work(cut, part[0]), "p_operation_id": a["op"]}).get("reason") == "machine_cannot"
    assert api("record_assembly_batch", _batch(a, part[0], [part[1]])).get("reason") == "bad_parent_kind"
    assert api("record_assembly_batch", _batch(a, sub[0], [pan[0]])).get("reason") == "bad_child_kind"
    assert one(db, "select count(*) from machine_records where machine_id = any(%s::uuid[])", ([cut["machine"], a["machine"]],)) == 0


@R
def test_sm_006_offline_across_midnight(db, actors, project, stations, api):
    """ทำงานตอนเน็ตหลุดเมื่อวาน 23:50 (เวลาไทย) แล้วส่งวันนี้ → บันทึกเป็นเมื่อวาน (เวลาทำจริง) ไม่เข้ายอด "วันนี้"
       · งานวันนี้ 00:10 เข้ายอดวันนี้ · ตารางหน้าเครื่อง (7 วัน) ยังเห็นงานเมื่อวาน"""
    st = stations[0]
    qrs = _release(db, actors, project, "PYT-MN", 2)
    now_b = datetime.now(BKK)
    yest = (now_b.replace(hour=23, minute=50, second=0, microsecond=0) - timedelta(days=1)).astimezone(timezone.utc)
    w1 = _work(st, qrs[0], at=yest.isoformat(), qty=3)
    jobs = [w1, w1]
    today_ok = now_b.hour > 0 or now_b.minute > 30                                     # 00:10 วันนี้ต้องผ่านมาแล้ว (เวลาในอนาคตถูกปัดเป็นตอนนี้)
    if today_ok:
        jobs += [_work(st, qrs[1], at=now_b.replace(hour=0, minute=10, second=0, microsecond=0).astimezone(timezone.utc).isoformat(), qty=2)]
    assert all(r.get("ok") for r in _par(lambda p: api("record_machine_work", p), jobs))
    rec = one(db, "select recorded_at from machine_records where client_id=%s", (w1["p_client_id"],))
    assert abs((rec - yest).total_seconds()) < 1
    day = api("machine_day", {"p_token": st["token"]})
    assert day["daily"]["quantity"] == (2 if today_ok else 0)
    assert sum(int(r.get("qty") or 0) for r in day["records"] if r["part_no"] == "PYT-MN") == (5 if today_ok else 3)

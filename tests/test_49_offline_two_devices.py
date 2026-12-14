"""TC-OFF2 — 2 เครื่อง (แท็บเล็ต) ออฟไลน์พร้อมกัน แล้วต่อเน็ตส่งคิวพร้อมกัน

ที่มา: ผู้ใช้ 2026-12-14 ข้อ 6 — "ทดสอบออฟไลน์ 2 เครื่องพร้อมกัน (UUID คนละตัว · ซิงค์ · ไม่ออกซ้ำ ไม่หาย)"
test_30 / test_32 มีหลายเครื่องคนละงานอยู่แล้ว · ไฟล์นี้เน้น 2 เครื่องที่ทำ "งานเดียวกัน" ตอนออฟไลน์:
  1. 2 เครื่อง Release เดียวกัน ขั้นตอนเดียวกัน สลับเวลากัน (ล็อก release + ขั้นตอน ต้องไม่ทำให้งานหาย / ซ้ำ)
  2. บัญชีเดียวกันเปิด 2 เครื่อง (multi_session) — งานทั้งสองเครื่องเข้าครบ ไม่มีเครื่องไหนถูกเตะออก
  3. สเตชันประกอบ 2 เครื่อง ประกอบเบอร์แม่ตัวเดียวกัน (คนละลูก) ตอนออฟไลน์ แล้วส่งพร้อมกัน + ส่งซ้ำ
แต่ละรายการมี client_id (UUID) ของตัวเอง ที่เครื่องสร้างตอนกดบันทึก · เน็ตกระพริบ = ส่งชุดเดิมซ้ำหลายรอบพร้อมกัน
ยิงผ่านเว็บ https://localhost:5173 เหมือนแท็บเล็ต (ไม่มีเว็บ = ตรง Supabase ในเครื่อง) · ข้อมูลจำลอง PYT- ลบเองเมื่อจบ
"""
import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from conftest import one, q
from test_30_multi_station import _par, _release, _work, api, stations  # noqa: F401 — fixture ใช้ร่วม
from test_32_station_more import _batch, _installed, _kind, asm  # noqa: F401

pytestmark = pytest.mark.db
P, R = pytest.mark.positive, pytest.mark.regression
ROUNDS = 3   # ส่งชุดเดิมซ้ำกี่รอบ (เน็ตกระพริบ)


def _rows(db, project, part):
    return q(db, """select r.client_id::text, r.machine_id::text, r.employee_id::text, r.recorded_at, r.quantity
                    from machine_records r join part_master m on m.id = r.part_master_id
                    where m.project_id = %s and m.part_no = %s""", (project, part))


@R
def test_off2_001_two_devices_same_release_interleaved(db, actors, project, stations, api):
    """เครื่อง A / B เน็ตหลุดพร้อมกัน 1 ชม. ทำ Release เดียวกัน ขั้นตอนเดียวกัน (A ชิ้นคู่ · B ชิ้นคี่ · เวลาสลับกัน)
       → ต่อเน็ตแล้วส่งพร้อมกัน ชุดละ 3 รอบ → ครบ 24 รายการ ไม่หาย ไม่ซ้ำ · เวลาเดิม · เป็นของเครื่องที่ทำจริง"""
    a, b = stations[:2]
    qrs = _release(db, actors, project, "PYT-OF1", 24)
    t0 = datetime.now(timezone.utc) - timedelta(hours=1)
    items = [_work(a if i % 2 == 0 else b, qr, at=(t0 + timedelta(minutes=2 * i)).isoformat()) for i, qr in enumerate(qrs)]
    assert len({p["p_client_id"] for p in items}) == len(items)                      # UUID คนละตัวทุกรายการ
    res = _par(lambda p: api("record_machine_work", p), items * ROUNDS)
    bad = [r for r in res if not r.get("ok")]
    assert not bad, json.dumps(bad[:3], ensure_ascii=True)[:600]
    rows = _rows(db, project, "PYT-OF1")
    assert len(rows) == len(items), f"บันทึก {len(rows)} แถว จากงาน {len(items)} รายการ (ส่ง {len(res)} ครั้ง)"
    assert len({r[0] for r in rows}) == len(items)                                     # ไม่มี client_id ซ้ำ
    sent = {p["p_client_id"]: p for p in items}
    mach = {s["token"]: s["machine"] for s in (a, b)}
    wrong = [c for c, m, _, at, _ in rows if c not in sent or m != mach[sent[c]["p_token"]]
             or abs((at - datetime.fromisoformat(sent[c]["p_recorded_at"])).total_seconds()) >= 1]
    assert not wrong, f"{len(wrong)} แถว เครื่อง / เวลาไม่ตรงกับที่ทำจริง"
    assert sorted(int(n) for _, n in q(db, "select machine_id::text, count(*) from machine_records where machine_id = any(%s::uuid[]) group by 1",
                                           ([a["machine"], b["machine"]],))) == [12, 12]


@R
def test_off2_002_same_account_two_devices(db, actors, project, stations, api):
    """บัญชีหน้าเครื่องเดียวกันเปิด 2 แท็บเล็ต (multi_session) · ออฟไลน์ทั้งคู่ ทำคนละชิ้น → ต่อเน็ตส่งพร้อมกัน + ซ้ำ
       → งานทั้งสองเครื่องเข้าครบ (ชื่อพนักงาน / เครื่องเดียวกัน) · ทั้งสองเครื่องยังล็อกอินอยู่ (ไม่มีใครถูกเตะ)"""
    a = stations[0]
    emp = one(db, "select employee_id from sessions where token = %s::uuid", (a["token"],))
    tok2 = str(one(db, "insert into sessions(employee_id, role) values(%s,'operator') returning token", (emp,)))
    dev2 = {**a, "token": tok2}
    qrs = _release(db, actors, project, "PYT-OF2", 16)
    t0 = datetime.now(timezone.utc) - timedelta(minutes=50)
    items = [_work(a if i < 8 else dev2, qr, at=(t0 + timedelta(minutes=3 * (i % 8), seconds=i)).isoformat()) for i, qr in enumerate(qrs)]
    res = _par(lambda p: api("record_machine_work", p), items * ROUNDS)
    assert all(r.get("ok") for r in res), json.dumps([r for r in res if not r.get("ok")][:3], ensure_ascii=True)[:600]
    rows = _rows(db, project, "PYT-OF2")
    assert len(rows) == 16 and len({r[0] for r in rows}) == 16
    assert {(m, e) for _, m, e, _, _ in rows} == {(a["machine"], str(emp))}
    beats = [api("session_heartbeat", {"p_token": t}) for t in (a["token"], tok2)]
    assert all(bt.get("ok") and not bt.get("superseded") for bt in beats), beats


@R
def test_off2_003_two_assembly_devices_same_parent(db, actors, project, asm, api):
    """สเตชันประกอบ 2 เครื่อง ประกอบแผงตัวเดียวกัน (คนละลูก · เครื่องแรกนับยอดแผง เครื่องที่สองใส่ลูกเพิ่ม) ตอนออฟไลน์
       → ต่อเน็ตส่งพร้อมกัน ชุดละ 3 รอบ → ลูกเข้าครบทุกตัว (ไม่ทับ ไม่เบิ้ล) · ยอดแผง 1 · ชุดละครั้งเดียว · เวลาเดิม"""
    a, b = asm[:2]
    parent = _release(db, actors, project, "PYT-OF3", 1); _kind(db, project, "PYT-OF3", "panel")
    kids = _release(db, actors, project, "PYT-OF3K", 6)
    t0 = datetime.now(timezone.utc) - timedelta(minutes=30)
    ja = _batch(a, parent[0], kids[:3], pq=1, at=t0.isoformat())
    jb = _batch(b, parent[0], kids[3:], pq=0, at=(t0 + timedelta(minutes=4)).isoformat())
    res = _par(lambda p: api("record_assembly_batch", p), [ja, jb] * ROUNDS)
    assert all(r.get("ok") for r in res), json.dumps([r for r in res if not r.get("ok")][:3], ensure_ascii=True)[:600]
    assert sum(1 for r in res if r.get("deduped")) == 2 * (ROUNDS - 1)
    assert _installed(api, parent[0]) == 6
    links = q(db, "select child_unit_id from assembly_links where parent_unit_id = (select id from part_units where qr_code = %s)", (parent[0],))
    assert len(links) == 6 and len(set(links)) == 6
    rows = q(db, "select client_id::text, recorded_at from assembly_batches where parent_unit_id = (select id from part_units where qr_code = %s)", (parent[0],))
    sent = {p["p_client_id"]: datetime.fromisoformat(p["p_recorded_at"]) for p in (ja, jb)}
    assert len(rows) == 2 and all(abs((rec - sent[c]).total_seconds()) < 1 for c, rec in rows)
    assert one(db, "select coalesce(sum(quantity), 0) from machine_records where machine_id = any(%s::uuid[])", ([a["machine"], b["machine"]],)) == 1

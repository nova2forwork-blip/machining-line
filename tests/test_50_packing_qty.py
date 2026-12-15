"""TC-PQ — แพ็กตามจำนวนบนป้าย (open-questions #4 · migration-packing-qty-2026-12-14.sql · ชุด go-live-3)

กติกา (ผู้ใช้อนุมัติ 2026-12-14):
  - คุมเฉพาะบั้ง (package) · ประกอบ / แผง / ซับ ใช้ลูกซ้ำข้ามเบอร์ได้เหมือนเดิม
  - ป้ายใบละชิ้น (label_scope = 'unit') → 1 ชิ้น อยู่ได้บั้งเดียว
  - ทุกล็อต: ทุกป้ายรวมกันทุกบั้ง ≤ จำนวนของล็อต · ป้ายเก่าไม่รู้ชนิด = คุมระดับล็อตอย่างเดียว (ป้ายเดียวใส่หลายชิ้นได้)
  - เอาออก (✕) / ลบบั้ง = โควตาคืน
  - ออนไลน์ชน = ไม่บันทึกทั้งรอบ · คิวออฟไลน์ (p_partial) = บันทึกตัวที่ไม่ชน + ตัวที่ชนลงรายการให้ออฟฟิศ (sync_dead_letter)
ยิงผ่านเว็บ / Supabase ในเครื่องเหมือนแท็บเล็ต (fixture api) · ข้อมูลจำลองทั้งหมด (PYT-) ลบเมื่อจบ
"""
import json
import uuid
from datetime import datetime, timezone

import pytest
from conftest import one, q
from test_30_multi_station import _par, _release, api  # noqa: F401 — fixture ใช้ร่วม
from test_32_station_more import _kind, asm  # noqa: F401

pytestmark = pytest.mark.db
P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression


def _pack(st, box, children, client=None, partial=None):
    """children = [(qr, qty)] · partial=None = ไม่ส่งพารามิเตอร์ (เหมือนเว็บรุ่นก่อน)"""
    p = {"p_token": st["token"], "p_parent_qr": box, "p_parent_qty": 0,
         "p_children": [{"qr": c, "qty": n} for c, n in children], "p_operation_id": st["op"],
         "p_client_id": client or str(uuid.uuid4()), "p_recorded_at": datetime.now(timezone.utc).isoformat()}
    if partial is not None:
        p["p_partial"] = partial
    return p


def _boxes(db, actors, project, code, n):
    qrs = _release(db, actors, project, code, n)
    _kind(db, project, code, "package")
    return qrs


def _kids(db, actors, project, code, n, scope=None):
    qrs = _release(db, actors, project, code, n)
    if scope:
        db.execute("update releases set label_scope=%s where part_master_id = (select id from part_master where project_id=%s and part_no=%s)",
                   (scope, project, code))
    return qrs


def _in_boxes(db, child_qr):
    return int(one(db, """select coalesce(sum(greatest(l.qty,1)),0) from assembly_links l
                          join part_units c on c.id = l.child_unit_id where c.qr_code = %s""", (child_qr,)))


def _uid(db, qr):
    return str(one(db, "select id from part_units where qr_code = %s", (qr,)))


@N
def test_pq_001_unit_label_one_box_only(db, actors, project, asm, api):
    """ป้ายใบละชิ้น: บั้ง 1 ผ่าน · บั้ง 2 = child_in_other_box + บอกบั้งเดิม / เครื่อง / เวลา · ไม่บันทึก"""
    st = asm[3]
    b = _boxes(db, actors, project, "PYT-PQB1", 2)
    k = _kids(db, actors, project, "PYT-PQK1", 2, scope="unit")
    assert api("record_assembly_batch", _pack(st, b[0], [(k[0], 1)]))["ok"]
    r = api("record_assembly_batch", _pack(st, b[1], [(k[0], 1), (k[1], 1)]))
    assert r["ok"] is False and r["reason"] == "child_in_other_box", r
    assert [c["qr"] for c in r["conflicts"]] == [k[0]]                        # ชนแค่ตัวเดียว · บอกครบทุกตัวที่ชน
    h = r["conflicts"][0]["holders"]
    assert len(h) == 1 and h[0]["box"] == "PYT-PQB1" and h[0]["box_qr"] == b[0] and h[0]["machine"] == st["code"] and h[0]["at"]
    assert _in_boxes(db, k[0]) == 1 and _in_boxes(db, k[1]) == 0              # ออนไลน์ชน = ไม่บันทึกทั้งรอบ (ตัวที่ไม่ชนก็ไม่ลง)
    assert not one(db, "select count(*) from sync_dead_letter where qr = %s", (k[0],))   # ออนไลน์ ไม่ลงรายการออฟฟิศ


@N
def test_pq_002_unit_label_same_box_twice(db, actors, project, asm, api):
    """ป้ายใบละชิ้นใส่บั้งเดิมซ้ำ / ใส่ 2 ชิ้น = child_over_qty (เหลือ 0)"""
    st = asm[3]
    b = _boxes(db, actors, project, "PYT-PQB2", 1)
    k = _kids(db, actors, project, "PYT-PQK2", 2, scope="unit")
    r = api("record_assembly_batch", _pack(st, b[0], [(k[0], 2)]))
    assert r["ok"] is False and r["reason"] == "child_over_qty" and r["conflicts"][0]["remain"] == 1, r
    assert api("record_assembly_batch", _pack(st, b[0], [(k[0], 1)]))["ok"]
    r = api("record_assembly_batch", _pack(st, b[0], [(k[0], 1)]))
    assert r["ok"] is False and r["reason"] == "child_over_qty" and r["conflicts"][0]["remain"] == 0, r
    assert _in_boxes(db, k[0]) == 1


@P
def test_pq_003_lot_split_across_boxes_then_full(db, actors, project, asm, api):
    """ป้ายไม่รู้ชนิด (ข้อมูลเก่า) ล็อต 5: ป้ายเดียวใส่ 3 ชิ้น (หน้างานทำแบบนี้) + อีกป้าย 2 ชิ้นอีกบั้ง ผ่าน · ชิ้นที่ 6 = เกิน"""
    st = asm[3]
    b = _boxes(db, actors, project, "PYT-PQB3", 3)
    k = _kids(db, actors, project, "PYT-PQK3", 5)
    assert api("record_assembly_batch", _pack(st, b[0], [(k[0], 3)]))["ok"]
    assert api("record_assembly_batch", _pack(st, b[1], [(k[1], 2)]))["ok"]
    r = api("record_assembly_batch", _pack(st, b[2], [(k[2], 1)]))
    assert r["ok"] is False and r["reason"] == "child_over_qty", r
    c = r["conflicts"][0]
    assert (c["lot_qty"], c["lot_packed"], c["remain"]) == (5, 5, 0), c
    r = api("record_assembly_batch", _pack(st, b[2], [(k[0], 1)]))             # ป้ายที่อยู่บั้งอื่น + ล็อตเต็ม → บอกว่าอยู่บั้งไหน
    assert r["ok"] is False and r["reason"] == "child_in_other_box" and r["conflicts"][0]["holders"][0]["box_qr"] == b[0], r
    # 2 ป้ายในรอบเดียวกัน รวมกันเกินที่เหลือ → นับรวมในรอบด้วย
    k2 = _kids(db, actors, project, "PYT-PQK3B", 3)
    r = api("record_assembly_batch", _pack(st, b[2], [(k2[0], 2), (k2[1], 2)]))
    assert r["ok"] is False and [x["qr"] for x in r["conflicts"]] == [k2[1]] and r["conflicts"][0]["remain"] == 1, r


@P
def test_pq_004_remove_and_delete_box_return_quota(db, actors, project, asm, api):
    """เอาออกจากบั้ง (✕) → โควตาคืน ใส่บั้งใหม่ได้ · ลบบั้งทั้งบั้ง → โควตาคืน"""
    st = asm[3]
    b = _boxes(db, actors, project, "PYT-PQB4", 3)
    k = _kids(db, actors, project, "PYT-PQK4", 2, scope="unit")
    assert api("record_assembly_batch", _pack(st, b[0], [(k[0], 1)]))["ok"]
    assert not api("record_assembly_batch", _pack(st, b[1], [(k[0], 1)]))["ok"]
    rm = api("remove_assembly_child", {"p_token": st["token"], "p_parent_unit_id": _uid(db, b[0]), "p_child_unit_id": _uid(db, k[0])})
    assert rm["ok"] and rm["removed"] == 1, rm
    assert api("record_assembly_batch", _pack(st, b[1], [(k[0], 1)]))["ok"]   # ย้ายบั้ง = เอาออก + ใส่ใหม่
    assert _in_boxes(db, k[0]) == 1
    db.execute("delete from part_units where qr_code = %s", (b[1],))             # ลบบั้ง (cascade ลิงก์ / ประวัติรอบ)
    assert _in_boxes(db, k[0]) == 0
    assert api("record_assembly_batch", _pack(st, b[2], [(k[0], 1)]))["ok"]


@R
def test_pq_005_two_stations_same_label_at_once(db, actors, project, asm, api):
    """2 เครื่องใส่ป้ายใบละชิ้นตัวเดียวกัน คนละบั้ง พร้อมกัน 20 รอบ → ผ่านรอบละ 1 เครื่องพอดี (ไม่มีอยู่ 2 บั้ง)"""
    s1, s2 = asm[0], asm[3]
    b = _boxes(db, actors, project, "PYT-PQB5", 2)
    k = _kids(db, actors, project, "PYT-PQK5", 20, scope="unit")
    for qr in k:
        res = _par(lambda p: api("record_assembly_batch", p), [_pack(s1, b[0], [(qr, 1)]), _pack(s2, b[1], [(qr, 1)])], workers=2)
        assert sorted(bool(r.get("ok")) for r in res) == [False, True], json.dumps(res, ensure_ascii=True)[:400]
        assert next(r for r in res if not r.get("ok"))["reason"] == "child_in_other_box"
        assert _in_boxes(db, qr) == 1


@R
def test_pq_006_reverse_order_no_deadlock(db, actors, project, asm, api):
    """2 เครื่องใส่ลูกชุดเดียวกัน ลำดับกลับกัน คนละบั้ง พร้อมกัน 25 รอบ → ไม่มี deadlock / error · ยอดครบ"""
    s1, s2 = asm[0], asm[3]
    b = _boxes(db, actors, project, "PYT-PQB6", 2)
    k = _kids(db, actors, project, "PYT-PQK6", 300)[:6]                          # ล็อต 300 — 25 รอบ × 2 × 6 = 300 พอดี
    for _ in range(25):
        res = _par(lambda p: api("record_assembly_batch", p),
                   [_pack(s1, b[0], [(c, 1) for c in k]), _pack(s2, b[1], [(c, 1) for c in reversed(k)])], workers=2)
        assert all(r.get("ok") for r in res), json.dumps(res, ensure_ascii=True)[:400]
    assert sum(_in_boxes(db, c) for c in k) == 300
    r = api("record_assembly_batch", _pack(s1, b[0], [(k[0], 1)]))              # ล็อตเต็มพอดี → ชิ้นต่อไปเกิน
    assert r["ok"] is False and r["reason"] in ("child_over_qty", "child_in_other_box"), r


@R
def test_pq_007_offline_partial_records_rest_and_reports(db, actors, project, asm, api):
    """คิวออฟไลน์ (p_partial): ตัวที่ไม่ชนบันทึก · ตัวที่ชนลงรายการออฟฟิศพร้อมบั้งเดิม · ส่งซ้ำไม่ซ้ำ
       · ทุกตัวชน = ok:false + reported (เครื่องเอาออกจากคิวได้ ไม่วนส่ง)"""
    s1, s2 = asm[0], asm[3]
    b = _boxes(db, actors, project, "PYT-PQB7", 3)
    k = _kids(db, actors, project, "PYT-PQK7", 3, scope="unit")
    assert api("record_assembly_batch", _pack(s1, b[0], [(k[0], 1)]))["ok"]
    cid = str(uuid.uuid4())
    job = _pack(s2, b[1], [(k[0], 1), (k[1], 1)], client=cid, partial=True)
    for i in range(3):                                                            # ส่งซ้ำ 3 รอบ (คำตอบหาย / เน็ตกระพริบ)
        r = api("record_assembly_batch", job)
        assert r["ok"] is True, r
        if i == 0:
            assert r["added"] == 1 and r["reported"] is True and [c["qr"] for c in r["conflicts"]] == [k[0]], r
        else:
            assert r.get("deduped") is True, r
    assert _in_boxes(db, k[0]) == 1 and _in_boxes(db, k[1]) == 1
    rows = q(db, "select qid, reason, machine_id::text, detail from sync_dead_letter where qr = %s", (k[0],))
    assert len(rows) == 1, rows
    qid, reason, mid, det = rows[0]
    assert qid == f"{cid}:{k[0]}" and reason == "child_in_other_box" and mid == s2["machine"]
    assert det["type"] == "pack_conflict" and det["box"] == "PYT-PQB7" and det["parent_qr"] == b[1] and det["holders"][0]["box_qr"] == b[0]
    # ทุกตัวชน
    job2 = _pack(s2, b[2], [(k[0], 1), (k[1], 1)], partial=True)
    for _ in range(2):
        r = api("record_assembly_batch", job2)
        assert r["ok"] is False and r["reported"] is True and len(r["conflicts"]) == 2, r
    assert one(db, "select count(*) from sync_dead_letter where qid like %s", (job2["p_client_id"] + ":%",)) == 2
    assert _in_boxes(db, k[0]) == 1 and _in_boxes(db, k[1]) == 1
    assert not one(db, "select count(*) from assembly_batches where client_id = %s", (job2["p_client_id"],))


@P
def test_pq_008_non_box_parents_unchanged(db, actors, project, asm, api):
    """ซับ / แผง ไม่ถูกคุม: ป้ายใบละชิ้นตัวเดียวกันใส่ซับ 2 ตัวได้ (เหมือนเดิม) · ส่ง client_id เดิมซ้ำ = deduped"""
    st = asm[0]
    subs = _release(db, actors, project, "PYT-PQS8", 2); _kind(db, project, "PYT-PQS8", "subassembly")
    k = _kids(db, actors, project, "PYT-PQK8", 1, scope="unit")
    job = _pack(st, subs[0], [(k[0], 1)])
    assert api("record_assembly_batch", job)["ok"]
    assert api("record_assembly_batch", job).get("deduped") is True
    assert api("record_assembly_batch", _pack(st, subs[1], [(k[0], 1)]))["ok"]
    assert _in_boxes(db, k[0]) == 2


@R
def test_pq_009_old_web_signature_still_works(db, actors, project, asm, api):
    """เว็บรุ่นก่อน (go-live-sec-1) เรียกแบบ 7 พารามิเตอร์ ไม่มี p_partial → ได้กติกาแบบออนไลน์ · ฟังก์ชันตัวเก่าถูกลบ (ไม่มี 2 ตัวชื่อซ้ำ)"""
    assert one(db, "select count(*) from pg_proc where proname = 'record_assembly_batch' and pronamespace = 'public'::regnamespace") == 1
    st = asm[3]
    b = _boxes(db, actors, project, "PYT-PQB9", 2)
    k = _kids(db, actors, project, "PYT-PQK9", 1, scope="unit")
    assert api("record_assembly_batch", _pack(st, b[0], [(k[0], 1)]))["ok"]
    r = api("record_assembly_batch", _pack(st, b[1], [(k[0], 1)]))
    assert r["ok"] is False and r["reason"] == "child_in_other_box" and "reported" not in r


def _web():
    """เว็บ dev ในเครื่อง — ลองตามลำดับเดียวกับ scripts/look.mjs (LOOK_URL / LAN_URL ก่อน แล้ว https/http 5173 · 5174 · 5175)"""
    import os
    import ssl
    import urllib.request
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
    cands = [os.environ.get("LOOK_URL"), os.environ.get("LAN_URL"), "https://localhost:5173", "http://localhost:5173",
             "https://localhost:5174", "http://localhost:5175"]
    for url in [c for c in cands if c]:
        try:
            urllib.request.urlopen(url + "/src/supabase.js", timeout=5, context=ctx if url.startswith("https") else None).read(64)
            return url
        except Exception:  # noqa: BLE001
            continue
    return None


def _tablets(job):
    import subprocess
    import tempfile
    from pathlib import Path
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as f:
        json.dump(job, f)
    try:
        r = subprocess.run(["node", str(Path(__file__).with_name("queue_browser.mjs")), f.name], capture_output=True, text=True, encoding="utf-8", timeout=180)
    finally:
        Path(f.name).unlink(missing_ok=True)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), res.get("error") or r.stderr[-800:]
    return res["out"]


def _session(db, st):
    emp, code, name = q(db, "select e.id::text, e.code, e.name from sessions s join employees e on e.id = s.employee_id where s.token = %s::uuid", (st["token"],))[0]
    return {"token": st["token"], "id": emp, "code": code, "name": name, "role": "operator", "machine": {"id": st["machine"], "code": st["code"]}}


@R
def test_pq_010_two_tablets_offline_real_queue(db, actors, project, asm):
    """คิวจริงของแอป (src/supabase.js) บน 2 แท็บเล็ต: ออฟไลน์ทั้งคู่ แพ็กป้ายใบละชิ้นตัวเดียวกันคนละบั้ง แล้วต่อเน็ต
       → เครื่องแรกได้ · เครื่องที่ 2: ชิ้นที่ชนลงรายการออฟฟิศ + ชิ้นอื่นในรอบเดียวกันบันทึก · คิวว่าง (ไม่ค้าง ไม่วน)
         ไม่เข้า "ซิงค์ไม่สำเร็จ" · งานถัดไปในคิวซิงค์ต่อได้ · รอบที่ชนทั้งรอบก็ออกจากคิว"""
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสคิวผ่านเว็บ")
    s1, s2 = asm[0], asm[3]
    b = _boxes(db, actors, project, "PYT-PQB10", 3)
    k = _kids(db, actors, project, "PYT-PQK10", 5, scope="unit")
    def batch(st, box, kids):
        return {"parentQr": box, "children": [{"qr": c, "qty": 1} for c in kids], "parentQty": 0, "operationId": st["op"]}
    out = _tablets({"base": base, "devices": [{"session": _session(db, s1)}, {"session": _session(db, s2)}], "steps": [
        {"dev": 0, "op": "offline"}, {"dev": 1, "op": "offline"},
        {"dev": 0, "op": "batch", "args": batch(s1, b[0], [k[0], k[1]])},
        {"dev": 1, "op": "batch", "args": batch(s2, b[1], [k[0], k[2]])},        # k0 ชน
        {"dev": 1, "op": "batch", "args": batch(s2, b[2], [k[1]])},              # ชนทั้งรอบ (k1 อยู่บั้ง 0)
        {"dev": 1, "op": "batch", "args": batch(s2, b[2], [k[3]])},              # งานถัดไป ต้องซิงค์ได้
        {"dev": 0, "op": "state"}, {"dev": 1, "op": "state"},
        {"dev": 0, "op": "online"}, {"dev": 0, "op": "flush"},
        {"dev": 1, "op": "online"}, {"dev": 1, "op": "flush"},
        {"dev": 0, "op": "state"}, {"dev": 1, "op": "state"},
        {"dev": 1, "op": "ack"}, {"dev": 1, "op": "state"},                    # กด "รับทราบ" บนแท็บเล็ต
    ]})
    st = [o["r"] for o in out if o["op"] == "state"]
    batches = [o["r"] for o in out if o["op"] == "batch"]
    assert all(r.get("queued") for r in batches), batches                     # ออฟไลน์ = เข้าคิวทุกงาน
    assert (st[0]["queue"], st[1]["queue"]) == (1, 3), st
    flushed = [o["r"] for o in out if o["op"] == "flush"]
    assert all(n > 0 for n in flushed), flushed                               # คิวว่างภายใน 10 วิ (ไม่ค้าง)
    a, bb = st[2], st[3]
    assert a["queue"] == 0 and a["rejected"] == [] and a["conflicts"] == []
    assert bb["queue"] == 0 and bb["rejected"] == [], bb                      # ไม่เข้า "ซิงค์ไม่สำเร็จ" (ไม่มีปุ่มลองใหม่วนส่ง)
    assert sorted(c["qr"] for c in bb["conflicts"]) == sorted([k[0], k[1]]), bb
    assert all(c["reason"] == "child_in_other_box" and c["holder"] == "PYT-PQB10" for c in bb["conflicts"]), bb
    assert _in_boxes(db, k[0]) == 1 and _in_boxes(db, k[1]) == 1 and _in_boxes(db, k[2]) == 1 and _in_boxes(db, k[3]) == 1
    box_of = dict(q(db, """select c.qr_code, p.qr_code from assembly_links l join part_units c on c.id = l.child_unit_id
                          join part_units p on p.id = l.parent_unit_id where c.qr_code = any(%s)""", (k[:4],)))
    assert box_of == {k[0]: b[0], k[1]: b[0], k[2]: b[1], k[3]: b[2]}, box_of
    rows = q(db, "select qr, reason, machine_id::text from sync_dead_letter where qr = any(%s) and resolved_at is null", ([k[0], k[1]],))
    assert sorted(r[0] for r in rows) == sorted([k[0], k[1]]) and {r[2] for r in rows} == {s2["machine"]}, rows
    # "รับทราบ" บนแท็บเล็ต = ล้างแค่รายการในเครื่อง · รายการฝั่งออฟฟิศยังเปิดอยู่ (ไม่มี resolved_at)
    assert st[4]["conflicts"] == [] and st[4]["queue"] == 0, st[4]
    assert one(db, "select count(*) from sync_dead_letter where qr = any(%s) and resolved_at is null", ([k[0], k[1]],)) == 2


def _old_web_module():
    """โค้ดคิวของเว็บที่แช่แข็ง (tag go-live-sec-1) ไว้ใน .sim/old-web (ไม่ขึ้น git) — dev server เสิร์ฟให้ import ได้"""
    import shutil
    import subprocess
    from pathlib import Path
    root = Path(__file__).resolve().parent.parent
    git = shutil.which("git")
    if not git or subprocess.run([git, "rev-parse", "-q", "--verify", "refs/tags/go-live-sec-1"], cwd=root, capture_output=True).returncode:
        pytest.skip("ไม่มี tag go-live-sec-1")
    out = root / ".sim" / "old-web" / "go-live-sec-1"
    out.mkdir(parents=True, exist_ok=True)
    for f in ("supabase.js", "offline.js"):
        (out / f).write_bytes(subprocess.run([git, "show", f"go-live-sec-1:src/{f}"], cwd=root, capture_output=True, check=True).stdout)
    return "/.sim/old-web/go-live-sec-1/supabase.js"


@R
def test_pq_011_rollback_frozen_web_writes_on_batch3_db(db, actors, project, asm):
    """ถอยกลับ: โค้ดของเว็บที่แช่แข็ง (go-live-sec-1 · เรียก record_assembly_batch 7 อาร์กิวเมนต์ ไม่มี p_partial) บนฐานหลังชุด 3
       → แพ็กออนไลน์ได้ · คิวออฟไลน์ส่งได้ · ชนกฎใหม่ = ถูกปฏิเสธทั้งรอบ (ไม่บันทึกเกิน) แบบเดิมของเว็บนั้น (เข้า "ซิงค์ไม่สำเร็จ" · ไม่ค้างในคิว)"""
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสคิวผ่านเว็บ")
    mod = _old_web_module()
    s1, s2 = asm[0], asm[3]
    b = _boxes(db, actors, project, "PYT-PQB11", 3)
    k = _kids(db, actors, project, "PYT-PQK11", 4, scope="unit")
    def batch(st, box, kids):
        return {"parentQr": box, "children": [{"qr": c, "qty": 1} for c in kids], "parentQty": 0, "operationId": st["op"]}
    out = _tablets({"base": base, "mod": mod, "devices": [{"session": _session(db, s1)}, {"session": _session(db, s2)}], "steps": [
        {"dev": 0, "op": "batch", "args": batch(s1, b[0], [k[0]])},             # ออนไลน์ ผ่าน
        {"dev": 1, "op": "batch", "args": batch(s2, b[1], [k[0], k[1]])},       # ออนไลน์ ชน → ปฏิเสธทั้งรอบ
        {"dev": 1, "op": "offline"},
        {"dev": 1, "op": "batch", "args": batch(s2, b[1], [k[2]])},             # ออฟไลน์ เข้าคิว
        {"dev": 1, "op": "batch", "args": batch(s2, b[2], [k[0]])},             # ออฟไลน์ ชน
        {"dev": 1, "op": "online"}, {"dev": 1, "op": "flush"}, {"dev": 1, "op": "state"},
    ]})
    r = [o["r"] for o in out if o["op"] == "batch"]
    assert r[0].get("ok") is True and not r[0].get("queued"), r[0]
    assert r[1].get("ok") is False and r[1].get("reason") == "child_in_other_box", r[1]
    assert r[2].get("queued") and r[3].get("queued"), r
    flushed = [o["r"] for o in out if o["op"] == "flush"][0]
    st = [o["r"] for o in out if o["op"] == "state"][0]
    assert flushed > 0 and st["queue"] == 0, (flushed, st)                    # ไม่ค้างในคิว
    assert st["rejected"] == ["child_in_other_box"], st                       # เว็บเก่า: ชิ้นที่ชนเข้า "ซิงค์ไม่สำเร็จ"
    box_of = dict(q(db, """select c.qr_code, p.qr_code from assembly_links l join part_units c on c.id = l.child_unit_id
                          join part_units p on p.id = l.parent_unit_id where c.qr_code = any(%s)""", (k,)))
    assert box_of == {k[0]: b[0], k[2]: b[1]}, box_of                         # ไม่มีชิ้นไหนอยู่ 2 บั้ง


@N
def test_pq_012_office_resolve_rights(db, actors, project, asm, api):
    """รายการชน: ออฟฟิศดูได้ (list_pack_conflicts) · หน้าเครื่องดูไม่ได้ · กด "✓ จัดการแล้ว" ต้องเป็น admin (ตรวจที่ฐาน)
       · จัดการแล้ว = หายทั้งแถบ Packing List และการ์ด "ซิงค์ไม่สำเร็จ" (แถวเดียวกัน) · anon อ่าน / แก้ตารางตรงๆ ไม่ได้ (RLS)"""
    import urllib.error
    import urllib.request
    from test_30_multi_station import _OPEN, _anon
    s1, s2 = asm[0], asm[3]
    b = _boxes(db, actors, project, "PYT-PQB12", 2)
    k = _kids(db, actors, project, "PYT-PQK12", 1, scope="unit")
    assert api("record_assembly_batch", _pack(s1, b[0], [(k[0], 1)]))["ok"]
    r = api("record_assembly_batch", _pack(s2, b[1], [(k[0], 1)], partial=True))
    assert r["ok"] is False and r["reported"] is True, r
    rid = one(db, "select id from sync_dead_letter where qr = %s and resolved_at is null", (k[0],))
    tok = {role: str(actors.tok[role]) for role in ("admin", "office", "operator")}
    def pack_list(t):
        return [x["qr"] for x in api("list_pack_conflicts", {"p_token": t})]
    assert k[0] in pack_list(tok["office"]) and k[0] in pack_list(tok["admin"])
    for bad in (tok["operator"], s2["token"], str(uuid.uuid4())):                        # หน้าเครื่อง / พนักงาน / token มั่ว
        try:
            res = api("list_pack_conflicts", {"p_token": bad})
            assert not (isinstance(res, list) and any(x.get("qr") == k[0] for x in res)), res
        except urllib.error.HTTPError:
            pass
    for bad in (tok["office"], tok["operator"], s2["token"]):                            # ไม่ใช่ admin = ปิดรายการไม่ได้
        try:
            api("authz_resolve_dead_letter", {"p_token": bad, "p_id": rid})
        except urllib.error.HTTPError:
            pass
        assert one(db, "select resolved_at from sync_dead_letter where id = %s", (rid,)) is None, bad
    # anon key ยิงตารางตรงๆ (ไม่ผ่าน RPC): อ่านไม่เห็น · แก้ไม่ได้
    anon, base = _anon(), api.base
    hdr = {"apikey": anon, "Content-Type": "application/json", "Prefer": "return=representation"}
    with _OPEN.open(urllib.request.Request(f"{base}/rest/v1/sync_dead_letter?id=eq.{rid}&select=id", headers=hdr), timeout=10) as res:
        assert json.loads(res.read() or b"[]") == []
    try:
        with _OPEN.open(urllib.request.Request(f"{base}/rest/v1/sync_dead_letter?id=eq.{rid}", data=b'{"resolved_at":"2026-01-01T00:00:00Z"}',
                                               method="PATCH", headers=hdr), timeout=10) as res:
            assert json.loads(res.read() or b"[]") == []
    except urllib.error.HTTPError:
        pass
    assert one(db, "select resolved_at from sync_dead_letter where id = %s", (rid,)) is None
    # admin กด "✓ จัดการแล้ว" (หน้า Packing List) → หายจากทั้ง 2 ที่
    assert api("authz_resolve_dead_letter", {"p_token": tok["admin"], "p_id": rid})["ok"] is True
    assert k[0] not in pack_list(tok["office"])
    card = api("authz_list_dead_letter", {"p_token": tok["admin"], "p_include_resolved": False})
    assert all(x["id"] != rid for x in card)


@R
def test_pq_013_remove_races_pack_no_deadlock(db, actors, project, asm, api):
    """✕ เอาออกจากบั้ง 1 (เครื่องหนึ่ง) พร้อมกับใส่ชิ้นเดียวกันลงบั้ง 2 (อีกเครื่อง) 20 รอบ
       → ไม่ deadlock / ไม่ error · ชิ้นอยู่ได้มากสุด 1 บั้งเสมอ · ใส่ไม่ได้ = child_in_other_box (เอาออกยังไม่เสร็จ)"""
    s1, s2 = asm[3], asm[0]
    b = _boxes(db, actors, project, "PYT-PQB13", 2)
    k = _kids(db, actors, project, "PYT-PQK13", 20, scope="unit")
    pb0 = _uid(db, b[0])
    ok_after = 0
    for qr in k:
        assert api("record_assembly_batch", _pack(s1, b[0], [(qr, 1)]))["ok"]
        rm = {"p_token": s1["token"], "p_parent_unit_id": pb0, "p_child_unit_id": _uid(db, qr)}
        res = _par(lambda a: api(a[0], a[1]), [("remove_assembly_child", rm), ("record_assembly_batch", _pack(s2, b[1], [(qr, 1)]))], workers=2)
        assert res[0].get("ok") is True, json.dumps(res, ensure_ascii=True)[:400]
        assert res[1].get("ok") is True or res[1].get("reason") == "child_in_other_box", json.dumps(res, ensure_ascii=True)[:400]
        ok_after += bool(res[1].get("ok"))
        assert _in_boxes(db, qr) == (1 if res[1].get("ok") else 0)
    assert 0 <= ok_after <= 20

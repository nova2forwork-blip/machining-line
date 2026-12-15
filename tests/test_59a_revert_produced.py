"""ไฟล์ 45 migration-revert-produced-guard-2026-12-15.sql (correction-log 14 · เจอจากเทส #7 ข้อ 3 · ผู้ใช้อนุมัติ: กฎเดียวกับขาทำ ทุกชนิดป้าย)

เดิม: ย้อน M ที่ "เพิ่มจำนวน" ตรวจแค่ QR ที่เพิ่มยังไม่ถูกสแกน → ป้ายล็อต / ป้ายเก่า สั่ง 3 → +2 → สแกน 5 → ย้อนผ่าน (สั่ง 3 ทำ 5)
      ย้อน Transfer เข้ารีลีสที่มีอยู่แล้ว ลดจำนวนปลายทางต่ำกว่าที่ปลายทางทำไปแล้วได้แบบเดียวกัน
แก้: จำนวนหลังย้อน < _relmod_produced → 'revert_below_produced:<Part>:<ทำแล้ว>' (dry run ได้เหตุผลเดียวกัน · ไม่ย้อนเลยสักรายการ)
ล็อก: ก่อนเริ่มย้อน ล็อกทุกรีลีสที่ M แตะ (ต้นทาง + ปลายทาง) เรียงตาม id
ไฟล์ถอย rollback-revert-produced-guard.sql

ข้อมูลทดสอบสร้างในทรานแซกชันแล้ว rollback (เทสล็อกต้อง commit — ใช้โปรเจกต์ PYT- ลบเองตอนจบ · ตรวจความสะอาดท้ายไฟล์)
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

from conftest import DSN, PREFIX, one, q

pytestmark = pytest.mark.db
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILE45 = "migration-revert-produced-guard-2026-12-15.sql"
ROLLBACK = "rollback-revert-produced-guard.sql"
OLD = "c004a3b96f021c2eeaf3a50f33b5a07c"         # ตัวฐานจริง (ก่อนชุด 3)
SIG = ("p_token text, p_project_id uuid, p_release_order text, p_mode text, p_version text, p_reason text, "
       "p_dry_run boolean, p_doc_date date")
RO = "R-PYT"
AP = "select public.apply_release_modify(%s::text, %s::uuid, %s::text, null::int, 'pytest #7-3', %s::jsonb, null::date)"
RV = "select public.revert_release_modify(%s::text, %s::uuid, %s::text, %s::text, %s::text, 'pytest #7-3', %s::boolean, null::date)"


def _read(name):
    return open(os.path.join(ROOT, name), encoding="utf-8").read().replace("\r\n", "\n")


def _body(name):
    return _read(name).replace("\nbegin;", "\n").replace("\ncommit;", "\n").replace("notify pgrst, 'reload schema';", "")


def _md5(c):
    return one(c, "select md5(replace(prosrc, chr(13), '')) from pg_proc "
                  "where pronamespace = 'public'::regnamespace and proname = 'revert_release_modify'")


def _new_md5():
    return re.search(r"('fn', 'revert_release_modify\(.*?\)', ')([0-9a-f]{32})'", _read("go-live-3-check.sql")).group(2)


def _txn():
    c = psycopg.connect(DSN)
    c.execute("set local lock_timeout = '10s'")
    return c


class P:
    """โปรเจกต์จำลอง 1 ใบ (ล็อต R-PYT) · ขั้นตอน A / B · เครื่อง 1 ตัว (ในทรานแซกชันของผู้เรียก)"""

    def __init__(self, c, commit_code=None):
        self.c = c
        self.code = commit_code or f"{PREFIX}MR-{uuid.uuid4().hex[:6].upper()}"
        self.pid = one(c, "insert into projects(code, name) values(%s, 'pytest modify revert') returning id", (self.code,))
        self.op = [one(c, "insert into operations(name, seq, is_assembly, op_type) values(%s, 993, false, 'machining') returning id",
                       (f"{self.code}-{x}",)) for x in "AB"]
        self.m = one(c, "insert into machines(code, name, active) values(%s, 'pytest mr', true) returning id", (f"{self.code}-M",))
        self.pm, self.u = {}, {}

    def rel(self, part, qty, scope, ro=RO):
        """รีลีสใหม่ · ป้าย qty ใบทุกชนิด (แบบข้อมูลจริง: ล็อต / ป้ายเก่าก็มีป้ายเท่าจำนวน · สแกนล็อต = ป้ายใบแรก + จำนวน)"""
        pn = f"{self.code}-{part}"
        pm = one(self.c, "insert into part_master(project_id, part_no, part_name, unit_weight) values(%s, %s, 'pytest', 2.0) returning id",
                 (self.pid, pn))
        rid = one(self.c, "insert into releases(part_master_id, qty, label_scope, release_order) values(%s, %s, %s, %s) returning id",
                  (pm, qty, scope, ro))
        for i in range(qty):
            self.c.execute("insert into part_units(release_id, part_master_id, unit_no, qr_code, status) values(%s, %s, %s, %s, 'released')",
                           (rid, pm, i + 1, f"{pn}-Q{i + 1}"))
        self.pm[rid] = pm
        return rid

    def units(self, rid):
        return [r[0] for r in q(self.c, "select id from part_units where release_id = %s order by unit_no", (rid,))]

    def rec(self, rid, qty, unit=None, op=0):
        """สแกนตรงลงตาราง (ข้ามด่านสแกน) · unit = ลำดับป้ายในรีลีส · None = ไม่ผูกป้าย"""
        uid = self.units(rid)[unit] if unit is not None else None
        pm = one(self.c, "select part_master_id from releases where id = %s", (rid,))
        self.c.execute("""insert into machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id, quantity, status, recorded_at)
                          values(%s, %s, %s, %s, %s, %s, 'finished', now())""", (self.m, self.op[op], pm, rid, uid, qty))

    def apply(self, tok, items, ro=RO):
        r = one(self.c, AP, (str(tok), self.pid, ro, json.dumps(items)))
        assert r.get("ok"), r
        return r["version"]

    def revert(self, tok, mode, ver, dry=False, ro=RO):
        return one(self.c, RV, (str(tok), self.pid, ro, mode, ver, dry))

    def qty(self, rid):
        return one(self.c, "select qty from releases where id = %s", (rid,))

    def reverted(self):
        return one(self.c, "select count(*) from release_mod_reverts where project_id = %s", (self.pid,))


def _add(rid, n):
    return [{"type": "qty", "dir": "add", "n": n, "release_id": str(rid)}]


def _move(rid, n, to_part, to_ro=None):
    it = {"type": "transfer", "n": n, "release_id": str(rid), "to_part_no": to_part}
    if to_ro:
        it["to_release_order"] = to_ro
    return [it]


def _state(c, p):
    """ค่าที่การย้อนแตะ: จำนวน / ป้าย / M ที่ยังใช้ / ประวัติย้อน / QR ที่ยกเลิก (เทียบก่อน-หลังเมื่อย้อนไม่ผ่าน)"""
    return (q(c, """select r.id, r.qty, r.mod_version, r.mdf_no, r.mod_cancelled_at is null from releases r
                     join part_master pm on pm.id = r.part_master_id where pm.project_id = %s order by r.id""", (p.pid,)),
            q(c, """select pu.qr_code, pu.release_id, pu.status from part_units pu
                     join part_master pm on pm.id = pu.part_master_id where pm.project_id = %s order by 1""", (p.pid,)),
            p.reverted(),
            one(c, "select count(*) from release_cancelled_qr where part_no like %s", (p.code + "%",)))


def _blocked(c, p, tok, ver, part, made, mode="cancel"):
    """ย้อนไม่ผ่านด้วย revert_below_produced (dry run ก็เหมือนกัน) · ไม่มีอะไรเปลี่ยน"""
    before = _state(c, p)
    for dry in (True, False):
        r = p.revert(tok, mode, ver, dry=dry)
        assert r.get("ok") is False and r["reason"] == "revert_below_produced", (dry, r)
        assert r["detail"] == f"revert_below_produced:{part}:{made}", r
    assert _state(c, p) == before


# ── ย้อน "เพิ่มจำนวน" ───────────────────────────────────────────────────────

@pytest.mark.negative
@pytest.mark.parametrize("scope", ["lot", None])
def test_rp_001_add_then_scan_over_then_revert_blocked(scope, actors):
    """ป้ายล็อต / ป้ายเก่า (ไม่มีชนิด): สั่ง 3 → M +2 (5) → สแกน 5 บนป้ายเดิม → ย้อน M ไม่ได้ (dry run เหมือนกัน · ไม่มีอะไรเปลี่ยน)
       สแกนแค่ 3 → ย้อนได้ (จำนวนกลับเป็น 3 · M ไม่ถูกใช้แล้ว)"""
    with _txn() as c:
        p = P(c)
        a = p.rel("A", 3, scope)
        v = p.apply(actors.tok["admin"], _add(a, 2))
        assert p.qty(a) == 5
        p.rec(a, 5, unit=0)
        _blocked(c, p, actors.tok["admin"], v, f"{p.code}-A", 5)
        assert p.qty(a) == 5
        c.execute("update machine_records set quantity = 3 where release_id = %s", (a,))
        r = p.revert(actors.tok["admin"], "cancel", v)
        assert r.get("ok") and p.qty(a) == 3, r
        c.rollback()


@pytest.mark.regression
def test_rp_002_unit_labels_unchanged(actors):
    """ป้ายใบละชิ้น: สแกนป้ายใหม่จาก M → revert_used (เหมือนเดิม) · สแกนแค่ป้ายเดิมครบ 3 → ย้อนได้ ป้ายใหม่ถูกยกเลิก"""
    with _txn() as c:
        p = P(c)
        a = p.rel("A", 3, "unit")
        v = p.apply(actors.tok["admin"], _add(a, 2))
        assert len(p.units(a)) == 5
        c.execute("savepoint s")
        p.rec(a, 1, unit=3)
        r = p.revert(actors.tok["admin"], "cancel", v)
        assert r["reason"] == "revert_used", r
        c.execute("rollback to savepoint s")
        for i in range(3):
            p.rec(a, 1, unit=i)
        r = p.revert(actors.tok["admin"], "cancel", v)
        assert r.get("ok") and r["cancelled_qr"] == 2 and p.qty(a) == 3 and len(p.units(a)) == 3, r
        c.rollback()


@pytest.mark.boundary
def test_rp_003_produced_is_max_per_operation(actors):
    """ยอดที่ทำแล้ว = ขั้นตอนที่ทำมากสุด (ไม่ใช่รวมทุกขั้นตอน) · ชิ้นที่ไม่ใช่ 'released' (ประกอบแล้ว) นับด้วย
       ขั้นตอน A 3 + B 3 → ย้อนกลับ 3 ได้ · B 4 → ไม่ได้ (ทำแล้ว 4)"""
    with _txn() as c:
        p = P(c)
        a = p.rel("A", 3, "lot")
        v = p.apply(actors.tok["admin"], _add(a, 2))
        p.rec(a, 3, unit=0, op=0)
        p.rec(a, 3, unit=0, op=1)
        r = p.revert(actors.tok["admin"], "cancel", v, dry=True)
        assert r.get("ok") and r.get("dry_run"), r
        p.rec(a, 1, unit=0, op=1)
        _blocked(c, p, actors.tok["admin"], v, f"{p.code}-A", 4)
        c.rollback()
    with _txn() as c:
        p = P(c)
        a = p.rel("A", 1, None)
        b = p.rel("B", 2, "unit")
        v = p.apply(actors.tok["admin"], _add(a, 1) + _add(b, 1))
        c.execute("update part_units set status = 'finished' where release_id = %s and unit_no <= 2", (b,))
        r = p.revert(actors.tok["admin"], "cancel", v)
        assert r.get("ok"), r                                        # B: ประกอบแล้ว 2 = จำนวนเดิม 2
        assert (p.qty(a), p.qty(b)) == (1, 2)
        c.rollback()


@pytest.mark.negative
def test_rp_004_rollback_mode_all_or_nothing(actors):
    """ย้อนกลับหลาย M (rollback ไป M-000): M ล่าสุดย้อนได้ แต่ M แรกติดยอดที่ทำแล้ว → ไม่ย้อนเลยสักตัว"""
    with _txn() as c:
        p = P(c)
        a = p.rel("A", 3, "lot")
        b = p.rel("B", 2, "lot")
        p.apply(actors.tok["admin"], _add(a, 2))
        p.apply(actors.tok["admin"], _add(b, 1))
        p.rec(a, 4, unit=0)
        _blocked(c, p, actors.tok["admin"], "M-000", f"{p.code}-A", 4, mode="rollback")
        assert (p.qty(a), p.qty(b)) == (5, 3)
        c.execute("update machine_records set quantity = 3 where release_id = %s", (a,))
        r = p.revert(actors.tok["admin"], "rollback", "M-000")
        assert r.get("ok") and len(r["reverted"]) == 2 and (p.qty(a), p.qty(b)) == (3, 2), r
        c.rollback()


# ── ย้อน Transfer ─────────────────────────────────────────────────────────

@pytest.mark.negative
@pytest.mark.parametrize("other_ro", [False, True])
def test_rp_005_transfer_into_existing_release(other_ro, actors):
    """ย้าย 2 จาก A (ป้ายใบละชิ้น 5) เข้า B ที่มีอยู่แล้ว (ป้ายล็อต 3 → 5 · ใบเดียวกัน / คนละใบ)
       B สแกน 5 บนป้ายเดิมของ B → ย้อนไม่ได้ (ทำแล้ว 5 · B จะเหลือ 3) · สแกน 3 → ย้อนได้ ป้ายกลับ A"""
    with _txn() as c:
        p = P(c)
        a = p.rel("A", 5, "unit")
        tro = "R-PYT2" if other_ro else RO
        b = p.rel("B", 3, "lot", ro=tro)
        v = p.apply(actors.tok["admin"], _move(a, 2, f"{p.code}-B", tro))
        assert (p.qty(a), p.qty(b), len(p.units(b))) == (3, 5, 5)
        p.rec(b, 5, unit=0)
        _blocked(c, p, actors.tok["admin"], v, f"{p.code}-B", 5)
        c.execute("update machine_records set quantity = 3 where release_id = %s", (b,))
        r = p.revert(actors.tok["admin"], "cancel", v)
        assert r.get("ok") and r["moved_back"] == 2, r
        assert (p.qty(a), p.qty(b), len(p.units(a)), len(p.units(b))) == (5, 3, 5, 3)
        c.rollback()


@pytest.mark.negative
@pytest.mark.parametrize("scan", ["none", "moved_qr", "lot_qty"])
def test_rp_006_transfer_created_release(scan, actors):
    """ย้ายไปเบอร์ใหม่ (สร้าง Part + รีลีสใหม่) แล้วตั้งเป็นป้ายล็อต:
       ไม่มีสแกน → ย้อนแล้วรีลีส / Part ใหม่ถูกลบ · สแกนป้ายที่ย้ายไป → revert_used · สแกนแบบไม่ผูกป้าย → revert_target_locked
       ติดทั้ง 2 แบบ = รีลีสปลายทางยังอยู่ (ไม่ลบรีลีสที่มีผลผลิต)"""
    with _txn() as c:
        p = P(c)
        a = p.rel("A", 5, "unit")
        v = p.apply(actors.tok["admin"], _move(a, 2, f"{p.code}-NEW"))
        t = one(c, """select r.id from releases r join part_master pm on pm.id = r.part_master_id
                       where pm.project_id = %s and pm.part_no = %s""", (p.pid, f"{p.code}-NEW"))
        c.execute("update releases set label_scope = 'lot' where id = %s", (t,))
        if scan == "moved_qr":
            p.rec(t, 2, unit=0)
        elif scan == "lot_qty":
            p.rec(t, 2)
        r = p.revert(actors.tok["admin"], "cancel", v)
        want = {"none": None, "moved_qr": "revert_used", "lot_qty": "revert_target_locked"}[scan]
        exists = one(c, "select count(*) from releases where id = %s", (t,))
        if want is None:
            assert r.get("ok") and exists == 0 and p.qty(a) == 5, r
            assert one(c, "select count(*) from part_master where project_id = %s and part_no = %s", (p.pid, f"{p.code}-NEW")) == 0
        else:
            assert r["reason"] == want and exists == 1 and p.qty(a) == 3, r
        c.rollback()


# ── ล็อกเรียงตาม id ──────────────────────────────────────────────────────────

def _drop(db, code, tok):
    """ลบโปรเจกต์ทดสอบด้วยทางลบโปรเจกต์ของแอป (ประวัติ Modify ลบตรงไม่ได้ — append-only) แล้วลบเครื่อง / ขั้นตอน"""
    db.execute("set lock_timeout = '20s'")
    pid = one(db, "select id from projects where code = %s", (code,))
    if pid is not None:
        r = one(db, "select public.authz_delete_project(%s, %s)", (str(tok), pid))
        assert one(db, "select count(*) from projects where id = %s", (pid,)) == 0, r
    db.execute("delete from release_cancelled_qr where part_no like %s", (code + "%",))
    db.execute("delete from machines where code like %s", (code + "%",))
    db.execute("delete from operations where name like %s", (code + "%",))


@pytest.mark.regression
def test_rp_007_locks_releases_in_id_order(db, actors):
    """ย้อน Transfer ที่ต้นทาง id มากกว่าปลายทาง: อีกทางถือต้นทางไว้ → การย้อนต้องได้ล็อกปลายทาง (id น้อย) ไปแล้วระหว่างรอ
       (ตัวเดิมล็อกต้นทางก่อน → ปลายทางยังว่าง) · ล็อกแบบ FOR UPDATE (อ่านแบบ FOR SHARE ก็ติด) · ปล่อยแล้วย้อนสำเร็จ"""
    code = f"{PREFIX}MR-{uuid.uuid4().hex[:6].upper()}"
    hold = th = None
    try:
        p = P(db, commit_code=code)
        x = p.rel("X", 5, "unit")
        y = p.rel("Y", 3, "lot")
        src, dst = (x, y) if str(x) > str(y) else (y, x)
        src_qty = p.qty(src)
        p.apply(actors.tok["admin"], _move(src, 2, one(db, "select part_no from part_master where id = (select part_master_id from releases where id = %s)", (dst,))))
        hold = psycopg.connect(DSN)
        hold.execute("select 1 from releases where id = %s for update", (src,))
        res = {}

        def run():
            with psycopg.connect(DSN) as c2:
                res["r"] = one(c2, RV, (str(actors.tok["admin"]), p.pid, RO, "cancel", "M-001", False))
        th = threading.Thread(target=run, daemon=True)
        th.start()
        end, waiting = time.time() + 10, 0
        while time.time() < end and not waiting:
            waiting = one(db, """select count(*) from pg_stat_activity where pid <> %s and cardinality(pg_blocking_pids(pid)) > 0
                                  and query ~ 'revert_release_modify'""", (hold.info.backend_pid,))
            time.sleep(0.05)
        assert waiting == 1
        with psycopg.connect(DSN) as probe:
            probe.execute("set lock_timeout = '200ms'")
            with pytest.raises(psycopg.errors.LockNotAvailable):
                probe.execute("select 1 from releases where id = %s for share", (dst,))   # ถือแบบ FOR UPDATE (FOR SHARE ไม่พอ)
        hold.rollback()
        th.join(15)
        assert res["r"].get("ok"), res
        assert p.qty(src) == src_qty
    finally:
        if hold is not None and not hold.closed:
            hold.rollback()
            hold.close()
        if th is not None:
            th.join(15)
        _drop(db, code, actors.tok["admin"])


# ── หน้าออฟฟิศ / ลายเซ็น / ไฟล์ถอย ────────────────────────────────────────────

@pytest.mark.boundary
def test_rp_008_office_text():
    """เหตุผลใหม่มีข้อความ TH + EN ใน modErrText (App.jsx) แสดง Part + ยอดที่ทำแล้ว · มีใน REVERT_TXT (ย้อนด้วย Ctrl+Z)
       · ทุกเหตุผลที่ revert คืน (ยกเว้นข้อผิดพลาดภายใน) มีข้อความในหน้าออฟฟิศ"""
    app = _read("src/App.jsx")
    i = app.index('case "revert_not_installed"')
    blk = app[app.rfind("switch (res?.reason)", 0, i): app.index("default:", i)]
    m = re.search(r'case "revert_below_produced": return E\(`(.*?)`, `(.*?)`\);', blk)
    assert m and "${a}" in m.group(1) and "${nc(b)}" in m.group(1) and "${a}" in m.group(2) and "${nc(b)}" in m.group(2)
    assert re.search(r"[฀-๿]", m.group(1)) and not re.search(r"[฀-๿]", m.group(2))
    assert re.search(r'revert_below_produced: "[^"]*[฀-๿][^"]*"', _read("src/release/releaseApi.js"))
    codes = set(re.findall(r"raise exception '(\w+):", _read(FILE45))) | set(re.findall(r"'reason', '(\w+)'", _read(FILE45)))
    assert "revert_below_produced" in codes
    missing = sorted(c for c in codes - {"error", "relmod_dry_run", "bad_type", "no_release_order"} if f'case "{c}"' not in blk)
    assert not missing, missing


def test_rp_009_signature_grants_md5(db):
    """ตัวเดียว · ชื่อ / พารามิเตอร์ / security definer / search_path / statement_timeout เดิม · anon / authenticated เรียกได้
       · md5 = แถว fn ใน go-live-3-check · เว็บปัจจุบันและ go-live-sec-1 เรียกด้วยชื่ออาร์กิวเมนต์ชุดเดิม"""
    rows = q(db, """select pg_get_function_identity_arguments(oid), prosecdef, proconfig,
                           has_function_privilege('anon', oid, 'execute'), has_function_privilege('authenticated', oid, 'execute')
                      from pg_proc where pronamespace = 'public'::regnamespace and proname = 'revert_release_modify'""")
    assert rows == [(SIG, True, ["search_path=public", "statement_timeout=20s"], True, True)], rows
    assert _md5(db) == _new_md5()
    for ref in (None, "go-live-sec-1"):
        src = _read("src/supabase.js") if ref is None else subprocess.run(["git", "show", f"{ref}:src/supabase.js"], cwd=ROOT,
                                                                           capture_output=True, text=True, encoding="utf-8").stdout
        i = src.index('supabase.rpc("revert_release_modify"')
        keys = re.findall(r"(p_\w+):", src[i:src.index("});", i)])
        assert keys and all(k in SIG for k in keys), (ref, keys)


def test_rp_010_rollback_rerun_restores_old(db, actors):
    """ในทรานแซกชัน: ไฟล์ 45 รันซ้ำได้ · ไฟล์ถอยรัน 2 รอบ → md5 ตัวฐานจริง (กลับไปย้อนผ่านแบบเดิมจริง) · ไฟล์ถอยมีแค่ create or replace"""
    rb = _body(ROLLBACK)
    assert _read(ROLLBACK).count("\nbegin;") == 1 and _read(ROLLBACK).count("\ncommit;") == 1
    outside = re.sub(r"(?s)\$function\$.*?\$function\$", "", rb)
    assert not re.search(r"(?im)^\s*(alter|delete|drop|truncate|update|insert|grant|revoke)\b", outside)
    new = _new_md5()
    with _txn() as c:
        c.execute(_body(FILE45))
        c.execute(_body(FILE45))
        a = _md5(c)
        c.execute(rb)
        c.execute(rb)
        b = _md5(c)
        p = P(c)
        r1 = p.rel("A", 3, "lot")
        v = p.apply(actors.tok["admin"], _add(r1, 2))
        p.rec(r1, 5, unit=0)
        old_r = p.revert(actors.tok["admin"], "cancel", v)
        c.rollback()
    assert a == new and b == OLD, (a, b)
    assert old_r.get("ok") is True                      # ตัวเดิม: ย้อนผ่าน (บั๊กที่ไฟล์ 45 แก้)
    assert _md5(db) == new


def test_rp_011_rollback_body_matches_production():
    """เนื้อโค้ดในไฟล์ถอย = ตัวฐานจริง (.sim/prod-dump ถ้ามี) · md5 = OLD"""
    import hashlib
    rb = _read(ROLLBACK)
    m = re.search(r"(?s)CREATE OR REPLACE FUNCTION public\.revert_release_modify\(.*?AS \$function\$(.*?)\$function\$", rb)
    assert m and hashlib.md5(m.group(1).encode()).hexdigest() == OLD
    dump = os.path.join(ROOT, ".sim", "prod-dump", "schema.sql")
    if os.path.exists(dump):
        d = open(dump, encoding="utf-8").read().replace("\r\n", "\n")
        mm = re.search(r'CREATE OR REPLACE FUNCTION "public"\."revert_release_modify"\([^$]*?AS \$\$(.*?)\$\$;', d, re.S)
        assert mm and mm.group(1) == m.group(1)


def test_rp_012_no_leftovers(db):
    like = f"{PREFIX}MR-%"
    for t, col in (("projects", "code"), ("machines", "code"), ("operations", "name"), ("part_units", "qr_code"),
                   ("part_master", "part_no"), ("release_cancelled_qr", "part_no")):
        assert one(db, f"select count(*) from {t} where {col} like %s", (like,)) == 0, t

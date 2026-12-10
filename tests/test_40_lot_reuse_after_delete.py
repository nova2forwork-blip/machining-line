"""TC-LREUSE — ลบใบ Release แล้วปล่อยใบใหม่เลขเดิม: ประวัติ Modify ของใบเก่าต้องไม่ติดมากับล็อตใหม่

ที่มา: ผู้ใช้ 2026-12-10 "ลบ p-005 แล้วลงใหม่แล้ว แต่พวก M เก่าๆ ยังอยู่"
- ประวัติ Modify (release_modifications) ผูกกับ "เลขล็อต" และแก้ / ลบไม่ได้ (append-only = หลักฐาน)
- ใบที่จะลบต้องลบล็อตก่อน → ประวัติของเลขล็อตนั้นค้าง · ใบใหม่ปล่อยล็อตเลขเดิม → M ต่อของเก่า (M-008 แทน M-001)
- แก้: เลขล็อตที่มีประวัติ Modify แต่ไม่มีแถวในล็อตแล้ว = ห้ามใช้ซ้ำ · ตัวสร้างล็อตข้ามไปเลขถัดไป (P-005 → P-005.1)
ข้อมูลในเทสเป็นโปรเจกต์ / เบอร์สมมติ (PYT-*)
"""
import json
from pathlib import Path

import pytest

from conftest import jset, one, q

P, R = pytest.mark.positive, pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent


# ── ตัวเลือกเลขล็อต (releaseCore) ──
@P
def test_next_lot_skips_old_lots(js):
    """TC-LREUSE-001 เลขล็อตย่อยที่ติดประวัติเก่า ถูกข้าม"""
    assert js("nextLotNo", "P-005", [], jset(["P-005.1"])) == "P-005.2"
    assert js("nextLotNo", "P-005", [{"no": "P-005.1"}], jset(["P-005.2"])) == "P-005.3"


@P
def test_next_lot_without_skip_unchanged(js):
    """TC-LREUSE-002 ไม่มีเลขติดประวัติ = เหมือนเดิม"""
    assert js("nextLotNo", "P-005", []) == "P-005.1"
    assert js("nextLotNo", "P-005", [{"no": "P-005.1"}, {"no": "P-005.3"}]) == "P-005.2"


@R
def test_first_lot_plain_number_taken_goes_to_sub_lot(js):
    """TC-LREUSE-003 ล็อตแรก = เลขเต็ม (P-005) · เลขเต็มติดประวัติ Modify ของใบที่ลบ → P-005.1"""
    assert js("firstLotNo", "P-005", []) == "P-005"
    assert js("firstLotNo", "P-005", [], jset(["P-005"])) == "P-005.1"
    assert js("firstLotNo", "P-005", [], jset(["P-005", "P-005.1"])) == "P-005.2"
    assert js("firstLotNo", "P-5", [], jset(["P-005"])) == "P-005.1"   # สะกดเลขต่างกัน = เลขเดียวกัน


@R
def test_release_lot_refuses_lot_with_old_mods():
    """TC-LREUSE-004 releaseLot กันเลขล็อตที่ติดประวัติเก่า (กันกรอกเลขเองทับตัวเลือก)"""
    src = (ROOT / "src" / "release" / "releaseApi.js").read_text(encoding="utf-8")
    i = src.index("export async function releaseLot(")
    body = src[i:i + 2500]
    assert "lotHasOldMods(plan.projectId, lotNo)" in body and 'e.code = "old_mods"' in body
    assert "oldModLots, " in src[src.index("export const realReleaseApi"):]


# ── สัญญาณจากฐานข้อมูล: get_release_modify_info ของเลขล็อตที่ใบถูกลบไปแล้ว ──
def _mods(db, pid, lot):
    with db.cursor() as c:
        c.execute("insert into release_modifications(project_id,release_order,version,version_no,kind,reason,snapshot) "
                  "values (%s,%s,'M-000',0,'origin','pytest','[]'::jsonb),(%s,%s,'M-006',6,'modify','pytest',null),(%s,%s,'M-007',7,'modify','pytest',null)",
                  (pid, lot, pid, lot, pid, lot))
    db.commit()


def _drop_mods(db, pid):
    # หลักฐาน Modify ลบไม่ได้ตามปกติ (trigger) — เทสต์เก็บกวาดแถวจำลองของตัวเองแบบข้าม trigger
    with db.cursor() as c:
        c.execute("set session_replication_role = replica")
        c.execute("delete from release_modifications where project_id = %s", (pid,))
        c.execute("set session_replication_role = origin")
    db.commit()


@pytest.mark.db
@R
def test_deleted_lot_history_is_detectable(db, project):
    """TC-LREUSE-005 ล็อตที่ถูกลบ: มีประวัติ (origin + mods) แต่ไม่มีแถว (limits ว่าง) = สัญญาณที่ lotHasOldMods ใช้
    และยืนยันต้นเหตุ: เลข M ถัดไปของเลขล็อตนี้ = ต่อของเก่า (8)"""
    try:
        _mods(db, project, "P-905")
        info = one(db, "select public.get_release_modify_info(%s,%s)", (project, "P-905"))
        info = info if isinstance(info, dict) else json.loads(info)
        assert info["origin"] and len(info["mods"]) == 2
        assert info["limits"] == {}
        assert info["next_no"] == 8
        fresh = one(db, "select public.get_release_modify_info(%s,%s)", (project, "P-905.1"))
        fresh = fresh if isinstance(fresh, dict) else json.loads(fresh)
        assert fresh["origin"] is None and fresh["mods"] == [] and fresh["next_no"] == 1
    finally:
        _drop_mods(db, project)
    assert not q(db, "select 1 from release_modifications where project_id = %s", (project,))


# ══ migration-name-reuse-2026-12-10.sql — ช่องโหว่ "ผูกด้วยชื่อ / เลข" ที่ SIM5 / SIM6 ยืนยัน ══
def _need(db, fn):
    from conftest import has_fn
    if not has_fn(db, fn):
        pytest.skip("ยังไม่ได้รัน migration-name-reuse-2026-12-10.sql")


PK_SAVE = "select public.packing_save(%s,%s,%s::jsonb,%s::jsonb,%s,%s,%s::jsonb)"
CHECKED = "select public.create_release_batch_checked(%s,%s,%s,now(),%s,%s,%s::jsonb,%s,%s::jsonb)"
PLAN_SAVE = "select public.release_plan_save(%s,%s,%s,%s::jsonb,%s,%s)"
STATUS = "select public.release_plan_set_status(%s,%s,%s,%s)"
RESTORE = "select public.release_plan_restore(%s,%s)"


def _box(no, **k):
    return {"box_no": no, "kind": "loose", "title": "T", "location": "", "level": "", "ship": "#S1", "cntr": "CNTR-1",
            "items": [{"item": "PYT-A1", "qty": 1}], **k}


def _pk(db, tok, pid, boxes):
    return one(db, PK_SAVE, (tok, pid, json.dumps(boxes), "[]", "normal", "", "[]"))


def _cp(db, pid):
    return {r[0]: r[1:] for r in q(db, "select bunk_no, container_no, row_no, col_no, len_mm, note from container_plan where project_id=%s", (pid,))}


@pytest.mark.db
@R
def test_box_rename_moves_container_slot(db, actors, project):
    """TC-LREUSE-006 เปลี่ยนเลขกล่อง B-1 → B-2: ตำแหน่ง / ขนาด / หมายเหตุ ย้ายตาม · ไม่เหลือ B-1 ค้าง · กล่อง B-1 ใหม่เริ่มว่าง"""
    _need(db, "_rel_reuse_guard")
    tok = actors.tok["office"]
    assert _pk(db, tok, project, [_box("PYT-B-1")])["ok"] is True
    db.execute("update container_plan set row_no=2, col_no=3, len_mm=6000, note='OLD' where project_id=%s and bunk_no='PYT-B-1'", (project,))
    db.commit()
    b = one(db, "select public.packing_list(%s,%s)", (tok, project))["boxes"][0]
    assert _pk(db, tok, project, [_box("PYT-B-2", id=b["id"], at=b["at"])])["ok"] is True
    cp = _cp(db, project)
    assert "PYT-B-1" not in cp and cp["PYT-B-2"] == ("CNTR-1", 2, 3, 6000, "OLD")
    assert _pk(db, tok, project, [_box("PYT-B-1")])["ok"] is True
    cp = _cp(db, project)
    assert cp["PYT-B-1"][1:] == (None, None, None, None) and cp["PYT-B-2"][1:3] == (2, 3)


def _rel(db, actors, pid, lot, code="PYT-A", qty=1):
    return one(db, CHECKED, (actors.tok["office"], pid, lot, actors.emp["office"], False, json.dumps([{"code": code, "qty": qty}]), lot.split(".")[0], None))


@pytest.mark.db
@R
def test_release_into_lot_with_old_mods_blocked_everywhere(db, actors, project):
    """TC-LREUSE-007 ทุกทางที่สร้างล็อต (create_release_batch*) : เลขล็อตที่ถูกลบหมดแต่มีประวัติ Modify = ถูกกันที่ฐานข้อมูล · เลขใหม่ปล่อยได้"""
    _need(db, "_rel_reuse_guard")
    try:
        _mods(db, project, "P-906")
        with pytest.raises(Exception, match="lot_has_old_mods"):
            _rel(db, actors, project, "P-906")
        db.rollback()
        r = _rel(db, actors, project, "P-906.1")
        assert r and (not isinstance(r, dict) or r.get("ok", True) is not False)
    finally:
        db.rollback()
        _drop_mods(db, project)


@pytest.mark.db
@R
def test_restore_refused_when_new_lots_appeared(db, actors, project):
    """TC-LREUSE-008 ลบใบ (ไม่มีล็อต) → ใบใหม่เลขเดิมปล่อยล็อต → ลบใบใหม่แบบเก็บล็อต → กู้ใบเก่า = ไม่ให้กู้ (lots_changed) · ล็อตเดิมของใบเองกู้ได้ตามปกติ"""
    _need(db, "_plan_lot_nos")
    off, adm = actors.tok["office"], actors.tok["admin"]
    old = one(db, PLAN_SAVE, (off, project, "P-907", json.dumps({"ro": "P-907"}), None, None))
    assert one(db, STATUS, (adm, old["id"], "cancelled", False))["ok"] is True
    new = one(db, PLAN_SAVE, (off, project, "P-907", json.dumps({"ro": "P-907"}), None, None))
    _rel(db, actors, project, "P-907.1")
    assert one(db, STATUS, (adm, new["id"], "cancelled", True))["ok"] is True
    r = one(db, RESTORE, (adm, old["id"]))
    assert (r["ok"], r["reason"], r["lots"]) == (False, "lots_changed", ["P-907.1"])
    r = one(db, RESTORE, (adm, new["id"]))                     # ใบที่เป็นเจ้าของล็อตนั้นเอง กู้ได้
    assert r["ok"] is True
    assert one(db, "select plan ? '_delLots' from release_plans where id=%s", (new["id"],)) is False


@pytest.mark.db
@R
def test_delete_project_clears_modify_history(db, actors):
    """TC-LREUSE-009 ลบโปรเจค → ประวัติ Modify ของโปรเจคนั้นหาย (เดิมค้างถาวร) · ของโปรเจคอื่นยังลบตรงๆ ไม่ได้"""
    _need(db, "_relmod_purging")
    import secrets
    from conftest import PREFIX
    pid = one(db, "insert into projects(code,name) values(%s,%s) returning id", (f"{PREFIX}{secrets.token_hex(3).upper()}", "pytest"))
    keep = one(db, "insert into projects(code,name) values(%s,%s) returning id", (f"{PREFIX}{secrets.token_hex(3).upper()}", "pytest"))
    db.commit()
    try:
        _mods(db, pid, "P-908")
        _mods(db, keep, "P-908")
        one(db, "select public.authz_delete_project(%s,%s)", (actors.tok["admin"], pid))
        db.commit()
        assert not q(db, "select 1 from release_modifications where project_id=%s", (pid,))
        with pytest.raises(Exception, match="append-only"):
            db.execute("delete from release_modifications where project_id=%s", (keep,))
        db.rollback()
        assert len(q(db, "select 1 from release_modifications where project_id=%s", (keep,))) == 3
    finally:
        db.rollback()
        _drop_mods(db, pid)
        _drop_mods(db, keep)
        db.execute("delete from projects where id in (%s,%s)", (pid, keep))
        db.commit()


@pytest.mark.db
@R
def test_project_code_case_and_space_duplicate_blocked(db, project):
    """TC-LREUSE-010 รหัสโปรเจคต่างแค่ตัวพิมพ์ / ช่องว่าง = ซ้ำ (23505 → แอปแสดง "มีอยู่แล้ว") · ช่องว่างหัวท้ายถูกตัด"""
    _need(db, "_project_code_guard")
    code = one(db, "select code from projects where id=%s", (project,))
    for dup in [code.lower(), f" {code} ", code.replace("-", "- ")]:
        with pytest.raises(Exception) as e:
            db.execute("insert into projects(code,name) values(%s,'pytest')", (dup,))
        assert getattr(e.value, "sqlstate", "") == "23505"
        db.rollback()


@R
def test_normalize_ro_en_dash(js):
    """TC-LREUSE-011 เลขใบพิมพ์ขีดยาว (– จาก Word / Excel) = ขีดธรรมดา"""
    assert js("normalizeRO", "P–005") == "P-005"
    assert js("normalizeRO", "p—5") == "P-005"


@pytest.mark.db
@R
def test_delete_plan_moves_modify_history_to_trash(db, actors, project):
    """TC-LREUSE-012 ลบใบ = ประวัติ Modify ของล็อตใบนั้นย้ายไปถังขยะ → ใบใหม่เลขเดิมไม่เห็น (M-001 · ล็อตเลขเต็มได้)
    กู้คืน = ย้ายกลับ (ใบใหม่ต้องถูกลบก่อน) · ลบถาวร = ล้างทิ้ง · ของโปรเจคอื่น / ล็อตอื่นไม่ถูกแตะ"""
    _need(db, "_relmod_trash_lots")
    off, adm = actors.tok["office"], actors.tok["admin"]

    def info(lot):
        r = one(db, "select public.get_release_modify_info(%s,%s)", (project, lot))
        return r if isinstance(r, dict) else json.loads(r)

    try:
        old = one(db, PLAN_SAVE, (off, project, "P-909", json.dumps({"ro": "P-909"}), None, None))
        _mods(db, project, "P-909")                      # ล็อต P-909 เคย Modify แล้วถูกลบล็อตหมด
        _mods(db, project, "P-910")                      # ใบอื่น — ต้องไม่ถูกแตะ
        assert one(db, STATUS, (adm, old["id"], "cancelled", False))["ok"] is True
        assert info("P-909")["mods"] == [] and info("P-909")["next_no"] == 1          # ใบใหม่เลขเดิมเริ่มสะอาด
        assert len(info("P-910")["mods"]) == 2
        assert len(q(db, "select 1 from release_modifications where project_id=%s and release_order=%s", (project, f"P-909#DEL:{old['id']}"))) == 3
        _rel(db, actors, project, "P-909")                                            # ล็อตเลขเต็มปล่อยได้แล้ว
        db.commit()
        # ใบใหม่ยังใช้งาน → กู้ใบเก่าไม่ได้ · ลบใบใหม่ (เก็บล็อต) → ล็อตใหม่ทำให้กู้ไม่ได้ (lots_changed)
        new = one(db, PLAN_SAVE, (off, project, "P-909", json.dumps({"ro": "P-909"}), None, None))
        assert one(db, RESTORE, (adm, old["id"]))["reason"] == "ro_taken"
        assert one(db, STATUS, (adm, new["id"], "cancelled", True))["ok"] is True
        assert one(db, RESTORE, (adm, old["id"]))["reason"] == "lots_changed"
        # ลบถาวรใบเก่า → ประวัติในถังของใบนั้นหาย
        assert one(db, "select public.release_plan_purge(%s,%s)", (adm, old["id"]))["ok"] is True
        assert not q(db, "select 1 from release_modifications where project_id=%s and release_order like %s", (project, "P-909#DEL:%"))
        assert len(info("P-910")["mods"]) == 2
    finally:
        db.rollback()
        _drop_mods(db, project)


@pytest.mark.db
@R
def test_restore_moves_modify_history_back(db, actors, project):
    """TC-LREUSE-013 ลบใบ (ไม่มีใบใหม่) → กู้คืน = ประวัติ Modify กลับมาที่เลขล็อตเดิมครบ"""
    _need(db, "_relmod_trash_lots")
    off, adm = actors.tok["office"], actors.tok["admin"]
    try:
        old = one(db, PLAN_SAVE, (off, project, "P-911", json.dumps({"ro": "P-911"}), None, None))
        _mods(db, project, "P-911.1")
        assert one(db, STATUS, (adm, old["id"], "cancelled", False))["ok"] is True
        assert not q(db, "select 1 from release_modifications where project_id=%s and release_order='P-911.1'", (project,))
        assert one(db, RESTORE, (adm, old["id"]))["ok"] is True
        assert len(q(db, "select 1 from release_modifications where project_id=%s and release_order='P-911.1'", (project,))) == 3
    finally:
        db.rollback()
        _drop_mods(db, project)


# ══ migration-lot-trash-2026-12-10.sql — ล็อตที่ยังไม่มีสแกน ลบแล้วลงถังขยะ ══
DEL_REL = "select public.authz_delete_release(%s,%s)"


def _relq(db, actors, pid, lot, rows, qr=True):
    r = one(db, CHECKED, (actors.tok["office"], pid, lot, actors.emp["office"], qr, json.dumps(rows), lot.split(".")[0], None))
    db.commit()
    return r


def _lot_rows(db, pid, lot):
    return q(db, "select r.id, pm.part_no, r.qty from releases r join part_master pm on pm.id=r.part_master_id where pm.project_id=%s and r.release_order=%s order by pm.part_no", (pid, lot))


def _qrs(db, rid):
    return sorted(x[0] for x in q(db, "select qr_code from part_units where release_id=%s", (rid,)))


def _trash(db, actors, pid):
    r = one(db, "select public.release_trash_list(%s,%s)", (actors.tok["office"], pid))
    return r if isinstance(r, list) else json.loads(r)


@pytest.mark.db
@R
def test_lot_delete_goes_to_trash_and_restores_same_qr(db, actors, project):
    """TC-LREUSE-014 ลบล็อต (ยังไม่สแกน) = ลงถัง · ปล่อยเลขเดิมใหม่ได้ (ประวัติ M ลงถังด้วย) · กู้รุ่นเก่าไม่ได้ระหว่างรุ่นใหม่ยังอยู่
    · ลบรุ่นใหม่แล้วกู้รุ่นเก่า = แถว + QR เดิม + ประวัติ M กลับครบ · สองรุ่นไม่ปนกัน · ลบถาวรได้"""
    _need(db, "release_trash_restore")
    adm = actors.tok["admin"]
    try:
        _relq(db, actors, project, "P-913", [{"code": "PYT-A", "qty": 2}])
        (rid, _, _), = _lot_rows(db, project, "P-913")
        qr_old = _qrs(db, rid)
        assert len(qr_old) == 2
        _mods(db, project, "P-913")
        one(db, DEL_REL, (adm, rid)); db.commit()
        assert _lot_rows(db, project, "P-913") == []
        g, = _trash(db, actors, project)
        assert (g["release_order"], g["closed"], g["qr"], g["mods"], g["taken"]) == ("P-913", True, 2, True, False)
        info = one(db, "select public.get_release_modify_info(%s,%s)", (project, "P-913"))
        info = info if isinstance(info, dict) else json.loads(info)
        assert info["mods"] == [] and info["next_no"] == 1
        _relq(db, actors, project, "P-913", [{"code": "PYT-A", "qty": 1}])                 # รุ่นใหม่เลขเดิม
        assert one(db, "select public.release_trash_restore(%s,%s,%s)", (adm, project, g["batch"]))["reason"] == "lot_taken"
        db.rollback()
        (rid2, _, _), = _lot_rows(db, project, "P-913")
        one(db, DEL_REL, (adm, rid2)); db.commit()
        groups = _trash(db, actors, project)
        assert len(groups) == 2                                                           # สองรุ่น = สองกลุ่ม
        r = one(db, "select public.release_trash_restore(%s,%s,%s)", (adm, project, g["batch"])); db.commit()
        assert r["ok"] is True and r["rows"] == 1
        (rid3, _, qty), = _lot_rows(db, project, "P-913")
        assert rid3 == rid and qty == 2 and _qrs(db, rid3) == qr_old                       # QR เดิม ป้ายที่พิมพ์ใช้ได้
        assert len(q(db, "select 1 from release_modifications where project_id=%s and release_order='P-913'", (project,))) == 3
        other, = [x for x in _trash(db, actors, project)]
        assert one(db, "select public.release_trash_purge(%s,%s,%s)", (adm, project, other["batch"]))["ok"] is True
        db.commit()
        assert _trash(db, actors, project) == []
    finally:
        db.rollback()
        _drop_mods(db, project)


@pytest.mark.db
@R
def test_partial_unrelease_restores_into_same_lot(db, actors, project):
    """TC-LREUSE-015 ยกเลิกบางเบอร์ (ล็อตยังอยู่) = ลงถังกลุ่มเปิด · กู้คืน = กลับเข้าล็อตเดิม · ล็อตที่มีงานหน้าเครื่องแล้ว ไม่ลงถัง"""
    _need(db, "release_trash_restore")
    adm = actors.tok["admin"]
    _relq(db, actors, project, "P-914", [{"code": "PYT-A", "qty": 1}, {"code": "PYT-B", "qty": 1}])
    rows = _lot_rows(db, project, "P-914")
    one(db, DEL_REL, (adm, rows[1][0])); db.commit()
    g, = _trash(db, actors, project)
    assert (g["closed"], g["taken"], g["rows"]) == (False, False, 1)
    assert one(db, "select public.release_trash_restore(%s,%s,%s)", (adm, project, g["batch"]))["ok"] is True
    db.commit()
    assert [r[1] for r in _lot_rows(db, project, "P-914")] == ["PYT-A", "PYT-B"]
    assert _trash(db, actors, project) == []



@pytest.mark.db
@R
def test_double_cancel_same_row_trashes_once(db, actors, project):
    """TC-LREUSE-016 (SIM6) ยกเลิกแถวเดียวกันซ้ำ (2 แท็บ) = ลงถังครั้งเดียว · ฟังก์ชันล็อกแถวก่อน (for update) + ล็อกกลุ่มต่อเลขล็อต"""
    _need(db, "release_trash_restore")
    adm = actors.tok["admin"]
    src = one(db, "select prosrc from pg_proc where proname='authz_delete_release'")
    assert "for update" in src and "pg_advisory_xact_lock" in src
    _relq(db, actors, project, "P-915", [{"code": "PYT-A", "qty": 1}, {"code": "PYT-B", "qty": 3}])
    rows = _lot_rows(db, project, "P-915")
    one(db, DEL_REL, (adm, rows[1][0])); db.commit()
    one(db, DEL_REL, (adm, rows[1][0])); db.commit()                                      # แท็บที่ 2 มาทีหลัง
    g, = _trash(db, actors, project)
    assert (g["rows"], g["qty"], g["qr"]) == (1, 3, 3)


@pytest.mark.db
@R
def test_restore_refused_when_code_re_released_into_lot(db, actors, project):
    """TC-LREUSE-017 (SIM6) ยกเลิกบางเบอร์ → ปล่อยเบอร์นั้นเข้าล็อตเดิมใหม่ → กู้คืน = ไม่ให้ (part_taken) กันเบอร์ซ้ำ 2 แถว"""
    _need(db, "release_trash_restore")
    adm = actors.tok["admin"]
    _relq(db, actors, project, "P-916", [{"code": "PYT-A", "qty": 1}, {"code": "PYT-B", "qty": 1}])
    rows = _lot_rows(db, project, "P-916")
    one(db, DEL_REL, (adm, rows[1][0])); db.commit()
    g, = _trash(db, actors, project)
    _relq(db, actors, project, "P-916", [{"code": "PYT-B", "qty": 3}])
    r = one(db, "select public.release_trash_restore(%s,%s,%s)", (adm, project, g["batch"])); db.rollback()
    assert r["ok"] is False and r["reason"] == "part_taken" and r["part_no"] == "PYT-B"
    assert [x[1] for x in _lot_rows(db, project, "P-916")] == ["PYT-A", "PYT-B"]           # ไม่มีแถวซ้ำ
    api = (ROOT / "src" / "release" / "releaseApi.js").read_text(encoding="utf-8")
    assert "part_taken:" in api and "data.part_no" in api

@R
def test_normalize_lot_no(js):
    """TC-LREUSE-016 เลขล็อตพิมพ์สะกดต่าง = เลขเดียวกัน (SIM1: P-7 / P-0007 หลุดตัวกัน + ล็อตแตกชื่อ)"""
    assert js("normalizeLotNo", "P-7") == "P-007"
    assert js("normalizeLotNo", "p 0007") == "P-007"
    assert js("normalizeLotNo", "P-7.01") == "P-007.1"
    assert js("normalizeLotNo", "P-005.2") == "P-005.2"

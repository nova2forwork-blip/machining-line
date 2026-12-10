"""TC-CLEAN — ผู้ใช้ตัดสิน 2026-12-10

- สแกนเกินจำนวนที่ปล่อย = "แค่เตือน" (ค่าเริ่มของกล่องถาม = บันทึก) · ป้ายเดิมสแกนซ้ำยังกันเหมือนเดิม
- ขนาดตู้ / วันส่ง / ไซต์ ที่จำไว้ → ล้างเมื่อบั้งสุดท้ายออกจากตู้ / ชิป (migration-cleanup-2026-12-10.sql)
- ประวัติ Modify ของโปรเจคที่ลบไปแล้วค้าง → ล้าง
ข้อมูลในเทสเป็นโปรเจกต์สมมติ (PYT-*)
"""
from pathlib import Path

import pytest

from conftest import one

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
STATION = (ROOT / "src" / "Station.jsx").read_text(encoding="utf-8")


def _need(db, fn):
    if not one(db, "select count(*) from pg_proc where proname=%s", (fn,)):
        pytest.skip(f"ยังไม่ได้รัน migration ที่มี {fn}")


@R
def test_over_scan_is_a_warning_default_save():
    """TC-CLEAN-001 กล่องเกินจำนวนสั่ง: ไม่มี focusCancel (Enter = บันทึก) · ปุ่ม "บันทึก" · ป้ายซ้ำยังกัน"""
    i = STATION.index("เกินจำนวนสั่ง +")
    blk = STATION[i - 200:i + 900]
    assert "focusCancel" not in blk
    assert 'confirmText: t("บันทึก", "Save")' in blk
    assert "ป้ายนี้บันทึกไปแล้ว" in STATION   # สแกนป้ายเดิมซ้ำ = ยังไม่บันทึก


def _counts(db, pid):
    return (one(db, "select count(*) from container_size where project_id=%s", (pid,)),
            one(db, "select count(*) from container_shipment where project_id=%s", (pid,)),
            one(db, "select count(*) from shipment_site where project_id=%s", (pid,)))


@R
def test_container_memory_cleared_when_last_box_leaves(db, project):
    """TC-CLEAN-002 ยังเหลือบั้ง = เก็บ · บั้งสุดท้ายออก (ลบ / ย้ายออก) = ล้างขนาดตู้ + วันที่ + ไซต์ของชิป"""
    _need(db, "_cntr_empty_cleanup")
    db.execute("insert into container_plan(project_id,shipment,container_no,bunk_no) values(%s,'#PYT','PYT-C1','PYT-B1'),(%s,'#PYT','PYT-C1','PYT-B2')", (project, project))
    db.execute("insert into container_size(project_id,container_no,size) values(%s,'PYT-C1','1X40''')", (project,))
    db.execute("insert into container_shipment(project_id,shipment,load_date) values(%s,'#PYT','2026-12-20')", (project,))
    db.execute("insert into shipment_site(project_id,shipment,site) values(%s,'#PYT','PYT Site')", (project,))
    db.commit()
    db.execute("delete from container_plan where project_id=%s and bunk_no='PYT-B1'", (project,))
    db.commit()
    assert _counts(db, project) == (1, 1, 1)
    db.execute("update container_plan set container_no='', shipment='' where project_id=%s", (project,))
    db.commit()
    assert _counts(db, project) == (0, 0, 0)


@R
def test_size_set_before_boxes_is_kept(db, project):
    """TC-CLEAN-003 ตั้งขนาดตู้ไว้ก่อนใส่บั้ง (ยังไม่เคยมีบั้งออก) = ไม่ถูกล้าง"""
    _need(db, "_cntr_empty_cleanup")
    db.execute("insert into container_size(project_id,container_no,size) values(%s,'PYT-C2','1X45''')", (project,))
    db.execute("insert into container_plan(project_id,shipment,container_no,bunk_no) values(%s,'','PYT-C9','PYT-B9')", (project,))
    db.commit()
    db.execute("delete from container_plan where project_id=%s", (project,))
    db.commit()
    assert one(db, "select count(*) from container_size where project_id=%s", (project,)) == 1


@R
def test_no_modify_history_of_deleted_projects(db):
    """TC-CLEAN-004 ไม่มีประวัติ Modify ที่ไม่มีโปรเจคแล้ว (ล้างครั้งเดียว + ลบโปรเจคล้างตามหลัง)"""
    if not one(db, "select to_regclass('public.release_modifications') is not null"):
        pytest.skip("ไม่มีระบบ Modify")
    assert one(db, "select count(*) from release_modifications m where not exists (select 1 from projects p where p.id = m.project_id)") == 0


@R
def test_remove_and_readd_in_one_save_keeps_size(db, project):
    """TC-CLEAN-005 ลบบั้งสุดท้ายแล้วใส่บั้งใหม่ตู้เดิมในการบันทึกเดียวกัน = ขนาดตู้ยังอยู่ (ตรวจตอนจบ transaction)"""
    _need(db, "_cntr_empty_cleanup")
    db.execute("insert into container_plan(project_id,shipment,container_no,bunk_no) values(%s,'#PYT','PYT-C3','PYT-B1')", (project,))
    db.execute("insert into container_size(project_id,container_no,size) values(%s,'PYT-C3','1X40''')", (project,))
    db.commit()
    with db.transaction():   # 1 การบันทึก = 1 transaction (เหมือน RPC)
        db.execute("delete from container_plan where project_id=%s", (project,))
        db.execute("insert into container_plan(project_id,shipment,container_no,bunk_no) values(%s,'#PYT','PYT-C3','PYT-B2')", (project,))
    assert one(db, "select count(*) from container_size where project_id=%s", (project,)) == 1


@R
def test_rename_container_and_shipment_keeps_values(db, project):
    """TC-CLEAN-006 (SIM6) เปลี่ยนชื่อตู้ / ชิป (บั้งทั้งหมดย้ายไปชื่อใหม่ที่ยังไม่มีค่า) = ขนาดตู้ / วันส่ง / ไซต์ ตามไปด้วย ไม่หายเงียบ"""
    _need(db, "_cntr_empty_cleanup")
    db.execute("insert into container_plan(project_id,shipment,container_no,bunk_no) values(%s,'#PYT9','PYT-C5','PYT-B1')", (project,))
    db.execute("insert into container_size(project_id,container_no,size) values(%s,'PYT-C5','1X40''')", (project,))
    db.execute("insert into container_shipment(project_id,shipment,load_date) values(%s,'#PYT9','2026-12-20')", (project,))
    db.execute("insert into shipment_site(project_id,shipment,site) values(%s,'#PYT9','PYT Site')", (project,))
    db.commit()
    db.execute("update container_plan set container_no='PYT C5', shipment='#PYT10' where project_id=%s", (project,))
    db.commit()
    assert one(db, "select size from container_size where project_id=%s and container_no='PYT C5'", (project,)) == "1X40'"
    assert one(db, "select site from shipment_site where project_id=%s and shipment='#PYT10'", (project,)) == "PYT Site"
    assert str(one(db, "select load_date from container_shipment where project_id=%s and shipment='#PYT10'", (project,))) == "2026-12-20"
    assert _counts(db, project) == (1, 1, 1)


@R
def test_lot_page_modify_number_follows_sheet(db, project):
    """TC-CLEAN-007 (SIM3) Modify จากหน้าล็อต: เลข M ต่อจากเลข M ของใบ (ใบอยู่ M-004 แม้ไม่มีแถวในล็อต → ถัดไป M-005 ไม่ใช่ M-001)"""
    _need(db, "_relmod_next_no")
    db.execute("""insert into release_plans(project_id, release_order, status, plan)
                  values (%s, 'PYT-P-077', 'active', '{"ro":"PYT-P-077","mods":[{"no":3,"ver":"M-003"},{"no":4,"ver":"M-004"}]}'::jsonb)""", (project,))
    db.commit()
    assert one(db, "select public._relmod_next_no(%s, 'PYT-P-077')", (project,)) == 5
    assert one(db, "select public._relmod_next_no(%s, 'PYT-P-077.1')", (project,)) == 5   # ล็อต .1 สังกัดใบเดียวกัน
    db.execute("update release_plans set status='cancelled' where project_id=%s and release_order='PYT-P-077'", (project,))
    db.commit()
    assert one(db, "select public._relmod_next_no(%s, 'PYT-P-077')", (project,)) == 1   # ลบใบแล้ว = เริ่มใหม่


RL = (ROOT / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")


@R
def test_modify_history_drawer_closes_on_escape():
    """TC-CLEAN-008 (SIM3) Esc ปิด drawer ประวัติ Modify · ไม่ปิดตอนพิมพ์ในช่อง / มีกล่องยืนยันซ้อน"""
    i = RL.index("Esc ปิด drawer ประวัติ Modify")
    blk = RL[i:i + 600]
    assert "if (!modsOpen) return" in blk
    assert 'e.key !== "Escape"' in blk and "setModsOpen(false)" in blk
    assert "mls-confirm-card" in blk and "input, select, textarea" in blk


@R
def test_lot_number_in_trash_is_warned_and_skipped():
    """TC-CLEAN-009 (SIM3) เลขล็อตที่ยังอยู่ในถังขยะ: ไม่เสนอเป็นเลขถัดไป + พิมพ์เองแล้วเตือนก่อนปล่อย"""
    i = RL.index("เลขล็อตที่ยังอยู่ในถังขยะ")
    blk = RL[i:i + 1400]
    assert "api.listDeletedLots(plan.projectId)" in blk
    assert "!t.taken" in blk                      # เลขที่มีล็อตใหม่ใช้อยู่แล้วไม่นับ
    assert "setSkipLots((s)" in blk               # รวมกับเลขที่ติดประวัติ Modify ไม่ทับกัน
    assert "setSkipLots((cur) => new Set([...cur, ...s]))" in RL
    j = RL.index("ยังอยู่ในถังขยะ (ลบเมื่อ")
    w = RL[j - 300:j + 300]
    assert '["warn"' in w and "!intoLot" in w     # เตือน (ยืนยันได้) · เพิ่มเข้าล็อตเดิมไม่เตือน
    i18n = (ROOT / "src" / "i18n-app.js").read_text(encoding="utf-8")
    assert "เลขล็อต {1} ยังอยู่ในถังขยะ (ลบเมื่อ {2})" in i18n



@R
def test_release_numbers_cleaned_or_thai_error():
    """TC-CLEAN-010 (SIM6) "1,000" → 1000 · "abc" → ข้อความไทยบอกเบอร์/ช่อง (เดิม error อังกฤษจากฐานข้อมูล)"""
    import json as _j, subprocess
    src = (ROOT / "src" / "supabase.js").read_text(encoding="utf-8")
    assert "const rows = cleanReleaseRows(rawRows);" in src
    a = src.index("const REL_NUM_FIELDS"); b = src.index("\n}\n", src.index("export function cleanReleaseRows", a)) + 2
    code = src[a:b].replace("export function", "function") + """
const ok = cleanReleaseRows([{ code: "A", qty: "1,000", length_mm: " 2,500.5 ", unit_weight: "" }, { code: "B", qty: 2 }]);
let err = ""; try { cleanReleaseRows([{ code: "C", qty: 1, length_mm: "abc" }]); } catch (e) { err = e.message; }
process.stdout.write(JSON.stringify({ ok, err }));"""
    out = _j.loads(subprocess.run(["node", "-e", code], capture_output=True, text=True, encoding="utf-8", check=True).stdout)
    assert out["ok"][0] == {"code": "A", "qty": 1000, "length_mm": 2500.5, "unit_weight": None}
    assert out["ok"][1] == {"code": "B", "qty": 2}
    assert out["err"].startswith("ความยาวของ C ไม่ใช่ตัวเลข")


@R
def test_unrelease_done_mentions_trash_and_pending_chip_solid():
    """TC-CLEAN-011 (SIM1) ข้อความหลังยกเลิกการปล่อยบอกว่าอยู่ถังขยะ · ชิป Pending ที่เลือกเป็นสีทึบ (เดิมจางแยกไม่ออก)"""
    assert "แล้ว — อยู่ในถังขยะ กู้คืนได้ที่ หน้าโปรเจค › ใบที่ลบ" in RL
    css = (ROOT / "src" / "styles.css").read_text(encoding="utf-8")
    assert ".pm-fchip.pend.on { background: var(--muted); border-color: var(--muted); color: var(--surface); }" in css

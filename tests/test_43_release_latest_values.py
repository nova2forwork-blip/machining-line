"""TC-RLV — ปล่อยใหม่ = ข้อมูลเบอร์เป็นค่าล่าสุด · ล็อตเก่าคงค่าของตัวเอง

ที่มา: SIM6 + ผู้ใช้ 2026-12-10 "ข้อมูลมันจะถูกได้ยังไง"
- เดิม part_master ได้ วัสดุ / น้ำหนัก / ความยาว ตอนปล่อยครั้งแรกครั้งเดียว · แบบแก้ (เบอร์เดิม) แล้วปล่อยใหม่ → รายงาน / ป้ายเห็นค่าเก่า
- แก้ (migration-release-material-2026-12-10.sql): releases.material + create_release_batch อัปเดตข้อมูลเบอร์
- ล็อตเก่า: แต่ละแถว releases เก็บ น้ำหนัก / ความยาว / วัสดุ ของตัวเอง
ข้อมูลในเทสเป็นโปรเจกต์ / เบอร์สมมติ (PYT-*)
"""
import json
from pathlib import Path

import pytest

from conftest import one, q

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
APP = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
SQL = "select public.create_release_batch(%s,%s,%s,now(),%s,true,%s::jsonb)"


def _rel(db, actors, pid, ro, row):
    return one(db, SQL, (actors.tok["admin"], pid, ro, actors.emp["admin"], json.dumps([row])))


@pytest.fixture(autouse=True)
def _need(db):
    if not one(db, "select count(*) from information_schema.columns where table_name='releases' and column_name='material'"):
        pytest.skip("ยังไม่ได้รัน migration-release-material-2026-12-10.sql")


@R
def test_rerelease_updates_part_and_keeps_old_lot(db, actors, project):
    """TC-RLV-001 ปล่อยครั้งแรก AL-OLD 4927.6 → ปล่อยใหม่ AL-NEW 5000 · เบอร์ = ค่าใหม่ · ล็อตแรกยังค่าเดิม"""
    _rel(db, actors, project, "P-951", {"code": "PYT-L1", "qty": 2, "unit_weight": 3.5, "length_mm": 4927.6, "material": "PYT-AL-OLD"})
    _rel(db, actors, project, "P-951.1", {"code": "PYT-L1", "qty": 1, "unit_weight": 4.0, "length_mm": 5000, "material": "PYT-AL-NEW"})
    pm = q(db, "select material, unit_weight, default_length_mm from part_master where project_id=%s and part_no='PYT-L1'", (project,))[0]
    assert (pm[0], float(pm[1]), float(pm[2])) == ("PYT-AL-NEW", 4.0, 5000.0)
    rows = {r[0]: (r[1], float(r[2]), float(r[3])) for r in q(db, "select r.release_order, r.material, r.unit_weight, r.length_mm from releases r join part_master pm on pm.id=r.part_master_id where pm.project_id=%s", (project,))}
    assert rows["P-951"] == ("PYT-AL-OLD", 3.5, 4927.6)
    assert rows["P-951.1"] == ("PYT-AL-NEW", 4.0, 5000.0)


@R
def test_missing_values_do_not_wipe_part(db, actors, project):
    """TC-RLV-002 ปล่อยใหม่ที่ไม่ส่งวัสดุ / ความยาว / น้ำหนัก (เช่น ซับ) = ข้อมูลเบอร์เดิมไม่ถูกล้าง · แถวใหม่ได้วัสดุของเบอร์"""
    _rel(db, actors, project, "P-952", {"code": "PYT-L2", "qty": 1, "unit_weight": 2, "length_mm": 1000, "material": "PYT-AL-1"})
    _rel(db, actors, project, "P-952.1", {"code": "PYT-L2", "qty": 1})
    pm = q(db, "select material, unit_weight, default_length_mm from part_master where project_id=%s and part_no='PYT-L2'", (project,))[0]
    assert (pm[0], float(pm[1]), float(pm[2])) == ("PYT-AL-1", 2.0, 1000.0)
    assert one(db, "select r.material from releases r join part_master pm on pm.id=r.part_master_id where pm.project_id=%s and r.release_order='P-952.1'", (project,)) == "PYT-AL-1"


@R
def test_screens_read_row_material_first():
    """TC-RLV-003 หน้าจอใช้วัสดุของแถวที่ปล่อยก่อน (ล็อตเก่าไม่เปลี่ยนตามเบอร์) · แก้ INV ระดับเบอร์ = อัปเดตทุกแถวของเบอร์"""
    assert "r.part_master?.material || r.material" not in APP
    assert APP.count("r.material || r.part_master?.material") >= 6
    assert APP.count('supabase.from("releases").update({ material: pmPatch.material })') == 2

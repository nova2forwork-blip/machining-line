"""TC-WR — น้ำหนักของแผง / ซับ (ผลรวมลูกใน BOM) + น้ำหนักของสแกนแบบล็อตในรายงาน

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-02: "ทำมัยไม่มีน้ำหนักทั้งที่ take off มีน้ำหนักทุกตัว"
  รายงานสแกนเตือน UA2008 / UA0914 … (แผง) · SAHZ06-001 (ซับ) · "ไม่ระบุ (7,996 ชิ้น)" = 0 กก.
- ฐานข้อมูลในเครื่อง: แผง / ซับ unit_weight = 0 ทุกตัวทุกโปรเจค (apply_material_weights คิดเฉพาะพาร์ท)
  · สแกนหน้าเครื่องแบบล็อต (ไม่มี QR รายชิ้น) report_logs ไม่ส่ง Part มา → ขึ้น "ไม่ระบุ" และคิดน้ำหนักไม่ได้
- take-off A10035 (Z:\\…\\5.Material Take Off) มี DA122350 แต่ Part เก็บ INV เป็น "A10033-DA122350" (die ของโปรเจคอื่น) → หาไม่เจอ
- ไม่นับน้ำหนักกระจก (ผู้ใช้สั่งไว้ — ไม่ใส่ / ไม่แนะนำน้ำหนักกระจก)
"""
import pytest
from conftest import has_fn, one, q

P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression
dbm = pytest.mark.db


def mt(js, fn, *args):
    return js(fn, *args, m="mt")


# ───────────────────────── รายงานสแกน (metrics.js) ─────────────────────────
REL = [{"id": 7, "unit_weight": 1.5, "part_master": {"part_no": "AL03-005 A", "part_name": "ANGLE", "project_id": "p1"}}]


@R
def test_wr_001_lot_scan_gets_release_part(js):
    """สแกนแบบล็อต (ไม่มี QR) 4 ชิ้น → แนบ Part ของแถว Release · น้ำหนัก = 1.5 × 4 · ไม่ขึ้น "ไม่ระบุ" """
    logs = [{"release_id": 7, "quantity": 4, "weight": 0, "part_unit": None}]
    got = mt(js, "withRelPart", logs, REL)
    assert got[0]["part_master"]["part_no"] == "AL03-005 A"
    assert mt(js, "logWeight", got[0]) == 6.0
    assert mt(js, "missingWeightParts", got) == []


@N
def test_wr_002_qr_scan_untouched(js):
    """สแกนที่มี QR: ไม่แตะ (ใช้ Part / น้ำหนักของ QR เหมือนเดิม)"""
    logs = [{"release_id": 7, "quantity": 1, "weight": 0, "part_unit": {"weight": 2, "part_master": {"part_no": "X", "unit_weight": 2}}}]
    got = mt(js, "withRelPart", logs, REL)
    assert "part_master" not in got[0] and mt(js, "logWeight", got[0]) == 2


@P
def test_wr_003_missing_label_uses_part(js):
    """Release ยังไม่มีน้ำหนัก → เตือนด้วยเบอร์ Part (ไม่ใช่ "ไม่ระบุ")"""
    rel = [{"id": 8, "unit_weight": 0, "part_master": {"part_no": "SP01-001 A"}}]
    got = mt(js, "withRelPart", [{"release_id": 8, "quantity": 3, "weight": 0, "part_unit": None}], rel)
    assert mt(js, "missingWeightParts", got) == [{"partNo": "SP01-001 A", "pieces": 3}]


# ───────────────────────── ฐานข้อมูล: แผง / ซับ = Σ ลูกใน BOM ─────────────────────────
@pytest.fixture()
def need_core(db):
    if not has_fn(db, "_apply_material_weights_core"):
        pytest.skip("ยังไม่ได้รัน migration-weight-rollup-2026-12-02.sql")


def _pm(db, pid, no, kind, inv=None, length=None, w=0):
    return one(db, "insert into part_master(project_id, part_no, part_name, kind, material, default_length_mm, unit_weight) values(%s,%s,'x',%s,%s,%s,%s) returning id", (pid, no, kind, inv, length, w))


def _rel(db, pm, qty, length=None, w=0):
    rel = one(db, "insert into releases(part_master_id, qty, release_order, length_mm, unit_weight) values(%s,%s,'P-100',%s,%s) returning id", (pm, qty, length, w))
    for i in range(qty):
        db.execute("insert into part_units(release_id, part_master_id, unit_no, qr_code, weight) values(%s,%s,%s,%s,%s)", (rel, pm, i + 1, f"PYT-{str(rel)[:8]}-{i}", w))
    return rel


@dbm
@R
def test_wr_010_panel_and_sub_weight_from_bom(db, actors, project, need_core):
    """แผง = 2 × พาร์ท A (2 กก./ม. × 1.5 ม. = 3) + 1 × ซับ (= 4 × พาร์ท B 0.5) + กระจก (ไม่นับ) = 8 กก.
    · ใส่ part_master / แถว Release / QR · INV ต่างแค่รหัสสี (PYTINV1+B ↔ PYTINV1+C) ก็หาเจอ"""
    a = _pm(db, project, "PYT-A1", "part", "PYTINV1+B", 1500)
    b = _pm(db, project, "PYT-B1", "part", "PYTINV2", 250)
    g = _pm(db, project, "GL1-PYT", "part", None, None, w=50)     # กระจก (มีน้ำหนักก็ไม่นับ)
    sub = _pm(db, project, "PYT-SA1", "subassembly")
    pan = _pm(db, project, "PYT-UA1", "panel")
    db.execute("insert into materials(project_id, inv_code, weight_per_m) values(%s,'PYTINV1+C',2.0),(%s,'PYTINV2',2.0)", (project, project))
    db.execute("insert into bom_components(parent_pm_id, child_pm_id, qty) values(%s,%s,4)", (sub, b))
    db.execute("insert into bom_components(parent_pm_id, child_pm_id, qty) values(%s,%s,2),(%s,%s,1),(%s,%s,1)", (pan, a, pan, sub, pan, g))
    r_a = _rel(db, a, 2, 1500)
    r_p = _rel(db, pan, 2)
    dry = one(db, "select public.apply_material_weights(%s::text,%s,true)", (actors.tok["office"], project))
    assert dry["ok"] and dry["assemblies"] == 2 and dry["assemblies_partial"] == 0
    assert float(one(db, "select unit_weight from part_master where id=%s", (pan,))) == 0          # นับอย่างเดียว
    out = one(db, "select public.apply_material_weights(%s::text,%s,false)", (actors.tok["office"], project))
    assert out["assemblies"] == 2
    assert float(one(db, "select unit_weight from releases where id=%s", (r_a,))) == 3.0
    assert float(one(db, "select unit_weight from part_master where id=%s", (sub,))) == 2.0
    assert float(one(db, "select unit_weight from part_master where id=%s", (pan,))) == 8.0
    assert float(one(db, "select unit_weight from releases where id=%s", (r_p,))) == 8.0
    assert [float(x[0]) for x in q(db, "select weight from part_units where release_id=%s", (r_p,))] == [8.0, 8.0]


@dbm
@N
def test_wr_011_manual_heavier_kept_and_grows(db, actors, project, need_core):
    """แผงตั้งน้ำหนักเองมากกว่าผลรวม = ไม่แตะ · แผงที่คิดไว้แล้วและพาร์ทได้น้ำหนักเพิ่ม = หนักขึ้นตาม"""
    a = _pm(db, project, "PYT-A2", "part", "PYTINV3", 1000)
    c = _pm(db, project, "PYT-C2", "part", "PYTINV4", 1000)
    man = _pm(db, project, "PYT-UA2", "panel", w=99)
    pan = _pm(db, project, "PYT-UA3", "panel")
    db.execute("insert into materials(project_id, inv_code, weight_per_m) values(%s,'PYTINV3',1.0)", (project,))
    db.execute("insert into bom_components(parent_pm_id, child_pm_id, qty) values(%s,%s,1),(%s,%s,1),(%s,%s,1)", (man, a, pan, a, pan, c))
    one(db, "select public._apply_material_weights_core(%s,false)", (project,))
    assert float(one(db, "select unit_weight from part_master where id=%s", (man,))) == 99
    assert float(one(db, "select unit_weight from part_master where id=%s", (pan,))) == 1.0   # C ยังไม่มีน้ำหนัก (partial)
    db.execute("insert into materials(project_id, inv_code, weight_per_m) values(%s,'PYTINV4',3.0)", (project,))
    one(db, "select public._apply_material_weights_core(%s,false)", (project,))
    assert float(one(db, "select unit_weight from part_master where id=%s", (pan,))) == 4.0


@dbm
@P
def test_wr_012_star_code_uses_base_inv(db, actors, project, need_core):
    """เบอร์มีดาว (Site Item) ไม่มี INV → ใช้ INV ของเบอร์ไม่มีดาว × ความยาวของตัวเอง"""
    _pm(db, project, "PYT-CA6 A", "part", "PYTINV5", 1000)
    s = _pm(db, project, "PYT-CA6 A*", "part", None, 2000)
    db.execute("insert into materials(project_id, inv_code, weight_per_m) values(%s,'PYTINV5',1.5)", (project,))
    r = _rel(db, s, 1, 2000)
    one(db, "select public._apply_material_weights_core(%s,false)", (project,))
    assert float(one(db, "select unit_weight from releases where id=%s", (r,))) == 3.0


@dbm
@R
def test_wr_013_borrowed_die_center_and_other_project(db, actors, project, need_core):
    """die ที่ยืมโปรเจคอื่น (A10009-E03620D) ไม่มีในโปรเจคนี้ → Center Stock (Standard Die (Center).xlsx) · ไม่มีใน Center → INV เดียวกันในโปรเจคอื่น
    · ไม่ตัดรหัสโปรเจคของ die (A10017-PYTDIE ≠ A10009-PYTDIE) · โปรเจคนี้มีค่าเอง = ใช้ของโปรเจคนี้ก่อน"""
    other = one(db, "insert into projects(code,name) values(%s,'pytest other') returning id", (f"PYT-O{str(project)[:6]}",))
    try:
        d1 = _pm(db, project, "PYT-AL03", "part", "A10009-PYTDIE", 1000)    # → Center 0.813
        d2 = _pm(db, project, "PYT-AL04", "part", "A10011-PYTDIE", 1000)    # → โปรเจคอื่น 1.25
        d3 = _pm(db, project, "PYT-AL05", "part", "A10012-PYTDIE", 1000)    # ไม่มีที่ไหน (มีแค่ A10017-PYTDIE / PYTDIE) → 0
        d4 = _pm(db, project, "PYT-AL06", "part", "A10013-PYTDIE", 1000)    # โปรเจคนี้ 2.0 · Center 9.9 → 2.0
        rels = [_rel(db, x, 1, 1000) for x in (d1, d2, d3, d4)]
        db.execute("insert into materials(project_id, inv_code, weight_per_m) values(null,'A10009-PYTDIE',0.813),(null,'A10017-PYTDIE',3.414),(null,'A10013-PYTDIE',9.9)")
        db.execute("insert into materials(project_id, inv_code, weight_per_m) values(%s,'A10011-PYTDIE',1.25),(%s,'PYTDIE',7.0),(%s,'A10013-PYTDIE',2.0)", (other, project, project))
        one(db, "select public._apply_material_weights_core(%s,false)", (project,))
        got = [float(one(db, "select unit_weight from releases where id=%s", (r,))) for r in rels]
        assert got == [0.813, 1.25, 0, 2.0]
    finally:
        db.execute("delete from materials where inv_code in ('A10009-PYTDIE','A10017-PYTDIE','A10013-PYTDIE') and project_id is null")
        db.execute("delete from materials where project_id=%s", (other,))
        db.execute("delete from projects where id=%s", (other,))

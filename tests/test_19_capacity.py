"""TC-CAP — กำลังการผลิต ต่อวัน / สัปดาห์ / เดือน / ปี ต่อแผนก (capacityStats · capDeptOf · weekOf)

ที่มาของผลที่คาด
- ผู้ใช้ 2026-12-01: "อยากรู้จำนวนงานว่าทำได้แค่ไหน ต่อวัน ต่อสัปดาห์ ต่อเดือน ต่อปี ทั้งงานตัด งานพับ งานประกอบ งานแพ็ค
  เพราะจะได้รู้ว่าจะรับงานได้แค่ไหน" · "ทำข้อ 1 ก่อน" (หน้า กำลังการผลิต)
- เฉลี่ย = เฉพาะวัน / สัปดาห์ / เดือนที่มีงาน (วันหยุดไม่ดึงค่าเฉลี่ยลง) · สูงสุด = ช่วงที่ทำได้มากสุด + บอกว่าช่วงไหน
- ต่อปี = รวม 12 เดือนล่าสุด · คาดการณ์ = เฉลี่ยต่อเดือน × 12 (ข้อมูลยังไม่ครบปี)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression

OPS = [
    {"id": "o-cut", "name": "ตัด", "op_type": "machining"},
    {"id": "o-bend", "name": "พับ", "op_type": "machining"},
    {"id": "o-notch", "name": "บาก", "op_type": "machining"},
    {"id": "o-sub", "name": "ประกอบ", "op_type": "assembly"},
    {"id": "o-panel", "name": "แผง", "op_type": "panel"},
    {"id": "o-pack", "name": "แพ็ก", "op_type": "packing"},
]


def row(b, k, qty, kg=0, sec=0):
    return {"b": b, "k": k, "qty": qty, "kg": kg, "sec": sec}


@P
@pytest.mark.parametrize("op,key", [
    ({"name": "ตัด", "op_type": "machining"}, "op:ตัด"), ({"name": "พับ", "op_type": "machining"}, "op:พับ"),
    ({"name": "x", "op_type": "assembly"}, "sub"), ({"name": "แผง", "op_type": "panel"}, "panel"),
    ({"name": "แพ็ก", "op_type": "pack_panel"}, "pack"), ({"name": "แพ็ก", "op_type": "pack_site"}, "pack"),
])
def test_dept_of(js, op, key):
    """TC-CAP-001 ขั้นตอน → แผนก: เครื่องจักรแยกตามชื่อขั้น (ตัด / พับ / …) · ซับ · ประกอบแผง · แพ็ก (ทุกชนิดแพ็ก)"""
    assert js("capDeptOf", op, m="cap")["key"] == key


@P
def test_week_starts_monday(js):
    """TC-CAP-002 สัปดาห์เริ่มวันจันทร์ (เหมือนกราฟรายสัปดาห์เดิม)"""
    assert [js("weekOf", d, m="cap") for d in ["2026-11-30", "2026-12-01", "2026-12-06", "2026-12-07"]] == ["2026-11-30"] * 3 + ["2026-12-07"]


@R
def test_cutting_day_week_month(js):
    """TC-CAP-003 งานตัด: เฉลี่ยต่อวันคิดเฉพาะวันที่มีงาน · สูงสุดบอกวัน · รวมเป็นสัปดาห์ / เดือน"""
    rows = [row("2026-11-02", "o-cut", 100, 50), row("2026-11-03", "o-cut", 300, 150), row("2026-11-10", "o-cut", 200, 100),
            row("2026-12-01", "o-cut", 400, 200)]
    out = {x["key"]: x for x in js("capacityStats", rows, OPS, {"to": "2026-12-01"}, m="cap")}
    c = out["op:ตัด"]
    assert c["days"] == 4 and c["first"] == "2026-11-02" and c["last"] == "2026-12-01"
    assert c["qty"]["day"] == {"avg": 250, "max": 400, "maxAt": "2026-12-01", "n": 4}
    assert c["qty"]["week"] == {"avg": 333.3, "max": 400, "maxAt": "2026-11-02", "n": 3}   # 400 (2–3 พ.ย.) · 200 · 400 → สัปดาห์แรกที่ได้ 400 ก่อน
    assert c["qty"]["month"] == {"avg": 500, "max": 600, "maxAt": "2026-11", "n": 2}
    assert c["qty"]["year"] == {"sum": 1000, "est": 6000, "months": 2, "full": False}
    assert c["kg"]["day"]["avg"] == 125


@P
def test_departments_sorted(js):
    """TC-CAP-004 ลำดับแถว: ตัด → พับ → ขั้นเครื่องจักรอื่น → ซับ → ประกอบแผง → แพ็ก · หลายขั้นแพ็กรวมเป็นแถวเดียว"""
    ops = OPS + [{"id": "o-pack2", "name": "แพ็กไซต์", "op_type": "pack_site"}]
    rows = [row("2026-11-02", k, 5) for k in ["o-pack", "o-pack2", "o-panel", "o-sub", "o-notch", "o-bend", "o-cut"]]
    out = js("capacityStats", rows, ops, {"to": "2026-11-30"}, m="cap")
    assert [x["key"] for x in out] == ["op:ตัด", "op:พับ", "op:บาก", "sub", "panel", "pack"]
    assert out[-1]["qty"]["day"]["avg"] == 10 and out[4]["unit"] == "แผง"


@B
def test_year_window(js):
    """TC-CAP-005 ต่อปี = เฉพาะ 365 วันล่าสุด · ครบ 12 เดือน = full"""
    rows = [row(f"2025-{m:02d}-10", "o-panel", 10) for m in range(1, 13)] + [row(f"2026-{m:02d}-10", "o-panel", 20) for m in range(1, 13)]
    p = js("capacityStats", rows, OPS, {"to": "2026-12-31"}, m="cap")[0]
    assert p["qty"]["year"]["sum"] == 240 and p["qty"]["year"]["full"] is True and p["qty"]["month"]["max"] == 20


@N
def test_empty_and_unknown(js):
    """TC-CAP-006 ไม่มีข้อมูล = ไม่มีแถว · ขั้นตอนที่ไม่รู้จัก (ไม่มี operation) = เครื่องจักรไม่ระบุขั้น · ค่า 0 ไม่นับเป็นวันทำงาน"""
    assert js("capacityStats", [], OPS, {}, m="cap") == []
    out = js("capacityStats", [row("2026-11-02", None, 7), row("2026-11-03", "o-cut", 0)], OPS, {}, m="cap")
    assert [(x["key"], x["days"], x["label"]) for x in out] == [("op:?", 1, "เครื่องจักร (ไม่ระบุขั้นตอน)")]


@R
def test_backlog_days_to_finish(js):
    """TC-CAP-010 ข้อ 2: งานค้าง = ปล่อยแล้ว − ทำแล้ว · เสร็จในอีก = ค้าง ÷ เฉลี่ยต่อวัน (ปัดขึ้น) / สัปดาห์ / เดือน"""
    rows = [row("2026-11-02", "o-cut", 100), row("2026-11-03", "o-cut", 300), row("2026-11-04", "o-panel", 20)]
    stats = js("capacityStats", rows, OPS, {"to": "2026-11-30"}, m="cap")
    out = {x["key"]: x for x in js("backlogRows", stats, [
        {"key": "op:ตัด", "released": 5000, "done": 1000}, {"key": "panel", "released": 300, "done": 100}, {"key": "op:พับ", "released": 80, "done": 0},
    ], m="cap")}
    c = out["op:ตัด"]
    assert (c["remaining"], c["pct"], c["perDay"], c["days"], c["weeks"], c["months"]) == (4000, 20, 200, 20, 10, 10)
    assert (out["panel"]["remaining"], out["panel"]["days"], out["panel"]["unit"]) == (200, 10, "แผง")
    p = out["op:พับ"]
    assert (p["label"], p["remaining"], p["days"], p["weeks"]) == ("พับ", 80, None, None)   # ยังไม่มีข้อมูลสแกน = คิดวันไม่ได้
    assert [x["key"] for x in js("backlogRows", stats, [{"key": "pack", "released": 1, "done": 0}, {"key": "op:ตัด", "released": 1, "done": 5}], m="cap")] == ["op:ตัด", "pack"]


@N
def test_backlog_done_capped(js):
    """TC-CAP-011 ทำแล้วเกินยอดปล่อย (สแกนซ้ำ) = ไม่ติดลบ · ไม่มีงานค้าง = 0 วัน"""
    out = js("backlogRows", [], [{"key": "sub", "released": 10, "done": 12}], m="cap")[0]
    assert (out["done"], out["remaining"], out["pct"], out["days"]) == (10, 0, 100, None)


@P
def test_week_list(js):
    """TC-CAP-020 ข้อ 6: สัปดาห์ย้อนหลัง N สัปดาห์ (รวมสัปดาห์นี้) + ล่วงหน้า"""
    assert js("weekList", "2026-12-02", 3, 2, m="cap") == ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"]


@R
def test_weekly_plan_vs_actual(js):
    """TC-CAP-021 แผน vs ทำได้จริง: เป้าตั้งเองรายสัปดาห์ทับค่าเริ่มต้น · % = ทำได้ ÷ แผน · สัปดาห์หน้ายังไม่มีผล"""
    rows = [row("2026-11-24", "o-panel", 100), row("2026-11-25", "o-panel", 50), row("2026-12-01", "o-panel", 60), row("2026-12-01", "o-cut", 999)]
    plan = {"def": {"panel": 150}, "weeks": {"2026-11-30": {"panel": 120}, "2026-12-07": {"panel": ""}}}
    out = js("weeklyPlanRows", rows, OPS, "panel", plan, ["2026-11-23", "2026-11-30", "2026-12-07"], {"today": "2026-12-02"}, m="cap")
    assert [(r["week"], r["plan"], r["own"], r["actual"], r["pct"], r["diff"], r["current"], r["future"]) for r in out] == [
        ("2026-11-23", 150, False, 150, 100, 0, False, False),
        ("2026-11-30", 120, True, 60, 50, -60, True, False),
        ("2026-12-07", 150, False, None, None, None, False, True),
    ]


@N
def test_weekly_plan_none(js):
    """TC-CAP-022 ไม่มีเป้าเลย = plan null · % ว่าง (ยังเห็นยอดที่ทำได้)"""
    out = js("weeklyPlanRows", [row("2026-11-24", "o-cut", 10)], OPS, "op:ตัด", {}, ["2026-11-23"], {}, m="cap")
    assert (out[0]["plan"], out[0]["actual"], out[0]["pct"], out[0]["diff"]) == (None, 10, None, None)



@R
def test_panel_m2_rows(js):
    """TC-CAP-030 ตร.ม. แผง (ขนาดจากแบบ · capacity_area) รวมเข้าแผนกเดียวกัน · ไม่นับเป็นวันทำงานเพิ่ม"""
    rows = [row("2026-11-02", "o-panel", 10), row("2026-11-03", "o-panel", 20),
            {"b": "2026-11-02", "k": "o-panel", "qty": 0, "kg": 0, "sec": 0, "m2": 29.1}, {"b": "2026-11-03", "k": "o-panel", "qty": 0, "kg": 0, "sec": 0, "m2": 58.2}]
    p = js("capacityStats", rows, OPS, {"to": "2026-11-30"}, m="cap")[0]
    assert p["days"] == 2 and p["qty"]["day"]["avg"] == 15 and p["m2"]["day"] == {"avg": 43.7, "max": 58.2, "maxAt": "2026-11-03", "n": 2}


@P
@pytest.mark.parametrize("v,mm", [("3'-0 5/8\"", 930.3), ("10'-3\"", 3124.2), ("[1676.4]", 1676.4), ("2'-6 7/16\" [773.45]", 773.45), ("1676", 1676), ("abc", None)])
def test_unit_dim_mm(js, v, mm):
    """TC-CAP-031 ขนาดแผงในแบบ: ฟุต-นิ้ว · มม. ใน [ ] (ใช้ก่อน) · ตัวเลขมม."""
    assert js("unitDimMm", v) == mm


@R
def test_unit_dims_of(js):
    """TC-CAP-032 แบบ US มีคำ WIDTH / HEIGHT · แบบ A10036 "UNIT DIM= [ ]" ใช้แนวข้อความ (ตั้ง = สูง) · หลายค่า = มากสุด"""
    us = [{"str": "UNIT DIM. WIDTH = 3'-0 5/8\"", "angle": 0}, {"str": "UNIT DIM. HEIGHT= 10'-3\"", "angle": 90}]
    assert js("unitDimsOf", us) == {"w": 930.3, "h": 3124.2}
    a36 = [{"str": "UNIT DIM= [1676.4]", "angle": 0}, {"str": "UNIT DIM= [870.28]", "angle": 90}, {"str": "UNIT DIM= [6115.05]", "angle": -90}]
    assert js("unitDimsOf", a36) == {"w": 1676.4, "h": 6115.05}
    assert js("unitDimsOf", [{"str": "GLASS WIDTH = 1639", "angle": 0}]) is None


@P
def test_build_bom_panel_size(js):
    """TC-CAP-033 ขนาดแผงจากแบบ → bom.panels[แบบ].w / h (แบบใหม่ไม่มีขนาด = คงค่าเดิมในคลัง)"""
    d = {"kind": "panel", "code": "UA0901", "file": "UA0901.pdf", "title": {"UNIT_W": 930.3, "UNIT_H": 3124.2}, "bom": [{"code": "VE02-001 A", "qty": 1, "len": 3000}]}
    b = js("buildBom", {"lib": None, "pdfs": [d], "ack": {}, "useLib": True})
    assert (b["panels"]["UA0901"]["w"], b["panels"]["UA0901"]["h"]) == (930.3, 3124.2)
    lib = {"panels": {"UA0901": {"d": "", "items": [], "w": 900, "h": 3000}}, "subs": {}, "parts": {}}
    b2 = js("buildBom", {"lib": lib, "pdfs": [{**d, "title": {}}], "ack": {}, "useLib": True})
    assert (b2["panels"]["UA0901"]["w"], b2["panels"]["UA0901"]["h"]) == (900, 3000)



@N
def test_panel_file_rev_suffix(js):
    """TC-CAP-034 ไฟล์แบบแผง UA2092_A.pdf = แบบ UA2092 Rev A (ชื่อไฟล์ใช้จับคู่เบอร์แผงในใบ)"""
    assert js("dwgFileBase", "UA2092_A.pdf") == {"base": "UA2092", "tag": "A"}

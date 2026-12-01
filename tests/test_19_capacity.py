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

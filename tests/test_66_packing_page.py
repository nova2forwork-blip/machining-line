r"""TC-PLP — หน้า Packing List (src/packingView.js + PackingListPage ใน App.jsx)

1) ช่องเลือกโปรเจคช่องเดียวบนสุด ใช้ร่วม 3 แท็บ (Build sheet / Packing List / Shipment Loading) · จำโปรเจคล่าสุดไว้
   แท็บไม่มีช่องเลือกของตัวเองแล้ว · หน้าต่าง Packing จากหน้า Release ยังเลือกเองได้
2) เปลี่ยนโปรเจคตอนแท็บ Packing List มีที่แก้ยังไม่บันทึก → ถามยืนยันก่อน · ระหว่างบันทึกกดเปลี่ยนไม่ได้
3) การ์ดขั้นงาน 5 ใบของ Build sheet: ตัวเลข = แผงที่ถึงขั้นนั้นแล้ว (ตามชั้นที่เลือก)
   กดการ์ด = เหลือเฉพาะแผงที่ "ยังไม่ถึง" ขั้นนั้น · กดซ้ำ / การ์ดแผงทั้งหมด / ✕ = เอาตัวกรองออก
4) ทุกแท็บเรียงแบบเดียวกับหน้าอื่น: ปุ่ม → การ์ดตัวเลข → แถบค้นหา (rs-search) → ตาราง
"""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
APP = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
CSS = (ROOT / "src" / "styles.css").read_text(encoding="utf-8")
P, N = pytest.mark.positive, pytest.mark.negative


def fn_body(name):
    i = APP.index(f"function {name}(")
    j = APP.index("\nfunction ", i + 10)
    return APP[i:j]


def panel(released=True, asm="", glz="", bunked="", shipped=False, floor="L1"):
    return {"addr": "X", "floor": floor, "released": released, "asm": asm, "glz": glz, "bunked": bunked, "shipped": shipped}


ROWS = [
    panel(asm="2026-12-01", glz="2026-12-02", bunked="2026-12-03", shipped=True),
    panel(asm="2026-12-01", glz="2026-12-02"),
    panel(asm="2026-12-01"),
    panel(),
    panel(released=False),
]


@P
def test_plp_001_stage_counts_count_panels_that_reached_the_stage(js):
    """TC-PLP-001 นับแผงที่ถึงขั้นแล้ว · % · เหลือ · สี (ไม่มีเลย / บางส่วน / ครบ)"""
    cs = {c["k"]: c for c in js("bsStageCounts", ROWS, m="pv")}
    assert [cs[k]["done"] for k in ("released", "asm", "glz", "bunked", "shipped")] == [4, 3, 2, 1, 1]
    assert cs["asm"]["left"] == 2 and cs["asm"]["pct"] == 60
    assert cs["released"]["tone"] == "part"
    all_rel = js("bsStageCounts", [panel(), panel()], m="pv")
    assert all_rel[0]["tone"] == "done" and all_rel[1]["tone"] == "zero"


@N
def test_plp_002_stage_filter_keeps_only_panels_not_yet_at_stage(js):
    """TC-PLP-002 กดการ์ด "ประกอบ" = เหลือแผงที่ยังไม่ประกอบ (ไม่ใช่แผงที่ประกอบแล้ว) · ไม่มีตัวกรอง / ค่าแปลก = ทุกแถว"""
    assert len(js("bsStageRows", ROWS, "asm", m="pv")) == 2
    assert len(js("bsStageRows", ROWS, "shipped", m="pv")) == 4
    assert len(js("bsStageRows", ROWS, "released", m="pv")) == 1
    assert len(js("bsStageRows", ROWS, None, m="pv")) == 5
    assert len(js("bsStageRows", ROWS, "nope", m="pv")) == 5


@N
def test_plp_003_empty_project_counts_are_zero_not_nan(js):
    """TC-PLP-003 โปรเจคยังไม่มีแผง → 0% (ไม่ใช่ NaN) ทุกการ์ด"""
    cs = js("bsStageCounts", [], m="pv")
    assert len(cs) == 5 and all(c["pct"] == 0 and c["done"] == 0 and c["left"] == 0 and c["tone"] == "zero" for c in cs)


@P
def test_plp_004_one_shared_project_picker_for_three_tabs():
    """TC-PLP-004 ช่องเลือกโปรเจคอยู่ที่หน้า (pl-project) ส่ง pid ให้ทั้ง 3 แท็บ · แท็บไม่มีช่องเลือกของตัวเอง"""
    page = fn_body("PackingListPage")
    assert 'data-testid="pl-project"' in page
    assert "localStorage.setItem(BS_PROJECT_KEY" in page
    for tag in ("<BuildSheetModal", "<PackingTableModal", "<ShipmentLoadingTab"):
        call = page[page.index(tag):page.index("/>", page.index(tag))]
        assert "pid={cur}" in call, tag
    assert 'data-testid="bs-project"' not in fn_body("BuildSheetModal")
    assert 'data-testid="sl-project"' not in fn_body("ShipmentLoadingTab")
    pk = fn_body("PackingTableModal")
    assert re.search(r"\{ctl \? null : <select[^\n]{0,240}?data-testid=\"pt-project\"", pk), "หน้าต่าง Packing จากหน้า Release ยังต้องเลือกโปรเจคเองได้"


@N
def test_plp_005_switch_project_asks_when_packing_has_unsaved_edits():
    """TC-PLP-005 แท็บ Packing มีที่แก้ค้าง → ถามก่อนเปลี่ยนโปรเจค · กำลังบันทึก = ช่องเลือกกดไม่ได้"""
    page = fn_body("PackingListPage")
    i = page.index("async function changeProject")
    body = page[i:page.index("setPid(v);", i)]
    assert "st.dirty > 0" in body and "askConfirm(" in body and "st.pid === cur" in body
    assert "disabled={projects === null || pkBusy}" in page
    assert "window.__pkState = { pid: projectId, dirty: dirtyN, busy }" in APP
    pk = fn_body("PackingTableModal")
    assert "onPid(projectId)" in pk, "เดาโปรเจคจากใบแพ็กได้ → ช่องบนต้องตาม"


@P
def test_plp_006_build_tab_uses_helper_and_standard_parts():
    """TC-PLP-006 แท็บ Build sheet ใช้ packingView จริง · ปุ่มการ์ดกรอง · แถบค้นหาแบบหน้า Release · ชิปชั้นแบบ mat-chip"""
    bs = fn_body("BuildSheetModal")
    assert "bsStageCounts(shown0)" in bs and "bsStageRows(shown0, stage)" in bs
    assert "const shownS = !sc ? shownF : shownF.map(" in bs, "ต้องเรียง / ค้นหาจากแถวที่กรองการ์ดแล้ว"
    for tid in ("bs-kpi-all", "bs-stage-clear", "bs-search", "bs-floor", "bs-status-toggle", "bs-import", "bs-dl", "bs-build", "bs-rmfile", "bs-clear"):
        assert f'"{tid}' in bs, tid
    assert 'className="rs-search"' in bs and '"mat-chip"' in bs


@N
def test_plp_007_old_one_off_styles_are_gone():
    """TC-PLP-007 สไตล์เฉพาะหน้าเดิม (การ์ด bs-step / ชิป bs-chip / ช่องค้นหาเล็ก bs-search) ไม่เหลือในโค้ด"""
    for cls in (".bs-step", ".bs-flow", ".bs-chip ", ".bs-chips", ".bs-row2", ".bs-search "):
        assert cls not in CSS, cls
    for cls in ('"bs-step', '"bs-flow', '"bs-chip', '"bs-row2', 'className="bs-search'):
        assert cls not in APP, cls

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


# ── บั้งพัก (ย้ายแผงไปชิป ยังไม่รู้บั้ง) ──
def bx(k, no, ship="", cntr="", items=(), **kw):
    return {"_k": k, "box_no": no, "kind": "panel", "ship": ship, "cntr": cntr,
            "items": [{"_k": f"{k}i{n}", "item": it, "pos": p} for n, (it, p) in enumerate(items)], **kw}


BOXES = [
    bx("a", "BB-L09-C17", "#BB12", "CNTR-041", [("UA0930", "A"), ("UA0926", "B")], id=11),
    bx("b", "BB-L09-C18", "#BB12-1", "CNTR-042", [("UA0901", "A")], id=12),
]


@P
def test_plp_008_holding_box_number_is_english_without_hash(js):
    """TC-PLP-008 ชิป #BB12-1 → บั้งพัก BB12-1-TBD (ไม่มี # ไม่มีภาษาไทย)"""
    assert js("tbdBoxNo", "#BB12-1", m="pv") == "BB12-1-TBD"
    assert js("tbdBoxNo", "", m="pv") == ""
    assert js("isTbdBox", {"box_no": "bb12-1-tbd"}, m="pv") is True
    assert js("isTbdBox", {"box_no": "BB-L09-C17"}, m="pv") is False


@P
def test_plp_009_move_to_ship_creates_holding_box(js):
    """TC-PLP-009 ย้ายแผงไปชิปที่ยังไม่มีบั้งพัก → สร้างบั้งพัก (ไม่มีตู้ · ยังไม่บันทึก) แล้วแผงย้ายเข้า"""
    r = js("moveItemTo", BOXES, "a", "ai0", {"ship": "#BB12-1", "newK": "n1"}, m="pv")
    t = next(b for b in r["boxes"] if b["_k"] == "n1")
    assert r["created"] is True and r["targetK"] == "n1" and r["removed"] is False
    assert t["box_no"] == "BB12-1-TBD" and t["ship"] == "#BB12-1" and t["cntr"] == "" and t["_new"] and t["_dirty"]
    assert [i["item"] for i in t["items"]] == ["UA0930"]
    src = next(b for b in r["boxes"] if b["_k"] == "a")
    assert src["_dirty"] and [i["item"] for i in src["items"]] == ["UA0926"]


@N
def test_plp_010_second_move_reuses_one_holding_box_per_ship(js):
    """TC-PLP-010 แผงที่ 2 ไปชิปเดียวกัน → เข้าบั้งพักใบเดิม (ไม่สร้างซ้อน) · ตำแหน่งชนกัน = ล้างตำแหน่ง"""
    r1 = js("moveItemTo", BOXES, "a", "ai0", {"ship": "#BB12-1", "newK": "n1"}, m="pv")
    r2 = js("moveItemTo", r1["boxes"], "b", "bi0", {"ship": "#BB12-1", "newK": "n2"}, m="pv")
    tbd = [b for b in r2["boxes"] if b["box_no"] == "BB12-1-TBD"]
    assert r2["created"] is False and len(tbd) == 1 and r2["targetK"] == "n1"
    assert [(i["item"], i["pos"]) for i in tbd[0]["items"]] == [("UA0930", "A"), ("UA0901", "")]
    assert not any(b["_k"] == "n2" for b in r2["boxes"])


@N
def test_plp_011_no_option_to_move_into_own_holding_box(js):
    """TC-PLP-011 แผงในบั้งพักของชิปไหน ไม่มีตัวเลือกย้ายไปชิปนั้นซ้ำ · สั่งตรงๆ ก็ไม่ทำอะไร"""
    r1 = js("moveItemTo", BOXES, "a", "ai0", {"ship": "#BB12-1", "newK": "n1"}, m="pv")
    tbd = next(b for b in r1["boxes"] if b["_k"] == "n1")
    opts = [o["ship"] for o in js("moveShipOptions", r1["boxes"], tbd, m="pv")]
    assert "#BB12-1" not in opts and "#BB12" in opts
    assert "#BB12-1" in [o["ship"] for o in js("moveShipOptions", r1["boxes"], None, m="pv")]
    assert js("moveItemTo", r1["boxes"], "n1", "ai0", {"ship": "#BB12-1", "newK": "x"}, m="pv") is None


@P
def test_plp_012_empty_holding_box_is_removed(js):
    """TC-PLP-012 ย้ายแผงสุดท้ายออกจากบั้งพักไปบั้งจริง → ลบบั้งพัก (ที่บันทึกแล้ว = ส่ง id ไปลบ)"""
    r1 = js("moveItemTo", BOXES, "a", "ai0", {"ship": "#BB12-1", "newK": "n1"}, m="pv")
    saved = [dict(b, id=99) if b["_k"] == "n1" else b for b in r1["boxes"]]
    r2 = js("moveItemTo", saved, "n1", "ai0", {"k": "b"}, m="pv")
    assert r2["removed"] is True and r2["deletedId"] == 99
    assert not any(b["box_no"] == "BB12-1-TBD" for b in r2["boxes"])
    assert "UA0930" in [i["item"] for b in r2["boxes"] if b["_k"] == "b" for i in b["items"]]


@N
def test_plp_013_holding_box_kept_when_not_empty_or_scanned(js):
    """TC-PLP-013 บั้งพักยังมีแผง / มีตู้ / เป็นบั้งหน้าเครื่อง / เคยสแกนแพ็ก → ไม่ลบ · บั้งจริงที่ว่างไม่ถูกลบ"""
    two = [bx("t", "BB12-1-TBD", "#BB12-1", "", [("U1", "A"), ("U2", "B")]), bx("r", "BB-L01-C01", "#BB12-1")]
    assert js("moveItemTo", two, "t", "ti0", {"k": "r"}, m="pv")["removed"] is False
    for extra in ({"cntr": "CNTR-001"}, {"has_bunk": True}, {"packed": 3}):
        one = [bx("t", "BB12-1-TBD", "#BB12-1", items=[("U1", "A")], **extra), bx("r", "BB-L01-C01", "#BB12-1")]
        assert js("moveItemTo", one, "t", "ti0", {"k": "r"}, m="pv")["removed"] is False, extra
    real = [bx("r", "BB-L01-C01", "#BB12-1", items=[("U1", "A")]), bx("s", "BB-L01-C02", "#BB12-1")]
    r = js("moveItemTo", real, "r", "ri0", {"k": "s"}, m="pv")
    assert r["removed"] is False and any(b["_k"] == "r" for b in r["boxes"])


@N
def test_plp_014_export_warns_but_does_not_block():
    """TC-PLP-014 ดาวน์โหลด Packing List ตอนมีบั้งพัก → เตือน (ไม่ return) · บั้งพักไม่ถูกสร้าง QR · แถวมีป้ายเหลือง"""
    btns = fn_body("PackFormBtns")
    i = btns.index("const tbdMsg = tbdWarnText(boxes")
    line = btns[i:btns.index("\n", i)]
    assert 'mlsToast(tbdMsg, "warn")' in line and "return" not in line
    assert btns.index("tbdWarnText") < btns.index("packingListPages")
    pk = fn_body("PackingTableModal")
    assert "!isTbdBox(b)), [boxes]);" in pk, "บั้งพักไม่ใช่บั้งจริง ห้ามสร้าง QR"
    assert pk.count('data-testid="pt-tbd"') == 2, "ป้ายบั้งพักทั้งมุมตารางและมุมฟอร์ม"
    assert pk.count('list={isTbdBox(b) ? "pt-mv-" + b._k : "pt-box-list"}') == 2
    assert "moveItemTo(boxes, k, ik" in pk and "setDeleted((d) => [...d, r.deletedId])" in pk
    assert ".pt-table tr.pt-r.tbd" in CSS


@P
def test_plp_015_warn_text(js):
    """TC-PLP-015 ข้อความเตือนบอกจำนวน + ชื่อบั้งพัก · ไม่มีบั้งพัก = ไม่เตือน"""
    assert js("tbdWarnText", BOXES, m="pv") == ""
    bs = BOXES + [bx("t", "BB12-1-TBD", "#BB12-1", items=[("U1", "A")])]
    th, en = js("tbdWarnText", bs, m="pv"), js("tbdWarnText", bs, True, m="pv")
    assert "1 บั้ง" in th and "BB12-1-TBD" in th and "BB12-1-TBD" in en and "holding" in en

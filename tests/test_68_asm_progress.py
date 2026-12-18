r"""TC-APG — หน้าเครื่องซับ / แผง / แพ็ก: สแกนแม่ → สแกนลูก + ใส่จำนวน → ครบแล้วบันทึก

1) asmProgress (src/asmProgress.js) = ตัวนับครบชุดเดียว ใช้ทั้งหัว ตาราง "ของที่ต้องใส่" ปุ่มบันทึก และคำเตือนก่อนบันทึก
   ต้องใช้ = BOM ต่อชุด × (ทำไว้แล้ว + รอบนี้) · แพ็ก = บั้ง 1 ใบ · สแกนแล้ว = บันทึกแล้ว + รอบนี้ (รวมจำนวน ไม่ใช่นับแถว)
2) จำนวนเริ่มในกล่องใส่จำนวน = ที่ยังขาดของเบอร์นั้น (อย่างน้อย 1)
3) หน้าจอ: แถบขั้น 1-2-3 · จำนวนชุด −/+ บนหัว (ไม่มีหน้าถามจำนวนแยกสำหรับซับ/แผง) · ไม่ครบแล้วบันทึก = ถามก่อน (แพ็กด้วย)
   ไม่มี BOM = ตารางเดิม บันทึกได้เหมือนเดิม · ปุ่มเดิมอยู่ครบ · โค้ดปิดงานอัตโนมัติที่ปิดไว้ถูกลบ
"""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
STATION = (SRC / "Station.jsx").read_text(encoding="utf-8")
STN_CSS = (SRC / "station.css").read_text(encoding="utf-8")
P, N = pytest.mark.positive, pytest.mark.negative

BOM = [{"child_pm_id": 1, "part_no": "A", "qty": 2}, {"child_pm_id": 2, "part_no": "B", "qty": 1}]


def prog(js, **kw):
    return js("asmProgress", kw, m="ap")


def row(p, pm):
    return next(r for r in p["rows"] if r["child_pm_id"] == pm)


def fn_body(src, head, nxt):
    i = src.index(head)
    return src[i:src.index(nxt, i + len(head))]


# ── 1) ตัวนับครบ ────────────────────────────────────────────────────────
@P
def test_sub_make_3_needs_bom_times_3(js):
    p = prog(js, bom=BOM, session=[{"child_pm_id": 1, "qty": 6}, {"child_pm_id": 2, "qty": 2}], parentQty=3)
    assert p["sets"] == 3
    assert (row(p, 1)["need"], row(p, 1)["have"], row(p, 1)["status"]) == (6, 6, "done")
    assert (row(p, 2)["need"], row(p, 2)["have"], row(p, 2)["left"], row(p, 2)["status"]) == (3, 2, 1, "short")
    assert (p["need"], p["have"], p["left"], p["state"], p["complete"]) == (9, 8, 1, "short", False)


@P
def test_qty_is_summed_not_rows(js):
    p = prog(js, bom=BOM, session=[{"child_pm_id": 1, "qty": 1}, {"child_pm_id": 1, "qty": 1}, {"child_pm_id": 2, "qty": 1}], parentQty=1)
    assert p["complete"] and p["state"] == "complete"


@P
def test_parent_qty_change_recomputes(js):
    sess = [{"child_pm_id": 1, "qty": 2}, {"child_pm_id": 2, "qty": 1}]
    assert prog(js, bom=BOM, session=sess, parentQty=1)["complete"]
    p2 = prog(js, bom=BOM, session=sess, parentQty=2)
    assert not p2["complete"] and p2["left"] == 3


@P
def test_panel_add_to_existing_pieces(js):
    # รอบนี้ 0 ชุด (ใส่ของเพิ่มในชิ้นเดิม) · ทำไว้แล้ว 2 → ต้องใช้ BOM×2 · ของที่บันทึกไว้แล้วนับรวม
    bom = [{"child_pm_id": 1, "part_no": "A", "qty": 1}]
    p = prog(js, bom=bom, installed=[{"child_pm_id": 1, "qty": 1}], parentQty=0, madeSum=2)
    assert (p["sets"], row(p, 1)["need"], row(p, 1)["have"], p["left"]) == (2, 2, 1, 1)
    p2 = prog(js, bom=bom, installed=[{"child_pm_id": 1, "qty": 1}], session=[{"child_pm_id": 1, "qty": 1}], parentQty=0, madeSum=2)
    assert p2["complete"] and row(p2, 1)["now"] == 1


@P
def test_more_round_adds_to_made(js):
    # ทำไว้แล้ว 1 + รอบนี้ 2 = 3 ชุด
    assert prog(js, bom=BOM, parentQty=2, madeSum=1)["sets"] == 3


@P
def test_pack_bunk_with_items_installed(js):
    bom = [{"child_pm_id": 7, "part_no": "U1", "qty": 3}]
    inst = [{"child_pm_id": 7, "qty": 1}, {"child_pm_id": 7, "qty": 1}]
    p = prog(js, bom=bom, installed=inst, session=[{"child_pm_id": 7, "qty": 1}], pack=True, parentQty=5, madeSum=4)
    assert p["sets"] == 1 and p["complete"] and row(p, 7)["have"] == 3


@N
def test_outside_bom_is_extra_row_not_blocking(js):
    p = prog(js, bom=BOM, session=[{"child_pm_id": 1, "qty": 2}, {"child_pm_id": 2, "qty": 1}, {"child_pm_id": 9, "part_no": "Z", "qty": 2}], parentQty=1)
    assert [x["part_no"] for x in p["extra"]] == ["Z"] and p["extra"][0]["have"] == 2
    assert p["state"] == "complete" and p["over"] == 0 and p["extraQty"] == 2


@N
def test_over_in_bom_row(js):
    p = prog(js, bom=BOM, session=[{"child_pm_id": 1, "qty": 3}, {"child_pm_id": 2, "qty": 1}], parentQty=1)
    assert row(p, 1)["status"] == "over" and row(p, 1)["over"] == 1 and p["state"] == "over"


@N
def test_short_wins_over_over(js):
    p = prog(js, bom=BOM, session=[{"child_pm_id": 1, "qty": 5}], parentQty=1)
    assert p["state"] == "short" and p["left"] == 1 and p["over"] == 3


@N
def test_no_bom(js):
    p = prog(js, bom=[], session=[{"child_pm_id": 1, "qty": 1}], parentQty=1)
    assert p["state"] == "nobom" and not p["hasBom"] and not p["complete"] and p["rows"] == []


@P
def test_short_rows_sorted_first(js):
    bom = [{"child_pm_id": 1, "part_no": "A", "qty": 1}, {"child_pm_id": 2, "part_no": "B", "qty": 1}, {"child_pm_id": 3, "part_no": "C", "qty": 1}]
    p = prog(js, bom=bom, session=[{"child_pm_id": 1, "qty": 1}, {"child_pm_id": 3, "qty": 2}], parentQty=1)
    assert [r["part_no"] for r in p["rows"]] == ["B", "C", "A"]


@P
def test_optional_glass_short_does_not_block(js):
    bom = [{"child_pm_id": 1, "part_no": "A", "qty": 1}, {"child_pm_id": 2, "part_no": "GL", "qty": 1, "optional": True}]
    p = prog(js, bom=bom, session=[{"child_pm_id": 1, "qty": 1}], parentQty=1)
    assert p["complete"] and row(p, 2)["status"] == "opt" and p["need"] == 1


@N
def test_all_optional_bom_is_counted(js):
    bom = [{"child_pm_id": 2, "part_no": "GL", "qty": 1, "optional": True}]
    p = prog(js, bom=bom, parentQty=1)
    assert p["state"] == "short" and row(p, 2)["status"] == "short"


@N
@pytest.mark.parametrize("q,expect", [(None, 1), ("", 1), ("3", 3), (0, 1), (-2, 1), (2.7, 2)])
def test_bad_qty_values(js, q, expect):
    p = prog(js, bom=[{"child_pm_id": 1, "part_no": "A", "qty": q}], parentQty=1)
    assert row(p, 1)["need"] == expect


@N
def test_duplicate_bom_rows_merge(js):
    bom = [{"child_pm_id": 1, "part_no": "A", "qty": 1}, {"child_pm_id": 1, "part_no": "A", "qty": 2}]
    p = prog(js, bom=bom, parentQty=1)
    assert len(p["rows"]) == 1 and p["rows"][0]["need"] == 3


@N
@pytest.mark.parametrize("pq,made,sets", [(0, 0, 1), (None, None, 1), ("x", 0, 1), (-3, 2, 2)])
def test_sets_at_least_one(js, pq, made, sets):
    assert js("asmSets", {"parentQty": pq, "madeSum": made}, m="ap") == sets


# ── 2) จำนวนเริ่มในกล่องใส่จำนวน ─────────────────────────────────────────
@P
def test_default_qty_is_remaining(js):
    p = prog(js, bom=BOM, session=[{"child_pm_id": 1, "qty": 1}], parentQty=3)
    assert js("defaultChildQty", p, 1, 1, m="ap") == 5
    assert js("defaultChildQty", p, 2, 1, m="ap") == 3


@N
def test_default_qty_done_or_outside_falls_back(js):
    p = prog(js, bom=BOM, session=[{"child_pm_id": 1, "qty": 2}], parentQty=1)
    assert js("defaultChildQty", p, 1, 1, m="ap") == 1      # ครบแล้ว
    assert js("defaultChildQty", p, 99, 1, m="ap") == 1     # ไม่อยู่ใน BOM
    assert js("defaultChildQty", None, 1, 0, m="ap") == 1   # ไม่มีข้อมูล ยังอย่างน้อย 1


# ── 3) หน้าจอ / การไหล ─────────────────────────────────────────────────────
WS = fn_body(STATION, "function AsmWorksheet(", "\nfunction ")


@P
def test_worksheet_uses_shared_progress():
    assert 'from "./asmProgress.js"' in STATION
    # คำนวณครั้งเดียวที่ตัวแม่ แล้วส่งให้หัว / ตาราง / ปุ่ม / คำเตือนก่อนบันทึกใช้ชุดเดียวกัน
    assert STATION.count("asmProgress(") == 1
    assert "prog={asmProg}" in STATION and "P.rows" in WS and "P.complete" in WS


@P
def test_step_bar_three_steps():
    assert 'className="asw-steps"' in WS
    for th in ("สแกนเบอร์แม่", "สแกนลูก + ใส่จำนวน", "บันทึก"):
        assert th in WS


@P
def test_no_separate_qty_screen_for_sub_panel():
    # หน้าถามจำนวนแยกเหลือเฉพาะติดกระจก · ซับ/แผง = −/+ บนหัว
    assert "if (isGlz && !qtyLocked)" in WS
    assert "(isSub || isPnl || isGlz) && !qtyLocked" not in WS
    assert 'className="asw-qstep"' in WS


@P
def test_parent_qty_stepper_min_one_and_keeps_add_to_existing():
    head = WS[WS.index('className="asw-qstep"'):]
    assert "Math.max(1," in head[:1500]
    assert "ใส่ของเพิ่มในชิ้นเดิม" in WS   # reMore = 0 ชุดยังเลือกได้


@P
def test_pend_default_from_remaining():
    assert "defaultChildQty(" in STATION
    scan = fn_body(STATION, "const defQty", "\n")
    assert "defaultChildQty" in scan


@P
def test_warn_before_save_covers_pack_and_uses_progress():
    body = fn_body(STATION, "async function asmWarnBeforeSave", "\n  async function ")
    assert "isPackingDept(dept)" in body
    assert "asmProgress(" in body or "asmProg" in body


@P
def test_complete_beep():
    assert re.search(r"completeBeep\(\)", STATION)


@N
def test_dead_auto_close_removed():
    for s in ("ASM_AUTO_CLOSE", "asmAutoIn", "asmBomMet", "subAuto", "autoIn"):
        assert s not in STATION, s


@P
@pytest.mark.parametrize("needle", [
    "asmRemoveChild(", "asmRemoveInstalled(", "asmUndoRemove", "openPhoto", "AsmManualInput", "asmOpenCam",
    "เปลี่ยนเบอร์", "เปลี่ยนบั้ง", "บันทึกติดกระจก",
])
def test_existing_controls_kept(needle):
    assert needle in WS


@P
def test_new_controls_tap_size():
    for sel in (".asw-qstep button", ".asw-save"):
        i = STN_CSS.index(sel)
        block = STN_CSS[i:STN_CSS.index("}", i)]
        assert "var(--tap)" in block, sel


@P
def test_step3_says_save_allowed_when_short_and_done_when_all_in():
    # ยังขาดแต่มีของรอบนี้ = บันทึกได้ (ต้องยืนยัน) ต้องบอกบนแถบขั้น · ครบจากของเดิม ไม่มีอะไรใหม่ = ไม่ค้างขั้น 2
    assert "const allIn = done && n === 0;" in WS
    assert "const saveShort = !!P && n > 0 && !done && shortLeft > 0;" in WS
    assert 'saveShort ? " warn"' in WS and "บันทึกได้ · ยังขาด" in WS
    assert 't("ครบแล้ว", "Complete")' in WS
    assert ".asw-step.warn" in STN_CSS


@P
def test_parent_kind_label_translated():
    assert 't("แผง", "Panel")' in WS and 't("ซับประกอบ", "Sub")' in WS
    assert '"แผง" : pkind' not in WS


@P
@pytest.mark.parametrize("sel", [".asw-hlabel {", "table.asw-tab thead th {", ".asw-ring span {", "table.asw-need .pn-name {", ".asw-stitle .hint {"])
def test_small_labels_use_central_size(sel):
    assert "--st-fs-label:" in STN_CSS
    i = STN_CSS.index(sel)
    assert "var(--st-fs-label)" in STN_CSS[i:STN_CSS.index("}", i)], sel


@P
def test_bottom_buttons_clear_home_bar():
    i = STN_CSS.index(".asw-actions {")
    assert "env(safe-area-inset-bottom)" in STN_CSS[i:STN_CSS.index("}", i)]


@P
def test_one_change_button_per_head_left_side():
    """แถบเบอร์แม่ (ซับ · แผง · แพ็ก · ติดกระจก) มีปุ่มเปลี่ยนเบอร์ปุ่มเดียว อยู่ซ้ายสุด ก่อนชื่อเบอร์ — ยังถามยืนยันถ้ามีลูกค้าง"""
    heads = [m.start() for m in re.finditer(r'<div className="asw-head">', STATION)]
    assert len(heads) == 2
    for h in heads:
        blk = STATION[h:STATION.index("\n        </div>\n", h)]
        assert blk.count('className="asw-change"') == 1, blk[:200]
        assert blk.index('className="asw-change"') < blk.index('className="asw-hgrow"')
    assert '← {isPack ? t("เปลี่ยนบั้ง", "Change bunk") : t("เปลี่ยนเบอร์", "Change part")}' in STATION
    assert '← {t("เปลี่ยนเบอร์", "Change part")}' in STATION
    assert 'confirmText: t("ทิ้ง", "Discard")' in fn_body(STATION, "const asmBack = async () => {", "asmReset();")


@P
def test_change_button_glove_size_dark_border_not_status_color():
    i = STN_CSS.index(".asw-change {")
    rule = STN_CSS[i:STN_CSS.index("}", i)]
    for x in ("min-height: 48px", "background: var(--surface)", "border: 2px solid var(--text)", "font-size: 15px"):
        assert x in rule, x
    assert not re.search(r"\.asw-change\s*\{[^}]*(warn|amber|orange|--st-alert)", STN_CSS)
    assert ".dept-packing .asw-change" not in STN_CSS

"""TC-LBLHW — ป้ายแผง 1 OF N เท่านั้น · อุปกรณ์ในล็อตไม่นับซ้ำกับที่ติดซับ / แผง

ที่มา: ผู้ใช้ 2026-12-10
- "แผงต้องไม่มีตรงนี้ ต้องเป็น 1 ต่อ 1 เท่านั้น เพราะมันมี address" (หน้าพิมพ์ป้าย สวิตช์ 1 OF N / ทั้งล็อต)
- ป้ายเยอะ (> 600 ใบ) → เบราว์เซอร์บล็อกหน้าต่างพิมพ์ (เปิดหลังเตรียม QR เสร็จ ไม่ได้อยู่ในจังหวะกด)
- อุปกรณ์ในล็อต (ใบมี 24 แต่ล็อตเบิก 40): เลือกซับ + ติ๊กอุปกรณ์ครบในล็อตเดียวกัน → สกรูในซับถูกนับ 2 รอบ
"""
from pathlib import Path

import pytest

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
APP = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
LOTS = (ROOT / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")
LABELS = (ROOT / "src" / "labels.js").read_text(encoding="utf-8")


@R
def test_panel_scope_forced_unit():
    """TC-LBLHW-001 แผง = 1 OF N เสมอ (scopeOf / displayed / setLotScope / จำค่าเดิม)"""
    assert 'const scopeOf = (rid) => (panelRid.has(rid) ? "unit" :' in APP
    assert 'partById.get(u.part_master_id)?.kind === "panel"' in APP
    assert "if (panelRid.has(u.release_id) || (scopeOverride[u.release_id] || labelScope) === \"unit\") unitOut.push(u);" in APP
    assert '(scope === "lot" && panelRid.has(rid))) return;' in APP
    assert "if (!sv || panelRid.has(rid)) continue;" in APP


@R
def test_panel_row_has_no_lot_button():
    """TC-LBLHW-002 แถวแผงในรายการเบอร์ไม่มีปุ่ม "ทั้งล็อต" · ปุ่มหลักกดไม่ได้เมื่อมีแต่แผง"""
    assert '{panelRid.has(r.release_id) ? null : <span className="qs-seg"' in APP   # แถวแผง: ไม่มีสวิตช์ชนิดป้ายเลย (ผู้ใช้ "เอาออกไปเลย")
    assert '{allPanel ? <div className="qs-all"><span className="qs-lab">ป้ายแผง · 1 OF N' in APP   # มีแต่แผง: ไม่มีสวิตช์หลัก


@R
def test_print_window_opened_on_click():
    """TC-LBLHW-003 ป้ายเยอะ: เปิดหน้าต่างพิมพ์ตอนกด แล้วส่งต่อให้ printLabels (ไม่โดนบล็อก popup)"""
    assert "printWinRef.current = w;" in APP
    assert "showCode, win, getSvg });" in APP
    assert "opts.win && !opts.win.closed ? opts.win : window.open(" in LABELS


@R
def test_lot_hw_left_subtracts_same_lot_subs():
    """TC-LBLHW-004 อุปกรณ์ "เหลือ" หักส่วนที่ติดแผง / ซับที่เลือกในล็อตเดียวกัน + ตอนบันทึกตัดไม่ให้เกิน"""
    assert "const hwWithSel = useMemo(" in LOTS
    assert "looseHwLeft(h.qty, hwDoneOf(h.code), hwPending.get(NC(h.code)), hwWithSel.get(NC(h.code)))" in LOTS   # ตัวเลขจริงทดสอบใน TC-PLAN-083..085
    assert "Math.min(selHw.get(h.code) || 0, hwLeft(h))" in LOTS


@R
def test_reused_print_window_is_cleared():
    """TC-LBLHW-005 หน้าต่างพิมพ์ที่เปิดไว้ก่อน ต้อง document.open() ก่อนเขียนป้าย (เดิมหน้าแรก = "กำลังเตรียมป้าย…")"""
    i = LABELS.index("export function printLabels")
    blk = LABELS[i:i + 900]
    assert blk.index("w.document.open();") < blk.index("w.document.write(html);")


@R
def test_panel_without_address_uses_block_label():
    """TC-LBLHW-006 แผงที่ยังไม่มีที่อยู่ (เช่นจาก Packing) ใช้ป้ายแบบใหม่ ไม่ตกไปป้ายแบบเก่า (MDF NO. / REL NO.)"""
    assert '...(!glassOf && part.kind === "panel" ? { panel: true } : {}),' in APP
    assert "if ((L.addr || L.panel) && !L.panelNo && blockOk) return panelBlock(u, L, svg);" in LABELS


@R
def test_label_size_follows_tab():
    """TC-LBLHW-007 หน้าพิมพ์ QR: แท็บ Sub-Assembly / Assembly / Glass / Packing = 7.5 × 4 (ขนาดที่ผู้ใช้เลือกเองไม่ถูกทับ)"""
    assert 'const DEPT_PRESET = { sub: "75x40", panel: "75x40", glass: "75x40", packing: "75x40" };' in APP
    assert 'setLabelPreset((cur) => (AUTO_PRESET.has(cur) ? (DEPT_PRESET[v] || "76x12") : cur));' in APP


@R
def test_bunk_label_grid_fills_space():
    """TC-LBLHW-008 ป้ายบั้ง: ≤ 4 แผง ตัวใหญ่ขึ้น · เกิน 8 แผง (+N) ตัวเล็กลงให้พอความสูง · แถวในกล่องเว้นระยะเท่ากัน (ไม่มีช่องว่างกองที่เดียว)"""
    assert 'bkgrid${B.items.length <= 4 ? " few" : B.items.length > 8 ? " many" : ""}' in LABELS
    assert "flex-direction: column; justify-content: space-evenly;" in LABELS


REL_LOTS = (ROOT / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")


@R
def test_modify_review_offers_released_sync():
    """TC-LBLHW-009 กล่องยืนยัน Modify: เปลี่ยนวัสดุ / ความยาวของเบอร์ที่ปล่อยแล้ว → มีช่องติ๊ก "เปลี่ยนล็อตที่ปล่อยแล้วเป็นค่าใหม่ด้วย"
    ติ๊กแล้วบันทึก = อัปเดตแถวที่ปล่อยแล้วต่อทันที (ผู้ใช้ "ใครจะไปหาเจอ" ปุ่มอัปเดต ›)"""
    assert 'data-testid="mod-review-sync"' in REL_LOTS
    assert 'review.res(review.sync ? "sync" : true)' in REL_LOTS
    assert 'if (ok === "sync" && api.syncReleasedRows && matOn.length)' in REL_LOTS


@R
def test_panel_block_label_has_n_of_n():
    """TC-LBLHW-010 (SIM6) ป้ายแผงแบบบล็อก: มีที่อยู่ = ไม่มี 1 OF N (1 ต่อ 1) · ไม่มีที่อยู่ = มี 1 OF N (หลายใบหน้าตาเหมือนกัน แยกด้วยตาได้)"""
    assert 'kind: "ASSY", mid: cols([["ADDRESS", L.addr || "-"]]), of: L.addr ? "" : L.qtyText || "" });' in LABELS
    assert 'of: L.qtyText || ""' in LABELS   # ซับ / กระจก ยังมี
    assert '<span class="pof">' in LABELS


@R
def test_loose_hw_reserves_unreleased_assemblies():
    """TC-LBLHW-011 (SIM1) อุปกรณ์ "เหลือ" กันส่วนที่จะมากับแผง / ซับที่ยังไม่ปล่อย — เดิมเบิกก่อนแล้วปล่อยแผงทีหลัง = สกรูแผงซ้ำ (31 → 42)"""
    assert "const hwPending = useMemo(() => pendingLotHw(plan, need, rel), [plan, need, rel]);" in REL_LOTS   # ตัวเลขจริง: TC-PLAN-083..085


@R
def test_lot_trash_table_does_not_overflow():
    """TC-LBLHW-012 (SIM1) ตารางล็อตในถังขยะ: หมายเหตุขึ้นบรรทัดใหม่ + ตารางเลื่อนในกรอบ (ปุ่มกู้คืน / ลบถาวรไม่ถูกตัดที่ 1440)"""
    i = APP.index('data-testid="lot-trash-table"')
    assert 'overflowX: "auto"' in APP[i - 120:i]


def test_hw_coming_with_unreleased_sub_is_explained():
    """ผู้ใช้ 2026-12-10: เลือกอุปกรณ์ 7 ตัวจาก Total Part แต่หน้าปล่อยเหลือ 2 — 5 ตัวติดในซับที่ยังไม่ปล่อย
    แถวต้องบอก "มากับซับ …" (ไม่ใช่ ✓) + ปุ่มปล่อยพร้อมซับ · แถบอธิบายบนตาราง · ติ๊กแผง/ซับแล้วไม่ทิ้งอุปกรณ์ที่ติ๊กไว้"""
    from pathlib import Path
    rl = (Path(__file__).resolve().parent.parent / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")
    core = (Path(__file__).resolve().parent.parent / "src" / "release" / "releaseCore.js").read_text(encoding="utf-8")
    assert "m.src.get(k).push({ kind: r.kind, code: r.code, qty: r.qty, n })" in core   # ย้ายไป pendingLotHw 2026-12-14
    assert "const hwComing = (h) =>" in rl and "const pickComing = (list) =>" in rl
    assert 'data-testid="rl-hw-coming"' in rl and 'data-testid="rl-hw-pick"' in rl and 'data-testid="rl-hw-comingbar"' in rl
    assert rl.count("parts: new Map(s0.parts), hw: new Map(s0.hw || []) };   // ★ 2026-12-10 เดิมทิ้งอุปกรณ์ที่ติ๊กไว้") == 2

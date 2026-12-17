r"""TC-SUBLBL — ป้าย QR ของซับ แบบใหม่ (โครงเดียวกับป้ายแผง) เมื่อป้ายสูงพอ · ป้ายเตี้ยยังเป็นแบบ MDF / REL เดิม

บรรทัด 1 เบอร์ซับตัวใหญ่ · บรรทัด 2 MDF NO. · REL NO. + 1 OF N ชิดขวา · บรรทัด 3 รหัส + ชื่อโปรเจค
เกณฑ์สลับแบบ = blockOk เดียวกับป้ายแผง · แท็บ Sub-Assembly ตั้ง 9 × 3 ซม. ให้ (ขนาดที่ผู้ใช้เลือกเองไม่ถูกทับ)
เทสในเบราว์เซอร์ (tests/browser/sub_label.jsx): 3 ขนาด × 1 ป้าย/หน้า · A4 × รหัสใต้ป้าย · ไม่ล้น ไม่ชน ไม่มี … · ถอด QR ตรงรหัส
"""
import json
import subprocess
from pathlib import Path

import pytest
from test_50_packing_qty import _web

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
LABELS = (ROOT / "src" / "labels.js").read_text(encoding="utf-8")
APP = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
BROWSER = ["roll_90x30", "sheet_90x30", "roll_90x30_code", "sheet_90x30_code",
           "roll_76x12", "sheet_76x12", "roll_76x12_code", "sheet_76x12_code",
           "roll_90x15", "sheet_90x15", "roll_90x15_code", "sheet_90x15_code", "qr_decodes_to_code"]


@R
def test_sublbl_001_sub_flag_from_part_kind():
    assert '...(!glassOf && part.kind === "subassembly" ? { sub: true } : {}),' in APP


@R
def test_sublbl_002_same_switch_as_panel_and_after_bunk_glass_panel():
    body = LABELS[LABELS.index("const labelCells = units.map("):]
    order = [body.index(x) for x in ("if (L.bunk && bunkOk)", "if (L.panelNo && blockOk)",
                                     "if ((L.addr || L.panel) && !L.panelNo && blockOk)", "if (L.sub && blockOk) return subBlock(u, L, svg);")]
    assert order == sorted(order)


@R
def test_sublbl_003_sub_tab_presets_9x3_without_overriding_user_pick():
    assert 'const DEPT_PRESET = { sub: "90x30", panel: "90x30", glass: "90x30", packing: "90x40" };' in APP
    assert 'setLabelPreset((cur) => (AUTO_PRESET.has(cur) ? (DEPT_PRESET[v] || "76x12") : cur));' in APP


@R
def test_sublbl_004_middle_row_uses_shared_fit_not_ellipsis():
    """แถวกลางอยู่ใน .pinfo .pv = ตัวย่อตัวอักษรเป็นรอบตัวเดียวกับ test_64 (ไม่เพิ่มการวัดทีละใบ)"""
    assert '<div class="sr"><div class="pv">${mid}</div>' in LABELS
    i = LABELS.index(".pinfo .sr .pv {")
    assert "text-overflow" not in LABELS[i:LABELS.index("}", i)]
    assert ".pinfo .sr .pof { flex-shrink: 0;" in LABELS


@pytest.fixture(scope="module")
def results():
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server — ข้ามเทสในเบราว์เซอร์")
    r = subprocess.run(["node", str(ROOT / "tests" / "ui_browser.mjs"), base, "/tests/browser/sub_label.jsx"],
                       capture_output=True, text=True, encoding="utf-8", timeout=300)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), (res.get("error") or r.stderr[-800:], res.get("console"))
    return res


@R
@pytest.mark.parametrize("name", BROWSER)
def test_sublbl_005_browser(results, name):
    got = {o["name"]: o for o in results["out"]}
    assert name in got and got[name]["ok"], got.get(name)


@R
def test_sublbl_006_all_listed_no_page_errors(results):
    assert sorted(o["name"] for o in results["out"]) == sorted(BROWSER)
    assert not results["console"], results["console"]

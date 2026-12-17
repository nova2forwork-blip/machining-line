r"""TC-SUBLBL — ป้าย QR แบบบล็อก แบบเดียวกันทุกแผนก (ซับ · แผง · กระจก · บั้ง) เมื่อป้ายสูงพอ · ป้ายเตี้ยยังเป็นแบบแถวเดิม

QR (ขอบขาว) │ เส้นตั้ง │ ชื่อตัวใหญ่ + ป้ายชนิด (ตัวย่อ SUB / ASSY / GLASS / PACK ให้อยู่บรรทัดเดียวกับชื่อ) · ช่องข้อมูล (หัวเล็กเหนือค่า) + จำนวนในกรอบ
· [รหัส] + ชื่อโปรเจคบรรทัดเดียว · ขาว-ดำล้วน (เครื่องพิมพ์ความร้อน) · ขนาดมาตรฐาน 7.5 × 4 ซม. ทุกแท็บ (ขนาดที่ผู้ใช้เลือกเองไม่ถูกทับ)
เทสในเบราว์เซอร์ (tests/browser/sub_label.jsx): 5 ขนาด × 1 ป้าย/หน้า · A4 × รหัสใต้ป้าย · ไม่ล้น ไม่ชน ไม่สูงเกิน ไม่มี … · ถอด QR ตรงรหัส
"""
import json
import re
import subprocess
from pathlib import Path

import pytest
from test_50_packing_qty import _web

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
LABELS = (ROOT / "src" / "labels.js").read_text(encoding="utf-8")
APP = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
BROWSER = [f"{m}_{s}{c}" for s in ("75x40", "90x30", "90x40", "76x12", "90x15") for m in ("roll", "sheet") for c in ("", "_code")]
BROWSER += ["qr_decodes_to_code_75x40", "qr_decodes_to_code_90x30"]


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
def test_sublbl_003_tabs_preset_75x40_without_overriding_user_pick():
    assert '{ value: "75x40", label: "7.5 × 4 ซม. (ซับ · แผง · กระจก · บั้ง)", w: 75, h: 40 },' in LABELS
    assert 'const DEPT_PRESET = { sub: "75x40", panel: "75x40", glass: "75x40", packing: "75x40" };' in APP
    assert 'const AUTO_PRESET = new Set(["76x12", "75x40", "90x30", "90x40"]);' in APP
    assert 'setLabelPreset((cur) => (AUTO_PRESET.has(cur) ? (DEPT_PRESET[v] || "76x12") : cur));' in APP


@R
def test_sublbl_004_one_block_for_all_kinds_shared_fit_no_ellipsis():
    """ทุกแผนกผ่าน blockLabel ตัวเดียว · แถวหัว / แถวกลางย่อเป็นรอบตัวเดียวกับ test_64 · สูงเกินป้าย = fitBox ย่อทั้งกล่อง"""
    for k in ('kind: "SUB"', 'kind: "ASSY"', 'kind: "GLASS"', 'kind: "PACK"'):
        assert LABELS.count(k) == 1, k
    assert '<div class="sr">${mid}' in LABELS and '<div class="scol"><div class="scap">${k}</div><div class="pv">' in LABELS
    assert "'.c.part, .pinfo .ph, .pinfo .pv, .pinfo .sr, .pinfo .pcode, .bkc'" in LABELS
    assert "fitParts(); wrapHead(); fitProject(); fitBox();" in LABELS
    i = LABELS.index("/* ป้ายแบบบล็อก (ทุกแผนก)")
    css = LABELS[i:LABELS.index(".bkmore {", i)]
    assert "text-overflow" not in css and "ellipsis" not in css
    assert not re.search(r"#(?!000\b|fff\b)[0-9a-fA-F]{3,6}\b", css), "ป้ายต้องขาว-ดำล้วน (เครื่องพิมพ์ความร้อน)"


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

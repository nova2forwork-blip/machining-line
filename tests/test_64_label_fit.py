"""TC-LBLFIT — หน้าพิมพ์ป้าย QR: ย่อตัวอักษรที่ล้นช่องแบบเป็นรอบ (เร็ว) ได้ผลเท่าการย่อทีละใบแบบเดิมทุกช่อง

ที่มา: ป้าย 18,769 ใบ (P-184) ค้าง "กำลังเตรียมป้าย..." ~2 นาที — fitParts ย่อ 3% แล้ววัดใหม่ทีละใบ
= เบราว์เซอร์จัดหน้าใหม่ทั้งเอกสารทุกครั้ง (ล้น 12,945 ใบ) · แก้เป็นอ่านทุกใบก่อนแล้วย่อพร้อมกันเป็นรอบ
เทสในเบราว์เซอร์ (tests/browser/label_fit.jsx): เทียบกับโค้ดเดิมทุกแบบป้าย / ขนาด / 1 ป้ายต่อหน้า · A4 / พิมพ์รหัสใต้ป้าย
"""
import json
import subprocess
from pathlib import Path

import pytest
from test_50_packing_qty import _web

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
LABELS = (ROOT / "src" / "labels.js").read_text(encoding="utf-8")
CASES = ["roll_76x12", "sheet_76x12_code", "sheet_60x10", "roll_90x15_code", "roll_90x30_panel_glass",
         "sheet_90x30_panel_code", "roll_90x30_sub", "sheet_90x30_sub_code", "roll_90x40_bunk", "sheet_20x20_custom"]


@R
def test_lblfit_001_no_measure_inside_shrink_loop():
    """TC-LBLFIT-001 ห้ามกลับไปย่อ-วัดทีละใบ (while ที่อ่าน scrollWidth / tall() แล้วตั้ง fontSize ในวงเดียวกัน)"""
    i = LABELS.index("function fitParts(){")
    j = LABELS.index("window.onload = function")
    blk = LABELS[i:j]
    assert "while (el.scrollWidth" not in blk and "while (tall()" not in blk
    assert "stepRounds(st, function (s) { return s.el.scrollWidth > s.el.clientWidth + 0.5; });" in blk
    assert "stepRounds(st, function (s) { return tall(s) > s.box.clientHeight + 0.5; });" in blk


@pytest.fixture(scope="module")
def results():
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server (npm run dev:https) — ข้ามเทสในเบราว์เซอร์")
    r = subprocess.run(["node", str(ROOT / "tests" / "ui_browser.mjs"), base, "/tests/browser/label_fit.jsx"],
                       capture_output=True, text=True, encoding="utf-8", timeout=300)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), (res.get("error") or r.stderr[-800:], res.get("console"))
    return res


@R
@pytest.mark.parametrize("name", CASES)
def test_lblfit_002_same_sizes_as_one_by_one(results, name):
    """TC-LBLFIT-002 ขนาดตัวอักษรหลังย่อ = การย่อทีละใบแบบเดิม ทุกช่อง (และมีช่องที่ถูกย่อจริง)"""
    got = {o["name"]: o for o in results["out"]}
    assert name in got and got[name]["ok"], got.get(name)


@R
def test_lblfit_003_faster_than_one_by_one(results):
    """TC-LBLFIT-003 ป้าย 1,200 ใบ (1 ป้าย/หน้า 7.6 × 1.2): ย่อเป็นรอบเร็วกว่าทีละใบอย่างน้อย 3 เท่า"""
    got = {o["name"]: o for o in results["out"]}
    assert got.get("faster_than_one_by_one", {}).get("ok"), got.get("faster_than_one_by_one")


@R
def test_lblfit_004_all_listed_no_page_errors(results):
    assert sorted(o["name"] for o in results["out"]) == sorted(CASES + ["faster_than_one_by_one", "qr_string_same_as_dom", "qr_map_workers_and_fallback"])
    assert not results["console"], results["console"]


@R
def test_lblfit_005_qr_string_same_as_dom(results):
    """TC-LBLFIT-005 SVG ของ QR ที่สร้างเป็นข้อความ (qrSvgString) = outerHTML ของ <QRCodeSVG> บนจอทุกตัวอักษร (200 ค่า หลายแบบ)"""
    got = {o["name"]: o for o in results["out"]}
    assert got.get("qr_string_same_as_dom", {}).get("ok"), got.get("qr_string_same_as_dom")


@R
def test_lblfit_006_qr_map_workers_and_fallback(results):
    """TC-LBLFIT-006 qrSvgMap ครบทุกใบ ตรงลำดับ ทั้งหลาย worker / worker เดียว / เบราว์เซอร์ไม่มี Worker (ทำในเธรดหลัก)"""
    got = {o["name"]: o for o in results["out"]}
    assert got.get("qr_map_workers_and_fallback", {}).get("ok"), got.get("qr_map_workers_and_fallback")


@R
def test_lblfit_007_print_uses_worker_svgs_not_hidden_dom():
    """TC-LBLFIT-007 ป้ายเกินพรีวิว: สร้าง SVG ด้วย qrSvgMap แล้วส่ง getSvg ต่อถึง buildLabelsHtml (ไม่กลับไปเรนเดอร์ QR ซ่อนใน DOM)"""
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    assert "qrSvgMap(picked)" in app and ".then((svgs) => runPrint(picked, (u) => svgs.get(u.id) || \"\"))" in app
    assert "showCode, win, getSvg });" in app
    assert "printHidden" not in app
    assert "buildLabelsHtml(units, opts, opts.getSvg)" in LABELS
    assert 'new Worker(new URL("./qrSvg.worker.js", import.meta.url), { type: "module" })' in LABELS

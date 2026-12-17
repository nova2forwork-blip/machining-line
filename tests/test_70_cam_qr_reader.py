r"""TC-CAMQR — กล้องหน้าเครื่องต้องบอกเมื่อโหลดตัวอ่าน QR ไม่ขึ้น + dev server แยกแคชกันชน

ที่มา: ผู้ใช้ 2026-12-17 "ลองแสกนแล้วไม่ติด" (ป้ายใหม่และเก่า) — dev server ที่แท็บเล็ตใช้ตอบ jsqr.js เป็น
504 Outdated Optimize Dep (dev server หลายตัวใช้แคช dependency ที่เดียวกัน) → กล้องเปิดได้แต่ไม่มีวันสแกนติด เงียบๆ
- หน้าเครื่อง: import("jsqr") ล้ม → กล่องเตือน TH/EN + ปุ่มโหลดหน้าใหม่ (≥ 44px) · ยังพิมพ์รหัสเองได้
- vite: dev server แต่ละตัวได้ cacheDir ของตัวเอง (scripts/viteCacheDir.mjs) · jsqr เตรียมไว้ตั้งแต่เปิด
เทสในเบราว์เซอร์ (tests/browser/cam_qr_reader.jsx): กล้องจำลอง → สแกนติด · บล็อก jsqr → เห็นคำเตือน
"""
import json
import subprocess
import tempfile
from pathlib import Path

import pytest
from test_50_packing_qty import _web

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
STATION = (ROOT / "src" / "Station.jsx").read_text(encoding="utf-8")
CSS = (ROOT / "src" / "station.css").read_text(encoding="utf-8")
VITE = (ROOT / "vite.config.js").read_text(encoding="utf-8")


@R
def test_camqr_001_import_failure_sets_warning():
    assert 'try { mod = await import("jsqr"); } catch { if (!cancelled) setQrFail(true); return; }' in STATION
    i = STATION.index("{qrFail && (")
    blk = STATION[i:STATION.index("{err && ", i)]
    assert 'role="alert"' in blk and "window.location.reload()" in blk
    assert 't("โหลดหน้าใหม่", "Reload page")' in blk and "QR reader failed to load" in blk


@R
def test_camqr_002_reload_button_glove_size_theme_vars():
    rule = CSS[CSS.index(".stn-qr-fail .stn-qr-reload {"):]
    rule = rule[:rule.index("}")]
    assert "min-height: 48px" in rule
    box = CSS[CSS.index(".stn-qr-fail {"):]
    box = box[:box.index("}")]
    assert "#" not in box, "สีต้องมาจากตัวแปรกลาง"


@R
def test_camqr_003_vite_cache_per_server_and_jsqr_prebundled():
    assert 'optimizeDeps: { include: ["jsqr"] },' in VITE
    assert '...(command === "serve" && !isPreview ? { cacheDir: pickCacheDir(ROOT, mode) } : {}),' in VITE


@R
def test_camqr_004_pick_cache_dir_skips_live_owner_reuses_dead():
    with tempfile.TemporaryDirectory() as d:
        js = f"""
import {{ pickCacheDir }} from {json.dumps((ROOT / "scripts" / "viteCacheDir.mjs").as_uri())};
const root = {json.dumps(d)};
const live = new Set([111]);
const alive = (p) => live.has(p);
const a = pickCacheDir(root, "https", 111, alive);
const b = pickCacheDir(root, "https", 222, alive);
const a2 = pickCacheDir(root, "https", 111, alive);
const dev = pickCacheDir(root, "development", 333, alive);
live.delete(111);
const c = pickCacheDir(root, "https", 444, alive);
console.log(JSON.stringify({{ a, b, a2, dev, c }}));
"""
        r = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True, encoding="utf-8", timeout=60)
        out = json.loads(r.stdout.strip().splitlines()[-1])
    name = lambda p: Path(p).name  # noqa: E731
    assert name(out["a"]) == "https-0" and name(out["b"]) == "https-1", out   # อีกตัวยังทำงาน → คนละที่
    assert out["a2"] == out["a"], out                                         # ตัวเดิมรีสตาร์ต → ที่เดิม
    assert name(out["dev"]) == "development-0", out                           # คนละโหมด → คนละที่
    assert name(out["c"]) == "https-0", out                                   # เจ้าของเดิมปิดแล้ว → ใช้ซ้ำ


def _run(args):
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server — ข้ามเทสในเบราว์เซอร์")
    r = subprocess.run(["node", str(ROOT / "tests" / "ui_browser.mjs"), base, "/tests/browser/cam_qr_reader.jsx", json.dumps(args)],
                       capture_output=True, text=True, encoding="utf-8", timeout=120)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), (res.get("error") or r.stderr[-800:], res.get("console"))
    return res


@R
def test_camqr_005_browser_camera_scans_code():
    res = _run({"mode": "ok"})
    assert all(o["ok"] for o in res["out"]), res["out"]


@R
def test_camqr_006_browser_reader_blocked_shows_warning():
    res = _run({"mode": "fail", "block": ["**/jsqr.js*"]})
    assert all(o["ok"] for o in res["out"]), res["out"]

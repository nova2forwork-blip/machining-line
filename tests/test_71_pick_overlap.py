r"""TC-PKO — พาร์ทที่ซับที่เลือกไว้พ่วงมาแล้ว ห้ามนับซ้ำเงียบๆ ตอนปล่อยแบบ "เฉพาะซับ / พาร์ท"

ที่มา: ผู้ใช้ 2026-12-18 ใบ P-201 แอปนับ 13 / 25 แต่ Excel 12 / 24 — พาร์ทลูกของซับที่เลือกอยู่แล้ว
ถูกเลือกตรงซ้ำอีก ×1 (วาง PDF พาร์ทแล้วระบบเลือกให้ ×1) ยอดจึงเกิน 1 ทุกตัว
- pickOverlap (releaseCore.js): พาร์ทที่เลือกตรง ∩ พาร์ทที่ซับที่เลือกแตกลูกมา → { have, direct, total } · จับคู่ตามรหัสเต็ม (A กับ B คนละเบอร์)
- หน้าเลือก: แบนเนอร์แดง + chip แดง + ปุ่มเอาออก ทั้งสองลำดับ · บันทึกยังผ่านได้ (เตือนระดับ warn → ถามยืนยัน)
- วาง PDF พาร์ท: ไม่เลือกพาร์ทที่ซับพ่วงมาให้แล้ว (หรือเลือกเฉพาะส่วนที่ยังขาด)
เทสในเบราว์เซอร์ (tests/browser/pick_overlap.jsx) ใช้ข้อมูลจำลองในหน่วยความจำ
"""
import json
import subprocess
from pathlib import Path

import pytest
from test_50_packing_qty import _web

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
WIZ = (ROOT / "src" / "release" / "ReleaseWizard.jsx").read_text(encoding="utf-8")
CSS = (ROOT / "src" / "release" / "release-wizard.css").read_text(encoding="utf-8")

JS = """
import { pickOverlap } from %s;
const bom = { panels: {}, subs: {
  "SAAN04-001": { items: [["part", "AN04-001 A", 1], ["part", "AN04-003 A", 2], ["sub", "SAINNER", 1]] },
  "SAINNER": { items: [["part", "AN09-001 A", 3]] } },
  parts: { "AN04-001 A": { k: "part" }, "AN04-001 B": { k: "part" }, "AN04-003 A": { k: "part" }, "AN09-001 A": { k: "part" }, "AN05-002 A": { k: "part" } } };
const S = { kind: "sub", code: "SAAN04-001", qty: 12 };
const o = (picks) => pickOverlap([], bom, picks).map((x) => [x.code, x.have, x.direct, x.total]);
console.log(JSON.stringify({
  dup: o([S, { kind: "part", code: "AN04-001 A", qty: 1 }]),
  order: o([{ kind: "part", code: "AN04-001 A", qty: 1 }, S]),
  qty_per_set: o([S, { kind: "part", code: "AN04-003 A", qty: 5 }]),
  nested: o([S, { kind: "part", code: "AN09-001 A", qty: 1 }]),
  other_rev: o([S, { kind: "part", code: "AN04-001 B", qty: 1 }]),
  loose_only: o([S, { kind: "part", code: "AN05-002 A", qty: 48 }]),
  no_sub: o([{ kind: "part", code: "AN04-001 A", qty: 1 }]),
  zero_qty: o([S, { kind: "part", code: "AN04-001 A", qty: 0 }]),
  none: o(null),
}));
"""


def _js():
    core = (ROOT / "src" / "release" / "releaseCore.js").as_uri()
    r = subprocess.run(["node", "--input-type=module", "-e", JS % json.dumps(core)], capture_output=True, text=True, encoding="utf-8", timeout=60)
    return json.loads(r.stdout.strip().splitlines()[-1])


@R
def test_pko_001_overlap_amounts_both_orders():
    res = _js()
    assert res["dup"] == [["AN04-001 A", 12, 1, 13]], res
    assert res["order"] == res["dup"], res           # เลือกพาร์ทก่อน แล้วซับทีหลัง = ผลเดียวกัน
    assert res["qty_per_set"] == [["AN04-003 A", 24, 5, 29]], res   # ซับ ×12 · พาร์ท ×2 ต่อชุด
    assert res["nested"] == [["AN09-001 A", 36, 1, 37]], res        # ลูกของซับย่อยก็นับ


@R
def test_pko_002_no_false_alarm():
    res = _js()
    for k in ("other_rev", "loose_only", "no_sub", "zero_qty", "none"):
        assert res[k] == [], (k, res[k])


@R
def test_pko_003_save_check_is_warn_not_block():
    i = WIZ.index('{ k: "dup", label: "พาร์ทนับซ้ำ"')
    row = WIZ[i:WIZ.index("}]", i)]
    assert 's: "warn"' in row and "block" not in row   # เบิกเป็นอะไหล่ตั้งใจได้ — ยืนยันตอนบันทึก


@R
def test_pko_004_pdf_drop_does_not_repick_children_of_picked_subs():
    i = WIZ.index("const nextPicks = (old) => {")
    blk = WIZ[i:WIZ.index("const dupSkipped", i)]
    assert "explode(" in blk and "p.qty - e.qty" in blk and "skipped.push" in blk
    assert "setPicks((old) => nextPicks(old).list)" in WIZ


@R
def test_pko_005_theme_vars_only():
    for sel in (".rw-pick-chip.dup {", ".rw-dup-row {"):
        rule = CSS[CSS.index(sel):]
        rule = rule[:rule.index("}")]
        assert "#" not in rule, (sel, "สีต้องมาจากตัวแปรกลาง")


@R
def test_pko_006_browser_warning_both_orders_and_en():
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server — ข้ามเทสในเบราว์เซอร์")
    r = subprocess.run(["node", str(ROOT / "tests" / "ui_browser.mjs"), base, "/tests/browser/pick_overlap.jsx"],
                       capture_output=True, text=True, encoding="utf-8", timeout=120)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), (res.get("error") or r.stderr[-800:], res.get("console"))
    assert all(o["ok"] for o in res["out"]), res["out"]
    assert not res["console"], res["console"]

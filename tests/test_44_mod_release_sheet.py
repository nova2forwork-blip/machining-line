"""TC-MODSHEET — ใบปล่อยเฉพาะ M (ใบจริง: ชีต "Cutting M-007" หัวใบ "P-002 (M-007)" มีแค่เบอร์ที่แก้)
ข้อมูลในเทสเป็นโปรเจกต์สมมติ (PYT-*)
"""
import json
import subprocess
from pathlib import Path

import pytest

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
MOD = (ROOT / "src" / "release" / "lotSheetExport.js").as_uri()

SCRIPT = """
const L = await import(%s);
const plan = { ro: "P-901", projectCode: "PYT-X", units: [{ addr: "A1", unit: "U1" }, { addr: "A2", unit: "U1" }],
  bom: { parts: { "P1": { d: "ANGLE", l: 500, m: "INV1", u: "pcs." }, "P2": { d: "TUBE", l: 800, m: "INV2", u: "pcs." },
                  "S1": { d: "SCREW", k: "hw", u: "pcs." }, "S2": { d: "NEW SCREW", k: "hw", u: "pcs." } },
         subs: {}, panels: { U1: { items: [["part", "P1", 2], ["part", "P2", 1], ["hw", "S1", 4]] } } },
  mods: [{ no: 1, ver: "M-001", date: "2026-12-01", by: "t",
           items: [{ code: "P1", kind: "part", type: "qty", before: 4, after: 6 }, { code: "P2", kind: "part", type: "qty", before: 2, after: 1 }],
           bomEdits: [{ scope: "panel", owner: "U1", code: "S1", kind: "hw", type: "replace", before: 4, qty: 4, newCode: "S2" }] }] };
const x = L.modLotOf(plan, "M-001");
const model = L.buildLotModel({ plan, need: x.need, lot: x.lot, userName: "t", printDate: new Date(), extraHw: x.extraHw });
plan.mods.push({ no: 2, ver: "M-002", date: "2026-12-02", by: "t", items: [{ code: "P1", kind: "part", type: "len", before: 500, after: 450 }], bomEdits: [] });
const y = L.modLotOf(plan, "M-002");
const m2 = L.buildLotModel({ plan, need: y.need, lot: y.lot, extraHw: y.extraHw });
const html = L.lotSheetsHtml(m2, { covers: false });
process.stdout.write(JSON.stringify({ no: model.meta.ro, file: model.file, missing: L.modLotOf(plan, "M-009"),
  revs: Object.fromEntries(model.sheets.map((s) => [s.key, s.rev])), revs2: Object.fromEntries(m2.sheets.map((s) => [s.key, s.rev])),
  redM: html.includes('<span style="color:#c00000">(M-002)</span>'), redRev: html.includes('REV: <b style="color:#c00000">B</b>'),
  sheets: model.sheets.map((s) => ({ k: s.key, note: s.note, rows: s.rows.filter((r) => !r.kid).map((r) => ({ v: r.vals, x: !!r.cancelled })) })) }));
"""


def _run():
    out = subprocess.run(["node", "--input-type=module", "-e", SCRIPT % json.dumps(MOD)], capture_output=True, text=True, encoding="utf-8", check=True).stdout
    return json.loads(out)


@R
def test_mod_sheet_only_changed_codes_and_header():
    """TC-MODSHEET-001 หัวใบ = "P-901 (M-001)" · ใบงานมีแค่เบอร์ที่ M แก้ · เพิ่ม = ทำเพิ่มเฉพาะส่วนที่เพิ่ม · ลด = แถวแดง ไม่ต้องทำ"""
    d = _run()
    assert d["no"] == "P-901 (M-001)" and d["file"].endswith("P-901 (M-001)") and d["missing"] is None
    cut = next(s for s in d["sheets"] if s["k"] == "CUTTING")["rows"]
    assert [(r["v"][1], r["v"][2], r["x"]) for r in cut] == [("P1", 2, False), ("P2", 1, True)]
    assert "ต้องใช้ 4 → 6 · ทำเพิ่ม 2" in cut[0]["v"][6] and "ลด 2 → 1 · ไม่ต้องทำ 1" in cut[1]["v"][6]
    mat = next(s for s in d["sheets"] if s["k"] == "MAT")
    assert [r["v"][1] for r in mat["rows"]] == ["INV1"]          # วัตถุดิบเฉพาะที่ต้องทำเพิ่ม (P2 ที่ลดไม่เบิก)
    assert mat["note"].startswith("ใบเบิกวัสดุตาม M-001")


@R
def test_mod_sheet_hardware_return_and_issue():
    """TC-MODSHEET-002 อุปกรณ์ในแผงถูกเปลี่ยนรุ่น = ของเดิมแถวแดง "คืนสโตร์" (คูณจำนวนแผง) + ของใหม่ "ใช้แทน" """
    d = _run()
    fx = next(s for s in d["sheets"] if s["k"] == "FIXING")["rows"]
    assert [(r["v"][1], r["v"][3], r["x"]) for r in fx] == [("S1", 8, True), ("S2", 8, False)]
    assert "คืนสโตร์" in fx[0]["v"][5] and "ใช้แทน S1" in fx[1]["v"][5]


@R
def test_mod_sheet_button_in_modify_history():
    """TC-MODSHEET-003 ปุ่ม "ใบปล่อย M-xxx" ในประวัติ Modify → หน้าตัวอย่างใบปล่อยตัวเดิม (PDF / Excel)"""
    rl = (ROOT / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")
    assert 'import { modLotOf } from "./lotSheetExport.js";' in rl
    i = rl.index('data-testid="rl-mod-sheet"'); blk = rl[i:i + 400]
    assert "modLotOf(plan, m.ver)" in blk and "extraHw: x.extraHw" in blk
    ex = (ROOT / "src" / "release" / "lotSheetExport.js").read_text(encoding="utf-8")
    assert "if (extraHw && extraHw.length) lm.hw = mergeHw(lm.hw, extraHw);" in ex


@R
def test_mod_sheet_rev_letters_and_red_m():
    """TC-MODSHEET-004 ผู้ใช้: M ใหม่ = REV ใหม่ของใบ (A B C …) · M แดงบนหน้ากระดาษ
    REV นับต่อใบ: M-001 แตะ งานตัด + อุปกรณ์ (A, A) · M-002 แตะแค่งานตัด → งานตัด B"""
    d = _run()
    assert d["revs"] == {"CUTTING": "A", "MAT": "A", "FIXING": "A"}
    assert d["revs2"] == {"CUTTING": "B", "MAT": "B"}
    assert d["redM"] and d["redRev"]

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
  redM: html.includes('<span style="color:#c00000">(M-002)</span>'), redRev: html.includes('<th>REV:</th><td class="rv"><b style="color:#c00000">B</b></td>'),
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
    # ★ 2026-12-11 ปุ่มเปลี่ยนเป็นใบแทนใบเดิม (modFullOf — ทั้งใบที่ M แตะ) · ใบเฉพาะแถว (modLotOf) ยังใช้นับ REV / ชนิดใบ
    assert 'import { modFullOf, latestLotOf, origLotOf, lotLastMod, issueDateOf } from "./lotSheetExport.js";' in rl
    i = rl.index('data-testid="rl-mod-sheet"'); blk = rl[i:i + 400]
    assert "modFullOf(plan, m.ver)" in blk and "hwOverride: x.hwOverride" in blk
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


LATEST = """
const L = await import(%s);
const plan = { ro: "P-901", projectCode: "PYT-X", units: [{ addr: "A1", unit: "U1" }, { addr: "A2", unit: "U1" }],
  bom: { parts: { "P1": { d: "ANGLE", l: 500, m: "INV1", u: "pcs." }, "P2": { d: "TUBE", l: 800, m: "INV2", u: "pcs." }, "P3": { d: "PLATE", l: 300, m: "INV2", u: "pcs." },
                  "S1": { d: "SCREW", k: "hw", u: "pcs." }, "S2": { d: "NEW SCREW", k: "hw", u: "pcs." } },
         subs: {}, panels: { U1: { items: [["part", "P1", 2], ["part", "P2", 1], ["part", "P3", 1], ["hw", "S1", 0, null, "", null, 4], ["hw", "S2", 4, null, "", null, undefined, null, "add"]] } } },
  mods: [{ no: 1, ver: "M-001", date: "2026-12-01", by: "t", items: [{ code: "P1", kind: "part", type: "qty", before: 4, after: 6 }],
           bomEdits: [{ scope: "panel", owner: "U1", code: "S1", kind: "hw", type: "replace", before: 4, qty: 4, newCode: "S2" }] },
         { no: 2, ver: "M-002", date: "2026-12-02", by: "t", files: [{ dwg: [{ code: "P2", rev: "B" }] }],
           items: [{ code: "P2", kind: "part", type: "len", before: 800, after: 750 }, { code: "P3", kind: "part", type: "cancel", before: 2, after: 0 }], bomEdits: [] }] };
plan.adj = { P1: { qty: 6, ver: "M-001" } }; plan.cancel = { P3: "M-002" }; plan.bomEdits = plan.mods[0].bomEdits.map((e) => ({ ...e, ver: "M-001" }));   // สถานะปัจจุบันของใบ (ตามที่ M บันทึกไว้)
const x = L.latestLotOf(plan);
const md = L.buildLotModel({ plan, need: x.need, lot: x.lot, hwOverride: x.hwOverride });
const html = L.lotSheetsHtml(md, { covers: false });
process.stdout.write(JSON.stringify({ no: md.meta.ro, none: L.latestLotOf({ ...plan, mods: [] }), redM: html.includes('<span style="color:#c00000">(M-002)</span>'), html,
  sheets: md.sheets.map((s) => ({ k: s.key, rev: s.rev, rows: s.rows.filter((r) => !r.kid).map((r) => ({ v: r.vals, x: !!r.cancelled, c: !!r.chg, o: r.qOld ?? null, t: r.tag || null })) })) }));
"""


@R
def test_latest_rev_sheet_shows_everything():
    """TC-MODSHEET-005 ผู้ใช้: "ใบ Rev ล่าสุดที่แสดงทุกอย่าง — เบอร์ไหน Rev ไหน แก้แบบ แก้จำนวน ยกเลิก"
    ทุกเบอร์ + จำนวนล่าสุด · REV แบบล่าสุดในช่อง REV. · หมายเหตุ = ประวัติ M · ยกเลิก = แถวแดง · อุปกรณ์ที่ถูกแทน = แถวแดง"""
    out = subprocess.run(["node", "--input-type=module", "-e", LATEST % json.dumps(MOD)], capture_output=True, text=True, encoding="utf-8", check=True).stdout
    d = json.loads(out)
    assert d["no"] == "P-901 (M-002)" and d["none"] is None and d["redM"]
    cut = next(s for s in d["sheets"] if s["k"] == "CUTTING")
    assert cut["rev"] == "B"                                     # M-001 + M-002 แตะงานตัดทั้งคู่
    by = {r["v"][1]: r for r in cut["rows"]}
    assert set(by) == {"P1", "P2", "P3"}
    assert by["P1"]["v"][2] == 6 and "M-001 แก้จำนวน 4 → 6" in by["P1"]["v"][6] and by["P1"]["c"]
    assert by["P2"]["v"][4] == "B" and "M-002 แก้แบบ Rev B ยาว 800 → 750" in by["P2"]["v"][6]
    assert by["P3"]["x"] and by["P3"]["t"]["t"] == "M-002 ยกเลิก" and "M-002 ยกเลิก" not in by["P3"]["v"][6]   # ป้ายแดงบอกแล้ว ไม่ซ้ำในหมายเหตุ
    fx = next(s for s in d["sheets"] if s["k"] == "FIXING")
    assert fx["rev"] == "A"                                      # มีแค่ M-001 ที่แตะอุปกรณ์
    hw = {r["v"][1]: r for r in fx["rows"]}
    assert hw["S1"]["x"] and "เปลี่ยนเป็น S2" in hw["S1"]["v"][5]
    assert hw["S2"]["v"][3] == 8 and not hw["S2"]["x"] and "ใช้แทน S1" in hw["S2"]["v"][5]


@R
def test_latest_rev_button_in_modify_drawer():
    """TC-MODSHEET-006 ปุ่ม "ใบ Rev ล่าสุด" ที่หัวประวัติ Modify"""
    rl = (ROOT / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")
    i = rl.index('data-testid="rl-mod-latest"'); blk = rl[i:i + 300]
    assert "latestLotOf(plan)" in blk and "hwOverride: x.hwOverride" in blk


@R
def test_latest_rev_old_qty_struck_and_tags():
    """TC-MODSHEET-007 ข้อ 4: จำนวนเดิม (ตอนปล่อยครั้งแรก) ขีดฆ่า → จำนวนใหม่ · ป้าย "M-xxx เพิ่ม" เขียว / "ลด"·"ยกเลิก" แดง / "เพิ่มใหม่" """
    out = subprocess.run(["node", "--input-type=module", "-e", LATEST % json.dumps(MOD)], capture_output=True, text=True, encoding="utf-8", check=True).stdout
    d = json.loads(out)
    cut = {r["v"][1]: r for r in next(s for s in d["sheets"] if s["k"] == "CUTTING")["rows"]}
    assert cut["P1"]["o"] == 4 and cut["P1"]["t"] == {"t": "M-001 เพิ่ม", "tone": "green"}
    assert cut["P2"]["o"] is None and cut["P2"]["t"] is None          # แก้แบบอย่างเดียว จำนวนเท่าเดิม
    assert cut["P3"]["t"] == {"t": "M-002 ยกเลิก", "tone": "red"}
    hw = {r["v"][1]: r for r in next(s for s in d["sheets"] if s["k"] == "FIXING")["rows"]}
    assert hw["S2"]["t"]["t"] == "M-001 เพิ่มใหม่" and hw["S1"]["t"]["t"] == "M-001 ยกเลิก" and hw["S1"]["o"] == 8
    assert '<s class="qo">4</s> 6' in d["html"] and 'color:#15803d">M-001 เพิ่ม</b>' in d["html"]


@R
def test_lot_page_header_counts_master_modify():
    """TC-MODSHEET-008 ผู้ใช้ (ภาพหน้าล็อต): ใบหลัก M-005 แก้วัสดุเบอร์ในล็อต แต่หัวขึ้น "ตอนนี้ M-000 · 0 ครั้ง" / "ยังไม่เคย Modify"
    → หัวโชว์ M ล่าสุดของใบหลักที่แตะล็อตนี้ + จำนวน "ใบหลัก n · ล็อต m" · แถวต้นฉบับบอกว่าเปลี่ยนตาม M ของใบหลัก"""
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    assert "const pmMine = planModList.filter((m) => (m.items || []).some((it) => !it.derived && lotCodes.has(planMods.NC(it.code))) || (m.bomEdits || []).some((e) => lotCodes.has(planMods.NC(e.owner))));" in app
    assert "const headVer = pmLast && vNum(pmLast) > vNum(curVersion) ? pmLast : curVersion;" in app
    assert '"ตอนนี้"}</small><b className={relMTone(headVer)}>{headVer}</b>' in app and "`ใบหลัก ${pmMine.length} · ล็อต `" in app
    assert "ล็อตนี้ยังไม่เคยแก้แยก — วัสดุ / ความยาวเปลี่ยนตาม" in app


LOTM = """
const L = await import(%s);
const C = await import(%s);
const plan = { ro: "P-901", projectCode: "PYT-X", units: [{ addr: "A1", unit: "U1" }],
  bom: { parts: { "P1": { d: "ANGLE", l: 500, m: "INV1", u: "pcs." }, "P2": { d: "TUBE", l: 800, m: "INV2", u: "pcs." } }, subs: {}, panels: { U1: { items: [["part", "P1", 2], ["part", "P2", 1]] } } },
  mods: [{ no: 1, ver: "M-001", at: "2026-11-01T08:00:00Z", by: "t", items: [{ code: "P2", kind: "part", type: "qty", before: 1, after: 1 }] },
         { no: 2, ver: "M-002", at: "2026-11-05T08:00:00Z", by: "t", items: [{ code: "P1", kind: "part", type: "len", before: 500, after: 450 }] },
         { no: 3, ver: "M-003", at: "2026-11-06T08:00:00Z", by: "t", items: [{ code: "P9", kind: "part", type: "add", before: 0, after: 2 }] }] };
const lot = { no: "P-901.1", date: "2026-11-03T08:00:00Z", rows: [{ id: 1, code: "P1", kind: "part", qty: 2, note: "", at: "2026-11-03T08:00:00Z" }, { id: 2, code: "P2", kind: "part", qty: 1, note: "", at: "2026-11-03T08:00:00Z" }] };
const md = L.buildLotModel({ plan, need: C.needOf(plan), lot });
const html = L.lotSheetsHtml(md, { covers: false });
const plain = L.buildLotModel({ plan: { ...plan, mods: [plan.mods[0]] }, need: C.needOf(plan), lot });
process.stdout.write(JSON.stringify({ ro: md.meta.ro, revs: Object.fromEntries(md.sheets.map((s) => [s.key, s.rev])), plainRo: plain.meta.ro, plainRev: plain.sheets[0].rev,
  red: html.includes('<span style="color:#c00000">(M-002)</span>'),
  rows: md.sheets[0].rows.map((r) => ({ c: r.vals[1], rm: r.vals[r.vals.length - 1], chg: !!r.chg })) }));
"""


@R
def test_lot_sheet_shows_master_modify_after_release():
    """TC-MODSHEET-009 ผู้ใช้: "ใบปล่อยไม่ขึ้น M-005" — ล็อตปล่อยแล้ว ใบหลักมี M มาแก้เบอร์ในล็อต
    → หัวใบ "P-901.1 (M-002)" M แดง · REV A · หมายเหตุแดงของเบอร์ที่แก้ · M ก่อนปล่อย (M-001) / M ที่ไม่แตะล็อต (M-003) ไม่นับ"""
    core = (ROOT / "src" / "release" / "releaseCore.js").as_uri()
    out = subprocess.run(["node", "--input-type=module", "-e", LOTM % (json.dumps(MOD), json.dumps(core))], capture_output=True, text=True, encoding="utf-8", check=True).stdout
    d = json.loads(out)
    assert d["ro"] == "P-901.1 (M-002)" and d["red"]
    assert d["revs"]["CUTTING"] == "A" and d["revs"]["MAT"] == "A"
    by = {r["c"]: r for r in d["rows"]}
    assert by["P1"]["chg"] and "M-002 แก้แบบ ยาว 500 → 450" in by["P1"]["rm"]
    assert not by["P2"]["chg"] and "M-001" not in (by["P2"]["rm"] or "")
    assert d["plainRo"] == "P-901.1" and d["plainRev"] == ""          # มีแต่ M ก่อนปล่อย = ใบเดิม ไม่มี REV
    rc = (ROOT / "src" / "release" / "releaseCore.js").read_text(encoding="utf-8")
    assert "at: r.release_date || null });" in rc


@R
def test_modify_additions_go_into_original_lot():
    """TC-MODSHEET-010 ผู้ใช้: "เข้าล็อตเดิม" (ใบจริง P-002 (M-007) ไม่มีล็อตใหม่)
    เลือกของที่ M เพิ่ม → เลขล็อตเปลี่ยนเป็นล็อตเดิมเอง · ผู้ใช้เลือก / พิมพ์เลขเอง = ไม่ทับ · หัวใบล็อตนับ M จากการปล่อยครั้งแรก"""
    rl = (ROOT / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")
    assert 'it.type === "add" || (it.type === "qty" && Number(it.after) > Number(it.before))' in rl
    assert "if (modPick && roKey(lotNo) !== roKey(modPick.no)) { lotAuto.current = true; setLotNo(modPick.no); }" in rl
    assert rl.count("lotManual.current = true;") >= 5
    assert "ปล่อยเข้าล็อตเดิม ${intoLot.no} (ตามใบจริง: งานจาก M ใช้เลขใบเดิม)" in rl
    ex = (ROOT / "src" / "release" / "lotSheetExport.js").read_text(encoding="utf-8")
    assert "const relAt = ts.length ? Math.min(...ts) :" in (ROOT / "src" / "release" / "releaseCore.js").read_text(encoding="utf-8")   # lotModsAfter ย้ายไป releaseCore (2026-12-10)

"""TC-MREV — แบบ MARKING (ตาราง BILL OF EXTRUSION): Rev จากตารางประวัติแก้ไข + แถวที่ถูกขีดฆ่า · กฎ lint กันตัวแปรใช้ก่อนประกาศ

ที่มา: ผู้ใช้ 2026-12-09 "ไฟล์นี้ที่ลองใส่ใน M-007 แล้วไม่ได้" → "เพิ่มการป้องกัน"
- แบบ MARKING ไม่มีช่อง REV. ในกรอบชื่อแบบ — Rev อยู่ในตาราง "REV. # | DATE | DRAWN BY" (แถว 0 / 1 / 2 + วันที่ · พิมพ์หมุนข้าง)
  เดิมอ่านเป็น "-" → แบบ REV 2 ถูกบันทึกเป็น "อัปเดต" (ไม่มีเลข M) แทน M ใหม่
- แถวในตารางที่ถูกขีดฆ่า (เส้นลากทับทั้งแถว) = เอาออกจากแบบ · เดิมอ่านเป็นแถวปกติ → Modify ไม่เสนอ "ลูกถูกเอาออก"
- หน้าต่าง Modify พังเมื่อกด "ใช้ตามแบบ" (sameRev / forceM ถูกใช้ก่อนบรรทัดที่ประกาศ) → กฎ eslint local/no-tdz
ข้อมูลในเทสเป็นเบอร์สมมติ (PYT-*) ตำแหน่งเลียนแบบแบบจริง
"""
import shutil
import subprocess
from pathlib import Path

import pytest

P, R = pytest.mark.positive, pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
ESLINT = ROOT / "node_modules" / "eslint" / "bin" / "eslint.js"


def _row(y, cells, size=6):
    return [{"str": s, "x": x, "y": y, "size": size} for x, s in cells]


def _revblock(rows):
    """ตารางประวัติแก้ไขหมุนข้าง (อ่านขึ้นบน): ป้าย "REV. #" แล้วแถวเรียงไปทางซ้าย [(rev, date)]"""
    out = [{"str": "REV. #", "x": 1187, "y": 361, "size": 6, "rot": -90}, {"str": "DATE", "x": 1187, "y": 338, "size": 6, "rot": -90}]
    for i, (rev, date) in enumerate(rows):
        x = 1177 - i * 10.4
        out.append({"str": rev, "x": x, "y": 355, "size": 6, "rot": -90})
        if date:
            out.append({"str": date, "x": x, "y": 343, "size": 6, "rot": -90})
    return out


BILL = _row(88, [(760, "PYT01-5001"), (812, "BILL"), (832, "OF"), (845, "EXTRUSION")]) \
    + _row(100, [(760, "PART"), (782, "NUMBER"), (850, "QTY"), (880, "LENGTH"), (960, "DESCRIPTION"), (1100, "REMARK")]) \
    + _row(112, [(760, "PYTSA-5001"), (852, "2"), (880, "16'-2\""), (960, "150mm.X75mm.X4 THK.TUBE"), (1100, "SHIP LOOSE")]) \
    + _row(124, [(760, "PYTAL-5001 A"), (852, "2"), (880, "1'-0\""), (960, "38.1 X 25.4 X 5 THK.ANGLE"), (1100, "SHIP LOOSE")]) \
    + _row(136, [(760, "PYTAL-5002 A"), (852, "12"), (880, "2 15/16\""), (960, "53.24 X 25.4 X 5 THK.ANGLE"), (1100, "SHIP LOOSE")])


@R
def test_marking_rev_from_revision_table(js):
    """TC-MREV-001 Rev = เลขสูงสุดในแถวที่มีวันที่ (0 / 1 / 2 → "2") · แถว "-" ไม่นับ"""
    items = BILL + _revblock([("0", "08 OCT 26"), ("1", "11 NOV 26"), ("2", "23 NOV 26"), ("-", None), ("-", None)])
    out = js("shopPdfFromItems", items, "PYT01-5001.pdf")
    assert out["title"].get("SHEET_REV") == "2"
    assert js("dwgRev", out) == "2"


@P
def test_marking_rev_zero_is_no_rev(js):
    """TC-MREV-002 มีแค่แถว 0 (ออกแบบครั้งแรก) = ยังไม่มี Rev (เหมือน "-") · ไม่มีตารางประวัติ = ไม่ใส่ Rev"""
    out = js("shopPdfFromItems", BILL + _revblock([("0", "08 OCT 26")]), "PYT01-5001.pdf")
    assert not out["title"].get("SHEET_REV")
    out2 = js("shopPdfFromItems", BILL, "PYT01-5001.pdf")
    assert not out2["title"].get("SHEET_REV")


@R
def test_struck_row_is_skipped(js):
    """TC-MREV-003 แถวที่มีเส้นลากทับกลางตัวหนังสือ (ยาวเกินแถว) = ไม่นับ · เก็บไว้ใน struck"""
    lines = [[700, 122, 1200, 122], [700, 121, 1200, 121]]   # เส้นคู่ทับแถว PYTAL-5001 A (เส้นฐาน 124 · ตัวหนังสือสูง 6)
    out = js("shopPdfFromItems", BILL, "PYT01-5001.pdf", lines)
    assert [r["code"] for r in out["site"]] == ["PYTSA-5001", "PYTAL-5002 A"]
    assert [r["code"] for r in out.get("struck") or []] == ["PYTAL-5001 A"]


@P
def test_grid_lines_do_not_strike(js):
    """TC-MREV-004 เส้นตาราง (ขอบบน / ล่างของแถว) ไม่ใช่เส้นขีดฆ่า · เส้นสั้นในแถวก็ไม่นับ"""
    grid = [[700, y, 1200, y] for y in (106, 118, 130, 142)]   # ขอบแถว (เหนือตัวหนังสือ / ใต้เส้นฐาน)
    short = [[760, 122, 800, 122]]                             # ขีดใต้เบอร์อย่างเดียว ไม่ทั้งแถว
    out = js("shopPdfFromItems", BILL, "PYT01-5001.pdf", grid + short)
    assert [r["code"] for r in out["site"]] == ["PYTSA-5001", "PYTAL-5001 A", "PYTAL-5002 A"]
    assert not out.get("struck")


@R
def test_lint_catches_use_before_declare(tmp_path):
    """TC-MREV-005 กฎ local/no-tdz: ใช้ state ก่อนบรรทัดที่ประกาศใน .filter / useMemo = error · ใน onClick / useEffect = ไม่ฟ้อง"""
    node = shutil.which("node")
    if not node or not ESLINT.exists():
        pytest.skip("ยังไม่ได้ติดตั้ง eslint (npm install) — ข้าม")
    src = ROOT / "src" / "__pyt_tdz_probe.jsx"
    src.write_text(
        'import { useState, useMemo, useEffect } from "react";\n'
        "export function Probe({ edits }) {\n"
        "  const upd = edits.filter((e) => !!sameRev[e.k]);\n"            # พัง (เหมือนบั๊ก Modify)
        "  const m = useMemo(() => forceM + 1, [edits]);\n"               # พัง
        "  useEffect(() => { console.log(later); }, []);\n"              # ไม่พัง (ทำงานหลัง render)
        "  const onClick = () => later;\n"                               # ไม่พัง
        "  const [sameRev] = useState({});\n"
        "  const [forceM] = useState(0);\n"
        "  const later = 1;\n"
        "  return <button onClick={onClick}>{upd.length + m}</button>;\n"
        "}\n", encoding="utf-8")
    try:
        r = subprocess.run([node, str(ESLINT), str(src), "-f", "json"], capture_output=True, text=True, encoding="utf-8", timeout=120, cwd=str(ROOT))
    finally:
        src.unlink(missing_ok=True)
    import json
    assert r.stdout.strip(), r.stderr[:800]
    hits = [m["message"] for f in json.loads(r.stdout) for m in f["messages"] if m.get("ruleId") == "local/no-tdz"]
    assert any("'sameRev'" in h for h in hits) and any("'forceM'" in h for h in hits), r.stdout[:800]
    assert not any("'later'" in h for h in hits), r.stdout[:800]


# ───────── ชนิดของลูกใหม่จากตาราง BOM ในแบบ (ผู้ใช้ 2026-12-10 "สกรูมันไม่ไปอยู่ในหมวด Fastener") ─────────
# A10042-US M-008: แบบซับวาง 402W / 403N / A26 (แหวน / น็อต / สกรู) เป็นลูกใหม่ → เดิมลงเป็นพาร์ท = MACHINING PART · ข้อมูลในเทสเป็นเบอร์สมมติ


@R
def test_child_kind_fastener_desc_is_hw(js):
    """TC-MREV-006 แถวในตารางแบบที่เป็นสกรู / น็อต / แหวน และไม่มีความยาว = อุปกรณ์ (hw)"""
    rows = [{"code": "PYT402W", "desc": '5/16" FLAT WASHER 300 SERIES S.S.', "qty": 16},
            {"code": "PYT403N", "desc": "5/16-18 HEX NYLOCK NUT 300 SERIES S.S.", "qty": 8},
            {"code": "PYTA26", "desc": '5/16-18 X 3" HEX CAP SCREW 300 SERIES', "qty": 8}]
    assert [js("childKindOf", r, []) for r in rows] == ["hw", "hw", "hw"]


@P
def test_child_kind_known_kind_wins(js):
    """TC-MREV-007 ชนิดที่ใบรู้อยู่แล้วชนะคำอธิบาย · เบอร์ซับ = sub · พาร์ทที่มีความยาว / ไม่ใช่อุปกรณ์ = "" (ใช้ค่าเดิม)"""
    plan = {"bom": {"parts": {"PYT-T2": {"k": "hw"}, "PYT-PIN": {"k": "part"}}, "subs": {"PYTSA-9": {}}}}
    assert js("childKindOf", {"code": "PYT-T2", "desc": "THERMAL STRIP"}, [plan]) == "hw"
    assert js("childKindOf", {"code": "PYT-PIN", "desc": "DOWEL PIN"}, [plan]) == "part"
    assert js("childKindOf", {"code": "PYTSA-9", "desc": "ASSEMBLY"}, [plan]) == "sub"
    assert js("childKindOf", {"code": "MSAPYT-1", "desc": "ASSEMBLY"}, []) == "sub"
    assert js("childKindOf", {"code": "PYTAL-1 A", "desc": "38.1 X 25.4 X 5 THK. ALUM ANGLE", "len": 304.8}, []) == ""
    assert js("childKindOf", {"code": "PYTAL-2 A", "desc": "STUD WELDED PLATE", "len": 150}, []) == ""


@R
def test_set_part_kind_hw_back_to_part(js):
    """TC-MREV-008 ผู้ใช้ 2026-12-10 "ให้ย้ายได้": อุปกรณ์ที่อ่านผิด → พาร์ท — เปลี่ยนทั้ง bom.parts และลูกในซับ / แผง (items + full) · เบอร์อื่นไม่แตะ"""
    bom = {"parts": {"PYT-PL1": {"k": "hw", "u": "pcs.", "d": "PLATE"}, "PYT-SC1": {"k": "hw", "u": "pcs."}},
           "subs": {"PYTSA-1": {"items": [["hw", "PYT-PL1", 2], ["hw", "PYT-SC1", 4]], "full": [["hw", "PYT-PL1", 2]]}},
           "panels": {"PYTU-1": {"items": [["sub", "PYTSA-1", 1], ["hw", "PYT-PL1", 1]]}}}
    out = js("setPartKind", bom, ["PYT-PL1"], "part")
    assert out["parts"]["PYT-PL1"]["k"] == "part" and out["parts"]["PYT-SC1"]["k"] == "hw"
    assert out["subs"]["PYTSA-1"]["items"] == [["part", "PYT-PL1", 2], ["hw", "PYT-SC1", 4]]
    assert out["subs"]["PYTSA-1"]["full"] == [["part", "PYT-PL1", 2]]
    assert out["panels"]["PYTU-1"]["items"] == [["sub", "PYTSA-1", 1], ["part", "PYT-PL1", 1]]
    assert bom["parts"]["PYT-PL1"]["k"] == "hw"   # ไม่แก้ของเดิม


@P
def test_set_part_kind_then_need_moves_list(js):
    """TC-MREV-009 หลังเปลี่ยนเป็นพาร์ท needOf ย้ายเบอร์จากใบเบิก (hw) ไปพาร์ทผลิตเอง · เปลี่ยนเป็นชนิดเดิม = bom เดิม (ไม่มีอะไรเปลี่ยน)"""
    bom = {"parts": {"PYT-PL1": {"k": "hw", "u": "pcs."}}, "subs": {}, "panels": {"PYTU-1": {"items": [["hw", "PYT-PL1", 3]]}}}
    plan = {"bom": bom, "units": [{"unit": "PYTU-1", "addr": "A1"}]}
    before = js("needOf", plan)
    assert [r["code"] for r in before["hw"]] == ["PYT-PL1"] and not before["parts"]
    bom2 = js("setPartKind", bom, ["PYT-PL1"], "part")
    after = js("needOf", dict(plan, bom=bom2))
    assert [r["code"] for r in after["parts"]] == ["PYT-PL1"] and not after["hw"]
    assert js("setPartKind", bom, ["PYT-PL1"], "hw") == bom


@R
def test_learn_kind_move_into_lib(js):
    """TC-MREV-010 ผู้ใช้ 2026-12-10 "ทำให้จำด้วยเลย": ย้ายอุปกรณ์ → พาร์ทในใบ → คลังจำ (kinds + ลูกใน subItems) · เบอร์ที่ไม่ได้ย้ายไม่แตะ"""
    old = js("kindsOf", {"parts": {"PYT-PL1": {"k": "hw"}, "PYT-SC1": {"k": "hw"}, "PYT-AL1": {"k": "part"}}})
    assert old == {"PYT-PL1": "hw", "PYT-SC1": "hw", "PYT-AL1": "part"}
    new = dict(old, **{"PYT-PL1": "part"})
    lib = {"kinds": {"PYT-PL1": "hw", "PYT-SC1": "hw"}, "subItems": {"PYTSA-1": [["hw", "PYT-PL1", 2], ["hw", "PYT-SC1", 4]]}}
    out = js("learnKindPatch", old, new, lib)
    assert out["kinds"] == {"PYT-PL1": "part", "PYT-SC1": "hw"}
    assert out["subItems"]["PYTSA-1"] == [["part", "PYT-PL1", 2], ["hw", "PYT-SC1", 4]]


@P
def test_learn_kind_no_change_is_null(js):
    """TC-MREV-011 ไม่ได้ย้ายชนิด / เบอร์ใหม่ที่ใบเดิมไม่มี = ไม่แตะคลัง (null) · ย้ายพาร์ท → อุปกรณ์ ก็จำ"""
    k = {"PYT-AL1": "part"}
    assert js("learnKindPatch", k, k, {}) is None
    assert js("learnKindPatch", k, dict(k, **{"PYT-NEW": "hw"}), {}) is None
    assert js("learnKindPatch", k, {"PYT-AL1": "hw"}, {})["kinds"] == {"PYT-AL1": "hw"}

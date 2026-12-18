r"""TC-CRM — หมายเหตุเบิก (หน้า Mat) ไปขึ้นช่อง REMARK ของใบ Cutting อัตโนมัติ

ที่มา: ผู้ใช้ 2026-12-18 — เบอร์ที่ใช้เศษในไลน์ ตั้ง "เบิกจริง = 0 + หมายเหตุ" ที่หน้า Mat แล้ว ใบ Cutting ต้องบอกหน้างานด้วย
- INV ที่เบิกจริง = 0 และมีหมายเหตุ → ทุกเบอร์ใน INV นั้นได้หมายเหตุเดียวกันใน REMARK · INV อื่น / เบิก > 0 / ไม่มีหมายเหตุ = ไม่ขึ้น
- ช่องที่ผู้ใช้พิมพ์ทับหรือลบให้ว่างเอง (key ใน plan.sheetEdit) ไม่ถูกทับกลับ · รีเซ็ตแถว = กลับไปใช้ค่าจากหน้า Mat
- แก้ข้อความ / เปลี่ยนยอดกลับ > 0 ที่หน้า Mat → ใบ Cutting ตามทันที (คิดสดจาก plan ทุกครั้ง ไม่เก็บซ้ำ)
- ล็อตเก่า (ไม่มี lotIssue) ได้ใบเหมือนเดิมทุกตัวอักษร · ใบพิมพ์ / Excel ตรงกับหน้าล็อต (ใช้โมเดลเดียวกัน)
ช่องแก้ในหน้าล็อต (พิมพ์ทับ / ลบ / บันทึก / รีโหลด) ดูผ่านหน้าจอจริงด้วยโปรเจกต์ทดสอบ — ไม่มีเทสเบราว์เซอร์อัตโนมัติ
"""
import json
import subprocess
from pathlib import Path

import pytest

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent

JS = """
import { needOf } from %s;
import { buildLotModel, buildLotWorkbook, lotSheetsHtml, cutRemarks } from %s;
import ExcelJS from %s;
const CODES = ["AN05-002 A", "AN07-001 A", "AN07-002 A", "AN04-001 A"];
const part = (code, inv, qty) => ({ kind: "part", code, qty, d: "D " + code, l: 44.45, inv, dest: "CUTTING" });
const plan = (o = {}) => ({ bom: { panels: {}, subs: {}, parts: {} }, units: [], picks: [], projectCode: "T1", ro: "P-1",
  extra: [part(CODES[0], "INV-W", 48), part(CODES[1], "INV-R", 24), part(CODES[2], "INV-R", 24), part(CODES[3], "INV-B", 12)], ...o });
const lot = { no: "P-1.1", date: "2026-12-18", rows: CODES.map((c, i) => ({ kind: "part", code: c, qty: [48, 24, 24, 12][i] })) };
const args = (p, lang = "th") => ({ plan: p, need: needOf(p), lot, userName: "t", printDate: new Date("2026-12-18"), lang });
const cut = (p, lang) => { const s = buildLotModel(args(p, lang)).sheets.find((x) => x.key === "CUTTING"); const at = s.cols.findIndex((c) => /remark/i.test(c.en)); return Object.fromEntries(s.rows.map((r) => [r.id, [r.vals[at], !!r.edited]])); };
const iss = (o) => plan({ lotIssue: { "P-1.1": o } });
const Z = "ใช้เศษในไลน์";
const sheetEdit = (e) => ({ sheetEdit: { "P-1.1": { CUTTING: e } } });
const p0 = plan(), pz = iss({ "INV-W": { n: 0, r: Z }, "INV-R": { n: 0, r: Z } });
const out = {};
out.base = cut(p0);
out.zero = cut(pz);
out.zero_str = cut(iss({ "INV-W": { n: "0", r: Z } }))[CODES[0]][0];
out.no_remark = cut(iss({ "INV-W": { n: 0, r: "" } }))[CODES[0]][0];
out.blank_n = cut(iss({ "INV-W": { n: "", r: Z } }))[CODES[0]][0];
out.pos_n = cut(iss({ "INV-W": { n: 2, r: "ใช้เศษ 2 เส้น" } }))[CODES[0]][0];
out.spaces = cut(iss({ "INV-W": { n: 0, r: "  " + Z + "  " } }))[CODES[0]][0];
out.typed = cut({ ...pz, ...sheetEdit({ [CODES[1]]: { 6: "ตัดจริง 5 ชิ้น" } }) });
out.cleared = cut({ ...pz, ...sheetEdit({ [CODES[1]]: { 6: "" } }) });
out.other_col = cut({ ...pz, ...sheetEdit({ [CODES[1]]: { 4: "A" } }) })[CODES[1]];
out.back_pos = cut(iss({ "INV-W": { n: 3, r: Z }, "INV-R": { n: 0, r: Z } }));
out.reworded = cut(iss({ "INV-W": { n: 0, r: "ใช้ชิ้นงานคงคลัง" } }))[CODES[0]][0];
out.old_lot = JSON.stringify(buildLotModel(args(plan({ lotIssue: {} })))) === JSON.stringify(buildLotModel(args(p0)));
out.other_lot = cut(plan({ lotIssue: { "P-9.9": { "INV-W": { n: 0, r: Z } } } }))[CODES[0]][0];
out.en = cut(pz, "en")[CODES[0]][0];
const sheets = (p) => buildLotModel(args(p)).sheets.map((s) => s.key + ":" + s.rows.map((r) => r.vals.join("|")).join("/"));
out.only_cut_changes = sheets(pz).filter((s, i) => s !== sheets(p0)[i]).map((s) => s.split(":")[0]);
out.map = [...cutRemarks({ mat: [{ inv: "A", parts: [{ code: "x 1" }, { code: "Y" }] }, { inv: "", parts: [{ code: "Z" }] }] }, { A: { n: 0, r: "r1" }, "—": { n: 0, r: "r2" } })];
const html = lotSheetsHtml(buildLotModel(args(pz)), {});
const rowsHtml = html.split("<tr").filter((t) => t.includes(CODES[1]) && t.includes(Z)).length;
out.html_cut_rows = rowsHtml;
const wb = await buildLotWorkbook(ExcelJS, args(pz));
const cells = []; wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((c) => { if (String(c.value) === Z && ws.name === "MACHINING PART") cells.push(c.address); })));
out.xlsx_cut_cells = cells.length;
console.log(JSON.stringify(out));
"""


def _js():
    core = (ROOT / "src" / "release" / "releaseCore.js").as_uri()
    exp = (ROOT / "src" / "release" / "lotSheetExport.js").as_uri()
    xl = (ROOT / "node_modules" / "exceljs" / "dist" / "exceljs.min.js").as_uri()
    r = subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", JS % (json.dumps(core), json.dumps(exp), json.dumps(xl))],
                       capture_output=True, text=True, encoding="utf-8", timeout=90)
    assert r.returncode == 0, r.stderr[-800:]
    return json.loads(r.stdout.strip().splitlines()[-1])


Z = "ใช้เศษในไลน์"
W, R1, R2, B = "AN05-002 A", "AN07-001 A", "AN07-002 A", "AN04-001 A"


@R
def test_crm_001_zero_issue_with_remark_fills_every_part_of_that_inv():
    r = _js()
    z = r["zero"]
    assert [z[c][0] for c in (W, R1, R2)] == [Z, Z, Z], z   # INV เดียวหลายเบอร์ได้ครบ
    assert z[B][0] == "", z                                  # INV อื่นที่ไม่ได้ตั้ง = ว่าง
    assert r["base"][W][0] == "", r["base"]
    assert all(not v[1] for v in z.values()), z              # ไม่นับเป็น "แก้เอง"
    assert r["zero_str"] == Z and r["spaces"] == Z           # "0" ตัวอักษร / เว้นวรรคหน้าหลัง


@R
def test_crm_002_only_zero_issue_with_text_counts():
    r = _js()
    assert r["no_remark"] == "" and r["blank_n"] == "" and r["pos_n"] == "", r   # ไม่มีหมายเหตุ / ยังไม่กรอกยอด / เบิก > 0
    assert r["other_lot"] == ""                                                  # ยอดเบิกของล็อตอื่นไม่ข้ามมา


@R
def test_crm_003_typed_or_cleared_cell_wins_over_auto_text():
    r = _js()
    assert r["typed"][R1] == ["ตัดจริง 5 ชิ้น", True], r["typed"]
    assert r["typed"][R2][0] == Z                          # เบอร์อื่นใน INV เดียวกันยังได้ค่าอัตโนมัติ
    assert r["cleared"][R1] == ["", True], r["cleared"]    # ลบให้ว่าง = จำว่าตั้งใจลบ ไม่เด้งกลับ
    assert r["cleared"][R2][0] == Z and r["cleared"][W][0] == Z
    assert r["other_col"][0] == Z                          # แก้ช่องอื่นของแถว (REV.) ไม่กระทบหมายเหตุอัตโนมัติ


@R
def test_crm_004_follows_mat_page_changes_live():
    r = _js()
    assert r["back_pos"][W][0] == "" and r["back_pos"][R1][0] == Z, r["back_pos"]   # INV-W กลับ > 0 → หาย · INV-R ยังอยู่
    assert r["reworded"] == "ใช้ชิ้นงานคงคลัง"                                       # แก้ข้อความที่หน้า Mat → ตามทันที


@R
def test_crm_005_old_lots_unchanged_and_en_same_text():
    r = _js()
    assert r["old_lot"] is True                    # ไม่มี lotIssue = ใบเหมือนเดิมทุกตัวอักษร
    assert r["only_cut_changes"] == ["CUTTING", "MAT"], r   # MAT เปลี่ยนเพราะยอดเบิก/หมายเหตุของมันเอง (เดิม) · ใบอื่นไม่ถูกแตะ
    assert r["en"] == Z                            # ข้อความที่ผู้ใช้พิมพ์ ไม่แปล


@R
def test_crm_006_print_and_excel_show_it_too():
    r = _js()
    assert r["html_cut_rows"] >= 1, r              # ใบพิมพ์ (แถว AN07-001 มีข้อความ)
    assert r["xlsx_cut_cells"] == 3, r             # Excel ชีต MACHINING PART: 3 เบอร์
    assert [v for _, v in r["map"]] == ["r1", "r1", "r2"], r   # INV ว่าง = กุญแจ "—" เหมือนหน้า Mat

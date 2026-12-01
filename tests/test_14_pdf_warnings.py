"""TC-PWARN — ตรวจแบบซับ / พาร์ทที่อัพ ก่อนเก็บเข้าคลัง (pdfDocWarnings · pdfBatchWarnings)

ที่มาของผลที่คาด
- ผู้ใช้ 30/11/2026: ข้อ 3 "ลง pdf ถูกต้องแม่นยำ" — ไฮไลต์ค่าที่น่าสงสัยก่อนบันทึก
- วัดกับแบบจริง 4,433 ไฟล์: เตือน 82 ไฟล์ (1.8%) · ไม่เตือน M.D. < LENGTH (ปกติของชิ้นตัดเฉียง 313 ไฟล์) · ไม่เตือนเบอร์ -01/-02 (36 ไฟล์ เป็นแบบปกติของชุดนี้)
- ตัวอย่างจริง: SF2-451 (ไม่มีข้อความเบอร์) · FA01-5001 (แบบฟอร์มเก่า ไม่มีความยาว / INV) · AP2-024 (แผ่นคลี่ 1555.75 × 1401.77 > แผ่น 1220 × 3500) · BL01-007 (เบอร์ในตารางไม่ตรงกรอบชื่อ)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


def part(code, **t):
    title = {"PART NO.": code, "LENGTH": "1200", "INV.CODE": "23HZ02600C", "TB_PART": code.split(" ")[0]}
    title.update(t)
    return {"file": code + ".pdf", "kind": "part", "code": code, "title": title, "bom": []}


def msgs(out):
    return [w["lvl"] + ":" + w["msg"][:22] for w in out]


@N
def test_good_part_no_warning(js):
    """TC-PWARN-001 แบบครบ (เบอร์ตรงกรอบชื่อ · มีความยาว / INV) = ไม่เตือน · เบอร์ -01 กับกรอบชื่อ = ปกติ · M.D. สั้นกว่า LENGTH = ปกติ"""
    assert js("pdfDocWarnings", part("HZ02-021 A")) == []
    assert js("pdfDocWarnings", part("AL04-1008-01", TB_PART="AL04-1008", **{"INV.CODE": "27AL04630F5"})) == []
    assert js("pdfDocWarnings", part("BL01-002 A", **{"M.D.": "635", "LENGTH": "668.34", "INV.CODE": "23BL01327B+C"})) == []


@P
def test_unreadable_code_is_bad(js):
    """TC-PWARN-002 อ่านเบอร์ไม่ได้ (SF2-451 จริง) = bad"""
    out = js("pdfDocWarnings", {"file": "SF2-451.pdf", "kind": "unknown", "code": "SF2-451", "title": {}, "bom": []})
    assert len(out) == 1 and out[0]["lvl"] == "bad"


@P
@pytest.mark.parametrize("tid,patch,has", [
    ("TC-PWARN-003", {"LENGTH": None}, "ไม่มีความยาวในแบบ"),
    ("TC-PWARN-004", {"LENGTH": None, "OLD_FORM": "1"}, "แบบฟอร์มเก่า (Enclos) ไม่มีความยาว"),
    ("TC-PWARN-005", {"INV.CODE": "-"}, "ไม่มีรหัสวัตถุดิบ"),
    ("TC-PWARN-006", {"LENGTH": "25"}, "ความยาว 25 น่าสงสัย"),
    ("TC-PWARN-007", {"TB_PART": "BL01-008"}, "เบอร์ในตาราง"),
])
def test_part_warnings(js, tid, patch, has):
    out = js("pdfDocWarnings", part("BL01-007 A", **patch))
    assert any(has in w["msg"] for w in out), (tid, out)


@P
def test_develop_larger_than_sheet(js):
    """TC-PWARN-008 แผ่นคลี่ AP2-024 A (1555.75 × 1401.77) ใหญ่กว่าแผ่น DA122350 (1220 × 3500) · AP2-025 A พอดี = ไม่เตือน"""
    big = part("AP2-024 A", **{"INV.CODE": "DA122350", "DEVELOP": "1555.75 x 1401.77", "LENGTH": "1555.75"})
    ok = part("AP2-025 A", **{"INV.CODE": "DA122350", "DEVELOP": "1555.75 x 927.1", "LENGTH": "1555.75"})
    assert any("ใหญ่กว่าแผ่นวัตถุดิบ" in w["msg"] for w in js("pdfDocWarnings", big))
    assert js("pdfDocWarnings", ok) == []


@N
def test_family_sheet_title_not_compared(js):
    """TC-PWARN-009 แผ่นหลายเบอร์ (AP2-050 A…D · กรอบชื่อ AP2-050) ไม่เทียบเบอร์กับกรอบชื่อ"""
    d = part("AP2-050 C", TB_PART="AP2-050"); d["famOf"] = "AP2-050"
    assert js("pdfDocWarnings", d) == []


@R
def test_batch_rev_duplicates(js):
    """TC-PWARN-010 ชุดเดียวกันมีเบอร์เดียวกัน Rev A กับ Rev B → เตือนไฟล์ Rev A ให้เอาออก · Rev เดียวกันค่าต่างกัน → เตือนทั้งคู่"""
    a = {"file": "SA1.pdf", "kind": "sub", "code": "SA1", "title": {"REV.": "A", "LENGTH": "100"}, "bom": []}
    b = {"file": "SA1_B.pdf", "kind": "sub", "code": "SA1", "title": {"REV.": "B", "LENGTH": "100"}, "bom": []}
    out = js("pdfBatchWarnings", [a, b])
    assert list(out["$map"][0][0:1]) == ["SA1.pdf"] and len(out["$map"]) == 1
    c = {**b, "file": "SA1_B2.pdf", "title": {"REV.": "B", "LENGTH": "101"}}
    out2 = js("pdfBatchWarnings", [b, c])
    assert sorted(k for k, _ in out2["$map"]) == ["SA1_B.pdf", "SA1_B2.pdf"]


@R
@pytest.mark.parametrize("tid,code,inv,warn", [
    ("TC-PDFW-040", "HZ01-030 B", "23HA01600A+B", True),    # ★ 2026-12-01 replay A10035 + planning บน Y: = แบบพิมพ์ผิด
    ("TC-PDFW-041", "VE02-029 A", "23VE01327A", True),
    ("TC-PDFW-042", "HZ01-030 A", "23HZ01600A+B", False),
    ("TC-PDFW-043", "AP2-025 A", "DA122350", False),        # แผ่น (ไม่ใช่แม่พิมพ์) = ไม่ตรวจ
    ("TC-PDFW-044", "CC01-001 A", "23CC01600C", False),
])
def test_inv_die_matches_part(js, tid, code, inv, warn):
    d = {"kind": "part", "code": code, "title": {"PART NO.": code, "LENGTH": "1000", "INV.CODE": inv}}
    msgs = [w["msg"] for w in js("pdfDocWarnings", d)]
    assert any("แม่พิมพ์" in m for m in msgs) is warn, (tid, msgs)

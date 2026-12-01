"""TC-DWG — หาแบบที่ขาดจากโฟลเดอร์โปรเจค (แชร์ไดร์ฟ): ข้ามโฟลเดอร์ OLD · ชื่อไฟล์ → เบอร์ · เลือกไฟล์ Rev ล่าสุด · ไฟล์ค่าไม่ตรงกัน

ที่มาของผลที่คาด
- ผู้ใช้ 30/11/2026: "pdf ที่ใช้จริงอยู่ในแชร์ไดร์ฟ แยกเป็นโปรเจค" (Z:\\Design\\Project\\A10035-US Barrington Plaza …)
  เลือก: อ่าน Rev ในไฟล์ (ข้าม OLD · Rev สูงสุด · Rev เท่ากันเอาไฟล์แก้ล่าสุด · ค่าในไฟล์ไม่ตรงกัน = ให้เลือกเอง) · โชว์รายการให้ตรวจก่อนใช้
- ชื่อไฟล์จริงในไดร์ฟ: "0. OLD", "01_Old", "SAHZ03-002_OLD.1-Fab.pdf", "SAHZ03-075_A.pdf" (ในแบบเป็น SAHZ03-075 · _A = รุ่นของแบบ),
  "AP2-025.pdf" (ในแบบเป็น AP2-025 A), "AN01-5001--Fab.pdf"
"""
import json

import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


@P
@pytest.mark.parametrize("tid,path,exp", [
    ("TC-DWG-001", "Assembly Drawing/0. OLD/PHASE 3/00 - Parts/PDF/AN01-002.pdf", True),
    ("TC-DWG-002", "Part Drawing-Alum Panel&Pressing/01_Old/DA01-5000-.pdf", True),
    ("TC-DWG-003", "HZ03/SAHZ03-002_OLD.1-Fab.pdf", True),
    ("TC-DWG-004", "OLD", True),
    ("TC-DWG-005", "For K.Tanin 20-07-2026_Drawing For Building B/SAHZ03-071.pdf", False),
    ("TC-DWG-006", "HOLDER BRACKET/GOLD-01.pdf", False),          # มีตัวอักษร old ในคำอื่น ≠ OLD
    ("TC-DWG-007", "Assembly Drawing/7. For Plangrid/TOWER_B/SAS/SAHZ03-071.pdf", False),
])
def test_is_old_path(js, tid, path, exp):
    assert js("isOldDwgPath", path) is exp, tid


@P
@pytest.mark.parametrize("tid,name,base,tag", [
    ("TC-DWG-008", "SAHZ03-075_A-Fab.pdf", "SAHZ03-075", "A"),
    ("TC-DWG-009", "SAHZ03-075_A.pdf", "SAHZ03-075", "A"),
    ("TC-DWG-010", "AN01-5001--Fab.pdf", "AN01-5001", ""),
    ("TC-DWG-011", "AP2-025.pdf", "AP2-025", ""),
    ("TC-DWG-012", "AL03-1001W-.pdf", "AL03-1001W", ""),
    ("TC-DWG-013", "UA-350.pdf", "UA-350", ""),
    ("TC-DWG-014", "sahz03-071-fab.PDF", "SAHZ03-071", ""),
    ("TC-DWG-041", "FT01-2-23F Rev.A.pdf", "FT01-2-23F", "A"),        # ★ 2026-12-01 replay A10040: ชื่อไฟล์ลงท้าย Rev
    ("TC-DWG-042", "SS-SD-100 REV.D.pdf", "SS-SD-100", "D"),
    ("TC-DWG-043", "A10040-TW-GL03A _Rev.A.pdf", "A10040-TW-GL03A", "A"),
    ("TC-DWG-044", "PER-MA1-FCC-PM-0211 Rev B.pdf", "PER-MA1-FCC-PM-0211", "B"),
])
def test_file_base(js, tid, name, base, tag):
    assert js("dwgFileBase", name) == {"base": base, "tag": tag}, tid


@P
@pytest.mark.parametrize("tid,name,want,exp", [
    ("TC-DWG-015", "AP2-025.pdf", "AP2-025 A", True),       # ชื่อไฟล์ไม่มีตัวอักษรท้าย — เปิดอ่านดูเบอร์ในแบบ
    ("TC-DWG-016", "SAHZ03-075_A.pdf", "SAHZ03-075", True),
    ("TC-DWG-017", "SAHZ03-0750.pdf", "SAHZ03-075", False),
    ("TC-DWG-018", "XSAHZ03-075.pdf", "SAHZ03-075", False),
    ("TC-DWG-045", "HZ20-502.pdf", "HZ20-502-01", True),        # ★ 2026-12-01 replay A10037: เบอร์ชิ้น -01 อยู่ในแบบ HZ20-502
    ("TC-DWG-046", "HZ20-552W.pdf", "HZ20-552W-01", True),
    ("TC-DWG-047", "HZ20-503.pdf", "HZ20-502-01", False),
    ("TC-DWG-048", "FT01-2-23F Rev.A.pdf", "FT01-2-23F", True),
])
def test_name_matches(js, tid, name, want, exp):
    assert js("dwgNameMatches", name, want) is exp, tid


@P
@pytest.mark.parametrize("tid,code,want,exp", [
    ("TC-DWG-019", "AP2-025 A", "AP2-025 A", True),
    ("TC-DWG-020", "AP2-025 B", "AP2-025 A", False),       # ตัวอักษรท้ายเป็นส่วนของเบอร์ (A ≠ B)
    ("TC-DWG-021", "AN01-002 A", "AN01-002", True),        # ต้องการเบอร์ไม่มีตัวอักษรท้าย = รับ "<เบอร์> A"
    ("TC-DWG-022", "SAHZ03-075", "SAHZ03-075", True),
    ("TC-DWG-023", "SAHZ03-076", "SAHZ03-075", False),
])
def test_code_matches(js, tid, code, want, exp):
    assert js("dwgCodeMatches", code, want) is exp, tid


@P
@pytest.mark.parametrize("tid,rev,exp", [("TC-DWG-024", "", 0), ("TC-DWG-025", "-", 0), ("TC-DWG-026", "A", 1), ("TC-DWG-027", "C", 3), ("TC-DWG-028", "AA", 27), ("TC-DWG-029", "2", 2)])
def test_rev_order(js, tid, rev, exp):
    assert js("revOrder", rev) == exp, tid


def c(path, code, rev="", mtime=0, sig="s", tag=""):
    return {"path": path, "code": code, "rev": rev, "mtime": mtime, "sig": sig, "tag": tag}


@R
def test_pick_highest_rev_then_newest(js):
    """TC-DWG-030 Rev สูงสุดชนะ (แม้ไฟล์เก่ากว่า) · Rev เท่ากัน = ไฟล์แก้ล่าสุด"""
    got = js("pickDwg", "SAHZ03-071", [c("plangrid/SAHZ03-071.pdf", "SAHZ03-071", "", 200), c("ktanin/SAHZ03-071.pdf", "SAHZ03-071", "B", 100), c("x/SAHZ03-071.pdf", "SAHZ03-071", "A", 300)])
    assert got["best"]["path"] == "ktanin/SAHZ03-071.pdf" and not got["conflict"]
    got = js("pickDwg", "SAHZ03-071", [c("plangrid/SAHZ03-071.pdf", "SAHZ03-071", "", 100), c("ktanin/SAHZ03-071.pdf", "SAHZ03-071", "", 200)])
    assert got["best"]["path"] == "ktanin/SAHZ03-071.pdf" and len(got["top"]) == 2 and not got["conflict"]


@R
def test_pick_conflict_when_same_rev_differs(js):
    """TC-DWG-031 Rev เดียวกันแต่ค่าในแบบต่างกัน = conflict (ให้ผู้ใช้เลือก) · Rev ต่ำกว่าที่ค่าต่างไม่นับ"""
    got = js("pickDwg", "AP2-025 A", [c("a/AP2-025.pdf", "AP2-025 A", "A", 1, "x"), c("b/AP2-025.pdf", "AP2-025 A", "A", 2, "y"), c("c/AP2-025.pdf", "AP2-025 A", "", 3, "z")])
    assert got["conflict"] and [t["path"] for t in got["top"]] == ["b/AP2-025.pdf", "a/AP2-025.pdf"]
    got = js("pickDwg", "AP2-025 A", [c("a/AP2-025.pdf", "AP2-025 A", "B", 1, "x"), c("c/AP2-025.pdf", "AP2-025 A", "A", 3, "z")])
    assert not got["conflict"] and got["best"]["path"] == "a/AP2-025.pdf"


@N
def test_pick_wrong_code_not_used(js):
    """TC-DWG-032 ชื่อไฟล์ตรงแต่ในแบบเป็นเบอร์อื่น (AP2-025 B) = ไม่ใช้ · บอกว่าเจอเบอร์อะไร"""
    got = js("pickDwg", "AP2-025 A", [c("a/AP2-025.pdf", "AP2-025 B")])
    assert got["best"] is None and [w["code"] for w in got["wrong"]] == ["AP2-025 B"]
    assert js("pickDwg", "X-1", [])["best"] is None


@P
def test_child_codes_skip_hardware(js):
    """TC-DWG-033 เบอร์ลูกที่หาต่อ = รูปแบบพาร์ท/ซับ (มี -ตัวเลข) · ไม่เอาสกรู / ยาง (แบบ SAHZ03-071 จริง)"""
    d = {"bom": [{"code": "HZ03-072 A"}, {"code": "HA103"}, {"code": "HS104"}, {"code": "401EF"}, {"code": "SAHZ03-099"}, {"code": "HZ03-072 A"}]}
    assert js("dwgChildCodes", d) == ["HZ03-072 A", "SAHZ03-099"]


@P
def test_sig_changes_with_values(js):
    """TC-DWG-034 ลายเซ็นเปลี่ยนเมื่อค่าที่ไหลเข้าแอปเปลี่ยน (ยาว / INV / BOM) · ลำดับแถว BOM ไม่มีผล"""
    a = {"code": "SA1", "title": {"LENGTH": "100"}, "bom": [{"code": "P1", "qty": 1, "len": 10}, {"code": "P2", "qty": 2, "len": 20}]}
    b = {**a, "bom": list(reversed(a["bom"]))}
    d = {**a, "title": {"LENGTH": "101"}}
    sa, sb, sd = js.steps([{"fn": "dwgSig", "args": [a]}, {"fn": "dwgSig", "args": [b]}, {"fn": "dwgSig", "args": [d]}])
    assert sa == sb and sa != sd and json.loads(sa)[0] == "SA1"


@R
def test_glued_letter_code(js):
    """TC-DWG-035 BOM ของซับเขียน "AP2-416A" (ติดกัน) แต่ในแบบเป็น "AP2-416 A" ไฟล์ชื่อ AP2-416.pdf (เจอจริงใน SAAP2-098) = ตรงกัน
    · เบอร์ที่ตัวอักษรท้ายเป็นส่วนของเบอร์ (AL03-1001W) ยังต้องตรงตัว"""
    assert js("dwgNameMatches", "AP2-416.pdf", "AP2-416A") is True
    assert js("dwgCodeMatches", "AP2-416 A", "AP2-416A") is True
    assert js("dwgCodeMatches", "AP2-416 B", "AP2-416A") is False
    assert js("dwgCodeMatches", "AL03-1001", "AL03-1001W") is False
    assert js("dwgNameMatches", "AL03-1001W-.pdf", "AL03-1001W") is True


@R
@pytest.mark.parametrize("tid,keys,code,exp", [
    ("TC-DWG-036", ["AP2-416 A"], "AP2-416A", "AP2-416 A"),          # BOM ซับเขียนติด → เจอพาร์ทในคลัง
    ("TC-DWG-037", ["AP2-416A"], "AP2-416 A", "AP2-416A"),
    ("TC-DWG-038", ["AP2-416 A", "AP2-416A"], "AP2-416A", "AP2-416A"),  # มีตรงตัว = ใช้ตรงตัวก่อน
    ("TC-DWG-039", ["AL03-1001"], "AL03-1001W", None),                # ต้องเป็นตัวอักษรเดียวกัน ไม่ตัดทิ้ง
    ("TC-DWG-040", ["CA06-001 A"], "CA06-001 A*", None),              # Site Item (ดาว) ไม่เปลี่ยนพฤติกรรม
])
def test_find_key_glued_letter(js, tid, keys, code, exp):
    obj = {k: {"d": k} for k in keys}
    assert js("findKey", obj, code) == exp, tid



@R
def test_merge_glued_twins(js):
    """TC-DWG-041 คลังมี "AP2-416A" (สร้างจาก BOM ซับ · ว่าง) กับ "AP2-416 A" (จากแบบ · INV / แผ่นคลี่ — P-173 จริง)
    → ตัวว่างได้ INV / ชื่อ / แผ่นคลี่จากคู่ · ความยาวเดิม (1593.85) ไม่ถูกทับ · เบอร์อื่นไม่แตะ"""
    parts = {"AP2-416A": {"d": "", "l": 1593.85, "m": ""}, "AP2-416 A": {"d": "PANEL", "l": 1600, "m": "DA150350", "bw": 1593.85, "bh": 698.5}, "X-1": {"m": "Q"}}
    r = js("mergeGluedTwins", parts)
    assert len(r["pairs"]) == 1 and sorted(r["pairs"][0]) == ["AP2-416 A", "AP2-416A"]
    a = r["parts"]["AP2-416A"]
    assert a["m"] == "DA150350" and a["d"] == "PANEL" and a["bw"] == 1593.85 and a["bh"] == 698.5 and a["l"] == 1593.85
    assert r["parts"]["AP2-416 A"]["l"] == 1600 and r["parts"]["X-1"] == {"m": "Q"}

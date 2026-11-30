"""TC-DREV — ไฟล์แบบในคลังแยกตาม Rev + ประวัติ · เปิดแบบตามเวลาของใบ / ล็อต

ที่มาของผลที่คาด
- ผู้ใช้ 30/11/2026: "แก้เลย" — เดิมไฟล์ในคลังเก็บตามเบอร์ (<เบอร์>.pdf) อัพ Rev ใหม่ = ทับไฟล์ Rev เก่า → ใบ / ล็อตเก่ากด "ดูแบบ" เจอ Rev ใหม่
- ตอนนี้: ชื่อไฟล์มี Rev · ตัวเดิมย้ายไป pdfHist · เปิดแบบจากล็อต = ไฟล์ล่าสุด ณ วันที่ปล่อย · จากหน้า Release = ณ เวลาสร้างใบ / Modify ล่าสุด + ไฟล์ที่ใบนี้เก็บเอง (ro)
"""
import pytest

P, N, B, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.boundary, pytest.mark.regression


@P
@pytest.mark.parametrize("tid,code,rev,exp", [
    ("TC-DREV-001", "SAHZ03-078", "A", "SAHZ03-078_revA.pdf"),
    ("TC-DREV-002", "SAHZ03-078", "B", "SAHZ03-078_revB.pdf"),
    ("TC-DREV-003", "SAHZ03-078", "", "SAHZ03-078.pdf"),          # ไม่มี Rev = ชื่อเดิม (ไฟล์ที่เก็บไว้ก่อนยังใช้ได้)
    ("TC-DREV-004", "SAHZ03-078", "-", "SAHZ03-078.pdf"),
    ("TC-DREV-005", "AP2-025 A", "b", "AP2-025_A_revB.pdf"),
])
def test_lib_pdf_name(js, tid, code, rev, exp):
    assert js("libPdfName", code, rev) == exp, tid


def e(code, path, at=None, rev="", ro=None):
    d = {"code": code, "kind": "sub", "path": path, "rev": rev}
    if at:
        d["at"] = at
    if ro:
        d["ro"] = ro
    return d


@R
def test_merge_moves_old_rev_to_history(js):
    """TC-DREV-006 อัพ Rev B → Rev A ย้ายไป pdfHist (ไม่ทิ้ง) · เบอร์อื่นไม่แตะ · อัพไฟล์เดิมซ้ำ (path เดียวกัน) = ไม่เพิ่มประวัติ"""
    old = {"pdfs": [e("SA1", "F/sub/SA1_revA.pdf", "2026-11-01T00:00:00Z", "A"), e("SA2", "F/sub/SA2.pdf")], "pdfHist": []}
    new = [e("SA1", "F/sub/SA1_revB.pdf", "2026-11-20T00:00:00Z", "B")]
    r = js("mergeLibPdfs", old, new)
    assert sorted(d["path"] for d in r["pdfs"]) == ["F/sub/SA1_revB.pdf", "F/sub/SA2.pdf"]
    assert [d["path"] for d in r["pdfHist"]] == ["F/sub/SA1_revA.pdf"]
    again = js("mergeLibPdfs", r, [e("SA1", "F/sub/SA1_revB.pdf", "2026-11-21T00:00:00Z", "B")])
    assert [d["path"] for d in again["pdfHist"]] == ["F/sub/SA1_revA.pdf"]


@N
def test_merge_legacy_same_path_not_history(js):
    """TC-DREV-007 แบบไม่มี Rev อัพซ้ำ (ชื่อไฟล์เดิม <เบอร์>.pdf) = ทับไฟล์เดียวกัน ไม่ใช่ประวัติ"""
    r = js("mergeLibPdfs", {"pdfs": [e("SA1", "F/sub/SA1.pdf")]}, [e("SA1", "F/sub/SA1.pdf", "2026-11-20T00:00:00Z")])
    assert r["pdfHist"] == [] and len(r["pdfs"]) == 1


ENTRIES = [
    e("SAHZ03-078", "F/sub/SAHZ03-078.pdf"),                                         # เก็บก่อนมีระบบนี้ (ไม่มีเวลา) = เก่าสุด
    e("SAHZ03-078", "F/sub/SAHZ03-078_revA.pdf", "2026-11-10T08:00:00Z", "A"),
    e("SAHZ03-078", "F/sub/SAHZ03-078_revB.pdf", "2026-11-25T08:00:00Z", "B", ro="P-180"),
]


@R
@pytest.mark.parametrize("tid,as_of,ro,exp", [
    ("TC-DREV-008", None, None, "F/sub/SAHZ03-078_revB.pdf"),                  # ไม่ระบุเวลา = ล่าสุด
    ("TC-DREV-009", "2026-11-12T00:00:00Z", None, "F/sub/SAHZ03-078_revA.pdf"),  # ใบ / ล็อตก่อน Rev B
    ("TC-DREV-010", "2026-11-05T00:00:00Z", None, "F/sub/SAHZ03-078.pdf"),       # ก่อน Rev A = ไฟล์เดิม
    ("TC-DREV-011", "2026-11-30T00:00:00Z", None, "F/sub/SAHZ03-078_revB.pdf"),
    ("TC-DREV-012", "2026-11-12T00:00:00Z", "P-180", "F/sub/SAHZ03-078_revB.pdf"),  # ใบ P-180 Modify แล้วเก็บ Rev B เอง = เปิด B
    ("TC-DREV-013", "2026-11-12T00:00:00Z", "P-173", "F/sub/SAHZ03-078_revA.pdf"),  # ใบอื่นยังใช้ A
])
def test_dwg_as_of(js, tid, as_of, ro, exp):
    assert js("dwgAsOf", ENTRIES, "SAHZ03-078", as_of, ro)["path"] == exp, tid


@B
def test_dwg_as_of_all_newer_takes_oldest(js):
    """TC-DREV-014 ทุกไฟล์เก็บหลังเวลานั้น (เติมแบบให้ใบเก่าทีหลัง เช่น P-173) → ใช้ไฟล์เก่าสุดที่มี · ไม่มีไฟล์ = None"""
    ents = [e("SA1", "F/sub/SA1_revA.pdf", "2026-11-28T00:00:00Z", "A"), e("SA1", "F/sub/SA1_revB.pdf", "2026-11-29T00:00:00Z", "B")]
    assert js("dwgAsOf", ents, "SA1", "2026-11-01T00:00:00Z")["path"] == "F/sub/SA1_revA.pdf"
    assert js("dwgAsOf", ents, "SA9", None) is None


@P
def test_dwg_as_of_code_spacing(js):
    """TC-DREV-015 เบอร์เขียนติด / ดาว Site Item ก็หาเจอ"""
    ents = [e("AP2-416 A", "F/part/AP2-416_A_revA.pdf", "2026-11-10T00:00:00Z", "A")]
    assert js("dwgAsOf", ents, "AP2-416A", None)["path"] == "F/part/AP2-416_A_revA.pdf"
    assert js("dwgAsOf", ents, "AP2-416 A*", None)["path"] == "F/part/AP2-416_A_revA.pdf"


@P
def test_plan_and_lot_as_of(js):
    """TC-DREV-016 เวลาของใบ = สร้างใบ / Modify ล่าสุด · ล็อต = สิ้นวันที่ปล่อย"""
    plan = {"createdAt": "2026-11-10T00:00:00Z", "mods": [{"at": "2026-11-20T05:00:00Z"}, {"at": "2026-11-15T00:00:00Z"}]}
    got = js.steps([{"fn": "planDwgAsOf", "args": [plan]}, {"fn": "planDwgAsOf", "args": [{}]}, {"fn": "lotDwgAsOf", "args": ["2026-11-12"]}, {"fn": "lotDwgAsOf", "args": [None]}])
    import datetime
    assert got[0] == int(datetime.datetime(2026, 11, 20, 5, tzinfo=datetime.timezone.utc).timestamp() * 1000)
    assert got[1] is None and got[2] is not None and got[3] is None

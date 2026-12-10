"""TC-MM — ใบ Modify อ้างถึงหลายใบ (2026-12-03)

ที่มาของผลที่คาด: ผู้ใช้ "วางใบ M-005 ครั้งเดียว ที่ ปล่อยงาน (Release) แอปแสดงก่อนว่าจะแยกเป็น
"P-002: 3 เบอร์ · P-004: 2 เบอร์ · P-005: 4 เบอร์" ให้กดยืนยัน" — ใบ A10042- M-005 อ้างถึง "A10042- P-002,P-004,P-005 ,M-001"
เบอร์อยู่ใบที่ปล่อย QR ไว้ (MAL132/530/531 = P-002 · MAT551 = P-004 · MAT550 = P-005) · M-001 = ใบ Modify เดิม ดูอย่างเดียว
"""
import pytest

P, N, R = pytest.mark.positive, pytest.mark.negative, pytest.mark.regression

MOD_HEAD = [["Release for Modification"], ["RELEASE :", None, None, None, "A10042- M-005"]]
M005 = ["MAL132-5001", "MAL530-5001", "MAL531-5001", "MAT550-5001", "MAT550-5002", "MAT550-5003", "MAT550-5004", "MAT551-5001", "MAT551-5002"]


def _plan(pid, ro, parts):
    return {"id": pid, "ro": ro, "bom": {"panels": {}, "subs": {}, "parts": {c + " A": {"d": ""} for c in parts}}}


P2 = _plan("p2", "P-002", ["MAL132-5001", "MAL530-5001", "MAL531-5001", "MFA183-5001"])
P4 = _plan("p4", "P-004", ["MAT551-5001", "MAT551-5002"])
P5 = _plan("p5", "P-005", ["MAL132-5001", "MAL530-5001", "MAT550-5001", "MAT550-5002", "MAT550-5003", "MAT550-5004", "MAT551-5001", "MAT551-5002", "MFA183-5001"])


@P
@pytest.mark.parametrize("tid,raw,ps,ms", [
    ("TC-MM-001", "A10042- P-002,P-004,P-005 ,M-001", ["P-002", "P-004", "P-005"], ["M-001"]),
    ("TC-MM-002", "P-67", ["P-067"], []),
    ("TC-MM-003", "P-003, P-009", ["P-003", "P-009"], []),
    ("TC-MM-004", "P 2 / p-002 , M-1", ["P-002"], ["M-001"]),   # ซ้ำ = นับครั้งเดียว
])
def test_mod_refs(js, tid, raw, ps, ms):
    assert js("modRefsOf", raw) == {"ps": ps, "ms": ms}, tid


@N
def test_mod_refs_project_code_not_a_ref(js):
    """TC-MM-005 รหัสโปรเจค (A10042-) / คำอื่นไม่ใช่เลขใบ"""
    assert js("modRefsOf", "A10042-US REF.-") == {"ps": [], "ms": []}


@R
def test_sheet_multi_ref(js):
    """TC-MM-006 ใบ M-005: refRos = P-002 / P-004 / P-005 · refMods = M-001 · ใบอ้างถึงใบเดียวไม่มี refRos (เหมือนเดิม)"""
    grid = MOD_HEAD + [
        ["In Reference to the Production Release No.", None, None, None, "A10042- P-002,P-004,P-005 ,M-001"],
        ["Item", "Part No.", None, "Description", None, "Qty", "Remarks"],
    ] + [[i + 1, c, None, "ALUM", None, None, "Rev.A"] for i, c in enumerate(M005)]
    o = js("fromGrid", grid, "A10042-M-005.xls", m="order")
    assert o["kind"] == "modify" and o["refRos"] == ["P-002", "P-004", "P-005"] and o["refMods"] == ["M-001"]
    assert len(o["items"]) == 9
    one = MOD_HEAD + [["In Reference to the Production Release No.", None, None, None, " P-067"], ["Item", "Part No.", None, "Description", None, "Qty", "Remarks"], [1, "X1-001", None, "B", None, 1]]
    assert "refRos" not in js("fromGrid", one, "M.xls", m="order")


@R
def test_split_by_released(js):
    """TC-MM-007 แยกตามใบที่ปล่อย QR ไว้: P-002 3 เบอร์ · P-004 2 · P-005 4 + แถวไม่มีจำนวน (Rev / สี) ไปทุกใบที่ BOM ใช้เบอร์นั้นด้วย
    (2026-12-10 ทดสอบจริง: สี F1 → F1B ของ MAL132 / MAT551 ต้องถึง P-005 ด้วย ไม่งั้นใบ P-005 สีผิด) · แถวที่มีจำนวน → ใบเดียว"""
    items = [{"code": c} for c in M005]
    rel = {"$map": [[c, {"$set": ["P-2"]}] for c in M005[:3]] + [[c, {"$set": ["P-4"]}] for c in M005[7:]] + [[c, {"$set": ["P-5"]}] for c in M005[3:7]]}
    r = js("splitModify", items, [P5, P4, P2], rel)
    assert [(g["plan"]["ro"], [x["code"] for x in g["items"]]) for g in r["groups"]] == [
        ("P-002", M005[:3]), ("P-004", M005[7:]), ("P-005", M005[:2] + M005[3:])]
    assert r["none"] == []
    q = js("splitModify", [{"code": c, "qty": 2} for c in M005], [P5, P4, P2], rel)     # มีจำนวน → นับที่ใบเดียว (กันนับซ้ำ)
    assert [(g["plan"]["ro"], [x["code"] for x in g["items"]]) for g in q["groups"]] == [
        ("P-002", M005[:3]), ("P-004", M005[7:]), ("P-005", M005[3:7])]


@R
def test_split_without_release_data(js):
    """TC-MM-008 ไม่มีข้อมูลการปล่อย (ยังไม่เคยปล่อย / โหลดไม่ได้) → ใบเลขน้อยสุดที่ BOM มีเบอร์นั้น · ผลเท่ากับข้อมูลจริง"""
    r = js("splitModify", [{"code": c} for c in M005], [P5, P4, P2], None)
    assert [(g["plan"]["ro"], len(g["items"])) for g in r["groups"]] == [("P-002", 3), ("P-004", 2), ("P-005", 8)]   # 4 ของ P-005 + MAL132 / MAL530 / MAT551 ×2 ที่ BOM P-005 ใช้ (แถวไม่มีจำนวน)


@N
def test_split_code_not_in_refs(js):
    """TC-MM-009 เบอร์ที่ไม่อยู่ในใบที่อ้างถึงเลย → none (ให้ผู้ใช้จัดเอง ไม่เดา)"""
    r = js("splitModify", [{"code": "MAL132-5001"}, {"code": "ZZZ999-001"}], [P4, P2], None)
    assert [g["plan"]["ro"] for g in r["groups"]] == ["P-002"] and [x["code"] for x in r["none"]] == ["ZZZ999-001"]

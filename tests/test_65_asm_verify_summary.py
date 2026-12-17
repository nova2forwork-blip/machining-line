r"""TC-AVS — หน้าตรวจงานประกอบ / แพ็ก: สรุปผล สี และช่องนับ (src/asmVerify.js)

1) สแกนครบแต่มีของยังไม่ประกอบ (บั้งที่แผงข้างในยังไม่มีบันทึกเสร็จที่สเตชัน) = เหลือง ทั้งผลสรุป แถบความคืบหน้า ป้ายในตาราง
   ห้ามเขียว ห้ามขึ้น "✓ ครบตามแผน"
2) ช่อง "ครบ" ไม่นับแถวที่ยังไม่ประกอบ · ช่อง "ยังไม่ประกอบ" นับทุกแถวที่มีชิ้นยังไม่ประกอบ (รวมแถวที่ขาด / เกิน)
3) ชิปรายชื่อที่ยังไม่ประกอบ: แสดงก่อน 10 ชิป ที่เหลือกด "ดูทั้งหมด (+N)"
4) App.jsx ใช้ค่าจาก asmVerify.js จริง (แถบใหญ่ + แถวในตาราง + ป้าย)
5) ตาราง "ของทุกชั้น" แสดงเฉพาะเมื่อมีของลึกกว่า 1 ชั้น (หรือ ซ้อนวน / ทั้งล็อต) · ปุ่ม "เปิด ›" อยู่ในคอลัมน์ QR ของตารางบน
   · แถบ "อยู่ใน …" อยู่ในหัวหน้า ไม่ผูกกับตารางล่าง · ปุ่มกลับอยู่บนซ้ายเหมือนหน้าอื่น
6) ชั้นใน (แผง / ซับ / บั้งข้างใน) มีปัญหา → ผลสรุปด้านบนต้องไม่เขียว ตามลำดับ แดง > เหลือง > เขียว · ช่อง KPI ยังนับเฉพาะตารางบน
7) ไม่มีแผน (BOM) เลย = เทียบไม่ได้ → ไม่ขึ้น "นอกแผน" (ไม่ได้ใส่ผิด) และไม่ดึงเบอร์แม่ให้เหลือง/แดง
"""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
APP = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
P, N = pytest.mark.positive, pytest.mark.negative


def row(part, status, planned=1, scanned=None, unbuilt=0):
    if scanned is None:
        scanned = {"complete": planned, "missing": 0, "partial": max(0, planned - 1), "over": planned + 1}[status]
    return {"part_no": part, "part_name": part, "planned": planned, "scanned": scanned, "units": [], "status": status, "unbuilt": unbuilt}


# บั้งตัวอย่าง: แผง 4 ใบ สแกนครบ 4/4 แต่ทั้ง 4 ใบยังไม่มีบันทึกเสร็จที่สเตชัน
BUNK_UNBUILT = {
    "rows": [row(f"UA{n}", "complete", unbuilt=1) for n in range(124, 128)],
    "extra": [], "complete": True, "hasOver": False,
    "unbuilt": [f"UA{n}" for n in range(124, 128)], "ok": False,
    "plannedTotal": 4, "scannedTotal": 4,
}


@N
def test_avs_001_scanned_full_but_unbuilt_is_yellow_not_green(js):
    """TC-AVS-001 สแกนครบ 4/4 แต่ยังไม่ประกอบ → ผลสรุปเหลือง · ไม่ใช่ "✓ ครบตามแผน" · ทุกแถวเหลือง · ช่องครบ = 0"""
    out = js.steps([
        {"m": "av", "fn": "verifySummary", "args": [BUNK_UNBUILT]},
        *[{"m": "av", "fn": "rowTone", "args": [r]} for r in BUNK_UNBUILT["rows"]],
    ])
    s, tones = out[0], out[1:]
    assert s["tone"] == "warn"
    assert "✓" not in s["title"] and "ครบตามแผน" not in s["title"]
    assert s["title"] == "⚠ ใส่ของที่ยังไม่ประกอบ" and s["note"] == "ยังไม่มีบันทึกเสร็จที่สเตชัน"
    assert tones == ["warn"] * 4
    assert s["counts"]["complete"] == 0 and s["counts"]["unbuilt"] == 4 and s["counts"]["issue"] == 4


@N
def test_avs_002_ok_flag_alone_cannot_turn_green(js):
    """TC-AVS-002 ถึง R.ok หลุดมาเป็น true (ข้อมูลเก่า / คำนวณผิด) แต่ยังมีของยังไม่ประกอบ → ยังเหลือง"""
    s = js("verifySummary", {**BUNK_UNBUILT, "ok": True}, m="av")
    assert s["tone"] == "warn" and "ครบตามแผน" not in s["title"]
    s2 = js("verifySummary", {**BUNK_UNBUILT, "ok": True, "unbuilt": []}, m="av")   # รายชื่อหาย แต่แถวยังบอก unbuilt
    assert s2["tone"] == "warn"


@P
def test_avs_003_all_done_is_green(js):
    """TC-AVS-003 ครบ + ประกอบแล้วทุกแถว + ไม่มีนอกแผน / เกิน → เขียว "✓ ทำถูกและครบตามแผน" """
    R = {"rows": [row("A", "complete"), row("B", "complete", planned=2)], "extra": [], "hasOver": False, "unbuilt": [], "ok": True}
    s = js("verifySummary", R, m="av")
    assert s["tone"] == "ok" and s["title"] == "✓ ทำถูกและครบตามแผน" and s["note"] == ""
    assert s["counts"]["complete"] == 2 and s["counts"]["issue"] == 0


@N
@pytest.mark.parametrize("patch, tone, word", [
    ({"extra": [{"qr": "X-1", "part_no": "X"}]}, "bad", "ไม่อยู่ในแผน"),
    ({"rows": [row("A", "over")], "hasOver": True}, "bad", "เกินจำนวน"),
    ({"rows": [row("A", "partial", planned=3)]}, "warn", "ยังไม่ครบตามแผน"),
    ({"rows": [row("A", "missing")]}, "warn", "ยังไม่ครบตามแผน"),
    ({"rows": []}, "warn", "ยังไม่มีแผน (BOM)"),                                  # ไม่มี BOM = เทียบไม่ได้ (ไม่ใช่ "ใส่ผิด")
])
def test_avs_004_problem_cases_never_green(js, patch, tone, word):
    """TC-AVS-004 นอกแผน / เกิน = แดง · ขาด / ยังไม่สแกน / ไม่มี BOM = เหลือง — ไม่มีกรณีไหนเขียว"""
    R = {"rows": [row("A", "complete")], "extra": [], "hasOver": False, "unbuilt": [], "ok": False, **patch}
    s = js("verifySummary", R, m="av")
    assert s["tone"] == tone and word in s["title"]


@P
def test_avs_005_unbuilt_counts_rows_that_are_also_short_or_over(js):
    """TC-AVS-005 ช่อง "ยังไม่ประกอบ" นับรวมแถวที่ขาด / เกินด้วย · กรองแล้วเห็นครบทุกแถวที่ต้องตาม · ช่อง "ครบ" ไม่นับ"""
    rows = [row("A", "complete"), row("B", "complete", unbuilt=1), row("C", "partial", planned=3, unbuilt=1),
            row("D", "over", unbuilt=2), row("E", "missing")]
    R = {"rows": rows, "extra": [], "hasOver": True, "unbuilt": ["B", "C", "D", "D"], "ok": False}
    steps = [{"m": "av", "fn": "verifySummary", "args": [R]}]
    steps += [{"m": "av", "fn": "rowMatches", "args": [r, f]} for f in ("unbuilt", "complete") for r in rows]
    out = js.steps(steps)
    s, unb, comp = out[0], out[1:6], out[6:11]
    assert s["counts"] == {"all": 5, "issue": 4, "complete": 1, "partial": 1, "missing": 1, "over": 1, "unbuilt": 3, "extra": 0}
    assert [r["part_no"] for r, m in zip(rows, unb) if m] == ["B", "C", "D"]
    assert [r["part_no"] for r, m in zip(rows, comp) if m] == ["A"]
    tones = js.steps([{"m": "av", "fn": "rowTone", "args": [r]} for r in rows])
    assert tones == ["ok", "warn", "warn", "bad", "bad"]


@P
def test_avs_006_unbuilt_chips_show_10_then_more(js):
    """TC-AVS-006 ชิปรายชื่อ: ≤ 10 แสดงหมด · มากกว่า 10 แสดง 10 + ปุ่ม "+N" · กดดูทั้งหมด = ครบ"""
    names = [f"P{i:02d}" for i in range(23)]
    few, many, opened = js.steps([
        {"m": "av", "fn": "chipSlice", "args": [names[:10], False]},
        {"m": "av", "fn": "chipSlice", "args": [names, False]},
        {"m": "av", "fn": "chipSlice", "args": [names, True]},
    ])
    assert few == {"shown": names[:10], "more": 0}
    assert many == {"shown": names[:10], "more": 13}
    assert opened == {"shown": names, "more": 0}


@N
def test_avs_007_app_uses_tones_from_asm_verify():
    """TC-AVS-007 App.jsx: แถบใหญ่ใช้สีจากผลสรุป · แถว / ป้ายใช้ rowTone · ไม่กลับไปใช้สีตามสถานะสแกนอย่างเดียว"""
    start = APP.index("function AssemblyVerifyPage(")
    end = APP.index("function AssemblyStationHistory(")
    page = APP[start:end]
    assert re.search(r'import \{[^}]*\bverifySummary\b[^}]*\} from "\./asmVerify\.js"', APP)
    assert re.search(r"<ProgressBar[^>]*tone=\{S\.tone\}", page), "แถบความคืบหน้าใหญ่ต้องใช้สีจากผลสรุป"
    assert re.search(r"<ProgressBar[^>]*tone=\{rowTone\(r\)", page), "แถบในตารางต้องใช้ rowTone"
    assert re.search(r'"vd-pill t-" \+ rowTone\(r\)', page), "ป้ายสถานะในตารางต้องใช้ rowTone"
    assert "verifyStatusColor(" not in page


def node(qr, kind="panel", children=None, **kw):
    return {"key": qr, "name": qr, "qr": qr, "kind": kind, "qty": 1, "children": children, **kw}


@P
@pytest.mark.parametrize("tree, want", [
    ([node("P1", children=[]), node("P2", children=[])], False),                        # บั้ง › แผง (ไม่มีของข้างใน) = ชั้นเดียว
    ([node("P1", children=[node("S1", kind="part")])], True),                            # บั้ง › แผง › ชิ้น
    ([node("B2", kind="package", children=[node("P1")])], True),                         # บั้งซ้อนบั้ง
    ([node("P1", children=[], loop=True)], True),                                        # ซ้อนวน — ต้องเห็นคำเตือน
    ([node("P1", children=[], made=30)], True),                                          # ทั้งล็อต — ข้อมูลที่ตารางบนไม่มี
    ([node("B2", kind="package", children=[], made=3)], False),                          # ตัวบั้งไม่นับล็อต
    ([node("P1", children=[], status="partial", unbuilt=True)], False),                  # แผงยังไม่ประกอบ ไม่มีของข้างใน = ตารางบนบอกแล้ว
    ([node("P1", children=[], status="partial")], True),                                 # ประกอบแล้วแต่ข้างในยังไม่ครบ = ตารางบนไม่มี
    ([], False),
])
def test_avs_008_nest_card_only_when_deeper_than_one_level(js, tree, want):
    """TC-AVS-008 ตาราง "ของทุกชั้น" แสดงเมื่อมีของลึกกว่า 1 ชั้น / ซ้อนวน / ทำเป็นล็อต · ชั้นเดียว = ไม่แสดง (ซ้ำตารางบน)"""
    assert js("treeNeedsCard", tree, m="av") is want


@P
@pytest.mark.parametrize("kind, want", [
    ("package", "สแกนเข้าบั้งแล้ว"), ("panel", "สแกนเข้าแผงแล้ว"), ("subassembly", "สแกนเข้าซับแล้ว"), (None, "สแกนเข้าซับแล้ว"),
])
def test_avs_016_progress_label_by_parent_kind(js, kind, want):
    """TC-AVS-016 ป้ายแถบความคืบหน้า แยกคำตามชนิดตัวแม่ (บั้ง / แผง / ซับ) · หัวคอลัมน์ใช้ "สแกนใส่แล้ว" · มีคำแปล EN ครบ"""
    assert js("scanIntoLabel", kind, m="av") == want
    page = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    assert "{scanIntoLabel(kindCls)} <b>{nc(R.scannedTotal)}</b>" in page
    assert '{ key: "scanned", header: "สแกนใส่แล้ว"' in page
    dom = (ROOT / "src" / "i18n-dom.js").read_text(encoding="utf-8")
    for th in ("สแกนเข้าบั้งแล้ว", "สแกนเข้าแผงแล้ว", "สแกนเข้าซับแล้ว", "สแกนใส่แล้ว"):
        assert f'"{th}": "' in dom, th


@P
def test_avs_009_open_buttons_for_openable_qrs_only(js):
    """TC-AVS-009 ปุ่ม "เปิด ›" ในตารางบน: บั้ง / แผง / ซับ ที่มี QR · ไม่มีกับชิ้นธรรมดา / QR "—" · บอกไม่มี BOM"""
    tree = [node("P1"), node("S1", kind="subassembly", noBom=True), node("B2", kind="package"),
            node("X1", kind="part"), node("P9")]
    tree[-1]["qr"] = "—"
    assert js("openMap", tree, m="av") == {"P1": {"noBom": False}, "S1": {"noBom": True}, "B2": {"noBom": False}}


@N
def test_avs_010_app_layout_nest_path_and_open_buttons():
    """TC-AVS-010 App.jsx: แถบ "อยู่ใน" แยกจากตารางล่าง · ตารางล่างใช้ treeNeedsCard · ปุ่มเปิดอยู่ในคอลัมน์ QR (ไม่เพิ่มคอลัมน์)"""
    page = APP[APP.index("function AssemblyVerifyPage("):APP.index("function AssemblyStationHistory(")]
    tree_fn = APP[APP.index("function PackNestTree("):APP.index("function NestPath(")]
    assert "<NestPath " in page and "pathUp" not in tree_fn
    assert re.search(r"\{treeNeedsCard\(R\.nestTree\) && \(\s*<div ref=\{treeCardRef\}[^>]*>\s*<Card", page)
    qr_col = page[page.index('key: "qrs"'):]
    qr_col = qr_col[:qr_col.index("]}")]
    assert "OPEN[u.qr] ? <Btn" in qr_col and "load(u.qr, null)" in qr_col
    table = page[page.index('id="asm-verify-rows"'):]
    cols = re.findall(r'\{ key: "(\w+)", header:', table[:table.index("]} />")])
    assert cols == ["part", "name", "planned", "scanned", "status", "qrs"]


def full_tree(**panel_kw):
    """บั้ง › แผง 2 ใบ › ชิ้น · ค่าเริ่มต้น = ครบทุกชั้น"""
    kids = [node("A1", kind="part")]
    return [node("P1", children=kids, status="complete"), node("P2", children=kids, **{"status": "complete", **panel_kw})]


TOP_OK = {"rows": [row("P1", "complete"), row("P2", "complete")], "extra": [], "complete": True,
          "hasOver": False, "unbuilt": [], "ok": True, "plannedTotal": 2, "scannedTotal": 2}


@N
@pytest.mark.parametrize("tree, tone, title, bad, warn", [
    (full_tree(status="issue"), "bad", "⚠ ชั้นในมีของเกิน/ไม่อยู่ในแผน", 1, 0),                       # ชั้นบนครบ แต่แผงข้างในมีของเกิน/นอกแผน
    (full_tree(status="partial"), "warn", "◐ ชั้นในยังไม่ครบ", 0, 1),                                  # ชั้นบนครบ แต่แผงข้างในยังไม่ครบ
    ([node("P1", children=[node("S1", kind="subassembly", children=[], status="partial")], status="complete")],
     "warn", "◐ ชั้นในยังไม่ครบ", 0, 1),                                                               # ซับลึก 2 ชั้น มีแผน แต่ยังสแกน 0
    ([node("B2", kind="package", children=[node("P9", children=[], status="noplan", unbuilt=True)], status="complete")],
     "warn", "◐ ชั้นในยังไม่ครบ", 0, 1),                                                               # แผงในบั้งข้างในยังไม่ประกอบ
    (full_tree(loop=True), "bad", "⚠ ชั้นในมีของเกิน/ไม่อยู่ในแผน", 1, 0),                             # ซ้อนวน
])
def test_avs_011_inner_layer_problem_is_never_green(js, tree, tone, title, bad, warn):
    """TC-AVS-011 ชั้นบนครบ แต่ชั้นในมีปัญหา → ผลสรุปแดง/เหลือง ตามความรุนแรง · ห้ามขึ้น "✓ ครบตามแผน" · ช่อง KPI ยังนับเฉพาะตารางบน"""
    S = js("verifySummary", {**TOP_OK, "nestTree": tree}, m="av")
    assert (S["tone"], S["title"]) == (tone, title)
    assert "✓" not in S["title"] and "ครบตามแผน" not in S["title"]
    assert (S["nest"]["bad"], S["nest"]["warn"]) == (bad, warn)
    assert S["counts"]["complete"] == 2 and S["counts"]["issue"] == 0, "ช่อง KPI นับเฉพาะแถวตารางบน"
    assert js("treeNeedsCard", tree, m="av") is True, "ปุ่ม \"ดูของทุกชั้น\" ต้องมีตารางให้เลื่อนไป"


@P
def test_avs_012_all_layers_complete_is_green(js):
    """TC-AVS-012 ครบและถูกทุกชั้นจริง (แผงที่ไม่มีแผนย่อยเลยไม่นับเป็นปัญหา) → เขียว "✓ ทำถูกและครบตามแผน\""""
    tree = full_tree() + [node("P3", children=[], status="noplan")]
    S = js("verifySummary", {**TOP_OK, "nestTree": tree}, m="av")
    assert (S["tone"], S["title"], S["nest"]["tone"]) == ("ok", "✓ ทำถูกและครบตามแผน", "ok")


@N
def test_avs_013_red_beats_yellow_and_top_title_wins(js):
    """TC-AVS-013 ชั้นบนขาด (เหลือง) + ชั้นในเกิน (แดง) → แดง · หัวข้อยังบอกปัญหาของชั้นบนก่อน · ซ้ำบั้ง = แดง"""
    top = {**TOP_OK, "rows": [row("P1", "complete"), row("P2", "partial", planned=2)], "complete": False, "ok": False}
    S = js("verifySummary", {**top, "nestTree": full_tree(status="issue")}, m="av")
    assert (S["tone"], S["title"]) == ("bad", "◐ ยังไม่ครบตามแผน")
    S2 = js("verifySummary", {**TOP_OK, "shared": [{"qr": "x"}]}, m="av")
    assert (S2["tone"], S2["title"]) == ("bad", "⚠ มีชิ้นที่อยู่ในบั้งอื่นด้วย")


@P
@pytest.mark.parametrize("bom, inst, want", [
    ([], [], "noplan"),                                                                         # ไม่มีแผนย่อยเลย — ไม่ใช่ "ยังไม่ครบ · 0 รายการ"
    ([], [{"child_pm_id": "a"}], "noplan"),                                                     # ไม่มีแผน แต่ใส่ของ — เทียบไม่ได้ ไม่ใช่ "นอกแผน"
    ([{"child_pm_id": "a", "qty": 2}], [], "partial"),                                          # มีแผนจริง สแกน 0 = เหลือง
    ([{"child_pm_id": "a", "qty": 1}], [{"child_pm_id": "a"}], "complete"),
    ([{"child_pm_id": "a", "qty": 1}], [{"child_pm_id": "b"}], "issue"),
    ([{"child_pm_id": "a", "qty": 1}], [{"child_pm_id": "a", "qty": 2}], "issue"),
])
def test_avs_014_node_status_separates_no_plan_from_zero_scanned(js, bom, inst, want):
    """TC-AVS-014 แผง/ซับในต้นไม้: มีแผนแต่สแกน 0 = partial (เหลือง) · ไม่มีแผนเลย = noplan (ไม่ดึงเบอร์แม่)"""
    assert js("bomStatus", bom, inst, 1, m="av") == want


@N
def test_avs_015_no_plan_is_not_called_wrong_part(js):
    """TC-AVS-015 เบอร์ที่ยังไม่มีแผน (BOM) + ใส่ของ 4 ชิ้น → ไม่ขึ้น "นอกแผน / ใส่ผิด" · เหลือง "ยังไม่มีแผนให้เทียบ\""""
    R = {"rows": [], "extra": [{"qr": f"Q{i}"} for i in range(4)], "complete": False, "hasOver": False,
         "unbuilt": [], "ok": False, "plannedTotal": 0, "scannedTotal": 4}
    S = js("verifySummary", R, m="av")
    assert (S["tone"], S["title"], S["noPlan"], S["counts"]["extra"]) == ("warn", "◐ เบอร์นี้ยังไม่มีแผน (BOM) ให้เทียบ", True, 0)
    page = APP[APP.index("function AssemblyVerifyPage("):APP.index("function AssemblyStationHistory(")]
    assert 'className={S.noPlan ? "" : "vd-alert"}' in page, "การ์ดของที่ใส่ไปแล้ว (ไม่มีแผน) ต้องไม่ใช่การ์ดเตือนสีแดง"


@N
def test_avs_016_header_back_button_top_left_like_other_pages():
    """TC-AVS-016 หัวหน้า: ปุ่มกลับอยู่บนซ้าย (rw-back + ลูกศร) เหมือนหน้าอื่น · แถบ "อยู่ใน" อยู่ในหัวหน้า เป็นปุ่มชัด"""
    page = APP[APP.index("function AssemblyVerifyPage("):APP.index("function AssemblyStationHistory(")]
    head = page[page.index('<div className="vd">'):page.index('<Card title="ผลเทียบกับแผน">')]
    assert head.index('className="rw-back"') < head.index('className="vd-title"')
    assert '<Icon name="arrowLeft"' in head and head.index("<NestPath ") < head.index("</div>\n        </div>")
    nest = APP[APP.index("function NestPath("):APP.index("function AssemblyVerifyPage(")]
    assert 'className="vd-crumb"' in nest

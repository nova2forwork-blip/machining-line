r"""TC-ADI — "+ เพิ่มรายการ" ที่ปล่อยแบบ Free-form (เช่น Lifting Lug จากงานภายนอก ที่ PDF อ่านไม่ได้)

ที่มา: ผู้ใช้ 2026-12-18 ลองเคส Lifting Lug ×40 (Description / ยาว 203.2 / วัสดุตามแบบ ≠ INV / ไม่มีแบบ PDF / ใบปะหน้าเขียน "SEE DRAWING")
- ความยาวทศนิยมรับได้ (step="any") · ไม่เปลี่ยนค่าที่เก็บ
- ช่องไปแผนกมี SITE ITEM (หมวดของแถว) — ไหลเหมือนเบอร์ที่ลงท้าย * · ข้อมูลเก่าที่มี * ไม่เปลี่ยน
- วัสดุตามแบบ = ช่องแยก แล้วต่อท้าย Description บรรทัดเดียว · บันทึกซ้ำกี่รอบก็ไม่เบิ้ล
- บรรทัดใบปะหน้า (ชื่อชั่วคราว "SEE DRAWING") → ปุ่มเพิ่มบนแบนเนอร์ · แถวที่เพิ่มผูกบรรทัดเดิม แก้ Code แล้วแบนเนอร์เตือนยังหาย
- Description เข้า part_master ตอนปล่อยล็อต (คงชื่อเดิมถ้ามีชื่ออื่น + เตือน) · แนบ PDF อ้างอิงลงคลังเดียวกับ "ดูแบบ" (เก็บไม่สำเร็จ ≠ บันทึกรายการไม่ได้)
เทสในเบราว์เซอร์ (tests/browser/add_item.jsx) ใช้ I/O จำลอง ไม่แตะฐาน
"""
import json
import subprocess
from pathlib import Path

import pytest
from test_50_packing_qty import _web

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
LOTS = (ROOT / "src" / "release" / "ReleaseLots.jsx").read_text(encoding="utf-8")
API = (ROOT / "src" / "release" / "releaseApi.js").read_text(encoding="utf-8")

JS = """
import { descWithDm, isPlaceholderCode, needOf, lotRows, QR_CATS } from %s;
import { compareOrder } from %s;
const order = { items: [{ item: 4, code: "SEE DRAWING", qty: 40, d: "LIFTING LUG ANGLE" }, { item: 5, code: "AN05-002", qty: 48, d: "WASHER" }] };
const mk = (extra) => ({ bom: { panels: {}, subs: {}, parts: {} }, units: [], picks: [], extra });
const lug = (o) => ({ kind: "part", code: "LL-001", qty: 40, d: "x", l: 203.2, inv: "A1", dest: "CUTTING", ...o });
const st = (extra) => compareOrder(order, needOf(mk(extra))).map((x) => x.status);
const once = descWithDm("Lug", "6063-T6 4x2x1/4");
let d = "Lug"; for (let i = 0; i < 5; i++) d = descWithDm(d, "6063-T6 4x2x1/4");
const n1 = needOf(mk([lug({ cat: "SITE ITEM" })])).parts[0];
const n2 = needOf(mk([lug({ code: "LL-001*" })])).parts[0];
const n3 = needOf(mk([lug({})])).parts[0];
console.log(JSON.stringify({
  once, five: d,
  changed: descWithDm(once, "6061"),
  empty_dm_keeps: descWithDm("Lug · วัสดุตามแบบ: keep me", ""),
  only_dm: descWithDm("", "6063"),
  multi: descWithDm("a\\nb", "X"),
  ph: ["SEE DRAWING", "see drawing", "-", "TBD", "N/A", "AN05-002", "LL-001"].map(isPlaceholderCode),
  unlinked: st([lug({})]),
  linked: st([lug({ ref: { item: 4, code: "SEE DRAWING" } })]),
  linked_code_edited: st([lug({ code: "ANOTHER-NAME", ref: { item: 4, code: "SEE DRAWING" } })]),
  linked_short: st([lug({ qty: 38, ref: { item: 4, code: "SEE DRAWING" } })]),
  other_line_not_linked: st([lug({ ref: { item: 9, code: "SEE DRAWING" } })]),
  len: n3.l, oref: n3.oref,
  site: [n1.cat, n1.dest, QR_CATS.has(n1.cat), n1.siteQty ?? null],
  star: [n2.cat, n2.dest, QR_CATS.has(n2.cat)],
  plain: [n3.cat, n3.dest],
  lot: lotRows({ units: [] }, needOf(mk([lug({ cat: "SITE ITEM" })])), { addrs: new Set(), subs: new Map(), parts: new Map([["LL-001", 40]]) }).map((r) => [r.kind, r.code, r.qty, r.length_mm]),
}));
"""


def _js():
    core = (ROOT / "src" / "release" / "releaseCore.js").as_uri()
    osh = (ROOT / "src" / "release" / "orderSheet.js").as_uri()
    r = subprocess.run(["node", "--input-type=module", "-e", JS % (json.dumps(core), json.dumps(osh))], capture_output=True, text=True, encoding="utf-8", timeout=60)
    return json.loads(r.stdout.strip().splitlines()[-1])


@R
def test_adi_001_material_per_drawing_never_doubles():
    r = _js()
    assert r["once"] == "Lug · วัสดุตามแบบ: 6063-T6 4x2x1/4", r
    assert r["five"] == r["once"], r                       # บันทึกซ้ำ 5 รอบ = เท่าเดิม
    assert r["changed"] == "Lug · วัสดุตามแบบ: 6061", r    # แก้ค่า = แทนที่ ไม่ต่อท้ายซ้อน
    assert r["empty_dm_keeps"] == "Lug · วัสดุตามแบบ: keep me", r   # ช่องว่าง = ไม่แตะ Description ที่คนพิมพ์เอง
    assert r["only_dm"] == "วัสดุตามแบบ: 6063", r
    assert r["multi"] == "a\nb · วัสดุตามแบบ: X", r


@R
def test_adi_002_placeholder_codes():
    assert _js()["ph"] == [True, True, True, True, True, False, False]


@R
def test_adi_003_cover_line_link_survives_code_edit():
    r = _js()
    assert r["unlinked"] == ["missing", "missing"], r            # ไม่ผูก = เตือนค้างเหมือนเดิม (ก่อนแก้)
    assert r["linked"] == ["ok", "missing"], r                   # ผูกแล้ว แบนเนอร์ของบรรทัดนั้นหาย
    assert r["linked_code_edited"] == ["ok", "missing"], r       # แก้ Code เป็นชื่อจริง ยังผูกอยู่
    assert r["linked_short"] == ["less", "missing"], r           # จำนวนไม่ครบ = ยังเตือนจำนวน
    assert r["other_line_not_linked"] == ["missing", "missing"], r   # ผูกบรรทัดอื่น ไม่ทำให้บรรทัดนี้หาย


@R
def test_adi_004_decimal_length_and_site_item_flow_like_star():
    r = _js()
    assert r["len"] == 203.2
    assert r["site"][0] == "SITE ITEM" and r["site"][2] is True, r   # หมวด (ใบล็อตดูหมวดนี้) + มี QR
    assert r["star"][0] == "SITE ITEM" and r["star"][2] is True, r                          # เบอร์ * เดิมไม่เปลี่ยน
    assert r["site"][1] == r["star"][1] == r["plain"][1] == "CUTTING", r                    # ใบงานตามเดิม
    assert r["plain"][0] != "SITE ITEM", r                                                  # ไม่เลือก = ไม่เป็น Site Item
    assert r["lot"] == [["part", "LL-001", 40, 203.2]], r                                   # ไหลเข้าล็อต / QR เหมือนพาร์ทปกติ


@R
def test_adi_005_ui_wiring():
    assert LOTS.count('step="any"') >= 2 and 'placeholder="ยาว (มม.)"' in LOTS
    assert LOTS.count('<option value="SITE ITEM">SITE ITEM (ส่งไซต์)</option>') == 2   # ฟอร์ม + ตาราง
    assert "descWithDm(a.d, a.dm)" in LOTS and "...(a.ref ? { ref: a.ref } : {})" in LOTS
    assert 'data-testid="order-add"' in LOTS and 'init={modify === "add" ? addInit : modify === true ? inlineInit : null}' in LOTS
    assert 'code: isPlaceholderCode(x.code) ? ""' in LOTS   # ชื่อชั่วคราว → ให้กรอกเบอร์จริงเอง


@R
def test_adi_006_attach_never_blocks_saving_the_row():
    i = LOTS.index("await api.updatePlan(np); await keepDrawings(); await keepAttached();")
    assert "setBusy(\"\"); onAdded" in LOTS[i:i + 200]
    k = LOTS[LOTS.index("async function keepAttached()"):]
    k = k[:k.index("\n  }\n")]
    assert "try {" in k and "catch (e)" in k and 'tone: "warn"' in k and "ในวง LAN" in k   # ล้ม = เตือน ไม่ throw
    assert 'rev: ""' in k and 'kind: a.kind === "sub" ? "sub" : "part"' in k                 # ลงคลังเดียวกับ "ดูแบบ"
    assert 'disabled={!api.storeLibPdfs}' in LOTS and 'accept="application/pdf,.pdf"' in LOTS


@R
def test_adi_007_lot_release_fills_names_after_batch():
    i = API.index("export async function releaseLot(")
    body = API[i:API.index("\nexport async function fillExtraNames", i)]
    assert body.index("createReleaseBatch(") < body.index("fillExtraNames(plan, rows)")
    assert "catch (e) { console.warn(\"extra names\", e); }" in body   # ชื่อไม่สำเร็จ ไม่กระทบ QR
    assert "nameNotes" in LOTS


@R
def test_adi_008_browser_names_and_english():
    base = _web()
    if not base:
        pytest.skip("ไม่มี dev server — ข้ามเทสในเบราว์เซอร์")
    r = subprocess.run(["node", str(ROOT / "tests" / "ui_browser.mjs"), base, "/tests/browser/add_item.jsx"],
                       capture_output=True, text=True, encoding="utf-8", timeout=120)
    res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    if res.get("skip"):
        pytest.skip(res["skip"])
    assert res.get("ok"), (res.get("error") or r.stderr[-800:], res.get("console"))
    assert all(o["ok"] for o in res["out"]), res["out"]
    assert not res["console"], res["console"]

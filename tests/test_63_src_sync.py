r"""TC-SYNC — โค้ดที่เขียนซ้ำหลายที่ใน src/ ต้องให้ผลเดียวกัน (open-questions #17)

รันโค้ดจริงจากไฟล์ใน src/ ผ่าน node (tests/src_sync.mjs ตัดฟังก์ชันออกมาจาก .jsx · ไม่ import ทั้งไฟล์)
1) หน้าเครื่อง (Station.jsx) อ่านป้าย "กระจกของแผง:" / "ที่อยู่:" ในหมายเหตุแถวปล่อย = ตัวเต็มใน releaseCore.js
2) หน้า Setup (App.jsx OP_TYPE_DEST) บอกหน้าปลายทางของ op_type ตรงกับที่หน้าเครื่องเลือกจริง (opDept + DEPT_META)
3) คีย์ drill-down ของตาราง Part (App.jsx partKeyOf) = คีย์ที่ partOpMatrix (metrics.js) ใช้รวมกลุ่ม
4) ออฟไลน์ห้ามล้างแคช / ถอน service worker — main.jsx (healOnce · onChunkError) · Station.jsx · App.jsx
5) ตารางแพ็กกิ้ง: หัว "Unit No." = เบอร์ชิ้น ส่วน "Unit" / "UOM" = หน่วย
6) นับก่อนลบ (supabase.js getProjectImpact · countReleaseStationRecords): อ่านพลาด / ได้ null ต้องโยน error ห้ามถือว่า 0
"""
import json
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
P, N = pytest.mark.positive, pytest.mark.negative


@pytest.fixture(scope="module")
def sync():
    r = subprocess.run(["node", str(ROOT / "tests" / "src_sync.mjs")], cwd=ROOT, capture_output=True, timeout=120)
    assert r.returncode == 0, r.stderr.decode("utf-8", "replace")[-2000:]
    return json.loads(r.stdout.decode("utf-8"))


@P
def test_sync_001_station_note_tags_match_core(sync):
    """TC-SYNC-001 ป้ายในหน้าเครื่อง = GLASS_TAG / ADDR_TAG ของ releaseCore · ผลอ่านหมายเหตุทุกแบบตรงกัน (มี / ไม่มีป้าย · @ หลายตัว · ป้ายคู่ · คั่นด้วย , / ขึ้นบรรทัด)"""
    t = sync["tags"]
    assert (t["stationGlassTag"], t["stationAddrTag"]) == (t["glass"], t["addr"]) == ("กระจกของแผง:", "ที่อยู่:")
    for row in sync["glass"]:
        assert row["station"] == row["core"], row
    for row in sync["addr"]:
        assert row["station"] == row["core"], row
    assert sum(r["core"] is not None for r in sync["glass"]) >= 5 and sum(bool(r["core"]) for r in sync["addr"]) >= 4   # เคสที่มีป้ายจริง ไม่ใช่ null ทุกแถว


@P
def test_sync_002_op_type_dest_matches_station_dept(sync):
    """TC-SYNC-002 ทุก op_type ในตัวเลือก (OP_TYPES) มีแถวใน OP_TYPE_DEST · path ที่หน้า Setup บอก = path ของแผนกที่หน้าเครื่องเลือก
       · ชนิดที่ไม่รู้จัก / ว่าง → หน้าเครื่อง (/station) ทั้งสองฝั่ง · ทุกหน้าใน DEPT_META มี op_type ชี้มา"""
    d = sync["dest"]
    assert d["types"] and set(d["types"]) == set(d["destKeys"]), (d["types"], d["destKeys"])
    for row in d["rows"]:
        assert row["station"] is not None and row["dest"] == row["station"], row
    assert {r["dest"] for r in d["rows"] if r["ty"] in d["types"]} == set(d["metaPaths"])


@P
def test_sync_003_part_drilldown_key_matches_matrix(sync):
    """TC-SYNC-003 log ทุกแถวจับคู่กับแถว Part ได้ 1 แถวพอดี (release_id · release_id ของ part_unit · เลขใบ · ไม่มีเลขใบ · ไม่มี part
       · เลขใบเดียวกันคนละ Release = คนละแถว)"""
    k = sync["partKey"]
    parts = k["parts"]
    assert len(parts) == len(set(parts)) == 7
    assert {x["key"] for x in k["logs"]} == set(parts), (k["logs"], parts)


OFFLINE = ["main.healOnce", "main.onChunkError", "Station.stnHardReload(false)", "Station.stnHardReload(true)",
           "App.mlsHardReload(false)", "App.mlsHardReload(true)"]


@N
@pytest.mark.parametrize("where", OFFLINE)
def test_sync_004_offline_never_wipes_app_cache(sync, where):
    """TC-SYNC-004 ออฟไลน์: ไม่ลบแคช ไม่ถอน service worker (ลบแล้วหน้าเครื่องเปิดไม่ได้จนกว่าเน็ตกลับ)
       · ออนไลน์และไม่มีชุดแอปในแคช: ล้างจริง (ยืนยันว่าตัวจำลองจับการล้างได้ — ไม่ใช่เทสว่าง)"""
    o = sync["offline"][where]
    assert o["offline"]["delete"] == 0 and o["offline"]["unregister"] == 0, o
    assert o["offline"]["reload"] + o["offline"]["online"] >= (0 if where == "main.healOnce" else 1), o   # หน้าเครื่อง / App โหลดใหม่จากแคช · บูตรอเน็ตกลับ
    assert o["onlineNoShell"]["delete"] > 0 and o["onlineNoShell"]["unregister"] > 0, o
    if where.endswith("(false)"):
        return   # ปุ่มกดเอง = ล้างเสมอเมื่อออนไลน์
    assert o["onlineShell"]["delete"] == 0 and o["onlineShell"]["unregister"] == 0, o   # กู้อัตโนมัติ + มีชุดแอปครบในแคช = แค่โหลดใหม่


def _box(js, header, row):
    b = js("parseBoxRows", [["BOX NO.", None, "BB-T-001"], header, row], "t.xlsx", m="pf")[0]
    return [(c["h"], c["k"]) for c in b["cols"]], b["items"][0]


@P
def test_sync_005_unit_no_is_part_unit_is_uom(js):
    """TC-SYNC-005 หัว "Unit No." (มี . / : / ตัวพิมพ์ต่างกัน) = เบอร์ชิ้น · "Unit" / "UOM" = หน่วย · สลับตำแหน่งคอลัมน์ก็ได้ผลเดิม"""
    cols, it = _box(js, ["No.", "Unit No.", "Description", "Unit", "Quantity"], [1, "UA0928", "Curtain Wall Unit", "EA", 2])
    assert cols == [("No.", "no"), ("Unit No.", "item"), ("Description", "desc"), ("Unit", "unit"), ("Quantity", "qty")]
    assert (it["item"], it["unit"], it["qty"]) == ("UA0928", "EA", 2)
    cols, it = _box(js, ["No.", "UOM", "unit no:", "Description", "Qty"], [1, "PCS", "UA0929", "Unit", 3])
    assert cols == [("No.", "no"), ("UOM", "unit"), ("unit no:", "item"), ("Description", "desc"), ("Qty", "qty")]
    assert (it["item"], it["unit"], it["qty"]) == ("UA0929", "PCS", 3)


@N
def test_sync_006_delete_impact_read_failure_throws(sync):
    """TC-SYNC-006 ด่านยืนยันลบ: RPC พลาด (ไม่ใช่ไม่มีฟังก์ชัน) / นับพลาด / นับได้ null → โยน error · อ่านได้ → ตัวเลขจริง"""
    m = sync["impact"]
    assert m["rpcData"]["ok"]["partCount"] == 3 and m["rpcData"]["ok"]["stationRecords"] == 7
    assert m["countsOk"]["ok"]["partCount"] == 5
    for k in ("rpcError", "countError", "countNull"):
        assert m[k] == {"err": "impact_unknown"}, (k, m[k])
    assert m["stationOk"] == {"ok": 4}
    assert "err" in m["stationError"] and "err" in m["stationNull"], m

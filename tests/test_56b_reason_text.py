"""รหัสเหตุผลที่หน้าเครื่องได้จาก server / คิวออฟไลน์ → ต้องมีข้อความ TH/EN ครบทุกที่ที่แสดง (2026-12-15 · D3 ก่อน #7)

เดิมรายการ "ซิงค์ไม่สำเร็จ" ใช้ตารางข้อความคนละชุดกับหน้าแพ็ก → รหัสของแพ็ก 17 ตัว (เช่น parent_not_found) ขึ้นเป็นรหัสดิบ
ตอนนี้ข้อความอยู่ src/reasonText.js แหล่งเดียว · เทสนี้ดึงรหัสจากฟังก์ชันจริงในฐาน (ไม่ใช่รายการที่จดมือ)
→ วันหน้ามีรหัสใหม่ใน RPC แต่ลืมเติมข้อความ = ตกทันที
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import pytest

from conftest import q

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src" / "reasonText.js"
STATION = ROOT / "src" / "Station.jsx"
QUEUE_JS = ROOT / "src" / "supabase.js"

# RPC ที่หน้าเครื่องเรียก / คิวออฟไลน์ส่ง แล้วเอา reason ไปแสดง
RPCS = ("record_machine_work", "record_scan_by_qr_idem", "record_scan_by_qr",
        "record_assembly_batch", "record_assembly", "remove_assembly_child")

# reason ที่ไม่ได้เขียนเป็นตัวอักษรตรงๆ → ที่มาของค่า (ถ้ามีแบบใหม่โผล่มา = ตก ให้มาไล่ค่าเพิ่มที่นี่)
DYNAMIC = {
    "v_reason": "v_reason := '…' ในฟังก์ชันเดียวกัน",
    "v_dl.reason": "sync_dead_letter ที่ฟังก์ชันเดียวกันเขียน (= ค่าของ v_reason)",
    "case": "CASE … then '…' else '…' (แพ็กชน: child_in_other_box / child_over_qty)",
    "v_conf->0->>'reason'": "แถวแรกของรายการชน (= ค่าจาก CASE ข้างบน)",
}


def _codes_from_db(db):
    codes, dyn = {}, set()
    for name, src in q(db, "select proname, regexp_replace(prosrc, '\\s+', ' ', 'g') from pg_proc "
                           "where pronamespace = 'public'::regnamespace and proname = any(%s)", (list(RPCS),)):
        for expr in re.findall(r"(?<!>)'reason'\s*,\s*([^,)]+)", src):
            expr = expr.strip()
            m = re.fullmatch(r"'([a-z_]+)'", expr)
            if m:
                codes.setdefault(m.group(1), set()).add(name)
                continue
            key = "case" if expr.lower().startswith("case") else expr
            assert key in DYNAMIC, f"{name}: reason แบบใหม่ที่เทสยังไม่รู้จัก: {expr[:80]}"
            dyn.add(key)
            if key in ("v_reason", "v_dl.reason"):
                vals = re.findall(r"v_reason\s*:=\s*'([a-z_]+)'", src)
            else:
                vals = re.findall(r"(?:then|else)\s+'((?:child)_[a-z_]+)'", src)
            assert vals, f"{name}: หาค่าของ {key} ไม่เจอ"
            for v in vals:
                codes.setdefault(v, set()).add(name)
    # record_scan_by_qr_idem ส่งต่อผลของ record_scan_by_qr ทั้งก้อน (ไม่มี reason ของตัวเอง) · remove_assembly_child คืนแค่ unauthorized
    assert set(RPCS) - {"record_scan_by_qr_idem"} <= {n for s in codes.values() for n in s}, "RPC บางตัวหาย / ไม่คืน reason"
    assert "public.record_scan_by_qr(" in q(db, "select prosrc from pg_proc where proname = 'record_scan_by_qr_idem'")[0][0]
    return codes, dyn


def _codes_from_queue():
    """เหตุผลที่คิวในเว็บตั้งเอง (ไม่ได้มาจาก server)"""
    txt = QUEUE_JS.read_text(encoding="utf-8")
    found = set(re.findall(r'toRejected\(\s*item\s*,\s*"([a-z_]+)"\s*\)', txt))
    assert "retry_exhausted" in found
    return found


def _render(codes):
    """เรียก reasonText จริง (node) ทุกรหัส × 3 บริบท × 2 ภาษา"""
    node = shutil.which("node")
    assert node, "ต้องมี node"
    tmp = tempfile.mkdtemp(prefix="mls-reason-")
    try:
        shutil.copyfile(SRC, os.path.join(tmp, "reasonText.mjs"))
        run = os.path.join(tmp, "run.mjs")
        Path(run).write_text(
            "import { reasonText } from './reasonText.mjs';\n"
            "const codes = JSON.parse(process.argv[2]); const out = {};\n"
            "for (const ctx of ['scan', 'asm', 'rejected']) for (const lang of ['th', 'en']) {\n"
            "  const t = (th, en) => (lang === 'th' ? th : en);\n"
            "  for (const c of codes) out[`${ctx}|${lang}|${c}`] = reasonText(c, t, ctx === 'scan' ? undefined : ctx);\n"
            "}\nprocess.stdout.write(JSON.stringify(out));\n", encoding="utf-8")
        r = subprocess.run([node, run, json.dumps(sorted(codes))], capture_output=True, text=True, encoding="utf-8")
        assert r.returncode == 0, r.stderr[-600:]
        return json.loads(r.stdout)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


THAI = re.compile(r"[฀-๿]")


@pytest.mark.db
def test_rt_001_every_reason_has_th_en(db):
    """รหัสทุกตัวจากฐาน + คิว → ข้อความไทย (มีอักษรไทย) และอังกฤษ (ไม่มีอักษรไทย) ไม่ใช่รหัสดิบ
       ทั้งข้อความสแกน · หน้าแพ็ก · รายการ "ซิงค์ไม่สำเร็จ" """
    codes, dyn = _codes_from_db(db)
    assert {"v_reason", "case"} <= dyn                       # ยังไล่ค่าไดนามิกได้จริง
    assert {"parent_not_found", "child_in_other_box", "child_over_qty", "already_recorded", "over_lot",
            "release_cancelled", "project_closed", "cycle", "no_station"} <= set(codes)
    allc = set(codes) | _codes_from_queue()
    out = _render(allc)
    bad = []
    for c in sorted(allc):
        for ctx in ("scan", "asm", "rejected"):
            th, en = out[f"{ctx}|th|{c}"], out[f"{ctx}|en|{c}"]
            if (not th or th == c or not THAI.search(th) or th == "บันทึกประกอบไม่สำเร็จ"
                    or not en or en == c or THAI.search(en) or en == "assembly failed"):
                bad.append((ctx, c, th, en))
    assert not bad, f"ไม่มีข้อความ TH/EN: {bad}"
    # ข้อความที่ต้องบอกต่างกันในรายการ "ซิงค์ไม่สำเร็จ" ยังอยู่ (ไม่ถูกรวมทับตอนยุบตาราง)
    assert "อาจถูกลบ" in out["rejected|th|parent_not_found"] and "may be deleted" in out["rejected|en|parent_not_found"]
    assert "ออฟฟิศต้องตัดสิน" in out["rejected|th|release_cancelled"]


def test_rt_002_station_uses_single_source():
    """Station.jsx ไม่มีตารางข้อความของตัวเองซ้ำอีก (ทั้ง 3 จุดเรียก src/reasonText.js)"""
    s = STATION.read_text(encoding="utf-8")
    assert 'import { reasonText } from "./reasonText.js";' in s
    assert "function reasonText" not in s
    assert re.search(r'const asmReason = \(r\) => reasonText\(r, t, "asm"\);', s)
    assert re.search(r'const rejReasonText = \(r\) => reasonText\(r, t, "rejected"\);', s)
    # ไม่มีรหัสเหตุผลเป็น key ของตาราง (เช่น  parent_not_found: t("…"))  ใน Station.jsx
    dup = re.findall(r"\b(parent_not_found|child_in_other_box|qr_cancelled|machine_cannot|retry_exhausted)\s*:\s*t\(", s)
    assert not dup, dup

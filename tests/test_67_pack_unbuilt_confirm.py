r"""TC-PUC — สแกนแผง / ซับที่ยังไม่ประกอบเข้าบั้ง: เตือนแล้วให้ยืนยัน (ไม่บล็อก)

1) การ์ดเตือนหน้าเครื่อง: Enter / เครื่องสแกนแบบคีย์บอร์ด ตอบการ์ดไม่ได้ · Enter เดี่ยว = ยกเลิก · Enter ท้ายรหัสสแกน = ไม่นับ
   เตือน 1 ครั้งต่อการยิง 1 รอบ (ไม่ดังทุกตัวอักษร) · ปุ่มยืนยันกดได้หลัง 1 วินาที · ปุ่มสูง ≥ --tap
2) เสียงเตือนแยกจากสแกนผ่าน (tickBeep) / สแกนผิด (errorBeep) · ปุ่มยกเลิกกับยืนยันคนละสี
3) ออฟไลน์ (หาชิ้นจากแคช) = ไม่ถามเรื่องยังไม่ประกอบ ใส่ตามปกติ + บอกว่ายังเช็กไม่ได้
4) หน้าตรวจงานออฟฟิศ: ชิ้นที่ยังไม่ประกอบขึ้น "ใส่โดย … · เวลา" จากประวัติเดิม (ไม่แตะ SQL)
"""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
STATION = (SRC / "Station.jsx").read_text(encoding="utf-8")
CONFIRM = (SRC / "confirm.jsx").read_text(encoding="utf-8")
APP = (SRC / "App.jsx").read_text(encoding="utf-8")
P, N = pytest.mark.positive, pytest.mark.negative


def fn_body(src, head, nxt):
    return src[src.index(head):src.index(nxt, src.index(head) + len(head))]


# ── 1) ปุ่มที่กดตอนการ์ด guard เปิด ─────────────────────────────────────────
@N
@pytest.mark.parametrize("key,now,last,opts,act", [
    ("Enter", 5000, -1e9, {}, "cancel"),                    # คนกด Enter เอง = ยกเลิก (ไม่ใช่ยืนยัน)
    ("Enter", 5000, 4850, {}, "swallow"),                   # Enter ท้ายรหัสสแกน = ไม่นับ การ์ดยังอยู่
    ("Enter", 5000, -1e9, {"repeat": True}, "swallow"),     # Enter ค้าง
    ("Enter", 5000, -1e9, {"early": True}, "swallow"),      # Enter ตัวที่เปิดการ์ดนี้
    ("Escape", 5000, 4990, {}, "cancel"),
    ("A", 5000, -1e9, {}, "swallow"),
    (" ", 5000, -1e9, {}, "swallow"),                       # Space บนปุ่มที่โฟกัส = ห้ามกดปุ่ม
    ("Shift", 5000, -1e9, {}, "pass"),
    ("Tab", 5000, -1e9, {}, "pass"),
])
def test_puc_001_guard_keys_never_confirm(js, key, now, last, opts, act):
    """TC-PUC-001 การ์ด guard: ไม่มีปุ่มคีย์บอร์ดไหนยืนยันได้ · Enter ท้ายรหัสสแกน / Enter ค้าง ไม่ปิดการ์ด"""
    assert js("guardKeyAction", key, now, last, opts, m="kg")["act"] == act


@N
def test_puc_002_one_beep_per_scan_burst(js):
    """TC-PUC-002 เครื่องสแกนยิง 12 ตัวอักษรห่างกัน 8 ms + Enter = เตือน 1 ครั้ง · ยิงรอบใหม่หลังเงียบ = เตือนอีก 1 ครั้ง"""
    def burst(start, last):
        beeps = 0
        for i, ch in enumerate("YREPLAY-BB01"):
            now = start + i * 8
            r = js("guardKeyAction", ch, now, last, {}, m="kg")
            assert r["act"] == "swallow"
            beeps += 1 if r["beep"] else 0
            last = now
        assert js("guardKeyAction", "Enter", last + 8, last, {}, m="kg")["act"] == "swallow"
        return beeps, last
    b1, last = burst(1000, -1e9)
    b2, _ = burst(last + 2000, last)
    assert (b1, b2) == (1, 1)


@P
def test_puc_003_confirm_host_uses_guard():
    """TC-PUC-003 confirm.jsx: การ์ด guard ใช้ guardKeyAction · ไม่โฟกัสปุ่มยืนยัน · ปุ่ม hold ล็อกจนครบเวลา (แถบ ไม่ใช่ตัวเลข)"""
    assert 'import { guardKeyAction } from "./keyGuard.js";' in CONFIRM
    assert "if (g) { guardKey(e, g); return; }" in CONFIRM
    assert "autoFocus={!o.guard && !!c.primary}" in CONFIRM and "autoFocus={!!o.guard}" in CONFIRM
    assert "const locked = !!(o.guard && c.hold && !armed);" in CONFIRM and "disabled={locked}" in CONFIRM
    assert "setTimeout(() => setArmed(true), ms)" in CONFIRM
    assert "export const confirmGuardOpen" in CONFIRM
    css = (SRC / "styles.css").read_text(encoding="utf-8")
    hold = re.search(r"\.mls-confirm-hold \{([^}]*)\}", css).group(1)
    assert "position: absolute" in hold and "height: 4px" in hold   # ไม่ดันความสูงปุ่ม
    st_css = (SRC / "station.css").read_text(encoding="utf-8")
    assert ".mls-confirm-btn { min-height: var(--tap); }" in st_css


# ── 2) หน้าเครื่อง: กล่องเตือนก่อนใส่บั้ง ─────────────────────────────────────
@P
def test_puc_004_pack_warn_dialog():
    """TC-PUC-004 packWarnAsk: เสียง warnBeep · ยกเลิก = ปุ่มเทา · ยืนยันใส่บั้งต่อ = ปุ่มส้มเต็ม ล็อก 1 วินาที · guard"""
    body = fn_body(STATION, "async function packWarnAsk(", "async function packFreeScan(")
    assert "warnBeep();" in body and "errorBeep()" not in body
    assert 'cancelText: t("ยกเลิก — ไม่ใส่"' in body
    assert re.search(r'value: "add", label: t\("ยืนยันใส่บั้งต่อ".*tone: "warn", strong: true, hold: true', body)
    assert "guard: { holdMs: 1000, onStray: strayBeep }" in body
    assert "primary: true" not in body                       # ไม่มีปุ่มที่ Enter กดได้
    assert "ยังประกอบไม่เสร็จ" in body
    beeps = {m.group(1): m.group(2) for m in re.finditer(r"function (\w+Beep)\(\) \{ (.*?) \}", STATION)}
    assert {"warnBeep", "tickBeep", "errorBeep", "strayBeep"} <= set(beeps)
    assert len({beeps[k] for k in ("warnBeep", "tickBeep", "errorBeep", "strayBeep")}) == 4


@N
def test_puc_005_offline_skips_unbuilt_question():
    """TC-PUC-005 ออฟไลน์ (หาชิ้นจากแคช) = ไม่ถามเรื่องยังไม่ประกอบ ใส่ตามปกติ + บอกว่าเช็กไม่ได้ · ออนไลน์ยังถาม"""
    body = fn_body(STATION, "async function packFreeScan(", "const asmDecoded = async")
    assert "const unbuiltUnchecked = unbuilt && lastQrLookupOffline();" in body
    assert "if (unbuilt && !unbuiltUnchecked) {" in body
    assert "packWarnAsk(warns, unbuilt && !unbuiltUnchecked ? cno : null)" in body
    assert body.count("offNote") >= 3                       # ทั้งแพ็กทีละแผ่น และแพ็กใส่จำนวน


@N
def test_puc_006_wedge_scan_ignored_while_guard_open():
    """TC-PUC-006 ยิงเครื่องสแกนตอนการ์ด guard เปิด = ไม่สแกนทับ และไม่ดังซ้ำ (การ์ดเตือนเองแล้ว)"""
    wedge = STATION[STATION.index("useWedgeScanner(async (code) => {"):]
    wedge = wedge[:wedge.index("await onDecoded(s);")]
    assert wedge.index("if (confirmGuardOpen()) return;") < wedge.index('document.querySelector(".mls-confirm-backdrop')


# ── 4) หน้าตรวจงานออฟฟิศ: ใส่โดย … · เวลา ────────────────────────────────────
BATCHES = [
    {"kind": "add", "at": "2026-12-17T14:05:00", "employee_name": "สมชาย", "machine_code": "PG-001",
     "items": [{"qr": "QR-P2", "qty": 1}]},
    {"kind": "add", "at": "2026-12-16T09:00:00", "employee_name": None, "employee_code": None, "machine_code": "PG-002",
     "items": [{"qr": "QR-P1", "qty": 1}, {"qr": "QR-P2", "qty": 1}]},
    {"kind": "remove", "at": "2026-12-17T15:00:00", "employee_name": "x", "items": [{"qr": "QR-P1", "qty": 1}]},
]


@pytest.mark.parametrize("qr,want", [
    ("QR-P2", {"who": "สมชาย", "at": "2026-12-17T14:05:00"}),   # ใส่ 2 รอบ → รอบล่าสุด (ประวัติเรียงใหม่→เก่า)
    ("QR-P1", {"who": "PG-002", "at": "2026-12-16T09:00:00"}),  # ไม่มีชื่อพนักงาน = รหัสเครื่อง · ไม่นับรอบที่ไม่ใช่ add
    ("QR-X", None), ("", None),
])
def test_puc_007_last_added_by(js, qr, want):
    """TC-PUC-007 lastAddedBy: ใครใส่ชิ้นนี้ล่าสุด จากประวัติ get_assembly_batches เดิม"""
    assert js("lastAddedBy", BATCHES, qr, m="av") == want


@N
def test_puc_008_last_added_by_no_history(js):
    """TC-PUC-008 ไม่มีประวัติ (ฐานเก่า / โหลดไม่ได้) = ไม่แสดง ไม่พัง"""
    assert js("lastAddedBy", None, "QR-P1", m="av") is None
    assert js("lastAddedBy", [{"kind": "add", "items": None}], "QR-P1", m="av") is None


@P
def test_puc_009_verify_page_shows_added_by():
    """TC-PUC-009 หน้าตรวจงาน: แท็ก "ใส่โดย … · เวลา" เฉพาะชิ้นที่ยังไม่ประกอบ ในคอลัมน์ QR · มีคำแปล EN · ไม่แตะ SQL"""
    page = APP[APP.index("function AssemblyVerifyPage("):APP.index("function AssemblyStationHistory(")]
    assert "const by = u.unbuilt ? lastAddedBy(R.hist?.batches, u.qr) : null;" in page
    assert '<span className="vd-qr-by">' in page and "fmtDT(by.at)" in page
    dom = (SRC / "i18n-dom.js").read_text(encoding="utf-8")
    assert '"ใส่โดย": "Added by"' in dom and '"ใส่เมื่อ": "Added"' in dom

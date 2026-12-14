"""TC-DEL — ทุกปุ่มลบในหน้าจอต้องปลอดภัย (ถามยืนยันพร้อมชื่อรายการ หรือ ขีดฆ่า + คืน)

ที่มา: ผู้ใช้ 2026-12-14 — ปุ่มลบลูกใน BOM ลบทันทีไม่ถาม · ปุ่มลบในหน้าตั้งค่าถามแต่ไม่บอกชื่อ
"เพิ่มกฎหรือเทสที่จับได้ ถ้ามีปุ่มลบใหม่ที่ไม่ถามยืนยัน" · ยอมรับแบบ "ขีดฆ่า + คืน" ด้วย

ปุ่มลบ = <button> / <Btn> ที่ข้อความบนปุ่มมี "ลบ" / "Delete" / 🗑 หรือไอคอน trash
ปลอดภัยเมื่อ (อย่างใดอย่างหนึ่ง):
  1. ฟังก์ชันที่ปุ่มเรียก (หรือฟังก์ชันที่มันเรียกต่อ 1 ชั้น) มี askConfirm( และข้อความถามไม่ใช่ประโยคตายตัว
     (ต้องมี ${…} / ตัวแปร — คือบอกชื่อหรือจำนวนของที่จะลบ)
  2. ปุ่มมี data-strike = แบบ "ขีดฆ่า + คืน" (ลบจริงตอนกดบันทึก) และในไฟล์มีปุ่มคู่ data-restore
  3. อยู่ใน ALLOW พร้อมเหตุผล (ปุ่มที่ไม่ได้ลบข้อมูลจริง เช่น ลบแถวในฟอร์มที่ยังไม่บันทึก / ล้างช่องค้นหา)
ปุ่มใหม่ที่ไม่เข้าข้อไหน → เทสตก พร้อมไฟล์:บรรทัด
"""
import re
from pathlib import Path

import pytest

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
FILES = sorted(p for p in (ROOT / "src").rglob("*.jsx"))

LABEL_RE = re.compile(r"ลบ|Delete|🗑|name=\"trash\"|name='trash'")

# ปุ่มที่ผ่านได้โดยไม่มี askConfirm ในไฟล์เดียวกัน — key = (ไฟล์, onClick ตัดช่องว่าง) → (คำที่ต้องอยู่บนปุ่ม, เหตุผล)
# เพิ่มที่นี่ได้เฉพาะปุ่มที่ "ไม่ลบข้อมูลจริง" หรือถามยืนยันที่อื่น (และมีเทสด้านล่างคุมไว้)
ALLOW = {
    ("src/App.jsx", "()=>removeGroup(gi)"): ("trash",
        "เสี่ยง — ลบเบอร์แม่ทั้งกลุ่มในฟอร์มปล่อยงานประกอบที่ยังไม่บันทึก ไม่ถาม และปิดหน้าต่างไม่เตือน · แจ้งผู้ใช้ 2026-12-14 รอตัดสิน"),
    ("src/App.jsx", "()=>setEditing(r)"): ("กำลังลบ", "ปุ่ม 'แก้ไข' — คำว่าลบขึ้นเฉพาะตอนกำลังลบอยู่ (สถานะ)"),
    ("src/App.jsx", "onDelete"): ("ลบ Part นี้", "ReleaseEditModal ส่งต่อให้ handleDelete — ถามยืนยันพร้อมเลข Part (คุมใน test_delete_props_confirm)"),
    ("src/App.jsx", "doPreview"): ("ตรวจจำนวนก่อนลบ", "แค่นับจำนวนให้ดูก่อน ยังไม่ลบ"),
    ("src/App.jsx", '()=>setMode("merge")'): ("กู้เฉพาะที่หายไป", "เลือกโหมดกู้สำรอง — คำว่าลบอยู่ในคำอธิบาย"),
    ("src/release/ReleaseLots.jsx", "()=>onDelete(rel.lots.length?rel.lots:[])"): ("ลบ",
        "หน้าใบหลักส่งต่อให้ confirmDeletePlan — ถามยืนยันพร้อมเลขใบ (คุมใน test_delete_props_confirm)"),
    ("src/release/ReleaseWizard.jsx", "onRemove"): ("เอาไฟล์นี้ออก", "เอาไฟล์ที่เพิ่งวางออกจากตัวช่วย — ยังไม่บันทึกอะไร วางใหม่ได้"),
    ("src/release/ReleaseWizard.jsx", "()=>setPicks([])"): ("ล้างที่เลือก", "ล้างตัวเลือก ไม่ลบข้อมูล"),
    ("src/Station.jsx", "()=>setConfirmClear(true)"): ("ล้างทิ้ง", "เปิดแถบยืนยัน 'ล้างทิ้งถาวร? … ยืนยันล้าง / ยกเลิก' ในตัว"),
}


def _tags(src):
    """ไล่ <button …>…</button> และ <Btn …>…</Btn> → (บรรทัด, ส่วนหัวแท็ก, ข้อความในปุ่ม)"""
    for m in re.finditer(r"<(button|Btn)\b", src):
        i, depth, quote = m.end(), 0, None
        while i < len(src):            # หา > ที่ปิดหัวแท็ก (ข้าม {…} และสตริง)
            c = src[i]
            if quote:
                if c == quote and src[i - 1] != "\\":
                    quote = None
            elif c in "\"'`" and depth > 0:
                quote = c
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
            elif c == ">" and depth == 0:
                break
            i += 1
        head = src[m.start():i + 1]
        if head.endswith("/>"):
            body = ""
        else:
            end = src.find(f"</{m.group(1)}>", i)
            body = src[i + 1:end if end != -1 and end - i < 600 else i + 200]
        yield src.count("\n", 0, m.start()) + 1, head, body


def _onclick(head):
    m = re.search(r"onClick=\{", head)
    if not m:
        return ""
    i, depth = m.end(), 1
    while i < len(head) and depth:
        depth += {"{": 1, "}": -1}.get(head[i], 0)
        i += 1
    return head[m.end():i - 1]


def _fn_body(src, name, before):
    """ตัวฟังก์ชัน name ที่ประกาศก่อนตำแหน่ง before ที่ใกล้ที่สุด (function name( / const name = …)"""
    pat = re.compile(r"(?:async\s+)?function\s+%s\s*\(|const\s+%s\s*=\s*(?:async\s*)?\(" % (re.escape(name), re.escape(name)))
    hits = [m.start() for m in pat.finditer(src) if m.start() < before] or [m.start() for m in pat.finditer(src)]
    if not hits:
        return ""
    s = hits[-1]
    i = src.index("(", s) + 1
    depth = 1
    while depth and i < len(src):                 # ข้ามวงเล็บพารามิเตอร์
        depth += {"(": 1, ")": -1}.get(src[i], 0)
        i += 1
    j = i
    while src[j] in " \t=>\n":                       # ") {" หรือ ") => {" หรือ ") => expr"
        j += 1
    if src[j] != "{":                               # arrow แบบ expression → ถึงจบคำสั่ง
        e = src.find(";\n", j)
        return src[s:e + 1 if e != -1 else j + 400]
    depth, k = 0, j
    while k < len(src) and k - j < 60000:          # นับ { } หาตัวปิดของฟังก์ชัน
        depth += {"{": 1, "}": -1}.get(src[k], 0)
        k += 1
        if depth == 0:
            break
    return src[s:k]


def _confirm_ok(text):
    """มี askConfirm( และข้อความถามไม่ใช่ประโยคตายตัว"""
    for m in re.finditer(r"askConfirm\(", text):
        call = text[m.end():m.end() + 500]
        msg = re.search(r"message:\s*(.+)", call)
        if not msg:
            return True                      # askConfirm(ตัวแปร) — ข้อความสร้างไว้ก่อน
        v = msg.group(1)
        if re.match(r"""["'][^"']*["']\s*[,}]""", v):      # "ลบรายการนี้?" ตายตัว
            continue
        return True
    return False


def _check():
    bad, seen = [], 0
    for f in FILES:
        src = f.read_text(encoding="utf-8")
        rel = f.relative_to(ROOT).as_posix()
        pos = 0
        for line, head, body in _tags(src):
            label = body + " " + (re.search(r'title=\{?"([^"]*)"', head) or [None, ""])[1]
            if not LABEL_RE.search(body):
                continue
            seen += 1
            oc = _onclick(head)
            key = (rel, re.sub(r"\s+", "", oc))
            if key in ALLOW and ALLOW[key][0] in head + body:
                continue
            if "data-strike" in head and "data-restore" in src:
                continue
            at = src.find(head, pos)
            pos = max(pos, at)
            text = oc
            for name in re.findall(r"\b([a-zA-Z_]\w*)\s*\(", oc) + re.findall(r"^\s*([a-zA-Z_]\w*)\s*$", oc):
                body_fn = _fn_body(src, name, at)
                text += "\n" + body_fn
                for sub in set(re.findall(r"\b([a-zA-Z_]\w*)\s*\(", body_fn)) - {name}:
                    if len(sub) > 2 and sub not in ("askConfirm", "setBusy", "setErr", "mlsToast"):
                        text += "\n" + _fn_body(src, sub, at)[:3000]
            if not _confirm_ok(text):
                bad.append(f"{rel}:{line}  onClick={{{oc.strip()[:70]}}}  ข้อความ: {re.sub(r'<[^>]*>|\\s+', ' ', label).strip()[:40]}")
    return seen, bad


@R
def test_every_delete_button_is_safe():
    """TC-DEL-001 ปุ่มลบทุกปุ่ม: ถามยืนยันพร้อมชื่อ / ขีดฆ่า+คืน / อยู่ในรายการยกเว้นพร้อมเหตุผล"""
    seen, bad = _check()
    assert seen >= 10, f"หาปุ่มลบเจอแค่ {seen} — ตัวสแกนน่าจะพัง"
    assert not bad, "ปุ่มลบที่ไม่ถามยืนยันพร้อมชื่อรายการ (และไม่ใช่แบบขีดฆ่า + คืน):\n" + "\n".join(bad)


@R
def test_delete_props_confirm():
    """TC-DEL-002 ปุ่มที่ยกเว้นเพราะ 'ถามที่อื่น' — ฟังก์ชันปลายทางต้องถามยืนยันพร้อมชื่อจริง"""
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    for name in ("handleDelete", "confirmDeletePlan"):
        body = _fn_body(app, name, len(app))
        assert body, f"หา {name} ไม่เจอ"
        assert _confirm_ok(body), f"{name} ไม่ถามยืนยันพร้อมชื่อรายการแล้ว"


@R
def test_allow_reasons_and_still_used():
    """TC-DEL-003 รายการยกเว้นต้องมีเหตุผล และยังมีปุ่มนั้นอยู่จริง (ไม่ค้างเป็นข้อยกเว้นลอยๆ)"""
    for (rel, oc), (word, why) in ALLOW.items():
        assert len(why) > 10, f"{rel} {oc}: ต้องมีเหตุผล"
        src = (ROOT / rel).read_text(encoding="utf-8")
        assert any(re.sub(r"\s+", "", _onclick(h)) == oc and word in h + b for _, h, b in _tags(src)), \
            f"ข้อยกเว้นไม่มีปุ่มแล้ว — ลบออกจาก ALLOW: {rel} {oc}"


@R
def test_bom_strike_restore():
    """TC-DEL-004 หน้าต่าง BOM: ลบ = ขีดฆ่า (ยังไม่ลบ) · ปุ่มคืน · บันทึกเฉพาะแถวที่ไม่ขีดฆ่า · ปิดตอนแก้ค้างต้องถาม"""
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    body = _fn_body(app, "BomEditorModal", len(app))
    assert "removed: !r.removed" in body                       # กดซ้ำ = คืน
    assert "setBom(parent.id, kept.map(" in body              # ลบจริงตอนบันทึก — ส่งเฉพาะแถวที่เหลือ
    assert "const kept = rows ? rows.filter((r) => !r.removed)" in body
    assert "onClose={tryClose}" in body and "onClick={tryClose}" in body   # × / Esc / พื้นหลัง / ยกเลิก
    assert "if (dirty) {" in body and "ปิดโดยไม่บันทึก" in body
    assert "data-strike" in body and "data-restore" in body and "bom-row-del" in body

"""TC-DEL — ทุกปุ่มลบในหน้าจอต้องปลอดภัย (ถามยืนยันพร้อมชื่อรายการ หรือ ขีดฆ่า + คืน)

ที่มา: ผู้ใช้ 2026-12-14 — ปุ่มลบลูกใน BOM ลบทันทีไม่ถาม · ปุ่มลบในหน้าตั้งค่าถามแต่ไม่บอกชื่อ
"เพิ่มกฎหรือเทสที่จับได้ ถ้ามีปุ่มลบใหม่ที่ไม่ถามยืนยัน" · ยอมรับแบบ "ขีดฆ่า + คืน" ด้วย

ปุ่มลบ = <button> / <Btn> ที่ข้อความบนปุ่มมี "ลบ" / "Delete" / 🗑 หรือไอคอน trash
★ 2026-12-14 นับปุ่มที่ "ทำให้ของหาย / ถูกแทนที่" ด้วย: ล้าง · รีเซ็ต · แทนที่ · …ทับ (อัปโหลดทับ / เขียนทับ) · Reset · Replace · Overwrite · Clear
   ปุ่มคำกลุ่มนี้ที่เปลี่ยนแค่สถานะบนจอ (ล้างคำค้น / ตัวกรอง / ที่เลือก) ผ่านเอง — ตัวจัดการเรียกแค่ setXxx(...) ของ React
   (ถ้าเรียกฟังก์ชันอื่น เช่นบันทึก / ลบในฐาน → ต้องถามยืนยันพร้อมชื่อเหมือนปุ่มลบ)
ปลอดภัยเมื่อ (อย่างใดอย่างหนึ่ง):
  1. ฟังก์ชันที่ปุ่มเรียก (หรือฟังก์ชันที่มันเรียกต่อ 1 ชั้น) มี askConfirm( และข้อความถามไม่ใช่ประโยคตายตัว
     (ต้องมี ${…} / ตัวแปร — คือบอกชื่อหรือจำนวนของที่จะลบ)
  2. ปุ่มมี data-strike = แบบ "ขีดฆ่า + คืน" (ลบจริงตอนกดบันทึก) และในไฟล์มีปุ่มคู่ data-restore
  3. อยู่ใน ALLOW พร้อมเหตุผล (ปุ่มที่ไม่ได้ลบข้อมูลจริง เช่น ลบแถวในฟอร์มที่ยังไม่บันทึก / ล้างช่องค้นหา)
  4. ★ 2026-12-15 (#3) ลบทันทีแล้วมีปุ่ม "ย้อน": เรียก removeWithUndo({ text: `…${ชื่อ}…`, undo: ฟังก์ชัน }) (src/undoToast.js)
     — ใช้กับของที่ยังไม่บันทึก / ย้อนได้ และกดบ่อย (ผู้ใช้อนุมัติ) · ข้อความต้องบอกชื่อ · undo ต้องเป็นฟังก์ชันจริง
ปุ่มใหม่ที่ไม่เข้าข้อไหน → เทสตก พร้อมไฟล์:บรรทัด
"""
import re
from pathlib import Path

import pytest

R = pytest.mark.regression
ROOT = Path(__file__).resolve().parent.parent
FILES = sorted(p for p in (ROOT / "src").rglob("*.jsx"))

DEL_RE = re.compile(r"ลบ|Delete|🗑|name=\"trash\"|name='trash'")
CLEAR_RE = re.compile(r"ล้าง|รีเซ็ต|รีเซต|แทนที่|ทับ|[Rr]eset|[Rr]eplace|[Oo]verwrite|\bClear\b")
LABEL_RE = re.compile(DEL_RE.pattern + "|" + CLEAR_RE.pattern)

# ปุ่มที่ผ่านได้โดยไม่มี askConfirm ในไฟล์เดียวกัน — key = (ไฟล์, onClick ตัดช่องว่าง) → (คำที่ต้องอยู่บนปุ่ม, เหตุผล)
# เพิ่มที่นี่ได้เฉพาะปุ่มที่ "ไม่ลบข้อมูลจริง" หรือถามยืนยันที่อื่น (และมีเทสด้านล่างคุมไว้)
ALLOW = {
    ("src/App.jsx", "()=>setClearOpen(true)"): ("ล้างสแกนเฉพาะขั้นตอน", "เปิดหน้าต่างหา QR — ปุ่มล้างจริงถามยืนยันพร้อมชื่อใน runScanClear"),
    ("src/App.jsx", "()=>setEditing(r)"): ("กำลังลบ", "ปุ่ม 'แก้ไข' — คำว่าลบขึ้นเฉพาะตอนกำลังลบอยู่ (สถานะ)"),
    ("src/App.jsx", "onDelete"): ("ลบ Part นี้", "ReleaseEditModal ส่งต่อให้ handleDelete — ถามยืนยันพร้อมเลข Part (คุมใน test_delete_props_confirm)"),
    ("src/App.jsx", "doPreview"): ("ตรวจจำนวนก่อนลบ", "แค่นับจำนวนให้ดูก่อน ยังไม่ลบ"),
    ("src/App.jsx", '()=>setMode("merge")'): ("กู้เฉพาะที่หายไป", "เลือกโหมดกู้สำรอง — คำว่าลบอยู่ในคำอธิบาย"),
    ("src/App.jsx", '()=>setMode("replace")'): ("ย้อนทั้งโปรเจคกลับวันนั้น", "เปิดหน้ายืนยันที่ต้องพิมพ์รหัสโปรเจค (คุมใน test_restore_replace_needs_code)"),
    ("src/release/ReleaseLots.jsx", "()=>onDelete(rel.lots.length?rel.lots:[])"): ("ลบ",
        "หน้าใบหลักส่งต่อให้ confirmDeletePlan — ถามยืนยันพร้อมเลขใบ (คุมใน test_delete_props_confirm)"),
    ("src/release/ReleaseWizard.jsx", "onRemove"): ("เอาไฟล์นี้ออก", "เอาไฟล์ที่เพิ่งวางออกจากตัวช่วย — ยังไม่บันทึกอะไร วางใหม่ได้"),
    ("src/release/ReleaseWizard.jsx", "()=>setPicks([])"): ("ล้างที่เลือก", "ล้างตัวเลือก ไม่ลบข้อมูล"),
    ("src/Station.jsx", "()=>setConfirmClear(true)"): ("ล้างทิ้ง", "เปิดแถบยืนยัน 'ล้างทิ้งถาวร? … ยืนยันล้าง / ยกเลิก' ในตัว"),
    # ★ 2026-12-14 ปุ่มคำ ล้าง / แทนที่ / รีเซ็ต ที่ไม่ได้ทำให้ข้อมูลที่บันทึกแล้วหาย
    ("src/Station.jsx", "onClear"): ("ยืนยันล้าง", "ปุ่ม 'ยืนยันล้าง' ในแถบยืนยัน (กดหลัง 'ล้างทิ้ง' → แถบถาม 'ล้างทิ้งถาวร?' แล้ว)"),
    ("src/Station.jsx", "()=>stnHardReload(false)"): ("stn-crash-reload", "โหลดใหม่ + ล้างแคชแอป / service worker เท่านั้น — คิวงานออฟไลน์อยู่ใน localStorage ไม่โดนล้าง (ออฟไลน์ = โหลดใหม่เฉยๆ)"),
    ("src/App.jsx", "()=>mlsHardReload(false)"): ("ล้างแคช", "โหลดใหม่ + ล้างแคชแอป / service worker เท่านั้น — ข้อมูลในเครื่อง (localStorage) และในฐานไม่โดนล้าง"),
    ("src/App.jsx", "onReset"): ("คืนค่าเริ่มต้น", "คืนลำดับ / การซ่อนคอลัมน์ของตารางเป็นค่าเริ่มต้น — ไม่แตะข้อมูล"),
    ("src/App.jsx", "()=>onChange([])"): ("ล้าง", "ล้างรายการที่ติ๊กเลือกในตัวกรองแบบหลายตัวเลือก — ไม่แตะข้อมูล"),
    ("src/release/ReleaseInbox.jsx", "clear"): ("ล้างทั้งหมด", "เอาไฟล์ที่เพิ่งวางออกจากกล่องรับเอกสาร (ยังไม่ได้บันทึกอะไร) — ไฟล์ต้นฉบับยังอยู่ วางใหม่ได้"),
    ("src/release/ReleaseTotals.jsx", "pick"): ("แทนที่แบบ", "เลือกไฟล์แบบ PDF เข้าคลัง — แบบชื่อซ้ำไม่ทับของเดิม (ของเดิมเก็บในประวัติคลังแบบ ตั้งแต่ 5f099b2)"),
    ("src/release/ReleaseWizard.jsx", "()=>apply(paste)"): ("ใช้ข้อมูลนี้ (แทนที่)", "แทนที่แถว Address & Unit ในตัวช่วยปล่อยงานที่ยังไม่บันทึก — บนปุ่มเขียน (แทนที่) ชัด และมีปุ่มต่อท้ายให้เลือกข้างกัน"),
}

# ปุ่มลบที่ใช้งานอยู่และยังไม่ถาม — รู้แล้ว รอแก้ (รายงานผู้ใช้ 2026-12-14 · ยังไม่สั่งแก้)
# แก้เสร็จแล้วให้ลบออกจากที่นี่ · ปุ่มใหม่ที่ไม่ถามห้ามเพิ่มที่นี่ — ทำขีดฆ่า + คืน หรือถามพร้อมชื่อ
PENDING = {
    # ★ 2026-12-15 ว่างแล้ว (#3: 4 ปุ่มเปลี่ยนเป็น ลบทันที + "ย้อน" / ถามเมื่อมีพาร์ทจัดมือ) — ห้ามเพิ่มกลับ (test_pending_stays_empty)
}


BUTTONS = ("button", "Btn")
CLICKABLE = ("span", "div", "a", "td", "li", "b", "i")   # ★ 2026-12-14 ปุ่มลบที่ไม่ใช่ <button> (เช่น <span onClick> ✕) — นับเมื่อมี onClick


def _tags(src):
    """ไล่ <button>/<Btn> ทุกตัว และ <span>/<div>/… ที่มี onClick → (บรรทัด, ส่วนหัวแท็ก, ข้อความในปุ่ม)"""
    for m in re.finditer(r"<(%s)\b" % "|".join(BUTTONS + CLICKABLE), src):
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
        if m.group(1) in CLICKABLE and "onClick=" not in head:
            continue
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


def _undo_ok(text):
    """ลบทันที + ปุ่มย้อน: removeWithUndo({ text: `…${…}…`, undo: <ฟังก์ชัน> }) — ข้อความบอกชื่อ · undo ไม่ใช่ค่าว่าง"""
    for m in re.finditer(r"removeWithUndo\(\{", text):
        call = text[m.end():m.end() + 900]
        t = re.search(r"\btext:\s*([^\n]+)", call)
        u = re.search(r"\bundo:\s*(async\s*)?(\([^)]*\)\s*=>|[a-z_]\w*\s*=>|function\b)", call)
        if t and "${" in t.group(1) and u:
            return True
    return False


JS_WORDS = {"if", "for", "while", "switch", "return", "catch", "function", "Set", "Map", "Array", "Number", "String", "Boolean", "Date"}


def _ui_only(src, oc, at):
    """ตัวจัดการปุ่มเรียกแค่ setXxx(...) ของ React (เปลี่ยนสถานะบนจอ) — ตามเข้าไปในฟังก์ชันที่ตั้งชื่อ 1 ชั้น"""
    calls = re.findall(r"\b([A-Za-z_$][\w$]*)\s*\(", oc)
    names = calls or re.findall(r"^\s*([A-Za-z_$][\w$]*)\s*$", oc)
    if not names:
        return False
    for n in names:
        if re.match(r"set[A-Z]", n) or n in JS_WORDS:
            continue
        body = _fn_body(src, n, at)
        if not body:
            return False
        inner = set(re.findall(r"\b([A-Za-z_$][\w$]*)\s*\(", body)) - {n}
        if not inner or not all(re.match(r"set[A-Z]", x) or x in JS_WORDS for x in inner):
            return False
    return True


def _check():
    bad, seen = [], 0
    for f in FILES:
        src = f.read_text(encoding="utf-8")
        rel = f.relative_to(ROOT).as_posix()
        pos = 0
        for line, head, body in _tags(src):
            if not head.startswith(("<button", "<Btn")):
                body = body[:200]                    # <div onClick> อาจครอบเนื้อหายาว — ดูแค่ต้นๆ
            attrs = " ".join(re.findall(r'(?:title|aria-label)=\{?["`]([^"`]*)["`]', head))
            label = body + " " + attrs               # ปุ่มไอคอน (✕ / ถังขยะ) บอกว่าลบผ่าน title
            if not LABEL_RE.search(label):
                continue
            seen += 1
            oc = _onclick(head)
            key = (rel, re.sub(r"\s+", "", oc))
            ok_list = ALLOW.get(key) or PENDING.get(key)
            if ok_list and ok_list[0] in head + body:
                continue
            if "data-restore" in head:                # ปุ่ม "คืน" ของแบบขีดฆ่า (title มีคำว่า "ยังไม่ลบ")
                continue
            if "data-strike" in head and "data-restore" in src:
                continue
            at = src.find(head, pos)
            pos = max(pos, at)
            if not DEL_RE.search(label) and _ui_only(src, oc, at):   # ล้างคำค้น / ตัวกรอง / ที่เลือก — แค่สถานะบนจอ
                continue
            text = oc
            for name in re.findall(r"\b([a-zA-Z_]\w*)\s*\(", oc) + re.findall(r"^\s*([a-zA-Z_]\w*)\s*$", oc):
                body_fn = _fn_body(src, name, at)
                text += "\n" + body_fn
                for sub in set(re.findall(r"\b([a-zA-Z_]\w*)\s*\(", body_fn)) - {name}:
                    if len(sub) > 2 and sub not in ("askConfirm", "setBusy", "setErr", "mlsToast"):
                        text += "\n" + _fn_body(src, sub, at)[:3000]
            if not _confirm_ok(text) and not _undo_ok(text):
                bad.append(f"{rel}:{line}  onClick={{{oc.strip()[:70]}}}  ข้อความ: {re.sub(r'<[^>]*>|\\s+', ' ', label).strip()[:40]}")
    return seen, bad


@R
def test_every_delete_button_is_safe():
    """TC-DEL-001 ปุ่มลบทุกปุ่ม: ถามยืนยันพร้อมชื่อ / ขีดฆ่า+คืน / อยู่ในรายการยกเว้นพร้อมเหตุผล"""
    seen, bad = _check()
    assert seen >= 60, f"หาปุ่มลบ / ล้าง / แทนที่ เจอแค่ {seen} — ตัวสแกนน่าจะพัง"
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
def test_restore_replace_needs_code():
    """TC-DEL-011 ย้อนทั้งโปรเจค: ปุ่มยืนยันกดไม่ได้จนกว่าจะพิมพ์รหัสโปรเจคตรง"""
    app = (ROOT / "src" / "App.jsx").read_text(encoding="utf-8")
    heads = [h for _, h, b in _tags(app) if "ยืนยันย้อนทั้งโปรเจค" in b]
    assert len(heads) == 1
    assert "disabled={busy || confirmText.trim() !== code}" in heads[0]


@R
def test_allow_reasons_and_still_used():
    """TC-DEL-003 รายการยกเว้นต้องมีเหตุผล และยังมีปุ่มนั้นอยู่จริง (ไม่ค้างเป็นข้อยกเว้นลอยๆ)"""
    for name, table in (("ALLOW", ALLOW), ("PENDING", PENDING)):
        for (rel, oc), (word, why) in table.items():
            assert len(why) > 10, f"{rel} {oc}: ต้องมีเหตุผล"
            src = (ROOT / rel).read_text(encoding="utf-8")
            assert any(re.sub(r"\s+", "", _onclick(h)) == oc and word in h + b for _, h, b in _tags(src)), \
                f"ข้อยกเว้นไม่มีปุ่มแล้ว (แก้แล้ว?) — ลบออกจาก {name}: {rel} {oc}"


def _code_only(src):
    """ตัดคอมเมนต์ // … และ {/* … */} / /* … */ ออก (ไว้หาว่าโค้ดจริงเปิดหน้าต่างไหน)"""
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    return "\n".join(re.sub(r"(^|\s)//.*", "", ln) for ln in src.split("\n"))


@R
def test_removed_windows_stay_removed():
    """TC-DEL-005 หน้าต่างที่ไม่มีเมนูเปิด ลบโค้ดแล้ว (open-questions #1 · 2026-12-15) — ห้ามกลับมาแบบเงียบ ๆ
    add = เพิ่มพาร์ทเสริม · import = นำเข้า Release จาก Excel · subasm = เบอร์ประกอบ + แผง · cntr = แผนลงตู้ · board = จัดบั้ง
    (ปุ่มลบในหน้าต่างเหล่านั้นไม่ถามยืนยัน — ถ้าจะทำกลับ ต้องทำปุ่มลบให้ปลอดภัยก่อน แล้วแก้เทสนี้)"""
    gone = ("AddReleaseModal", "ImportReleaseModal", "AssemblyReleaseModal", "ContainerPlanModal", "BunkBoardModal", "PackExportBtns")
    keys = ("subasm", "add", "import", "cntr", "board")
    opens = re.compile(r"""(?:pick|setCreateOpen|setOpen|onPick|onCreate|openCreate|onSwitch)\(\s*["'`](%s)["'`]""" % "|".join(keys))
    for f in FILES:
        code = _code_only(f.read_text(encoding="utf-8"))
        rel = f.relative_to(ROOT).as_posix()
        for g in gone:
            assert not re.search(r"\b%s\b" % g, code), f"{rel}: {g} กลับมาแล้ว"
        for m in opens.finditer(code):
            raise AssertionError(f"{rel}: เปิดหน้าต่าง '{m.group(1)}' ที่ลบไปแล้ว")
    assert not (ROOT / "src" / "packExport.js").exists(), "src/packExport.js กลับมาแล้ว (ใช้แค่หน้าต่างแผนลงตู้ / จัดบั้ง ที่ลบไป)"
    xi = (ROOT / "src" / "excelImport.js").read_text(encoding="utf-8")
    for fn in ("parseReleaseExcel", "parseSubAssemblyExcel", "parseSubAssemblyText", "parsePanelReleaseExcel", "parsePanelReleaseText"):
        assert not re.search(r"\bfunction\s+%s\b" % fn, xi), f"excelImport.js: {fn} กลับมาแล้ว (ใช้แค่ฟอร์มนำเข้าที่ลบไป)"
    app = _code_only((ROOT / "src" / "App.jsx").read_text(encoding="utf-8"))
    menu = _fn_body(app, "releaseCreateItems", len(app))
    assert menu, "หา releaseCreateItems (เมนูสร้างงาน) ไม่เจอ"
    assert sorted(re.findall(r"""key:\s*["'`](\w+)["'`]""", menu)) == ["packing", "wizard"], "เมนูสร้างงานเปลี่ยน — ตรวจ / แก้เทสนี้"
    body = _fn_body(app, "ReleaseCreateModals", len(app))
    assert body, "หา ReleaseCreateModals ไม่เจอ"
    assert sorted(set(re.findall(r"""open\s*===\s*["'`](\w+)["'`]""", body))) == ["bunk", "packing"], "ReleaseCreateModals รับค่าเปิดหน้าต่างเปลี่ยน"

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


@R
def test_pending_stays_empty():
    """TC-DEL-004 รายการรอแก้ (PENDING) ต้องว่าง — ปุ่มลบใหม่ที่ไม่ถาม ต้องทำให้ปลอดภัย (ข้อ 1–4) ไม่ใช่พักไว้"""
    assert not PENDING, f"มีปุ่มลบรอแก้: {list(PENDING)}"


@R
def test_undo_rule_rejects_fakes():
    """TC-DEL-005 กฎข้อ 4 ไม่ปล่อยของหลอก: ข้อความตายตัว / ไม่มี undo / undo เป็นค่าว่าง = ไม่ผ่าน"""
    ok = "removeWithUndo({ text: `ลบแถว ${code} แล้ว`, scope: k, undo: () => { put(x); return true; } })"
    assert _undo_ok(ok)
    assert _undo_ok("removeWithUndo({\n  text: `ลบ ${n}`,\n  undo: async () => restore(),\n})")
    for bad in ("removeWithUndo({ text: \"ลบแถวแล้ว\", undo: () => put(x) })",          # ไม่บอกชื่อ
                "removeWithUndo({ text: `ลบ ${n}` })",                                   # ไม่มี undo
                "removeWithUndo({ text: `ลบ ${n}`, undo: null })",                      # undo ว่าง
                "removeWithUndo({ text: `ลบ ${n}`, undo: undefined })"):
        assert not _undo_ok(bad), bad

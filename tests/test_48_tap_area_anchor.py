"""TC-TAP — พื้นที่แตะที่ขยายด้วย ::before / ::after ต้องอิงปุ่มตัวเอง

เหตุ (2026-12-14, look วัดพื้นที่แตะทับ): `.stn-lang::after` เป็น position:absolute แต่ปุ่ม .stn-lang ไม่มี position
→ พื้นที่แตะของปุ่ม "โหมดมืด" ไปอิงแถบ .stn-tools ทั้งแถบ กด "ไทย" แล้วไปสลับธีมแทน

กติกา: ทุก rule ที่เป็นพื้นที่แตะ (content + position:absolute บน ::before/::after) ตัวปุ่มต้องมี position
(relative/absolute/fixed/sticky) ในบริบทที่ครอบอย่างน้อยเท่ากับ selector ของพื้นที่แตะ
เช่น `.stn-lang::after` ต้องมี `.stn-lang { position: relative }` ตรงๆ — มีแค่ `.stn-asm-tools .stn-lang` ไม่พอ
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CSS_FILES = ["src/station.css", "src/styles.css"]


def rules(css):
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    out = []
    # แตก @media ออกแบบหยาบ: เอาเฉพาะ rule ชั้นในสุด (selector { decl })
    for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
        sels = [s.strip() for s in m.group(1).split(",") if s.strip() and not s.strip().startswith("@")]
        out.append((sels, m.group(2)))
    return out


def decl(body, prop):
    m = re.findall(rf"(?:^|;)\s*{prop}\s*:\s*([^;]+)", body)
    return m[-1].strip() if m else None


def tap_selectors(rs):
    for sels, body in rs:
        if decl(body, "content") is None or decl(body, "position") != "absolute":
            continue
        for s in sels:
            if re.search(r"::?(after|before)\s*$", s):
                yield re.sub(r"::?(after|before)\s*$", "", s).strip()


def positioned(rs):
    got = set()
    for sels, body in rs:
        p = decl(body, "position")
        if p and re.match(r"(relative|absolute|fixed|sticky)", p):
            got.update(re.sub(r"\s+", " ", s) for s in sels)
    return got


def anchored(btn, pos):
    """ปุ่ม `btn` มี position ในบริบทเดียวกันหรือกว้างกว่า (ส่วนท้ายของ selector ตรงกัน)"""
    parts = btn.split(" ")
    for i in range(len(parts)):
        tail = " ".join(parts[i:])
        if tail in pos:
            return True
        # selector ตัวสุดท้ายที่ไม่มี :hover / :active ฯลฯ
        if re.sub(r":(hover|active|focus(-visible)?)", "", tail) in pos:
            return True
    return False


def test_tap_area_pseudo_is_anchored_to_its_button():
    """TC-TAP-001 พื้นที่แตะ ::after / ::before ทุกตัวอิงปุ่มตัวเอง (ไม่ลอยไปอิงกล่องแม่จนทับปุ่มข้างๆ)"""
    bad = []
    for f in CSS_FILES:
        rs = rules((ROOT / f).read_text(encoding="utf-8"))
        pos = positioned(rs)
        for btn in sorted(set(tap_selectors(rs))):
            btn = re.sub(r"\s+", " ", btn)
            if btn and not anchored(btn, pos):   # ตรวจทุกตัว (ลวดลายตกแต่งก็ควรอิงกล่องตัวเองเหมือนกัน)
                bad.append(f"{f}: {btn}")
    assert not bad, "พื้นที่แตะไม่ได้อิงปุ่มตัวเอง (ใส่ position: relative ให้ตัวปุ่ม):\n" + "\n".join(bad)


def test_rule_finds_the_pseudo_elements():
    """TC-TAP-003 ตัวตรวจยังเจอ rule พื้นที่แตะจริง (กันตัวแยก CSS พังเงียบแล้วผ่านลอยๆ)"""
    n = sum(len(set(tap_selectors(rules((ROOT / f).read_text(encoding="utf-8"))))) for f in CSS_FILES)
    assert n >= 20, n


def test_stn_lang_base_is_positioned():
    """TC-TAP-002 ปุ่มภาษา / ธีม หน้าเครื่อง: .stn-lang มี position ตรงๆ (เคสที่เจอจริง)"""
    rs = rules((ROOT / "src/station.css").read_text(encoding="utf-8"))
    assert ".stn-lang" in positioned(rs)

"""TC-GL — ชุด migration ขึ้นจริง (2026-12-04)

ที่มา: รายการ migration ใน CLAUDE.md ขาด 3 ไฟล์ (release-plans, release-pdfs, glazing-optype)
ซึ่งยังไม่เคยรันบนเว็บจริง ถ้าลืมรัน หน้า Release ใหม่จะใช้ไม่ได้ทั้งหน้า
เทสต์นี้กันไม่ให้ลืมซ้ำ: migration-*.sql ทุกไฟล์ต้องอยู่ในรายการ หรืออยู่ในกลุ่ม "รันบนเว็บจริงไปแล้ว"
และ go-live-all.sql ต้องสร้างจากไฟล์ล่าสุด
"""
import hashlib
import re
from pathlib import Path

import pytest

P, N = pytest.mark.positive, pytest.mark.negative
ROOT = Path(__file__).resolve().parent.parent
ALREADY_LIVE = {"migration-add-constraints.sql"}  # อยู่บน main แล้ว — รันซ้ำจะสร้าง policy allow_all คืน


def _listed():
    src = (ROOT / "scripts" / "go-live-bundle.mjs").read_text(encoding="utf8")
    block = src[src.index("GO_LIVE_FILES = ["):src.index("];")]
    return re.findall(r'"(migration-[^"]+\.sql)"', block)


@P
def test_gl_001_every_migration_listed():
    files = {p.name for p in ROOT.glob("migration-*.sql")}
    listed = _listed()
    missing = sorted(files - set(listed) - ALREADY_LIVE)
    assert not missing, f"migration ที่ยังไม่อยู่ในรายการขึ้นจริง: {missing}"
    assert not (set(listed) - files), "รายการมีชื่อไฟล์ที่ไม่มีจริง"
    assert len(listed) == len(set(listed)), "ชื่อไฟล์ซ้ำในรายการ"


@N
def test_gl_002_already_live_not_rerun():
    assert not (set(_listed()) & ALREADY_LIVE)


@P
def test_gl_003_order_dependencies():
    """ไฟล์ที่เขียนว่า 'ต้องรัน X ก่อน' — X ต้องอยู่ก่อนในรายการ"""
    order = {f: i for i, f in enumerate(_listed())}
    for f, i in order.items():
        text = (ROOT / f).read_text(encoding="utf8")
        for line in text.splitlines():
            if "ต้องรัน" in line and "ก่อน" in line:
                for dep in re.findall(r"(migration-[\w.-]+\.sql)", line):
                    assert dep in order and order[dep] < i, f"{f} ต้องรันหลัง {dep}"


@P
def test_gl_004_bundle_up_to_date():
    bundle = (ROOT / "go-live-all.sql").read_text(encoding="utf8")
    heads = re.findall(r"^-- ═══ \d+/\d+  (\S+)  \(md5 ([0-9a-f]{8})\) ═══$", bundle, re.M)
    assert [h[0] for h in heads] == _listed(), "ลำดับใน go-live-all.sql ไม่ตรง — รัน node scripts/go-live-bundle.mjs"
    for f, h in heads:
        sql = (ROOT / f).read_bytes().decode("utf8").lstrip("﻿")  # ไม่แปลง CRLF (ให้ตรงกับ node)
        assert hashlib.md5(sql.encode("utf8")).hexdigest()[:8] == h, f"{f} เปลี่ยนแล้ว — รัน node scripts/go-live-bundle.mjs"
    assert bundle.lstrip().splitlines()[3].strip() == "begin;" and bundle.rstrip().endswith("commit;")

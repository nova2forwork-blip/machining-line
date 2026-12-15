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
        assert _md5_ok(f, h), f"{f} เปลี่ยนแล้ว — รัน node scripts/go-live-bundle.mjs"
    assert bundle.lstrip().splitlines()[3].strip() == "begin;" and bundle.rstrip().endswith("commit;")


BATCH1_COUNT = 25  # ขึ้นจริง 2 ชุด (2026-12-14): ชุด 1 = 25 ไฟล์แรก ณ commit fc4ca9a
BATCH2_COUNT = 36  # ชุด 2 = ไฟล์ที่ 26–36 · ล็อกแล้ว 2026-12-14 (tag go-live-2) · ไฟล์ใหม่ไปชุด 3 (go-live-3.sql)


def _heads(name):
    text = (ROOT / name).read_text(encoding="utf8")
    return text, re.findall(r"^-- ═══ \d+/\d+  (\S+)  \(md5 ([0-9a-f]{8})\) ═══$", text, re.M)


def _md5_now(f):
    sql = (ROOT / f).read_bytes().decode("utf8").lstrip("﻿")
    return hashlib.md5(sql.encode("utf8")).hexdigest()[:8]


def _md5_ok(f, h):
    """เนื้อไฟล์ตรงกับ md5 ในหัวไฟล์รวมไหม — ไม่สนตัวขึ้นบรรทัด (git บน Windows คืนไฟล์เป็น CRLF / LF ต่างกันได้ แต่ SQL เดียวกัน)"""
    raw = (ROOT / f).read_bytes().decode("utf8").lstrip("\ufeff")
    lf = raw.replace("\r\n", "\n")
    return h in {hashlib.md5(x.encode("utf8")).hexdigest()[:8] for x in (raw, lf, lf.replace("\n", "\r\n"))}


@P
def test_gl_005_batch2_locked():
    """ชุด 2 ล็อกแล้ว: go-live-2.sql = ไฟล์ที่ 26–36 พอดี และไฟล์เหล่านั้นห้ามแก้ (แก้ = ของที่ซ้อมแล้วไม่ตรงกับของที่จะขึ้น)"""
    text, heads = _heads("go-live-2.sql")
    assert [h[0] for h in heads] == _listed()[BATCH1_COUNT:BATCH2_COUNT], "go-live-2.sql ไม่ตรงรายการ — รัน node scripts/go-live-bundle.mjs"
    changed = [f for f, h in heads if not _md5_ok(f, h)]
    assert not changed, f"ไฟล์ของชุด 2 (ล็อกแล้ว) ถูกแก้ — ให้เขียน migration ใหม่ (เข้าชุด 3) แทน: {changed}"
    lines = text.lstrip().splitlines()
    assert "begin;" in lines[:5] and text.rstrip().endswith("commit;")


@P
def test_gl_007_batch3_up_to_date():
    """migration ใหม่หลังล็อกชุด 2 → อยู่ใน go-live-3.sql (ไฟล์ที่ 37 ถึงท้ายรายการ) · ยังไม่มีไฟล์ใหม่ = ต้องไม่มี go-live-3.sql"""
    rest = _listed()[BATCH2_COUNT:]
    if not rest:
        assert not (ROOT / "go-live-3.sql").exists(), "ยังไม่มี migration ของชุด 3 แต่มี go-live-3.sql ค้าง"
        return
    text, heads = _heads("go-live-3.sql")
    assert [h[0] for h in heads] == rest, "go-live-3.sql ไม่ตรงรายการ — รัน node scripts/go-live-bundle.mjs"
    for f, h in heads:
        assert _md5_ok(f, h), f"{f} เปลี่ยนแล้ว — รัน node scripts/go-live-bundle.mjs"
    assert text.rstrip().endswith("commit;")


@N
def test_gl_006_batch1_files_frozen():
    """ไฟล์ของชุด 1 ห้ามแก้หลังจุดตัด — ถ้าแก้ go-live-1.sql (แช่แข็ง) จะไม่ได้ของใหม่ และชุด 2 ก็ไม่มี"""
    _, heads = _heads("go-live-1.sql")
    assert [h[0] for h in heads] == _listed()[:BATCH1_COUNT], "25 ไฟล์แรกของรายการต้องตรงกับ go-live-1.sql"
    changed = [f for f, h in heads if not _md5_ok(f, h)]
    assert not changed, f"ไฟล์ของชุด 1 ถูกแก้หลังจุดตัด (ให้เขียน migration ใหม่แทน): {changed}"


def test_gl_008_locked_bundles_byte_identical_to_tag():
    """go-live-1.sql / go-live-2.sql ต้องเหมือน tag go-live-2 ทุกบรรทัด (ไม่สน CR) — รวมบรรทัดหัว "NN/รวม"
       (2026-12-14 เพิ่มไฟล์ชุด 3 แล้วหัวของ go-live-2.sql เปลี่ยนจาก /36 เป็น /37 — test_gl_005 ดูแค่ชื่อไฟล์ จับไม่ได้)"""
    import shutil
    import subprocess
    git = shutil.which("git")
    if not git or subprocess.run([git, "rev-parse", "-q", "--verify", "refs/tags/go-live-2"], cwd=ROOT, capture_output=True).returncode:
        pytest.skip("ไม่มี git / tag go-live-2")
    for f in ("go-live-1.sql", "go-live-2.sql"):
        old = subprocess.run([git, "show", f"go-live-2:{f}"], cwd=ROOT, capture_output=True).stdout.decode("utf-8").replace("\r", "")
        now = (ROOT / f).read_text(encoding="utf-8").replace("\r", "")
        assert old == now, f"{f} ไม่ตรงกับ tag go-live-2 — ชุดที่ล็อกแล้วห้ามเปลี่ยน (รัน node scripts/go-live-bundle.mjs แล้วดู git diff)"


@pytest.mark.parametrize("tag,files", [
    ("go-live-sec-1", ("go-live-sec.sql", "go-live-sec-check.sql", "go-live-sec-rollback.sql")),   # แพตช์ความปลอดภัย (แช่แข็ง)
    ("go-live-2", ("go-live-1-check.sql", "go-live-2-check.sql")),                                 # ไฟล์ตรวจของชุดที่ล็อก
])
def test_gl_009_frozen_patch_and_check_files(tag, files):
    """ไฟล์แพตช์ / ไฟล์ตรวจของชุดที่แช่แข็งแล้ว ต้องเหมือน tag ทุกบรรทัด (ไม่สน CR) — กันสคริปต์ / งานชุดใหม่เผลอแตะ
       (go-live-anon-check.sql ไม่อยู่ในนี้: ฝั่ง local-test เพิ่มข้อตรวจ Storage ข้อ 10 โดยตั้งใจ — correction-log ข้อ 6)"""
    import shutil
    import subprocess
    git = shutil.which("git")
    if not git or subprocess.run([git, "rev-parse", "-q", "--verify", f"refs/tags/{tag}"], cwd=ROOT, capture_output=True).returncode:
        pytest.skip(f"ไม่มี git / tag {tag}")
    for f in files:
        old = subprocess.run([git, "show", f"{tag}:{f}"], cwd=ROOT, capture_output=True).stdout.decode("utf-8").replace("\r", "")
        assert old, f"{f} ไม่มีใน tag {tag}"
        now = (ROOT / f).read_text(encoding="utf-8").replace("\r", "")
        assert old == now, f"{f} ไม่ตรงกับ tag {tag} — ไฟล์ที่แช่แข็งแล้วห้ามเปลี่ยน (ต้องแก้ = ทำไฟล์ใหม่ในชุดถัดไป)"

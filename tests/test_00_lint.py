r"""TC-LINT — eslint (eslint.config.mjs) ต้องไม่มี error

ที่มา: ผู้ใช้ 2026-12-07 "ควร เพิ่ม eslint ไหม" → "ทำเลย"
- ตอนลบโค้ดที่ไม่ได้ใช้ เกือบพลาด: ยังมีปุ่มเรียก setSort ที่ถูกลบไปแล้ว — vite build ไม่ฟ้อง แต่พังตอนผู้ใช้กด
- กฎที่เป็น error: no-undef · react/jsx-no-undef (เรียกชื่อ / คอมโพเนนต์ที่ไม่มีอยู่) · react-hooks/rules-of-hooks
- ตัวแปรไม่ได้ใช้ = warning (ไม่ทำให้เทสล้ม แต่แสดงจำนวนไว้)
"""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
ESLINT = ROOT / "node_modules" / "eslint" / "bin" / "eslint.js"


@pytest.mark.regression
def test_eslint_no_errors():
    """TC-LINT-001 ทั้ง src / scripts ไม่มี error จาก eslint"""
    node = shutil.which("node")
    if not node or not ESLINT.exists():
        pytest.skip("ยังไม่ได้ติดตั้ง eslint (npm install) — ข้าม")
    r = subprocess.run([node, str(ESLINT), ".", "-f", "json"], capture_output=True, text=True, encoding="utf-8", timeout=300, cwd=str(ROOT))
    assert r.stdout.strip(), f"eslint ไม่มีผลลัพธ์: {r.stderr[:500]}"
    files = json.loads(r.stdout)
    errs = [f"{Path(f['filePath']).relative_to(ROOT)}:{m.get('line')}: {m.get('ruleId')} — {m['message']}"
            for f in files for m in f["messages"] if m.get("severity") == 2]
    assert not errs, "eslint error:\n" + "\n".join(errs[:30])

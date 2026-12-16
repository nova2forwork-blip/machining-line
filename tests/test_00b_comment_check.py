r"""TC-CMT — scripts/comment-check.mjs: คอมเมนต์ใหม่ใน src/ ห้ามแย่ลง (ของเดิมไม่ตก)

ที่มา: ผลสำรวจคอมเมนต์ src/ (4,996 ก้อน · 37% เป็นประวัติ ★/วันที่) → ผู้ใช้อนุมัติกติกา ratchet
- เทสสร้าง git repo ชั่วคราว (ไม่แตะ repo จริง) แล้วรันสคริปต์ด้วย --root=<repo ชั่วคราว> --json
- ครอบ: ฐานเทียบ (upstream → merge-base · ไม่มี upstream / detached → HEAD) · ย่อหน้าใหม่ / ย้ายไฟล์ไม่ตก
  · 5 กติกา (stamp / dead-code / disable / too-long / needs-test) ทั้งเคสที่ต้องตกและต้องผ่าน
"""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "comment-check.mjs"
NODE = shutil.which("node")
GIT = shutil.which("git")

BASE_SRC = """\
// ★ 2026-12-01 ผู้ใช้: "ของเดิม" — ประวัติเก่าต้องไม่ทำให้ตก
export function keep(a) {
  // บรรทัดเดิม 1
  // บรรทัดเดิม 2
  // บรรทัดเดิม 3
  // บรรทัดเดิม 4
  // บรรทัดเดิม 5
  // บรรทัดเดิม 6
  return a; // ★ รอบ 12 (D): ของเดิมท้ายบรรทัด
}
"""


def _git(repo, *args, check=True):
    r = subprocess.run([GIT, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", *args],
                       cwd=str(repo), capture_output=True, text=True, encoding="utf-8")
    if check and r.returncode != 0:
        raise AssertionError(f"git {' '.join(args)}: {r.stderr}")
    return r.stdout


@pytest.fixture
def repo(tmp_path):
    if not NODE or not GIT or not (ROOT / "node_modules" / "espree").exists():
        pytest.fail("ต้องมี node + git + npm install (espree) — ไม่ข้าม เพราะด่าน lint ต้องใช้ตัวนี้")
    r = tmp_path / "r"
    (r / "src").mkdir(parents=True)
    (r / "tests").mkdir()
    (r / "tests" / "test_sync_demo.py").write_text("# demo\n", encoding="utf-8")
    (r / "src" / "a.js").write_text(BASE_SRC, encoding="utf-8")
    _git(r, "init", "-q", "-b", "main")
    _git(r, "add", "-A")
    _git(r, "commit", "-q", "-m", "base")
    return r


def check(repo, *extra):
    r = subprocess.run([NODE, str(SCRIPT), f"--root={repo}", "--json", *extra], capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert r.stdout.strip(), f"สคริปต์ไม่มีผล: {r.stderr[:500]}"
    res = json.loads(r.stdout)
    assert r.returncode == (0 if res["ok"] else 1), (r.returncode, res)
    return res


def rules(res):
    return sorted(i["rule"] for i in res["issues"])


def append(repo, name, text):
    p = repo / "src" / name
    old = p.read_text(encoding="utf-8") if p.exists() else ""
    p.write_text(old + text, encoding="utf-8")


# ── ของเดิม / ย้าย / ย่อหน้า ──
@pytest.mark.regression
def test_cmt_001_old_comments_pass(repo):
    """TC-CMT-001 ไม่แก้อะไร → ผ่าน (ประวัติ ★ เดิม + ก้อน 6 บรรทัดเดิมไม่ตก)"""
    res = check(repo)
    assert res["ok"] and res["issues"] == [] and "HEAD" in res["baseWhy"]


@pytest.mark.regression
def test_cmt_002_reindent_and_move_pass(repo):
    """TC-CMT-002 ย่อหน้าใหม่ + ย้ายคอมเมนต์เดิมไปไฟล์ใหม่ (ยังไม่ track) → ผ่าน"""
    src = repo / "src" / "a.js"
    txt = src.read_text(encoding="utf-8").replace("  // บรรทัดเดิม", "      //   บรรทัดเดิม")
    txt = txt.replace('// ★ 2026-12-01 ผู้ใช้: "ของเดิม"', '//   ★  2026-12-01\t ผู้ใช้:  "ของเดิม"')
    src.write_text(txt, encoding="utf-8")
    append(repo, "moved.js", "export const x = 1;   //  ★ รอบ 12 (D): ของเดิมท้ายบรรทัด\n// ★ 2026-12-01 ผู้ใช้: \"ของเดิม\" — ประวัติเก่าต้องไม่ทำให้ตก\n")
    res = check(repo)
    assert res["ok"], res["issues"]


@pytest.mark.regression
def test_cmt_003_edit_one_line_of_old_block(repo):
    """TC-CMT-003 แก้ 1 บรรทัดในก้อนเดิม 6 บรรทัด → ไม่ตก too-long (นับเฉพาะบรรทัดใหม่)"""
    src = repo / "src" / "a.js"
    src.write_text(src.read_text(encoding="utf-8").replace("// บรรทัดเดิม 3", "// บรรทัดใหม่ที่แก้"), encoding="utf-8")
    assert check(repo)["ok"]


# ── stamp ──
@pytest.mark.negative
@pytest.mark.parametrize("text", [
    "// ★ เพิ่มปุ่มใหม่\n",
    "// แก้ 2026-12-16 เพราะเน็ตหลุด\n",
    "/* ตรวจรอบ 3: กันกดซ้ำ */\n",
    "// รอบ 13 (B2): เวลาเพี้ยน\n",
    "// ผู้ใช้: \"ทำไมไม่บอก\" → เตือนก่อน\n",
    "const y = 2;   // จาก sim-test R2\n",
])
def test_cmt_010_new_stamp_fails(repo, text):
    """TC-CMT-010 ประวัติในคอมเมนต์ใหม่ (★ / วันที่ / รอบ / คำพูดผู้ใช้ / sim-test) → ตก"""
    append(repo, "a.js", text)
    assert rules(check(repo)) == ["stamp"]


@pytest.mark.negative
def test_cmt_011_css_stamp_fails(repo):
    """TC-CMT-011 ไฟล์ CSS ก็ตรวจ"""
    append(repo, "s.css", ".a { color: red; }\n/* ★ 2026-12-16 ขยายปุ่ม */\n")
    assert rules(check(repo)) == ["stamp"]


@pytest.mark.positive
def test_cmt_012_outside_src_ignored(repo):
    """TC-CMT-012 นอก src/ (scripts / tests) ไม่ตรวจ"""
    (repo / "scripts").mkdir()
    (repo / "scripts" / "x.mjs").write_text("// ★ 2026-12-16 ทดสอบ\n", encoding="utf-8")
    assert check(repo)["ok"]


# ── dead-code ──
@pytest.mark.negative
@pytest.mark.parametrize("text", [
    "// const x = foo(1);\n",
    "// setOpen(false);\n",
    "// return null;\n",
    "// if (ok) {\n",
    "// await api.save(plan);\n",
    "export const C = () => null; // console.log(plan.rows);\n",
])
def test_cmt_020_dead_code_fails(repo, text):
    """TC-CMT-020 โค้ดที่ปิดไว้ชัดเจน → ตก"""
    append(repo, "a.js", text)
    assert rules(check(repo)) == ["dead-code"]


@pytest.mark.negative
def test_cmt_021_dead_jsx_fails(repo):
    """TC-CMT-021 แท็ก JSX ที่ปิดไว้ → ตก"""
    append(repo, "v.jsx", "export const V = () => (\n  <div>\n    {/* <Button onClick={go} /> */}\n  </div>\n);\n")
    assert rules(check(repo)) == ["dead-code"]


@pytest.mark.positive
@pytest.mark.parametrize("text", [
    "// null = กำลังโหลด\n",
    "// x > 0\n",
    "// a = b เมื่อยังไม่บันทึก\n",
    "// returns null when the list is empty\n",
    "// see foo() below\n",
    "// keep order; see below\n",
    "// done;\n",
    "// MAX = 31\n",
    "// \"Sample - (A10035-US)\" → { name, code }\n",
    "// plan.rows[0].qty ว่าง = ยังไม่กรอก\n",
    "/**\n * @param {string} a\n * @example\n * const x = keep(1);\n */\n",
    "/**\n * รวมยอดทุกแถว\n *   total = sum(rows);\n */\n",
    "// ตัวอย่าง:\n//   const ok = await askConfirm({ message: \"...\" });\n//   if (!ok) return;\n",
    "// ใช้: setOpen(true);\n",
])
def test_cmt_022_explanations_pass(repo, text):
    """TC-CMT-022 คำอธิบายที่มีชื่อตัวแปร / นิพจน์สั้นๆ / JSDoc / ตัวอย่างวิธีใช้ → ผ่าน (ไม่นับเป็นโค้ดที่ปิดไว้)"""
    append(repo, "a.js", text)
    res = check(repo)
    assert res["ok"], res["issues"]


# ── eslint-disable ──
@pytest.mark.negative
def test_cmt_030_disable_without_reason_fails(repo):
    """TC-CMT-030 eslint-disable ไม่มีเหตุผล → ตก"""
    append(repo, "a.js", "export const z = 1; // eslint-disable-line no-undef\n")
    assert rules(check(repo)) == ["disable"]


@pytest.mark.positive
def test_cmt_031_disable_with_reason_passes(repo):
    """TC-CMT-031 eslint-disable มี -- เหตุผล → ผ่าน"""
    append(repo, "a.js", "// eslint-disable-next-line no-undef -- ตัวแปรที่ vite ใส่ให้ตอน build\nexport const z = __X__;\n")
    assert check(repo)["ok"]


# ── too-long ──
@pytest.mark.boundary
@pytest.mark.parametrize("n,ok", [(4, True), (5, False)])
def test_cmt_040_block_limit(repo, n, ok):
    """TC-CMT-040 ก้อนใหม่ในโค้ด: 4 บรรทัดผ่าน · 5 บรรทัดตก"""
    append(repo, "a.js", "".join(f"// เหตุผลข้อ {i}\n" for i in range(n)) + "export const q = 1;\n")
    res = check(repo)
    assert res["ok"] is ok and (ok or rules(res) == ["too-long"])


@pytest.mark.boundary
@pytest.mark.parametrize("n,ok", [(10, True), (11, False)])
def test_cmt_041_header_limit(repo, n, ok):
    """TC-CMT-041 หัวไฟล์ใหม่: 10 บรรทัดผ่าน · 11 บรรทัดตก"""
    append(repo, "new.js", "".join(f"// หัวไฟล์ข้อ {i}\n" for i in range(n)) + "export const h = 1;\n")
    res = check(repo)
    assert res["ok"] is ok and (ok or rules(res) == ["too-long"])


# ── needs-test ──
@pytest.mark.negative
@pytest.mark.parametrize("text", [
    "// ต้องตรงกับ opDept ใน Station.jsx\n",
    "// ห้ามแก้ลำดับนี้\n",
    "// ต้องตรงกับ opDept · เทส: test_99_missing\n",
])
def test_cmt_050_sync_warning_needs_test(repo, text):
    """TC-CMT-050 "ต้องตรงกับ / ห้ามแก้" ไม่อ้างเทส หรืออ้างเทสที่ไม่มีไฟล์ → ตก"""
    append(repo, "a.js", text)
    assert rules(check(repo)) == ["needs-test"]


@pytest.mark.positive
@pytest.mark.parametrize("ref", ["เทส: test_sync_demo", "เทส: tests/test_sync_demo.py"])
def test_cmt_051_sync_warning_with_test_passes(repo, ref):
    """TC-CMT-051 อ้างเทสที่มีไฟล์จริง → ผ่าน"""
    append(repo, "a.js", f"// ต้องตรงกับ opDept ใน Station.jsx · {ref}\n")
    assert check(repo)["ok"]


# ── ฐานเทียบ ──
@pytest.mark.regression
def test_cmt_060_no_upstream_checks_worktree_only(repo):
    """TC-CMT-060 ไม่มี upstream → เทียบกับ HEAD: ที่ commit แล้วไม่ตรวจ · ที่ยังไม่ commit ตรวจ"""
    append(repo, "a.js", "// ★ commit ไปแล้ว\n")
    _git(repo, "commit", "-qam", "c1")
    res = check(repo)
    assert res["ok"] and "upstream" in res["baseWhy"]
    append(repo, "a.js", "// ★ ยังไม่ commit\n")
    assert rules(check(repo)) == ["stamp"]


@pytest.mark.regression
def test_cmt_061_upstream_uses_merge_base(tmp_path, repo):
    """TC-CMT-061 มี upstream → merge-base: commit ที่ยังไม่ push ก็ตรวจ · push แล้วไม่ตรวจซ้ำ"""
    remote = tmp_path / "remote.git"
    _git(tmp_path, "init", "-q", "--bare", str(remote))
    _git(repo, "remote", "add", "origin", str(remote))
    _git(repo, "push", "-q", "-u", "origin", "main")
    append(repo, "a.js", "// ★ commit แต่ยังไม่ push\n")
    _git(repo, "commit", "-qam", "c1")
    res = check(repo)
    assert rules(res) == ["stamp"] and "merge-base" in res["baseWhy"]
    _git(repo, "push", "-q")
    assert check(repo)["ok"]


@pytest.mark.regression
def test_cmt_062_detached_head(repo):
    """TC-CMT-062 detached HEAD (เช็กเอาต์ tag แบบ rehearse) → เทียบกับ HEAD ไม่พัง"""
    append(repo, "a.js", "// ★ หลัง tag\n")
    _git(repo, "commit", "-qam", "c1")
    _git(repo, "tag", "t1")
    _git(repo, "checkout", "-q", "t1")
    res = check(repo)
    assert res["ok"] and "detached" in res["baseWhy"]


@pytest.mark.regression
def test_cmt_063_forced_base(repo):
    """TC-CMT-063 --base=<rev> ใช้ฐานที่ระบุ"""
    first = _git(repo, "rev-parse", "HEAD").strip()
    append(repo, "a.js", "// ★ หลังฐาน\n")
    _git(repo, "commit", "-qam", "c1")
    assert check(repo)["ok"]
    assert rules(check(repo, f"--base={first}")) == ["stamp"]


@pytest.mark.negative
def test_cmt_064_not_a_repo(tmp_path):
    """TC-CMT-064 ไม่ใช่ git repo → exit 2 พร้อมเหตุผล (ไม่ผ่านเงียบๆ)"""
    d = tmp_path / "plain"
    d.mkdir()
    r = subprocess.run([NODE, str(SCRIPT), f"--root={d}", "--json"], capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 2 and json.loads(r.stdout)["fatal"]

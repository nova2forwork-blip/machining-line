"""TC-LOCAL — ชุดขึ้นระบบบนเครื่อง local (GO-LIVE-LOCAL.md) ไม่หลุดจากกัน

- go-live-local-storage.sql: policy ของ Storage ที่ Cloud มีแต่ dump ไม่รวม (ชนิด restrictive / permissive ต้องตรง)
- Caddy ส่งต่อ API ครบทุกเส้นทางที่ vite.config.js (devProxy) ส่ง — ขาดเส้นไหน หน้านั้นพังบนเครื่องจริง
- สคริปต์ย้ายไฟล์ / ตรวจรับ อ่าน key จาก env เท่านั้น (repo public)
- rehearse ใช้ go-live-local-storage.sql (เส้นทางเดียวกับเครื่องจริง)
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
read = lambda p: (ROOT / p).read_text(encoding="utf-8")


def test_local_storage_policies():
    """TC-LOCAL-001 transaction เดียว · guard · packing-photos: permissive ให้ anon + restrictive กันลบ / ทับ / อัปไม่มีตั๋ว"""
    s = read("go-live-local-storage.sql").lower()
    assert re.search(r"^begin;", s, re.M) and re.search(r"^commit;", s, re.M)
    assert "_upload_ticket_ok(text,text)" in s and "raise exception" in s
    pol = dict(re.findall(r'create policy ("[^"]+"|\w+) on storage\.objects as (\w+)', s))
    assert pol == {
        "packing_photos_anon_all": "permissive",
        '"mls packing no delete"': "restrictive",
        '"mls packing no update"': "restrictive",
        '"mls packing ticket insert"': "restrictive",
    }, pol
    for name in pol:   # รันซ้ำได้
        assert f"drop policy if exists {name} on storage.objects" in s, name
    assert "_upload_ticket_ok(bucket_id, name)" in s


def test_caddy_routes_match_vite_proxy():
    """TC-LOCAL-002 ทุกเส้นทาง API ใน vite.config.js ต้องส่งต่อใน Caddyfile"""
    vite = read("vite.config.js")
    paths = set(re.findall(r'"(/[a-z]+/v1)"', vite))
    assert {"/rest/v1", "/storage/v1", "/realtime/v1"} <= paths, paths
    caddy = read("deploy/local/Caddyfile")
    api = re.search(r"@api path ([^\n]+)", caddy).group(1)
    missing = [p for p in paths if f"{p}/*" not in api.split()]
    assert not missing, f"Caddy ไม่ได้ส่งต่อ {missing}"
    assert "reverse_proxy kong:8000" in caddy and "try_files {path} /index.html" in caddy
    assert re.search(r"^\s*encode .*gzip", caddy, re.M), "ต้องบีบอัด (แทน gzipApi ของ Vite)"


def test_scripts_take_keys_from_env_only():
    """TC-LOCAL-003 ไม่มี key / URL ฝังในสคริปต์และแม่แบบ"""
    for p in ["scripts/storage-copy.mjs", "scripts/acceptance.mjs", "deploy/local/Caddyfile",
              "deploy/local/docker-compose.caddy.yml", "go-live-local-storage.sql", "GO-LIVE-LOCAL.md"]:
        s = read(p)
        assert not re.search(r"eyJ[A-Za-z0-9_-]{20,}", s), f"{p}: มี JWT"
        assert not re.search(r"sb_(secret|publishable)_[A-Za-z0-9]{10,}", s), f"{p}: มี key"
        assert not re.search(r"https://[a-z0-9]{20}\.supabase\.co", s), f"{p}: มี URL โปรเจกต์จริง"
    assert "process.env[prefix" in read("scripts/storage-copy.mjs")
    assert "process.env.SERVICE_KEY" in read("scripts/acceptance.mjs")


def test_rehearse_and_doc_use_local_storage_sql():
    """TC-LOCAL-004 rehearse กู้แล้วใส่ go-live-local-storage.sql · GO-LIVE-LOCAL.md เรียงลำดับ SQL ถูก"""
    assert 'runBundle("go-live-local-storage.sql")' in read("scripts/rehearse.mjs")
    doc = read("GO-LIVE-LOCAL.md")
    steps = doc[doc.index("**รัน SQL ตามลำดับ**"):]
    order = [steps.index(f) for f in ["`go-live-local-storage.sql`", "`go-live-1.sql`", "`go-live-2.sql`", "`go-live-sec.sql`"]]
    assert order == sorted(order), "ลำดับรัน SQL ใน GO-LIVE-LOCAL.md ผิด"
    for must in ["storage-copy.mjs export", "storage-copy.mjs compare", "acceptance.mjs", "Local DNS Override", "ปิดระบบ Cloud เก่า"]:
        assert must in doc, must


BK = ["deploy/local/backup.sh", "deploy/local/restore-check.sh", "deploy/local/restore.sh", "deploy/local/notify.sh", "deploy/local/images.sh", "deploy/local/b2-check.sh"]
RESTORES = ["deploy/local/restore-check.sh", "deploy/local/restore.sh"]


def test_backup_scripts_strict_and_parse():
    """TC-LOCAL-005 สคริปต์ backup / กู้: หยุดเมื่อคำสั่งไหนล้ม (set -euo pipefail) · LF · bash อ่านผ่าน (ถ้ามี bash)"""
    import shutil, subprocess
    bash = shutil.which("bash")
    for p in BK:
        raw = (ROOT / p).read_bytes()
        assert raw.startswith(b"#!/usr/bin/env bash\n"), f"{p}: ต้องขึ้นด้วย shebang bash แบบ LF"
        assert b"\r\n" not in raw, f"{p}: มี CRLF (รันบน Ubuntu ไม่ได้)"
        if p not in ("deploy/local/notify.sh", "deploy/local/b2-check.sh"):   # ไฟล์ที่ถูก source — ใช้ค่าของสคริปต์ที่เรียก ไม่ตั้งเอง
            assert "set -euo pipefail" in raw.decode("utf-8"), p
        if bash:
            r = subprocess.run([bash, "-n", str(ROOT / p)], capture_output=True, text=True)
            assert r.returncode == 0, f"{p}: {r.stderr}"


def test_backup_checks_itself_and_restore_asks_first():
    """TC-LOCAL-006 backup ตรวจตัวเองก่อนเขียน DONE · กู้จริงต้องพิมพ์ RESTORE · ทุกตัวปฏิเสธชุดไม่ครบ / ไฟล์เสีย"""
    b = read("deploy/local/backup.sh")
    for must in ["pg_dump", "storage.tar", "secrets.tar", "counts.tsv", "SHA256SUMS", "bucket_files", "bucket_rows", "MIN_RATIO", "pg_restore -l"]:
        assert must in b, must
    assert b.index("bucket_rows") < b.index('> "$SET/DONE"') and b.index("SHA256SUMS") < b.index('> "$SET/DONE"'), "DONE ต้องเขียนหลังตรวจครบ"
    assert b.index('pg_dump') < b.index('storage.tar'), "ฐานก่อน แล้วไฟล์ Storage ทันที"
    r = read("deploy/local/restore.sh")
    assert '[ "$ans" = RESTORE ]' in r and 'YES:-0' in r
    assert r.index('"$ans" = RESTORE') < r.index("docker stop"), "ถามก่อนหยุด service"
    assert r.index("docker stop") < r.index("drop database if exists postgres"), "หยุด service ก่อนลบฐาน"
    for p in RESTORES:
        s = read(p)
        assert '/DONE" ]' in s and "sha256sum -c" in s, p
    assert "mls_restore_check" in read("deploy/local/restore-check.sh") and "drop database if exists postgres" not in read("deploy/local/restore-check.sh")


def test_backup_cron_env_and_doc_agree():
    """TC-LOCAL-007 cron เรียกสคริปต์ที่มีจริง · ค่าตั้งตัวอย่างไม่มีค่าลับ · GO-LIVE-LOCAL.md อ้างครบ"""
    cron = read("deploy/local/mls-backup.cron")
    for path in re.findall(r"/opt/mls/(deploy/local/[\w.-]+\.sh)", cron):
        assert (ROOT / path).exists(), path
    assert "backup.sh" in cron and "restore-check.sh" in cron
    env = read("deploy/local/backup.env.example")
    for line in env.splitlines():
        if re.match(r"\s*#?\s*[A-Z_]*(PASS|SECRET|KEY|TOKEN)[A-Z_]*=", line):
            raise AssertionError(f"ค่าตั้งตัวอย่างไม่ควรมีค่าลับ: {line.split('=')[0]}")
    keys = set(re.findall(r"^#?\s*([A-Z_]+)=", env, re.M))
    # ค่าตั้งที่สคริปต์อ่านจากข้างนอก = ${NAME:-ค่าเริ่ม} หรือ ${NAME:?…} — ต้องมีในไฟล์ตัวอย่าง (ยกเว้นตัวเลือกตอนรัน)
    run_opts = {"YES", "KEEP", "CHECK_DB", "REPO", "PIN_FILE", "REQUIRED"} | {"HEAD", "SET", "FAIL_MSG"}   # ตัวเลือกตอนรัน | ตัวแปรภายใน
    for p in BK:
        conf = set(re.findall(r"\$\{([A-Z_]+):[-?]", read(p))) - run_opts
        assert conf <= keys, f"{p}: ค่าตั้งที่ไม่มีใน backup.env.example {sorted(conf - keys)}"
    doc = read("GO-LIVE-LOCAL.md")
    for must in ["backup.sh", "restore-check.sh", "restore.sh", "notify.sh", "images.sh", "docker-compose.pin.yml", "mls-backup.cron", "backup.env.example", "cold spare", "RESTORE", "cron.job", "go-live-sec-1"]:
        assert must in doc, must


def test_scripts_lf_and_executable_in_git():
    """TC-LOCAL-008 *.sh เป็น LF เสมอ (.gitattributes) และเป็น 100755 ใน git — คัดลอกจาก Windows ไป Ubuntu แล้วรันได้เลย"""
    import shutil, subprocess
    attrs = read(".gitattributes")
    assert re.search(r"^\*\.sh\s+text\s+eol=lf\s*$", attrs, re.M), ".gitattributes ต้องมี *.sh text eol=lf"
    git = shutil.which("git")
    if not git or not (ROOT / ".git").exists():
        return
    sh = sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / "deploy/local").glob("*.sh"))
    assert set(BK) <= set(sh), sh
    out = subprocess.run([git, "ls-files", "-s", "--", *sh], cwd=ROOT, capture_output=True, text=True).stdout
    modes = {line.split("\t")[1]: line.split()[0] for line in out.splitlines()}
    for p in sh:
        if p in modes:   # ไฟล์ที่ยังไม่ได้ add — ตรวจตอน commit รอบหน้า
            assert modes[p] == "100755", f"{p}: โหมดใน git = {modes[p]} (ต้อง 100755 · git update-index --chmod=+x)"
    eol = subprocess.run([git, "check-attr", "eol", "--", *sh], cwd=ROOT, capture_output=True, text=True).stdout
    assert all(l.endswith(": eol: lf") for l in eol.splitlines()), eol


def test_backup_prunes_only_after_new_set_verified():
    """TC-LOCAL-009 ลบชุดเก่าหลังชุดใหม่ผ่านตรวจครบเท่านั้น · เก็บ KEEP_MIN ชุดดีเสมอ · ล้ม = .failed + ไม่ลบ"""
    b = read("deploy/local/backup.sh")
    done, prune = b.index('date -Iseconds > "$SET/DONE"'), b.index('STAGE="ลบชุดเก่า"')
    assert b.index("sha256sum -c --quiet SHA256SUMS") < done < prune, "ลำดับ: ตรวจ SHA → DONE → ลบชุดเก่า"
    guard = b[prune:prune + 400]
    assert '[ -f "$SET/DONE" ]' in guard and "sha256sum -c" in guard, "ขั้นลบต้องตรวจชุดใหม่ซ้ำก่อน"
    assert "KEEP_MIN" in b[prune:] and "good_sets" in b[prune:], "ต้องเก็บ KEEP_MIN ชุดดีล่าสุดเสมอ"
    assert not re.search(r"find [^\n]*-mtime[^\n]*(rm|-delete)", b), "ห้ามลบตามอายุไฟล์อย่างเดียว"
    assert "NAME_RE" in b[prune:], "ลบเฉพาะโฟลเดอร์ชื่อแบบ backup"
    assert b.index("rclone check") < b.index("rclone purge"), "คลาวด์: ลบของเก่าหลังตรวจสำเนาใหม่"
    assert 'mv "$SET" "$SET.failed"' in b and "trap on_exit EXIT" in b
    assert "mountpoint -q" in b and "flock -n" in b
    # บั๊กที่เคยเจอ: [ … ] && echo ใน loop ที่อยู่ใน $(… | …) — ตัวสุดท้ายไม่ผ่าน = ทั้ง pipeline ล้ม (pipefail) → ออกเงียบ
    for p in BK:
        assert not re.search(r'\]\s*&&\s*echo "\$\w+"\s*;?\s*(done|$)', read(p), re.M), f"{p}: ใช้ if … then echo; fi ใน loop"


def test_images_pinned_and_checked():
    """TC-LOCAL-010 รุ่น image ล็อกด้วย tag + digest ในไฟล์ compose · ตรวจรุ่นอยู่ในขั้นตรวจรับ / กู้"""
    pin = read("deploy/local/docker-compose.pin.yml")
    imgs = dict(re.findall(r"^  ([a-z_-]+):[^\n]*\n    image: (\S+)", pin, re.M))
    assert {"db", "storage", "rest", "realtime", "auth", "kong"} <= set(imgs), imgs
    for svc, img in imgs.items():
        assert re.fullmatch(r"[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}", img), f"{svc}: {img} (ต้อง <image>:<tag>@sha256:<digest>)"
        assert ":latest" not in img, svc
    doc = read("GO-LIVE-LOCAL.md")
    for svc in ["db", "storage", "rest", "realtime", "auth", "kong"]:
        tag = imgs[svc].split("@")[0].rsplit(":", 1)[1]
        assert f"`{tag}`" in doc, f"GO-LIVE-LOCAL.md ไม่ได้บอกรุ่น {svc} {tag} ตรงไฟล์ล็อก"
    assert '"$(dirname "$0")/images.sh" check' in read("deploy/local/restore.sh")
    cut = doc[doc.index("8. **ตรวจรับ**"):]
    assert cut.index("images.sh check") < cut.index("acceptance.mjs"), "ตรวจรุ่น image ก่อน acceptance"
    assert "docker-compose.pin.yml" in doc[doc.index("## 6."):], "กู้เครื่องสำรองต้องเปิดด้วยไฟล์ล็อก"


def test_notify_wired_and_json_safe():
    """TC-LOCAL-011 backup / ซ้อมกู้ แจ้งผลทุกทาง (ล้มกลางทางก็แจ้ง) · JSON ของ webhook ไม่เพี้ยน (ภาษาไทย / คำพูด / ขึ้นบรรทัด)"""
    import json, shutil, subprocess
    b, rc, n = read("deploy/local/backup.sh"), read("deploy/local/restore-check.sh"), read("deploy/local/notify.sh")
    for s in (b, rc):
        assert '. "$(dirname "$0")/notify.sh"' in s
    assert "notify fail" in b[b.index("on_exit()"):b.index("trap on_exit EXIT")], "ล้มที่ไหนก็ต้องแจ้ง"
    assert re.search(r"trap '[^']*notify fail[^']*' EXIT", rc), "ซ้อมกู้ล้มกลางทางต้องแจ้ง"
    for k in ["STATUS_FILE", "ALERT_WEBHOOK", "ALERT_EMAIL", "PING_URL", "ALERT_FORMAT", "ALERT_ON"]:
        assert k in n, k
    assert "--data-binary @-" in n and "--data-raw" not in n, "ส่ง body ทาง stdin (ไม่ผ่าน argv)"
    bash = shutil.which("bash")
    if bash:
        txt = 'บรรทัด "1" \\ tab\tท้าย\nบรรทัด 2'
        r = subprocess.run([bash, "-c", '. deploy/local/notify.sh; _json "$1"', "_", txt], cwd=ROOT, capture_output=True)
        assert r.returncode == 0, r.stderr
        assert json.loads(r.stdout.decode("utf-8")) == txt


def test_doc_files_exist_and_source_stated():
    """TC-LOCAL-012 ทุกไฟล์ที่ GO-LIVE-LOCAL.md อ้าง (.sql / .mjs / .sh / .yml) มีอยู่จริง · และบอกว่าไฟล์มาจาก local-test ไม่ใช่ tag"""
    doc = read("GO-LIVE-LOCAL.md")
    names = set(re.findall(r"`((?:[\w.-]+/)*[\w.-]+\.(?:sql|mjs|sh|yml))`", doc))
    assert len(names) >= 10, names
    missing = []
    for n in sorted(names):
        if (ROOT / n).exists():
            continue
        hits = [p for p in ROOT.rglob(Path(n).name) if ".sim" not in p.parts and "node_modules" not in p.parts]
        if not hits:
            missing.append(n)
    assert not missing, f"GO-LIVE-LOCAL.md อ้างไฟล์ที่ไม่มี: {missing}"
    step5 = doc[doc.index("5. **รัน SQL ตามลำดับ**"):]
    assert "`local-test`" in step5[:600] and "go-live-sec-1" in step5[:600], "ขั้นรัน SQL ต้องบอกแหล่งไฟล์ (local-test) แยกจาก tag เว็บ"


def test_restore_check_accepts_rows_replaced_by_batch3():
    """TC-LOCAL-010 (2026-12-15 #5) ซ้อมกู้ทุกวัน: ฐานหลังชุด 3 → go-live-2-check ขึ้น ✗ เฉพาะฟังก์ชันที่ชุด 3 แทน (gone_fn)
       ต้องผ่านเมื่อ go-live-3-check ✓ · ✗ อื่น / จำนวนไม่ลงตัว / ไม่มี go-live-3-check = ไม่ผ่าน (ไม่งั้นแจ้ง "ซ้อมกู้ไม่ผ่าน" ทุกวัน หรือปล่อยของพังผ่าน)"""
    import shutil, subprocess
    rc = read("deploy/local/restore-check.sh")
    assert '. "$(dirname "$0")/b2-check.sh"' in rc and 'b2_after_b3 "$OUT" "$REPO/go-live-3-check.sql"' in rc
    assert rc.index("b2_after_b3") < rc.index('< "$REPO/go-live-3-check.sql"'), "ยอม ✗ ของชุด 2 ได้ต่อเมื่อรัน go-live-3-check แล้ว ✓"
    bash = shutil.which("bash")
    if not bash:
        return
    gone = re.findall(r"\('gone_fn',\s*'([^']+)'", read("go-live-3-check.sql"))
    rmw = next(g for g in gone if g.startswith("record_machine_work("))
    g3 = str(ROOT / "go-live-3-check.sql")

    def run(out, g3=g3):
        r = subprocess.run([bash, "-c", '. "$1"; b2_after_b3 "$2" "$3"', "_", (ROOT / "deploy/local/b2-check.sh").as_posix(), out, g3],
                           capture_output=True, text=True, encoding="utf-8")
        return r.returncode, r.stdout.strip()

    ok = f"✗ ได้ 175/176\t\t\n✗ เวอร์ชันเก่า\tfn\t{rmw}"
    assert run(ok) == (0, "ครบ 175/176 + 1 ตัวที่ชุด 3 แทนแล้ว")
    assert run(ok.replace("\t", "|")) == (0, "ครบ 175/176 + 1 ตัวที่ชุด 3 แทนแล้ว")          # ผลแบบ psql -tA ค่าตั้งต้น
    # ★ 2026-12-15 ไฟล์ 42: ชุด 3 แทนเนื้อโค้ดตัวชื่อเดิม (แถว 'fn' ใน go-live-3-check) ก็ยอม · ชื่อที่ไม่มีใน go-live-3-check ยังไม่ยอม
    assert re.search(r"\('fn',\s*'backup_extra_import\(p_token text, p_data jsonb\)'", read("go-live-3-check.sql"))
    ok2 = f"✗ ได้ 174/176\t\t\n✗ เวอร์ชันเก่า\tfn\tbackup_extra_import(p_token text, p_data jsonb)\n✗ เวอร์ชันเก่า\tfn\t{rmw}"
    assert run(ok2) == (0, "ครบ 174/176 + 2 ตัวที่ชุด 3 แทนแล้ว")
    assert run(ok2.replace("backup_extra_import(p_token text, p_data jsonb)", "backup_extra_export(p_token text, p_x jsonb)"))[0] == 1
    # ★ ไฟล์ 43: session_takeover เป็นแถว ✗ ที่สาม (ผลจริงหลังชุด 3)
    ok3 = f"✗ ได้ 173/176\t\t\n✗ เวอร์ชันเก่า\tfn\tbackup_extra_import(p_token text, p_data jsonb)\n✗ เวอร์ชันเก่า\tfn\t{rmw}\n✗ เวอร์ชันเก่า\tfn\tsession_takeover(p_token uuid)"
    assert run(ok3) == (0, "ครบ 173/176 + 3 ตัวที่ชุด 3 แทนแล้ว")
    assert run(ok3.replace("session_takeover(p_token uuid)", "session_takeover(p_token text)"))[0] == 1
    from_js = subprocess.run(["node", "--input-type=module", "-e",
                              "import { batch3Replaced, b2AfterBatch3 } from './scripts/b3-replaced.mjs';"
                              "const rows = process.argv[1].split('\\n').map((r) => r.split('\\t').filter(Boolean).join(' · '));"
                              "console.log(JSON.stringify(b2AfterBatch3(rows, batch3Replaced('.'))));", ok2],
                             cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    assert '"ok":true' in from_js.stdout and "174/176 + 2" in from_js.stdout, from_js.stdout + from_js.stderr
    assert run(ok + "\n✗ ไม่มี\tfn\tsome_other_fn(x integer)")[0] == 1                     # ✗ อื่นปน
    assert run(ok.replace("175/176", "174/176"))[0] == 1                                    # จำนวนไม่ลงตัว
    assert run(ok.replace("175/176", "174/176") + "\n✗ ไม่มี\tfn\tsome_other_fn(x integer)")[0] == 1   # จำนวนลงตัว แต่มี ✗ อื่น
    assert run("✓ ครบ 176/176\t\t")[0] == 1                                                # ✓ = ผู้เรียกจัดการเอง
    assert run(ok, g3=str(ROOT / "ไม่มีไฟล์นี้.sql"))[0] == 1                                  # ไม่มี go-live-3-check

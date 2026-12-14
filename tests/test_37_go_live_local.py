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

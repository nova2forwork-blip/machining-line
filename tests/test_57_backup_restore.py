"""สำรอง / กู้ในแอป (open-questions #7 ข้อ 1 · 2026-12-15) — เพิ่มเทสอย่างเดียว ไม่เปลี่ยนพฤติกรรม

ensure_daily_backup · snapshot_all_projects · list_backups · prune_backups · restore_backup (replace / merge)
import_backup · backup_extra_export / backup_extra_import

ความปลอดภัยของเทส:
- ทุกคำสั่งที่เขียน / ลบ / สร้างจุดกู้คืน รันใน transaction ของเทสเอง แล้ว rollback ทุกครั้ง (ไม่ commit)
- ลายนิ้วมือทั้งฐาน (ทุกตาราง public) ก่อน = หลัง → ไม่มีอะไรหลุดออกนอก transaction (ไม่มี dblink / http / cron / notify ในสายเรียก)
- ข้อมูลที่ทำเพิ่มอยู่ในโปรเจกต์ PYT- ของ fixture (ลบเองตอนจบ) · ไม่แตะโปรเจกต์อื่น (ตรวจด้วยลายนิ้วมือที่ไม่นับโปรเจกต์ทดสอบ)
"""
import gzip
import json
import re
import uuid
from pathlib import Path
from urllib.error import HTTPError

import psycopg
import pytest

from conftest import DSN, PREFIX, _drop_project, one, q
from test_30_multi_station import CHECKED, _release, _work, api, stations  # noqa: F401

pytestmark = pytest.mark.db
ROOT = Path(__file__).resolve().parent.parent

# ตารางที่เปลี่ยนเองระหว่างเทสโดยไม่เกี่ยวกับงานนี้ (แท็บเว็บที่เปิดค้าง heartbeat / ตัวเทสสร้าง session)
VOLATILE = {"sessions"}
# สายเรียกของงานสำรอง / กู้ (ต้องไม่มีอะไรที่ทำงานนอก transaction)
CHAIN = ("ensure_daily_backup", "cron_daily_backup", "_mls_daily_backup_core", "_mls_snapshot_project_core", "snapshot_all_projects",
         "list_backups", "prune_backups", "restore_backup", "import_backup", "backup_extra_export", "backup_extra_import",
         "_backup_project_tables", "_backup_extra_tables", "_backup_insert_rows", "_mls_require_admin")
# ฟังก์ชันที่ไม่ตรวจ token เลย → บนฐานจริงต้องเรียกได้เฉพาะ service_role (ฐานในเครื่องเปิดสิทธิ์หลวม เทสด้วยการเรียกจริงไม่ได้)
NO_TOKEN = ("prune_backups", "cron_daily_backup", "_mls_daily_backup_core", "_mls_snapshot_project_core", "_backup_insert_rows")


# ── ลายนิ้วมือ ───────────────────────────────────────────────────────────

def _tables(c):
    return [r[0] for r in q(c, "select tablename from pg_tables where schemaname = 'public' order by 1")]


DERIVED = {"release_station_fin": "updated_at"}   # ตารางสรุปที่ trigger คำนวณใหม่ → เทียบโดยไม่นับเวลาที่คำนวณ


def _row(t):
    return f"(to_jsonb(x) - '{DERIVED[t]}')" if t in DERIVED else "x"


def _world(c, skip=()):
    """ทุกตาราง public → md5 ของทุกแถว (เรียงแล้ว) · ใช้เทียบว่าไม่มีอะไรเปลี่ยน"""
    out = {}
    for t in _tables(c):
        if t in VOLATILE or t in skip:
            continue
        out[t] = one(c, f'select coalesce(md5(string_agg(md5({_row(t)}::text), \',\' order by md5({_row(t)}::text))), \'-\') from public."{t}" x')
    return out


def _ids(c, pid):
    parts = [r[0] for r in q(c, "select id from part_master where project_id = %s", (pid,))]
    rels = [r[0] for r in q(c, "select id from releases where part_master_id = any(%s)", (parts,))]
    units = [r[0] for r in q(c, "select id from part_units where part_master_id = any(%s) or release_id = any(%s)", (parts, rels))]
    mods = [r[0] for r in q(c, "select id from release_modifications where project_id = %s", (pid,))]
    return parts, rels, units, mods


def _scopes(c, pid):
    """ตาราง → เงื่อนไข SQL ของแถวที่เป็นของโปรเจกต์นี้ (ตาม _backup_project_tables + ตารางหลัก)"""
    parts, rels, units, mods = _ids(c, pid)
    arr = lambda xs: "array[" + ",".join(f"'{x}'" for x in xs) + "]::uuid[]" if xs else "'{}'::uuid[]"  # noqa: E731
    sub = {"$1": f"'{pid}'::uuid", "$2": arr(parts), "$3": arr(units), "$4": arr(mods)}
    sc = {"projects": f"id = '{pid}'", "part_master": f"project_id = '{pid}'",
          "releases": f"part_master_id in (select unnest({arr(parts)}))",
          "part_units": f"part_master_id in (select unnest({arr(parts)})) or release_id in (select unnest({arr(rels)}))",
          "scan_logs": f"part_unit_id in (select unnest({arr(units)}))",
          "machine_records": f"part_master_id in (select unnest({arr(parts)})) or release_id in (select unnest({arr(rels)})) or part_unit_id in (select unnest({arr(units)}))",
          "release_station_fin": f"release_id in (select unnest({arr(rels)}))",
          "project_backups": f"project_id = '{pid}'"}
    for t, s, _ in q(c, "select t, scope, del from public._backup_project_tables()"):
        for k, v in sub.items():
            s = s.replace(k, v)
        sc[t] = s
    return sc


def _proj(c, pid, sc=None, skip=()):
    """แถวของโปรเจกต์นี้ (ตารางละ md5) · skip = ตารางที่ไม่เทียบ"""
    sc = sc or _scopes(c, pid)
    return {t: one(c, f'select coalesce(md5(string_agg(md5({_row(t)}::text), \',\' order by md5({_row(t)}::text))), \'-\') || \':\' || count(*) from public."{t}" x where {s}')
            for t, s in sc.items() if t not in skip and t != "project_backups"}


def _others(c, pid, sc):
    """ทุกตาราง ยกเว้นแถวของโปรเจกต์ทดสอบ (และ project_backups ของมัน)"""
    out = {}
    for t in _tables(c):
        if t in VOLATILE:
            continue
        w = f"where not coalesce(({sc[t]}), false)" if t in sc else ""
        out[t] = one(c, f'select coalesce(md5(string_agg(md5({_row(t)}::text), \',\' order by md5({_row(t)}::text))), \'-\') from public."{t}" x {w}')
    return out


# ── ข้อมูลโปรเจกต์ทดสอบ ──────────────────────────────────────────────────

@pytest.fixture()
def proj(db, actors, project, stations, api):
    """2 Part (3 + 2 ชิ้น) · สแกนจบ 3 ชิ้นจาก 2 เครื่อง (machine_records จริงผ่านเว็บ)
       + โปรเจกต์ข้างเคียง PYT- อีกตัว (1 Part 2 ชิ้น · สแกน 1) → การเทียบ "โปรเจกต์อื่นไม่เปลี่ยน" มีแถวจริงให้เทียบทุกตารางหลัก
       (ฐานในเครื่องไม่มี scan_logs เลย · หน้าเครื่องรุ่นนี้เขียน machine_records → เทสที่ต้องใช้ใส่ scan_logs เองใน transaction ด้วย _scan_logs)"""
    a = _release(db, actors, project, "PYT-BKA", 3)
    b = _release(db, actors, project, "PYT-BKB", 2)
    for st, qr in ((stations[0], a[0]), (stations[1], a[1]), (stations[0], b[0])):
        r = api("record_machine_work", _work(st, qr))
        assert r and r.get("ok"), r
    npid = one(db, "insert into projects(code,name) values(%s,%s) returning id", (f"{PREFIX}N{uuid.uuid4().hex[:5].upper()}", "pytest (ข้อมูลจำลอง)"))
    try:
        n = _release(db, actors, npid, "PYT-BKN", 2)
        r = api("record_machine_work", _work(stations[1], n[0]))
        assert r and r.get("ok"), r
        yield {"pid": project, "a": a, "b": b, "npid": npid, "n": n}
    finally:
        _drop_project(db, actors.tok["admin"], npid)


def _scan_logs(c, qrs):
    """ใส่ scan_logs 1 แถวต่อชิ้น (ใน transaction ของเทส) → id"""
    return [one(c, "insert into scan_logs(part_unit_id, note) select id, 'pytest' from part_units where qr_code = %s returning id", (qr,)) for qr in qrs]


def _txn():
    c = psycopg.connect(DSN)
    c.execute("set local lock_timeout = '10s'")
    return c


def _snapshot(c, pid):
    """จุดกู้คืน 1 จุดของโปรเจกต์นี้ (ตัวเดียวกับที่สำรองรายวันใช้) → id"""
    one(c, "select public._mls_snapshot_project_core(%s, 'manual')", (pid,))
    return one(c, "select id from project_backups where project_id = %s order by taken_at desc limit 1", (pid,))


def _mutate(c, actors, pid, p):
    """แก้ข้อมูลหลังสำรอง: ลบงานเครื่อง 1 แถว · เปลี่ยนสถานะชิ้น · เพิ่ม Part ใหม่"""
    mr = one(c, "select r.id from machine_records r join part_units u on u.id = r.part_unit_id where u.qr_code = %s", (p["a"][0],))
    c.execute("delete from machine_records where id = %s", (mr,))
    c.execute("update part_units set status = 'in_process' where qr_code = %s", (p["b"][1],))
    one(c, CHECKED, (actors.tok["office"], pid, "P-930.9", actors.emp["office"], True,
                     json.dumps([{"code": "PYT-BKNEW", "qty": 2, "unit_weight": 1.0, "length_mm": 500}]), "P-930", None))
    return mr


# ── 1. สิทธิ์ ───────────────────────────────────────────────────────────

GUARDED = [  # (ชื่อ, args หลัง token) · args ปลอดภัยแม้กฎถูกถอด (ไม่มีอะไรให้กู้ / นำเข้า)
    ("ensure_daily_backup", []), ("list_backups", []), ("snapshot_all_projects", ["manual"]),
    ("restore_backup", [str(uuid.uuid4()), "merge"]), ("import_backup", [{}, "merge"]),
    ("backup_extra_export", []), ("backup_extra_import", [{}]),
]
SIG = {"ensure_daily_backup": "(%s)", "list_backups": "(%s)", "snapshot_all_projects": "(%s, %s)",
       "restore_backup": "(%s, %s::uuid, %s)", "import_backup": "(%s, %s::jsonb, %s)",
       "backup_extra_export": "(%s)", "backup_extra_import": "(%s, %s::jsonb)"}


def _call(c, fn, tok, args):
    vals = [tok] + [json.dumps(a) if isinstance(a, dict) else a for a in args]
    c.execute("savepoint g")
    try:
        c.execute(f"select public.{fn}{SIG[fn]}", vals).fetchall()
        c.execute("release savepoint g")
        return "ok"
    except psycopg.Error as e:
        c.execute("rollback to savepoint g")
        return str(e).split("\n")[0]


@pytest.mark.negative
def test_bk_001_only_admin_token(db, actors, stations, api):
    """ทุก RPC สำรอง / กู้: ไม่มี session · session หมดอายุ / ถูกแทน · พนักงานหน้าเครื่อง · operator · office · admin ที่ถูกปิดบัญชี
       → unauthorized / forbidden ทั้งหมด ไม่มีอะไรเปลี่ยน · admin ผ่าน (เรียกใน transaction แล้ว rollback)"""
    before = _world(db)
    with _txn() as c:
        # trigger mls_extend_machine_session ตั้ง expires_at ใหม่ตอน insert → ทำให้หมดอายุด้วย update ทีหลัง
        dead = one(c, "insert into sessions(employee_id, role) values(%s, 'admin') returning token", (actors.emp["admin"],))
        c.execute("update sessions set expires_at = now() - interval '1 minute' where token = %s", (dead,))
        sup = one(c, "insert into sessions(employee_id, role) values(%s, 'admin') returning token", (actors.emp["admin"],))
        c.execute("update sessions set superseded_at = now() where token = %s", (sup,))
        dis = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest disabled admin', 'admin', false, '!') returning id",
                  (f"PYT-DIS-{actors.tag}",))
        dis_tok = one(c, "insert into sessions(employee_id, role) values(%s, 'admin') returning token", (dis,))
        bad = {"ไม่มี session": str(uuid.uuid4()), "ค่าว่าง": "", "หมดอายุ": str(dead), "ถูกแทนที่": str(sup),
               "พนักงานหน้าเครื่อง": str(stations[0]["token"]), "operator": str(actors.tok["operator"]),
               "office": str(actors.tok["office"]), "admin ถูกปิดบัญชี": str(dis_tok)}
        got = {(fn, who): _call(c, fn, tok, args) for fn, args in GUARDED for who, tok in bad.items()}
        wrong = {k: v for k, v in got.items() if not re.match(r"(unauthorized|forbidden)", v)}
        assert not wrong, wrong
        assert {v.split(":")[0] for (fn, who), v in got.items() if who in ("office", "operator", "พนักงานหน้าเครื่อง")} == {"forbidden"}
        ok = {fn: _call(c, fn, str(actors.tok["admin"]), args) for fn, args in GUARDED if fn in ("list_backups", "backup_extra_export", "import_backup", "backup_extra_import")}
        assert set(ok.values()) == {"ok"}, ok
        c.rollback()
    # ผ่านเว็บจริง (anon key) — ไม่มี session / พนักงานหน้าเครื่อง (args ปลอดภัย)
    for fn, args in (("list_backups", {}), ("restore_backup", {"p_backup_id": str(uuid.uuid4()), "p_mode": "merge"}),
                     ("import_backup", {"p_data": {}, "p_mode": "merge"}), ("backup_extra_export", {})):
        for tok in (str(uuid.uuid4()), str(stations[0]["token"])):
            with pytest.raises(HTTPError) as e:
                api(fn, {"p_token": tok, **args})
            raw = e.value.read()
            body = (gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw).decode("utf-8", "replace")
            assert re.search(r"unauthorized|forbidden", body), (fn, body[:200])
    assert _world(db) == before


def test_bk_002_no_token_functions_service_role_only():
    """ฟังก์ชันที่ไม่ตรวจ token (prune_backups / งานสำรองรายคืน / ตัวช่วย) → ฐานจริงให้เฉพาะ service_role
       และไม่มีไฟล์ SQL ไหนใน repo (migration / go-live / rollback) เปิดให้ anon / authenticated / PUBLIC
       (ฐานในเครื่องเปิดสิทธิ์หลวมทุกตัว → ตรวจจากไฟล์แทนการเรียกจริง)"""
    sqls = [p for p in ROOT.glob("*.sql") if not p.name.startswith(("roles", "schema", "data"))]
    leak = []
    for p in sqls:
        txt = p.read_text(encoding="utf-8", errors="replace")
        for fn in NO_TOKEN:
            for m in re.finditer(rf"grant\s+[^;]*?on\s+function\s+(?:public\.)?\"?{fn}\"?\s*\([^;]*?\bto\b([^;]*);", txt, re.I | re.S):
                if re.search(r"\b(anon|authenticated|public)\b", m.group(1), re.I):
                    leak.append((p.name, fn, m.group(1).strip()))
    assert not leak, leak
    dump = ROOT / ".sim" / "prod-dump" / "schema.sql"
    if dump.exists():   # สำเนาฐานจริง (ไม่อยู่ใน repo) → ยืนยันสิทธิ์จริงด้วย
        txt = dump.read_text(encoding="utf-8", errors="replace")
        for fn in NO_TOKEN:
            g = re.findall(rf'GRANT ALL ON FUNCTION "public"\."{fn}"\([^)]*\) TO "(\w+)";', txt)
            assert set(g) <= {"service_role"}, (fn, g)
            if fn != "_backup_insert_rows":
                assert re.search(rf'REVOKE ALL ON FUNCTION "public"\."{fn}"\([^)]*\) FROM PUBLIC;', txt), fn


def test_bk_003_call_chain_has_nothing_outside_transaction(db):
    """สายเรียกสำรอง / กู้ ไม่มีคำสั่งที่ทำงานนอก transaction (dblink / http / pg_net / cron / notify / COPY ไฟล์ / large object)
       + ยังเรียกกันแบบเดิม (กันวันหน้ามีคนเติมของพวกนี้โดยไม่รู้ตัว)"""
    rows = dict(q(db, "select proname, prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname = any(%s)", (list(CHAIN),)))
    assert set(rows) == set(CHAIN), set(CHAIN) - set(rows)
    bad = {n: m.group(0) for n, s in rows.items()
           for m in [re.search(r"\b(dblink\w*|http_\w+|net\.\w+|cron\.\w+|pg_notify|notify\s|copy\s+\w+.*\bto\b|lo_\w+|pg_file_write)", s, re.I)] if m}
    assert not bad, bad
    assert "_mls_daily_backup_core" in rows["ensure_daily_backup"] and "_mls_require_admin" in rows["ensure_daily_backup"]
    assert "_mls_snapshot_project_core" in rows["_mls_daily_backup_core"]


# ── 2. สำรองรายวัน / ตัดของเก่า ───────────────────────────────────────────

@pytest.mark.positive
def test_bk_004_daily_backup_once_per_day_then_rollback(db, actors, proj):
    """ensure_daily_backup (admin): วันนี้ยังไม่มีชุด auto → สร้างให้ทุกโปรเจกต์ที่ยังเปิด (รวมโปรเจกต์ทดสอบ) ·
       เรียกซ้ำในวันเดียวกัน = ไม่สร้างเพิ่ม · list_backups เห็นชุดใหม่ · rollback แล้วฐานเท่าเดิมทุกตาราง"""
    before = _world(db)
    with _txn() as c:
        c.execute("delete from project_backups where kind = 'auto' and taken_day = (now() at time zone 'utc')::date")   # ให้แน่ใจว่าวันนี้ยังไม่มี (ใน transaction)
        n0 = one(c, "select count(*) from project_backups")
        r1 = one(c, "select public.ensure_daily_backup(%s)", (str(actors.tok["admin"]),))
        n1 = one(c, "select count(*) from project_backups")
        r2 = one(c, "select public.ensure_daily_backup(%s)", (str(actors.tok["admin"]),))
        n2 = one(c, "select count(*) from project_backups")
        today = q(c, "select project_id from project_backups where kind = 'auto' and taken_day = (now() at time zone 'utc')::date")
        open_ = one(c, "select count(*) from projects where coalesce(status, '') <> 'closed'")
        mine = one(c, "select data->'part_units' from project_backups where kind = 'auto' and project_id = %s", (proj["pid"],))
        listed = {str(r[0]) for r in q(c, "select project_id from public.list_backups(%s) where kind = 'auto'", (str(actors.tok["admin"]),))}
        c.rollback()
    # ครั้งแรก: สร้างชุด auto ให้ทุกโปรเจกต์ที่เปิด (และตัดชุด auto ที่เก่ากว่า 7 วันไปพร้อมกัน → จำนวนรวมอาจลดได้)
    assert r1["already"] is False and r1["created"] == open_ and n1 == n0 + open_ - r1["pruned"], (n0, n1, r1)
    assert r2 == {"created": 0, "closed_kept": 0, "pruned": 0, "already": True} and n2 == n1, r2
    assert len(today) == open_ and len({r[0] for r in today}) == open_
    assert sorted(u["qr_code"] for u in mine) == sorted(proj["a"] + proj["b"])
    assert str(proj["pid"]) in listed
    assert _world(db) == before


@pytest.mark.boundary
def test_bk_005_prune_keeps_manual_closed_and_recent(db, proj):
    """prune_backups: ลบเฉพาะชุดอัตโนมัติที่เก่ากว่า 7 วัน · manual / closed เก่าแค่ไหนก็เก็บ · auto 6 วันยังอยู่"""
    before = _world(db)
    with _txn() as c:
        bid = _snapshot(c, proj["pid"])
        mk = lambda kind, days: one(c, """insert into project_backups(project_id, project_code, project_name, kind, taken_at, taken_day, data, row_counts, total_rows)
                                          select project_id, project_code, project_name, %s, now() - make_interval(days => %s), (now() - make_interval(days => %s))::date, data, row_counts, total_rows
                                            from project_backups where id = %s returning id""", (kind, days, days, bid))  # noqa: E731
        old_auto, new_auto, old_man, old_closed = mk("auto", 8), mk("auto", 6), mk("manual", 40), mk("closed", 40)
        n = one(c, "select public.prune_backups()")
        left = {r[0] for r in q(c, "select id from project_backups where id = any(%s)", ([old_auto, new_auto, old_man, old_closed],))}
        stale = one(c, "select count(*) from project_backups where coalesce(kind, '') not in ('manual', 'closed') and taken_at < now() - interval '7 days'")
        c.rollback()
    assert left == {new_auto, old_man, old_closed} and n >= 1 and stale == 0
    assert _world(db) == before


# ── 3. กู้จากจุดกู้คืน ───────────────────────────────────────────────────

@pytest.mark.positive
def test_bk_006_restore_replace_back_to_snapshot(db, actors, proj):
    """สำรอง → ลบงานเครื่อง / เปลี่ยนสถานะชิ้น / เพิ่ม Part → restore replace → ข้อมูลโปรเจกต์เท่าตอนสำรองทุกตาราง
       (Part ใหม่หายไป) · โปรเจกต์อื่น / ตารางอื่นไม่เปลี่ยน · rollback แล้วฐานเท่าเดิม"""
    before = _world(db)
    pid = proj["pid"]
    with _txn() as c:
        own_sl = _scan_logs(c, [proj["a"][0], proj["b"][0]])
        nb_sl = _scan_logs(c, [proj["n"][0], proj["n"][1]])     # ของโปรเจกต์ข้างเคียง → ต้องอยู่ครบหลังกู้
        sc0 = _scopes(c, pid)
        snap = _proj(c, pid, sc0)
        assert snap["scan_logs"].endswith(":2") and snap["machine_records"].endswith(":3"), snap
        bid = _snapshot(c, pid)
        others0 = _others(c, pid, _scopes(c, pid))
        nb0 = _proj(c, proj["npid"])
        assert nb0["scan_logs"].endswith(":2") and nb0["machine_records"].endswith(":1") and nb0["part_units"].endswith(":2"), nb0
        _mutate(c, actors, pid, proj)
        c.execute("delete from scan_logs where id = %s", (own_sl[0],))
        assert _proj(c, pid) != snap
        r = one(c, "select public.restore_backup(%s, %s, 'replace')", (str(actors.tok["admin"]), bid))
        after = _proj(c, pid, _scopes(c, pid))
        others1 = _others(c, pid, _scopes(c, pid))
        nb1 = _proj(c, proj["npid"])
        own_back = one(c, "select count(*) from scan_logs where id = any(%s)", (own_sl,))
        nb_left = one(c, "select count(*) from scan_logs where id = any(%s)", (nb_sl,))
        new_left = one(c, "select count(*) from part_master where project_id = %s and part_no = 'PYT-BKNEW'", (pid,))
        c.rollback()
    assert r.get("ok") and r.get("mode") == "replace", r
    assert new_left == 0 and own_back == 2 and nb_left == 2
    assert nb1 == nb0, {t: (nb0[t], nb1.get(t)) for t in nb0 if nb0[t] != nb1.get(t)}
    assert after == snap, {t: (snap.get(t), after.get(t)) for t in set(snap) | set(after) if snap.get(t) != after.get(t)}
    assert others1 == others0, [t for t in others0 if others0[t] != others1.get(t)]
    assert _world(db) == before


@pytest.mark.positive
def test_bk_007_restore_merge_adds_missing_keeps_new(db, actors, proj):
    """restore merge: แถวที่ลบไปกลับมา (ตัวเดิม id เดิม) · Part ใหม่ที่เพิ่มหลังสำรองยังอยู่ · ไม่มีแถวซ้ำ · rollback"""
    before = _world(db)
    pid = proj["pid"]
    with _txn() as c:
        sl = _scan_logs(c, [proj["a"][0], proj["n"][0]])        # ของตัวเอง 1 · ของโปรเจกต์ข้างเคียง 1
        nb0 = _proj(c, proj["npid"])
        bid = _snapshot(c, pid)
        c.execute("delete from scan_logs where id = %s", (sl[0],))
        n_mr = one(c, "select count(*) from machine_records where part_master_id in (select id from part_master where project_id = %s)", (pid,))
        mr = _mutate(c, actors, pid, proj)
        r = one(c, "select public.restore_backup(%s, %s, 'merge')", (str(actors.tok["admin"]), bid))
        back = one(c, "select count(*) from machine_records where id = %s", (mr,))
        n_mr2 = one(c, "select count(*) from machine_records where part_master_id in (select id from part_master where project_id = %s)", (pid,))
        new_kept = one(c, "select count(*) from part_units u join part_master m on m.id = u.part_master_id where m.project_id = %s and m.part_no = 'PYT-BKNEW'", (pid,))
        dup = one(c, "select count(*) - count(distinct qr_code) from part_units u join part_master m on m.id = u.part_master_id where m.project_id = %s", (pid,))
        status = one(c, "select status from part_units where qr_code = %s", (proj["b"][1],))
        sl_back = one(c, "select count(*) from scan_logs where id = any(%s)", (sl,))
        nb1 = _proj(c, proj["npid"])
        c.rollback()
    assert r.get("ok") and r.get("mode") == "merge", r
    assert back == 1 and n_mr2 == n_mr and new_kept == 2 and dup == 0 and sl_back == 2
    assert nb1 == nb0
    assert status == "in_process"   # merge = เติมเฉพาะที่หาย ไม่ทับแถวที่มีอยู่
    assert _world(db) == before


@pytest.mark.negative
def test_bk_008_restore_bad_input_changes_nothing(db, actors, proj):
    """mode ผิด / จุดกู้คืนไม่มีจริง → error และไม่มีอะไรเปลี่ยน (ในเทสเอง rollback อีกชั้น)"""
    before = _world(db)
    with _txn() as c:
        bid = _snapshot(c, proj["pid"])
        p0 = _proj(c, proj["pid"])
        a = _call(c, "restore_backup", str(actors.tok["admin"]), [str(bid), "overwrite"])
        b = _call(c, "restore_backup", str(actors.tok["admin"]), [str(uuid.uuid4()), "replace"])
        p1 = _proj(c, proj["pid"])
        c.rollback()
    assert "bad mode" in a and "backup not found" in b and p0 == p1
    assert _world(db) == before


# ── 4. นำเข้าไฟล์สำรอง (JSON ที่ดาวน์โหลดไว้) ────────────────────────────────

BACKUP_TABLES = ["projects", "part_master", "releases", "part_units", "scan_logs", "machine_records",
                 "operations", "machines", "machine_operations", "departments"]   # = src/supabase.js BACKUP_TABLES


def test_bk_009_backup_tables_match_web():
    """รายการตารางของไฟล์สำรองในเว็บยังตรงกับที่เทสใช้ (ถ้าเว็บเพิ่มตาราง → เทสนี้ต้องตามไปเติม)"""
    s = (ROOT / "src" / "supabase.js").read_text(encoding="utf-8")
    m = re.search(r"export const BACKUP_TABLES = \[(.*?)\];", s, re.S)
    assert m and re.findall(r'"(\w+)"', m.group(1)) == BACKUP_TABLES


@pytest.mark.positive
def test_bk_010_import_backup_merge_roundtrip(db, actors, proj):
    """ไฟล์สำรองแบบเว็บ (BACKUP_TABLES ของโปรเจกต์นี้) → ลบงานเครื่อง / ชิ้น → import_backup merge → กลับครบเท่าเดิม ·
       นำเข้าซ้ำ = ไม่เพิ่มอะไร · mode replace ถูกปฏิเสธ (เว็บรุ่นนี้รองรับแค่ merge) · rollback"""
    before = _world(db)
    pid = proj["pid"]
    with _txn() as c:
        _scan_logs(c, [proj["a"][0], proj["a"][1]])
        sc = _scopes(c, pid)
        # เก็บเป็นข้อความ JSON จากฐานตรงๆ (ไม่ผ่าน float ของ Python → เลขทศนิยมไม่เพี้ยนรูป)
        dump = "{" + ",".join(f'"{t}":' + one(c, f"select coalesce(jsonb_agg(to_jsonb(x)), '[]')::text from public.{t} x" + (f" where {sc[t]}" if t in sc else ""))
                              for t in BACKUP_TABLES) + "}"
        core = [t for t in BACKUP_TABLES if t in sc]
        p0 = _proj(c, pid, sc, skip=set(sc) - set(core))
        units = [one(c, "select id from part_units where qr_code = %s", (proj["a"][0],))]   # ชิ้นที่มีทั้งงานเครื่อง + scan_logs
        c.execute("delete from machine_records where part_unit_id = %s", (units[0],))
        c.execute("delete from scan_logs where part_unit_id = %s", (units[0],))
        c.execute("delete from assembly_links where child_unit_id = %s or parent_unit_id = %s", (units[0], units[0]))
        c.execute("delete from part_units where id = %s", (units[0],))
        r1 = one(c, "select public.import_backup(%s, %s::jsonb, 'merge')", (str(actors.tok["admin"]), dump))
        p1 = _proj(c, pid, sc, skip=set(sc) - set(core))
        r2 = one(c, "select public.import_backup(%s, %s::jsonb, 'merge')", (str(actors.tok["admin"]), dump))
        rep = _call(c, "import_backup", str(actors.tok["admin"]), [json.loads(dump), "replace"])
        c.rollback()
    assert p1 == p0, {t: (p0[t], p1.get(t)) for t in p0 if p0[t] != p1.get(t)}
    assert r1["inserted"]["part_units"] == 1 and r1["inserted"]["machine_records"] == 1 and r1["inserted"]["scan_logs"] == 1, r1   # ชิ้น + งานเครื่องที่ลบไปถูกเติมกลับ
    assert set(r2["inserted"].values()) == {0}, r2
    assert "unsupported mode" in rep
    assert _world(db) == before


@pytest.mark.positive
def test_bk_011_extra_export_import_roundtrip(db, actors, proj):
    """backup_extra_export → backup_extra_import กลับลงฐานเดิม = ไม่มีอะไรเปลี่ยน (เติมเฉพาะที่หาย) · rollback"""
    before = _world(db)
    with _txn() as c:
        ex = one(c, "select public.backup_extra_export(%s)", (str(actors.tok["admin"]),))
        assert isinstance(ex, dict) and ex
        w0 = _world(c)
        r = one(c, "select public.backup_extra_import(%s, %s::jsonb)", (str(actors.tok["admin"]), json.dumps(ex, default=str)))
        w1 = _world(c, skip=("audit_log",))
        c.rollback()
    assert r and r.get("ok") is not False, r
    assert {t: v for t, v in w1.items()} == {t: v for t, v in w0.items() if t != "audit_log"}
    assert _world(db) == before

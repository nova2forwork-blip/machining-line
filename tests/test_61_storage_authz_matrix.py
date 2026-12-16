"""#7 ข้อ 5 — เมทริกซ์สิทธิ์: Storage ผ่านทางจริงของแอป + role × authz_*

ส่วน A Storage (ยิง /storage/v1 แบบที่แอปยิง · anon key · ตั๋วใน X-Client-Info "mls-ticket=" / หน้าพาธรูปแพ็ก)
  ผู้เรียก 13 แบบ × อ่าน / อัป / เขียนทับ / PUT / คัดลอก / ย้าย / ลบ · ทั้ง release-pdfs และ packing-photos
  ไฟล์ทดสอบชื่อขึ้นต้น PYT-TK- (fixture `st` ของ test_61a) · ลบด้วย service key ใน finally · fixture ตรวจไฟล์ค้างทุกเทส
  ข้อท้ายไฟล์ (sm_999) ตรวจซ้ำทั้ง Storage ว่าไม่มีไฟล์ / ตั๋ว PYT- ค้าง
  packing-photos เป็น bucket สาธารณะ (รูปแพ็กเปิดดูจากรายงาน) → อ่านได้ทุกคน · อัปต้องมีตั๋ว · เขียนทับ / ย้าย / ลบ ไม่มีใครทำได้

ส่วน B authz_* (ในทรานแซกชัน · เรียกในฐานะ role anon แบบ PostgREST · savepoint ต่อช่อง · rollback ทั้งหมด)
  รายชื่อฟังก์ชันดึงจาก pg_proc ทุกครั้ง → มีตัวใหม่ที่ไม่อยู่ในตาราง SPEC / GENERIC = ตก
  แยกผล: U = unauthorized · F = forbidden · D = permission denied (42501) · T = ตารางนี้ไม่อนุญาต (ตกก่อนดู token)
         G = ผ่านด่านสิทธิ์ (สำเร็จ หรือตกที่ตรวจข้อมูล ตามรายการ VALIDATION ที่รู้จัก) · อย่างอื่น = ตก ให้คนดู
  role ที่มีสิทธิ์ต้องได้ G · role ต่ำกว่าต้องได้ F · ไม่มี / token ปลอม / หมดอายุ ต้องได้ U
  ช่อง superseded / disabled ล็อกตามที่เป็นอยู่ (#15 ใน open-questions: `_require` ไม่ดู superseded_at / active)
  → ตอนปิด #15 ให้แก้ SPEC ช่องนั้น (ตั้งใจให้เทสตก เพื่อบังคับทบทวน)
"""
import json
import uuid

import pytest

from conftest import one, q
from test_30_multi_station import api  # noqa: F401
from test_59a_revert_produced import _txn
from test_61a_upload_ticket_session import JPG, PDF, _emp, _sess, _tk, st  # noqa: F401

pytestmark = pytest.mark.db

# ───────────────────────── ส่วน A: Storage ─────────────────────────
WRITERS = ("supervisor", "office", "admin")
BLOCKED = ("none", "fake", "expired", "logged_out", "kicked", "superseded", "pw_changed", "disabled", "wrong_bucket")
KINDS = BLOCKED + ("operator",) + WRITERS


def _ticket(st, api, kind, bucket):
    """ตั๋วของผู้เรียกแต่ละแบบ (ตั้งสถานะ session ผ่านทางจริงเท่าที่ทำได้: logout ผ่านเว็บ · force_logout / change_my_password ผ่าน RPC)"""
    fn, other = (("release_pdf_ticket", "packing_upload_ticket") if bucket == "release-pdfs"
                 else ("packing_upload_ticket", "release_pdf_ticket"))
    if kind == "none":
        return None
    if kind == "fake":
        return str(uuid.uuid4())
    role = kind if kind in ("operator",) + WRITERS else ("operator" if kind == "superseded" else "office")
    e = _emp(st, role, kind.upper().replace("_", ""), machine=(kind == "superseded"))
    t = _sess(st, e, role)
    T = _tk(st, other if kind == "wrong_bucket" else fn, t)["ticket"]
    if kind == "expired":
        st.c.execute("update upload_tickets set expires_at = now() - interval '1 second' where id = %s", (T,))
    elif kind == "logged_out":
        api("logout", {"p_token": t})
        assert one(st.c, "select count(*) from sessions where token::text = %s", (t,)) == 0
    elif kind == "kicked":
        a = _sess(st, _emp(st, "admin", "KADM"), "admin")
        assert one(st.c, "select public.authz_force_logout(%s, md5(%s))", (a, t)) == {"ok": True, "kicked": 1}
    elif kind == "superseded":
        _sess(st, e, role)                                   # แท็บเล็ตใหม่ของบัญชีเครื่อง → trigger 1 เครื่อง 1 session
        assert one(st.c, "select superseded_at is not null from sessions where token::text = %s", (t,))
    elif kind == "pw_changed":
        assert one(st.c, "select public.change_my_password(%s, 'pw-old', 'pw-new-1')", (_sess(st, e, role),))["signed_out"] == 1
    elif kind == "disabled":
        st.c.execute("update employees set active = false where id = %s", (e,))
    return T


def _cpmv(st, op, bucket, src, dst, ticket):
    st.made.add((bucket, dst))                               # จดก่อนยิง: ถ้าหลุดผ่านต้องลบได้
    body = json.dumps({"bucketId": bucket, "sourceKey": src, "destinationKey": dst}).encode()
    return st.call("POST", f"object/{op}", body, ticket, "application/json")[0]


def _seed(st, bucket, name):
    st.made.add((bucket, name))
    body, ct = (PDF, "application/pdf") if bucket == "release-pdfs" else (JPG, "image/jpeg")
    assert st.call("POST", f"object/{bucket}/{name}", body, ctype=ct, key=st.srv)[0] == 200


def _exists(st, bucket, name):
    return st.call("GET", f"object/{bucket}/{name}", key=st.srv)[0] == 200


PDF_NO = dict(read=400, up=400, upsert=400, put=400, copy=400, move=400, rm=0)
PDF_EXP = {**{k: PDF_NO for k in BLOCKED},
           "operator": {**PDF_NO, "read": 200},
           **{k: dict(read=200, up=200, upsert=200, put=200, copy=200, move=200, rm=1) for k in WRITERS}}


@pytest.mark.negative
@pytest.mark.parametrize("kind", KINDS)
def test_sm_pdf_matrix(st, api, kind):
    """release-pdfs: ผู้เรียกแต่ละแบบ × 7 ทาง · เขียน / ลบ ได้เฉพาะ supervisor / office / admin ที่ session ยังใช้ได้ · operator อ่านอย่างเดียว"""
    B = "release-pdfs"
    T = _ticket(st, api, kind, B)
    src, new = f"{st.code}/src.pdf", f"{st.code}/new.pdf"
    _seed(st, B, src)
    got = {"read": st.get(B, src, T), "up": st.up(B, new, T), "upsert": st.up(B, src, T, upsert=True),
           "put": st.call("PUT", f"object/{B}/{src}", PDF, T)[0],
           "copy": _cpmv(st, "copy", B, src, f"{st.code}/cp.pdf", T),
           "move": _cpmv(st, "move", B, src, f"{st.code}/mv.pdf", T)}
    left = f"{st.code}/mv.pdf" if got["move"] == 200 else src
    got["rm"] = st.rm(B, left, T)
    assert got == PDF_EXP[kind], kind
    assert _exists(st, B, left) is (PDF_EXP[kind]["rm"] == 0), "ลบไม่ได้ต้องยังอยู่ · ลบได้ต้องหายจริง"
    if kind in BLOCKED + ("operator",):
        assert not any(_exists(st, B, f"{st.code}/{n}.pdf") for n in ("new", "cp", "mv")), "ไม่มีไฟล์ใหม่เกิดจากผู้ที่ถูกกัน"


PK_NO = dict(read=200, up=400, upsert=400, copy=400, move=400, rm=0)
PK_EXP = {**{k: PK_NO for k in BLOCKED}, **{k: {**PK_NO, "up": 200, "copy": 200} for k in ("operator",) + WRITERS}}


@pytest.mark.negative
@pytest.mark.parametrize("kind", KINDS)
def test_sm_packing_matrix(st, api, kind):
    """packing-photos: อัป / คัดลอกเข้า ได้เฉพาะตั๋วที่ session + บัญชียังใช้ได้ (ทุก role · หน้าแพ็กใช้) · เขียนทับ / ย้าย / ลบ ไม่มีใครได้ · อ่านสาธารณะ"""
    B = "packing-photos"
    T = _ticket(st, api, kind, B)
    pk = (lambda n: f"{T}/{st.code}-{n}.jpg") if T else (lambda n: f"{st.code}-{n}.jpg")
    src = f"{st.code}-src.jpg"
    _seed(st, B, src)
    st.made.update({(B, pk("new")), (B, pk("mv"))})
    got = {"read": st.call("GET", f"object/public/{B}/{src}", key="x", hdr={"apikey": st.anon, "Authorization": ""})[0],
           "up": st.up(B, pk("new"), None)}
    got["upsert"] = st.up(B, pk("new"), None, upsert=True)  # มีอยู่แล้ว (role ที่อัปได้) → ต้องเขียนทับไม่ได้
    got["copy"] = _cpmv(st, "copy", B, src, pk("cp"), None)
    got["move"] = _cpmv(st, "move", B, src, pk("mv"), None)
    got["rm"] = st.rm(B, src) + (st.rm(B, pk("new")) if got["up"] == 200 else 0)
    assert got == PK_EXP[kind], kind
    assert _exists(st, B, src) and not _exists(st, B, pk("mv"))
    if kind in BLOCKED:
        assert not any(_exists(st, B, pk(n)) for n in ("new", "cp")), "ไม่มีไฟล์ใหม่เกิดจากผู้ที่ถูกกัน"


# ───────────────────────── ส่วน B: role × authz_* ─────────────────────────
ROLES = ("operator", "supervisor", "office", "admin")
COLS = ("none", "bogus", "expired", "superseded", "disabled") + ROLES
RANK = {"operator": 1, "supervisor": 2, "office": 2, "admin": 3}
# ฟังก์ชัน → (role ต่ำสุด, ผลของ session ที่ถูกแทน, ผลของบัญชีที่ปิด) · 2 ช่องหลัง = สภาพปัจจุบัน (#15)
SPEC = {
    "authz_audit_record": ("supervisor", "G", "U"),
    "authz_bom_history": ("supervisor", "U", "U"),
    "authz_clear_scans_release": ("admin", "U", "F"),
    "authz_clear_scans_release_group": ("admin", "U", "F"),
    "authz_clear_scans_unit": ("admin", "U", "F"),
    "authz_delete_employee": ("admin", "U", "F"),
    "authz_delete_machine": ("admin", "U", "F"),
    "authz_delete_project": ("admin", "G", "G"),
    "authz_delete_release": ("admin", "G", "G"),
    "authz_force_logout": ("admin", "U", "F"),
    "authz_list_audit": ("admin", "U", "F"),
    "authz_list_dead_letter": ("admin", "U", "F"),
    "authz_list_multi_session": ("operator", "G", "G"),
    "authz_list_sessions": ("admin", "U", "F"),
    "authz_resolve_dead_letter": ("admin", "U", "F"),
    "authz_set_bom": ("supervisor", "U", "U"),
    "authz_set_employee_multi_session": ("admin", "G", "G"),
    "authz_set_machine_ops": ("admin", "G", "G"),
    "authz_set_machine_scan_mode": ("admin", "G", "G"),
    "authz_set_manifest": ("supervisor", "G", "G"),
    "authz_update_release_header": ("supervisor", "G", "U"),
}
# ฟังก์ชันตารางทั่วไป → การกระทำที่ส่งให้ _perm · role ต่ำสุดต่อตารางอยู่ใน TABLE_MIN (ไม่อยู่ = ตารางไม่อนุญาต T)
GENERIC = {"authz_insert": "insert", "authz_insert_many": "insert", "authz_update": "update",
           "authz_update_where": "update", "authz_delete": "delete", "authz_delete_many": "delete"}
TABLE_MIN = {
    ("departments", "insert"): "admin", ("departments", "update"): "admin", ("departments", "delete"): "admin",
    ("machine_operations", "insert"): "admin", ("machine_operations", "delete"): "admin",
    ("machines", "insert"): "admin", ("machines", "update"): "admin", ("machines", "delete"): "admin",
    ("operations", "insert"): "admin", ("operations", "update"): "admin", ("operations", "delete"): "admin",
    ("part_master", "insert"): "supervisor", ("part_master", "update"): "office", ("part_master", "delete"): "admin",
    ("part_units", "insert"): "supervisor", ("part_units", "update"): "supervisor", ("part_units", "delete"): "supervisor",
    ("projects", "insert"): "supervisor", ("projects", "update"): "office", ("projects", "delete"): "admin",
    ("releases", "insert"): "supervisor", ("releases", "update"): "supervisor",
}
# ผลที่นับว่า "ผ่านด่านสิทธิ์แล้ว" (ข้อมูลทดสอบเป็นของปลอม → ตกที่ตรวจข้อมูล) · ผลอื่นที่ไม่รู้จัก = ตก ให้คนดู
VALIDATION = {"OK", "R:not_found", "R:bad_request", "R:parent_not_found", "E:23502", "E:23503", "E:42703",
              "P:ไม่มีคอลัมน์ที่ถูกต้องใน payload", "P:ไม่มีคอลัมน์ที่แก้ไขได้ใน payload", "P:payload/filters ไม่ถูกต้อง"}
TAG = "PYT-AZ"


def _args(names, types, tok, tbl):
    out = []
    for n, ty in zip(names, types):
        if n == "p_token":
            out.append(tok)
        elif n == "p_tbl":
            out.append(tbl)
        elif ty == "uuid":
            out.append(str(uuid.uuid4()))
        elif ty == "uuid[]":
            out.append([str(uuid.uuid4())])
        elif ty == "jsonb":
            out.append(json.dumps({"name": TAG} if n == "p_payload" else ({"id": str(uuid.uuid4())} if n == "p_filters" else {})))
        elif ty == "boolean":
            out.append(True)
        elif ty in ("integer", "bigint"):
            out.append(1)
        elif ty.startswith("timestamp"):
            out.append(None)
        else:
            out.append(TAG)
    return out


def _raw(c, fn, names, types, tok, tbl):
    sql = f"select public.{fn}(" + ",".join(f"%s::{ty}" for ty in types) + ")"
    c.execute("savepoint az")
    try:
        r = c.execute(sql, _args(names, types, tok, tbl)).fetchone()[0]
        if isinstance(r, dict) and r.get("ok") is False:
            return "R:" + str(r.get("reason"))
        return "OK"
    except Exception as e:  # noqa: BLE001
        m = str(e).split("\n")[0]
        st_ = getattr(e, "sqlstate", None)
        return (f"P:{m}" if st_ == "P0001" or m.startswith(("unauthorized", "forbidden")) else f"E:{st_}")
    finally:
        c.execute("rollback to savepoint az")


def _cat(raw):
    if raw in ("R:unauthorized", "P:unauthorized") or raw.startswith("P:unauthorized"):
        return "U"
    if raw in ("R:forbidden",) or raw.startswith("P:forbidden"):
        return "F"
    if raw == "E:42501":
        return "D"
    if raw.startswith("P:ไม่อนุญาตให้"):
        return "T"
    return "G" if raw in VALIDATION else "?" + raw


def _fns(c):
    rows = q(c, """select p.proname, coalesce(array_to_string(p.proargnames, ','), ''), oidvectortypes(p.proargtypes)
                   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'authz\\_%%' order by 1""")
    return [(n, a.split(","), [t.strip() for t in ty.split(",")]) for n, a, ty in rows]


def _tokens(c):
    tok = {"none": None, "bogus": str(uuid.uuid4())}
    for k in COLS[2:]:
        role = k if k in ROLES else "admin"
        e = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest az', %s, %s, 'x') returning id",
                (f"{TAG}-{k}", role, k != "disabled"))
        tok[k] = str(one(c, "insert into sessions(employee_id, role) values(%s, %s) returning token", (e, role)))
    c.execute("update sessions set superseded_at = now() where token = %s", (tok["superseded"],))
    c.execute("update sessions set expires_at = now() - interval '1 minute' where token = %s", (tok["expired"],))
    return tok


def _expect(fn, tbl):
    if fn in GENERIC:
        mn = TABLE_MIN.get((tbl, GENERIC[fn]))
        if mn is None:
            return ["T"] * len(COLS)
        sup = dis = "G"                                       # #15: ตารางทั่วไปใช้ _require → ถูกแทน / บัญชีปิด ผ่าน
    else:
        mn, sup, dis = SPEC[fn]
    return ["U", "U", "U", sup, dis] + ["G" if RANK[r] >= RANK[mn] else "F" for r in ROLES]


def test_az_001_function_list_matches_rights_table(db):
    """รายชื่อ authz_* ในฐาน = SPEC ∪ GENERIC พอดี (ตัวใหม่ / หายไป → ตก ต้องเพิ่มสิทธิ์ในตารางก่อน) · ทุกตัว anon เรียกได้ (เว็บเรียกผ่าน anon)"""
    names = {n for n, _, _ in _fns(db)}
    assert names == set(SPEC) | set(GENERIC), (sorted(names - set(SPEC) - set(GENERIC)), sorted(set(SPEC) | set(GENERIC) - names))
    no_anon = q(db, """select proname from pg_proc where pronamespace = 'public'::regnamespace and proname like 'authz\\_%%'
                       and not has_function_privilege('anon', oid, 'execute')""")
    assert no_anon == []


def test_az_002_table_rights_locked(db):
    """_perm ของทุกตารางใน public = TABLE_MIN (เพิ่ม / เปลี่ยนสิทธิ์ตาราง → ตก ต้องแก้ตารางในเทสพร้อมกัน)"""
    tabs = [r[0] for r in q(db, "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")]
    got = {(t, a): one(db, "select public._perm(%s, %s)", (t, a)) for t in tabs for a in ("insert", "update", "delete")}
    assert {k: v for k, v in got.items() if v} == TABLE_MIN
    assert {r: one(db, "select public._rank(%s)", (r,)) for r in ROLES} == RANK


@pytest.mark.negative
def test_az_003_role_matrix(db):
    """ทุก authz_* × ทุกตาราง (ตัวทั่วไป) × 9 ผู้เรียก ในฐานะ anon · ทรานแซกชันเดียว rollback · ไม่มีอะไรค้าง"""
    tabs = [r[0] for r in q(db, "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1")]
    bad, n = [], 0
    with _txn() as c:
        tok = _tokens(c)
        c.execute("set local role anon")
        for fn, names, types in _fns(c):
            for tbl in (tabs if fn in GENERIC else [None]):
                raws = [_raw(c, fn, names, types, tok[k], tbl) for k in COLS]
                got, exp = [_cat(r) for r in raws], _expect(fn, tbl)
                n += 1
                if got != exp:
                    bad.append((fn, tbl, [f"{k}:{g}≠{e}({r})" for k, g, e, r in zip(COLS, got, exp, raws) if g != e]))
        c.rollback()
    assert n > 200 and bad == [], bad
    assert one(db, "select count(*) from employees where code like %s", (f"{TAG}%",)) == 0


def test_az_004_list_multi_session_ids_only(db):
    """authz_list_multi_session ที่ operator เรียกได้: คืนแค่ id พนักงานที่เปิดหลายเครื่อง (ไม่มีชื่อ / session / token)
       = สิ่งที่ anon อ่านจากตาราง employees ได้อยู่แล้ว → ไม่ได้เปิดข้อมูลเพิ่ม"""
    with _txn() as c:
        m = str(one(c, "insert into employees(code, name, role, active, password_hash, multi_session) values(%s, 'pytest az', 'office', true, 'x', true) returning id",
                    (f"{TAG}-MULTI",)))
        ms = str(one(c, "insert into sessions(employee_id, role) values(%s, 'office') returning token", (m,)))
        oe = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest az', 'operator', true, 'x') returning id", (f"{TAG}-OP",))
        op = str(one(c, "insert into sessions(employee_id, role) values(%s, 'operator') returning token", (oe,)))
        c.execute("set local role anon")
        r = one(c, "select public.authz_list_multi_session(%s)", (op,))
        visible = {x[0] for x in q(c, "select id::text from employees where multi_session")}
        c.rollback()
    ids = r.get("ids", r) if isinstance(r, dict) else r
    assert isinstance(ids, list) and all(isinstance(x, str) for x in ids), r
    assert m in ids and set(ids) == visible
    assert ms not in json.dumps(r) and op not in json.dumps(r)
    if isinstance(r, dict):
        assert set(r) <= {"ok", "ids"}, r


def test_sm_999_no_test_files_left(db):
    """ท้ายไฟล์: ทั้ง Storage ไม่มีไฟล์ทดสอบ PYT- ค้าง · ไม่มีตั๋ว / พนักงานทดสอบค้าง"""
    assert one(db, "select count(*) from storage.objects where name like 'PYT-%%' or name like '%%/PYT-%%'") == 0
    assert one(db, "select count(*) from employees where code like 'PYT-TK-%%' or code like 'PYT-AZ%%'") == 0
    assert one(db, "select count(*) from upload_tickets t join employees e on e.id = t.employee_id where e.code like 'PYT-%%'") == 0

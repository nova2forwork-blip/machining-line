"""ไฟล์ 47 — ตั๋วอัปโหลด (รูปแพ็ก / PDF แบบ) ผูกกับ session · ตั๋วรูปแพ็กตรวจบัญชีเปิด · PDF เขียน / ลบ เฉพาะ admin / office / supervisor
(correction-log 16 · เจอจากการยิงเช็ก #7 ข้อ 5)

เดิม: S1 ตั๋วรูปแพ็กไม่ดูบัญชีเปิด · S2 ตั๋วไม่ผูก session (ออกจากระบบ / ถูกบังคับออก / เปลี่ยนรหัส แล้วตั๋วยังใช้ได้ 20 นาที)
      S3 operator อัป / ลบ PDF แบบได้
ตอนนี้: ยิงผ่านเส้นทางจริงของแอป (เว็บ 5173 หรือ Kong ในเครื่อง → /storage/v1 · anon key · X-Client-Info "mls-ticket=<ตั๋ว>")
ไฟล์ทดสอบชื่อขึ้นต้น PYT-TK- · ลบด้วย service key ใน finally ทุกครั้ง (Storage rollback ไม่ได้) · ข้อสุดท้ายตรวจว่าไม่มีไฟล์ / แถวค้าง
"""
import hashlib
import json
import os
import re
import subprocess
import urllib.request
import uuid
from urllib.error import HTTPError

import psycopg
import pytest

from conftest import DSN, PREFIX, g3_check_ok, one, q
from test_30_multi_station import _OPEN, _anon, api  # noqa: F401
from test_59a_revert_produced import ROOT, _txn

pytestmark = pytest.mark.db
FILE47 = "migration-upload-ticket-session-2026-12-16.sql"
ROLLBACK = "rollback-upload-ticket-session.sql"
FNS = ("packing_upload_ticket", "release_pdf_ticket", "_upload_ticket_ok", "_release_pdf_ticket_ok")
NEW_FNS = ("_release_pdf_ticket_role", "_release_pdf_write_ok")
SIGS = {"packing_upload_ticket": "p_token text", "release_pdf_ticket": "p_token text", "_upload_ticket_ok": "p_bucket text, p_name text",
        "_release_pdf_ticket_ok": "", "_release_pdf_ticket_role": "", "_release_pdf_write_ok": ""}
OLD = {"packing_upload_ticket": "d867d19891ddb1e714b0bed126ba9bbe",     # ตัวฐานจริง (ก่อนชุด 3 · ตัด CR)
       "release_pdf_ticket": "d0ea8ebb8230097283e8986af4853cc8",
       "_upload_ticket_ok": "584163655fa25b294513b53c50c19dba",
       "_release_pdf_ticket_ok": "3fb58e5eadfe5814645aa54fd8be1eed"}
POLS = ("mls release-pdfs office insert", "mls release-pdfs office update", "mls release-pdfs office delete")
TAG = f"{PREFIX}TK-"
PDF = b"%PDF-1.4\n%%EOF\n"
JPG = b"\xff\xd8\xff\xe0" + b"0" * 64 + b"\xff\xd9"


def _read(name):
    return open(os.path.join(ROOT, name), encoding="utf-8").read().replace("\r\n", "\n")


def _body(name):
    return _read(name).replace("\nbegin;", "\n").replace("\ncommit;", "\n")


def _md5s(c):
    return dict(q(c, "select proname, md5(replace(prosrc, chr(13), '')) from pg_proc "
                     "where pronamespace = 'public'::regnamespace and proname = any(%s)", (list(FNS + NEW_FNS),)))


def _new_md5s():
    chk = _read("go-live-3-check.sql")
    return {f: re.search(r"\('fn', '%s\(%s\)', '([0-9a-f]{32})'\)" % (re.escape(f), re.escape(SIGS[f])), chk).group(1) for f in FNS + NEW_FNS}


_SRV = {}


def _service_key():
    if "k" not in _SRV:
        try:
            out = subprocess.run("npx --no-install supabase status -o env", shell=True, capture_output=True, text=True, timeout=90, cwd=ROOT).stdout
            _SRV["k"] = next((ln.split("=", 1)[1].strip().strip('"') for ln in out.splitlines() if ln.startswith("SERVICE_ROLE_KEY=")), None)
        except Exception:  # noqa: BLE001
            _SRV["k"] = None
    return _SRV["k"]


class St:
    """เรียก Storage แบบที่แอปเรียก (anon key + X-Client-Info ต่อท้าย mls-ticket=) · จดทุกไฟล์ที่ลองอัปไว้ลบตอนจบ"""

    def __init__(self, base):
        self.base, self.anon, self.srv = base, _anon(), _service_key()
        self.made = set()

    def call(self, method, path, body=None, ticket=None, ctype="application/pdf", key=None, hdr=None):
        key = key or self.anon
        h = {"apikey": key, "Authorization": f"Bearer {key}", "Accept-Encoding": "identity",
             "X-Client-Info": "supabase-js-web/2" + (f" mls-ticket={ticket}" if ticket else "")}
        if body is not None:
            h["Content-Type"] = ctype
        h.update(hdr or {})
        req = urllib.request.Request(f"{self.base}/storage/v1/{path}", data=body, method=method, headers=h)
        try:
            with _OPEN.open(req, timeout=30) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except HTTPError as e:
            return e.code, e.read().decode("utf-8", "replace")

    def up(self, bucket, name, ticket=None, upsert=False):
        self.made.add((bucket, name))
        body, ct = (PDF, "application/pdf") if bucket == "release-pdfs" else (JPG, "image/jpeg")
        return self.call("POST", f"object/{bucket}/{name}", body, ticket, ct, hdr={"x-upsert": "true"} if upsert else None)[0]

    def get(self, bucket, name, ticket=None):
        return self.call("GET", f"object/{bucket}/{name}", ticket=ticket)[0]

    def rm(self, bucket, name, ticket=None):
        s, t = self.call("DELETE", f"object/{bucket}", json.dumps({"prefixes": [name]}).encode(), ticket, "application/json")
        return len(json.loads(t)) if s == 200 else -s           # จำนวนไฟล์ที่ลบได้จริง (RLS กัน = 0)

    def cleanup(self):
        for b, n in sorted(self.made):
            self.call("DELETE", f"object/{b}", json.dumps({"prefixes": [n]}).encode(), key=self.srv, ctype="application/json")


@pytest.fixture()
def st(api):
    s = St(api.base)
    if not s.anon or not s.srv:
        pytest.skip("ไม่มี anon / service key ในเครื่อง — ลบไฟล์ทดสอบออกจาก Storage ไม่ได้ จึงไม่ยิงจริง")
    c = psycopg.connect(DSN, autocommit=True)
    s.c, s.code = c, f"{TAG}{uuid.uuid4().hex[:6].upper()}"
    try:
        yield s
    finally:
        s.cleanup()
        like = s.code + "%"
        c.execute("delete from upload_tickets where employee_id in (select id from employees where code like %s)", (like,))
        c.execute("delete from sessions where employee_id in (select id from employees where code like %s)", (like,))
        c.execute("delete from employees where code like %s", (like,))
        left = one(c, "select count(*) from storage.objects where name like %s or name like %s", (like, f"%/{like}"))
        c.close()
        assert left == 0, "ไฟล์ทดสอบค้างใน Storage"


def _emp(s, role, tag, multi=False, machine=False):
    mid = one(s.c, "select id from machines order by code limit 1") if machine else None
    return one(s.c, """insert into employees(code, name, role, active, password_hash, multi_session, machine_id)
                       values(%s, 'pytest tk', %s, true, encode(digest('pw-old', 'sha256'), 'hex'), %s, %s) returning id""",
               (f"{s.code}-{tag}", role, multi, mid))


def _sess(s, emp, role):
    return str(one(s.c, "insert into sessions(employee_id, role) values(%s, %s) returning token", (emp, role)))


def _tk(s, fn, tok):
    return one(s.c, f"select public.{fn}(%s)", (tok,))


def _pdf(s, n):
    return f"{s.code}/{n}.pdf"


def _jpg(s, ticket, n):
    return f"{ticket}/{s.code}-{n}.jpg"


@pytest.mark.negative
def test_tk_001_disabled_account_packing_ticket(st):
    """S1: ตั๋วรูปแพ็กที่ได้มาก่อนปิดบัญชี อัปไม่ได้ทันที · ปิดอยู่ขอตั๋วใหม่ไม่ได้
       · หลัง sec2 (#15): trigger ปิดบัญชีลบตั๋ว + ตัด session → เปิดบัญชีคืนแล้วตั๋ว / token เดิมไม่ฟื้น ต้องล็อกอินใหม่"""
    e = _emp(st, "operator", "DIS")
    t = _sess(st, e, "operator")
    P = _tk(st, "packing_upload_ticket", t)["ticket"]
    assert st.up("packing-photos", _jpg(st, P, "a"), ) == 200
    st.c.execute("update employees set active = false where id = %s", (e,))
    assert st.up("packing-photos", _jpg(st, P, "b")) == 400
    assert _tk(st, "packing_upload_ticket", t) == {"ok": False, "reason": "unauthorized"}
    assert _tk(st, "release_pdf_ticket", t) == {"ok": False, "reason": "unauthorized"}
    assert one(st.c, "select count(*) from upload_tickets where employee_id = %s", (e,)) == 0
    st.c.execute("update employees set active = true where id = %s", (e,))
    assert st.up("packing-photos", _jpg(st, P, "c")) == 400
    assert _tk(st, "packing_upload_ticket", t) == {"ok": False, "reason": "unauthorized"}
    P2 = _tk(st, "packing_upload_ticket", _sess(st, e, "operator"))["ticket"]
    assert st.up("packing-photos", _jpg(st, P2, "d")) == 200


@pytest.mark.negative
def test_tk_002_logout_cuts_only_that_session(st, api):
    """S2 ออกจากระบบ (RPC logout ผ่านเว็บ): ตั๋วของ session นั้นใช้ไม่ได้ทันที · บัญชีออฟฟิศเปิดหลายเครื่อง เครื่องอื่นยังใช้ตั๋วเดิมได้"""
    e = _emp(st, "office", "MUL", multi=True)
    s1, s2 = _sess(st, e, "office"), _sess(st, e, "office")
    T1, T2 = _tk(st, "release_pdf_ticket", s1)["ticket"], _tk(st, "release_pdf_ticket", s2)["ticket"]
    P1, P2 = _tk(st, "packing_upload_ticket", s1)["ticket"], _tk(st, "packing_upload_ticket", s2)["ticket"]
    assert st.up("release-pdfs", _pdf(st, "m0"), T1) == 200
    api("logout", {"p_token": s1})
    assert one(st.c, "select count(*) from sessions where token::text = %s", (s1,)) == 0
    assert st.up("release-pdfs", _pdf(st, "m1"), T1) == 400 and st.get("release-pdfs", _pdf(st, "m0"), T1) == 400
    assert st.up("packing-photos", _jpg(st, P1, "m1")) == 400
    assert st.up("release-pdfs", _pdf(st, "m2"), T2) == 200 and st.get("release-pdfs", _pdf(st, "m0"), T2) == 200
    assert st.up("packing-photos", _jpg(st, P2, "m2")) == 200
    assert _tk(st, "release_pdf_ticket", s1) == {"ok": False, "reason": "unauthorized"}


@pytest.mark.negative
def test_tk_003_force_logout(st):
    """S2 ถูกบังคับออก (authz_force_logout ของ admin = ถูกแทน): ตั๋วเดิมทั้ง 2 แบบใช้ไม่ได้ · ขอตั๋วใหม่ไม่ได้"""
    a = _sess(st, _emp(st, "admin", "ADM"), "admin")
    e = _emp(st, "office", "KIK")
    t = _sess(st, e, "office")
    T, P = _tk(st, "release_pdf_ticket", t)["ticket"], _tk(st, "packing_upload_ticket", t)["ticket"]
    assert st.up("release-pdfs", _pdf(st, "k0"), T) == 200
    r = one(st.c, "select public.authz_force_logout(%s, md5(%s))", (a, t))
    assert r == {"ok": True, "kicked": 1}
    assert st.up("release-pdfs", _pdf(st, "k1"), T) == 400 and st.get("release-pdfs", _pdf(st, "k0"), T) == 400
    assert st.up("packing-photos", _jpg(st, P, "k")) == 400
    for fn in ("release_pdf_ticket", "packing_upload_ticket"):
        assert _tk(st, fn, t) == {"ok": False, "reason": "unauthorized"}, fn


@pytest.mark.negative
def test_tk_004_change_password_cuts_other_sessions(st):
    """S2 เปลี่ยนรหัส (ไฟล์ 43 ตัด session อื่น): ตั๋วของ session อื่นใช้ไม่ได้ · ตั๋วของเครื่องที่เปลี่ยนรหัสใช้ต่อได้"""
    e = _emp(st, "office", "PWD")
    c1, c2 = _sess(st, e, "office"), _sess(st, e, "office")
    T1, T2 = _tk(st, "release_pdf_ticket", c1)["ticket"], _tk(st, "release_pdf_ticket", c2)["ticket"]
    P2 = _tk(st, "packing_upload_ticket", c2)["ticket"]
    r = one(st.c, "select public.change_my_password(%s, 'pw-old', 'pw-new-1')", (c1,))
    assert r == {"ok": True, "signed_out": 1}
    assert st.up("release-pdfs", _pdf(st, "c2"), T2) == 400 and st.up("packing-photos", _jpg(st, P2, "c2")) == 400
    assert st.up("release-pdfs", _pdf(st, "c1"), T1) == 200


@pytest.mark.negative
def test_tk_005_superseded_machine_session(st):
    """ถูกแทน (บัญชีเครื่องล็อกอินแท็บเล็ตใหม่ · trigger 1 เครื่อง 1 session): ตั๋วรูปแพ็กของแท็บเล็ตเดิมใช้ไม่ได้ · ขอใหม่ไม่ได้ · แท็บเล็ตใหม่ได้"""
    e = _emp(st, "operator", "MAC", machine=True)
    old = _sess(st, e, "operator")
    P = _tk(st, "packing_upload_ticket", old)["ticket"]
    new = _sess(st, e, "operator")
    assert one(st.c, "select superseded_at is not null from sessions where token::text = %s", (old,))
    assert st.up("packing-photos", _jpg(st, P, "o")) == 400
    assert _tk(st, "packing_upload_ticket", old) == {"ok": False, "reason": "unauthorized"}
    Pn = _tk(st, "packing_upload_ticket", new)["ticket"]
    assert st.up("packing-photos", _jpg(st, Pn, "n")) == 200


@pytest.mark.negative
def test_tk_006_pdf_write_office_only(st):
    """S3: operator อ่าน PDF ได้ (ตั๋วเดิม) แต่อัป / เขียนทับ / ย้าย / คัดลอก / ลบ ไม่ได้ · office / supervisor / admin ทำได้ครบ
       ลด role ระหว่างตั๋วยังไม่หมดอายุ → เขียนไม่ได้ทันที (ดู role ปัจจุบันของพนักงาน)"""
    tok = {r: _sess(st, _emp(st, r, r[:3].upper()), r) for r in ("admin", "office", "supervisor", "operator")}
    T = {r: _tk(st, "release_pdf_ticket", t)["ticket"] for r, t in tok.items()}
    base = _pdf(st, "base")
    assert st.up("release-pdfs", base, T["admin"]) == 200
    o = T["operator"]
    assert st.get("release-pdfs", base, o) == 200
    assert st.up("release-pdfs", _pdf(st, "op"), o) == 400
    assert st.up("release-pdfs", base, o, upsert=True) == 400
    assert st.call("PUT", f"object/release-pdfs/{base}", PDF, o)[0] == 400
    st.made.update({("release-pdfs", _pdf(st, "cp")), ("release-pdfs", _pdf(st, "mv"))})    # จดก่อนยิง: ถ้าหลุดผ่านต้องลบได้
    assert st.call("POST", "object/copy", json.dumps({"bucketId": "release-pdfs", "sourceKey": base, "destinationKey": _pdf(st, "cp")}).encode(), o, "application/json")[0] == 400
    assert st.call("POST", "object/move", json.dumps({"bucketId": "release-pdfs", "sourceKey": base, "destinationKey": _pdf(st, "mv")}).encode(), o, "application/json")[0] == 400
    assert st.rm("release-pdfs", base, o) == 0 and st.get("release-pdfs", base, T["admin"]) == 200
    for r in ("office", "supervisor", "admin"):
        n = _pdf(st, r)
        assert st.up("release-pdfs", n, T[r]) == 200, r
        assert st.up("release-pdfs", n, T[r], upsert=True) == 200, r
        assert st.rm("release-pdfs", n, T[r]) == 1, r
    e_off = one(st.c, "select employee_id from sessions where token::text = %s", (tok["office"],))
    st.c.execute("update employees set role = 'operator' where id = %s", (e_off,))
    assert st.up("release-pdfs", _pdf(st, "dm"), T["office"]) == 400 and st.get("release-pdfs", base, T["office"]) == 200


@pytest.mark.negative
def test_tk_007_legacy_ticket_without_session(st):
    """ตั๋วที่ออกก่อนรันไฟล์ 47 (session_token ว่าง): ใช้ต่อได้จนหมดอายุถ้าบัญชีเปิด (เว็บที่เปิดค้างไม่สะดุดตอนขึ้นจริง) · บัญชีปิด / หมดอายุ = ไม่ได้"""
    e = _emp(st, "office", "LEG")
    Lp = one(st.c, "insert into upload_tickets(employee_id, bucket, expires_at) values(%s, 'packing-photos', now() + interval '5 min') returning id", (e,))
    Lr = one(st.c, "insert into upload_tickets(employee_id, bucket, expires_at) values(%s, 'release-pdfs', now() + interval '5 min') returning id", (e,))
    assert st.up("packing-photos", _jpg(st, Lp, "a")) == 200 and st.up("release-pdfs", _pdf(st, "la"), Lr) == 200
    st.c.execute("update employees set active = false where id = %s", (e,))
    assert st.up("packing-photos", _jpg(st, Lp, "b")) == 400 and st.up("release-pdfs", _pdf(st, "lb"), Lr) == 400
    st.c.execute("update employees set active = true where id = %s", (e,))
    st.c.execute("update upload_tickets set expires_at = now() - interval '1 second' where id in (%s, %s)", (Lp, Lr))
    assert st.up("packing-photos", _jpg(st, Lp, "c")) == 400 and st.up("release-pdfs", _pdf(st, "lc"), Lr) == 400


def test_tk_008_issuers_record_session(db):
    """ตัวออกตั๋วบันทึก session_token = token ที่ขอ · ผลตอบเหมือนเดิม (ok / ticket / expires_at ≈ 20 นาที)"""
    with _txn() as c:
        e = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest tk', 'office', true, 'x') returning id", (f"{TAG}ISS",))
        t = str(one(c, "insert into sessions(employee_id, role) values(%s, 'office') returning token", (e,)))
        for fn, b in (("packing_upload_ticket", "packing-photos"), ("release_pdf_ticket", "release-pdfs")):
            r = one(c, f"select public.{fn}(%s)", (t,))
            assert set(r) == {"ok", "ticket", "expires_at"} and r["ok"] is True, fn
            row = q(c, "select bucket, session_token::text, employee_id, round(extract(epoch from expires_at - now()) / 60) from upload_tickets where id = %s", (r["ticket"],))[0]
            assert row == (b, t, e, 20), (fn, row)
            assert one(c, f"select public.{fn}(%s)", ("not-a-uuid",)) == {"ok": False, "reason": "unauthorized"}
        c.rollback()


def test_tk_009_rollback_rerun_restores_old(db):
    """ในทรานแซกชัน: ไฟล์ 47 รันซ้ำได้ · ไฟล์ถอยรัน 2 รอบ → 4 ฟังก์ชันกลับเป็นตัวฐานจริง · policy / ฟังก์ชันใหม่ / คอลัมน์ หายครบ
       ตัวเดิม: ตั๋วรูปแพ็กของบัญชีปิดผ่าน (สิ่งที่ไฟล์ 47 แก้)"""
    rb = _body(ROLLBACK)
    assert _read(ROLLBACK).count("\nbegin;") == 1 and _read(ROLLBACK).count("\ncommit;") == 1
    outside = re.sub(r"(?s)\$function\$.*?\$function\$", "", rb)
    assert not re.search(r"(?im)^\s*(delete|truncate|update|insert|grant|revoke)\b", outside)
    assert {x.strip() for x in re.findall(r"(?im)^[ \t]*(?:alter|drop)\b[^;]*", outside)} == {
        *(f'drop policy if exists "{p}" on storage.objects' for p in POLS),
        "drop function if exists public._release_pdf_write_ok()", "drop function if exists public._release_pdf_ticket_role()",
        "alter table public.upload_tickets drop column if exists session_token"}
    new = _new_md5s()
    with _txn() as c:
        c.execute(_body(FILE47))
        c.execute(_body(FILE47))
        a = _md5s(c)
        c.execute(rb)
        c.execute(rb)
        b = _md5s(c)
        pols = one(c, "select count(*) from pg_policies where schemaname = 'storage' and policyname = any(%s)", (list(POLS),))
        col = one(c, "select count(*) from information_schema.columns where table_name = 'upload_tickets' and column_name = 'session_token'")
        e = one(c, "insert into employees(code, name, role, active, password_hash) values(%s, 'pytest tk', 'operator', false, 'x') returning id", (f"{TAG}RB",))
        tk = one(c, "insert into upload_tickets(employee_id, bucket, expires_at) values(%s, 'packing-photos', now() + interval '5 min') returning id", (e,))
        old_ok = one(c, "select public._upload_ticket_ok('packing-photos', %s)", (f"{tk}/x.jpg",))
        c.execute(_body("go-live-sec-rollback.sql"))          # ลำดับที่ถูก: ไฟล์ 47 ก่อน แล้วค่อยถอย go-live-sec → ไม่มี policy mls ของ PDF ค้าง
        mls_ok = one(c, "select count(*) from pg_policies where schemaname = 'storage' and policyname like 'mls release-pdfs%%'")
        c.rollback()
    with _txn() as c:                                       # กลับลำดับ: policy เขียน PDF ค้าง (ที่ GO-LIVE-LOCAL.md เตือน) · รันไฟล์ 47 ตามทีหลังแล้วหาย
        c.execute(_body("go-live-sec-rollback.sql"))
        stuck = one(c, "select count(*) from pg_policies where schemaname = 'storage' and policyname = any(%s)", (list(POLS),))
        c.execute(rb)
        fixed = one(c, "select count(*) from pg_policies where schemaname = 'storage' and policyname like 'mls release-pdfs%%'")
        c.rollback()
    assert a == new and b == OLD, (a, b)
    assert pols == 0 and col == 0 and old_ok is True
    assert (mls_ok, stuck, fixed) == (0, 3, 0)
    assert "rollback-upload-ticket-session.sql` ก่อน" in _read("GO-LIVE-LOCAL.md")
    assert _md5s(db) == new


def test_tk_010_rollback_body_matches_production():
    """เนื้อโค้ดในไฟล์ถอย = ตัวฐานจริง: รูปแพ็ก 2 ตัวเทียบ .sim/prod-dump (ถ้ามี) · PDF 2 ตัวเทียบ go-live-sec.sql (ขึ้นหลัง dump) · md5 = OLD"""
    rb = _read(ROLLBACK)
    dump = os.path.join(ROOT, ".sim", "prod-dump", "schema.sql")
    d = open(dump, encoding="utf-8").read().replace("\r\n", "\n") if os.path.exists(dump) else None
    sec = _read("go-live-sec.sql")
    for f in FNS:
        m = re.search(r"(?s)CREATE OR REPLACE FUNCTION public\.%s\(.*?AS \$function\$(.*?)\$function\$" % re.escape(f), rb)
        assert m and hashlib.md5(m.group(1).encode()).hexdigest() == OLD[f], f
        if f in ("release_pdf_ticket", "_release_pdf_ticket_ok"):
            mm = re.search(r"(?s)create or replace function public\.%s\(.*?as \$\$(.*?)\$\$;" % re.escape(f), sec)
            assert mm and mm.group(1) == m.group(1), f
        elif d is not None:
            mm = re.search(r'CREATE OR REPLACE FUNCTION "public"\."%s"\([^$]*?AS \$\$(.*?)\$\$;' % re.escape(f), d, re.S)
            assert mm and mm.group(1) == m.group(1), f


def test_tk_011_checks_and_grants(db):
    """go-live-3-check ครบ (รวมแถวไฟล์ 47 · หลัง sec2 ยอมเฉพาะตัวที่ sec2 แทน) · go-live-sec-check ยัง 8/8 · ตัวช่วยภายใน anon เรียกไม่ได้ · ตัวที่ policy เรียก anon เรียกได้"""
    assert g3_check_ok(db)
    sec = db.execute(_read("go-live-sec-check.sql")).fetchall()
    assert [r[1] for r in sec] == ["✓"] * 8 + ["✓ ครบ 8/8"], sec
    chk = _read("go-live-3-check.sql")
    for p in POLS:
        assert f"('pol', '{p}'," in chk, p
    assert "('col', 'upload_tickets.session_token', null)" in chk
    assert one(db, "select has_function_privilege('anon', 'public._release_pdf_ticket_role()', 'execute')") is False
    for sig in ("_release_pdf_write_ok()", "_release_pdf_ticket_ok()", "_upload_ticket_ok(text,text)", "packing_upload_ticket(text)", "release_pdf_ticket(text)"):
        assert one(db, "select has_function_privilege('anon', %s::regprocedure, 'execute')", (f"public.{sig}",)), sig
    rows = q(db, "select policyname, permissive, cmd, roles::text from pg_policies where schemaname = 'storage' and policyname = any(%s) order by 1", (list(POLS),))
    assert [(r[1], r[2], r[3]) for r in rows] == [("RESTRICTIVE", "DELETE", "{anon,authenticated}"), ("RESTRICTIVE", "INSERT", "{anon,authenticated}"),
                                                    ("RESTRICTIVE", "UPDATE", "{anon,authenticated}")]


def test_tk_012_web_keys_packing_ticket_by_token():
    """เว็บ: ตั๋วรูปแพ็กที่จำไว้ผูกกับ token (เปลี่ยนคน / ล็อกอินใหม่ = ขอใหม่) เหมือนตั๋ว PDF"""
    src = _read("src/supabase.js")
    fn = src[src.index("async function packingUploadTicket()"):src.index("export async function uploadPackingPhoto")]
    assert "_upTk.tk === tk" in fn and "{ p_token: tk }" in fn and "id: data.ticket, tk," in fn


def test_tk_013_no_leftovers(db):
    like = f"{TAG}%"
    assert one(db, "select count(*) from employees where code like %s", (like,)) == 0
    assert one(db, "select count(*) from storage.objects where name like %s or name like %s", (like, f"%/{like}")) == 0
    assert one(db, "select count(*) from upload_tickets t left join employees e on e.id = t.employee_id where e.id is null and t.employee_id is not null") == 0

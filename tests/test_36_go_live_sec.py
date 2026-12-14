"""แพตช์ความปลอดภัยไฟล์แบบ PDF (go-live-sec) — 2026-12-14

ชุด 1 เปิด bucket release-pdfs ให้ anon ดู / อัปโหลด / เขียนทับ / ลบ ได้ทั้ง bucket (anon key อยู่ในโค้ดเว็บ)
แก้: ตั๋วจาก RPC release_pdf_ticket (ต้องล็อกอิน) + เว็บแนบตั๋วใน X-Client-Info + policy RESTRICTIVE ทุกคำสั่ง
เทสนี้กันไม่ให้ใครถอดชิ้นใดชิ้นหนึ่งออกโดยไม่รู้ตัว (การทำงานจริงทดสอบกับ Storage ในเครื่องแล้ว — ดู GO-LIVE.md)
"""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
R = pytest.mark.regression


def _read(name):
    return (ROOT / name).read_text(encoding="utf-8")


def _sql_code(name):
    """ตัดคอมเมนต์ -- ออก (ไว้ดูเฉพาะคำสั่งจริง)"""
    return "\n".join(re.sub(r"--.*", "", ln) for ln in _read(name).split("\n")).lower()


@R
def test_sec_001_one_transaction_and_guard():
    """TC-SEC-001 go-live-sec.sql เป็น transaction เดียว และหยุดถ้ายังไม่ได้รันชุด 1+2"""
    code = _sql_code("go-live-sec.sql")
    assert len(re.findall(r"^\s*begin\s*;", code, re.M)) == 1 and len(re.findall(r"^\s*commit\s*;", code, re.M)) == 1
    assert "raise exception" in code and "release-pdfs" in code and "upload_tickets" in code


@R
def test_sec_002_restrictive_policy_all_commands():
    """TC-SEC-002 policy ต้องเป็น RESTRICTIVE ครอบทุกคำสั่ง (list / ดู / อัปโหลด / copy / ทับ / ลบ)
    ถ้าเป็น permissive จะถูก OR กับ policy เปิดโล่งของชุด 1 แล้วไม่กันอะไรเลย"""
    code = re.sub(r"\s+", " ", _sql_code("go-live-sec.sql"))
    m = re.search(r'create policy "mls release-pdfs need ticket" on storage\.objects (.*?);', code)
    assert m, "ไม่มี policy mls release-pdfs need ticket"
    body = m.group(1)
    assert "as restrictive" in body and "for all" in body and "to anon, authenticated" in body
    assert body.count("public._release_pdf_ticket_ok()") == 2, "ต้องมีทั้ง using และ with check"
    assert "bucket_id <> 'release-pdfs' or" in body, "ต้องไม่กระทบ bucket อื่น (รูปแพ็ก)"


@R
def test_sec_003_tickets_hidden_and_bucket_limited():
    """TC-SEC-003 ตารางตั๋วปิดจาก anon · bucket รับเฉพาะ PDF ≤ 50 MB · ตั๋วผูก bucket + หมดอายุ + พนักงาน active"""
    code = re.sub(r"\s+", " ", _sql_code("go-live-sec.sql"))
    assert "revoke all on table public.upload_tickets from anon, authenticated" in code
    assert "allowed_mime_types = array['application/pdf']" in code and "file_size_limit = 52428800" in code
    fn = code[code.index("function public._release_pdf_ticket_ok()"):]
    assert "t.bucket = 'release-pdfs'" in fn and "t.expires_at > now()" in fn and "e.active" in fn
    assert "security definer" in code and "_mls_session_employee(p_token)" in code


@R
def test_sec_004_rollback_and_check_files():
    """TC-SEC-004 มีไฟล์ถอยกลับ (ถอด policy + ฟังก์ชัน + ค่าจำกัด) และไฟล์ตรวจ 8 ข้อ"""
    rb = _sql_code("go-live-sec-rollback.sql")
    assert 'drop policy if exists "mls release-pdfs need ticket"' in rb
    assert "drop function if exists public._release_pdf_ticket_ok()" in rb and "drop function if exists public.release_pdf_ticket(text)" in rb
    assert rb.index("drop policy") < rb.index("drop function"), "ต้องถอด policy ก่อนฟังก์ชันที่มันใช้"
    chk = _read("go-live-sec-check.sql")
    assert len(re.findall(r"^\s*\(\d+, '", chk, re.M)) == 8


@R
def test_sec_005_web_attaches_ticket_only_for_pdfs():
    """TC-SEC-005 เว็บแนบตั๋วใน X-Client-Info เฉพาะคำขอ release-pdfs (รวม copy ที่บอก bucket ใน body)
    และตั๋วผูกกับ token ปัจจุบัน (ออกจากระบบ / เปลี่ยนคน = ไม่ใช้ตั๋วเดิม)"""
    src = _read("src/supabase.js")
    fw = src[src.index("function fetchWithTimeout"):src.index("export const supabase = createClient")]
    assert "withStorageTicket(init).then(go)" in fw
    assert "release-pdfs" in fw and "init.body.includes('\"release-pdfs\"')" in fw
    assert 'supabase.rpc("release_pdf_ticket", { p_token: tk })' in src
    assert '"X-Client-Info"' in src and "mls-ticket=${id}" in src
    assert "_pdfTkFor === tk" in src and "if (!tk || _pdfTkMissing) return null;" in src
    assert "createClient(SUPABASE_URL, SUPABASE_ANON, { global: { fetch: fetchWithTimeout } })" in src

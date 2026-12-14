-- ═══════════════════════════════════════════════════════════════════════════════
-- go-live-sec.sql — แพตช์ความปลอดภัยไฟล์แบบ PDF (bucket release-pdfs) · 2026-12-14
-- ขึ้นพร้อมชุด 1+2 ในรอบเดียว: go-live-1.sql → go-live-2.sql → go-live-sec.sql
-- แอปที่ใช้คู่กัน = tag go-live-sec (= go-live-2 / c37dc79 + commit นี้ commit เดียว)
-- ตรวจหลังรัน: go-live-sec-check.sql · ถอยกลับ: go-live-sec-rollback.sql (ต้องถอยเว็บไป c37dc79 พร้อมกัน)
--
-- ปัญหา: policy ของ bucket release-pdfs จากชุด 1 ไม่ได้บังคับให้ล็อกอิน
-- แก้:
--   1) RPC release_pdf_ticket(p_token) — คนที่ล็อกอินแล้ว (token ถูก) ได้ "ตั๋ว" อายุ 20 นาที (ตาราง upload_tickets)
--   2) เว็บแนบตั๋วต่อท้าย header X-Client-Info ทุกคำขอ Storage ("… mls-ticket=<ตั๋ว>")
--      ใช้ header ตัวนี้เพราะ supabase-js ส่งอยู่แล้วทุกคำขอ = ผ่าน CORS ของ Supabase Cloud แน่นอน
--   3) policy แบบ RESTRICTIVE: ทุกคำสั่งกับ release-pdfs (list / เปิดดู / ดาวน์โหลด / อัปโหลด / copy / เขียนทับ / ลบ)
--      ต้องมีตั๋วที่ยังไม่หมดอายุ — restrictive = AND กับ policy อื่นเสมอ policy เปิดโล่งตัวไหนก็เปิดทางไม่ได้
--   4) bucket รับเฉพาะ application/pdf และไฟล์ละไม่เกิน 50 MB
--   5) ตั๋ว (upload_tickets) ปิดไม่ให้ anon / authenticated อ่านหรือแก้ตรง
-- รันซ้ำได้ · ไม่ลบ / ไม่แก้ไฟล์หรือแถวข้อมูล · ทั้งไฟล์เป็น transaction เดียว (พังตรงไหน = ไม่มีอะไรเปลี่ยน)
-- ═══════════════════════════════════════════════════════════════════════════════
begin;

do $$ begin
  if not exists (select 1 from storage.buckets where id = 'release-pdfs') then
    raise exception 'ยังไม่มี bucket release-pdfs — รัน go-live-1.sql และ go-live-2.sql ก่อน';
  end if;
  if to_regclass('public.upload_tickets') is null then
    raise exception 'ยังไม่มีตาราง upload_tickets — ฐานนี้ไม่ใช่ฐานที่รันชุด 1+2 แล้ว';
  end if;
end $$;

-- ── 5) ตั๋วอ่าน / แก้ได้ผ่านฟังก์ชันเท่านั้น ───────────────────────────────────────────
alter table public.upload_tickets enable row level security;
revoke all on table public.upload_tickets from anon, authenticated;

-- ── 1) ออกตั๋ว (ต้องล็อกอิน) ────────────────────────────────────────────────────────────
create or replace function public.release_pdf_ticket(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_emp public.employees; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at)
  values (v_emp.id, 'release-pdfs', v_exp) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end $$;
revoke all on function public.release_pdf_ticket(text) from public;
grant execute on function public.release_pdf_ticket(text) to anon, authenticated, service_role;

-- ── 3) ตรวจตั๋วจาก header ของคำขอ Storage ─────────────────────────────────────────────
--   อ่าน x-client-info ("supabase-js-web/2.45.0 mls-ticket=<uuid>") หรือ x-mls-ticket · ตั๋วต้องเป็นของ bucket นี้
--   ยังไม่หมดอายุ และพนักงานเจ้าของตั๋วยัง active
create or replace function public._release_pdf_ticket_ok()
returns boolean language plpgsql stable security definer set search_path = public as $$
declare h json; v text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then return false; end;
  if h is null then return false; end if;
  v := coalesce(substring(h->>'x-client-info' from 'mls-ticket=([0-9a-fA-F-]{36})'), h->>'x-mls-ticket');
  if v is null or v !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return false; end if;
  return exists (
    select 1 from public.upload_tickets t join public.employees e on e.id = t.employee_id
     where t.id = v::uuid and t.bucket = 'release-pdfs' and t.expires_at > now() and e.active);
end $$;
revoke all on function public._release_pdf_ticket_ok() from public;
grant execute on function public._release_pdf_ticket_ok() to anon, authenticated, service_role;

drop policy if exists "mls release-pdfs need ticket" on storage.objects;
create policy "mls release-pdfs need ticket" on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id <> 'release-pdfs' or public._release_pdf_ticket_ok())
  with check (bucket_id <> 'release-pdfs' or public._release_pdf_ticket_ok());

-- ── 4) bucket: PDF เท่านั้น · ไฟล์ละ ≤ 50 MB · ไม่ public ──────────────────────────────────
update storage.buckets
   set public = false, allowed_mime_types = array['application/pdf'], file_size_limit = 52428800
 where id = 'release-pdfs';

commit;

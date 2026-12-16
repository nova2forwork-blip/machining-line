-- ═══════════════════════════════════════════════════════════════════════
-- ถอยไฟล์ 47 (migration-upload-ticket-session-2026-12-16.sql) — คืนตัวออก / ตัวตรวจตั๋วอัปโหลดเป็นตัวก่อนชุด 3 (ตัวฐานจริง)
--   ใช้เมื่อ: อัปรูปแพ็ก / เปิด / อัป PDF แบบ ไม่ได้หลังขึ้นชุด 3 และรอแก้ไม่ได้
--   ผล: กลับเป็นแบบเดิม (ตั๋วไม่ผูก session · ตั๋วรูปแพ็กไม่ดูบัญชีเปิด · ทุก role ที่ล็อกอิน อัป / ลบ PDF ได้)
--   ลบ policy "mls release-pdfs office insert / update / delete" · ฟังก์ชัน _release_pdf_write_ok / _release_pdf_ticket_role · คอลัมน์ upload_tickets.session_token
--   ชื่อ / พารามิเตอร์ / สิทธิ์ ของ 4 ฟังก์ชันเดิม คงเดิม · ทรานแซกชันเดียว · รันซ้ำได้ · ไม่แก้ข้อมูล (ทิ้งแค่ค่า session_token ของตั๋วอายุ ≤ 1 วัน)
-- ═══════════════════════════════════════════════════════════════════════
begin;

drop policy if exists "mls release-pdfs office insert" on storage.objects;
drop policy if exists "mls release-pdfs office update" on storage.objects;
drop policy if exists "mls release-pdfs office delete" on storage.objects;
drop function if exists public._release_pdf_write_ok();

CREATE OR REPLACE FUNCTION public.packing_upload_ticket(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp public.employees; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at)
  values (v_emp.id, 'packing-photos', v_exp) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end;
$function$;

CREATE OR REPLACE FUNCTION public.release_pdf_ticket(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp public.employees; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at)
  values (v_emp.id, 'release-pdfs', v_exp) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end $function$;

CREATE OR REPLACE FUNCTION public._upload_ticket_ok(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.upload_tickets t
     where t.bucket = p_bucket
       and t.expires_at > now()
       and t.id::text = split_part(coalesce(p_name, ''), '/', 1)
  );
$function$;

CREATE OR REPLACE FUNCTION public._release_pdf_ticket_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare h json; v text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then return false; end;
  if h is null then return false; end if;
  v := coalesce(substring(h->>'x-client-info' from 'mls-ticket=([0-9a-fA-F-]{36})'), h->>'x-mls-ticket');
  if v is null or v !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return false; end if;
  return exists (
    select 1 from public.upload_tickets t join public.employees e on e.id = t.employee_id
     where t.id = v::uuid and t.bucket = 'release-pdfs' and t.expires_at > now() and e.active);
end $function$;

drop function if exists public._release_pdf_ticket_role();
alter table public.upload_tickets drop column if exists session_token;

commit;

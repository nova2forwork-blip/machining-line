-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-16  ตั๋วอัปโหลด (รูปแพ็ก / PDF แบบ) ผูกกับ session · ตั๋วรูปแพ็กตรวจบัญชีเปิด · PDF เขียน / ลบ เฉพาะออฟฟิศ
--             (เจอจากการยิงเช็ก #7 ข้อ 5 ก่อนเขียน test_61 · ชุด go-live-3 · ไฟล์ที่ 47 · correction-log 16 · ผู้ใช้อนุมัติ 2026-12-16)
--   เดิม: S1 ตั๋วรูปแพ็ก (_upload_ticket_ok) ไม่ดูว่าบัญชียังเปิด → ตั๋วที่ได้ก่อนปิดบัญชี อัปรูปได้จนตั๋วหมดอายุ (20 นาที)
--         S2 ตั๋วทั้ง 2 แบบไม่ผูก session → ออกจากระบบ / ถูกบังคับออก / เปลี่ยนรหัส (ตัด session อื่น) แล้ว ตั๋วเดิมยังใช้ได้จนหมดอายุ
--            และ session ที่ถูกแทนยังขอตั๋วใหม่ได้ (ตัวออกตั๋วใช้ _mls_session_employee ซึ่งไม่ดู superseded_at)
--         S3 ทุก role ขอตั๋ว PDF ได้ → operator ดู / อัปโหลด / ลบ PDF แบบได้ (หน้าเครื่องไม่ใช้ PDF เลย · operator เข้าหน้าออฟฟิศไม่ได้ เด้งไป /station)
--   แก้: upload_tickets + คอลัมน์ session_token (ตั๋วนี้ออกให้ session ไหน)
--        ตัวออกตั๋ว packing_upload_ticket / release_pdf_ticket: session ต้องยังอยู่ · ไม่หมดอายุ · ไม่ถูกแทน · บัญชีเปิด → บันทึก session_token
--        ตัวตรวจตั๋ว _upload_ticket_ok / _release_pdf_ticket_ok: บัญชีเปิด + session ของตั๋วยังใช้ได้ (ยังอยู่ · ไม่หมดอายุ · ไม่ถูกแทน)
--          → ออกจากระบบ (ลบ session) / ถูกบังคับออก / ถูกแทน (superseded) / เปลี่ยนรหัส (ตัด session อื่น) = ตั๋วของ session นั้นใช้ไม่ได้ทันที
--          → ผูกกับ session ไม่ใช่กับคน: บัญชีออฟฟิศที่เปิดหลายเครื่อง (multi_session) ออกจากระบบเครื่องหนึ่ง ตั๋วของเครื่องอื่นยังใช้ได้
--          → ไม่ต้องแก้ logout / authz_force_logout / change_my_password (ไม่ต้องลบตั๋วเอง)
--        PDF เขียน: policy restrictive ใหม่ 3 ตัว (INSERT / UPDATE / DELETE) ต้องเป็นตั๋วของ admin / office / supervisor (role ปัจจุบันของพนักงาน)
--          อ่าน (SELECT / list / signed URL / download) = ทุกคนที่ล็อกอินเหมือนเดิม
--   ตั๋วเก่าที่ออกก่อนรันไฟล์นี้ (session_token ว่าง · อายุ ≤ 20 นาที): ใช้ต่อได้จนหมดอายุ แต่ต้องบัญชีเปิด (เว็บที่เปิดค้างไม่สะดุดตอนขึ้นจริง)
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / ผลตอบ ของ 4 ฟังก์ชันเดิม · policy "mls release-pdfs need ticket" และ policy อื่นเดิมทั้งหมด
--               bucket · go-live-sec-check 8/8 · go-live-2-check (policy release_pdfs_* ยังอยู่)
--   ถอย: rollback-upload-ticket-session.sql (คืน 4 ฟังก์ชันตัวฐานจริง · ลบ policy / ฟังก์ชันใหม่ / คอลัมน์)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล (เพิ่มคอลัมน์ว่าง)
-- ═══════════════════════════════════════════════════════════════════════

alter table public.upload_tickets add column if not exists session_token uuid;

-- ── ตัวออกตั๋ว ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.packing_upload_ticket(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; v_tok uuid; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  -- ★ ไฟล์ 47: session ต้องยังใช้ได้ (ไม่หมดอายุ · ไม่ถูกแทน) + บัญชีเปิด · ตั๋วผูก session
  select s.employee_id, s.token into v_emp, v_tok
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.expires_at > now() and s.superseded_at is null and e.active
   limit 1;
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at, session_token)
  values (v_emp, 'packing-photos', v_exp, v_tok) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end;
$function$;

CREATE OR REPLACE FUNCTION public.release_pdf_ticket(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; v_tok uuid; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  -- ★ ไฟล์ 47: session ต้องยังใช้ได้ (ไม่หมดอายุ · ไม่ถูกแทน) + บัญชีเปิด · ตั๋วผูก session
  --   ทุก role ขอได้ (อ่าน PDF) · เขียน / ลบ ตรวจ role ที่ policy (_release_pdf_write_ok)
  select s.employee_id, s.token into v_emp, v_tok
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.expires_at > now() and s.superseded_at is null and e.active
   limit 1;
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at, session_token)
  values (v_emp, 'release-pdfs', v_exp, v_tok) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end $function$;

-- ── ตัวตรวจตั๋ว ───────────────────────────────────────────────────────────────
--   ตั๋วใช้ได้ = ของ bucket นี้ · ไม่หมดอายุ · บัญชีเจ้าของตั๋วเปิด · session ของตั๋วยังอยู่ ไม่หมดอายุ ไม่ถูกแทน
--   (ตั๋วเก่าก่อนไฟล์นี้ session_token ว่าง → ข้ามข้อ session · หมดอายุเองใน 20 นาที)
CREATE OR REPLACE FUNCTION public._upload_ticket_ok(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.upload_tickets t
      join public.employees e on e.id = t.employee_id
     where t.bucket = p_bucket
       and t.expires_at > now()
       and t.id::text = split_part(coalesce(p_name, ''), '/', 1)
       and e.active
       and (t.session_token is null or exists (
             select 1 from public.sessions s
              where s.token = t.session_token and s.expires_at > now() and s.superseded_at is null))
  );
$function$;

-- role ปัจจุบันของเจ้าของตั๋ว PDF ใน header คำขอนี้ (ตั๋วใช้ไม่ได้ = null) · ใช้ภายในเท่านั้น
CREATE OR REPLACE FUNCTION public._release_pdf_ticket_role()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare h json; v text; r text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then return null; end;
  if h is null then return null; end if;
  v := coalesce(substring(h->>'x-client-info' from 'mls-ticket=([0-9a-fA-F-]{36})'), h->>'x-mls-ticket');
  if v is null or v !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return null; end if;
  select e.role into r
    from public.upload_tickets t join public.employees e on e.id = t.employee_id
   where t.id = v::uuid and t.bucket = 'release-pdfs' and t.expires_at > now() and e.active
     and (t.session_token is null or exists (
           select 1 from public.sessions s
            where s.token = t.session_token and s.expires_at > now() and s.superseded_at is null));
  return r;
end $function$;
revoke all on function public._release_pdf_ticket_role() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public._release_pdf_ticket_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return public._release_pdf_ticket_role() is not null;   -- ★ ไฟล์ 47: + session ของตั๋วยังใช้ได้
end $function$;

-- เขียน / ลบ PDF: ตั๋วใช้ได้ + เจ้าของตั๋วเป็น admin / office / supervisor
CREATE OR REPLACE FUNCTION public._release_pdf_write_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return coalesce(public._release_pdf_ticket_role() in ('admin', 'office', 'supervisor'), false);
end $function$;
revoke all on function public._release_pdf_write_ok() from public;
grant execute on function public._release_pdf_write_ok() to anon, authenticated, service_role;

-- ── policy เขียน PDF (restrictive · ซ้อนกับ "mls release-pdfs need ticket") ───────────────
drop policy if exists "mls release-pdfs office insert" on storage.objects;
create policy "mls release-pdfs office insert" on storage.objects
  as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());
drop policy if exists "mls release-pdfs office update" on storage.objects;
create policy "mls release-pdfs office update" on storage.objects
  as restrictive for update to anon, authenticated
  using (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok())
  with check (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());
drop policy if exists "mls release-pdfs office delete" on storage.objects;
create policy "mls release-pdfs office delete" on storage.objects
  as restrictive for delete to anon, authenticated
  using (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());

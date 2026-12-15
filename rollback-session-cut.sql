-- ═══════════════════════════════════════════════════════════════════════
-- ถอยไฟล์ 43 (migration-session-cut-2026-12-15.sql) — คืน change_my_password / session_takeover เป็นตัวก่อนชุด 3
--   change_my_password = ตัวฐานจริง (+ search_path ที่ go-live-1 ตั้ง) · session_takeover = ตัวของ go-live-1
--   ใช้เมื่อ: เปลี่ยนรหัสผ่าน / ล็อกอินแทนเครื่องเดิม ใช้ไม่ได้หลังขึ้นชุด 3 และรอแก้ไม่ได้
--   ผล: กลับเป็นแบบเดิม (เปลี่ยนรหัสไม่ตัดเครื่องอื่น · token ที่ถูกแทนยังเปลี่ยนรหัส / takeover ได้)
--   ไม่คืน: session ที่ถูกตัดไปแล้วตอนเปลี่ยนรหัส (เครื่องนั้นล็อกอินใหม่) · ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม
--   ทรานแซกชันเดียว · รันซ้ำได้ · ไม่แก้ตาราง / ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════
begin;

CREATE OR REPLACE FUNCTION public.change_my_password(p_token text, p_old text, p_new text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_emp uuid; v_hash text; v_ok boolean;
begin
  -- 1) resolve บัญชีจาก token (session valid + active) — ผู้ใช้คนไหนก็เปลี่ยนของตัวเองได้
  select e.id, e.password_hash into v_emp, v_hash
    from public.sessions s
    join public.employees e on e.id = s.employee_id
   where s.token::text = p_token
     and coalesce(s.expires_at, now() + interval '1 hour') > now()
     and e.active
   limit 1;
  if v_emp is null then raise exception 'unauthorized: invalid session'; end if;

  if length(coalesce(p_new, '')) < 4 then
    return jsonb_build_object('ok', false, 'reason', 'too_short');   -- รหัสใหม่สั้นไป
  end if;

  -- 2) ยืนยันรหัสเดิม — ตรวจตาม scheme ของ hash ที่เก็บอยู่
  if v_hash like '$2%' then
    v_ok := (v_hash = crypt(coalesce(p_old, ''), v_hash));                       -- bcrypt
  else
    v_ok := (v_hash = encode(digest(coalesce(p_old, ''), 'sha256'), 'hex'));     -- sha256 hex (เดิม)
  end if;
  if not v_ok then
    return jsonb_build_object('ok', false, 'reason', 'wrong_old');   -- รหัสเดิมไม่ถูก
  end if;

  -- 3) ตั้งรหัสใหม่ด้วย scheme "เดียวกับของเดิม" (login เดิมไม่พัง)
  if v_hash like '$2%' then
    update public.employees set password_hash = crypt(p_new, gen_salt('bf')) where id = v_emp;
  else
    update public.employees set password_hash = encode(digest(p_new, 'sha256'), 'hex') where id = v_emp;
  end if;

  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.session_takeover(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; n int;
begin
  select s.employee_id into v_emp from public.sessions s where s.token = p_token and s.expires_at > now();
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  -- ไม่ลบ: ตั้ง superseded_at แบบเดียวกับ _mls_single_session / authz_force_logout → เครื่องเดิมยังส่งงานที่ค้างคิว (ออฟไลน์) ได้ แล้วขึ้น "ถูกใช้ที่เครื่องอื่น"
  update public.sessions set superseded_at = now()
   where employee_id = v_emp and token <> p_token and superseded_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'removed', n);
end $function$;

notify pgrst, 'reload schema';
commit;

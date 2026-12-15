-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  เปลี่ยนรหัสผ่าน = ตัด session อื่นของบัญชีนี้ · token ที่ถูกตัด / ถูกแทน แล้ว เปลี่ยนรหัสหรือ takeover ไม่ได้
--             (เจอจากเทส #7 ข้อ 2 · ชุด go-live-3 · ไฟล์ที่ 43 · correction-log 12)
--   F1) เดิม: change_my_password เปลี่ยนรหัสแล้ว token บนเครื่องอื่นของบัญชีเดียวกันยังใช้ได้ต่อจนหมดอายุ (30 วัน)
--       แก้: หลังเปลี่ยนรหัส ตัด session อื่นทั้งหมดของบัญชีนี้ (ยกเว้นตัวที่กดเปลี่ยน):
--            superseded_at = now() (ถ้ายังไม่ตั้ง) + expires_at = now() (ถ้ายังไม่หมด)
--            → ตัวตรวจทุกแบบ (_mls_require_admin / _mls_session_employee / _require) ไม่รับแล้วทันที
--              ไม่ต้องรอแพตช์ #15 · session_heartbeat ของเครื่องนั้นได้ superseded + expired = หน้าเว็บดีดออก
--            หน้าเครื่อง: คิวออฟไลน์ไม่หาย (ซิงค์เจอ unauthorized = หยุด เก็บงานไว้ → ล็อกอินใหม่ด้วยรหัสใหม่แล้วส่งต่อ)
--   F2) เดิม: change_my_password ไม่ดู superseded_at → เครื่องที่ถูก authz_force_logout / ถูกแทน แล้ว ยังเปลี่ยนรหัสได้
--            (= เครื่องที่ถูกเตะออก ล็อกเจ้าของบัญชีออกได้)
--       แก้: รับเฉพาะ session ที่ยังไม่ถูกแทน (error เดิม 'unauthorized: invalid session')
--   F3) เดิม: session_takeover ไม่ดู superseded_at → token ที่ถูกเตะออกแล้ว สั่ง takeover กลับ ตัด session ตัวจริงได้
--       แก้: รับเฉพาะ session ที่ยังไม่ถูกแทน (คืน { ok:false, reason:'unauthorized' } แบบเดิม)
--            ล็อกอินใหม่ปกติ (verify_login → session_takeover ด้วย token ใหม่) ไม่กระทบ: token ใหม่ยังไม่ถูกแทน
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path · ค่าที่คืนของ change_my_password เพิ่มแค่ 'signed_out' (จำนวนที่ตัด)
--               _mls_session_employee และฟังก์ชันอื่นที่รับ session ที่ถูกแทน → ยังพักไว้ใน open-questions #15
--   ถอย: rollback-session-cut.sql (คืนตัวก่อนชุด 3: change_my_password ตัวฐานจริง · session_takeover ตัวของ go-live-1 ·
--         ไม่คืน session ที่ถูกตัดไปแล้ว — ต้องล็อกอินใหม่)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.change_my_password(p_token text, p_old text, p_new text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $$
declare v_emp uuid; v_hash text; v_ok boolean; v_out int;
begin
  -- 1) resolve บัญชีจาก token (session valid + ไม่ถูกแทน + active) — ผู้ใช้คนไหนก็เปลี่ยนของตัวเองได้
  select e.id, e.password_hash into v_emp, v_hash
    from public.sessions s
    join public.employees e on e.id = s.employee_id
   where s.token::text = p_token
     and s.superseded_at is null                                    -- ★ F2: เครื่องที่ถูกเตะออก / ถูกแทน เปลี่ยนรหัสไม่ได้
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

  -- 4) ★ F1: ตัด session อื่นทั้งหมดของบัญชีนี้ (ยกเว้นตัวที่กดเปลี่ยน) — ถูกแทน + หมดอายุทันที
  update public.sessions
     set superseded_at = coalesce(superseded_at, now()),
         expires_at    = least(coalesce(expires_at, now()), now())
   where employee_id = v_emp
     and token::text <> p_token
     and (superseded_at is null or expires_at is null or expires_at > now());
  get diagnostics v_out = row_count;

  return jsonb_build_object('ok', true, 'signed_out', v_out);
end $$;

create or replace function public.session_takeover(p_token uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare v_emp uuid; n int;
begin
  select s.employee_id into v_emp from public.sessions s
   where s.token = p_token and s.expires_at > now()
     and s.superseded_at is null;                                   -- ★ F3: token ที่ถูกเตะออก / ถูกแทน แล้ว takeover กลับไม่ได้
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  -- ไม่ลบ: ตั้ง superseded_at แบบเดียวกับ _mls_single_session / authz_force_logout → เครื่องเดิมยังส่งงานที่ค้างคิว (ออฟไลน์) ได้ แล้วขึ้น "ถูกใช้ที่เครื่องอื่น"
  update public.sessions set superseded_at = now()
   where employee_id = v_emp and token <> p_token and superseded_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'removed', n);
end $$;

notify pgrst, 'reload schema';

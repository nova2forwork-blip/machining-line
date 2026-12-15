-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  สำรองรายวันไม่ล้มเมื่อมีโปรเจกต์ปิด + Export / นำเข้าก้อนเสริมใช้ตัวตรวจ admin ตัวเต็ม
--             (เจอจากเทส #7 ข้อ 1 · ชุด go-live-3 · ไฟล์ที่ 42 · correction-log 11)
--   A) เดิม: _mls_daily_backup_core เก็บโปรเจกต์ที่ปิดแล้วเป็นจุดกู้คืนชนิด 'closed' (เก็บครั้งเดียว ไม่สำรองซ้ำทุกคืน)
--          แต่ข้อห้าม project_backups_kind_check รับแค่ 'auto' / 'manual'
--          → มีโปรเจกต์ปิดแม้ 1 ตัว = สำรองรายวันล้มทั้งก้อน (ทุกโปรเจกต์ไม่ได้จุดกู้คืนใหม่) และล้มซ้ำทุกวัน
--             หน้าเว็บ (ensureDailyBackup) แค่เตือนใน console · ฐานจริงเป็นแบบเดียวกัน (ยังไม่โดนเพราะยังไม่มีโปรเจกต์ปิด)
--      แก้: ขยายข้อห้ามให้รับ 'closed' · ฟังก์ชันสำรอง / ตัดของเก่า / รายการ / กู้ ไม่ต้องแก้ (รองรับ 'closed' อยู่แล้ว:
--           prune_backups ไม่ลบ manual / closed · list_backups คืนทุกชนิด · restore_backup ไม่ดูชนิด ·
--           หน้าเว็บรุ่นปัจจุบันและ go-live-sec-1 แสดง "ชุดปิดโปรเจค" อยู่แล้ว)
--   B) เดิม: backup_extra_export / backup_extra_import ตรวจผู้เรียกด้วย _mls_session_employee + role = 'admin'
--          ซึ่งไม่ดู superseded_at → session ที่ถูกเครื่องอื่นแทน หรือถูก authz_force_logout แล้ว ยังดึง / นำเข้าก้อนเสริมได้
--      แก้: ใช้ _mls_require_admin (ตัวเดียวกับ restore_backup / import_backup / list_backups):
--           session ต้องยังไม่หมดอายุ · ไม่ถูกแทน · บัญชีเปิดอยู่ · เป็น admin
--      ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / ค่าที่คืน / timeout / สิทธิ์ → เว็บทุกรุ่นเรียกได้เหมือนเดิม (ข้อความ error ละเอียดขึ้น)
--      ฟังก์ชันอื่นที่ยังรับ session ที่ถูกแทน (ฝั่งออฟฟิศ / _require) → open-questions (แพตช์ความปลอดภัยแยก ไม่ปนชุด 3)
--   ถอย: rollback-backup-closed.sql (คืนเฉพาะ B · คงข้อห้ามที่กว้างขึ้นไว้)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล (ตรวจแถวเดิมตอนเพิ่มข้อห้าม: ตารางเล็ก ล็อกสั้น)
-- ═══════════════════════════════════════════════════════════════════════

-- A) ข้อห้ามชนิดจุดกู้คืน: auto / manual / closed
alter table public.project_backups drop constraint if exists project_backups_kind_check;
alter table public.project_backups add constraint project_backups_kind_check
  check (kind = any (array['auto'::text, 'manual'::text, 'closed'::text]));

-- B) Export ก้อนเสริม (ปุ่ม Export ในหน้า Set) — admin เท่านั้น ด้วยตัวตรวจตัวเต็ม
create or replace function public.backup_extra_export(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $$
declare v_t text; v_rows jsonb; v_out jsonb := '{}'::jsonb;
begin
  perform public._mls_require_admin(p_token);   -- หมดอายุ / ถูกแทน / ปิดบัญชี / ไม่ใช่ admin = error
  foreach v_t in array public._backup_extra_tables() loop
    if to_regclass('public.' || v_t) is null then continue; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t', v_t) into v_rows;
    v_out := v_out || jsonb_build_object(v_t, v_rows);
  end loop;
  return v_out;
end;
$$;

-- B) นำเข้าก้อนเสริม (ปุ่มนำเข้า) — admin เท่านั้น ด้วยตัวตรวจตัวเต็ม · ผลลัพธ์รูปแบบเดิม
create or replace function public.backup_extra_import(p_token text, p_data jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $$
declare v_t text; v_out jsonb := '{}'::jsonb;
begin
  perform public._mls_require_admin(p_token);   -- หมดอายุ / ถูกแทน / ปิดบัญชี / ไม่ใช่ admin = error
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return jsonb_build_object('ok', false, 'reason', 'bad_data'); end if;
  foreach v_t in array public._backup_extra_tables() loop
    if to_regclass('public.' || v_t) is null or jsonb_typeof(p_data->v_t) <> 'array' then continue; end if;
    v_out := v_out || jsonb_build_object(v_t, public._backup_insert_rows(v_t, p_data->v_t));
  end loop;
  return jsonb_build_object('ok', true, 'tables', v_out);
end;
$$;

-- สิทธิ์: create or replace คงสิทธิ์เดิม (ไม่แตะ PUBLIC) · grant ซ้ำไว้กันฐานที่ขาด (เว็บเรียกผ่าน anon key)
grant execute on function public.backup_extra_export(text) to anon, authenticated, service_role;
grant execute on function public.backup_extra_import(text, jsonb) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

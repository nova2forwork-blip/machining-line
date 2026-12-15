-- ═══════════════════════════════════════════════════════════════════════
-- rollback-backup-closed.sql — ถอยไฟล์ 42 (migration-backup-closed-2026-12-15.sql) ออกจากชุด 3
--   ผล: backup_extra_export / backup_extra_import กลับเป็นตัวเดิมของฐานจริง (ตรวจด้วย _mls_session_employee + role = 'admin')
--   คงไว้: ข้อห้าม project_backups_kind_check ที่รับ 'closed' (ไม่หดกลับ) เพราะ
--     1) ถ้ามีโปรเจกต์ปิดและสำรองรายวันทำชุด 'closed' ไปแล้ว การหดข้อห้ามจะล้ม (แถวเดิมผิดข้อห้าม)
--     2) หดกลับ = สำรองรายวันกลับไปล้มทั้งก้อนทันทีที่มีโปรเจกต์ปิด (บั๊กเดิม) · ข้อห้ามที่กว้างขึ้นไม่กระทบเว็บรุ่นไหน
--   ชื่อ / พารามิเตอร์ / สิทธิ์ ไม่เปลี่ยน → เว็บทุกรุ่นเรียกได้เหมือนเดิม
--   ตรวจหลังรัน: md5 ของ 2 ฟังก์ชัน = ตัวเดิม (ดู GO-LIVE-LOCAL.md)
--   รันซ้ำได้ · ทั้งไฟล์อยู่ใน transaction เดียว · มี begin/commit เอง — ห้ามใส่ใน go-live bundle
-- ═══════════════════════════════════════════════════════════════════════
begin;

create or replace function public.backup_extra_export(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $$
declare v_emp public.employees; v_t text; v_rows jsonb; v_out jsonb := '{}'::jsonb;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then raise exception 'unauthorized'; end if;
  if v_emp.role <> 'admin' then raise exception 'forbidden'; end if;
  foreach v_t in array public._backup_extra_tables() loop
    if to_regclass('public.' || v_t) is null then continue; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t', v_t) into v_rows;
    v_out := v_out || jsonb_build_object(v_t, v_rows);
  end loop;
  return v_out;
end;
$$;

create or replace function public.backup_extra_import(p_token text, p_data jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $$
declare v_emp public.employees; v_t text; v_out jsonb := '{}'::jsonb;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then raise exception 'unauthorized'; end if;
  if v_emp.role <> 'admin' then raise exception 'forbidden'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return jsonb_build_object('ok', false, 'reason', 'bad_data'); end if;
  foreach v_t in array public._backup_extra_tables() loop
    if to_regclass('public.' || v_t) is null or jsonb_typeof(p_data->v_t) <> 'array' then continue; end if;
    v_out := v_out || jsonb_build_object(v_t, public._backup_insert_rows(v_t, p_data->v_t));
  end loop;
  return jsonb_build_object('ok', true, 'tables', v_out);
end;
$$;

grant execute on function public.backup_extra_export(text) to anon, authenticated, service_role;
grant execute on function public.backup_extra_import(text, jsonb) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';

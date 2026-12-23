-- go-live-4-check.sql — ตรวจหลังรัน go-live-4.sql · อ่านอย่างเดียว ไม่แก้ข้อมูล
-- ผลที่ถูก: แถวแรก "✓ ครบ N/N" · ถ้ามีแถว ✗ = ยังไม่ได้รัน หรือรันไม่ครบ
--   fn = ฟังก์ชัน (md5 เนื้อโค้ดหลังตัด CR) · anon = หน้าเว็บเรียกได้ · no_anon = ตัวช่วยข้างใน เว็บเรียกไม่ได้
--   table = ตารางประวัติเปิด RLS ไม่มี policy และ anon / authenticated ไม่มีสิทธิ์
--   trigger = ตัวกันสแกนที่ล้างแล้วกลับมาจากคิวออฟไลน์ ยังเปิดอยู่
--   หลังชุด 4: go-live-2-check / go-live-3-check ขึ้น ✗ "เวอร์ชันเก่า" เฉพาะชื่อที่อยู่ในแถว fn ของไฟล์นี้
with expect(kind, name, h) as (values
  ('fn', '_backup_extra_tables()', '65362b485181a27cda310c3435662800'),
  ('fn', '_backup_project_tables()', 'ed3012e2fd78b7d622716f7369f1af09'),
  ('fn', '_scan_archived_skip()', 'c0f43e3ca05408d64e10928a324e7e73'),
  ('fn', '_scan_clear_core(p_emp employees, p_unit uuid, p_record uuid, p_reason text, p_note text, p_later boolean, p_action uuid)', 'e5709e522171743f367fe65d15d1fc88'),
  ('fn', '_scan_drop_ids(p_unit uuid, p_record uuid)', '586c1ca29aedec10de8b457d2fb65e9f'),
  ('fn', '_scan_guard(p_unit uuid, p_drop uuid[], p_chg uuid, p_qty integer, p_ops uuid[])', '42226c34b41481260e3615126e51665e'),
  ('fn', '_scan_op_rank(p_op uuid)', '3a10ce5a7f6e2f6bedf16a2bf951fd0d'),
  ('fn', 'authz_clear_scans_unit(p_token text, p_part_unit_id uuid, p_preview boolean)', '666f984ab2bf3e12c328e9b0738b99a2'),
  ('fn', 'edit_scan(p_token text, p_part_unit_id uuid, p_scanned_at timestamp with time zone, p_new_qty integer, p_weight numeric, p_process_seconds integer, p_status text, p_recorded_at timestamp with time zone, p_operation_ids uuid[], p_material_length_mm numeric, p_slow_reason text, p_slow_note text, p_machine_id uuid)', 'ca2e32afb23247d81c5a670f6f0df548'),
  ('fn', 'remove_assembly_child(p_token text, p_parent_unit_id uuid, p_child_unit_id uuid)', '00b61412d8e440e980f1ccc975c70995'),
  ('fn', 'scan_clear(p_token text, p_part_unit_id uuid, p_record_id uuid, p_reason_code text, p_note text, p_include_later boolean, p_client_id uuid)', '3f84dc57d3182b29324666e68abcce24'),
  ('fn', 'scan_clear_preview(p_token text, p_qr text, p_part_unit_id uuid)', 'a1968b160c606b11483581ca35ec8f4b'),
  ('no_anon', '_scan_archived_skip()', null),
  ('no_anon', '_scan_clear_core(employees,uuid,uuid,text,text,boolean,uuid)', null),
  ('no_anon', '_scan_drop_ids(uuid,uuid)', null),
  ('no_anon', '_scan_guard(uuid,uuid[],uuid,integer,uuid[])', null),
  ('no_anon', '_scan_op_rank(uuid)', null),
  ('anon', 'authz_clear_scans_unit(text,uuid,boolean)', null),
  ('anon', 'edit_scan(text,uuid,timestamp with time zone,integer,numeric,integer,text,timestamp with time zone,uuid[],numeric,text,text,uuid)', null),
  ('anon', 'remove_assembly_child(text,uuid,uuid)', null),
  ('anon', 'scan_clear(text,uuid,uuid,text,text,boolean,uuid)', null),
  ('anon', 'scan_clear_preview(text,text,uuid)', null),
  ('table', 'scan_archive', null),
  ('trigger', 'mr_archived', null)
), res as (
  select kind, name,
    case kind
      when 'fn' then (select case when bool_or(md5(replace(p.prosrc, chr(13), '')) = e.h) then 'ok' else 'เวอร์ชันเก่า' end
                        from pg_proc p where p.pronamespace = 'public'::regnamespace
                         and p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = e.name)
      when 'anon' then case when to_regprocedure('public.' || e.name) is null then null
                         when has_function_privilege('anon', to_regprocedure('public.' || e.name), 'execute') then 'ok' else 'anon เรียกไม่ได้' end
      when 'no_anon' then case when to_regprocedure('public.' || e.name) is null then null
                         when has_function_privilege('anon', to_regprocedure('public.' || e.name), 'execute')
                           or has_function_privilege('authenticated', to_regprocedure('public.' || e.name), 'execute') then 'anon / authenticated เรียกได้' else 'ok' end
      when 'trigger' then (select case when t.tgenabled = 'O' then 'ok' else 'trigger ปิดอยู่' end from pg_trigger t
                         where t.tgrelid = 'public.machine_records'::regclass and t.tgname = e.name)
      when 'table' then (select case when not k.relrowsecurity then 'RLS ปิดอยู่'
                         when exists (select 1 from pg_policies y where y.schemaname = 'public' and y.tablename = e.name) then 'มี policy'
                         when has_table_privilege('anon', k.oid, 'select, insert, update, delete')
                           or has_table_privilege('authenticated', k.oid, 'select, insert, update, delete') then 'anon / authenticated มีสิทธิ์' else 'ok' end
                         from pg_class k where k.oid = to_regclass('public.' || e.name))
    end as st
  from expect e
)
select ผล, ชนิด, ชื่อ from (
  select 0 as o, case when count(*) filter (where st = 'ok') = count(*) then '✓ ครบ ' else '✗ ได้ ' end
         || count(*) filter (where st = 'ok') || '/' || count(*) as ผล, null::text as ชนิด, null::text as ชื่อ from res
  union all
  select 1, '✗ ' || coalesce(st, 'ไม่มี'), kind, name from res where st is distinct from 'ok'
) x order by o, ชนิด, ชื่อ;

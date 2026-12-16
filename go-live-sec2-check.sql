-- go-live-sec2-check.sql — ตรวจหลังรัน go-live-sec2.sql (แพตช์ #15) · อ่านอย่างเดียว ไม่แก้ข้อมูล
-- ผลที่ถูก: แถวแรก "✓ ครบ N/N" · ถ้ามีแถว ✗ = ยังไม่ได้รัน หรือรันไม่ครบ (ส่งผลทั้งหมดมาให้ตรวจ)
--   fn = ฟังก์ชัน (md5 เนื้อโค้ดหลังตัด CR) · ชื่อเดียวกับแถว fn ของ go-live-2/3-check = sec2 แทนแล้ว
--     (verify / rehearse / restore-check ยอม ✗ "เวอร์ชันเก่า" ของชุดก่อนเฉพาะชื่อที่อยู่ในไฟล์นี้ และไฟล์นี้ต้อง ✓)
--   anon = anon เรียกได้เท่าเดิม (สิทธิ์ตามฐานจริง) · no_anon = anon / authenticated ต้องเรียกไม่ได้ (ตัวช่วยภายใน)
--   trg = trigger บนตาราง (ตาราง.ชื่อ · เปิดใช้อยู่ · เรียกฟังก์ชันที่ระบุ)
--   q_only = มีเฉพาะ 12 ฟังก์ชันคิวออฟไลน์ที่เรียก _mls_queue_employee
--   data = ตรวจข้อมูล (ต้องได้ 0)
-- ค่าที่คาดไว้มาจากฐานในเครื่องหลังรัน go-live-sec2.sql (2026-12-16)
with expect(kind, name, h) as (values
  ('fn', '_mls_session_employee(p_token text)', 'a15d0b26c564893aa69ad2ee76b6cb73'),
  ('fn', '_require(p_token uuid, p_min text)', 'cdf1208757304a9737e9533d18897e3f'),
  ('fn', 'report_dead_letter(p_token text, p_items jsonb)', '428b09469150bbc13ddd8a4fc9bc3621'),
  ('fn', 'session_heartbeat(p_token text)', '1628c008f8bc742839e0f27317ea88b6'),
  ('fn', 'session_takeover(p_token uuid)', '1b197486f78992369cba22d30f8a37fa'),
  ('fn', 'record_assembly(p_token text, p_parent_qr text, p_child_qrs jsonb, p_operation_id uuid, p_client_id uuid, p_recorded_at timestamp with time zone, p_parent_qty integer)', 'a7b691a0ae9cec066625c1ce1fce2265'),
  ('fn', 'record_assembly_batch(p_token text, p_parent_qr text, p_parent_qty integer, p_children jsonb, p_operation_id uuid, p_client_id uuid, p_recorded_at timestamp with time zone, p_partial boolean)', '99e5c7918ac4a7c05d9f98a3cf1dcfab'),
  ('fn', 'record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid, p_recorded_at timestamp with time zone, p_operation_id uuid, p_queued boolean)', '91928da0a4d8de37e06f3ca57a64f93b'),
  ('fn', 'record_scan_by_qr(p_token uuid, p_qr text)', '9ff171e3b185724a2a332758bc580cb3'),
  ('fn', 'record_scan_by_qr_idem(p_token uuid, p_qr text, p_client_id uuid)', '74415e0f7bf6e34fd79ad77e2b486d80'),
  ('fn', 'machine_ready(p_token text, p_machine_id uuid)', 'a0c29fb11ba671eb9423105f1364b938'),
  ('fn', 'machine_ready_at(p_token text, p_machine_id uuid, p_at timestamp with time zone, p_client_id uuid)', '2146e28e85234e9eb10cdbfa45ef479f'),
  ('fn', 'report_machine_stop(p_token text, p_machine_id uuid, p_reason text, p_note text, p_operation_id uuid)', '1345149b4162493a7f4b44f7f329729c'),
  ('fn', 'report_machine_stop_at(p_token text, p_machine_id uuid, p_reason text, p_note text, p_operation_id uuid, p_at timestamp with time zone, p_client_id uuid)', '02ec79cca96fe634b21f8d2832806de3'),
  ('fn', 'set_scan_slow_reason(p_token text, p_record_id uuid, p_reason text, p_note text)', 'b6a9147f6bfbbc3fb25f641dc1879787'),
  ('fn', 'set_scan_slow_reason_by_client(p_token text, p_client_id uuid, p_reason text, p_note text)', 'f00e4f435aa1793ac25b1c1a7e15e874'),
  ('fn', 'station_job_set(p_token text, p_release_id uuid, p_part_unit_id uuid, p_operation_ids uuid[], p_started_at timestamp with time zone)', '68a8245a962079eefc50c1dbb2f87b9e'),
  ('fn', '_mls_queue_employee(p_token text)', 'c09810930bdd1603354e236048beba77'),
  ('fn', '_mls_employee_disabled_cut()', 'eb10de7f4339ae182d926715f8652674'),
  ('anon', '_require(uuid,text)', null),
  ('anon', 'report_dead_letter(text,jsonb)', null),
  ('anon', 'session_heartbeat(text)', null),
  ('anon', 'session_takeover(uuid)', null),
  ('anon', 'record_assembly(text,text,jsonb,uuid,uuid,timestamp with time zone,integer)', null),
  ('anon', 'record_assembly_batch(text,text,integer,jsonb,uuid,uuid,timestamp with time zone,boolean)', null),
  ('anon', 'record_machine_work(text,text,integer,numeric,integer,text,uuid,timestamp with time zone,uuid,boolean)', null),
  ('anon', 'record_scan_by_qr(uuid,text)', null),
  ('anon', 'record_scan_by_qr_idem(uuid,text,uuid)', null),
  ('anon', 'machine_ready(text,uuid)', null),
  ('anon', 'machine_ready_at(text,uuid,timestamp with time zone,uuid)', null),
  ('anon', 'report_machine_stop(text,uuid,text,text,uuid)', null),
  ('anon', 'report_machine_stop_at(text,uuid,text,text,uuid,timestamp with time zone,uuid)', null),
  ('anon', 'set_scan_slow_reason(text,uuid,text,text)', null),
  ('anon', 'set_scan_slow_reason_by_client(text,uuid,text,text)', null),
  ('anon', 'station_job_set(text,uuid,uuid,uuid[],timestamp with time zone)', null),
  ('no_anon', '_mls_queue_employee(text)', null),
  ('no_anon', '_mls_employee_disabled_cut()', null),
  ('trg', 'employees.employees_disabled_cut', '_mls_employee_disabled_cut'),
  ('q_only', '_mls_queue_employee', null),
  ('data', 'session ที่ยังใช้ได้ของบัญชีที่ปิดใช้งาน', null),
  ('data', 'ตั๋วอัปโหลดของบัญชีที่ปิดใช้งาน', null)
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
      when 'trg' then (select case when t.oid is null then null
                         when t.tgenabled not in ('O', 'A') then 'ปิดอยู่'
                         when t.tgfoid <> to_regproc('public.' || e.h) then 'เรียกฟังก์ชันอื่น' else 'ok' end
                         from (select null) z left join pg_trigger t
                           on t.tgrelid = to_regclass('public.' || split_part(e.name, '.', 1))
                          and t.tgname = split_part(e.name, '.', 2) and not t.tgisinternal)
      when 'q_only' then (select case when count(*) = 0 then 'ok' else 'ตัวอื่นเรียก: ' || string_agg(p.proname, ', ') end
                         from pg_proc p where p.pronamespace = 'public'::regnamespace
                          and p.prosrc like '%_mls_queue_employee(%'
                          and p.proname not in ('record_assembly', 'record_assembly_batch', 'record_machine_work', 'record_scan_by_qr', 'record_scan_by_qr_idem', 'machine_ready', 'machine_ready_at', 'report_machine_stop', 'report_machine_stop_at', 'set_scan_slow_reason', 'set_scan_slow_reason_by_client', 'station_job_set'))
      when 'data' then (select case when n = 0 then 'ok' else 'เจอ ' || n || ' รายการ' end from (
        select case e.name
          when 'session ที่ยังใช้ได้ของบัญชีที่ปิดใช้งาน' then (select count(*) from public.sessions s join public.employees m on m.id = s.employee_id
                                     where m.active is not true and s.superseded_at is null
                                       and coalesce(s.expires_at, now() + interval '1 hour') > now())
          when 'ตั๋วอัปโหลดของบัญชีที่ปิดใช้งาน' then (select count(*) from public.upload_tickets t join public.employees m on m.id = t.employee_id
                                     where m.active is not true)
        end as n) z)
    end as st
  from expect e
)
select ผล, ชนิด, ชื่อ from (
  select 0 as o, case when count(*) filter (where st = 'ok') = count(*) then '✓ ครบ ' else '✗ ได้ ' end
         || count(*) filter (where st = 'ok') || '/' || count(*) as ผล, null::text as ชนิด, null::text as ชื่อ from res
  union all
  select 1, '✗ ' || coalesce(st, 'ไม่มี'), kind, name from res where st is distinct from 'ok'
) x order by o, ชนิด, ชื่อ;

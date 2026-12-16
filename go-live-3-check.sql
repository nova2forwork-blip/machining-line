-- go-live-3-check.sql — ตรวจหลังรัน go-live-3.sql (ขึ้นจริงชุดที่ 3) · อ่านอย่างเดียว ไม่แก้ข้อมูล
-- ผลที่ถูก: แถวแรก "✓ ครบ N/N" · ถ้ามีแถว ✗ = ยังไม่ได้รัน หรือรันไม่ครบ (ส่งผลทั้งหมดมาให้ดู)
--   ตรวจเฉพาะของชุด 3 · ของชุด 1–2 ตรวจด้วย go-live-2-check.sql (หลังรันชุด 3 ได้ ✗ 175/176 โดย ✗ มีแค่ฟังก์ชันที่ประกาศ gone_fn ข้างล่าง = ปกติ)
--   fn = ฟังก์ชัน (เทียบเนื้อโค้ดด้วย md5 หลังตัด CR) · gone_fn = ฟังก์ชันเก่าที่ต้องถูกลบแล้ว
--   anon = anon เรียกได้ (หน้าเครื่องใช้) · no_anon = anon ต้องเรียกไม่ได้ (ตัวช่วยภายใน)
--   chk = ข้อห้ามของตาราง (ชื่อ ตาราง.ข้อห้าม · ต้องมีข้อความที่ระบุอยู่ในข้อห้าม)
--   col = คอลัมน์ที่ต้องมี (ตาราง.คอลัมน์) · pol = policy restrictive บน storage.objects (ชื่อ · คำสั่ง:ฟังก์ชันที่ต้องเรียก)
--   data = ตรวจข้อมูล (ต้องได้ 0) · closed_tbl = ตารางที่ต้องมี · เปิด RLS · ไม่มี policy · anon / authenticated ไม่มีสิทธิ์ตาราง
-- ค่าที่คาดไว้มาจากฐานในเครื่องหลังรัน migration ของชุด 3 (2026-12-14)
--   ไฟล์ 37 migration-packing-qty-2026-12-14.sql — แพ็กตามจำนวนบนป้าย (open-questions #4)
--   ไฟล์ 38 migration-scan-dup-2026-12-15.sql — กันสแกนจบงานซ้ำ 2 เครื่อง (open-questions #5)
--     record_machine_work ตัวเดิม (9 พารามิเตอร์) ถูกแทนด้วยตัวใหม่ → go-live-2-check จะขึ้น ✗ เฉพาะแถวนี้ (ชุด 3 แทนแล้ว · ตรวจที่ gone_fn ข้างล่าง)
--   ไฟล์ 39 migration-bom-history-2026-12-15.sql — ประวัติแก้ BOM ก่อน → หลัง (open-questions #2)
--     authz_set_bom ตัวเดิม (3 พารามิเตอร์) ถูกแทนด้วยตัวใหม่ (+ p_source) — ไม่อยู่ใน go-live-2-check จึงไม่เพิ่ม ✗ ที่นั่น
--   ไฟล์ 40 migration-scan-lock-2026-12-15.sql — สแกนรอออฟฟิศยกเลิกรีลีส / ปิดโปรเจกต์ (open-questions #10)
--     record_machine_work เนื้อโค้ดใหม่ (ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม) → md5 ในแถว fn ด้านล่างเป็นของไฟล์ 40 (ไฟล์ 38 = 2a4f3529…)
--   ไฟล์ 41 migration-pack-lock-2026-12-15.sql — แพ็กรอออฟฟิศปิดโปรเจกต์ / ยกเลิกรีลีส (open-questions #12)
--     record_assembly_batch เนื้อโค้ดใหม่ (ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม) → md5 ในแถว fn เปลี่ยน (ตัวของไฟล์ 37 = 555daf7a…)
--   ไฟล์ 42 migration-backup-closed-2026-12-15.sql — สำรองรายวันไม่ล้มเมื่อมีโปรเจกต์ปิด + Export / นำเข้าก้อนเสริมใช้ _mls_require_admin (correction-log 11)
--     ข้อห้าม project_backups_kind_check รับ 'closed' · backup_extra_export / backup_extra_import เนื้อโค้ดใหม่ (ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม)
--   ไฟล์ 43 migration-session-cut-2026-12-15.sql — เปลี่ยนรหัส = ตัด session อื่น · token ที่ถูกแทนเปลี่ยนรหัส / takeover ไม่ได้ (correction-log 12)
--     change_my_password / session_takeover เนื้อโค้ดใหม่ (ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม) · session_takeover อยู่ใน go-live-1/2-check ด้วย → แถว fn ที่นี่ = ชุด 3 แทนแล้ว
--   ไฟล์ 44 migration-edit-scan-guard-2026-12-15.sql — แก้สแกนใช้กฎเดียวกับสแกน: เพดานจำนวน · ค่าติดลบ · โปรเจกต์ปิด / รีลีสยกเลิก · ล็อก (correction-log 13)
--     edit_scan เนื้อโค้ดใหม่ (ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม · ไม่อยู่ใน go-live-1/2-check)
--   ไฟล์ 45 migration-revert-produced-guard-2026-12-15.sql — ย้อน Modify ไม่ให้จำนวนต่ำกว่าที่ทำแล้ว · ล็อกรีลีสเรียงตาม id
--     revert_release_modify เนื้อโค้ดใหม่ (ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม · ไม่อยู่ใน go-live-1/2-check)
--   ไฟล์ 46 migration-old-qr-scan-guard-2026-12-16.sql — ทางสแกน QR เก่าใช้กฎเดียวกับสแกนหลัก (โปรเจกต์ปิด / รีลีสยกเลิก / บัญชีปิด) · idem ตรวจตั๋วก่อนคืนผลที่จำไว้
--     record_scan_by_qr / record_scan_by_qr_idem เนื้อโค้ดใหม่ (ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม · ไม่อยู่ใน go-live-1/2-check)
--   ไฟล์ 47 migration-upload-ticket-session-2026-12-16.sql — ตั๋วอัปโหลดผูก session · ตั๋วรูปแพ็กตรวจบัญชีเปิด · PDF เขียน / ลบ เฉพาะ admin / office / supervisor
--     packing_upload_ticket / release_pdf_ticket / _upload_ticket_ok / _release_pdf_ticket_ok เนื้อโค้ดใหม่ (ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม)
--     go-live-sec-check ยังครบ 8/8 (ข้อ 6 ตรวจแค่ว่ามี + security definer) · go-live-2-check ตรวจแค่ว่า policy release_pdfs_* มีอยู่
with expect(kind, name, h) as (values
  ('fn', '_asm_lock_units(p_ids uuid[])', '141d3ef49dfd30440b1bb9a0d4bdddcb'),
  ('fn', '_pkg_holders(p_child uuid)', '0c68428d10840fe5a23153769d412e0f'),
  ('fn', '_pkg_lot_packed(p_release uuid)', '8009746a1089177a282c5d2ac7ec4962'),
  ('fn', 'list_pack_conflicts(p_token uuid, p_type text)', '518a2ee9842ea7b8a9f7c71d5474ac2e'),
  ('fn', 'record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid, p_recorded_at timestamp with time zone, p_operation_id uuid, p_queued boolean)', 'ca01cab2984f65be1e5e1663729f3b08'),
  ('fn', 'station_progress(p_release_id uuid, p_operation_id uuid, p_machine_id uuid, p_part_unit_id uuid, p_since timestamp with time zone)', '9f3f872a5fe35e15d4affdc0eedd760d'),
  ('fn', 'record_assembly_batch(p_token text, p_parent_qr text, p_parent_qty integer, p_children jsonb, p_operation_id uuid, p_client_id uuid, p_recorded_at timestamp with time zone, p_partial boolean)', 'e49a1559553a2b4b97eb6e2dfc44c4c7'),
  ('fn', 'remove_assembly_child(p_token text, p_parent_unit_id uuid, p_child_unit_id uuid)', 'fc8e8ad3a165ab094a9f471252ae4300'),
  ('gone_fn', 'record_assembly_batch(p_token text, p_parent_qr text, p_parent_qty integer, p_children jsonb, p_operation_id uuid, p_client_id uuid, p_recorded_at timestamp with time zone)', null),
  ('anon', 'record_assembly_batch(text,text,integer,jsonb,uuid,uuid,timestamp with time zone,boolean)', null),
  ('anon', 'remove_assembly_child(text,uuid,uuid)', null),
  ('anon', 'list_pack_conflicts(uuid,text)', null),
  ('anon', 'record_machine_work(text,text,integer,numeric,integer,text,uuid,timestamp with time zone,uuid,boolean)', null),
  ('anon', 'station_progress(uuid,uuid,uuid,uuid,timestamp with time zone)', null),
  ('gone_fn', 'list_pack_conflicts(p_token uuid)', null),
  ('gone_fn', 'record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid, p_recorded_at timestamp with time zone, p_operation_id uuid)', null),
  ('fn', 'authz_set_bom(p_token text, p_parent_pm_id uuid, p_components jsonb, p_source text)', 'ced69a1cd5b389f362d8c839ae37d3a9'),
  ('fn', 'authz_bom_history(p_token text, p_parent_pm_id uuid, p_limit integer, p_before bigint)', '44faedf7d884539fef448bc96a39e4a6'),
  ('gone_fn', 'authz_set_bom(p_token text, p_parent_pm_id uuid, p_components jsonb)', null),
  ('anon', 'authz_set_bom(text,uuid,jsonb,text)', null),
  ('anon', 'authz_bom_history(text,uuid,integer,bigint)', null),
  ('closed_tbl', 'bom_history', null),
  ('no_anon', '_asm_lock_units(uuid[])', null),
  ('no_anon', '_pkg_holders(uuid)', null),
  ('no_anon', '_pkg_lot_packed(uuid)', null),
  ('fn', 'backup_extra_export(p_token text)', '6e9f77ee86868b649fabaffe0432b308'),
  ('fn', 'backup_extra_import(p_token text, p_data jsonb)', '6d54d08a11ad80ee66c9ce622aef837c'),
  ('anon', 'backup_extra_export(text)', null),
  ('anon', 'backup_extra_import(text,jsonb)', null),
  ('chk', 'project_backups.project_backups_kind_check', '''closed'''),
  ('fn', 'change_my_password(p_token text, p_old text, p_new text)', '30e4e85aa27ab4bb86ce4edf278ad2bb'),
  ('fn', 'session_takeover(p_token uuid)', 'd1e4d74f2eb4579e4d5472ea50cf9acf'),
  ('anon', 'change_my_password(text,text,text)', null),
  ('anon', 'session_takeover(uuid)', null),
  ('fn', 'edit_scan(p_token text, p_part_unit_id uuid, p_scanned_at timestamp with time zone, p_new_qty integer, p_weight numeric, p_process_seconds integer, p_status text, p_recorded_at timestamp with time zone, p_operation_ids uuid[], p_material_length_mm numeric, p_slow_reason text, p_slow_note text, p_machine_id uuid)', 'f46388b8310f2b1cc4689c95bc00f1c6'),
  ('anon', 'edit_scan(text,uuid,timestamp with time zone,integer,numeric,integer,text,timestamp with time zone,uuid[],numeric,text,text,uuid)', null),
  ('fn', 'revert_release_modify(p_token text, p_project_id uuid, p_release_order text, p_mode text, p_version text, p_reason text, p_dry_run boolean, p_doc_date date)', '3f4ac3be8cdd16a6f0860b7d55bef92b'),
  ('anon', 'revert_release_modify(text,uuid,text,text,text,text,boolean,date)', null),
  ('fn', 'record_scan_by_qr(p_token uuid, p_qr text)', '35ce7e0de3e1cdd498d1534373c1065a'),
  ('fn', 'record_scan_by_qr_idem(p_token uuid, p_qr text, p_client_id uuid)', '22ba7af7ca325f5207df25ee2074e4df'),
  ('anon', 'record_scan_by_qr(uuid,text)', null),
  ('anon', 'record_scan_by_qr_idem(uuid,text,uuid)', null),
  ('col', 'upload_tickets.session_token', null),
  ('fn', 'packing_upload_ticket(p_token text)', 'b03a9f37611da18a14e08f3c03ca1c78'),
  ('fn', 'release_pdf_ticket(p_token text)', 'b2e06ac4301a3b0c541461112d4a85f1'),
  ('fn', '_upload_ticket_ok(p_bucket text, p_name text)', '0256e646ce77233335aa9b1873fe007c'),
  ('fn', '_release_pdf_ticket_ok()', 'de7a50b128294bfe03eeba3548b67256'),
  ('fn', '_release_pdf_ticket_role()', 'fac2f3e7afd333d885a1d3a5b4dc8827'),
  ('fn', '_release_pdf_write_ok()', '7bf2165a63030f55963ccac3baf8a1ec'),
  ('anon', 'packing_upload_ticket(text)', null),
  ('anon', 'release_pdf_ticket(text)', null),
  ('anon', '_upload_ticket_ok(text,text)', null),
  ('anon', '_release_pdf_ticket_ok()', null),
  ('anon', '_release_pdf_write_ok()', null),
  ('no_anon', '_release_pdf_ticket_role()', null),
  ('pol', 'mls release-pdfs office insert', 'INSERT:_release_pdf_write_ok()'),
  ('pol', 'mls release-pdfs office update', 'UPDATE:_release_pdf_write_ok()'),
  ('pol', 'mls release-pdfs office delete', 'DELETE:_release_pdf_write_ok()'),
  ('data', 'ป้ายใบละชิ้นที่อยู่ในบั้งเกิน 1 ชิ้น', null),
  ('data', 'ล็อตที่แพ็กลงบั้งรวมเกินจำนวนของล็อต', null)
), res as (
  select kind, name,
    case kind
      when 'fn' then (select case when bool_or(md5(replace(p.prosrc, chr(13), '')) = e.h) then 'ok' else 'เวอร์ชันเก่า' end
                        from pg_proc p where p.pronamespace = 'public'::regnamespace
                         and p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = e.name)
      when 'gone_fn' then case when exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
                         and p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = e.name) then 'ยังไม่ถูกลบ' else 'ok' end
      when 'anon' then case when to_regprocedure('public.' || e.name) is null then null
                         when has_function_privilege('anon', to_regprocedure('public.' || e.name), 'execute') then 'ok' else 'anon เรียกไม่ได้' end
      when 'no_anon' then case when to_regprocedure('public.' || e.name) is null then null
                         when has_function_privilege('anon', to_regprocedure('public.' || e.name), 'execute') then 'anon เรียกได้' else 'ok' end
      when 'closed_tbl' then (select case when c.oid is null then null
                           when not c.relrowsecurity then 'RLS ปิดอยู่'
                           when exists (select 1 from pg_policies pp where pp.schemaname = 'public' and pp.tablename = e.name) then 'มี policy'
                           when has_table_privilege('anon', c.oid, 'select,insert,update,delete')
                             or has_table_privilege('authenticated', c.oid, 'select,insert,update,delete') then 'anon / authenticated มีสิทธิ์ตาราง'
                           else 'ok' end
                         from (select null) z left join pg_class c on c.oid = to_regclass('public.' || e.name))
      when 'chk' then (select case when c.oid is null then null
                           when not c.convalidated then 'ยังไม่ตรวจแถวเดิม (NOT VALID)'
                           when pg_get_constraintdef(c.oid) like '%' || e.h || '%' then 'ok' else 'ยังไม่รับ ' || e.h end
                         from (select null) z left join pg_constraint c
                           on c.conrelid = to_regclass('public.' || split_part(e.name, '.', 1)) and c.conname = split_part(e.name, '.', 2))
      when 'col' then case when exists (select 1 from information_schema.columns c where c.table_schema = 'public'
                         and c.table_name = split_part(e.name, '.', 1) and c.column_name = split_part(e.name, '.', 2)) then 'ok' end
      when 'pol' then (select case when p.policyname is null then null
                           when p.permissive <> 'RESTRICTIVE' then 'ไม่ใช่ restrictive'
                           when p.cmd <> split_part(e.h, ':', 1) then 'คำสั่งเป็น ' || p.cmd
                           when not (p.roles @> array['anon', 'authenticated']::name[]) then 'ไม่ครอบ anon / authenticated'
                           when coalesce(p.qual, '') || coalesce(p.with_check, '') not like '%' || split_part(e.h, ':', 2) || '%' then 'ไม่เรียก ' || split_part(e.h, ':', 2)
                           else 'ok' end
                         from (select null) z left join pg_policies p
                           on p.schemaname = 'storage' and p.tablename = 'objects' and p.policyname = e.name)
      when 'data' then (select case when n = 0 then 'ok' else 'เจอ ' || n || ' รายการ' end from (
        select count(*) as n from (
          select l.child_unit_id
            from public.assembly_links l
            join public.part_units c on c.id = l.child_unit_id
            join public.releases r on r.id = c.release_id
            join public.part_units p on p.id = l.parent_unit_id
            join public.part_master pm on pm.id = p.part_master_id
           where pm.kind = 'package' and r.label_scope = 'unit' and e.name like 'ป้าย%'
           group by l.child_unit_id having sum(greatest(l.qty, 1)) > 1
          union all
          select c.release_id
            from public.assembly_links l
            join public.part_units c on c.id = l.child_unit_id
            join public.releases r on r.id = c.release_id
            join public.part_units p on p.id = l.parent_unit_id
            join public.part_master pm on pm.id = p.part_master_id
           where pm.kind = 'package' and coalesce(r.qty, 0) > 0 and e.name like 'ล็อต%'
           group by c.release_id, r.qty having sum(greatest(l.qty, 1)) > r.qty) x) y)
    end as st
  from expect e
)
select ผล, ชนิด, ชื่อ from (
  select 0 as o, case when count(*) filter (where st = 'ok') = count(*) then '✓ ครบ ' else '✗ ได้ ' end
         || count(*) filter (where st = 'ok') || '/' || count(*) as ผล, '' as ชนิด, '' as ชื่อ from res
  union all
  select 1, '✗ ' || coalesce(st, 'ไม่มี'), kind, name from res where st is distinct from 'ok'
) x order by o, ชนิด, ชื่อ;

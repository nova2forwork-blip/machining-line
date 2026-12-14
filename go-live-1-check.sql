-- go-live-1-check.sql — ตรวจหลังรัน go-live-1.sql (ขึ้นจริงชุดที่ 1) · อ่านอย่างเดียว ไม่แก้อะไร
-- ผลที่ถูก: แถวเดียว "✓ ครบ 126/126" · ถ้ามีแถว ✗ = ยังไม่ได้รัน หรือรันไม่ครบ (ส่งแถวนั้นให้ Claude ดู)
--   fn = ฟังก์ชัน (เทียบเนื้อโค้ดด้วย md5 โดยตัดตัวขึ้นบรรทัด CR ออกก่อน — วางไฟล์แบบ CRLF หรือ LF ได้ผลเท่ากัน)
--   gone_fn = ฟังก์ชันเก่าที่ต้องถูกลบแล้ว · tbl / col / idx / trg / pol / bkt = ตาราง คอลัมน์ index trigger policy bucket
-- ค่าที่คาดไว้มาจากการซ้อม go-live-1.sql บนสำเนาข้อมูลจริง 2026-12-14
with expect(kind, name, h) as (values
  ('bkt', 'release-pdfs', null),
  ('col', 'container_plan.bunk_no', null),
  ('col', 'container_plan.col_no', null),
  ('col', 'container_plan.container_no', null),
  ('col', 'container_plan.id', null),
  ('col', 'container_plan.len_mm', null),
  ('col', 'container_plan.note', null),
  ('col', 'container_plan.project_id', null),
  ('col', 'container_plan.row_no', null),
  ('col', 'container_plan.shipment', null),
  ('col', 'container_plan.updated_at', null),
  ('col', 'container_plan.updated_by', null),
  ('col', 'container_plan.w_mm', null),
  ('col', 'container_shipment.load_date', null),
  ('col', 'container_shipment.project_id', null),
  ('col', 'container_shipment.shipment', null),
  ('col', 'container_shipment.updated_at', null),
  ('col', 'container_shipment.updated_by', null),
  ('col', 'materials.finish', null),
  ('col', 'materials.paint_m2m', null),
  ('col', 'materials.weight_per_m2', null),
  ('col', 'materials.width_mm', null),
  ('col', 'packing_box.box_no', null),
  ('col', 'packing_box.id', null),
  ('col', 'packing_box.items', null),
  ('col', 'packing_box.kind', null),
  ('col', 'packing_box.level', null),
  ('col', 'packing_box.location', null),
  ('col', 'packing_box.project_id', null),
  ('col', 'packing_box.title', null),
  ('col', 'packing_box.updated_at', null),
  ('col', 'packing_box.updated_by', null),
  ('col', 'packing_mod.changes', null),
  ('col', 'packing_mod.created_at', null),
  ('col', 'packing_mod.created_by', null),
  ('col', 'packing_mod.id', null),
  ('col', 'packing_mod.mod_no', null),
  ('col', 'packing_mod.project_id', null),
  ('col', 'packing_mod.reason', null),
  ('col', 'project_finishes.code', null),
  ('col', 'project_finishes.description', null),
  ('col', 'project_finishes.mode', null),
  ('col', 'project_finishes.project_id', null),
  ('col', 'project_finishes.source', null),
  ('col', 'project_finishes.updated_at', null),
  ('col', 'project_finishes.updated_by', null),
  ('col', 'release_plans.created_at', null),
  ('col', 'release_plans.created_by', null),
  ('col', 'release_plans.id', null),
  ('col', 'release_plans.plan', null),
  ('col', 'release_plans.project_id', null),
  ('col', 'release_plans.release_order', null),
  ('col', 'release_plans.status', null),
  ('col', 'release_plans.updated_at', null),
  ('col', 'release_plans.updated_by', null),
  ('col', 'releases.label_scope', null),
  ('fn', '_apply_material_weights_core(p_project_id uuid, p_dry_run boolean)', 'e880984a89e11f07ba7e6e99c7f4f1da'),
  ('fn', '_assembly_links_fill_pm()', '2eadad0ede62294c50db0bf7bf7fa5a5'),
  ('fn', '_perm(p_tbl text, p_act text)', '434cb042771fb5b646238afcc530b38a'),
  ('fn', '_pk_apply_to_bunk(p_project_id uuid, p_pm uuid, p_items jsonb)', '2c50dca8f0be53591304a6db5c39576a'),
  ('fn', '_pk_items_of_manifest(p_manifest jsonb)', 'd8c2f71a2cbeab1932f62149e77b1f07'),
  ('fn', '_rel_units_follow()', 'b4590bc33d3bcee0b249484ccb36c4f3'),
  ('fn', '_ro_key(p_raw text)', '14dbd848e78e7e523586a22c2e230fa2'),
  ('fn', 'apply_material_weights(p_token text, p_project_id uuid, p_dry_run boolean)', '149aa5c4561ccba6fdf0dac13695d84a'),
  ('fn', 'authz_audit_record(p_token text, p_action text, p_entity text, p_entity_id text, p_detail jsonb)', '4cee0e4c8ee9ea7d367d249f31a0be1e'),
  ('fn', 'authz_delete_project(p_token uuid, p_project_id uuid)', '202507192772d9703b5ae0d89383e891'),
  ('fn', 'authz_delete_release(p_token uuid, p_release_id uuid)', '747822cb592997802a0f87cbb13f7b7b'),
  ('fn', 'authz_update_release_header(p_token text, p_release_ids uuid[], p_release_order text, p_release_date timestamp with time zone, p_mdf_no text)', 'c203258ee067a0ac7422731e848cfe86'),
  ('fn', 'bunk_board(p_token uuid, p_project_id uuid)', '3f835038bb36e9376d37e6bbc30868e4'),
  ('fn', 'bunk_move_units(p_token uuid, p_project_id uuid, p_from uuid, p_to uuid, p_moves jsonb)', '27ffdac4e2496876c359828326d1efd8'),
  ('fn', 'capacity_area(p_token text, p_from timestamp with time zone, p_to timestamp with time zone, p_filters jsonb)', 'a034d95a2ae5753f928615876c64046e'),
  ('fn', 'capacity_backlog(p_token text, p_filters jsonb)', 'df53c70cf9090dbcb7de129f2c26cd8d'),
  ('fn', 'container_plan_list(p_token uuid, p_project_id uuid)', 'e492f0616b25d225e872c185d6ab038e'),
  ('fn', 'container_plan_save(p_token uuid, p_project_id uuid, p_rows jsonb, p_delete jsonb)', '225395dea46de7c911c0e7d2678ab748'),
  ('fn', 'create_operation(p_token text, p_name text, p_seq integer, p_op_type text)', 'd68c97ab6b3e338800ee0c24ee5a2048'),
  ('fn', 'create_release_batch(p_token uuid, p_project_id uuid, p_release_order text, p_release_date timestamp with time zone, p_released_by uuid, p_make_qr boolean, p_rows jsonb)', '72c90b5b4d36c5e78ac8b6b042ec04fd'),
  ('fn', 'create_release_batch_checked(p_token uuid, p_project_id uuid, p_release_order text, p_release_date timestamp with time zone, p_released_by uuid, p_make_qr boolean, p_rows jsonb, p_plan_ro text, p_limits jsonb)', 'a9692e2f2458d73745607b614a2fc686'),
  ('fn', 'finishes_list(p_project_id uuid)', '24c9447de0dc4fe1f6d3a347b22f5980'),
  ('fn', 'finishes_save(p_token text, p_project_id uuid, p_items jsonb)', '3108d89a307e32688ad4b7818233e90f'),
  ('fn', 'machine_day(p_token text)', 'c3dc1fea1cd568e439de2fa16c140efc'),
  ('fn', 'material_save(p_token text, p_id uuid, p_project_id uuid, p_inv text, p_wpm text, p_len text, p_qty text, p_note text, p_desc text, p_width text, p_paint text, p_wpm2 text)', 'f4153f06b5f32e824c3e7d98eda46cce'),
  ('fn', 'materials_list(p_project_id uuid)', '455a75a394d26417994d61328692fc12'),
  ('fn', 'materials_upsert_many(p_token text, p_project_id uuid, p_items jsonb, p_on_dup text)', '9a241da6c884f2699bcbba05223c2b73'),
  ('fn', 'packing_list(p_token uuid, p_project_id uuid)', '798d49382d94ec8450e5e60d47b4947c'),
  ('fn', 'packing_save(p_token uuid, p_project_id uuid, p_boxes jsonb, p_delete jsonb, p_mode text, p_reason text, p_changes jsonb)', 'd6db782adfaacedc79914109e77e7766'),
  ('fn', 'part_summary()', 'e926d4ec97f048d089a0bf577591a4b7'),
  ('fn', 'project_summary()', '5394cee4964d40bf9e13b7703944cf90'),
  ('fn', 'record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid, p_recorded_at timestamp with time zone, p_operation_id uuid)', 'c3122dd07241d2373432b946b7a7ab4b'),
  ('fn', 'release_op_progress(p_release_ids uuid[])', '2312a1eb6d2e6b7048fad9e49a526ce9'),
  ('fn', 'release_plan_list(p_token uuid, p_project_id uuid)', '4bf74d1e113da5c2c44c974cc80d86f3'),
  ('fn', 'release_plan_list_ro(p_token uuid, p_release_order text)', '83828c7d95e0bb7868ff231c2664a639'),
  ('fn', 'release_plan_meta(p_token uuid, p_project_id uuid)', '2b0418b9bbfd36a455a2a4da07ff152c'),
  ('fn', 'release_plan_list_ids(p_token uuid, p_ids uuid[])', '3f789f19d91088089820011931586b85'),
  ('fn', 'release_plan_save(p_token uuid, p_project_id uuid, p_release_order text, p_plan jsonb, p_id uuid, p_base_at timestamp with time zone)', 'dee242188ff2bae7c117bcf035a1554d'),
  ('fn', 'release_plan_set_status(p_token uuid, p_id uuid, p_status text, p_keep_lots boolean)', 'afffd3e4d88bf803eb0d8aab23cd352f'),
  ('fn', 'release_set_label_scope(p_token uuid, p_scopes jsonb)', '6e671a9d6270ca8b7f9032521171045d'),
  ('fn', 'session_probe(p_code text)', 'da898adf1a29346910e06bf193de1c40'),
  ('fn', 'session_probe_auth(p_code text, p_password text)', 'ba67c33a0f5d3ccf7fdaecf9617b142f'),
  ('fn', 'session_takeover(p_token uuid)', '965aa478170ad9fa15504dbda154c4f9'),
  ('fn', 'set_operation_type(p_token text, p_operation_id uuid, p_op_type text)', 'cf2e1ac07a2e8c70a498b317aac811bd'),
  ('fn', 'shipment_dates_get(p_token uuid, p_project_id uuid)', 'dde1f032ec90ba22217694032dcaff91'),
  ('fn', 'shipment_dates_set(p_token uuid, p_project_id uuid, p_dates jsonb)', '4b7829431f58e95196dc0d79d04652f0'),
  ('idx', 'container_plan_pkey', null),
  ('idx', 'container_plan_project_bunk_uniq', null),
  ('idx', 'container_plan_project_idx', null),
  ('idx', 'container_shipment_pkey', null),
  ('idx', 'packing_box_pkey', null),
  ('idx', 'packing_box_project_no_uniq', null),
  ('idx', 'packing_mod_pkey', null),
  ('idx', 'packing_mod_project_id_mod_no_key', null),
  ('idx', 'project_finishes_pkey', null),
  ('idx', 'release_plans_pkey', null),
  ('idx', 'release_plans_project_ro_live_uniq', null),
  ('tbl', 'container_plan', null),
  ('tbl', 'container_shipment', null),
  ('tbl', 'packing_box', null),
  ('tbl', 'packing_mod', null),
  ('tbl', 'project_finishes', null),
  ('tbl', 'release_plans', null),
  ('trg', 'assembly_links.trg_assembly_links_fill_pm', null),
  ('trg', 'releases.rel_units_follow', null),
  ('pol', 'storage.objects.release_pdfs_select', null),
  ('pol', 'storage.objects.release_pdfs_insert', null),
  ('pol', 'storage.objects.release_pdfs_update', null),
  ('pol', 'storage.objects.release_pdfs_delete', null),
  ('gone_fn', 'material_save(p_token text, p_id uuid, p_project_id uuid, p_inv text, p_wpm text, p_len text, p_qty text, p_note text, p_desc text)', null)
), res as (
  select kind, name,
    case kind
      when 'fn' then (select case when bool_or(md5(replace(p.prosrc, chr(13), '')) = e.h) then 'ok' else 'เวอร์ชันเก่า' end
                        from pg_proc p where p.pronamespace = 'public'::regnamespace
                         and p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = e.name)
      when 'gone_fn' then case when exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
                         and p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = e.name) then 'ยังไม่ถูกลบ' else 'ok' end
      when 'tbl' then case when to_regclass('public.' || e.name) is not null then 'ok' end
      when 'col' then case when exists (select 1 from information_schema.columns where table_schema = 'public'
                         and table_name || '.' || column_name = e.name) then 'ok' end
      when 'idx' then case when exists (select 1 from pg_indexes where schemaname = 'public' and indexname = e.name) then 'ok' end
      when 'trg' then case when exists (select 1 from pg_trigger t where not t.tgisinternal
                         and t.tgrelid::regclass::text || '.' || t.tgname = e.name) then 'ok' end
      when 'pol' then case when exists (select 1 from pg_policies where schemaname || '.' || tablename || '.' || policyname = e.name) then 'ok' end
      when 'bkt' then case when exists (select 1 from storage.buckets where id = e.name) then 'ok' end
    end as st
  from expect e
)
select ผล, ชนิด, ชื่อ from (
  select 0 as o, case when count(*) filter (where st = 'ok') = count(*) then '✓ ครบ ' else '✗ ได้ ' end
         || count(*) filter (where st = 'ok') || '/' || count(*) as ผล, '' as ชนิด, '' as ชื่อ from res
  union all
  select 1, '✗ ' || coalesce(st, 'ไม่มี'), kind, name from res where st is distinct from 'ok'
) x order by o, ชนิด, ชื่อ;

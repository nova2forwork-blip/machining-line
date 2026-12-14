-- ════════════════════════════════════════════════════════════════════
-- 2026-12-14  สำรองข้อมูลให้ครบ (ผู้ใช้: "แก้ช่องโหว่ backup ต่อ")
--   เดิม: จุดกู้คืนรายวันต่อโปรเจค (project_backups · cron_daily_backup) เก็บแค่ 6 ตาราง
--         projects / part_master / releases / part_units / scan_logs / machine_records
--         → ใบ Release (release_plans), BOM, วัสดุ, Modify, Packing / ตู้, งานประกอบ ไม่อยู่ในจุดกู้คืนเลย
--         ปุ่ม Export (backup_extra_export) ก็ไม่มี release_plans / Packing / ตู้ / งานประกอบ / ถังขยะ
--   แก้: 1) _mls_snapshot_project_core เก็บตารางเหล่านั้นของโปรเจคด้วย (ตารางที่ยังไม่มีใน DB = ข้าม)
--        2) restore_backup คืนตารางเหล่านั้นด้วย ทีละแถว (แถวที่ชน FK = นับเป็น failed ไม่ล้มทั้งงาน)
--           · ย้อนทั้งโปรเจค (replace): ลบ BOM / ลิงก์งานประกอบของโปรเจคก่อน — เดิมลบ Part ไม่ได้ (FK RESTRICT)
--             โปรเจคที่มี BOM / งานประกอบ จึงย้อนไม่ได้เลย · จุดกู้คืนรุ่นเก่า (ไม่มี BOM) + โปรเจคมี BOM = แจ้งให้ใช้แบบเติม
--           · ประวัติ Modify (แก้ / ลบไม่ได้) และถังขยะ = เติมเฉพาะที่หายไปเสมอ ไม่ลบ
--           · ปล่อยล็อตคืนแม้เลขล็อตมีประวัติ Modify (rel_reuse_guard) — เป็นของเดิมที่กู้คืน ไม่ใช่การปล่อยใหม่
--        3) _backup_extra_tables (ปุ่ม Export / นำเข้า) เพิ่มตารางที่ขาด
--        4) ปุ่มนำเข้า (backup_extra_import) + จุดกู้คืน: คืน BOM / ลิงก์งานประกอบได้แล้ว — เดิม id แบบ identity ทำให้ทุกแถวล้ม
--   ไม่เปลี่ยนชื่อ / พารามิเตอร์ของฟังก์ชันใด · คีย์ 6 ตารางเดิมในจุดกู้คืนเหมือนเดิม (จุดกู้คืนเก่ายังกู้ได้)
--   รันซ้ำได้ · ตัว migration ไม่ลบข้อมูล (การลบเกิดเฉพาะตอน admin สั่ง "ย้อนทั้งโปรเจค" ซึ่งลบข้อมูลของโปรเจคนั้นแล้วคืนจากจุดกู้คืน · คืนไม่ครบ = ยกเลิกทั้งงาน)
-- ════════════════════════════════════════════════════════════════════

-- ตารางเสริมต่อโปรเจค: ลำดับ = ลำดับการคืน (แม่ก่อนลูก) · scope = เงื่อนไขเลือกแถวของโปรเจค
--   $1 = project id · $2 = part_master ids · $3 = part_units ids · $4 = release_modifications ids
--   replace = ย้อนทั้งโปรเจคแล้วลบแถวของโปรเจคก่อนคืน (false = เติมเฉพาะที่หายไปเสมอ)
create or replace function public._backup_project_tables()
 returns table(t text, scope text, del boolean)
 language sql immutable
as $$
  values
    ('materials',                  'project_id = $1',                                                   true),
    ('bom_components',             'parent_pm_id in (select unnest($2)) or child_pm_id in (select unnest($2))',                   true),
    ('assembly_links',             'parent_unit_id in (select unnest($3)) or child_unit_id in (select unnest($3))',               true),
    ('assembly_batches',           'parent_unit_id in (select unnest($3))',                                          false),
    ('assembly_batch_items',       'child_unit_id in (select unnest($3)) or batch_id in (select b.id from public.assembly_batches b where b.parent_unit_id in (select unnest($3)))', false),
    ('packing_photos',             'parent_unit_id in (select unnest($3))',                                          false),
    ('release_plans',              'project_id = $1',                                                   true),
    ('project_finishes',           'project_id = $1',                                                   true),
    ('packing_box',                'project_id = $1',                                                   true),
    ('packing_mod',                'project_id = $1',                                                   true),
    ('container_plan',             'project_id = $1',                                                   true),
    ('container_shipment',         'project_id = $1',                                                   true),
    ('container_size',             'project_id = $1',                                                   true),
    ('shipment_site',              'project_id = $1',                                                   true),
    ('release_modifications',      'project_id = $1',                                                   false),
    ('release_modification_items', 'mod_id in (select unnest($4))',                                                  false),
    ('release_mod_reverts',        'project_id = $1',                                                   false),
    ('release_mod_date_log',       'mod_id in (select unnest($4))',                                                  false),
    ('release_cancelled_qr',       'mod_id in (select unnest($4)) or part_master_id in (select unnest($2))',                      false),
    ('release_trash',              'project_id = $1',                                                   false)
$$;
revoke all on function public._backup_project_tables() from public, anon, authenticated;

create or replace function public._mls_snapshot_project_core(p_project_id uuid, p_kind text default 'auto')
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare
  v_data jsonb; v_counts jsonb; v_total int; v_id uuid;
  v_code text; v_name text;
  c_proj int; c_pm int; c_rel int; c_pu int; c_sl int; c_mr int;
  v_parts uuid[]; v_units uuid[]; v_mods uuid[]; tb record; v_rows jsonb; v_n int; v_extra jsonb := '{}'::jsonb;
begin
  select code, name into v_code, v_name from public.projects where id = p_project_id;

  with
    pm  as (select * from public.part_master  where project_id = p_project_id),
    rel as (select * from public.releases     where part_master_id in (select id from pm)),
    pu  as (select * from public.part_units    where part_master_id in (select id from pm)
                                                or release_id in (select id from rel)),
    sl  as (select * from public.scan_logs     where part_unit_id in (select id from pu)),
    mr  as (select * from public.machine_records where part_master_id in (select id from pm)
                                                or release_id in (select id from rel)
                                                or part_unit_id in (select id from pu))
  select
    jsonb_build_object(
      'projects',        coalesce((select jsonb_agg(to_jsonb(p.*)) from public.projects p where p.id = p_project_id), '[]'::jsonb),
      'part_master',     coalesce((select jsonb_agg(to_jsonb(x.*)) from pm x),  '[]'::jsonb),
      'releases',        coalesce((select jsonb_agg(to_jsonb(x.*)) from rel x), '[]'::jsonb),
      'part_units',      coalesce((select jsonb_agg(to_jsonb(x.*)) from pu x),  '[]'::jsonb),
      'scan_logs',       coalesce((select jsonb_agg(to_jsonb(x.*)) from sl x),  '[]'::jsonb),
      'machine_records', coalesce((select jsonb_agg(to_jsonb(x.*)) from mr x),  '[]'::jsonb)
    ),
    (select count(*) from public.projects p where p.id = p_project_id),
    (select count(*) from pm), (select count(*) from rel),
    (select count(*) from pu), (select count(*) from sl), (select count(*) from mr),
    (select array_agg(id) from pm), (select array_agg(id) from pu)
  into v_data, c_proj, c_pm, c_rel, c_pu, c_sl, c_mr, v_parts, v_units;

  v_counts := jsonb_build_object('projects',c_proj,'part_master',c_pm,'releases',c_rel,
                                 'part_units',c_pu,'scan_logs',c_sl,'machine_records',c_mr);
  v_total  := c_proj + c_pm + c_rel + c_pu + c_sl + c_mr;

  -- ★ 2026-12-14 ตารางเสริมของโปรเจค (ใบ Release / BOM / วัสดุ / Modify / Packing / ตู้ / งานประกอบ / ถังขยะ)
  if to_regclass('public.release_modifications') is not null then
    select array_agg(id) into v_mods from public.release_modifications where project_id = p_project_id;
  end if;
  v_parts := coalesce(v_parts, '{}'); v_units := coalesce(v_units, '{}'); v_mods := coalesce(v_mods, '{}');
  for tb in select * from public._backup_project_tables() loop
    if to_regclass('public.' || tb.t) is null then continue; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb), count(*)::int from public.%I x where %s', tb.t, tb.scope)
      into v_rows, v_n using p_project_id, v_parts, v_units, v_mods;
    v_extra  := v_extra  || jsonb_build_object(tb.t, v_rows);   -- รวมแยกไว้ก่อน: ต่อเข้า v_data (หลาย MB) ทีละตาราง = คัดลอกทั้งก้อนทุกรอบ (ช้า 3 เท่า)
    v_counts := v_counts || jsonb_build_object(tb.t, v_n);
    v_total  := v_total + v_n;
  end loop;

  insert into public.project_backups(project_id, project_code, project_name, kind, row_counts, total_rows, data)
  values (p_project_id, v_code, v_name, coalesce(p_kind,'auto'), v_counts, v_total, v_data || v_extra)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public._mls_snapshot_project_core(uuid, text) from public, anon, authenticated;

-- เพิ่มแถวจาก JSON กลับเข้าตาราง ทีละแถว (ใช้ทั้งจุดกู้คืนและปุ่มนำเข้า)
--   overriding system value: bom_components / assembly_links / assembly_batch_items ใช้ id แบบ identity (generated always)
--     เดิม insert id เดิมกลับไม่ได้ ("cannot insert a non-DEFAULT value into column id") → ปุ่มนำเข้าคืน BOM / ลิงก์งานประกอบไม่ได้เลย
--   หลังเพิ่ม: เลื่อนตัวนับ id ให้เกิน id สูงสุด (กันแถวใหม่ชน id ที่คืนมา)
create or replace function public._backup_insert_rows(p_table text, p_rows jsonb)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $$
declare v_row jsonb; v_n int; v_ins int := 0; v_err int := 0; v_first text; v_seq text;
begin
  if to_regclass('public.' || p_table) is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('inserted', 0, 'failed', 0, 'error', null);
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    begin
      execute format('insert into public.%I overriding system value select * from jsonb_populate_record(null::public.%I, $1) on conflict do nothing', p_table, p_table)
        using v_row;
      get diagnostics v_n = row_count;
      v_ins := v_ins + v_n;
    exception when others then
      v_err := v_err + 1;
      if v_first is null then v_first := sqlerrm; end if;
    end;
  end loop;
  if v_ins > 0 and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = p_table
                            and c.column_name = 'id' and c.data_type in ('integer', 'bigint', 'smallint')) then
    v_seq := pg_get_serial_sequence('public.' || quote_ident(p_table), 'id');
    if v_seq is not null then
      execute format('select setval(%L, greatest((select coalesce(max(id), 0) from public.%I), (select last_value from %s)), true)', v_seq, p_table, v_seq);
    end if;
  end if;
  return jsonb_build_object('inserted', v_ins, 'failed', v_err, 'error', v_first);
end $$;
revoke all on function public._backup_insert_rows(text, jsonb) from public, anon, authenticated;

create or replace function public.restore_backup(p_token text, p_backup_id uuid, p_mode text default 'merge')
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $$
declare
  v_data jsonb; v_pid uuid; v_parts uuid[]; v_rels uuid[]; v_units uuid[];
  tb record; v_extra jsonb := '{}'::jsonb; v_has boolean; v_bad text; v_first text;
  -- ตารางที่หายไปกับการลบ Part / QR (ลบตรง หรือ ON DELETE CASCADE จาก part_units)
  v_lost text[] := array['bom_components', 'assembly_links', 'assembly_batches', 'assembly_batch_items', 'packing_photos'];
begin
  perform public._mls_require_admin(p_token);
  if p_mode not in ('merge','replace') then raise exception 'bad mode'; end if;

  select data into v_data from public.project_backups where id = p_backup_id;
  if v_data is null then raise exception 'backup not found'; end if;

  v_pid := (v_data->'projects'->0->>'id')::uuid;
  if v_pid is null then raise exception 'snapshot has no project'; end if;

  -- คืนล็อตเดิมที่มีประวัติ Modify ได้ (rel_reuse_guard ห้ามเฉพาะการปล่อยใหม่ด้วยเลขเก่า)
  perform set_config('mls.allow_lot_reuse', 'on', true);

  if p_mode = 'replace' then
    -- เก็บชุด id ของโปรเจคนี้ให้ครบ (ครอบทั้งลิงก์ทาง part_master_id และ release_id)
    -- เพื่อลบให้ปลอดภัยกับ foreign key — ลบลูกก่อนแม่
    select array_agg(id) into v_parts from public.part_master where project_id = v_pid;
    select array_agg(id) into v_rels  from public.releases   where part_master_id = any(v_parts);
    select array_agg(id) into v_units from public.part_units where part_master_id = any(v_parts) or release_id = any(v_rels);
    v_parts := coalesce(v_parts, '{}'); v_rels := coalesce(v_rels, '{}'); v_units := coalesce(v_units, '{}');

    -- จุดกู้คืนรุ่นก่อน 2026-12-14 ไม่มี BOM / งานประกอบ / รูปแพ็ค → ตารางเหล่านี้หายไปกับการลบ Part / QR
    --   (ลบตรง หรือ ON DELETE CASCADE) และคืนไม่ได้ → ไม่ยอมย้อนทั้งโปรเจค ถ้าโปรเจคมีข้อมูลในตารางนั้น
    for tb in select x.t, x.scope from public._backup_project_tables() x where x.t = any(v_lost) loop
      if to_regclass('public.' || tb.t) is null or (v_data ? tb.t) then continue; end if;
      execute format('select exists (select 1 from public.%I where %s)', tb.t, tb.scope) into v_has using v_pid, v_parts, v_units, '{}'::uuid[];
      if v_has then
        raise exception 'old_backup_no_bom: จุดกู้คืนนี้ทำก่อนระบบเก็บ BOM / งานประกอบ (%) — ย้อนทั้งโปรเจคไม่ได้ (ข้อมูลส่วนนี้จะหาย) ให้ใช้ "กู้เฉพาะที่หายไป" หรือเลือกจุดกู้คืนที่ใหม่กว่า', tb.t;
      end if;
    end loop;

    -- ตารางเสริมที่จุดกู้คืนมี = ลบของโปรเจคก่อน แล้วคืนจากจุดกู้คืน (ลูกก่อนแม่ = ไล่รายการจากท้าย)
    for tb in select x.t, x.scope from public._backup_project_tables() with ordinality x(t, scope, del, o) where x.del order by o desc loop
      if to_regclass('public.' || tb.t) is null or not (v_data ? tb.t) then continue; end if;
      execute format('delete from public.%I where %s', tb.t, tb.scope) using v_pid, v_parts, v_units, '{}'::uuid[];
    end loop;

    delete from public.scan_logs       where part_unit_id = any(v_units);
    delete from public.machine_records where part_master_id = any(v_parts) or release_id = any(v_rels) or part_unit_id = any(v_units);
    delete from public.part_units      where id = any(v_units);
    delete from public.releases        where id = any(v_rels);
    delete from public.part_master     where id = any(v_parts);
  end if;

  -- กัน FK (23503): ถ้า employee ที่ถูกอ้าง (released_by/employee_id) ถูกลบถาวรไปแล้ว
  -- สร้างพนักงานตัวแทน (ล็อก) ให้ก่อน เพื่อให้ re-insert ไม่ล้มทั้ง transaction
  insert into public.employees (id, code, name, role, password_hash, active)
  select refs.eid, 'IMPORT-' || left(refs.eid::text, 8),
         'พนักงานที่นำเข้า (' || left(refs.eid::text, 8) || ')', 'operator', '!', false
  from (
    select (r->>'released_by')::uuid as eid from jsonb_array_elements(coalesce(v_data->'releases','[]')) r where (r->>'released_by') is not null
    union
    select (r->>'employee_id')::uuid       from jsonb_array_elements(coalesce(v_data->'scan_logs','[]')) r where (r->>'employee_id') is not null
    union
    select (r->>'employee_id')::uuid       from jsonb_array_elements(coalesce(v_data->'machine_records','[]')) r where (r->>'employee_id') is not null
  ) refs
  where refs.eid is not null and not exists (select 1 from public.employees e where e.id = refs.eid)
  on conflict do nothing;

  -- ใช้ bare "on conflict do nothing" (ไม่ระบุ (id)) เพื่อครอบ unique index รอง
  -- ด้วย เช่น scan_logs(part_unit_id,operation_id) และ machine_records(client_id)
  -- ไม่งั้นแถวที่ id ไม่ชนแต่ค่า unique รองชน จะโยน 23505 แล้ว rollback ทั้ง transaction
  insert into public.projects        select * from jsonb_populate_recordset(null::public.projects,        v_data->'projects')        on conflict do nothing;
  insert into public.part_master     select * from jsonb_populate_recordset(null::public.part_master,     v_data->'part_master')     on conflict do nothing;
  insert into public.releases        select * from jsonb_populate_recordset(null::public.releases,        v_data->'releases')        on conflict do nothing;
  insert into public.part_units      select * from jsonb_populate_recordset(null::public.part_units,      v_data->'part_units')      on conflict do nothing;
  insert into public.scan_logs       select * from jsonb_populate_recordset(null::public.scan_logs,       v_data->'scan_logs')       on conflict do nothing;
  insert into public.machine_records select * from jsonb_populate_recordset(null::public.machine_records, v_data->'machine_records') on conflict do nothing;

  -- ★ 2026-12-14 ตารางเสริม: ทีละแถว — แถวที่ชน FK (เช่น พนักงานที่ถูกลบถาวร) ข้ามและนับไว้ ไม่ล้มทั้งงาน
  for tb in select x.t from public._backup_project_tables() x loop
    if to_regclass('public.' || tb.t) is null or jsonb_typeof(v_data->tb.t) <> 'array' then continue; end if;
    v_extra := v_extra || jsonb_build_object(tb.t, public._backup_insert_rows(tb.t, v_data->tb.t));
  end loop;

  -- ย้อนทั้งโปรเจค: ตารางที่ถูกลบไปก่อน (ลบตรง / cascade) ต้องคืนได้ครบ ไม่อย่างนั้นแถวนั้นหายถาวร
  --   → ยกเลิกทั้งงาน (ไม่มีอะไรเปลี่ยน) ให้ใช้ "กู้เฉพาะที่หายไป" แทน · แบบเติม: แถวที่คืนไม่ได้แค่นับไว้
  if p_mode = 'replace' then
    select x.t, v_extra->x.t->>'error' into v_bad, v_first
      from public._backup_project_tables() x
     where (x.del or x.t = any(v_lost)) and coalesce((v_extra->x.t->>'failed')::int, 0) > 0
     limit 1;
    if v_bad is not null then
      raise exception 'restore_incomplete: ย้อนทั้งโปรเจคไม่สำเร็จ — คืน % ไม่ครบ (%) · ไม่มีอะไรเปลี่ยน ให้ใช้ "กู้เฉพาะที่หายไป"', v_bad, v_first;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'mode', p_mode, 'project_id', v_pid, 'extra', v_extra);
end $$;

-- ปุ่ม Export / นำเข้า (ลำดับ = ลำดับการนำเข้า แม่ก่อนลูก) · 11 ตารางแรกเหมือนเดิม
create or replace function public._backup_extra_tables()
 returns text[]
 language sql immutable
as $$
  select array['app_settings', 'column_prefs', 'materials', 'bom_components', 'assembly_links',
               'release_modifications', 'release_modification_items', 'release_mod_reverts', 'release_mod_date_log',
               'release_cancelled_qr', 'machine_downtime',
               'release_plans', 'project_finishes', 'assembly_batches', 'assembly_batch_items', 'packing_photos',
               'packing_box', 'packing_mod', 'container_plan', 'container_shipment', 'container_size', 'shipment_site',
               'release_trash']::text[];
$$;

-- ปุ่มนำเข้า: ใช้ตัวเพิ่มแถวเดียวกัน (คืน BOM / ลิงก์งานประกอบได้แล้ว) · ผลลัพธ์รูปแบบเดิม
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

notify pgrst, 'reload schema';

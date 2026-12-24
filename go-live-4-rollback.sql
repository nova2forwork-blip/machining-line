-- ถอยชุด 4 (go-live-4.sql) — คืนฟังก์ชันเดิม 6 ตัว + ลบฟังก์ชันใหม่ · ทรานแซกชันเดียว · รันซ้ำได้
--   ตาราง scan_archive (หลักฐานว่าใครล้างอะไร) ไม่ลบ · หลังถอย ตารางนี้จะไม่อยู่ในการสำรองของแอป
--   ตัวกันสแกนที่ล้างแล้วกลับมา (trigger mr_archived) ตั้งใจคงไว้: คิวค้างในแท็บเล็ตที่ส่งหลังถอย จะไม่ทำให้สแกนที่ล้างแล้วคืนชีพ
--   ข้อจำกัดหลังถอย: (1) "กู้เฉพาะที่หายไป" กลับเป็นตัวเดิม → เอาสแกนที่ล้างแล้วกลับมาได้ อย่ากดจนกว่าจะขึ้นชุด 4 ใหม่
--                    (2) สแกนที่ลบด้วยเว็บเดิมหลังถอย ไม่มีประวัติ → คิวส่งซ้ำกลับมาได้ (เหมือนก่อนมีชุด 4)
--   ต้องถอยไฟล์นี้ก่อนถอย sec2 / ชุด 3
begin;

CREATE OR REPLACE FUNCTION public.edit_scan(p_token text, p_part_unit_id uuid, p_scanned_at timestamp with time zone, p_new_qty integer, p_weight numeric DEFAULT NULL::numeric, p_process_seconds integer DEFAULT NULL::integer, p_status text DEFAULT NULL::text, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_operation_ids uuid[] DEFAULT NULL::uuid[], p_material_length_mm numeric DEFAULT NULL::numeric, p_slow_reason text DEFAULT NULL::text, p_slow_note text DEFAULT NULL::text, p_machine_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp     public.employees;
  v_primary public.machine_records;
  v_perpc   numeric;
  v_wt      numeric;
  v_old_ts  timestamptz;
  v_new_ts  timestamptz;
  v_status  text;
  v_first   uuid;
  v_n       int;
  v_unit    public.part_units;
  v_rel     public.releases;
  v_pst     text;
  v_pid     uuid;
  v_top     uuid;
  v_inc     int;
  v_done    bigint;
  v_id      uuid;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if p_new_qty is null or p_new_qty < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_qty'); end if;
  if p_process_seconds is not null and p_process_seconds < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_seconds'); end if;
  -- ★ 2026-12-15 ไฟล์ 44 (F5): น้ำหนัก / ความยาววัสดุ ติดลบไม่รับ · NULL = ไม่แตะ / คิดอัตโนมัติ (เหมือนเดิม) · 0 รับ
  if p_weight is not null and (p_weight < 0 or p_weight = 'NaN') then return jsonb_build_object('ok', false, 'reason', 'bad_weight'); end if;
  if p_material_length_mm is not null and (p_material_length_mm < 0 or p_material_length_mm = 'NaN') then
    return jsonb_build_object('ok', false, 'reason', 'bad_length');
  end if;

  select * into v_primary from public.machine_records
   where part_unit_id = p_part_unit_id and quantity > 0
     and (p_machine_id is null or machine_id = p_machine_id)                       -- ★ เฉพาะเครื่องที่เลือก
     and (p_scanned_at is null or abs(extract(epoch from (recorded_at - p_scanned_at))) < 3)
   order by abs(extract(epoch from (recorded_at - coalesce(p_scanned_at, recorded_at)))), recorded_at desc   -- ★ ใกล้เวลาที่เลือกที่สุด
   limit 1;
  if v_primary.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  -- ★ 2026-12-15 ไฟล์ 44 ล็อกแบบเดียวกับ record_machine_work: advisory (รีลีส + ขั้นตอน) → projects FOR SHARE → releases FOR SHARE
  --   ขั้นตอนที่แตะ = ขั้นตอนเดิมของสแกน + ขั้นตอนใหม่ (ถ้าย้าย) · หลายตัว = ล็อกเรียงตามค่า (แก้สแกน 2 คนพร้อมกันไม่วนรอกัน)
  --   สแกนหน้าเครื่องถือล็อกตัวเดียว → รอกันตามคิว ไม่มี deadlock · ออฟฟิศปิดโปรเจกต์ / ยกเลิกรีลีส (UPDATE / FOR UPDATE) = รอกันตามลำดับเดียวกัน
  select * into v_unit from public.part_units where id = p_part_unit_id;
  v_top := case when p_operation_ids is not null and array_length(p_operation_ids, 1) >= 1 then p_operation_ids[1]
                else v_primary.operation_id end;
  perform pg_advisory_xact_lock(k.key)
     from (select distinct hashtextextended(coalesce(v_unit.release_id, v_unit.part_master_id, v_primary.release_id, v_primary.part_master_id)::text
                                            || ':' || coalesce(o::text, ''), 0) as key
             from unnest(array[v_primary.operation_id, v_top]) as o
            order by 1) k;

  -- ★ ไฟล์ 44 (F6): โปรเจกต์ปิด / รีลีสยกเลิก แก้สแกนไม่ได้ (กฎเดียวกับการสแกน · ต้องเปิดโปรเจกต์กลับก่อน) — รวมการลบสแกน
  select pm.project_id into v_pid from public.part_master pm where pm.id = coalesce(v_unit.part_master_id, v_primary.part_master_id);
  if v_pid is not null then
    select pj.status into v_pst from public.projects pj where pj.id = v_pid for share;
    if v_pst = 'closed' then return jsonb_build_object('ok', false, 'reason', 'project_closed'); end if;
  end if;
  if coalesce(v_unit.release_id, v_primary.release_id) is not null then
    select * into v_rel from public.releases where id = coalesce(v_unit.release_id, v_primary.release_id) for share;
    if v_rel.mod_cancelled_at is not null then
      return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version);
    end if;
  end if;

  -- อ่านแถวสแกนใหม่หลังได้ล็อก (อีกคนเพิ่งแก้ / ลบ แถวเดียวกัน → ใช้ค่าล่าสุด)
  v_id := v_primary.id;
  select * into v_primary from public.machine_records where id = v_id and quantity > 0;
  if v_primary.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  -- ★ ไฟล์ 44 (F4): เพดานจำนวน
  --   ป้ายใบละชิ้น (label_scope 'unit') : 0 หรือ 1 เท่านั้น
  --   ยอดของรีลีสในขั้นตอนนี้ (ทุกเครื่อง) ≤ releases.qty — ตรวจเฉพาะเมื่อยอดของขั้นตอนนั้น "เพิ่มขึ้น"
  --     (จำนวนไม่เพิ่ม = ผ่านเสมอ · ย้ายไปขั้นตอนอื่น = ขั้นตอนใหม่ได้เพิ่มทั้งจำนวน) · ไม่มีรีลีส / ไม่มีจำนวนสั่ง = ไม่ตรวจ
  if v_rel.label_scope = 'unit' and p_new_qty > 1 then
    return jsonb_build_object('ok', false, 'reason', 'unit_qty');
  end if;
  v_inc := p_new_qty - case when v_top is not distinct from v_primary.operation_id then v_primary.quantity else 0 end;
  if v_inc > 0 and v_rel.id is not null and v_rel.qty is not null then
    select coalesce(sum(mr.quantity), 0) into v_done
      from public.machine_records mr
     where mr.release_id = v_rel.id and mr.operation_id is not distinct from v_top;
    if v_done + v_inc > v_rel.qty then
      return jsonb_build_object('ok', false, 'reason', 'over_qty', 'done', v_done, 'total', v_rel.qty, 'qty', p_new_qty);
    end if;
  end if;

  v_old_ts := v_primary.recorded_at;

  if p_new_qty = 0 then
    delete from public.machine_records
     where part_unit_id = p_part_unit_id
       and machine_id is not distinct from v_primary.machine_id                     -- ★ ไม่ลบแถวของเครื่องอื่น
       and abs(extract(epoch from (recorded_at - v_old_ts))) < 3;
    get diagnostics v_n = row_count;
    if not exists (select 1 from public.machine_records where part_unit_id = p_part_unit_id) then
      update public.part_units set status = 'released'
       where id = p_part_unit_id and status is distinct from 'released';
    end if;
    return jsonb_build_object('ok', true, 'mode', 'delete', 'removed', v_n);
  end if;

  v_perpc := coalesce(
    v_primary.weight / nullif(v_primary.quantity, 0),
    (select pu.weight from public.part_units pu where pu.id = p_part_unit_id),
    (select pm.unit_weight from public.part_units pu join public.part_master pm on pm.id = pu.part_master_id where pu.id = p_part_unit_id),
    0);
  -- ★ น้ำหนักเดิม 0 (ตอนสแกนยังไม่มีน้ำหนัก) → ใช้น้ำหนักต่อชิ้นปัจจุบันของป้าย/เบอร์
  if coalesce(v_perpc, 0) = 0 then
    v_perpc := coalesce(
      nullif((select pu.weight from public.part_units pu where pu.id = p_part_unit_id), 0),
      (select pm.unit_weight from public.part_units pu join public.part_master pm on pm.id = pu.part_master_id where pu.id = p_part_unit_id),
      0);
  end if;
  v_wt := round(case when p_weight is not null then p_weight
                     when p_new_qty = v_primary.quantity and coalesce(v_primary.weight, 0) > 0 then v_primary.weight
                     else p_new_qty * v_perpc end, 3);
  v_new_ts := coalesce(p_recorded_at, v_old_ts);
  v_status := lower(btrim(coalesce(nullif(btrim(coalesce(p_status, '')), ''), v_primary.status)));
  if v_status not in ('finished', 'inprocess') then return jsonb_build_object('ok', false, 'reason', 'bad_status'); end if;

  update public.machine_records
     set quantity           = p_new_qty,
         weight             = v_wt,
         process_seconds    = coalesce(p_process_seconds, process_seconds),
         status             = v_status,
         material_length_mm = coalesce(p_material_length_mm, material_length_mm),
         recorded_at        = v_new_ts
   where id = v_primary.id;

  if p_slow_reason is not null then
    update public.machine_records
       set slow_reason = nullif(btrim(p_slow_reason), ''), slow_note = nullif(btrim(p_slow_note), '')
     where id = v_primary.id;
  end if;

  if p_operation_ids is not null and array_length(p_operation_ids, 1) >= 1 then
    v_first := p_operation_ids[1];
    update public.machine_records set operation_id = v_first where id = v_primary.id;
    delete from public.machine_records
     where part_unit_id = p_part_unit_id and quantity = 0
       and machine_id is not distinct from v_primary.machine_id                     -- ★
       and abs(extract(epoch from (recorded_at - v_old_ts))) < 3;
    if array_length(p_operation_ids, 1) > 1 then
      -- ★ B11: คนทำ = คนทำเดิมของสแกนนี้ (ไม่ใช่คนแก้) · ค่าแช่แข็ง (เบอร์/MDF/INV/REQ/M) = ของเดิม
      insert into public.machine_records
        (machine_id, operation_id, part_master_id, release_id, part_unit_id,
         quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at,
         snap_part_no, snap_mdf_no, snap_inv, snap_req, snap_mod)
      select v_primary.machine_id, t.oid, v_primary.part_master_id, v_primary.release_id, p_part_unit_id,
             0, coalesce(p_material_length_mm, v_primary.material_length_mm), 0, 0, v_status,
             coalesce(v_primary.employee_id, v_emp.id), gen_random_uuid(),
             v_new_ts + (t.i * interval '1 millisecond'),
             v_primary.snap_part_no, v_primary.snap_mdf_no, v_primary.snap_inv, v_primary.snap_req, v_primary.snap_mod
        from unnest(p_operation_ids[2:array_length(p_operation_ids, 1)]) with ordinality as t(oid, i)
       where t.oid is distinct from v_first;
    end if;
  else
    if (p_status is not null and p_status <> '') or p_recorded_at is not null or p_material_length_mm is not null then
      update public.machine_records
         set status             = v_status,
             material_length_mm = coalesce(p_material_length_mm, material_length_mm),
             recorded_at        = case when p_recorded_at is not null then v_new_ts + interval '1 millisecond' else recorded_at end
       where part_unit_id = p_part_unit_id and quantity = 0
         and machine_id is not distinct from v_primary.machine_id                   -- ★
         and abs(extract(epoch from (recorded_at - v_old_ts))) < 3;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'mode', 'set', 'quantity', p_new_qty, 'weight', v_wt);
end;
$function$;

CREATE OR REPLACE FUNCTION public.remove_assembly_child(p_token text, p_parent_unit_id uuid, p_child_unit_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp public.employees; v_del int;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  perform public._asm_lock_units(array[p_parent_unit_id, p_child_unit_id]);
  delete from public.assembly_links
    where parent_unit_id = p_parent_unit_id and child_unit_id = p_child_unit_id;
  get diagnostics v_del = row_count;
  return jsonb_build_object('ok', true, 'removed', v_del);
end $function$;

CREATE OR REPLACE FUNCTION public._backup_project_tables()
 RETURNS TABLE(t text, scope text, del boolean)
 LANGUAGE sql
 IMMUTABLE
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public._backup_extra_tables()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select array['app_settings', 'column_prefs', 'materials', 'bom_components', 'assembly_links',
               'release_modifications', 'release_modification_items', 'release_mod_reverts', 'release_mod_date_log',
               'release_cancelled_qr', 'machine_downtime',
               'release_plans', 'project_finishes', 'assembly_batches', 'assembly_batch_items', 'packing_photos',
               'packing_box', 'packing_mod', 'container_plan', 'container_shipment', 'container_size', 'shipment_site',
               'release_trash']::text[];
$function$;

CREATE OR REPLACE FUNCTION public.authz_clear_scans_unit(p_token text, p_part_unit_id uuid, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_mr int; v_sl int;
begin
  perform public._mls_require_admin(p_token);
  if p_part_unit_id is null then return jsonb_build_object('ok', false, 'reason', 'bad_request'); end if;

  select count(*) into v_mr from public.machine_records where part_unit_id = p_part_unit_id;
  select count(*) into v_sl from public.scan_logs      where part_unit_id = p_part_unit_id;

  if coalesce(p_preview, false) then
    return jsonb_build_object('ok', true, 'preview', true, 'machine_records', v_mr, 'scan_logs', v_sl);
  end if;

  delete from public.machine_records where part_unit_id = p_part_unit_id;
  delete from public.scan_logs      where part_unit_id = p_part_unit_id;
  update public.part_units set status = 'released', steps_done = 0
    where id = p_part_unit_id and (status <> 'released' or steps_done <> 0);

  return jsonb_build_object('ok', true, 'deleted', true, 'machine_records', v_mr, 'scan_logs', v_sl);
end $function$;

CREATE OR REPLACE FUNCTION public.restore_backup(p_token text, p_backup_id uuid, p_mode text DEFAULT 'merge'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '60s'
AS $function$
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
end $function$;

drop function if exists public.scan_clear(text, uuid, uuid, text, text, boolean, uuid);
drop function if exists public.scan_clear_preview(text, text, uuid);
drop function if exists public._scan_clear_core(public.employees, uuid, uuid, text, text, boolean, uuid);
drop function if exists public._scan_guard(uuid, uuid[], uuid, integer, uuid[]);
drop function if exists public._scan_drop_ids(uuid, uuid);
drop function if exists public._scan_op_rank(uuid);
drop function if exists public._scan_rounds(uuid[]);
drop function if exists public._scan_round_id(uuid);
drop function if exists public._scan_status_fix(uuid, boolean);
drop function if exists public._scan_lock_ops(uuid, uuid[]);
drop trigger if exists al_lot_hold on public.assembly_links;
drop function if exists public._asm_lot_hold();
drop function if exists public._scan_cleared_info(uuid, uuid, uuid);

commit;
notify pgrst, 'reload schema';

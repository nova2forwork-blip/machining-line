-- ★ 2026-12-10 ผู้ใช้: "ลบ p-005 แล้วลงใหม่แล้ว แต่พวก M เก่าๆ ยังอยู่" → ไล่ช่องโหว่ "ผูกด้วยชื่อ / เลข แล้วค้าง" (SIM5 ยืนยัน)
--   1) packing_save: เปลี่ยนเลขกล่อง → แถวแผนตู้ (container_plan) ย้ายตามกล่อง ไม่ค้างที่ชื่อเก่า (เดิม: กล่องผี + กล่องใหม่ชื่อเก่าได้ค่าเก่า)
--      แถวแผนตู้ที่วางไว้ก่อนมีกล่อง = ตั้งใจ ไม่ล้าง
--   2) ลบใบ: จดเลขล็อตตอนลบ · กู้คืน: มีล็อตใหม่เลขเดียวกันเกิดระหว่างนั้น = ไม่ให้กู้ (reason lots_changed) กันล็อตของใบอื่นปน
--   3) ลบโปรเจค: ล้างประวัติ Modify ของโปรเจคนั้นด้วย (เดิมค้างถาวร) — trigger กันลบยังกันทุกกรณีอื่นเหมือนเดิม
--   6) ลบใบ = ประวัติ Modify ของล็อตใบนั้น (ที่ไม่มีแถวในล็อตแล้ว) ย้ายไปถังขยะด้วย (เปลี่ยนชื่อเป็น "<เลขล็อต>#DEL:<id ใบ>")
--      → ใบใหม่เลขเดิมไม่เห็นของในถัง (ล็อต P-005 · M-001 ได้ปกติ) · กู้คืน = ย้ายกลับ · ลบถาวร = ล้างทิ้ง
--   4) ปล่อยล็อตเลขที่มีประวัติ Modify ค้าง (ล็อตเดิมถูกลบหมดแล้ว) — กันที่ฐานข้อมูล ทุกทาง (Wizard / เพิ่ม Release / นำเข้า / ปล่อยล็อต)
--      เดิมได้ M ต่อของเก่า + origin snapshot ของล็อตเก่า (SIM6)
--   5) รหัสโปรเจคซ้ำแบบต่างแค่ตัวพิมพ์ / ช่องว่าง (sim6-x กับ SIM6-X) → กันเหมือนรหัสซ้ำ (โปรเจคที่ซ้ำอยู่แล้วไม่ถูกแตะ)
--   รันซ้ำได้ (create or replace / drop trigger if exists)

-- เลขล็อตทั้งหมดของเลขใบ (P-005, P-005.1 …) ในโปรเจค — ใช้วิธีเทียบเลขเดียวกับ release_plan_set_status (has_lots)
create or replace function public._plan_lot_nos(p_project_id uuid, p_num text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(distinct upper(btrim(r.release_order))), '[]'::jsonb)
    from public.releases r join public.part_master pm on pm.id = r.part_master_id
   where pm.project_id = p_project_id
     and substring(upper(btrim(coalesce(r.release_order, ''))) from '^P\s*-?\s*0*([0-9]+)') = p_num;
$$;
revoke all on function public._plan_lot_nos(uuid, text) from public, anon, authenticated;

-- ลบหลักฐาน Modify ได้เฉพาะตอนลบโปรเจค (authz_delete_project ตั้ง mls.relmod_purge) และโปรเจคนั้นถูกลบไปแล้วจริง
create or replace function public._relmod_purging(p_row jsonb)
returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_set text := coalesce(current_setting('mls.relmod_purge', true), ''); v_prj uuid;
  v_plan text := coalesce(current_setting('mls.relmod_purge_plan', true), ''); v_ro text;
begin
  -- ลบถาวรใบจากถังขยะ: ลบได้เฉพาะประวัติที่ย้ายไปถังพร้อมใบ / ล็อตนั้น (release_order ลงท้าย #DEL:<id ใบ> / #LOT:<batch>)
  if v_plan <> '' then
    v_ro := p_row->>'release_order';
    if nullif(p_row->>'mod_id', '') is not null then
      select m.release_order into v_ro from public.release_modifications m where m.id = (p_row->>'mod_id')::uuid;
    end if;
    if v_ro like '%#' || v_plan then return true; end if;   -- v_plan = 'DEL:<id ใบ>' (ลบถาวรใบ) หรือ 'LOT:<batch>' (ลบถาวรล็อตในถัง)
  end if;
  if v_set = '' then return false; end if;
  v_prj := nullif(p_row->>'project_id', '')::uuid;
  if v_prj is null and nullif(p_row->>'mod_id', '') is not null then
    select m.project_id into v_prj from public.release_modifications m where m.id = (p_row->>'mod_id')::uuid;
  end if;
  if v_prj is null and nullif(p_row->>'part_master_id', '') is not null then   -- QR ที่ยกเลิก ไม่มี mod_id: Part ของโปรเจคถูกลบไปแล้ว
    if not exists (select 1 from public.part_master pm where pm.id = (p_row->>'part_master_id')::uuid) then v_prj := v_set::uuid; end if;
  end if;
  return v_prj is not null and v_prj::text = v_set and not exists (select 1 from public.projects p where p.id = v_prj);
end $$;
revoke all on function public._relmod_purging(jsonb) from public, anon, authenticated;

create or replace function public._relmod_immutable() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and public._relmod_purging(to_jsonb(old)) then return old; end if;
  raise exception 'หลักฐานการ Modify แก้ไข/ลบไม่ได้ (append-only)';
end; $$;

create or replace function public._relmod_mod_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('mls.relmod_setdate', true), '') = 'on'
     and (to_jsonb(new) - 'doc_date') = (to_jsonb(old) - 'doc_date') then
    return new;
  end if;
  -- ย้ายประวัติไป / กลับจากถังขยะพร้อมใบ (_relmod_trash_lots): เปลี่ยนได้แค่ release_order
  if tg_op = 'UPDATE' and coalesce(current_setting('mls.relmod_trash', true), '') = 'on'
     and (to_jsonb(new) - 'release_order') = (to_jsonb(old) - 'release_order') then
    return new;
  end if;
  if tg_op = 'DELETE' and public._relmod_purging(to_jsonb(old)) then return old; end if;
  raise exception 'หลักฐานการ Modify แก้ไข/ลบไม่ได้ (append-only)';
end; $$;

create or replace function public._relmod_cqr_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('mls.relmod_revert', true), '') = 'on' then
    return old;
  end if;
  if tg_op = 'DELETE' and public._relmod_purging(to_jsonb(old)) then return old; end if;
  raise exception 'หลักฐานการ Modify แก้ไข/ลบไม่ได้ (append-only)';
end; $$;

-- ย้ายประวัติ Modify ของล็อตใบนี้ไปถังขยะ (p_restore = false) / ย้ายกลับ (true)
--   ย้ายเฉพาะเลขล็อตที่ไม่มีแถวใน releases แล้ว (ลบใบแบบเก็บล็อต = ประวัติอยู่กับล็อตที่ยังมีอยู่ ไม่ย้าย)
--   ย้ายกลับไม่ได้ถ้าเลขล็อตนั้นมีประวัติใหม่แล้ว (ใบใหม่เลขเดิม Modify ไว้) → ok false, reason mods_taken
create or replace function public._relmod_trash_lots(p_plan_id uuid, p_restore boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_prj uuid; v_ro text; v_num text; v_tag text := '#DEL:' || p_plan_id::text; v_n int := 0; v_taken jsonb;
begin
  if to_regclass('public.release_modifications') is null then return jsonb_build_object('ok', true, 'moved', 0); end if;
  select project_id, release_order into v_prj, v_ro from public.release_plans where id = p_plan_id;
  v_num := substring(upper(btrim(coalesce(v_ro, ''))) from '^P\s*-?\s*0*([0-9]+)');
  if v_prj is null or v_num is null then return jsonb_build_object('ok', true, 'moved', 0); end if;
  if p_restore then
    select coalesce(jsonb_agg(distinct m.release_order), '[]'::jsonb) into v_taken
      from public.release_modifications m
     where m.project_id = v_prj and m.release_order in (select replace(t.release_order, v_tag, '') from public.release_modifications t
                                                         where t.project_id = v_prj and t.release_order like '%' || v_tag);
    if v_taken <> '[]'::jsonb then return jsonb_build_object('ok', false, 'reason', 'mods_taken', 'lots', v_taken); end if;
    perform set_config('mls.relmod_trash', 'on', true);
    update public.release_modifications m set release_order = replace(m.release_order, v_tag, '') where m.project_id = v_prj and m.release_order like '%' || v_tag;
    get diagnostics v_n = row_count;
    update public.release_mod_reverts rv set release_order = replace(rv.release_order, v_tag, '') where rv.project_id = v_prj and rv.release_order like '%' || v_tag;
  else
    perform set_config('mls.relmod_trash', 'on', true);
    update public.release_modifications m set release_order = m.release_order || v_tag
     where m.project_id = v_prj and position('#' in m.release_order) = 0
       and substring(upper(btrim(m.release_order)) from '^P\s*-?\s*0*([0-9]+)') = v_num
       and not exists (select 1 from public.releases r join public.part_master pm on pm.id = r.part_master_id
                        where pm.project_id = v_prj and r.release_order = m.release_order);
    get diagnostics v_n = row_count;
    update public.release_mod_reverts rv set release_order = rv.release_order || v_tag
     where rv.project_id = v_prj and position('#' in rv.release_order) = 0
       and exists (select 1 from public.release_modifications m where m.id = rv.mod_id and m.release_order like '%' || v_tag);
  end if;
  perform set_config('mls.relmod_trash', '', true);
  return jsonb_build_object('ok', true, 'moved', v_n);
end $$;
revoke all on function public._relmod_trash_lots(uuid, boolean) from public, anon, authenticated;

create or replace function public.authz_delete_project(p_token uuid, p_project_id uuid) returns void
  language plpgsql security definer
  set search_path to 'public'
  set statement_timeout to '20s'
as $$
declare v_parts uuid[]; v_rel uuid[]; v_units uuid[]; v_cross text;
begin
  perform public._require(p_token, 'admin');
  select array_agg(id) into v_parts from public.part_master where project_id = p_project_id;
  if v_parts is not null then
    -- Part ของโปรเจคนี้ถูกใช้เป็นลูกใน BOM ของ Part โปรเจคอื่น → หยุด (ไม่แตะ BOM ของโปรเจคอื่น)
    select string_agg(distinct c.part_no || ' (ใน ' || p.part_no || ')', ', ') into v_cross
      from public.bom_components b
      join public.part_master c on c.id = b.child_pm_id
      join public.part_master p on p.id = b.parent_pm_id
     where b.child_pm_id = any(v_parts) and not (b.parent_pm_id = any(v_parts));
    if v_cross is not null then
      raise exception 'ลบโปรเจคไม่ได้ — Part ของโปรเจคนี้เป็นลูกใน BOM ของโปรเจคอื่น: %', v_cross using errcode = 'P0001';
    end if;

    select array_agg(id) into v_rel from public.releases where part_master_id = any(v_parts);
    select array_agg(id) into v_units from public.part_units
     where part_master_id = any(v_parts) or (v_rel is not null and release_id = any(v_rel));

    -- งานหน้าเครื่อง (ไม่มี cascade)
    delete from public.machine_records
     where part_master_id = any(v_parts)
        or (v_rel is not null and release_id = any(v_rel))
        or (v_units is not null and part_unit_id = any(v_units));

    if v_units is not null then
      delete from public.assembly_links where child_unit_id = any(v_units) or parent_unit_id = any(v_units);
      delete from public.scan_logs where part_unit_id = any(v_units);
      delete from public.part_units where id = any(v_units);
    end if;
    if v_rel is not null then
      delete from public.releases where id = any(v_rel);
    end if;

    -- BOM ของโปรเจคนี้ (แม่หรือลูกเป็น Part ของโปรเจคนี้ — เช็คข้างบนแล้วว่าไม่มีของโปรเจคอื่น)
    delete from public.bom_components where parent_pm_id = any(v_parts) or child_pm_id = any(v_parts);
    delete from public.part_master where id = any(v_parts);
  end if;
  delete from public.projects where id = p_project_id;
  -- ★ 2026-12-10 ประวัติ Modify ของโปรเจคที่ลบ (append-only ไม่มี FK) เดิมค้างถาวร → ล้างตามหลังลบโปรเจค
  --   trigger กันลบยอมเฉพาะเมื่อ mls.relmod_purge = id โปรเจคนี้ และโปรเจคนี้ไม่มีอยู่แล้ว (_relmod_purging)
  if to_regclass('public.release_modifications') is not null then   -- เว็บที่ยังไม่มีระบบ Modify = ข้าม
  perform set_config('mls.relmod_purge', p_project_id::text, true);
  delete from public.release_cancelled_qr q
   where q.mod_id in (select m.id from public.release_modifications m where m.project_id = p_project_id)
      or (v_parts is not null and q.part_master_id = any(v_parts));
  delete from public.release_mod_date_log d where d.mod_id in (select m.id from public.release_modifications m where m.project_id = p_project_id);
  delete from public.release_mod_reverts rv where rv.project_id = p_project_id;
  delete from public.release_modification_items i where i.mod_id in (select m.id from public.release_modifications m where m.project_id = p_project_id);
  delete from public.release_modifications m where m.project_id = p_project_id;
  perform set_config('mls.relmod_purge', '', true);
  end if;
end $$;

create or replace function public.release_plan_set_status(p_token uuid, p_id uuid, p_status text, p_keep_lots boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_emp  uuid;
  v_prj  uuid;
  v_num  text;
  v_ro   text;
  v_kind text;
  v_role text;
begin
  v_role := public._require(p_token, 'office');
  if p_status not in ('active', 'closed', 'cancelled') then
    return jsonb_build_object('ok', false, 'reason', 'bad_status');
  end if;
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_status = 'cancelled' then
    select p.project_id, substring(upper(btrim(p.release_order)) from '^P\s*-?\s*0*([0-9]+)'), upper(btrim(p.release_order)), coalesce(p.plan->>'kind', '')
      into v_prj, v_num, v_ro, v_kind
      from public.release_plans p where p.id = p_id;
    if v_prj is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
    -- ★ 2026-11-12 ลบใบหลัก (Release) = แอดมินเท่านั้น · ร่าง (DRAFT:) / คลัง (LIB) ยังลบได้ตามเดิม
    if public._rank(v_role) < public._rank('admin') and v_kind not in ('draft', 'lib') and v_ro not like 'DRAFT:%' and v_ro <> 'LIB' then
      return jsonb_build_object('ok', false, 'reason', 'admin_only');
    end if;
    if not coalesce(p_keep_lots, false) and v_num is not null and exists (
         select 1 from public.releases r
           join public.part_master pm on pm.id = r.part_master_id
          where pm.project_id = v_prj
            and substring(upper(btrim(coalesce(r.release_order, ''))) from '^P\s*-?\s*0*([0-9]+)') = v_num) then
      return jsonb_build_object('ok', false, 'reason', 'has_lots');
    end if;
  end if;
  -- ★ 2026-12-10 จดเลขล็อตที่มีอยู่ตอนลบ (_delLots) → กู้คืนทีหลัง เทียบว่ามีล็อตใหม่เลขเดียวกันเกิดขึ้นระหว่างนั้นไหม (ล็อตของใบอื่นจะปนเข้าใบที่กู้)
  if p_status = 'cancelled' and v_num is not null then
    update public.release_plans set plan = coalesce(plan, '{}'::jsonb) || jsonb_build_object('_delLots', public._plan_lot_nos(v_prj, v_num)) where id = p_id;
  end if;
  update public.release_plans set status = p_status, updated_by = v_emp, updated_at = now() where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  -- ★ 2026-12-10 ลบใบหลัก = ประวัติ Modify ของล็อตใบนี้ย้ายไปถังขยะด้วย (ใบใหม่เลขเดิมเริ่ม M-001 · ล็อต P-005 ได้)
  if p_status = 'cancelled' and v_num is not null then perform public._relmod_trash_lots(p_id, false); end if;
  return jsonb_build_object('ok', true);
end $function$;

create or replace function public.release_plan_restore(p_token uuid, p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid; v_prj uuid; v_ro text; v_num text; v_was jsonb; v_now jsonb;
begin
  perform public._require(p_token, 'admin');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  select project_id, release_order into v_prj, v_ro from public.release_plans where id = p_id and status = 'cancelled';
  if v_prj is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('relplan:' || v_prj::text || ':' || public._ro_key(v_ro), 0));
  if exists (select 1 from public.release_plans
              where project_id = v_prj and id <> p_id and status <> 'cancelled'
                and public._ro_key(release_order) = public._ro_key(v_ro)) then
    return jsonb_build_object('ok', false, 'reason', 'ro_taken');
  end if;
  -- ★ 2026-12-10 ระหว่างที่ใบนี้อยู่ในถังขยะ มีล็อตเลขเดียวกันเกิดใหม่ (ใบใหม่เลขเดิมปล่อยไว้) → กู้แล้วล็อตของใบนั้นจะปนเข้าใบนี้ = ไม่ให้กู้
  select substring(upper(btrim(v_ro)) from '^P\s*-?\s*0*([0-9]+)'), plan->'_delLots' into v_num, v_was from public.release_plans where id = p_id;
  if v_num is not null and jsonb_typeof(v_was) = 'array' then   -- ใบที่ลบก่อนมี _delLots (ก่อน migration นี้) = กู้ได้แบบเดิม
    v_now := public._plan_lot_nos(v_prj, v_num);
    if exists (select 1 from jsonb_array_elements_text(v_now) n
                where not (n.value in (select jsonb_array_elements_text(coalesce(case when jsonb_typeof(v_was) = 'array' then v_was end, '[]'::jsonb))))) then
      return jsonb_build_object('ok', false, 'reason', 'lots_changed', 'lots', v_now);
    end if;
  end if;
  -- ★ 2026-12-10 ประวัติ Modify ที่ย้ายไปถังพร้อมใบ → ย้ายกลับ (เลขล็อตนั้นมีประวัติใหม่แล้ว = ไม่ให้กู้)
  v_now := public._relmod_trash_lots(p_id, true);
  if (v_now->>'ok')::boolean is false then return v_now; end if;
  update public.release_plans set status = 'active', plan = plan - '_delLots', updated_by = v_emp, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.packing_save(p_token uuid, p_project_id uuid, p_boxes jsonb, p_delete jsonb, p_mode text, p_reason text, p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp uuid; b jsonb; i jsonb; v_no text; v_id uuid; v_kind text; v_pm uuid; v_err text; v_n int := 0; v_del int := 0; v_mod int; v_f text;
  v_ship text; v_cntr text; v_at timestamptz; v_foot jsonb; v_cols jsonb;
  v_old text;
begin
  perform public._require(p_token, 'office');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_project_id is null or not exists (select 1 from public.projects where id = p_project_id) then return jsonb_build_object('ok', false, 'reason', 'bad_project'); end if;
  if jsonb_typeof(coalesce(p_boxes, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_delete, '[]'::jsonb)) <> 'array' or coalesce(p_mode, '') not in ('normal', 'modify') then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  if p_mode = 'modify' and btrim(coalesce(p_reason, '')) = '' then return jsonb_build_object('ok', false, 'reason', 'need_reason'); end if;
  if jsonb_array_length(coalesce(p_boxes, '[]'::jsonb)) > 3000 then return jsonb_build_object('ok', false, 'reason', 'too_many'); end if;

  -- ลบกล่อง (แถวของตารางนี้ + ที่อยู่ชิป / ตู้ของกล่องนั้น) — บั้งของหน้าเครื่องไม่ถูกลบ
  delete from public.container_plan c using public.packing_box x
   where x.project_id = p_project_id and x.id in (select (d #>> '{}')::uuid from jsonb_array_elements(coalesce(p_delete, '[]'::jsonb)) d)
     and c.project_id = p_project_id and upper(regexp_replace(c.bunk_no, '\s+', '', 'g')) = upper(regexp_replace(x.box_no, '\s+', '', 'g'));
  delete from public.packing_box x where x.project_id = p_project_id and x.id in (select (d #>> '{}')::uuid from jsonb_array_elements(coalesce(p_delete, '[]'::jsonb)) d);
  get diagnostics v_del = row_count;

  for b in select * from jsonb_array_elements(coalesce(p_boxes, '[]'::jsonb)) loop
    v_no := upper(btrim(coalesce(b->>'box_no', '')));
    if v_no = '' or length(v_no) > 60 then raise exception 'pk_bad_box:%', v_no; end if;
    v_kind := case when b->>'kind' = 'panel' then 'panel' else 'loose' end;
    if jsonb_typeof(coalesce(b->'items', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(b->'items', '[]'::jsonb)) > 2000 then raise exception 'pk_bad_items:%', v_no; end if;
    for i in select * from jsonb_array_elements(coalesce(b->'items', '[]'::jsonb)) loop
      if btrim(coalesce(i->>'item', '')) = '' and not (v_kind = 'loose' and btrim(coalesce(i->>'desc', '')) <> '') then raise exception 'pk_bad_item:%', v_no; end if;
      if coalesce(i->>'qty', '') !~ '^\d+(\.\d+)?$' or (i->>'qty')::numeric <= 0 or (i->>'qty')::numeric > 1000000 then raise exception 'pk_bad_qty:%:%', v_no, upper(btrim(i->>'item')); end if;
      foreach v_f in array array['len', 'w', 'h', 'wt'] loop
        if coalesce(i->>v_f, '') <> '' and ((i->>v_f) !~ '^\d+(\.\d+)?$' or (i->>v_f)::numeric > 1000000) then raise exception 'pk_bad_number:%:%', v_no, upper(btrim(i->>'item')); end if;
      end loop;
    end loop;
    -- ★ 2026-12-08 ท้ายฟอร์ม (กรอกเอง): N.W. / G.W. (Kg. / Lbs) · Bunk Size / Box Size — เก็บเฉพาะคีย์ที่รู้จัก เป็นข้อความสั้น
    v_foot := '{}'::jsonb;
    if jsonb_typeof(b->'foot') = 'object' then
      select coalesce(jsonb_object_agg(k, left(btrim(b->'foot'->>k), 60)), '{}'::jsonb) into v_foot
        from unnest(array['nw_kg', 'nw_lb', 'gw_kg', 'gw_lb', 'size']) k where btrim(coalesce(b->'foot'->>k, '')) <> '';
    end if;
    -- คอลัมน์ตามไฟล์จริง: [{ h, k }] ไม่เกิน 20 ช่อง · k ที่รู้จักเท่านั้น · หัวยาวไม่เกิน 60
    v_cols := '[]'::jsonb;
    if jsonb_typeof(b->'cols') = 'array' then
      select coalesce(jsonb_agg(jsonb_build_object('h', left(btrim(c->>'h'), 60), 'k', c->>'k') order by o), '[]'::jsonb) into v_cols
        from jsonb_array_elements(b->'cols') with ordinality t(c, o)
       where o <= 20 and jsonb_typeof(c) = 'object' and btrim(coalesce(c->>'h', '')) <> ''
         and c->>'k' in ('no', 'item', 'desc', 'len', 'w', 'h', 'inch', 'win', 'hin', 'sqm', 'unit', 'qty', 'wt', 'x');
    end if;
    v_id := nullif(b->>'id', '')::uuid;
    begin
      if v_id is not null then
        -- ★ สองคนเปิดตารางพร้อมกัน: กล่องนี้ถูกแก้หลังจากที่ผู้ส่งโหลดมา ("at" ไม่ตรง) → ไม่บันทึกทับ (ล็อกแถวก่อนเทียบ)
        select x.updated_at, x.box_no into v_at, v_old from public.packing_box x where x.id = v_id and x.project_id = p_project_id for update;
        if not found then raise exception 'pk_not_found:%', v_no; end if;
        if coalesce(b->>'at', '') <> '' and v_at is distinct from (b->>'at')::timestamptz then raise exception 'pk_conflict:%', v_no; end if;
        update public.packing_box x set box_no = v_no, kind = v_kind, title = btrim(coalesce(b->>'title', '')), location = btrim(coalesce(b->>'location', '')),
               level = btrim(coalesce(b->>'level', '')), items = coalesce(b->'items', '[]'::jsonb), foot = v_foot, cols = v_cols, updated_by = v_emp, updated_at = now()
         where x.id = v_id and x.project_id = p_project_id;
        if not found then raise exception 'pk_not_found:%', v_no; end if;
        -- ★ 2026-12-10 เปลี่ยนเลขกล่อง (B-1 → B-2): ตำแหน่งตู้ / แถว / ช่อง / ขนาด / หมายเหตุ ย้ายตามกล่อง — เดิมค้างที่ชื่อเก่า (กล่องผีในแผนตู้ + กล่อง B-1 ใหม่ได้ค่าเก่าไป)
        if upper(regexp_replace(v_old, '\s+', '', 'g')) <> upper(regexp_replace(v_no, '\s+', '', 'g')) then
          if exists (select 1 from public.container_plan c where c.project_id = p_project_id and upper(regexp_replace(c.bunk_no, '\s+', '', 'g')) = upper(regexp_replace(v_no, '\s+', '', 'g'))) then
            delete from public.container_plan c where c.project_id = p_project_id and upper(regexp_replace(c.bunk_no, '\s+', '', 'g')) = upper(regexp_replace(v_old, '\s+', '', 'g'));
          else
            update public.container_plan c set bunk_no = v_no, updated_by = v_emp, updated_at = now()
             where c.project_id = p_project_id and upper(regexp_replace(c.bunk_no, '\s+', '', 'g')) = upper(regexp_replace(v_old, '\s+', '', 'g'));
          end if;
        end if;
      else
        insert into public.packing_box (project_id, box_no, kind, title, location, level, items, foot, cols, updated_by)
        values (p_project_id, v_no, v_kind, btrim(coalesce(b->>'title', '')), btrim(coalesce(b->>'location', '')), btrim(coalesce(b->>'level', '')), coalesce(b->'items', '[]'::jsonb), v_foot, v_cols, v_emp)
        on conflict (project_id, upper(regexp_replace(box_no, '\s+', '', 'g'))) do update
           set kind = excluded.kind, title = excluded.title, location = excluded.location, level = excluded.level, items = excluded.items, foot = excluded.foot, cols = excluded.cols, updated_by = excluded.updated_by, updated_at = now();
      end if;
    exception when unique_violation then raise exception 'pk_duplicate:%', v_no;
    end;
    -- ชิป / ตู้ → container_plan (ตู้เปลี่ยน = ตำแหน่งแถว / ช่องเดิมใช้ไม่ได้แล้ว · ขนาดบั้งคงเดิม)
    v_ship := btrim(coalesce(b->>'ship', '')); v_cntr := upper(btrim(coalesce(b->>'cntr', '')));
    insert into public.container_plan (project_id, shipment, container_no, bunk_no, updated_by) values (p_project_id, v_ship, v_cntr, v_no, v_emp)
    on conflict (project_id, upper(regexp_replace(bunk_no, '\s+', '', 'g'))) do update
       set shipment = excluded.shipment,
           row_no = case when public.container_plan.container_no = excluded.container_no then public.container_plan.row_no else null end,
           col_no = case when public.container_plan.container_no = excluded.container_no then public.container_plan.col_no else null end,
           container_no = excluded.container_no, updated_by = excluded.updated_by, updated_at = now();
    -- กล่องนี้เป็นบั้งของหน้าเครื่อง → เขียนใบบั้ง + BOM ให้ตรงกัน
    select pm.id into v_pm from public.part_master pm
     where pm.project_id = p_project_id and pm.kind = 'package'
       and upper(regexp_replace(coalesce(nullif(btrim(pm.pkg_meta->>'bunk_no'), ''), pm.part_no), '\s+', '', 'g')) = upper(regexp_replace(v_no, '\s+', '', 'g'))
     limit 1;
    if v_pm is not null then
      v_err := public._pk_apply_to_bunk(p_project_id, v_pm, coalesce(b->'items', '[]'::jsonb));
      if v_err is not null then raise exception 'pk_%:%', split_part(v_err, ':', 1), v_no || ':' || split_part(v_err, ':', 2); end if;
    end if;
    v_n := v_n + 1;
  end loop;

  if p_mode = 'modify' then
    perform pg_advisory_xact_lock(hashtextextended('packmod:' || p_project_id::text, 0));
    select coalesce(max(mod_no), 0) + 1 into v_mod from public.packing_mod where project_id = p_project_id;
    insert into public.packing_mod (project_id, mod_no, reason, changes, created_by)
    values (p_project_id, v_mod, btrim(p_reason), case when jsonb_typeof(coalesce(p_changes, '[]'::jsonb)) = 'array' then coalesce(p_changes, '[]'::jsonb) else '[]'::jsonb end, v_emp);
  end if;
  return jsonb_build_object('ok', true, 'saved', v_n, 'deleted', v_del, 'mod_no', v_mod);
exception
  when raise_exception then
    if sqlerrm like 'pk\_%' then
      return jsonb_build_object('ok', false, 'reason', split_part(substr(sqlerrm, 4), ':', 1), 'box', split_part(sqlerrm, ':', 2), 'unit', split_part(sqlerrm, ':', 3));
    end if;
    raise;
end $function$;

create or replace function public.release_plan_purge(p_token uuid, p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require(p_token, 'admin');
  -- ★ 2026-12-10 ประวัติ Modify ที่ย้ายไปถังพร้อมใบนี้ → ลบทิ้งด้วย (เฉพาะของใบนี้ #DEL:<id> · trigger ยอมผ่าน _relmod_purging)
  if to_regclass('public.release_modifications') is not null
     and exists (select 1 from public.release_plans where id = p_id and status = 'cancelled' and upper(btrim(release_order)) <> 'LIB') then
    perform set_config('mls.relmod_purge_plan', 'DEL:' || p_id::text, true);
    delete from public.release_cancelled_qr q where q.mod_id in (select m.id from public.release_modifications m where m.release_order like '%#DEL:' || p_id::text);
    delete from public.release_mod_date_log d where d.mod_id in (select m.id from public.release_modifications m where m.release_order like '%#DEL:' || p_id::text);
    delete from public.release_mod_reverts rv where rv.release_order like '%#DEL:' || p_id::text
       or rv.mod_id in (select m.id from public.release_modifications m where m.release_order like '%#DEL:' || p_id::text);
    delete from public.release_modification_items i where i.mod_id in (select m.id from public.release_modifications m where m.release_order like '%#DEL:' || p_id::text);
    delete from public.release_modifications m where m.release_order like '%#DEL:' || p_id::text;
    perform set_config('mls.relmod_purge_plan', '', true);
  end if;
  delete from public.release_plans where id = p_id and status = 'cancelled'
     and upper(btrim(release_order)) <> 'LIB';
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- 4) ล็อตเลขนี้ไม่มีแถวแล้ว แต่มีประวัติ Modify = เลขของล็อตที่ถูกลบ → ห้ามปล่อยซ้ำ (แอปเลือกเลขถัดไปให้ · ข้ามได้ด้วย mls.allow_lot_reuse = on)
create or replace function public._rel_reuse_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_prj uuid;
begin
  if coalesce(current_setting('mls.allow_lot_reuse', true), '') = 'on' or btrim(coalesce(new.release_order, '')) = ''
     or to_regclass('public.release_modifications') is null then return new; end if;
  select pm.project_id into v_prj from public.part_master pm where pm.id = new.part_master_id;
  if v_prj is null then return new; end if;
  if exists (select 1 from public.release_modifications m where m.project_id = v_prj and m.release_order = new.release_order)
     and not exists (select 1 from public.releases r join public.part_master pm on pm.id = r.part_master_id
                      where pm.project_id = v_prj and r.release_order = new.release_order) then
    raise exception 'lot_has_old_mods: เลขล็อต % เคยใช้กับใบที่ลบไปแล้ว และยังมีประวัติ Modify ผูกอยู่ (แก้ / ลบไม่ได้) — ใช้เลขล็อตอื่น เช่น %.1', new.release_order, new.release_order
      using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists rel_reuse_guard on public.releases;
create trigger rel_reuse_guard before insert on public.releases for each row execute function public._rel_reuse_guard();

-- 5) รหัสโปรเจค: ตัดช่องว่างหัวท้าย + ห้ามซ้ำแบบไม่สนตัวพิมพ์ / ช่องว่าง (errcode 23505 = แอปแสดง "รหัสโปรเจค … มีอยู่แล้ว")
create or replace function public._project_code_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.code := btrim(coalesce(new.code, ''));
  if tg_op = 'UPDATE' and upper(regexp_replace(new.code, '\s+', '', 'g')) = upper(regexp_replace(coalesce(old.code, ''), '\s+', '', 'g')) then return new; end if;
  if exists (select 1 from public.projects p
              where p.id <> new.id and upper(regexp_replace(p.code, '\s+', '', 'g')) = upper(regexp_replace(new.code, '\s+', '', 'g'))) then
    raise exception 'duplicate key: project code % already exists', new.code using errcode = '23505';
  end if;
  return new;
end $$;
drop trigger if exists project_code_guard on public.projects;
create trigger project_code_guard before insert or update of code on public.projects for each row execute function public._project_code_guard();

notify pgrst, 'reload schema';

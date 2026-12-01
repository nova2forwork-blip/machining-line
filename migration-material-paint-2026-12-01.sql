-- ════════════════════════════════════════════════════════════════════════════
-- migration-material-paint-2026-12-01.sql — บันทึก Material: Painting Perimeter (พื้นที่พ่นสี) + นำเข้าจาก take-off
--   รัน 1 ครั้งใน Supabase SQL Editor · รันซ้ำได้ · ไม่แก้ข้อมูลเดิม · ต้องรัน migration-sheet-width-2026-11-30.sql ก่อน
--   ผู้ใช้ 2026-12-01: "บันทึก Material น้ำหนัก ความยาว พื้นที่พ่นสี ได้ที่ take off ของโปรเจค"
--     ไฟล์ <โปรเจค>\5.Material Take Off\Alum Extrusion\<code>-TW-INV-Mxx.xls: Inventory Code │ Weight (Kg/m) │ Painting Perimeter (mm) │ Order Length (mm)
--   materials.paint_m2m = พื้นที่พ่นสีต่อเมตร (ตร.ม./ม.) = Painting Perimeter เป็นเมตร (ไฟล์จริง 941 / 942 แถวเขียนเป็นเมตร เช่น 0.106 แม้หัวเขียน (mm))
--   พื้นที่พ่นสี / เส้น (ตร.ม.) = paint_m2m × ความยาว ÷ 1000 · รวม = × จำนวนเส้น
--   materials_upsert_many รับ paint + src ('takeoff') + ref (ชื่อไฟล์) · material_save รับ p_paint
-- ════════════════════════════════════════════════════════════════════════════

alter table public.materials add column if not exists paint_m2m numeric;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'materials_paint_ok' and conrelid = 'public.materials'::regclass) then
    alter table public.materials add constraint materials_paint_ok check (paint_m2m is null or paint_m2m >= 0);
  end if;
end $$;

-- material_save เพิ่ม p_paint (ลบตัวเดิม 10 ตัวแปรก่อน — ไม่งั้นเรียกแบบเดิมจะชนกัน 2 ตัว)
drop function if exists public.material_save(text, uuid, uuid, text, text, text, text, text, text, text);

CREATE OR REPLACE FUNCTION public.material_save(p_token text, p_id uuid, p_project_id uuid, p_inv text, p_wpm text DEFAULT NULL::text, p_len text DEFAULT NULL::text, p_qty text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_desc text DEFAULT NULL::text, p_width text DEFAULT NULL::text, p_paint text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp public.employees;
  v_row public.materials;
  v_inv text := btrim(coalesce(p_inv, ''));
  v_wpm numeric := public._mat_num(p_wpm);
  v_len numeric := public._mat_num(p_len);
  v_qty numeric := public._mat_num(p_qty);
  v_wid numeric := public._mat_num(p_width);
  v_paint numeric := public._mat_num(p_paint);   -- ★ 2026-12-01 พื้นที่พ่นสี (ตร.ม. / ม.)
  v_scope uuid;
  v_dup uuid;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if v_inv = '' then return jsonb_build_object('ok', false, 'reason', 'bad_inv'); end if;
  if public._mat_is_scrap(v_inv) then v_wpm := null; end if;   -- ★ เศษ: ไม่เก็บน้ำหนัก
  if v_wpm = 'NaN'::numeric or v_len = 'NaN'::numeric or v_qty = 'NaN'::numeric or v_wid = 'NaN'::numeric
     or v_paint = 'NaN'::numeric or v_paint < 0
     or v_wpm < 0 or v_len < 0 or v_qty < 0 or v_wid < 0 or (v_qty is not null and v_qty <> trunc(v_qty)) then
    return jsonb_build_object('ok', false, 'reason', 'bad_number');
  end if;

  if p_id is not null then
    select * into v_row from public.materials where id = p_id for update;
    if v_row.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
    v_scope := v_row.project_id;
  else
    v_scope := p_project_id;
    if v_scope is not null and not exists (select 1 from public.projects where id = v_scope) then
      return jsonb_build_object('ok', false, 'reason', 'no_project');
    end if;
  end if;

  select id into v_dup from public.materials
   where coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_scope, '00000000-0000-0000-0000-000000000000'::uuid)
     and upper(btrim(inv_code)) = upper(v_inv)
     and (p_id is null or id <> p_id)
   limit 1;
  if v_dup is not null then return jsonb_build_object('ok', false, 'reason', 'duplicate', 'id', v_dup); end if;

  if p_id is null then
    insert into public.materials (project_id, inv_code, description, weight_per_m, length_mm, width_mm, paint_m2m, qty, note, source, created_by, updated_by)
    values (v_scope, v_inv, nullif(btrim(coalesce(p_desc, '')), ''), v_wpm, v_len, v_wid, v_paint, v_qty::int,
            nullif(btrim(coalesce(p_note, '')), ''), 'manual', v_emp.id, v_emp.id)
    returning * into v_row;
  else
    update public.materials set
      inv_code = v_inv, weight_per_m = v_wpm, length_mm = v_len, qty = v_qty::int,
      width_mm = case when p_width is null then width_mm else v_wid end,
      paint_m2m = case when p_paint is null then paint_m2m else v_paint end,
      note = nullif(btrim(coalesce(p_note, '')), ''),
      description = case when p_desc is null then description else nullif(btrim(p_desc), '') end,
      updated_by = v_emp.id, updated_at = now()
    where id = p_id
    returning * into v_row;
  end if;
  return jsonb_build_object('ok', true, 'row', to_jsonb(v_row));
exception when unique_violation then
  return jsonb_build_object('ok', false, 'reason', 'duplicate');
end; $function$;

CREATE OR REPLACE FUNCTION public.materials_list(p_project_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with m as (
    select * from public.materials where project_id is null or project_id = p_project_id
  ),
  used as (
    select upper(btrim(pm.material)) as k, pm.project_id, count(*)::int as n
    from public.part_master pm
    where pm.material is not null and btrim(pm.material) <> ''
      and upper(btrim(pm.material)) in (select upper(btrim(inv_code)) from m)
    group by 1, 2
  ),
  r as (
    select m.id, m.project_id, m.inv_code, m.description, m.weight_per_m, m.length_mm, m.width_mm, m.paint_m2m, m.qty, m.note, m.source, m.source_ref,
           m.created_at, m.updated_at,
           (select coalesce(e.name, e.code) from public.employees e where e.id = coalesce(m.updated_by, m.created_by)) as by_name,
           coalesce((select sum(u.n) from used u where u.k = upper(btrim(m.inv_code))
                      and (m.project_id is null or u.project_id = m.project_id)), 0)::int as used_parts,
           (select count(distinct u.project_id) from used u where u.k = upper(btrim(m.inv_code)))::int as used_projects
    from m
  )
  select jsonb_build_object(
    'project', coalesce((select jsonb_agg(to_jsonb(r) order by upper(btrim(r.inv_code))) from r where r.project_id is not null), '[]'::jsonb),
    'center',  coalesce((select jsonb_agg(to_jsonb(r) order by upper(btrim(r.inv_code))) from r where r.project_id is null), '[]'::jsonb),
    'counts',  coalesce((select jsonb_object_agg(coalesce(c.project_id::text, 'center'), c.n)
                          from (select project_id, count(*)::int as n from public.materials group by project_id) c), '{}'::jsonb)
  );
$function$;

CREATE OR REPLACE FUNCTION public.materials_upsert_many(p_token text, p_project_id uuid, p_items jsonb, p_on_dup text DEFAULT 'skip'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '20s'
AS $function$
declare
  v_emp public.employees;
  v_it jsonb;
  v_inv text; v_k text;
  v_wpm numeric; v_len numeric; v_qty numeric; v_wid numeric; v_note text; v_desc text;
  v_paint numeric; v_src text; v_ref text;
  v_seen text[] := '{}';
  v_ex public.materials;
  v_added int := 0; v_updated int := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_upd_inv jsonb := '[]'::jsonb;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if p_project_id is not null and not exists (select 1 from public.projects where id = p_project_id) then
    return jsonb_build_object('ok', false, 'reason', 'no_project');
  end if;
  if jsonb_typeof(p_items) <> 'array' then return jsonb_build_object('ok', false, 'reason', 'bad_items'); end if;

  for v_it in select * from jsonb_array_elements(p_items) loop
    v_inv := btrim(coalesce(v_it->>'inv', ''));
    if v_inv = '' then v_skipped := v_skipped || jsonb_build_object('inv', '', 'reason', 'bad_inv'); continue; end if;
    v_k := upper(v_inv);
    v_wpm := case when public._mat_is_scrap(v_inv) then null else public._mat_num(v_it->>'wpm') end;   -- ★ เศษ: ไม่เก็บน้ำหนัก
    v_len := public._mat_num(v_it->>'len'); v_qty := public._mat_num(v_it->>'qty'); v_wid := public._mat_num(v_it->>'width');
    v_paint := public._mat_num(v_it->>'paint');   -- ★ 2026-12-01 พื้นที่พ่นสี ตร.ม. ต่อเมตร (Painting Perimeter จาก take-off)
    v_src := case when v_it->>'src' = 'takeoff' then 'takeoff' else 'manual' end; v_ref := nullif(left(btrim(coalesce(v_it->>'ref', '')), 120), '');
    v_note := nullif(btrim(coalesce(v_it->>'note', '')), '');
    v_desc := nullif(btrim(coalesce(v_it->>'desc', '')), '');
    if v_wpm = 'NaN'::numeric or v_len = 'NaN'::numeric or v_qty = 'NaN'::numeric or v_wid = 'NaN'::numeric
       or v_paint = 'NaN'::numeric or v_paint < 0
       or v_wpm < 0 or v_len < 0 or v_qty < 0 or v_wid < 0 or (v_qty is not null and v_qty <> trunc(v_qty)) then
      v_skipped := v_skipped || jsonb_build_object('inv', v_inv, 'reason', 'bad_number'); continue;
    end if;
    if v_k = any(v_seen) then v_skipped := v_skipped || jsonb_build_object('inv', v_inv, 'reason', 'dup_in_list'); continue; end if;
    v_seen := v_seen || v_k;

    select * into v_ex from public.materials
     where coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_project_id, '00000000-0000-0000-0000-000000000000'::uuid)
       and upper(btrim(inv_code)) = v_k
     for update;
    if v_ex.id is not null then
      if p_on_dup = 'update' then
        update public.materials set
          weight_per_m = case when public._mat_is_scrap(inv_code) then null else coalesce(v_wpm, weight_per_m) end,
          length_mm = coalesce(v_len, length_mm), width_mm = coalesce(v_wid, width_mm), paint_m2m = coalesce(v_paint, paint_m2m),
          qty = coalesce(v_qty::int, qty), note = coalesce(v_note, note),
          description = coalesce(v_desc, description),
          updated_by = v_emp.id, updated_at = now()
         where id = v_ex.id;
        v_updated := v_updated + 1;
        v_upd_inv := v_upd_inv || to_jsonb(v_ex.inv_code);
      else
        v_skipped := v_skipped || jsonb_build_object('inv', v_inv, 'reason', 'exists');
      end if;
      v_ex := null;
      continue;
    end if;
    insert into public.materials (project_id, inv_code, description, weight_per_m, length_mm, width_mm, paint_m2m, qty, note, source, source_ref, created_by, updated_by)
    values (p_project_id, v_inv, v_desc, v_wpm, v_len, v_wid, v_paint, v_qty::int, v_note, v_src, v_ref, v_emp.id, v_emp.id)
    on conflict do nothing;
    if found then v_added := v_added + 1;
    else v_skipped := v_skipped || jsonb_build_object('inv', v_inv, 'reason', 'exists'); end if;
  end loop;
  return jsonb_build_object('ok', true, 'added', v_added, 'updated', v_updated, 'skipped', v_skipped, 'updated_inv', v_upd_inv);
end; $function$;

revoke all on function public.material_save(text, uuid, uuid, text, text, text, text, text, text, text, text) from public;
grant execute on function public.material_save(text, uuid, uuid, text, text, text, text, text, text, text, text) to anon, authenticated;

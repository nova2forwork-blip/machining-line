-- ════════════════════════════════════════════════════════════════════════════
-- migration-material-paint-2026-12-01.sql — บันทึก Material: Painting Perimeter (พื้นที่พ่นสี) + นำเข้าจาก take-off
--   รัน 1 ครั้งใน Supabase SQL Editor · รันซ้ำได้ · ไม่แก้ข้อมูลเดิม · ต้องรัน migration-sheet-width-2026-11-30.sql ก่อน
--   ผู้ใช้ 2026-12-01: "บันทึก Material น้ำหนัก ความยาว พื้นที่พ่นสี ได้ที่ take off ของโปรเจค"
--     ไฟล์ <โปรเจค>\5.Material Take Off\Alum Extrusion\<code>-TW-INV-Mxx.xls: Inventory Code │ Weight (Kg/m) │ Painting Perimeter (mm) │ Order Length (mm)
--   materials.paint_m2m = พื้นที่พ่นสีต่อเมตร (ตร.ม./ม.) = Painting Perimeter เป็นเมตร (ไฟล์จริง 941 / 942 แถวเขียนเป็นเมตร เช่น 0.106 แม้หัวเขียน (mm))
--   พื้นที่พ่นสี / เส้น (ตร.ม.) = paint_m2m × ความยาว ÷ 1000 · รวม = × จำนวนเส้น
--   materials_upsert_many รับ paint + src ('takeoff') + ref (ชื่อไฟล์) · material_save รับ p_paint
--   ★ 2026-12-01 ผู้ใช้: "น้ำหนัก แผ่น ชีสมาไหม" → วัสดุแผ่น (Alum Panel / Galvanized … take-off: TYPE │ Width │ Length │ TOTAL │ AREA (M2) │ WEIGHT(KG))
--     materials.weight_per_m2 = น้ำหนักต่อ ตร.ม. ของแผ่น (= WEIGHT ÷ AREA) · ชิ้นงานพับ น้ำหนัก/ชิ้น = แผ่นคลี่ (DEVELOP SIZE) กว้าง × ยาว ÷ 1,000,000 × กก./ตร.ม.
--     material_save รับ p_wpm2 · materials_upsert_many รับ wpm2 · apply_material_weights คิดชิ้นงานพับด้วย (ขนาดแผ่นคลี่จากแถว LIB ของ release_plans: plan->'dev')
--   ★ 2026-12-01 ผู้ใช้: "DO Post Paint ทำเลย" + "สีมาจาก take off"
--     materials.finish = รหัสสีของ INV (ช่อง Finish (Color) ใน take-off: A / B / C / D / XA / F1 …)
--     project_finishes = ตาราง Colour Code Legend ของโปรเจค (A = (F2) 2-COAT VALSPAR WHITE … · C = ZINC CHROMATE · D = MILL FINISH)
--       mode = วิธีคิดในใบ DO Post Paint: 'kg' (Chromate คิดน้ำหนัก) · 'area' (พ่นสี คิดพื้นที่) · 'skip' (ไม่ส่งพ่น เช่น MILL FINISH) · null = เดาจากคำอธิบาย
--     finishes_list(project) · finishes_save(token, project, items[{code, desc, mode}]) — ออฟฟิศ / หัวหน้า / แอดมิน
-- ════════════════════════════════════════════════════════════════════════════

alter table public.materials add column if not exists paint_m2m numeric;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'materials_paint_ok' and conrelid = 'public.materials'::regclass) then
    alter table public.materials add constraint materials_paint_ok check (paint_m2m is null or paint_m2m >= 0);
  end if;
end $$;
alter table public.materials add column if not exists weight_per_m2 numeric;   -- ★ 2026-12-01 กก. / ตร.ม. (วัสดุแผ่น)
alter table public.materials add column if not exists finish text;             -- ★ 2026-12-01 รหัสสีของ INV จาก take-off (Finish (Color))
create table if not exists public.project_finishes (
  project_id uuid not null references public.projects(id) on delete cascade,
  code text not null,
  description text,
  mode text check (mode is null or mode in ('kg', 'area', 'skip')),
  source text,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (project_id, code)
);
alter table public.project_finishes enable row level security;   -- อ่าน / เขียนผ่านฟังก์ชันเท่านั้น
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'materials_wpm2_ok' and conrelid = 'public.materials'::regclass) then
    alter table public.materials add constraint materials_wpm2_ok check (weight_per_m2 is null or weight_per_m2 >= 0);
  end if;
end $$;

-- material_save เพิ่ม p_paint (ลบตัวเดิม 10 ตัวแปรก่อน — ไม่งั้นเรียกแบบเดิมจะชนกัน 2 ตัว)
drop function if exists public.material_save(text, uuid, uuid, text, text, text, text, text, text, text);
drop function if exists public.material_save(text, uuid, uuid, text, text, text, text, text, text, text, text);   -- ★ ตัว 11 ตัวแปร (p_paint) ของไฟล์นี้รอบแรก

CREATE OR REPLACE FUNCTION public.material_save(p_token text, p_id uuid, p_project_id uuid, p_inv text, p_wpm text DEFAULT NULL::text, p_len text DEFAULT NULL::text, p_qty text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_desc text DEFAULT NULL::text, p_width text DEFAULT NULL::text, p_paint text DEFAULT NULL::text, p_wpm2 text DEFAULT NULL::text)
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
  v_wpm2 numeric := public._mat_num(p_wpm2);     -- ★ 2026-12-01 กก. / ตร.ม. (วัสดุแผ่น)
  v_scope uuid;
  v_dup uuid;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if v_inv = '' then return jsonb_build_object('ok', false, 'reason', 'bad_inv'); end if;
  if public._mat_is_scrap(v_inv) then v_wpm := null; v_wpm2 := null; end if;   -- ★ เศษ: ไม่เก็บน้ำหนัก
  if v_wpm = 'NaN'::numeric or v_len = 'NaN'::numeric or v_qty = 'NaN'::numeric or v_wid = 'NaN'::numeric
     or v_paint = 'NaN'::numeric or v_paint < 0 or v_wpm2 = 'NaN'::numeric or v_wpm2 < 0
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
    insert into public.materials (project_id, inv_code, description, weight_per_m, length_mm, width_mm, paint_m2m, weight_per_m2, qty, note, source, created_by, updated_by)
    values (v_scope, v_inv, nullif(btrim(coalesce(p_desc, '')), ''), v_wpm, v_len, v_wid, v_paint, v_wpm2, v_qty::int,
            nullif(btrim(coalesce(p_note, '')), ''), 'manual', v_emp.id, v_emp.id)
    returning * into v_row;
  else
    update public.materials set
      inv_code = v_inv, weight_per_m = v_wpm, length_mm = v_len, qty = v_qty::int,
      width_mm = case when p_width is null then width_mm else v_wid end,
      paint_m2m = case when p_paint is null then paint_m2m else v_paint end,
      weight_per_m2 = case when p_wpm2 is null then weight_per_m2 else v_wpm2 end,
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
    select m.id, m.project_id, m.inv_code, m.description, m.weight_per_m, m.length_mm, m.width_mm, m.paint_m2m, m.weight_per_m2, m.finish, m.qty, m.note, m.source, m.source_ref,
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
  v_paint numeric; v_src text; v_ref text; v_wpm2 numeric; v_fin text;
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
    v_wpm2 := case when public._mat_is_scrap(v_inv) then null else public._mat_num(v_it->>'wpm2') end;   -- ★ 2026-12-01 กก./ตร.ม. (แผ่น)
    v_fin := nullif(left(btrim(coalesce(v_it->>'fin', '')), 20), '');   -- ★ 2026-12-01 รหัสสีของ INV (take-off)
    v_src := case when v_it->>'src' = 'takeoff' then 'takeoff' else 'manual' end; v_ref := nullif(left(btrim(coalesce(v_it->>'ref', '')), 120), '');
    v_note := nullif(btrim(coalesce(v_it->>'note', '')), '');
    v_desc := nullif(btrim(coalesce(v_it->>'desc', '')), '');
    if v_wpm = 'NaN'::numeric or v_len = 'NaN'::numeric or v_qty = 'NaN'::numeric or v_wid = 'NaN'::numeric
       or v_paint = 'NaN'::numeric or v_paint < 0 or v_wpm2 = 'NaN'::numeric or v_wpm2 < 0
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
          weight_per_m2 = case when public._mat_is_scrap(inv_code) then null else coalesce(v_wpm2, weight_per_m2) end,
          finish = coalesce(v_fin, finish),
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
    insert into public.materials (project_id, inv_code, description, weight_per_m, length_mm, width_mm, paint_m2m, weight_per_m2, finish, qty, note, source, source_ref, created_by, updated_by)
    values (p_project_id, v_inv, v_desc, v_wpm, v_len, v_wid, v_paint, v_wpm2, v_fin, v_qty::int, v_note, v_src, v_ref, v_emp.id, v_emp.id)
    on conflict do nothing;
    if found then v_added := v_added + 1;
    else v_skipped := v_skipped || jsonb_build_object('inv', v_inv, 'reason', 'exists'); end if;
  end loop;
  return jsonb_build_object('ok', true, 'added', v_added, 'updated', v_updated, 'skipped', v_skipped, 'updated_inv', v_upd_inv);
end; $function$;

revoke all on function public.material_save(text, uuid, uuid, text, text, text, text, text, text, text, text, text) from public;
grant execute on function public.material_save(text, uuid, uuid, text, text, text, text, text, text, text, text, text) to anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- ★ 2026-12-01 ผู้ใช้: "น้ำหนักเพิ่มที่หลัง release ได้ไหม"
--   ปล่อยงานตอน INV ยังไม่มี Weight/M = น้ำหนัก/ชิ้นเป็น 0 ทั้งแถว Release · QR ทุกชิ้น (part_units.weight) · part_master.unit_weight
--   รายงาน / กำลังการผลิต (report_summary_t) อ่านน้ำหนักจาก part_units / part_master (ไม่ใช่ releases) → ปุ่มเดิมในหน้า Release (แก้แค่ releases) รายงานยังเป็น 0
--   apply_material_weights: กรอก Weight/M ทีหลัง (หรือนำเข้าจาก take-off) → คิดน้ำหนัก/ชิ้น = Weight/M × ความยาว ÷ 1000
--     แล้วใส่ให้ครบ: releases.unit_weight (ที่เป็น 0) · part_units.weight (ที่เป็น 0) · part_master.unit_weight (ที่เป็น 0)
--     ไม่ทับน้ำหนักที่มีอยู่แล้ว · Weight/M ของโปรเจคก่อน ไม่มีค่อยใช้ Center Stock · เศษ (OFF CUT) ข้าม
--     งานที่สแกนไปแล้ว: บันทึกหน้าเครื่องที่น้ำหนักเป็น 0 รายงานคิดจากน้ำหนักชิ้นที่เติมนี้ให้เอง
--   ★ ชิ้นงานพับจากแผ่น: น้ำหนัก/ชิ้น = แผ่นคลี่ (DEVELOP SIZE ในแถว LIB: plan->'dev' = [กว้าง, ยาว, INV แผ่น]) ÷ 1,000,000 × กก./ตร.ม. (weight_per_m2)
--     มีทั้งคู่ → ใช้แบบแผ่น · ไม่มี → Weight/M × ความยาว เหมือนเดิม
--   p_dry_run = true → นับอย่างเดียว (ไม่แก้)
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.apply_material_weights(p_token text, p_project_id uuid, p_dry_run boolean default true)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $function$
declare
  v_emp public.employees; v_rel int := 0; v_units int := 0; v_parts int := 0; v_rows jsonb; v_miss jsonb;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if p_project_id is null then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end if;

  create temp table _amw on commit drop as
  with wpm as (
    select upper(btrim(m.inv_code)) as k,
           coalesce(max(m.weight_per_m) filter (where m.project_id = p_project_id), max(m.weight_per_m) filter (where m.project_id is null)) as w
      from public.materials m
     where (m.project_id = p_project_id or m.project_id is null) and m.weight_per_m > 0 and not public._mat_is_scrap(m.inv_code)
     group by 1
  ), wm2 as (
    select upper(btrim(m.inv_code)) as k,
           coalesce(max(m.weight_per_m2) filter (where m.project_id = p_project_id), max(m.weight_per_m2) filter (where m.project_id is null)) as w
      from public.materials m
     where (m.project_id = p_project_id or m.project_id is null) and m.weight_per_m2 > 0 and not public._mat_is_scrap(m.inv_code)
     group by 1
  ), dev0 as (
    -- แผ่นคลี่จากแถว LIB (plan->'dev' = [กว้าง, ยาว, INV แผ่น]) — ลำดับ 0
    select upper(regexp_replace(e.k, '\s+', '', 'g')) as k,
           case when jsonb_typeof(e.v->0) = 'number' then (e.v->>0)::numeric end as bw,
           case when jsonb_typeof(e.v->1) = 'number' then (e.v->>1)::numeric end as bh,
           upper(btrim(coalesce(e.v->>2, ''))) as binv, 0 as pri, rp.updated_at
      from public.release_plans rp, jsonb_each(case when jsonb_typeof(rp.plan->'dev') = 'object' then rp.plan->'dev' else '{}'::jsonb end) e(k, v)
     where rp.project_id = p_project_id and rp.release_order = 'LIB' and jsonb_typeof(e.v) = 'array'
    union all
    -- ★ 2026-12-01 ทดสอบจริง: ใบที่สร้างก่อน 30/11 มีแผ่นคลี่ใน BOM ของใบ (plan->'bom'->'parts'->เบอร์ = { bw, bh, binv }) แต่ไม่มีในแถว LIB → น้ำหนักเป็น 0 — ลำดับ 1
    select upper(regexp_replace(e.k, '\s+', '', 'g')),
           case when jsonb_typeof(e.v->'bw') = 'number' then (e.v->>'bw')::numeric end,
           case when jsonb_typeof(e.v->'bh') = 'number' then (e.v->>'bh')::numeric end,
           upper(btrim(coalesce(e.v->>'binv', ''))), 1, rp.updated_at
      from public.release_plans rp, jsonb_each(case when jsonb_typeof(rp.plan->'bom'->'parts') = 'object' then rp.plan->'bom'->'parts' else '{}'::jsonb end) e(k, v)
     where rp.project_id = p_project_id and rp.release_order <> 'LIB' and coalesce(rp.status, 'active') <> 'cancelled' and jsonb_typeof(e.v) = 'object' and e.v ? 'bw'
  ), dev as (
    select distinct on (k) k, bw, bh, binv from dev0 where bw > 0 and bh > 0 order by k, pri, updated_at desc nulls last
  ), r as (
    select r.id as rid, pm.id as pm_id, pm.part_no, upper(btrim(coalesce(pm.material, ''))) as inv,
           coalesce(nullif(r.length_mm, 0), nullif(pm.default_length_mm, 0)) as len, coalesce(r.unit_weight, 0) as uw,
           d.bw, d.bh, d.binv
      from public.releases r join public.part_master pm on pm.id = r.part_master_id
      left join dev d on d.k = upper(regexp_replace(pm.part_no, '\s+', '', 'g'))
     where pm.project_id = p_project_id and pm.kind = 'part' and r.mod_cancelled_at is null
  )
  select r.rid, r.pm_id, r.part_no, r.inv, r.len, r.uw,
         case when r.uw > 0 then r.uw
              when s.w is not null and r.bw > 0 and r.bh > 0 then round(r.bw * r.bh / 1000000.0 * s.w, 4)   -- ชิ้นงานพับ (แผ่นคลี่)
              when w.w is not null and r.len > 0 then round(w.w * r.len / 1000.0, 4) end as nw,
         (w.w is not null or s.w is not null) as has_w
    from r left join wpm w on w.k = r.inv
           left join wm2 s on s.k = coalesce(nullif(r.inv, ''), nullif(r.binv, ''));

  select count(*) into v_rel from _amw where uw = 0 and nw > 0;
  select count(*) into v_units from public.part_units pu join _amw a on a.rid = pu.release_id where a.nw > 0 and coalesce(pu.weight, 0) = 0;
  select count(distinct pm.id) into v_parts from public.part_master pm join _amw a on a.pm_id = pm.id where a.nw > 0 and coalesce(pm.unit_weight, 0) = 0;
  select coalesce(jsonb_agg(distinct inv), '[]'::jsonb) into v_miss from (select inv from _amw where uw = 0 and nw is null and inv <> '' limit 400) x;

  if not coalesce(p_dry_run, true) then
    update public.releases r set unit_weight = a.nw from _amw a where a.rid = r.id and a.uw = 0 and a.nw > 0;
    update public.part_units pu set weight = a.nw from _amw a where a.rid = pu.release_id and a.nw > 0 and coalesce(pu.weight, 0) = 0;
    update public.part_master pm set unit_weight = x.nw
      from (select distinct on (pm_id) pm_id, nw from _amw where nw > 0 order by pm_id, len desc nulls last) x
     where x.pm_id = pm.id and coalesce(pm.unit_weight, 0) = 0;
  end if;
  return jsonb_build_object('ok', true, 'dry_run', coalesce(p_dry_run, true), 'releases', v_rel, 'units', v_units, 'parts', v_parts, 'missing_inv', v_miss);
end; $function$;
revoke all on function public.apply_material_weights(text, uuid, boolean) from public;
grant execute on function public.apply_material_weights(text, uuid, boolean) to anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- ★ 2026-12-01 Colour Code Legend ของโปรเจค (จาก take-off) — ใช้ในใบ DO Post Paint (สีที่พ่น · Chromate / พ่นสี / ไม่ส่ง)
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.finishes_list(p_project_id uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'desc', f.description, 'mode', f.mode, 'source', f.source, 'updated_at', f.updated_at) order by f.code), '[]'::jsonb)
    from public.project_finishes f where f.project_id = p_project_id;
$function$;

-- items: [{ code, desc, mode, source }] · desc ว่าง = ไม่แตะคำอธิบายเดิม (กันไฟล์ที่ legend ว่างลบของเดิม) · mode '' = ล้าง (กลับไปเดาเอง)
create or replace function public.finishes_save(p_token text, p_project_id uuid, p_items jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_emp public.employees; v_it jsonb; v_code text; v_mode text; v_n int := 0;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if p_project_id is null or not exists (select 1 from public.projects where id = p_project_id) then return jsonb_build_object('ok', false, 'reason', 'no_project'); end if;
  if jsonb_typeof(p_items) <> 'array' then return jsonb_build_object('ok', false, 'reason', 'bad_items'); end if;
  for v_it in select * from jsonb_array_elements(p_items) loop
    v_code := upper(btrim(coalesce(v_it->>'code', '')));
    if v_code = '' or length(v_code) > 20 then continue; end if;
    v_mode := nullif(btrim(coalesce(v_it->>'mode', '')), '');
    if v_mode is not null and v_mode not in ('kg', 'area', 'skip') then return jsonb_build_object('ok', false, 'reason', 'bad_mode', 'code', v_code); end if;
    insert into public.project_finishes (project_id, code, description, mode, source, updated_by)
    values (p_project_id, v_code, nullif(left(btrim(coalesce(v_it->>'desc', '')), 300), ''), v_mode, nullif(left(btrim(coalesce(v_it->>'source', '')), 120), ''), v_emp.id)
    on conflict (project_id, code) do update set
      description = coalesce(excluded.description, project_finishes.description),
      mode = case when v_it ? 'mode' then excluded.mode else project_finishes.mode end,
      source = coalesce(excluded.source, project_finishes.source),
      updated_by = v_emp.id, updated_at = now();
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', v_n);
end; $function$;
revoke all on function public.finishes_save(text, uuid, jsonb) from public;
grant execute on function public.finishes_save(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.finishes_list(uuid) to anon, authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- migration-weight-rollup-2026-12-02.sql — น้ำหนักของแผง / ซับ = ผลรวมน้ำหนักลูกใน BOM · หา INV ได้กว้างขึ้น
--   รัน 1 ครั้งใน Supabase SQL Editor · รันซ้ำได้ · ต้องรัน migration-material-paint-2026-12-01.sql ก่อน
--   ผู้ใช้ 2026-12-02: "ทำมัยไม่มีน้ำหนักทั้งที่ take off มีน้ำหนักทุกตัว" (รายงานสแกน: UA2008 / UA0914 … SAHZ06-001 … = 0 กก.)
--   เดิม apply_material_weights คิดเฉพาะพาร์ท (Weight/M × ความยาว · แผ่นคลี่ × กก./ตร.ม.) → แผง / ซับ ไม่เคยมีน้ำหนัก (0 ทุกตัว)
--   ตอนนี้:
--   (1) แผง / ซับ: น้ำหนัก/ชิ้น = Σ (จำนวนต่อชุด × น้ำหนักพาร์ท) ไล่ลงซับซ้อนซับ (bom_components) · ไม่นับกระจก (GL…) · ไม่นับบั้ง
--       ใส่ที่ part_master.unit_weight / releases.unit_weight (→ part_units ตาม trigger) เมื่อเป็น 0 หรือน้อยกว่าผลรวมใหม่
--       (เติม Weight/M ของพาร์ทที่ขาดทีหลัง → แผงหนักขึ้นตาม) · น้ำหนักที่มากกว่าผลรวม (ตั้งเอง) ไม่แตะ
--   (2) หา Weight/M กว้างขึ้น (ผู้ใช้ 2026-12-02 "ทำเลย" — INV ที่ยืม die โปรเจคอื่นไม่มีใน take-off ของโปรเจคนี้):
--       INV ตรงตัวในโปรเจคนี้ → Center Stock (นำเข้า CENTRE STOCK\…\Standard Die (Center).xlsx: A10009-E03620D 0.813)
--       → INV เดียวกันต่างแค่รหัสสีท้าย (23BL01345B+B ↔ 23BL01345B+C) → INV ตรงตัวในโปรเจคอื่น
--       แผ่น: INV มีรหัสโปรเจคนำหน้า (A10033-DA122350 = แผ่น DA122350) → ตัด "Axxxxx-" ออก (เฉพาะแผ่น · die ไม่ตัด: A10009-E03620D ≠ A10017-E03620D)
--   (3) เบอร์มีดาว (Site Item: CA06-001 A*) ไม่มี INV / แผ่นคลี่ของตัวเอง → ใช้ของเบอร์ไม่มีดาว (ความยาวของตัวเอง)
--   ตัวคิดย้ายไป _apply_material_weights_core(project, dry_run) — apply_material_weights(token, …) ตรวจสิทธิ์แล้วเรียกตัวนี้
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public._apply_material_weights_core(p_project_id uuid, p_dry_run boolean default true)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $function$
declare
  v_rel int := 0; v_units int := 0; v_parts int := 0; v_miss jsonb; v_asm int := 0; v_asm_rel int := 0; v_partial int := 0;
begin
  if p_project_id is null then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end if;

  drop table if exists _amw;
  create temp table _amw on commit drop as
  with mats as (
    -- ทุก Material ที่มีน้ำหนัก (ทุกโปรเจค + Center Stock) · b = INV ตัดรหัสสีท้าย (+B / ,F3) · own: 0 = โปรเจคนี้ · 1 = Center Stock · 2 = โปรเจคอื่น
    select upper(btrim(m.inv_code)) as k, regexp_replace(upper(btrim(m.inv_code)), '[+,].*$', '') as b,
           case when m.project_id = p_project_id then 0 when m.project_id is null then 1 else 2 end as own,
           m.weight_per_m as wm, m.weight_per_m2 as ws
      from public.materials m
     where (m.weight_per_m > 0 or m.weight_per_m2 > 0) and not public._mat_is_scrap(m.inv_code)
  ), dev0 as (
    select upper(regexp_replace(e.k, '\s+', '', 'g')) as k,
           case when jsonb_typeof(e.v->0) = 'number' then (e.v->>0)::numeric end as bw,
           case when jsonb_typeof(e.v->1) = 'number' then (e.v->>1)::numeric end as bh,
           upper(btrim(coalesce(e.v->>2, ''))) as binv, 0 as pri, rp.updated_at
      from public.release_plans rp, jsonb_each(case when jsonb_typeof(rp.plan->'dev') = 'object' then rp.plan->'dev' else '{}'::jsonb end) e(k, v)
     where rp.project_id = p_project_id and rp.release_order = 'LIB' and jsonb_typeof(e.v) = 'array'
    union all
    select upper(regexp_replace(e.k, '\s+', '', 'g')),
           case when jsonb_typeof(e.v->'bw') = 'number' then (e.v->>'bw')::numeric end,
           case when jsonb_typeof(e.v->'bh') = 'number' then (e.v->>'bh')::numeric end,
           upper(btrim(coalesce(e.v->>'binv', ''))), 1, rp.updated_at
      from public.release_plans rp, jsonb_each(case when jsonb_typeof(rp.plan->'bom'->'parts') = 'object' then rp.plan->'bom'->'parts' else '{}'::jsonb end) e(k, v)
     where rp.project_id = p_project_id and rp.release_order <> 'LIB' and coalesce(rp.status, 'active') <> 'cancelled' and jsonb_typeof(e.v) = 'object' and e.v ? 'bw'
  ), dev as (
    select distinct on (k) k, bw, bh, binv from dev0 where bw > 0 and bh > 0 order by k, pri, updated_at desc nulls last
  ), pm0 as (
    -- (3) เบอร์มีดาว → เบอร์ไม่มีดาวในโปรเจคเดียวกัน (INV / แผ่นคลี่)
    select pm.id, pm.part_no, pm.default_length_mm,
           upper(regexp_replace(pm.part_no, '\s+', '', 'g')) as key,
           upper(regexp_replace(regexp_replace(btrim(pm.part_no), '\*+$', ''), '\s+', '', 'g')) as base_key,
           upper(btrim(coalesce(nullif(btrim(pm.material), ''), b.material, ''))) as inv
      from public.part_master pm
      left join lateral (
        select nullif(btrim(b.material), '') as material from public.part_master b
         where pm.part_no like '%*' and b.project_id = pm.project_id and b.kind = 'part' and b.id <> pm.id
           and upper(regexp_replace(b.part_no, '\s+', '', 'g')) = upper(regexp_replace(regexp_replace(btrim(pm.part_no), '\*+$', ''), '\s+', '', 'g'))
         limit 1) b on true
     where pm.project_id = p_project_id and pm.kind = 'part'
  ), r as (
    select r.id as rid, p.id as pm_id, p.part_no, p.inv,
           regexp_replace(p.inv, '^[A-Z][0-9]{5}-', '') as inv2,                                   -- (2) ตัดรหัสโปรเจคนำหน้า
           coalesce(nullif(r.length_mm, 0), nullif(p.default_length_mm, 0)) as len, coalesce(r.unit_weight, 0) as uw,
           coalesce(d.bw, db.bw) as bw, coalesce(d.bh, db.bh) as bh, coalesce(d.binv, db.binv) as binv
      from pm0 p left join public.releases r on r.part_master_id = p.id and r.mod_cancelled_at is null   -- พาร์ทที่ยังไม่ปล่อย (อยู่แค่ใน BOM) ก็คิด (rid ว่าง)
      left join dev d on d.k = p.key
      left join dev db on db.k = p.base_key and p.base_key <> p.key
  ), r2 as (
    -- Weight/M: INV ตรงตัว (โปรเจคนี้ → Center Stock) → INV เดียวกันต่างแค่รหัสสี (23BL01345B+B ↔ +C) → INV ตรงตัวในโปรเจคอื่น (die เดียวกัน)
    --   INV ของ die มีรหัสโปรเจคในตัว (A10009-E03620D ≠ A10017-E03620D) → ไม่ตัดรหัสโปรเจคออก
    -- กก./ตร.ม. (แผ่น): INV / INV แผ่นคลี่ · ตัดรหัสโปรเจคนำหน้าได้ (A10033-DA122350 = แผ่น DA122350)
    select r.*,
           (select m.wm from mats m where m.wm > 0 and r.inv <> '' and (m.k = r.inv or m.b = regexp_replace(r.inv, '[+,].*$', ''))
             order by m.own + case when m.k = r.inv then 0 else 2 end + case when m.own = 2 then 2 else 0 end, m.wm desc limit 1) as wm,
           (select m.ws from mats m where m.ws > 0 and m.own < 2 and m.k in (nullif(r.inv, ''), nullif(r.binv, ''), nullif(r.inv2, ''), nullif(regexp_replace(coalesce(r.binv, ''), '^[A-Z][0-9]{5}-', ''), ''))
             order by m.own, (m.k = r.inv) desc, m.ws desc limit 1) as ws
      from r
  )
  select rid, pm_id, part_no, inv, len, uw,
         case when uw > 0 then uw
              when ws is not null and bw > 0 and bh > 0 then round(bw * bh / 1000000.0 * ws, 4)   -- ชิ้นงานพับ (แผ่นคลี่)
              when wm is not null and len > 0 then round(wm * len / 1000.0, 4) end as nw,
         (wm is not null or ws is not null) as has_w
    from r2;

  select count(*) into v_rel from _amw where rid is not null and uw = 0 and nw > 0;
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

  -- (1) แผง / ซับ = Σ ลูกใน BOM (ไล่ซับซ้อนซับ) · ลูกปลายทาง = พาร์ท (ไม่ใช่กระจก GL…) หรือซับที่ไม่มี BOM (ใช้น้ำหนักที่ตั้งไว้)
  --     พาร์ทที่ยังไม่มีน้ำหนักในฐานข้อมูล (dry run) ใช้ค่าที่คิดได้รอบนี้
  drop table if exists _amw_asm;
  create temp table _amw_asm on commit drop as
  with recursive x(root, child, q, depth) as (
    select b.parent_pm_id, b.child_pm_id, b.qty::numeric, 1
      from public.bom_components b join public.part_master par on par.id = b.parent_pm_id
     where par.project_id = p_project_id and par.kind in ('subassembly', 'panel')
    union all
    select x.root, b.child_pm_id, x.q * b.qty, x.depth + 1
      from x join public.part_master c on c.id = x.child and c.kind = 'subassembly'
      join public.bom_components b on b.parent_pm_id = x.child
     where x.depth < 8
  ), leaf as (
    select x.root, x.q, c.id, c.kind,
           coalesce(nullif(c.unit_weight, 0), (select max(a.nw) from _amw a where a.pm_id = c.id), 0) as w
      from x join public.part_master c on c.id = x.child
     where (c.kind = 'part' and upper(btrim(c.part_no)) !~ '^GL')
        or (c.kind = 'subassembly' and not exists (select 1 from public.bom_components b2 where b2.parent_pm_id = c.id))
  )
  select root as pm_id, round(sum(q * w), 4) as w, bool_or(w = 0) as partial from leaf group by root;

  select count(*) into v_asm from _amw_asm a join public.part_master pm on pm.id = a.pm_id where a.w > 0 and coalesce(pm.unit_weight, 0) < a.w - 0.0005;
  select count(*) into v_asm_rel from _amw_asm a join public.releases r on r.part_master_id = a.pm_id where a.w > 0 and r.mod_cancelled_at is null and coalesce(r.unit_weight, 0) < a.w - 0.0005;
  select count(*) into v_partial from _amw_asm where partial;

  if not coalesce(p_dry_run, true) then
    update public.part_master pm set unit_weight = a.w from _amw_asm a where a.pm_id = pm.id and a.w > 0 and coalesce(pm.unit_weight, 0) < a.w - 0.0005;
    update public.releases r set unit_weight = a.w from _amw_asm a where a.pm_id = r.part_master_id and a.w > 0 and r.mod_cancelled_at is null and coalesce(r.unit_weight, 0) < a.w - 0.0005;   -- part_units ตาม trigger rel_units_follow
    update public.part_units pu set weight = a.w from _amw_asm a where a.pm_id = pu.part_master_id and a.w > 0 and coalesce(pu.weight, 0) = 0;
  end if;

  return jsonb_build_object('ok', true, 'dry_run', coalesce(p_dry_run, true), 'releases', v_rel, 'units', v_units, 'parts', v_parts, 'missing_inv', v_miss,
                            'assemblies', v_asm, 'assembly_releases', v_asm_rel, 'assemblies_partial', v_partial);
end; $function$;
revoke all on function public._apply_material_weights_core(uuid, boolean) from public, anon, authenticated;

create or replace function public.apply_material_weights(p_token text, p_project_id uuid, p_dry_run boolean default true)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $function$
declare v_emp public.employees;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  return public._apply_material_weights_core(p_project_id, p_dry_run);
end; $function$;
revoke all on function public.apply_material_weights(text, uuid, boolean) from public;
grant execute on function public.apply_material_weights(text, uuid, boolean) to anon, authenticated;

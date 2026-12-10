-- migration-release-material-2026-12-10.sql
-- ★ 2026-12-10 (SIM6 · ผู้ใช้: "ข้อมูลมันจะถูกได้ยังไง") วัสดุ / น้ำหนัก / ความยาว ของเบอร์ = ค่าล่าสุดที่ปล่อย
--   เดิม: part_master ได้ค่าตอนปล่อยครั้งแรกครั้งเดียว · แบบแก้ความยาว / วัสดุ (เบอร์เดิม) แล้วปล่อยล็อตใหม่ → ข้อมูลเบอร์ยังค่าเก่า
--   แก้: 1) releases.material — แต่ละแถวที่ปล่อยเก็บวัสดุของตัวเอง (น้ำหนัก / ความยาว มีอยู่แล้ว) ล็อตเก่าจึงไม่เปลี่ยนตาม
--           (แอปเคยพยายามเขียน releases.material ตอน Modify เปลี่ยน INV แต่ไม่มีคอลัมน์ = เงียบ ๆ ไม่ได้บันทึก)
--        2) แถวเดิมทั้งหมด = วัสดุของเบอร์ ณ ตอนนี้ (ครั้งเดียว · รันซ้ำเติมเฉพาะที่ยังว่าง)
--        3) create_release_batch: ปล่อยเบอร์ที่มีอยู่แล้ว → อัปเดตข้อมูลเบอร์เป็นค่าใหม่ (เฉพาะค่าที่ส่งมา) + เก็บวัสดุลงแถว
--        4) แก้ INV ของเบอร์ทางอื่น (หน้าซับ / พาร์ท · คลัง · แก้ Release / สแกน · RPC เก่า) → ส่งต่อให้แถวที่ปล่อยแล้วที่ยังใช้ค่าเดิม
--           (แถวที่ Modify เปลี่ยน INV เป็นของตัวเองแล้ว = ไม่ทับ) · ยกเว้นตอนปล่อยใหม่ (mls.pm_no_cascade)
--   รันซ้ำได้

alter table public.releases add column if not exists material text;

update public.releases r set material = pm.material
  from public.part_master pm
 where pm.id = r.part_master_id and r.material is null and nullif(btrim(coalesce(pm.material, '')), '') is not null;

create or replace function public.create_release_batch(
  p_token uuid, p_project_id uuid, p_release_order text, p_release_date timestamptz,
  p_released_by uuid, p_make_qr boolean, p_rows jsonb
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
set statement_timeout to '20s'
as $function$
declare
  r jsonb; v_code text; v_qty int; v_uw numeric; v_len numeric; v_mat text;
  v_part_id uuid; v_release_id uuid; v_suffix text; v_part_no text;
  releases_created int := 0; parts_created int := 0; units_created int := 0;
begin
  perform public._require(p_token, 'supervisor');   -- ★ 2026-11-18 เดิม 'operator'
  for r in select * from jsonb_array_elements(p_rows) loop
    v_code := trim(r->>'code'); v_qty := coalesce((r->>'qty')::int, 0);
    if v_code = '' or v_qty <= 0 then continue; end if;
    v_uw := nullif(r->>'unit_weight','')::numeric; v_len := nullif(r->>'length_mm','')::numeric;
    v_mat := nullif(btrim(coalesce(r->>'material','')), '');
    if v_len <= 0 then v_len := null; end if;   -- ความยาว 0 / ติดลบ = ไม่มีค่า (ไม่ทับความยาวของเบอร์)
    if v_uw < 0 then v_uw := null; end if;

    select id into v_part_id from public.part_master
      where project_id = p_project_id and lower(trim(part_no)) = lower(v_code) limit 1;
    if v_part_id is null then
      insert into public.part_master (project_id, part_no, part_name, material, unit_weight, default_length_mm, routing)
      values (p_project_id, v_code, v_code, v_mat, coalesce(v_uw,0), v_len, coalesce(r->'routing','[]'::jsonb))
      returning id into v_part_id;
      parts_created := parts_created + 1;
    else
      -- ★ 2026-12-10 ข้อมูลเบอร์ = ค่าล่าสุดที่ปล่อย (เดิมใส่ครั้งแรกครั้งเดียว แบบแก้ทีหลังเบอร์เดิม → รายงาน / ป้ายยังเห็นค่าเก่า)
      --   ล็อตเก่าไม่เปลี่ยน: แต่ละแถว releases เก็บ น้ำหนัก / ความยาว / วัสดุ ของตัวเอง
      perform set_config('mls.pm_no_cascade', 'on', true);   -- ปล่อยใหม่: ล็อตเก่าคงวัสดุของตัวเอง (ไม่ส่งต่อ — ดู _pm_material_cascade)
      update public.part_master pm
         set material = coalesce(v_mat, pm.material),
             default_length_mm = coalesce(v_len, pm.default_length_mm),
             unit_weight = case when coalesce(v_uw, 0) > 0 then v_uw else pm.unit_weight end
       where pm.id = v_part_id
         and (v_mat is distinct from null and upper(v_mat) is distinct from upper(coalesce(pm.material, ''))
              or v_len is distinct from null and v_len is distinct from pm.default_length_mm
              or coalesce(v_uw, 0) > 0 and v_uw is distinct from pm.unit_weight);
      perform set_config('mls.pm_no_cascade', '', true);
    end if;
    -- ไม่ได้ส่งความยาว / น้ำหนักมา = แถวที่ปล่อยใช้ค่าของเบอร์ (เหมือนวัสดุ) — เดิมเป็นว่าง
    if v_len is null or coalesce(v_uw, 0) = 0 then
      select coalesce(v_len, pm.default_length_mm), case when coalesce(v_uw, 0) > 0 then v_uw when pm.unit_weight > 0 then pm.unit_weight else v_uw end
        into v_len, v_uw from public.part_master pm where pm.id = v_part_id;
    end if;

    insert into public.releases (part_master_id, qty, unit_weight, length_mm, material, released_by, note, release_order, release_date)
    values (v_part_id, v_qty, v_uw, v_len, coalesce(v_mat, (select pm.material from public.part_master pm where pm.id = v_part_id)), p_released_by, nullif(r->>'remark',''), nullif(p_release_order,''), coalesce(p_release_date, now()))
    returning id into v_release_id;
    releases_created := releases_created + 1;

    if p_make_qr then
      v_suffix := upper(substr(v_release_id::text, 1, 6));
      select part_no into v_part_no from public.part_master where id = v_part_id;
      insert into public.part_units (release_id, part_master_id, unit_no, qr_code, status, weight, length_mm)
      select v_release_id, v_part_id, g, v_part_no || '-' || v_suffix || '-' || lpad(g::text, 4, '0'), 'released', v_uw, v_len
      from generate_series(1, v_qty) as g;
      units_created := units_created + v_qty;
    end if;
  end loop;
  return jsonb_build_object('releasesCreated', releases_created, 'partsCreated', parts_created, 'unitsCreated', units_created);
end $function$;

-- ── 4) แก้ INV ของเบอร์ → แถวที่ปล่อยแล้วตามด้วย ───────────────────────────────
create or replace function public._pm_material_cascade()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if coalesce(current_setting('mls.pm_no_cascade', true), '') = 'on' then return null; end if;
  update public.releases r set material = new.material
   where r.part_master_id = new.id
     and (r.material is null or r.material is not distinct from old.material);
  return null;
end $$;
revoke all on function public._pm_material_cascade() from public, anon, authenticated;

drop trigger if exists trg_pm_material_cascade on public.part_master;
create trigger trg_pm_material_cascade after update of material on public.part_master
  for each row when (old.material is distinct from new.material) execute function public._pm_material_cascade();

notify pgrst, 'reload schema';

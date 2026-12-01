-- ★ 2026-12-01 กำลังการผลิต: (1) งานค้างต่อแผนก (ผู้ใช้: "ทำข้อ 2") · (2) office บันทึกเป้ารายสัปดาห์ได้ (ท้ายไฟล์)
-- (1) งานค้างต่อแผนก เทียบกับกำลังการผลิต (หน้า รายงานข้อมูลสแกน › กำลังการผลิต)
--   งานค้าง = ของที่ปล่อยแล้ว (releases ที่ยังไม่ถูกยกเลิก) − ที่สแกนทำแล้วในขั้นของแผนกนั้น (ไม่เกินยอดปล่อยของแต่ละแถว)
--   แผนก (ตรงกับหน้า กำลังการผลิต):
--     op:ตัด   = พาร์ทใบ CUTTING (ใบเก่าไม่มี "ใบ:" = ตัด) · ทำแล้ว = สแกนขั้น "ตัด"
--     op:พับ   = พาร์ทใบ BENDING · ทำแล้ว = สแกนขั้น "พับ"
--     sub      = ซับ (subassembly) · ทำแล้ว = สแกนขั้นชนิด assembly
--     panel    = แผง · ทำแล้ว = สแกนขั้นชนิด panel
--     pack     = แผงที่ต้องแพ็ก (ยอดแผง) · ทำแล้ว = สแกนขั้นแพ็ก (packing / pack_panel)
--   ไม่นับ: กระจก / อุปกรณ์ / ใบอื่น ๆ (ไม่ได้ผลิตในไลน์)
--   ตัวกรอง (p_filters): project_id · release_order (ขึ้นต้นด้วย = รวมล็อต P-089.1 …) · part_no
--   รันซ้ำได้ (idempotent)

create or replace function public.capacity_backlog(p_token text, p_filters jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $function$
declare
  v_emp public.employees;
  v_f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_proj uuid;
  v_rel  text := nullif(upper(btrim(coalesce(v_f->>'release_order', ''))), '');
  v_part text := nullif(btrim(coalesce(v_f->>'part_no', '')), '');
  v_rows jsonb;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  begin v_proj := nullif(v_f->>'project_id', '')::uuid; exception when others then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end;

  with rel as (
    select r.id, r.qty, pm.kind, coalesce(r.note, '') as note, coalesce(pm.routing, '[]'::jsonb) as routing
      from public.releases r
      join public.part_master pm on pm.id = r.part_master_id
     where r.mod_cancelled_at is null and r.qty > 0
       and (v_proj is null or pm.project_id = v_proj)
       and (v_rel is null or upper(r.release_order) = v_rel or upper(r.release_order) like v_rel || '.%')
       and (v_part is null or pm.part_no = v_part)
  ),
  -- แถวปล่อย → แผนก (แผงนับ 2 แผนก: ประกอบแผง + แพ็ก)
  rd as (
    select id, qty, case when kind = 'panel' then 'panel'
                         when kind = 'subassembly' then 'sub'
                         when note ~* 'ใบ:\s*BENDING' then 'op:พับ'
                         when note ~* 'ใบ:\s*CUTTING' then 'op:ตัด'
                         -- ใบเก่าที่ไม่มี "ใบ: …" = งานตัด (เหมือนใบปล่อยของล็อต) เว้นแต่ขั้นงานของเบอร์มีแต่ "พับ"
                         when kind = 'part' and note !~* 'ใบ:' then case when routing ? 'พับ' and not routing ? 'ตัด' then 'op:พับ' else 'op:ตัด' end
                         else null end as dept
      from rel
    union all
    select id, qty, 'pack' from rel where kind = 'panel'
  ),
  -- ผลงานสแกนต่อแถวปล่อย ต่อแผนก (เครื่องจักร + สแกน QR)
  done_src as (
    select coalesce(mr.release_id, pu.release_id) as rid, o.name, o.op_type, coalesce(mr.quantity, 0) as q
      from public.machine_records mr
      left join public.part_units pu on pu.id = mr.part_unit_id
      join public.operations o on o.id = mr.operation_id
     where coalesce(mr.release_id, pu.release_id) in (select id from rel) and coalesce(mr.quantity, 0) > 0
    union all
    select pu.release_id, o.name, o.op_type, 1
      from public.scan_logs sl
      join public.part_units pu on pu.id = sl.part_unit_id
      join public.operations o on o.id = sl.operation_id
     where pu.release_id in (select id from rel)
  ),
  done as (
    select rid, case when op_type = 'assembly' then 'sub' when op_type = 'panel' then 'panel'
                     when op_type in ('packing', 'pack_panel', 'pack_site') then 'pack'
                     when name = 'ตัด' then 'op:ตัด' when name = 'พับ' then 'op:พับ' else null end as dept,
           sum(q)::bigint as q
      from done_src group by 1, 2
  ),
  per as (
    select rd.dept, rd.qty, least(coalesce(d.q, 0), rd.qty) as fin
      from rd left join done d on d.rid = rd.id and d.dept = rd.dept
     where rd.dept is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object('key', dept, 'released', released, 'done', fin, 'rows', n) order by dept), '[]'::jsonb)
    into v_rows
    from (select dept, sum(qty)::bigint as released, sum(fin)::bigint as fin, count(*)::int as n from per group by dept) x;
  return jsonb_build_object('ok', true, 'rows', v_rows);
end; $function$;

grant execute on function public.capacity_backlog(text, jsonb) to anon, authenticated;

-- ★ 2026-12-01 ข้อ 6: เป้ารายสัปดาห์ (แผน vs ทำได้จริง) เก็บใน app_settings key 'weekly_plan'
--   planner เป็นออฟฟิศ → ให้ office / supervisor บันทึก key นี้ได้ (key อื่นยังเป็น admin เท่านั้นเหมือนเดิม)
create or replace function public.set_app_setting(p_token text, p_key text, p_value jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_emp public.employees;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if not (v_emp.role = 'admin' or (btrim(coalesce(p_key, '')) = 'weekly_plan' and v_emp.role in ('office', 'supervisor'))) then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if p_key is null or btrim(p_key) = '' or p_value is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  insert into public.app_settings (key, value, updated_at, updated_by)
    values (btrim(p_key), p_value, now(), v_emp.id)
  on conflict (key) do update
    set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;
  return jsonb_build_object('ok', true);
end;
$function$;

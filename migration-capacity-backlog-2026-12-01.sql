-- ★ 2026-12-01 กำลังการผลิต: (1) งานค้างต่อแผนก · (2) [เอาออกแล้ว] · (3) ตารางเมตรงานประกอบ / แพ็ก (capacity_area)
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
    union all
    -- ★ แพ็กเป็นบั้ง: หน้าเครื่องบันทึกบั้ง 1 รายการ · แผงที่ใส่อยู่ใน assembly_links → แผงที่อยู่ในบั้งแล้ว = แพ็กแล้ว
    select cu.release_id, 'แพ็ก', 'packing', coalesce(l.qty, 1)
      from public.assembly_links l
      join public.part_units pp on pp.id = l.parent_unit_id
      join public.part_master ppm on ppm.id = pp.part_master_id and ppm.kind = 'package'
      join public.part_units cu on cu.id = l.child_unit_id
     where cu.release_id in (select id from rel)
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

-- (3) ★ 2026-12-01 ผู้ใช้: "เอามาจาก แบบ" — ตารางเมตรงานประกอบแผง / แพ็ก ต่อวัน
--   ขนาดแผง (มม.) อ่านจากแบบแผง ("UNIT DIM. WIDTH / HEIGHT") เก็บใน release_plans.plan → bom → panels → <แบบ> → w / h
--   แผงที่สแกน (ขั้นชนิด panel / packing) → ตร.ม. = w × h ÷ 1,000,000 ของแบบนั้น (ในโปรเจคเดียวกัน · หลายใบมีแบบเดียวกัน = ใช้ค่ามากสุด)
--   คืนรายวัน ต่อขั้นตอน: m2 · n (ชิ้นที่สแกน) · n_sized (ชิ้นที่รู้ขนาด) — แผงที่ยังไม่มีขนาดในแบบ ไม่นับตารางเมตร
create or replace function public.capacity_area(p_token text, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb)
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
  v_rows jsonb;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then return jsonb_build_object('ok', false, 'reason', 'bad_range'); end if;
  begin v_proj := nullif(v_f->>'project_id', '')::uuid; exception when others then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end;

  with area as (
    select rp.project_id, upper(btrim(e.key)) as code,
           max(nullif(e.value->>'w', '')::numeric * nullif(e.value->>'h', '')::numeric) / 1e6 as m2
      from public.release_plans rp, jsonb_each(coalesce(rp.plan->'bom'->'panels', '{}'::jsonb)) e
     where rp.status <> 'cancelled' and jsonb_typeof(e.value) = 'object'
       and coalesce(e.value->>'w', '') <> '' and coalesce(e.value->>'h', '') <> ''
     group by 1, 2
  ),
  src as (
    select mr.recorded_at as at, mr.operation_id, coalesce(mr.quantity, 0) as q, pm.project_id, pm.part_no, rel.release_order, pm.kind
      from public.machine_records mr
      left join public.part_units pu on pu.id = mr.part_unit_id
      left join public.releases rel on rel.id = coalesce(mr.release_id, pu.release_id)
      left join public.part_master pm on pm.id = coalesce(mr.part_master_id, pu.part_master_id)
     where mr.recorded_at >= p_from and mr.recorded_at <= p_to and coalesce(mr.quantity, 0) > 0
    union all
    select sl.scanned_at, sl.operation_id, 1, pm.project_id, pm.part_no, rel.release_order, pm.kind
      from public.scan_logs sl
      left join public.part_units pu on pu.id = sl.part_unit_id
      left join public.releases rel on rel.id = pu.release_id
      left join public.part_master pm on pm.id = pu.part_master_id
     where sl.scanned_at >= p_from and sl.scanned_at <= p_to
    union all
    -- ★ แพ็กเป็นบั้ง: นับแผงที่ใส่บั้ง (assembly_links · เวลาที่ใส่) แทนตัวบั้ง · ขั้นตอน = ขั้นแพ็กที่บันทึกบั้งนั้น
    select l.recorded_at, po.op_id, coalesce(l.qty, 1), cpm.project_id, cpm.part_no, crel.release_order, cpm.kind
      from public.assembly_links l
      join public.part_units pp on pp.id = l.parent_unit_id
      join public.part_master ppm on ppm.id = pp.part_master_id and ppm.kind = 'package'
      join public.part_units cu on cu.id = l.child_unit_id
      join public.part_master cpm on cpm.id = cu.part_master_id and cpm.kind = 'panel'
      left join public.releases crel on crel.id = cu.release_id
      cross join lateral (select coalesce(
          (select mr.operation_id from public.machine_records mr join public.operations o2 on o2.id = mr.operation_id and o2.op_type in ('packing', 'pack_panel', 'pack_site')
            where mr.part_unit_id = l.parent_unit_id order by mr.recorded_at desc limit 1),
          (select o3.id from public.operations o3 where o3.op_type = 'packing' order by o3.name limit 1)) as op_id) po
     where l.recorded_at >= p_from and l.recorded_at <= p_to
  ),
  f as (
    select (s.at at time zone 'Asia/Bangkok')::date as d, s.operation_id, s.q, a.m2
      from src s
      join public.operations o on o.id = s.operation_id and o.op_type in ('panel', 'packing', 'pack_panel', 'pack_site')
      left join area a on a.project_id = s.project_id and a.code = upper(btrim(s.part_no))
     where (v_proj is null or s.project_id = v_proj)
       and not (o.op_type in ('packing', 'pack_panel', 'pack_site') and coalesce(s.kind, '') = 'package')   -- ตัวบั้งเอง (แผงในบั้งนับจากลิงก์แล้ว)
       and (v_rel is null or upper(s.release_order) = v_rel or upper(s.release_order) like v_rel || '.%')
  )
  select coalesce(jsonb_agg(jsonb_build_object('b', d, 'k', operation_id, 'm2', round(m2, 3), 'n', n, 'n_sized', ns) order by d), '[]'::jsonb)
    into v_rows
    from (select d, operation_id, sum(q * coalesce(m2, 0)) as m2, sum(q)::bigint as n, sum(case when m2 is not null then q else 0 end)::bigint as ns from f group by 1, 2) x;
  return jsonb_build_object('ok', true, 'rows', v_rows);
end; $function$;

grant execute on function public.capacity_area(text, timestamptz, timestamptz, jsonb) to anon, authenticated;

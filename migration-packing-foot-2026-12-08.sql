-- ★ 2026-12-08 ผู้ใช้ "ให้กรอกเองได้ด้วย" — ท้ายฟอร์ม Packing List: Total Kg. / Lbs (N.W.) · Total Kg. / Lbs (G.W.) · Bunk Size / Box Size
--   เก็บต่อกล่องใน packing_box.foot = { nw_kg, nw_lb, gw_kg, gw_lb, size } (ข้อความ · ว่าง = ไม่มี / N.W. ใช้ผลรวมน้ำหนักในตาราง)
--   packing_list ส่ง foot กลับ · packing_save รับ foot (คีย์อื่นทิ้ง · ยาวไม่เกิน 60 ตัว) · รันซ้ำได้
--   ★ 2026-12-08 (ไฟล์เดียวกัน · ยังไม่ขึ้นจริง) ผู้ใช้ "ทำมัยฟอมไม่เหมือนของจริง" — ใบ ship loose แต่ละชนิดคอลัมน์ไม่เหมือนกัน
--     packing_box.cols = [{ h: หัวคอลัมน์ตามไฟล์, k: ช่อง }] (ว่าง = ฟอร์มมาตรฐาน) · รายการ loose ไม่มีเบอร์ได้ถ้ามีคำอธิบาย (PROTECTION FILM 6" / FOIL TAPE)
alter table public.packing_box add column if not exists foot jsonb not null default '{}'::jsonb;
alter table public.packing_box add column if not exists cols jsonb not null default '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.packing_list(p_token uuid, p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_boxes jsonb; v_mods jsonb; v_dates jsonb;
begin
  perform public._require(p_token, 'office');
  with pk as (   -- บั้งของหน้าเครื่อง
    select pm.id as pm_id, coalesce(nullif(btrim(pm.pkg_meta->>'bunk_no'), ''), pm.part_no) as no, pm.pkg_manifest, pm.pkg_meta,
           (select coalesce(sum(greatest(al.qty, 1)), 0)::int from public.part_units pu join public.assembly_links al on al.parent_unit_id = pu.id where pu.part_master_id = pm.id) as packed,
           -- ★ 2026-12-01 วันที่บั้งแพ็กเสร็จ (หน้าเครื่องปิดบั้ง = บันทึก finished) — ใช้ในรายงานสถานะบั้ง (ช่อง ARTCLAD Warehouse)
           (select min(mr.recorded_at) from public.part_units pu join public.machine_records mr on mr.part_unit_id = pu.id
             where pu.part_master_id = pm.id and mr.status = 'finished') as packed_at
      from public.part_master pm where pm.project_id = p_project_id and pm.kind = 'package'
  ), bx as (
    select b.id, b.box_no, b.kind, b.title, b.location, b.level, b.foot, b.cols, b.updated_at, pk.pm_id, pk.packed, pk.packed_at,
           case when pk.pm_id is not null then public._pk_items_of_manifest(pk.pkg_manifest) else b.items end as items
      from public.packing_box b
      left join pk on upper(regexp_replace(pk.no, '\s+', '', 'g')) = upper(regexp_replace(b.box_no, '\s+', '', 'g'))
     where b.project_id = p_project_id
    union all
    select null, pk.no, 'panel', '', coalesce(pk.pkg_meta->>'elevation', ''), coalesce(pk.pkg_meta->>'level', ''), '{}'::jsonb, '[]'::jsonb, null, pk.pm_id, pk.packed, pk.packed_at,
           public._pk_items_of_manifest(pk.pkg_manifest)
      from pk
     where not exists (select 1 from public.packing_box b where b.project_id = p_project_id
                         and upper(regexp_replace(b.box_no, '\s+', '', 'g')) = upper(regexp_replace(pk.no, '\s+', '', 'g')))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', bx.id, 'at', bx.updated_at, 'box_no', bx.box_no, 'kind', bx.kind, 'title', bx.title, 'location', bx.location, 'level', bx.level, 'foot', coalesce(bx.foot, '{}'::jsonb), 'cols', coalesce(bx.cols, '[]'::jsonb), 'items', bx.items,
           'has_bunk', bx.pm_id is not null, 'packed', coalesce(bx.packed, 0), 'packed_at', bx.packed_at,
           'ship', coalesce(c.shipment, ''), 'cntr', coalesce(c.container_no, '')) order by bx.box_no), '[]'::jsonb)
    into v_boxes
    from bx
    left join public.container_plan c on c.project_id = p_project_id
          and upper(regexp_replace(c.bunk_no, '\s+', '', 'g')) = upper(regexp_replace(bx.box_no, '\s+', '', 'g'));
  select coalesce(jsonb_agg(jsonb_build_object('mod_no', m.mod_no, 'reason', m.reason, 'changes', m.changes, 'at', m.created_at, 'by', e.name) order by m.mod_no desc), '[]'::jsonb)
    into v_mods from public.packing_mod m left join public.employees e on e.id = m.created_by where m.project_id = p_project_id;
  select coalesce(jsonb_object_agg(s.shipment, to_char(s.load_date, 'YYYY-MM-DD')), '{}'::jsonb) into v_dates from public.container_shipment s where s.project_id = p_project_id;
  return jsonb_build_object('boxes', v_boxes, 'mods', v_mods, 'dates', v_dates);
end $function$;

CREATE OR REPLACE FUNCTION public.packing_save(p_token uuid, p_project_id uuid, p_boxes jsonb, p_delete jsonb, p_mode text, p_reason text, p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp uuid; b jsonb; i jsonb; v_no text; v_id uuid; v_kind text; v_pm uuid; v_err text; v_n int := 0; v_del int := 0; v_mod int; v_f text;
  v_ship text; v_cntr text; v_at timestamptz; v_foot jsonb; v_cols jsonb;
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
        select x.updated_at into v_at from public.packing_box x where x.id = v_id and x.project_id = p_project_id for update;
        if not found then raise exception 'pk_not_found:%', v_no; end if;
        if coalesce(b->>'at', '') <> '' and v_at is distinct from (b->>'at')::timestamptz then raise exception 'pk_conflict:%', v_no; end if;
        update public.packing_box x set box_no = v_no, kind = v_kind, title = btrim(coalesce(b->>'title', '')), location = btrim(coalesce(b->>'location', '')),
               level = btrim(coalesce(b->>'level', '')), items = coalesce(b->'items', '[]'::jsonb), foot = v_foot, cols = v_cols, updated_by = v_emp, updated_at = now()
         where x.id = v_id and x.project_id = p_project_id;
        if not found then raise exception 'pk_not_found:%', v_no; end if;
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

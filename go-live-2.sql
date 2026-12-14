-- go-live-2.sql — ขึ้นจริงชุดที่ 2 · สร้างอัตโนมัติจาก scripts/go-live-bundle.mjs (ห้ามแก้ไฟล์นี้ตรงๆ) · ล็อกแล้ว 2026-12-14 (tag go-live-2)
-- migration 11 ไฟล์ (ที่ 26–36) · รันหลัง go-live-1.sql เท่านั้น (go-live-1-check.sql ต้องได้ ✓ ครบ 126/126 ก่อน)
-- รันเสร็จแล้ว → รัน go-live-2-check.sql · ขั้นตอนดู GO-LIVE.md หัวข้อ "ชุดที่ 2"
begin;

-- ═══ 26/36  migration-container-size-2026-12-07.sql  (md5 b98745d0) ═══
-- ★ 2026-12-07 ขนาดตู้ของแต่ละตู้ (ผู้ใช้ "ต่อเลย" — ไฟล์ Shipment Loading ที่แอปสร้างต้องมีช่อง Q'ty Container "1X45'" เหมือนฟอร์มทำมือ)
--   ที่มา: แบบลงตู้ CNTR PDF บอกความยาวในตู้ "OP_L of Container = 531.5" [13500]" → 1X45' · 11980 → 1X40' (แอปอ่านให้) · แก้เองที่หัวตู้ในแท็บ Packing List ได้
--   1 แถว = 1 ตู้ของโปรเจค (แบบเดียวกับ container_shipment = วันที่ของชิป) · รันซ้ำได้
create table if not exists public.container_size (
  project_id   uuid not null references public.projects(id) on delete cascade,
  container_no text not null check (btrim(container_no) <> '' and length(container_no) <= 40),
  size         text not null check (btrim(size) <> '' and length(size) <= 20),
  updated_by   uuid references public.employees(id) on delete set null,
  updated_at   timestamptz not null default now(),
  primary key (project_id, container_no)
);
alter table public.container_size enable row level security;
revoke all on public.container_size from anon;
revoke all on public.container_size from authenticated;

-- อ่าน: { "CNTR-004": "1X45'", … }
create or replace function public.container_sizes_get(p_token uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
begin
  perform public._require(p_token, 'office');
  return coalesce((select jsonb_object_agg(c.container_no, c.size) from public.container_size c where c.project_id = p_project_id), '{}'::jsonb);
end $function$;

-- เขียน: p_sizes = { "CNTR-004": "1X45'", "CNTR-005": "" }  (ค่าว่าง = ลบ) · ค่าผิด (ยาวเกิน) = ไม่บันทึกทั้งชุด
create or replace function public.container_sizes_set(p_token uuid, p_project_id uuid, p_sizes jsonb)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_emp uuid; k text; v text; v_n integer := 0;
begin
  perform public._require(p_token, 'office');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_project_id is null or not exists (select 1 from public.projects where id = p_project_id) then
    return jsonb_build_object('ok', false, 'reason', 'bad_project');
  end if;
  if jsonb_typeof(coalesce(p_sizes, 'null'::jsonb)) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  for k, v in select key, value from jsonb_each_text(p_sizes) loop
    if btrim(k) = '' or length(btrim(k)) > 40 then return jsonb_build_object('ok', false, 'reason', 'bad_container', 'container', k); end if;
    if length(btrim(coalesce(v, ''))) > 20 then return jsonb_build_object('ok', false, 'reason', 'bad_size', 'container', k); end if;
  end loop;
  for k, v in select key, value from jsonb_each_text(p_sizes) loop
    if coalesce(btrim(v), '') = '' then
      delete from public.container_size where project_id = p_project_id and container_no = btrim(k);
    else
      insert into public.container_size (project_id, container_no, size, updated_by) values (p_project_id, btrim(k), btrim(v), v_emp)
      on conflict (project_id, container_no) do update set size = excluded.size, updated_by = excluded.updated_by, updated_at = now();
    end if;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', v_n);
end $function$;

revoke all on function public.container_sizes_get(uuid, uuid) from public;
revoke all on function public.container_sizes_set(uuid, uuid, jsonb) from public;
grant execute on function public.container_sizes_get(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.container_sizes_set(uuid, uuid, jsonb) to anon, authenticated, service_role;

-- ★ 2026-12-07 ที่โหลดของแต่ละชิป (ไฟล์ทำมือ: แถว "Total – Loading at Artclad" / "Total – Loading at Wangnoi")
--   1 แถว = 1 ชิปของโปรเจค · พิมพ์ที่หัวชิปในแท็บ Packing List · รันซ้ำได้
create table if not exists public.shipment_site (
  project_id   uuid not null references public.projects(id) on delete cascade,
  shipment     text not null check (btrim(shipment) <> '' and length(shipment) <= 40),
  site         text not null check (btrim(site) <> '' and length(site) <= 60),
  updated_by   uuid references public.employees(id) on delete set null,
  updated_at   timestamptz not null default now(),
  primary key (project_id, shipment)
);
alter table public.shipment_site enable row level security;
revoke all on public.shipment_site from anon;
revoke all on public.shipment_site from authenticated;

-- อ่าน: { "#BB04": "Artclad", "#BB07-2": "Wangnoi" }
create or replace function public.shipment_sites_get(p_token uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
begin
  perform public._require(p_token, 'office');
  return coalesce((select jsonb_object_agg(s.shipment, s.site) from public.shipment_site s where s.project_id = p_project_id), '{}'::jsonb);
end $function$;

-- เขียน: p_sites = { "#BB04": "Artclad", "#BB05": "" }  (ค่าว่าง = ลบ) · ค่าผิด = ไม่บันทึกทั้งชุด
create or replace function public.shipment_sites_set(p_token uuid, p_project_id uuid, p_sites jsonb)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_emp uuid; k text; v text; v_n integer := 0;
begin
  perform public._require(p_token, 'office');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_project_id is null or not exists (select 1 from public.projects where id = p_project_id) then
    return jsonb_build_object('ok', false, 'reason', 'bad_project');
  end if;
  if jsonb_typeof(coalesce(p_sites, 'null'::jsonb)) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  for k, v in select key, value from jsonb_each_text(p_sites) loop
    if btrim(k) = '' or length(btrim(k)) > 40 then return jsonb_build_object('ok', false, 'reason', 'bad_shipment', 'shipment', k); end if;
    if length(btrim(coalesce(v, ''))) > 60 then return jsonb_build_object('ok', false, 'reason', 'bad_site', 'shipment', k); end if;
  end loop;
  for k, v in select key, value from jsonb_each_text(p_sites) loop
    if coalesce(btrim(v), '') = '' then
      delete from public.shipment_site where project_id = p_project_id and shipment = btrim(k);
    else
      insert into public.shipment_site (project_id, shipment, site, updated_by) values (p_project_id, btrim(k), btrim(v), v_emp)
      on conflict (project_id, shipment) do update set site = excluded.site, updated_by = excluded.updated_by, updated_at = now();
    end if;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', v_n);
end $function$;

revoke all on function public.shipment_sites_get(uuid, uuid) from public;
revoke all on function public.shipment_sites_set(uuid, uuid, jsonb) from public;
grant execute on function public.shipment_sites_get(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.shipment_sites_set(uuid, uuid, jsonb) to anon, authenticated, service_role;
;

-- ═══ 27/36  migration-packing-foot-2026-12-08.sql  (md5 4db6498b) ═══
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
;

-- ═══ 28/36  migration-plan-trash-2026-12-08.sql  (md5 8377ba56) ═══
-- ★ 2026-12-08 ผู้ใช้ "ให้หายไปได้ แต่ก็สามารถกู้คืนได้" — ลบใบหลัก (Release) แล้วกู้คืนได้
--   ลบ = status 'cancelled' เหมือนเดิม (หายจากรายการ) · ถังขยะ = รายการใบที่ลบของโปรเจค
--   release_plan_list_deleted : ใบที่ลบแล้ว (ไม่รวม LIB / DRAFT) — office ดูได้
--   release_plan_restore      : กู้คืน (แอดมิน) · เลขใบนี้มีใบใช้งานอยู่แล้ว = ไม่ให้กู้ (reason ro_taken)
--   release_plan_purge        : ลบถาวร (แอดมิน · เฉพาะใบที่อยู่ในถังขยะ)
--   รันซ้ำได้
create or replace function public.release_plan_list_deleted(p_token uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id, 'project_id', p.project_id, 'release_order', p.release_order, 'plan', p.plan,
             'deleted_at', p.updated_at, 'deleted_by_name', e.name, 'created_at', p.created_at,
             'date', p.plan->>'date', 'units', coalesce(jsonb_array_length(case when jsonb_typeof(p.plan->'units') = 'array' then p.plan->'units' end), 0),
             'mods', coalesce(jsonb_array_length(case when jsonb_typeof(p.plan->'mods') = 'array' then p.plan->'mods' end), 0),
             'taken', exists (select 1 from public.release_plans q
                               where q.project_id = p.project_id and q.id <> p.id and q.status <> 'cancelled'
                                 and public._ro_key(q.release_order) = public._ro_key(p.release_order)))
           order by p.updated_at desc)
      from public.release_plans p
      left join public.employees e on e.id = p.updated_by
     where p.project_id = p_project_id
       and p.status = 'cancelled'
       and upper(btrim(p.release_order)) <> 'LIB'
       and upper(p.release_order) not like 'DRAFT:%'
       and coalesce(p.plan->>'kind', '') not in ('lib', 'draft')
  ), '[]'::jsonb);
end $$;

create or replace function public.release_plan_restore(p_token uuid, p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid; v_prj uuid; v_ro text;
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
  update public.release_plans set status = 'active', updated_by = v_emp, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.release_plan_purge(p_token uuid, p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require(p_token, 'admin');
  delete from public.release_plans where id = p_id and status = 'cancelled'
     and upper(btrim(release_order)) <> 'LIB';
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.release_plan_list_deleted(uuid, uuid) to anon, authenticated;
grant execute on function public.release_plan_restore(uuid, uuid) to anon, authenticated;
grant execute on function public.release_plan_purge(uuid, uuid) to anon, authenticated;
;

-- ═══ 29/36  migration-release-stats-bulk-2026-12-08.sql  (md5 1e5364fe) ═══
-- ★ 2026-12-08 ความเร็ว: ยอดความคืบหน้า Release ทั้งโปรเจค / ทุกโปรเจค ในคำขอเดียว
--   เดิมแอปส่ง release id ทีละก้อน 400 ใบ × 3 RPC (release_unit_stats / release_op_progress / release_finished_pieces)
--   → หน้า Release (ทุกโปรเจค ~9,800 ใบ) = 150 คำขอ · เน็ตหน่วง 150 ms = รอ ~8 วินาที
--   release_stats_bulk(p_project_ids) : null = ทุกโปรเจค · คืน jsonb ก้อนเดียว (ไม่ติดเพดาน 1,000 แถว)
--     { units: { <release_id>: [total, finished, in_progress] }, ops: <release_op_progress>, fin: <release_finished_pieces> }
--   ใช้ฟังก์ชันเดิมคำนวณ (ตัวเลขเท่าเดิมทุกหน้า) · สิทธิ์เท่าฟังก์ชันเดิม (ยอดรวม ไม่มีข้อมูลลับ)
--   รันซ้ำได้
create or replace function public.release_stats_bulk(p_project_ids uuid[] default null)
returns jsonb
language plpgsql stable security definer
set search_path = public
set statement_timeout = '30s'
as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(r.id), '{}')
    into v_ids
    from public.releases r
    join public.part_master pm on pm.id = r.part_master_id
   where p_project_ids is null or pm.project_id = any(p_project_ids);
  if cardinality(v_ids) = 0 then
    return jsonb_build_object('units', '{}'::jsonb, 'ops', '{}'::jsonb, 'fin', '{}'::jsonb);
  end if;
  return jsonb_build_object(
    'units', coalesce((select jsonb_object_agg(s.release_id, jsonb_build_array(s.total, s.finished, s.in_progress))
                         from public.release_unit_stats(v_ids) s), '{}'::jsonb),
    'ops',   coalesce(public.release_op_progress(v_ids), '{}'::jsonb),
    'fin',   coalesce(public.release_finished_pieces(v_ids), '{}'::jsonb));
end $$;

revoke all on function public.release_stats_bulk(uuid[]) from public;
grant execute on function public.release_stats_bulk(uuid[]) to anon, authenticated;
;

-- ═══ 30/36  migration-name-reuse-2026-12-10.sql  (md5 b11bfde2) ═══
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
;

-- ═══ 31/36  migration-lot-trash-2026-12-10.sql  (md5 ec5729bb) ═══
-- ★ 2026-12-10 ผู้ใช้: "ถ้าลบ คือให้ย้ายทุกอย่างไปถังขยะ แล้วถ้าสร้างใหม่ ในถังไม่นับ" → แบบเล็กก่อน: ล็อตที่ยังไม่มีการสแกน ลบแล้วลงถังขยะ
--   ยกเลิกการปล่อย (authz_delete_release) = เก็บแถว Release + QR (part_units) ไว้ใน release_trash ก่อนลบ
--     · ล็อตที่มีงานหน้าเครื่องแล้ว (machine_records / งานเสร็จของสถานี) = ไม่ลงถัง ทำแบบเดิม (ต้องล้างสแกนก่อน)
--     · แถวสุดท้ายของล็อตถูกลบ = ประวัติ Modify ของเลขล็อตนั้นย้ายลงถังด้วย ("<เลขล็อต>#LOT:<id ถัง>") → ปล่อยล็อตเลขเดิมใหม่ได้ เริ่ม M-001
--   release_trash_list    : ล็อตที่อยู่ในถังของโปรเจค (office ดูได้)
--   release_trash_restore : กู้คืนทั้งล็อต (แอดมิน) — QR เดิม ป้ายที่พิมพ์แล้วใช้ได้ · เลขล็อตนี้มีของใหม่แล้ว = ไม่ให้กู้ (lot_taken / mods_taken)
--   release_trash_purge   : ลบถาวร (แอดมิน) + ล้างประวัติ Modify ที่ลงถังพร้อมล็อต
--   ต้องรันหลัง migration-name-reuse-2026-12-10.sql (ใช้ _relmod_purging / _relmod_mod_guard) · รันซ้ำได้
create table if not exists public.release_trash (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id) on delete cascade,
  release_order text not null,
  release_id    uuid not null,
  part_no       text,
  qty           numeric,
  row_data      jsonb not null,
  units         jsonb not null default '[]'::jsonb,
  mods_tag      text,
  batch         uuid,
  closed_at     timestamptz,
  deleted_by    uuid,
  deleted_at    timestamptz not null default now()
);
alter table public.release_trash add column if not exists batch uuid;
alter table public.release_trash add column if not exists closed_at timestamptz;
create index if not exists release_trash_project_ro on public.release_trash (project_id, release_order);
-- batch = การลบล็อตหนึ่งครั้ง (แถวที่ยกเลิกทีละบางเบอร์ของล็อตเดียวกันรวมกลุ่มเดียว จนแถวสุดท้ายถูกลบ = ปิดกลุ่ม closed_at)
--   ลบล็อตเลขเดียวกันอีกรุ่น (ปล่อยใหม่แล้วลบอีก) = กลุ่มใหม่ ไม่ปนกัน
alter table public.release_trash enable row level security;
revoke all on table public.release_trash from anon, authenticated;

create or replace function public.authz_delete_release(p_token uuid, p_release_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $function$
declare v_ids uuid[]; v_role text; v_emp uuid; v_rel public.releases; v_prj uuid; v_pno text; v_tid uuid; v_tag text; v_batch uuid;
begin
  v_role := public._require(p_token, 'supervisor');
  if public._rank(v_role) < public._rank('admin') and not exists (
      select 1
        from public.releases r
        join public.part_master p  on p.id = r.part_master_id
        join public.part_master p2 on p2.project_id = p.project_id
        join public.releases r2    on r2.part_master_id = p2.id
       where r.id = p_release_id and r2.id <> r.id
         and upper(btrim(coalesce(r2.release_order, ''))) = upper(btrim(coalesce(r.release_order, '')))
         and r2.mod_cancelled_at is null) then
    raise exception 'forbidden: ลบทั้งล็อต (ไม่เหลือเบอร์ไหน) ได้เฉพาะแอดมิน — ยกเลิกได้ทีละบางเบอร์';
  end if;
  -- ★ 2026-12-10 SIM6: ล็อกแถวก่อน — ยกเลิกแถวเดียวกันพร้อมกัน 2 แท็บ เดิมลงถังซ้ำ 2 ชุด (QR ชุดเดียวกัน) · ตัวที่ 2 รอแล้วเจอว่าแถวหายไปแล้ว = ไม่ทำอะไร
  select * into v_rel from public.releases where id = p_release_id for update;
  select array_agg(id) into v_ids from public.part_units where release_id = p_release_id;
  -- ★ 2026-12-10 ถังขยะล็อต: ยังไม่มีงานหน้าเครื่อง → เก็บแถว + QR ไว้ก่อนลบ
  if v_rel.id is not null
     and not exists (select 1 from public.machine_records mr where mr.release_id = p_release_id or (v_ids is not null and mr.part_unit_id = any(v_ids)))
     and not exists (select 1 from public.release_station_fin f where f.release_id = p_release_id)
     and not exists (select 1 from public.assembly_links a where v_ids is not null and (a.child_unit_id = any(v_ids) or a.parent_unit_id = any(v_ids))) then
    select pm.project_id, pm.part_no into v_prj, v_pno from public.part_master pm where pm.id = v_rel.part_master_id;
    -- ยกเลิกคนละเบอร์ของล็อตเดียวกันพร้อมกัน → ต้องได้กลุ่ม (batch) เดียวกัน (ล็อกเดียวกับตอนกู้คืน)
    perform pg_advisory_xact_lock(hashtextextended('reltrash:' || v_prj::text || ':' || coalesce(v_rel.release_order, ''), 0));
    select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
    select t.batch into v_batch from public.release_trash t
     where t.project_id = v_prj and t.release_order = coalesce(v_rel.release_order, '') and t.closed_at is null limit 1;
    insert into public.release_trash (project_id, release_order, release_id, part_no, qty, row_data, units, deleted_by, batch)
    values (v_prj, coalesce(v_rel.release_order, ''), v_rel.id, v_pno, v_rel.qty, to_jsonb(v_rel),
            coalesce((select jsonb_agg(to_jsonb(u) order by u.unit_no) from public.part_units u where u.release_id = p_release_id), '[]'::jsonb), v_emp,
            coalesce(v_batch, gen_random_uuid()))
    returning id, batch into v_tid, v_batch;
  end if;
  if v_ids is not null then
    delete from public.scan_logs where part_unit_id = any(v_ids);
    delete from public.part_units where id = any(v_ids);
  end if;
  delete from public.releases where id = p_release_id;
  -- แถวสุดท้ายของล็อต → ประวัติ Modify ของเลขล็อตนี้ลงถังพร้อมล็อต (ปล่อยเลขเดิมใหม่ได้ · กู้คืน = ย้ายกลับ)
  if v_tid is not null and not exists (select 1 from public.releases r join public.part_master pm on pm.id = r.part_master_id
                                        where pm.project_id = v_prj and r.release_order = v_rel.release_order) then
    update public.release_trash set closed_at = now() where batch = v_batch;   -- ล็อตว่างแล้ว = ปิดกลุ่ม
  end if;
  if v_tid is not null and btrim(coalesce(v_rel.release_order, '')) <> '' and to_regclass('public.release_modifications') is not null
     and not exists (select 1 from public.releases r join public.part_master pm on pm.id = r.part_master_id
                      where pm.project_id = v_prj and r.release_order = v_rel.release_order) then
    v_tag := '#LOT:' || v_batch::text;
    perform set_config('mls.relmod_trash', 'on', true);
    update public.release_modifications m set release_order = m.release_order || v_tag where m.project_id = v_prj and m.release_order = v_rel.release_order;
    if found then
      update public.release_mod_reverts rv set release_order = rv.release_order || v_tag where rv.project_id = v_prj and rv.release_order = v_rel.release_order;
      update public.release_trash set mods_tag = v_tag where id = v_tid;
    end if;
    perform set_config('mls.relmod_trash', '', true);
  end if;
end $function$;

-- ล็อตในถัง (รวมตามเลขล็อต)
create or replace function public.release_trash_list(p_token uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(g order by g->>'deleted_at' desc) from (
      select jsonb_build_object(
               'batch', t.batch, 'release_order', t.release_order, 'closed', bool_and(t.closed_at is not null),
               'rows', count(*), 'qty', sum(coalesce(t.qty, 0)), 'qr', sum(jsonb_array_length(t.units)),
               'parts', jsonb_agg(jsonb_build_object('part_no', t.part_no, 'qty', t.qty) order by t.part_no),
               'deleted_at', max(t.deleted_at), 'deleted_by_name', (array_agg(e.name order by t.deleted_at desc))[1],
               'mods', bool_or(t.mods_tag is not null),
               'taken', exists (select 1 from public.releases r join public.part_master pm on pm.id = r.part_master_id
                                 where pm.project_id = p_project_id and r.release_order = t.release_order) and bool_and(t.closed_at is not null)) g
        from public.release_trash t left join public.employees e on e.id = t.deleted_by
       where t.project_id = p_project_id
       group by t.batch, t.release_order) x
  ), '[]'::jsonb);
end $$;

drop function if exists public.release_trash_restore(uuid, uuid, text);
drop function if exists public.release_trash_purge(uuid, uuid, text);

-- กู้คืนทั้งกลุ่ม (batch): แถว Release + QR เดิม (id / qr_code เดิม) + ประวัติ Modify ที่ลงถังพร้อมล็อต
--   กลุ่มที่ปิดแล้ว (ล็อตถูกลบหมด) + เลขล็อตนี้มีล็อตใหม่แล้ว = ไม่ให้กู้ (lot_taken) · กลุ่มที่ยังเปิด (ยกเลิกทีละบางเบอร์) = กลับเข้าล็อตเดิม
create or replace function public.release_trash_restore(p_token uuid, p_project_id uuid, p_batch uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; tr record; v_ro text; v_closed boolean; v_tag text;
begin
  perform public._require(p_token, 'admin');
  select min(release_order), bool_and(closed_at is not null), max(mods_tag) into v_ro, v_closed, v_tag
    from public.release_trash where project_id = p_project_id and batch = p_batch;
  if v_ro is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('reltrash:' || p_project_id::text || ':' || v_ro, 0));
  if v_closed and exists (select 1 from public.releases r join public.part_master pm on pm.id = r.part_master_id
                           where pm.project_id = p_project_id and r.release_order = v_ro) then
    return jsonb_build_object('ok', false, 'reason', 'lot_taken', 'release_order', v_ro);
  end if;
  if v_tag is not null and to_regclass('public.release_modifications') is not null
     and exists (select 1 from public.release_modifications m where m.project_id = p_project_id and m.release_order = v_ro) then
    return jsonb_build_object('ok', false, 'reason', 'mods_taken', 'release_order', v_ro);
  end if;
  if exists (select 1 from public.release_trash t, jsonb_array_elements(t.units) u
              where t.project_id = p_project_id and t.batch = p_batch
                and exists (select 1 from public.part_units x where x.id = (u->>'id')::uuid or x.qr_code = u->>'qr_code')) then
    return jsonb_build_object('ok', false, 'reason', 'qr_taken', 'release_order', v_ro);
  end if;
  if exists (select 1 from public.release_trash t where t.project_id = p_project_id and t.batch = p_batch
              and not exists (select 1 from public.part_master pm where pm.id = (t.row_data->>'part_master_id')::uuid)) then
    return jsonb_build_object('ok', false, 'reason', 'part_gone', 'release_order', v_ro);
  end if;
  -- ★ 2026-12-10 SIM6: กลุ่มที่ยังเปิด (ยกเลิกบางเบอร์) แต่เบอร์นั้นถูกปล่อยเข้าล็อตเดิมใหม่แล้ว → กู้แล้วได้เบอร์ซ้ำ 2 แถว = ไม่ให้กู้
  if exists (select 1 from public.release_trash t
               join public.releases r on r.part_master_id = (t.row_data->>'part_master_id')::uuid and r.release_order = t.release_order
              where t.project_id = p_project_id and t.batch = p_batch) then
    return jsonb_build_object('ok', false, 'reason', 'part_taken', 'release_order', v_ro,
      'part_no', (select string_agg(distinct t.part_no, ', ') from public.release_trash t
                    join public.releases r on r.part_master_id = (t.row_data->>'part_master_id')::uuid and r.release_order = t.release_order
                   where t.project_id = p_project_id and t.batch = p_batch));
  end if;
  perform set_config('mls.allow_lot_reuse', 'on', true);
  for tr in select * from public.release_trash where project_id = p_project_id and batch = p_batch order by deleted_at loop
    insert into public.releases select * from jsonb_populate_record(null::public.releases, tr.row_data);
    insert into public.part_units select * from jsonb_populate_recordset(null::public.part_units, tr.units);
    v_n := v_n + 1;
  end loop;
  perform set_config('mls.allow_lot_reuse', '', true);
  if v_tag is not null and to_regclass('public.release_modifications') is not null then
    perform set_config('mls.relmod_trash', 'on', true);
    update public.release_modifications m set release_order = v_ro where m.project_id = p_project_id and m.release_order = v_ro || v_tag;
    update public.release_mod_reverts rv set release_order = v_ro where rv.project_id = p_project_id and rv.release_order = v_ro || v_tag;
    perform set_config('mls.relmod_trash', '', true);
  end if;
  delete from public.release_trash where project_id = p_project_id and batch = p_batch;
  return jsonb_build_object('ok', true, 'rows', v_n, 'release_order', v_ro);
end $$;

-- ลบถาวรทั้งกลุ่ม + ประวัติ Modify ที่ลงถังพร้อมล็อต
create or replace function public.release_trash_purge(p_token uuid, p_project_id uuid, p_batch uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ro text; v_tag text; v_n int;
begin
  perform public._require(p_token, 'admin');
  select min(release_order), max(mods_tag), count(*) into v_ro, v_tag, v_n from public.release_trash where project_id = p_project_id and batch = p_batch;
  if v_ro is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if v_tag is not null and to_regclass('public.release_modifications') is not null then
    perform set_config('mls.relmod_purge_plan', substr(v_tag, 2), true);   -- _relmod_purging ยอมลบเฉพาะ release_order ที่ลงท้าย "#LOT:<batch>"
    delete from public.release_cancelled_qr q where q.mod_id in (select m.id from public.release_modifications m where m.project_id = p_project_id and m.release_order = v_ro || v_tag);
    delete from public.release_mod_date_log d where d.mod_id in (select m.id from public.release_modifications m where m.project_id = p_project_id and m.release_order = v_ro || v_tag);
    delete from public.release_mod_reverts rv where rv.project_id = p_project_id and rv.release_order = v_ro || v_tag;
    delete from public.release_modification_items i where i.mod_id in (select m.id from public.release_modifications m where m.project_id = p_project_id and m.release_order = v_ro || v_tag);
    delete from public.release_modifications m where m.project_id = p_project_id and m.release_order = v_ro || v_tag;
    perform set_config('mls.relmod_purge_plan', '', true);
  end if;
  delete from public.release_trash where project_id = p_project_id and batch = p_batch;
  return jsonb_build_object('ok', true, 'rows', v_n);
end $$;

revoke all on function public.release_trash_list(uuid, uuid) from public;
revoke all on function public.release_trash_restore(uuid, uuid, uuid) from public;
revoke all on function public.release_trash_purge(uuid, uuid, uuid) from public;
grant execute on function public.release_trash_list(uuid, uuid) to anon, authenticated;
grant execute on function public.release_trash_restore(uuid, uuid, uuid) to anon, authenticated;
grant execute on function public.release_trash_purge(uuid, uuid, uuid) to anon, authenticated;

notify pgrst, 'reload schema';
;

-- ═══ 32/36  migration-cleanup-2026-12-10.sql  (md5 ec5befa1) ═══
-- migration-cleanup-2026-12-10.sql
-- ★ 2026-12-10 (ผู้ใช้ตัดสิน) รันหลัง migration-name-reuse-2026-12-10.sql / migration-lot-trash-2026-12-10.sql
--   1) ล้างประวัติ Modify ที่ค้างจากโปรเจคที่ลบไปก่อนมีการล้างตามหลังลบโปรเจค (ไม่มีโปรเจคแล้ว = ไม่มีใครเห็น / ใช้)
--      ใช้ช่องทางเดียวกับ authz_delete_project: mls.relmod_purge = id โปรเจค และโปรเจคนั้นต้องไม่มีอยู่แล้ว (_relmod_purging)
--   2) เอาบั้งออกจากตู้ / ชิปจนหมด → ล้างขนาดตู้ (container_size) และที่โหลด (shipment_site) / วันที่ (container_shipment) ของชิปนั้น
--      เดิมค้างอยู่ ใส่บั้งใหม่ตู้เลขเดิม / ชิปเดิม แล้วได้ขนาด / วันส่ง / ไซต์ เก่ามาเอง (SIM5 / SIM6)
--      ล้างเฉพาะตอน "บั้งสุดท้ายออก" — ตั้งขนาด / วันที่ไว้ก่อนใส่บั้ง ยังทำได้เหมือนเดิม
--   รันซ้ำได้ (รอบสองไม่เจออะไรให้ลบ) · เว็บที่ยังไม่มีระบบ Modify = ข้าม

do $$
declare v_prj uuid; v_n int := 0;
begin
  if to_regclass('public.release_modifications') is null then return; end if;
  for v_prj in
    select distinct m.project_id from public.release_modifications m
     where m.project_id is not null and not exists (select 1 from public.projects p where p.id = m.project_id)
  loop
    perform set_config('mls.relmod_purge', v_prj::text, true);
    if to_regclass('public.release_cancelled_qr') is not null then
      delete from public.release_cancelled_qr q where q.mod_id in (select m.id from public.release_modifications m where m.project_id = v_prj);
    end if;
    if to_regclass('public.release_mod_date_log') is not null then
      delete from public.release_mod_date_log d where d.mod_id in (select m.id from public.release_modifications m where m.project_id = v_prj);
    end if;
    if to_regclass('public.release_mod_reverts') is not null then
      delete from public.release_mod_reverts rv where rv.project_id = v_prj;
    end if;
    delete from public.release_modification_items i where i.mod_id in (select m.id from public.release_modifications m where m.project_id = v_prj);
    delete from public.release_modifications m where m.project_id = v_prj;
    v_n := v_n + 1;
  end loop;
  perform set_config('mls.relmod_purge', '', true);
  raise notice 'ล้างประวัติ Modify ของโปรเจคที่ลบแล้ว % โปรเจค', v_n;
end $$;

-- ── 2) ตู้ / ชิปว่างแล้ว → ล้างค่าที่จำไว้ ─────────────────────────────────────
create or replace function public._cntr_empty_cleanup()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare k_old text; k_new text;
begin
  -- ตู้: บั้งนี้ออกจากตู้เดิม (ลบ / ย้ายตู้) และตู้เดิมไม่เหลือบั้งแล้ว
  k_old := upper(regexp_replace(coalesce(old.container_no, ''), '\s+', '', 'g'));
  k_new := case when tg_op = 'UPDATE' then upper(regexp_replace(coalesce(new.container_no, ''), '\s+', '', 'g')) else null end;
  if k_old <> '' and k_old is distinct from k_new
     and not exists (select 1 from public.container_plan c where c.project_id = old.project_id
                      and upper(regexp_replace(c.container_no, '\s+', '', 'g')) = k_old) then
    -- ★ เปลี่ยนชื่อตู้ (บั้งย้ายไปชื่อใหม่ที่ยังไม่มีขนาด) = ขนาดตามไปด้วย · อื่น ๆ = ล้าง
    if k_new <> '' and length(k_new) <= 40 and not exists (select 1 from public.container_size z where z.project_id = old.project_id and upper(regexp_replace(z.container_no, '\s+', '', 'g')) = k_new) then
      update public.container_size z set container_no = new.container_no where z.project_id = old.project_id and upper(regexp_replace(z.container_no, '\s+', '', 'g')) = k_old;
    else
      delete from public.container_size z where z.project_id = old.project_id and upper(regexp_replace(z.container_no, '\s+', '', 'g')) = k_old;
    end if;
  end if;
  -- ชิป: บั้งนี้ออกจากชิปเดิม และชิปเดิมไม่เหลือบั้งแล้ว
  k_old := upper(regexp_replace(coalesce(old.shipment, ''), '\s+', '', 'g'));
  k_new := case when tg_op = 'UPDATE' then upper(regexp_replace(coalesce(new.shipment, ''), '\s+', '', 'g')) else null end;
  if k_old <> '' and k_old is distinct from k_new
     and not exists (select 1 from public.container_plan c where c.project_id = old.project_id
                      and upper(regexp_replace(c.shipment, '\s+', '', 'g')) = k_old) then
    -- ★ เปลี่ยนชื่อชิป = ไซต์ / วันส่งตามไปด้วย (ถ้าชื่อใหม่ยังไม่มีค่า) · อื่น ๆ = ล้าง
    if to_regclass('public.shipment_site') is not null then
      if k_new <> '' and length(k_new) <= 40 and not exists (select 1 from public.shipment_site z where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_new) then
        update public.shipment_site z set shipment = new.shipment where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_old;
      else
        delete from public.shipment_site z where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_old;
      end if;
    end if;
    if k_new <> '' and length(k_new) <= 40 and not exists (select 1 from public.container_shipment z where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_new) then
      update public.container_shipment z set shipment = new.shipment where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_old;
    else
      delete from public.container_shipment z where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_old;
    end if;
  end if;
  return null;
end $$;
revoke all on function public._cntr_empty_cleanup() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.container_plan') is null or to_regclass('public.container_size') is null then return; end if;
  drop trigger if exists trg_cntr_empty_cleanup on public.container_plan;
  -- ตรวจตอนจบการบันทึก (deferred) — ลบบั้งสุดท้ายแล้วใส่บั้งใหม่ตู้ / ชิปเดิมในการบันทึกเดียวกัน = ค่าเดิมยังอยู่
  create constraint trigger trg_cntr_empty_cleanup after delete or update of container_no, shipment on public.container_plan
    deferrable initially deferred for each row execute function public._cntr_empty_cleanup();
end $$;
;

-- ═══ 33/36  migration-release-material-2026-12-10.sql  (md5 8d4f20f2) ═══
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
;

-- ═══ 34/36  migration-modno-sheet-2026-12-10.sql  (md5 2b247028) ═══
-- ════════════════════════════════════════════════════════════════════
-- 2026-12-10  เลข M ของ Modify จากหน้าล็อต = ต่อจากเลข M ของ "ใบ"
--   SIM3: ใบ P-001 อยู่ที่ M-004 (M-003 / M-004 ไม่มีแถวในล็อต) → Modify จากหน้าล็อตเสนอ M-001
--   = มี M-001 สองตัวความหมายต่างกัน · เลข M เป็นของใบ (นับต่อใน plan.mods / modUndone ของใบที่ล็อตนี้สังกัด)
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ════════════════════════════════════════════════════════════════════
create or replace function public._relmod_next_no(p_project_id uuid, p_release_order text)
 returns integer
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select greatest(
    coalesce((select max(version_no) from public.release_modifications
               where project_id = p_project_id and release_order = p_release_order), 0),
    coalesce((select max(case when length(d) between 1 and 6 then d::integer end)
                from (select substring(coalesce(r.mdf_no, pm.mdf_no, '') from '(\d+)') as d
                        from public.releases r join public.part_master pm on pm.id = r.part_master_id
                       where pm.project_id = p_project_id and r.release_order = p_release_order) z), 0),
    -- ★ เลข M ที่ใบ (แผน) ของล็อตนี้ใช้ไปแล้ว — ล็อต P-001 / P-001.1 สังกัดใบ P-001
    coalesce((select max(case when (m->>'no') ~ '^\d{1,6}$' then (m->>'no')::integer end)
                from public.release_plans rp
                cross join lateral jsonb_array_elements(coalesce(rp.plan->'mods', '[]'::jsonb) || coalesce(rp.plan->'modUndone', '[]'::jsonb)) m
               where rp.project_id = p_project_id
                 and coalesce(rp.status, '') <> 'cancelled'
                 and upper(rp.release_order) in (upper(p_release_order), upper(regexp_replace(p_release_order, '\.\d+$', '')))), 0)
  ) + 1;
$$;
revoke all on function public._relmod_next_no(uuid, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
;

-- ═══ 35/36  migration-plan-touch-2026-12-11.sql  (md5 972b7f11) ═══
-- ════════════════════════════════════════════════════════════════════
-- 2026-12-11  ใบหลัก (release_plans) ถูกแก้ → updated_at ขยับเองเสมอ
--   เบราว์เซอร์เก็บสำเนาใบหลักไว้ (IndexedDB) แล้วโหลดใหม่เฉพาะใบที่ updated_at เปลี่ยน
--   ถ้าแก้ plan / status โดยไม่แตะ updated_at (สคริปต์แก้ข้อมูล / migration) เครื่องที่เคยเปิดจะเห็นของเก่าแม้กด F5
--   → trigger: เนื้อใบหรือสถานะเปลี่ยน แต่ updated_at ไม่ได้ถูกตั้ง = ตั้งเป็น now() ให้ (RPC ที่ตั้งเองอยู่แล้วไม่กระทบ)
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ════════════════════════════════════════════════════════════════════
create or replace function public._release_plans_touch()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.updated_at is not distinct from old.updated_at
     and (new.plan is distinct from old.plan or new.status is distinct from old.status or new.release_order is distinct from old.release_order) then
    new.updated_at := now();
  end if;
  return new;
end; $function$;

drop trigger if exists release_plans_touch on public.release_plans;
create trigger release_plans_touch before update on public.release_plans
  for each row execute function public._release_plans_touch();
;

-- ═══ 36/36  migration-backup-coverage-2026-12-14.sql  (md5 cb2442c0) ═══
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
;

commit;

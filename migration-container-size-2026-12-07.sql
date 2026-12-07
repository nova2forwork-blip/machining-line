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

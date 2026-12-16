-- go-live-all.sql — สร้างอัตโนมัติจาก scripts/go-live-bundle.mjs (ห้ามแก้ไฟล์นี้ตรงๆ)
-- รวม 47 ไฟล์ · รันครั้งเดียวใน Supabase › SQL Editor · ไฟล์ไหนพัง = ย้อนทั้งหมด
-- รันเสร็จแล้ว → รัน go-live-check.sql ต้องได้ "ครบ" ทุกแถว
begin;

-- ═══ 01/47  migration-release-plans.sql  (md5 3628624b) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-release-plans.sql — ปล่อยงานแบบใหม่: แผน Release + ปล่อยเป็นล็อต (2026-10-13)
--   รัน 1 ครั้งใน Supabase SQL Editor · รันซ้ำได้ (idempotent)
--
--   แผน Release (เช่น P-142) = หัวใบ + Address & Unit + BOM จาก PDF + งานของซับ / ใบงานของพาร์ท
--   ล็อต (P-142.1 / P-142.2 / … หรือ P-142 เอง) = แถวใน releases เดิม (release_order = เลขล็อต) — ไม่แตะตารางเดิม
--   ยอดคงเหลือ = ต้องใช้ (จากแผน) − ที่ปล่อยแล้ว (releases ของเลขล็อตในแผนนี้) — คิดที่หน้าเว็บ
--   อ่าน/เขียนผ่าน RPC เท่านั้น (ต้องมี token · สิทธิ์ office ขึ้นไป) — anon อ่านตารางตรงไม่ได้
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.release_plans (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects(id) on delete cascade,
  release_order text not null,
  plan          jsonb not null default '{}'::jsonb,
  status        text not null default 'active' check (status in ('active', 'closed', 'cancelled')),
  created_by    uuid references public.employees(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_by    uuid references public.employees(id) on delete set null,
  updated_at    timestamptz not null default now()
);
-- 1 โปรเจค 1 เลข Release (ไม่สนตัวพิมพ์/ช่องว่าง) — นับเฉพาะใบที่ยังไม่ลบ
--   ★ 2026-11-09 ลบใบหลัก (status = cancelled) แล้วต้องใช้เลขเดิมลงใหม่ได้ → เปลี่ยนเป็น partial index
drop index if exists public.release_plans_project_ro_uniq;
create unique index if not exists release_plans_project_ro_live_uniq
  on public.release_plans (project_id, upper(btrim(release_order)))
  where status <> 'cancelled';

alter table public.release_plans enable row level security;
revoke all on public.release_plans from anon;
revoke all on public.release_plans from authenticated;

-- บันทึกแผนใหม่ (p_id = null) หรือแก้แผนเดิม (p_id) → { ok, id } | { ok:false, reason }
create or replace function public.release_plan_save(
  p_token uuid, p_project_id uuid, p_release_order text, p_plan jsonb, p_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid;
  v_id  uuid;
  v_ro  text := btrim(coalesce(p_release_order, ''));
begin
  perform public._require(p_token, 'office');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_project_id is null or v_ro = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  if p_id is null then
    if exists (select 1 from public.release_plans
               where project_id = p_project_id and upper(btrim(release_order)) = upper(v_ro)
                 and status <> 'cancelled') then
      return jsonb_build_object('ok', false, 'reason', 'duplicate');
    end if;
    insert into public.release_plans (project_id, release_order, plan, created_by, updated_by)
    values (p_project_id, v_ro, coalesce(p_plan, '{}'::jsonb), v_emp, v_emp)
    returning id into v_id;
  else
    update public.release_plans
       set plan = coalesce(p_plan, plan), updated_by = v_emp, updated_at = now()
     where id = p_id and project_id = p_project_id
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- รายการแผน (ทั้งหมด หรือเฉพาะโปรเจค) — ไม่รวมที่ยกเลิก
create or replace function public.release_plan_list(p_token uuid, p_project_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id, 'project_id', p.project_id, 'release_order', p.release_order, 'status', p.status,
             'plan', p.plan, 'created_at', p.created_at, 'updated_at', p.updated_at, 'created_by_name', e.name,
             'project_code', pr.code)   -- ★ 2026-11-09 รหัสโปรเจคปัจจุบัน (ในแผนเก็บรหัสตอนสร้าง — เปลี่ยนรหัสโปรเจคแล้วล็อตหลุดจากใบหลัก)
           order by p.created_at desc)
      from public.release_plans p
      left join public.employees e on e.id = p.created_by
      left join public.projects pr on pr.id = p.project_id
     where (p_project_id is null or p.project_id = p_project_id)
       and p.status <> 'cancelled'
  ), '[]'::jsonb);
end $$;

-- ปิด / ยกเลิก (= ลบ) แผน
--   ★ 2026-11-09 ลบ (cancelled): ถ้ายังมีล็อตของเลขนี้ในตาราง releases (P-002 / P-002.1 / … โปรเจคเดียวกัน)
--   ต้องส่ง p_keep_lots = true (ผู้ใช้ยืนยันแล้วว่าเก็บล็อตไว้ — ล็อต/QR ไม่ถูกลบ แสดงเป็น Release แบบไม่มีใบหลัก)
--   ใบที่ลบแล้วไม่โชว์ในรายการ · ไม่มีล็อตเหลือ = เลขนี้ใช้ลงใหม่ได้
drop function if exists public.release_plan_set_status(uuid, uuid, text);
create or replace function public.release_plan_set_status(p_token uuid, p_id uuid, p_status text, p_keep_lots boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid;
  v_prj uuid;
  v_num text;
begin
  perform public._require(p_token, 'office');
  if p_status not in ('active', 'closed', 'cancelled') then
    return jsonb_build_object('ok', false, 'reason', 'bad_status');
  end if;
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_status = 'cancelled' then
    select p.project_id, substring(upper(btrim(p.release_order)) from '^P\s*-?\s*0*([0-9]+)')
      into v_prj, v_num
      from public.release_plans p where p.id = p_id;
    if v_prj is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
    if not coalesce(p_keep_lots, false) and v_num is not null and exists (
         select 1 from public.releases r
           join public.part_master pm on pm.id = r.part_master_id
          where pm.project_id = v_prj
            and substring(upper(btrim(coalesce(r.release_order, ''))) from '^P\s*-?\s*0*([0-9]+)') = v_num) then
      return jsonb_build_object('ok', false, 'reason', 'has_lots');
    end if;
  end if;
  update public.release_plans set status = p_status, updated_by = v_emp, updated_at = now() where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.release_plan_save(uuid, uuid, text, jsonb, uuid) to anon, authenticated;
grant execute on function public.release_plan_list(uuid, uuid) to anon, authenticated;
grant execute on function public.release_plan_set_status(uuid, uuid, text, boolean) to anon, authenticated;

-- ตรวจหลังรัน:
--   select count(*) from public.release_plans;                       -- 0 (ตารางพร้อม)
--   select has_table_privilege('anon', 'public.release_plans', 'select');  -- false (อ่านผ่าน RPC เท่านั้น)
;

-- ═══ 02/47  migration-release-pdfs.sql  (md5 dda8d4be) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- เก็บตัวไฟล์ PDF แบบซับ/พาร์ท ของโปรเจค (หน้า "ซับ / พาร์ท ของโปรเจค")
--   ที่เก็บไฟล์ = Storage bucket "release-pdfs" (ไม่เปิดสาธารณะ — เปิดดูผ่านลิงก์ชั่วคราว 10 นาที)
--   รันซ้ำได้ (idempotent)
--   ⚠ ทดลอง: รันที่ Studio ของ local (http://127.0.0.1:54323) เท่านั้น · ขึ้นจริงค่อยรันที่ Supabase จริง
-- ═══════════════════════════════════════════════════════════════════════
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('release-pdfs', 'release-pdfs', false, 20971520, array['application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists release_pdfs_select on storage.objects;
create policy release_pdfs_select on storage.objects for select to anon, authenticated
  using (bucket_id = 'release-pdfs');

drop policy if exists release_pdfs_insert on storage.objects;
create policy release_pdfs_insert on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'release-pdfs');

drop policy if exists release_pdfs_update on storage.objects;
create policy release_pdfs_update on storage.objects for update to anon, authenticated
  using (bucket_id = 'release-pdfs') with check (bucket_id = 'release-pdfs');
;

-- ═══ 03/47  migration-glazing-optype.sql  (md5 7bd04951) ═══
-- ════════════════════════════════════════════════════════════════════
-- migration-glazing-optype.sql  (2026-10-26)
-- แก้ "บันทึกไม่สำเร็จ: bad_type" ตอนติ๊กขั้นตอน "ติดกระจก" ที่ ตั้งค่า → เครื่อง/สถานี
--
-- สาเหตุ: ฟังก์ชัน create_operation / set_operation_type (จาก migration-op-type-fix.sql)
--   มีรายชื่อประเภทงานที่ยอมรับ (allow-list) ซึ่งทำไว้ก่อนมีหน้าติดกระจก → ไม่รู้จัก 'glazing'
-- วิธีแก้: อ่านโค้ดฟังก์ชันจริงจากฐานข้อมูล แล้วเติมประเภทที่ขาดลงในรายชื่อนั้น
--   ('glazing' + ถ้าขาด: 'panel', 'pack_panel', 'pack_site') — ไม่แตะส่วนอื่นของฟังก์ชัน
--
-- รันซ้ำได้ (ครบแล้ว = ไม่ทำอะไร) · รันใน Supabase › SQL Editor (ในเครื่อง: http://127.0.0.1:54323)
-- ถ้าหารายชื่อในฟังก์ชันไม่เจอ จะหยุดพร้อมข้อความ — ไม่เปลี่ยนอะไร
-- ════════════════════════════════════════════════════════════════════
do $mig$
declare
  want   text[] := array['machining','assembly','panel','packing','pack_panel','pack_site','glazing'];
  f      record;
  def    text;
  m      text[];
  whole  text;
  inner_ text;
  addl   text;
  w      text;
  found_ boolean;
  n_fix  int := 0;
  n_fn   int := 0;
begin
  for f in
    select p.oid, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('create_operation', 'set_operation_type')
  loop
    n_fn := n_fn + 1;
    def := pg_get_functiondef(f.oid);
    found_ := false;
    -- หา "รายการข้อความในวงเล็บ" ที่มี 'machining' หรือ 'assembly' เช่น in ('machining','assembly',…) หรือ array['machining',…]
    for m in
      select regexp_matches(def, '([\(\[]\s*''[a-z_]+''(?:\s*,\s*''[a-z_]+'')+\s*[\)\]])', 'g')
    loop
      whole := m[1];
      if whole !~ '''(machining|assembly)''' then continue; end if;
      found_ := true;
      addl := '';
      foreach w in array want loop
        if position('''' || w || '''' in whole) = 0 then addl := addl || ', ''' || w || ''''; end if;
      end loop;
      if addl <> '' then
        inner_ := regexp_replace(whole, '\s*([\)\]])$', addl || '\1');
        def := replace(def, whole, inner_);
      end if;
    end loop;
    if not found_ then
      -- รูปแบบอื่น (เช่น regex ~ '^(machining|assembly|…)$')
      if def ~ '\(machining\|' or def ~ '\|machining\)' or def ~ '\|machining\|' then
        foreach w in array want loop
          if def !~ ('[(|]' || w || '[|)]') then
            def := regexp_replace(def, '\(machining\|', '(machining|' || w || '|');
          end if;
        end loop;
        found_ := true;
      end if;
    end if;
    if not found_ then
      raise exception 'ไม่พบรายชื่อประเภทงานในฟังก์ชัน %(). ส่งผลของ: select pg_get_functiondef(''public.%''::regproc); มาให้ดู', f.proname, f.proname;
    end if;
    if def <> pg_get_functiondef(f.oid) then
      execute def;
      n_fix := n_fix + 1;
      raise notice 'แก้ % แล้ว (เพิ่มประเภทที่ขาด)', f.proname;
    else
      raise notice '% รู้จักครบทุกประเภทอยู่แล้ว', f.proname;
    end if;
  end loop;
  if n_fn = 0 then
    raise notice 'ไม่มีฟังก์ชัน create_operation / set_operation_type — ข้าม (ระบบนี้อาจไม่ได้ตรวจประเภทงาน)';
  end if;
  raise notice 'เสร็จ · แก้ % ฟังก์ชัน', n_fix;
end
$mig$;

notify pgrst, 'reload schema';

-- ตรวจ: ควรเห็น glazing ในทั้งสองฟังก์ชัน (true)
select p.proname, pg_get_functiondef(p.oid) like '%''glazing''%' or pg_get_functiondef(p.oid) like '%|glazing%' as knows_glazing
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('create_operation', 'set_operation_type');
;

-- ═══ 04/47  migration-label-scope.sql  (md5 bdafa326) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- ชนิดป้าย QR ของแต่ละ Release (หน้า "พิมพ์ QR / ป้าย")
--   releases.label_scope = 'unit' (ป้ายรายชิ้น 1 OF N — 1 ใบแทน 1 ชิ้น)
--                        | 'lot'  (ป้ายรวมล็อต — ใบเดียวแทนทั้งล็อต)
--                        | null   (ยังไม่เคยพิมพ์หลังติดตั้งส่วนนี้ → แอปเดาจากจำนวนป้ายที่ถูกสแกนเหมือนเดิม)
--   บันทึกตอนกด "พิมพ์" — เปิดหน้าใหม่ก็จำได้ทุกเครื่อง + ใช้ตัดยอด "เสร็จ / สแปร์" ต่อป้ายได้แม่นขึ้น
--   รันซ้ำได้ (idempotent) · ไม่แตะข้อมูลเดิม (เพิ่มคอลัมน์ว่าง 1 คอลัมน์ + ฟังก์ชัน 1 ตัว)
--   ⚠ ทดลอง: รันที่ Studio ของ local (http://127.0.0.1:54323) ก่อน · ขึ้นจริงค่อยรันที่ Supabase จริง
-- ═══════════════════════════════════════════════════════════════════════
alter table public.releases add column if not exists label_scope text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'releases_label_scope_chk') then
    alter table public.releases add constraint releases_label_scope_chk check (label_scope is null or label_scope in ('unit', 'lot'));
  end if;
end $$;

-- p_scopes = { "<release_id>": "unit" | "lot", ... } · สิทธิ์เดียวกับการปล่อยงาน (office ขึ้นไป)
create or replace function public.release_set_label_scope(p_token uuid, p_scopes jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_n int := 0;
begin
  perform public._require(p_token, 'office');
  if p_scopes is null or jsonb_typeof(p_scopes) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  update public.releases r
     set label_scope = e.value
    from jsonb_each_text(p_scopes) e
   where r.id::text = e.key
     and e.value in ('unit', 'lot')
     and r.label_scope is distinct from e.value;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'updated', v_n);
end $$;

grant execute on function public.release_set_label_scope(uuid, jsonb) to anon, authenticated;
;

-- ═══ 05/47  migration-delete-project-fix.sql  (md5 d92f2c75) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- ★ 2026-11-12 แก้ "ลบโปรเจคไม่ได้"
--   อาการ: กด ลบโปรเจคนี้ → ลบไม่สำเร็จ: update or delete on table "part_master" violates foreign key
--          constraint "bom_components_child_pm_id_fkey" on table "bom_components"
--   สาเหตุ: authz_delete_project ลบ Part ของโปรเจคโดยไม่ลบของที่อ้างถึง Part / QR พวกนั้นก่อน
--     • bom_components.child_pm_id  (ลูกใน BOM ของซับ/แผง)        ON DELETE RESTRICT
--     • assembly_links.child_unit_id (QR ลูกที่ประกอบเข้าแผงแล้ว)   ON DELETE RESTRICT
--     • machine_records.(part_master_id | part_unit_id | release_id) (งานหน้าเครื่อง) NO ACTION
--   แก้: ลบตามลำดับลูก → แม่ ให้ครบ (ผู้ใช้ยืนยันด้วยการพิมพ์รหัสโปรเจคแล้ว และกล่องยืนยันบอกจำนวนงานหน้าเครื่องแล้ว)
--     • Part ของโปรเจคนี้ไปเป็นลูกใน BOM ของ "โปรเจคอื่น" → ไม่ลบ หยุดพร้อมบอกเบอร์ (กัน BOM ของโปรเจคอื่นเสีย)
--   รันซ้ำได้ (CREATE OR REPLACE)
--   ⚠ ทดลอง: รันที่ Studio ของ local (http://127.0.0.1:54323) ก่อน · ขึ้นจริงค่อยรันที่ Supabase จริง
-- ═══════════════════════════════════════════════════════════════════════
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
end $$;
;

-- ═══ 06/47  migration-critical-fixes-2026-11-12.sql  (md5 f9659d3a) ═══
-- ══ 2026-11-12 แก้ปัญหาร้ายแรงจากการทดสอบจำลอง (R1 R3 R4) ══
-- รันใน Supabase (SQL editor) ได้ซ้ำหลายครั้ง · ไม่ลบข้อมูล
--
-- R3  แก้หัวเอกสารล็อต (วันที่ / เลข RO) บันทึกไม่ได้ — "invalid input syntax for type uuid"
--     _mls_require_office() คืน void แต่ถูกเอาไปใส่ตัวแปร uuid → ใช้ perform แทน
-- R4  น้ำหนักวัสดุหน้า "โปรเจค" / "สรุป Part" เกินจริง — เบอร์ที่ยังไม่มีชิ้นงาน (QR) ถูกนับ unit_weight 1 ครั้ง (LEFT JOIN แถวว่าง)
--     → นับเฉพาะชิ้นงานที่มีจริง
-- R1  สองคนแก้ใบหลักเดียวกัน คนบันทึกทีหลังทับงานอีกคนเงียบ ๆ (และได้เลข M ซ้ำ)
--     → release_plan_save รับ p_base_at (updated_at ที่ client เห็นตอนโหลด) · ไม่ตรงกับในฐานข้อมูล = ไม่บันทึก คืน reason 'conflict'
--     · ไม่ส่ง p_base_at = ทำงานแบบเดิม (ร่าง / คลังซับ-พาร์ท / client เก่า) · คืน updated_at ใหม่ทุกครั้ง

-- ── R3 ──
create or replace function public.authz_update_release_header(p_token text, p_release_ids uuid[], p_release_order text, p_release_date timestamp with time zone, p_mdf_no text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_rel int := 0; v_pm int := 0;
begin
  perform public._mls_require_office(p_token::text);   -- ไม่ใช่ office / admin → raise

  if p_release_ids is null or array_length(p_release_ids, 1) is null then
    return jsonb_build_object('ok', false, 'reason', 'no_ids');
  end if;

  update public.releases
     set release_order = p_release_order,
         release_date  = coalesce(p_release_date, release_date)
   where id = any(p_release_ids);
  get diagnostics v_rel = row_count;

  if p_mdf_no is not null and exists (
        select 1 from information_schema.columns
         where table_schema = 'public' and table_name = 'part_master' and column_name = 'mdf_no'
     ) then
    update public.part_master
       set mdf_no = p_mdf_no
     where id in (select part_master_id from public.releases where id = any(p_release_ids));
    get diagnostics v_pm = row_count;
  end if;

  return jsonb_build_object('ok', true, 'releases', v_rel, 'parts', v_pm);
end $function$;

-- ── R4 ──
create or replace function public.project_summary()
 returns table(id uuid, code text, name text, total bigint, finished bigint, weight numeric)
 language sql
 stable security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $function$
  select p.id, p.code, p.name,
         count(pu.id) as total,
         count(pu.id) filter (where pu.status = 'finished') as finished,
         coalesce(sum(coalesce(pu.weight, pm.unit_weight, 0)) filter (where pu.id is not null), 0) as weight
  from public.projects p
  left join public.part_master pm on pm.project_id = p.id
  left join public.part_units  pu on pu.part_master_id = pm.id
  group by p.id, p.code, p.name
  order by p.code;
$function$;

create or replace function public.part_summary()
 returns table(id uuid, part_no text, part_name text, total bigint, finished bigint, weight numeric)
 language sql
 stable security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $function$
  select pm.id, pm.part_no, pm.part_name,
         count(pu.id) as total,
         count(pu.id) filter (where pu.status = 'finished') as finished,
         coalesce(sum(coalesce(pu.weight, pm.unit_weight, 0)) filter (where pu.id is not null), 0) as weight
  from public.part_master pm
  left join public.part_units pu on pu.part_master_id = pm.id
  group by pm.id, pm.part_no, pm.part_name
  order by count(pu.id) desc;
$function$;

-- ── R1 ──
drop function if exists public.release_plan_save(uuid, uuid, text, jsonb, uuid);
create or replace function public.release_plan_save(p_token uuid, p_project_id uuid, p_release_order text, p_plan jsonb, p_id uuid default null, p_base_at timestamptz default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_emp uuid;
  v_id  uuid;
  v_at  timestamptz;
  v_cur timestamptz;
  v_by  text;
  v_ro  text := btrim(coalesce(p_release_order, ''));
begin
  perform public._require(p_token, 'office');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_project_id is null or v_ro = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  if p_id is null then
    if exists (select 1 from public.release_plans
               where project_id = p_project_id and upper(btrim(release_order)) = upper(v_ro)
                 and status <> 'cancelled') then
      return jsonb_build_object('ok', false, 'reason', 'duplicate');
    end if;
    insert into public.release_plans (project_id, release_order, plan, created_by, updated_by)
    values (p_project_id, v_ro, coalesce(p_plan, '{}'::jsonb), v_emp, v_emp)
    returning id, updated_at into v_id, v_at;
  else
    -- ล็อกแถวไว้ก่อนเทียบ (สองคนกดพร้อมกัน = คนที่สองรอแล้วเจอ conflict)
    select rp.updated_at, e.name into v_cur, v_by
      from public.release_plans rp left join public.employees e on e.id = rp.updated_by
     where rp.id = p_id and rp.project_id = p_project_id
       for update of rp;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
    if p_base_at is not null and v_cur is distinct from p_base_at then
      return jsonb_build_object('ok', false, 'reason', 'conflict', 'updated_at', v_cur, 'updated_by_name', v_by);
    end if;
    update public.release_plans
       set plan = coalesce(p_plan, plan), updated_by = v_emp, updated_at = clock_timestamp()
     where id = p_id
    returning id, updated_at into v_id, v_at;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'updated_at', v_at);
end $function$;
grant execute on function public.release_plan_save(uuid, uuid, text, jsonb, uuid, timestamptz) to anon, authenticated;
;

-- ═══ 07/47  migration-office-rights-2026-11-12.sql  (md5 8096de12) ═══
-- ══ 2026-11-12 สิทธิ์ office (ผู้ใช้: "ให้สิทธิ์ทุกอย่างในการแก้ เพิ่ม ลด แต่ห้ามลบทั้ง release กับโปรเจค") ══
-- รันใน Supabase (SQL editor) ได้ซ้ำหลายครั้ง · ไม่ลบข้อมูล
--
--  1) projects: office แก้ได้ (รหัส / ชื่อ / ปิด-เปิดโปรเจค) — เดิม admin · ลบโปรเจคยังเป็น admin (authz_delete_project)
--  2) authz_audit_record: office บันทึกประวัติการกระทำของตัวเองได้ (เดิม admin → office แก้ Material แล้ว audit หาย / 400 ใน console)
--  3) authz_delete_release (ยกเลิกการปล่อย / ลบเบอร์ในล็อต): office ทำได้ทีละบางเบอร์ ·
--     ลบแถวสุดท้ายของล็อต (= ลบทั้ง Release) → เฉพาะ admin
--  4) release_plan_set_status: ลบใบหลัก (status = cancelled) → เฉพาะ admin · ร่าง "ปล่อยงานใหม่" (DRAFT:) / คลัง (LIB) office ยังลบได้

-- ── 1 ──
create or replace function public._perm(p_tbl text, p_act text)
 returns text
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
    declare r text := public._perm_base(p_tbl, p_act);
    begin
      -- ★ office-release-rights (2026-10-08): ตารางของ Release ที่ยังเป็น admin → ให้ office (ไม่แตะการลบ)
      -- ★ 2026-11-12: + projects:update (แก้รหัส / ชื่อ / สถานะโปรเจค)
      if r = 'admin' and (p_tbl || ':' || p_act) = any ('{part_master:update,projects:update}'::text[]) then return 'office'; end if;
      return r;
    end $function$;

-- ── 2 ──
create or replace function public.authz_audit_record(p_token text, p_action text, p_entity text default null, p_entity_id text default null, p_detail jsonb default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_emp public.employees;
begin
  perform public._mls_require_office(p_token);   -- office / supervisor / admin
  v_emp := public._mls_session_employee(p_token);
  insert into public.audit_log (actor_id, actor_code, actor_name, action, entity, entity_id, detail)
  values (v_emp.id, v_emp.code, v_emp.name, p_action, p_entity, p_entity_id, p_detail);
  return jsonb_build_object('ok', true);
end $function$;

-- ── 3 ──
create or replace function public.authz_delete_release(p_token uuid, p_release_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $function$
declare v_ids uuid[]; v_role text;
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
  select array_agg(id) into v_ids from public.part_units where release_id = p_release_id;
  if v_ids is not null then
    delete from public.scan_logs where part_unit_id = any(v_ids);
    delete from public.part_units where id = any(v_ids);
  end if;
  delete from public.releases where id = p_release_id;
end $function$;

-- ── 4 ──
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
  update public.release_plans set status = p_status, updated_by = v_emp, updated_at = now() where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $function$;
;

-- ═══ 08/47  migration-floor-fixes-2026-11-17.sql  (md5 0942f83e) ═══
-- ══ 2026-11-17 แก้ปัญหาร้ายแรงจากการทดสอบหน้าเครื่อง (SIM4) ══
-- รันใน Supabase (SQL editor) ได้ซ้ำหลายครั้ง · ไม่ลบข้อมูล
--
-- F1  เปลี่ยนรหัสผ่านตัวเองไม่ได้ — "function crypt(text, text) does not exist"
--     change_my_password ตั้ง search_path = public อย่างเดียว แต่ crypt / gen_salt / digest อยู่ใน schema extensions
-- F2  หน้าแผง / ประกอบ / แพ็ก บันทึก assembly_links โดยไม่ใส่ child_pm_id (เบอร์ของลูก)
--     → get_assembly_state (หน้า "ตรวจงานประกอบ") จับคู่ด้วย child_pm_id ไม่เจอ → ขึ้น "ยังไม่สแกน" ทั้งที่ใส่ลูกแล้ว
--     แก้ที่ตาราง (trigger) — ทุกทางที่ insert ลูกเข้าแม่ได้ child_pm_id จากชิ้นลูกเอง + เติมแถวเก่าที่ว่าง

-- ── F1 ──
alter function public.change_my_password(text, text, text) set search_path = public, extensions;

-- ── F2 ──
create or replace function public._assembly_links_fill_pm()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.child_pm_id is null and new.child_unit_id is not null then
    select pu.part_master_id into new.child_pm_id from public.part_units pu where pu.id = new.child_unit_id;
  end if;
  return new;
end $function$;

drop trigger if exists trg_assembly_links_fill_pm on public.assembly_links;
create trigger trg_assembly_links_fill_pm
  before insert or update of child_unit_id on public.assembly_links
  for each row execute function public._assembly_links_fill_pm();

-- แถวเก่าที่บันทึกไปแล้วโดยไม่มี child_pm_id
update public.assembly_links l
   set child_pm_id = pu.part_master_id
  from public.part_units pu
 where pu.id = l.child_unit_id and l.child_pm_id is null;

-- ── F9 ──  บัญชีค้าง session (ปิดเบราว์เซอร์ / แท็บเล็ตรีสตาร์ท โดยไม่กดออก) → "กำลังใช้งานอยู่ที่เครื่องอื่น" ต้องรอ 3 นาที
--   ปุ่ม "ใช้เครื่องนี้แทน" ที่หน้าล็อกอิน: ล็อกอินด้วยรหัสผ่านตามปกติ แล้วเรียกฟังก์ชันนี้ด้วย token ใหม่ → ตัด session อื่นของบัญชีเดียวกัน
--   (ต้องรู้รหัสผ่านอยู่แล้ว · เครื่องเดิมถูกตัด (superseded) ส่งงานค้างได้แล้วเด้งออกเอง) · ค่าเริ่มยังเป็น "เครื่องที่เข้าก่อนได้ใช้"
create or replace function public.session_takeover(p_token uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_emp uuid; n int;
begin
  select s.employee_id into v_emp from public.sessions s where s.token = p_token and s.expires_at > now();
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  -- ไม่ลบ: ตั้ง superseded_at แบบเดียวกับ _mls_single_session / authz_force_logout → เครื่องเดิมยังส่งงานที่ค้างคิว (ออฟไลน์) ได้ แล้วขึ้น "ถูกใช้ที่เครื่องอื่น"
  update public.sessions set superseded_at = now()
   where employee_id = v_emp and token <> p_token and superseded_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'removed', n);
end $function$;
grant execute on function public.session_takeover(uuid) to anon, authenticated;

-- ── ลำดับขั้นตอนของพาร์ท = ตามลำดับที่สแกนจริง (ผู้ใช้ 2026-11-17: "ขั้นตอนของแต่ละพาร์ท คนงานจะรู้เอง ให้เรียงตามลำดับการสแกน") ──
--   release_op_progress: เพิ่ม first_at (เวลาที่ขั้นตอนนี้ถูกสแกนครั้งแรกของ release นั้น) + เรียงตาม first_at (เดิมเรียงตาม seq ที่ตั้งไว้)
--   ตัวเลข done / finished คิดเหมือนเดิมทุกอย่าง
create or replace function public.release_op_progress(p_release_ids uuid[])
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $function$
  with umo as (
    select mr.release_id, mr.part_unit_id, mr.machine_id, mr.operation_id,
           sum(coalesce(mr.quantity, 0))::int as q,
           bool_or(mr.status = 'finished')    as f
    from public.machine_records mr
    where coalesce(mr.release_id, mr.part_master_id) = any(p_release_ids)
      and mr.release_id = any(p_release_ids)
      and mr.part_unit_id is not null
      and mr.quantity > 0
    group by mr.release_id, mr.part_unit_id, mr.machine_id, mr.operation_id
  ),
  umw as (
    select umo.*, bool_or(f) over (partition by release_id, part_unit_id, machine_id) as mfin
    from umo
  ),
  uo as (                                          -- ★ v4 ต่อ (release, ป้าย, ขั้นตอน): รวมข้ามเครื่อง
    select release_id, part_unit_id, operation_id,
           sum(q)::int as q,
           sum(case when mfin then q else 0 end)::int as fq
    from umw
    group by release_id, part_unit_id, operation_id
  ),
  pu as (
    select release_id, part_unit_id, max(q)::int as qty, max(fq)::int as finq
    from uo
    group by release_id, part_unit_id
  ),
  pu_ops as (
    select mr.release_id, mr.part_unit_id, mr.operation_id, min(mr.recorded_at) as first_at
    from public.machine_records mr
    where coalesce(mr.release_id, mr.part_master_id) = any(p_release_ids)
      and mr.release_id = any(p_release_ids)
      and mr.part_unit_id is not null
      and mr.operation_id is not null
    group by mr.release_id, mr.part_unit_id, mr.operation_id
  ),
  base as (
    select po.release_id, po.operation_id,
           sum(pu.qty)::int  as done,
           sum(pu.finq)::int as finished,
           min(po.first_at)  as first_at
    from pu_ops po
    join pu on pu.release_id = po.release_id and pu.part_unit_id = po.part_unit_id
    group by po.release_id, po.operation_id
  )
  select coalesce(jsonb_object_agg(rid, ops), '{}'::jsonb) from (
    select b.release_id as rid,
      jsonb_agg(jsonb_build_object(
        'op',       coalesce(op.name, 'ไม่ระบุ'),
        'seq',      coalesce(op.seq, 999),
        'done',     b.done,
        'finished', b.finished,
        'first_at', b.first_at
      ) order by b.first_at nulls last, coalesce(op.seq, 999), op.name) as ops
    from base b
    left join public.operations op on op.id = b.operation_id
    group by b.release_id
  ) x;
$function$;
;

-- ═══ 09/47  migration-sim-fixes-2026-11-18.sql  (md5 ef305762) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-sim-fixes-2026-11-18.sql — จากรอบทดสอบจำลองฝั่ง office 18/11/2026
-- รันซ้ำได้ (create or replace / drop if exists) · ไม่แก้ข้อมูลเดิม
--
-- 1) create_release_batch_checked — ปล่อยล็อตแบบตรวจยอดในฐานข้อมูล (กันสองหน้าต่างปล่อยเบอร์เดียวกันพร้อมกันจนเกินยอดต้องใช้)
--    หน้าจอตรวจให้อยู่แล้วก่อนสร้างล็อต แต่ยังมีช่องว่างระหว่าง "ตรวจ" กับ "สร้าง" → ฟังก์ชันนี้ล็อกต่อใบ (advisory lock)
--    แล้วตรวจ + สร้างใน transaction เดียว · โค้ดหน้าจอเรียกตัวนี้ ถ้ายังไม่ได้รัน migration จะถอยไปใช้ create_release_batch เดิม
-- 2) rel_units_follow — แก้น้ำหนัก/ชิ้น หรือความยาว ของแถวปล่อย (releases) แล้ว QR ทุกดวงของแถวนั้น (part_units) ตามด้วย
--    (เดิม: กด "อัปเดตความยาว · วัสดุ · น้ำหนัก" แก้แค่ releases — น้ำหนักบน QR ยังเป็นค่าเดิม / 0)
-- ══════════════════════════════════════════════════════════════════════════

-- ── 1) ปล่อยล็อตแบบตรวจยอด ───────────────────────────────────────────────
--   p_plan_ro = เลขใบหลัก (เช่น P-002) · ล็อตของใบ = P-002 และ P-002.x
--   p_limits  = [{ "code": "MAL132-5001 A", "max": 8 }, …] ยอดต้องใช้ทั้งใบของเบอร์ที่กำลังจะปล่อย (ไม่ใส่เบอร์ไหน = ไม่ตรวจเบอร์นั้น)
create or replace function public.create_release_batch_checked(
  p_token uuid, p_project_id uuid, p_release_order text, p_release_date timestamptz,
  p_released_by uuid, p_make_qr boolean, p_rows jsonb, p_plan_ro text, p_limits jsonb
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
set statement_timeout to '20s'
as $function$
declare
  l jsonb; v_code text; v_max numeric; v_had numeric; v_new numeric;
  v_base text := upper(btrim(coalesce(p_plan_ro, '')));
  v_over text := '';
begin
  perform public._require(p_token, 'operator');
  if v_base <> '' and p_limits is not null and jsonb_typeof(p_limits) = 'array' then
    -- ล็อกต่อ (โปรเจค, ใบหลัก) จนจบ transaction → คนที่สองรอ แล้วเห็นยอดที่คนแรกเพิ่งปล่อย
    perform pg_advisory_xact_lock(hashtextextended('rellot:' || p_project_id::text || ':' || v_base, 0));
    for l in select * from jsonb_array_elements(p_limits) loop
      v_code := lower(btrim(coalesce(l->>'code', ''))); v_max := nullif(l->>'max', '')::numeric;
      if v_code = '' or v_max is null then continue; end if;
      select coalesce(sum(r.qty), 0) into v_had
        from public.releases r join public.part_master m on m.id = r.part_master_id
       where m.project_id = p_project_id and lower(btrim(m.part_no)) = v_code
         and r.mod_cancelled_at is null
         and (upper(btrim(r.release_order)) = v_base or left(upper(btrim(r.release_order)), length(v_base) + 1) = v_base || '.');
      select coalesce(sum(coalesce((x->>'qty')::int, 0)), 0) into v_new
        from jsonb_array_elements(p_rows) x where lower(btrim(coalesce(x->>'code', ''))) = v_code;
      if v_new > 0 and v_had + v_new > v_max then
        v_over := v_over || (l->>'code') || ' (ต้องใช้ ' || trim(to_char(v_max, 'FM999999990.##')) || ' · ปล่อยแล้ว ' || trim(to_char(v_had, 'FM999999990.##')) || ' · จะปล่อยอีก ' || trim(to_char(v_new, 'FM999999990.##')) || '); ';
      end if;
    end loop;
    if v_over <> '' then raise exception 'over_release: %', v_over using errcode = 'P0001'; end if;
  end if;
  return public.create_release_batch(p_token, p_project_id, p_release_order, p_release_date, p_released_by, p_make_qr, p_rows);
end $function$;

revoke all on function public.create_release_batch_checked(uuid, uuid, text, timestamptz, uuid, boolean, jsonb, text, jsonb) from public;
grant execute on function public.create_release_batch_checked(uuid, uuid, text, timestamptz, uuid, boolean, jsonb, text, jsonb) to anon, authenticated, service_role;

-- ── 2) น้ำหนัก / ความยาวของ QR ตามแถวปล่อย ───────────────────────────────
create or replace function public._rel_units_follow() returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.unit_weight is distinct from old.unit_weight then
    update public.part_units set weight = new.unit_weight where release_id = new.id and weight is distinct from new.unit_weight;
  end if;
  if new.length_mm is distinct from old.length_mm then
    update public.part_units set length_mm = new.length_mm where release_id = new.id and length_mm is distinct from new.length_mm;
  end if;
  return new;
end $function$;

drop trigger if exists rel_units_follow on public.releases;
create trigger rel_units_follow after update of unit_weight, length_mm on public.releases
  for each row execute function public._rel_units_follow();

notify pgrst, 'reload schema';
;

-- ═══ 10/47  migration-ro-key-2026-11-18.sql  (md5 3c306f21) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-ro-key-2026-11-18.sql — จากชุดทดสอบ pytest (TC-DB-033) 18/11/2026
-- รันซ้ำได้ (create or replace) · ไม่แก้ข้อมูลเดิม
--
-- release_plan_save เดิมเทียบเลขใบซ้ำแบบ "ตัวสะกดตรงกัน" → มีใบ P-009 แล้วยังสร้าง P-9 ได้อีกใบ
-- หน้าจอเทียบแบบ "เลขเดียวกัน" อยู่แล้ว (releaseOrderKey ใน supabase.js · roKey ใน releaseCore.js)
-- → ให้ฐานข้อมูลใช้กติกาเดียวกัน: P-9 = P-09 = P-009 · ส่วนท้าย "(…)" ต้องตรงกัน · ไม่ใช่เลขใบ (DRAFT:… / LIB) = ตัดช่องว่างแล้วเทียบตรงตัว
-- ══════════════════════════════════════════════════════════════════════════

-- กุญแจเทียบเลขใบ (ต้องให้ผลเหมือน releaseOrderKey / roKey ฝั่งหน้าจอ)
create or replace function public._ro_key(p_raw text) returns text
language plpgsql
immutable
set search_path to 'public'
as $function$
declare
  s text := upper(btrim(coalesce(p_raw, '')));
  m text[];
begin
  m := regexp_match(s, '^P\s*-?\s*0*(\d+)(?:\.0*(\d+))?\s*(\(.*\))?$');
  if m is null then return regexp_replace(s, '\s+', '', 'g'); end if;
  return 'P-' || (m[1]::numeric)::text
      || coalesce('.' || (m[2]::numeric)::text, '')
      || coalesce(regexp_replace(m[3], '\s+', '', 'g'), '');
end $function$;

create or replace function public.release_plan_save(
  p_token uuid, p_project_id uuid, p_release_order text, p_plan jsonb,
  p_id uuid default null, p_base_at timestamptz default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_emp uuid;
  v_id  uuid;
  v_at  timestamptz;
  v_cur timestamptz;
  v_by  text;
  v_ro  text := btrim(coalesce(p_release_order, ''));
begin
  perform public._require(p_token, 'office');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_project_id is null or v_ro = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  if p_id is null then
    -- ล็อกต่อ (โปรเจค, เลขใบ) จนจบ transaction → สองคนสร้างใบเลขเดียวกันพร้อมกัน คนที่สองรอแล้วเจอ duplicate
    perform pg_advisory_xact_lock(hashtextextended('relplan:' || p_project_id::text || ':' || public._ro_key(v_ro), 0));
    if exists (select 1 from public.release_plans
               where project_id = p_project_id and public._ro_key(release_order) = public._ro_key(v_ro)
                 and status <> 'cancelled') then
      return jsonb_build_object('ok', false, 'reason', 'duplicate');
    end if;
    insert into public.release_plans (project_id, release_order, plan, created_by, updated_by)
    values (p_project_id, v_ro, coalesce(p_plan, '{}'::jsonb), v_emp, v_emp)
    returning id, updated_at into v_id, v_at;
  else
    -- ล็อกแถวไว้ก่อนเทียบ (สองคนกดพร้อมกัน = คนที่สองรอแล้วเจอ conflict)
    select rp.updated_at, e.name into v_cur, v_by
      from public.release_plans rp left join public.employees e on e.id = rp.updated_by
     where rp.id = p_id and rp.project_id = p_project_id
       for update of rp;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
    if p_base_at is not null and v_cur is distinct from p_base_at then
      return jsonb_build_object('ok', false, 'reason', 'conflict', 'updated_at', v_cur, 'updated_by_name', v_by);
    end if;
    update public.release_plans
       set plan = coalesce(p_plan, plan), updated_by = v_emp, updated_at = clock_timestamp()
     where id = p_id
    returning id, updated_at into v_id, v_at;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'updated_at', v_at);
end $function$;

notify pgrst, 'reload schema';
;

-- ═══ 11/47  migration-operator-rights-2026-11-18.sql  (md5 0a66892f) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-operator-rights-2026-11-18.sql — จากรอบทดสอบจำลองฝั่งหน้าเครื่อง (SIM4) 18/11/2026
-- รันซ้ำได้ (create or replace) · ไม่แก้ข้อมูลเดิม
--
-- เดิม: บัญชีพนักงานหน้าเครื่อง (operator) เรียกฐานข้อมูลตรง ๆ แล้วสร้างโปรเจค / เบอร์ / Release / QR ได้
--       (หน้าจอซ่อนเมนูไว้ แต่ฐานข้อมูลตั้งสิทธิ์ขั้นต่ำของการ "เพิ่ม" 4 ตารางนี้ และฟังก์ชันปล่อยงาน ไว้ที่ operator)
-- ตอนนี้: การเพิ่ม projects / part_master / releases / part_units และการปล่อยงาน (create_release_batch · _checked)
--       ต้องเป็นระดับ supervisor ขึ้นไป (office = ระดับเดียวกับ supervisor · admin) — หน้าเครื่องไม่ได้ใช้ทางเหล่านี้
--       (หน้าเครื่องบันทึกงานผ่านฟังก์ชันของสถานีเอง ซึ่งไม่เปลี่ยน)
-- ══════════════════════════════════════════════════════════════════════════

create or replace function public._perm(p_tbl text, p_act text)
 returns text
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
    declare r text := public._perm_base(p_tbl, p_act);
    begin
      -- ★ office-release-rights (2026-10-08): ตารางของ Release ที่ยังเป็น admin → ให้ office (ไม่แตะการลบ)
      -- ★ 2026-11-12: + projects:update (แก้รหัส / ชื่อ / สถานะโปรเจค)
      if r = 'admin' and (p_tbl || ':' || p_act) = any ('{part_master:update,projects:update}'::text[]) then return 'office'; end if;
      -- ★ 2026-11-18: สร้างโปรเจค / เบอร์ / แถวปล่อย / QR = งานของออฟฟิศ ไม่ใช่หน้าเครื่อง
      if r = 'operator' and p_act = 'insert' and p_tbl = any ('{projects,part_master,releases,part_units}'::text[]) then return 'supervisor'; end if;
      return r;
    end $function$;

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
  r jsonb; v_code text; v_qty int; v_uw numeric; v_len numeric;
  v_part_id uuid; v_release_id uuid; v_suffix text; v_part_no text;
  releases_created int := 0; parts_created int := 0; units_created int := 0;
begin
  perform public._require(p_token, 'supervisor');   -- ★ 2026-11-18 เดิม 'operator'
  for r in select * from jsonb_array_elements(p_rows) loop
    v_code := trim(r->>'code'); v_qty := coalesce((r->>'qty')::int, 0);
    if v_code = '' or v_qty <= 0 then continue; end if;
    v_uw := nullif(r->>'unit_weight','')::numeric; v_len := nullif(r->>'length_mm','')::numeric;

    select id into v_part_id from public.part_master
      where project_id = p_project_id and lower(trim(part_no)) = lower(v_code) limit 1;
    if v_part_id is null then
      insert into public.part_master (project_id, part_no, part_name, material, unit_weight, default_length_mm, routing)
      values (p_project_id, v_code, v_code, nullif(r->>'material',''), coalesce(v_uw,0), v_len, coalesce(r->'routing','[]'::jsonb))
      returning id into v_part_id;
      parts_created := parts_created + 1;
    end if;

    insert into public.releases (part_master_id, qty, unit_weight, length_mm, released_by, note, release_order, release_date)
    values (v_part_id, v_qty, v_uw, v_len, p_released_by, nullif(r->>'remark',''), nullif(p_release_order,''), coalesce(p_release_date, now()))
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

create or replace function public.create_release_batch_checked(
  p_token uuid, p_project_id uuid, p_release_order text, p_release_date timestamptz,
  p_released_by uuid, p_make_qr boolean, p_rows jsonb, p_plan_ro text, p_limits jsonb
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
set statement_timeout to '20s'
as $function$
declare
  l jsonb; v_code text; v_max numeric; v_had numeric; v_new numeric;
  v_base text := upper(btrim(coalesce(p_plan_ro, '')));
  v_over text := '';
begin
  perform public._require(p_token, 'supervisor');   -- ★ 2026-11-18 เดิม 'operator'
  if v_base <> '' and p_limits is not null and jsonb_typeof(p_limits) = 'array' then
    -- ล็อกต่อ (โปรเจค, ใบหลัก) จนจบ transaction → คนที่สองรอ แล้วเห็นยอดที่คนแรกเพิ่งปล่อย
    perform pg_advisory_xact_lock(hashtextextended('rellot:' || p_project_id::text || ':' || v_base, 0));
    for l in select * from jsonb_array_elements(p_limits) loop
      v_code := lower(btrim(coalesce(l->>'code', ''))); v_max := nullif(l->>'max', '')::numeric;
      if v_code = '' or v_max is null then continue; end if;
      select coalesce(sum(r.qty), 0) into v_had
        from public.releases r join public.part_master m on m.id = r.part_master_id
       where m.project_id = p_project_id and lower(btrim(m.part_no)) = v_code
         and r.mod_cancelled_at is null
         and (upper(btrim(r.release_order)) = v_base or left(upper(btrim(r.release_order)), length(v_base) + 1) = v_base || '.');
      select coalesce(sum(coalesce((x->>'qty')::int, 0)), 0) into v_new
        from jsonb_array_elements(p_rows) x where lower(btrim(coalesce(x->>'code', ''))) = v_code;
      if v_new > 0 and v_had + v_new > v_max then
        v_over := v_over || (l->>'code') || ' (ต้องใช้ ' || trim(to_char(v_max, 'FM999999990.##')) || ' · ปล่อยแล้ว ' || trim(to_char(v_had, 'FM999999990.##')) || ' · จะปล่อยอีก ' || trim(to_char(v_new, 'FM999999990.##')) || '); ';
      end if;
    end loop;
    if v_over <> '' then raise exception 'over_release: %', v_over using errcode = 'P0001'; end if;
  end if;
  return public.create_release_batch(p_token, p_project_id, p_release_order, p_release_date, p_released_by, p_make_qr, p_rows);
end $function$;

notify pgrst, 'reload schema';
;

-- ═══ 12/47  migration-wrong-station-2026-11-18.sql  (md5 13788fd9) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-wrong-station-2026-11-18.sql — จากรอบทดสอบจำลองฝั่งหน้าเครื่อง (SIM4) 18/11/2026 · ผู้ใช้: "ข้อ 3: กัน"
-- รันซ้ำได้ (create or replace) · ไม่แก้ข้อมูลเดิม
--
-- record_machine_work: เพิ่มการกัน "แผง / แพ็ก บนเครื่องงานตัด-เจาะ" → คืน { ok:false, reason:'wrong_station' }
--   ส่วนอื่นของฟังก์ชันเหมือนเดิมทุกบรรทัด (คัดจากฐานข้อมูลหลังรัน migration ก่อนหน้าครบ)
-- ══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid DEFAULT NULL::uuid, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_operation_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp   public.employees;
  v_unit  public.part_units;
  v_pm    public.part_master;
  v_rel   public.releases;
  v_cq    public.release_cancelled_qr;
  v_wpp   numeric;
  v_id    uuid;
  v_op    uuid;
  v_has_caps boolean;
  v_when  timestamptz := coalesce(p_recorded_at, now());
  v_daily jsonb;
  v_row   jsonb;
  v_process_cum numeric;
  v_lock_key   text;
  v_today date;
begin
  -- กันเวลาเครื่องผิด: อนาคตเกิน 5 นาที หรืออดีตเกิน 30 วัน = เชื่อไม่ได้ → ใช้ now()
  if v_when > now() + interval '5 minutes' or v_when < now() - interval '30 days' then
    v_when := now();
  end if;
  v_today := (v_when at time zone 'Asia/Bangkok')::date;
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- ยอมรับจำนวน 0 (ขั้นตอนที่ติ๊กร่วม co-tick) · ยังกัน null และจำนวนติดลบ
  if p_quantity is null or p_quantity < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_quantity'); end if;
  if p_status not in ('finished','inprocess') then return jsonb_build_object('ok', false, 'reason', 'bad_status'); end if;

  -- เลือกขั้นตอนที่จะบันทึก
  if p_operation_id is not null then
    select exists(select 1 from public.machine_operations where machine_id = v_emp.machine_id) into v_has_caps;
    if v_has_caps then
      perform 1 from public.machine_operations
        where machine_id = v_emp.machine_id and operation_id = p_operation_id;
      if not found then return jsonb_build_object('ok', false, 'reason', 'machine_cannot'); end if;
    end if;
    v_op := p_operation_id;
  else
    v_op := v_emp.operation_id;
  end if;

  -- กันข้อมูลซ้ำ (idempotency) — งานที่บันทึกไปแล้ว ยังซิงค์ซ้ำได้
  if p_client_id is not null then
    perform 1 from public.machine_records where client_id = p_client_id limit 1;
    if found then return jsonb_build_object('ok', true, 'deduped', true); end if;
  end if;

  select * into v_unit from public.part_units where qr_code = btrim(p_qr) limit 1;
  if v_unit.id is null then
    -- ★ M1: QR ที่ถูกยกเลิกใน Modify → บอกให้ชัด (คิวออฟไลน์เข้า "งานค้างซิงค์" พร้อมเหตุผลนี้)
    select * into v_cq from public.release_cancelled_qr where qr_code = btrim(p_qr);
    if v_cq.qr_code is not null then
      return jsonb_build_object('ok', false, 'reason', 'qr_cancelled', 'version', v_cq.version, 'part_no', v_cq.part_no,
                                'message', format('QR นี้ถูกยกเลิกใน %s (%s) — ไม่ต้องทำชิ้นนี้ · แจ้งออฟฟิศถ้าทำไปแล้ว', v_cq.version, v_cq.why));
    end if;
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select * into v_pm from public.part_master where id = v_unit.part_master_id;

  -- กันบันทึกเข้าโปรเจกต์ที่ "ปิดแล้ว"
  if exists (select 1 from public.projects pj where pj.id = v_pm.project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;

  -- ★ 2026-11-18 sim-test SIM4: แผง / แพ็ก บันทึกที่เครื่องงานตัด-เจาะ (ขั้นตอนชนิด machining) ไม่ได้ — ต้องทำที่สเตชันแผง / แพ็ก
  --   (เดิมสแกน QR แผงบนเครื่องตัดแล้วบันทึกเป็นงาน "ตัด" ได้ ยอดปนกับสเตชันแผง) · พาร์ท / ซับ ไม่เปลี่ยน
  if coalesce(v_pm.kind, 'part') in ('panel', 'package')
     and exists (select 1 from public.operations o where o.id = v_op and coalesce(o.op_type, 'machining') = 'machining') then
    return jsonb_build_object('ok', false, 'reason', 'wrong_station', 'part_no', v_pm.part_no, 'kind', v_pm.kind,
                              'message', format('%s เป็น%s — บันทึกที่เครื่องนี้ไม่ได้ · ใช้สเตชัน%s', v_pm.part_no,
                                                case v_pm.kind when 'panel' then 'แผง' else 'แพ็ก' end, case v_pm.kind when 'panel' then 'แผง' else 'แพ็ก' end));
  end if;

  -- ★ M2: Part ถูกยกเลิกใน Modify → ไม่รับงานเพิ่ม
  select * into v_rel from public.releases where id = v_unit.release_id;
  if v_rel.mod_cancelled_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version, 'part_no', v_pm.part_no,
                              'message', format('%s ถูกยกเลิกใน %s — หยุดทำ · บันทึกไม่ได้', v_pm.part_no, coalesce(v_rel.mod_version, 'Modify')));
  end if;

  -- advisory lock ต่อ (release + ขั้นตอน) — สแกนงานเดียวกันเข้าคิวทีละเครื่อง
  v_lock_key := coalesce(v_unit.release_id, v_unit.part_master_id)::text || ':' || coalesce(v_op::text, '');
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));

  v_wpp := coalesce(v_unit.weight, v_pm.unit_weight, 0);

  insert into public.machine_records(
    machine_id, operation_id, part_master_id, release_id, part_unit_id,
    quantity, material_length_mm, weight, process_seconds, status, employee_id,
    client_id, recorded_at
  ) values (
    v_emp.machine_id, v_op, v_unit.part_master_id, v_unit.release_id, v_unit.id,
    p_quantity, p_material_length, round(p_quantity * v_wpp, 3), coalesce(p_process_seconds,0), p_status, v_emp.id,
    p_client_id, v_when
  )
  on conflict (client_id) where client_id is not null do nothing
  returning id into v_id;

  if v_id is null then return jsonb_build_object('ok', true, 'deduped', true); end if;

  select jsonb_build_object(
           'quantity',        coalesce(sum(quantity), 0),
           'weight',          coalesce(sum(weight), 0),
           'process_seconds', coalesce(sum(process_seconds), 0))
    into v_daily
  from public.machine_records
  where machine_id = v_emp.machine_id
    and (recorded_at at time zone 'Asia/Bangkok')::date = v_today;

  select coalesce(sum(quantity), 0) into v_process_cum
  from public.machine_records
  where coalesce(release_id, part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
    and operation_id = v_op
    and recorded_at <= v_when;

  with rows as (
    select mr.*,
           row_number() over (order by mr.recorded_at) as item,
           coalesce(mr.snap_part_no, pm.part_no) as part_no,          -- ★ M3: ค่าที่แช่แข็งไว้ตอนบันทึก
           coalesce(mr.snap_mdf_no, pm.mdf_no)   as mdf_no,
           pm.rev,
           coalesce(mr.snap_inv, pm.material, pm.inventory_code) as inventory_code,
           pm.unit_weight,
           coalesce(pu.length_mm, pm.default_length_mm) as part_length_mm,
           op.seq as op_seq, rel.release_order,
           coalesce(mr.snap_req, rel.qty) as req
    from public.machine_records mr
    left join public.part_master pm on pm.id = mr.part_master_id
    left join public.part_units  pu on pu.id = mr.part_unit_id
    left join public.operations  op on op.id = mr.operation_id
    left join public.releases    rel on rel.id = mr.release_id
    where mr.machine_id = v_emp.machine_id
      and (mr.recorded_at at time zone 'Asia/Bangkok')::date = v_today
  )
  select jsonb_build_object(
           'id', id, 'item', item, 'mdf_no', mdf_no, 'rel_no', release_order,
           'part_no', part_no, 'rev', rev, 'qty', quantity, 'req', req,
           'process_cum', v_process_cum,
           'balance', case when req is not null then v_process_cum - req else null end,
           'length_mm', part_length_mm, 'weight', unit_weight,
           'materials_length', material_length_mm, 'inventory_code', inventory_code,
           'process_seconds', process_seconds, 'status', status, 'status_seq', op_seq)
    into v_row
  from rows where id = v_id;

  return jsonb_build_object('ok', true, 'row', v_row, 'daily', v_daily);
end;
$function$;

notify pgrst, 'reload schema';
;

-- ═══ 13/47  migration-login-probe-2026-11-19.sql  (md5 36439c24) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-login-probe-2026-11-19.sql — จากรอบทดสอบจำลองฝั่งหน้าเครื่อง รอบ 2 (SIM4) 19/11/2026
-- รันซ้ำได้ (create or replace) · ไม่แก้ข้อมูลเดิม
--
-- เดิม: หน้าล็อกอินถาม session_probe(รหัสพนักงาน) "ก่อน" ตรวจรหัสผ่าน → ใครก็รู้ได้ว่ารหัสพนักงานนี้มีจริง
--       และออนไลน์ล่าสุดเมื่อไร โดยไม่ต้องรู้รหัสผ่าน · การลองรหัสผ่านช่วงที่บัญชีมีคนใช้อยู่ไม่ถูกนับเข้าตัวล็อก
-- ตอนนี้:
--   1) session_probe_auth(รหัส, รหัสผ่าน) — ตรวจรหัสผ่านก่อน (ไม่สร้าง session · ไม่เตะเครื่องเดิม) ถูกแล้วจึงบอกว่ามีเครื่องอื่นใช้อยู่ไหม
--      รหัสผิด = นับเข้าตัวล็อกเหมือน verify_login (8 ครั้ง / 15 นาที → รอ 5 นาที) และไม่บอกอะไรเกี่ยวกับบัญชี
--   2) session_probe(รหัส) ตัวเดิม — ตอบ "ไม่มีใครใช้" เสมอ (ไม่เผยสถานะบัญชีอีก)
--      แอปรุ่นเก่าที่ยังค้างในเครื่องจึงไม่บล็อกล็อกอินซ้อนจนกว่าจะอัปเดต (การตัด session เดิมตอนล็อกอินใหม่ยังทำงานตามปกติ)
-- ══════════════════════════════════════════════════════════════════════════

create or replace function public.session_probe_auth(p_code text, p_password text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
declare
  v_code text := lower(btrim(coalesce(p_code, '')));
  v_lock timestamptz;
  emp    public.employees;
  ok     boolean := false;
  v_seen timestamptz;
begin
  select la.locked_until into v_lock from public.login_attempts la where la.code = v_code;
  if v_lock is not null and v_lock > now() then
    raise exception 'too_many_attempts: ลองรหัสผิดหลายครั้ง — รอ % นาที', greatest(1, ceil(extract(epoch from (v_lock - now())) / 60))::int;
  end if;

  select * into emp from public.employees where employees.code = btrim(p_code) and employees.active = true limit 1;
  if found then
    if emp.password_hash like '$2%' then
      ok := (emp.password_hash = crypt(p_password, emp.password_hash));
    else
      ok := (emp.password_hash = encode(digest(p_password, 'sha256'), 'hex'));
    end if;
  end if;
  if not ok then
    perform public._login_note(v_code, false);          -- นับครั้งที่ผิด (รหัสพนักงานไม่มี / ปิดใช้ / รหัสผ่านผิด ตอบเหมือนกัน)
    return jsonb_build_object('ok', true, 'auth', false);
  end if;

  if coalesce(emp.multi_session, false) then
    return jsonb_build_object('ok', true, 'auth', true, 'held', false);
  end if;
  select s.last_seen into v_seen
    from public.sessions s
   where s.employee_id = emp.id
     and s.superseded_at is null
     and coalesce(s.last_seen, now()) > now() - interval '3 minutes'
     and coalesce(s.expires_at, now() + interval '1 hour') > now()
   order by s.last_seen desc nulls last
   limit 1;
  if found then
    return jsonb_build_object('ok', true, 'auth', true, 'held', true, 'last_seen', v_seen);
  end if;
  return jsonb_build_object('ok', true, 'auth', true, 'held', false);
end $function$;

revoke all on function public.session_probe_auth(text, text) from public;
grant execute on function public.session_probe_auth(text, text) to anon, authenticated, service_role;

-- ตัวเดิม (ไม่ต้องใช้รหัสผ่าน): ไม่เผยสถานะบัญชีอีก
create or replace function public.session_probe(p_code text)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object('ok', true, 'held', false);
$function$;

notify pgrst, 'reload schema';
;

-- ═══ 14/47  migration-container-plan-2026-11-23.sql  (md5 a0922915) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-container-plan-2026-11-23.sql — แผนลงตู้ (Container loading plan) 23/11/2026
--   รัน 1 ครั้งใน Supabase SQL Editor · รันซ้ำได้ · ไม่แตะตาราง / ข้อมูลเดิม
--
--   1 แถว = บั้ง 1 บั้ง (หรือของ 1 อย่างที่ลงตู้) อยู่ตู้ไหน shipment ไหน ตำแหน่งไหน
--   ผูกกับบั้งในระบบด้วย "เลขบั้ง" (part_master.part_no ของโปรเจคเดียวกัน · kind = package) — ลงแผนก่อนมีบั้งในระบบได้
--   อ่าน / เขียนผ่าน RPC เท่านั้น (ต้องมี token · สิทธิ์ office ขึ้นไป) — anon อ่านตารางตรงไม่ได้
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.container_plan (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects(id) on delete cascade,
  shipment     text not null default '',
  container_no text not null default '',
  bunk_no      text not null check (btrim(bunk_no) <> '' and length(bunk_no) <= 60),
  row_no       integer check (row_no between 1 and 99),
  col_no       integer check (col_no between 1 and 99),
  len_mm       numeric check (len_mm > 0 and len_mm <= 30000),
  w_mm         numeric check (w_mm > 0 and w_mm <= 30000),
  note         text,
  updated_by   uuid references public.employees(id) on delete set null,
  updated_at   timestamptz not null default now()
);
-- 1 โปรเจค: เลขบั้งเดียวอยู่ได้ตู้เดียว (ไม่สนตัวพิมพ์ / ช่องว่าง)
create unique index if not exists container_plan_project_bunk_uniq
  on public.container_plan (project_id, upper(regexp_replace(bunk_no, '\s+', '', 'g')));
create index if not exists container_plan_project_idx on public.container_plan (project_id, shipment, container_no);

alter table public.container_plan enable row level security;
revoke all on public.container_plan from anon;
revoke all on public.container_plan from authenticated;

-- รายการแผนลงตู้ของโปรเจค + สถานะบั้งในระบบ (มีบั้งไหม · แพ็กแล้วกี่ยูนิตจากกี่ยูนิต)
create or replace function public.container_plan_list(p_token uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id, 'shipment', c.shipment, 'container_no', c.container_no, 'bunk_no', c.bunk_no,
             'row_no', c.row_no, 'col_no', c.col_no, 'len_mm', c.len_mm, 'w_mm', c.w_mm, 'note', c.note,
             'updated_at', c.updated_at, 'updated_by_name', e.name,
             'bunk', b.info)
           order by c.shipment, c.container_no, c.row_no nulls last, c.col_no nulls last, c.bunk_no)
      from public.container_plan c
      left join public.employees e on e.id = c.updated_by
      left join lateral (
        select jsonb_build_object(
                 'pm_id', pm.id, 'kind', pm.kind,
                 'units', case when jsonb_typeof(pm.pkg_manifest) = 'array' then jsonb_array_length(pm.pkg_manifest) else null end,
                 'packed', (select coalesce(sum(greatest(al.qty, 1)), 0)
                              from public.part_units pu join public.assembly_links al on al.parent_unit_id = pu.id
                             where pu.part_master_id = pm.id),
                 'qr', (select pu.qr_code from public.part_units pu where pu.part_master_id = pm.id order by pu.unit_no limit 1),
                 'status', (select pu.status from public.part_units pu where pu.part_master_id = pm.id order by pu.unit_no limit 1)
               ) as info
          from public.part_master pm
         where pm.project_id = c.project_id
           and upper(regexp_replace(pm.part_no, '\s+', '', 'g')) = upper(regexp_replace(c.bunk_no, '\s+', '', 'g'))
         order by (pm.kind = 'package') desc
         limit 1
      ) b on true
     where c.project_id = p_project_id
  ), '[]'::jsonb);
end $function$;

-- บันทึกแผนลงตู้: p_rows = [{ id?, shipment, container_no, bunk_no, row_no, col_no, len_mm, w_mm, note }] · p_delete = [id…]
--   แถวมี id = แก้แถวนั้น · ไม่มี id = เพิ่ม (เลขบั้งมีอยู่แล้วในโปรเจค = แก้แถวเดิม)
--   ผิดพลาดแถวเดียว = ไม่บันทึกทั้งชุด → { ok:false, reason, bunk }
create or replace function public.container_plan_save(p_token uuid, p_project_id uuid, p_rows jsonb, p_delete jsonb default '[]'::jsonb)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_emp uuid;
  r     jsonb;
  v_id  uuid;
  v_bunk text;
  v_n   integer := 0;
  v_del integer := 0;
  v_num text;
begin
  perform public._require(p_token, 'office');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_project_id is null or not exists (select 1 from public.projects where id = p_project_id) then
    return jsonb_build_object('ok', false, 'reason', 'bad_project');
  end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_delete, '[]'::jsonb)) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  if jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 5000 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;

  delete from public.container_plan c
   where c.project_id = p_project_id
     and c.id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(p_delete, '[]'::jsonb)) x);
  get diagnostics v_del = row_count;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_bunk := upper(btrim(coalesce(r->>'bunk_no', '')));
    if v_bunk = '' or length(v_bunk) > 60 then
      raise exception 'cp_bad_bunk:%', v_bunk;
    end if;
    -- ตัวเลข: ค่าว่าง = null · ไม่ใช่ตัวเลข / นอกช่วง = ไม่บันทึกทั้งชุด
    foreach v_num in array array['row_no', 'col_no', 'len_mm', 'w_mm'] loop
      if coalesce(btrim(r->>v_num), '') <> '' and (r->>v_num) !~ '^\d+(\.\d+)?$' then
        raise exception 'cp_bad_number:%', v_bunk;
      end if;
    end loop;
    v_id := nullif(r->>'id', '')::uuid;
    begin
      if v_id is not null then
        update public.container_plan c
           set shipment = btrim(coalesce(r->>'shipment', '')), container_no = upper(btrim(coalesce(r->>'container_no', ''))), bunk_no = v_bunk,
               row_no = nullif(btrim(r->>'row_no'), '')::numeric::integer, col_no = nullif(btrim(r->>'col_no'), '')::numeric::integer,
               len_mm = nullif(btrim(r->>'len_mm'), '')::numeric, w_mm = nullif(btrim(r->>'w_mm'), '')::numeric,
               note = nullif(btrim(coalesce(r->>'note', '')), ''), updated_by = v_emp, updated_at = now()
         where c.id = v_id and c.project_id = p_project_id;
        if not found then raise exception 'cp_not_found:%', v_bunk; end if;
      else
        insert into public.container_plan (project_id, shipment, container_no, bunk_no, row_no, col_no, len_mm, w_mm, note, updated_by)
        values (p_project_id, btrim(coalesce(r->>'shipment', '')), upper(btrim(coalesce(r->>'container_no', ''))), v_bunk,
                nullif(btrim(r->>'row_no'), '')::numeric::integer, nullif(btrim(r->>'col_no'), '')::numeric::integer,
                nullif(btrim(r->>'len_mm'), '')::numeric, nullif(btrim(r->>'w_mm'), '')::numeric,
                nullif(btrim(coalesce(r->>'note', '')), ''), v_emp)
        on conflict (project_id, upper(regexp_replace(bunk_no, '\s+', '', 'g'))) do update
           set shipment = excluded.shipment, container_no = excluded.container_no, row_no = excluded.row_no, col_no = excluded.col_no,
               len_mm = excluded.len_mm, w_mm = excluded.w_mm, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
      end if;
    exception
      when unique_violation then raise exception 'cp_duplicate:%', v_bunk;
      when check_violation then raise exception 'cp_bad_number:%', v_bunk;
    end;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', v_n, 'deleted', v_del);
exception
  when raise_exception then
    -- ข้อผิดพลาดของเราเอง (cp_…) → ย้อนทั้งชุด แล้วตอบ ok:false · อย่างอื่น (เช่น forbidden) ส่งต่อ
    if sqlerrm like 'cp\_%' then
      return jsonb_build_object('ok', false, 'reason', split_part(substr(sqlerrm, 4), ':', 1), 'bunk', split_part(sqlerrm, ':', 2));
    end if;
    raise;
end $function$;

revoke all on function public.container_plan_list(uuid, uuid) from public;
revoke all on function public.container_plan_save(uuid, uuid, jsonb, jsonb) from public;
grant execute on function public.container_plan_list(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.container_plan_save(uuid, uuid, jsonb, jsonb) to anon, authenticated, service_role;

-- ══════════════════════════════════════════════════════════════════════════
-- วันที่ของแต่ละชิป (ผู้ใช้ 23/11/2026: "ในแต่ละชิปมีวันที่ด้วย") — 1 แถว = 1 ชิปของโปรเจค
-- ══════════════════════════════════════════════════════════════════════════
create table if not exists public.container_shipment (
  project_id uuid not null references public.projects(id) on delete cascade,
  shipment   text not null check (btrim(shipment) <> '' and length(shipment) <= 40),
  load_date  date not null,
  updated_by uuid references public.employees(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (project_id, shipment)
);
alter table public.container_shipment enable row level security;
revoke all on public.container_shipment from anon;
revoke all on public.container_shipment from authenticated;

-- อ่าน: { "#BB06": "2026-11-14", … }
create or replace function public.shipment_dates_get(p_token uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
begin
  perform public._require(p_token, 'office');
  return coalesce((select jsonb_object_agg(c.shipment, to_char(c.load_date, 'YYYY-MM-DD')) from public.container_shipment c where c.project_id = p_project_id), '{}'::jsonb);
end $function$;

-- เขียน: p_dates = { "#BB06": "2026-11-14", "#BB07": "" }  (ค่าว่าง / null = ลบวันที่ของชิปนั้น) · วันที่ผิดรูปแบบ = ไม่บันทึกทั้งชุด
create or replace function public.shipment_dates_set(p_token uuid, p_project_id uuid, p_dates jsonb)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_emp uuid; k text; v text; v_n integer := 0; v_d date;
begin
  perform public._require(p_token, 'office');
  select s.employee_id into v_emp from public.sessions s where s.token = p_token limit 1;
  if p_project_id is null or not exists (select 1 from public.projects where id = p_project_id) then
    return jsonb_build_object('ok', false, 'reason', 'bad_project');
  end if;
  if jsonb_typeof(coalesce(p_dates, 'null'::jsonb)) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  -- ตรวจทุกค่าก่อน (ผิดค่าเดียว = ไม่เขียนอะไรเลย)
  for k, v in select key, value from jsonb_each_text(p_dates) loop
    if btrim(k) = '' or length(k) > 40 then return jsonb_build_object('ok', false, 'reason', 'bad_shipment', 'shipment', k); end if;
    if coalesce(btrim(v), '') <> '' then
      if v !~ '^\d{4}-\d{2}-\d{2}$' then return jsonb_build_object('ok', false, 'reason', 'bad_date', 'shipment', k); end if;
      begin v_d := v::date; exception when others then return jsonb_build_object('ok', false, 'reason', 'bad_date', 'shipment', k); end;
      if v_d < date '2000-01-01' or v_d > date '2100-12-31' then return jsonb_build_object('ok', false, 'reason', 'bad_date', 'shipment', k); end if;
    end if;
  end loop;
  for k, v in select key, value from jsonb_each_text(p_dates) loop
    if coalesce(btrim(v), '') = '' then
      delete from public.container_shipment where project_id = p_project_id and shipment = btrim(k);
    else
      insert into public.container_shipment (project_id, shipment, load_date, updated_by) values (p_project_id, btrim(k), v::date, v_emp)
      on conflict (project_id, shipment) do update set load_date = excluded.load_date, updated_by = excluded.updated_by, updated_at = now();
    end if;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', v_n);
end $function$;

revoke all on function public.shipment_dates_get(uuid, uuid) from public;
revoke all on function public.shipment_dates_set(uuid, uuid, jsonb) from public;
grant execute on function public.shipment_dates_get(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.shipment_dates_set(uuid, uuid, jsonb) to anon, authenticated, service_role;
;

-- ═══ 15/47  migration-bunk-edit-2026-11-23.sql  (md5 52834e2d) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-bunk-edit-2026-11-23.sql — ออฟฟิศย้ายแผงข้ามบั้งได้เอง (23/11/2026)
--   รัน 1 ครั้งใน Supabase SQL Editor · รันซ้ำได้ (create or replace) · ไม่แก้ข้อมูลเดิม
--   ต้องรัน migration-container-plan-2026-11-23.sql ก่อน (ใช้ตาราง container_plan)
--
--   ผู้ใช้: "บั้งมีการแก้บ่อยมาก อยากให้ออฟฟิศแก้ง่าย ๆ ย้ายแผงไปแพ็กนี้ ย้ายแผง / บั้ง ไปชิปอื่น"
--   bunk_board       = บั้งทั้งหมดของโปรเจค + รายการแผงในบั้ง (ใบบั้ง) + ที่สแกนแพ็กแล้ว + ตู้ / shipment
--   bunk_move_units  = ย้ายแผงจากบั้งหนึ่งไปอีกบั้ง ในครั้งเดียว (ใบบั้ง + BOM + ยอดรวม ของทั้งสองบั้ง) — พลาดจุดเดียว = ไม่เปลี่ยนอะไรเลย
-- ══════════════════════════════════════════════════════════════════════════

create or replace function public.bunk_board(p_token uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'pm_id', pm.id, 'part_no', pm.part_no,
             'bunk_no', coalesce(nullif(btrim(pm.pkg_meta->>'bunk_no'), ''), pm.part_no),
             'meta', coalesce(pm.pkg_meta, '{}'::jsonb),
             'manifest', case when jsonb_typeof(pm.pkg_manifest) = 'array' then pm.pkg_manifest else '[]'::jsonb end,
             'qr', u.qr_code, 'status', u.status,
             'packed', coalesce((
                select jsonb_agg(jsonb_build_object('part_no', x.part_no, 'qty', x.qty) order by x.part_no)
                  from (select cpm.part_no, sum(greatest(al.qty, 1))::int as qty
                          from public.part_units pu
                          join public.assembly_links al on al.parent_unit_id = pu.id
                          join public.part_units cu on cu.id = al.child_unit_id
                          join public.part_master cpm on cpm.id = cu.part_master_id
                         where pu.part_master_id = pm.id
                         group by cpm.part_no) x), '[]'::jsonb),
             'plan', (select jsonb_build_object('id', c.id, 'shipment', c.shipment, 'container_no', c.container_no, 'row_no', c.row_no, 'col_no', c.col_no, 'len_mm', c.len_mm, 'w_mm', c.w_mm, 'note', c.note)
                        from public.container_plan c
                       where c.project_id = pm.project_id
                         and upper(regexp_replace(c.bunk_no, '\s+', '', 'g')) = upper(regexp_replace(coalesce(nullif(btrim(pm.pkg_meta->>'bunk_no'), ''), pm.part_no), '\s+', '', 'g'))
                       limit 1))
           order by pm.part_no)
      from public.part_master pm
      left join lateral (select pu.qr_code, pu.status from public.part_units pu where pu.part_master_id = pm.id order by pu.unit_no limit 1) u on true
     where pm.project_id = p_project_id and pm.kind = 'package'
  ), '[]'::jsonb);
end $function$;

-- ย้ายแผง: p_moves = [{ "idx": ลำดับในใบบั้งต้นทาง (เริ่ม 0), "unit_no": "UA0315" }, …]
--   unit_no ต้องตรงกับแถวที่ idx (กันหน้าจอค้างข้อมูลเก่า → stale)
--   แผงที่สแกนแพ็กเข้าบั้งต้นทางไปแล้ว ย้ายไม่ได้จนกว่าจะเอาออกที่หน้าเครื่อง (→ packed)
create or replace function public.bunk_move_units(p_token uuid, p_project_id uuid, p_from uuid, p_to uuid, p_moves jsonb)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_from public.part_master; v_to public.part_master;
  v_src jsonb; v_dst jsonb; v_keep jsonb := '[]'::jsonb; v_moved jsonb := '[]'::jsonb;
  v_idx int[]; v_el jsonb; v_i int; v_m jsonb; v_pos text; v_unit text; v_need int; v_got int; v_pm uuid; v_seq int;
  v_target public.part_master; v_man jsonb;
begin
  perform public._require(p_token, 'office');
  if p_from is null or p_to is null or p_from = p_to or jsonb_typeof(coalesce(p_moves, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_moves) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  -- ล็อกทั้งสองบั้งตามลำดับ id (สองคนย้ายสวนกันไม่ค้าง)
  perform 1 from public.part_master where id in (p_from, p_to) order by id for update;
  select * into v_from from public.part_master where id = p_from;
  select * into v_to from public.part_master where id = p_to;
  if v_from.id is null or v_to.id is null or v_from.project_id is distinct from p_project_id or v_to.project_id is distinct from p_project_id then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_from.kind <> 'package' or v_to.kind <> 'package' then
    return jsonb_build_object('ok', false, 'reason', 'not_bunk');
  end if;
  v_src := case when jsonb_typeof(v_from.pkg_manifest) = 'array' then v_from.pkg_manifest else '[]'::jsonb end;
  v_dst := case when jsonb_typeof(v_to.pkg_manifest) = 'array' then v_to.pkg_manifest else '[]'::jsonb end;

  -- ตรวจรายการที่ขอย้าย
  for v_m in select * from jsonb_array_elements(p_moves) loop
    if coalesce(v_m->>'idx', '') !~ '^\d+$' then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end if;
    v_i := (v_m->>'idx')::int;
    if v_i >= jsonb_array_length(v_src) or upper(btrim(coalesce(v_src->v_i->>'unit_no', ''))) <> upper(btrim(coalesce(v_m->>'unit_no', ''))) then
      return jsonb_build_object('ok', false, 'reason', 'stale', 'unit', v_m->>'unit_no');
    end if;
    if v_i = any(coalesce(v_idx, '{}')) then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end if;
    v_idx := coalesce(v_idx, '{}') || v_i;
  end loop;

  -- แยกแถว: อยู่ต่อ / ย้าย · แถวที่ย้าย ตำแหน่งในบั้ง (A/B/C…) ชนกับของบั้งปลายทาง = ล้างตำแหน่ง ให้ออฟฟิศกำหนดใหม่
  for v_i in 0 .. jsonb_array_length(v_src) - 1 loop
    v_el := v_src->v_i;
    if v_i = any(v_idx) then
      v_pos := upper(btrim(coalesce(v_el->>'position', '')));
      if v_pos <> '' and exists (select 1 from jsonb_array_elements(v_dst || v_moved) d where upper(btrim(coalesce(d->>'position', ''))) = v_pos) then
        v_el := v_el || jsonb_build_object('position', '');
      end if;
      v_moved := v_moved || jsonb_build_array(v_el);
    else
      v_keep := v_keep || jsonb_build_array(v_el);
    end if;
  end loop;

  -- แผงที่แพ็กเข้าบั้งต้นทางแล้ว: หลังย้าย จำนวนที่ต้องใส่ต้องไม่น้อยกว่าที่สแกนไปแล้ว
  for v_unit in select distinct upper(btrim(coalesce(d->>'unit_no', ''))) from jsonb_array_elements(v_moved) d loop
    select coalesce(sum(greatest(coalesce(nullif(d->>'qty', '')::numeric, 1), 1)), 0)::int into v_need
      from jsonb_array_elements(v_keep) d where upper(btrim(coalesce(d->>'unit_no', ''))) = v_unit;
    select coalesce(sum(greatest(al.qty, 1)), 0)::int into v_got
      from public.part_units pu
      join public.assembly_links al on al.parent_unit_id = pu.id
      join public.part_units cu on cu.id = al.child_unit_id
      join public.part_master cpm on cpm.id = cu.part_master_id
     where pu.part_master_id = p_from and upper(btrim(cpm.part_no)) = v_unit;
    if v_got > v_need then
      return jsonb_build_object('ok', false, 'reason', 'packed', 'unit', v_unit, 'packed', v_got);
    end if;
  end loop;

  v_dst := v_dst || v_moved;
  -- เขียนใบบั้ง + BOM + ยอดรวม ของทั้งสองบั้ง
  for v_i in 1 .. 2 loop
    if v_i = 1 then v_target := v_from; v_man := v_keep; else v_target := v_to; v_man := v_dst; end if;
    -- เรียงเลขลำดับ (no) ใหม่ 1..n
    select coalesce(jsonb_agg(d.el || jsonb_build_object('no', d.ord) order by d.ord), '[]'::jsonb) into v_man
      from jsonb_array_elements(v_man) with ordinality as d(el, ord);
    delete from public.bom_components where parent_pm_id = v_target.id;
    v_seq := 0;
    for v_unit, v_need in
      select upper(btrim(coalesce(d->>'unit_no', ''))), sum(greatest(coalesce(nullif(d->>'qty', '')::numeric, 1), 1))::int
        from jsonb_array_elements(v_man) d where btrim(coalesce(d->>'unit_no', '')) <> '' group by 1 order by 1
    loop
      select pm.id into v_pm from public.part_master pm
       where pm.project_id = p_project_id and upper(btrim(pm.part_no)) = v_unit and pm.id <> v_target.id
       order by (pm.kind <> 'package') desc limit 1;
      if v_pm is null then raise exception 'bm_unit_not_found:%', v_unit; end if;
      v_seq := v_seq + 1;
      insert into public.bom_components (parent_pm_id, child_pm_id, qty, seq) values (v_target.id, v_pm, greatest(v_need, 1), v_seq);
    end loop;
    update public.part_master
       set pkg_manifest = v_man,
           pkg_meta = coalesce(pkg_meta, '{}'::jsonb) || jsonb_build_object(
             'total_qty', (select coalesce(sum(greatest(coalesce(nullif(d->>'qty', '')::numeric, 1), 1)), 0) from jsonb_array_elements(v_man) d),
             'total_weight', (select coalesce(sum(case when (d->>'weight') ~ '^-?\d+(\.\d+)?$' then (d->>'weight')::numeric else 0 end), 0) from jsonb_array_elements(v_man) d),
             'total_sqm', (select coalesce(sum(case when (d->>'sqm') ~ '^-?\d+(\.\d+)?$' then (d->>'sqm')::numeric else 0 end), 0) from jsonb_array_elements(v_man) d))
     where id = v_target.id;
  end loop;
  return jsonb_build_object('ok', true, 'moved', jsonb_array_length(v_moved), 'from_left', jsonb_array_length(v_keep), 'to_total', jsonb_array_length(v_dst));
exception
  when raise_exception then
    if sqlerrm like 'bm\_%' then
      return jsonb_build_object('ok', false, 'reason', split_part(substr(sqlerrm, 4), ':', 1), 'unit', split_part(sqlerrm, ':', 2));
    end if;
    raise;
end $function$;

revoke all on function public.bunk_board(uuid, uuid) from public;
revoke all on function public.bunk_move_units(uuid, uuid, uuid, uuid, jsonb) from public;
grant execute on function public.bunk_board(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.bunk_move_units(uuid, uuid, uuid, uuid, jsonb) to anon, authenticated, service_role;
;

-- ═══ 16/47  migration-packing-table-2026-11-23.sql  (md5 c5e9ca2a) ═══
-- ══════════════════════════════════════════════════════════════════════════
-- migration-packing-table-2026-11-23.sql — ตารางแพ็กกิ้ง (ลงข้อมูลแพ็กคล้ายหน้าปล่อยงาน) 23/11/2026
--   รัน 1 ครั้งใน Supabase SQL Editor · รันซ้ำได้ · ไม่แก้ข้อมูลเดิม
--   ต้องรัน migration-container-plan-2026-11-23.sql และ migration-bunk-edit-2026-11-23.sql ก่อน
--
--   ผู้ใช้: "ให้ลงไฟล์ pdf หรือ excel แล้วจะได้ตารางแพ็กกิ้งมา ให้แก้ตารางได้ แล้วเลือกว่าจะแก้เป็น modify หรือแก้ธรรมดา"
--   packing_box  = กล่อง / บั้ง 1 ใบ + รายการของข้างใน (items) — ของที่ไม่ใช่แผง (anchor, gasket, louvre …) ก็ลงได้
--   packing_mod  = บันทึก Modify (เลขที่ M · เหตุผล · สิ่งที่เปลี่ยน · ใคร · เมื่อไร) — เพิ่มอย่างเดียว ไม่มีทางแก้ / ลบผ่านระบบ
--   กล่องที่ "เป็นบั้งของหน้าเครื่อง" (มี package เลขเดียวกันในโปรเจค) ใช้ใบบั้งของหน้าเครื่องเป็นตัวจริงตัวเดียว:
--     อ่าน = รายการจากใบบั้ง · บันทึก = เขียนใบบั้ง + BOM ให้ด้วย (แผงที่สแกนแพ็กแล้วเอาออกไม่ได้ · เบอร์ต้องมีในโปรเจค)
--   ชิป / ตู้ ของกล่อง เก็บที่ container_plan (ตารางเดียวกับหน้าแผนลงตู้)
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.packing_box (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  box_no     text not null check (btrim(box_no) <> '' and length(box_no) <= 60),
  kind       text not null default 'loose' check (kind in ('panel', 'loose')),
  title      text not null default '',
  location   text not null default '',
  level      text not null default '',
  items      jsonb not null default '[]'::jsonb,
  updated_by uuid references public.employees(id) on delete set null,
  updated_at timestamptz not null default now()
);
create unique index if not exists packing_box_project_no_uniq on public.packing_box (project_id, upper(regexp_replace(box_no, '\s+', '', 'g')));

create table if not exists public.packing_mod (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  mod_no     integer not null,
  reason     text not null,
  changes    jsonb not null default '[]'::jsonb,
  created_by uuid references public.employees(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, mod_no)
);

alter table public.packing_box enable row level security;
alter table public.packing_mod enable row level security;
revoke all on public.packing_box from anon;
revoke all on public.packing_box from authenticated;
revoke all on public.packing_mod from anon;
revoke all on public.packing_mod from authenticated;

-- ใบบั้งของหน้าเครื่อง (pkg_manifest) → รายการในตารางแพ็กกิ้ง
create or replace function public._pk_items_of_manifest(p_manifest jsonb) returns jsonb
language sql immutable set search_path to 'public' as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'item', upper(btrim(coalesce(m->>'unit_no', ''))), 'desc', coalesce(m->>'description', ''), 'pos', upper(btrim(coalesce(m->>'position', ''))),
           'addr', coalesce(m->>'address_seq', ''), 'len', null, 'w', m->'width', 'h', m->'height', 'unit', '',
           'qty', greatest(coalesce(nullif(m->>'qty', '')::numeric, 1), 1), 'wt', m->'weight') order by ord), '[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(p_manifest) = 'array' then p_manifest else '[]'::jsonb end) with ordinality as t(m, ord);
$function$;

-- เขียนใบบั้ง + BOM + ยอดรวม ของบั้งหน้าเครื่อง จากรายการในตารางแพ็กกิ้ง · คืน null = สำเร็จ · ไม่งั้นคืน 'เหตุผล:เบอร์'
create or replace function public._pk_apply_to_bunk(p_project_id uuid, p_pm uuid, p_items jsonb) returns text
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_man jsonb; v_unit text; v_need int; v_got int; v_pm uuid; v_seq int := 0;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'no', ord, 'unit_no', upper(btrim(coalesce(i->>'item', ''))), 'position', upper(btrim(coalesce(i->>'pos', ''))), 'address_seq', coalesce(i->>'addr', ''),
           'description', coalesce(i->>'desc', ''), 'width', i->'w', 'height', i->'h',
           'sqm', case when (i->>'w') ~ '^\d+(\.\d+)?$' and (i->>'h') ~ '^\d+(\.\d+)?$' then round((i->>'w')::numeric * (i->>'h')::numeric / 1000000, 4) else null end,
           'qty', greatest(coalesce(nullif(i->>'qty', '')::numeric, 1), 1), 'weight', i->'wt') order by ord), '[]'::jsonb)
    into v_man
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as t(i, ord);
  -- ของที่สแกนแพ็กเข้าบั้งแล้ว ต้องยังอยู่ในใบบั้ง (จำนวนไม่น้อยกว่าที่สแกน)
  for v_unit, v_got in
    select upper(btrim(cpm.part_no)), sum(greatest(al.qty, 1))::int
      from public.part_units pu join public.assembly_links al on al.parent_unit_id = pu.id
      join public.part_units cu on cu.id = al.child_unit_id join public.part_master cpm on cpm.id = cu.part_master_id
     where pu.part_master_id = p_pm group by 1
  loop
    select coalesce(sum((d->>'qty')::numeric), 0)::int into v_need from jsonb_array_elements(v_man) d where d->>'unit_no' = v_unit;
    if v_got > v_need then return 'packed:' || v_unit; end if;
  end loop;
  delete from public.bom_components where parent_pm_id = p_pm;
  for v_unit, v_need in
    select d->>'unit_no', sum((d->>'qty')::numeric)::int from jsonb_array_elements(v_man) d where d->>'unit_no' <> '' group by 1 order by 1
  loop
    select pm.id into v_pm from public.part_master pm
     where pm.project_id = p_project_id and upper(btrim(pm.part_no)) = v_unit and pm.id <> p_pm order by (pm.kind <> 'package') desc limit 1;
    if v_pm is null then return 'unit_not_found:' || v_unit; end if;
    v_seq := v_seq + 1;
    insert into public.bom_components (parent_pm_id, child_pm_id, qty, seq) values (p_pm, v_pm, greatest(v_need, 1), v_seq);
  end loop;
  update public.part_master
     set pkg_manifest = v_man,
         pkg_meta = coalesce(pkg_meta, '{}'::jsonb) || jsonb_build_object(
           'total_qty', (select coalesce(sum((d->>'qty')::numeric), 0) from jsonb_array_elements(v_man) d),
           'total_weight', (select coalesce(sum(case when (d->>'weight') ~ '^-?\d+(\.\d+)?$' then (d->>'weight')::numeric else 0 end), 0) from jsonb_array_elements(v_man) d),
           'total_sqm', (select coalesce(sum(case when (d->>'sqm') ~ '^-?\d+(\.\d+)?$' then (d->>'sqm')::numeric else 0 end), 0) from jsonb_array_elements(v_man) d))
   where id = p_pm;
  return null;
end $function$;
revoke all on function public._pk_apply_to_bunk(uuid, uuid, jsonb) from public, anon, authenticated;

-- อ่านตารางแพ็กกิ้งของโปรเจค → { boxes: […], dates: {…}, mods: […] }
create or replace function public.packing_list(p_token uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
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
    select b.id, b.box_no, b.kind, b.title, b.location, b.level, b.updated_at, pk.pm_id, pk.packed, pk.packed_at,
           case when pk.pm_id is not null then public._pk_items_of_manifest(pk.pkg_manifest) else b.items end as items
      from public.packing_box b
      left join pk on upper(regexp_replace(pk.no, '\s+', '', 'g')) = upper(regexp_replace(b.box_no, '\s+', '', 'g'))
     where b.project_id = p_project_id
    union all
    select null, pk.no, 'panel', '', coalesce(pk.pkg_meta->>'elevation', ''), coalesce(pk.pkg_meta->>'level', ''), null, pk.pm_id, pk.packed, pk.packed_at,
           public._pk_items_of_manifest(pk.pkg_manifest)
      from pk
     where not exists (select 1 from public.packing_box b where b.project_id = p_project_id
                         and upper(regexp_replace(b.box_no, '\s+', '', 'g')) = upper(regexp_replace(pk.no, '\s+', '', 'g')))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', bx.id, 'at', bx.updated_at, 'box_no', bx.box_no, 'kind', bx.kind, 'title', bx.title, 'location', bx.location, 'level', bx.level, 'items', bx.items,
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

-- บันทึกตารางแพ็กกิ้ง
--   p_boxes  = [{ id?, box_no, kind, title, location, level, ship, cntr, items: [{ item, desc, pos, addr, len, w, h, unit, qty, wt }] }]  (เฉพาะกล่องที่เปลี่ยน)
--   p_delete = [id…]   ·   p_mode = 'normal' | 'modify'   ·   modify ต้องมีเหตุผล และเก็บ p_changes ([{ type, box, text }]) เป็นบันทึก M ถัดไป
--   กล่องที่มี id ส่ง "at" (updated_at ตอนโหลด) มาด้วยได้ — ถ้ามีคนแก้กล่องนั้นไปก่อน = conflict
--   ผิดจุดเดียว = ไม่บันทึกอะไรเลย → { ok:false, reason, box, unit }
create or replace function public.packing_save(p_token uuid, p_project_id uuid, p_boxes jsonb, p_delete jsonb, p_mode text, p_reason text, p_changes jsonb)
returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_emp uuid; b jsonb; i jsonb; v_no text; v_id uuid; v_kind text; v_pm uuid; v_err text; v_n int := 0; v_del int := 0; v_mod int; v_f text;
  v_ship text; v_cntr text; v_at timestamptz;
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
      if btrim(coalesce(i->>'item', '')) = '' then raise exception 'pk_bad_item:%', v_no; end if;
      if coalesce(i->>'qty', '') !~ '^\d+(\.\d+)?$' or (i->>'qty')::numeric <= 0 or (i->>'qty')::numeric > 1000000 then raise exception 'pk_bad_qty:%:%', v_no, upper(btrim(i->>'item')); end if;
      foreach v_f in array array['len', 'w', 'h', 'wt'] loop
        if coalesce(i->>v_f, '') <> '' and ((i->>v_f) !~ '^\d+(\.\d+)?$' or (i->>v_f)::numeric > 1000000) then raise exception 'pk_bad_number:%:%', v_no, upper(btrim(i->>'item')); end if;
      end loop;
    end loop;
    v_id := nullif(b->>'id', '')::uuid;
    begin
      if v_id is not null then
        -- ★ สองคนเปิดตารางพร้อมกัน: กล่องนี้ถูกแก้หลังจากที่ผู้ส่งโหลดมา ("at" ไม่ตรง) → ไม่บันทึกทับ (ล็อกแถวก่อนเทียบ)
        select x.updated_at into v_at from public.packing_box x where x.id = v_id and x.project_id = p_project_id for update;
        if not found then raise exception 'pk_not_found:%', v_no; end if;
        if coalesce(b->>'at', '') <> '' and v_at is distinct from (b->>'at')::timestamptz then raise exception 'pk_conflict:%', v_no; end if;
        update public.packing_box x set box_no = v_no, kind = v_kind, title = btrim(coalesce(b->>'title', '')), location = btrim(coalesce(b->>'location', '')),
               level = btrim(coalesce(b->>'level', '')), items = coalesce(b->'items', '[]'::jsonb), updated_by = v_emp, updated_at = now()
         where x.id = v_id and x.project_id = p_project_id;
        if not found then raise exception 'pk_not_found:%', v_no; end if;
      else
        insert into public.packing_box (project_id, box_no, kind, title, location, level, items, updated_by)
        values (p_project_id, v_no, v_kind, btrim(coalesce(b->>'title', '')), btrim(coalesce(b->>'location', '')), btrim(coalesce(b->>'level', '')), coalesce(b->'items', '[]'::jsonb), v_emp)
        on conflict (project_id, upper(regexp_replace(box_no, '\s+', '', 'g'))) do update
           set kind = excluded.kind, title = excluded.title, location = excluded.location, level = excluded.level, items = excluded.items, updated_by = excluded.updated_by, updated_at = now();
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

revoke all on function public.packing_list(uuid, uuid) from public;
revoke all on function public.packing_save(uuid, uuid, jsonb, jsonb, text, text, jsonb) from public;
grant execute on function public.packing_list(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.packing_save(uuid, uuid, jsonb, jsonb, text, text, jsonb) to anon, authenticated, service_role;
;

-- ═══ 17/47  migration-pdf-delete-2026-11-24.sql  (md5 e4a300d2) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-11-24 ลบไฟล์ PDF แบบ (bucket "release-pdfs") ได้จากแอป
--   ผู้ใช้: "ตอนลบ release หรือตอนลบ project pdf ไม่ลบด้วย" — เดิม bucket นี้มีสิทธิ์ ดู / เพิ่ม / แก้ แต่ไม่มีสิทธิ์ลบ
--   → ลบโปรเจค = ลบไฟล์ PDF ของโปรเจค · ลบใบ Release (ไม่มีล็อตเหลือ) = ลบไฟล์ของเบอร์ที่ใบนั้นใช้ใบเดียว
--   ระดับสิทธิ์เท่ากับ เพิ่ม / แก้ ที่มีอยู่เดิม (anon, authenticated) · รันซ้ำได้
-- ═══════════════════════════════════════════════════════════════════════
drop policy if exists release_pdfs_delete on storage.objects;
create policy release_pdfs_delete on storage.objects for delete to anon, authenticated
  using (bucket_id = 'release-pdfs');
;

-- ═══ 18/47  migration-sheet-width-2026-11-30.sql  (md5 46ca29ff) ═══
-- ★ 2026-11-30 ขนาดแผ่นวัตถุดิบ (งานพับ) — หน้า บันทึก Material มีช่อง "กว้าง/แผ่น (มม.)"
--   ใช้คู่กับ length_mm (= ยาว/แผ่น) · Total Mat. › วัตถุดิบงานพับ (แผ่น) จัดแผ่นคลี่ (DEVELOP SIZE) ลงแผ่นขนาดนี้
--   ไม่กรอก = อ่านจากรหัส INV (เช่น DA122350 = 1220 × 3500)
--   รันซ้ำได้ (idempotent)

alter table public.materials add column if not exists width_mm numeric;

-- รายการ: เพิ่ม width_mm ในผลลัพธ์
create or replace function public.materials_list(p_project_id uuid default null::uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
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
    select m.id, m.project_id, m.inv_code, m.description, m.weight_per_m, m.length_mm, m.width_mm, m.qty, m.note, m.source, m.source_ref,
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

-- บันทึก 1 รายการ: เพิ่ม p_width (null = ไม่แตะค่าเดิมตอนแก้ · '' = ล้าง)
drop function if exists public.material_save(text, uuid, uuid, text, text, text, text, text, text);
create or replace function public.material_save(p_token text, p_id uuid, p_project_id uuid, p_inv text, p_wpm text default null::text, p_len text default null::text,
  p_qty text default null::text, p_note text default null::text, p_desc text default null::text, p_width text default null::text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_emp public.employees;
  v_row public.materials;
  v_inv text := btrim(coalesce(p_inv, ''));
  v_wpm numeric := public._mat_num(p_wpm);
  v_len numeric := public._mat_num(p_len);
  v_qty numeric := public._mat_num(p_qty);
  v_wid numeric := public._mat_num(p_width);
  v_scope uuid;
  v_dup uuid;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if v_inv = '' then return jsonb_build_object('ok', false, 'reason', 'bad_inv'); end if;
  if public._mat_is_scrap(v_inv) then v_wpm := null; end if;   -- ★ เศษ: ไม่เก็บน้ำหนัก
  if v_wpm = 'NaN'::numeric or v_len = 'NaN'::numeric or v_qty = 'NaN'::numeric or v_wid = 'NaN'::numeric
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
    insert into public.materials (project_id, inv_code, description, weight_per_m, length_mm, width_mm, qty, note, source, created_by, updated_by)
    values (v_scope, v_inv, nullif(btrim(coalesce(p_desc, '')), ''), v_wpm, v_len, v_wid, v_qty::int,
            nullif(btrim(coalesce(p_note, '')), ''), 'manual', v_emp.id, v_emp.id)
    returning * into v_row;
  else
    update public.materials set
      inv_code = v_inv, weight_per_m = v_wpm, length_mm = v_len, qty = v_qty::int,
      width_mm = case when p_width is null then width_mm else v_wid end,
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
grant execute on function public.material_save(text, uuid, uuid, text, text, text, text, text, text, text) to anon, authenticated, service_role;

-- เพิ่ม/แก้หลายรายการ (วางจาก Excel): รับ "width" ในแต่ละรายการ
create or replace function public.materials_upsert_many(p_token text, p_project_id uuid, p_items jsonb, p_on_dup text default 'skip'::text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $function$
declare
  v_emp public.employees;
  v_it jsonb;
  v_inv text; v_k text;
  v_wpm numeric; v_len numeric; v_qty numeric; v_wid numeric; v_note text; v_desc text;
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
    v_note := nullif(btrim(coalesce(v_it->>'note', '')), '');
    v_desc := nullif(btrim(coalesce(v_it->>'desc', '')), '');
    if v_wpm = 'NaN'::numeric or v_len = 'NaN'::numeric or v_qty = 'NaN'::numeric or v_wid = 'NaN'::numeric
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
          length_mm = coalesce(v_len, length_mm), width_mm = coalesce(v_wid, width_mm),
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
    insert into public.materials (project_id, inv_code, description, weight_per_m, length_mm, width_mm, qty, note, source, created_by, updated_by)
    values (p_project_id, v_inv, v_desc, v_wpm, v_len, v_wid, v_qty::int, v_note, 'manual', v_emp.id, v_emp.id)
    on conflict do nothing;
    if found then v_added := v_added + 1;
    else v_skipped := v_skipped || jsonb_build_object('inv', v_inv, 'reason', 'exists'); end if;
  end loop;
  return jsonb_build_object('ok', true, 'added', v_added, 'updated', v_updated, 'skipped', v_skipped, 'updated_inv', v_upd_inv);
end; $function$;

notify pgrst, 'reload schema';
;

-- ═══ 19/47  migration-capacity-backlog-2026-12-01.sql  (md5 5bd0c91b) ═══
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
;

-- ═══ 20/47  migration-material-paint-2026-12-01.sql  (md5 d52ac6ef) ═══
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
;

-- ═══ 21/47  migration-weight-rollup-2026-12-02.sql  (md5 e19ecf5b) ═══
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
;

-- ═══ 22/47  migration-station-fixes-2026-12-03.sql  (md5 d5473df3) ═══
-- migration-station-fixes-2026-12-03.sql
-- ★ 2026-12-03 ทดสอบหน้าเครื่อง (tablet): ตารางหน้าเครื่องช่อง INVENTORY CODE ขึ้น "-" หลังรีเฟรช
--   machine_day คืน part_master.inventory_code (ว่างในงานส่วนใหญ่) · วัสดุจริงอยู่ที่ machine_records.snap_inv (ตอนบันทึก) / part_master.material
--   → คืน snap_inv ก่อน · ไม่มี = inventory_code · ไม่มี = material  (ไม่เปลี่ยนรูปแบบผลลัพธ์ · รันซ้ำได้)
CREATE OR REPLACE FUNCTION public.machine_day(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp   public.employees;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_week  timestamptz := ((v_today - 6)::timestamp at time zone 'Asia/Bangkok');  -- ★ 7 วันล่าสุด: วันนี้ + 6 วันก่อน (เที่ยงคืนเวลาไทย)
  v_daily jsonb;
  v_recs  jsonb;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- ยอดรวมประจำวันของเครื่องนี้ (วันนี้ · เวลาไทย)
  select jsonb_build_object(
           'quantity',        coalesce(sum(mr.quantity), 0),
           'weight',          coalesce(sum(mr.weight), 0),
           'process_seconds', coalesce(sum(mr.process_seconds), 0)
         )
    into v_daily
  from public.machine_records mr
  where mr.machine_id = v_emp.machine_id
    and mr.recorded_at >= (v_today::timestamp at time zone 'Asia/Bangkok')
    and mr.recorded_at <  ((v_today + 1)::timestamp at time zone 'Asia/Bangkok');

  with wk as (                     -- แถวของเครื่องนี้ในสัปดาห์นี้ (ไม่รวมขั้นตอนร่วมจำนวน 0)
    select mr.*
    from public.machine_records mr
    where mr.machine_id = v_emp.machine_id
      and mr.recorded_at >= v_week
      and mr.quantity > 0
  ),
  keys as (                        -- กลุ่มที่ต้องคิดยอดสะสม
    select distinct coalesce(wk.release_id, wk.part_master_id) as k, wk.operation_id
    from wk
  ),
  cum as (                         -- ยอดสะสม "ทุกเครื่อง ทุกวัน" ถึงเวลาของแต่ละแถว (range = นับแถวเวลาเท่ากันด้วย = <=)
    select m2.id,
           sum(m2.quantity) over (
             partition by coalesce(m2.release_id, m2.part_master_id), m2.operation_id
             order by m2.recorded_at
             range between unbounded preceding and current row
           ) as process_cum
    from public.machine_records m2
    join keys on coalesce(m2.release_id, m2.part_master_id) = keys.k
             and m2.operation_id is not distinct from keys.operation_id
  ),
  rows as (
    select wk.*,
           row_number() over (order by wk.recorded_at) as item,
           to_char(wk.recorded_at at time zone 'Asia/Bangkok', 'MM.DD') as day,
           pm.part_no, pm.mdf_no, pm.rev, pm.unit_weight,
           coalesce(nullif(wk.snap_inv, ''), nullif(pm.inventory_code, ''), nullif(pm.material, '')) as inv_show,   -- ★ 2026-12-03 INV จริง (snapshot ตอนบันทึก → INV → วัสดุ)
           coalesce(pu.length_mm, pm.default_length_mm) as part_length_mm,
           op.seq as op_seq,
           rel.release_order, rel.qty as req,
           c.process_cum
    from wk
    left join cum                 c   on c.id   = wk.id
    left join public.part_master  pm  on pm.id  = wk.part_master_id
    left join public.part_units   pu  on pu.id  = wk.part_unit_id
    left join public.operations   op  on op.id  = wk.operation_id
    left join public.releases     rel on rel.id = wk.release_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'item', item, 'day', day, 'mdf_no', mdf_no, 'rel_no', release_order,
           'part_no', part_no, 'rev', rev, 'qty', quantity, 'req', req,
           'process_cum', process_cum,
           'balance', case when req is not null then process_cum - req else null end,
           'length_mm', part_length_mm,               -- LENGTH[mm] = ความยาวชิ้นงาน
           'weight', unit_weight,                      -- WEIGHT[kg] = น้ำหนัก/ชิ้น
           'materials_length', material_length_mm,     -- MATERIALS LENGTH = ความยาววัสดุที่ป้อน
           'inventory_code', inv_show,
           'process_seconds', process_seconds,
           'status', status, 'status_seq', op_seq
         ) order by item), '[]'::jsonb)
    into v_recs
  from rows;

  return jsonb_build_object(
    'ok', true,
    'machine', jsonb_build_object('id', v_emp.machine_id),
    'daily', coalesce(v_daily, jsonb_build_object('quantity',0,'weight',0,'process_seconds',0)),
    'records', v_recs
  );
end;
$function$;
;

-- ═══ 23/47  migration-marking-flag-2026-12-03.sql  (md5 961b6991) ═══
-- 2026-12-03 ผู้ใช้: "อันนี้คือมาร์กกิ้ง ไม่จำเป็นต้องปล่อย"
-- แผงที่แบบเป็น MARKING DRAWING (เบอร์ MTG… ที่ลงเป็นแบบแผงของใบ) → ใส่ marking: true ใน plan.pdfs
-- แอปจะไม่นับแผงนี้เป็น "ยังไม่ปล่อย" (ใบที่สร้างใหม่ใส่ธงให้เองตอนบันทึก) · รันซ้ำได้
update release_plans rp
set plan = jsonb_set(rp.plan, '{pdfs}', (
  select jsonb_agg(case when d->>'kind' = 'panel' and d->>'code' ilike 'MTG%' then d || '{"marking": true}'::jsonb else d end order by i)
  from jsonb_array_elements(rp.plan->'pdfs') with ordinality as t(d, i)))
where jsonb_typeof(rp.plan->'pdfs') = 'array'
  and exists (select 1 from jsonb_array_elements(rp.plan->'pdfs') d where d->>'kind' = 'panel' and d->>'code' ilike 'MTG%' and coalesce((d->>'marking')::boolean, false) = false);
;

-- ═══ 24/47  migration-plan-by-ro-2026-12-04.sql  (md5 825f83b3) ═══
-- ★ 2026-12-04 ความเร็ว: ร่าง "ปล่อยงานใหม่" ของผู้ใช้ (ro = DRAFT:<employee id>) อยู่ได้หลายโปรเจค
--   เดิมหน้าเว็บดึงใบ Release ทุกใบทุกโปรเจค (หลาย MB) เพื่อหาร่างของตัวเอง → ฟังก์ชันนี้ดึงเฉพาะเลขใบที่ระบุ (ทุกโปรเจค)
--   สิทธิ์เหมือน release_plan_list (office) · รันซ้ำได้
create or replace function public.release_plan_list_ro(p_token uuid, p_release_order text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id, 'project_id', p.project_id, 'release_order', p.release_order, 'status', p.status,
             'plan', p.plan, 'created_at', p.created_at, 'updated_at', p.updated_at, 'created_by_name', e.name,
             'project_code', pr.code)
           order by p.created_at desc)
      from public.release_plans p
      left join public.employees e on e.id = p.created_by
      left join public.projects pr on pr.id = p.project_id
     where upper(p.release_order) = upper(trim(p_release_order))
       and p.status <> 'cancelled'
  ), '[]'::jsonb);
end $$;
grant execute on function public.release_plan_list_ro(uuid, text) to anon, authenticated;
;

-- ═══ 25/47  migration-plan-delta-2026-12-04.sql  (md5 b2468327) ═══
-- ★ 2026-12-04 ความเร็ว (รอบ 3): ใบ Release เก็บไว้ในเครื่อง (IndexedDB) แล้วถามเซิร์ฟเวอร์แค่ "ใบไหนเปลี่ยน"
--   release_plan_meta     = รายการใบ (id · เวลาแก้ล่าสุด · รหัสโปรเจคปัจจุบัน) ไม่มีเนื้อใบ — ไม่กี่ KB
--   release_plan_list_ids = เนื้อใบเฉพาะ id ที่ขอ (ใบที่เปลี่ยน / ยังไม่มีในเครื่อง)
--   สิทธิ์เหมือน release_plan_list (office) · รูปแบบแถวเหมือน release_plan_list · รันซ้ำได้
create or replace function public.release_plan_meta(p_token uuid, p_project_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'updated_at', p.updated_at, 'project_code', pr.code, 'created_by_name', e.name)
           order by p.created_at desc)
      from public.release_plans p
      left join public.employees e on e.id = p.created_by
      left join public.projects pr on pr.id = p.project_id
     where (p_project_id is null or p.project_id = p_project_id)
       and p.status <> 'cancelled'
  ), '[]'::jsonb);
end $$;
grant execute on function public.release_plan_meta(uuid, uuid) to anon, authenticated;

create or replace function public.release_plan_list_ids(p_token uuid, p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id, 'project_id', p.project_id, 'release_order', p.release_order, 'status', p.status,
             'plan', p.plan, 'created_at', p.created_at, 'updated_at', p.updated_at, 'created_by_name', e.name,
             'project_code', pr.code))
      from public.release_plans p
      left join public.employees e on e.id = p.created_by
      left join public.projects pr on pr.id = p.project_id
     where p.id = any(p_ids)
       and p.status <> 'cancelled'
  ), '[]'::jsonb);
end $$;
grant execute on function public.release_plan_list_ids(uuid, uuid[]) to anon, authenticated;
;

-- ═══ 26/47  migration-container-size-2026-12-07.sql  (md5 b98745d0) ═══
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

-- ═══ 27/47  migration-packing-foot-2026-12-08.sql  (md5 4db6498b) ═══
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

-- ═══ 28/47  migration-plan-trash-2026-12-08.sql  (md5 8377ba56) ═══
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

-- ═══ 29/47  migration-release-stats-bulk-2026-12-08.sql  (md5 1e5364fe) ═══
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

-- ═══ 30/47  migration-name-reuse-2026-12-10.sql  (md5 b11bfde2) ═══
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

-- ═══ 31/47  migration-lot-trash-2026-12-10.sql  (md5 ec5729bb) ═══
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

-- ═══ 32/47  migration-cleanup-2026-12-10.sql  (md5 ec5befa1) ═══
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

-- ═══ 33/47  migration-release-material-2026-12-10.sql  (md5 8d4f20f2) ═══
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

-- ═══ 34/47  migration-modno-sheet-2026-12-10.sql  (md5 2b247028) ═══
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

-- ═══ 35/47  migration-plan-touch-2026-12-11.sql  (md5 972b7f11) ═══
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

-- ═══ 36/47  migration-backup-coverage-2026-12-14.sql  (md5 cb2442c0) ═══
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

-- ═══ 37/47  migration-packing-qty-2026-12-14.sql  (md5 5d60264a) ═══
-- ════════════════════════════════════════════════════════════════════════════
-- 2026-12-14  แพ็กตามจำนวนบนป้าย (open-questions #4 · ชุด go-live-3 · ไฟล์ที่ 37)
--   เดิม: record_assembly_batch ไม่กันชิ้นที่อยู่ในบั้งหนึ่งแล้ว ไม่ให้ใส่บั้งอื่นอีก
--         (ป้ายเดียวกันใส่บั้ง 1 ผ่าน ใส่บั้ง 2 ก็ผ่าน · ทั้งเครื่องเดียวและ 2 เครื่องพร้อมกัน)
--         และล็อกแค่บั้งแม่ หลังตรวจลูกไปแล้ว (2 เครื่องคนละบั้งพร้อมกันไม่รอกัน)
--   แก้ (ผู้ใช้อนุมัติ 2026-12-14 ข้อ 1–4):
--     1) คุมเฉพาะ "บั้ง" (part_master.kind = 'package') · ประกอบ / แผง / ซับ ใช้ลูกซ้ำข้ามเบอร์ได้เหมือนเดิม
--     2) โควตา คิดสดจาก assembly_links (ไม่มีตัวนับเก็บไว้ = ไม่มีวันเพี้ยน)
--          ป้ายพิมพ์แบบใบละชิ้น (releases.label_scope = 'unit') → ป้ายละ 1 ชิ้น อยู่ได้บั้งเดียว
--          ทุกล็อต → ทุกป้ายของล็อตรวมกันทุกบั้ง ห้ามเกินจำนวนของล็อต (releases.qty)
--          ป้ายเก่าที่ไม่รู้ชนิด (label_scope ว่าง · ข้อมูลจริงทั้งหมดตอนนี้) = คุมระดับล็อตอย่างเดียว
--            เพราะหน้างานสแกนป้ายเดียวแล้วใส่จำนวนหลายชิ้น (ข้อมูลจริง: 135 ครั้งสแกนเดียวเกิน 1 ชิ้น)
--          เอาชิ้นออกจากบั้ง (✕) / ลบบั้ง = แถว assembly_links หาย = โควตาคืนทันที
--     3) ล็อก: บั้งแม่ + ลูกทุกตัว ด้วย advisory lock คีย์เดียวกับเดิม ('mls_assembly:' || id)
--          เรียงตามค่าคีย์ ทีละตัว (ทุกฟังก์ชันเรียงแบบเดียวกัน = ไม่มีวนรอ = ไม่มี deadlock)
--          ตรวจบั้งซ้อนวน / โควตา หลังได้ล็อกแล้วเท่านั้น
--     4) ออนไลน์ (p_partial = false): ชนตัวเดียว = ไม่บันทึกทั้งรอบ · คืน ok:false + conflicts ทุกตัว
--        ซิงค์จากคิวออฟไลน์ (p_partial = true): บันทึกตัวที่ไม่ชน · ตัวที่ชนลง sync_dead_letter
--          ใน transaction เดียวกัน (ไม่หายแม้คำตอบหายระหว่างทาง) · คืน reported: true
--          ทุกตัวชน = ok:false + reported: true → เครื่องเอาออกจากคิวได้เลย (ไม่ค้าง ไม่วนส่งซ้ำ)
--   ข้อมูลเก่า: ไม่แก้แถวเดิม · กฎตรวจเฉพาะของที่ใส่เพิ่ม (สำเนาข้อมูลจริง 14 ธ.ค.: assembly_links 0 แถว)
--   record_assembly (ตัวเก่า · ใช้เมื่อเซิร์ฟเวอร์ไม่มี record_assembly_batch) ไม่แตะ — บั้งกันลูกซ้ำทุกกรณีอยู่แล้ว
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ════════════════════════════════════════════════════════════════════════════

-- ยอดที่แพ็กแล้วของทั้งล็อต (ทุกป้าย ทุกบั้ง)
create or replace function public._pkg_lot_packed(p_release uuid)
 returns integer
 language sql stable
 set search_path to 'public'
as $$
  select coalesce(sum(greatest(l.qty, 1)), 0)::int
    from public.part_units c
    join public.assembly_links l on l.child_unit_id = c.id
    join public.part_units p on p.id = l.parent_unit_id
    join public.part_master pm on pm.id = p.part_master_id
   where c.release_id = p_release and pm.kind = 'package'
$$;

-- ป้ายนี้อยู่บั้งไหนบ้าง (ไว้บอกหน้าเครื่อง / ออฟฟิศ) · เครื่อง + เวลา = รอบล่าสุดที่ใส่
create or replace function public._pkg_holders(p_child uuid)
 returns jsonb
 language sql stable
 set search_path to 'public'
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'box', pm.part_no, 'box_qr', p.qr_code, 'qty', greatest(l.qty, 1),
           'machine', coalesce(b.machine_code, m.code), 'at', coalesce(b.recorded_at, l.recorded_at))
         order by l.recorded_at), '[]'::jsonb)
    from public.assembly_links l
    join public.part_units p on p.id = l.parent_unit_id
    join public.part_master pm on pm.id = p.part_master_id
    left join public.machines m on m.id = l.machine_id
    left join lateral (
      select ab.machine_code, ab.recorded_at
        from public.assembly_batches ab join public.assembly_batch_items i on i.batch_id = ab.id
       where ab.parent_unit_id = l.parent_unit_id and i.child_unit_id = l.child_unit_id and ab.kind = 'add'
       order by ab.recorded_at desc limit 1) b on true
   where l.child_unit_id = p_child and pm.kind = 'package'
$$;

-- ล็อกเบอร์ (แม่ / ลูก) ตามลำดับคีย์ — ใช้ร่วมกันทุกฟังก์ชันที่เขียน assembly_links
create or replace function public._asm_lock_units(p_ids uuid[])
 returns void
 language plpgsql
 set search_path to 'public'
as $$
declare k integer;
begin
  for k in select distinct hashtext('mls_assembly:' || x::text) from unnest(p_ids) x where x is not null order by 1 loop
    perform pg_advisory_xact_lock(k);
  end loop;
end $$;

-- ตัวเก่า (7 พารามิเตอร์) → ตัวใหม่เพิ่ม p_partial (ค่าเริ่ม false = ทำแบบเดิม · เว็บรุ่นก่อนเรียกได้เหมือนเดิม)
drop function if exists public.record_assembly_batch(text, text, integer, jsonb, uuid, uuid, timestamp with time zone);

create or replace function public.record_assembly_batch(p_token text, p_parent_qr text, p_parent_qty integer, p_children jsonb,
  p_operation_id uuid default null::uuid, p_client_id uuid default null::uuid,
  p_recorded_at timestamp with time zone default null::timestamp with time zone, p_partial boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_emp     public.employees;
  v_u       public.part_units;
  v_pm      public.part_master;
  v_rel     jsonb;
  v_cu      public.part_units;
  v_ckind   text;
  v_cpno    text;
  v_op      uuid;
  v_op_type text;
  v_op_name text;
  v_has_caps boolean;
  v_when    timestamptz := coalesce(p_recorded_at, now());
  v_pq      integer;
  v_e       jsonb;
  v_qr      text;
  v_q       integer;
  v_ids     uuid[] := '{}';
  v_qtys    integer[] := '{}';
  v_pnos    text[] := '{}';
  v_qrs     text[] := '{}';
  v_ok      boolean[] := '{}';
  v_i       integer;
  v_j       integer;
  v_allowed text[];
  v_batch   uuid;
  v_mc      text; v_mn text;
  v_st      jsonb;
  v_done    boolean := false;
  v_pack    boolean;
  -- โควตา (บั้ง)
  v_crel    uuid;
  v_scope   text;
  v_lotq    integer;
  v_used    integer;
  v_rels    uuid[] := '{}';
  v_relpk   integer[] := '{}';
  v_relcap  integer[] := '{}';
  v_conf    jsonb := '[]'::jsonb;
  v_c       jsonb;
  v_n       integer := 0;
begin
  if v_when > now() + interval '5 minutes' or v_when < now() - interval '30 days' then v_when := now(); end if;
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- กันซ้ำ (ส่งซ้ำจากคิว / กดซ้ำ)
  if p_client_id is not null then
    select id into v_batch from public.assembly_batches where client_id = p_client_id;
    if v_batch is not null then return jsonb_build_object('ok', true, 'deduped', true, 'batch_id', v_batch, 'complete', true); end if;
  end if;

  v_pq := greatest(0, least(coalesce(p_parent_qty, 0), 100000));

  select * into v_u from public.part_units where qr_code = btrim(coalesce(p_parent_qr, '')) limit 1;
  if v_u.id is null then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;
  select * into v_pm from public.part_master where id = v_u.part_master_id;
  if coalesce(v_pm.kind, 'part') not in ('subassembly', 'panel', 'package') then
    return jsonb_build_object('ok', false, 'reason', 'bad_parent_kind', 'kind', coalesce(v_pm.kind, 'part'));
  end if;
  if exists (select 1 from public.projects pj where pj.id = v_pm.project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;
  select to_jsonb(r) into v_rel from public.releases r where r.id = v_u.release_id;
  if v_rel is not null and nullif(v_rel->>'mod_cancelled_at', '') is not null then
    return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'part_no', v_pm.part_no);
  end if;

  -- ขั้นตอน: ต้องเป็นขั้นตอนที่สถานีนี้ทำได้ (เหมือน record_machine_work) · ไม่ส่งมา = ขั้นตอนของบัญชี / ขั้นตอนประกอบตัวแรกของสถานี
  select exists (select 1 from public.machine_operations where machine_id = v_emp.machine_id) into v_has_caps;
  if p_operation_id is not null then
    if v_has_caps and not exists (select 1 from public.machine_operations
                                   where machine_id = v_emp.machine_id and operation_id = p_operation_id) then
      return jsonb_build_object('ok', false, 'reason', 'machine_cannot');
    end if;
    v_op := p_operation_id;
  else
    v_op := v_emp.operation_id;
    if v_op is null and v_has_caps then
      select o.id into v_op
        from public.machine_operations mo join public.operations o on o.id = mo.operation_id
       where mo.machine_id = v_emp.machine_id and o.op_type in ('assembly', 'panel', 'glazing')
       order by o.seq nulls last limit 1;
    end if;
  end if;
  select o.op_type, o.name into v_op_type, v_op_name from public.operations o where o.id = v_op;

  -- ★ รอบ 25: บั้ง (package) — ไม่มี "จำนวนที่ทำ" · นับบั้ง 1 ครั้งเมื่อของครบตามใบบั้ง (คิดฝั่ง server · หน้างานไม่เห็น)
  v_pack := (v_pm.kind = 'package');
  if v_pack then v_pq := 0; end if;

  -- ลูก: ตรวจทั้งชุดก่อนเขียน (พลาดตัวเดียว = ไม่บันทึกทั้งรอบ) · QR เดียวกันหลายแถว = รวมจำนวน
  v_allowed := case v_pm.kind when 'subassembly' then array['part', 'subassembly']
                               when 'package' then array['part', 'subassembly', 'panel', 'package']   -- บั้ง: ของทุกชนิด + บั้งซ้อน (รอบ 26)
                               else array['subassembly', 'part'] end;
  for v_e in select value from jsonb_array_elements(case when jsonb_typeof(p_children) = 'array' then p_children else '[]'::jsonb end) loop
    v_qr := btrim(coalesce(case when jsonb_typeof(v_e) = 'string' then v_e #>> '{}' else v_e->>'qr' end, ''));
    if v_qr = '' then continue; end if;
    v_q := 1;
    if jsonb_typeof(v_e) = 'object' then
      begin v_q := floor((v_e->>'qty')::numeric)::integer; exception when others then v_q := 1; end;
    end if;
    v_q := greatest(1, least(coalesce(v_q, 1), 100000));
    select * into v_cu from public.part_units where qr_code = v_qr limit 1;
    if v_cu.id is null then return jsonb_build_object('ok', false, 'reason', 'child_not_found', 'qr', v_qr); end if;
    if v_cu.id = v_u.id then return jsonb_build_object('ok', false, 'reason', 'child_is_parent', 'qr', v_qr); end if;
    select coalesce(kind, 'part'), part_no into v_ckind, v_cpno from public.part_master where id = v_cu.part_master_id;
    if not (coalesce(v_ckind, 'part') = any (v_allowed)) then
      return jsonb_build_object('ok', false, 'reason', 'bad_child_kind', 'qr', v_qr, 'kind', v_ckind);
    end if;
    v_i := array_position(v_ids, v_cu.id);
    if v_i is null then
      v_ids := v_ids || v_cu.id; v_qtys := v_qtys || v_q; v_pnos := v_pnos || v_cpno; v_qrs := v_qrs || v_qr; v_ok := v_ok || true;
    else
      v_qtys[v_i] := least(v_qtys[v_i] + v_q, 1000000);
    end if;
    if coalesce(array_length(v_ids, 1), 0) > 500 then return jsonb_build_object('ok', false, 'reason', 'too_many'); end if;
  end loop;
  if coalesce(array_length(v_ids, 1), 0) = 0 and v_pq = 0 then
    return jsonb_build_object('ok', false, 'reason', 'nothing');
  end if;

  -- ★ 2026-12-14 ล็อกบั้งแม่ + ลูกทุกตัว ตามลำดับคีย์ (เดิมล็อกแค่แม่ หลังตรวจเสร็จ) · ตรวจที่เหลือหลังได้ล็อก
  perform public._asm_lock_units(v_ids || v_u.id);
  if p_client_id is not null then   -- อีกคำขอ client_id เดียวกันเสร็จไปตอนเรารอล็อก
    select id into v_batch from public.assembly_batches where client_id = p_client_id;
    if v_batch is not null then return jsonb_build_object('ok', true, 'deduped', true, 'batch_id', v_batch, 'complete', true); end if;
  end if;

  for v_i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    -- ★ รอบ 26: บั้งซ้อน — บั้งลูกต้องไม่มีบั้งแม่อยู่ข้างใน (ทุกชั้น · กันวน A ⊂ B ⊂ A) · ตรวจหลังล็อก
    if exists (select 1 from public.part_units pu join public.part_master pm on pm.id = pu.part_master_id
                where pu.id = v_ids[v_i] and pm.kind = 'package')
       and exists (
         with recursive d(id, depth) as (
           select v_ids[v_i], 0
           union
           select l.child_unit_id, d.depth + 1 from public.assembly_links l join d on l.parent_unit_id = d.id where d.depth < 30)
         select 1 from d where d.id = v_u.id) then
      return jsonb_build_object('ok', false, 'reason', 'cycle', 'qr', v_qrs[v_i]);
    end if;

    -- ★ 2026-12-14 โควตาบั้ง (#4)
    if v_pack then
      select pu.release_id, r.label_scope, r.qty into v_crel, v_scope, v_lotq
        from public.part_units pu left join public.releases r on r.id = pu.release_id where pu.id = v_ids[v_i];
      v_c := null;
      -- ป้ายใบละชิ้น: อยู่ได้บั้งเดียว 1 ชิ้น
      if v_scope = 'unit' then
        select coalesce(sum(greatest(l.qty, 1)), 0)::int into v_used
          from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
          join public.part_master pm on pm.id = p.part_master_id
         where l.child_unit_id = v_ids[v_i] and pm.kind = 'package';
        if v_used + v_qtys[v_i] > 1 then
          v_c := jsonb_build_object('reason', case when v_used > 0 and exists (
                   select 1 from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
                     join public.part_master pm on pm.id = p.part_master_id
                    where l.child_unit_id = v_ids[v_i] and l.parent_unit_id <> v_u.id and pm.kind = 'package')
                   then 'child_in_other_box' else 'child_over_qty' end,
                 'cap', 1, 'remain', greatest(0, 1 - v_used));
        end if;
      end if;
      -- ทั้งล็อต: ทุกป้ายรวมกันทุกบั้ง ≤ จำนวนของล็อต (รวมของที่ใส่ไปแล้วในรอบนี้)
      if v_c is null and v_crel is not null and coalesce(v_lotq, 0) > 0 then
        v_j := array_position(v_rels, v_crel);
        if v_j is null then
          v_rels := v_rels || v_crel; v_relpk := v_relpk || public._pkg_lot_packed(v_crel); v_relcap := v_relcap || v_lotq;
          v_j := array_length(v_rels, 1);
        end if;
        if v_relpk[v_j] + v_qtys[v_i] > v_relcap[v_j] then
          v_c := jsonb_build_object('reason', case when v_relpk[v_j] >= v_relcap[v_j] and exists (
                   select 1 from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
                     join public.part_master pm on pm.id = p.part_master_id
                    where l.child_unit_id = v_ids[v_i] and l.parent_unit_id <> v_u.id and pm.kind = 'package')
                   then 'child_in_other_box' else 'child_over_qty' end,
                 'lot_qty', v_relcap[v_j], 'lot_packed', v_relpk[v_j], 'remain', greatest(0, v_relcap[v_j] - v_relpk[v_j]));
        else
          v_relpk[v_j] := v_relpk[v_j] + v_qtys[v_i];
        end if;
      end if;
      if v_c is not null then
        v_ok[v_i] := false;
        v_conf := v_conf || jsonb_build_array(v_c || jsonb_build_object(
          'qr', v_qrs[v_i], 'part_no', v_pnos[v_i], 'qty', v_qtys[v_i], 'holders', public._pkg_holders(v_ids[v_i])));
      end if;
    end if;
  end loop;

  if jsonb_array_length(v_conf) > 0 then
    if not coalesce(p_partial, false) then   -- ออนไลน์: ไม่บันทึกทั้งรอบ · หน้าเครื่องเห็นทุกตัวที่ชน
      return jsonb_build_object('ok', false, 'reason', v_conf->0->>'reason', 'qr', v_conf->0->>'qr',
                                'part_no', v_conf->0->>'part_no', 'box', v_pm.part_no, 'conflicts', v_conf);
    end if;
    -- คิวออฟไลน์: ตัวที่ชนลงรายการให้ออฟฟิศ (transaction เดียวกับที่บันทึกตัวอื่น)
    select m.code into v_mc from public.machines m where m.id = v_emp.machine_id;
    for v_c in select value from jsonb_array_elements(v_conf) loop
      insert into public.sync_dead_letter(qid, machine_id, machine_code, employee_id, actor_code, kind, qr, detail, reason, client_ts)
        values (coalesce(p_client_id::text, gen_random_uuid()::text) || ':' || (v_c->>'qr'), v_emp.machine_id, v_mc, v_emp.id, v_emp.code,
                'qr', v_c->>'qr',
                v_c || jsonb_build_object('type', 'pack_conflict', 'parent_qr', v_u.qr_code, 'box', v_pm.part_no,
                                          'client_id', p_client_id, 'recorded_at', v_when),
                v_c->>'reason', v_when)
        on conflict (qid) do nothing;
    end loop;
    select count(*) into v_n from unnest(v_ok) x where x;
    if v_n = 0 and v_pq = 0 then
      return jsonb_build_object('ok', false, 'reason', v_conf->0->>'reason', 'reported', true, 'box', v_pm.part_no, 'conflicts', v_conf);
    end if;
  end if;

  select m.code, m.name into v_mc, v_mn from public.machines m where m.id = v_emp.machine_id;
  insert into public.assembly_batches(client_id, parent_unit_id, kind, parent_qty, machine_id, machine_code, machine_name,
                                      employee_id, employee_code, employee_name, operation_id, op_name, op_type, recorded_at)
    values (p_client_id, v_u.id, 'add', v_pq, v_emp.machine_id, v_mc, v_mn,
            v_emp.id, v_emp.code, v_emp.name, v_op, v_op_name, v_op_type, v_when)
    on conflict (client_id) do nothing
    returning id into v_batch;
  if v_batch is null then   -- อีกเครื่อง/อีกคำขอบันทึก client_id นี้ไปก่อนหน้าเสี้ยววินาที
    return jsonb_build_object('ok', true, 'deduped', true, 'complete', true);
  end if;

  v_n := 0;
  for v_i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    if not v_ok[v_i] then continue; end if;
    v_n := v_n + 1;
    insert into public.assembly_batch_items(batch_id, child_unit_id, child_part_no, qty)
      values (v_batch, v_ids[v_i], v_pnos[v_i], v_qtys[v_i]);
    -- ของที่อยู่ในเบอร์แม่ (ที่รายงาน/ตรวจงานประกอบอ่าน) — มีแล้วบวกจำนวน · ยังไม่มีเพิ่มแถว
    update public.assembly_links set qty = coalesce(qty, 1) + v_qtys[v_i]
     where parent_unit_id = v_u.id and child_unit_id = v_ids[v_i];
    if not found then
      insert into public.assembly_links(parent_unit_id, child_unit_id, qty) values (v_u.id, v_ids[v_i], v_qtys[v_i]);
    end if;
  end loop;

  -- ยอดผลิตรอบนี้ (ขั้นตอนของสเตชัน: ประกอบ / แผง / ติดกระจก) → รายงาน · TV · รายงานประจำวัน
  if v_pq > 0 then
    insert into public.machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id,
                                       quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at)
      values (v_emp.machine_id, v_op, v_u.part_master_id, v_u.release_id, v_u.id,
              v_pq, null, 0, 0, 'finished', v_emp.id, v_batch, v_when);
    if coalesce(v_op_type, '') <> 'glazing' and v_u.status is distinct from 'finished' then
      update public.part_units set status = 'finished' where id = v_u.id;
    end if;
  end if;

  -- ★ รอบ 25: บั้งครบตามใบ (ทุกเบอร์ในใบ ≥ จำนวน) ครั้งแรก → นับเป็นงานแพ็กของสเตชัน 1 บั้ง + สถานะ finished
  --   ใช้ get_assembly_state ตัวจริง (ใบบั้ง + ของที่ใส่แล้ว) · ของเกิน/ไม่อยู่ในใบ ไม่ทำให้ "ไม่ครบ" (หลังบ้านตรวจเอง)
  if v_pack and not exists (select 1 from public.machine_records where part_unit_id = v_u.id and status = 'finished') then
    v_st := public.get_assembly_state(v_u.qr_code);
    if coalesce((v_st->>'ok')::boolean, false) and jsonb_array_length(coalesce(v_st->'bom', '[]'::jsonb)) > 0 then
      select coalesce(bool_and(coalesce(h.q, 0) >= greatest(1, coalesce(nullif(b->>'qty', '')::numeric, 1))), false)
        into v_done
        from jsonb_array_elements(v_st->'bom') b
        left join lateral (
          select sum(greatest(1, coalesce(nullif(i->>'qty', '')::numeric, 1))) as q
            from jsonb_array_elements(coalesce(v_st->'installed', '[]'::jsonb)) i
           where i->>'child_pm_id' = b->>'child_pm_id') h on true;
      if v_done then
        insert into public.machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id,
                                           quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at)
          values (v_emp.machine_id, v_op, v_u.part_master_id, v_u.release_id, v_u.id,
                  1, null, 0, 0, 'finished', v_emp.id, v_batch, v_when);
        if v_u.status is distinct from 'finished' then
          update public.part_units set status = 'finished' where id = v_u.id;
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'complete', true, 'bunk_complete', v_done, 'batch_id', v_batch,
    'added', v_n, 'parent_qty', v_pq,
    'made_qty', public._asm_made_qty(v_u.id),
    'glazed_qty', (select coalesce(sum(mr.quantity), 0) from public.machine_records mr
                     join public.operations o on o.id = mr.operation_id
                    where mr.part_unit_id = v_u.id and o.op_type = 'glazing'))
    || case when jsonb_array_length(v_conf) > 0 then jsonb_build_object('conflicts', v_conf, 'reported', true) else '{}'::jsonb end;
end;
$function$;

-- เอาลูกออกจากเบอร์แม่ (✕ หน้าเครื่อง) — ล็อกแม่ + ลูก ลำดับเดียวกับตอนใส่ (โควตาคืนพร้อมกันกับคนที่รอใส่)
create or replace function public.remove_assembly_child(p_token text, p_parent_unit_id uuid, p_child_unit_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_emp public.employees; v_del int;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  perform public._asm_lock_units(array[p_parent_unit_id, p_child_unit_id]);
  delete from public.assembly_links
    where parent_unit_id = p_parent_unit_id and child_unit_id = p_child_unit_id;
  get diagnostics v_del = row_count;
  return jsonb_build_object('ok', true, 'removed', v_del);
end $function$;

-- ชิ้นที่ชนตอนซิงค์ (ยังไม่จัดการ) — ให้หน้า Packing ของออฟฟิศเห็น (การ์ด "งานค้างซิงค์" เดิมเห็นเฉพาะ Admin)
create or replace function public.list_pack_conflicts(p_token uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(to_jsonb(t) order by t.reported_at desc)
      from (select id, reported_at, client_ts, machine_code, actor_code, qr, reason, detail
              from public.sync_dead_letter
             where resolved_at is null and detail->>'type' = 'pack_conflict'
             order by reported_at desc limit 200) t), '[]'::jsonb);
end $$;
revoke all on function public.list_pack_conflicts(uuid) from public;
grant execute on function public.list_pack_conflicts(uuid) to anon, authenticated, service_role;

revoke all on function public._pkg_lot_packed(uuid) from public, anon, authenticated;
revoke all on function public._pkg_holders(uuid) from public, anon, authenticated;
revoke all on function public._asm_lock_units(uuid[]) from public, anon, authenticated;
grant execute on function public.record_assembly_batch(text, text, integer, jsonb, uuid, uuid, timestamp with time zone, boolean) to anon, authenticated, service_role;
grant execute on function public.remove_assembly_child(text, uuid, uuid) to anon, authenticated, service_role;
;

-- ═══ 38/47  migration-scan-dup-2026-12-15.sql  (md5 0d169353) ═══
-- ═══════════════════════════════════════════════════════════
-- 2026-12-15  กันสแกนจบงานซ้ำ 2 เครื่อง (open-questions #5 · ชุด go-live-3 · ไฟล์ที่ 38)
--   เดิม: record_machine_work กันซ้ำแค่ client_id เดียวกัน · คนละเครื่องสแกนป้ายเดียวกัน ขั้นตอนเดียวกัน = นับ 2 ครั้ง
--         (หน้าเครื่องเตือนจากข้อมูลตอนสแกน → บันทึกพร้อมกัน / ออฟไลน์ หลุด)
--   แก้ (ผู้ใช้อนุมัติ 2026-12-15 · D1–D4 = ก):
--     1) record_machine_work + p_queued (ค่าเริ่ม false · เว็บ go-live-sec-1 ที่ไม่ส่งยังเรียกได้) → ลบตัวเดิม 9 พารามิเตอร์ (ไม่เหลือ overload)
--        กฎกันซ้ำตรวจหลัง advisory lock (release + ขั้นตอน) ตัวเดิม · รายละเอียดในตัวฟังก์ชัน
--     2) ออนไลน์: ไม่บันทึก · คืน ok:false + เหตุผล + เครื่อง / เวลาที่บันทึกไปก่อน
--        คิวออฟไลน์ (p_queued): ลง sync_dead_letter (detail.type = 'scan_conflict' · qid = client_id:scan) ใน transaction เดียวกัน
--        คืน reported: true → เครื่องเอาออกจากคิว (ไม่ค้าง ไม่วนส่ง) · ส่ง client_id เดิมซ้ำ = ตอบ reported เดิม
--     3) list_pack_conflicts + p_type (ค่าเริ่ม 'pack_conflict') — แถบเดียวกับ #4 ใช้ได้ทั้งชนตอนแพ็ก / ชนตอนสแกน
--     4) station_progress + unit_holder / label_scope (หน้าเครื่องเตือนตั้งแต่สแกนรอบ 1 · แค่เพิ่มฟิลด์)
--   ข้อมูลเก่า: ไม่แก้แถวเดิม ไม่เพิ่ม unique index (สำเนาข้อมูลจริง: คู่ป้าย + ขั้นตอนซ้ำเดิม 9 คู่ / 11 แถว ปล่อยไว้ · D4)
--   ถอยฐาน: rollback-scan-dup.sql (ดู GO-LIVE-LOCAL.md) · หลังชุด 3 go-live-2-check จะไม่เจอ record_machine_work ตัวเดิม
--     = ชุด 3 แทนแล้ว (go-live-3-check ตรวจ gone_fn + ตัวใหม่)
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ═══════════════════════════════════════════════════════════

drop function if exists public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid);

create or replace function public.record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid DEFAULT NULL::uuid, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_operation_id uuid DEFAULT NULL::uuid, p_queued boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp   public.employees;
  v_unit  public.part_units;
  v_pm    public.part_master;
  v_rel   public.releases;
  v_cq    public.release_cancelled_qr;
  v_wpp   numeric;
  v_id    uuid;
  v_op    uuid;
  v_has_caps boolean;
  v_when  timestamptz := coalesce(p_recorded_at, now());
  v_daily jsonb;
  v_row   jsonb;
  v_process_cum numeric;
  v_lock_key   text;
  v_today date;
  -- ★ 2026-12-15 #5 กันสแกนจบงานซ้ำ
  v_scope   text;
  v_done    numeric;
  v_first   public.machine_records;
  v_closing boolean := false;
  v_qty     integer;
  v_reason  text;
  v_holder  jsonb;
  v_hm      text;
  v_msg     text;
  v_conf    jsonb;
  v_dl      public.sync_dead_letter;
  v_mc      text;
  v_opn     text;
begin
  -- กันเวลาเครื่องผิด: อนาคตเกิน 5 นาที หรืออดีตเกิน 30 วัน = เชื่อไม่ได้ → ใช้ now()
  if v_when > now() + interval '5 minutes' or v_when < now() - interval '30 days' then
    v_when := now();
  end if;
  v_today := (v_when at time zone 'Asia/Bangkok')::date;
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- ยอมรับจำนวน 0 (ขั้นตอนที่ติ๊กร่วม co-tick) · ยังกัน null และจำนวนติดลบ
  if p_quantity is null or p_quantity < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_quantity'); end if;
  if p_status not in ('finished','inprocess') then return jsonb_build_object('ok', false, 'reason', 'bad_status'); end if;

  -- เลือกขั้นตอนที่จะบันทึก
  if p_operation_id is not null then
    select exists(select 1 from public.machine_operations where machine_id = v_emp.machine_id) into v_has_caps;
    if v_has_caps then
      perform 1 from public.machine_operations
        where machine_id = v_emp.machine_id and operation_id = p_operation_id;
      if not found then return jsonb_build_object('ok', false, 'reason', 'machine_cannot'); end if;
    end if;
    v_op := p_operation_id;
  else
    v_op := v_emp.operation_id;
  end if;

  -- กันข้อมูลซ้ำ (idempotency) — งานที่บันทึกไปแล้ว ยังซิงค์ซ้ำได้
  if p_client_id is not null then
    perform 1 from public.machine_records where client_id = p_client_id limit 1;
    if found then return jsonb_build_object('ok', true, 'deduped', true); end if;
  end if;

  -- ★ 2026-12-15 #5: ซิงค์จากคิวซ้ำ (คำตอบรอบก่อนหายระหว่างทาง) หลังลงรายการชนให้ออฟฟิศแล้ว
  --   → ตอบแบบเดิม (reported) ทุกครั้ง · ไม่ลงซ้ำ · เครื่องเอางานออกจากคิวได้แน่นอน
  if coalesce(p_queued, false) and p_client_id is not null then
    select * into v_dl from public.sync_dead_letter where qid = p_client_id::text || ':scan';
    if v_dl.id is not null then
      return jsonb_build_object('ok', false, 'reason', v_dl.reason, 'reported', true, 'replayed', true,
                                'qr', v_dl.qr, 'message', v_dl.detail->>'message',
                                'conflicts', jsonb_build_array(v_dl.detail || jsonb_build_object('reason', v_dl.reason)));
    end if;
  end if;

  select * into v_unit from public.part_units where qr_code = btrim(p_qr) limit 1;
  if v_unit.id is null then
    -- ★ M1: QR ที่ถูกยกเลิกใน Modify → บอกให้ชัด (คิวออฟไลน์เข้า "งานค้างซิงค์" พร้อมเหตุผลนี้)
    select * into v_cq from public.release_cancelled_qr where qr_code = btrim(p_qr);
    if v_cq.qr_code is not null then
      return jsonb_build_object('ok', false, 'reason', 'qr_cancelled', 'version', v_cq.version, 'part_no', v_cq.part_no,
                                'message', format('QR นี้ถูกยกเลิกใน %s (%s) — ไม่ต้องทำชิ้นนี้ · แจ้งออฟฟิศถ้าทำไปแล้ว', v_cq.version, v_cq.why));
    end if;
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select * into v_pm from public.part_master where id = v_unit.part_master_id;

  -- กันบันทึกเข้าโปรเจกต์ที่ "ปิดแล้ว"
  if exists (select 1 from public.projects pj where pj.id = v_pm.project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;

  -- ★ 2026-11-18 sim-test SIM4: แผง / แพ็ก บันทึกที่เครื่องงานตัด-เจาะ (ขั้นตอนชนิด machining) ไม่ได้ — ต้องทำที่สเตชันแผง / แพ็ก
  --   (เดิมสแกน QR แผงบนเครื่องตัดแล้วบันทึกเป็นงาน "ตัด" ได้ ยอดปนกับสเตชันแผง) · พาร์ท / ซับ ไม่เปลี่ยน
  if coalesce(v_pm.kind, 'part') in ('panel', 'package')
     and exists (select 1 from public.operations o where o.id = v_op and coalesce(o.op_type, 'machining') = 'machining') then
    return jsonb_build_object('ok', false, 'reason', 'wrong_station', 'part_no', v_pm.part_no, 'kind', v_pm.kind,
                              'message', format('%s เป็น%s — บันทึกที่เครื่องนี้ไม่ได้ · ใช้สเตชัน%s', v_pm.part_no,
                                                case v_pm.kind when 'panel' then 'แผง' else 'แพ็ก' end, case v_pm.kind when 'panel' then 'แผง' else 'แพ็ก' end));
  end if;

  -- ★ M2: Part ถูกยกเลิกใน Modify → ไม่รับงานเพิ่ม
  select * into v_rel from public.releases where id = v_unit.release_id;
  if v_rel.mod_cancelled_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version, 'part_no', v_pm.part_no,
                              'message', format('%s ถูกยกเลิกใน %s — หยุดทำ · บันทึกไม่ได้', v_pm.part_no, coalesce(v_rel.mod_version, 'Modify')));
  end if;

  -- advisory lock ต่อ (release + ขั้นตอน) — สแกนงานเดียวกันเข้าคิวทีละเครื่อง
  v_lock_key := coalesce(v_unit.release_id, v_unit.part_master_id)::text || ':' || coalesce(v_op::text, '');
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));

  -- ★ 2026-12-15 #5: client_id เดียวกันส่งมาพร้อมกัน (คิวส่งซ้ำ / ลองใหม่ระหว่างตัวแรกยังไม่ commit) ผ่านด่านกันซ้ำข้างบนมาได้
  --   → ตรวจอีกรอบหลังได้ล็อก (ตัวแรก commit แล้ว) · ต้องตอบ deduped / reported เดิม — ไม่ใช่ "สแกนซ้ำ" (ไม่งั้นลงรายการชนผิด)
  if p_client_id is not null then
    perform 1 from public.machine_records where client_id = p_client_id limit 1;
    if found then return jsonb_build_object('ok', true, 'deduped', true); end if;
    if coalesce(p_queued, false) then
      select * into v_dl from public.sync_dead_letter where qid = p_client_id::text || ':scan';
      if v_dl.id is not null then
        return jsonb_build_object('ok', false, 'reason', v_dl.reason, 'reported', true, 'replayed', true,
                                  'qr', v_dl.qr, 'message', v_dl.detail->>'message',
                                  'conflicts', jsonb_build_array(v_dl.detail || jsonb_build_object('reason', v_dl.reason)));
      end if;
    end if;
  end if;

  -- ★ 2026-12-15 #5 กันสแกนจบงานซ้ำ (ป้าย + ขั้นตอนเดียวกัน) — ตรวจหลังได้ล็อกข้างบน
  --   (2 เครื่องบันทึกพร้อมกัน: เครื่องที่ 2 รอเครื่องแรก commit แล้วเห็นแถวของเครื่องแรก · ล็อกตัวเดียวต่อครั้ง = ไม่มี deadlock)
  --   ป้ายใบละชิ้น (label_scope 'unit')   : ครั้งละ 1 ชิ้น · ป้าย + ขั้นตอน บันทึกได้ครั้งเดียว (ทุกเครื่อง)
  --   ป้ายรวมล็อต (label_scope 'lot')     : ยอดสะสมของล็อตในขั้นตอนนี้ + ครั้งนี้ ≤ releases.qty ตั้งแต่ครั้งแรก
  --   ป้ายเก่าไม่ระบุชนิด (label_scope ว่าง): ป้ายนี้เคยบันทึกขั้นตอนนี้แล้ว และยอดจะเกินจำนวนสั่ง → ไม่รับ
  --                                        (ป้ายใหม่เกินจำนวน = สแปร์ ยังรับ · ตกลงไว้ 2026-12-10)
  --   ปิดงาน In Process → Finished (เครื่องเดิม · ก่อนหน้าเป็น In Process จริง · ยังไม่มี Finished): รับ แต่นับเฉพาะชิ้นที่ยังขาด
  --     ป้ายใบละชิ้น = ป้ายนับไปแล้วตอน In Process → นับ 0 · ล็อต / ป้ายเก่า = ไม่เกินจำนวนสั่ง → ไม่นับเบิ้ล
  --   จำนวน 0 (ขั้นตอนที่ติ๊กร่วม) ไม่ตรวจ · แถวเก่าไม่แตะ
  v_qty := p_quantity;
  if p_quantity > 0 then
    -- อ่านรีลีสใหม่หลังได้ล็อก (จำนวนสั่ง / ชนิดป้าย / เวลาเพิ่มจำนวน ที่ Modify เพิ่งเปลี่ยน ต้องเป็นค่าล่าสุด)
    if v_unit.release_id is not null then select * into v_rel from public.releases where id = v_unit.release_id; end if;
    v_scope := v_rel.label_scope;
    select coalesce(sum(mr.quantity), 0) into v_done
      from public.machine_records mr
     where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
       and mr.operation_id is not distinct from v_op;
    select mr.* into v_first
      from public.machine_records mr
     where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op and mr.quantity > 0
     order by mr.recorded_at, mr.inserted_at
     limit 1;
    if p_status = 'finished' then
      if v_scope = 'unit' then
        v_closing := exists (select 1 from public.machine_records mr
                              where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op
                                and mr.machine_id = v_emp.machine_id and mr.status = 'inprocess' and mr.quantity > 0)
                 and not exists (select 1 from public.machine_records mr
                                  where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op
                                    and (mr.status = 'finished' or (mr.machine_id is distinct from v_emp.machine_id and mr.quantity > 0)));
      else
        v_closing := exists (select 1 from public.machine_records mr
                              where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
                                and mr.operation_id is not distinct from v_op
                                and mr.machine_id = v_emp.machine_id and mr.status = 'inprocess' and mr.quantity > 0)
                 and not exists (select 1 from public.machine_records mr
                                  where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
                                    and mr.operation_id is not distinct from v_op
                                    and mr.machine_id = v_emp.machine_id and mr.status = 'finished'
                                    and (v_rel.mod_qty_at is null or mr.recorded_at >= v_rel.mod_qty_at));
      end if;
    end if;

    if v_scope = 'unit' then
      if p_quantity > 1 then v_reason := 'unit_qty';
      elsif v_first.id is not null then
        if v_closing then v_qty := 0; else v_reason := 'already_recorded'; end if;
      end if;
    elsif v_closing then
      if v_rel.qty is not null then v_qty := least(p_quantity, greatest(v_rel.qty - v_done, 0)::int); end if;
    elsif v_scope = 'lot' then
      if v_rel.qty is not null and v_done + p_quantity > v_rel.qty then v_reason := 'over_lot'; end if;
    elsif v_first.id is not null and v_rel.qty is not null and v_done + p_quantity > v_rel.qty then
      v_reason := 'already_recorded';
    end if;

    if v_reason is not null then
      if v_first.id is not null then
        select m.code into v_hm from public.machines m where m.id = v_first.machine_id;
        v_holder := jsonb_build_object('machine', v_hm, 'at', v_first.recorded_at, 'qty', v_first.quantity, 'status', v_first.status);
      end if;
      v_msg := case v_reason
        when 'unit_qty' then format('%s: ป้ายใบละชิ้น บันทึกได้ครั้งละ 1 ชิ้น — สแกนทีละป้าย', v_pm.part_no)
        when 'over_lot' then format('%s: ล็อตนี้ทำขั้นตอนนี้แล้ว %s/%s — ครั้งนี้ %s ชิ้นจะเกินจำนวนของล็อต · ไม่บันทึก',
                                    v_pm.part_no, v_done, v_rel.qty, p_quantity)
        else format('%s: ป้ายนี้บันทึกขั้นตอนนี้ไปแล้ว — เครื่อง %s เวลา %s (%s ชิ้น) · ยอด %s/%s · ไม่บันทึกซ้ำ',
                    v_pm.part_no, coalesce(v_hm, '-'), to_char(v_first.recorded_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'),
                    v_first.quantity, v_done, coalesce(v_rel.qty::text, '-'))
      end;
      v_conf := jsonb_build_object('qr', btrim(p_qr), 'part_no', v_pm.part_no, 'reason', v_reason, 'qty', p_quantity,
                                   'done', v_done, 'total', v_rel.qty, 'scope', v_scope,
                                   'holders', case when v_holder is null then '[]'::jsonb else jsonb_build_array(v_holder) end);
      if not coalesce(p_queued, false) then   -- ออนไลน์: แจ้งหน้าเครื่องทันที ไม่บันทึก
        return v_conf || jsonb_build_object('ok', false, 'message', v_msg, 'holder', v_holder);
      end if;
      -- คิวออฟไลน์: ลงรายการให้ออฟฟิศ (transaction เดียวกัน) แล้วตอบ reported → เครื่องเอาออกจากคิว ไม่วนส่งซ้ำ
      select m.code into v_mc from public.machines m where m.id = v_emp.machine_id;
      select o.name into v_opn from public.operations o where o.id = v_op;
      insert into public.sync_dead_letter(qid, machine_id, machine_code, employee_id, actor_code, kind, qr, detail, reason, client_ts)
        values (coalesce(p_client_id::text, gen_random_uuid()::text) || ':scan', v_emp.machine_id, v_mc, v_emp.id, v_emp.code,
                'machine_work', btrim(p_qr),
                v_conf || jsonb_build_object('type', 'scan_conflict', 'message', v_msg, 'status', p_status,
                                             'operation_id', v_op, 'op_name', v_opn, 'release_order', v_rel.release_order,
                                             'client_id', p_client_id, 'recorded_at', v_when),
                v_reason, v_when)
        on conflict (qid) do nothing;
      return jsonb_build_object('ok', false, 'reason', v_reason, 'reported', true, 'qr', btrim(p_qr), 'message', v_msg,
                                'conflicts', jsonb_build_array(v_conf));
    end if;
  end if;

  v_wpp := coalesce(v_unit.weight, v_pm.unit_weight, 0);

  insert into public.machine_records(
    machine_id, operation_id, part_master_id, release_id, part_unit_id,
    quantity, material_length_mm, weight, process_seconds, status, employee_id,
    client_id, recorded_at
  ) values (
    v_emp.machine_id, v_op, v_unit.part_master_id, v_unit.release_id, v_unit.id,
    v_qty, p_material_length, round(v_qty * v_wpp, 3), coalesce(p_process_seconds,0), p_status, v_emp.id,
    p_client_id, v_when
  )
  on conflict (client_id) where client_id is not null do nothing
  returning id into v_id;

  if v_id is null then return jsonb_build_object('ok', true, 'deduped', true); end if;

  select jsonb_build_object(
           'quantity',        coalesce(sum(quantity), 0),
           'weight',          coalesce(sum(weight), 0),
           'process_seconds', coalesce(sum(process_seconds), 0))
    into v_daily
  from public.machine_records
  where machine_id = v_emp.machine_id
    and (recorded_at at time zone 'Asia/Bangkok')::date = v_today;

  select coalesce(sum(quantity), 0) into v_process_cum
  from public.machine_records
  where coalesce(release_id, part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
    and operation_id = v_op
    and recorded_at <= v_when;

  with rows as (
    select mr.*,
           row_number() over (order by mr.recorded_at) as item,
           coalesce(mr.snap_part_no, pm.part_no) as part_no,          -- ★ M3: ค่าที่แช่แข็งไว้ตอนบันทึก
           coalesce(mr.snap_mdf_no, pm.mdf_no)   as mdf_no,
           pm.rev,
           coalesce(mr.snap_inv, pm.material, pm.inventory_code) as inventory_code,
           pm.unit_weight,
           coalesce(pu.length_mm, pm.default_length_mm) as part_length_mm,
           op.seq as op_seq, rel.release_order,
           coalesce(mr.snap_req, rel.qty) as req
    from public.machine_records mr
    left join public.part_master pm on pm.id = mr.part_master_id
    left join public.part_units  pu on pu.id = mr.part_unit_id
    left join public.operations  op on op.id = mr.operation_id
    left join public.releases    rel on rel.id = mr.release_id
    where mr.machine_id = v_emp.machine_id
      and (mr.recorded_at at time zone 'Asia/Bangkok')::date = v_today
  )
  select jsonb_build_object(
           'id', id, 'item', item, 'mdf_no', mdf_no, 'rel_no', release_order,
           'part_no', part_no, 'rev', rev, 'qty', quantity, 'req', req,
           'process_cum', v_process_cum,
           'balance', case when req is not null then v_process_cum - req else null end,
           'length_mm', part_length_mm, 'weight', unit_weight,
           'materials_length', material_length_mm, 'inventory_code', inventory_code,
           'process_seconds', process_seconds, 'status', status, 'status_seq', op_seq)
    into v_row
  from rows where id = v_id;

  return jsonb_build_object('ok', true, 'row', v_row, 'daily', v_daily, 'counted', v_qty, 'entered', p_quantity);
end;
$function$;

create or replace function public.station_progress(p_release_id uuid, p_operation_id uuid, p_machine_id uuid DEFAULT NULL::uuid, p_part_unit_id uuid DEFAULT NULL::uuid, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    -- ★ 2026-12-15 #5: ป้ายนี้ใครบันทึกขั้นตอนนี้ก่อน (เครื่อง / เวลา / จำนวน / สถานะ) + ชนิดป้าย ของ release
    'unit_holder', case when p_part_unit_id is null or p_operation_id is null then null else
                     (select jsonb_build_object('machine', m.code, 'machine_id', mr.machine_id, 'at', mr.recorded_at, 'qty', mr.quantity, 'status', mr.status)
                        from public.machine_records mr left join public.machines m on m.id = mr.machine_id
                       where mr.part_unit_id = p_part_unit_id and mr.operation_id = p_operation_id and mr.quantity > 0
                       order by mr.recorded_at, mr.inserted_at limit 1) end,
    'label_scope', (select r.label_scope from public.releases r where r.id = p_release_id),
    'done', coalesce((select sum(mr.quantity) from public.machine_records mr
                       where coalesce(mr.release_id, mr.part_master_id) = p_release_id
                         and mr.release_id = p_release_id
                         and (p_operation_id is null or mr.operation_id = p_operation_id)), 0),
    'unit_op_count', case when p_part_unit_id is null or p_operation_id is null then 0 else
                       (select count(*) from public.machine_records mr
                         where mr.part_unit_id = p_part_unit_id and mr.operation_id = p_operation_id) end,
    'finished_exists', case when p_machine_id is null or p_operation_id is null then false else
                       exists (select 1 from public.machine_records mr
                                where coalesce(mr.release_id, mr.part_master_id) = p_release_id
                                  and mr.release_id = p_release_id and mr.operation_id = p_operation_id
                                  and mr.machine_id = p_machine_id and mr.status = 'finished'
                                  and (p_since is null or mr.recorded_at >= p_since)) end,
    'inprocess_exists', case when p_machine_id is null or p_operation_id is null then false else
                       exists (select 1 from public.machine_records mr
                                where coalesce(mr.release_id, mr.part_master_id) = p_release_id
                                  and mr.release_id = p_release_id and mr.operation_id = p_operation_id
                                  and mr.machine_id = p_machine_id and mr.status = 'inprocess') end);
$function$;

drop function if exists public.list_pack_conflicts(uuid);
create or replace function public.list_pack_conflicts(p_token uuid, p_type text default 'pack_conflict')
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(to_jsonb(t) order by t.reported_at desc)
      from (select id, reported_at, client_ts, machine_code, actor_code, qr, reason, detail
              from public.sync_dead_letter
             where resolved_at is null and detail->>'type' = coalesce(p_type, 'pack_conflict')
             order by reported_at desc limit 200) t), '[]'::jsonb);
end $function$;

revoke all on function public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid, boolean) from public;
grant execute on function public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid, boolean) to anon, authenticated, service_role;
revoke all on function public.list_pack_conflicts(uuid, text) from public;
grant execute on function public.list_pack_conflicts(uuid, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
;

-- ═══ 39/47  migration-bom-history-2026-12-15.sql  (md5 afe64eb3) ═══
-- ═══════════════════════════════════════════════════════════
-- 2026-12-15  ประวัติแก้ BOM แบบ "ก่อน → หลัง" (open-questions #2 · ชุด go-live-3 · ไฟล์ที่ 39)
--   เดิม: กด "บันทึก BOM" มีแค่ audit ฝั่งเว็บ (set_bom: เหลือลูกกี่ตัว รวมกี่ชิ้น) — ไม่รู้ว่าลูกตัวไหนเพิ่ม / เอาออก / แก้จำนวนจากเท่าไร
--   แก้ (ผู้ใช้อนุมัติแผน 2026-12-15 · D1–D5 = ก.):
--     1) ตาราง bom_history — 1 แถว = ลูก 1 ตัวที่เปลี่ยนจริง (add / remove / qty · ก่อน → หลัง) · การบันทึก 1 ครั้ง = save_id เดียวกัน
--        เลข Part แม่ / ลูก เก็บค่า ณ ตอนบันทึก (แก้เลข Part ทีหลัง ประวัติเดิมไม่เปลี่ยน) · ผู้แก้จากตั๋ว (เว็บปลอมไม่ได้)
--     2) authz_set_bom + p_source (ค่าเริ่ม null = 'unknown' · เว็บ go-live-sec-1 ที่ไม่ส่งยังเรียกได้) → ลบตัวเดิม 3 พารามิเตอร์ (ไม่เหลือ overload)
--        ล็อกต่อ Part แม่ → อ่าน "ก่อน" → ลบ + ใส่ใหม่ (เหมือนเดิม) → อ่าน "หลัง" จากตาราง → เขียนเฉพาะลูกที่ค่าเปลี่ยน
--        กดบันทึกโดยไม่เปลี่ยนค่า = 0 แถว · เปลี่ยนแค่ลำดับ = 0 แถว (D3) · เทียบค่าที่เก็บจริง (จำนวน 0 / ว่าง ปัดเป็น 1 · ลูกซ้ำใช้ค่าสุดท้าย)
--     3) authz_bom_history — อ่านประวัติของ Part แม่ (admin / office / supervisor = คนที่แก้ BOM ได้) · ทีละ N ครั้งที่บันทึก (ไม่ตัดกลางครั้ง)
--   ขอบเขต: เฉพาะ bom_components ที่เขียนผ่าน authz_set_bom (D1) · การย้ายชิ้นในบั้งตอนแพ็ก (bunk_move_units / _pk_apply_to_bunk) ไม่บันทึก (D2)
--   ลบ Part / โปรเจกต์ = ประวัติลบตาม (FK cascade · D4) · ดูในหน้าต่าง "กำหนด BOM" (D5)
--   สิทธิ์: bom_history เปิด RLS ไม่มี policy · ไม่ให้ anon / authenticated แตะตรง — เขียนได้ทาง authz_set_bom เท่านั้น อ่านทาง authz_bom_history
--   ข้อมูลเก่า: ไม่ย้อนสร้างประวัติ ไม่แตะ BOM เดิม (ตารางเริ่มว่าง · บันทึกครั้งแรกเทียบกับ BOM ที่มีอยู่ตอนนั้น)
--   ถอยฐาน: rollback-bom-history.sql (ดู GO-LIVE-LOCAL.md) · หลังชุด 3 ไม่มี authz_set_bom ตัวเดิม = ชุด 3 แทนแล้ว (go-live-3-check: gone_fn)
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ═══════════════════════════════════════════════════════════

create table if not exists public.bom_history (
  id             bigint generated always as identity primary key,
  save_id        uuid not null,
  project_id     uuid references public.projects(id) on delete cascade,
  parent_pm_id   uuid not null references public.part_master(id) on delete cascade,
  parent_part_no text not null,
  child_pm_id    uuid,                 -- ไม่ผูก FK: ลบลูกทีหลัง ประวัติยังอยู่ (เลขลูกเก็บไว้ใน child_part_no)
  child_part_no  text,
  change         text not null check (change in ('add', 'remove', 'qty')),
  qty_before     integer,
  qty_after      integer,
  source         text not null default 'unknown'
                 check (source in ('part_master', 'bunk_import', 'release', 'plan', 'library', 'unknown')),
  actor_id       uuid,
  actor_code     text,
  actor_name     text,
  created_at     timestamptz not null default now()
);
create index if not exists bom_history_parent_id on public.bom_history (parent_pm_id, id desc);
create index if not exists bom_history_project_at on public.bom_history (project_id, created_at desc);
alter table public.bom_history enable row level security;
revoke all on table public.bom_history from anon, authenticated;

drop function if exists public.authz_set_bom(text, uuid, jsonb);

create or replace function public.authz_set_bom(p_token text, p_parent_pm_id uuid, p_components jsonb, p_source text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_emp public.employees; v_proj uuid; v_pno text; v_comp jsonb; v_child uuid; v_cproj uuid; v_seq int := 0;
        v_before jsonb; v_src text; v_save uuid := gen_random_uuid(); v_n int := 0; v_at timestamptz;
begin
  select e.* into v_emp
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.superseded_at is null
     and coalesce(s.expires_at, now() + interval '1 hour') > now() and e.active
   limit 1;
  if v_emp.id is null then raise exception 'unauthorized: invalid session'; end if;
  if v_emp.role not in ('admin','office','supervisor') then raise exception 'forbidden: office only'; end if;

  select project_id, part_no into v_proj, v_pno from public.part_master where id = p_parent_pm_id;
  if v_proj is null then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;

  -- ตรวจลูกทุกตัว: มีจริง + อยู่โปรเจกต์เดียวกัน + ไม่ใช่ตัวเอง
  for v_comp in select * from jsonb_array_elements(coalesce(p_components, '[]'::jsonb)) loop
    v_child := (v_comp->>'child_pm_id')::uuid;
    if v_child = p_parent_pm_id then return jsonb_build_object('ok', false, 'reason', 'self_component'); end if;
    select project_id into v_cproj from public.part_master where id = v_child;
    if v_cproj is null then return jsonb_build_object('ok', false, 'reason', 'child_not_found', 'child', v_child); end if;
    if v_cproj <> v_proj then return jsonb_build_object('ok', false, 'reason', 'cross_project', 'child', v_child); end if;
  end loop;

  -- ★ 2026-12-15 #2: ล็อกต่อ Part แม่ — 2 คนบันทึก BOM ตัวเดียวกันพร้อมกัน → "ก่อน" ของคนที่ 2 = "หลัง" ของคนแรกเสมอ
  perform pg_advisory_xact_lock(hashtextextended('bom:' || p_parent_pm_id::text, 0));
  v_at := clock_timestamp();   -- เวลาที่ได้ล็อกจริง (now() = เวลาเริ่ม transaction อาจก่อนคนที่บันทึกไปก่อน) · ลำดับจริง = id
  select coalesce(jsonb_agg(jsonb_build_object('c', child_pm_id, 'q', qty)), '[]'::jsonb) into v_before
    from public.bom_components where parent_pm_id = p_parent_pm_id;

  -- แทนที่ BOM ทั้งชุด (เหมือนเดิม)
  delete from public.bom_components where parent_pm_id = p_parent_pm_id;
  for v_comp in select * from jsonb_array_elements(coalesce(p_components, '[]'::jsonb)) loop
    v_seq := v_seq + 1;
    insert into public.bom_components (parent_pm_id, child_pm_id, qty, seq)
    values (p_parent_pm_id, (v_comp->>'child_pm_id')::uuid, greatest(1, coalesce((v_comp->>'qty')::int, 1)), v_seq)
    on conflict (parent_pm_id, child_pm_id) do update set qty = excluded.qty, seq = excluded.seq;
  end loop;

  -- ★ 2026-12-15 #2: ประวัติ "ก่อน → หลัง" เฉพาะลูกที่จำนวนเปลี่ยน (เทียบค่าที่เก็บจริงในตาราง · ลำดับไม่นับ)
  v_src := case when p_source in ('part_master', 'bunk_import', 'release', 'plan', 'library') then p_source else 'unknown' end;
  insert into public.bom_history (save_id, project_id, parent_pm_id, parent_part_no, child_pm_id, child_part_no,
                                  change, qty_before, qty_after, source, actor_id, actor_code, actor_name, created_at)
  select v_save, v_proj, p_parent_pm_id, v_pno, d.c, pm.part_no,
         case when d.qb is null then 'add' when d.qa is null then 'remove' else 'qty' end,
         d.qb, d.qa, v_src, v_emp.id, v_emp.code, v_emp.name, v_at
    from (select coalesce(a.c, b.c) as c, b.q as qb, a.q as qa
            from (select child_pm_id as c, qty as q from public.bom_components where parent_pm_id = p_parent_pm_id) a
            full join (select (e->>'c')::uuid as c, (e->>'q')::int as q from jsonb_array_elements(v_before) e) b on b.c = a.c
           where a.q is distinct from b.q) d
    left join public.part_master pm on pm.id = d.c
   order by pm.part_no nulls last;
  get diagnostics v_n = row_count;

  return jsonb_build_object('ok', true, 'count', jsonb_array_length(coalesce(p_components, '[]'::jsonb)), 'changes', v_n);
end
$$;

-- ประวัติของ Part แม่ 1 ตัว — ใหม่ก่อน ทีละ p_limit ครั้งที่บันทึก (แถวของครั้งเดียวกันมาครบเสมอ)
--   ลำดับ = id (ได้เลขตอนถือล็อก = ลำดับบันทึกจริง) · p_before = id น้อยสุดที่ได้ไปแล้ว (หน้าถัดไป) · more = ยังมีเก่ากว่านี้
create or replace function public.authz_bom_history(p_token text, p_parent_pm_id uuid, p_limit integer default 30, p_before bigint default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare v_emp public.employees; v_lim int := least(greatest(coalesce(p_limit, 30), 1), 200); v_saves uuid[]; v_more boolean;
begin
  select e.* into v_emp
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.superseded_at is null
     and coalesce(s.expires_at, now() + interval '1 hour') > now() and e.active
   limit 1;
  if v_emp.id is null then raise exception 'unauthorized: invalid session'; end if;
  if v_emp.role not in ('admin','office','supervisor') then raise exception 'forbidden: office only'; end if;

  select array_agg(s.save_id order by s.top desc) into v_saves
    from (select h.save_id, max(h.id) as top from public.bom_history h
           where h.parent_pm_id = p_parent_pm_id and (p_before is null or h.id < p_before)
           group by h.save_id order by max(h.id) desc limit v_lim + 1) s;
  v_more := coalesce(array_length(v_saves, 1), 0) > v_lim;
  if v_more then v_saves := v_saves[1:v_lim]; end if;

  return jsonb_build_object('ok', true, 'more', v_more, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', h.id, 'save_id', h.save_id, 'at', h.created_at, 'change', h.change,
                                        'child_pm_id', h.child_pm_id, 'child_part_no', h.child_part_no,
                                        'qty_before', h.qty_before, 'qty_after', h.qty_after, 'source', h.source,
                                        'actor_code', h.actor_code, 'actor_name', h.actor_name)
                     order by h.id desc)
      from public.bom_history h where h.save_id = any(v_saves)), '[]'::jsonb));
end
$$;

revoke all on function public.authz_set_bom(text, uuid, jsonb, text) from public;
grant execute on function public.authz_set_bom(text, uuid, jsonb, text) to anon, authenticated, service_role;
revoke all on function public.authz_bom_history(text, uuid, integer, bigint) from public;
grant execute on function public.authz_bom_history(text, uuid, integer, bigint) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
;

-- ═══ 40/47  migration-scan-lock-2026-12-15.sql  (md5 bc9edeec) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  สแกนผ่านในเสี้ยววินาทีที่ออฟฟิศยกเลิกรีลีส / ปิดโปรเจกต์ (open-questions #10 · ชุด go-live-3 · ไฟล์ที่ 40)
--   เดิม (ไฟล์ 38): record_machine_work ตรวจ "ปิดโปรเจกต์" / "ยกเลิกรีลีสใน Modify" ก่อนได้ล็อก และ advisory lock (รีลีส + ขั้นตอน)
--         มีแต่สแกนที่ถือ → ออฟฟิศยกเลิก / ปิด ค้างใน transaction (ยังไม่ commit) ขณะสแกน = สแกนผ่าน บันทึกเข้ารีลีสที่ถูกยกเลิก
--         (อ่านซ้ำเฉยๆ หลัง advisory lock ไม่พอ: ยังเห็นค่าเดิมเพราะออฟฟิศยังไม่ commit)
--   แก้ (ผู้ใช้อนุมัติ 2026-12-15 · D1 = ก แยกไฟล์ · D2 = ข record_assembly_batch แยกเป็น #12):
--     หลัง advisory lock + ตรวจ client_id ซ้ำ → ล็อกแถว projects แล้ว releases ด้วย FOR SHARE → ตรวจปิด / ยกเลิกซ้ำจากค่าที่ล็อกได้
--   เปลี่ยนเฉพาะเนื้อฟังก์ชัน: ชื่อ / พารามิเตอร์ / ค่าเริ่มต้น / สิทธิ์ / เหตุผลที่คืน เหมือนไฟล์ 38 (เว็บ go-live-sec-1 เรียกได้เหมือนเดิม)
--   ข้อมูลเก่า: ไม่แตะ · รันซ้ำได้ · ไม่ลบข้อมูล
--   ถอยฐาน: rollback-scan-lock.sql (คืนเป็นตัวของไฟล์ 38 · ดู GO-LIVE-LOCAL.md)
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid DEFAULT NULL::uuid, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_operation_id uuid DEFAULT NULL::uuid, p_queued boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp   public.employees;
  v_unit  public.part_units;
  v_pm    public.part_master;
  v_rel   public.releases;
  v_cq    public.release_cancelled_qr;
  v_wpp   numeric;
  v_id    uuid;
  v_op    uuid;
  v_has_caps boolean;
  v_when  timestamptz := coalesce(p_recorded_at, now());
  v_daily jsonb;
  v_row   jsonb;
  v_process_cum numeric;
  v_lock_key   text;
  v_today date;
  -- ★ 2026-12-15 #5 กันสแกนจบงานซ้ำ
  v_scope   text;
  v_done    numeric;
  v_first   public.machine_records;
  v_closing boolean := false;
  v_qty     integer;
  v_reason  text;
  v_holder  jsonb;
  v_hm      text;
  v_msg     text;
  v_conf    jsonb;
  v_dl      public.sync_dead_letter;
  v_mc      text;
  v_opn     text;
  v_pst     text;   -- ★ #10 สถานะโปรเจกต์ที่อ่านหลังล็อกแถว
begin
  -- กันเวลาเครื่องผิด: อนาคตเกิน 5 นาที หรืออดีตเกิน 30 วัน = เชื่อไม่ได้ → ใช้ now()
  if v_when > now() + interval '5 minutes' or v_when < now() - interval '30 days' then
    v_when := now();
  end if;
  v_today := (v_when at time zone 'Asia/Bangkok')::date;
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- ยอมรับจำนวน 0 (ขั้นตอนที่ติ๊กร่วม co-tick) · ยังกัน null และจำนวนติดลบ
  if p_quantity is null or p_quantity < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_quantity'); end if;
  if p_status not in ('finished','inprocess') then return jsonb_build_object('ok', false, 'reason', 'bad_status'); end if;

  -- เลือกขั้นตอนที่จะบันทึก
  if p_operation_id is not null then
    select exists(select 1 from public.machine_operations where machine_id = v_emp.machine_id) into v_has_caps;
    if v_has_caps then
      perform 1 from public.machine_operations
        where machine_id = v_emp.machine_id and operation_id = p_operation_id;
      if not found then return jsonb_build_object('ok', false, 'reason', 'machine_cannot'); end if;
    end if;
    v_op := p_operation_id;
  else
    v_op := v_emp.operation_id;
  end if;

  -- กันข้อมูลซ้ำ (idempotency) — งานที่บันทึกไปแล้ว ยังซิงค์ซ้ำได้
  if p_client_id is not null then
    perform 1 from public.machine_records where client_id = p_client_id limit 1;
    if found then return jsonb_build_object('ok', true, 'deduped', true); end if;
  end if;

  -- ★ 2026-12-15 #5: ซิงค์จากคิวซ้ำ (คำตอบรอบก่อนหายระหว่างทาง) หลังลงรายการชนให้ออฟฟิศแล้ว
  --   → ตอบแบบเดิม (reported) ทุกครั้ง · ไม่ลงซ้ำ · เครื่องเอางานออกจากคิวได้แน่นอน
  if coalesce(p_queued, false) and p_client_id is not null then
    select * into v_dl from public.sync_dead_letter where qid = p_client_id::text || ':scan';
    if v_dl.id is not null then
      return jsonb_build_object('ok', false, 'reason', v_dl.reason, 'reported', true, 'replayed', true,
                                'qr', v_dl.qr, 'message', v_dl.detail->>'message',
                                'conflicts', jsonb_build_array(v_dl.detail || jsonb_build_object('reason', v_dl.reason)));
    end if;
  end if;

  select * into v_unit from public.part_units where qr_code = btrim(p_qr) limit 1;
  if v_unit.id is null then
    -- ★ M1: QR ที่ถูกยกเลิกใน Modify → บอกให้ชัด (คิวออฟไลน์เข้า "งานค้างซิงค์" พร้อมเหตุผลนี้)
    select * into v_cq from public.release_cancelled_qr where qr_code = btrim(p_qr);
    if v_cq.qr_code is not null then
      return jsonb_build_object('ok', false, 'reason', 'qr_cancelled', 'version', v_cq.version, 'part_no', v_cq.part_no,
                                'message', format('QR นี้ถูกยกเลิกใน %s (%s) — ไม่ต้องทำชิ้นนี้ · แจ้งออฟฟิศถ้าทำไปแล้ว', v_cq.version, v_cq.why));
    end if;
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select * into v_pm from public.part_master where id = v_unit.part_master_id;

  -- กันบันทึกเข้าโปรเจกต์ที่ "ปิดแล้ว"
  if exists (select 1 from public.projects pj where pj.id = v_pm.project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;

  -- ★ 2026-11-18 sim-test SIM4: แผง / แพ็ก บันทึกที่เครื่องงานตัด-เจาะ (ขั้นตอนชนิด machining) ไม่ได้ — ต้องทำที่สเตชันแผง / แพ็ก
  --   (เดิมสแกน QR แผงบนเครื่องตัดแล้วบันทึกเป็นงาน "ตัด" ได้ ยอดปนกับสเตชันแผง) · พาร์ท / ซับ ไม่เปลี่ยน
  if coalesce(v_pm.kind, 'part') in ('panel', 'package')
     and exists (select 1 from public.operations o where o.id = v_op and coalesce(o.op_type, 'machining') = 'machining') then
    return jsonb_build_object('ok', false, 'reason', 'wrong_station', 'part_no', v_pm.part_no, 'kind', v_pm.kind,
                              'message', format('%s เป็น%s — บันทึกที่เครื่องนี้ไม่ได้ · ใช้สเตชัน%s', v_pm.part_no,
                                                case v_pm.kind when 'panel' then 'แผง' else 'แพ็ก' end, case v_pm.kind when 'panel' then 'แผง' else 'แพ็ก' end));
  end if;

  -- ★ M2: Part ถูกยกเลิกใน Modify → ไม่รับงานเพิ่ม
  select * into v_rel from public.releases where id = v_unit.release_id;
  if v_rel.mod_cancelled_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version, 'part_no', v_pm.part_no,
                              'message', format('%s ถูกยกเลิกใน %s — หยุดทำ · บันทึกไม่ได้', v_pm.part_no, coalesce(v_rel.mod_version, 'Modify')));
  end if;

  -- advisory lock ต่อ (release + ขั้นตอน) — สแกนงานเดียวกันเข้าคิวทีละเครื่อง
  v_lock_key := coalesce(v_unit.release_id, v_unit.part_master_id)::text || ':' || coalesce(v_op::text, '');
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));

  -- ★ 2026-12-15 #5: client_id เดียวกันส่งมาพร้อมกัน (คิวส่งซ้ำ / ลองใหม่ระหว่างตัวแรกยังไม่ commit) ผ่านด่านกันซ้ำข้างบนมาได้
  --   → ตรวจอีกรอบหลังได้ล็อก (ตัวแรก commit แล้ว) · ต้องตอบ deduped / reported เดิม — ไม่ใช่ "สแกนซ้ำ" (ไม่งั้นลงรายการชนผิด)
  if p_client_id is not null then
    perform 1 from public.machine_records where client_id = p_client_id limit 1;
    if found then return jsonb_build_object('ok', true, 'deduped', true); end if;
    if coalesce(p_queued, false) then
      select * into v_dl from public.sync_dead_letter where qid = p_client_id::text || ':scan';
      if v_dl.id is not null then
        return jsonb_build_object('ok', false, 'reason', v_dl.reason, 'reported', true, 'replayed', true,
                                  'qr', v_dl.qr, 'message', v_dl.detail->>'message',
                                  'conflicts', jsonb_build_array(v_dl.detail || jsonb_build_object('reason', v_dl.reason)));
      end if;
    end if;
  end if;

  -- ★ 2026-12-15 #10 ตรวจ "ปิดโปรเจกต์" / "ยกเลิกรีลีส" ซ้ำ หลังล็อกแถว (FOR SHARE)
  --   ตรวจข้างบน (ก่อน advisory lock) อ่านค่าที่ commit แล้ว ณ ตอนนั้น · ออฟฟิศไม่ได้ถือ advisory lock ตัวนี้
  --   (ยกเลิกใน Modify = releases FOR UPDATE · ปิดโปรเจกต์ = UPDATE projects) → ถ้ากดพร้อมกัน สแกนยังผ่านได้
  --   FOR SHARE: ออฟฟิศยังไม่ commit = สแกนรอ แล้วได้ค่าใหม่ · สแกนถือก่อน = ออฟฟิศรอสแกน commit (Modify นับชิ้นนี้ในยอดผลิต)
  --   ลำดับ: advisory (รีลีส + ขั้นตอน) → projects → releases (ลบโปรเจกต์ล็อกโปรเจกต์ก่อนรีลีส = ไม่มีวงรอ)
  --   สแกนด้วยกัน FOR SHARE ไม่บล็อกกัน · เหตุผลที่คืน = ชุดเดิม (เว็บ go-live-sec-1 รู้จัก)
  if v_pm.project_id is not null then
    select pj.status into v_pst from public.projects pj where pj.id = v_pm.project_id for share;
    if v_pst = 'closed' then
      return jsonb_build_object('ok', false, 'reason', 'project_closed');
    end if;
  end if;
  if v_unit.release_id is not null then
    select * into v_rel from public.releases where id = v_unit.release_id for share;
    if v_rel.mod_cancelled_at is not null then
      return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version, 'part_no', v_pm.part_no,
                                'message', format('%s ถูกยกเลิกใน %s — หยุดทำ · บันทึกไม่ได้', v_pm.part_no, coalesce(v_rel.mod_version, 'Modify')));
    end if;
  end if;

  -- ★ 2026-12-15 #5 กันสแกนจบงานซ้ำ (ป้าย + ขั้นตอนเดียวกัน) — ตรวจหลังได้ล็อกข้างบน
  --   (2 เครื่องบันทึกพร้อมกัน: เครื่องที่ 2 รอเครื่องแรก commit แล้วเห็นแถวของเครื่องแรก · ล็อกตัวเดียวต่อครั้ง = ไม่มี deadlock)
  --   ป้ายใบละชิ้น (label_scope 'unit')   : ครั้งละ 1 ชิ้น · ป้าย + ขั้นตอน บันทึกได้ครั้งเดียว (ทุกเครื่อง)
  --   ป้ายรวมล็อต (label_scope 'lot')     : ยอดสะสมของล็อตในขั้นตอนนี้ + ครั้งนี้ ≤ releases.qty ตั้งแต่ครั้งแรก
  --   ป้ายเก่าไม่ระบุชนิด (label_scope ว่าง): ป้ายนี้เคยบันทึกขั้นตอนนี้แล้ว และยอดจะเกินจำนวนสั่ง → ไม่รับ
  --                                        (ป้ายใหม่เกินจำนวน = สแปร์ ยังรับ · ตกลงไว้ 2026-12-10)
  --   ปิดงาน In Process → Finished (เครื่องเดิม · ก่อนหน้าเป็น In Process จริง · ยังไม่มี Finished): รับ แต่นับเฉพาะชิ้นที่ยังขาด
  --     ป้ายใบละชิ้น = ป้ายนับไปแล้วตอน In Process → นับ 0 · ล็อต / ป้ายเก่า = ไม่เกินจำนวนสั่ง → ไม่นับเบิ้ล
  --   จำนวน 0 (ขั้นตอนที่ติ๊กร่วม) ไม่ตรวจ · แถวเก่าไม่แตะ
  v_qty := p_quantity;
  if p_quantity > 0 then
    -- อ่านรีลีสใหม่หลังได้ล็อก (จำนวนสั่ง / ชนิดป้าย / เวลาเพิ่มจำนวน ที่ Modify เพิ่งเปลี่ยน ต้องเป็นค่าล่าสุด)
    if v_unit.release_id is not null then select * into v_rel from public.releases where id = v_unit.release_id; end if;
    v_scope := v_rel.label_scope;
    select coalesce(sum(mr.quantity), 0) into v_done
      from public.machine_records mr
     where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
       and mr.operation_id is not distinct from v_op;
    select mr.* into v_first
      from public.machine_records mr
     where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op and mr.quantity > 0
     order by mr.recorded_at, mr.inserted_at
     limit 1;
    if p_status = 'finished' then
      if v_scope = 'unit' then
        v_closing := exists (select 1 from public.machine_records mr
                              where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op
                                and mr.machine_id = v_emp.machine_id and mr.status = 'inprocess' and mr.quantity > 0)
                 and not exists (select 1 from public.machine_records mr
                                  where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op
                                    and (mr.status = 'finished' or (mr.machine_id is distinct from v_emp.machine_id and mr.quantity > 0)));
      else
        v_closing := exists (select 1 from public.machine_records mr
                              where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
                                and mr.operation_id is not distinct from v_op
                                and mr.machine_id = v_emp.machine_id and mr.status = 'inprocess' and mr.quantity > 0)
                 and not exists (select 1 from public.machine_records mr
                                  where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
                                    and mr.operation_id is not distinct from v_op
                                    and mr.machine_id = v_emp.machine_id and mr.status = 'finished'
                                    and (v_rel.mod_qty_at is null or mr.recorded_at >= v_rel.mod_qty_at));
      end if;
    end if;

    if v_scope = 'unit' then
      if p_quantity > 1 then v_reason := 'unit_qty';
      elsif v_first.id is not null then
        if v_closing then v_qty := 0; else v_reason := 'already_recorded'; end if;
      end if;
    elsif v_closing then
      if v_rel.qty is not null then v_qty := least(p_quantity, greatest(v_rel.qty - v_done, 0)::int); end if;
    elsif v_scope = 'lot' then
      if v_rel.qty is not null and v_done + p_quantity > v_rel.qty then v_reason := 'over_lot'; end if;
    elsif v_first.id is not null and v_rel.qty is not null and v_done + p_quantity > v_rel.qty then
      v_reason := 'already_recorded';
    end if;

    if v_reason is not null then
      if v_first.id is not null then
        select m.code into v_hm from public.machines m where m.id = v_first.machine_id;
        v_holder := jsonb_build_object('machine', v_hm, 'at', v_first.recorded_at, 'qty', v_first.quantity, 'status', v_first.status);
      end if;
      v_msg := case v_reason
        when 'unit_qty' then format('%s: ป้ายใบละชิ้น บันทึกได้ครั้งละ 1 ชิ้น — สแกนทีละป้าย', v_pm.part_no)
        when 'over_lot' then format('%s: ล็อตนี้ทำขั้นตอนนี้แล้ว %s/%s — ครั้งนี้ %s ชิ้นจะเกินจำนวนของล็อต · ไม่บันทึก',
                                    v_pm.part_no, v_done, v_rel.qty, p_quantity)
        else format('%s: ป้ายนี้บันทึกขั้นตอนนี้ไปแล้ว — เครื่อง %s เวลา %s (%s ชิ้น) · ยอด %s/%s · ไม่บันทึกซ้ำ',
                    v_pm.part_no, coalesce(v_hm, '-'), to_char(v_first.recorded_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'),
                    v_first.quantity, v_done, coalesce(v_rel.qty::text, '-'))
      end;
      v_conf := jsonb_build_object('qr', btrim(p_qr), 'part_no', v_pm.part_no, 'reason', v_reason, 'qty', p_quantity,
                                   'done', v_done, 'total', v_rel.qty, 'scope', v_scope,
                                   'holders', case when v_holder is null then '[]'::jsonb else jsonb_build_array(v_holder) end);
      if not coalesce(p_queued, false) then   -- ออนไลน์: แจ้งหน้าเครื่องทันที ไม่บันทึก
        return v_conf || jsonb_build_object('ok', false, 'message', v_msg, 'holder', v_holder);
      end if;
      -- คิวออฟไลน์: ลงรายการให้ออฟฟิศ (transaction เดียวกัน) แล้วตอบ reported → เครื่องเอาออกจากคิว ไม่วนส่งซ้ำ
      select m.code into v_mc from public.machines m where m.id = v_emp.machine_id;
      select o.name into v_opn from public.operations o where o.id = v_op;
      insert into public.sync_dead_letter(qid, machine_id, machine_code, employee_id, actor_code, kind, qr, detail, reason, client_ts)
        values (coalesce(p_client_id::text, gen_random_uuid()::text) || ':scan', v_emp.machine_id, v_mc, v_emp.id, v_emp.code,
                'machine_work', btrim(p_qr),
                v_conf || jsonb_build_object('type', 'scan_conflict', 'message', v_msg, 'status', p_status,
                                             'operation_id', v_op, 'op_name', v_opn, 'release_order', v_rel.release_order,
                                             'client_id', p_client_id, 'recorded_at', v_when),
                v_reason, v_when)
        on conflict (qid) do nothing;
      return jsonb_build_object('ok', false, 'reason', v_reason, 'reported', true, 'qr', btrim(p_qr), 'message', v_msg,
                                'conflicts', jsonb_build_array(v_conf));
    end if;
  end if;

  v_wpp := coalesce(v_unit.weight, v_pm.unit_weight, 0);

  insert into public.machine_records(
    machine_id, operation_id, part_master_id, release_id, part_unit_id,
    quantity, material_length_mm, weight, process_seconds, status, employee_id,
    client_id, recorded_at
  ) values (
    v_emp.machine_id, v_op, v_unit.part_master_id, v_unit.release_id, v_unit.id,
    v_qty, p_material_length, round(v_qty * v_wpp, 3), coalesce(p_process_seconds,0), p_status, v_emp.id,
    p_client_id, v_when
  )
  on conflict (client_id) where client_id is not null do nothing
  returning id into v_id;

  if v_id is null then return jsonb_build_object('ok', true, 'deduped', true); end if;

  select jsonb_build_object(
           'quantity',        coalesce(sum(quantity), 0),
           'weight',          coalesce(sum(weight), 0),
           'process_seconds', coalesce(sum(process_seconds), 0))
    into v_daily
  from public.machine_records
  where machine_id = v_emp.machine_id
    and (recorded_at at time zone 'Asia/Bangkok')::date = v_today;

  select coalesce(sum(quantity), 0) into v_process_cum
  from public.machine_records
  where coalesce(release_id, part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
    and operation_id = v_op
    and recorded_at <= v_when;

  with rows as (
    select mr.*,
           row_number() over (order by mr.recorded_at) as item,
           coalesce(mr.snap_part_no, pm.part_no) as part_no,          -- ★ M3: ค่าที่แช่แข็งไว้ตอนบันทึก
           coalesce(mr.snap_mdf_no, pm.mdf_no)   as mdf_no,
           pm.rev,
           coalesce(mr.snap_inv, pm.material, pm.inventory_code) as inventory_code,
           pm.unit_weight,
           coalesce(pu.length_mm, pm.default_length_mm) as part_length_mm,
           op.seq as op_seq, rel.release_order,
           coalesce(mr.snap_req, rel.qty) as req
    from public.machine_records mr
    left join public.part_master pm on pm.id = mr.part_master_id
    left join public.part_units  pu on pu.id = mr.part_unit_id
    left join public.operations  op on op.id = mr.operation_id
    left join public.releases    rel on rel.id = mr.release_id
    where mr.machine_id = v_emp.machine_id
      and (mr.recorded_at at time zone 'Asia/Bangkok')::date = v_today
  )
  select jsonb_build_object(
           'id', id, 'item', item, 'mdf_no', mdf_no, 'rel_no', release_order,
           'part_no', part_no, 'rev', rev, 'qty', quantity, 'req', req,
           'process_cum', v_process_cum,
           'balance', case when req is not null then v_process_cum - req else null end,
           'length_mm', part_length_mm, 'weight', unit_weight,
           'materials_length', material_length_mm, 'inventory_code', inventory_code,
           'process_seconds', process_seconds, 'status', status, 'status_seq', op_seq)
    into v_row
  from rows where id = v_id;

  return jsonb_build_object('ok', true, 'row', v_row, 'daily', v_daily, 'counted', v_qty, 'entered', p_quantity);
end;
$function$;

revoke all on function public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid, boolean) from public;
grant execute on function public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid, boolean) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
;

-- ═══ 41/47  migration-pack-lock-2026-12-15.sql  (md5 80fca3a5) ═══
-- ════════════════════════════════════════════════════════════════════════════
-- 2026-12-15  แพ็กรอออฟฟิศปิดโปรเจกต์ / ยกเลิกรีลีส (open-questions #12 · ชุด go-live-3 · ไฟล์ที่ 41)
--   เดิม: record_assembly_batch ตรวจ "โปรเจกต์ปิด" / "รีลีสถูกยกเลิกใน Modify" ของบั้งแม่ก่อนได้ล็อก และไม่ล็อกแถว
--         → ออฟฟิศปิดโปรเจกต์ / ยกเลิกค้างใน transaction ขณะแพ็ก = แพ็กผ่าน (ช่องเดียวกับ #10 ของ record_machine_work)
--   แก้: หลังล็อกบั้ง + ลูก (_asm_lock_units) และตรวจ client_id ซ้ำ → ล็อกแถว projects → releases ของบั้งแม่ด้วย FOR SHARE
--        แล้วตรวจปิด / ยกเลิกซ้ำ · แถวหายระหว่างรอ (ลบโปรเจกต์ / รีลีส) = parent_not_found (แทน error FK)
--        ตรวจก่อนล็อกเดิมเก็บไว้ (ตอบเร็วกรณีปกติ) · ชิ้นลูกไม่ตรวจโปรเจกต์ / รีลีส เหมือนเดิม (open-questions #13)
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ 8 ตัว / สิทธิ์ / เหตุผลที่คืน → เว็บทุกรุ่นเรียกได้เหมือนเดิม (go-live-sec-1 เรียก 7 ค่า)
--   ลำดับล็อก: ล็อกบั้ง (เรียงคีย์) → projects FOR SHARE → releases FOR SHARE → เขียน
--     ไม่มีฟังก์ชันไหนถือแถวโปรเจกต์ / รีลีสแล้วมาขอล็อกบั้ง (ล็อกบั้งมีแค่ record_assembly / record_assembly_batch / remove_assembly_child)
--     → ไม่วนกับ ลบโปรเจกต์ / ลบรีลีส / ปิดโปรเจกต์ / Modify รายการเดียว / แพ็กด้วยกัน
--     ยกเว้นที่มีอยู่เดิม (ฐานจริง + ไฟล์ 37 ก็เป็น · ไฟล์นี้ไม่ได้ทำให้เพิ่ม): Modify หลายรายการที่ลบป้ายยังไม่ใช้ของรีลีสลูกก่อนถึงรีลีสบั้ง (open-questions #14)
--   ถอยเฉพาะงานนี้: rollback-pack-lock.sql (คืนตัวของไฟล์ 37) · ถอย #4 ทั้งก้อน: rollback-packing-qty.sql
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.record_assembly_batch(p_token text, p_parent_qr text, p_parent_qty integer, p_children jsonb,
  p_operation_id uuid default null::uuid, p_client_id uuid default null::uuid,
  p_recorded_at timestamp with time zone default null::timestamp with time zone, p_partial boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_emp     public.employees;
  v_u       public.part_units;
  v_pm      public.part_master;
  v_rel     jsonb;
  v_cu      public.part_units;
  v_ckind   text;
  v_cpno    text;
  v_op      uuid;
  v_op_type text;
  v_op_name text;
  v_has_caps boolean;
  v_when    timestamptz := coalesce(p_recorded_at, now());
  v_pq      integer;
  v_e       jsonb;
  v_qr      text;
  v_q       integer;
  v_ids     uuid[] := '{}';
  v_qtys    integer[] := '{}';
  v_pnos    text[] := '{}';
  v_qrs     text[] := '{}';
  v_ok      boolean[] := '{}';
  v_i       integer;
  v_j       integer;
  v_allowed text[];
  v_batch   uuid;
  v_mc      text; v_mn text;
  v_st      jsonb;
  v_done    boolean := false;
  v_pack    boolean;
  -- โควตา (บั้ง)
  v_crel    uuid;
  v_scope   text;
  v_lotq    integer;
  v_used    integer;
  v_rels    uuid[] := '{}';
  v_relpk   integer[] := '{}';
  v_relcap  integer[] := '{}';
  v_conf    jsonb := '[]'::jsonb;
  v_c       jsonb;
  v_n       integer := 0;
  v_pst     text;          -- #12 สถานะโปรเจกต์ (อ่านตอนล็อกแถว)
  v_mca     timestamptz;   -- #12 เวลายกเลิกใน Modify ของรีลีสบั้งแม่ (อ่านตอนล็อกแถว)
begin
  if v_when > now() + interval '5 minutes' or v_when < now() - interval '30 days' then v_when := now(); end if;
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- กันซ้ำ (ส่งซ้ำจากคิว / กดซ้ำ)
  if p_client_id is not null then
    select id into v_batch from public.assembly_batches where client_id = p_client_id;
    if v_batch is not null then return jsonb_build_object('ok', true, 'deduped', true, 'batch_id', v_batch, 'complete', true); end if;
  end if;

  v_pq := greatest(0, least(coalesce(p_parent_qty, 0), 100000));

  select * into v_u from public.part_units where qr_code = btrim(coalesce(p_parent_qr, '')) limit 1;
  if v_u.id is null then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;
  select * into v_pm from public.part_master where id = v_u.part_master_id;
  if coalesce(v_pm.kind, 'part') not in ('subassembly', 'panel', 'package') then
    return jsonb_build_object('ok', false, 'reason', 'bad_parent_kind', 'kind', coalesce(v_pm.kind, 'part'));
  end if;
  if exists (select 1 from public.projects pj where pj.id = v_pm.project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;
  select to_jsonb(r) into v_rel from public.releases r where r.id = v_u.release_id;
  if v_rel is not null and nullif(v_rel->>'mod_cancelled_at', '') is not null then
    return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'part_no', v_pm.part_no);
  end if;

  -- ขั้นตอน: ต้องเป็นขั้นตอนที่สถานีนี้ทำได้ (เหมือน record_machine_work) · ไม่ส่งมา = ขั้นตอนของบัญชี / ขั้นตอนประกอบตัวแรกของสถานี
  select exists (select 1 from public.machine_operations where machine_id = v_emp.machine_id) into v_has_caps;
  if p_operation_id is not null then
    if v_has_caps and not exists (select 1 from public.machine_operations
                                   where machine_id = v_emp.machine_id and operation_id = p_operation_id) then
      return jsonb_build_object('ok', false, 'reason', 'machine_cannot');
    end if;
    v_op := p_operation_id;
  else
    v_op := v_emp.operation_id;
    if v_op is null and v_has_caps then
      select o.id into v_op
        from public.machine_operations mo join public.operations o on o.id = mo.operation_id
       where mo.machine_id = v_emp.machine_id and o.op_type in ('assembly', 'panel', 'glazing')
       order by o.seq nulls last limit 1;
    end if;
  end if;
  select o.op_type, o.name into v_op_type, v_op_name from public.operations o where o.id = v_op;

  -- ★ รอบ 25: บั้ง (package) — ไม่มี "จำนวนที่ทำ" · นับบั้ง 1 ครั้งเมื่อของครบตามใบบั้ง (คิดฝั่ง server · หน้างานไม่เห็น)
  v_pack := (v_pm.kind = 'package');
  if v_pack then v_pq := 0; end if;

  -- ลูก: ตรวจทั้งชุดก่อนเขียน (พลาดตัวเดียว = ไม่บันทึกทั้งรอบ) · QR เดียวกันหลายแถว = รวมจำนวน
  v_allowed := case v_pm.kind when 'subassembly' then array['part', 'subassembly']
                               when 'package' then array['part', 'subassembly', 'panel', 'package']   -- บั้ง: ของทุกชนิด + บั้งซ้อน (รอบ 26)
                               else array['subassembly', 'part'] end;
  for v_e in select value from jsonb_array_elements(case when jsonb_typeof(p_children) = 'array' then p_children else '[]'::jsonb end) loop
    v_qr := btrim(coalesce(case when jsonb_typeof(v_e) = 'string' then v_e #>> '{}' else v_e->>'qr' end, ''));
    if v_qr = '' then continue; end if;
    v_q := 1;
    if jsonb_typeof(v_e) = 'object' then
      begin v_q := floor((v_e->>'qty')::numeric)::integer; exception when others then v_q := 1; end;
    end if;
    v_q := greatest(1, least(coalesce(v_q, 1), 100000));
    select * into v_cu from public.part_units where qr_code = v_qr limit 1;
    if v_cu.id is null then return jsonb_build_object('ok', false, 'reason', 'child_not_found', 'qr', v_qr); end if;
    if v_cu.id = v_u.id then return jsonb_build_object('ok', false, 'reason', 'child_is_parent', 'qr', v_qr); end if;
    select coalesce(kind, 'part'), part_no into v_ckind, v_cpno from public.part_master where id = v_cu.part_master_id;
    if not (coalesce(v_ckind, 'part') = any (v_allowed)) then
      return jsonb_build_object('ok', false, 'reason', 'bad_child_kind', 'qr', v_qr, 'kind', v_ckind);
    end if;
    v_i := array_position(v_ids, v_cu.id);
    if v_i is null then
      v_ids := v_ids || v_cu.id; v_qtys := v_qtys || v_q; v_pnos := v_pnos || v_cpno; v_qrs := v_qrs || v_qr; v_ok := v_ok || true;
    else
      v_qtys[v_i] := least(v_qtys[v_i] + v_q, 1000000);
    end if;
    if coalesce(array_length(v_ids, 1), 0) > 500 then return jsonb_build_object('ok', false, 'reason', 'too_many'); end if;
  end loop;
  if coalesce(array_length(v_ids, 1), 0) = 0 and v_pq = 0 then
    return jsonb_build_object('ok', false, 'reason', 'nothing');
  end if;

  -- ★ 2026-12-14 ล็อกบั้งแม่ + ลูกทุกตัว ตามลำดับคีย์ (เดิมล็อกแค่แม่ หลังตรวจเสร็จ) · ตรวจที่เหลือหลังได้ล็อก
  perform public._asm_lock_units(v_ids || v_u.id);
  if p_client_id is not null then   -- อีกคำขอ client_id เดียวกันเสร็จไปตอนเรารอล็อก
    select id into v_batch from public.assembly_batches where client_id = p_client_id;
    if v_batch is not null then return jsonb_build_object('ok', true, 'deduped', true, 'batch_id', v_batch, 'complete', true); end if;
  end if;

  -- ★ 2026-12-15 #12 ล็อกแถวโปรเจกต์ → รีลีสของบั้งแม่ (FOR SHARE) แล้วตรวจปิด / ยกเลิกซ้ำ
  --   ล็อกบั้งข้างบนออฟฟิศไม่ได้ถือ → ปิดโปรเจกต์ / ยกเลิกใน Modify ค้างใน transaction = อ่านซ้ำเฉยๆ ยังเห็นค่าเดิม
  --   FOR SHARE = รอให้ออฟฟิศ commit ก่อนแล้วเห็นค่าใหม่ · แพ็กหลายเครื่องถือพร้อมกันได้ (ไม่รอกันเอง)
  --   ลำดับ: ล็อกบั้ง → projects → releases (ก่อนเขียนอะไร) · ไม่พบแถว = ถูกลบระหว่างรอ (ลบโปรเจกต์ / รีลีส commit แล้ว)
  if v_pm.project_id is not null then
    select pj.status into v_pst from public.projects pj where pj.id = v_pm.project_id for share;
    if not found then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;
    if v_pst = 'closed' then return jsonb_build_object('ok', false, 'reason', 'project_closed'); end if;
  end if;
  if v_u.release_id is not null then
    select r.mod_cancelled_at into v_mca from public.releases r where r.id = v_u.release_id for share;
    if not found then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;
    if v_mca is not null then return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'part_no', v_pm.part_no); end if;
  end if;
  perform 1 from public.part_units where id = v_u.id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;

  for v_i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    -- ★ รอบ 26: บั้งซ้อน — บั้งลูกต้องไม่มีบั้งแม่อยู่ข้างใน (ทุกชั้น · กันวน A ⊂ B ⊂ A) · ตรวจหลังล็อก
    if exists (select 1 from public.part_units pu join public.part_master pm on pm.id = pu.part_master_id
                where pu.id = v_ids[v_i] and pm.kind = 'package')
       and exists (
         with recursive d(id, depth) as (
           select v_ids[v_i], 0
           union
           select l.child_unit_id, d.depth + 1 from public.assembly_links l join d on l.parent_unit_id = d.id where d.depth < 30)
         select 1 from d where d.id = v_u.id) then
      return jsonb_build_object('ok', false, 'reason', 'cycle', 'qr', v_qrs[v_i]);
    end if;

    -- ★ 2026-12-14 โควตาบั้ง (#4)
    if v_pack then
      select pu.release_id, r.label_scope, r.qty into v_crel, v_scope, v_lotq
        from public.part_units pu left join public.releases r on r.id = pu.release_id where pu.id = v_ids[v_i];
      v_c := null;
      -- ป้ายใบละชิ้น: อยู่ได้บั้งเดียว 1 ชิ้น
      if v_scope = 'unit' then
        select coalesce(sum(greatest(l.qty, 1)), 0)::int into v_used
          from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
          join public.part_master pm on pm.id = p.part_master_id
         where l.child_unit_id = v_ids[v_i] and pm.kind = 'package';
        if v_used + v_qtys[v_i] > 1 then
          v_c := jsonb_build_object('reason', case when v_used > 0 and exists (
                   select 1 from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
                     join public.part_master pm on pm.id = p.part_master_id
                    where l.child_unit_id = v_ids[v_i] and l.parent_unit_id <> v_u.id and pm.kind = 'package')
                   then 'child_in_other_box' else 'child_over_qty' end,
                 'cap', 1, 'remain', greatest(0, 1 - v_used));
        end if;
      end if;
      -- ทั้งล็อต: ทุกป้ายรวมกันทุกบั้ง ≤ จำนวนของล็อต (รวมของที่ใส่ไปแล้วในรอบนี้)
      if v_c is null and v_crel is not null and coalesce(v_lotq, 0) > 0 then
        v_j := array_position(v_rels, v_crel);
        if v_j is null then
          v_rels := v_rels || v_crel; v_relpk := v_relpk || public._pkg_lot_packed(v_crel); v_relcap := v_relcap || v_lotq;
          v_j := array_length(v_rels, 1);
        end if;
        if v_relpk[v_j] + v_qtys[v_i] > v_relcap[v_j] then
          v_c := jsonb_build_object('reason', case when v_relpk[v_j] >= v_relcap[v_j] and exists (
                   select 1 from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
                     join public.part_master pm on pm.id = p.part_master_id
                    where l.child_unit_id = v_ids[v_i] and l.parent_unit_id <> v_u.id and pm.kind = 'package')
                   then 'child_in_other_box' else 'child_over_qty' end,
                 'lot_qty', v_relcap[v_j], 'lot_packed', v_relpk[v_j], 'remain', greatest(0, v_relcap[v_j] - v_relpk[v_j]));
        else
          v_relpk[v_j] := v_relpk[v_j] + v_qtys[v_i];
        end if;
      end if;
      if v_c is not null then
        v_ok[v_i] := false;
        v_conf := v_conf || jsonb_build_array(v_c || jsonb_build_object(
          'qr', v_qrs[v_i], 'part_no', v_pnos[v_i], 'qty', v_qtys[v_i], 'holders', public._pkg_holders(v_ids[v_i])));
      end if;
    end if;
  end loop;

  if jsonb_array_length(v_conf) > 0 then
    if not coalesce(p_partial, false) then   -- ออนไลน์: ไม่บันทึกทั้งรอบ · หน้าเครื่องเห็นทุกตัวที่ชน
      return jsonb_build_object('ok', false, 'reason', v_conf->0->>'reason', 'qr', v_conf->0->>'qr',
                                'part_no', v_conf->0->>'part_no', 'box', v_pm.part_no, 'conflicts', v_conf);
    end if;
    -- คิวออฟไลน์: ตัวที่ชนลงรายการให้ออฟฟิศ (transaction เดียวกับที่บันทึกตัวอื่น)
    select m.code into v_mc from public.machines m where m.id = v_emp.machine_id;
    for v_c in select value from jsonb_array_elements(v_conf) loop
      insert into public.sync_dead_letter(qid, machine_id, machine_code, employee_id, actor_code, kind, qr, detail, reason, client_ts)
        values (coalesce(p_client_id::text, gen_random_uuid()::text) || ':' || (v_c->>'qr'), v_emp.machine_id, v_mc, v_emp.id, v_emp.code,
                'qr', v_c->>'qr',
                v_c || jsonb_build_object('type', 'pack_conflict', 'parent_qr', v_u.qr_code, 'box', v_pm.part_no,
                                          'client_id', p_client_id, 'recorded_at', v_when),
                v_c->>'reason', v_when)
        on conflict (qid) do nothing;
    end loop;
    select count(*) into v_n from unnest(v_ok) x where x;
    if v_n = 0 and v_pq = 0 then
      return jsonb_build_object('ok', false, 'reason', v_conf->0->>'reason', 'reported', true, 'box', v_pm.part_no, 'conflicts', v_conf);
    end if;
  end if;

  select m.code, m.name into v_mc, v_mn from public.machines m where m.id = v_emp.machine_id;
  insert into public.assembly_batches(client_id, parent_unit_id, kind, parent_qty, machine_id, machine_code, machine_name,
                                      employee_id, employee_code, employee_name, operation_id, op_name, op_type, recorded_at)
    values (p_client_id, v_u.id, 'add', v_pq, v_emp.machine_id, v_mc, v_mn,
            v_emp.id, v_emp.code, v_emp.name, v_op, v_op_name, v_op_type, v_when)
    on conflict (client_id) do nothing
    returning id into v_batch;
  if v_batch is null then   -- อีกเครื่อง/อีกคำขอบันทึก client_id นี้ไปก่อนหน้าเสี้ยววินาที
    return jsonb_build_object('ok', true, 'deduped', true, 'complete', true);
  end if;

  v_n := 0;
  for v_i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    if not v_ok[v_i] then continue; end if;
    v_n := v_n + 1;
    insert into public.assembly_batch_items(batch_id, child_unit_id, child_part_no, qty)
      values (v_batch, v_ids[v_i], v_pnos[v_i], v_qtys[v_i]);
    -- ของที่อยู่ในเบอร์แม่ (ที่รายงาน/ตรวจงานประกอบอ่าน) — มีแล้วบวกจำนวน · ยังไม่มีเพิ่มแถว
    update public.assembly_links set qty = coalesce(qty, 1) + v_qtys[v_i]
     where parent_unit_id = v_u.id and child_unit_id = v_ids[v_i];
    if not found then
      insert into public.assembly_links(parent_unit_id, child_unit_id, qty) values (v_u.id, v_ids[v_i], v_qtys[v_i]);
    end if;
  end loop;

  -- ยอดผลิตรอบนี้ (ขั้นตอนของสเตชัน: ประกอบ / แผง / ติดกระจก) → รายงาน · TV · รายงานประจำวัน
  if v_pq > 0 then
    insert into public.machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id,
                                       quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at)
      values (v_emp.machine_id, v_op, v_u.part_master_id, v_u.release_id, v_u.id,
              v_pq, null, 0, 0, 'finished', v_emp.id, v_batch, v_when);
    if coalesce(v_op_type, '') <> 'glazing' and v_u.status is distinct from 'finished' then
      update public.part_units set status = 'finished' where id = v_u.id;
    end if;
  end if;

  -- ★ รอบ 25: บั้งครบตามใบ (ทุกเบอร์ในใบ ≥ จำนวน) ครั้งแรก → นับเป็นงานแพ็กของสเตชัน 1 บั้ง + สถานะ finished
  --   ใช้ get_assembly_state ตัวจริง (ใบบั้ง + ของที่ใส่แล้ว) · ของเกิน/ไม่อยู่ในใบ ไม่ทำให้ "ไม่ครบ" (หลังบ้านตรวจเอง)
  if v_pack and not exists (select 1 from public.machine_records where part_unit_id = v_u.id and status = 'finished') then
    v_st := public.get_assembly_state(v_u.qr_code);
    if coalesce((v_st->>'ok')::boolean, false) and jsonb_array_length(coalesce(v_st->'bom', '[]'::jsonb)) > 0 then
      select coalesce(bool_and(coalesce(h.q, 0) >= greatest(1, coalesce(nullif(b->>'qty', '')::numeric, 1))), false)
        into v_done
        from jsonb_array_elements(v_st->'bom') b
        left join lateral (
          select sum(greatest(1, coalesce(nullif(i->>'qty', '')::numeric, 1))) as q
            from jsonb_array_elements(coalesce(v_st->'installed', '[]'::jsonb)) i
           where i->>'child_pm_id' = b->>'child_pm_id') h on true;
      if v_done then
        insert into public.machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id,
                                           quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at)
          values (v_emp.machine_id, v_op, v_u.part_master_id, v_u.release_id, v_u.id,
                  1, null, 0, 0, 'finished', v_emp.id, v_batch, v_when);
        if v_u.status is distinct from 'finished' then
          update public.part_units set status = 'finished' where id = v_u.id;
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'complete', true, 'bunk_complete', v_done, 'batch_id', v_batch,
    'added', v_n, 'parent_qty', v_pq,
    'made_qty', public._asm_made_qty(v_u.id),
    'glazed_qty', (select coalesce(sum(mr.quantity), 0) from public.machine_records mr
                     join public.operations o on o.id = mr.operation_id
                    where mr.part_unit_id = v_u.id and o.op_type = 'glazing'))
    || case when jsonb_array_length(v_conf) > 0 then jsonb_build_object('conflicts', v_conf, 'reported', true) else '{}'::jsonb end;
end;
$function$;

-- สิทธิ์: create or replace คงสิทธิ์เดิมของตัวไฟล์ 37 (ไม่แตะ PUBLIC) · grant ซ้ำไว้กันฐานที่ขาด
grant execute on function public.record_assembly_batch(text, text, integer, jsonb, uuid, uuid, timestamp with time zone, boolean) to anon, authenticated, service_role;
;

-- ═══ 42/47  migration-backup-closed-2026-12-15.sql  (md5 70a7c9b5) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  สำรองรายวันไม่ล้มเมื่อมีโปรเจกต์ปิด + Export / นำเข้าก้อนเสริมใช้ตัวตรวจ admin ตัวเต็ม
--             (เจอจากเทส #7 ข้อ 1 · ชุด go-live-3 · ไฟล์ที่ 42 · correction-log 11)
--   A) เดิม: _mls_daily_backup_core เก็บโปรเจกต์ที่ปิดแล้วเป็นจุดกู้คืนชนิด 'closed' (เก็บครั้งเดียว ไม่สำรองซ้ำทุกคืน)
--          แต่ข้อห้าม project_backups_kind_check รับแค่ 'auto' / 'manual'
--          → มีโปรเจกต์ปิดแม้ 1 ตัว = สำรองรายวันล้มทั้งก้อน (ทุกโปรเจกต์ไม่ได้จุดกู้คืนใหม่) และล้มซ้ำทุกวัน
--             หน้าเว็บ (ensureDailyBackup) แค่เตือนใน console · ฐานจริงเป็นแบบเดียวกัน (ยังไม่โดนเพราะยังไม่มีโปรเจกต์ปิด)
--      แก้: ขยายข้อห้ามให้รับ 'closed' · ฟังก์ชันสำรอง / ตัดของเก่า / รายการ / กู้ ไม่ต้องแก้ (รองรับ 'closed' อยู่แล้ว:
--           prune_backups ไม่ลบ manual / closed · list_backups คืนทุกชนิด · restore_backup ไม่ดูชนิด ·
--           หน้าเว็บรุ่นปัจจุบันและ go-live-sec-1 แสดง "ชุดปิดโปรเจค" อยู่แล้ว)
--   B) เดิม: backup_extra_export / backup_extra_import ตรวจผู้เรียกด้วย _mls_session_employee + role = 'admin'
--          ซึ่งไม่ดู superseded_at → session ที่ถูกเครื่องอื่นแทน หรือถูก authz_force_logout แล้ว ยังดึง / นำเข้าก้อนเสริมได้
--      แก้: ใช้ _mls_require_admin (ตัวเดียวกับ restore_backup / import_backup / list_backups):
--           session ต้องยังไม่หมดอายุ · ไม่ถูกแทน · บัญชีเปิดอยู่ · เป็น admin
--      ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / ค่าที่คืน / timeout / สิทธิ์ → เว็บทุกรุ่นเรียกได้เหมือนเดิม (ข้อความ error ละเอียดขึ้น)
--      ฟังก์ชันอื่นที่ยังรับ session ที่ถูกแทน (ฝั่งออฟฟิศ / _require) → open-questions (แพตช์ความปลอดภัยแยก ไม่ปนชุด 3)
--   ถอย: rollback-backup-closed.sql (คืนเฉพาะ B · คงข้อห้ามที่กว้างขึ้นไว้)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล (ตรวจแถวเดิมตอนเพิ่มข้อห้าม: ตารางเล็ก ล็อกสั้น)
-- ═══════════════════════════════════════════════════════════════════════

-- A) ข้อห้ามชนิดจุดกู้คืน: auto / manual / closed
alter table public.project_backups drop constraint if exists project_backups_kind_check;
alter table public.project_backups add constraint project_backups_kind_check
  check (kind = any (array['auto'::text, 'manual'::text, 'closed'::text]));

-- B) Export ก้อนเสริม (ปุ่ม Export ในหน้า Set) — admin เท่านั้น ด้วยตัวตรวจตัวเต็ม
create or replace function public.backup_extra_export(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $$
declare v_t text; v_rows jsonb; v_out jsonb := '{}'::jsonb;
begin
  perform public._mls_require_admin(p_token);   -- หมดอายุ / ถูกแทน / ปิดบัญชี / ไม่ใช่ admin = error
  foreach v_t in array public._backup_extra_tables() loop
    if to_regclass('public.' || v_t) is null then continue; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t', v_t) into v_rows;
    v_out := v_out || jsonb_build_object(v_t, v_rows);
  end loop;
  return v_out;
end;
$$;

-- B) นำเข้าก้อนเสริม (ปุ่มนำเข้า) — admin เท่านั้น ด้วยตัวตรวจตัวเต็ม · ผลลัพธ์รูปแบบเดิม
create or replace function public.backup_extra_import(p_token text, p_data jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $$
declare v_t text; v_out jsonb := '{}'::jsonb;
begin
  perform public._mls_require_admin(p_token);   -- หมดอายุ / ถูกแทน / ปิดบัญชี / ไม่ใช่ admin = error
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return jsonb_build_object('ok', false, 'reason', 'bad_data'); end if;
  foreach v_t in array public._backup_extra_tables() loop
    if to_regclass('public.' || v_t) is null or jsonb_typeof(p_data->v_t) <> 'array' then continue; end if;
    v_out := v_out || jsonb_build_object(v_t, public._backup_insert_rows(v_t, p_data->v_t));
  end loop;
  return jsonb_build_object('ok', true, 'tables', v_out);
end;
$$;

-- สิทธิ์: create or replace คงสิทธิ์เดิม (ไม่แตะ PUBLIC) · grant ซ้ำไว้กันฐานที่ขาด (เว็บเรียกผ่าน anon key)
grant execute on function public.backup_extra_export(text) to anon, authenticated, service_role;
grant execute on function public.backup_extra_import(text, jsonb) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
;

-- ═══ 43/47  migration-session-cut-2026-12-15.sql  (md5 658206b7) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  เปลี่ยนรหัสผ่าน = ตัด session อื่นของบัญชีนี้ · token ที่ถูกตัด / ถูกแทน แล้ว เปลี่ยนรหัสหรือ takeover ไม่ได้
--             (เจอจากเทส #7 ข้อ 2 · ชุด go-live-3 · ไฟล์ที่ 43 · correction-log 12)
--   F1) เดิม: change_my_password เปลี่ยนรหัสแล้ว token บนเครื่องอื่นของบัญชีเดียวกันยังใช้ได้ต่อจนหมดอายุ (30 วัน)
--       แก้: หลังเปลี่ยนรหัส ตัด session อื่นทั้งหมดของบัญชีนี้ (ยกเว้นตัวที่กดเปลี่ยน):
--            superseded_at = now() (ถ้ายังไม่ตั้ง) + expires_at = now() (ถ้ายังไม่หมด)
--            → ตัวตรวจทุกแบบ (_mls_require_admin / _mls_session_employee / _require) ไม่รับแล้วทันที
--              ไม่ต้องรอแพตช์ #15 · session_heartbeat ของเครื่องนั้นได้ superseded + expired = หน้าเว็บดีดออก
--            หน้าเครื่อง: คิวออฟไลน์ไม่หาย (ซิงค์เจอ unauthorized = หยุด เก็บงานไว้ → ล็อกอินใหม่ด้วยรหัสใหม่แล้วส่งต่อ)
--   F2) เดิม: change_my_password ไม่ดู superseded_at → เครื่องที่ถูก authz_force_logout / ถูกแทน แล้ว ยังเปลี่ยนรหัสได้
--            (= เครื่องที่ถูกเตะออก ล็อกเจ้าของบัญชีออกได้)
--       แก้: รับเฉพาะ session ที่ยังไม่ถูกแทน (error เดิม 'unauthorized: invalid session')
--   F3) เดิม: session_takeover ไม่ดู superseded_at → token ที่ถูกเตะออกแล้ว สั่ง takeover กลับ ตัด session ตัวจริงได้
--       แก้: รับเฉพาะ session ที่ยังไม่ถูกแทน (คืน { ok:false, reason:'unauthorized' } แบบเดิม)
--            ล็อกอินใหม่ปกติ (verify_login → session_takeover ด้วย token ใหม่) ไม่กระทบ: token ใหม่ยังไม่ถูกแทน
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path · ค่าที่คืนของ change_my_password เพิ่มแค่ 'signed_out' (จำนวนที่ตัด)
--               _mls_session_employee และฟังก์ชันอื่นที่รับ session ที่ถูกแทน → ยังพักไว้ใน open-questions #15
--   ถอย: rollback-session-cut.sql (คืนตัวก่อนชุด 3: change_my_password ตัวฐานจริง · session_takeover ตัวของ go-live-1 ·
--         ไม่คืน session ที่ถูกตัดไปแล้ว — ต้องล็อกอินใหม่)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.change_my_password(p_token text, p_old text, p_new text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $$
declare v_emp uuid; v_hash text; v_ok boolean; v_out int;
begin
  -- 1) resolve บัญชีจาก token (session valid + ไม่ถูกแทน + active) — ผู้ใช้คนไหนก็เปลี่ยนของตัวเองได้
  select e.id, e.password_hash into v_emp, v_hash
    from public.sessions s
    join public.employees e on e.id = s.employee_id
   where s.token::text = p_token
     and s.superseded_at is null                                    -- ★ F2: เครื่องที่ถูกเตะออก / ถูกแทน เปลี่ยนรหัสไม่ได้
     and coalesce(s.expires_at, now() + interval '1 hour') > now()
     and e.active
   limit 1;
  if v_emp is null then raise exception 'unauthorized: invalid session'; end if;

  if length(coalesce(p_new, '')) < 4 then
    return jsonb_build_object('ok', false, 'reason', 'too_short');   -- รหัสใหม่สั้นไป
  end if;

  -- 2) ยืนยันรหัสเดิม — ตรวจตาม scheme ของ hash ที่เก็บอยู่
  if v_hash like '$2%' then
    v_ok := (v_hash = crypt(coalesce(p_old, ''), v_hash));                       -- bcrypt
  else
    v_ok := (v_hash = encode(digest(coalesce(p_old, ''), 'sha256'), 'hex'));     -- sha256 hex (เดิม)
  end if;
  if not v_ok then
    return jsonb_build_object('ok', false, 'reason', 'wrong_old');   -- รหัสเดิมไม่ถูก
  end if;

  -- 3) ตั้งรหัสใหม่ด้วย scheme "เดียวกับของเดิม" (login เดิมไม่พัง)
  if v_hash like '$2%' then
    update public.employees set password_hash = crypt(p_new, gen_salt('bf')) where id = v_emp;
  else
    update public.employees set password_hash = encode(digest(p_new, 'sha256'), 'hex') where id = v_emp;
  end if;

  -- 4) ★ F1: ตัด session อื่นทั้งหมดของบัญชีนี้ (ยกเว้นตัวที่กดเปลี่ยน) — ถูกแทน + หมดอายุทันที
  update public.sessions
     set superseded_at = coalesce(superseded_at, now()),
         expires_at    = least(coalesce(expires_at, now()), now())
   where employee_id = v_emp
     and token::text <> p_token
     and (superseded_at is null or expires_at is null or expires_at > now());
  get diagnostics v_out = row_count;

  return jsonb_build_object('ok', true, 'signed_out', v_out);
end $$;

create or replace function public.session_takeover(p_token uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare v_emp uuid; n int;
begin
  select s.employee_id into v_emp from public.sessions s
   where s.token = p_token and s.expires_at > now()
     and s.superseded_at is null;                                   -- ★ F3: token ที่ถูกเตะออก / ถูกแทน แล้ว takeover กลับไม่ได้
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  -- ไม่ลบ: ตั้ง superseded_at แบบเดียวกับ _mls_single_session / authz_force_logout → เครื่องเดิมยังส่งงานที่ค้างคิว (ออฟไลน์) ได้ แล้วขึ้น "ถูกใช้ที่เครื่องอื่น"
  update public.sessions set superseded_at = now()
   where employee_id = v_emp and token <> p_token and superseded_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'removed', n);
end $$;

notify pgrst, 'reload schema';
;

-- ═══ 44/47  migration-edit-scan-guard-2026-12-15.sql  (md5 fef456f3) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  แก้สแกน (edit_scan) ใช้กฎเดียวกับการสแกน: เพดานจำนวน · น้ำหนัก / ความยาวติดลบ · โปรเจกต์ปิด / รีลีสยกเลิก · ล็อกแบบเดียวกัน
--             (เจอจากเทส #7 ข้อ 2 · ชุด go-live-3 · ไฟล์ที่ 44 · correction-log 13 · ผู้ใช้อนุมัติ D2 / D3)
--   F4) เดิม: ไม่มีเพดานจำนวน (แก้เป็น 99 บนรีลีสสั่ง 2 ได้ · ป้ายใบละชิ้นแก้เป็น 5 ได้)
--       แก้: ป้ายใบละชิ้น (label_scope 'unit') รับ 0 หรือ 1 เท่านั้น → 'unit_qty'
--            ยอดของรีลีสในขั้นตอนนั้น (ทุกเครื่อง) ต้อง ≤ releases.qty → 'over_qty' (+ done / total)
--            ตรวจเฉพาะเมื่อยอดของขั้นตอนนั้นเพิ่มขึ้น: จำนวนไม่เพิ่ม = ผ่านเสมอ (แก้ข้อมูลอื่นของแถวที่เกินอยู่แล้วได้)
--            ย้ายสแกนไปขั้นตอนอื่น = ขั้นตอนใหม่ได้เพิ่มทั้งจำนวน · ไม่มีรีลีส / ไม่มีจำนวนสั่ง = ไม่ตรวจ
--   F5) เดิม: น้ำหนัก / ความยาววัสดุ ติดลบได้ → แก้: 'bad_weight' / 'bad_length' · NULL (= คิดอัตโนมัติ / ไม่แตะ) และ 0 ยังรับ
--   F6) เดิม: แก้ / ลบสแกนบนโปรเจกต์ปิด และรีลีสที่ยกเลิกใน Modify ได้
--       แก้: 'project_closed' / 'release_cancelled' (เหมือนการสแกน · ออฟฟิศเปิดโปรเจกต์กลับก่อนถ้าต้องแก้)
--   ล็อก: เหมือน record_machine_work — advisory (รีลีส + ขั้นตอน) → projects FOR SHARE → releases FOR SHARE แล้วอ่านแถวสแกนใหม่
--         ขั้นตอนเดิม + ขั้นตอนใหม่ (ถ้าย้าย) ล็อกเรียงตามค่า → ไม่วนรอกับสแกนหน้าเครื่อง / แก้สแกนอีกคน / ปิดโปรเจกต์ / ยกเลิกรีลีส
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / บทบาทที่แก้ได้ / ผลเมื่อสำเร็จ · เหตุผลใหม่ → หน้าออฟฟิศแสดง TH / EN (src/reasonText.js)
--   ถอย: rollback-edit-scan-guard.sql (คืนตัวก่อนชุด 3 = ตัวฐานจริง)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.edit_scan(p_token text, p_part_unit_id uuid, p_scanned_at timestamp with time zone, p_new_qty integer, p_weight numeric DEFAULT NULL::numeric, p_process_seconds integer DEFAULT NULL::integer, p_status text DEFAULT NULL::text, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_operation_ids uuid[] DEFAULT NULL::uuid[], p_material_length_mm numeric DEFAULT NULL::numeric, p_slow_reason text DEFAULT NULL::text, p_slow_note text DEFAULT NULL::text, p_machine_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp     public.employees;
  v_primary public.machine_records;
  v_perpc   numeric;
  v_wt      numeric;
  v_old_ts  timestamptz;
  v_new_ts  timestamptz;
  v_status  text;
  v_first   uuid;
  v_n       int;
  v_unit    public.part_units;
  v_rel     public.releases;
  v_pst     text;
  v_pid     uuid;
  v_top     uuid;
  v_inc     int;
  v_done    bigint;
  v_id      uuid;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if p_new_qty is null or p_new_qty < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_qty'); end if;
  if p_process_seconds is not null and p_process_seconds < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_seconds'); end if;
  -- ★ 2026-12-15 ไฟล์ 44 (F5): น้ำหนัก / ความยาววัสดุ ติดลบไม่รับ · NULL = ไม่แตะ / คิดอัตโนมัติ (เหมือนเดิม) · 0 รับ
  if p_weight is not null and (p_weight < 0 or p_weight = 'NaN') then return jsonb_build_object('ok', false, 'reason', 'bad_weight'); end if;
  if p_material_length_mm is not null and (p_material_length_mm < 0 or p_material_length_mm = 'NaN') then
    return jsonb_build_object('ok', false, 'reason', 'bad_length');
  end if;

  select * into v_primary from public.machine_records
   where part_unit_id = p_part_unit_id and quantity > 0
     and (p_machine_id is null or machine_id = p_machine_id)                       -- ★ เฉพาะเครื่องที่เลือก
     and (p_scanned_at is null or abs(extract(epoch from (recorded_at - p_scanned_at))) < 3)
   order by abs(extract(epoch from (recorded_at - coalesce(p_scanned_at, recorded_at)))), recorded_at desc   -- ★ ใกล้เวลาที่เลือกที่สุด
   limit 1;
  if v_primary.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  -- ★ 2026-12-15 ไฟล์ 44 ล็อกแบบเดียวกับ record_machine_work: advisory (รีลีส + ขั้นตอน) → projects FOR SHARE → releases FOR SHARE
  --   ขั้นตอนที่แตะ = ขั้นตอนเดิมของสแกน + ขั้นตอนใหม่ (ถ้าย้าย) · หลายตัว = ล็อกเรียงตามค่า (แก้สแกน 2 คนพร้อมกันไม่วนรอกัน)
  --   สแกนหน้าเครื่องถือล็อกตัวเดียว → รอกันตามคิว ไม่มี deadlock · ออฟฟิศปิดโปรเจกต์ / ยกเลิกรีลีส (UPDATE / FOR UPDATE) = รอกันตามลำดับเดียวกัน
  select * into v_unit from public.part_units where id = p_part_unit_id;
  v_top := case when p_operation_ids is not null and array_length(p_operation_ids, 1) >= 1 then p_operation_ids[1]
                else v_primary.operation_id end;
  perform pg_advisory_xact_lock(k.key)
     from (select distinct hashtextextended(coalesce(v_unit.release_id, v_unit.part_master_id, v_primary.release_id, v_primary.part_master_id)::text
                                            || ':' || coalesce(o::text, ''), 0) as key
             from unnest(array[v_primary.operation_id, v_top]) as o
            order by 1) k;

  -- ★ ไฟล์ 44 (F6): โปรเจกต์ปิด / รีลีสยกเลิก แก้สแกนไม่ได้ (กฎเดียวกับการสแกน · ต้องเปิดโปรเจกต์กลับก่อน) — รวมการลบสแกน
  select pm.project_id into v_pid from public.part_master pm where pm.id = coalesce(v_unit.part_master_id, v_primary.part_master_id);
  if v_pid is not null then
    select pj.status into v_pst from public.projects pj where pj.id = v_pid for share;
    if v_pst = 'closed' then return jsonb_build_object('ok', false, 'reason', 'project_closed'); end if;
  end if;
  if coalesce(v_unit.release_id, v_primary.release_id) is not null then
    select * into v_rel from public.releases where id = coalesce(v_unit.release_id, v_primary.release_id) for share;
    if v_rel.mod_cancelled_at is not null then
      return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version);
    end if;
  end if;

  -- อ่านแถวสแกนใหม่หลังได้ล็อก (อีกคนเพิ่งแก้ / ลบ แถวเดียวกัน → ใช้ค่าล่าสุด)
  v_id := v_primary.id;
  select * into v_primary from public.machine_records where id = v_id and quantity > 0;
  if v_primary.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  -- ★ ไฟล์ 44 (F4): เพดานจำนวน
  --   ป้ายใบละชิ้น (label_scope 'unit') : 0 หรือ 1 เท่านั้น
  --   ยอดของรีลีสในขั้นตอนนี้ (ทุกเครื่อง) ≤ releases.qty — ตรวจเฉพาะเมื่อยอดของขั้นตอนนั้น "เพิ่มขึ้น"
  --     (จำนวนไม่เพิ่ม = ผ่านเสมอ · ย้ายไปขั้นตอนอื่น = ขั้นตอนใหม่ได้เพิ่มทั้งจำนวน) · ไม่มีรีลีส / ไม่มีจำนวนสั่ง = ไม่ตรวจ
  if v_rel.label_scope = 'unit' and p_new_qty > 1 then
    return jsonb_build_object('ok', false, 'reason', 'unit_qty');
  end if;
  v_inc := p_new_qty - case when v_top is not distinct from v_primary.operation_id then v_primary.quantity else 0 end;
  if v_inc > 0 and v_rel.id is not null and v_rel.qty is not null then
    select coalesce(sum(mr.quantity), 0) into v_done
      from public.machine_records mr
     where mr.release_id = v_rel.id and mr.operation_id is not distinct from v_top;
    if v_done + v_inc > v_rel.qty then
      return jsonb_build_object('ok', false, 'reason', 'over_qty', 'done', v_done, 'total', v_rel.qty, 'qty', p_new_qty);
    end if;
  end if;

  v_old_ts := v_primary.recorded_at;

  if p_new_qty = 0 then
    delete from public.machine_records
     where part_unit_id = p_part_unit_id
       and machine_id is not distinct from v_primary.machine_id                     -- ★ ไม่ลบแถวของเครื่องอื่น
       and abs(extract(epoch from (recorded_at - v_old_ts))) < 3;
    get diagnostics v_n = row_count;
    if not exists (select 1 from public.machine_records where part_unit_id = p_part_unit_id) then
      update public.part_units set status = 'released'
       where id = p_part_unit_id and status is distinct from 'released';
    end if;
    return jsonb_build_object('ok', true, 'mode', 'delete', 'removed', v_n);
  end if;

  v_perpc := coalesce(
    v_primary.weight / nullif(v_primary.quantity, 0),
    (select pu.weight from public.part_units pu where pu.id = p_part_unit_id),
    (select pm.unit_weight from public.part_units pu join public.part_master pm on pm.id = pu.part_master_id where pu.id = p_part_unit_id),
    0);
  -- ★ น้ำหนักเดิม 0 (ตอนสแกนยังไม่มีน้ำหนัก) → ใช้น้ำหนักต่อชิ้นปัจจุบันของป้าย/เบอร์
  if coalesce(v_perpc, 0) = 0 then
    v_perpc := coalesce(
      nullif((select pu.weight from public.part_units pu where pu.id = p_part_unit_id), 0),
      (select pm.unit_weight from public.part_units pu join public.part_master pm on pm.id = pu.part_master_id where pu.id = p_part_unit_id),
      0);
  end if;
  v_wt := round(case when p_weight is not null then p_weight
                     when p_new_qty = v_primary.quantity and coalesce(v_primary.weight, 0) > 0 then v_primary.weight
                     else p_new_qty * v_perpc end, 3);
  v_new_ts := coalesce(p_recorded_at, v_old_ts);
  v_status := lower(btrim(coalesce(nullif(btrim(coalesce(p_status, '')), ''), v_primary.status)));
  if v_status not in ('finished', 'inprocess') then return jsonb_build_object('ok', false, 'reason', 'bad_status'); end if;

  update public.machine_records
     set quantity           = p_new_qty,
         weight             = v_wt,
         process_seconds    = coalesce(p_process_seconds, process_seconds),
         status             = v_status,
         material_length_mm = coalesce(p_material_length_mm, material_length_mm),
         recorded_at        = v_new_ts
   where id = v_primary.id;

  if p_slow_reason is not null then
    update public.machine_records
       set slow_reason = nullif(btrim(p_slow_reason), ''), slow_note = nullif(btrim(p_slow_note), '')
     where id = v_primary.id;
  end if;

  if p_operation_ids is not null and array_length(p_operation_ids, 1) >= 1 then
    v_first := p_operation_ids[1];
    update public.machine_records set operation_id = v_first where id = v_primary.id;
    delete from public.machine_records
     where part_unit_id = p_part_unit_id and quantity = 0
       and machine_id is not distinct from v_primary.machine_id                     -- ★
       and abs(extract(epoch from (recorded_at - v_old_ts))) < 3;
    if array_length(p_operation_ids, 1) > 1 then
      -- ★ B11: คนทำ = คนทำเดิมของสแกนนี้ (ไม่ใช่คนแก้) · ค่าแช่แข็ง (เบอร์/MDF/INV/REQ/M) = ของเดิม
      insert into public.machine_records
        (machine_id, operation_id, part_master_id, release_id, part_unit_id,
         quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at,
         snap_part_no, snap_mdf_no, snap_inv, snap_req, snap_mod)
      select v_primary.machine_id, t.oid, v_primary.part_master_id, v_primary.release_id, p_part_unit_id,
             0, coalesce(p_material_length_mm, v_primary.material_length_mm), 0, 0, v_status,
             coalesce(v_primary.employee_id, v_emp.id), gen_random_uuid(),
             v_new_ts + (t.i * interval '1 millisecond'),
             v_primary.snap_part_no, v_primary.snap_mdf_no, v_primary.snap_inv, v_primary.snap_req, v_primary.snap_mod
        from unnest(p_operation_ids[2:array_length(p_operation_ids, 1)]) with ordinality as t(oid, i)
       where t.oid is distinct from v_first;
    end if;
  else
    if (p_status is not null and p_status <> '') or p_recorded_at is not null or p_material_length_mm is not null then
      update public.machine_records
         set status             = v_status,
             material_length_mm = coalesce(p_material_length_mm, material_length_mm),
             recorded_at        = case when p_recorded_at is not null then v_new_ts + interval '1 millisecond' else recorded_at end
       where part_unit_id = p_part_unit_id and quantity = 0
         and machine_id is not distinct from v_primary.machine_id                   -- ★
         and abs(extract(epoch from (recorded_at - v_old_ts))) < 3;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'mode', 'set', 'quantity', p_new_qty, 'weight', v_wt);
end;
$function$;

notify pgrst, 'reload schema';
;

-- ═══ 45/47  migration-revert-produced-guard-2026-12-15.sql  (md5 69d7d449) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  ย้อน Modify (revert_release_modify) ต้องไม่ทำให้จำนวนสั่งต่ำกว่าที่ทำไปแล้ว
--             (เจอจากเทส #7 ข้อ 3 · ชุด go-live-3 · ไฟล์ที่ 45 · correction-log 14 · ผู้ใช้อนุมัติ: กฎเดียวกับขาทำ ทุกชนิดป้าย)
--   เดิม: ย้อน "เพิ่มจำนวน" ตรวจแค่ QR ที่เพิ่มยังไม่ถูกสแกน · ไม่เทียบกับยอดที่ทำแล้ว
--         → ป้ายล็อต / ป้ายเก่า (ไม่มีชนิด) สั่ง 3 → M +2 (5) → สแกน 5 → ย้อน M ผ่าน = สั่ง 3 ทำแล้ว 5
--         ย้อน Transfer เข้ารีลีสที่มีอยู่แล้ว (ปลายทางยังเหลือ) ก็ลดจำนวนปลายทางได้ต่ำกว่าที่ปลายทางทำไปแล้ว แบบเดียวกัน
--   แก้: จำนวนหลังย้อน < _relmod_produced (ยอดขั้นตอนที่ทำมากสุด หรือ ชิ้นที่ไม่ใช่ 'released') → 'revert_below_produced:<Part>:<ยอดที่ทำแล้ว>'
--        ทั้ง 2 กรณี · ดูผลก่อน (dry run) ได้เหตุผลเดียวกัน · ผิด 1 รายการ = ไม่ย้อนเลยสักรายการ (เหมือนเดิม)
--   ล็อก: ก่อนเริ่มย้อน ล็อก FOR UPDATE ทุกรีลีสที่ M เหล่านั้นแตะ (ต้นทาง + ปลายทาง Transfer) เรียงตาม id
--         (เดิมล็อกทีละรีลีสตามลำดับรายการ · ต้นทางก่อนปลายทาง)
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / statement_timeout / เหตุผลเดิมทุกตัว / ผลเมื่อสำเร็จ
--   ถอย: rollback-revert-produced-guard.sql (คืนตัวก่อนชุด 3 = ตัวฐานจริง)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.revert_release_modify(p_token text, p_project_id uuid, p_release_order text, p_mode text, p_version text, p_reason text, p_dry_run boolean DEFAULT false, p_doc_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '20s'
AS $function$
declare
  v_emp     public.employees;
  v_ro      text := btrim(coalesce(p_release_order, ''));
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_mode    text := lower(btrim(coalesce(p_mode, '')));
  v_no      integer;
  v_target  text;
  v_batch   uuid := gen_random_uuid();
  v_ids     uuid[];
  v_m       public.release_modifications;
  v_it      public.release_modification_items;
  v_rel     public.releases;
  v_trel    public.releases;
  v_pm      public.part_master;
  v_conf    text;
  v_items   jsonb;
  v_out     jsonb := '[]'::jsonb;
  v_qrs     jsonb;
  v_note    text;
  v_bq      integer;
  v_aq      integer;
  v_n       integer;
  v_used    integer;
  v_cur     text;
  v_to      uuid;
  v_touch   uuid[] := '{}';
  v_rnote   jsonb := '{}'::jsonb;    -- release_id → ข้อความล่าสุด (แจ้งหน้าเครื่อง)
  v_r       uuid;
  v_nrest   integer := 0;
  v_ncanc   integer := 0;
  v_nmove   integer := 0;
  v_date    date := coalesce(p_doc_date, public._relmod_today());
  v_prod    integer;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if coalesce(v_emp.role, '') not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if v_ro = '' then return jsonb_build_object('ok', false, 'reason', 'no_release_order'); end if;
  if not coalesce(p_dry_run, false) and v_reason = '' then return jsonb_build_object('ok', false, 'reason', 'no_reason'); end if;
  if v_mode not in ('cancel', 'rollback') then return jsonb_build_object('ok', false, 'reason', 'bad_mode'); end if;
  if v_date > public._relmod_today() then return jsonb_build_object('ok', false, 'reason', 'future_date', 'detail', 'future_date:' || v_date); end if;
  if v_date < date '2000-01-01' then return jsonb_build_object('ok', false, 'reason', 'bad_date'); end if;
  if exists (select 1 from public.projects pj where pj.id = p_project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;
  v_no := nullif(substring(coalesce(p_version, '') from '(\d+)'), '')::integer;
  if v_no is null or v_no < 0 or v_no > 9999 or (v_mode = 'cancel' and v_no = 0) then
    return jsonb_build_object('ok', false, 'reason', 'bad_version');
  end if;
  v_target := 'M-' || lpad(v_no::text, 3, '0');

  perform pg_advisory_xact_lock(hashtextextended('relmod:' || p_project_id::text || ':' || v_ro, 0));

  -- M ที่จะยกเลิก (เรียงจาก M ที่บันทึกล่าสุดลงมา)
  if v_mode = 'cancel' then
    select * into v_m from public.release_modifications
     where project_id = p_project_id and release_order = v_ro and kind = 'modify' and version_no = v_no;
    if v_m.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found', 'detail', 'not_found:' || v_target); end if;
    if exists (select 1 from public.release_mod_reverts where mod_id = v_m.id) then
      return jsonb_build_object('ok', false, 'reason', 'already_reverted', 'detail', 'already_reverted:' || v_target);
    end if;
    v_ids := array[v_m.id];
  else
    if v_no > 0 then
      select * into v_m from public.release_modifications
       where project_id = p_project_id and release_order = v_ro and kind = 'modify' and version_no = v_no;
      if v_m.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found', 'detail', 'not_found:' || v_target); end if;
      if exists (select 1 from public.release_mod_reverts where mod_id = v_m.id) then
        return jsonb_build_object('ok', false, 'reason', 'target_reverted', 'detail', 'target_reverted:' || v_target);
      end if;
    end if;
    select array_agg(id order by created_at desc, id desc) into v_ids
      from public.release_modifications m
     where m.project_id = p_project_id and m.release_order = v_ro and m.kind = 'modify' and m.version_no > v_no
       and not exists (select 1 from public.release_mod_reverts rv where rv.mod_id = m.id);
    if coalesce(array_length(v_ids, 1), 0) = 0 then
      return jsonb_build_object('ok', false, 'reason', 'nothing_to_revert', 'detail', 'nothing_to_revert:' || v_target);
    end if;
  end if;

  -- ★ ไฟล์ 45: ล็อกทุกรีลีสที่ M เหล่านี้แตะ (ต้นทาง + ปลายทาง Transfer ข้ามใบได้) เรียงตาม id ก่อนเริ่ม → ไม่วนรอกันเอง
  perform 1 from public.releases r
   where r.id in (select i.release_id from public.release_modification_items i where i.mod_id = any(v_ids)
                  union
                  select nullif(i.after->>'to_release_id', '')::uuid from public.release_modification_items i where i.mod_id = any(v_ids))
   order by r.id
     for update;

  begin   -- ★ subtransaction: ผิดตรงไหน = ไม่ย้อนเลยสักรายการ (dry-run ก็ย้อนทิ้งตอนจบ)
    perform set_config('mls.relmod_revert', 'on', true);
    for v_m in select m.* from public.release_modifications m join unnest(v_ids) with ordinality u(id, ord) on u.id = m.id
                order by u.ord loop

      -- ชนกับ M ที่บันทึกหลังจากนี้ (ทุก Release Order ในโปรเจค — Transfer ข้ามใบได้) และยังใช้อยู่ ?
      select string_agg(distinct m2.version || case when m2.release_order <> v_ro then ' · ' || m2.release_order else '' end, ', ')
        into v_conf
        from public.release_modifications m2
       where m2.project_id = p_project_id and m2.kind = 'modify' and m2.id <> v_m.id
         and (m2.created_at, m2.id) > (v_m.created_at, v_m.id)
         and not exists (select 1 from public.release_mod_reverts rv where rv.mod_id = m2.id)
         and exists (
           select 1 from public.release_modification_items a, public.release_modification_items b
            where a.mod_id = v_m.id and b.mod_id = m2.id
              and ( (a.type <> 'inv' and b.type <> 'inv' and (
                        a.release_id = b.release_id
                     or a.release_id::text = b.after->>'to_release_id'
                     or a.after->>'to_release_id' = b.release_id::text
                     or a.after->>'to_release_id' = b.after->>'to_release_id'))
                 or (a.type = 'inv' and b.type = 'inv' and a.part_master_id = b.part_master_id)));
      if v_conf is not null then raise exception 'revert_conflict:%:%', v_m.version, v_conf; end if;

      v_items := '[]'::jsonb;
      for v_it in select * from public.release_modification_items where mod_id = v_m.id order by seq desc loop
        v_qrs := '[]'::jsonb; v_to := null; v_n := 0;
        select * into v_rel from public.releases where id = v_it.release_id for update;
        if v_rel.id is null then raise exception 'revert_missing:%', v_it.part_no; end if;
        v_bq := nullif(v_it.before->>'qty', '')::integer;
        v_aq := nullif(v_it.after->>'qty', '')::integer;

        if v_it.type = 'qty' then
          if v_rel.qty is distinct from v_aq then raise exception 'revert_state_changed:%', v_it.part_no; end if;
          if v_aq > v_bq then
            v_qrs := public._relmod_cancel_qrs(v_rel.id, v_it.after->'qr', v_m.version, v_m.id,
                                               'ยกเลิก ' || v_m.version, coalesce(nullif(v_reason, ''), '-'), v_it.part_no);
            v_ncanc := v_ncanc + jsonb_array_length(v_qrs);
            -- ★ ไฟล์ 45: คืนจำนวนแล้วต้องไม่ต่ำกว่าที่ทำไปแล้ว (กฎเดียวกับลดจำนวนใน apply_release_modify · ทุกชนิดป้าย)
            v_prod := public._relmod_produced(v_rel.id);
            if v_bq < v_prod then raise exception 'revert_below_produced:%:%', v_it.part_no, v_prod; end if;
            v_note := format('คืนจำนวน %s → %s · ยกเลิก QR ที่เพิ่ม %s ใบ', v_aq, v_bq, jsonb_array_length(v_qrs));
          else
            v_qrs := public._relmod_restore_qrs(v_rel.id, v_it.after->'qr', v_it.part_no);
            v_nrest := v_nrest + jsonb_array_length(v_qrs);
            v_note := format('คืนจำนวน %s → %s · คืน QR %s ใบ', v_aq, v_bq, jsonb_array_length(v_qrs));
          end if;
          update public.releases set qty = v_bq where id = v_rel.id;

        elsif v_it.type = 'inv' then
          select * into v_pm from public.part_master where id = v_it.part_master_id for update;
          if v_pm.id is null then raise exception 'revert_missing:%', v_it.part_no; end if;
          if coalesce(v_pm.material, v_pm.inventory_code, '') <> coalesce(v_it.after->>'inv', '') then
            raise exception 'revert_inv_changed:%:%', v_it.part_no, coalesce(v_pm.material, v_pm.inventory_code, '-');
          end if;
          update public.part_master set material = v_it.before->>'inv' where id = v_pm.id;
          v_note := format('INV Code %s → %s (คืนค่าเดิม)', coalesce(v_it.after->>'inv', '-'), coalesce(v_it.before->>'inv', '-'));

        elsif v_it.type = 'cancel' then
          if v_rel.mod_cancelled_at is null or v_rel.qty is distinct from v_aq then
            raise exception 'revert_state_changed:%', v_it.part_no;
          end if;
          v_qrs := public._relmod_restore_qrs(v_rel.id, v_it.after->'qr', v_it.part_no);
          v_nrest := v_nrest + jsonb_array_length(v_qrs);
          update public.releases set qty = v_bq, mod_cancelled_at = null, mod_cancel_keep = null where id = v_rel.id;
          v_note := format('เปิด Part กลับมา · จำนวน %s → %s · คืน QR %s ใบ', v_aq, v_bq, jsonb_array_length(v_qrs));

        elsif v_it.type = 'transfer' then
          v_n := coalesce(nullif(v_it.after->>'moved', '')::integer, 0);
          v_to := nullif(v_it.after->>'to_release_id', '')::uuid;
          if v_rel.qty is distinct from v_aq then raise exception 'revert_state_changed:%', v_it.part_no; end if;
          select * into v_trel from public.releases where id = v_to for update;
          if v_trel.id is null then raise exception 'revert_missing:%', coalesce(v_it.after->>'to_part_no', v_it.part_no); end if;
          -- ชิ้นที่ย้ายไป ต้องยังอยู่ที่ปลายทาง + ยังไม่ถูกใช้
          select count(*) filter (where pu.id is null
                                     or pu.release_id is distinct from v_to
                                     or coalesce(pu.status, '') <> 'released'
                                     or exists (select 1 from public.machine_records mr where mr.part_unit_id = pu.id))
            into v_used
            from jsonb_array_elements_text(coalesce(v_it.after->'qr', '[]'::jsonb)) q(code)
            left join public.part_units pu on pu.qr_code = q.code;
          if v_used > 0 then raise exception 'revert_used:%:%', coalesce(v_it.after->>'to_part_no', v_it.part_no), v_used; end if;
          select coalesce(jsonb_agg(qr_code order by unit_no), '[]'::jsonb) into v_qrs
            from public.part_units where release_id = v_to
             and qr_code in (select jsonb_array_elements_text(coalesce(v_it.after->'qr', '[]'::jsonb)));
          if jsonb_array_length(v_qrs) <> v_n then raise exception 'revert_state_changed:%', v_it.part_no; end if;
          update public.part_units
             set part_master_id = v_rel.part_master_id, release_id = v_rel.id, mod_note = null
           where release_id = v_to and qr_code in (select jsonb_array_elements_text(v_qrs));
          update public.releases
             set qty = qty + v_n,
                 mod_cancelled_at = case when mod_cancel_keep = 'moved' then null else mod_cancelled_at end,
                 mod_cancel_keep  = case when mod_cancel_keep = 'moved' then null else mod_cancel_keep end
           where id = v_rel.id;
          if v_trel.qty - v_n <= 0 then
            -- Release ปลายทางถูกสร้างจาก Transfer นี้ และว่างแล้ว → ลบออก (ถ้ามีงานผูกอยู่ = ไม่ให้ยกเลิก)
            if exists (select 1 from public.part_units where release_id = v_to)
               or exists (select 1 from public.machine_records where release_id = v_to) then
              raise exception 'revert_target_locked:%', coalesce(v_it.after->>'to_part_no', '?');
            end if;
            begin
              delete from public.releases where id = v_to;
            exception when foreign_key_violation then
              raise exception 'revert_target_locked:%', coalesce(v_it.after->>'to_part_no', '?');
            end;
            if coalesce((v_it.after->>'created_part')::boolean, false)
               and not exists (select 1 from public.releases where part_master_id = v_trel.part_master_id) then
              begin
                delete from public.part_master where id = v_trel.part_master_id;
              exception when foreign_key_violation then null;   -- ถูกใช้ที่อื่น (BOM ฯลฯ) → เก็บไว้
              end;
            end if;
            v_to := null;
          else
            -- ★ ไฟล์ 45: ปลายทางที่ยังอยู่ = ลดจำนวน → ต้องไม่ต่ำกว่าที่ปลายทางทำไปแล้ว
            v_prod := public._relmod_produced(v_to);
            if v_trel.qty - v_n < v_prod then
              raise exception 'revert_below_produced:%:%', coalesce(v_it.after->>'to_part_no', v_it.part_no), v_prod;
            end if;
            update public.releases set qty = qty - v_n where id = v_to;
            v_touch := v_touch || v_to;
            v_rnote := v_rnote || jsonb_build_object(v_to::text,
                         format('%s ถูกยกเลิก · ย้าย %s ชิ้นกลับไป %s · %s', v_m.version, v_n, v_it.part_no, v_ro));
          end if;
          v_nmove := v_nmove + v_n;
          v_note := format('ย้ายกลับ %s ชิ้น จาก %s · %s (QR เดิม)', v_n, coalesce(v_it.after->>'to_part_no', '?'),
                           coalesce(v_it.after->>'to_release_order', v_ro));
        else
          raise exception 'bad_type:%', coalesce(v_it.type, '?');
        end if;

        v_touch := v_touch || v_rel.id;
        v_rnote := v_rnote || jsonb_build_object(v_rel.id::text, format('%s ถูกยกเลิก · %s', v_m.version, v_note));
        v_items := v_items || jsonb_build_object('seq', v_it.seq, 'type', v_it.type, 'part_no', v_it.part_no,
                                                 'note', v_note, 'qr', v_qrs);
      end loop;

      insert into public.release_mod_reverts(project_id, release_order, mod_id, version, batch_id, mode, target_version,
                                             reason, actor_id, actor_name, detail, doc_date)
        values (p_project_id, v_ro, v_m.id, v_m.version, v_batch, v_mode,
                case when v_mode = 'rollback' then v_target end,
                coalesce(nullif(v_reason, ''), '-'), v_emp.id, v_emp.name, jsonb_build_object('items', v_items), v_date);
      v_out := v_out || jsonb_build_object('version', v_m.version, 'items', v_items);
    end loop;

    -- ค่าต่อ Release (M ล่าสุดที่ยังใช้ · ล็อก Finished · ข้อความแจ้งหน้าเครื่อง) + MDF NO. ของทั้งใบ
    foreach v_r in array (select coalesce(array_agg(distinct x), '{}') from unnest(v_touch) x) loop
      if exists (select 1 from public.releases where id = v_r) then
        perform public._relmod_refresh_release(v_r, v_rnote->>(v_r::text));
      end if;
    end loop;
    v_cur := public._relmod_refresh_mdf(p_project_id, v_ro);
    perform set_config('mls.relmod_revert', 'off', true);

    if coalesce(p_dry_run, false) then raise exception 'relmod_dry_run'; end if;
    return jsonb_build_object('ok', true, 'batch_id', v_batch, 'current', v_cur, 'reverted', v_out, 'doc_date', v_date,
                              'restored_qr', v_nrest, 'cancelled_qr', v_ncanc, 'moved_back', v_nmove);
  exception
    when raise_exception then
      if sqlerrm = 'relmod_dry_run' then   -- ดูผลก่อน: ย้อนทิ้งทั้งหมดแล้วคืนสิ่งที่จะเกิด
        return jsonb_build_object('ok', true, 'dry_run', true, 'current', v_cur, 'reverted', v_out,
                                  'restored_qr', v_nrest, 'cancelled_qr', v_ncanc, 'moved_back', v_nmove);
      end if;
      return jsonb_build_object('ok', false, 'reason', split_part(sqlerrm, ':', 1), 'detail', sqlerrm);
    when others then
      return jsonb_build_object('ok', false, 'reason', 'error', 'detail', sqlerrm);
  end;
end; $function$;

notify pgrst, 'reload schema';
;

-- ═══ 46/47  migration-old-qr-scan-guard-2026-12-16.sql  (md5 554e71d6) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-16  ทางสแกน QR เก่า (record_scan_by_qr / record_scan_by_qr_idem) ใช้กฎเดียวกับการสแกนหลัก
--             (เจอจากการยิงเช็ก #7 ข้อ 2 ก่อนเขียนเทส idem · ชุด go-live-3 · ไฟล์ที่ 46 · correction-log 15 · ผู้ใช้อนุมัติ 2026-12-16)
--   เดิม: ทางนี้ตรวจแค่ "token ยังไม่หมดอายุ" แล้วบันทึก scan_logs เลย
--         → รับสแกนของโปรเจกต์ที่ปิดแล้ว · รีลีสที่ถูกยกเลิกใน Modify · บัญชีพนักงานที่ถูกปิดใช้งาน
--         (การสแกนหลัก record_machine_work กันทั้ง 3 อย่างแล้ว — ไฟล์ 40 / 44) · ตัว idem คืนผลที่จำไว้จาก client_id โดยไม่ตรวจ token
--   ใครเรียก: แอปปัจจุบันไม่สร้างงานแบบนี้เข้าคิวแล้ว · เหลืองานเก่าที่ค้างในคิวแท็บเล็ต (เว็บ go-live-sec-1 / ปัจจุบัน ซิงค์ผ่าน _idem
--             ถ้าไม่มีตัว _idem ถึงเรียกตัวเดิม) · ทั้ง 2 ตัวเรียกตรงผ่าน PostgREST ได้ (anon) → อุดทั้ง 2 ชั้น
--   แก้ record_scan_by_qr: ตั๋วผ่าน _mls_session_employee (บัญชีต้องเปิดใช้ · ตัวเดียวกับ record_machine_work · ตั๋วที่ถูกแทนยังส่งงานค้างได้เหมือนเดิม)
--        → หา QR → ล็อกแถวโปรเจกต์ FOR SHARE ตรวจ 'project_closed' → ล็อกแถวรีลีส FOR SHARE ตรวจ 'release_cancelled' → _scan_core (ไม่แตะ)
--        ลำดับล็อก projects → releases → part_units (ใน _scan_core) = ลำดับเดียวกับ record_machine_work / Modify (releases ก่อน part_units)
--        ออฟฟิศปิด / ยกเลิกพร้อมกับที่สแกน: ออฟฟิศถือก่อน = สแกนรอแล้วได้เหตุผลใหม่ · สแกนถือก่อน = ออฟฟิศรอสแกน commit
--   แก้ record_scan_by_qr_idem: ตรวจตั๋ว + บัญชีเปิดใช้ ก่อนคืนผลที่จำไว้ · ส่งซ้ำ client_id เดิมยังได้ผลเดิม (ไม่บันทึกซ้ำ) แม้โปรเจกต์ปิดทีหลัง
--   เหตุผลที่คืน: unauthorized / project_closed / release_cancelled = ชุดที่เว็บ go-live-sec-1 รู้จักอยู่แล้ว (คิวย้ายงานไป "งานค้างซิงค์")
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / ผลเมื่อสำเร็จ / no_station / not_found / duplicate / _scan_core
--   ถอย: rollback-old-qr-scan-guard.sql (คืน 2 ตัวก่อนชุด 3 = ตัวฐานจริง)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.record_scan_by_qr(p_token uuid, p_qr text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp  public.employees;
  v_unit public.part_units;
  v_pm   public.part_master;
  v_rel  public.releases;
  v_pst  text;
begin
  -- ★ ไฟล์ 46: ตั๋วตัวเดียวกับ record_machine_work — หมดอายุ / ออกจากระบบ / บัญชีปิด = unauthorized
  v_emp := public._mls_session_employee(p_token::text);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null or v_emp.operation_id is null then return jsonb_build_object('ok', false, 'reason', 'no_station'); end if;
  select * into v_unit from public.part_units where qr_code = trim(p_qr) limit 1;
  if v_unit.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  select * into v_pm from public.part_master where id = v_unit.part_master_id;

  -- ★ ไฟล์ 46: โปรเจกต์ปิด / รีลีสยกเลิก — อ่านจากแถวที่ล็อก FOR SHARE (กดพร้อมกับออฟฟิศก็ไม่หลุด · ไฟล์ 40)
  if v_pm.project_id is not null then
    select pj.status into v_pst from public.projects pj where pj.id = v_pm.project_id for share;
    if v_pst = 'closed' then
      return jsonb_build_object('ok', false, 'reason', 'project_closed');
    end if;
  end if;
  if v_unit.release_id is not null then
    select * into v_rel from public.releases where id = v_unit.release_id for share;
    if v_rel.mod_cancelled_at is not null then
      return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version, 'part_no', v_pm.part_no,
                                'message', format('%s ถูกยกเลิกใน %s — หยุดทำ · บันทึกไม่ได้', v_pm.part_no, coalesce(v_rel.mod_version, 'Modify')));
    end if;
  end if;

  return public._scan_core(v_unit.id, v_emp.machine_id, v_emp.operation_id, v_emp.id);
end $function$
;

CREATE OR REPLACE FUNCTION public.record_scan_by_qr_idem(p_token uuid, p_qr text, p_client_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cached jsonb;
  res    jsonb;
begin
  -- ไม่มี client_id → เรียกตรง (ตัวจริงตรวจตั๋ว / กฎครบ)
  if p_client_id is null then
    return public.record_scan_by_qr(p_token, p_qr);
  end if;
  -- ★ ไฟล์ 46: ตรวจตั๋ว + บัญชีเปิดใช้ก่อน — เดิมคืนผลที่จำไว้ให้ใครก็ได้ที่รู้ client_id
  if (public._mls_session_employee(p_token::text)).id is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized');
  end if;
  -- เคยทำ client_id นี้แล้ว → คืนผลเดิม (ไม่บันทึกซ้ำ · โปรเจกต์ปิดทีหลังก็ยังตอบผลเดิม = งานนั้นบันทึกไปแล้วจริง)
  select result into cached from public.scan_idem where client_id = p_client_id;
  if found then
    return cached;
  end if;
  -- ยังไม่เคย → เรียกตัวจริง · scan + insert idem อยู่ transaction เดียวกัน (commit/rollback พร้อมกัน)
  res := public.record_scan_by_qr(p_token, p_qr);
  -- จำเฉพาะที่สำเร็จ (ok=true) — fail เชิงตรรกะ (เช่น not_found) ยังลองใหม่ได้หลัง office กู้ข้อมูล (retryRejected)
  if coalesce((res->>'ok')::boolean, false) then
    insert into public.scan_idem (client_id, result)
    values (p_client_id, res)
    on conflict (client_id) do nothing;
  end if;
  return res;
end
$function$
;

notify pgrst, 'reload schema';
;

-- ═══ 47/47  migration-upload-ticket-session-2026-12-16.sql  (md5 2dd43bba) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-16  ตั๋วอัปโหลด (รูปแพ็ก / PDF แบบ) ผูกกับ session · ตั๋วรูปแพ็กตรวจบัญชีเปิด · PDF เขียน / ลบ เฉพาะออฟฟิศ
--             (เจอจากการยิงเช็ก #7 ข้อ 5 ก่อนเขียน test_61 · ชุด go-live-3 · ไฟล์ที่ 47 · correction-log 16 · ผู้ใช้อนุมัติ 2026-12-16)
--   เดิม: S1 ตั๋วรูปแพ็ก (_upload_ticket_ok) ไม่ดูว่าบัญชียังเปิด → ตั๋วที่ได้ก่อนปิดบัญชี อัปรูปได้จนตั๋วหมดอายุ (20 นาที)
--         S2 ตั๋วทั้ง 2 แบบไม่ผูก session → ออกจากระบบ / ถูกบังคับออก / เปลี่ยนรหัส (ตัด session อื่น) แล้ว ตั๋วเดิมยังใช้ได้จนหมดอายุ
--            และ session ที่ถูกแทนยังขอตั๋วใหม่ได้ (ตัวออกตั๋วใช้ _mls_session_employee ซึ่งไม่ดู superseded_at)
--         S3 ทุก role ขอตั๋ว PDF ได้ → operator ดู / อัปโหลด / ลบ PDF แบบได้ (หน้าเครื่องไม่ใช้ PDF เลย · operator เข้าหน้าออฟฟิศไม่ได้ เด้งไป /station)
--   แก้: upload_tickets + คอลัมน์ session_token (ตั๋วนี้ออกให้ session ไหน)
--        ตัวออกตั๋ว packing_upload_ticket / release_pdf_ticket: session ต้องยังอยู่ · ไม่หมดอายุ · ไม่ถูกแทน · บัญชีเปิด → บันทึก session_token
--        ตัวตรวจตั๋ว _upload_ticket_ok / _release_pdf_ticket_ok: บัญชีเปิด + session ของตั๋วยังใช้ได้ (ยังอยู่ · ไม่หมดอายุ · ไม่ถูกแทน)
--          → ออกจากระบบ (ลบ session) / ถูกบังคับออก / ถูกแทน (superseded) / เปลี่ยนรหัส (ตัด session อื่น) = ตั๋วของ session นั้นใช้ไม่ได้ทันที
--          → ผูกกับ session ไม่ใช่กับคน: บัญชีออฟฟิศที่เปิดหลายเครื่อง (multi_session) ออกจากระบบเครื่องหนึ่ง ตั๋วของเครื่องอื่นยังใช้ได้
--          → ไม่ต้องแก้ logout / authz_force_logout / change_my_password (ไม่ต้องลบตั๋วเอง)
--        PDF เขียน: policy restrictive ใหม่ 3 ตัว (INSERT / UPDATE / DELETE) ต้องเป็นตั๋วของ admin / office / supervisor (role ปัจจุบันของพนักงาน)
--          อ่าน (SELECT / list / signed URL / download) = ทุกคนที่ล็อกอินเหมือนเดิม
--   ตั๋วเก่าที่ออกก่อนรันไฟล์นี้ (session_token ว่าง · อายุ ≤ 20 นาที): ใช้ต่อได้จนหมดอายุ แต่ต้องบัญชีเปิด (เว็บที่เปิดค้างไม่สะดุดตอนขึ้นจริง)
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / ผลตอบ ของ 4 ฟังก์ชันเดิม · policy "mls release-pdfs need ticket" และ policy อื่นเดิมทั้งหมด
--               bucket · go-live-sec-check 8/8 · go-live-2-check (policy release_pdfs_* ยังอยู่)
--   ถอย: rollback-upload-ticket-session.sql (คืน 4 ฟังก์ชันตัวฐานจริง · ลบ policy / ฟังก์ชันใหม่ / คอลัมน์)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล (เพิ่มคอลัมน์ว่าง)
-- ═══════════════════════════════════════════════════════════════════════

alter table public.upload_tickets add column if not exists session_token uuid;

-- ── ตัวออกตั๋ว ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.packing_upload_ticket(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; v_tok uuid; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  -- ★ ไฟล์ 47: session ต้องยังใช้ได้ (ไม่หมดอายุ · ไม่ถูกแทน) + บัญชีเปิด · ตั๋วผูก session
  select s.employee_id, s.token into v_emp, v_tok
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.expires_at > now() and s.superseded_at is null and e.active
   limit 1;
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at, session_token)
  values (v_emp, 'packing-photos', v_exp, v_tok) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end;
$function$;

CREATE OR REPLACE FUNCTION public.release_pdf_ticket(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; v_tok uuid; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  -- ★ ไฟล์ 47: session ต้องยังใช้ได้ (ไม่หมดอายุ · ไม่ถูกแทน) + บัญชีเปิด · ตั๋วผูก session
  --   ทุก role ขอได้ (อ่าน PDF) · เขียน / ลบ ตรวจ role ที่ policy (_release_pdf_write_ok)
  select s.employee_id, s.token into v_emp, v_tok
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.expires_at > now() and s.superseded_at is null and e.active
   limit 1;
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at, session_token)
  values (v_emp, 'release-pdfs', v_exp, v_tok) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end $function$;

-- ── ตัวตรวจตั๋ว ───────────────────────────────────────────────────────────────
--   ตั๋วใช้ได้ = ของ bucket นี้ · ไม่หมดอายุ · บัญชีเจ้าของตั๋วเปิด · session ของตั๋วยังอยู่ ไม่หมดอายุ ไม่ถูกแทน
--   (ตั๋วเก่าก่อนไฟล์นี้ session_token ว่าง → ข้ามข้อ session · หมดอายุเองใน 20 นาที)
CREATE OR REPLACE FUNCTION public._upload_ticket_ok(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.upload_tickets t
      join public.employees e on e.id = t.employee_id
     where t.bucket = p_bucket
       and t.expires_at > now()
       and t.id::text = split_part(coalesce(p_name, ''), '/', 1)
       and e.active
       and (t.session_token is null or exists (
             select 1 from public.sessions s
              where s.token = t.session_token and s.expires_at > now() and s.superseded_at is null))
  );
$function$;

-- role ปัจจุบันของเจ้าของตั๋ว PDF ใน header คำขอนี้ (ตั๋วใช้ไม่ได้ = null) · ใช้ภายในเท่านั้น
CREATE OR REPLACE FUNCTION public._release_pdf_ticket_role()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare h json; v text; r text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then return null; end;
  if h is null then return null; end if;
  v := coalesce(substring(h->>'x-client-info' from 'mls-ticket=([0-9a-fA-F-]{36})'), h->>'x-mls-ticket');
  if v is null or v !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return null; end if;
  select e.role into r
    from public.upload_tickets t join public.employees e on e.id = t.employee_id
   where t.id = v::uuid and t.bucket = 'release-pdfs' and t.expires_at > now() and e.active
     and (t.session_token is null or exists (
           select 1 from public.sessions s
            where s.token = t.session_token and s.expires_at > now() and s.superseded_at is null));
  return r;
end $function$;
revoke all on function public._release_pdf_ticket_role() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public._release_pdf_ticket_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return public._release_pdf_ticket_role() is not null;   -- ★ ไฟล์ 47: + session ของตั๋วยังใช้ได้
end $function$;

-- เขียน / ลบ PDF: ตั๋วใช้ได้ + เจ้าของตั๋วเป็น admin / office / supervisor
CREATE OR REPLACE FUNCTION public._release_pdf_write_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return coalesce(public._release_pdf_ticket_role() in ('admin', 'office', 'supervisor'), false);
end $function$;
revoke all on function public._release_pdf_write_ok() from public;
grant execute on function public._release_pdf_write_ok() to anon, authenticated, service_role;

-- ── policy เขียน PDF (restrictive · ซ้อนกับ "mls release-pdfs need ticket") ───────────────
drop policy if exists "mls release-pdfs office insert" on storage.objects;
create policy "mls release-pdfs office insert" on storage.objects
  as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());
drop policy if exists "mls release-pdfs office update" on storage.objects;
create policy "mls release-pdfs office update" on storage.objects
  as restrictive for update to anon, authenticated
  using (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok())
  with check (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());
drop policy if exists "mls release-pdfs office delete" on storage.objects;
create policy "mls release-pdfs office delete" on storage.objects
  as restrictive for delete to anon, authenticated
  using (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());
;

commit;

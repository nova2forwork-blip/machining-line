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

-- ════════════════════════════════════════════════════════════════════════
-- go-live-4.sql — ชุด 4 ช่วง A: ล้างสแกนเฉพาะขั้นตอน (docs/plan-rework-scrap.md · #8 · ผู้ใช้อนุมัติ 2026-12-23)
-- ลำดับขึ้น: go-live-1 → 2 → sec → 3 → sec2 → 4 · ตรวจ: go-live-4-check.sql · ถอย: go-live-4-rollback.sql (ถอยก่อน sec2)
--   1) scan_archive: แถวสแกนที่ถูกเอาออก / ลดจำนวน ผ่านทางในข้อ 2–3 เก็บทั้งแถวใน transaction เดียวกับการลบ
--      (ล้างทั้งรีลีส / ลบรีลีส / ลบโปรเจกต์ และ set_release_machine_done ยังไม่เข้าตารางนี้)
--   2) scan_clear / scan_clear_preview (admin / supervisor · ต้องมีเหตุผล)
--   3) ทางลบเดิม (edit_scan · authz_clear_scans_unit) ใช้กติกาปลายน้ำเดียวกัน · remove_assembly_child เก็บประวัติ
--   4) สแกนที่ล้าง / เอาออกแล้ว ไม่กลับมาจากคิวออฟไลน์ (client_id เดิม หรือรอบเดียวกัน) · การนำเข้าไฟล์ · "กู้เฉพาะที่หายไป"
-- ไม่แตะข้อมูลเดิม · รันซ้ำได้ · ชื่อ / พารามิเตอร์ของ RPC เดิมไม่เปลี่ยน
-- ════════════════════════════════════════════════════════════════════════
begin;

do $$
begin
  if to_regprocedure('public._mls_queue_employee(text)') is null then
    raise exception 'ยังไม่ได้รัน go-live-sec2.sql — ต้องขึ้น sec2 ก่อนชุด 4';
  end if;
end $$;

create table if not exists public.scan_archive (
  id           uuid primary key default gen_random_uuid(),
  action_id    uuid not null,
  why          text not null check (why in ('clear', 'scrap', 'edit')),
  project_id   uuid references public.projects(id) on delete cascade,
  release_id   uuid,                  -- ไม่ผูก FK: ลบรีลีส / ป้ายทีหลัง หลักฐานต้องยังอยู่
  part_unit_id uuid,
  qr_code      text,
  part_no      text,
  source       text not null check (source in ('machine_records', 'scan_logs')),
  row_id       uuid,
  row_data     jsonb not null,
  operation_id uuid,
  op_name      text,
  qty_removed  integer not null default 0,
  reason_code  text not null,
  note         text,
  actor_id     uuid,
  actor_code   text,
  actor_name   text,
  gone         boolean not null default true,   -- แถวถูกเอาออกจริงและต้องไม่กลับมา (false = แค่ลดจำนวน / ย้ายขั้น หรือกู้กลับมาแล้ว)
  created_at   timestamptz not null default now()
);
create index if not exists scan_archive_unit on public.scan_archive (part_unit_id, created_at desc);
create index if not exists scan_archive_action on public.scan_archive (action_id);
create index if not exists scan_archive_project on public.scan_archive (project_id, created_at desc);
alter table public.scan_archive add column if not exists gone boolean not null default true;   -- ฐานทดสอบที่เคยรันรุ่นก่อนของไฟล์นี้
drop index if exists public.scan_archive_client;
create index if not exists scan_archive_client on public.scan_archive (left(row_data->>'client_id', 34)) where gone;
create index if not exists scan_archive_row on public.scan_archive (row_id) where gone;
alter table public.scan_archive enable row level security;
revoke all on table public.scan_archive from anon, authenticated;

-- operations.seq ข้ามชนิดงานเชื่อไม่ได้ (ติดกระจกอาจเลขน้อยกว่าแผง) → เรียงตามชนิดงานก่อน แล้วค่อย seq
create or replace function public._scan_op_rank(p_op uuid)
returns integer language sql stable security definer set search_path to 'public' as $$
  select case coalesce(o.op_type, 'machining') when 'machining' then 0 when 'assembly' then 1 when 'panel' then 2 when 'glazing' then 3 else 4 end * 100000
         + least(greatest(coalesce(o.seq, 0), 0), 99999)
    from public.operations o where o.id = p_op;
$$;

-- รอบของแถวสแกน (grp): ขั้นหลัก + ขั้นที่ติ๊กร่วม = รอบเดียวกัน · เครื่องเดียวกันเท่านั้น · val = ยอดของแถว 0 (ติ๊กร่วม) = ยอดของแถวหลัก
--   หน้าเครื่องส่ง client_id แบบ v8: 34 ตัวแรกเหมือนกันทั้งรอบ (src/roundId.js) → ผูกตรงๆ ไม่ดูเวลา
--   แถวเก่าไม่มีรหัสรอบ: แถว 0 ผูกกับแถวหลักขั้นอื่นของเครื่องเดียวกัน ใกล้สุดใน 3 วิ หรือก่อนหน้าไม่เกิน 60 วิ (เน็ตช้า) ถ้าไม่ใช่แถวปิดงาน
create or replace function public._scan_rounds(p_units uuid[])
returns table(id uuid, unit uuid, machine uuid, op uuid, at timestamptz, qty integer, grp text, val integer)
language sql stable security definer set search_path to 'public' as $$
  with r as (
    select mr.*, case when substr(mr.client_id::text, 15, 1) = '8' then left(mr.client_id::text, 34) || ':' || coalesce(mr.machine_id::text, '') end as g
      from public.machine_records mr where mr.part_unit_id = any(p_units))
  select r.id, r.part_unit_id, r.machine_id, r.operation_id, r.recorded_at, r.quantity,
         coalesce(r.g, m.g, m.id::text, r.id::text),
         case when r.quantity > 0 then r.quantity
              when r.g is not null then coalesce((select max(x.quantity) from r x where x.g = r.g and x.part_unit_id = r.part_unit_id), 0)
              else coalesce(m.quantity, 0) end
    from r
    left join lateral (
      select x.id, x.g, x.quantity from r x
       where r.quantity = 0 and r.g is null and x.quantity > 0 and x.part_unit_id = r.part_unit_id and x.machine_id = r.machine_id
         and x.operation_id is distinct from r.operation_id
         and (abs(extract(epoch from (r.recorded_at - x.recorded_at))) < 3
              or (x.recorded_at between r.recorded_at - interval '60 seconds' and r.recorded_at
                  and not exists (select 1 from r y where y.part_unit_id = r.part_unit_id and y.machine_id = r.machine_id and y.quantity > 0
                                                      and y.operation_id is not distinct from r.operation_id and y.recorded_at <= r.recorded_at)))
       order by abs(extract(epoch from (r.recorded_at - x.recorded_at))), x.id limit 1) m on true;
$$;

-- client_id ของขั้นที่ "แก้ขั้นตอน" เพิ่มเข้ารอบเดิม: รอบ v8 ได้เลขว่างตัวถัดไปของรอบ (ไม่ซ้ำกับตัวที่ค้างคิวหรือเคยเอาออก) · รอบเก่า = สุ่ม
create or replace function public._scan_round_id(p_client uuid)
returns uuid language sql volatile security definer set search_path to 'public' as $$
  select coalesce(
    (select c.id from (select (left(p_client::text, 34) || lpad(to_hex(n), 2, '0'))::uuid as id, n from generate_series(128, 255) n) c
      where substr(p_client::text, 15, 1) = '8'
        and not exists (select 1 from public.machine_records m where m.client_id = c.id)
        and not exists (select 1 from public.scan_archive a where left(a.row_data->>'client_id', 34) = left(p_client::text, 34) and a.row_data->>'client_id' = c.id::text)
      order by c.n limit 1),
    gen_random_uuid());
$$;

-- แถวที่ต้องไปด้วยกันเมื่อล้างสแกน 1 รายการ: ทั้งรอบ (ขั้นหลัก + ขั้นที่ติ๊กร่วม) · ไม่ข้ามไปแถวของเครื่องอื่น
--   ป้ายใบละชิ้น = ทุกรอบของขั้นนั้นในเครื่องเดียวกัน (In Process → Finished ที่นับ 0)
--   ป้ายหลายชิ้น = เฉพาะรอบนั้น · ขั้นไหนไม่เหลือยอดแล้ว เก็บแถวปิดงาน (นับ 0) ของขั้นนั้นไปด้วย
create or replace function public._scan_drop_ids(p_unit uuid, p_record uuid)
returns uuid[] language plpgsql stable security definer set search_path to 'public' as $$
declare v_scope text; v_ids uuid[];
begin
  select r.label_scope into v_scope from public.part_units u join public.releases r on r.id = u.release_id where u.id = p_unit;
  with s as materialized (select * from public._scan_rounds(array[p_unit])),
  me as (select * from s where s.id = p_record),
  d as (select s.* from s where s.grp in (
          select b.grp from s b, me where b.id = me.id or (v_scope = 'unit' and b.machine = me.machine and b.op is not distinct from me.op)))
  select array_agg(x.id) into v_ids from (
    select d.id from d
    union
    select z.id from s z, me
     where z.qty = 0 and z.machine = me.machine
       and exists (select 1 from d where d.op is not distinct from z.op and d.qty > 0)
       and not exists (select 1 from s k where k.qty > 0 and k.id not in (select d.id from d)
                                           and (k.grp = z.grp or (k.machine = z.machine and k.op is not distinct from z.op)))) x;
  return coalesce(v_ids, '{}');
end $$;

-- ตรวจปลายน้ำ: เทียบยอดต่อขั้นก่อน / หลังเอาแถวออก (p_drop) หรือแก้แถว (p_chg → จำนวน p_qty ในขั้น p_ops)
--   lvl 1 = ป้ายใบนี้ · lvl 2 = ทั้งล็อต (ป้ายรุ่นเก่า / ป้ายรวมล็อต: ยอดสแกนที่ใบหนึ่ง แต่ใส่แม่หรือทำขั้นหลังด้วยอีกใบได้)
--   reason: in_parent (อยู่ในแม่) · has_children (เป็นแม่ที่ยังมีลูก) · has_later (ขั้นหลังจากนั้นยังมียอด) · ไม่มี reason = ผ่าน
--   ข้อมูลเก่าที่ขั้นหลังมากกว่าขั้นก่อนอยู่แล้ว: ลดบางส่วนได้ · ล้างจนไม่เหลือขั้นก่อนหน้าเลย = เตือน
create or replace function public._scan_guard(p_unit uuid, p_drop uuid[], p_chg uuid default null, p_qty integer default null, p_ops uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_u public.part_units; v_scope text; v_lot uuid[]; v_need int; v_min int; v_parents jsonb; v_kids int; v_asm boolean; v_later jsonb;
  v_stuck boolean; v_lotneed int; v_lotmin int; v_lotshort boolean := false; v_out jsonb;
begin
  select * into v_u from public.part_units where id = p_unit;
  select r.label_scope into v_scope from public.releases r where r.id = v_u.release_id;
  if v_scope is distinct from 'unit' then
    select array_agg(distinct mr.part_unit_id) into v_lot from public.machine_records mr
     where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_u.release_id, v_u.part_master_id) and mr.part_unit_id is not null;
    select greatest(coalesce(sum(greatest(coalesce(l.qty, 1), 1)) filter (where pm.kind = 'package'), 0),
                    coalesce(sum(greatest(coalesce(l.qty, 1), 1)) filter (where pm.kind is distinct from 'package'), 0))::int into v_lotneed
      from public.part_units cu join public.assembly_links l on l.child_unit_id = cu.id
      join public.part_units pu on pu.id = l.parent_unit_id join public.part_master pm on pm.id = pu.part_master_id
     where (v_u.release_id is not null and cu.release_id = v_u.release_id)
        or (v_u.release_id is null and cu.release_id is null and cu.part_master_id = v_u.part_master_id);
  end if;

  with s as (
    select 1 as lvl, x.* from public._scan_rounds(array[p_unit]) x
    union all select 2, x.* from public._scan_rounds(v_lot) x
  ), b as (select lvl, op, sum(val)::int as q, min(at) as t from s group by lvl, op),
  a as (
    select lvl, op, sum(q)::int as q from (
      select s.lvl, s.op, s.val as q from s where not (s.id = any(coalesce(p_drop, '{}'))) and s.id is distinct from p_chg
      union all
      select n.lvl, o, p_qty from (select distinct lvl from s) n, (select distinct unnest(p_ops) as o) y where p_chg is not null) x group by lvl, op
  ), c as (
    select k.lvl, k.op, coalesce(b.q, 0) as qb, coalesce(a.q, 0) as qa, public._scan_op_rank(k.op) as rk, b.t
      from (select lvl, op from b union select lvl, op from a) k
      left join b on b.lvl = k.lvl and b.op is not distinct from k.op left join a on a.lvl = k.lvl and a.op is not distinct from k.op
  ), hit as (select * from c where qa < qb),
  late as (
    select l.* from c l
     where l.qa > 0 and array_position(p_ops, l.op) is null
       and exists (select 1 from hit h where h.lvl = l.lvl and h.op is distinct from l.op
                     and (l.rk > h.rk or l.t > h.t + interval '3 seconds') and l.qa > h.qa
                     and (l.qb <= h.qb or not exists (select 1 from c p where p.lvl = l.lvl and p.qa > 0 and p.op is distinct from l.op
                                                                          and (p.rk < l.rk or (p.rk = l.rk and p.t < l.t)))))
  )
  select (select min(qa) from hit where lvl = 1),
         (select bool_or((o.id is null or o.op_type in ('assembly', 'panel', 'packing', 'pack_panel', 'pack_site')) and h.qa = 0)
            from hit h left join public.operations o on o.id = h.op where h.lvl = 1),
         (select jsonb_agg(jsonb_build_object('operation_id', l.op, 'op_name', o.name, 'qty', l.qa) order by l.rk)
            from (select op, max(rk) as rk, max(qa) as qa from late group by op) l join public.operations o on o.id = l.op),
         -- ขั้นหลังที่อยู่บนป้ายใบอื่นของล็อต: ล้างไปด้วยจากใบนี้ไม่ได้
         (select coalesce(bool_or(l.qa > coalesce(m.qa, 0)), false) from late l left join c m on m.lvl = 1 and m.op is not distinct from l.op where l.lvl = 2),
         (select min(qa) from hit where lvl = 2 and v_lotneed > qa and (v_lotneed <= qb or not exists (select 1 from c z where z.lvl = 2 and z.qa > 0)))
    into v_min, v_asm, v_later, v_stuck, v_lotmin;

  select greatest(coalesce(sum(greatest(coalesce(l.qty, 1), 1)) filter (where pm.kind = 'package'), 0),
                  coalesce(sum(greatest(coalesce(l.qty, 1), 1)) filter (where pm.kind is distinct from 'package'), 0))::int into v_need
    from public.assembly_links l join public.part_units pu on pu.id = l.parent_unit_id join public.part_master pm on pm.id = pu.part_master_id
   where l.child_unit_id = p_unit;
  if v_need > coalesce(v_min, 0) then
    -- ชั้นนอกสุดขึ้นก่อน = ลำดับที่ต้องเอาออก
    with recursive up(id, depth) as (
      select l.parent_unit_id, 1 from public.assembly_links l where l.child_unit_id = p_unit
      union
      select l.parent_unit_id, up.depth + 1 from public.assembly_links l join up on l.child_unit_id = up.id where up.depth < 30)
    select jsonb_agg(jsonb_build_object('qr', pu.qr_code, 'part_no', pm.part_no, 'kind', pm.kind,
                                        'bunk_no', to_jsonb(pm)->'pkg_meta'->>'bunk_no', 'depth', x.depth) order by x.depth desc, pm.part_no) into v_parents
      from (select id, max(depth) as depth from up group by id) x join public.part_units pu on pu.id = x.id join public.part_master pm on pm.id = pu.part_master_id;
  elsif v_lotmin is not null then
    v_lotshort := true;
    select jsonb_agg(x.j order by x.part_no, x.qr) into v_parents from (
      select distinct pu.qr_code as qr, pm.part_no, jsonb_build_object('qr', pu.qr_code, 'part_no', pm.part_no, 'kind', pm.kind,
                                                                       'bunk_no', to_jsonb(pm)->'pkg_meta'->>'bunk_no', 'depth', 1) as j
        from public.part_units cu join public.assembly_links l on l.child_unit_id = cu.id
        join public.part_units pu on pu.id = l.parent_unit_id join public.part_master pm on pm.id = pu.part_master_id
       where (v_u.release_id is not null and cu.release_id = v_u.release_id)
          or (v_u.release_id is null and cu.release_id is null and cu.part_master_id = v_u.part_master_id)
       order by pm.part_no, pu.qr_code limit 10) x;
  end if;
  select count(*) into v_kids from public.assembly_links where parent_unit_id = p_unit;
  -- รอบประกอบ / ติดกระจก (client_id = assembly_batches.id) ที่ลูกของรอบนั้นยังอยู่ข้างใน: ห้ามทั้งเอาแถวออกและย้ายไปขั้นอื่น
  v_asm := coalesce(v_asm, false) or exists (
    select 1 from public.machine_records mr join public.assembly_batch_items bi on bi.batch_id = mr.client_id
      join public.assembly_links l on l.parent_unit_id = p_unit and l.child_unit_id = bi.child_unit_id
     where mr.part_unit_id = p_unit and mr.id = any(coalesce(p_drop, '{}') || p_chg) and (p_chg is null or array_position(p_ops, mr.operation_id) is null));

  v_out := jsonb_build_object('parents', coalesce(v_parents, '[]'::jsonb), 'children', v_kids,
                              'later', coalesce(v_later, '[]'::jsonb), 'can_include', coalesce(v_min, 0) = 0 and not v_stuck);
  return v_out || case when v_parents is not null and v_lotshort then jsonb_build_object('reason', 'in_parent', 'lot', true, 'used', v_lotneed, 'left', v_lotmin)
                       when v_parents is not null then jsonb_build_object('reason', 'in_parent')
                       when v_kids > 0 and coalesce(v_asm, false) then jsonb_build_object('reason', 'has_children')
                       when v_later is not null then jsonb_build_object('reason', 'has_later') || case when v_stuck then jsonb_build_object('lot', true) else '{}'::jsonb end
                       else '{}'::jsonb end;
end $$;

-- สถานะป้ายหลังแถวสแกนหายไป · p_asm = มีแถวประกอบ / แพ็กหายไปด้วย → เสร็จต่อเมื่อยังมีแถวประกอบเหลือ (งานตัดของซับเองไม่ทำให้ซับเสร็จ)
create or replace function public._scan_status_fix(p_unit uuid, p_asm boolean)
returns void language sql security definer set search_path to 'public' as $$
  update public.part_units u set status = 'released'
   where u.id = p_unit and u.status is distinct from 'released'
     and not exists (select 1 from public.scan_logs l where l.part_unit_id = p_unit)
     and not exists (select 1 from public.machine_records mr left join public.operations o on o.id = mr.operation_id
                      where mr.part_unit_id = p_unit and mr.status = 'finished' and coalesce(o.op_type, '') <> 'glazing'
                        and (not coalesce(p_asm, false) or o.id is null or o.op_type in ('assembly', 'panel', 'packing', 'pack_panel', 'pack_site')));
$$;

-- ใส่ลูก / เพิ่มจำนวนลูก จากป้ายรุ่นเก่า / ป้ายรวมล็อต = จองล็อตแบบใช้ร่วม → รอการล้าง / ลดยอดของล็อตเดียวกันให้จบก่อน (เอาออกไม่ต้องรอ)
create or replace function public._asm_lot_hold()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_lot uuid;
begin
  select coalesce(u.release_id, u.part_master_id) into v_lot from public.part_units u left join public.releases r on r.id = u.release_id
   where u.id = new.child_unit_id and r.label_scope is distinct from 'unit';
  if v_lot is not null then perform pg_advisory_xact_lock_shared(hashtextextended('mls_lot:' || v_lot::text, 0)); end if;
  return new;
end $$;
drop trigger if exists al_lot_hold on public.assembly_links;
create trigger al_lot_hold before insert or update of qty on public.assembly_links for each row execute function public._asm_lot_hold();

-- ป้ายรุ่นเก่า / ป้ายรวมล็อต ตรวจยอดทั้งล็อต → ล็อกขั้นตอนของทั้งล็อต แล้วจองล็อตเดี่ยว (คู่กับ _asm_lot_hold)
--   เรียกหลัง _asm_lock_units และก่อนล็อก projects / releases (ซึ่งเป็น for share ทั้งสองฝั่ง) → ไม่มีวงรอ
create or replace function public._scan_lock_ops(p_unit uuid, p_ops uuid[] default '{}')
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_u public.part_units; v_scope text;
begin
  select * into v_u from public.part_units where id = p_unit;
  select r.label_scope into v_scope from public.releases r where r.id = v_u.release_id;
  perform pg_advisory_xact_lock(k.key)
     from (select distinct hashtextextended(coalesce(v_u.release_id, v_u.part_master_id)::text || ':' || coalesce(x.op::text, ''), 0) as key
             from (select operation_id as op from public.machine_records where part_unit_id = p_unit
                   union select operation_id from public.scan_logs where part_unit_id = p_unit
                   union select unnest(p_ops)
                   union select operation_id from public.machine_records
                          where v_scope is distinct from 'unit' and coalesce(release_id, part_master_id) = coalesce(v_u.release_id, v_u.part_master_id)) x order by 1) k;
  if v_scope is distinct from 'unit' then
    perform pg_advisory_xact_lock(hashtextextended('mls_lot:' || coalesce(v_u.release_id, v_u.part_master_id)::text, 0));
  end if;
end $$;

-- รายการที่ถูกล้าง / เอาออกไปแล้ว (กดล้างซ้ำหลังคำตอบหาย): ใคร เมื่อไร กี่รายการ · null = ไม่เคยถูกเอาออก
create or replace function public._scan_cleared_info(p_unit uuid, p_record uuid, p_action uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('ok', true, 'deduped', true, 'already', true, 'removed', 0, 'why', a.why, 'at', a.created_at, 'by', coalesce(a.actor_name, a.actor_code),
                            'action_id', a.action_id, 'cleared', (select count(*) from public.scan_archive z where z.action_id = a.action_id and z.gone))
    from public.scan_archive a
   where (p_action is not null and a.action_id = p_action) or (p_action is null and a.gone and a.row_id = p_record and a.part_unit_id = p_unit)
   order by a.created_at desc limit 1;
$$;

-- ลำดับล็อก: ชิ้น (_asm_lock_units) → advisory รีลีส + ขั้นตอน เรียงตามค่า → projects → releases
--   record_assembly_batch ล็อกชิ้นก่อนเหมือนกัน (record_assembly ทางเก่าล็อกแค่ตัวแม่) · สแกนหน้าเครื่องไม่ถือล็อกชิ้น → ไม่มีวงรอ
create or replace function public._scan_clear_core(p_emp public.employees, p_unit uuid, p_record uuid, p_reason text, p_note text, p_later boolean, p_action uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_u public.part_units; v_pm public.part_master; v_rel public.releases; v_pst text;
  v_drop uuid[]; v_logs uuid[] := '{}'; v_g jsonb; v_i int := 0; v_act uuid := coalesce(p_action, gen_random_uuid());
  v_n int; v_nl int := 0; v_qty int; v_ops jsonb; v_islog boolean := false; v_asm boolean;
begin
  perform public._asm_lock_units(array[p_unit]);
  if p_action is not null and exists (select 1 from public.scan_archive where action_id = p_action) then
    return public._scan_cleared_info(p_unit, null, p_action);
  end if;
  select * into v_u from public.part_units where id = p_unit;
  if v_u.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  perform public._scan_lock_ops(p_unit);

  select * into v_pm from public.part_master where id = v_u.part_master_id;
  select pj.status into v_pst from public.projects pj where pj.id = v_pm.project_id for share;
  if v_pst = 'closed' then return jsonb_build_object('ok', false, 'reason', 'project_closed'); end if;
  if v_u.release_id is not null then
    select * into v_rel from public.releases where id = v_u.release_id for share;
    if v_rel.mod_cancelled_at is not null then
      return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version);
    end if;
  end if;

  v_drop := public._scan_drop_ids(p_unit, p_record);
  if cardinality(v_drop) = 0 then
    select array_agg(id) into v_logs from public.scan_logs where id = p_record and part_unit_id = p_unit;
    v_islog := v_logs is not null;
    if not v_islog then return coalesce(public._scan_cleared_info(p_unit, p_record, null), jsonb_build_object('ok', false, 'reason', 'not_found')); end if;
  end if;
  loop
    v_g := public._scan_guard(p_unit, v_drop);
    exit when v_g->>'reason' is null;
    if v_g->>'reason' = 'has_later' and coalesce(p_later, false) and (v_g->>'can_include')::boolean and v_i < 20 then
      select array_agg(distinct d) into v_drop from (
        select unnest(v_drop) as d
        union select unnest(public._scan_drop_ids(p_unit, mr.id)) from public.machine_records mr
               where mr.part_unit_id = p_unit and mr.operation_id in (select (e->>'operation_id')::uuid from jsonb_array_elements(v_g->'later') e)) x;
      v_i := v_i + 1; continue;
    end if;
    return v_g || jsonb_build_object('ok', false);
  end loop;
  -- ขั้นที่ไม่เหลือแถวหน้าเครื่องแล้ว → สแกนทางเก่า (scan_logs) ของขั้นนั้นไปด้วย ไม่งั้นจอ TV ยังนับ
  if not v_islog then
    select coalesce(array_agg(l.id), '{}') into v_logs from public.scan_logs l
     where l.part_unit_id = p_unit
       and l.operation_id in (select operation_id from public.machine_records where id = any(v_drop))
       and not exists (select 1 from public.machine_records k where k.part_unit_id = p_unit and k.operation_id = l.operation_id and not (k.id = any(v_drop)));
  end if;

  insert into public.scan_archive(action_id, why, project_id, release_id, part_unit_id, qr_code, part_no, source, row_id, row_data,
                                  operation_id, op_name, qty_removed, reason_code, note, actor_id, actor_code, actor_name)
    select v_act, 'clear', v_pm.project_id, v_u.release_id, p_unit, v_u.qr_code, v_pm.part_no, x.src, x.id, x.d,
           x.op, o.name, x.q, p_reason, nullif(btrim(coalesce(p_note, '')), ''), p_emp.id, p_emp.code, p_emp.name
      from (select 'machine_records' as src, mr.id, to_jsonb(mr) as d, mr.operation_id as op, mr.quantity as q from public.machine_records mr where mr.id = any(v_drop)
            union all
            select 'scan_logs', l.id, to_jsonb(l), l.operation_id, 1 from public.scan_logs l where l.id = any(v_logs)) x
      left join public.operations o on o.id = x.op;
  select coalesce(sum(qty_removed) filter (where source = 'machine_records'), 0), jsonb_agg(distinct op_name) into v_qty, v_ops
    from public.scan_archive where action_id = v_act;

  v_asm := exists (select 1 from public.machine_records mr join public.operations o on o.id = mr.operation_id
                    where mr.id = any(v_drop) and o.op_type in ('assembly', 'panel', 'packing', 'pack_panel', 'pack_site'));
  delete from public.machine_records where id = any(v_drop);
  get diagnostics v_n = row_count;
  delete from public.scan_logs where id = any(v_logs);
  get diagnostics v_nl = row_count;
  update public.part_units set steps_done = greatest(steps_done - v_nl, 0) where id = p_unit and v_nl > 0;
  perform public._scan_status_fix(p_unit, v_asm);

  insert into public.audit_log(actor_id, actor_code, actor_name, action, entity, entity_id, detail)
    values (p_emp.id, p_emp.code, p_emp.name, 'clear_scan_step', 'scan_data', v_u.release_id::text,
            jsonb_build_object('part_no', v_pm.part_no, 'release_order', v_rel.release_order, 'qr', v_u.qr_code, 'ops', v_ops,
                               'qty', v_qty, 'reason', p_reason, 'note', nullif(btrim(coalesce(p_note, '')), ''), 'action_id', v_act));
  return jsonb_build_object('ok', true, 'removed', v_n + v_nl, 'qty', v_qty, 'ops', v_ops, 'action_id', v_act);
end $$;

create or replace function public.scan_clear(p_token text, p_part_unit_id uuid, p_record_id uuid, p_reason_code text, p_note text default null,
                                             p_include_later boolean default false, p_client_id uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_emp public.employees;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role is null or v_emp.role not in ('admin', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if coalesce(p_reason_code, '') not in ('wrong_machine', 'wrong_step', 'wrong_qty', 'wrong_piece', 'duplicate', 'other')
     or (p_reason_code = 'other' and btrim(coalesce(p_note, '')) = '') then
    return jsonb_build_object('ok', false, 'reason', 'reason_required');
  end if;
  return public._scan_clear_core(v_emp, p_part_unit_id, p_record_id, p_reason_code, left(p_note, 500), p_include_later, p_client_id);
end $$;

create or replace function public.scan_clear_preview(p_token text, p_qr text default null, p_part_unit_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_emp public.employees; v_u public.part_units; v_pm public.part_master; v_rel public.releases;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role is null or v_emp.role not in ('admin', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if p_part_unit_id is not null then select * into v_u from public.part_units where id = p_part_unit_id;
  else select * into v_u from public.part_units where qr_code = btrim(coalesce(p_qr, '')); end if;
  if v_u.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  select * into v_pm from public.part_master where id = v_u.part_master_id;
  select * into v_rel from public.releases where id = v_u.release_id;
  return jsonb_build_object('ok', true,
    'unit', jsonb_build_object('id', v_u.id, 'qr', v_u.qr_code, 'part_no', v_pm.part_no, 'kind', v_pm.kind, 'release_order', v_rel.release_order,
                               'qty', v_rel.qty, 'scope', v_rel.label_scope),
    'locked', case when exists (select 1 from public.projects p where p.id = v_pm.project_id and p.status = 'closed') then 'project_closed'
                   when v_rel.mod_cancelled_at is not null then 'release_cancelled' end,
    'parents', public.assembly_parents_of(v_u.qr_code),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'source', x.src, 'operation_id', x.op, 'op_name', o.name, 'machine', m.code, 'employee', e.name,
                                          'at', x.at, 'qty', x.q, 'status', x.st, 'drop', x.dr,
                                          'check', case when x.src = 'machine_records' then public._scan_guard(v_u.id, x.dr)
                                                        else public._scan_guard(v_u.id, '{}'::uuid[]) end) order by x.at, public._scan_op_rank(x.op))
        from (select mr.id, 'machine_records' as src, mr.operation_id as op, mr.machine_id as mid, mr.employee_id as eid, mr.recorded_at as at,
                     mr.quantity as q, mr.status as st, public._scan_drop_ids(v_u.id, mr.id) as dr
                from public.machine_records mr where mr.part_unit_id = v_u.id
              union all
              select l.id, 'scan_logs', l.operation_id, l.machine_id, l.employee_id, l.scanned_at, 1, 'finished', array[l.id]
                from public.scan_logs l where l.part_unit_id = v_u.id) x
        left join public.operations o on o.id = x.op left join public.machines m on m.id = x.mid left join public.employees e on e.id = x.eid), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(h order by h->>'at' desc) from (
        select jsonb_build_object('at', a.created_at, 'why', a.why, 'op_name', a.op_name, 'qty', a.qty_removed, 'reason', a.reason_code, 'note', a.note,
                                  'actor', coalesce(a.actor_name, a.actor_code), 'scanned_at', coalesce(a.row_data->>'recorded_at', a.row_data->>'scanned_at'),
                                  'machine', (select code from public.machines where id = nullif(a.row_data->>'machine_id', '')::uuid)) as h
          from public.scan_archive a where a.part_unit_id = v_u.id order by a.created_at desc limit 200) y), '[]'::jsonb));
end $$;

-- แถวที่ล้าง / เอาออกแล้วต้องไม่กลับมา (RPC ได้ deduped ตามปกติ): แถวเดิม (id / client_id) · ขั้นที่ติ๊กร่วม (นับ 0) ของรอบที่ล้างไปแล้ว ซึ่งยังค้างคิวอยู่
--   แถวที่มียอดของรอบเดิมแต่คนละขั้น = พนักงานแก้ขั้นแล้วกดบันทึกใหม่ → ต้องบันทึกได้
--   แถวเก่าไม่มีรหัสรอบ: แถว 0 ที่ทำต่อจากรอบที่ล้างไม่เกิน 60 วิ เครื่องเดียวกัน และไม่มีรอบอื่นให้ผูก (เกณฑ์เดียวกับ _scan_rounds)
--   กู้สำรอง / กู้ถังขยะ ตั้ง mls.allow_lot_reuse = ตั้งใจเอาแถวเก่ากลับมา → ไม่กัน (restore_backup แบบ merge กรองเอง)
create or replace function public._scan_archived_skip()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_cid text := new.client_id::text;
begin
  if coalesce(current_setting('mls.allow_lot_reuse', true), '') = 'on' then return new; end if;
  if exists (select 1 from public.scan_archive a where a.gone and a.row_id = new.id)
     or (v_cid is not null and exists (
           select 1 from public.scan_archive a
            where a.gone and left(a.row_data->>'client_id', 34) = left(v_cid, 34)
              and (a.row_data->>'client_id' = v_cid
                   or (substr(v_cid, 15, 1) = '8' and new.quantity = 0 and a.why in ('clear', 'scrap') and a.row_data->>'machine_id' = new.machine_id::text
                       and not exists (select 1 from public.machine_records m where m.part_unit_id = new.part_unit_id and m.machine_id = new.machine_id
                                          and m.quantity > 0 and left(m.client_id::text, 34) = left(v_cid, 34))))))
     or (v_cid is not null and substr(v_cid, 15, 1) <> '8' and new.quantity = 0
         and exists (select 1 from public.scan_archive a
                      where a.gone and a.why in ('clear', 'scrap') and a.source = 'machine_records' and a.part_unit_id = new.part_unit_id
                        and a.row_data->>'machine_id' = new.machine_id::text and (a.row_data->>'quantity')::int > 0
                        and a.operation_id is distinct from new.operation_id
                        and (a.row_data->>'recorded_at')::timestamptz between new.recorded_at - interval '60 seconds' and new.recorded_at + interval '3 seconds')
         and not exists (select 1 from public.machine_records m
                          where m.part_unit_id = new.part_unit_id and m.machine_id = new.machine_id and m.quantity > 0
                            and (m.operation_id is not distinct from new.operation_id
                                 or m.recorded_at between new.recorded_at - interval '60 seconds' and new.recorded_at + interval '3 seconds'))) then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists mr_archived on public.machine_records;
create trigger mr_archived before insert on public.machine_records for each row execute function public._scan_archived_skip();

CREATE OR REPLACE FUNCTION public.restore_backup(p_token text, p_backup_id uuid, p_mode text DEFAULT 'merge'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '60s'
AS $function$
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
  -- แบบเติม (merge) = "กู้เฉพาะที่หายไป": แถวที่ตั้งใจล้าง / เอาออก ไม่นับว่าหาย · แบบ replace = ย้อนทั้งโปรเจค คืนทุกแถว
  insert into public.scan_logs       select r.* from jsonb_populate_recordset(null::public.scan_logs,       v_data->'scan_logs') r
   where p_mode = 'replace' or not exists (select 1 from public.scan_archive a where a.gone and a.row_id = r.id) on conflict do nothing;
  insert into public.machine_records select r.* from jsonb_populate_recordset(null::public.machine_records, v_data->'machine_records') r
   where p_mode = 'replace' or not exists (select 1 from public.scan_archive a where a.gone and a.row_id = r.id) on conflict do nothing;
  if p_mode = 'replace' then   -- แถวที่ย้อนกลับมาแล้ว ไม่ถือว่าถูกล้างอีก
    update public.scan_archive a set gone = false
     where a.gone and a.project_id = v_pid and (exists (select 1 from public.machine_records m where m.id = a.row_id) or exists (select 1 from public.scan_logs l where l.id = a.row_id));
  end if;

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
end $function$;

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
  v_g       jsonb;
  v_cut     int;
  v_zero    uuid[];
  v_ops     uuid[];
  v_act     uuid := gen_random_uuid();
  v_keep    uuid[] := '{}';
  v_keepop  uuid[] := '{}';
  v_new     uuid[] := '{}';
  v_rest    uuid[] := '{}';
  v_gone    uuid[] := '{}';
  v_o       uuid;
  v_x       uuid;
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
  if v_primary.id is null then
    if p_new_qty = 0 and p_scanned_at is not null and v_emp.role in ('admin', 'supervisor') then   -- กดลบซ้ำหลังคำตอบหาย
      select a.row_id into v_id from public.scan_archive a
       where a.gone and a.part_unit_id = p_part_unit_id and a.source = 'machine_records' and (a.row_data->>'quantity')::int > 0
         and (p_machine_id is null or a.row_data->>'machine_id' = p_machine_id::text)
         and abs(extract(epoch from ((a.row_data->>'recorded_at')::timestamptz - p_scanned_at))) < 3
       order by a.created_at desc limit 1;
      if v_id is not null then return public._scan_cleared_info(p_part_unit_id, v_id, null) || jsonb_build_object('mode', 'delete'); end if;
    end if;
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  -- จำนวน 0 = ล้างสแกน: กติกาปลายน้ำ + ประวัติชุดเดียวกับ scan_clear (เว็บรุ่นเก่าไม่ส่งเหตุผล → reason_code 'legacy_web')
  if p_new_qty = 0 then
    if v_emp.role not in ('admin', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
    v_g := public._scan_clear_core(v_emp, p_part_unit_id, v_primary.id, 'legacy_web', null, false, null);
    if not (v_g->>'ok')::boolean then return v_g; end if;
    return v_g || jsonb_build_object('mode', 'delete');
  end if;
  -- ล็อกชิ้นก่อน advisory (รีลีส + ขั้นตอน): ลำดับเดียวกับ _scan_clear_core · กันถูกใส่แม่ระหว่างลดจำนวน
  perform public._asm_lock_units(array[p_part_unit_id]);

  -- ★ 2026-12-15 ไฟล์ 44 ล็อกแบบเดียวกับ record_machine_work: advisory (รีลีส + ขั้นตอน) → projects FOR SHARE → releases FOR SHARE
  --   ขั้นตอนที่แตะ = ขั้นตอนเดิมของสแกน + ขั้นตอนใหม่ (ถ้าย้าย) · หลายตัว = ล็อกเรียงตามค่า (แก้สแกน 2 คนพร้อมกันไม่วนรอกัน)
  --   สแกนหน้าเครื่องถือล็อกตัวเดียว → รอกันตามคิว ไม่มี deadlock · ออฟฟิศปิดโปรเจกต์ / ยกเลิกรีลีส (UPDATE / FOR UPDATE) = รอกันตามลำดับเดียวกัน
  select * into v_unit from public.part_units where id = p_part_unit_id;
  v_top := case when p_operation_ids is not null and array_length(p_operation_ids, 1) >= 1 then p_operation_ids[1]
                else v_primary.operation_id end;
  perform public._scan_lock_ops(p_part_unit_id, array[v_primary.operation_id, v_top]);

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

  -- ลดจำนวน / ย้าย / เอาขั้นที่ติ๊กร่วมออก = ยอดหายจากขั้นเดิม → กติกาปลายน้ำเดียวกับการล้าง · เก็บแถวก่อนแก้ไว้
  --   แถวติ๊กร่วมที่ยังใช้ต่อ เก็บแถวเดิม (client_id เดิม) ไว้ → คิวที่ส่งซ้ำไม่เพิ่มแถว · แถวที่เอาออก (v_gone) ลงประวัติ → คิวส่งซ้ำก็ไม่กลับมา
  select coalesce(array_agg(z.id order by z.at, z.id), '{}') into v_zero from public._scan_rounds(array[p_part_unit_id]) z
   where z.qty = 0 and z.grp = (select r.grp from public._scan_rounds(array[p_part_unit_id]) r where r.id = v_primary.id);
  if p_operation_ids is not null and array_length(p_operation_ids, 1) >= 1 then
    v_ops := p_operation_ids; v_gone := v_zero;
    for v_o in select t.o from unnest(p_operation_ids[2:]) with ordinality t(o, i) where t.o is distinct from p_operation_ids[1] group by t.o order by min(t.i) loop
      select z.id into v_x from public.machine_records z where z.id = any(v_gone) and z.operation_id is not distinct from v_o limit 1;
      if v_x is null then v_rest := v_rest || v_o;
      else v_keep := v_keep || v_x; v_keepop := v_keepop || v_o; v_gone := array_remove(v_gone, v_x); end if;
    end loop;
    foreach v_o in array v_rest loop
      if cardinality(v_gone) = 0 then v_new := v_new || v_o;
      else v_keep := v_keep || v_gone[1]; v_keepop := v_keepop || v_o; v_gone := v_gone[2:]; end if;
    end loop;
  else
    v_ops := v_primary.operation_id || array(select z.operation_id from public.machine_records z where z.id = any(v_zero));
  end if;
  v_cut := v_primary.quantity - case when array_position(v_ops, v_primary.operation_id) is not null then p_new_qty else 0 end;
  if v_cut > 0 or cardinality(v_gone) > 0 then
    v_g := public._scan_guard(p_part_unit_id, v_zero, v_primary.id, p_new_qty, v_ops);
    if v_g->>'reason' is not null then return v_g || jsonb_build_object('ok', false); end if;
    insert into public.scan_archive(action_id, why, project_id, release_id, part_unit_id, qr_code, part_no, source, row_id, row_data,
                                    operation_id, op_name, qty_removed, reason_code, actor_id, actor_code, actor_name, gone)
      select v_act, 'edit', v_pid, v_rel.id, p_part_unit_id, v_unit.qr_code, pm.part_no, 'machine_records', x.id, to_jsonb(x),
             x.operation_id, o.name, case when x.id = v_primary.id then v_cut else 0 end, 'edit_scan', v_emp.id, v_emp.code, v_emp.name, x.id <> v_primary.id
        from public.machine_records x join public.part_master pm on pm.id = coalesce(v_unit.part_master_id, v_primary.part_master_id)
        left join public.operations o on o.id = x.operation_id
       where (x.id = v_primary.id and v_cut > 0) or x.id = any(v_gone);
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
    delete from public.machine_records where id = any(v_gone);
    update public.machine_records z
       set operation_id = k.op, status = v_status, material_length_mm = coalesce(p_material_length_mm, z.material_length_mm),
           recorded_at = v_new_ts + (k.i * interval '1 millisecond')
      from unnest(v_keep, v_keepop) with ordinality k(id, op, i) where z.id = k.id;
    for v_n in 1 .. cardinality(v_new) loop   -- ทีละแถว: เลขของรอบต้องไม่ซ้ำกัน
      -- ★ B11: คนทำ = คนทำเดิมของสแกนนี้ (ไม่ใช่คนแก้) · ค่าแช่แข็ง (เบอร์/MDF/INV/REQ/M) = ของเดิม
      insert into public.machine_records
        (machine_id, operation_id, part_master_id, release_id, part_unit_id,
         quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at,
         snap_part_no, snap_mdf_no, snap_inv, snap_req, snap_mod)
      select v_primary.machine_id, t.oid, v_primary.part_master_id, v_primary.release_id, p_part_unit_id,
             0, coalesce(p_material_length_mm, v_primary.material_length_mm), 0, 0, v_status,
             coalesce(v_primary.employee_id, v_emp.id), public._scan_round_id(v_primary.client_id),
             v_new_ts + ((cardinality(v_keep) + t.i) * interval '1 millisecond'),
             v_primary.snap_part_no, v_primary.snap_mdf_no, v_primary.snap_inv, v_primary.snap_req, v_primary.snap_mod
        from (select v_new[v_n] as oid, v_n as i) t;
    end loop;
  else
    if (p_status is not null and p_status <> '') or p_recorded_at is not null or p_material_length_mm is not null then
      update public.machine_records
         set status             = v_status,
             material_length_mm = coalesce(p_material_length_mm, material_length_mm),
             recorded_at        = case when p_recorded_at is not null then v_new_ts + interval '1 millisecond' else recorded_at end
       where id = any(v_zero);
    end if;
  end if;

  if v_cut > 0 and array_position(v_ops, v_primary.operation_id) is null then
    perform public._scan_status_fix(p_part_unit_id, exists (select 1 from public.operations o where o.id = v_primary.operation_id
                                                               and o.op_type in ('assembly', 'panel', 'packing', 'pack_panel', 'pack_site')));
  end if;
  return jsonb_build_object('ok', true, 'mode', 'set', 'quantity', p_new_qty, 'weight', v_wt);
end;
$function$;

create or replace function public.authz_clear_scans_unit(p_token text, p_part_unit_id uuid, p_preview boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_mr int; v_sl int; v_emp public.employees; v_u public.part_units; v_pm public.part_master; v_par text; v_act uuid := gen_random_uuid(); v_g jsonb;
begin
  select * into v_emp from public.employees where id = public._mls_require_admin(p_token);
  if p_part_unit_id is null then return jsonb_build_object('ok', false, 'reason', 'bad_request'); end if;
  if not coalesce(p_preview, false) then
    perform public._asm_lock_units(array[p_part_unit_id]);
    perform public._scan_lock_ops(p_part_unit_id);
  end if;
  select * into v_u from public.part_units where id = p_part_unit_id;
  select * into v_pm from public.part_master where id = v_u.part_master_id;

  select count(*) into v_mr from public.machine_records where part_unit_id = p_part_unit_id;
  select count(*) into v_sl from public.scan_logs      where part_unit_id = p_part_unit_id;
  -- raise (ไม่ใช่ ok=false): เว็บรุ่นเก่าไม่ดู ok จะขึ้นว่า "ลบแล้ว 0 รายการ"
  if v_mr + v_sl > 0 then
    select string_agg(distinct coalesce(e->>'bunk_no', e->>'part_no'), ', ') into v_par from jsonb_array_elements(public.assembly_parents_of(v_u.qr_code)) e;
    if v_par is not null then raise exception 'ชิ้นนี้อยู่ใน % แล้ว — เอาออกก่อน แล้วค่อยล้างสแกน', v_par; end if;
    if exists (select 1 from public.assembly_links where parent_unit_id = p_part_unit_id) then
      raise exception 'ชิ้นนี้ยังมีลูกประกอบอยู่ — เอาลูกออกก่อน แล้วค่อยล้างสแกน';
    end if;
    v_g := public._scan_guard(p_part_unit_id, array(select id from public.machine_records where part_unit_id = p_part_unit_id));
    if (v_g->>'lot')::boolean and v_g->>'reason' = 'in_parent' then
      raise exception 'ล็อตนี้ประกอบไปแล้ว % ชิ้น แต่จะเหลือยอดสแกนแค่ % ชิ้น — เอาชิ้นส่วนเกินออกก่อน แล้วค่อยล้างสแกน', v_g->>'used', v_g->>'left';
    elsif (v_g->>'lot')::boolean then
      raise exception 'ป้ายอื่นของล็อตนี้ทำขั้นตอนถัดไปแล้ว: % — ให้ล้างจากป้ายใบที่สแกนขั้นตอนนั้นก่อน',
        (select string_agg(coalesce(e->>'op_name', '-') || ' × ' || (e->>'qty'), ', ') from jsonb_array_elements(v_g->'later') e);
    end if;
  end if;
  if coalesce(p_preview, false) then
    return jsonb_build_object('ok', true, 'preview', true, 'machine_records', v_mr, 'scan_logs', v_sl);
  end if;

  insert into public.scan_archive(action_id, why, project_id, release_id, part_unit_id, qr_code, part_no, source, row_id, row_data,
                                  operation_id, op_name, qty_removed, reason_code, actor_id, actor_code, actor_name)
    select v_act, 'clear', v_pm.project_id, v_u.release_id, v_u.id, v_u.qr_code, v_pm.part_no, x.src, x.id, x.d, x.op, o.name, x.q, 'admin_tool', v_emp.id, v_emp.code, v_emp.name
      from (select 'machine_records' as src, mr.id, to_jsonb(mr) as d, mr.operation_id as op, mr.quantity as q from public.machine_records mr where mr.part_unit_id = p_part_unit_id
            union all select 'scan_logs', l.id, to_jsonb(l), l.operation_id, 1 from public.scan_logs l where l.part_unit_id = p_part_unit_id) x
      left join public.operations o on o.id = x.op;
  -- ลบเฉพาะแถวที่เก็บแล้ว (สแกนที่เข้ามาระหว่างนี้ไม่หายเงียบ)
  delete from public.machine_records where id in (select row_id from public.scan_archive where action_id = v_act and source = 'machine_records');
  get diagnostics v_mr = row_count;
  delete from public.scan_logs where id in (select row_id from public.scan_archive where action_id = v_act and source = 'scan_logs');
  get diagnostics v_sl = row_count;
  update public.part_units set status = 'released', steps_done = 0
    where id = p_part_unit_id and (status <> 'released' or steps_done <> 0);

  return jsonb_build_object('ok', true, 'deleted', true, 'machine_records', v_mr, 'scan_logs', v_sl);
end $$;

CREATE OR REPLACE FUNCTION public.remove_assembly_child(p_token text, p_parent_unit_id uuid, p_child_unit_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp public.employees; v_del int;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  perform public._asm_lock_units(array[p_parent_unit_id, p_child_unit_id]);
  delete from public.assembly_links
    where parent_unit_id = p_parent_unit_id and child_unit_id = p_child_unit_id;
  get diagnostics v_del = row_count;
  if v_del > 0 then
    insert into public.audit_log(actor_id, actor_code, actor_name, action, entity, entity_id, detail)
      select v_emp.id, v_emp.code, v_emp.name, 'remove_child', 'assembly', p_parent_unit_id::text,
             jsonb_build_object('parent', pp.part_no, 'part_no', cp.part_no, 'qr', cu.qr_code)
        from public.part_units cu join public.part_master cp on cp.id = cu.part_master_id
        left join public.part_units pu on pu.id = p_parent_unit_id left join public.part_master pp on pp.id = pu.part_master_id
       where cu.id = p_child_unit_id;
  end if;
  return jsonb_build_object('ok', true, 'removed', v_del);
end $function$;

CREATE OR REPLACE FUNCTION public._backup_project_tables()
 RETURNS TABLE(t text, scope text, del boolean)
 LANGUAGE sql
 IMMUTABLE
AS $function$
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
    ('release_trash',              'project_id = $1',                                                   false),
    ('scan_archive',               'project_id = $1',                                                   false)
$function$;

CREATE OR REPLACE FUNCTION public._backup_extra_tables()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select array['app_settings', 'column_prefs', 'materials', 'bom_components', 'assembly_links',
               'release_modifications', 'release_modification_items', 'release_mod_reverts', 'release_mod_date_log',
               'release_cancelled_qr', 'machine_downtime',
               'release_plans', 'project_finishes', 'assembly_batches', 'assembly_batch_items', 'packing_photos',
               'packing_box', 'packing_mod', 'container_plan', 'container_shipment', 'container_size', 'shipment_site',
               'release_trash', 'scan_archive']::text[];
$function$;

revoke all on function public._scan_op_rank(uuid) from public, anon, authenticated;
revoke all on function public._scan_drop_ids(uuid, uuid) from public, anon, authenticated;
revoke all on function public._scan_rounds(uuid[]) from public, anon, authenticated;
revoke all on function public._scan_round_id(uuid) from public, anon, authenticated;
revoke all on function public._scan_status_fix(uuid, boolean) from public, anon, authenticated;
revoke all on function public._scan_lock_ops(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public._asm_lot_hold() from public, anon, authenticated;
revoke all on function public._scan_cleared_info(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public._scan_archived_skip() from public, anon, authenticated;
revoke all on function public._scan_guard(uuid, uuid[], uuid, integer, uuid[]) from public, anon, authenticated;
revoke all on function public._scan_clear_core(public.employees, uuid, uuid, text, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.scan_clear(text, uuid, uuid, text, text, boolean, uuid) from public;
revoke all on function public.scan_clear_preview(text, text, uuid) from public;
grant execute on function public.scan_clear(text, uuid, uuid, text, text, boolean, uuid) to anon, authenticated, service_role;
grant execute on function public.scan_clear_preview(text, text, uuid) to anon, authenticated, service_role;

commit;
notify pgrst, 'reload schema';

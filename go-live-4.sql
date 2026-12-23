-- ════════════════════════════════════════════════════════════════════════
-- go-live-4.sql — ชุด 4 ช่วง A: ล้างสแกนเฉพาะขั้นตอน (docs/plan-rework-scrap.md · #8 · ผู้ใช้อนุมัติ 2026-12-23)
-- ลำดับขึ้น: go-live-1 → 2 → sec → 3 → sec2 → 4 · ตรวจ: go-live-4-check.sql · ถอย: go-live-4-rollback.sql (ถอยก่อน sec2)
--   1) scan_archive: แถวสแกนที่ถูกเอาออก / ลดจำนวน ผ่านทางในข้อ 2–3 เก็บทั้งแถวใน transaction เดียวกับการลบ
--      (ล้างทั้งรีลีส / ลบรีลีส / ลบโปรเจกต์ และ set_release_machine_done ยังไม่เข้าตารางนี้)
--   2) scan_clear / scan_clear_preview (admin / supervisor · ต้องมีเหตุผล)
--   3) ทางลบเดิม (edit_scan · authz_clear_scans_unit) ใช้กติกาปลายน้ำเดียวกัน · remove_assembly_child เก็บประวัติ
--   4) สแกนที่ล้างแล้ว ถ้าคิวออฟไลน์ส่งแถวเดิมซ้ำ (client_id เดิม) → ไม่บันทึกกลับ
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
  created_at   timestamptz not null default now()
);
create index if not exists scan_archive_unit on public.scan_archive (part_unit_id, created_at desc);
create index if not exists scan_archive_action on public.scan_archive (action_id);
create index if not exists scan_archive_project on public.scan_archive (project_id, created_at desc);
create index if not exists scan_archive_client on public.scan_archive ((row_data->>'client_id')) where why in ('clear', 'scrap');
alter table public.scan_archive enable row level security;
revoke all on table public.scan_archive from anon, authenticated;

-- operations.seq ข้ามชนิดงานเชื่อไม่ได้ (ติดกระจกอาจเลขน้อยกว่าแผง) → เรียงตามชนิดงานก่อน แล้วค่อย seq
create or replace function public._scan_op_rank(p_op uuid)
returns integer language sql stable security definer set search_path to 'public' as $$
  select case coalesce(o.op_type, 'machining') when 'machining' then 0 when 'assembly' then 1 when 'panel' then 2 when 'glazing' then 3 else 4 end * 100000
         + least(greatest(coalesce(o.seq, 0), 0), 99999)
    from public.operations o where o.id = p_op;
$$;

-- แถวที่ต้องไปด้วยกันเมื่อล้างสแกน 1 รายการ: ขั้นที่ติ๊กร่วม (เครื่องเดียวกัน ห่าง < 3 วิ แบบ edit_scan)
--   ป้ายใบละชิ้น = ทั้งขั้นตอน (รวมแถวปิดงาน In Process → Finished ที่นับ 0)
--   ป้ายหลายชิ้น = เฉพาะรอบนั้น · ขั้นไหนไม่เหลือยอดแล้ว เก็บแถว 0 ของขั้นนั้นไปด้วย
create or replace function public._scan_drop_ids(p_unit uuid, p_record uuid)
returns uuid[] language plpgsql stable security definer set search_path to 'public' as $$
declare v_r public.machine_records; v_scope text; v_ids uuid[];
begin
  select * into v_r from public.machine_records where id = p_record and part_unit_id = p_unit;
  if v_r.id is null then return '{}'; end if;
  select r.label_scope into v_scope from public.part_units u join public.releases r on r.id = u.release_id where u.id = p_unit;
  select array_agg(distinct s.id) into v_ids
    from public.machine_records b
    join public.machine_records s on s.part_unit_id = p_unit and s.machine_id = b.machine_id
                                 and abs(extract(epoch from (s.recorded_at - b.recorded_at))) < 3
   where b.part_unit_id = p_unit
     and (b.id = v_r.id or (v_scope = 'unit' and b.operation_id is not distinct from v_r.operation_id));
  select v_ids || coalesce(array_agg(z.id), '{}') into v_ids
    from public.machine_records z
   where z.part_unit_id = p_unit and z.quantity = 0 and not (z.id = any(v_ids))
     and exists (select 1 from public.machine_records d where d.id = any(v_ids) and d.operation_id is not distinct from z.operation_id and d.quantity > 0)
     and not exists (select 1 from public.machine_records k where k.part_unit_id = p_unit and k.operation_id is not distinct from z.operation_id
                                                            and k.quantity > 0 and not (k.id = any(v_ids)));
  return v_ids;
end $$;

-- ตรวจปลายน้ำ: เทียบยอดต่อขั้นของป้ายก่อน / หลังเอาแถวออก (p_drop) หรือแก้แถว (p_chg → จำนวน p_qty ในขั้น p_ops)
--   reason: in_parent (อยู่ในแม่) · has_children (เป็นแม่ที่ยังมีลูก) · has_later (ขั้นหลังจากนั้นยังมียอด) · ไม่มี reason = ผ่าน
--   ยอดของแถว 0 (ติ๊กร่วม) = ยอดของแถวหลักในรอบเดียวกัน · ข้อมูลเก่าที่ขั้นหลังมากกว่าขั้นก่อนอยู่แล้ว ไม่ถือว่าการล้างนี้ทำให้ผิด
create or replace function public._scan_guard(p_unit uuid, p_drop uuid[], p_chg uuid default null, p_qty integer default null, p_ops uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_need int; v_min int; v_parents jsonb; v_kids int; v_asm boolean; v_later jsonb; v_out jsonb;
begin
  with s as (
    select mr.id, mr.machine_id, mr.operation_id as op, mr.recorded_at,
           case when mr.quantity > 0 then mr.quantity
                else coalesce((select max(m.quantity) from public.machine_records m
                                where m.part_unit_id = p_unit and m.machine_id = mr.machine_id
                                  and abs(extract(epoch from (m.recorded_at - mr.recorded_at))) < 3), 0) end as q
      from public.machine_records mr where mr.part_unit_id = p_unit
  ), b as (select op, sum(q)::int as q from s group by op),
  t as (select op, min(recorded_at) as t from s group by op),
  a as (
    select op, sum(q)::int as q from (
      select s.op, s.q from s where not (s.id = any(coalesce(p_drop, '{}'))) and s.id is distinct from p_chg
      union all
      select distinct o, p_qty from unnest(p_ops) o where p_chg is not null) x group by op
  ), c as (
    select op, sum(qb)::int as qb, sum(qa)::int as qa, public._scan_op_rank(op) as rk, (select t.t from t where t.op is not distinct from y.op) as t
      from (select op, q as qb, 0 as qa from b union all select op, 0, q from a) y group by op
  ), hit as (select * from c where qa < qb)
  select (select min(qa) from hit),
         (select bool_or((o.id is null or o.op_type in ('assembly', 'panel', 'packing', 'pack_panel', 'pack_site')) and h.qa = 0) from hit h left join public.operations o on o.id = h.op),
         (select jsonb_agg(jsonb_build_object('operation_id', l.op, 'op_name', o.name, 'qty', l.qa) order by l.rk)
            from c l join public.operations o on o.id = l.op
           where l.qa > 0 and not exists (select 1 from hit where hit.op is not distinct from l.op)
             and array_position(p_ops, l.op) is null
             and exists (select 1 from hit h where (l.rk > h.rk or l.t > h.t + interval '3 seconds') and l.qa > h.qa and l.qb <= h.qb))
    into v_min, v_asm, v_later;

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
  end if;
  select count(*) into v_kids from public.assembly_links where parent_unit_id = p_unit;
  -- รอบประกอบ / ติดกระจก (client_id = assembly_batches.id) ที่ลูกของรอบนั้นยังอยู่ข้างใน
  v_asm := coalesce(v_asm, false) or exists (
    select 1 from public.machine_records mr join public.assembly_batch_items bi on bi.batch_id = mr.client_id
      join public.assembly_links l on l.parent_unit_id = p_unit and l.child_unit_id = bi.child_unit_id
     where mr.part_unit_id = p_unit and mr.id = any(p_drop));

  v_out := jsonb_build_object('parents', coalesce(v_parents, '[]'::jsonb), 'children', v_kids,
                              'later', coalesce(v_later, '[]'::jsonb), 'can_include', coalesce(v_min, 0) = 0);
  return v_out || case when v_parents is not null then jsonb_build_object('reason', 'in_parent')
                       when v_kids > 0 and coalesce(v_asm, false) then jsonb_build_object('reason', 'has_children')
                       when v_later is not null then jsonb_build_object('reason', 'has_later')
                       else '{}'::jsonb end;
end $$;

-- ลำดับล็อก: ชิ้น (_asm_lock_units) → advisory รีลีส + ขั้นตอน เรียงตามค่า → projects → releases
--   record_assembly_batch ล็อกชิ้นก่อนเหมือนกัน (record_assembly ทางเก่าล็อกแค่ตัวแม่) · สแกนหน้าเครื่องไม่ถือล็อกชิ้น → ไม่มีวงรอ
create or replace function public._scan_clear_core(p_emp public.employees, p_unit uuid, p_record uuid, p_reason text, p_note text, p_later boolean, p_action uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_u public.part_units; v_pm public.part_master; v_rel public.releases; v_pst text;
  v_drop uuid[]; v_logs uuid[] := '{}'; v_g jsonb; v_i int := 0; v_act uuid := coalesce(p_action, gen_random_uuid());
  v_n int; v_nl int := 0; v_qty int; v_ops jsonb; v_islog boolean := false;
begin
  perform public._asm_lock_units(array[p_unit]);
  if p_action is not null and exists (select 1 from public.scan_archive where action_id = p_action) then
    return jsonb_build_object('ok', true, 'deduped', true, 'removed', 0);
  end if;
  select * into v_u from public.part_units where id = p_unit;
  if v_u.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  perform pg_advisory_xact_lock(k.key)
     from (select distinct hashtextextended(coalesce(v_u.release_id, v_u.part_master_id)::text || ':' || coalesce(x.op::text, ''), 0) as key
             from (select operation_id as op from public.machine_records where part_unit_id = p_unit
                   union select operation_id from public.scan_logs where part_unit_id = p_unit) x order by 1) k;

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
    if not v_islog then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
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

  delete from public.machine_records where id = any(v_drop);
  get diagnostics v_n = row_count;
  delete from public.scan_logs where id = any(v_logs);
  get diagnostics v_nl = row_count;
  update public.part_units set steps_done = greatest(steps_done - v_nl, 0) where id = p_unit and v_nl > 0;
  update public.part_units u set status = 'released'
   where u.id = p_unit and u.status is distinct from 'released'
     and not exists (select 1 from public.scan_logs l where l.part_unit_id = p_unit)
     and not exists (select 1 from public.machine_records mr left join public.operations o on o.id = mr.operation_id
                      where mr.part_unit_id = p_unit and mr.status = 'finished' and coalesce(o.op_type, '') <> 'glazing');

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

-- เครื่องส่งสแกนแล้วคำตอบหาย → งานค้างคิว · ถ้าถูกล้างระหว่างนั้น แถวเดิมต้องไม่กลับมา (RPC ได้ deduped ตามปกติ)
--   กู้สำรอง / กู้ถังขยะ ตั้ง mls.allow_lot_reuse = ตั้งใจเอาแถวเก่ากลับมา → ไม่กัน
create or replace function public._scan_archived_skip()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(current_setting('mls.allow_lot_reuse', true), '') <> 'on'
     and exists (select 1 from public.scan_archive a where a.why in ('clear', 'scrap') and a.row_data->>'client_id' = new.client_id::text) then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists mr_archived on public.machine_records;
create trigger mr_archived before insert on public.machine_records for each row when (new.client_id is not null) execute function public._scan_archived_skip();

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

  -- จำนวน 0 = ล้างสแกน: กติกาปลายน้ำ + ประวัติชุดเดียวกับ scan_clear (เว็บรุ่นเก่าไม่ส่งเหตุผล → reason_code 'legacy_web')
  if p_new_qty = 0 then
    if v_emp.role not in ('admin', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
    v_g := public._scan_clear_core(v_emp, p_part_unit_id, v_primary.id, 'legacy_web', null, false, null);
    if not (v_g->>'ok')::boolean then return v_g; end if;
    return jsonb_build_object('ok', true, 'mode', 'delete', 'removed', v_g->'removed');
  end if;
  -- ล็อกชิ้นก่อน advisory (รีลีส + ขั้นตอน): ลำดับเดียวกับ _scan_clear_core · กันถูกใส่แม่ระหว่างลดจำนวน
  perform public._asm_lock_units(array[p_part_unit_id]);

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

  -- ลดจำนวน / ย้าย / เอาขั้นที่ติ๊กร่วมออก = ยอดหายจากขั้นเดิม → กติกาปลายน้ำเดียวกับการล้าง · เก็บแถวก่อนแก้ไว้
  select coalesce(array_agg(z.id), '{}') into v_zero from public.machine_records z
   where z.part_unit_id = p_part_unit_id and z.quantity = 0 and z.machine_id is not distinct from v_primary.machine_id
     and abs(extract(epoch from (z.recorded_at - v_old_ts))) < 3;
  v_ops := case when p_operation_ids is not null and array_length(p_operation_ids, 1) >= 1 then p_operation_ids
                else v_primary.operation_id || array(select z.operation_id from public.machine_records z where z.id = any(v_zero)) end;
  v_cut := v_primary.quantity - case when array_position(v_ops, v_primary.operation_id) is not null then p_new_qty else 0 end;
  if v_cut > 0 or exists (select 1 from public.machine_records z where z.id = any(v_zero) and array_position(v_ops, z.operation_id) is null) then
    v_g := public._scan_guard(p_part_unit_id, v_zero, v_primary.id, p_new_qty, v_ops);
    if v_g->>'reason' is not null then return v_g || jsonb_build_object('ok', false); end if;
    insert into public.scan_archive(action_id, why, project_id, release_id, part_unit_id, qr_code, part_no, source, row_id, row_data,
                                    operation_id, op_name, qty_removed, reason_code, actor_id, actor_code, actor_name)
      select v_act, 'edit', v_pid, v_rel.id, p_part_unit_id, v_unit.qr_code, pm.part_no, 'machine_records', x.id, to_jsonb(x),
             x.operation_id, o.name, case when x.id = v_primary.id then v_cut else 0 end, 'edit_scan', v_emp.id, v_emp.code, v_emp.name
        from public.machine_records x join public.part_master pm on pm.id = coalesce(v_unit.part_master_id, v_primary.part_master_id)
        left join public.operations o on o.id = x.operation_id
       where (x.id = v_primary.id and v_cut > 0) or (x.id = any(v_zero) and array_position(v_ops, x.operation_id) is null);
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

create or replace function public.authz_clear_scans_unit(p_token text, p_part_unit_id uuid, p_preview boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_mr int; v_sl int; v_emp public.employees; v_u public.part_units; v_pm public.part_master; v_par text; v_act uuid := gen_random_uuid();
begin
  select * into v_emp from public.employees where id = public._mls_require_admin(p_token);
  if p_part_unit_id is null then return jsonb_build_object('ok', false, 'reason', 'bad_request'); end if;
  if not coalesce(p_preview, false) then perform public._asm_lock_units(array[p_part_unit_id]); end if;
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
revoke all on function public._scan_archived_skip() from public, anon, authenticated;
revoke all on function public._scan_guard(uuid, uuid[], uuid, integer, uuid[]) from public, anon, authenticated;
revoke all on function public._scan_clear_core(public.employees, uuid, uuid, text, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.scan_clear(text, uuid, uuid, text, text, boolean, uuid) from public;
revoke all on function public.scan_clear_preview(text, text, uuid) from public;
grant execute on function public.scan_clear(text, uuid, uuid, text, text, boolean, uuid) to anon, authenticated, service_role;
grant execute on function public.scan_clear_preview(text, text, uuid) to anon, authenticated, service_role;

commit;
notify pgrst, 'reload schema';

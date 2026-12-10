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

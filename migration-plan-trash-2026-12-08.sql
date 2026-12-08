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

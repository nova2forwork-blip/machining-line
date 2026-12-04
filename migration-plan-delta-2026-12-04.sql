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

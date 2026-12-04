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

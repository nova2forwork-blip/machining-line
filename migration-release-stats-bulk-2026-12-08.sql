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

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

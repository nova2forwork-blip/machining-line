-- ═══════════════════════════════════════════════════════════
-- rollback-bom-history.sql — ถอยเฉพาะ "ประวัติแก้ BOM" (ไฟล์ 39 ของชุด go-live-3 · open-questions #2)
--   คืน authz_set_bom ตัวเดิม 3 พารามิเตอร์ (เนื้อโค้ดตามสำเนาฐานจริง) + สิทธิ์ตามฐานจริง (PUBLIC / anon / authenticated / service_role)
--   ลบ authz_bom_history · **เก็บตาราง bom_history และข้อมูลไว้** (ปิด RLS ไม่ให้ anon แตะอยู่แล้ว · ไม่มีใครเขียนเพิ่มหลังถอย)
--   ใช้คู่กับเว็บรุ่นที่ไม่เรียก p_source (go-live-sec-1) — เว็บรุ่นชุด 3 บันทึก BOM ไม่ได้หลังถอย (ไม่มี p_source)
--   รันซ้ำได้ · ทั้งไฟล์อยู่ใน transaction เดียว (พังกลางทาง = ไม่เปลี่ยนอะไร) · มี begin/commit เอง — ห้ามใส่ใน go-live bundle
--   ใช้: psql -v ON_ERROR_STOP=1 -f rollback-bom-history.sql  (ขั้นตอนเต็ม GO-LIVE-LOCAL.md หัวข้อ 3 "ถ้าต้องย้อน")
-- ═══════════════════════════════════════════════════════════
begin;

drop function if exists public.authz_bom_history(text, uuid, integer, bigint);
drop function if exists public.authz_set_bom(text, uuid, jsonb, text);

CREATE OR REPLACE FUNCTION "public"."authz_set_bom"("p_token" "text", "p_parent_pm_id" "uuid", "p_components" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_emp uuid; v_role text; v_proj uuid; v_comp jsonb; v_child uuid; v_cproj uuid; v_seq int := 0;
begin
  select e.id, e.role into v_emp, v_role
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.superseded_at is null
     and coalesce(s.expires_at, now() + interval '1 hour') > now() and e.active
   limit 1;
  if v_emp is null then raise exception 'unauthorized: invalid session'; end if;
  if v_role not in ('admin','office','supervisor') then raise exception 'forbidden: office only'; end if;

  select project_id into v_proj from public.part_master where id = p_parent_pm_id;
  if v_proj is null then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;

  -- ตรวจลูกทุกตัว: มีจริง + อยู่โปรเจกต์เดียวกัน + ไม่ใช่ตัวเอง
  for v_comp in select * from jsonb_array_elements(coalesce(p_components, '[]'::jsonb)) loop
    v_child := (v_comp->>'child_pm_id')::uuid;
    if v_child = p_parent_pm_id then return jsonb_build_object('ok', false, 'reason', 'self_component'); end if;
    select project_id into v_cproj from public.part_master where id = v_child;
    if v_cproj is null then return jsonb_build_object('ok', false, 'reason', 'child_not_found', 'child', v_child); end if;
    if v_cproj <> v_proj then return jsonb_build_object('ok', false, 'reason', 'cross_project', 'child', v_child); end if;
  end loop;

  -- แทนที่ BOM ทั้งชุด
  delete from public.bom_components where parent_pm_id = p_parent_pm_id;
  for v_comp in select * from jsonb_array_elements(coalesce(p_components, '[]'::jsonb)) loop
    v_seq := v_seq + 1;
    insert into public.bom_components (parent_pm_id, child_pm_id, qty, seq)
    values (p_parent_pm_id, (v_comp->>'child_pm_id')::uuid, greatest(1, coalesce((v_comp->>'qty')::int, 1)), v_seq)
    on conflict (parent_pm_id, child_pm_id) do update set qty = excluded.qty, seq = excluded.seq;
  end loop;

  return jsonb_build_object('ok', true, 'count', jsonb_array_length(coalesce(p_components, '[]'::jsonb)));
end $$;


ALTER FUNCTION "public"."authz_set_bom"("p_token" "text", "p_parent_pm_id" "uuid", "p_components" "jsonb") OWNER TO "postgres";

-- สิทธิ์ตามสำเนาฐานจริง (ไม่มี revoke จาก PUBLIC ของฟังก์ชันนี้)
grant execute on function public.authz_set_bom(text, uuid, jsonb) to public, anon, authenticated, service_role;

commit;
notify pgrst, 'reload schema';

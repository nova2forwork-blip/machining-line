-- ═══════════════════════════════════════════════════════════════════════
-- ถอยไฟล์ 44 (migration-edit-scan-guard-2026-12-15.sql) — คืน edit_scan เป็นตัวก่อนชุด 3 (ตัวฐานจริง)
--   ใช้เมื่อ: ออฟฟิศแก้ / ลบสแกนไม่ได้หลังขึ้นชุด 3 และรอแก้ไม่ได้
--   ผล: กลับเป็นแบบเดิม (ไม่มีเพดานจำนวน · รับน้ำหนัก / ความยาวติดลบ · แก้บนโปรเจกต์ปิด / รีลีสยกเลิกได้ · ไม่มีล็อก)
--   ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม · ทรานแซกชันเดียว · รันซ้ำได้ · ไม่แก้ตาราง / ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════
begin;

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
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if p_new_qty is null or p_new_qty < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_qty'); end if;
  if p_process_seconds is not null and p_process_seconds < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_seconds'); end if;

  select * into v_primary from public.machine_records
   where part_unit_id = p_part_unit_id and quantity > 0
     and (p_machine_id is null or machine_id = p_machine_id)                       -- ★ เฉพาะเครื่องที่เลือก
     and (p_scanned_at is null or abs(extract(epoch from (recorded_at - p_scanned_at))) < 3)
   order by abs(extract(epoch from (recorded_at - coalesce(p_scanned_at, recorded_at)))), recorded_at desc   -- ★ ใกล้เวลาที่เลือกที่สุด
   limit 1;
  if v_primary.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  v_old_ts := v_primary.recorded_at;

  if p_new_qty = 0 then
    delete from public.machine_records
     where part_unit_id = p_part_unit_id
       and machine_id is not distinct from v_primary.machine_id                     -- ★ ไม่ลบแถวของเครื่องอื่น
       and abs(extract(epoch from (recorded_at - v_old_ts))) < 3;
    get diagnostics v_n = row_count;
    if not exists (select 1 from public.machine_records where part_unit_id = p_part_unit_id) then
      update public.part_units set status = 'released'
       where id = p_part_unit_id and status is distinct from 'released';
    end if;
    return jsonb_build_object('ok', true, 'mode', 'delete', 'removed', v_n);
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

notify pgrst, 'reload schema';
commit;

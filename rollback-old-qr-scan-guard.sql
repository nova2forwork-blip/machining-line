-- ═══════════════════════════════════════════════════════════════════════
-- ถอยไฟล์ 46 (migration-old-qr-scan-guard-2026-12-16.sql) — คืน record_scan_by_qr / record_scan_by_qr_idem เป็นตัวก่อนชุด 3 (ตัวฐานจริง)
--   ใช้เมื่อ: งานเก่าในคิวแท็บเล็ตซิงค์ไม่ขึ้นหลังขึ้นชุด 3 และรอแก้ไม่ได้
--   ผล: กลับเป็นแบบเดิม (ทางสแกน QR เก่ารับโปรเจกต์ปิด / รีลีสยกเลิก / บัญชีปิด · idem คืนผลที่จำไว้โดยไม่ตรวจตั๋ว)
--   ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม · ทรานแซกชันเดียว · รันซ้ำได้ · ไม่แก้ตาราง / ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════
begin;

CREATE OR REPLACE FUNCTION public.record_scan_by_qr(p_token uuid, p_qr text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; v_mac uuid; v_op uuid; v_unit uuid;
begin
  select employee_id, machine_id, operation_id into v_emp, v_mac, v_op
    from public._station_from_token(p_token);
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_mac is null or v_op is null then return jsonb_build_object('ok', false, 'reason', 'no_station'); end if;
  select id into v_unit from public.part_units where qr_code = trim(p_qr) limit 1;
  if v_unit is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  return public._scan_core(v_unit, v_mac, v_op, v_emp);
end $function$;

CREATE OR REPLACE FUNCTION public.record_scan_by_qr_idem(p_token uuid, p_qr text, p_client_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cached jsonb;
  res    jsonb;
begin
  -- ไม่มี client_id → เรียกตรง (พฤติกรรมเดิม)
  if p_client_id is null then
    return public.record_scan_by_qr(p_token, p_qr);
  end if;
  -- เคยทำ client_id นี้แล้ว → คืนผลเดิม (ไม่บันทึกซ้ำ)
  select result into cached from public.scan_idem where client_id = p_client_id;
  if found then
    return cached;
  end if;
  -- ยังไม่เคย → เรียกตัวจริง (ไม่แตะ body) · scan + insert idem อยู่ transaction เดียวกัน (commit/rollback พร้อมกัน)
  res := public.record_scan_by_qr(p_token, p_qr);
  -- จำเฉพาะที่สำเร็จ (ok=true) — fail เชิงตรรกะ (เช่น not_found) ยังลองใหม่ได้หลัง office กู้ข้อมูล (retryRejected)
  if coalesce((res->>'ok')::boolean, false) then
    insert into public.scan_idem (client_id, result)
    values (p_client_id, res)
    on conflict (client_id) do nothing;
  end if;
  return res;
end
$function$;

notify pgrst, 'reload schema';

commit;

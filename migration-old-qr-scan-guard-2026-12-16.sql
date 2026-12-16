-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-16  ทางสแกน QR เก่า (record_scan_by_qr / record_scan_by_qr_idem) ใช้กฎเดียวกับการสแกนหลัก
--             (เจอจากการยิงเช็ก #7 ข้อ 2 ก่อนเขียนเทส idem · ชุด go-live-3 · ไฟล์ที่ 46 · correction-log 15 · ผู้ใช้อนุมัติ 2026-12-16)
--   เดิม: ทางนี้ตรวจแค่ "token ยังไม่หมดอายุ" แล้วบันทึก scan_logs เลย
--         → รับสแกนของโปรเจกต์ที่ปิดแล้ว · รีลีสที่ถูกยกเลิกใน Modify · บัญชีพนักงานที่ถูกปิดใช้งาน
--         (การสแกนหลัก record_machine_work กันทั้ง 3 อย่างแล้ว — ไฟล์ 40 / 44) · ตัว idem คืนผลที่จำไว้จาก client_id โดยไม่ตรวจ token
--   ใครเรียก: แอปปัจจุบันไม่สร้างงานแบบนี้เข้าคิวแล้ว · เหลืองานเก่าที่ค้างในคิวแท็บเล็ต (เว็บ go-live-sec-1 / ปัจจุบัน ซิงค์ผ่าน _idem
--             ถ้าไม่มีตัว _idem ถึงเรียกตัวเดิม) · ทั้ง 2 ตัวเรียกตรงผ่าน PostgREST ได้ (anon) → อุดทั้ง 2 ชั้น
--   แก้ record_scan_by_qr: ตั๋วผ่าน _mls_session_employee (บัญชีต้องเปิดใช้ · ตัวเดียวกับ record_machine_work · ตั๋วที่ถูกแทนยังส่งงานค้างได้เหมือนเดิม)
--        → หา QR → ล็อกแถวโปรเจกต์ FOR SHARE ตรวจ 'project_closed' → ล็อกแถวรีลีส FOR SHARE ตรวจ 'release_cancelled' → _scan_core (ไม่แตะ)
--        ลำดับล็อก projects → releases → part_units (ใน _scan_core) = ลำดับเดียวกับ record_machine_work / Modify (releases ก่อน part_units)
--        ออฟฟิศปิด / ยกเลิกพร้อมกับที่สแกน: ออฟฟิศถือก่อน = สแกนรอแล้วได้เหตุผลใหม่ · สแกนถือก่อน = ออฟฟิศรอสแกน commit
--   แก้ record_scan_by_qr_idem: ตรวจตั๋ว + บัญชีเปิดใช้ ก่อนคืนผลที่จำไว้ · ส่งซ้ำ client_id เดิมยังได้ผลเดิม (ไม่บันทึกซ้ำ) แม้โปรเจกต์ปิดทีหลัง
--   เหตุผลที่คืน: unauthorized / project_closed / release_cancelled = ชุดที่เว็บ go-live-sec-1 รู้จักอยู่แล้ว (คิวย้ายงานไป "งานค้างซิงค์")
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / ผลเมื่อสำเร็จ / no_station / not_found / duplicate / _scan_core
--   ถอย: rollback-old-qr-scan-guard.sql (คืน 2 ตัวก่อนชุด 3 = ตัวฐานจริง)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.record_scan_by_qr(p_token uuid, p_qr text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp  public.employees;
  v_unit public.part_units;
  v_pm   public.part_master;
  v_rel  public.releases;
  v_pst  text;
begin
  -- ★ ไฟล์ 46: ตั๋วตัวเดียวกับ record_machine_work — หมดอายุ / ออกจากระบบ / บัญชีปิด = unauthorized
  v_emp := public._mls_session_employee(p_token::text);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null or v_emp.operation_id is null then return jsonb_build_object('ok', false, 'reason', 'no_station'); end if;
  select * into v_unit from public.part_units where qr_code = trim(p_qr) limit 1;
  if v_unit.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  select * into v_pm from public.part_master where id = v_unit.part_master_id;

  -- ★ ไฟล์ 46: โปรเจกต์ปิด / รีลีสยกเลิก — อ่านจากแถวที่ล็อก FOR SHARE (กดพร้อมกับออฟฟิศก็ไม่หลุด · ไฟล์ 40)
  if v_pm.project_id is not null then
    select pj.status into v_pst from public.projects pj where pj.id = v_pm.project_id for share;
    if v_pst = 'closed' then
      return jsonb_build_object('ok', false, 'reason', 'project_closed');
    end if;
  end if;
  if v_unit.release_id is not null then
    select * into v_rel from public.releases where id = v_unit.release_id for share;
    if v_rel.mod_cancelled_at is not null then
      return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version, 'part_no', v_pm.part_no,
                                'message', format('%s ถูกยกเลิกใน %s — หยุดทำ · บันทึกไม่ได้', v_pm.part_no, coalesce(v_rel.mod_version, 'Modify')));
    end if;
  end if;

  return public._scan_core(v_unit.id, v_emp.machine_id, v_emp.operation_id, v_emp.id);
end $function$
;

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
  -- ไม่มี client_id → เรียกตรง (ตัวจริงตรวจตั๋ว / กฎครบ)
  if p_client_id is null then
    return public.record_scan_by_qr(p_token, p_qr);
  end if;
  -- ★ ไฟล์ 46: ตรวจตั๋ว + บัญชีเปิดใช้ก่อน — เดิมคืนผลที่จำไว้ให้ใครก็ได้ที่รู้ client_id
  if (public._mls_session_employee(p_token::text)).id is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthorized');
  end if;
  -- เคยทำ client_id นี้แล้ว → คืนผลเดิม (ไม่บันทึกซ้ำ · โปรเจกต์ปิดทีหลังก็ยังตอบผลเดิม = งานนั้นบันทึกไปแล้วจริง)
  select result into cached from public.scan_idem where client_id = p_client_id;
  if found then
    return cached;
  end if;
  -- ยังไม่เคย → เรียกตัวจริง · scan + insert idem อยู่ transaction เดียวกัน (commit/rollback พร้อมกัน)
  res := public.record_scan_by_qr(p_token, p_qr);
  -- จำเฉพาะที่สำเร็จ (ok=true) — fail เชิงตรรกะ (เช่น not_found) ยังลองใหม่ได้หลัง office กู้ข้อมูล (retryRejected)
  if coalesce((res->>'ok')::boolean, false) then
    insert into public.scan_idem (client_id, result)
    values (p_client_id, res)
    on conflict (client_id) do nothing;
  end if;
  return res;
end
$function$
;

notify pgrst, 'reload schema';

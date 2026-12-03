-- migration-station-fixes-2026-12-03.sql
-- ★ 2026-12-03 ทดสอบหน้าเครื่อง (tablet): ตารางหน้าเครื่องช่อง INVENTORY CODE ขึ้น "-" หลังรีเฟรช
--   machine_day คืน part_master.inventory_code (ว่างในงานส่วนใหญ่) · วัสดุจริงอยู่ที่ machine_records.snap_inv (ตอนบันทึก) / part_master.material
--   → คืน snap_inv ก่อน · ไม่มี = inventory_code · ไม่มี = material  (ไม่เปลี่ยนรูปแบบผลลัพธ์ · รันซ้ำได้)
CREATE OR REPLACE FUNCTION public.machine_day(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp   public.employees;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_week  timestamptz := ((v_today - 6)::timestamp at time zone 'Asia/Bangkok');  -- ★ 7 วันล่าสุด: วันนี้ + 6 วันก่อน (เที่ยงคืนเวลาไทย)
  v_daily jsonb;
  v_recs  jsonb;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- ยอดรวมประจำวันของเครื่องนี้ (วันนี้ · เวลาไทย)
  select jsonb_build_object(
           'quantity',        coalesce(sum(mr.quantity), 0),
           'weight',          coalesce(sum(mr.weight), 0),
           'process_seconds', coalesce(sum(mr.process_seconds), 0)
         )
    into v_daily
  from public.machine_records mr
  where mr.machine_id = v_emp.machine_id
    and mr.recorded_at >= (v_today::timestamp at time zone 'Asia/Bangkok')
    and mr.recorded_at <  ((v_today + 1)::timestamp at time zone 'Asia/Bangkok');

  with wk as (                     -- แถวของเครื่องนี้ในสัปดาห์นี้ (ไม่รวมขั้นตอนร่วมจำนวน 0)
    select mr.*
    from public.machine_records mr
    where mr.machine_id = v_emp.machine_id
      and mr.recorded_at >= v_week
      and mr.quantity > 0
  ),
  keys as (                        -- กลุ่มที่ต้องคิดยอดสะสม
    select distinct coalesce(wk.release_id, wk.part_master_id) as k, wk.operation_id
    from wk
  ),
  cum as (                         -- ยอดสะสม "ทุกเครื่อง ทุกวัน" ถึงเวลาของแต่ละแถว (range = นับแถวเวลาเท่ากันด้วย = <=)
    select m2.id,
           sum(m2.quantity) over (
             partition by coalesce(m2.release_id, m2.part_master_id), m2.operation_id
             order by m2.recorded_at
             range between unbounded preceding and current row
           ) as process_cum
    from public.machine_records m2
    join keys on coalesce(m2.release_id, m2.part_master_id) = keys.k
             and m2.operation_id is not distinct from keys.operation_id
  ),
  rows as (
    select wk.*,
           row_number() over (order by wk.recorded_at) as item,
           to_char(wk.recorded_at at time zone 'Asia/Bangkok', 'MM.DD') as day,
           pm.part_no, pm.mdf_no, pm.rev, pm.unit_weight,
           coalesce(nullif(wk.snap_inv, ''), nullif(pm.inventory_code, ''), nullif(pm.material, '')) as inv_show,   -- ★ 2026-12-03 INV จริง (snapshot ตอนบันทึก → INV → วัสดุ)
           coalesce(pu.length_mm, pm.default_length_mm) as part_length_mm,
           op.seq as op_seq,
           rel.release_order, rel.qty as req,
           c.process_cum
    from wk
    left join cum                 c   on c.id   = wk.id
    left join public.part_master  pm  on pm.id  = wk.part_master_id
    left join public.part_units   pu  on pu.id  = wk.part_unit_id
    left join public.operations   op  on op.id  = wk.operation_id
    left join public.releases     rel on rel.id = wk.release_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'item', item, 'day', day, 'mdf_no', mdf_no, 'rel_no', release_order,
           'part_no', part_no, 'rev', rev, 'qty', quantity, 'req', req,
           'process_cum', process_cum,
           'balance', case when req is not null then process_cum - req else null end,
           'length_mm', part_length_mm,               -- LENGTH[mm] = ความยาวชิ้นงาน
           'weight', unit_weight,                      -- WEIGHT[kg] = น้ำหนัก/ชิ้น
           'materials_length', material_length_mm,     -- MATERIALS LENGTH = ความยาววัสดุที่ป้อน
           'inventory_code', inv_show,
           'process_seconds', process_seconds,
           'status', status, 'status_seq', op_seq
         ) order by item), '[]'::jsonb)
    into v_recs
  from rows;

  return jsonb_build_object(
    'ok', true,
    'machine', jsonb_build_object('id', v_emp.machine_id),
    'daily', coalesce(v_daily, jsonb_build_object('quantity',0,'weight',0,'process_seconds',0)),
    'records', v_recs
  );
end;
$function$;

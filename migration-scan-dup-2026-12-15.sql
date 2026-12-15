-- ═══════════════════════════════════════════════════════════
-- 2026-12-15  กันสแกนจบงานซ้ำ 2 เครื่อง (open-questions #5 · ชุด go-live-3 · ไฟล์ที่ 38)
--   เดิม: record_machine_work กันซ้ำแค่ client_id เดียวกัน · คนละเครื่องสแกนป้ายเดียวกัน ขั้นตอนเดียวกัน = นับ 2 ครั้ง
--         (หน้าเครื่องเตือนจากข้อมูลตอนสแกน → บันทึกพร้อมกัน / ออฟไลน์ หลุด)
--   แก้ (ผู้ใช้อนุมัติ 2026-12-15 · D1–D4 = ก):
--     1) record_machine_work + p_queued (ค่าเริ่ม false · เว็บ go-live-sec-1 ที่ไม่ส่งยังเรียกได้) → ลบตัวเดิม 9 พารามิเตอร์ (ไม่เหลือ overload)
--        กฎกันซ้ำตรวจหลัง advisory lock (release + ขั้นตอน) ตัวเดิม · รายละเอียดในตัวฟังก์ชัน
--     2) ออนไลน์: ไม่บันทึก · คืน ok:false + เหตุผล + เครื่อง / เวลาที่บันทึกไปก่อน
--        คิวออฟไลน์ (p_queued): ลง sync_dead_letter (detail.type = 'scan_conflict' · qid = client_id:scan) ใน transaction เดียวกัน
--        คืน reported: true → เครื่องเอาออกจากคิว (ไม่ค้าง ไม่วนส่ง) · ส่ง client_id เดิมซ้ำ = ตอบ reported เดิม
--     3) list_pack_conflicts + p_type (ค่าเริ่ม 'pack_conflict') — แถบเดียวกับ #4 ใช้ได้ทั้งชนตอนแพ็ก / ชนตอนสแกน
--     4) station_progress + unit_holder / label_scope (หน้าเครื่องเตือนตั้งแต่สแกนรอบ 1 · แค่เพิ่มฟิลด์)
--   ข้อมูลเก่า: ไม่แก้แถวเดิม ไม่เพิ่ม unique index (สำเนาข้อมูลจริง: คู่ป้าย + ขั้นตอนซ้ำเดิม 9 คู่ / 11 แถว ปล่อยไว้ · D4)
--   ถอยฐาน: rollback-scan-dup.sql (ดู GO-LIVE-LOCAL.md) · หลังชุด 3 go-live-2-check จะไม่เจอ record_machine_work ตัวเดิม
--     = ชุด 3 แทนแล้ว (go-live-3-check ตรวจ gone_fn + ตัวใหม่)
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ═══════════════════════════════════════════════════════════

drop function if exists public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid);

create or replace function public.record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid DEFAULT NULL::uuid, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_operation_id uuid DEFAULT NULL::uuid, p_queued boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp   public.employees;
  v_unit  public.part_units;
  v_pm    public.part_master;
  v_rel   public.releases;
  v_cq    public.release_cancelled_qr;
  v_wpp   numeric;
  v_id    uuid;
  v_op    uuid;
  v_has_caps boolean;
  v_when  timestamptz := coalesce(p_recorded_at, now());
  v_daily jsonb;
  v_row   jsonb;
  v_process_cum numeric;
  v_lock_key   text;
  v_today date;
  -- ★ 2026-12-15 #5 กันสแกนจบงานซ้ำ
  v_scope   text;
  v_done    numeric;
  v_first   public.machine_records;
  v_closing boolean := false;
  v_qty     integer;
  v_reason  text;
  v_holder  jsonb;
  v_hm      text;
  v_msg     text;
  v_conf    jsonb;
  v_dl      public.sync_dead_letter;
  v_mc      text;
  v_opn     text;
begin
  -- กันเวลาเครื่องผิด: อนาคตเกิน 5 นาที หรืออดีตเกิน 30 วัน = เชื่อไม่ได้ → ใช้ now()
  if v_when > now() + interval '5 minutes' or v_when < now() - interval '30 days' then
    v_when := now();
  end if;
  v_today := (v_when at time zone 'Asia/Bangkok')::date;
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- ยอมรับจำนวน 0 (ขั้นตอนที่ติ๊กร่วม co-tick) · ยังกัน null และจำนวนติดลบ
  if p_quantity is null or p_quantity < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_quantity'); end if;
  if p_status not in ('finished','inprocess') then return jsonb_build_object('ok', false, 'reason', 'bad_status'); end if;

  -- เลือกขั้นตอนที่จะบันทึก
  if p_operation_id is not null then
    select exists(select 1 from public.machine_operations where machine_id = v_emp.machine_id) into v_has_caps;
    if v_has_caps then
      perform 1 from public.machine_operations
        where machine_id = v_emp.machine_id and operation_id = p_operation_id;
      if not found then return jsonb_build_object('ok', false, 'reason', 'machine_cannot'); end if;
    end if;
    v_op := p_operation_id;
  else
    v_op := v_emp.operation_id;
  end if;

  -- กันข้อมูลซ้ำ (idempotency) — งานที่บันทึกไปแล้ว ยังซิงค์ซ้ำได้
  if p_client_id is not null then
    perform 1 from public.machine_records where client_id = p_client_id limit 1;
    if found then return jsonb_build_object('ok', true, 'deduped', true); end if;
  end if;

  -- ★ 2026-12-15 #5: ซิงค์จากคิวซ้ำ (คำตอบรอบก่อนหายระหว่างทาง) หลังลงรายการชนให้ออฟฟิศแล้ว
  --   → ตอบแบบเดิม (reported) ทุกครั้ง · ไม่ลงซ้ำ · เครื่องเอางานออกจากคิวได้แน่นอน
  if coalesce(p_queued, false) and p_client_id is not null then
    select * into v_dl from public.sync_dead_letter where qid = p_client_id::text || ':scan';
    if v_dl.id is not null then
      return jsonb_build_object('ok', false, 'reason', v_dl.reason, 'reported', true, 'replayed', true,
                                'qr', v_dl.qr, 'message', v_dl.detail->>'message',
                                'conflicts', jsonb_build_array(v_dl.detail || jsonb_build_object('reason', v_dl.reason)));
    end if;
  end if;

  select * into v_unit from public.part_units where qr_code = btrim(p_qr) limit 1;
  if v_unit.id is null then
    -- ★ M1: QR ที่ถูกยกเลิกใน Modify → บอกให้ชัด (คิวออฟไลน์เข้า "งานค้างซิงค์" พร้อมเหตุผลนี้)
    select * into v_cq from public.release_cancelled_qr where qr_code = btrim(p_qr);
    if v_cq.qr_code is not null then
      return jsonb_build_object('ok', false, 'reason', 'qr_cancelled', 'version', v_cq.version, 'part_no', v_cq.part_no,
                                'message', format('QR นี้ถูกยกเลิกใน %s (%s) — ไม่ต้องทำชิ้นนี้ · แจ้งออฟฟิศถ้าทำไปแล้ว', v_cq.version, v_cq.why));
    end if;
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select * into v_pm from public.part_master where id = v_unit.part_master_id;

  -- กันบันทึกเข้าโปรเจกต์ที่ "ปิดแล้ว"
  if exists (select 1 from public.projects pj where pj.id = v_pm.project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;

  -- ★ 2026-11-18 sim-test SIM4: แผง / แพ็ก บันทึกที่เครื่องงานตัด-เจาะ (ขั้นตอนชนิด machining) ไม่ได้ — ต้องทำที่สเตชันแผง / แพ็ก
  --   (เดิมสแกน QR แผงบนเครื่องตัดแล้วบันทึกเป็นงาน "ตัด" ได้ ยอดปนกับสเตชันแผง) · พาร์ท / ซับ ไม่เปลี่ยน
  if coalesce(v_pm.kind, 'part') in ('panel', 'package')
     and exists (select 1 from public.operations o where o.id = v_op and coalesce(o.op_type, 'machining') = 'machining') then
    return jsonb_build_object('ok', false, 'reason', 'wrong_station', 'part_no', v_pm.part_no, 'kind', v_pm.kind,
                              'message', format('%s เป็น%s — บันทึกที่เครื่องนี้ไม่ได้ · ใช้สเตชัน%s', v_pm.part_no,
                                                case v_pm.kind when 'panel' then 'แผง' else 'แพ็ก' end, case v_pm.kind when 'panel' then 'แผง' else 'แพ็ก' end));
  end if;

  -- ★ M2: Part ถูกยกเลิกใน Modify → ไม่รับงานเพิ่ม
  select * into v_rel from public.releases where id = v_unit.release_id;
  if v_rel.mod_cancelled_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version, 'part_no', v_pm.part_no,
                              'message', format('%s ถูกยกเลิกใน %s — หยุดทำ · บันทึกไม่ได้', v_pm.part_no, coalesce(v_rel.mod_version, 'Modify')));
  end if;

  -- advisory lock ต่อ (release + ขั้นตอน) — สแกนงานเดียวกันเข้าคิวทีละเครื่อง
  v_lock_key := coalesce(v_unit.release_id, v_unit.part_master_id)::text || ':' || coalesce(v_op::text, '');
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));

  -- ★ 2026-12-15 #5: client_id เดียวกันส่งมาพร้อมกัน (คิวส่งซ้ำ / ลองใหม่ระหว่างตัวแรกยังไม่ commit) ผ่านด่านกันซ้ำข้างบนมาได้
  --   → ตรวจอีกรอบหลังได้ล็อก (ตัวแรก commit แล้ว) · ต้องตอบ deduped / reported เดิม — ไม่ใช่ "สแกนซ้ำ" (ไม่งั้นลงรายการชนผิด)
  if p_client_id is not null then
    perform 1 from public.machine_records where client_id = p_client_id limit 1;
    if found then return jsonb_build_object('ok', true, 'deduped', true); end if;
    if coalesce(p_queued, false) then
      select * into v_dl from public.sync_dead_letter where qid = p_client_id::text || ':scan';
      if v_dl.id is not null then
        return jsonb_build_object('ok', false, 'reason', v_dl.reason, 'reported', true, 'replayed', true,
                                  'qr', v_dl.qr, 'message', v_dl.detail->>'message',
                                  'conflicts', jsonb_build_array(v_dl.detail || jsonb_build_object('reason', v_dl.reason)));
      end if;
    end if;
  end if;

  -- ★ 2026-12-15 #5 กันสแกนจบงานซ้ำ (ป้าย + ขั้นตอนเดียวกัน) — ตรวจหลังได้ล็อกข้างบน
  --   (2 เครื่องบันทึกพร้อมกัน: เครื่องที่ 2 รอเครื่องแรก commit แล้วเห็นแถวของเครื่องแรก · ล็อกตัวเดียวต่อครั้ง = ไม่มี deadlock)
  --   ป้ายใบละชิ้น (label_scope 'unit')   : ครั้งละ 1 ชิ้น · ป้าย + ขั้นตอน บันทึกได้ครั้งเดียว (ทุกเครื่อง)
  --   ป้ายรวมล็อต (label_scope 'lot')     : ยอดสะสมของล็อตในขั้นตอนนี้ + ครั้งนี้ ≤ releases.qty ตั้งแต่ครั้งแรก
  --   ป้ายเก่าไม่ระบุชนิด (label_scope ว่าง): ป้ายนี้เคยบันทึกขั้นตอนนี้แล้ว และยอดจะเกินจำนวนสั่ง → ไม่รับ
  --                                        (ป้ายใหม่เกินจำนวน = สแปร์ ยังรับ · ตกลงไว้ 2026-12-10)
  --   ปิดงาน In Process → Finished (เครื่องเดิม · ก่อนหน้าเป็น In Process จริง · ยังไม่มี Finished): รับ แต่นับเฉพาะชิ้นที่ยังขาด
  --     ป้ายใบละชิ้น = ป้ายนับไปแล้วตอน In Process → นับ 0 · ล็อต / ป้ายเก่า = ไม่เกินจำนวนสั่ง → ไม่นับเบิ้ล
  --   จำนวน 0 (ขั้นตอนที่ติ๊กร่วม) ไม่ตรวจ · แถวเก่าไม่แตะ
  v_qty := p_quantity;
  if p_quantity > 0 then
    -- อ่านรีลีสใหม่หลังได้ล็อก (จำนวนสั่ง / ชนิดป้าย / เวลาเพิ่มจำนวน ที่ Modify เพิ่งเปลี่ยน ต้องเป็นค่าล่าสุด)
    if v_unit.release_id is not null then select * into v_rel from public.releases where id = v_unit.release_id; end if;
    v_scope := v_rel.label_scope;
    select coalesce(sum(mr.quantity), 0) into v_done
      from public.machine_records mr
     where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
       and mr.operation_id is not distinct from v_op;
    select mr.* into v_first
      from public.machine_records mr
     where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op and mr.quantity > 0
     order by mr.recorded_at, mr.inserted_at
     limit 1;
    if p_status = 'finished' then
      if v_scope = 'unit' then
        v_closing := exists (select 1 from public.machine_records mr
                              where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op
                                and mr.machine_id = v_emp.machine_id and mr.status = 'inprocess' and mr.quantity > 0)
                 and not exists (select 1 from public.machine_records mr
                                  where mr.part_unit_id = v_unit.id and mr.operation_id is not distinct from v_op
                                    and (mr.status = 'finished' or (mr.machine_id is distinct from v_emp.machine_id and mr.quantity > 0)));
      else
        v_closing := exists (select 1 from public.machine_records mr
                              where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
                                and mr.operation_id is not distinct from v_op
                                and mr.machine_id = v_emp.machine_id and mr.status = 'inprocess' and mr.quantity > 0)
                 and not exists (select 1 from public.machine_records mr
                                  where coalesce(mr.release_id, mr.part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
                                    and mr.operation_id is not distinct from v_op
                                    and mr.machine_id = v_emp.machine_id and mr.status = 'finished'
                                    and (v_rel.mod_qty_at is null or mr.recorded_at >= v_rel.mod_qty_at));
      end if;
    end if;

    if v_scope = 'unit' then
      if p_quantity > 1 then v_reason := 'unit_qty';
      elsif v_first.id is not null then
        if v_closing then v_qty := 0; else v_reason := 'already_recorded'; end if;
      end if;
    elsif v_closing then
      if v_rel.qty is not null then v_qty := least(p_quantity, greatest(v_rel.qty - v_done, 0)::int); end if;
    elsif v_scope = 'lot' then
      if v_rel.qty is not null and v_done + p_quantity > v_rel.qty then v_reason := 'over_lot'; end if;
    elsif v_first.id is not null and v_rel.qty is not null and v_done + p_quantity > v_rel.qty then
      v_reason := 'already_recorded';
    end if;

    if v_reason is not null then
      if v_first.id is not null then
        select m.code into v_hm from public.machines m where m.id = v_first.machine_id;
        v_holder := jsonb_build_object('machine', v_hm, 'at', v_first.recorded_at, 'qty', v_first.quantity, 'status', v_first.status);
      end if;
      v_msg := case v_reason
        when 'unit_qty' then format('%s: ป้ายใบละชิ้น บันทึกได้ครั้งละ 1 ชิ้น — สแกนทีละป้าย', v_pm.part_no)
        when 'over_lot' then format('%s: ล็อตนี้ทำขั้นตอนนี้แล้ว %s/%s — ครั้งนี้ %s ชิ้นจะเกินจำนวนของล็อต · ไม่บันทึก',
                                    v_pm.part_no, v_done, v_rel.qty, p_quantity)
        else format('%s: ป้ายนี้บันทึกขั้นตอนนี้ไปแล้ว — เครื่อง %s เวลา %s (%s ชิ้น) · ยอด %s/%s · ไม่บันทึกซ้ำ',
                    v_pm.part_no, coalesce(v_hm, '-'), to_char(v_first.recorded_at at time zone 'Asia/Bangkok', 'DD/MM HH24:MI'),
                    v_first.quantity, v_done, coalesce(v_rel.qty::text, '-'))
      end;
      v_conf := jsonb_build_object('qr', btrim(p_qr), 'part_no', v_pm.part_no, 'reason', v_reason, 'qty', p_quantity,
                                   'done', v_done, 'total', v_rel.qty, 'scope', v_scope,
                                   'holders', case when v_holder is null then '[]'::jsonb else jsonb_build_array(v_holder) end);
      if not coalesce(p_queued, false) then   -- ออนไลน์: แจ้งหน้าเครื่องทันที ไม่บันทึก
        return v_conf || jsonb_build_object('ok', false, 'message', v_msg, 'holder', v_holder);
      end if;
      -- คิวออฟไลน์: ลงรายการให้ออฟฟิศ (transaction เดียวกัน) แล้วตอบ reported → เครื่องเอาออกจากคิว ไม่วนส่งซ้ำ
      select m.code into v_mc from public.machines m where m.id = v_emp.machine_id;
      select o.name into v_opn from public.operations o where o.id = v_op;
      insert into public.sync_dead_letter(qid, machine_id, machine_code, employee_id, actor_code, kind, qr, detail, reason, client_ts)
        values (coalesce(p_client_id::text, gen_random_uuid()::text) || ':scan', v_emp.machine_id, v_mc, v_emp.id, v_emp.code,
                'machine_work', btrim(p_qr),
                v_conf || jsonb_build_object('type', 'scan_conflict', 'message', v_msg, 'status', p_status,
                                             'operation_id', v_op, 'op_name', v_opn, 'release_order', v_rel.release_order,
                                             'client_id', p_client_id, 'recorded_at', v_when),
                v_reason, v_when)
        on conflict (qid) do nothing;
      return jsonb_build_object('ok', false, 'reason', v_reason, 'reported', true, 'qr', btrim(p_qr), 'message', v_msg,
                                'conflicts', jsonb_build_array(v_conf));
    end if;
  end if;

  v_wpp := coalesce(v_unit.weight, v_pm.unit_weight, 0);

  insert into public.machine_records(
    machine_id, operation_id, part_master_id, release_id, part_unit_id,
    quantity, material_length_mm, weight, process_seconds, status, employee_id,
    client_id, recorded_at
  ) values (
    v_emp.machine_id, v_op, v_unit.part_master_id, v_unit.release_id, v_unit.id,
    v_qty, p_material_length, round(v_qty * v_wpp, 3), coalesce(p_process_seconds,0), p_status, v_emp.id,
    p_client_id, v_when
  )
  on conflict (client_id) where client_id is not null do nothing
  returning id into v_id;

  if v_id is null then return jsonb_build_object('ok', true, 'deduped', true); end if;

  select jsonb_build_object(
           'quantity',        coalesce(sum(quantity), 0),
           'weight',          coalesce(sum(weight), 0),
           'process_seconds', coalesce(sum(process_seconds), 0))
    into v_daily
  from public.machine_records
  where machine_id = v_emp.machine_id
    and (recorded_at at time zone 'Asia/Bangkok')::date = v_today;

  select coalesce(sum(quantity), 0) into v_process_cum
  from public.machine_records
  where coalesce(release_id, part_master_id) = coalesce(v_unit.release_id, v_unit.part_master_id)
    and operation_id = v_op
    and recorded_at <= v_when;

  with rows as (
    select mr.*,
           row_number() over (order by mr.recorded_at) as item,
           coalesce(mr.snap_part_no, pm.part_no) as part_no,          -- ★ M3: ค่าที่แช่แข็งไว้ตอนบันทึก
           coalesce(mr.snap_mdf_no, pm.mdf_no)   as mdf_no,
           pm.rev,
           coalesce(mr.snap_inv, pm.material, pm.inventory_code) as inventory_code,
           pm.unit_weight,
           coalesce(pu.length_mm, pm.default_length_mm) as part_length_mm,
           op.seq as op_seq, rel.release_order,
           coalesce(mr.snap_req, rel.qty) as req
    from public.machine_records mr
    left join public.part_master pm on pm.id = mr.part_master_id
    left join public.part_units  pu on pu.id = mr.part_unit_id
    left join public.operations  op on op.id = mr.operation_id
    left join public.releases    rel on rel.id = mr.release_id
    where mr.machine_id = v_emp.machine_id
      and (mr.recorded_at at time zone 'Asia/Bangkok')::date = v_today
  )
  select jsonb_build_object(
           'id', id, 'item', item, 'mdf_no', mdf_no, 'rel_no', release_order,
           'part_no', part_no, 'rev', rev, 'qty', quantity, 'req', req,
           'process_cum', v_process_cum,
           'balance', case when req is not null then v_process_cum - req else null end,
           'length_mm', part_length_mm, 'weight', unit_weight,
           'materials_length', material_length_mm, 'inventory_code', inventory_code,
           'process_seconds', process_seconds, 'status', status, 'status_seq', op_seq)
    into v_row
  from rows where id = v_id;

  return jsonb_build_object('ok', true, 'row', v_row, 'daily', v_daily, 'counted', v_qty, 'entered', p_quantity);
end;
$function$;

create or replace function public.station_progress(p_release_id uuid, p_operation_id uuid, p_machine_id uuid DEFAULT NULL::uuid, p_part_unit_id uuid DEFAULT NULL::uuid, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    -- ★ 2026-12-15 #5: ป้ายนี้ใครบันทึกขั้นตอนนี้ก่อน (เครื่อง / เวลา / จำนวน / สถานะ) + ชนิดป้าย ของ release
    'unit_holder', case when p_part_unit_id is null or p_operation_id is null then null else
                     (select jsonb_build_object('machine', m.code, 'machine_id', mr.machine_id, 'at', mr.recorded_at, 'qty', mr.quantity, 'status', mr.status)
                        from public.machine_records mr left join public.machines m on m.id = mr.machine_id
                       where mr.part_unit_id = p_part_unit_id and mr.operation_id = p_operation_id and mr.quantity > 0
                       order by mr.recorded_at, mr.inserted_at limit 1) end,
    'label_scope', (select r.label_scope from public.releases r where r.id = p_release_id),
    'done', coalesce((select sum(mr.quantity) from public.machine_records mr
                       where coalesce(mr.release_id, mr.part_master_id) = p_release_id
                         and mr.release_id = p_release_id
                         and (p_operation_id is null or mr.operation_id = p_operation_id)), 0),
    'unit_op_count', case when p_part_unit_id is null or p_operation_id is null then 0 else
                       (select count(*) from public.machine_records mr
                         where mr.part_unit_id = p_part_unit_id and mr.operation_id = p_operation_id) end,
    'finished_exists', case when p_machine_id is null or p_operation_id is null then false else
                       exists (select 1 from public.machine_records mr
                                where coalesce(mr.release_id, mr.part_master_id) = p_release_id
                                  and mr.release_id = p_release_id and mr.operation_id = p_operation_id
                                  and mr.machine_id = p_machine_id and mr.status = 'finished'
                                  and (p_since is null or mr.recorded_at >= p_since)) end,
    'inprocess_exists', case when p_machine_id is null or p_operation_id is null then false else
                       exists (select 1 from public.machine_records mr
                                where coalesce(mr.release_id, mr.part_master_id) = p_release_id
                                  and mr.release_id = p_release_id and mr.operation_id = p_operation_id
                                  and mr.machine_id = p_machine_id and mr.status = 'inprocess') end);
$function$;

drop function if exists public.list_pack_conflicts(uuid);
create or replace function public.list_pack_conflicts(p_token uuid, p_type text default 'pack_conflict')
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(to_jsonb(t) order by t.reported_at desc)
      from (select id, reported_at, client_ts, machine_code, actor_code, qr, reason, detail
              from public.sync_dead_letter
             where resolved_at is null and detail->>'type' = coalesce(p_type, 'pack_conflict')
             order by reported_at desc limit 200) t), '[]'::jsonb);
end $function$;

revoke all on function public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid, boolean) from public;
grant execute on function public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid, boolean) to anon, authenticated, service_role;
revoke all on function public.list_pack_conflicts(uuid, text) from public;
grant execute on function public.list_pack_conflicts(uuid, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

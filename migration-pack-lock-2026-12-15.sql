-- ════════════════════════════════════════════════════════════════════════════
-- 2026-12-15  แพ็กรอออฟฟิศปิดโปรเจกต์ / ยกเลิกรีลีส (open-questions #12 · ชุด go-live-3 · ไฟล์ที่ 41)
--   เดิม: record_assembly_batch ตรวจ "โปรเจกต์ปิด" / "รีลีสถูกยกเลิกใน Modify" ของบั้งแม่ก่อนได้ล็อก และไม่ล็อกแถว
--         → ออฟฟิศปิดโปรเจกต์ / ยกเลิกค้างใน transaction ขณะแพ็ก = แพ็กผ่าน (ช่องเดียวกับ #10 ของ record_machine_work)
--   แก้: หลังล็อกบั้ง + ลูก (_asm_lock_units) และตรวจ client_id ซ้ำ → ล็อกแถว projects → releases ของบั้งแม่ด้วย FOR SHARE
--        แล้วตรวจปิด / ยกเลิกซ้ำ · แถวหายระหว่างรอ (ลบโปรเจกต์ / รีลีส) = parent_not_found (แทน error FK)
--        ตรวจก่อนล็อกเดิมเก็บไว้ (ตอบเร็วกรณีปกติ) · ชิ้นลูกไม่ตรวจโปรเจกต์ / รีลีส เหมือนเดิม (open-questions #13)
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ 8 ตัว / สิทธิ์ / เหตุผลที่คืน → เว็บทุกรุ่นเรียกได้เหมือนเดิม (go-live-sec-1 เรียก 7 ค่า)
--   ลำดับล็อก: ล็อกบั้ง (เรียงคีย์) → projects FOR SHARE → releases FOR SHARE → เขียน
--     ไม่มีฟังก์ชันไหนถือแถวโปรเจกต์ / รีลีสแล้วมาขอล็อกบั้ง (ล็อกบั้งมีแค่ record_assembly / record_assembly_batch / remove_assembly_child)
--     → ไม่วนกับ ลบโปรเจกต์ / ลบรีลีส / ปิดโปรเจกต์ / Modify รายการเดียว / แพ็กด้วยกัน
--     ยกเว้นที่มีอยู่เดิม (ฐานจริง + ไฟล์ 37 ก็เป็น · ไฟล์นี้ไม่ได้ทำให้เพิ่ม): Modify หลายรายการที่ลบป้ายยังไม่ใช้ของรีลีสลูกก่อนถึงรีลีสบั้ง (open-questions #14)
--   ถอยเฉพาะงานนี้: rollback-pack-lock.sql (คืนตัวของไฟล์ 37) · ถอย #4 ทั้งก้อน: rollback-packing-qty.sql
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.record_assembly_batch(p_token text, p_parent_qr text, p_parent_qty integer, p_children jsonb,
  p_operation_id uuid default null::uuid, p_client_id uuid default null::uuid,
  p_recorded_at timestamp with time zone default null::timestamp with time zone, p_partial boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_emp     public.employees;
  v_u       public.part_units;
  v_pm      public.part_master;
  v_rel     jsonb;
  v_cu      public.part_units;
  v_ckind   text;
  v_cpno    text;
  v_op      uuid;
  v_op_type text;
  v_op_name text;
  v_has_caps boolean;
  v_when    timestamptz := coalesce(p_recorded_at, now());
  v_pq      integer;
  v_e       jsonb;
  v_qr      text;
  v_q       integer;
  v_ids     uuid[] := '{}';
  v_qtys    integer[] := '{}';
  v_pnos    text[] := '{}';
  v_qrs     text[] := '{}';
  v_ok      boolean[] := '{}';
  v_i       integer;
  v_j       integer;
  v_allowed text[];
  v_batch   uuid;
  v_mc      text; v_mn text;
  v_st      jsonb;
  v_done    boolean := false;
  v_pack    boolean;
  -- โควตา (บั้ง)
  v_crel    uuid;
  v_scope   text;
  v_lotq    integer;
  v_used    integer;
  v_rels    uuid[] := '{}';
  v_relpk   integer[] := '{}';
  v_relcap  integer[] := '{}';
  v_conf    jsonb := '[]'::jsonb;
  v_c       jsonb;
  v_n       integer := 0;
  v_pst     text;          -- #12 สถานะโปรเจกต์ (อ่านตอนล็อกแถว)
  v_mca     timestamptz;   -- #12 เวลายกเลิกใน Modify ของรีลีสบั้งแม่ (อ่านตอนล็อกแถว)
begin
  if v_when > now() + interval '5 minutes' or v_when < now() - interval '30 days' then v_when := now(); end if;
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  -- กันซ้ำ (ส่งซ้ำจากคิว / กดซ้ำ)
  if p_client_id is not null then
    select id into v_batch from public.assembly_batches where client_id = p_client_id;
    if v_batch is not null then return jsonb_build_object('ok', true, 'deduped', true, 'batch_id', v_batch, 'complete', true); end if;
  end if;

  v_pq := greatest(0, least(coalesce(p_parent_qty, 0), 100000));

  select * into v_u from public.part_units where qr_code = btrim(coalesce(p_parent_qr, '')) limit 1;
  if v_u.id is null then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;
  select * into v_pm from public.part_master where id = v_u.part_master_id;
  if coalesce(v_pm.kind, 'part') not in ('subassembly', 'panel', 'package') then
    return jsonb_build_object('ok', false, 'reason', 'bad_parent_kind', 'kind', coalesce(v_pm.kind, 'part'));
  end if;
  if exists (select 1 from public.projects pj where pj.id = v_pm.project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;
  select to_jsonb(r) into v_rel from public.releases r where r.id = v_u.release_id;
  if v_rel is not null and nullif(v_rel->>'mod_cancelled_at', '') is not null then
    return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'part_no', v_pm.part_no);
  end if;

  -- ขั้นตอน: ต้องเป็นขั้นตอนที่สถานีนี้ทำได้ (เหมือน record_machine_work) · ไม่ส่งมา = ขั้นตอนของบัญชี / ขั้นตอนประกอบตัวแรกของสถานี
  select exists (select 1 from public.machine_operations where machine_id = v_emp.machine_id) into v_has_caps;
  if p_operation_id is not null then
    if v_has_caps and not exists (select 1 from public.machine_operations
                                   where machine_id = v_emp.machine_id and operation_id = p_operation_id) then
      return jsonb_build_object('ok', false, 'reason', 'machine_cannot');
    end if;
    v_op := p_operation_id;
  else
    v_op := v_emp.operation_id;
    if v_op is null and v_has_caps then
      select o.id into v_op
        from public.machine_operations mo join public.operations o on o.id = mo.operation_id
       where mo.machine_id = v_emp.machine_id and o.op_type in ('assembly', 'panel', 'glazing')
       order by o.seq nulls last limit 1;
    end if;
  end if;
  select o.op_type, o.name into v_op_type, v_op_name from public.operations o where o.id = v_op;

  -- ★ รอบ 25: บั้ง (package) — ไม่มี "จำนวนที่ทำ" · นับบั้ง 1 ครั้งเมื่อของครบตามใบบั้ง (คิดฝั่ง server · หน้างานไม่เห็น)
  v_pack := (v_pm.kind = 'package');
  if v_pack then v_pq := 0; end if;

  -- ลูก: ตรวจทั้งชุดก่อนเขียน (พลาดตัวเดียว = ไม่บันทึกทั้งรอบ) · QR เดียวกันหลายแถว = รวมจำนวน
  v_allowed := case v_pm.kind when 'subassembly' then array['part', 'subassembly']
                               when 'package' then array['part', 'subassembly', 'panel', 'package']   -- บั้ง: ของทุกชนิด + บั้งซ้อน (รอบ 26)
                               else array['subassembly', 'part'] end;
  for v_e in select value from jsonb_array_elements(case when jsonb_typeof(p_children) = 'array' then p_children else '[]'::jsonb end) loop
    v_qr := btrim(coalesce(case when jsonb_typeof(v_e) = 'string' then v_e #>> '{}' else v_e->>'qr' end, ''));
    if v_qr = '' then continue; end if;
    v_q := 1;
    if jsonb_typeof(v_e) = 'object' then
      begin v_q := floor((v_e->>'qty')::numeric)::integer; exception when others then v_q := 1; end;
    end if;
    v_q := greatest(1, least(coalesce(v_q, 1), 100000));
    select * into v_cu from public.part_units where qr_code = v_qr limit 1;
    if v_cu.id is null then return jsonb_build_object('ok', false, 'reason', 'child_not_found', 'qr', v_qr); end if;
    if v_cu.id = v_u.id then return jsonb_build_object('ok', false, 'reason', 'child_is_parent', 'qr', v_qr); end if;
    select coalesce(kind, 'part'), part_no into v_ckind, v_cpno from public.part_master where id = v_cu.part_master_id;
    if not (coalesce(v_ckind, 'part') = any (v_allowed)) then
      return jsonb_build_object('ok', false, 'reason', 'bad_child_kind', 'qr', v_qr, 'kind', v_ckind);
    end if;
    v_i := array_position(v_ids, v_cu.id);
    if v_i is null then
      v_ids := v_ids || v_cu.id; v_qtys := v_qtys || v_q; v_pnos := v_pnos || v_cpno; v_qrs := v_qrs || v_qr; v_ok := v_ok || true;
    else
      v_qtys[v_i] := least(v_qtys[v_i] + v_q, 1000000);
    end if;
    if coalesce(array_length(v_ids, 1), 0) > 500 then return jsonb_build_object('ok', false, 'reason', 'too_many'); end if;
  end loop;
  if coalesce(array_length(v_ids, 1), 0) = 0 and v_pq = 0 then
    return jsonb_build_object('ok', false, 'reason', 'nothing');
  end if;

  -- ★ 2026-12-14 ล็อกบั้งแม่ + ลูกทุกตัว ตามลำดับคีย์ (เดิมล็อกแค่แม่ หลังตรวจเสร็จ) · ตรวจที่เหลือหลังได้ล็อก
  perform public._asm_lock_units(v_ids || v_u.id);
  if p_client_id is not null then   -- อีกคำขอ client_id เดียวกันเสร็จไปตอนเรารอล็อก
    select id into v_batch from public.assembly_batches where client_id = p_client_id;
    if v_batch is not null then return jsonb_build_object('ok', true, 'deduped', true, 'batch_id', v_batch, 'complete', true); end if;
  end if;

  -- ★ 2026-12-15 #12 ล็อกแถวโปรเจกต์ → รีลีสของบั้งแม่ (FOR SHARE) แล้วตรวจปิด / ยกเลิกซ้ำ
  --   ล็อกบั้งข้างบนออฟฟิศไม่ได้ถือ → ปิดโปรเจกต์ / ยกเลิกใน Modify ค้างใน transaction = อ่านซ้ำเฉยๆ ยังเห็นค่าเดิม
  --   FOR SHARE = รอให้ออฟฟิศ commit ก่อนแล้วเห็นค่าใหม่ · แพ็กหลายเครื่องถือพร้อมกันได้ (ไม่รอกันเอง)
  --   ลำดับ: ล็อกบั้ง → projects → releases (ก่อนเขียนอะไร) · ไม่พบแถว = ถูกลบระหว่างรอ (ลบโปรเจกต์ / รีลีส commit แล้ว)
  if v_pm.project_id is not null then
    select pj.status into v_pst from public.projects pj where pj.id = v_pm.project_id for share;
    if not found then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;
    if v_pst = 'closed' then return jsonb_build_object('ok', false, 'reason', 'project_closed'); end if;
  end if;
  if v_u.release_id is not null then
    select r.mod_cancelled_at into v_mca from public.releases r where r.id = v_u.release_id for share;
    if not found then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;
    if v_mca is not null then return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'part_no', v_pm.part_no); end if;
  end if;
  perform 1 from public.part_units where id = v_u.id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;

  for v_i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    -- ★ รอบ 26: บั้งซ้อน — บั้งลูกต้องไม่มีบั้งแม่อยู่ข้างใน (ทุกชั้น · กันวน A ⊂ B ⊂ A) · ตรวจหลังล็อก
    if exists (select 1 from public.part_units pu join public.part_master pm on pm.id = pu.part_master_id
                where pu.id = v_ids[v_i] and pm.kind = 'package')
       and exists (
         with recursive d(id, depth) as (
           select v_ids[v_i], 0
           union
           select l.child_unit_id, d.depth + 1 from public.assembly_links l join d on l.parent_unit_id = d.id where d.depth < 30)
         select 1 from d where d.id = v_u.id) then
      return jsonb_build_object('ok', false, 'reason', 'cycle', 'qr', v_qrs[v_i]);
    end if;

    -- ★ 2026-12-14 โควตาบั้ง (#4)
    if v_pack then
      select pu.release_id, r.label_scope, r.qty into v_crel, v_scope, v_lotq
        from public.part_units pu left join public.releases r on r.id = pu.release_id where pu.id = v_ids[v_i];
      v_c := null;
      -- ป้ายใบละชิ้น: อยู่ได้บั้งเดียว 1 ชิ้น
      if v_scope = 'unit' then
        select coalesce(sum(greatest(l.qty, 1)), 0)::int into v_used
          from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
          join public.part_master pm on pm.id = p.part_master_id
         where l.child_unit_id = v_ids[v_i] and pm.kind = 'package';
        if v_used + v_qtys[v_i] > 1 then
          v_c := jsonb_build_object('reason', case when v_used > 0 and exists (
                   select 1 from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
                     join public.part_master pm on pm.id = p.part_master_id
                    where l.child_unit_id = v_ids[v_i] and l.parent_unit_id <> v_u.id and pm.kind = 'package')
                   then 'child_in_other_box' else 'child_over_qty' end,
                 'cap', 1, 'remain', greatest(0, 1 - v_used));
        end if;
      end if;
      -- ทั้งล็อต: ทุกป้ายรวมกันทุกบั้ง ≤ จำนวนของล็อต (รวมของที่ใส่ไปแล้วในรอบนี้)
      if v_c is null and v_crel is not null and coalesce(v_lotq, 0) > 0 then
        v_j := array_position(v_rels, v_crel);
        if v_j is null then
          v_rels := v_rels || v_crel; v_relpk := v_relpk || public._pkg_lot_packed(v_crel); v_relcap := v_relcap || v_lotq;
          v_j := array_length(v_rels, 1);
        end if;
        if v_relpk[v_j] + v_qtys[v_i] > v_relcap[v_j] then
          v_c := jsonb_build_object('reason', case when v_relpk[v_j] >= v_relcap[v_j] and exists (
                   select 1 from public.assembly_links l join public.part_units p on p.id = l.parent_unit_id
                     join public.part_master pm on pm.id = p.part_master_id
                    where l.child_unit_id = v_ids[v_i] and l.parent_unit_id <> v_u.id and pm.kind = 'package')
                   then 'child_in_other_box' else 'child_over_qty' end,
                 'lot_qty', v_relcap[v_j], 'lot_packed', v_relpk[v_j], 'remain', greatest(0, v_relcap[v_j] - v_relpk[v_j]));
        else
          v_relpk[v_j] := v_relpk[v_j] + v_qtys[v_i];
        end if;
      end if;
      if v_c is not null then
        v_ok[v_i] := false;
        v_conf := v_conf || jsonb_build_array(v_c || jsonb_build_object(
          'qr', v_qrs[v_i], 'part_no', v_pnos[v_i], 'qty', v_qtys[v_i], 'holders', public._pkg_holders(v_ids[v_i])));
      end if;
    end if;
  end loop;

  if jsonb_array_length(v_conf) > 0 then
    if not coalesce(p_partial, false) then   -- ออนไลน์: ไม่บันทึกทั้งรอบ · หน้าเครื่องเห็นทุกตัวที่ชน
      return jsonb_build_object('ok', false, 'reason', v_conf->0->>'reason', 'qr', v_conf->0->>'qr',
                                'part_no', v_conf->0->>'part_no', 'box', v_pm.part_no, 'conflicts', v_conf);
    end if;
    -- คิวออฟไลน์: ตัวที่ชนลงรายการให้ออฟฟิศ (transaction เดียวกับที่บันทึกตัวอื่น)
    select m.code into v_mc from public.machines m where m.id = v_emp.machine_id;
    for v_c in select value from jsonb_array_elements(v_conf) loop
      insert into public.sync_dead_letter(qid, machine_id, machine_code, employee_id, actor_code, kind, qr, detail, reason, client_ts)
        values (coalesce(p_client_id::text, gen_random_uuid()::text) || ':' || (v_c->>'qr'), v_emp.machine_id, v_mc, v_emp.id, v_emp.code,
                'qr', v_c->>'qr',
                v_c || jsonb_build_object('type', 'pack_conflict', 'parent_qr', v_u.qr_code, 'box', v_pm.part_no,
                                          'client_id', p_client_id, 'recorded_at', v_when),
                v_c->>'reason', v_when)
        on conflict (qid) do nothing;
    end loop;
    select count(*) into v_n from unnest(v_ok) x where x;
    if v_n = 0 and v_pq = 0 then
      return jsonb_build_object('ok', false, 'reason', v_conf->0->>'reason', 'reported', true, 'box', v_pm.part_no, 'conflicts', v_conf);
    end if;
  end if;

  select m.code, m.name into v_mc, v_mn from public.machines m where m.id = v_emp.machine_id;
  insert into public.assembly_batches(client_id, parent_unit_id, kind, parent_qty, machine_id, machine_code, machine_name,
                                      employee_id, employee_code, employee_name, operation_id, op_name, op_type, recorded_at)
    values (p_client_id, v_u.id, 'add', v_pq, v_emp.machine_id, v_mc, v_mn,
            v_emp.id, v_emp.code, v_emp.name, v_op, v_op_name, v_op_type, v_when)
    on conflict (client_id) do nothing
    returning id into v_batch;
  if v_batch is null then   -- อีกเครื่อง/อีกคำขอบันทึก client_id นี้ไปก่อนหน้าเสี้ยววินาที
    return jsonb_build_object('ok', true, 'deduped', true, 'complete', true);
  end if;

  v_n := 0;
  for v_i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    if not v_ok[v_i] then continue; end if;
    v_n := v_n + 1;
    insert into public.assembly_batch_items(batch_id, child_unit_id, child_part_no, qty)
      values (v_batch, v_ids[v_i], v_pnos[v_i], v_qtys[v_i]);
    -- ของที่อยู่ในเบอร์แม่ (ที่รายงาน/ตรวจงานประกอบอ่าน) — มีแล้วบวกจำนวน · ยังไม่มีเพิ่มแถว
    update public.assembly_links set qty = coalesce(qty, 1) + v_qtys[v_i]
     where parent_unit_id = v_u.id and child_unit_id = v_ids[v_i];
    if not found then
      insert into public.assembly_links(parent_unit_id, child_unit_id, qty) values (v_u.id, v_ids[v_i], v_qtys[v_i]);
    end if;
  end loop;

  -- ยอดผลิตรอบนี้ (ขั้นตอนของสเตชัน: ประกอบ / แผง / ติดกระจก) → รายงาน · TV · รายงานประจำวัน
  if v_pq > 0 then
    insert into public.machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id,
                                       quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at)
      values (v_emp.machine_id, v_op, v_u.part_master_id, v_u.release_id, v_u.id,
              v_pq, null, 0, 0, 'finished', v_emp.id, v_batch, v_when);
    if coalesce(v_op_type, '') <> 'glazing' and v_u.status is distinct from 'finished' then
      update public.part_units set status = 'finished' where id = v_u.id;
    end if;
  end if;

  -- ★ รอบ 25: บั้งครบตามใบ (ทุกเบอร์ในใบ ≥ จำนวน) ครั้งแรก → นับเป็นงานแพ็กของสเตชัน 1 บั้ง + สถานะ finished
  --   ใช้ get_assembly_state ตัวจริง (ใบบั้ง + ของที่ใส่แล้ว) · ของเกิน/ไม่อยู่ในใบ ไม่ทำให้ "ไม่ครบ" (หลังบ้านตรวจเอง)
  if v_pack and not exists (select 1 from public.machine_records where part_unit_id = v_u.id and status = 'finished') then
    v_st := public.get_assembly_state(v_u.qr_code);
    if coalesce((v_st->>'ok')::boolean, false) and jsonb_array_length(coalesce(v_st->'bom', '[]'::jsonb)) > 0 then
      select coalesce(bool_and(coalesce(h.q, 0) >= greatest(1, coalesce(nullif(b->>'qty', '')::numeric, 1))), false)
        into v_done
        from jsonb_array_elements(v_st->'bom') b
        left join lateral (
          select sum(greatest(1, coalesce(nullif(i->>'qty', '')::numeric, 1))) as q
            from jsonb_array_elements(coalesce(v_st->'installed', '[]'::jsonb)) i
           where i->>'child_pm_id' = b->>'child_pm_id') h on true;
      if v_done then
        insert into public.machine_records(machine_id, operation_id, part_master_id, release_id, part_unit_id,
                                           quantity, material_length_mm, weight, process_seconds, status, employee_id, client_id, recorded_at)
          values (v_emp.machine_id, v_op, v_u.part_master_id, v_u.release_id, v_u.id,
                  1, null, 0, 0, 'finished', v_emp.id, v_batch, v_when);
        if v_u.status is distinct from 'finished' then
          update public.part_units set status = 'finished' where id = v_u.id;
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'complete', true, 'bunk_complete', v_done, 'batch_id', v_batch,
    'added', v_n, 'parent_qty', v_pq,
    'made_qty', public._asm_made_qty(v_u.id),
    'glazed_qty', (select coalesce(sum(mr.quantity), 0) from public.machine_records mr
                     join public.operations o on o.id = mr.operation_id
                    where mr.part_unit_id = v_u.id and o.op_type = 'glazing'))
    || case when jsonb_array_length(v_conf) > 0 then jsonb_build_object('conflicts', v_conf, 'reported', true) else '{}'::jsonb end;
end;
$function$;

-- สิทธิ์: create or replace คงสิทธิ์เดิมของตัวไฟล์ 37 (ไม่แตะ PUBLIC) · grant ซ้ำไว้กันฐานที่ขาด
grant execute on function public.record_assembly_batch(text, text, integer, jsonb, uuid, uuid, timestamp with time zone, boolean) to anon, authenticated, service_role;

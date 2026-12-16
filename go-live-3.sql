-- go-live-3.sql — ขึ้นจริงชุดที่ 3 · สร้างอัตโนมัติจาก scripts/go-live-bundle.mjs (ห้ามแก้ไฟล์นี้ตรงๆ) · ยังไม่ได้ซ้อม จนกว่าจะรัน npm run rehearse
-- migration 11 ไฟล์ (ที่ 37–47) · รันหลัง go-live-2.sql เท่านั้น (go-live-2-check.sql ต้องได้ ✓ ครบก่อน)
-- รันเสร็จแล้ว → รัน go-live-3-check.sql ต้องได้ ✓ ครบ · go-live-2-check.sql จะได้ ✗ 173/176 โดยแถว ✗ มีแค่ record_machine_work ตัวเดิม + backup_extra_import + session_takeover (ชุด 3 แทนแล้ว — ปกติ · แถวอื่น ✗ = หยุด)
begin;

-- ═══ 37/47  migration-packing-qty-2026-12-14.sql  (md5 5d60264a) ═══
-- ════════════════════════════════════════════════════════════════════════════
-- 2026-12-14  แพ็กตามจำนวนบนป้าย (open-questions #4 · ชุด go-live-3 · ไฟล์ที่ 37)
--   เดิม: record_assembly_batch ไม่กันชิ้นที่อยู่ในบั้งหนึ่งแล้ว ไม่ให้ใส่บั้งอื่นอีก
--         (ป้ายเดียวกันใส่บั้ง 1 ผ่าน ใส่บั้ง 2 ก็ผ่าน · ทั้งเครื่องเดียวและ 2 เครื่องพร้อมกัน)
--         และล็อกแค่บั้งแม่ หลังตรวจลูกไปแล้ว (2 เครื่องคนละบั้งพร้อมกันไม่รอกัน)
--   แก้ (ผู้ใช้อนุมัติ 2026-12-14 ข้อ 1–4):
--     1) คุมเฉพาะ "บั้ง" (part_master.kind = 'package') · ประกอบ / แผง / ซับ ใช้ลูกซ้ำข้ามเบอร์ได้เหมือนเดิม
--     2) โควตา คิดสดจาก assembly_links (ไม่มีตัวนับเก็บไว้ = ไม่มีวันเพี้ยน)
--          ป้ายพิมพ์แบบใบละชิ้น (releases.label_scope = 'unit') → ป้ายละ 1 ชิ้น อยู่ได้บั้งเดียว
--          ทุกล็อต → ทุกป้ายของล็อตรวมกันทุกบั้ง ห้ามเกินจำนวนของล็อต (releases.qty)
--          ป้ายเก่าที่ไม่รู้ชนิด (label_scope ว่าง · ข้อมูลจริงทั้งหมดตอนนี้) = คุมระดับล็อตอย่างเดียว
--            เพราะหน้างานสแกนป้ายเดียวแล้วใส่จำนวนหลายชิ้น (ข้อมูลจริง: 135 ครั้งสแกนเดียวเกิน 1 ชิ้น)
--          เอาชิ้นออกจากบั้ง (✕) / ลบบั้ง = แถว assembly_links หาย = โควตาคืนทันที
--     3) ล็อก: บั้งแม่ + ลูกทุกตัว ด้วย advisory lock คีย์เดียวกับเดิม ('mls_assembly:' || id)
--          เรียงตามค่าคีย์ ทีละตัว (ทุกฟังก์ชันเรียงแบบเดียวกัน = ไม่มีวนรอ = ไม่มี deadlock)
--          ตรวจบั้งซ้อนวน / โควตา หลังได้ล็อกแล้วเท่านั้น
--     4) ออนไลน์ (p_partial = false): ชนตัวเดียว = ไม่บันทึกทั้งรอบ · คืน ok:false + conflicts ทุกตัว
--        ซิงค์จากคิวออฟไลน์ (p_partial = true): บันทึกตัวที่ไม่ชน · ตัวที่ชนลง sync_dead_letter
--          ใน transaction เดียวกัน (ไม่หายแม้คำตอบหายระหว่างทาง) · คืน reported: true
--          ทุกตัวชน = ok:false + reported: true → เครื่องเอาออกจากคิวได้เลย (ไม่ค้าง ไม่วนส่งซ้ำ)
--   ข้อมูลเก่า: ไม่แก้แถวเดิม · กฎตรวจเฉพาะของที่ใส่เพิ่ม (สำเนาข้อมูลจริง 14 ธ.ค.: assembly_links 0 แถว)
--   record_assembly (ตัวเก่า · ใช้เมื่อเซิร์ฟเวอร์ไม่มี record_assembly_batch) ไม่แตะ — บั้งกันลูกซ้ำทุกกรณีอยู่แล้ว
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ════════════════════════════════════════════════════════════════════════════

-- ยอดที่แพ็กแล้วของทั้งล็อต (ทุกป้าย ทุกบั้ง)
create or replace function public._pkg_lot_packed(p_release uuid)
 returns integer
 language sql stable
 set search_path to 'public'
as $$
  select coalesce(sum(greatest(l.qty, 1)), 0)::int
    from public.part_units c
    join public.assembly_links l on l.child_unit_id = c.id
    join public.part_units p on p.id = l.parent_unit_id
    join public.part_master pm on pm.id = p.part_master_id
   where c.release_id = p_release and pm.kind = 'package'
$$;

-- ป้ายนี้อยู่บั้งไหนบ้าง (ไว้บอกหน้าเครื่อง / ออฟฟิศ) · เครื่อง + เวลา = รอบล่าสุดที่ใส่
create or replace function public._pkg_holders(p_child uuid)
 returns jsonb
 language sql stable
 set search_path to 'public'
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'box', pm.part_no, 'box_qr', p.qr_code, 'qty', greatest(l.qty, 1),
           'machine', coalesce(b.machine_code, m.code), 'at', coalesce(b.recorded_at, l.recorded_at))
         order by l.recorded_at), '[]'::jsonb)
    from public.assembly_links l
    join public.part_units p on p.id = l.parent_unit_id
    join public.part_master pm on pm.id = p.part_master_id
    left join public.machines m on m.id = l.machine_id
    left join lateral (
      select ab.machine_code, ab.recorded_at
        from public.assembly_batches ab join public.assembly_batch_items i on i.batch_id = ab.id
       where ab.parent_unit_id = l.parent_unit_id and i.child_unit_id = l.child_unit_id and ab.kind = 'add'
       order by ab.recorded_at desc limit 1) b on true
   where l.child_unit_id = p_child and pm.kind = 'package'
$$;

-- ล็อกเบอร์ (แม่ / ลูก) ตามลำดับคีย์ — ใช้ร่วมกันทุกฟังก์ชันที่เขียน assembly_links
create or replace function public._asm_lock_units(p_ids uuid[])
 returns void
 language plpgsql
 set search_path to 'public'
as $$
declare k integer;
begin
  for k in select distinct hashtext('mls_assembly:' || x::text) from unnest(p_ids) x where x is not null order by 1 loop
    perform pg_advisory_xact_lock(k);
  end loop;
end $$;

-- ตัวเก่า (7 พารามิเตอร์) → ตัวใหม่เพิ่ม p_partial (ค่าเริ่ม false = ทำแบบเดิม · เว็บรุ่นก่อนเรียกได้เหมือนเดิม)
drop function if exists public.record_assembly_batch(text, text, integer, jsonb, uuid, uuid, timestamp with time zone);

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

-- เอาลูกออกจากเบอร์แม่ (✕ หน้าเครื่อง) — ล็อกแม่ + ลูก ลำดับเดียวกับตอนใส่ (โควตาคืนพร้อมกันกับคนที่รอใส่)
create or replace function public.remove_assembly_child(p_token text, p_parent_unit_id uuid, p_child_unit_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_emp public.employees; v_del int;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  perform public._asm_lock_units(array[p_parent_unit_id, p_child_unit_id]);
  delete from public.assembly_links
    where parent_unit_id = p_parent_unit_id and child_unit_id = p_child_unit_id;
  get diagnostics v_del = row_count;
  return jsonb_build_object('ok', true, 'removed', v_del);
end $function$;

-- ชิ้นที่ชนตอนซิงค์ (ยังไม่จัดการ) — ให้หน้า Packing ของออฟฟิศเห็น (การ์ด "งานค้างซิงค์" เดิมเห็นเฉพาะ Admin)
create or replace function public.list_pack_conflicts(p_token uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $$
begin
  perform public._require(p_token, 'office');
  return coalesce((
    select jsonb_agg(to_jsonb(t) order by t.reported_at desc)
      from (select id, reported_at, client_ts, machine_code, actor_code, qr, reason, detail
              from public.sync_dead_letter
             where resolved_at is null and detail->>'type' = 'pack_conflict'
             order by reported_at desc limit 200) t), '[]'::jsonb);
end $$;
revoke all on function public.list_pack_conflicts(uuid) from public;
grant execute on function public.list_pack_conflicts(uuid) to anon, authenticated, service_role;

revoke all on function public._pkg_lot_packed(uuid) from public, anon, authenticated;
revoke all on function public._pkg_holders(uuid) from public, anon, authenticated;
revoke all on function public._asm_lock_units(uuid[]) from public, anon, authenticated;
grant execute on function public.record_assembly_batch(text, text, integer, jsonb, uuid, uuid, timestamp with time zone, boolean) to anon, authenticated, service_role;
grant execute on function public.remove_assembly_child(text, uuid, uuid) to anon, authenticated, service_role;
;

-- ═══ 38/47  migration-scan-dup-2026-12-15.sql  (md5 0d169353) ═══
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
;

-- ═══ 39/47  migration-bom-history-2026-12-15.sql  (md5 afe64eb3) ═══
-- ═══════════════════════════════════════════════════════════
-- 2026-12-15  ประวัติแก้ BOM แบบ "ก่อน → หลัง" (open-questions #2 · ชุด go-live-3 · ไฟล์ที่ 39)
--   เดิม: กด "บันทึก BOM" มีแค่ audit ฝั่งเว็บ (set_bom: เหลือลูกกี่ตัว รวมกี่ชิ้น) — ไม่รู้ว่าลูกตัวไหนเพิ่ม / เอาออก / แก้จำนวนจากเท่าไร
--   แก้ (ผู้ใช้อนุมัติแผน 2026-12-15 · D1–D5 = ก.):
--     1) ตาราง bom_history — 1 แถว = ลูก 1 ตัวที่เปลี่ยนจริง (add / remove / qty · ก่อน → หลัง) · การบันทึก 1 ครั้ง = save_id เดียวกัน
--        เลข Part แม่ / ลูก เก็บค่า ณ ตอนบันทึก (แก้เลข Part ทีหลัง ประวัติเดิมไม่เปลี่ยน) · ผู้แก้จากตั๋ว (เว็บปลอมไม่ได้)
--     2) authz_set_bom + p_source (ค่าเริ่ม null = 'unknown' · เว็บ go-live-sec-1 ที่ไม่ส่งยังเรียกได้) → ลบตัวเดิม 3 พารามิเตอร์ (ไม่เหลือ overload)
--        ล็อกต่อ Part แม่ → อ่าน "ก่อน" → ลบ + ใส่ใหม่ (เหมือนเดิม) → อ่าน "หลัง" จากตาราง → เขียนเฉพาะลูกที่ค่าเปลี่ยน
--        กดบันทึกโดยไม่เปลี่ยนค่า = 0 แถว · เปลี่ยนแค่ลำดับ = 0 แถว (D3) · เทียบค่าที่เก็บจริง (จำนวน 0 / ว่าง ปัดเป็น 1 · ลูกซ้ำใช้ค่าสุดท้าย)
--     3) authz_bom_history — อ่านประวัติของ Part แม่ (admin / office / supervisor = คนที่แก้ BOM ได้) · ทีละ N ครั้งที่บันทึก (ไม่ตัดกลางครั้ง)
--   ขอบเขต: เฉพาะ bom_components ที่เขียนผ่าน authz_set_bom (D1) · การย้ายชิ้นในบั้งตอนแพ็ก (bunk_move_units / _pk_apply_to_bunk) ไม่บันทึก (D2)
--   ลบ Part / โปรเจกต์ = ประวัติลบตาม (FK cascade · D4) · ดูในหน้าต่าง "กำหนด BOM" (D5)
--   สิทธิ์: bom_history เปิด RLS ไม่มี policy · ไม่ให้ anon / authenticated แตะตรง — เขียนได้ทาง authz_set_bom เท่านั้น อ่านทาง authz_bom_history
--   ข้อมูลเก่า: ไม่ย้อนสร้างประวัติ ไม่แตะ BOM เดิม (ตารางเริ่มว่าง · บันทึกครั้งแรกเทียบกับ BOM ที่มีอยู่ตอนนั้น)
--   ถอยฐาน: rollback-bom-history.sql (ดู GO-LIVE-LOCAL.md) · หลังชุด 3 ไม่มี authz_set_bom ตัวเดิม = ชุด 3 แทนแล้ว (go-live-3-check: gone_fn)
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ═══════════════════════════════════════════════════════════

create table if not exists public.bom_history (
  id             bigint generated always as identity primary key,
  save_id        uuid not null,
  project_id     uuid references public.projects(id) on delete cascade,
  parent_pm_id   uuid not null references public.part_master(id) on delete cascade,
  parent_part_no text not null,
  child_pm_id    uuid,                 -- ไม่ผูก FK: ลบลูกทีหลัง ประวัติยังอยู่ (เลขลูกเก็บไว้ใน child_part_no)
  child_part_no  text,
  change         text not null check (change in ('add', 'remove', 'qty')),
  qty_before     integer,
  qty_after      integer,
  source         text not null default 'unknown'
                 check (source in ('part_master', 'bunk_import', 'release', 'plan', 'library', 'unknown')),
  actor_id       uuid,
  actor_code     text,
  actor_name     text,
  created_at     timestamptz not null default now()
);
create index if not exists bom_history_parent_id on public.bom_history (parent_pm_id, id desc);
create index if not exists bom_history_project_at on public.bom_history (project_id, created_at desc);
alter table public.bom_history enable row level security;
revoke all on table public.bom_history from anon, authenticated;

drop function if exists public.authz_set_bom(text, uuid, jsonb);

create or replace function public.authz_set_bom(p_token text, p_parent_pm_id uuid, p_components jsonb, p_source text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_emp public.employees; v_proj uuid; v_pno text; v_comp jsonb; v_child uuid; v_cproj uuid; v_seq int := 0;
        v_before jsonb; v_src text; v_save uuid := gen_random_uuid(); v_n int := 0; v_at timestamptz;
begin
  select e.* into v_emp
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.superseded_at is null
     and coalesce(s.expires_at, now() + interval '1 hour') > now() and e.active
   limit 1;
  if v_emp.id is null then raise exception 'unauthorized: invalid session'; end if;
  if v_emp.role not in ('admin','office','supervisor') then raise exception 'forbidden: office only'; end if;

  select project_id, part_no into v_proj, v_pno from public.part_master where id = p_parent_pm_id;
  if v_proj is null then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;

  -- ตรวจลูกทุกตัว: มีจริง + อยู่โปรเจกต์เดียวกัน + ไม่ใช่ตัวเอง
  for v_comp in select * from jsonb_array_elements(coalesce(p_components, '[]'::jsonb)) loop
    v_child := (v_comp->>'child_pm_id')::uuid;
    if v_child = p_parent_pm_id then return jsonb_build_object('ok', false, 'reason', 'self_component'); end if;
    select project_id into v_cproj from public.part_master where id = v_child;
    if v_cproj is null then return jsonb_build_object('ok', false, 'reason', 'child_not_found', 'child', v_child); end if;
    if v_cproj <> v_proj then return jsonb_build_object('ok', false, 'reason', 'cross_project', 'child', v_child); end if;
  end loop;

  -- ★ 2026-12-15 #2: ล็อกต่อ Part แม่ — 2 คนบันทึก BOM ตัวเดียวกันพร้อมกัน → "ก่อน" ของคนที่ 2 = "หลัง" ของคนแรกเสมอ
  perform pg_advisory_xact_lock(hashtextextended('bom:' || p_parent_pm_id::text, 0));
  v_at := clock_timestamp();   -- เวลาที่ได้ล็อกจริง (now() = เวลาเริ่ม transaction อาจก่อนคนที่บันทึกไปก่อน) · ลำดับจริง = id
  select coalesce(jsonb_agg(jsonb_build_object('c', child_pm_id, 'q', qty)), '[]'::jsonb) into v_before
    from public.bom_components where parent_pm_id = p_parent_pm_id;

  -- แทนที่ BOM ทั้งชุด (เหมือนเดิม)
  delete from public.bom_components where parent_pm_id = p_parent_pm_id;
  for v_comp in select * from jsonb_array_elements(coalesce(p_components, '[]'::jsonb)) loop
    v_seq := v_seq + 1;
    insert into public.bom_components (parent_pm_id, child_pm_id, qty, seq)
    values (p_parent_pm_id, (v_comp->>'child_pm_id')::uuid, greatest(1, coalesce((v_comp->>'qty')::int, 1)), v_seq)
    on conflict (parent_pm_id, child_pm_id) do update set qty = excluded.qty, seq = excluded.seq;
  end loop;

  -- ★ 2026-12-15 #2: ประวัติ "ก่อน → หลัง" เฉพาะลูกที่จำนวนเปลี่ยน (เทียบค่าที่เก็บจริงในตาราง · ลำดับไม่นับ)
  v_src := case when p_source in ('part_master', 'bunk_import', 'release', 'plan', 'library') then p_source else 'unknown' end;
  insert into public.bom_history (save_id, project_id, parent_pm_id, parent_part_no, child_pm_id, child_part_no,
                                  change, qty_before, qty_after, source, actor_id, actor_code, actor_name, created_at)
  select v_save, v_proj, p_parent_pm_id, v_pno, d.c, pm.part_no,
         case when d.qb is null then 'add' when d.qa is null then 'remove' else 'qty' end,
         d.qb, d.qa, v_src, v_emp.id, v_emp.code, v_emp.name, v_at
    from (select coalesce(a.c, b.c) as c, b.q as qb, a.q as qa
            from (select child_pm_id as c, qty as q from public.bom_components where parent_pm_id = p_parent_pm_id) a
            full join (select (e->>'c')::uuid as c, (e->>'q')::int as q from jsonb_array_elements(v_before) e) b on b.c = a.c
           where a.q is distinct from b.q) d
    left join public.part_master pm on pm.id = d.c
   order by pm.part_no nulls last;
  get diagnostics v_n = row_count;

  return jsonb_build_object('ok', true, 'count', jsonb_array_length(coalesce(p_components, '[]'::jsonb)), 'changes', v_n);
end
$$;

-- ประวัติของ Part แม่ 1 ตัว — ใหม่ก่อน ทีละ p_limit ครั้งที่บันทึก (แถวของครั้งเดียวกันมาครบเสมอ)
--   ลำดับ = id (ได้เลขตอนถือล็อก = ลำดับบันทึกจริง) · p_before = id น้อยสุดที่ได้ไปแล้ว (หน้าถัดไป) · more = ยังมีเก่ากว่านี้
create or replace function public.authz_bom_history(p_token text, p_parent_pm_id uuid, p_limit integer default 30, p_before bigint default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare v_emp public.employees; v_lim int := least(greatest(coalesce(p_limit, 30), 1), 200); v_saves uuid[]; v_more boolean;
begin
  select e.* into v_emp
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.superseded_at is null
     and coalesce(s.expires_at, now() + interval '1 hour') > now() and e.active
   limit 1;
  if v_emp.id is null then raise exception 'unauthorized: invalid session'; end if;
  if v_emp.role not in ('admin','office','supervisor') then raise exception 'forbidden: office only'; end if;

  select array_agg(s.save_id order by s.top desc) into v_saves
    from (select h.save_id, max(h.id) as top from public.bom_history h
           where h.parent_pm_id = p_parent_pm_id and (p_before is null or h.id < p_before)
           group by h.save_id order by max(h.id) desc limit v_lim + 1) s;
  v_more := coalesce(array_length(v_saves, 1), 0) > v_lim;
  if v_more then v_saves := v_saves[1:v_lim]; end if;

  return jsonb_build_object('ok', true, 'more', v_more, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', h.id, 'save_id', h.save_id, 'at', h.created_at, 'change', h.change,
                                        'child_pm_id', h.child_pm_id, 'child_part_no', h.child_part_no,
                                        'qty_before', h.qty_before, 'qty_after', h.qty_after, 'source', h.source,
                                        'actor_code', h.actor_code, 'actor_name', h.actor_name)
                     order by h.id desc)
      from public.bom_history h where h.save_id = any(v_saves)), '[]'::jsonb));
end
$$;

revoke all on function public.authz_set_bom(text, uuid, jsonb, text) from public;
grant execute on function public.authz_set_bom(text, uuid, jsonb, text) to anon, authenticated, service_role;
revoke all on function public.authz_bom_history(text, uuid, integer, bigint) from public;
grant execute on function public.authz_bom_history(text, uuid, integer, bigint) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
;

-- ═══ 40/47  migration-scan-lock-2026-12-15.sql  (md5 bc9edeec) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  สแกนผ่านในเสี้ยววินาทีที่ออฟฟิศยกเลิกรีลีส / ปิดโปรเจกต์ (open-questions #10 · ชุด go-live-3 · ไฟล์ที่ 40)
--   เดิม (ไฟล์ 38): record_machine_work ตรวจ "ปิดโปรเจกต์" / "ยกเลิกรีลีสใน Modify" ก่อนได้ล็อก และ advisory lock (รีลีส + ขั้นตอน)
--         มีแต่สแกนที่ถือ → ออฟฟิศยกเลิก / ปิด ค้างใน transaction (ยังไม่ commit) ขณะสแกน = สแกนผ่าน บันทึกเข้ารีลีสที่ถูกยกเลิก
--         (อ่านซ้ำเฉยๆ หลัง advisory lock ไม่พอ: ยังเห็นค่าเดิมเพราะออฟฟิศยังไม่ commit)
--   แก้ (ผู้ใช้อนุมัติ 2026-12-15 · D1 = ก แยกไฟล์ · D2 = ข record_assembly_batch แยกเป็น #12):
--     หลัง advisory lock + ตรวจ client_id ซ้ำ → ล็อกแถว projects แล้ว releases ด้วย FOR SHARE → ตรวจปิด / ยกเลิกซ้ำจากค่าที่ล็อกได้
--   เปลี่ยนเฉพาะเนื้อฟังก์ชัน: ชื่อ / พารามิเตอร์ / ค่าเริ่มต้น / สิทธิ์ / เหตุผลที่คืน เหมือนไฟล์ 38 (เว็บ go-live-sec-1 เรียกได้เหมือนเดิม)
--   ข้อมูลเก่า: ไม่แตะ · รันซ้ำได้ · ไม่ลบข้อมูล
--   ถอยฐาน: rollback-scan-lock.sql (คืนเป็นตัวของไฟล์ 38 · ดู GO-LIVE-LOCAL.md)
-- ═══════════════════════════════════════════════════════════════════════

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
  v_pst     text;   -- ★ #10 สถานะโปรเจกต์ที่อ่านหลังล็อกแถว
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

  -- ★ 2026-12-15 #10 ตรวจ "ปิดโปรเจกต์" / "ยกเลิกรีลีส" ซ้ำ หลังล็อกแถว (FOR SHARE)
  --   ตรวจข้างบน (ก่อน advisory lock) อ่านค่าที่ commit แล้ว ณ ตอนนั้น · ออฟฟิศไม่ได้ถือ advisory lock ตัวนี้
  --   (ยกเลิกใน Modify = releases FOR UPDATE · ปิดโปรเจกต์ = UPDATE projects) → ถ้ากดพร้อมกัน สแกนยังผ่านได้
  --   FOR SHARE: ออฟฟิศยังไม่ commit = สแกนรอ แล้วได้ค่าใหม่ · สแกนถือก่อน = ออฟฟิศรอสแกน commit (Modify นับชิ้นนี้ในยอดผลิต)
  --   ลำดับ: advisory (รีลีส + ขั้นตอน) → projects → releases (ลบโปรเจกต์ล็อกโปรเจกต์ก่อนรีลีส = ไม่มีวงรอ)
  --   สแกนด้วยกัน FOR SHARE ไม่บล็อกกัน · เหตุผลที่คืน = ชุดเดิม (เว็บ go-live-sec-1 รู้จัก)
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

revoke all on function public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid, boolean) from public;
grant execute on function public.record_machine_work(text, text, integer, numeric, integer, text, uuid, timestamp with time zone, uuid, boolean) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
;

-- ═══ 41/47  migration-pack-lock-2026-12-15.sql  (md5 80fca3a5) ═══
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
;

-- ═══ 42/47  migration-backup-closed-2026-12-15.sql  (md5 70a7c9b5) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  สำรองรายวันไม่ล้มเมื่อมีโปรเจกต์ปิด + Export / นำเข้าก้อนเสริมใช้ตัวตรวจ admin ตัวเต็ม
--             (เจอจากเทส #7 ข้อ 1 · ชุด go-live-3 · ไฟล์ที่ 42 · correction-log 11)
--   A) เดิม: _mls_daily_backup_core เก็บโปรเจกต์ที่ปิดแล้วเป็นจุดกู้คืนชนิด 'closed' (เก็บครั้งเดียว ไม่สำรองซ้ำทุกคืน)
--          แต่ข้อห้าม project_backups_kind_check รับแค่ 'auto' / 'manual'
--          → มีโปรเจกต์ปิดแม้ 1 ตัว = สำรองรายวันล้มทั้งก้อน (ทุกโปรเจกต์ไม่ได้จุดกู้คืนใหม่) และล้มซ้ำทุกวัน
--             หน้าเว็บ (ensureDailyBackup) แค่เตือนใน console · ฐานจริงเป็นแบบเดียวกัน (ยังไม่โดนเพราะยังไม่มีโปรเจกต์ปิด)
--      แก้: ขยายข้อห้ามให้รับ 'closed' · ฟังก์ชันสำรอง / ตัดของเก่า / รายการ / กู้ ไม่ต้องแก้ (รองรับ 'closed' อยู่แล้ว:
--           prune_backups ไม่ลบ manual / closed · list_backups คืนทุกชนิด · restore_backup ไม่ดูชนิด ·
--           หน้าเว็บรุ่นปัจจุบันและ go-live-sec-1 แสดง "ชุดปิดโปรเจค" อยู่แล้ว)
--   B) เดิม: backup_extra_export / backup_extra_import ตรวจผู้เรียกด้วย _mls_session_employee + role = 'admin'
--          ซึ่งไม่ดู superseded_at → session ที่ถูกเครื่องอื่นแทน หรือถูก authz_force_logout แล้ว ยังดึง / นำเข้าก้อนเสริมได้
--      แก้: ใช้ _mls_require_admin (ตัวเดียวกับ restore_backup / import_backup / list_backups):
--           session ต้องยังไม่หมดอายุ · ไม่ถูกแทน · บัญชีเปิดอยู่ · เป็น admin
--      ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / ค่าที่คืน / timeout / สิทธิ์ → เว็บทุกรุ่นเรียกได้เหมือนเดิม (ข้อความ error ละเอียดขึ้น)
--      ฟังก์ชันอื่นที่ยังรับ session ที่ถูกแทน (ฝั่งออฟฟิศ / _require) → open-questions (แพตช์ความปลอดภัยแยก ไม่ปนชุด 3)
--   ถอย: rollback-backup-closed.sql (คืนเฉพาะ B · คงข้อห้ามที่กว้างขึ้นไว้)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล (ตรวจแถวเดิมตอนเพิ่มข้อห้าม: ตารางเล็ก ล็อกสั้น)
-- ═══════════════════════════════════════════════════════════════════════

-- A) ข้อห้ามชนิดจุดกู้คืน: auto / manual / closed
alter table public.project_backups drop constraint if exists project_backups_kind_check;
alter table public.project_backups add constraint project_backups_kind_check
  check (kind = any (array['auto'::text, 'manual'::text, 'closed'::text]));

-- B) Export ก้อนเสริม (ปุ่ม Export ในหน้า Set) — admin เท่านั้น ด้วยตัวตรวจตัวเต็ม
create or replace function public.backup_extra_export(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '20s'
as $$
declare v_t text; v_rows jsonb; v_out jsonb := '{}'::jsonb;
begin
  perform public._mls_require_admin(p_token);   -- หมดอายุ / ถูกแทน / ปิดบัญชี / ไม่ใช่ admin = error
  foreach v_t in array public._backup_extra_tables() loop
    if to_regclass('public.' || v_t) is null then continue; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t', v_t) into v_rows;
    v_out := v_out || jsonb_build_object(v_t, v_rows);
  end loop;
  return v_out;
end;
$$;

-- B) นำเข้าก้อนเสริม (ปุ่มนำเข้า) — admin เท่านั้น ด้วยตัวตรวจตัวเต็ม · ผลลัพธ์รูปแบบเดิม
create or replace function public.backup_extra_import(p_token text, p_data jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $$
declare v_t text; v_out jsonb := '{}'::jsonb;
begin
  perform public._mls_require_admin(p_token);   -- หมดอายุ / ถูกแทน / ปิดบัญชี / ไม่ใช่ admin = error
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return jsonb_build_object('ok', false, 'reason', 'bad_data'); end if;
  foreach v_t in array public._backup_extra_tables() loop
    if to_regclass('public.' || v_t) is null or jsonb_typeof(p_data->v_t) <> 'array' then continue; end if;
    v_out := v_out || jsonb_build_object(v_t, public._backup_insert_rows(v_t, p_data->v_t));
  end loop;
  return jsonb_build_object('ok', true, 'tables', v_out);
end;
$$;

-- สิทธิ์: create or replace คงสิทธิ์เดิม (ไม่แตะ PUBLIC) · grant ซ้ำไว้กันฐานที่ขาด (เว็บเรียกผ่าน anon key)
grant execute on function public.backup_extra_export(text) to anon, authenticated, service_role;
grant execute on function public.backup_extra_import(text, jsonb) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
;

-- ═══ 43/47  migration-session-cut-2026-12-15.sql  (md5 658206b7) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  เปลี่ยนรหัสผ่าน = ตัด session อื่นของบัญชีนี้ · token ที่ถูกตัด / ถูกแทน แล้ว เปลี่ยนรหัสหรือ takeover ไม่ได้
--             (เจอจากเทส #7 ข้อ 2 · ชุด go-live-3 · ไฟล์ที่ 43 · correction-log 12)
--   F1) เดิม: change_my_password เปลี่ยนรหัสแล้ว token บนเครื่องอื่นของบัญชีเดียวกันยังใช้ได้ต่อจนหมดอายุ (30 วัน)
--       แก้: หลังเปลี่ยนรหัส ตัด session อื่นทั้งหมดของบัญชีนี้ (ยกเว้นตัวที่กดเปลี่ยน):
--            superseded_at = now() (ถ้ายังไม่ตั้ง) + expires_at = now() (ถ้ายังไม่หมด)
--            → ตัวตรวจทุกแบบ (_mls_require_admin / _mls_session_employee / _require) ไม่รับแล้วทันที
--              ไม่ต้องรอแพตช์ #15 · session_heartbeat ของเครื่องนั้นได้ superseded + expired = หน้าเว็บดีดออก
--            หน้าเครื่อง: คิวออฟไลน์ไม่หาย (ซิงค์เจอ unauthorized = หยุด เก็บงานไว้ → ล็อกอินใหม่ด้วยรหัสใหม่แล้วส่งต่อ)
--   F2) เดิม: change_my_password ไม่ดู superseded_at → เครื่องที่ถูก authz_force_logout / ถูกแทน แล้ว ยังเปลี่ยนรหัสได้
--            (= เครื่องที่ถูกเตะออก ล็อกเจ้าของบัญชีออกได้)
--       แก้: รับเฉพาะ session ที่ยังไม่ถูกแทน (error เดิม 'unauthorized: invalid session')
--   F3) เดิม: session_takeover ไม่ดู superseded_at → token ที่ถูกเตะออกแล้ว สั่ง takeover กลับ ตัด session ตัวจริงได้
--       แก้: รับเฉพาะ session ที่ยังไม่ถูกแทน (คืน { ok:false, reason:'unauthorized' } แบบเดิม)
--            ล็อกอินใหม่ปกติ (verify_login → session_takeover ด้วย token ใหม่) ไม่กระทบ: token ใหม่ยังไม่ถูกแทน
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path · ค่าที่คืนของ change_my_password เพิ่มแค่ 'signed_out' (จำนวนที่ตัด)
--               _mls_session_employee และฟังก์ชันอื่นที่รับ session ที่ถูกแทน → ยังพักไว้ใน open-questions #15
--   ถอย: rollback-session-cut.sql (คืนตัวก่อนชุด 3: change_my_password ตัวฐานจริง · session_takeover ตัวของ go-live-1 ·
--         ไม่คืน session ที่ถูกตัดไปแล้ว — ต้องล็อกอินใหม่)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.change_my_password(p_token text, p_old text, p_new text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $$
declare v_emp uuid; v_hash text; v_ok boolean; v_out int;
begin
  -- 1) resolve บัญชีจาก token (session valid + ไม่ถูกแทน + active) — ผู้ใช้คนไหนก็เปลี่ยนของตัวเองได้
  select e.id, e.password_hash into v_emp, v_hash
    from public.sessions s
    join public.employees e on e.id = s.employee_id
   where s.token::text = p_token
     and s.superseded_at is null                                    -- ★ F2: เครื่องที่ถูกเตะออก / ถูกแทน เปลี่ยนรหัสไม่ได้
     and coalesce(s.expires_at, now() + interval '1 hour') > now()
     and e.active
   limit 1;
  if v_emp is null then raise exception 'unauthorized: invalid session'; end if;

  if length(coalesce(p_new, '')) < 4 then
    return jsonb_build_object('ok', false, 'reason', 'too_short');   -- รหัสใหม่สั้นไป
  end if;

  -- 2) ยืนยันรหัสเดิม — ตรวจตาม scheme ของ hash ที่เก็บอยู่
  if v_hash like '$2%' then
    v_ok := (v_hash = crypt(coalesce(p_old, ''), v_hash));                       -- bcrypt
  else
    v_ok := (v_hash = encode(digest(coalesce(p_old, ''), 'sha256'), 'hex'));     -- sha256 hex (เดิม)
  end if;
  if not v_ok then
    return jsonb_build_object('ok', false, 'reason', 'wrong_old');   -- รหัสเดิมไม่ถูก
  end if;

  -- 3) ตั้งรหัสใหม่ด้วย scheme "เดียวกับของเดิม" (login เดิมไม่พัง)
  if v_hash like '$2%' then
    update public.employees set password_hash = crypt(p_new, gen_salt('bf')) where id = v_emp;
  else
    update public.employees set password_hash = encode(digest(p_new, 'sha256'), 'hex') where id = v_emp;
  end if;

  -- 4) ★ F1: ตัด session อื่นทั้งหมดของบัญชีนี้ (ยกเว้นตัวที่กดเปลี่ยน) — ถูกแทน + หมดอายุทันที
  update public.sessions
     set superseded_at = coalesce(superseded_at, now()),
         expires_at    = least(coalesce(expires_at, now()), now())
   where employee_id = v_emp
     and token::text <> p_token
     and (superseded_at is null or expires_at is null or expires_at > now());
  get diagnostics v_out = row_count;

  return jsonb_build_object('ok', true, 'signed_out', v_out);
end $$;

create or replace function public.session_takeover(p_token uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare v_emp uuid; n int;
begin
  select s.employee_id into v_emp from public.sessions s
   where s.token = p_token and s.expires_at > now()
     and s.superseded_at is null;                                   -- ★ F3: token ที่ถูกเตะออก / ถูกแทน แล้ว takeover กลับไม่ได้
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  -- ไม่ลบ: ตั้ง superseded_at แบบเดียวกับ _mls_single_session / authz_force_logout → เครื่องเดิมยังส่งงานที่ค้างคิว (ออฟไลน์) ได้ แล้วขึ้น "ถูกใช้ที่เครื่องอื่น"
  update public.sessions set superseded_at = now()
   where employee_id = v_emp and token <> p_token and superseded_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'removed', n);
end $$;

notify pgrst, 'reload schema';
;

-- ═══ 44/47  migration-edit-scan-guard-2026-12-15.sql  (md5 fef456f3) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  แก้สแกน (edit_scan) ใช้กฎเดียวกับการสแกน: เพดานจำนวน · น้ำหนัก / ความยาวติดลบ · โปรเจกต์ปิด / รีลีสยกเลิก · ล็อกแบบเดียวกัน
--             (เจอจากเทส #7 ข้อ 2 · ชุด go-live-3 · ไฟล์ที่ 44 · correction-log 13 · ผู้ใช้อนุมัติ D2 / D3)
--   F4) เดิม: ไม่มีเพดานจำนวน (แก้เป็น 99 บนรีลีสสั่ง 2 ได้ · ป้ายใบละชิ้นแก้เป็น 5 ได้)
--       แก้: ป้ายใบละชิ้น (label_scope 'unit') รับ 0 หรือ 1 เท่านั้น → 'unit_qty'
--            ยอดของรีลีสในขั้นตอนนั้น (ทุกเครื่อง) ต้อง ≤ releases.qty → 'over_qty' (+ done / total)
--            ตรวจเฉพาะเมื่อยอดของขั้นตอนนั้นเพิ่มขึ้น: จำนวนไม่เพิ่ม = ผ่านเสมอ (แก้ข้อมูลอื่นของแถวที่เกินอยู่แล้วได้)
--            ย้ายสแกนไปขั้นตอนอื่น = ขั้นตอนใหม่ได้เพิ่มทั้งจำนวน · ไม่มีรีลีส / ไม่มีจำนวนสั่ง = ไม่ตรวจ
--   F5) เดิม: น้ำหนัก / ความยาววัสดุ ติดลบได้ → แก้: 'bad_weight' / 'bad_length' · NULL (= คิดอัตโนมัติ / ไม่แตะ) และ 0 ยังรับ
--   F6) เดิม: แก้ / ลบสแกนบนโปรเจกต์ปิด และรีลีสที่ยกเลิกใน Modify ได้
--       แก้: 'project_closed' / 'release_cancelled' (เหมือนการสแกน · ออฟฟิศเปิดโปรเจกต์กลับก่อนถ้าต้องแก้)
--   ล็อก: เหมือน record_machine_work — advisory (รีลีส + ขั้นตอน) → projects FOR SHARE → releases FOR SHARE แล้วอ่านแถวสแกนใหม่
--         ขั้นตอนเดิม + ขั้นตอนใหม่ (ถ้าย้าย) ล็อกเรียงตามค่า → ไม่วนรอกับสแกนหน้าเครื่อง / แก้สแกนอีกคน / ปิดโปรเจกต์ / ยกเลิกรีลีส
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / บทบาทที่แก้ได้ / ผลเมื่อสำเร็จ · เหตุผลใหม่ → หน้าออฟฟิศแสดง TH / EN (src/reasonText.js)
--   ถอย: rollback-edit-scan-guard.sql (คืนตัวก่อนชุด 3 = ตัวฐานจริง)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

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
  v_unit    public.part_units;
  v_rel     public.releases;
  v_pst     text;
  v_pid     uuid;
  v_top     uuid;
  v_inc     int;
  v_done    bigint;
  v_id      uuid;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.role not in ('admin', 'office', 'supervisor') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if p_new_qty is null or p_new_qty < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_qty'); end if;
  if p_process_seconds is not null and p_process_seconds < 0 then return jsonb_build_object('ok', false, 'reason', 'bad_seconds'); end if;
  -- ★ 2026-12-15 ไฟล์ 44 (F5): น้ำหนัก / ความยาววัสดุ ติดลบไม่รับ · NULL = ไม่แตะ / คิดอัตโนมัติ (เหมือนเดิม) · 0 รับ
  if p_weight is not null and (p_weight < 0 or p_weight = 'NaN') then return jsonb_build_object('ok', false, 'reason', 'bad_weight'); end if;
  if p_material_length_mm is not null and (p_material_length_mm < 0 or p_material_length_mm = 'NaN') then
    return jsonb_build_object('ok', false, 'reason', 'bad_length');
  end if;

  select * into v_primary from public.machine_records
   where part_unit_id = p_part_unit_id and quantity > 0
     and (p_machine_id is null or machine_id = p_machine_id)                       -- ★ เฉพาะเครื่องที่เลือก
     and (p_scanned_at is null or abs(extract(epoch from (recorded_at - p_scanned_at))) < 3)
   order by abs(extract(epoch from (recorded_at - coalesce(p_scanned_at, recorded_at)))), recorded_at desc   -- ★ ใกล้เวลาที่เลือกที่สุด
   limit 1;
  if v_primary.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  -- ★ 2026-12-15 ไฟล์ 44 ล็อกแบบเดียวกับ record_machine_work: advisory (รีลีส + ขั้นตอน) → projects FOR SHARE → releases FOR SHARE
  --   ขั้นตอนที่แตะ = ขั้นตอนเดิมของสแกน + ขั้นตอนใหม่ (ถ้าย้าย) · หลายตัว = ล็อกเรียงตามค่า (แก้สแกน 2 คนพร้อมกันไม่วนรอกัน)
  --   สแกนหน้าเครื่องถือล็อกตัวเดียว → รอกันตามคิว ไม่มี deadlock · ออฟฟิศปิดโปรเจกต์ / ยกเลิกรีลีส (UPDATE / FOR UPDATE) = รอกันตามลำดับเดียวกัน
  select * into v_unit from public.part_units where id = p_part_unit_id;
  v_top := case when p_operation_ids is not null and array_length(p_operation_ids, 1) >= 1 then p_operation_ids[1]
                else v_primary.operation_id end;
  perform pg_advisory_xact_lock(k.key)
     from (select distinct hashtextextended(coalesce(v_unit.release_id, v_unit.part_master_id, v_primary.release_id, v_primary.part_master_id)::text
                                            || ':' || coalesce(o::text, ''), 0) as key
             from unnest(array[v_primary.operation_id, v_top]) as o
            order by 1) k;

  -- ★ ไฟล์ 44 (F6): โปรเจกต์ปิด / รีลีสยกเลิก แก้สแกนไม่ได้ (กฎเดียวกับการสแกน · ต้องเปิดโปรเจกต์กลับก่อน) — รวมการลบสแกน
  select pm.project_id into v_pid from public.part_master pm where pm.id = coalesce(v_unit.part_master_id, v_primary.part_master_id);
  if v_pid is not null then
    select pj.status into v_pst from public.projects pj where pj.id = v_pid for share;
    if v_pst = 'closed' then return jsonb_build_object('ok', false, 'reason', 'project_closed'); end if;
  end if;
  if coalesce(v_unit.release_id, v_primary.release_id) is not null then
    select * into v_rel from public.releases where id = coalesce(v_unit.release_id, v_primary.release_id) for share;
    if v_rel.mod_cancelled_at is not null then
      return jsonb_build_object('ok', false, 'reason', 'release_cancelled', 'version', v_rel.mod_version);
    end if;
  end if;

  -- อ่านแถวสแกนใหม่หลังได้ล็อก (อีกคนเพิ่งแก้ / ลบ แถวเดียวกัน → ใช้ค่าล่าสุด)
  v_id := v_primary.id;
  select * into v_primary from public.machine_records where id = v_id and quantity > 0;
  if v_primary.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  -- ★ ไฟล์ 44 (F4): เพดานจำนวน
  --   ป้ายใบละชิ้น (label_scope 'unit') : 0 หรือ 1 เท่านั้น
  --   ยอดของรีลีสในขั้นตอนนี้ (ทุกเครื่อง) ≤ releases.qty — ตรวจเฉพาะเมื่อยอดของขั้นตอนนั้น "เพิ่มขึ้น"
  --     (จำนวนไม่เพิ่ม = ผ่านเสมอ · ย้ายไปขั้นตอนอื่น = ขั้นตอนใหม่ได้เพิ่มทั้งจำนวน) · ไม่มีรีลีส / ไม่มีจำนวนสั่ง = ไม่ตรวจ
  if v_rel.label_scope = 'unit' and p_new_qty > 1 then
    return jsonb_build_object('ok', false, 'reason', 'unit_qty');
  end if;
  v_inc := p_new_qty - case when v_top is not distinct from v_primary.operation_id then v_primary.quantity else 0 end;
  if v_inc > 0 and v_rel.id is not null and v_rel.qty is not null then
    select coalesce(sum(mr.quantity), 0) into v_done
      from public.machine_records mr
     where mr.release_id = v_rel.id and mr.operation_id is not distinct from v_top;
    if v_done + v_inc > v_rel.qty then
      return jsonb_build_object('ok', false, 'reason', 'over_qty', 'done', v_done, 'total', v_rel.qty, 'qty', p_new_qty);
    end if;
  end if;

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
;

-- ═══ 45/47  migration-revert-produced-guard-2026-12-15.sql  (md5 69d7d449) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-15  ย้อน Modify (revert_release_modify) ต้องไม่ทำให้จำนวนสั่งต่ำกว่าที่ทำไปแล้ว
--             (เจอจากเทส #7 ข้อ 3 · ชุด go-live-3 · ไฟล์ที่ 45 · correction-log 14 · ผู้ใช้อนุมัติ: กฎเดียวกับขาทำ ทุกชนิดป้าย)
--   เดิม: ย้อน "เพิ่มจำนวน" ตรวจแค่ QR ที่เพิ่มยังไม่ถูกสแกน · ไม่เทียบกับยอดที่ทำแล้ว
--         → ป้ายล็อต / ป้ายเก่า (ไม่มีชนิด) สั่ง 3 → M +2 (5) → สแกน 5 → ย้อน M ผ่าน = สั่ง 3 ทำแล้ว 5
--         ย้อน Transfer เข้ารีลีสที่มีอยู่แล้ว (ปลายทางยังเหลือ) ก็ลดจำนวนปลายทางได้ต่ำกว่าที่ปลายทางทำไปแล้ว แบบเดียวกัน
--   แก้: จำนวนหลังย้อน < _relmod_produced (ยอดขั้นตอนที่ทำมากสุด หรือ ชิ้นที่ไม่ใช่ 'released') → 'revert_below_produced:<Part>:<ยอดที่ทำแล้ว>'
--        ทั้ง 2 กรณี · ดูผลก่อน (dry run) ได้เหตุผลเดียวกัน · ผิด 1 รายการ = ไม่ย้อนเลยสักรายการ (เหมือนเดิม)
--   ล็อก: ก่อนเริ่มย้อน ล็อก FOR UPDATE ทุกรีลีสที่ M เหล่านั้นแตะ (ต้นทาง + ปลายทาง Transfer) เรียงตาม id
--         (เดิมล็อกทีละรีลีสตามลำดับรายการ · ต้นทางก่อนปลายทาง)
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / statement_timeout / เหตุผลเดิมทุกตัว / ผลเมื่อสำเร็จ
--   ถอย: rollback-revert-produced-guard.sql (คืนตัวก่อนชุด 3 = ตัวฐานจริง)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.revert_release_modify(p_token text, p_project_id uuid, p_release_order text, p_mode text, p_version text, p_reason text, p_dry_run boolean DEFAULT false, p_doc_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '20s'
AS $function$
declare
  v_emp     public.employees;
  v_ro      text := btrim(coalesce(p_release_order, ''));
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_mode    text := lower(btrim(coalesce(p_mode, '')));
  v_no      integer;
  v_target  text;
  v_batch   uuid := gen_random_uuid();
  v_ids     uuid[];
  v_m       public.release_modifications;
  v_it      public.release_modification_items;
  v_rel     public.releases;
  v_trel    public.releases;
  v_pm      public.part_master;
  v_conf    text;
  v_items   jsonb;
  v_out     jsonb := '[]'::jsonb;
  v_qrs     jsonb;
  v_note    text;
  v_bq      integer;
  v_aq      integer;
  v_n       integer;
  v_used    integer;
  v_cur     text;
  v_to      uuid;
  v_touch   uuid[] := '{}';
  v_rnote   jsonb := '{}'::jsonb;    -- release_id → ข้อความล่าสุด (แจ้งหน้าเครื่อง)
  v_r       uuid;
  v_nrest   integer := 0;
  v_ncanc   integer := 0;
  v_nmove   integer := 0;
  v_date    date := coalesce(p_doc_date, public._relmod_today());
  v_prod    integer;
begin
  v_emp := public._mls_session_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if coalesce(v_emp.role, '') not in ('admin', 'office', 'supervisor') then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if v_ro = '' then return jsonb_build_object('ok', false, 'reason', 'no_release_order'); end if;
  if not coalesce(p_dry_run, false) and v_reason = '' then return jsonb_build_object('ok', false, 'reason', 'no_reason'); end if;
  if v_mode not in ('cancel', 'rollback') then return jsonb_build_object('ok', false, 'reason', 'bad_mode'); end if;
  if v_date > public._relmod_today() then return jsonb_build_object('ok', false, 'reason', 'future_date', 'detail', 'future_date:' || v_date); end if;
  if v_date < date '2000-01-01' then return jsonb_build_object('ok', false, 'reason', 'bad_date'); end if;
  if exists (select 1 from public.projects pj where pj.id = p_project_id and pj.status = 'closed') then
    return jsonb_build_object('ok', false, 'reason', 'project_closed');
  end if;
  v_no := nullif(substring(coalesce(p_version, '') from '(\d+)'), '')::integer;
  if v_no is null or v_no < 0 or v_no > 9999 or (v_mode = 'cancel' and v_no = 0) then
    return jsonb_build_object('ok', false, 'reason', 'bad_version');
  end if;
  v_target := 'M-' || lpad(v_no::text, 3, '0');

  perform pg_advisory_xact_lock(hashtextextended('relmod:' || p_project_id::text || ':' || v_ro, 0));

  -- M ที่จะยกเลิก (เรียงจาก M ที่บันทึกล่าสุดลงมา)
  if v_mode = 'cancel' then
    select * into v_m from public.release_modifications
     where project_id = p_project_id and release_order = v_ro and kind = 'modify' and version_no = v_no;
    if v_m.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found', 'detail', 'not_found:' || v_target); end if;
    if exists (select 1 from public.release_mod_reverts where mod_id = v_m.id) then
      return jsonb_build_object('ok', false, 'reason', 'already_reverted', 'detail', 'already_reverted:' || v_target);
    end if;
    v_ids := array[v_m.id];
  else
    if v_no > 0 then
      select * into v_m from public.release_modifications
       where project_id = p_project_id and release_order = v_ro and kind = 'modify' and version_no = v_no;
      if v_m.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found', 'detail', 'not_found:' || v_target); end if;
      if exists (select 1 from public.release_mod_reverts where mod_id = v_m.id) then
        return jsonb_build_object('ok', false, 'reason', 'target_reverted', 'detail', 'target_reverted:' || v_target);
      end if;
    end if;
    select array_agg(id order by created_at desc, id desc) into v_ids
      from public.release_modifications m
     where m.project_id = p_project_id and m.release_order = v_ro and m.kind = 'modify' and m.version_no > v_no
       and not exists (select 1 from public.release_mod_reverts rv where rv.mod_id = m.id);
    if coalesce(array_length(v_ids, 1), 0) = 0 then
      return jsonb_build_object('ok', false, 'reason', 'nothing_to_revert', 'detail', 'nothing_to_revert:' || v_target);
    end if;
  end if;

  -- ★ ไฟล์ 45: ล็อกทุกรีลีสที่ M เหล่านี้แตะ (ต้นทาง + ปลายทาง Transfer ข้ามใบได้) เรียงตาม id ก่อนเริ่ม → ไม่วนรอกันเอง
  perform 1 from public.releases r
   where r.id in (select i.release_id from public.release_modification_items i where i.mod_id = any(v_ids)
                  union
                  select nullif(i.after->>'to_release_id', '')::uuid from public.release_modification_items i where i.mod_id = any(v_ids))
   order by r.id
     for update;

  begin   -- ★ subtransaction: ผิดตรงไหน = ไม่ย้อนเลยสักรายการ (dry-run ก็ย้อนทิ้งตอนจบ)
    perform set_config('mls.relmod_revert', 'on', true);
    for v_m in select m.* from public.release_modifications m join unnest(v_ids) with ordinality u(id, ord) on u.id = m.id
                order by u.ord loop

      -- ชนกับ M ที่บันทึกหลังจากนี้ (ทุก Release Order ในโปรเจค — Transfer ข้ามใบได้) และยังใช้อยู่ ?
      select string_agg(distinct m2.version || case when m2.release_order <> v_ro then ' · ' || m2.release_order else '' end, ', ')
        into v_conf
        from public.release_modifications m2
       where m2.project_id = p_project_id and m2.kind = 'modify' and m2.id <> v_m.id
         and (m2.created_at, m2.id) > (v_m.created_at, v_m.id)
         and not exists (select 1 from public.release_mod_reverts rv where rv.mod_id = m2.id)
         and exists (
           select 1 from public.release_modification_items a, public.release_modification_items b
            where a.mod_id = v_m.id and b.mod_id = m2.id
              and ( (a.type <> 'inv' and b.type <> 'inv' and (
                        a.release_id = b.release_id
                     or a.release_id::text = b.after->>'to_release_id'
                     or a.after->>'to_release_id' = b.release_id::text
                     or a.after->>'to_release_id' = b.after->>'to_release_id'))
                 or (a.type = 'inv' and b.type = 'inv' and a.part_master_id = b.part_master_id)));
      if v_conf is not null then raise exception 'revert_conflict:%:%', v_m.version, v_conf; end if;

      v_items := '[]'::jsonb;
      for v_it in select * from public.release_modification_items where mod_id = v_m.id order by seq desc loop
        v_qrs := '[]'::jsonb; v_to := null; v_n := 0;
        select * into v_rel from public.releases where id = v_it.release_id for update;
        if v_rel.id is null then raise exception 'revert_missing:%', v_it.part_no; end if;
        v_bq := nullif(v_it.before->>'qty', '')::integer;
        v_aq := nullif(v_it.after->>'qty', '')::integer;

        if v_it.type = 'qty' then
          if v_rel.qty is distinct from v_aq then raise exception 'revert_state_changed:%', v_it.part_no; end if;
          if v_aq > v_bq then
            v_qrs := public._relmod_cancel_qrs(v_rel.id, v_it.after->'qr', v_m.version, v_m.id,
                                               'ยกเลิก ' || v_m.version, coalesce(nullif(v_reason, ''), '-'), v_it.part_no);
            v_ncanc := v_ncanc + jsonb_array_length(v_qrs);
            -- ★ ไฟล์ 45: คืนจำนวนแล้วต้องไม่ต่ำกว่าที่ทำไปแล้ว (กฎเดียวกับลดจำนวนใน apply_release_modify · ทุกชนิดป้าย)
            v_prod := public._relmod_produced(v_rel.id);
            if v_bq < v_prod then raise exception 'revert_below_produced:%:%', v_it.part_no, v_prod; end if;
            v_note := format('คืนจำนวน %s → %s · ยกเลิก QR ที่เพิ่ม %s ใบ', v_aq, v_bq, jsonb_array_length(v_qrs));
          else
            v_qrs := public._relmod_restore_qrs(v_rel.id, v_it.after->'qr', v_it.part_no);
            v_nrest := v_nrest + jsonb_array_length(v_qrs);
            v_note := format('คืนจำนวน %s → %s · คืน QR %s ใบ', v_aq, v_bq, jsonb_array_length(v_qrs));
          end if;
          update public.releases set qty = v_bq where id = v_rel.id;

        elsif v_it.type = 'inv' then
          select * into v_pm from public.part_master where id = v_it.part_master_id for update;
          if v_pm.id is null then raise exception 'revert_missing:%', v_it.part_no; end if;
          if coalesce(v_pm.material, v_pm.inventory_code, '') <> coalesce(v_it.after->>'inv', '') then
            raise exception 'revert_inv_changed:%:%', v_it.part_no, coalesce(v_pm.material, v_pm.inventory_code, '-');
          end if;
          update public.part_master set material = v_it.before->>'inv' where id = v_pm.id;
          v_note := format('INV Code %s → %s (คืนค่าเดิม)', coalesce(v_it.after->>'inv', '-'), coalesce(v_it.before->>'inv', '-'));

        elsif v_it.type = 'cancel' then
          if v_rel.mod_cancelled_at is null or v_rel.qty is distinct from v_aq then
            raise exception 'revert_state_changed:%', v_it.part_no;
          end if;
          v_qrs := public._relmod_restore_qrs(v_rel.id, v_it.after->'qr', v_it.part_no);
          v_nrest := v_nrest + jsonb_array_length(v_qrs);
          update public.releases set qty = v_bq, mod_cancelled_at = null, mod_cancel_keep = null where id = v_rel.id;
          v_note := format('เปิด Part กลับมา · จำนวน %s → %s · คืน QR %s ใบ', v_aq, v_bq, jsonb_array_length(v_qrs));

        elsif v_it.type = 'transfer' then
          v_n := coalesce(nullif(v_it.after->>'moved', '')::integer, 0);
          v_to := nullif(v_it.after->>'to_release_id', '')::uuid;
          if v_rel.qty is distinct from v_aq then raise exception 'revert_state_changed:%', v_it.part_no; end if;
          select * into v_trel from public.releases where id = v_to for update;
          if v_trel.id is null then raise exception 'revert_missing:%', coalesce(v_it.after->>'to_part_no', v_it.part_no); end if;
          -- ชิ้นที่ย้ายไป ต้องยังอยู่ที่ปลายทาง + ยังไม่ถูกใช้
          select count(*) filter (where pu.id is null
                                     or pu.release_id is distinct from v_to
                                     or coalesce(pu.status, '') <> 'released'
                                     or exists (select 1 from public.machine_records mr where mr.part_unit_id = pu.id))
            into v_used
            from jsonb_array_elements_text(coalesce(v_it.after->'qr', '[]'::jsonb)) q(code)
            left join public.part_units pu on pu.qr_code = q.code;
          if v_used > 0 then raise exception 'revert_used:%:%', coalesce(v_it.after->>'to_part_no', v_it.part_no), v_used; end if;
          select coalesce(jsonb_agg(qr_code order by unit_no), '[]'::jsonb) into v_qrs
            from public.part_units where release_id = v_to
             and qr_code in (select jsonb_array_elements_text(coalesce(v_it.after->'qr', '[]'::jsonb)));
          if jsonb_array_length(v_qrs) <> v_n then raise exception 'revert_state_changed:%', v_it.part_no; end if;
          update public.part_units
             set part_master_id = v_rel.part_master_id, release_id = v_rel.id, mod_note = null
           where release_id = v_to and qr_code in (select jsonb_array_elements_text(v_qrs));
          update public.releases
             set qty = qty + v_n,
                 mod_cancelled_at = case when mod_cancel_keep = 'moved' then null else mod_cancelled_at end,
                 mod_cancel_keep  = case when mod_cancel_keep = 'moved' then null else mod_cancel_keep end
           where id = v_rel.id;
          if v_trel.qty - v_n <= 0 then
            -- Release ปลายทางถูกสร้างจาก Transfer นี้ และว่างแล้ว → ลบออก (ถ้ามีงานผูกอยู่ = ไม่ให้ยกเลิก)
            if exists (select 1 from public.part_units where release_id = v_to)
               or exists (select 1 from public.machine_records where release_id = v_to) then
              raise exception 'revert_target_locked:%', coalesce(v_it.after->>'to_part_no', '?');
            end if;
            begin
              delete from public.releases where id = v_to;
            exception when foreign_key_violation then
              raise exception 'revert_target_locked:%', coalesce(v_it.after->>'to_part_no', '?');
            end;
            if coalesce((v_it.after->>'created_part')::boolean, false)
               and not exists (select 1 from public.releases where part_master_id = v_trel.part_master_id) then
              begin
                delete from public.part_master where id = v_trel.part_master_id;
              exception when foreign_key_violation then null;   -- ถูกใช้ที่อื่น (BOM ฯลฯ) → เก็บไว้
              end;
            end if;
            v_to := null;
          else
            -- ★ ไฟล์ 45: ปลายทางที่ยังอยู่ = ลดจำนวน → ต้องไม่ต่ำกว่าที่ปลายทางทำไปแล้ว
            v_prod := public._relmod_produced(v_to);
            if v_trel.qty - v_n < v_prod then
              raise exception 'revert_below_produced:%:%', coalesce(v_it.after->>'to_part_no', v_it.part_no), v_prod;
            end if;
            update public.releases set qty = qty - v_n where id = v_to;
            v_touch := v_touch || v_to;
            v_rnote := v_rnote || jsonb_build_object(v_to::text,
                         format('%s ถูกยกเลิก · ย้าย %s ชิ้นกลับไป %s · %s', v_m.version, v_n, v_it.part_no, v_ro));
          end if;
          v_nmove := v_nmove + v_n;
          v_note := format('ย้ายกลับ %s ชิ้น จาก %s · %s (QR เดิม)', v_n, coalesce(v_it.after->>'to_part_no', '?'),
                           coalesce(v_it.after->>'to_release_order', v_ro));
        else
          raise exception 'bad_type:%', coalesce(v_it.type, '?');
        end if;

        v_touch := v_touch || v_rel.id;
        v_rnote := v_rnote || jsonb_build_object(v_rel.id::text, format('%s ถูกยกเลิก · %s', v_m.version, v_note));
        v_items := v_items || jsonb_build_object('seq', v_it.seq, 'type', v_it.type, 'part_no', v_it.part_no,
                                                 'note', v_note, 'qr', v_qrs);
      end loop;

      insert into public.release_mod_reverts(project_id, release_order, mod_id, version, batch_id, mode, target_version,
                                             reason, actor_id, actor_name, detail, doc_date)
        values (p_project_id, v_ro, v_m.id, v_m.version, v_batch, v_mode,
                case when v_mode = 'rollback' then v_target end,
                coalesce(nullif(v_reason, ''), '-'), v_emp.id, v_emp.name, jsonb_build_object('items', v_items), v_date);
      v_out := v_out || jsonb_build_object('version', v_m.version, 'items', v_items);
    end loop;

    -- ค่าต่อ Release (M ล่าสุดที่ยังใช้ · ล็อก Finished · ข้อความแจ้งหน้าเครื่อง) + MDF NO. ของทั้งใบ
    foreach v_r in array (select coalesce(array_agg(distinct x), '{}') from unnest(v_touch) x) loop
      if exists (select 1 from public.releases where id = v_r) then
        perform public._relmod_refresh_release(v_r, v_rnote->>(v_r::text));
      end if;
    end loop;
    v_cur := public._relmod_refresh_mdf(p_project_id, v_ro);
    perform set_config('mls.relmod_revert', 'off', true);

    if coalesce(p_dry_run, false) then raise exception 'relmod_dry_run'; end if;
    return jsonb_build_object('ok', true, 'batch_id', v_batch, 'current', v_cur, 'reverted', v_out, 'doc_date', v_date,
                              'restored_qr', v_nrest, 'cancelled_qr', v_ncanc, 'moved_back', v_nmove);
  exception
    when raise_exception then
      if sqlerrm = 'relmod_dry_run' then   -- ดูผลก่อน: ย้อนทิ้งทั้งหมดแล้วคืนสิ่งที่จะเกิด
        return jsonb_build_object('ok', true, 'dry_run', true, 'current', v_cur, 'reverted', v_out,
                                  'restored_qr', v_nrest, 'cancelled_qr', v_ncanc, 'moved_back', v_nmove);
      end if;
      return jsonb_build_object('ok', false, 'reason', split_part(sqlerrm, ':', 1), 'detail', sqlerrm);
    when others then
      return jsonb_build_object('ok', false, 'reason', 'error', 'detail', sqlerrm);
  end;
end; $function$;

notify pgrst, 'reload schema';
;

-- ═══ 46/47  migration-old-qr-scan-guard-2026-12-16.sql  (md5 554e71d6) ═══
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
;

-- ═══ 47/47  migration-upload-ticket-session-2026-12-16.sql  (md5 2dd43bba) ═══
-- ═══════════════════════════════════════════════════════════════════════
-- 2026-12-16  ตั๋วอัปโหลด (รูปแพ็ก / PDF แบบ) ผูกกับ session · ตั๋วรูปแพ็กตรวจบัญชีเปิด · PDF เขียน / ลบ เฉพาะออฟฟิศ
--             (เจอจากการยิงเช็ก #7 ข้อ 5 ก่อนเขียน test_61 · ชุด go-live-3 · ไฟล์ที่ 47 · correction-log 16 · ผู้ใช้อนุมัติ 2026-12-16)
--   เดิม: S1 ตั๋วรูปแพ็ก (_upload_ticket_ok) ไม่ดูว่าบัญชียังเปิด → ตั๋วที่ได้ก่อนปิดบัญชี อัปรูปได้จนตั๋วหมดอายุ (20 นาที)
--         S2 ตั๋วทั้ง 2 แบบไม่ผูก session → ออกจากระบบ / ถูกบังคับออก / เปลี่ยนรหัส (ตัด session อื่น) แล้ว ตั๋วเดิมยังใช้ได้จนหมดอายุ
--            และ session ที่ถูกแทนยังขอตั๋วใหม่ได้ (ตัวออกตั๋วใช้ _mls_session_employee ซึ่งไม่ดู superseded_at)
--         S3 ทุก role ขอตั๋ว PDF ได้ → operator ดู / อัปโหลด / ลบ PDF แบบได้ (หน้าเครื่องไม่ใช้ PDF เลย · operator เข้าหน้าออฟฟิศไม่ได้ เด้งไป /station)
--   แก้: upload_tickets + คอลัมน์ session_token (ตั๋วนี้ออกให้ session ไหน)
--        ตัวออกตั๋ว packing_upload_ticket / release_pdf_ticket: session ต้องยังอยู่ · ไม่หมดอายุ · ไม่ถูกแทน · บัญชีเปิด → บันทึก session_token
--        ตัวตรวจตั๋ว _upload_ticket_ok / _release_pdf_ticket_ok: บัญชีเปิด + session ของตั๋วยังใช้ได้ (ยังอยู่ · ไม่หมดอายุ · ไม่ถูกแทน)
--          → ออกจากระบบ (ลบ session) / ถูกบังคับออก / ถูกแทน (superseded) / เปลี่ยนรหัส (ตัด session อื่น) = ตั๋วของ session นั้นใช้ไม่ได้ทันที
--          → ผูกกับ session ไม่ใช่กับคน: บัญชีออฟฟิศที่เปิดหลายเครื่อง (multi_session) ออกจากระบบเครื่องหนึ่ง ตั๋วของเครื่องอื่นยังใช้ได้
--          → ไม่ต้องแก้ logout / authz_force_logout / change_my_password (ไม่ต้องลบตั๋วเอง)
--        PDF เขียน: policy restrictive ใหม่ 3 ตัว (INSERT / UPDATE / DELETE) ต้องเป็นตั๋วของ admin / office / supervisor (role ปัจจุบันของพนักงาน)
--          อ่าน (SELECT / list / signed URL / download) = ทุกคนที่ล็อกอินเหมือนเดิม
--   ตั๋วเก่าที่ออกก่อนรันไฟล์นี้ (session_token ว่าง · อายุ ≤ 20 นาที): ใช้ต่อได้จนหมดอายุ แต่ต้องบัญชีเปิด (เว็บที่เปิดค้างไม่สะดุดตอนขึ้นจริง)
--   ไม่เปลี่ยน: ชื่อ / พารามิเตอร์ / สิทธิ์ / search_path / ผลตอบ ของ 4 ฟังก์ชันเดิม · policy "mls release-pdfs need ticket" และ policy อื่นเดิมทั้งหมด
--               bucket · go-live-sec-check 8/8 · go-live-2-check (policy release_pdfs_* ยังอยู่)
--   ถอย: rollback-upload-ticket-session.sql (คืน 4 ฟังก์ชันตัวฐานจริง · ลบ policy / ฟังก์ชันใหม่ / คอลัมน์)
--   รันซ้ำได้ · ไม่ลบ / ไม่แก้ข้อมูล (เพิ่มคอลัมน์ว่าง)
-- ═══════════════════════════════════════════════════════════════════════

alter table public.upload_tickets add column if not exists session_token uuid;

-- ── ตัวออกตั๋ว ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.packing_upload_ticket(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; v_tok uuid; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  -- ★ ไฟล์ 47: session ต้องยังใช้ได้ (ไม่หมดอายุ · ไม่ถูกแทน) + บัญชีเปิด · ตั๋วผูก session
  select s.employee_id, s.token into v_emp, v_tok
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.expires_at > now() and s.superseded_at is null and e.active
   limit 1;
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at, session_token)
  values (v_emp, 'packing-photos', v_exp, v_tok) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end;
$function$;

CREATE OR REPLACE FUNCTION public.release_pdf_ticket(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; v_tok uuid; v_id uuid; v_exp timestamptz := now() + interval '20 minutes';
begin
  -- ★ ไฟล์ 47: session ต้องยังใช้ได้ (ไม่หมดอายุ · ไม่ถูกแทน) + บัญชีเปิด · ตั๋วผูก session
  --   ทุก role ขอได้ (อ่าน PDF) · เขียน / ลบ ตรวจ role ที่ policy (_release_pdf_write_ok)
  select s.employee_id, s.token into v_emp, v_tok
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token and s.expires_at > now() and s.superseded_at is null and e.active
   limit 1;
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  delete from public.upload_tickets where expires_at < now() - interval '1 day';
  insert into public.upload_tickets(employee_id, bucket, expires_at, session_token)
  values (v_emp, 'release-pdfs', v_exp, v_tok) returning id into v_id;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'expires_at', v_exp);
end $function$;

-- ── ตัวตรวจตั๋ว ───────────────────────────────────────────────────────────────
--   ตั๋วใช้ได้ = ของ bucket นี้ · ไม่หมดอายุ · บัญชีเจ้าของตั๋วเปิด · session ของตั๋วยังอยู่ ไม่หมดอายุ ไม่ถูกแทน
--   (ตั๋วเก่าก่อนไฟล์นี้ session_token ว่าง → ข้ามข้อ session · หมดอายุเองใน 20 นาที)
CREATE OR REPLACE FUNCTION public._upload_ticket_ok(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.upload_tickets t
      join public.employees e on e.id = t.employee_id
     where t.bucket = p_bucket
       and t.expires_at > now()
       and t.id::text = split_part(coalesce(p_name, ''), '/', 1)
       and e.active
       and (t.session_token is null or exists (
             select 1 from public.sessions s
              where s.token = t.session_token and s.expires_at > now() and s.superseded_at is null))
  );
$function$;

-- role ปัจจุบันของเจ้าของตั๋ว PDF ใน header คำขอนี้ (ตั๋วใช้ไม่ได้ = null) · ใช้ภายในเท่านั้น
CREATE OR REPLACE FUNCTION public._release_pdf_ticket_role()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare h json; v text; r text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then return null; end;
  if h is null then return null; end if;
  v := coalesce(substring(h->>'x-client-info' from 'mls-ticket=([0-9a-fA-F-]{36})'), h->>'x-mls-ticket');
  if v is null or v !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return null; end if;
  select e.role into r
    from public.upload_tickets t join public.employees e on e.id = t.employee_id
   where t.id = v::uuid and t.bucket = 'release-pdfs' and t.expires_at > now() and e.active
     and (t.session_token is null or exists (
           select 1 from public.sessions s
            where s.token = t.session_token and s.expires_at > now() and s.superseded_at is null));
  return r;
end $function$;
revoke all on function public._release_pdf_ticket_role() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public._release_pdf_ticket_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return public._release_pdf_ticket_role() is not null;   -- ★ ไฟล์ 47: + session ของตั๋วยังใช้ได้
end $function$;

-- เขียน / ลบ PDF: ตั๋วใช้ได้ + เจ้าของตั๋วเป็น admin / office / supervisor
CREATE OR REPLACE FUNCTION public._release_pdf_write_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return coalesce(public._release_pdf_ticket_role() in ('admin', 'office', 'supervisor'), false);
end $function$;
revoke all on function public._release_pdf_write_ok() from public;
grant execute on function public._release_pdf_write_ok() to anon, authenticated, service_role;

-- ── policy เขียน PDF (restrictive · ซ้อนกับ "mls release-pdfs need ticket") ───────────────
drop policy if exists "mls release-pdfs office insert" on storage.objects;
create policy "mls release-pdfs office insert" on storage.objects
  as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());
drop policy if exists "mls release-pdfs office update" on storage.objects;
create policy "mls release-pdfs office update" on storage.objects
  as restrictive for update to anon, authenticated
  using (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok())
  with check (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());
drop policy if exists "mls release-pdfs office delete" on storage.objects;
create policy "mls release-pdfs office delete" on storage.objects
  as restrictive for delete to anon, authenticated
  using (bucket_id <> 'release-pdfs' or public._release_pdf_write_ok());
;

commit;

-- go-live-3.sql — ขึ้นจริงชุดที่ 3 · สร้างอัตโนมัติจาก scripts/go-live-bundle.mjs (ห้ามแก้ไฟล์นี้ตรงๆ) · ยังไม่ได้ซ้อม จนกว่าจะรัน npm run rehearse
-- migration 1 ไฟล์ (ที่ 37–37) · รันหลัง go-live-2.sql เท่านั้น (go-live-2-check.sql ต้องได้ ✓ ครบก่อน)
-- รันเสร็จแล้ว → รัน go-live-3-check.sql ต้องได้ ✓ ครบ (และ go-live-2-check.sql ยังต้องได้ ✓ ครบ 176/176)
begin;

-- ═══ 37/37  migration-packing-qty-2026-12-14.sql  (md5 5d60264a) ═══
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

commit;

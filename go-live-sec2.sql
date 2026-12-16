-- ════════════════════════════════════════════════════════════════════════
-- go-live-sec2.sql — แพตช์ความปลอดภัย sec2: session ที่ถูกแทน / บัญชีปิด (open-questions #15) · 2026-12-16
-- ลำดับขึ้น: go-live-1.sql → go-live-2.sql → go-live-sec.sql → go-live-3.sql → go-live-sec2.sql (ต้องมีชุด 3 ครบก่อน)
-- ตรวจหลังรัน: go-live-sec2-check.sql · ถอยกลับ: go-live-sec2-rollback.sql (ถอยไฟล์นี้ก่อนถอยไฟล์ใดของชุด 3 / sec)
--
-- ปัญหา (#15): ตัวตรวจผู้เรียก 2 ตัวรั่ว
--   _mls_session_employee (57 ฟังก์ชัน) รับ session ที่ถูกแทน / ถูกบังคับออก
--   _require (43 ฟังก์ชัน) รับ session ที่ถูกแทน + บัญชีที่ปิดใช้งาน + ใช้ role ที่จำไว้ตอนล็อกอิน (ลดสิทธิ์แล้วยังใช้สิทธิ์เดิมได้)
--   ปิดบัญชีแล้ว session เดิมยังอยู่ · heartbeat ไม่ดูบัญชีปิด → หน้าจอไม่เด้ง · takeover ยังทำได้
-- แก้:
--   1) _mls_session_employee ไม่รับ session ที่ถูกแทน → ฝั่งออฟฟิศ + หน้าเครื่องที่เรียกสด ตัดทันที (ไม่ต้องเขียนฟังก์ชันเหล่านั้นใหม่)
--   2) _mls_queue_employee (ใหม่) = พฤติกรรมเดิม (รับ session ที่ถูกแทน · ต้องบัญชีเปิด) — ใช้เฉพาะ 12 ฟังก์ชันคิวออฟไลน์
--      12 ฟังก์ชันคิว = เนื้อโค้ดของชุด 3 เปลี่ยนแค่ชื่อตัวตรวจ
--   3) _require: role สดจาก employees · ไม่รับ session ที่ถูกแทน / บัญชีปิด
--   4) trigger บน employees: ปิดบัญชี → ตัด session ทุกตัว (ถูกแทน + หมดอายุ) + ลบตั๋วอัปโหลด
--   5) session_heartbeat ตอบ disabled + expired เมื่อบัญชีปิด · session_takeover / report_dead_letter ไม่รับบัญชีปิด
--   6) รันครั้งแรก: ตัด session ที่ยังค้างของบัญชีที่ปิดอยู่แล้ว (แจ้งจำนวนเป็น NOTICE)
-- ไม่เปลี่ยนชื่อ / พารามิเตอร์ / สิทธิ์ของ RPC ใด → เว็บรุ่นแช่แข็ง go-live-sec-1 ใช้ได้เหมือนเดิม (api-check)
-- รันซ้ำได้ · ไม่ลบแถวข้อมูลงาน (ลบแค่ตั๋วอัปโหลดของบัญชีที่ปิด) · ทั้งไฟล์เป็นทรานแซกชันเดียว
-- ════════════════════════════════════════════════════════════════════════
begin;

-- ── 0) ต้องมีชุด 3 ครบ และฟังก์ชันที่จะแทนต้องเป็นรุ่นที่ไฟล์นี้เขียนจากมา (หรือรุ่น sec2 = รันซ้ำ) ──
--   ชุด 3 แก้ฟังก์ชันเหล่านี้หลังเขียนไฟล์นี้ = หยุด (ไม่งั้นไฟล์นี้จะเขียนทับงานชุด 3 ที่ใหม่กว่า) → ต้องสร้าง sec2 ใหม่
do $$
declare v_bad text;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'upload_tickets' and column_name = 'session_token') then
    raise exception 'ยังไม่มีชุด 3 (upload_tickets.session_token) — รัน go-live-3.sql ก่อน go-live-sec2.sql';
  end if;
  select string_agg(g.name || ' (' || coalesce(p.h, 'ไม่มี') || ')', ', ') into v_bad
    from (values
    ('_mls_session_employee(p_token text)', '7871880765cde5a6bb6c33caa5895347', 'a15d0b26c564893aa69ad2ee76b6cb73'),
    ('_require(p_token uuid, p_min text)', '0b0bec47a09436a4e4d628b5ba09f5af', 'cdf1208757304a9737e9533d18897e3f'),
    ('report_dead_letter(p_token text, p_items jsonb)', '1806067cd0359503bb11eb88ef594384', '428b09469150bbc13ddd8a4fc9bc3621'),
    ('session_heartbeat(p_token text)', 'bcfd46a99aad75cdff9ac3ec044abd29', '1628c008f8bc742839e0f27317ea88b6'),
    ('session_takeover(p_token uuid)', 'd1e4d74f2eb4579e4d5472ea50cf9acf', '1b197486f78992369cba22d30f8a37fa'),
    ('record_assembly(p_token text, p_parent_qr text, p_child_qrs jsonb, p_operation_id uuid, p_client_id uuid, p_recorded_at timestamp with time zone, p_parent_qty integer)', '4da05d32ba4fff7f690888c4aea73d24', 'a7b691a0ae9cec066625c1ce1fce2265'),
    ('record_assembly_batch(p_token text, p_parent_qr text, p_parent_qty integer, p_children jsonb, p_operation_id uuid, p_client_id uuid, p_recorded_at timestamp with time zone, p_partial boolean)', 'e49a1559553a2b4b97eb6e2dfc44c4c7', '99e5c7918ac4a7c05d9f98a3cf1dcfab'),
    ('record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid, p_recorded_at timestamp with time zone, p_operation_id uuid, p_queued boolean)', 'ca01cab2984f65be1e5e1663729f3b08', '91928da0a4d8de37e06f3ca57a64f93b'),
    ('record_scan_by_qr(p_token uuid, p_qr text)', '35ce7e0de3e1cdd498d1534373c1065a', '9ff171e3b185724a2a332758bc580cb3'),
    ('record_scan_by_qr_idem(p_token uuid, p_qr text, p_client_id uuid)', '22ba7af7ca325f5207df25ee2074e4df', '74415e0f7bf6e34fd79ad77e2b486d80'),
    ('machine_ready(p_token text, p_machine_id uuid)', 'b3640692b12ad52e8e1175f1d0162a07', 'a0c29fb11ba671eb9423105f1364b938'),
    ('machine_ready_at(p_token text, p_machine_id uuid, p_at timestamp with time zone, p_client_id uuid)', '808cb266584aafb80c78eb05522cf5cd', '2146e28e85234e9eb10cdbfa45ef479f'),
    ('report_machine_stop(p_token text, p_machine_id uuid, p_reason text, p_note text, p_operation_id uuid)', '41c4620e8554ce71855cab4bdf9a29cd', '1345149b4162493a7f4b44f7f329729c'),
    ('report_machine_stop_at(p_token text, p_machine_id uuid, p_reason text, p_note text, p_operation_id uuid, p_at timestamp with time zone, p_client_id uuid)', '488ec36245469e316602da1ed46b504d', '02ec79cca96fe634b21f8d2832806de3'),
    ('set_scan_slow_reason(p_token text, p_record_id uuid, p_reason text, p_note text)', 'e2bafc206996e608245cc9e868542afb', 'b6a9147f6bfbbc3fb25f641dc1879787'),
    ('set_scan_slow_reason_by_client(p_token text, p_client_id uuid, p_reason text, p_note text)', '0f1f1e68d071ca8554e0c49e4a0607c7', 'f00e4f435aa1793ac25b1c1a7e15e874'),
    ('station_job_set(p_token text, p_release_id uuid, p_part_unit_id uuid, p_operation_ids uuid[], p_started_at timestamp with time zone)', 'a5a37f371295dea6a6e3410cf7bd6d95', '68a8245a962079eefc50c1dbb2f87b9e')
    ) g(name, pre, post)
    left join lateral (select md5(replace(p.prosrc, chr(13), '')) as h from pg_proc p
                        where p.pronamespace = 'public'::regnamespace
                          and p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = g.name) p on true
   where p.h is null or p.h not in (g.pre, g.post);
  if v_bad is not null then
    raise exception 'ฟังก์ชันไม่ใช่รุ่นที่ sec2 เขียนจาก (ชุด 3 ไม่ครบ หรือถูกแก้หลังเขียน sec2): %', v_bad;
  end if;
end $$;

-- ── 2) ตัวตรวจของคิว (สร้างก่อน เพราะ 12 ฟังก์ชันคิวเรียกตัวนี้) ──
CREATE OR REPLACE FUNCTION public._mls_queue_employee(p_token text)
 RETURNS employees
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- sec2 (#15): เฉพาะ 12 ฟังก์ชันคิวออฟไลน์หน้าเครื่อง — เครื่องที่ถูกแทนยังส่งงานที่ค้างคิวได้ · บัญชีที่ปิดใช้งานไม่รับ
  --   ฟังก์ชันอื่นทั้งหมดใช้ _mls_session_employee (ไม่รับ session ที่ถูกแทน) · test_62 ตรวจรายชื่อผู้เรียก
  select e.*
  from public.sessions s
  join public.employees e on e.id = s.employee_id
  where s.token::text = p_token        -- token เป็น uuid → cast เป็น text เทียบกับ p_token
    and coalesce(s.expires_at, now() + interval '1 hour') > now()
    and e.active
  limit 1;
$function$;

revoke all on function public._mls_queue_employee(text) from public, anon, authenticated;

-- ── 1) ตัวตรวจกลาง ──
CREATE OR REPLACE FUNCTION public._mls_session_employee(p_token text)
 RETURNS employees
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select e.*
  from public.sessions s
  join public.employees e on e.id = s.employee_id
  where s.token::text = p_token        -- token เป็น uuid → cast เป็น text เทียบกับ p_token
    and s.superseded_at is null          -- sec2 (#15): session ที่ถูกแทน / ถูกบังคับออก ไม่รับ (คิวออฟไลน์หน้าเครื่องใช้ _mls_queue_employee)
    and coalesce(s.expires_at, now() + interval '1 hour') > now()
    and e.active
  limit 1;
$function$;

-- ── 3) _require ──
CREATE OR REPLACE FUNCTION public._require(p_token uuid, p_min text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r text;
begin
  if p_token is null then raise exception 'unauthorized: ไม่มี session — กรุณาเข้าสู่ระบบใหม่'; end if;
  -- sec2 (#15): role อ่านสดจาก employees (ลดสิทธิ์มีผลทันที ไม่ต้องรอล็อกอินใหม่) · session ที่ถูกแทน / บัญชีปิด ไม่รับ
  select e.role into r
    from public.sessions s
    join public.employees e on e.id = s.employee_id
   where s.token = p_token and s.expires_at > now()
     and s.superseded_at is null
     and e.active;
  if r is null then raise exception 'unauthorized: session หมดอายุหรือไม่ถูกต้อง — กรุณาเข้าสู่ระบบใหม่'; end if;
  if public._rank(r) < public._rank(p_min) then
    raise exception 'forbidden: ต้องมีสิทธิ์ระดับ % ขึ้นไป', p_min;
  end if;
  return r;
end $function$;

-- ── 5) heartbeat / takeover / dead letter ──
CREATE OR REPLACE FUNCTION public.session_heartbeat(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- sec2 (#15): บัญชีปิดใช้งาน → disabled = true และ expired = true
--   (เว็บรุ่นแช่แข็ง go-live-sec-1 ไม่รู้จัก disabled แต่เห็น expired → เด้งไปหน้าล็อกอินเหมือนกัน)
declare v_super timestamptz; v_exp timestamptz; v_emp uuid; v_found boolean := false; v_dis boolean := false;
begin
  update public.sessions set last_seen = now()
   where token::text = p_token
   returning superseded_at, expires_at, employee_id into v_super, v_exp, v_emp;
  if found then
    v_found := true;
    v_dis := not coalesce((select e.active from public.employees e where e.id = v_emp), false);
  end if;
  return jsonb_build_object(
    'ok', true,
    'exists', v_found,
    'superseded', v_super is not null,
    'expired', v_found and ((v_exp is not null and v_exp <= now()) or v_dis),
    'disabled', v_dis
  );
end $function$;

CREATE OR REPLACE FUNCTION public.session_takeover(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; n int;
begin
  select s.employee_id into v_emp from public.sessions s
    join public.employees e on e.id = s.employee_id and e.active   -- sec2 (#15): บัญชีปิดใช้งาน takeover ไม่ได้
   where s.token = p_token and s.expires_at > now()
     and s.superseded_at is null;                                   -- ★ F3: token ที่ถูกเตะออก / ถูกแทน แล้ว takeover กลับไม่ได้
  if v_emp is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  -- ไม่ลบ: ตั้ง superseded_at แบบเดียวกับ _mls_single_session / authz_force_logout → เครื่องเดิมยังส่งงานที่ค้างคิว (ออฟไลน์) ได้ แล้วขึ้น "ถูกใช้ที่เครื่องอื่น"
  update public.sessions set superseded_at = now()
   where employee_id = v_emp and token <> p_token and superseded_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'removed', n);
end $function$;

CREATE OR REPLACE FUNCTION public.report_dead_letter(p_token text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp uuid; v_machine uuid; v_code text; v_mcode text; v_item jsonb; v_n int := 0;
begin
  select e.id, e.code, e.machine_id into v_emp, v_code, v_machine
    from public.sessions s join public.employees e on e.id = s.employee_id
   where s.token::text = p_token
     and coalesce(s.expires_at, now() + interval '1 hour') > now()
     and e.active                                  -- sec2 (#15): บัญชีปิดใช้งาน ไม่รับ (ถูกแทน ยังรับ เหมือนคิว)
   limit 1;
  if v_emp is null then raise exception 'unauthorized: invalid session'; end if;
  select code into v_mcode from public.machines where id = v_machine;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    insert into public.sync_dead_letter
      (qid, machine_id, machine_code, employee_id, actor_code, kind, qr, detail, reason, client_ts)
    values (
      v_item->>'qid', v_machine, v_mcode, v_emp, v_code,
      v_item->>'kind', v_item->>'qr', v_item->'detail', v_item->>'reason',
      case when v_item->>'client_ts' ~ '^\d+$'
           then to_timestamp((v_item->>'client_ts')::bigint / 1000.0) else null end
    )
    on conflict (qid) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'inserted', v_n);
end $function$;

-- ── 2) 12 ฟังก์ชันคิวออฟไลน์ → _mls_queue_employee ──
CREATE OR REPLACE FUNCTION public.record_assembly(p_token text, p_parent_qr text, p_child_qrs jsonb, p_operation_id uuid, p_client_id uuid DEFAULT NULL::uuid, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_parent_qty integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp public.employees; v_parent public.part_units; v_parent_pm uuid;
  v_ts timestamptz; v_qr text; v_child public.part_units;
  v_unit_ids uuid[] := '{}'; v_pm_ids uuid[] := '{}'; v_qtys int[] := '{}';
  v_elem jsonb; v_cqty int;
  v_over jsonb; v_complete boolean; v_added int;
  v_kind text; v_free boolean; v_cid uuid;
begin
  v_emp := public._mls_queue_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;

  select * into v_parent from public.part_units where qr_code = p_parent_qr limit 1;
  if v_parent.id is null then return jsonb_build_object('ok', false, 'reason', 'parent_not_found'); end if;
  v_parent_pm := v_parent.part_master_id;
  -- กัน double-count จาก 2 ธุรกรรมพร้อมกันบนเบอร์แม่เดียวกัน (TOCTOU ของ exists()-then-insert machine_record)
  --   ล็อกต่อเบอร์แม่ (advisory · ปลดเองจบ txn) — แนวเดียวกับหน้าเครื่อง (migration-station-concurrency)
  perform pg_advisory_xact_lock(hashtext('mls_assembly:' || v_parent.id::text));
  select kind into v_kind from public.part_master where id = v_parent_pm;
  -- ประกอบ (ซับ/แผง/อื่น ๆ) = อิสระ · แพ็ก (package) = เข้ม BOM เหมือนเดิม
  v_free := coalesce(v_kind, 'part') is distinct from 'package';

  -- แพ็กเข้ม: ต้องมี BOM/manifest ก่อน · ประกอบอิสระ: ไม่ต้องมี
  if not v_free and not exists (select 1 from public.bom_components where parent_pm_id = v_parent_pm) then
    return jsonb_build_object('ok', false, 'reason', 'no_bom');
  end if;

  v_ts := coalesce(p_recorded_at, now());
  if v_ts > now() + interval '5 minutes' or v_ts < now() - interval '30 days' then v_ts := now(); end if;

  -- ตรวจลูก "ที่สแกนรอบนี้" — element รับได้ทั้ง scalar "qr" (เดิม) และ object {qr,qty} (ใหม่)
  for v_elem in select value from jsonb_array_elements(coalesce(p_child_qrs, '[]'::jsonb)) loop
    if jsonb_typeof(v_elem) = 'object' then
      v_qr := v_elem->>'qr';
      -- ::numeric แล้ว floor — กันค่า "2.5"/ค่าแปลก throw (::int จะ error) · ถ้า cast ไม่ได้ ใช้ 1
      begin v_cqty := greatest(1, floor(coalesce(nullif(v_elem->>'qty','')::numeric, 1))::int);
      exception when others then v_cqty := 1; end;
    else
      v_qr := v_elem #>> '{}';   -- scalar jsonb string → text
      v_cqty := 1;
    end if;
    if not v_free then v_cqty := 1; end if;   -- แพ็ก (package): นับต่อดวงเสมอ (กัน qty>1 หลุดมาทำ BOM/completeness เพี้ยน)
    if v_qr is null or v_qr = '' then continue; end if;   -- ข้ามค่าว่าง

    select * into v_child from public.part_units where qr_code = v_qr limit 1;
    if v_child.id is null then return jsonb_build_object('ok', false, 'reason', 'child_not_found', 'qr', v_qr); end if;
    if v_child.id = any(v_unit_ids) then return jsonb_build_object('ok', false, 'reason', 'duplicate_child', 'qr', v_qr); end if;
    -- แพ็กเข้ม: ลูกต้องอยู่ใน BOM · ประกอบอิสระ: ข้าม (สแกนอะไรก็ได้)
    if not v_free and not exists (select 1 from public.bom_components b where b.parent_pm_id = v_parent_pm and b.child_pm_id = v_child.part_master_id) then
      return jsonb_build_object('ok', false, 'reason', 'not_in_bom', 'qr', v_qr);
    end if;
    if exists (select 1 from public.assembly_links al where al.child_unit_id = v_child.id and al.parent_unit_id = v_parent.id) then
      return jsonb_build_object('ok', false, 'reason', 'already_installed', 'qr', v_qr);
    end if;
    -- แพ็ก (per-unit): ลูกถูกใช้ในเบอร์อื่นแล้ว = บล็อก · ประกอบ/ซับ (นับจำนวนรวม): ใช้ซ้ำข้ามเบอร์ได้ (ข้ามเช็ก)
    if not v_free and exists (select 1 from public.assembly_links al where al.child_unit_id = v_child.id and al.parent_unit_id <> v_parent.id) then
      return jsonb_build_object('ok', false, 'reason', 'child_used', 'qr', v_qr);
    end if;
    -- ลูกที่ "เป็นของประกอบเอง" (มี BOM) → ต้องประกอบเสร็จ (finished) ก่อนถึงใส่ได้ (ทั้ง 2 โหมด — กันใส่ของยังไม่เสร็จ)
    if exists (select 1 from public.bom_components b2 where b2.parent_pm_id = v_child.part_master_id)
       and v_child.status is distinct from 'finished' then
      return jsonb_build_object('ok', false, 'reason', 'child_incomplete', 'qr', v_qr);
    end if;
    v_unit_ids := array_append(v_unit_ids, v_child.id);
    v_pm_ids := array_append(v_pm_ids, v_child.part_master_id);
    v_qtys := array_append(v_qtys, v_cqty);
  end loop;

  -- กันเกิน BOM (เฉพาะแพ็กเข้ม) · ประกอบอิสระ: ข้าม · (แพ็กสแกนทีละยูนิต qty=1 → นับจำนวนลิงก์ = จำนวนชิ้น)
  if not v_free then
    select jsonb_agg(x) into v_over from (
      select b.child_pm_id, b.qty,
        (select count(*) from public.assembly_links al where al.parent_unit_id = v_parent.id and al.child_pm_id = b.child_pm_id)
        + (select count(*) from unnest(v_pm_ids) pm where pm = b.child_pm_id) as total
      from public.bom_components b where b.parent_pm_id = v_parent_pm
    ) x where x.total > x.qty;
    if v_over is not null then
      return jsonb_build_object('ok', false, 'reason', 'over_bom', 'detail', v_over);
    end if;
  end if;

  -- เพิ่ม links รอบนี้ (idempotent ด้วย unique child_unit_id) · เก็บ qty (จำนวนลูกที่ใส่)
  insert into public.assembly_links (parent_unit_id, child_unit_id, child_pm_id, qty, machine_id, employee_id, recorded_at, client_id)
  select v_parent.id, u.uid, u.pm, u.q, v_emp.machine_id, v_emp.id, v_ts, p_client_id
    from unnest(v_unit_ids, v_pm_ids, v_qtys) as u(uid, pm, q)
  on conflict (parent_unit_id, child_unit_id) do nothing;   -- ลูกซ้ำในเบอร์แม่เดียวกันเท่านั้นที่ข้าม (ต่างเบอร์ = ใส่ได้)
  get diagnostics v_added = row_count;

  -- ครบหรือยัง: ประกอบอิสระ = ปิดเลยเมื่อกดยืนยัน · แพ็กเข้ม = ครบตาม BOM เป๊ะ
  if v_free then
    v_complete := true;
  else
    select not exists (
      select 1 from public.bom_components b
      where b.parent_pm_id = v_parent_pm
        and (select count(*) from public.assembly_links al where al.parent_unit_id = v_parent.id and al.child_pm_id = b.child_pm_id) <> b.qty
    ) into v_complete;
  end if;

  if v_complete then
    -- นับผลิต "ครั้งเดียวต่อเบอร์แม่" — เปิดมาแก้/เพิ่มลูกทีหลัง ไม่เพิ่มยอดซ้ำ (idempotent by parent)
    --   + กัน client_id ซ้ำ (retry/ออฟไลน์) · machine_records ไม่มี unique(client_id) ตรง ๆ เลยเช็ค exists เอง
    --   ★ quantity = p_parent_qty ("จำนวนที่จะทำ" ของเบอร์แม่ · ปกติ 1 · ซับใส่จำนวนได้)
    v_cid := coalesce(p_client_id, gen_random_uuid());
    if not exists (select 1 from public.machine_records where part_unit_id = v_parent.id and status = 'finished')
       and not exists (select 1 from public.machine_records where client_id = v_cid) then
      insert into public.machine_records
        (machine_id, operation_id, part_master_id, release_id, part_unit_id, quantity, weight, status, employee_id, recorded_at, client_id)
      values
        (v_emp.machine_id, p_operation_id, v_parent_pm, v_parent.release_id, v_parent.id, greatest(1, coalesce(p_parent_qty, 1)), v_parent.weight, 'finished', v_emp.id, v_ts, v_cid);
    end if;
    update public.part_units set status = 'finished' where id = v_parent.id and status is distinct from 'finished';
  else
    update public.part_units set status = 'in_progress' where id = v_parent.id and status = 'released';
  end if;

  return jsonb_build_object('ok', true, 'complete', v_complete, 'added', v_added,
    'remaining', (select coalesce(jsonb_agg(jsonb_build_object('child_pm_id', b.child_pm_id, 'need', b.qty,
       'got', (select count(*) from public.assembly_links al where al.parent_unit_id = v_parent.id and al.child_pm_id = b.child_pm_id))), '[]'::jsonb)
       from public.bom_components b where b.parent_pm_id = v_parent_pm));
end $function$;

CREATE OR REPLACE FUNCTION public.record_assembly_batch(p_token text, p_parent_qr text, p_parent_qty integer, p_children jsonb, p_operation_id uuid DEFAULT NULL::uuid, p_client_id uuid DEFAULT NULL::uuid, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_partial boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_emp := public._mls_queue_employee(p_token);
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

CREATE OR REPLACE FUNCTION public.record_machine_work(p_token text, p_qr text, p_quantity integer, p_material_length numeric, p_process_seconds integer, p_status text, p_client_id uuid DEFAULT NULL::uuid, p_recorded_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_operation_id uuid DEFAULT NULL::uuid, p_queued boolean DEFAULT false)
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
  v_emp := public._mls_queue_employee(p_token);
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
  v_emp := public._mls_queue_employee(p_token::text);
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
  -- ไม่มี client_id → เรียกตรง (ตัวจริงตรวจตั๋ว / กฎครบ)
  if p_client_id is null then
    return public.record_scan_by_qr(p_token, p_qr);
  end if;
  -- ★ ไฟล์ 46: ตรวจตั๋ว + บัญชีเปิดใช้ก่อน — เดิมคืนผลที่จำไว้ให้ใครก็ได้ที่รู้ client_id
  if (public._mls_queue_employee(p_token::text)).id is null then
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
$function$;

CREATE OR REPLACE FUNCTION public.machine_ready(p_token text, p_machine_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp public.employees; v_row public.machine_downtime;
begin
  v_emp := public._mls_queue_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if not public._mls_can_machine(v_emp, p_machine_id) then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  update public.machine_downtime set ended_at = now()
   where machine_id = p_machine_id and ended_at is null
  returning * into v_row;
  if v_row.id is null then return jsonb_build_object('ok', true, 'closed', false); end if;
  return jsonb_build_object('ok', true, 'closed', true, 'id', v_row.id,
    'minutes', round(extract(epoch from (v_row.ended_at - v_row.started_at)) / 60.0));
end; $function$;

CREATE OR REPLACE FUNCTION public.machine_ready_at(p_token text, p_machine_id uuid, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp public.employees; v_row public.machine_downtime; v_at timestamptz;
begin
  v_emp := public._mls_queue_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if not public._mls_can_machine(v_emp, p_machine_id) then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if p_client_id is not null then
    select * into v_row from public.machine_downtime where ready_client_id = p_client_id;
    if v_row.id is not null then
      return jsonb_build_object('ok', true, 'closed', true, 'id', v_row.id, 'deduped', true,
        'minutes', round(extract(epoch from (v_row.ended_at - v_row.started_at)) / 60.0));
    end if;
  end if;
  v_at := public._mls_client_time(p_at);
  update public.machine_downtime set ended_at = greatest(started_at, v_at), ready_client_id = p_client_id
   where machine_id = p_machine_id and ended_at is null
  returning * into v_row;
  if v_row.id is null then return jsonb_build_object('ok', true, 'closed', false); end if;
  return jsonb_build_object('ok', true, 'closed', true, 'id', v_row.id,
    'minutes', round(extract(epoch from (v_row.ended_at - v_row.started_at)) / 60.0));
end; $function$;

CREATE OR REPLACE FUNCTION public.report_machine_stop(p_token text, p_machine_id uuid, p_reason text, p_note text DEFAULT NULL::text, p_operation_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp public.employees; v_row public.machine_downtime;
begin
  v_emp := public._mls_queue_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if p_machine_id is null or coalesce(btrim(p_reason),'') = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;
  if not public._mls_can_machine(v_emp, p_machine_id) then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  select * into v_row from public.machine_downtime where machine_id = p_machine_id and ended_at is null limit 1;
  if v_row.id is not null then
    return jsonb_build_object('ok', true, 'id', v_row.id, 'started_at', v_row.started_at, 'reason', v_row.reason, 'existing', true);
  end if;
  insert into public.machine_downtime (machine_id, operation_id, employee_id, reason, note)
    values (p_machine_id, p_operation_id, v_emp.id, btrim(p_reason), nullif(btrim(p_note),''))
  returning * into v_row;
  return jsonb_build_object('ok', true, 'id', v_row.id, 'started_at', v_row.started_at, 'reason', v_row.reason);
exception when unique_violation then
  select * into v_row from public.machine_downtime where machine_id = p_machine_id and ended_at is null limit 1;
  return jsonb_build_object('ok', true, 'id', v_row.id, 'started_at', v_row.started_at, 'reason', v_row.reason, 'existing', true);
end; $function$;

CREATE OR REPLACE FUNCTION public.report_machine_stop_at(p_token text, p_machine_id uuid, p_reason text, p_note text DEFAULT NULL::text, p_operation_id uuid DEFAULT NULL::uuid, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp public.employees; v_row public.machine_downtime; v_at timestamptz; v_last timestamptz; v_op uuid;
begin
  v_emp := public._mls_queue_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if p_machine_id is null or coalesce(btrim(p_reason), '') = '' then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end if;
  if not public._mls_can_machine(v_emp, p_machine_id) then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  if p_client_id is not null then
    select * into v_row from public.machine_downtime where client_id = p_client_id;
    if v_row.id is not null then
      return jsonb_build_object('ok', true, 'id', v_row.id, 'started_at', v_row.started_at, 'reason', v_row.reason, 'deduped', true);
    end if;
  end if;
  select * into v_row from public.machine_downtime where machine_id = p_machine_id and ended_at is null limit 1;
  if v_row.id is not null then
    return jsonb_build_object('ok', true, 'id', v_row.id, 'started_at', v_row.started_at, 'reason', v_row.reason, 'existing', true);
  end if;
  v_at := public._mls_client_time(p_at);
  -- ไม่ให้ทับช่วงหยุดก่อนหน้า (คิวออฟไลน์ที่มาช้า)
  select max(ended_at) into v_last from public.machine_downtime where machine_id = p_machine_id and ended_at is not null;
  if v_last is not null and v_at < v_last then v_at := v_last; end if;
  select id into v_op from public.operations where id = p_operation_id;
  insert into public.machine_downtime (machine_id, operation_id, employee_id, reason, note, started_at, client_id, source)
    values (p_machine_id, v_op, v_emp.id, left(btrim(p_reason), 200), nullif(left(btrim(coalesce(p_note, '')), 1000), ''), v_at, p_client_id,
            case when p_at is not null and abs(extract(epoch from (now() - p_at))) > 90 then 'offline' else 'station' end)
  returning * into v_row;
  return jsonb_build_object('ok', true, 'id', v_row.id, 'started_at', v_row.started_at, 'reason', v_row.reason);
exception when unique_violation then
  select * into v_row from public.machine_downtime
   where (p_client_id is not null and client_id = p_client_id) or (machine_id = p_machine_id and ended_at is null)
   order by (client_id is not distinct from p_client_id) desc limit 1;
  return jsonb_build_object('ok', true, 'id', v_row.id, 'started_at', v_row.started_at, 'reason', v_row.reason, 'existing', true);
end; $function$;

CREATE OR REPLACE FUNCTION public.set_scan_slow_reason(p_token text, p_record_id uuid, p_reason text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp public.employees; v_n int; v_mid uuid;
begin
  v_emp := public._mls_queue_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if p_record_id is null then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end if;
  select machine_id into v_mid from public.machine_records where id = p_record_id;
  if not found then return jsonb_build_object('ok', true, 'updated', 0); end if;
  if not public._mls_can_machine(v_emp, v_mid) then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  update public.machine_records
     set slow_reason = nullif(btrim(p_reason),''), slow_note = nullif(btrim(p_note),'')
   where id = p_record_id;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'updated', v_n);
end; $function$;

CREATE OR REPLACE FUNCTION public.set_scan_slow_reason_by_client(p_token text, p_client_id uuid, p_reason text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp public.employees; v_id uuid; v_mid uuid;
begin
  v_emp := public._mls_queue_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if p_client_id is null then return jsonb_build_object('ok', false, 'reason', 'bad_input'); end if;
  select id, machine_id into v_id, v_mid from public.machine_records where client_id = p_client_id;
  if v_id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;   -- งานยังไม่ซิงค์ → ลองใหม่ทีหลัง
  if not public._mls_can_machine(v_emp, v_mid) then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  update public.machine_records
     set slow_reason = nullif(left(btrim(coalesce(p_reason, '')), 200), ''), slow_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '')
   where id = v_id;
  return jsonb_build_object('ok', true, 'updated', 1, 'id', v_id);
end; $function$;

CREATE OR REPLACE FUNCTION public.station_job_set(p_token text, p_release_id uuid, p_part_unit_id uuid DEFAULT NULL::uuid, p_operation_ids uuid[] DEFAULT NULL::uuid[], p_started_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp   public.employees;
  v_rel   public.releases;
  v_unit  uuid;
  v_start timestamptz := coalesce(p_started_at, now());
  v_ops   uuid[];
begin
  v_emp := public._mls_queue_employee(p_token);
  if v_emp.id is null then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;

  -- เก็บกวาดงานค้างเก่ามาก (เครื่องดับ/ลืมกด) ทั้งตาราง — ถูกมาก (แถวน้อย)
  delete from public.machine_active_jobs where started_at < now() - interval '2 days';

  if p_release_id is null then
    delete from public.machine_active_jobs where employee_id = v_emp.id;
    return jsonb_build_object('ok', true, 'state', 'cleared');
  end if;

  if v_emp.machine_id is null then return jsonb_build_object('ok', false, 'reason', 'no_machine'); end if;
  select * into v_rel from public.releases where id = p_release_id;
  if v_rel.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  -- ป้ายต้องอยู่ใน release นี้ (ไม่ตรง = ไม่เก็บป้าย แต่ยังตั้งงานได้)
  select id into v_unit from public.part_units where id = p_part_unit_id and release_id = p_release_id;

  -- กันนาฬิกาเครื่องเพี้ยน (กติกาเดียวกับ record_machine_work)
  if v_start > now() + interval '5 minutes' or v_start < now() - interval '30 days' then
    v_start := now();
  end if;

  -- ข้อความมาช้า: งานนี้กด OK ไปแล้ว (มีบันทึกหลังเวลาเริ่ม) → ไม่ตั้งซ้ำ
  if exists (select 1 from public.machine_records mr
              where mr.release_id = p_release_id and mr.employee_id = v_emp.id
                and mr.recorded_at >= v_start) then
    delete from public.machine_active_jobs where employee_id = v_emp.id and release_id = p_release_id and started_at <= v_start;
    return jsonb_build_object('ok', true, 'state', 'stale');
  end if;

  select coalesce(array_agg(x order by o), '{}') into v_ops
    from unnest(coalesce(p_operation_ids, '{}'::uuid[])) with ordinality as t(x, o)
   where x is not null;

  insert into public.machine_active_jobs
    (employee_id, machine_id, release_id, part_unit_id, part_master_id, operation_ids, started_at, updated_at)
  values
    (v_emp.id, v_emp.machine_id, p_release_id, v_unit, v_rel.part_master_id, v_ops, v_start, now())
  on conflict (employee_id) do update set
    machine_id = excluded.machine_id, release_id = excluded.release_id, part_unit_id = excluded.part_unit_id,
    part_master_id = excluded.part_master_id, operation_ids = excluded.operation_ids,
    started_at = excluded.started_at, updated_at = now();
  return jsonb_build_object('ok', true, 'state', 'set', 'started_at', v_start);
end; $function$;

-- ── 4) ปิดบัญชี = ตัด session + ลบตั๋ว ──
CREATE OR REPLACE FUNCTION public._mls_employee_disabled_cut()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- sec2 (#15): ปิดใช้งานบัญชี (ทุกทาง: set_employee_active · upsert_employee · กู้ backup · SQL มือ)
--   → ตัด session ทุกตัวของคนนั้นทันที (ถูกแทน + หมดอายุ แบบไฟล์ 43) + ลบตั๋วอัปโหลดที่ยังค้าง
--   เปิดบัญชีคืน: session เดิมไม่ฟื้น ต้องล็อกอินใหม่
begin
  if coalesce(old.active, true) and new.active is not true then
    delete from public.upload_tickets where employee_id = new.id;
    update public.sessions
       set superseded_at = coalesce(superseded_at, now()),
           expires_at = least(coalesce(expires_at, now()), now())
     where employee_id = new.id
       and (superseded_at is null or coalesce(expires_at, now() + interval '1 hour') > now());
  end if;
  return null;
end
$function$;

revoke all on function public._mls_employee_disabled_cut() from public, anon, authenticated;
drop trigger if exists employees_disabled_cut on public.employees;
create trigger employees_disabled_cut
  after update of active on public.employees
  for each row execute function public._mls_employee_disabled_cut();

-- ── 6) ครั้งแรก: บัญชีที่ปิดอยู่แล้ว ──
do $$
declare n_s int; n_t int;
begin
  delete from public.upload_tickets t using public.employees e where e.id = t.employee_id and e.active is not true;
  get diagnostics n_t = row_count;
  update public.sessions s
     set superseded_at = coalesce(s.superseded_at, now()),
         expires_at = least(coalesce(s.expires_at, now()), now())
    from public.employees e
   where e.id = s.employee_id and e.active is not true
     and (s.superseded_at is null or coalesce(s.expires_at, now() + interval '1 hour') > now());
  get diagnostics n_s = row_count;
  raise notice 'sec2: ตัด session ของบัญชีที่ปิดอยู่แล้ว % รายการ · ลบตั๋วอัปโหลด % รายการ', n_s, n_t;
end $$;

notify pgrst, 'reload schema';
commit;

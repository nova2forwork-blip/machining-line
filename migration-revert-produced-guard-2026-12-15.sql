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

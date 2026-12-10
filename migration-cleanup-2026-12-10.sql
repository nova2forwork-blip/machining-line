-- migration-cleanup-2026-12-10.sql
-- ★ 2026-12-10 (ผู้ใช้ตัดสิน) รันหลัง migration-name-reuse-2026-12-10.sql / migration-lot-trash-2026-12-10.sql
--   1) ล้างประวัติ Modify ที่ค้างจากโปรเจคที่ลบไปก่อนมีการล้างตามหลังลบโปรเจค (ไม่มีโปรเจคแล้ว = ไม่มีใครเห็น / ใช้)
--      ใช้ช่องทางเดียวกับ authz_delete_project: mls.relmod_purge = id โปรเจค และโปรเจคนั้นต้องไม่มีอยู่แล้ว (_relmod_purging)
--   2) เอาบั้งออกจากตู้ / ชิปจนหมด → ล้างขนาดตู้ (container_size) และที่โหลด (shipment_site) / วันที่ (container_shipment) ของชิปนั้น
--      เดิมค้างอยู่ ใส่บั้งใหม่ตู้เลขเดิม / ชิปเดิม แล้วได้ขนาด / วันส่ง / ไซต์ เก่ามาเอง (SIM5 / SIM6)
--      ล้างเฉพาะตอน "บั้งสุดท้ายออก" — ตั้งขนาด / วันที่ไว้ก่อนใส่บั้ง ยังทำได้เหมือนเดิม
--   รันซ้ำได้ (รอบสองไม่เจออะไรให้ลบ) · เว็บที่ยังไม่มีระบบ Modify = ข้าม

do $$
declare v_prj uuid; v_n int := 0;
begin
  if to_regclass('public.release_modifications') is null then return; end if;
  for v_prj in
    select distinct m.project_id from public.release_modifications m
     where m.project_id is not null and not exists (select 1 from public.projects p where p.id = m.project_id)
  loop
    perform set_config('mls.relmod_purge', v_prj::text, true);
    if to_regclass('public.release_cancelled_qr') is not null then
      delete from public.release_cancelled_qr q where q.mod_id in (select m.id from public.release_modifications m where m.project_id = v_prj);
    end if;
    if to_regclass('public.release_mod_date_log') is not null then
      delete from public.release_mod_date_log d where d.mod_id in (select m.id from public.release_modifications m where m.project_id = v_prj);
    end if;
    if to_regclass('public.release_mod_reverts') is not null then
      delete from public.release_mod_reverts rv where rv.project_id = v_prj;
    end if;
    delete from public.release_modification_items i where i.mod_id in (select m.id from public.release_modifications m where m.project_id = v_prj);
    delete from public.release_modifications m where m.project_id = v_prj;
    v_n := v_n + 1;
  end loop;
  perform set_config('mls.relmod_purge', '', true);
  raise notice 'ล้างประวัติ Modify ของโปรเจคที่ลบแล้ว % โปรเจค', v_n;
end $$;

-- ── 2) ตู้ / ชิปว่างแล้ว → ล้างค่าที่จำไว้ ─────────────────────────────────────
create or replace function public._cntr_empty_cleanup()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare k_old text; k_new text;
begin
  -- ตู้: บั้งนี้ออกจากตู้เดิม (ลบ / ย้ายตู้) และตู้เดิมไม่เหลือบั้งแล้ว
  k_old := upper(regexp_replace(coalesce(old.container_no, ''), '\s+', '', 'g'));
  k_new := case when tg_op = 'UPDATE' then upper(regexp_replace(coalesce(new.container_no, ''), '\s+', '', 'g')) else null end;
  if k_old <> '' and k_old is distinct from k_new
     and not exists (select 1 from public.container_plan c where c.project_id = old.project_id
                      and upper(regexp_replace(c.container_no, '\s+', '', 'g')) = k_old) then
    -- ★ เปลี่ยนชื่อตู้ (บั้งย้ายไปชื่อใหม่ที่ยังไม่มีขนาด) = ขนาดตามไปด้วย · อื่น ๆ = ล้าง
    if k_new <> '' and length(k_new) <= 40 and not exists (select 1 from public.container_size z where z.project_id = old.project_id and upper(regexp_replace(z.container_no, '\s+', '', 'g')) = k_new) then
      update public.container_size z set container_no = new.container_no where z.project_id = old.project_id and upper(regexp_replace(z.container_no, '\s+', '', 'g')) = k_old;
    else
      delete from public.container_size z where z.project_id = old.project_id and upper(regexp_replace(z.container_no, '\s+', '', 'g')) = k_old;
    end if;
  end if;
  -- ชิป: บั้งนี้ออกจากชิปเดิม และชิปเดิมไม่เหลือบั้งแล้ว
  k_old := upper(regexp_replace(coalesce(old.shipment, ''), '\s+', '', 'g'));
  k_new := case when tg_op = 'UPDATE' then upper(regexp_replace(coalesce(new.shipment, ''), '\s+', '', 'g')) else null end;
  if k_old <> '' and k_old is distinct from k_new
     and not exists (select 1 from public.container_plan c where c.project_id = old.project_id
                      and upper(regexp_replace(c.shipment, '\s+', '', 'g')) = k_old) then
    -- ★ เปลี่ยนชื่อชิป = ไซต์ / วันส่งตามไปด้วย (ถ้าชื่อใหม่ยังไม่มีค่า) · อื่น ๆ = ล้าง
    if to_regclass('public.shipment_site') is not null then
      if k_new <> '' and length(k_new) <= 40 and not exists (select 1 from public.shipment_site z where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_new) then
        update public.shipment_site z set shipment = new.shipment where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_old;
      else
        delete from public.shipment_site z where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_old;
      end if;
    end if;
    if k_new <> '' and length(k_new) <= 40 and not exists (select 1 from public.container_shipment z where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_new) then
      update public.container_shipment z set shipment = new.shipment where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_old;
    else
      delete from public.container_shipment z where z.project_id = old.project_id and upper(regexp_replace(z.shipment, '\s+', '', 'g')) = k_old;
    end if;
  end if;
  return null;
end $$;
revoke all on function public._cntr_empty_cleanup() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.container_plan') is null or to_regclass('public.container_size') is null then return; end if;
  drop trigger if exists trg_cntr_empty_cleanup on public.container_plan;
  -- ตรวจตอนจบการบันทึก (deferred) — ลบบั้งสุดท้ายแล้วใส่บั้งใหม่ตู้ / ชิปเดิมในการบันทึกเดียวกัน = ค่าเดิมยังอยู่
  create constraint trigger trg_cntr_empty_cleanup after delete or update of container_no, shipment on public.container_plan
    deferrable initially deferred for each row execute function public._cntr_empty_cleanup();
end $$;

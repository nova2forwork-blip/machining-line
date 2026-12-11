-- ════════════════════════════════════════════════════════════════════
-- 2026-12-11  ใบหลัก (release_plans) ถูกแก้ → updated_at ขยับเองเสมอ
--   เบราว์เซอร์เก็บสำเนาใบหลักไว้ (IndexedDB) แล้วโหลดใหม่เฉพาะใบที่ updated_at เปลี่ยน
--   ถ้าแก้ plan / status โดยไม่แตะ updated_at (สคริปต์แก้ข้อมูล / migration) เครื่องที่เคยเปิดจะเห็นของเก่าแม้กด F5
--   → trigger: เนื้อใบหรือสถานะเปลี่ยน แต่ updated_at ไม่ได้ถูกตั้ง = ตั้งเป็น now() ให้ (RPC ที่ตั้งเองอยู่แล้วไม่กระทบ)
--   รันซ้ำได้ · ไม่ลบข้อมูล
-- ════════════════════════════════════════════════════════════════════
create or replace function public._release_plans_touch()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.updated_at is not distinct from old.updated_at
     and (new.plan is distinct from old.plan or new.status is distinct from old.status or new.release_order is distinct from old.release_order) then
    new.updated_at := now();
  end if;
  return new;
end; $function$;

drop trigger if exists release_plans_touch on public.release_plans;
create trigger release_plans_touch before update on public.release_plans
  for each row execute function public._release_plans_touch();

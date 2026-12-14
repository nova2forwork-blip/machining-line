-- ═══════════════════════════════════════════════════════════════════════════════
-- go-live-local-storage.sql — policy ของ Storage ที่เว็บ Cloud มีอยู่ แต่ไม่อยู่ใน dump (2026-12-14)
-- ใช้กับเครื่อง local ที่กู้จาก dump ของ Cloud: กู้ dump → ไฟล์นี้ → go-live-1 → go-live-2 → go-live-sec
--   (pg_dump / supabase db dump ไม่รวม policy ของ schema storage · เดิมสร้างด้วยมือบน Cloud ไม่มีในไฟล์ migration)
-- ไม่มีไฟล์นี้ = อัปรูปแพ็ก (packing-photos) จากหน้าเครื่องไม่ได้
-- เนื้อหาตรงกับผล pg_policies บน Cloud วันที่ 14 ธ.ค. · รันซ้ำได้ · transaction เดียว
-- ═══════════════════════════════════════════════════════════════════════════════
begin;

do $$ begin
  if to_regprocedure('public._upload_ticket_ok(text,text)') is null then
    raise exception 'ยังไม่มีฟังก์ชัน _upload_ticket_ok — ฐานนี้ไม่ได้กู้จาก dump ของ Cloud';
  end if;
end $$;

insert into storage.buckets (id, name, public) values ('packing-photos', 'packing-photos', true)
on conflict (id) do nothing;

-- packing-photos: anon อ่าน / อัปได้ (bucket public) แต่ policy restrictive ด้านล่างบีบ: ลบไม่ได้ · เขียนทับไม่ได้ · อัปต้องมีตั๋ว
drop policy if exists packing_photos_anon_all on storage.objects;
create policy packing_photos_anon_all on storage.objects as permissive for all to anon
  using (bucket_id = 'packing-photos') with check (bucket_id = 'packing-photos');

drop policy if exists "mls packing no delete" on storage.objects;
create policy "mls packing no delete" on storage.objects as restrictive for delete to anon, authenticated
  using (bucket_id <> 'packing-photos');

drop policy if exists "mls packing no update" on storage.objects;
create policy "mls packing no update" on storage.objects as restrictive for update to anon, authenticated
  using (bucket_id <> 'packing-photos');

drop policy if exists "mls packing ticket insert" on storage.objects;
create policy "mls packing ticket insert" on storage.objects as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'packing-photos' or public._upload_ticket_ok(bucket_id, name));

commit;

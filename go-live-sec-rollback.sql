-- go-live-sec-rollback.sql — ถอย go-live-sec.sql (ใช้เมื่อถอยเว็บกลับไป c37dc79 / tag go-live-2 เท่านั้น)
-- เว็บ c37dc79 ไม่แนบตั๋ว → ถ้าถอยเว็บแต่ไม่รันไฟล์นี้ จะดู / อัปโหลด / ลบไฟล์แบบไม่ได้
-- ถ้าถอยเว็บไปชุด 1 (fc4ca9a) ก็รันไฟล์นี้เหมือนกัน
-- ผลหลังรัน: release-pdfs กลับไปเปิดให้ anon ทำได้ทุกอย่างเหมือนหลังชุด 2 (ช่องโหว่กลับมา) — รีบขึ้น go-live-sec ใหม่
-- ไม่แตะไฟล์ / แถวข้อมูล · ตาราง upload_tickets คงปิดไว้ (เว็บ c37dc79 ไม่ได้อ่านตรง) · รันซ้ำได้
begin;
drop policy if exists "mls release-pdfs need ticket" on storage.objects;
update storage.buckets set allowed_mime_types = null, file_size_limit = null where id = 'release-pdfs';
drop function if exists public._release_pdf_ticket_ok();
drop function if exists public.release_pdf_ticket(text);
commit;

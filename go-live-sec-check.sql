-- go-live-sec-check.sql — ตรวจหลังรัน go-live-sec.sql (อ่านอย่างเดียว · ไม่แก้อะไร)
-- ผลที่ต้องได้: แถวสุดท้าย "✓ ครบ 8/8" · ถ้ามี ✗ ให้ดูแถวนั้น
with c(n, name, ok) as (values
  (1, 'bucket release-pdfs ไม่ public',
     exists (select 1 from storage.buckets where id = 'release-pdfs' and not public)),
  (2, 'bucket รับเฉพาะ application/pdf',
     exists (select 1 from storage.buckets where id = 'release-pdfs' and allowed_mime_types = array['application/pdf'])),
  (3, 'bucket จำกัดไฟล์ละ 50 MB',
     exists (select 1 from storage.buckets where id = 'release-pdfs' and file_size_limit = 52428800)),
  (4, 'policy restrictive "mls release-pdfs need ticket" (ทุกคำสั่ง)',
     exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
              and policyname = 'mls release-pdfs need ticket' and permissive = 'RESTRICTIVE' and cmd = 'ALL'
              and qual like '%_release_pdf_ticket_ok()%' and with_check like '%_release_pdf_ticket_ok()%')),
  (5, 'ฟังก์ชันออกตั๋ว release_pdf_ticket(text) — security definer, anon เรียกได้',
     exists (select 1 from pg_proc where oid = to_regprocedure('public.release_pdf_ticket(text)') and prosecdef)
     and has_function_privilege('anon', 'public.release_pdf_ticket(text)', 'execute')),
  (6, 'ฟังก์ชันตรวจตั๋ว _release_pdf_ticket_ok() — security definer',
     exists (select 1 from pg_proc where oid = to_regprocedure('public._release_pdf_ticket_ok()') and prosecdef)),
  (7, 'ตาราง upload_tickets: anon / authenticated ไม่มีสิทธิ์ตรงเลย',
     not has_table_privilege('anon', 'public.upload_tickets', 'select,insert,update,delete')
     and not has_table_privilege('authenticated', 'public.upload_tickets', 'select,insert,update,delete')),
  (8, 'ตาราง upload_tickets เปิด RLS',
     (select relrowsecurity from pg_class where oid = 'public.upload_tickets'::regclass))
)
select n, case when ok then '✓' else '✗' end as ok, name from c
union all
select 99, case when bool_and(ok) then '✓ ครบ ' else '✗ ไม่ครบ ' end || count(*) filter (where ok) || '/' || count(*), 'สรุป' from c
order by 1;

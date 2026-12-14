-- go-live-anon-check.sql — ตรวจสิทธิ์ของ anon (คนที่ถือ anon key ซึ่งอยู่ในโค้ดเว็บ = ใครก็ได้ที่เปิดเว็บ) · อ่านอย่างเดียว
-- ใช้: npm run rehearse (ด่าน anon บนสำเนาข้อมูลจริงหลังชุด 1+2+sec) · รันใน Supabase SQL Editor ของเว็บจริงได้
-- ห้ามเชื่อผลจากฐาน dev ในเครื่อง: ฐานในเครื่องให้ anon สิทธิ์เต็มทุกตาราง (default privileges) → ตกเกือบทุกข้อเป็นปกติ
-- แถวแรก = สรุป ("✓ ครบ N/N") · แถวที่ ✗ บอกว่าเจออะไร (ชื่อตาราง / bucket / ฟังก์ชัน — ไม่มีเนื้อข้อมูล)
-- รายการที่ยอมไว้ (รู้แล้ว รอแก้หลังขึ้นจริง — "ช่องโหว่ 2" 2026-12-14): ตาราง 11 ตัวที่จอ TV / หน้าเครื่องอ่านตรง
--   เพิ่มตารางใหม่ที่ anon อ่านได้ = ตกทันที (ต้องตัดสินก่อนว่าจำเป็นไหม)
with
pub as (
  select c.oid, c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')),
anon_pol as (   -- policy ที่ใช้กับ anon (anon / public) แยกตามตาราง + คำสั่ง
  select tablename, cmd, permissive from pg_policies
  where schemaname = 'public' and roles && array['anon', 'public']::name[]),
readable as (   -- อ่านได้จริง = มีสิทธิ์อย่างน้อย 1 คอลัมน์ และ (ปิด RLS หรือมี policy SELECT/ALL ให้ anon)
  select p.relname from pub p
  where has_any_column_privilege('anon', p.oid, 'select')
    and (not p.relrowsecurity or exists (select 1 from anon_pol a where a.tablename = p.relname and a.cmd in ('SELECT', 'ALL') and a.permissive = 'PERMISSIVE'))),
writable as (
  select p.relname from pub p
  where has_table_privilege('anon', p.oid, 'insert,update,delete')
    and (not p.relrowsecurity or exists (select 1 from anon_pol a where a.tablename = p.relname and a.cmd <> 'SELECT' and a.permissive = 'PERMISSIVE'))),
secret_cols as (
  select p.relname || '.' || a.attname as col from pub p join pg_attribute a on a.attrelid = p.oid and a.attnum > 0 and not a.attisdropped
  where a.attname ~* '(pass|token|secret|hash|pin$|pin_)' and has_column_privilege('anon', p.oid, a.attnum, 'select')
    and p.relname in (select relname from readable)),
bad_fn as (     -- anon เรียกได้ · security definer · มีคำสั่งเขียน · ไม่ตรวจ token (ไม่นับ trigger)
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f' and p.prosecdef and p.prorettype <> 'trigger'::regtype
    and has_function_privilege('anon', p.oid, 'execute')
    and p.prosrc ~* '\m(insert\s+into|update\s+[a-z_."]+\s+set|delete\s+from)\M'
    and p.prosrc !~* '_mls_require|_mls_session|authz_|p_token'
    and p.proname not in ('verify_login')),   -- ล็อกอิน: นับรหัสผิด (login_attempts) ก่อนมี token เป็นปกติ
c(n, name, ok, detail) as (
  select 1, 'ตารางที่ anon อ่านได้ ไม่เกินรายการที่ยอมไว้ (11 ตาราง)',
    not exists (select 1 from readable where relname not in ('departments', 'employees', 'machine_operations', 'machine_records',
      'machines', 'operations', 'part_master', 'part_units', 'projects', 'releases', 'scan_logs')),
    (select string_agg(relname, ', ') from readable where relname not in ('departments', 'employees', 'machine_operations', 'machine_records',
      'machines', 'operations', 'part_master', 'part_units', 'projects', 'releases', 'scan_logs'))
  union all
  select 2, 'anon อ่านคอลัมน์รหัสผ่าน / token / hash ไม่ได้', not exists (select 1 from secret_cols), (select string_agg(col, ', ') from secret_cols)
  union all
  select 3, 'anon เขียนตารางตรงไม่ได้ (ต้องผ่าน RPC ที่ตรวจ token)', not exists (select 1 from writable), (select string_agg(relname, ', ') from writable)
  union all
  select 4, 'ตาราง public เปิด RLS ครบ', not exists (select 1 from pub where not relrowsecurity), (select string_agg(relname, ', ') from pub where not relrowsecurity)
  union all
  select 5, 'ตาราง sessions / upload_tickets / login_attempts: anon ไม่มีสิทธิ์อ่าน',
    not exists (select 1 from pub where relname in ('sessions', 'upload_tickets', 'login_attempts') and has_any_column_privilege('anon', oid, 'select')),
    (select string_agg(relname, ', ') from pub where relname in ('sessions', 'upload_tickets', 'login_attempts') and has_any_column_privilege('anon', oid, 'select'))
  union all
  select 6, 'bucket ที่เป็น public มีแค่ packing-photos', not exists (select 1 from storage.buckets where public and id <> 'packing-photos'),
    (select string_agg(id, ', ') from storage.buckets where public and id <> 'packing-photos')
  union all
  select 7, 'release-pdfs ล็อกด้วยตั๋ว (policy restrictive ทุกคำสั่ง · go-live-sec)',
    not exists (select 1 from storage.buckets where id = 'release-pdfs')
    or exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and permissive = 'RESTRICTIVE'
                and cmd = 'ALL' and qual like '%_release_pdf_ticket_ok()%' and with_check like '%_release_pdf_ticket_ok()%'),
    null
  union all
  select 8, 'bucket อื่น (ไม่ใช่ packing-photos / release-pdfs) ไม่มี policy ให้ anon',
    not exists (select 1 from storage.buckets b where b.id not in ('packing-photos', 'release-pdfs') and exists (
      select 1 from pg_policies p where p.schemaname = 'storage' and p.tablename = 'objects' and p.permissive = 'PERMISSIVE'
        and p.roles && array['anon', 'public']::name[] and coalesce(p.qual, '') || coalesce(p.with_check, '') like '%' || b.id || '%')),
    null
  union all
  select 9, 'ฟังก์ชันที่ anon เรียกได้และเขียนข้อมูล ต้องตรวจ token', not exists (select 1 from bad_fn), (select string_agg(proname, ', ') from bad_fn)
  union all   -- ★ 2026-12-14 packing-photos เปิดให้ anon (policy ALL) → ต้องมี policy RESTRICTIVE "mls packing" กันลบ / เขียนทับ / อัปโดยไม่มีตั๋ว
  select 10, 'packing-photos: anon ลบ / เขียนทับไม่ได้ · อัปโหลดต้องมีตั๋ว (policy restrictive "mls packing")',
    not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and permissive = 'PERMISSIVE'
                and roles && array['anon', 'public']::name[] and coalesce(qual, '') || coalesce(with_check, '') like '%packing-photos%')
    or (select count(distinct cmd) = 3 from pg_policies where schemaname = 'storage' and tablename = 'objects' and permissive = 'RESTRICTIVE'
          and roles && array['anon']::name[] and (
            (cmd in ('DELETE', 'UPDATE') and qual like '%<> ''packing-photos''%')
            or (cmd = 'INSERT' and with_check like '%<> ''packing-photos''%' and with_check like '%_upload_ticket_ok(%'))),
    (select string_agg(cmd, ', ') from (values ('DELETE'), ('UPDATE'), ('INSERT')) v(cmd) where not exists (
      select 1 from pg_policies p where p.schemaname = 'storage' and p.tablename = 'objects' and p.permissive = 'RESTRICTIVE' and p.cmd = v.cmd
        and p.roles && array['anon']::name[] and coalesce(p.qual, p.with_check) like '%<> ''packing-photos''%'))
)
select ok, name, detail from (
  select 0 as n, case when bool_and(ok) then '✓ ครบ ' else '✗ ไม่ครบ ' end || count(*) filter (where ok) || '/' || count(*) as ok, 'สรุปสิทธิ์ anon' as name, null as detail from c
  union all
  select n, case when ok then '✓' else '✗' end, n || '. ' || name, detail from c
) r order by n;

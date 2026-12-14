# Artclad Production (machining-line) — กฎประจำโปรเจกต์

- ตอบและคุยเป็น **ภาษาไทย** ข้อความในหน้าแอปเป็นภาษาไทย (มี EN ผ่าน i18n)
- ทำงานบน branch **`local-test`** เท่านั้น
- **`main` = ใช้งานจริง (Vercel) ห้ามแตะ** จนกว่าผู้ใช้จะพิมพ์ว่า "ขึ้นจริง"
- ห้าม commit `package-lock.json`
- ห้าม commit `roles.sql`, `schema.sql`, `data.sql`, `.env*`, `.sim/` (ข้อมูลจริง)
- repo เป็น public — ห้ามใส่ข้อมูลลับ รหัสผ่าน อีเมล หรือข้อมูลลูกค้าในโค้ด/commit
- หน้าตา: **ออกแบบใหม่ให้โดดเด่นได้** แต่ฟังก์ชัน ขั้นตอนใช้งาน ความง่าย ความสะดวก ต้องอยู่ครบเท่าเดิมหรือดีขึ้น
  ห้ามตัด/ซ่อนปุ่ม ช่องกรอก ทางลัด ข้อมูลที่เคยเห็น หรือเพิ่มจำนวนคลิก · เทียบภาพก่อน/หลังทุกครั้ง
  สี/ฟอนต์/ระยะ เก็บเป็นตัวแปรกลาง (`:root` ใน `styles.css` / `station.css`) ให้ทุกหน้าเข้าชุดกัน ไม่ใส่ค่าสีตรงๆ ทีละหน้า
  หน้าเครื่องยังต้องกดง่ายด้วยถุงมือ (≥ 44px) อ่านชัดในโรงงาน · ตารางออฟฟิศยังต้องแน่น กรอกเร็ว วางจาก Excel ได้
- แก้เสร็จ → `npm run verify` ให้ผ่านทุกด่าน → commit + push ทันที
  **ห้ามบอกผู้ใช้ว่างานเสร็จ ถ้า `npm run verify` ยังไม่ผ่าน** (หรือยังไม่ได้รัน) — ตกด่านไหน ให้รายงานตามจริงว่าตกเพราะอะไร
  ด่าน: lint → build → pytest → SQL check (ฐานในเครื่องตรงกับ `go-live-2-check.sql` + `npm run api-check`: ทุก `.rpc` / `.from` ในโค้ด มีฟังก์ชัน พารามิเตอร์ ตาราง คอลัมน์ สิทธิ์ anon ในฐานจริง · `--ref=<tag>` ตรวจโค้ดของ tag) → smoke (look 4 หน้า) · ตกด่านไหนหยุดตรงนั้น
  ผล: `.sim/verify/result.json` · รันเฉพาะด่าน `npm run verify -- --only=sql` · ต้องเปิด `supabase start` + dev server
  ยังไม่มี: ด่าน DB reset และ type check — **รอ baseline schema** (เพิ่มเมื่อมีไฟล์ schema ตั้งต้นที่สร้างฐานใหม่ได้)
- `local-test` ต่อ Supabase ในเครื่อง (`supabase start`, ดู `vite.config.js`) ทดสอบกับข้อมูลในเครื่องได้เต็มที่
  ห้ามต่อ Supabase ตัวจริงบนเว็บ
- รายงานผู้ใช้: ข้อสรุปก่อน สั้นๆ และบอกชัดว่าอะไรทดสอบแล้ว / ยังไม่ได้ทดสอบ
- ขึ้นจริง: ทำตาม `GO-LIVE.md` — เป็นชุด: ผู้ใช้รัน `go-live-1.sql` → ตรวจ `go-live-1-check.sql` · ต่อด้วย `go-live-2.sql` → `go-live-2-check.sql` (Claude ไม่รัน SQL บนเว็บจริง)
  migration ใหม่ → เพิ่มชื่อใน `scripts/go-live-bundle.mjs` แล้วรัน `node scripts/go-live-bundle.mjs` (pytest จะเตือนถ้าลืม)
  **ชุด 2 ล็อกแล้วที่ tag `go-live-2`** — งานใหม่ทั้งหมดไปชุดถัดไป · migration ใหม่ไป `go-live-3.sql` · ห้ามแก้ไฟล์ migration ของชุด 1–2
  ซ้อมขึ้นจริงบนสำเนาข้อมูลจริง: `npm run rehearse` (ต้องมี dump ใน `.sim/prod-dump` · รายงานแค่จำนวนและผลตรวจ)

## Subagent ตรวจงาน (`.claude/agents/`) — เรียกตามจังหวะนี้
- จะแก้โค้ดในไฟล์ใหญ่ (App.jsx / Station.jsx / src/release/*) → ให้ **code-scout** หาตำแหน่งก่อน อย่าอ่านทั้งไฟล์
  รู้ชื่อฟังก์ชัน/RPC อยู่แล้ว → รัน `node scripts/code-index.mjs <ชื่อ>` เองได้เลย (ได้ ไฟล์:บรรทัด + ที่เรียกใช้ + SQL ล่าสุด ใน 1 คำสั่ง)
- แก้เสร็จ → **verifier** (รัน `npm run verify` ทั้ง 5 ด่าน) แทนการรันเองในบทสนทนาหลัก
- แก้ข้อความบนหน้าจอออฟฟิศ → **i18n-checker**
- แก้หน้าตา → ก่อนแก้ `npm run look -- <หน้า> <ชื่อ>-ก่อน` · หลังแก้ `npm run look -- <หน้า> <ชื่อ>-หลัง --compare=<ชื่อ>-ก่อน`
  (ภาพหลายขนาด + วัดปุ่มเล็ก/พื้นที่แตะทับกัน/ล้นจอ/ข้อความล้น/NaN/console error + ภาพคู่ ก่อน|หลัง · ลอง CSS ชั่วคราว `--css="…"`) แล้วส่ง path ภาพ + `summary.md` ให้ **ui-reviewer**
  หน้าออฟฟิศ `/ --tab=release` · หน้าเครื่อง `/station --machine=CT-001` · จอ TV `/dashboard` · คลิกต่อ `--click="text=…"` · ทุกหน้า `all`
  ผลอยู่ `.sim/look/<ชื่อชุด>/` · เปิดได้เฉพาะเว็บในเครื่องนี้ (ต้องเปิด dev server + supabase start) · วิธีใช้เต็มอยู่หัวไฟล์ `scripts/look.mjs`
- เพิ่ม/แก้ `migration-*.sql` → **migration-guard**
- ก่อน commit / push ทุกครั้ง → **public-repo-guard**
- ก่อน "ขึ้นจริง" หรือหลังฟีเจอร์ใหญ่ → **coverage-auditor** (หาจุดบอด) แล้ว `/sim-test` ตามจุดที่มันชี้
- งานเล็ก (แก้ 1–2 บรรทัด) ไม่ต้องเรียกครบทุกตัว — verifier + public-repo-guard พอ

## ทดสอบจำลอง
พิมพ์ `/sim-test` เพื่อเรียกทีมผู้ทดสอบ 6 คน (`.claude/agents/sim*.md`, กติกาใน `.claude/sim/SETUP.md`)
เช่น `/sim-test` (ฝั่ง office: SIM1 2 3 5 6) · `/sim-test 2 5` (เฉพาะ SIM2 กับ SIM5) · `/sim-test 4` (หน้าเครื่อง — พักไว้ก่อน)

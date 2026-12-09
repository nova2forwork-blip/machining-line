# Artclad Production (machining-line) — กฎประจำโปรเจกต์

- ตอบและคุยเป็น **ภาษาไทย** ข้อความในหน้าแอปเป็นภาษาไทย (มี EN ผ่าน i18n)
- ทำงานบน branch **`local-test`** เท่านั้น
- **`main` = ใช้งานจริง (Vercel) ห้ามแตะ** จนกว่าผู้ใช้จะพิมพ์ว่า "ขึ้นจริง"
- ห้าม commit `package-lock.json`
- ห้าม commit `roles.sql`, `schema.sql`, `data.sql`, `.env*`, `.sim/` (ข้อมูลจริง)
- repo เป็น public — ห้ามใส่ข้อมูลลับ รหัสผ่าน อีเมล หรือข้อมูลลูกค้าในโค้ด/commit
- หน้าจอใหม่ใช้สไตล์เดิมใน `styles.css` (`.card`, `.btn`, `table.data` …) ให้เข้าชุดกับหน้าอื่น ปรับแค่ความเรียบร้อย ไม่คิดธีม/สี/ฟอนต์ใหม่ (หน้าเครื่องใช้ `station.css`)
- แก้เสร็จ → `npx vite build` ให้ผ่าน → commit + push ทันที
- `local-test` ต่อ Supabase ในเครื่อง (`supabase start`, ดู `vite.config.js`) ทดสอบกับข้อมูลในเครื่องได้เต็มที่
  ห้ามต่อ Supabase ตัวจริงบนเว็บ
- รายงานผู้ใช้: ข้อสรุปก่อน สั้นๆ และบอกชัดว่าอะไรทดสอบแล้ว / ยังไม่ได้ทดสอบ
- ขึ้นจริง: ทำตาม `GO-LIVE.md` — ผู้ใช้รัน `go-live-all.sql` (รวม migration ทั้งหมดตามลำดับ) แล้วตรวจด้วย `go-live-check.sql`
  migration ใหม่ → เพิ่มชื่อใน `scripts/go-live-bundle.mjs` แล้วรัน `node scripts/go-live-bundle.mjs` (pytest จะเตือนถ้าลืม)

## Subagent ตรวจงาน (`.claude/agents/`) — เรียกตามจังหวะนี้
- จะแก้โค้ดในไฟล์ใหญ่ (App.jsx / Station.jsx / src/release/*) → ให้ **code-scout** หาตำแหน่งก่อน อย่าอ่านทั้งไฟล์
  รู้ชื่อฟังก์ชัน/RPC อยู่แล้ว → รัน `node scripts/code-index.mjs <ชื่อ>` เองได้เลย (ได้ ไฟล์:บรรทัด + ที่เรียกใช้ + SQL ล่าสุด ใน 1 คำสั่ง)
- แก้เสร็จ → **verifier** (build + lint + pytest) แทนการรันเองในบทสนทนาหลัก
- แก้ข้อความบนหน้าจอออฟฟิศ → **i18n-checker**
- แก้หน้าตา → `node .sim/uitest/shots.mjs <url> <ชื่อชุด>` (ภาพ 3 ขนาด + วัดปุ่มเล็ก/ล้นจอ · สคริปต์อยู่ใน .sim เครื่องนี้) แล้วส่ง path ภาพ + ผลวัดให้ **ui-reviewer**
  หน้าออฟฟิศ `--tab=release` · หน้าเครื่อง `--machine=CT-001` · คลิกต่อ `--click="text=…"` · ผลอยู่ `.sim/uitest/out/<ชื่อชุด>/`
- เพิ่ม/แก้ `migration-*.sql` → **migration-guard**
- ก่อน commit / push ทุกครั้ง → **public-repo-guard**
- ก่อน "ขึ้นจริง" หรือหลังฟีเจอร์ใหญ่ → **coverage-auditor** (หาจุดบอด) แล้ว `/sim-test` ตามจุดที่มันชี้
- งานเล็ก (แก้ 1–2 บรรทัด) ไม่ต้องเรียกครบทุกตัว — verifier + public-repo-guard พอ

## ทดสอบจำลอง
พิมพ์ `/sim-test` เพื่อเรียกทีมผู้ทดสอบ 6 คน (`.claude/agents/sim*.md`, กติกาใน `.claude/sim/SETUP.md`)
เช่น `/sim-test` (ฝั่ง office: SIM1 2 3 5 6) · `/sim-test 2 5` (เฉพาะ SIM2 กับ SIM5) · `/sim-test 4` (หน้าเครื่อง — พักไว้ก่อน)

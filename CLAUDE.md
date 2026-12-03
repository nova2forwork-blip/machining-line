# Artclad Production (machining-line) — กฎประจำโปรเจกต์

- ตอบและคุยเป็น **ภาษาไทย** ข้อความในหน้าแอปเป็นภาษาไทย (มี EN ผ่าน i18n)
- ทำงานบน branch **`local-test`** เท่านั้น
- **`main` = ใช้งานจริง (Vercel) ห้ามแตะ** จนกว่าผู้ใช้จะพิมพ์ว่า "ขึ้นจริง"
- ห้าม commit `package-lock.json`
- ห้าม commit `roles.sql`, `schema.sql`, `data.sql`, `.env*`, `.sim/` (ข้อมูลจริง)
- repo เป็น public — ห้ามใส่ข้อมูลลับ รหัสผ่าน อีเมล หรือข้อมูลลูกค้าในโค้ด/commit
- แก้เสร็จ → `npx vite build` ให้ผ่าน → commit + push ทันที
- `local-test` ต่อ Supabase ในเครื่อง (`supabase start`, ดู `vite.config.js`) ทดสอบกับข้อมูลในเครื่องได้เต็มที่
  ห้ามต่อ Supabase ตัวจริงบนเว็บ
- รายงานผู้ใช้: ข้อสรุปก่อน สั้นๆ และบอกชัดว่าอะไรทดสอบแล้ว / ยังไม่ได้ทดสอบ
- ไฟล์ migration ที่ต้องรันตอนขึ้นจริง: `migration-label-scope.sql`, `migration-delete-project-fix.sql`, `migration-critical-fixes-2026-11-12.sql`, `migration-office-rights-2026-11-12.sql`, `migration-floor-fixes-2026-11-17.sql`, `migration-sim-fixes-2026-11-18.sql`, `migration-ro-key-2026-11-18.sql`, `migration-operator-rights-2026-11-18.sql`, `migration-wrong-station-2026-11-18.sql`, `migration-login-probe-2026-11-19.sql`, `migration-container-plan-2026-11-23.sql`, `migration-bunk-edit-2026-11-23.sql`, `migration-packing-table-2026-11-23.sql`, `migration-pdf-delete-2026-11-24.sql`, `migration-sheet-width-2026-11-30.sql`, `migration-capacity-backlog-2026-12-01.sql`, `migration-material-paint-2026-12-01.sql`, `migration-weight-rollup-2026-12-02.sql`, `migration-station-fixes-2026-12-03.sql`, `migration-marking-flag-2026-12-03.sql`

## ทดสอบจำลอง
พิมพ์ `/sim-test` เพื่อเรียกทีมผู้ทดสอบ 6 คน (`.claude/agents/sim*.md`, กติกาใน `.claude/sim/SETUP.md`)
เช่น `/sim-test` (ฝั่ง office: SIM1 2 3 5 6) · `/sim-test 2 5` (เฉพาะ SIM2 กับ SIM5) · `/sim-test 4` (หน้าเครื่อง — พักไว้ก่อน)

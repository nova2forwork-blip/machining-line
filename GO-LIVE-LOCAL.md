# ขึ้นระบบจริงบนเครื่อง local ในโรงงาน (แทน Supabase Cloud + Vercel)

ตัดสินใจ 2026-12-14: ระบบจริงอยู่ในวง LAN ของโรงงาน — เน็ตนอกล่มก็ใช้ได้ และข้อมูลไม่ออกนอกบริษัท
- ข้ามการขึ้นชุด 1+2 บน Cloud · วันตัดระบบ: ย้ายข้อมูลจาก Cloud มาเครื่อง local แล้วรันชุด 1 → 2 → sec ที่นั่นทีเดียว
- ไฟล์ SQL ใช้ชุดเดิมทั้งหมด (`go-live-1.sql` `go-live-2.sql` `go-live-sec.sql` + ไฟล์ตรวจ) และรายการทดสอบหลังขึ้นใน `GO-LIVE.md` (ข้อ 1–22 + S1–S4)
- ส่วนของ `GO-LIVE.md` ที่พูดถึง SQL Editor บน Cloud / Vercel / `main` **ไม่ใช้แล้ว** · ทำตามไฟล์นี้แทน
- ทำเมื่อผู้ใช้พิมพ์ว่า "ขึ้นจริง" เท่านั้น · Claude ไม่ต่อ Supabase Cloud (ผู้ใช้รันคำสั่งดึงข้อมูลเอง)

**ยังรอข้อมูลจากผู้ใช้:** เครื่อง server / NAS / UPS ที่มี (ถ้ายังไม่มี ใช้สเปกขั้นต่ำด้านล่าง) · ช่วงที่โรงงานไม่ใช้ระบบ (ตั้งเวลา backup — ร่างไว้ 02:00)

---

## 1. เครื่องและเครือข่าย

### สเปกขั้นต่ำที่เสนอ (ข้อมูลตอนนี้เล็ก: 72 ตาราง ~27,000 แถว · ไฟล์แบบ PDF จะโตตามงาน)
| ของ | ขั้นต่ำ | หมายเหตุ |
|---|---|---|
| server | Mini PC CPU 4 คอร์ขึ้นไป · RAM 16 GB (แนะนำ 32) · SSD NVMe 512 GB แบบ TLC · LAN สาย 1 Gbps | ชุด Supabase ใช้ RAM ราว 4–6 GB |
| เครื่องสำรอง (cold spare) | รุ่นเดียวกันเป๊ะ 1 เครื่อง ลง Ubuntu + Docker เตรียมไว้ | ใช้ตอนเครื่องหลักเสีย (หัวข้อ 6) |
| UPS | 1000 VA ขึ้นไป แบบมีสาย USB | ตั้งให้ server ปิดตัวเองเมื่อแบตใกล้หมด (NUT) — ไฟดับกะทันหันทำฐานเสียได้ |
| ที่เก็บ backup | NAS หรือ external drive 2 ลูก (สลับกันเก็บนอกห้อง server) | + สำเนาเข้ารหัสบนคลาวด์ (หัวข้อ 5) |

### ระบบปฏิบัติการ / ชุดโปรแกรม
- **Ubuntu Server LTS** (ไม่ใช้ Windows + Docker Desktop: อัปเดตแล้วรีสตาร์ตเอง · Docker Desktop ค้างเมื่อเปิดนาน)
- **Supabase self-hosted (Docker Compose ทางการ)** — ไม่ใช้ `supabase start` (ตัวนั้นใช้กุญแจตัวอย่างที่ใครก็รู้)
- **ล็อกรุ่น image ให้ตรงกับที่ทดสอบในเครื่อง dev** (ห้าม auto-update · ห้ามใช้ `latest`) — `go-live-sec` อาศัยพฤติกรรมของ storage-api รุ่นนี้:

  | บริการ | image ที่ทดสอบแล้ว |
  |---|---|
  | postgres | `supabase/postgres:17.12.0.006` |
  | storage-api | `supabase/storage-api:v1.103.0` |
  | postgrest | `supabase/postgrest:v16.6` |
  | realtime | `supabase/realtime:v2.181.0` |
  | gotrue (auth) | `supabase/gotrue:v2.199.0` |
  | kong | `kong:2.8.1` |

  ใช้รุ่นอื่น = ต้องรัน `scripts/acceptance.mjs` ผ่านครบบนเครื่องนั้นก่อน (ตรวจ go-live-sec ทั้ง 38 ข้อ)
- ทุก service `restart: unless-stopped`
- **สร้างค่าลับใหม่ทั้งหมด** ในไฟล์ `.env` ของ Supabase บน server: `POSTGRES_PASSWORD` · `JWT_SECRET` (สุ่ม ≥ 40 ตัว) · `ANON_KEY` / `SERVICE_ROLE_KEY` (สร้างจาก `JWT_SECRET` ใหม่) · `DASHBOARD_USERNAME/PASSWORD` · `SECRET_KEY_BASE` · `VAULT_ENC_KEY`
  - ห้ามใช้ค่าตัวอย่างในไฟล์ `.env.example` ของ Supabase และห้ามใช้ค่าของเครื่อง dev
  - เก็บสำเนาค่าลับไว้ในที่ปลอดภัยนอก server (ต้องใช้ตอนกู้เครื่องสำรอง) · ห้าม commit · ห้ามส่งในแชต

### เครือข่าย
- **Static IP** ของ server ตั้งที่ router (จองตาม MAC) — ไฟดับแล้ว IP ไม่เปลี่ยน
- **Local DNS Override**: ตั้งที่ router (หรือ DNS ในวง LAN) ให้ `app.<โดเมน>` ชี้ไป Static IP ของ server
  - ทุกเครื่องในโรงงาน (คอมออฟฟิศ / iPad / จอ TV) ต้องได้ DNS ตัวนี้จาก DHCP — **รวมวงของแท็บเล็ตที่อยู่คนละ segment** และวงนั้นต้องส่งข้อมูลถึง server พอร์ต 443 ได้
  - DNS สาธารณะของโดเมน **ไม่ต้องมี A record** ชี้ IP ภายใน (เลี่ยงเราเตอร์ที่บล็อก DNS rebinding ทั้งหมด) · ใช้แค่ระเบียน TXT ที่ Caddy สร้างเองตอนขอใบรับรอง
  - เน็ตนอกดับ: เปิด `https://app.<โดเมน>` ได้ 100% เพราะชื่อและใบรับรองอยู่ในวง LAN
  - ทดสอบ: ถอดสาย WAN ของ router แล้วเปิดแอปจาก iPad / คอม ต้องเข้าได้
- **Firewall บน server** (ufw): เปิดเข้าแค่ 443 และ 80 (redirect) · SSH เฉพาะเครื่องผู้ดูแล · พอร์ต Postgres / Kong / Studio ห้ามเปิดออก LAN (`deploy/local/docker-compose.caddy.yml` ผูก Kong ไว้ที่ 127.0.0.1)
- เช็กสัญญาณ Wi-Fi หน้าเครื่องจักรทุกจุดที่มีแท็บเล็ต

### HTTPS (Caddy)
- จดโดเมน 1 ชื่อ ใช้ DNS ของผู้ให้บริการที่ Caddy มีปลั๊กอิน (แม่แบบใช้ Cloudflare — ฟรี) · สร้าง API token สิทธิ์แก้ DNS เฉพาะโดเมนนั้น
- ไฟล์แม่แบบ: `deploy/local/Caddyfile` · `deploy/local/Dockerfile.caddy` · `deploy/local/docker-compose.caddy.yml`
  - Caddy เสิร์ฟ `dist/` และส่งต่อ `/rest/v1` `/storage/v1` `/auth/v1` `/functions/v1` `/realtime/v1` (รวม WebSocket) ไป Kong — เส้นทางเดียวกับ `vite.config.js`
  - บีบอัด gzip / zstd (แทน `gzipApi` ของ Vite)
- ใบรับรองต่ออายุเองทุก ~60 วัน (ต้องออกเน็ตแป๊บเดียว) — ถ้าเน็ตดับวันนั้น Caddy ลองใหม่เอง ใบเดิมยังใช้ได้ถึง 90 วัน

### Build หน้าเว็บ (ไม่รัน Vite บน server)
```
VITE_SUPABASE_URL=same-origin
VITE_SUPABASE_ANON_KEY=<ANON_KEY ใหม่ของ server>
```
ใส่ในไฟล์ `.env.production.local` (git ไม่เก็บ) → `npm run build` จาก **tag `go-live-sec`** (ไม่ใช่ `local-test`) → คัดลอก `dist/` ไปที่ server

---

## 2. ซ้อมบนเครื่อง server จริงก่อนวันตัด (ทำได้หลายรอบ ไม่กระทบ Cloud)
1. ติดตั้งตามหัวข้อ 1 · ผู้ใช้ dump จาก Cloud (แบบเดียวกับ 14 ธ.ค.) + export ไฟล์ Storage (หัวข้อ 3 ขั้น 2–3)
2. กู้และรันตามหัวข้อ 3 ขั้น 4–8 ทุกขั้น
3. `scripts/acceptance.mjs` ผ่าน `https://app.<โดเมน>` ต้องผ่านครบ
4. ทดสอบมือบน iPad จริง (หัวข้อ 4)
5. ซ้อม backup + กู้ลงเครื่องสำรอง (หัวข้อ 5–6) ให้ผ่านก่อน
6. ล้างทิ้ง แล้วทำใหม่ในวันตัดจริง

---

## 3. วันตัดระบบ (ช่วงที่ไม่มีคนใช้ · ราว 2–3 ชั่วโมง)
1. **แจ้งหน้างานหยุดใช้เว็บเดิม** (Cloud) จนกว่าจะแจ้งเปิดเครื่องใหม่ · จดเวลาเริ่ม — ข้อมูลที่กรอกบน Cloud หลังเวลานี้จะไม่ถูกย้าย
2. **ดึงฐานข้อมูลจาก Cloud** (ผู้ใช้รันเอง): dump schema / data / roles แบบเดียวกับ 14 ธ.ค. ลง `.sim\prod-dump-<วันที่>\`
3. **ดึงไฟล์ใน Storage ทุก bucket จาก Cloud** (ผู้ใช้รันเอง · key ของ Cloud อยู่ใน env ของเครื่องตัวเองเท่านั้น):
   ```
   SRC_URL=<URL Cloud> SRC_SERVICE_KEY=<service key ของ Cloud> node scripts/storage-copy.mjs export --dir=.sim/storage-export-<วันที่>
   ```
   ได้ไฟล์ทุก bucket + `manifest.json` (ชื่อ / ขนาด / sha256) · pg_dump ย้ายแค่รายชื่อไฟล์ (storage.objects) ไม่มีตัวไฟล์
4. **กู้ฐานลง server** ตามวิธีของ `npm run rehearse` ขั้น 1 (roles → schema → data · error ที่คาดไว้: มีอยู่แล้ว / pg_cron / vault) แล้วนับแถวทุกตารางให้ตรงกับไฟล์ dump
5. **รัน SQL ตามลำดับ** (ทุกไฟล์ transaction เดียว · error = หยุด ส่ง error มาให้ดู):
   1. `go-live-local-storage.sql` — policy ของ Storage ที่ Cloud มีแต่ dump ไม่รวม (ไม่มี = อัปรูปแพ็กจากหน้าเครื่องไม่ได้)
   2. `go-live-1.sql` → `go-live-1-check.sql` = `✓ ครบ 126/126`
   3. `go-live-2.sql` → `go-live-2-check.sql` = `✓ ครบ 176/176`
   4. `go-live-sec.sql` → `go-live-sec-check.sql` = `✓ ครบ 8/8`
   5. `go-live-anon-check.sql` = `✓ ครบ 10/10`
6. **นำไฟล์ Storage เข้า server แล้วเทียบ**:
   ```
   DST_URL=https://app.<โดเมน> DST_SERVICE_KEY=<service key ของ server> node scripts/storage-copy.mjs import --dir=.sim/storage-export-<วันที่>
   DST_URL=https://app.<โดเมน> DST_SERVICE_KEY=<service key ของ server> node scripts/storage-copy.mjs compare --dir=.sim/storage-export-<วันที่>
   ```
   compare ต้อง `✓ ตรงทุก bucket`: จำนวนแถวใน `storage.objects` ต่อ bucket เท่ากับ manifest (ไม่ขาด ไม่เกิน) และทุกไฟล์ดาวน์โหลดได้ sha256 ตรง (มีไฟล์จริงบนดิสก์ ไม่ใช่มีแค่แถว)
7. **Build + วาง `dist/`** (หัวข้อ 1 Build) แล้ว `docker compose ... up -d caddy`
8. **ตรวจรับผ่านเส้นทางจริง** Caddy → Kong → PostgREST / storage-api / realtime:
   ```
   BASE=https://app.<โดเมน> ANON_KEY=<ANON_KEY ใหม่> SERVICE_KEY=<service key ของ server> node scripts/acceptance.mjs
   ```
   ต้อง `✓ ตรวจรับผ่าน` ครบทุกข้อ: หน้าเว็บ / sw.js / manifest / API · ไฟล์แบบ go-live-sec 31 ข้อ · รูปแพ็ก 6 ข้อ · Realtime WebSocket · เก็บกวาด
9. **ทดสอบมือบน iPad จริง** (หัวข้อ 4) + รายการทดสอบ `GO-LIVE.md` ข้อ 1–22 + S1–S4 ด้วยโปรเจค `TEST-GOLIVE` (ลบทิ้งเมื่อเสร็จ)
10. **รัน backup ครั้งแรกทันที** (หัวข้อ 5) ก่อนเปิดให้หน้างาน
11. แจ้งหน้างานใช้ `https://app.<โดเมน>` · ตั้งหน้าแรก / ไอคอนบน iPad / จอ TV ใหม่

### ถ้าต้องย้อน (ก่อนหรือหลังเปิดใช้)
- Cloud ยังไม่ถูกแตะ → แจ้งหน้างานกลับไปใช้เว็บเดิม · **ข้อมูลที่กรอกบนเครื่อง local หลังเปิดใช้จะไม่อยู่บน Cloud** (ต้องกรอกซ้ำ) → ตัดสินใจไป / ไม่ไป ให้จบที่ขั้น 9 ก่อนเปิดใช้
- ถ้าปัญหาอยู่ที่ไฟล์แบบ (S1–S4 ไม่ผ่าน): รัน `go-live-sec-rollback.sql` บน server แล้ว build `dist/` จาก tag `go-live-2` แทน (ซ้อมแล้วใน `rehearse` ขั้น 8) · ช่องโหว่ไฟล์แบบกลับมาในวง LAN — แก้แล้วขึ้นใหม่

---

## 4. ทดสอบมือบน iPad จริง (ทำทุกครั้งก่อนเปิดใช้ · สคริปต์ตรวจแทนไม่ได้)
| # | ทำอะไร | ต้องเห็น |
|---|---|---|
| L1 | iPad เปิด `https://app.<โดเมน>/station` | ไม่มีคำเตือนใบรับรอง · แม่กุญแจปกติ |
| L2 | หน้าเครื่อง: กดสแกน QR ด้วยกล้อง สแกนป้ายจริง 1 ใบ | กล้องเปิด (ระบบถามสิทธิ์กล้องครั้งแรก) · อ่าน QR ได้ |
| L3 | **ออฟไลน์**: เปิดหน้าเครื่องค้างไว้ 1 นาที → ปิด Wi-Fi บน iPad → ปิดแอป / ดึงหน้าใหม่ | หน้าเครื่องยังเปิดขึ้น (service worker) · สแกน QR ได้ (ค้นจากข้อมูลออฟไลน์) · บันทึกเข้าคิว |
| L4 | เปิด Wi-Fi กลับ | คิวส่งขึ้นเอง · ยอดวันนี้เพิ่ม |
| L5 | **เน็ตนอกดับ**: ถอดสาย WAN ของ router แล้วทำ L1–L2 + ออฟฟิศ + จอ TV | ใช้ได้ปกติทุกหน้า |
| L6 | จอ TV `/dashboard` เปิดค้าง แล้วสแกนที่ iPad | ตัวเลขเปลี่ยนเองภายใน ~5 วิ (จอโพลทุก 5 วิ) |
| L7 | แท็บเล็ตในวง segment อื่น ทำ L1–L2 | ผ่านเหมือนกัน |

---

## 5. Backup (บังคับก่อนเปิดใช้)
`cron_daily_backup` ในแอปเก็บจุดกู้คืนไว้ในฐานเดียวกัน — SSD พัง / ไฟกระชาก / ransomware = หายพร้อมกัน จึงต้องมีชั้นนอกเครื่อง:

| ชั้น | อะไร | ที่ไหน | เก็บ |
|---|---|---|---|
| 1 | `pg_dump` ทั้งฐาน (custom format) + โฟลเดอร์ไฟล์ Storage (volume ของ storage-api) **ทำต่อกันในรอบเดียว** — แถว `storage.objects` กับตัวไฟล์ต้องเป็นจังหวะเดียวกัน | NAS / external drive (แยกเครื่อง) | 14 วัน |
| 2 | ชั้น 1 เข้ารหัสด้วย `rclone crypt` | คลาวด์ (Google Drive / Backblaze) | 30 วัน |

- เวลา: ร่าง 02:00 ทุกคืน (รอผู้ใช้ยืนยันช่วงที่โรงงานหยุด) · cron บน Ubuntu
- ใส่ `caddy-data` (ใบรับรอง) และไฟล์ `.env` ของ Supabase (เข้ารหัส) ในชุดสำรองด้วย
- กุญแจถอดรหัส rclone เก็บนอก server (เครื่องพัง = ต้องยังเปิดสำเนาได้)
- ทุกคืนเช็กว่ามีไฟล์ใหม่และขนาดไม่ลดผิดปกติ · แจ้งเตือนถ้าล้ม
- **ซ้อมกู้เดือนละครั้ง** ลงเครื่องสำรอง แล้วรัน `go-live-*-check.sql` + `storage-copy.mjs compare` + `acceptance.mjs`
- สคริปต์ backup / restore: ยังไม่ได้เขียน — ทำเมื่อรู้เครื่องจริง แล้วซ้อมกู้ให้ผ่านก่อนวันตัด

## 6. เครื่องเสีย (ไม่มีฝ่าย IT · เป้าหมายกลับมาใช้ได้ใน 30 นาที)
1. ถอดสาย LAN เครื่องหลัก · เสียบเครื่องสำรอง ตั้ง IP เดิม (หรือแก้ Local DNS ชี้ IP เครื่องสำรอง)
2. รันสคริปต์กู้คำสั่งเดียวจาก backup ล่าสุด (ฐาน + ไฟล์ Storage + `.env` + `caddy-data`)
3. `acceptance.mjs` ผ่าน → แจ้งหน้างานใช้ต่อ · ข้อมูลหลัง backup ล่าสุดหาย (สูงสุด 1 วัน — ถ้ารับไม่ได้ ต้องเพิ่มรอบ backup)
4. ขั้นตอนนี้พิมพ์เป็นกระดาษแปะไว้ที่เครื่อง

---

## 7. ปิดระบบ Cloud เก่า (หลังเครื่อง local ใช้นิ่ง ≥ 2–4 สัปดาห์ และซ้อมกู้ผ่านแล้ว ≥ 1 ครั้ง)
เพื่อไม่ให้ข้อมูลโรงงานค้างอยู่บนอินเทอร์เน็ต:
- [ ] dump สุดท้ายจาก Cloud เก็บแบบเข้ารหัสไว้ 1 ชุด (อ้างอิง)
- [ ] Supabase Cloud: ลบไฟล์ทุก bucket → ลบงานตั้งเวลา (pg_cron) / Edge Functions ที่เหลือ → **Pause แล้ว Delete project**
- [ ] Vercel: ลบ project (หรือ deployment ทั้งหมด) + โดเมน / ลิงก์ที่ชี้ไป · ปิดการ deploy อัตโนมัติจาก GitHub
- [ ] ยกเลิก key / token ของ Cloud ที่เคยใช้ (เครื่องผู้ใช้, Vercel env)
- [ ] เช็กว่าไม่มีอุปกรณ์ / bookmark ไหนยังเปิดเว็บเดิม
- [ ] ปรับกฎใน `CLAUDE.md` (`main` = Vercel · ห้ามต่อ Supabase บนเว็บ) ให้ตรงกับระบบ local

---

## ไฟล์ที่เกี่ยวข้อง
| ไฟล์ | ใช้ทำอะไร | ทดสอบแล้ว |
|---|---|---|
| `go-live-local-storage.sql` | policy ของ Storage ที่ dump ไม่รวม | รัน 2 รอบในฐาน dev + ใน `rehearse` บนสำเนาข้อมูลจริง |
| `scripts/storage-copy.mjs` | ย้ายไฟล์ทุก bucket + เทียบกับ `storage.objects` | ในเครื่อง: export → ลบ → import → ตรง · จับได้ทั้งไฟล์ขาด / เกิน / มีแถวแต่ไม่มีไฟล์บนดิสก์ |
| `scripts/acceptance.mjs` | ตรวจรับเครื่องจริงผ่าน Caddy | ในเครื่อง: ตรง Kong 40/40 · ผ่าน proxy https ของ dev server (เส้นทางแบบเดียวกับ Caddy) 44/44 |
| `deploy/local/*` | Caddy (HTTPS + เสิร์ฟ dist + ส่งต่อ API) | **ยังไม่ได้ทดสอบ** — ต้องมีโดเมน + เครื่องจริง |
| `npm run rehearse -- --web2=go-live-sec` | ซ้อมกู้ dump + ชุด 1 → 2 → sec + ถอยแพตช์ บนสำเนาข้อมูลจริง | ผ่าน 10/10 |

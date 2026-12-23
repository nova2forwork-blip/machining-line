# ขึ้นระบบจริงบนเครื่อง local ในโรงงาน (แทน Supabase Cloud + Vercel)

ตัดสินใจ 2026-12-14: ระบบจริงอยู่ในวง LAN ของโรงงาน — เน็ตนอกล่มก็ใช้ได้ และข้อมูลไม่ออกนอกบริษัท
- ข้ามการขึ้นชุด 1+2 บน Cloud · วันตัดระบบ: ย้ายข้อมูลจาก Cloud มาเครื่อง local แล้วรันชุด 1 → 2 → sec ที่นั่นทีเดียว
- ไฟล์ SQL ใช้ชุดเดิมทั้งหมด (`go-live-1.sql` `go-live-2.sql` `go-live-sec.sql` + ไฟล์ตรวจ) และรายการทดสอบหลังขึ้นใน `GO-LIVE.md` (ข้อ 1–22 + S1–S4)
- ส่วนของ `GO-LIVE.md` ที่พูดถึง SQL Editor บน Cloud / Vercel / `main` **ไม่ใช้แล้ว** · ทำตามไฟล์นี้แทน
- ทำเมื่อผู้ใช้พิมพ์ว่า "ขึ้นจริง" เท่านั้น · Claude ไม่ต่อ Supabase Cloud (ผู้ใช้รันคำสั่งดึงข้อมูลเอง)

### ยังรอผู้ใช้ยืนยัน (ไฟล์นี้ใช้ค่าร่างไว้ก่อน — แก้ได้โดยไม่กระทบสคริปต์)
ในไฟล์นี้ (repo public) จดแค่การตัดสินใจ · ค่าจริง (IP / MAC / โดเมน / webhook URL / token / อีเมล / รหัส) ใส่บน server หรือ router ตอนติดตั้งเท่านั้น (`/etc/mls-backup.env` · `.env` ของ Supabase) · คนรับแจ้งเตือนจดเป็นตำแหน่ง

**ก้อน A — ผู้ใช้ยืนยันแล้ว 2026-12-16 (ใช้ค่าร่างทั้งหมด · คลาวด์ = Google Drive)**
| เรื่อง | ที่ตกลง | แก้ที่ |
|---|---|---|
| เวลา backup รายวัน | ทุกคืน **02:00** (โรงงานไม่มีกะดึก) | `deploy/local/mls-backup.cron` บรรทัดแรก |
| ช่องแจ้งเตือน (≥ 2 ทาง) | webhook ห้องแชตของทีม + dead-man switch (healthchecks.io) · อีเมลเป็นทางที่ 3 ถ้ามีบัญชีส่งของบริษัท | หัวข้อ 5 "ติดตั้งบน server" ข้อ 4 |
| คนรับแจ้งเตือน | ผู้ดูแลระบบ + หัวหน้าฝ่ายผลิต (จดเป็นตำแหน่ง) | ที่นี่ |
| Telegram / LINE | ยังไม่รองรับ (`notify.sh` ส่งได้: webhook แบบ Slack / Google Chat / Mattermost / Discord / Teams · อีเมล · ping) · LINE Notify ปิดบริการแล้ว → LINE ต้องผ่าน Messaging API · เลือกทางนี้ = แก้ `notify.sh` + เทสใหม่ก่อน | — |
| ปลายทาง backup บนคลาวด์ (`rclone crypt`) | **Google Drive** (remote ปลายทาง + remote แบบ `crypt` ครอบ) | หัวข้อ 5 ข้อ 3 |
| ที่เก็บรหัส crypt + `rclone.conf` นอก server | password manager ของบริษัท + ซองปิดผนึกในตู้ (2 ที่) | หัวข้อ 5 ข้อ 3 |
| DNS สำหรับใบรับรอง HTTPS | Cloudflare ตามแม่แบบ (DNS-01 · ไม่เปิดพอร์ตจากเน็ตเข้า · ย้าย nameserver ของโดเมนไป Cloudflare · token สร้างบน server) | หัวข้อ 1 HTTPS |
| UPS ปิดเครื่องเอง | แบตเหลือ **30%** (NUT) | หัวข้อ 1 UPS |

**ก้อน B — ต้องดูของจริง / หน้างาน**
| เรื่อง | ค่าร่างในไฟล์นี้ | แก้ที่ |
|---|---|---|
| เครื่อง server / NAS / UPS ที่มีจริง | ยังไม่มี → ซื้อตามสเปกขั้นต่ำ หัวข้อ 1 + เครื่องสำรอง (cold spare) | หัวข้อ 1 |
| UPS ต่อ server แบบไหน | สาย USB (NUT `standalone`) · ต่อ switch / router / AP เข้า UPS ตัวเดียวกัน | หัวข้อ 1 UPS |
| NAS เชื่อมแบบไหน | mount ถาวรที่ `/mnt/nas` (SMB หรือ NFS) · เก็บที่ `/mnt/nas/mls-backup` | หัวข้อ 5 ข้อ 1 |
| เครือข่าย | แท็บเล็ตอยู่คนละ segment กับคอมออฟฟิศ (ตอนทดสอบเสิร์ฟจากคอมออฟฟิศ) · ยังไม่รู้รุ่น router | หัวข้อ 1 เครือข่าย — ข้อ "เช็กก่อนซื้อ" |
| สัญญาณ Wi-Fi หน้าเครื่องจักร | ยังไม่ได้เดินเช็ก | หัวข้อ 1 เครือข่าย |
| BIOS เปิดเครื่องเองเมื่อไฟกลับ | ตั้งตอนรับเครื่อง | หัวข้อ 1 UPS |

---

## 1. เครื่องและเครือข่าย

### สเปกขั้นต่ำที่เสนอ (ข้อมูลตอนนี้เล็ก: 72 ตาราง ~27,000 แถว · ไฟล์แบบ PDF จะโตตามงาน)
| ของ | ขั้นต่ำ | หมายเหตุ |
|---|---|---|
| server | Mini PC CPU 4 คอร์ขึ้นไป · RAM 16 GB (แนะนำ 32) · SSD NVMe 512 GB แบบ TLC · LAN สาย 1 Gbps | ชุด Supabase ใช้ RAM ราว 4–6 GB |
| เครื่องสำรอง (cold spare) | รุ่นเดียวกันเป๊ะ 1 เครื่อง ลง Ubuntu + Docker + Supabase รุ่นเดียวกัน เตรียมไว้ (ปิดเครื่องเก็บ) | ใช้ตอนเครื่องหลักเสีย (หัวข้อ 6) · เปิดอัปเดตเดือนละครั้งตอนซ้อมกู้ |
| UPS | 1000 VA ขึ้นไป แบบมีสาย USB · เสียบ server + switch/router | ตั้งให้ server ปิดตัวเองเมื่อแบตเหลือ ~30% (NUT) — ไฟดับกะทันหันทำฐานเสียได้ |
| ที่เก็บ backup | NAS (RAID 1) หรือ external drive 2 ลูก (สลับกันเก็บนอกห้อง server ทุกสัปดาห์) | + สำเนาเข้ารหัสบนคลาวด์ (หัวข้อ 5) · ขนาดตอนนี้ ~850 MB ต่อชุด (ฐาน 27 MB + ไฟล์แบบ 820 MB) × 14 ชุด ≈ 12 GB → NAS 1 TB พอหลายปี |

#### เครื่องสำรอง (cold spare) — แนวทาง
- **รุ่น / สเปกเดียวกับเครื่องหลัก** (ดิสก์ ≥ ขนาดเดิม) · ลง Ubuntu + Docker + ไฟล์ compose ของ Supabase + repo นี้ที่ `/opt/mls` (tag เดียวกับที่ขึ้นจริง) · image ตาม `docker-compose.pin.yml` (`images.sh pull` หรือ `images.sh load` จาก NAS) → `images.sh check` ผ่าน
- ไม่ต้องเปิดค้าง · เก็บไว้ใกล้ ๆ พร้อมสาย LAN / ปลั๊ก · ติดป้าย "เครื่องสำรองระบบผลิต — ห้ามใช้ทำอย่างอื่น"
- ไม่ต้องใส่ค่าลับไว้ล่วงหน้า — ตอนกู้ใช้ `.env` จากชุด backup (`secrets.tar`) เพื่อให้กุญแจตรงกับหน้าเว็บที่ build ไว้
- **ซ้อมกู้เต็มลงเครื่องนี้เดือนละครั้ง** (หัวข้อ 6 ทำจริงทุกขั้น) แล้วปิดเก็บ — รู้ว่าใช้ได้จริงก่อนวันที่ต้องใช้
- ยังไม่มีงบเครื่องที่ 2: ใช้คอมเครื่องไหนก็ได้ที่ลง Ubuntu ได้ (RAM ≥ 16 GB) เป็นที่กู้ชั่วคราว — ช้ากว่าแต่ข้อมูลไม่หาย เพราะ backup อยู่บน NAS + คลาวด์

#### UPS (NUT)
- `apt install nut` · โหมด `standalone` · ต่อ USB · ตั้ง `SHUTDOWNCMD "/sbin/shutdown -h now"` ที่แบตต่ำ
- ซ้อม: ถอดปลั๊ก UPS → server ต้องปิดตัวเองเรียบร้อย → ไฟมา เปิดเครื่อง → Supabase ขึ้นเอง (`restart: unless-stopped`) → `acceptance.mjs` ผ่าน
- BIOS ตั้ง "Restore on AC power loss = Power On" ให้เครื่องเปิดเองเมื่อไฟกลับ

### ระบบปฏิบัติการ / ชุดโปรแกรม
- **Ubuntu Server LTS** (ไม่ใช้ Windows + Docker Desktop: อัปเดตแล้วรีสตาร์ตเอง · Docker Desktop ค้างเมื่อเปิดนาน)
- **Supabase self-hosted (Docker Compose ทางการ)** — ไม่ใช้ `supabase start` (ตัวนั้นใช้กุญแจตัวอย่างที่ใครก็รู้)
- **ล็อกรุ่น image ไว้ในไฟล์ `deploy/local/docker-compose.pin.yml`** (tag + digest ของชุดที่ผ่าน verify / pytest / acceptance / ซ้อมกู้) — ห้าม auto-update · ห้ามใช้ `latest`
  - เปิดทุกครั้งด้วย 3 ไฟล์: `docker compose -f docker-compose.yml -f /opt/mls/deploy/local/docker-compose.pin.yml -f /opt/mls/deploy/local/docker-compose.caddy.yml up -d`
  - ตรวจ: `deploy/local/images.sh check` → `✓ รุ่น image ตรงไฟล์ล็อก` (อยู่ในขั้นตรวจรับ หัวข้อ 3 ขั้น 8 · หัวข้อ 6 · และ `restore.sh` ตรวจเองตอนท้าย — ไม่ตรง = ล้ม ไม่ให้เปิดใช้)
  - รุ่นที่ล็อก: postgres `17.12.0.006` · storage-api `v1.103.0` (go-live-sec อาศัยพฤติกรรมรุ่นนี้) · postgrest `v16.6` · realtime `v2.181.0` · gotrue `v2.199.0` · kong `2.8.1` · `deploy/local/images.sh list` แสดงครบ
  - ★ ไม่ล็อก = ติดตั้งใหม่ได้รุ่นล่าสุดมาเอง — ซ้อมกู้ลงเครื่องใหม่ 14 ธ.ค. ได้ storage-api `v1.106.5` · postgrest `v16.7` · realtime `v2.190.3` → `images.sh check` / `restore.sh` จับได้ทั้ง 3 ตัว
  - เปลี่ยนรุ่น = แก้ไฟล์ล็อก + ทดสอบใหม่ทั้งชุดในเครื่อง dev แล้ว `acceptance.mjs` บนเครื่องจริงผ่าน
  - เครื่องที่ไม่มีเน็ต: `images.sh save /mnt/nas/mls-images` (ทำหลังติดตั้งเสร็จ · ทุกครั้งที่เปลี่ยนรุ่น) → เครื่องสำรอง `images.sh load /mnt/nas/mls-images`
- ทุก service `restart: unless-stopped`
- **สร้างค่าลับใหม่ทั้งหมด** ในไฟล์ `.env` ของ Supabase บน server: `POSTGRES_PASSWORD` · `JWT_SECRET` (สุ่ม ≥ 40 ตัว) · `ANON_KEY` / `SERVICE_ROLE_KEY` (สร้างจาก `JWT_SECRET` ใหม่) · `DASHBOARD_USERNAME/PASSWORD` · `SECRET_KEY_BASE` · `VAULT_ENC_KEY`
  - ห้ามใช้ค่าตัวอย่างในไฟล์ `.env.example` ของ Supabase และห้ามใช้ค่าของเครื่อง dev
  - เก็บสำเนาค่าลับไว้ในที่ปลอดภัยนอก server (ต้องใช้ตอนกู้เครื่องสำรอง) · ห้าม commit · ห้ามส่งในแชต

### เครือข่าย
**เช็กก่อนซื้อ / ก่อนวันตัด (รอผู้ใช้ — ยังไม่รู้รุ่น router):**
- router ทำ DHCP reservation (จอง IP ตาม MAC) ได้ไหม · ทำ Local DNS / DNS override ได้ไหม (เช่น MikroTik / pfSense / OPNsense / UniFi ได้ · router ของผู้ให้บริการเน็ตมักทำไม่ได้)
- ทำไม่ได้ → ใช้ DNS บน server เอง (container `dnsmasq` ตอบแค่ชื่อแอป ที่เหลือส่งต่อ) แล้วตั้ง DHCP ให้แจก IP ของ server เป็น DNS · หรือเปลี่ยน router
- วงของแท็บเล็ต (คนละ segment) วิ่งถึงวงของ server ได้ไหม (ระหว่าง VLAN / subnet ต้องเปิด TCP 443 ขาเข้า server) — ตอนทดสอบเสิร์ฟจากคอมออฟฟิศได้ แปลว่าวงนั้นวิ่งถึงวงออฟฟิศได้แล้ว
- จุดเดียวที่ทำให้ทั้งโรงงานหยุด = switch / router / AP ตัวหลัก → ต่อเข้า UPS ตัวเดียวกับ server

- **Static IP** ของ server ตั้งที่ router (จองตาม MAC) — ไฟดับแล้ว IP ไม่เปลี่ยน
- **Local DNS Override**: ตั้งที่ router (หรือ DNS ในวง LAN) ให้ `app.<โดเมน>` ชี้ไป Static IP ของ server
  - ทุกเครื่องในโรงงาน (คอมออฟฟิศ / แท็บเล็ต / จอ TV) ต้องได้ DNS ตัวนี้จาก DHCP — **รวมวงของแท็บเล็ตที่อยู่คนละ segment** และวงนั้นต้องส่งข้อมูลถึง server พอร์ต 443 ได้
  - DNS สาธารณะของโดเมน **ไม่ต้องมี A record** ชี้ IP ภายใน (เลี่ยงเราเตอร์ที่บล็อก DNS rebinding ทั้งหมด) · ใช้แค่ระเบียน TXT ที่ Caddy สร้างเองตอนขอใบรับรอง
  - เน็ตนอกดับ: เปิด `https://app.<โดเมน>` ได้ 100% เพราะชื่อและใบรับรองอยู่ในวง LAN
  - ทดสอบ: ถอดสาย WAN ของ router แล้วเปิดแอปจากแท็บเล็ต / คอม ต้องเข้าได้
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
ใส่ในไฟล์ `.env.production.local` (git ไม่เก็บ) → `npm run build` จาก **tag `go-live-sec-1`** (= `go-live-sec` + แก้ปุ่ม "ไทย" หน้าเครื่อง 1 บรรทัด CSS · ไม่แตะ SQL · ไม่ใช่ `local-test`) → คัดลอก `dist/` ไปที่ server

---

## 2. ซ้อมบนเครื่อง server จริงก่อนวันตัด (ทำได้หลายรอบ ไม่กระทบ Cloud)
1. ติดตั้งตามหัวข้อ 1 · ผู้ใช้ dump จาก Cloud (แบบเดียวกับ 14 ธ.ค.) + export ไฟล์ Storage (หัวข้อ 3 ขั้น 2–3)
2. กู้และรันตามหัวข้อ 3 ขั้น 4–8 ทุกขั้น
3. `scripts/acceptance.mjs` ผ่าน `https://app.<โดเมน>` ต้องผ่านครบ
4. ทดสอบมือบนแท็บเล็ต Android จริง (หัวข้อ 4)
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
   **ไฟล์ SQL / สคริปต์ทั้งหมดในหัวข้อนี้ เอาจาก branch `local-test` (0fc8f35 ขึ้นไป)** — tag `go-live-sec-1` ใช้ build เว็บ (`dist/`) อย่างเดียว · ใน tag ไม่มี `go-live-local-storage.sql` / `scripts/storage-copy.mjs` / `deploy/local/` และ `go-live-anon-check.sql` ของ tag มีแค่ 9 ข้อ (ขาดข้อ 10 packing-photos) · `go-live-1/2/sec*.sql` เหมือนกันทั้งสองที่
   1. `go-live-local-storage.sql` — policy ของ Storage ที่ Cloud มีแต่ dump ไม่รวม (ไม่มี = อัปรูปแพ็กจากหน้าเครื่องไม่ได้)
   2. `go-live-1.sql` → `go-live-1-check.sql` = `✓ ครบ 126/126`
   3. `go-live-2.sql` → `go-live-2-check.sql` = `✓ ครบ 176/176` (ก่อนรันชุด 3 · หลังรันชุด 3 ดูหมายเหตุใต้ข้อ 5)
   4. `go-live-sec.sql` → `go-live-sec-check.sql` = `✓ ครบ 8/8`
   5. `go-live-anon-check.sql` = `✓ ครบ 10/10`

   **หมายเหตุหลังรันชุด 3 (`go-live-3.sql`)**: `go-live-2-check.sql` (ล็อกที่ tag `go-live-2` แก้ไม่ได้) จะขึ้น `✗ ได้ 173/176` + แถว ✗ 3 แถวคือ `record_machine_work` ตัวเดิม 9 พารามิเตอร์ · `backup_extra_import` (ไฟล์ 42 เปลี่ยนเนื้อโค้ด) · `session_takeover` (ไฟล์ 43) = **ปกติ**
   (ชุด 3 ลบตัวเดิมแล้วสร้างตัวใหม่ / แทนเนื้อโค้ด · `go-live-3-check.sql` ต้อง `✓ ครบ` ซึ่งตรวจทั้งว่าตัวเดิมหายจริงและตัวใหม่ตรง) · ✗ แถวอื่น หรือ `go-live-3-check` ไม่ครบ = ผิด หยุดดูก่อน
   `restore-check.sh` / `npm run verify` / `npm run rehearse` ตัดสินแบบนี้ให้อัตโนมัติ (ยอมเฉพาะแถวที่ประกาศ `gone_fn` / `fn` ใน `go-live-3-check.sql`)

   ⚠ **ห้ามกด "ปิดโปรเจค" ในระบบจริง ก่อนรันชุด 3** (correction-log 11 · ไฟล์ 42): ฐานก่อนชุด 3 สำรองรายวัน (`cron_daily_backup` / ปุ่มในหน้า Set)
   จะล้มทั้งก้อนทุกวันทันทีที่มีโปรเจกต์ปิดแม้ตัวเดียว (ทุกโปรเจกต์ไม่ได้จุดกู้คืนใหม่ · หน้าเว็บไม่เตือน) · backup ชั้นนอก (`deploy/local/backup.sh` = pg_dump) ไม่โดน
   ถ้าจำเป็นต้องปิดก่อน: รันเฉพาะไฟล์ 42 (`migration-backup-closed-2026-12-15.sql` · รันซ้ำได้ · ไม่ลบข้อมูล) ก่อนกดปิด แล้วตรวจ
   `select count(*) from project_backups where kind = 'closed'` หลังรอบสำรองถัดไป ต้อง ≥ 1 · เคยปิดไปแล้ว = รันไฟล์ 42 ทันที รอบสำรองถัดไปจะกลับมาเอง
6. **นำไฟล์ Storage เข้า server แล้วเทียบ**:
   ```
   DST_URL=https://app.<โดเมน> DST_SERVICE_KEY=<service key ของ server> node scripts/storage-copy.mjs import --dir=.sim/storage-export-<วันที่>
   DST_URL=https://app.<โดเมน> DST_SERVICE_KEY=<service key ของ server> node scripts/storage-copy.mjs compare --dir=.sim/storage-export-<วันที่>
   ```
   compare ต้อง `✓ ตรงทุก bucket`: จำนวนแถวใน `storage.objects` ต่อ bucket เท่ากับ manifest (ไม่ขาด ไม่เกิน) และทุกไฟล์ดาวน์โหลดได้ sha256 ตรง (มีไฟล์จริงบนดิสก์ ไม่ใช่มีแค่แถว)
7. **Build + วาง `dist/`** (หัวข้อ 1 Build · tag `go-live-sec-1`) แล้ว `docker compose ... up -d caddy`
8. **ตรวจรับ**: รุ่น image ก่อน แล้วผ่านเส้นทางจริง Caddy → Kong → PostgREST / storage-api / realtime:
   ```
   deploy/local/images.sh check          # ต้อง ✓ รุ่น image ตรงไฟล์ล็อก (ไม่ตรง = หยุด แก้ก่อน)
   BASE=https://app.<โดเมน> ANON_KEY=<ANON_KEY ใหม่> SERVICE_KEY=<service key ของ server> node scripts/acceptance.mjs
   ```
   ต้อง `✓ ตรวจรับผ่าน` ครบทุกข้อ: หน้าเว็บ / sw.js / manifest / API · ไฟล์แบบ go-live-sec 31 ข้อ · รูปแพ็ก 6 ข้อ · Realtime WebSocket · เก็บกวาด
9. **ทดสอบมือบนแท็บเล็ต Android จริง** (หัวข้อ 4) + รายการทดสอบ `GO-LIVE.md` ข้อ 1–22 + S1–S4 ด้วยโปรเจค `TEST-GOLIVE` (ลบทิ้งเมื่อเสร็จ)
10. **งานตั้งเวลา (pg_cron)**: dump ของ Cloud **ไม่มี** ตาราง `cron.job` (ตรวจ dump 14 ธ.ค. แล้ว: 0 แถว) → งานตั้งเวลาไม่ย้ายมาเอง
    - ก่อนวันตัด ผู้ใช้ดูบน Cloud (SQL Editor): `select jobname, schedule, command from cron.job;` แล้วส่งให้ Claude แค่ชื่องาน + เวลา + ชื่อฟังก์ชันที่เรียก
    - สร้างบน server ด้วย `cron.schedule(...)` ชุดเดียวกัน (ไม่สร้างงานของ Edge Function ที่ไม่ใช้แล้ว) · ตรวจ `select count(*) from cron.job`
    - สำรองรายวันในแอป (`cron_daily_backup`) มีทางสำรองอยู่แล้ว: เปิดหน้าออฟฟิศ = เรียก `ensure_daily_backup` ทุกวัน — แต่ชั้นนอกเครื่อง (หัวข้อ 5) ต้องมีเสมอ
11. **ติดตั้ง backup แล้วรันครั้งแรกทันที** (หัวข้อ 5) ก่อนเปิดให้หน้างาน · ต้องได้ `✓ backup ครบ` + `restore-check.sh` ผ่าน
12. แจ้งหน้างานใช้ `https://app.<โดเมน>` · ตั้งหน้าแรก / ไอคอนบนแท็บเล็ต / จอ TV ใหม่

### ถ้าต้องย้อน (ก่อนหรือหลังเปิดใช้)
- Cloud ยังไม่ถูกแตะ → แจ้งหน้างานกลับไปใช้เว็บเดิม · **ข้อมูลที่กรอกบนเครื่อง local หลังเปิดใช้จะไม่อยู่บน Cloud** (ต้องกรอกซ้ำ) → ตัดสินใจไป / ไม่ไป ให้จบที่ขั้น 9–11 ก่อนเปิดใช้
- ถ้าปัญหาอยู่ที่ปุ่มหน้าเครื่องหลังแก้ CSS (ไม่น่าเกิด): build `dist/` จาก tag `go-live-sec` แทน `go-live-sec-1` — SQL เหมือนกัน ไม่ต้องรันอะไรเพิ่ม
- ถ้าปัญหาอยู่ที่ไฟล์แบบ (S1–S4 ไม่ผ่าน): (ถ้าขึ้น sec2 แล้ว รัน `go-live-sec2-rollback.sql` ก่อนสุด · ถ้าขึ้นชุด 3 แล้ว รัน `rollback-upload-ticket-session.sql` ก่อน — ไฟล์ 47) รัน `go-live-sec-rollback.sql` บน server แล้ว build `dist/` จาก tag `go-live-2` แทน (ซ้อมแล้วใน `rehearse` ขั้น 8) · ช่องโหว่ไฟล์แบบกลับมาในวง LAN — แก้แล้วขึ้นใหม่

#### ถอยชุด 3 เฉพาะ "กันสแกนจบงานซ้ำ" (open-questions #5 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: หน้างานบันทึกงานปกติไม่ได้เพราะกฎใหม่ (เช่น ป้ายใบละชิ้นที่ต้องบันทึกซ้ำจริง) และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5) · บอกหน้างานพักสแกน 2–3 นาที (งานที่สแกนระหว่างนั้นเข้าคิวเครื่อง ไม่หาย)
2. รัน `rollback-scan-dup.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-scan-dup.sql` (ทรานแซกชันเดียว: พังกลางทาง = ไม่เปลี่ยนอะไร · รันซ้ำได้)
   ผล: `record_machine_work` กลับเป็นตัว 9 พารามิเตอร์ของชุด 2 · `list_pack_conflicts` กลับเป็นตัวของ #4 · `station_progress` กลับเป็นตัวเดิม
   (การรอออฟฟิศยกเลิก / ปิดโปรเจกต์ของ #10 อยู่ในฟังก์ชันเดียวกัน → หายไปด้วย · ถ้าจะถอยแค่ #10 ใช้หัวข้อ "สแกนรอออฟฟิศ…" ด้านล่าง)
3. ตรวจ: `go-live-2-check.sql` ต้องได้ `✓ ครบ 176/176` · `go-live-anon-check.sql` ต้องผ่าน (`go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถวของงานนี้ = ถูกต้อง)
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (เว็บชุด 3 ส่ง `p_queued` / `p_type` → ฐานไม่รู้จัก → ลองใหม่แบบไม่ส่งเอง) · หรือ build จาก tag `go-live-sec-1` ก็ได้ (เรียกแบบ 9 พารามิเตอร์อยู่แล้ว)
5. แถวที่ลงไว้ใน `sync_dead_letter` (`detail.type = scan_conflict`) อยู่ต่อ — ออฟฟิศดู / กด ✓ จัดการแล้ว ได้ที่การ์ด Admin "งานค้างซิงค์" (แถบบนหน้ารายงานข้อมูลสแกนจะไม่แสดงหลังถอย)
ซ้อมแล้ว: pytest `test_sd_016` รันไฟล์นี้ในทรานแซกชันบนฐานในเครื่อง → ชุด 2 กลับ `✓ ครบ 176/176` · ไม่มีฟังก์ชันซ้ำชื่อ · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "ประวัติแก้ BOM" (open-questions #2 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: กด "บันทึก BOM" / ปล่อยงาน / บันทึกคลังแบบ แล้วตั้ง BOM ไม่ได้เพราะส่วนประวัติ และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5) · บอกออฟฟิศพักแก้ BOM / ปล่อยงาน 2–3 นาที (หน้าเครื่องสแกนต่อได้ ไม่เกี่ยว)
2. รัน `rollback-bom-history.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-bom-history.sql` (ทรานแซกชันเดียว: พังกลางทาง = ไม่เปลี่ยนอะไร · รันซ้ำได้)
   ผล: `authz_set_bom` กลับเป็นตัว 3 พารามิเตอร์เดิม (เนื้อโค้ด + สิทธิ์ตามฐานจริง) · `authz_bom_history` ถูกลบ · **ตาราง `bom_history` และประวัติที่มีอยู่ไม่ลบ** (ปิดสิทธิ์ anon อยู่แล้ว · ไม่มีใครเขียนเพิ่มหลังถอย)
3. ตรวจ: `go-live-2-check.sql` ได้ผลเท่าเดิม (ฟังก์ชันนี้ไม่อยู่ในรายการชุด 2) · `go-live-anon-check.sql` ต้องผ่าน · `go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถวของงานนี้ = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (เว็บชุด 3 ส่ง `p_source` → ฐานไม่รู้จัก → ลองใหม่แบบไม่ส่งเอง · ปุ่ม "ประวัติ" ขึ้นว่าฐานยังไม่รองรับ) · หรือ build จาก tag `go-live-sec-1` ก็ได้ (เรียก 3 พารามิเตอร์อยู่แล้ว)
ซ้อมแล้ว: pytest `test_bh_016` รันไฟล์นี้ในทรานแซกชันบนฐานในเครื่อง → ตัวเดิม md5 ตรงสำเนาฐานจริง · ไม่มีฟังก์ชันซ้ำชื่อ · ประวัติไม่หาย · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "สแกนรอออฟฟิศยกเลิก / ปิดโปรเจกต์" (open-questions #10 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: หน้าเครื่องบันทึกช้า / ขึ้น "หมดเวลา" บ่อยตอนออฟฟิศกด Modify หรือปิดโปรเจกต์ และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5) · บอกหน้างานพักสแกน 1–2 นาที (งานที่สแกนระหว่างนั้นเข้าคิวเครื่อง ไม่หาย)
2. รัน `rollback-scan-lock.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-scan-lock.sql` (ทรานแซกชันเดียว: พังกลางทาง = ไม่เปลี่ยนอะไร · รันซ้ำได้)
   ผล: `record_machine_work` กลับเป็นตัวของไฟล์ 38 (กันสแกนซ้ำ #5 ยังอยู่) · ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม
   ลำดับ: ถ้าจะถอย #5 ด้วย ให้รันไฟล์นี้**ก่อน** `rollback-scan-dup.sql` · ถอย #5 ไปแล้ว = ไม่ต้องรันไฟล์นี้ (ไฟล์หยุดเองพร้อมข้อความ "ไม่พบ record_machine_work ตัว 10 พารามิเตอร์" · ไม่เปลี่ยนอะไร)
3. ตรวจ: md5 ของ `record_machine_work` = `2a4f35291cf3381efb70c0aa4587217c` · `go-live-2-check.sql` ได้ผลเท่าเดิม · `go-live-anon-check.sql` ต้องผ่าน · `go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถว `record_machine_work` = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (ไม่มีอะไรที่เว็บเรียกเปลี่ยน)
ซ้อมแล้ว: pytest `test_sr_007` / `test_sr_008` (รันผิดลำดับ → หยุดเอง แม้ไม่ตั้ง ON_ERROR_STOP) รันไฟล์นี้ในทรานแซกชัน + รันจริง 2 รอบบนฐานในเครื่อง (แล้วใส่ไฟล์ 40 กลับ) → md5 ตรงไฟล์ 38 · สิทธิ์เดิม · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "แพ็กรอออฟฟิศปิดโปรเจกต์ / ยกเลิก" (open-questions #12 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: สเตชันประกอบ / แพ็กบันทึกช้า / ขึ้น "หมดเวลา" บ่อยตอนออฟฟิศปิดโปรเจกต์หรือกด Modify และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5) · บอกสเตชันแพ็กพัก 1–2 นาที (ระหว่างนั้นเข้าคิวเครื่อง ไม่หาย)
2. รัน `rollback-pack-lock.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-pack-lock.sql` (ทรานแซกชันเดียว · รันซ้ำได้)
   ผล: `record_assembly_batch` กลับเป็นตัวของไฟล์ 37 (แพ็กตามจำนวนบนป้าย #4 ยังอยู่) · ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม
   ลำดับ: ถ้าจะถอย #4 ด้วย ใช้หัวข้อถัดไปอย่างเดียวพอ · ถอย #4 ไปแล้ว = ไฟล์นี้หยุดเองพร้อมข้อความ "ไม่พบ record_assembly_batch ตัว 8 พารามิเตอร์" (ไม่เปลี่ยนอะไร แม้ไม่ตั้ง ON_ERROR_STOP)
3. ตรวจ: md5 ของ `record_assembly_batch` = `555daf7aa580b16d426c0022a2ff024d` · `go-live-anon-check.sql` ต้องผ่าน · `go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถว `record_assembly_batch` = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (ไม่มีอะไรที่เว็บเรียกเปลี่ยน)
ซ้อมแล้ว: pytest `test_pl_007` (ในทรานแซกชัน + รันผิดลำดับผ่าน psql แบบไม่ตั้ง ON_ERROR_STOP) + รันจริง 2 รอบบนฐานในเครื่อง → md5 ตรงไฟล์ 37 · สิทธิ์เดิม · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "แพ็กตามจำนวนบนป้าย" (open-questions #4 / #11 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: หน้างานแพ็กไม่ได้เพราะกฎโควตาบั้งใหม่ (เช่น ป้ายที่ต้องใส่หลายบั้งจริง) และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5) · บอกสเตชันแพ็กพัก 1–2 นาที
2. รัน `rollback-packing-qty.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-packing-qty.sql` (ทรานแซกชันเดียว · รันซ้ำได้ · รันได้ทั้งก่อน / หลังหัวข้อข้างบน)
   ผล: `record_assembly_batch` กลับเป็นตัว 7 พารามิเตอร์ของฐานจริง (ไม่คุมโควตาบั้ง · การรอออฟฟิศของ #12 หายไปด้วย) · `remove_assembly_child` กลับเป็นตัวของฐานจริง
   ตัวช่วย `_asm_lock_units` / `_pkg_lot_packed` / `_pkg_holders` ถูกลบ · **เก็บ** `list_pack_conflicts` (ออฟฟิศยังดูรายการชนค้าง · #5 ใช้ร่วม) และข้อมูลแพ็ก / แถวชนค้างทั้งหมด
   สิทธิ์: ตามฐานจริงหลังแพตช์ go-live-sec (PUBLIC / anon / authenticated / service_role — go-live-sec ไม่ได้ revoke PUBLIC ของ 2 ตัวนี้ · เท่ากับตอนชุด 3)
3. ตรวจ: md5 `record_assembly_batch` = `2bf7926250bab13421d8ceee29d2280c` · `remove_assembly_child` = `b3ddc8993a20455f0f4fe8dbb009e436` · `go-live-sec-check.sql` ✓ ครบ 8/8 · `go-live-anon-check.sql` ต้องผ่าน
   `go-live-2-check.sql` ได้ผลเท่าเดิม (2 ตัวนี้ไม่อยู่ในรายการชุด 2) · `go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถวของ #4 / #12 = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (เว็บชุด 3 ซิงค์คิวส่ง `p_partial` → ฐานไม่รู้จัก → เรียกใหม่แบบ 7 ค่าเอง) · หรือ build จาก tag `go-live-sec-1` (เรียก 7 ค่าอยู่แล้ว)
5. กลับมาใช้ #4 / #12 ใหม่: รัน `go-live-3.sql` ทั้งไฟล์ (ไฟล์ 37 สร้าง `list_pack_conflicts` ตัวเก่า → ไฟล์ 38 ในไฟล์เดียวกันลบให้เอง · อย่ารันไฟล์ 37 เดี่ยวๆ)
ซ้อมแล้ว: pytest `test_pl_008` (ในทรานแซกชัน 2 รอบ · md5 + สิทธิ์ตรงสำเนาฐานจริง · sec-check ✓ · anon-check เท่าเดิมทุกแถว) + รันจริง 2 รอบบนฐานในเครื่อง แล้วแพ็กผ่านโค้ดเว็บจริงทั้งรุ่นปัจจุบันและ go-live-sec-1 (ออนไลน์ + คิวออฟไลน์) ผ่าน → ใส่ชุด 3 กลับ · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "ตัวตรวจ admin ของ Export / นำเข้าก้อนเสริม" (ไฟล์ 42 · correction-log 11 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: ปุ่ม Export / นำเข้าในหน้า Set ของ admin ใช้ไม่ได้ (ขึ้น unauthorized / forbidden ทั้งที่ล็อกอินใหม่แล้ว) และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5)
2. รัน `rollback-backup-closed.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-backup-closed.sql` (ทรานแซกชันเดียว · รันซ้ำได้)
   ผล: `backup_extra_export` / `backup_extra_import` กลับเป็นตัวเดิม (session ที่ถูกแทน / ถูกบังคับออกเรียกได้อีก) · ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม
   **คงไว้**: ข้อห้าม `project_backups_kind_check` ที่รับ `'closed'` (หดกลับ = สำรองรายวันล้มเมื่อมีโปรเจกต์ปิด และจะล้มถ้ามีแถวชุดปิดแล้ว) · ไฟล์ไม่มีคำสั่งแก้ตาราง / ข้อมูล
3. ตรวจ: md5 `backup_extra_export` = `0df0ea829feb3ebc4b6709d0ab48c04b` · `backup_extra_import` = `cd4e3e03e3c474db0289d8dcf96ad556` · `go-live-anon-check.sql` ต้องผ่าน
   `go-live-2-check.sql` แถว ✗ ลดลง 1 (`backup_extra_import` กลับเป็น ✓) · `go-live-3-check.sql` จะขึ้น ✗ เฉพาะ 2 แถว `fn` ของ `backup_extra_*` = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (ไม่มีอะไรที่เว็บเรียกเปลี่ยน)
ซ้อมแล้ว: pytest `test_bc_008` (ในทรานแซกชัน · มีแถวชุดปิดอยู่ก่อน · รัน 2 รอบ · ใส่ไฟล์ 42 กลับ) · `test_bc_009` (เนื้อโค้ด = สำเนาฐานจริง / ไฟล์ 36) + รันจริง 2 รอบบนฐานในเครื่อง → md5 ตรง · สิทธิ์เดิม → ใส่ไฟล์ 42 กลับ · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "เปลี่ยนรหัส = ตัด session อื่น · token ที่ถูกแทน takeover ไม่ได้" (ไฟล์ 43 · correction-log 12 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: เปลี่ยนรหัสผ่าน หรือ "ใช้เครื่องนี้แทน" ตอนล็อกอิน ใช้ไม่ได้หลังขึ้นชุด 3 และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5)
2. รัน `rollback-session-cut.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-session-cut.sql` (ทรานแซกชันเดียว · รันซ้ำได้)
   ผล: `change_my_password` / `session_takeover` กลับเป็นตัวก่อนชุด 3 (ตัวฐานจริง / ตัวของ go-live-1 · เปลี่ยนรหัสไม่ตัดเครื่องอื่น · token ที่ถูกแทนเปลี่ยนรหัส / takeover ได้อีก) · ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม
   ไม่คืน: session ที่ถูกตัดไปแล้วตอนเปลี่ยนรหัส (เครื่องนั้นล็อกอินใหม่ · งานค้างในคิวหน้าเครื่องส่งต่อหลังล็อกอิน)
3. ตรวจ: md5 `change_my_password` = `01a10752c072005ca8ed33b452e7cfc0` · `session_takeover` = `965aa478170ad9fa15504dbda154c4f9` · `go-live-anon-check.sql` ต้องผ่าน
   `go-live-2-check.sql` แถว ✗ ลดลง 1 (`session_takeover` กลับเป็น ✓) · `go-live-3-check.sql` จะขึ้น ✗ เฉพาะ 2 แถว `fn` ของไฟล์ 43 = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (ชื่อ / พารามิเตอร์ที่เว็บเรียกไม่เปลี่ยน)
ซ้อมแล้ว: pytest `test_sc_007` (ในทรานแซกชัน · รัน 2 รอบ · ใส่ไฟล์ 43 กลับ) · `test_sc_008` (เนื้อโค้ด = สำเนาฐานจริง / go-live-1) + รันจริง 2 รอบบนฐานในเครื่อง → md5 ตรง · สิทธิ์เดิม → ใส่ไฟล์ 43 กลับ · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "แก้สแกนใช้กฎเดียวกับการสแกน" (ไฟล์ 44 · correction-log 13 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: ออฟฟิศแก้ / ลบสแกนไม่ได้หลังขึ้นชุด 3 และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5)
2. รัน `rollback-edit-scan-guard.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-edit-scan-guard.sql` (ทรานแซกชันเดียว · รันซ้ำได้)
   ผล: `edit_scan` กลับเป็นตัวก่อนชุด 3 (ไม่มีเพดานจำนวน · รับค่าติดลบ · แก้บนโปรเจกต์ปิด / รีลีสยกเลิกได้) · ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม
3. ตรวจ: md5 `edit_scan` = `75e8c3df42313239ac54f9743288c415` · `go-live-anon-check.sql` ต้องผ่าน
   `go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถว `fn` ของ `edit_scan` = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (หน้าออฟฟิศแค่ไม่เจอเหตุผลใหม่อีก)
ซ้อมแล้ว: pytest `test_es_012` (ในทรานแซกชัน · รัน 2 รอบ · ใส่ไฟล์ 44 กลับ) · `test_es_013` (เนื้อโค้ด = สำเนาฐานจริง) · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "ตั๋วอัปโหลดผูก session · PDF เขียนเฉพาะออฟฟิศ" (ไฟล์ 47 · correction-log 16 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: อัปรูปแพ็ก / เปิด / อัป PDF แบบ ไม่ได้หลังขึ้นชุด 3 และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5)
2. รัน `rollback-upload-ticket-session.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-upload-ticket-session.sql` (ทรานแซกชันเดียว · รันซ้ำได้)
   ผล: ตัวออก / ตัวตรวจตั๋ว 4 ตัวกลับเป็นตัวก่อนชุด 3 · ลบ policy "mls release-pdfs office insert / update / delete" · ฟังก์ชัน `_release_pdf_write_ok` / `_release_pdf_ticket_role` · คอลัมน์ `upload_tickets.session_token`
3. ตรวจ: md5 (ตัด CR) `packing_upload_ticket` = `d867d19891ddb1e714b0bed126ba9bbe` · `release_pdf_ticket` = `d0ea8ebb8230097283e8986af4853cc8` · `_upload_ticket_ok` = `584163655fa25b294513b53c50c19dba` · `_release_pdf_ticket_ok` = `3fb58e5eadfe5814645aa54fd8be1eed` · `go-live-sec-check.sql` ต้อง 8/8
   `go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถวของไฟล์ 47 = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้
ถ้าต้องถอย go-live-sec ด้วย (`go-live-sec-rollback.sql`): รันไฟล์นี้ก่อนเสมอ — กลับลำดับ = policy เขียน PDF ของไฟล์ 47 ค้าง แต่ตัวออกตั๋วถูกลบ → อัป / ลบ PDF ไม่ได้ (แก้: รันไฟล์นี้ตามทีหลังได้ · ทรานแซกชันเดียว)
ซ้อมแล้ว: pytest `test_tk_009` (ในทรานแซกชัน · รัน 2 รอบ · ต่อด้วย `go-live-sec-rollback.sql` ทั้ง 2 ลำดับ) · `test_tk_010` (เนื้อโค้ด = สำเนาฐานจริง / `go-live-sec.sql`) · ยังไม่ได้ซ้อมบนเครื่อง server จริง

#### ถอยชุด 3 เฉพาะ "ทางสแกน QR เก่าใช้กฎเดียวกับสแกนหลัก" (ไฟล์ 46 · correction-log 15 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: งานเก่าที่ค้างในคิวแท็บเล็ตซิงค์ไม่ขึ้นหลังขึ้นชุด 3 และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5)
2. รัน `rollback-old-qr-scan-guard.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-old-qr-scan-guard.sql` (ทรานแซกชันเดียว · รันซ้ำได้)
   ผล: `record_scan_by_qr` / `record_scan_by_qr_idem` กลับเป็นตัวก่อนชุด 3 (รับโปรเจกต์ปิด / รีลีสยกเลิก / บัญชีปิดอีก) · ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม
3. ตรวจ: md5 (ตัด CR) `record_scan_by_qr` = `0b7de40955173939ebe09186ddbe3c21` · `record_scan_by_qr_idem` = `65abfe768efd4b07d7e8a14d69bb3f55` · `go-live-anon-check.sql` ต้องผ่าน
   `go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถว `fn` ของ 2 ตัวนี้ = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้

#### ถอยชุด 3 เฉพาะ "ย้อน Modify ต่ำกว่ายอดที่ทำแล้วไม่ได้" (ไฟล์ 45 · correction-log 14 · หลังขึ้นชุด 3 แล้ว)
ใช้เมื่อ: ออฟฟิศย้อน / ยกเลิก M ไม่ได้หลังขึ้นชุด 3 และรอแก้ไม่ได้ · ไม่ต้องถอยทั้งชุด 3 · ไม่ลบข้อมูล
1. สำรองฐานก่อน (`deploy/local/backup.sh` หัวข้อ 5)
2. รัน `rollback-revert-produced-guard.sql` บน server ด้วย `psql -v ON_ERROR_STOP=1 -f rollback-revert-produced-guard.sql` (ทรานแซกชันเดียว · รันซ้ำได้)
   ผล: `revert_release_modify` กลับเป็นตัวก่อนชุด 3 (ย้อนแล้วจำนวนสั่งต่ำกว่าที่ทำแล้วได้อีก) · ชื่อ / พารามิเตอร์ / สิทธิ์ เดิม
3. ตรวจ: md5 `revert_release_modify` = `c004a3b96f021c2eeaf3a50f33b5a07c` · `go-live-anon-check.sql` ต้องผ่าน
   `go-live-3-check.sql` จะขึ้น ✗ เฉพาะแถว `fn` ของ `revert_release_modify` = ถูกต้อง
4. เว็บ: ใช้ `dist/` เดิมต่อได้ (หน้าออฟฟิศแค่ไม่เจอเหตุผลใหม่อีก)
ซ้อมแล้ว: pytest `test_rp_010` (ในทรานแซกชัน · รัน 2 รอบ · ตัวเดิมย้อนผ่านจริง) · `test_rp_011` (เนื้อโค้ด = สำเนาฐานจริง) · ยังไม่ได้ซ้อมบนเครื่อง server จริง

---

## 4. ทดสอบมือบนแท็บเล็ต Android จริง (ทำทุกครั้งก่อนเปิดใช้ · สคริปต์ตรวจแทนไม่ได้)
| # | ทำอะไร | ต้องเห็น |
|---|---|---|
| L1 | แท็บเล็ต Android (Chrome) เปิด `https://app.<โดเมน>/station` | ไม่มีคำเตือนใบรับรอง · แม่กุญแจปกติ |
| L2 | หน้าเครื่อง: กดสแกน QR ด้วยกล้อง สแกนป้ายจริง 1 ใบ | กล้องเปิด (ระบบถามสิทธิ์กล้องครั้งแรก) · อ่าน QR ได้ |
| L3 | **ออฟไลน์**: เปิดหน้าเครื่องค้างไว้ 1 นาที → ปิด Wi-Fi บนแท็บเล็ต → ปิดแอป / ดึงหน้าใหม่ | หน้าเครื่องยังเปิดขึ้น (service worker) · สแกน QR ได้ (ค้นจากข้อมูลออฟไลน์) · บันทึกเข้าคิว |
| L4 | เปิด Wi-Fi กลับ | คิวส่งขึ้นเอง · ยอดวันนี้เพิ่ม |
| L5 | **เน็ตนอกดับ**: ถอดสาย WAN ของ router แล้วทำ L1–L2 + ออฟฟิศ + จอ TV | ใช้ได้ปกติทุกหน้า |
| L6 | จอ TV `/dashboard` เปิดค้าง แล้วสแกนที่แท็บเล็ต | ตัวเลขเปลี่ยนเองภายใน ~5 วิ (จอโพลทุก 5 วิ) |
| L7 | แท็บเล็ตในวง segment อื่น ทำ L1–L2 | ผ่านเหมือนกัน |
| L8 | Chrome → "ติดตั้งแอป / เพิ่มลงหน้าจอหลัก" แล้วเปิดจากไอคอน · ทำ L2–L4 ซ้ำ | เปิดได้ · กล้องและคิวออฟไลน์ใช้ได้เหมือนใน Chrome |
| L9 | มีงานในคิว (ออฟไลน์) → ปิดจอ 10 นาที → ปัดแอปทิ้ง → เปิดใหม่ → ต่อ Wi-Fi | งานในคิวยังอยู่ครบ · ส่งขึ้นเอง ไม่ซ้ำ |

---

## 5. Backup (บังคับก่อนเปิดใช้)
`cron_daily_backup` ในแอปเก็บจุดกู้คืนไว้ในฐานเดียวกัน — SSD พัง / ไฟกระชาก / ransomware = หายพร้อมกัน จึงต้องมีชั้นนอกเครื่อง:

| ชั้น | อะไร | ที่ไหน | เก็บ |
|---|---|---|---|
| 0 | `cron_daily_backup` ในแอป (ของเดิม) — กู้รายโปรเจคจากหน้าออฟฟิศ | ในฐานเดียวกัน | ตามแอป |
| 1 | `backup.sh`: `pg_dump` ทั้งฐาน + ตัวไฟล์ทุก bucket **ต่อกันในรอบเดียว** + ค่าลับ / ใบรับรอง | NAS / external drive (แยกเครื่อง) | 14 วัน |
| 2 | ชั้น 1 ส่งผ่าน `rclone` remote แบบ **crypt** (เข้ารหัสก่อนออกจากเครื่อง) | คลาวด์ (Google Drive / Backblaze B2) | 30 วัน |
| 3 | external drive ลูกที่ 2 สลับเอากลับบ้าน / เก็บตู้เซฟทุกสัปดาห์ (ส่วนกันไฟไหม้ / ขโมย) | นอกโรงงาน | 1–2 ชุด |

### สคริปต์ (`deploy/local/` · ทดสอบแล้วในเครื่อง dev 14 ธ.ค. — ดูท้ายหัวข้อ)
| ไฟล์ | ทำอะไร |
|---|---|
| `backup.sh` | 1 ชุดต่อรอบ: `db.dump` · `storage.tar` · `secrets.tar` (roles + `.env` ของ Supabase + `caddy-data` · สิทธิ์ 600) · `counts.tsv` (จำนวนแถวทุกตาราง + ไฟล์ต่อ bucket) · `SHA256SUMS` · `DONE`<br>**ก่อนเริ่ม**: NAS ต้อง mount อยู่ (`BACKUP_MOUNT` — ไม่งั้นล้ม ไม่เขียนลงดิสก์ server) · กันรันซ้อน (`flock`) · ชุดดีล่าสุดเก่าเกิน `STALE_HOURS` = เตือน<br>**ตรวจตัวเองก่อนเขียน `DONE`**: ไฟล์ต่อ bucket = แถว `storage.objects` · `pg_restore` อ่านได้ · ขนาดไม่ลดฮวบจากชุดดีล่าสุด · SHA256 อ่านกลับตรง<br>**ลบชุดเก่าหลังชุดใหม่ผ่านตรวจครบเท่านั้น** (มี `DONE` + SHA ตรงอีกรอบ) · ลบเฉพาะที่เก่ากว่า `KEEP_DAYS` และไม่อยู่ใน `KEEP_MIN` ชุดดีล่าสุด (ล้มติดกันหลายคืน ชุดดีไม่หายหมด) · ไม่แตะโฟลเดอร์ที่ไม่ใช่ชื่อแบบ backup · คลาวด์กติกาเดียวกันหลัง `rclone check` ผ่าน<br>**ล้มที่ขั้นไหนก็ตาม** → โฟลเดอร์เปลี่ยนเป็น `<ชุด>.failed` (+ `FAILED` บอกเหตุ) · ชุดเก่าไม่ถูกลบ · แจ้งเตือน |
| `notify.sh` | แจ้งผลให้ `backup.sh` / `restore-check.sh`: ไฟล์สถานะ (`STATUS_FILE` + `.log`) ทุกครั้ง · webhook JSON (`ALERT_WEBHOOK` · Google Chat / Slack / Discord / Teams / raw) · อีเมล (`ALERT_EMAIL` ผ่าน `mail`) · ping (`PING_URL` ต่อท้าย `/fail` เมื่อล้ม) · ส่งไม่ออก = จดในไฟล์สถานะ ไม่ทำให้ backup ล้ม |
| `restore-check.sh` | ซ้อมกู้ **ไม่แตะระบบจริง**: กู้ `db.dump` ลงฐานชั่วคราว → SHA256 · จำนวนแถวทุกตาราง · ไฟล์ต่อ bucket · `go-live-2-check` / `go-live-sec-check` / `go-live-anon-check` → ลบฐานชั่วคราว · แจ้งผลผ่าน `notify.sh` (ล้มกลางทางก็แจ้ง) |
| `restore.sh` | กู้จริงลงเครื่องสำรอง (หัวข้อ 6) · ถามยืนยัน (พิมพ์ `RESTORE`) · ปฏิเสธชุดที่ไม่มี `DONE` / SHA ไม่ตรง · จบด้วย `images.sh check` (รุ่นไม่ตรง = ล้ม) |
| `docker-compose.pin.yml` · `images.sh` | ล็อกรุ่น image (tag + digest) · `images.sh check` / `list` / `pull` / `save` / `load` |
| `backup.env.example` | ค่าตั้ง → คัดลอกเป็น `/etc/mls-backup.env` (ไม่มีค่าลับ — URL webhook ใส่เฉพาะบน server) |
| `mls-backup.cron` | → `/etc/cron.d/mls-backup` · backup ทุกคืน **02:00** (ร่าง) · ซ้อมกู้อัตโนมัติวันที่ 1 ของเดือน 03:30 |
| `.gitattributes` | `*.sh` เป็น LF เสมอ (checkout บน Windows แล้วคัดลอกไป Ubuntu ไม่พัง) · สคริปต์ใน git เป็น `100755` (pytest TC-LOCAL ตรวจทั้งสองอย่าง) |

### ติดตั้งบน server (ทำครั้งเดียว)
1. mount NAS ถาวร (`/etc/fstab` · `nofail`) ที่ `/mnt/nas` · `mkdir /mnt/nas/mls-backup`
2. `cp deploy/local/backup.env.example /etc/mls-backup.env && chmod 600 /etc/mls-backup.env` แล้วแก้ path / ชื่อ container ให้ตรงเครื่อง
3. คลาวด์: `rclone config` (ในเครื่อง server เอง) สร้าง remote ปลายทาง + remote แบบ `crypt` ครอบ → ใส่ชื่อใน `RCLONE_REMOTE`
   - **รหัส crypt + ไฟล์ `rclone.conf` เก็บสำเนาไว้นอก server** (ตู้เซฟ / password manager ของบริษัท) — ไม่มี = เปิดสำเนาบนคลาวด์ไม่ได้ · ห้ามส่งในแชต / ห้าม commit
4. **แจ้งเตือน** (เลือกอย่างน้อย 2 ทาง — ไม่มีฝ่าย IT ต้องรู้เองเมื่อพัง):
   - **webhook ห้องแชตของทีม** (แนะนำ): Google Chat (Space → Apps & integrations → Webhooks) / Slack / Discord / Teams → ใส่ `ALERT_WEBHOOK` + `ALERT_FORMAT` ใน `/etc/mls-backup.env` (URL นี้ถือเป็นค่าลับ)
   - **อีเมล**: `apt install bsd-mailx msmtp-mta` + ตั้ง `/etc/msmtprc` (บัญชีส่งของบริษัท) → `ALERT_EMAIL`
   - **dead-man switch** (จับกรณี server ดับ / cron ไม่รัน ที่สคริปต์แจ้งเองไม่ได้): healthchecks.io (ฟรี) หรือ Uptime Kuma ในวง LAN → `PING_URL` · ตั้งเตือนเมื่อเกิน 26 ชม. ไม่มี ping หรือได้ `/fail`
   - ไฟล์สถานะ `/var/log/mls-backup.status` (1 บรรทัดล่าสุด) มีเสมอ แม้ไม่ได้ตั้งช่องทางไหน
   - ทดสอบช่องทาง: `ALERT_ON=always deploy/local/backup.sh` 1 รอบ → ต้องได้ข้อความในแชต / อีเมล
5. `cp deploy/local/mls-backup.cron /etc/cron.d/mls-backup` · `timedatectl set-timezone Asia/Bangkok`
6. รันมือ 1 รอบ: `deploy/local/backup.sh` → `✓ backup ครบ` · `deploy/local/restore-check.sh` → `✓ ซ้อมกู้ผ่าน 7/7`
7. ลองถอด NAS (umount) แล้วรัน `backup.sh` → ต้องล้ม + ได้แจ้งเตือน + ไม่มีโฟลเดอร์ใหม่บนดิสก์ server · mount คืน

### ดูแลประจำ
- **ทุกเช้า (อัตโนมัติ)**: ไม่มีแจ้งเตือน = backup เมื่อคืนผ่าน · มีแจ้งเตือน → `cat /var/log/mls-backup.status` · `tail -50 /var/log/mls-backup.log`
- **ทุกสัปดาห์**: สลับ external drive ลูกที่ 2 (คัดลอกชุดล่าสุดที่มี `DONE`)
- **วันที่ 1 ของเดือน (อัตโนมัติ)**: `restore-check.sh` ใน log ต้อง `✓ ซ้อมกู้ผ่าน`
- **ทุกเดือน (มือ)**: ซ้อมกู้เต็มลงเครื่องสำรอง (หัวข้อ 6) · ปีละครั้ง: ซ้อมดึงชุดจากคลาวด์ (`rclone copy`) แล้วกู้

### ทดสอบแล้ว (เครื่อง dev 14 ธ.ค. · ข้อมูลในเครื่อง)
- `backup.sh`: ~850 MB ต่อชุด · แถว 272,530 · ไฟล์ 5,198 = แถว `storage.objects` · ~12 วินาทีต่อรอบ
- **การลบชุดเก่า** (ชุดปลอมอายุ 70 วัน + ชุดล้ม + ชุดไม่มี DONE + โฟลเดอร์อื่น): `KEEP_MIN=2` → ลบ 3 เก็บชุดดีเก่า 1 ชุด · `KEEP_MIN=1` → ลบชุดดีเก่าชุดนั้น · โฟลเดอร์อื่นไม่ถูกแตะ
- **ล้ม → ไม่ลบอะไร**: ฐานต่อไม่ได้ → `.failed` + แจ้ง · dump เล็กลงฮวบ (จำลองชุดก่อน 300 MB) → ล้ม · NAS ไม่ได้ mount → ล้มก่อนสร้างโฟลเดอร์ · ชุดดีล่าสุดเก่า 70 วัน → เตือน "ไม่มี backup สำเร็จมา … ชั่วโมง"
- **แจ้งเตือน**: webhook 4 รูปแบบ JSON ถูก · ภาษาไทย / เครื่องหมายคำพูด / ขึ้นบรรทัดใหม่ไม่เพี้ยน · ping ไป `/fail` เมื่อล้ม · อีเมล (คำสั่ง mail จำลอง) ได้ทุกครั้งที่เตือน / ล้ม · สำเร็จไม่แจ้ง เว้น `ALERT_ON=always` · webhook ปลายทางปิด → จด "ส่งไม่ออก" ในไฟล์สถานะ backup ไม่ล้ม
- **บั๊กที่เจอระหว่างทดสอบและแก้แล้ว**: ฟังก์ชันหาชุดดีคืนค่าล้มเมื่อโฟลเดอร์สุดท้ายไม่ใช่ชุดดี → ขั้นลบชุดเก่าล้ม (ไม่ได้ลบอะไร) · `restore.sh` / `restore-check.sh` เลือกชุดล่าสุดไม่ได้ (ออกเงียบ) เมื่อชุดสุดท้ายเป็น `.failed`
- `restore-check.sh`: SHA ✓ · `pg_restore` error เฉพาะ pg_cron (คาดไว้ — สร้างได้แค่ในฐานชื่อ postgres) · แถวตรง 87 ตาราง · ไฟล์ตรง · `go-live-2-check` 176/176 · `go-live-sec-check` 8/8
  · `go-live-anon-check` 7/10 = **ตรงกับฐาน dev เอง** (สิทธิ์ dev หลวม) — บนเครื่องจริงต้อง 10/10
- `restore.sh` ลง **Supabase ชุดใหม่เอี่ยมแยกต่างหาก** (จำลองเครื่องสำรอง) 3 รอบ: แถวตรงทุกตาราง · ไฟล์ตรง · ค่าตั้งระดับฐานกลับมา · `go-live-2-check` 176/176 · `go-live-sec-check` 8/8 · `acceptance.mjs` ตรง Kong **40/40** · ~75 วินาที
  · รอบล่าสุด `images.sh check` จับ image ที่ไม่ตรงไฟล์ล็อกได้ 3 ตัว (storage-api / postgrest / realtime รุ่นใหม่กว่า) → `restore.sh` ล้ม ไม่ให้เปิดใช้
- `images.sh`: `check` กับเครื่อง dev ✓ 10/10 · ไฟล์ล็อกผิด digest → ✗ · `docker compose config` รวมไฟล์ล็อกถูก · `save` → ลบ image → `load` → หาเจอด้วย tag + digest (Docker แบบ containerd image store) · ไฟล์ image เสีย → ไม่โหลด
- กันพลาด: ชุดที่ไฟล์เสีย (SHA ไม่ตรง) → ไม่กู้ · ชุดที่ไม่มี `DONE` → ไม่กู้ · ตอบยืนยันผิด → ยกเลิก ไม่หยุด service
- ยังไม่ได้ทดสอบ: `rclone` / NAS จริง / `mail` + msmtp จริง / webhook ของห้องแชตจริง / ชื่อ container ของ compose ทางการ (ทดสอบกับชื่อของ `supabase start` ผ่านตัวแปร) / Ubuntu จริง (ทดสอบบน Git Bash + Docker Desktop)

## 6. เครื่องเสีย → กู้ลงเครื่องสำรอง (ไม่มีฝ่าย IT · เป้าหมายกลับมาใช้ได้ใน 30–45 นาที)
**พิมพ์หัวข้อนี้เป็นกระดาษแปะไว้ที่เครื่องสำรอง**
1. **ตัดสินใจว่าเสียจริง**: รีสตาร์ตเครื่องหลัก 1 ครั้ง (รอ 5 นาที) · ยังเข้าไม่ได้ / ดิสก์พัง / เปิดไม่ติด → ไปข้อ 2 · หน้าเครื่อง (แท็บเล็ต) ยังทำงานออฟไลน์ต่อได้ งานเข้าคิวรอ
2. **ถอดสาย LAN เครื่องหลัก** (กันสองเครื่องตอบพร้อมกันถ้ามันฟื้นขึ้นมา) · เสียบสาย + เปิดเครื่องสำรอง
3. **ตั้ง IP เดิม** ให้เครื่องสำรอง (แก้ DHCP reservation ที่ router เป็น MAC ของเครื่องสำรอง หรือแก้ Local DNS ให้ชื่อแอปชี้ IP เครื่องสำรอง)
4. **ค่าลับจาก backup**: mount NAS → `tar -C /tmp/r -xf <ชุดล่าสุด>/secrets.tar` → คัดลอก `supabase.env` เป็น `.env` ของ Supabase · `caddy-data.tar` แตกไปที่ `CADDY_DATA` → `rm -rf /tmp/r`
   - NAS เสียด้วย: ดึงชุดล่าสุดจากคลาวด์ `rclone copy mls-crypt:<ชุด> /mnt/restore/<ชุด>` (ต้องมี `rclone.conf` + รหัส crypt จากที่เก็บนอก server)
5. **เปิด Supabase** `docker compose -f docker-compose.yml -f /opt/mls/deploy/local/docker-compose.pin.yml up -d` รอ db healthy · ไม่มีเน็ต: `deploy/local/images.sh load /mnt/nas/mls-images` ก่อน · `deploy/local/images.sh check` ต้อง ✓
6. **กู้**: `deploy/local/restore.sh` (ชุดล่าสุดที่มี `DONE` · พิมพ์ `RESTORE`) → ต้อง `✓ กู้ข้อมูลครบ` และไม่มี `✗ รุ่น image ไม่ตรง` (มี = แก้ตามข้อความแล้วตรวจใหม่ ห้ามเปิดใช้)
7. **ตรวจ**: `go-live-2-check.sql` 176/176 (ถ้ารันชุด 3 แล้ว: `173/176` + ✗ เฉพาะ `record_machine_work` ตัวเดิม · `backup_extra_import` · `session_takeover` และ `go-live-3-check.sql` ต้อง ✓ ครบ — หมายเหตุหัวข้อ 3 ข้อ 5 · ถ้ารัน sec2 แล้ว: `go-live-sec2-check.sql` ✓ ครบ และ `go-live-3-check.sql` ✗ เฉพาะ 5 ตัวที่ sec2 แทน — ดู GO-LIVE.md หัวข้อแพตช์ความปลอดภัย 2) · `go-live-sec-check.sql` 8/8 · `go-live-anon-check.sql` 10/10 · `select count(*) from cron.job` เท่ากับเครื่องเดิม · `docker compose up -d caddy` · `acceptance.mjs` ผ่าน `https://app.<โดเมน>` ครบ
8. **แจ้งหน้างานใช้ต่อ** · แท็บเล็ตที่มีคิวค้างจะส่งขึ้นเอง (UUID กันซ้ำ) · ข้อมูลที่กรอกในออฟฟิศหลัง backup ล่าสุด (สูงสุด ~1 วัน) **หาย ต้องกรอกซ้ำ** — ถ้ารับไม่ได้ เพิ่มรอบ backup เป็นทุก 4–6 ชม. (เปลี่ยนแค่ cron · สคริปต์รองรับ)
9. หลังนิ่ง: ซ่อม / เปลี่ยนเครื่องหลัก → ทำให้เป็นเครื่องสำรองตัวใหม่ (ไม่ย้ายกลับกลางวัน)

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
| `deploy/local/Caddyfile` ฯลฯ | Caddy (HTTPS + เสิร์ฟ dist + ส่งต่อ API) | **ยังไม่ได้ทดสอบ** — ต้องมีโดเมน + เครื่องจริง |
| `deploy/local/backup.sh` · `notify.sh` · `restore-check.sh` · `restore.sh` | backup ชั้น 1–2 · แจ้งเตือน · ซ้อมกู้ · กู้ลงเครื่องสำรอง | ในเครื่อง dev + Supabase ชุดใหม่แยก (หัวข้อ 5 ท้าย) · ยังไม่ได้ทดสอบ rclone / NAS / mail / Ubuntu จริง |
| `deploy/local/docker-compose.pin.yml` · `images.sh` | ล็อก + ตรวจรุ่น image · เก็บ image ไว้ใช้แบบไม่มีเน็ต | `check` เครื่อง dev 10/10 · จับรุ่นไม่ตรงบนเครื่องสำรองจำลองได้ 3 ตัว · save / load |
| `rollback-scan-dup.sql` | ถอยชุด 3 เฉพาะกันสแกนซ้ำ (#5) กลับเป็นฟังก์ชันของชุด 2 / #4 | pytest `test_sd_016` ในทรานแซกชัน (ฐานในเครื่อง) · ยังไม่ได้ซ้อมบน server |
| `rollback-pack-lock.sql` | ถอยชุด 3 เฉพาะการรอออฟฟิศของสเตชันแพ็ก (#12) กลับเป็น `record_assembly_batch` ของไฟล์ 37 | pytest `test_pl_007` |
| `rollback-packing-qty.sql` | ถอยชุด 3 เฉพาะแพ็กตามจำนวนบนป้าย (#4 + #12) กลับเป็นตัวของฐานจริง · เก็บข้อมูล + `list_pack_conflicts` | pytest `test_pl_008` |
| `rollback-scan-lock.sql` | ถอยชุด 3 เฉพาะการรอออฟฟิศยกเลิก / ปิดโปรเจกต์ (#10) กลับเป็น `record_machine_work` ของไฟล์ 38 | pytest `test_sr_007` |
| `rollback-backup-closed.sql` | ถอยชุด 3 เฉพาะตัวตรวจ admin ของ `backup_extra_*` (ไฟล์ 42) · คงข้อห้ามที่รับ `'closed'` | pytest `test_bc_008` / `test_bc_009` |
| `rollback-session-cut.sql` | ถอยชุด 3 เฉพาะ `change_my_password` / `session_takeover` (ไฟล์ 43) · คืนตัวก่อนชุด 3 | pytest `test_sc_007` / `test_sc_008` |
| `rollback-edit-scan-guard.sql` | ถอยชุด 3 เฉพาะ `edit_scan` (ไฟล์ 44) · คืนตัวก่อนชุด 3 | pytest `test_es_012` / `test_es_013` |
| `rollback-revert-produced-guard.sql` | ถอยชุด 3 เฉพาะ `revert_release_modify` (ไฟล์ 45) · คืนตัวก่อนชุด 3 | pytest `test_rp_010` / `test_rp_011` |
| `rollback-old-qr-scan-guard.sql` | ถอยชุด 3 เฉพาะ `record_scan_by_qr` / `record_scan_by_qr_idem` (ไฟล์ 46) · คืนตัวก่อนชุด 3 | pytest `test_oq_008` / `test_oq_009` |
| `rollback-upload-ticket-session.sql` | ถอยชุด 3 เฉพาะตั๋วอัปโหลด (ไฟล์ 47) · คืน 4 ฟังก์ชันตัวก่อนชุด 3 · ลบ policy / ฟังก์ชัน / คอลัมน์ใหม่ | pytest `test_tk_009` / `test_tk_010` |
| `rollback-bom-history.sql` | ถอยชุด 3 เฉพาะประวัติแก้ BOM (#2) กลับเป็น `authz_set_bom` ตัวเดิม (เก็บตารางประวัติ) | pytest `test_bh_016` ในทรานแซกชัน (ฐานในเครื่อง) · ยังไม่ได้ซ้อมบน server |
| `npm run rehearse -- --web2=go-live-sec-1` | ซ้อมกู้ dump + ชุด 1 → 2 → sec + ถอยแพตช์ บนสำเนาข้อมูลจริง แล้วเปิดเว็บตัวปล่อยจริง | ผ่าน 10/10 (`go-live-sec` และ `go-live-sec-1` · 14 ธ.ค.) |

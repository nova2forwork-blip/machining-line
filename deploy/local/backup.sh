#!/usr/bin/env bash
# สำรองระบบทั้งชุดลงที่เก็บนอกเครื่อง (NAS / external drive) + สำเนาเข้ารหัสบนคลาวด์ (ถ้าตั้ง RCLONE_REMOTE)
#
# ใช้:  deploy/local/backup.sh [ไฟล์ค่าตั้ง]        (ไม่ใส่ = /etc/mls-backup.env · ดูตัวอย่าง deploy/local/backup.env.example)
# cron: ดู deploy/local/mls-backup.cron (ทุกคืน 02:00)
#
# ได้ 1 ชุดต่อรอบ: $BACKUP_DIR/<วันที่_เวลา>/
#   db.dump       pg_dump ทั้งฐาน postgres (custom format · ทุก schema: public / auth / storage / cron …)
#   storage.tar   ตัวไฟล์ทุก bucket ของ storage-api (แถวใน storage.objects อยู่ใน db.dump — ทำต่อกันทันทีในรอบเดียว)
#   secrets.tar   .env ของ Supabase + role (มีรหัสผ่าน) + ใบรับรองของ Caddy — สิทธิ์ 600 · ห้ามคัดลอกไปที่อื่นแบบไม่เข้ารหัส
#   counts.tsv    จำนวนแถวทุกตาราง (public / auth / storage) + ไฟล์ต่อ bucket — ใช้เทียบตอนกู้
#   SHA256SUMS    ตรวจว่าไฟล์ไม่เสีย · DONE = เขียนครบแล้ว (ชุดที่ไม่มี DONE = ล้มกลางทาง ห้ามใช้กู้)
# เก็บ KEEP_DAYS วัน (ลบชุดเก่ากว่านั้นเอง) · คลาวด์เก็บ RCLONE_KEEP_DAYS วัน
# ล้ม = exit ≠ 0 + บอกเหตุ · ถ้าตั้ง PING_URL จะยิงบอกผล (เช่น healthchecks) — ไม่ยิง = ให้ระบบแจ้งเตือนรู้ว่าไม่ได้ backup
set -euo pipefail

CONF="${1:-/etc/mls-backup.env}"
[ -f "$CONF" ] && . "$CONF"
: "${BACKUP_DIR:?ตั้ง BACKUP_DIR (ที่เก็บ backup นอกเครื่อง เช่น /mnt/nas/mls-backup)}"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
STORAGE_CONTAINER="${STORAGE_CONTAINER:-supabase-storage}"
STORAGE_PATH="${STORAGE_PATH:-/var/lib/storage}"
KEEP_DAYS="${KEEP_DAYS:-14}"
RCLONE_KEEP_DAYS="${RCLONE_KEEP_DAYS:-30}"
MIN_RATIO="${MIN_RATIO:-50}"   # db.dump เล็กกว่าชุดก่อนเกินกี่ % = ผิดปกติ → ล้ม

ping() { [ -n "${PING_URL:-}" ] && curl -fsS -m 10 --retry 3 "$PING_URL$1" -o /dev/null || true; }
fail() { echo "✗ backup ล้ม: $*" >&2; ping /fail; exit 1; }
trap 'fail "คำสั่งบรรทัด $LINENO ล้ม"' ERR

STAMP="$(date +%Y-%m-%d_%H%M)"
SET="$BACKUP_DIR/$STAMP"
mkdir -p "$SET"; chmod 700 "$SET"
umask 077
echo "· backup → $SET"
ping /start

PSQL=(docker exec -i "$DB_CONTAINER" psql -X -q -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1 -tA -F $'\t')

# 1) ฐานข้อมูล (snapshot เดียวกันทั้งฐาน) → 2) ไฟล์ Storage ทันทีหลังจากนั้น
#    custom format เก็บค่าตั้งระดับฐาน (ALTER DATABASE … SET ของ Supabase) ไว้ในตัว — restore.sh ใช้ pg_restore --create
docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -h localhost -d postgres -Fc -Z 6 > "$SET/db.dump"
docker exec "$STORAGE_CONTAINER" tar -C "$STORAGE_PATH" -cf - . > "$SET/storage.tar"

# 3) ค่าลับ / ใบรับรอง (ไม่ใช่ข้อมูลงาน แต่ต้องมีตอนกู้ลงเครื่องสำรอง)
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
docker exec "$DB_CONTAINER" pg_dumpall -U supabase_admin -h localhost --roles-only > "$TMP/roles.sql"
[ -n "${SUPA_ENV_FILE:-}" ] && [ -f "$SUPA_ENV_FILE" ] && cp "$SUPA_ENV_FILE" "$TMP/supabase.env" || echo "⚠ ไม่มี SUPA_ENV_FILE — ชุดนี้ไม่มี .env ของ Supabase"
[ -n "${CADDY_DATA:-}" ] && [ -d "$CADDY_DATA" ] && tar -C "$CADDY_DATA" -cf "$TMP/caddy-data.tar" . || echo "⚠ ไม่มี CADDY_DATA — ชุดนี้ไม่มีใบรับรอง (ขอใหม่ได้ ถ้าออกเน็ตได้)"
[ -n "${EXTRA_FILES:-}" ] && for f in $EXTRA_FILES; do [ -f "$f" ] && cp "$f" "$TMP/"; done
tar -C "$TMP" -cf "$SET/secrets.tar" .
chmod 600 "$SET"/*

# 4) จำนวนแถว (นับจริง ไม่ใช่ค่าประมาณ) + ไฟล์ต่อ bucket
"${PSQL[@]}" > "$SET/counts.tsv" <<'SQL'
select 'table', format('%I.%I', table_schema, table_name),
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_schema in ('public', 'auth', 'storage') and table_type = 'BASE TABLE'
union all
select 'bucket_rows', bucket_id, count(*)::text from storage.objects group by bucket_id
order by 1, 2;
SQL
tar -tf "$SET/storage.tar" | awk -F/ '!/\/$/ && NF >= 5 { n[$4]++ } END { for (b in n) printf "bucket_files\t%s\t%d\n", b, n[b] }' | sort >> "$SET/counts.tsv"

# 5) ตรวจตัวเอง: ไฟล์ต่อ bucket = แถว · ขนาดไม่ลดฮวบ · pg_restore อ่านไฟล์ได้
CHK="$(awk -F'\t' '$1=="bucket_rows"{r[$2]=$3} $1=="bucket_files"{f[$2]=$3} END{for(b in r) if (r[b]!=f[b]+0) printf "%s แถว %s ไฟล์ %d; ", b, r[b], f[b]+0}' "$SET/counts.tsv")"
[ -z "$CHK" ] || fail "ไฟล์ใน Storage ไม่ตรงกับแถว: $CHK"
docker exec -i "$DB_CONTAINER" pg_restore -l < "$SET/db.dump" > /dev/null || fail "db.dump อ่านไม่ได้"
PREV="$(ls -1d "$BACKUP_DIR"/*/ 2>/dev/null | grep -v "/$STAMP/" | sort | tail -1 || true)"
if [ -n "$PREV" ] && [ -f "$PREV/DONE" ]; then
  A=$(stat -c %s "$SET/db.dump"); B=$(stat -c %s "$PREV/db.dump")
  [ $((A * 100)) -ge $((B * MIN_RATIO)) ] || fail "db.dump เล็กลงผิดปกติ ($A จาก $B ไบต์) — ตรวจก่อน (ข้อมูลหาย?)"
fi
(cd "$SET" && sha256sum db.dump storage.tar secrets.tar counts.tsv > SHA256SUMS)
date -Iseconds > "$SET/DONE"

# 6) ลบชุดเก่า (เฉพาะโฟลเดอร์ชื่อแบบ backup)
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??_????' -mtime +"$KEEP_DAYS" -exec rm -rf {} +

# 7) สำเนาบนคลาวด์ (rclone remote แบบ crypt — เข้ารหัสก่อนออกจากเครื่อง)
if [ -n "${RCLONE_REMOTE:-}" ]; then
  rclone copy "$SET" "$RCLONE_REMOTE/$STAMP" --transfers 2 --retries 5
  rclone check "$SET" "$RCLONE_REMOTE/$STAMP" --one-way >/dev/null 2>&1 || rclone check "$SET" "$RCLONE_REMOTE/$STAMP" --one-way --download
  rclone delete "$RCLONE_REMOTE" --min-age "${RCLONE_KEEP_DAYS}d" --rmdirs || true
fi

SIZE="$(du -sh "$SET" | cut -f1)"
ROWS="$(awk -F'\t' '$1=="table"{s+=$3} END{print s}' "$SET/counts.tsv")"
FILES="$(awk -F'\t' '$1=="bucket_files"{s+=$3} END{print s+0}' "$SET/counts.tsv")"
echo "✓ backup ครบ · $SIZE · แถว $ROWS · ไฟล์ $FILES${RCLONE_REMOTE:+ · ส่งคลาวด์แล้ว}"
ping ""

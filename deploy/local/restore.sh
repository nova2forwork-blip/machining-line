#!/usr/bin/env bash
# กู้ระบบจริงจาก backup 1 ชุด ลงเครื่องที่ติดตั้ง Supabase ไว้แล้ว (เครื่องสำรอง / เครื่องใหม่ / เครื่องเดิมหลังฐานเสีย)
# ⚠ ล้างฐาน postgres และไฟล์ Storage ของเครื่องนี้ทิ้ง แล้วแทนด้วยของใน backup — ใช้ตอนเครื่องหลักเสียเท่านั้น
#
# ใช้:  deploy/local/restore.sh <โฟลเดอร์ชุด backup> [ไฟล์ค่าตั้ง]          (ไม่ใส่ชุด = ชุดล่าสุดที่มี DONE)
#       ถามยืนยันก่อนล้าง (พิมพ์ RESTORE) · ไม่ถาม: YES=1
#
# ก่อนรัน: เครื่องนี้ใช้ .env ของ Supabase ชุดเดียวกับใน backup (secrets.tar → supabase.env) — กุญแจ / รหัสฐาน
#   ต้องตรงกับหน้าเว็บที่ build ไว้และ role ที่จะกู้ · Supabase รุ่น image ต้องตรงกับเครื่องเดิม (GO-LIVE-LOCAL.md หัวข้อ 1)
#
# ทำ: ตรวจ SHA256 → หยุด service ที่ต่อฐาน → role (รหัสจาก backup) → ลบ / สร้างฐาน postgres ใหม่จาก db.dump
#     → เปิด storage แล้วแทนไฟล์ทั้งหมด → เปิด service คืน → นับแถวทุกตาราง + ไฟล์ต่อ bucket เทียบ counts.tsv
set -euo pipefail

SET="${1:-}"; CONF="${2:-/etc/mls-backup.env}"
[ -f "$CONF" ] && . "$CONF"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
STORAGE_CONTAINER="${STORAGE_CONTAINER:-supabase-storage}"
STORAGE_PATH="${STORAGE_PATH:-/var/lib/storage}"
# service ที่ต่อฐาน postgres อยู่ (ชื่อ container ของ docker compose ทางการ) — ต้องหยุดก่อนลบฐาน
APP_CONTAINERS="${APP_CONTAINERS:-supabase-auth supabase-rest realtime-dev.supabase-realtime supabase-meta supabase-pooler supabase-edge-functions supabase-analytics supabase-studio}"
if [ -z "$SET" ]; then SET="$(ls -1d "${BACKUP_DIR:?}"/*/ | sort | while read -r d; do if [ -f "$d/DONE" ]; then echo "$d"; fi; done | tail -1)"; fi
[ -n "$SET" ] || { echo "✗ ไม่พบชุด backup ที่มี DONE ใน ${BACKUP_DIR:-?}"; exit 1; }
SET="${SET%/}"
[ -f "$SET/DONE" ] || { echo "✗ $SET ไม่มี DONE (backup ไม่ครบ) — เลือกชุดอื่น"; exit 1; }
PSQL() { docker exec -i "$DB_CONTAINER" psql -X -q -U supabase_admin -h localhost -v ON_ERROR_STOP=1 -tA -F $'\t' "$@"; }

echo "· กู้จาก $SET (backup เมื่อ $(cat "$SET/DONE"))"
(cd "$SET" && sha256sum -c --quiet SHA256SUMS) || { echo "✗ ไฟล์ backup เสีย (SHA256SUMS ไม่ตรง) — เลือกชุดอื่น"; exit 1; }
if [ "${YES:-0}" != 1 ]; then
  read -r -p "จะล้างฐานและไฟล์ Storage ของเครื่องนี้ แล้วแทนด้วย backup ชุดนี้ — พิมพ์ RESTORE เพื่อทำต่อ: " ans
  [ "$ans" = RESTORE ] || { echo "ยกเลิก"; exit 1; }
fi

STOPPED=""
for c in $APP_CONTAINERS "$STORAGE_CONTAINER"; do
  if docker inspect "$c" >/dev/null 2>&1; then docker stop "$c" >/dev/null; STOPPED="$STOPPED $c"; fi
done
trap 'echo "✗ กู้ล้มที่บรรทัด $LINENO — service ที่หยุดไว้:$STOPPED (ยังไม่ได้เปิดคืน)" >&2' ERR
echo "· หยุดแล้ว:$STOPPED"

# role + รหัสผ่านตาม backup (มีอยู่แล้ว = ข้ามสร้าง แต่ ALTER ตั้งรหัสให้ตรง)
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
tar -C "$TMP" -xf "$SET/secrets.tar" ./roles.sql
grep -vE '^(CREATE ROLE (postgres|supabase_admin);|ALTER ROLE (postgres|supabase_admin) )' "$TMP/roles.sql" \
  | docker exec -i "$DB_CONTAINER" psql -X -q -U supabase_admin -h localhost -d template1 2>&1 | grep -vE 'already exists|^$' || true

# ฐาน postgres ใหม่ทั้งฐาน (รวม auth / storage / cron · ค่าตั้งระดับฐานจาก --create ตอน backup)
PSQL -d template1 -c "drop database if exists postgres with (force)"
ERRS="$(docker exec -i "$DB_CONTAINER" pg_restore -U supabase_admin -h localhost -d template1 --create --exit-on-error 2>&1 < "$SET/db.dump" || echo "pg_restore: error: exit $?")"
if printf '%s\n' "$ERRS" | grep -q 'pg_restore: error'; then
  echo "✗ pg_restore ล้ม:"; printf '%s\n' "$ERRS" | grep -E 'error' | head -5 | cut -c1-200; exit 1
fi
echo "· กู้ฐานแล้ว"

# ไฟล์ Storage: เปิด storage-api แล้วแทนไฟล์ทั้งหมดใน volume
docker start "$STORAGE_CONTAINER" >/dev/null
docker exec "$STORAGE_CONTAINER" sh -c "find '$STORAGE_PATH' -mindepth 1 -maxdepth 1 -exec rm -rf {} +"
docker exec -i "$STORAGE_CONTAINER" tar -C "$STORAGE_PATH" -xf - < "$SET/storage.tar"
echo "· คืนไฟล์ Storage แล้ว"

for c in $STOPPED; do [ "$c" = "$STORAGE_CONTAINER" ] || docker start "$c" >/dev/null; done
trap - ERR
echo "· เปิด service คืนแล้ว"

# เทียบกับตอน backup
GOT="$(PSQL -d postgres <<'SQL'
select 'table', format('%I.%I', table_schema, table_name),
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables where table_schema in ('public', 'auth', 'storage') and table_type = 'BASE TABLE'
union all select 'bucket_rows', bucket_id, count(*)::text from storage.objects group by bucket_id order by 1, 2;
SQL
)"
# ตารางประวัติ migration ของ service เอง (storage-api / gotrue รันเพิ่มตอนเปิด ถ้า image ใหม่กว่าเครื่องเดิม) — แยกเตือน ไม่ใช่ข้อมูลหาย
SVC='^table	(storage\.migrations|auth\.schema_migrations)	'
DIFF="$(diff <(grep -E '^(table|bucket_rows)' "$SET/counts.tsv" | grep -vE "$SVC" | sort) <(printf '%s\n' "$GOT" | grep -vE "$SVC" | sort) | grep -E '^[<>]' || true)"
SVCD="$(diff <(grep -E "$SVC" "$SET/counts.tsv" | sort) <(printf '%s\n' "$GOT" | grep -E "$SVC" | sort) | grep -E '^>' | cut -f2 | tr '\n' ' ' || true)"
[ -z "$SVCD" ] || echo "⚠ service รัน migration เพิ่มเอง ($SVCD) = image ใหม่กว่าเครื่องเดิม — ข้อมูลงานไม่กระทบ (ดูผลตรวจรุ่น image ด้านล่าง)"
FILES="$(docker exec "$STORAGE_CONTAINER" sh -c "cd '$STORAGE_PATH' && find . -type f" | awk -F/ 'NF >= 5 { n[$4]++ } END { for (b in n) printf "%s\t%d\n", b, n[b] }' | sort)"
ROWS="$(printf '%s\n' "$GOT" | awk -F'\t' '$1=="bucket_rows"{print $2"\t"$3}' | sort)"
JOBS="$(PSQL -d postgres -c "select count(*) from cron.job" 2>/dev/null || echo "?")"
NR="$(awk -F'\t' '$1=="table"{s+=$3} END{print s}' "$SET/counts.tsv")"
# รุ่น image ของเครื่องนี้ต้องตรงไฟล์ล็อก (go-live-sec อาศัยพฤติกรรมของ storage-api รุ่นที่ทดสอบ)
echo "· ตรวจรุ่น image (deploy/local/images.sh check):"
IMG_OK=1; "$(dirname "$0")/images.sh" check || IMG_OK=0
if [ -z "$DIFF" ] && [ "$FILES" = "$ROWS" ]; then
  echo "✓ กู้ข้อมูลครบ: แถวตรงทุกตาราง ($NR แถว) · ไฟล์ Storage ตรงกับแถวทุก bucket · งานตั้งเวลา (pg_cron) $JOBS งาน"
  if [ "$IMG_OK" = 1 ]; then
    echo "  ต่อ: รัน go-live-2-check / go-live-sec-check / go-live-anon-check + scripts/acceptance.mjs (GO-LIVE-LOCAL.md หัวข้อ 6)"
  else
    echo "✗ แต่รุ่น image ไม่ตรงไฟล์ล็อก — ยังไม่เปิดให้หน้างานใช้: docker compose -f docker-compose.yml -f deploy/local/docker-compose.pin.yml up -d แล้วตรวจใหม่"
    exit 1
  fi
else
  echo "✗ กู้ไม่ครบ: ตารางที่จำนวนไม่ตรง $(printf '%s\n' "$DIFF" | cut -f2 | sort -u | grep -c . || true) · ไฟล์ Storage $([ "$FILES" = "$ROWS" ] && echo ตรง || echo ไม่ตรง)"
  exit 1
fi

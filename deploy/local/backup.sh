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
#   SHA256SUMS    ตรวจว่าไฟล์ไม่เสีย · DONE = ตรวจครบแล้ว (ชุดที่ไม่มี DONE ห้ามใช้กู้)
# ล้มกลางทาง → โฟลเดอร์ถูกเปลี่ยนชื่อเป็น <วันที่_เวลา>.failed (+ ไฟล์ FAILED บอกเหตุ) · แจ้งเตือนผ่าน notify.sh
#
# ลบชุดเก่า — ทำหลังชุดใหม่ผ่านตรวจครบ (มี DONE + SHA256 ตรง) เท่านั้น และไม่ลบถ้าชุดดีจะเหลือน้อยกว่า KEEP_MIN:
#   ลบเฉพาะชุดที่เก่ากว่า KEEP_DAYS วัน (ดูจากชื่อโฟลเดอร์) และไม่อยู่ใน KEEP_MIN ชุดดีล่าสุด
#   → backup ล้มติดกันหลายคืน ชุดดีเก่า ๆ ไม่ถูกลบจนหมด · คลาวด์ใช้กติกาเดียวกัน (RCLONE_KEEP_DAYS)
set -euo pipefail

CONF="${1:-/etc/mls-backup.env}"
[ -f "$CONF" ] && . "$CONF"
. "$(dirname "$0")/notify.sh"
: "${BACKUP_DIR:?ตั้ง BACKUP_DIR (ที่เก็บ backup นอกเครื่อง เช่น /mnt/nas/mls-backup)}"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
STORAGE_CONTAINER="${STORAGE_CONTAINER:-supabase-storage}"
STORAGE_PATH="${STORAGE_PATH:-/var/lib/storage}"
KEEP_DAYS="${KEEP_DAYS:-14}"
KEEP_MIN="${KEEP_MIN:-7}"
RCLONE_KEEP_DAYS="${RCLONE_KEEP_DAYS:-30}"
MIN_RATIO="${MIN_RATIO:-50}"       # db.dump เล็กกว่าชุดดีล่าสุดเกินกี่ % = ผิดปกติ → ล้ม
STALE_HOURS="${STALE_HOURS:-30}"   # ชุดดีล่าสุดเก่ากว่านี้ = เตือน (backup ล้มมาหลายคืน)
STATUS_FILE="${STATUS_FILE:-/var/log/mls-backup.status}"
BACKUP_MOUNT="${BACKUP_MOUNT:-}"   # ตั้ง = ต้องเป็นจุด mount จริง (กัน NAS หลุดแล้วเขียนลงดิสก์ server เงียบ ๆ)
NAME_RE='^20[0-9][0-9]-[01][0-9]-[0-3][0-9]_[0-2][0-9][0-5][0-9]$'

SET=""; TMP=""; OK=0; STAGE="เริ่ม"; FAIL_MSG=""
fail() { FAIL_MSG="$*"; exit 1; }
on_exit() {
  local rc=$?
  [ -n "$TMP" ] && rm -rf "$TMP"
  [ "$OK" = 1 ] && return 0
  local msg="${FAIL_MSG:-คำสั่งล้มที่ขั้น \"$STAGE\" (exit $rc)}"
  echo "✗ backup ล้ม: $msg" >&2
  if [ -n "$SET" ] && [ -d "$SET" ] && [ ! -f "$SET/DONE" ]; then
    printf '%s\n%s\n' "$(date -Iseconds)" "$msg" > "$SET/FAILED" 2>/dev/null || true
    mv "$SET" "$SET.failed" 2>/dev/null || true
  fi
  notify fail "backup ล้ม" "$msg"$'\n'"ชุดดีล่าสุด: $(last_good_name || echo ไม่มี) · log: /var/log/mls-backup.log"
}
trap on_exit EXIT

good_sets() {   # ชุดดี (มี DONE) เรียงเก่า → ใหม่
  local d n
  for d in "$BACKUP_DIR"/*/; do
    [ -d "$d" ] || continue; n="$(basename "$d")"
    if [[ "$n" =~ $NAME_RE ]] && [ -f "$d/DONE" ]; then echo "$n"; fi   # if (ไม่ใช่ &&) — ตัวสุดท้ายไม่ใช่ชุดดีต้องไม่ทำให้ฟังก์ชันล้ม
  done | sort
}
last_good_name() { good_sets 2>/dev/null | tail -1 | grep . ; }

# ── 0) ก่อนเริ่ม: ที่เก็บพร้อมไหม · ไม่มีอีกตัวรันอยู่ · ชุดดีล่าสุดเก่าเกินไหม
STAGE="ตรวจที่เก็บ backup"
if [ -n "$BACKUP_MOUNT" ]; then
  command -v mountpoint >/dev/null 2>&1 || fail "ตั้ง BACKUP_MOUNT แล้วแต่ไม่มีคำสั่ง mountpoint (util-linux)"
  mountpoint -q "$BACKUP_MOUNT" || fail "ที่เก็บ backup ($BACKUP_MOUNT) ไม่ได้ mount — NAS / drive หลุด? (ไม่เขียนลงดิสก์ server แทน)"
fi
[ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ] || fail "เขียน $BACKUP_DIR ไม่ได้"
exec 9>"$BACKUP_DIR/.lock"
if command -v flock >/dev/null 2>&1; then flock -n 9 || fail "มี backup อีกรอบรันอยู่"; fi
PREV="$(last_good_name || true)"
if [ -n "$PREV" ]; then
  AGE_H=$(( ( $(date +%s) - $(date -r "$BACKUP_DIR/$PREV/DONE" +%s) ) / 3600 ))
  [ "$AGE_H" -le "$STALE_HOURS" ] || notify warn "ไม่มี backup สำเร็จมา $AGE_H ชั่วโมง" "ชุดดีล่าสุด: $PREV — กำลังลองรอบนี้"
fi

STAMP="$(date +%Y-%m-%d_%H%M)"
SET="$BACKUP_DIR/$STAMP"
[ ! -e "$SET" ] || { SET=""; fail "มีชุดชื่อ $STAMP อยู่แล้ว (รันซ้ำในนาทีเดียวกัน)"; }
mkdir "$SET"; chmod 700 "$SET"
umask 077
echo "· backup → $SET"
[ -n "${PING_URL:-}" ] && curl -fsS -m 10 --retry 3 "$PING_URL/start" >/dev/null 2>&1 || true

PSQL=(docker exec -i "$DB_CONTAINER" psql -X -q -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1 -tA -F $'\t')

# ── 1) ฐานข้อมูล (snapshot เดียวกันทั้งฐาน) → 2) ไฟล์ Storage ทันทีหลังจากนั้น
#    custom format เก็บค่าตั้งระดับฐาน (ALTER DATABASE … SET ของ Supabase) ไว้ในตัว — restore.sh ใช้ pg_restore --create
STAGE="pg_dump ฐานข้อมูล"
docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -h localhost -d postgres -Fc -Z 6 > "$SET/db.dump"
STAGE="คัดลอกไฟล์ Storage"
docker exec "$STORAGE_CONTAINER" tar -C "$STORAGE_PATH" -cf - . > "$SET/storage.tar"

# ── 3) ค่าลับ / ใบรับรอง (ไม่ใช่ข้อมูลงาน แต่ต้องมีตอนกู้ลงเครื่องสำรอง)
STAGE="เก็บค่าลับ / ใบรับรอง"
TMP="$(mktemp -d)"
docker exec "$DB_CONTAINER" pg_dumpall -U supabase_admin -h localhost --roles-only > "$TMP/roles.sql"
WARN=""
if [ -n "${SUPA_ENV_FILE:-}" ] && [ -f "$SUPA_ENV_FILE" ]; then cp "$SUPA_ENV_FILE" "$TMP/supabase.env"; else WARN="$WARN ไม่มี .env ของ Supabase (SUPA_ENV_FILE) ·"; fi
if [ -n "${CADDY_DATA:-}" ] && [ -d "$CADDY_DATA" ]; then tar -C "$CADDY_DATA" -cf "$TMP/caddy-data.tar" .; else WARN="$WARN ไม่มีใบรับรอง Caddy (CADDY_DATA) ·"; fi
for f in ${EXTRA_FILES:-}; do if [ -f "$f" ]; then cp "$f" "$TMP/"; else WARN="$WARN ไม่มี $f ·"; fi; done
tar -C "$TMP" -cf "$SET/secrets.tar" .
chmod 600 "$SET"/*

# ── 4) จำนวนแถว (นับจริง ไม่ใช่ค่าประมาณ) + ไฟล์ต่อ bucket
STAGE="นับแถว / ไฟล์"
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

# ── 5) ตรวจตัวเอง: ไฟล์ต่อ bucket = แถว · pg_restore อ่านไฟล์ได้ · ขนาดไม่ลดฮวบจากชุดดีล่าสุด → SHA256 → DONE
STAGE="ตรวจชุดใหม่"
CHK="$(awk -F'\t' '$1=="bucket_rows"{r[$2]=$3} $1=="bucket_files"{f[$2]=$3} END{for(b in r) if (r[b]!=f[b]+0) printf "%s แถว %s ไฟล์ %d; ", b, r[b], f[b]+0; for(b in f) if (!(b in r)) printf "%s มีไฟล์ %d แต่ไม่มีแถว; ", b, f[b]}' "$SET/counts.tsv")"
[ -z "$CHK" ] || fail "ไฟล์ใน Storage ไม่ตรงกับแถว: $CHK"
docker exec -i "$DB_CONTAINER" pg_restore -l < "$SET/db.dump" > /dev/null || fail "db.dump อ่านไม่ได้"
grep -q '^table' "$SET/counts.tsv" || fail "นับแถวไม่ได้ (counts.tsv ว่าง)"
if [ -n "$PREV" ]; then
  A=$(stat -c %s "$SET/db.dump"); B=$(stat -c %s "$BACKUP_DIR/$PREV/db.dump")
  [ $((A * 100)) -ge $((B * MIN_RATIO)) ] || fail "db.dump เล็กลงผิดปกติ ($A จาก $B ไบต์ ของชุด $PREV) — ตรวจก่อน (ข้อมูลหาย?) · ชุดเก่าไม่ถูกลบ"
fi
(cd "$SET" && sha256sum db.dump storage.tar secrets.tar counts.tsv > SHA256SUMS && sha256sum -c --quiet SHA256SUMS) || fail "SHA256 ของชุดใหม่ไม่ตรง (ดิสก์ / NAS มีปัญหา?)"
date -Iseconds > "$SET/DONE"

# ── 6) ลบชุดเก่า — ถึงตรงนี้ได้แปลว่าชุดใหม่ผ่านตรวจครบแล้วเท่านั้น
STAGE="ลบชุดเก่า"
[ -f "$SET/DONE" ] && (cd "$SET" && sha256sum -c --quiet SHA256SUMS) || fail "ชุดใหม่ยังไม่ผ่านตรวจ — ไม่ลบชุดเก่า"
CUTOFF="$(date -d "-$KEEP_DAYS days" +%Y-%m-%d_%H%M)"
KEEP="$(good_sets | tail -n "$KEEP_MIN")"
PRUNED=0
for d in "$BACKUP_DIR"/*/; do
  n="$(basename "$d")"; base="${n%.failed}"
  [[ "$base" =~ $NAME_RE ]] || continue          # ไม่ใช่โฟลเดอร์ backup → ไม่แตะ
  [ "$base" \< "$CUTOFF" ] || continue            # ยังไม่เก่าพอ
  grep -qxF "$n" <<< "$KEEP" && continue          # อยู่ใน KEEP_MIN ชุดดีล่าสุด → เก็บ
  rm -rf "${d%/}"; PRUNED=$((PRUNED + 1))
done

# ── 7) สำเนาบนคลาวด์ (rclone remote แบบ crypt — เข้ารหัสก่อนออกจากเครื่อง) · ลบของเก่าบนคลาวด์หลังส่ง + ตรวจชุดใหม่ผ่านแล้ว
if [ -n "${RCLONE_REMOTE:-}" ]; then
  STAGE="ส่งคลาวด์ (rclone)"
  rclone copy "$SET" "$RCLONE_REMOTE/$STAMP" --transfers 2 --retries 5
  STAGE="ตรวจสำเนาบนคลาวด์"
  rclone check "$SET" "$RCLONE_REMOTE/$STAMP" --one-way >/dev/null 2>&1 || rclone check "$SET" "$RCLONE_REMOTE/$STAMP" --one-way --download
  STAGE="ลบชุดเก่าบนคลาวด์"
  RCUT="$(date -d "-$RCLONE_KEEP_DAYS days" +%Y-%m-%d_%H%M)"
  RDIRS="$(rclone lsf "$RCLONE_REMOTE" --dirs-only | sed 's#/$##' | grep -E "$NAME_RE" | sort || true)"
  RKEEP="$(printf '%s\n' "$RDIRS" | tail -n "$KEEP_MIN")"
  for n in $RDIRS; do
    [ "$n" \< "$RCUT" ] || continue
    grep -qxF "$n" <<< "$RKEEP" && continue
    rclone purge "$RCLONE_REMOTE/$n" || WARN="$WARN ลบ $n บนคลาวด์ไม่ได้ ·"
  done
fi

SIZE="$(du -sh "$SET" | cut -f1)"
ROWS="$(awk -F'\t' '$1=="table"{s+=$3} END{print s}' "$SET/counts.tsv")"
FILES="$(awk -F'\t' '$1=="bucket_files"{s+=$3} END{print s+0}' "$SET/counts.tsv")"
OK=1
SUMMARY="$STAMP · $SIZE · แถว $ROWS · ไฟล์ $FILES · ชุดดี $(good_sets | grep -c .) ชุด (ลบเก่า $PRUNED)${RCLONE_REMOTE:+ · ส่งคลาวด์แล้ว}"
echo "✓ backup ครบ · $SUMMARY"
if [ -n "$WARN" ]; then notify warn "backup ครบ แต่มีของขาด" "$SUMMARY"$'\n'"${WARN% ·}"; else notify ok "backup ครบ" "$SUMMARY"; fi

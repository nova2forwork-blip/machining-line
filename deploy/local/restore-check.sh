#!/usr/bin/env bash
# ซ้อมกู้ backup 1 ชุด โดยไม่แตะระบบที่ใช้งานอยู่: กู้ db.dump ลงฐานชั่วคราวในเครื่องเดียวกัน แล้วตรวจ
#   ไฟล์ไม่เสีย (SHA256SUMS) · จำนวนแถวทุกตารางเท่า counts.tsv · ไฟล์ Storage ต่อ bucket เท่ากับแถว
#   ไฟล์ตรวจขึ้นระบบ (go-live-2-check / go-live-sec-check / go-live-anon-check) ผ่านบนฐานที่กู้
#   (ฐานหลังชุด 3: go-live-2-check ยอม ✗ เฉพาะฟังก์ชันที่ชุด 3 แทน — b2-check.sh — และต้อง go-live-3-check ✓)
#
# ใช้:  deploy/local/restore-check.sh <โฟลเดอร์ชุด backup> [ไฟล์ค่าตั้ง]  (ไม่ใส่ชุด = ชุดล่าสุดที่มี DONE)
# ทำเดือนละครั้ง (หรือหลังเปลี่ยนเครื่อง / อัปเดต image) · ฐานชั่วคราวชื่อ $CHECK_DB ลบเองเมื่อจบ (KEEP=1 = เก็บไว้ดู)
set -euo pipefail

SET="${1:-}"; CONF="${2:-/etc/mls-backup.env}"
[ -f "$CONF" ] && . "$CONF"
. "$(dirname "$0")/notify.sh"
. "$(dirname "$0")/b2-check.sh"
STATUS_FILE="${STATUS_FILE:-/var/log/mls-backup.status}"
FINISHED=0; FAILS=""
# ล้มกลางทาง (คำสั่งไหนพัง) ก็ต้องแจ้ง — ไม่ให้ซ้อมกู้พังเงียบ
trap 'rc=$?; [ "$FINISHED" = 1 ] || notify fail "ซ้อมกู้ backup ล้มกลางทาง" "ชุด: ${SET:-ไม่พบชุดที่มี DONE} · exit $rc · log: /var/log/mls-backup.log"' EXIT
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
CHECK_DB="${CHECK_DB:-mls_restore_check}"
REPO="${REPO:-$(cd "$(dirname "$0")/../.." && pwd)}"
if [ -z "$SET" ]; then SET="$(ls -1d "${BACKUP_DIR:?}"/*/ 2>/dev/null | sort | while read -r d; do if [ -f "$d/DONE" ]; then echo "$d"; fi; done | tail -1)"; fi
[ -n "$SET" ] || { echo "✗ ไม่พบชุด backup ที่มี DONE ใน ${BACKUP_DIR:-?}"; exit 1; }
SET="${SET%/}"
[ -f "$SET/DONE" ] || { echo "✗ $SET ไม่มี DONE (backup ไม่ครบ)"; exit 1; }

ok=0; bad=0
pass() { echo "  ✓ $*"; ok=$((ok + 1)); }
miss() { echo "  ✗ $*"; bad=$((bad + 1)); FAILS="$FAILS"$'\n'"- $*"; }
PSQL() { docker exec -i "$DB_CONTAINER" psql -X -q -U supabase_admin -h localhost -v ON_ERROR_STOP=1 -tA -F $'\t' "$@"; }

echo "· ซ้อมกู้ $SET → ฐานชั่วคราว $CHECK_DB"
(cd "$SET" && sha256sum -c --quiet SHA256SUMS) && pass "ไฟล์ไม่เสีย (SHA256SUMS)" || miss "SHA256SUMS ไม่ตรง"

PSQL -d postgres -c "drop database if exists $CHECK_DB with (force)" -c "create database $CHECK_DB"
# error ที่คาดไว้ตอนกู้ลงฐานที่ไม่ใช่ "postgres": pg_cron สร้างได้เฉพาะฐาน postgres (งานตั้งเวลาจึงไม่ถูกกู้ในฐานซ้อม — ตรวจตอนกู้จริง)
ERRS="$(docker exec -i "$DB_CONTAINER" pg_restore -U supabase_admin -h localhost -d "$CHECK_DB" --no-comments 2>&1 < "$SET/db.dump" | grep -E '^pg_restore: error' || true)"
UNEXP="$(printf '%s\n' "$ERRS" | grep -vE 'pg_cron|schema "cron"|cron\.|can only create extension in database postgres|^$' || true)"
[ -z "$UNEXP" ] && pass "pg_restore ไม่มี error ที่ไม่คาดไว้ ($(printf '%s\n' "$ERRS" | grep -c . || true) ที่คาดไว้: pg_cron)" \
  || miss "pg_restore error ที่ไม่คาดไว้ $(printf '%s\n' "$UNEXP" | grep -c .): $(printf '%s\n' "$UNEXP" | head -3 | cut -c1-160 | tr '\n' ' ')"

# จำนวนแถว: ฐานที่กู้ เทียบ counts.tsv
GOT="$(PSQL -d "$CHECK_DB" <<'SQL'
select 'table', format('%I.%I', table_schema, table_name),
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables where table_schema in ('public', 'auth', 'storage') and table_type = 'BASE TABLE'
union all select 'bucket_rows', bucket_id, count(*)::text from storage.objects group by bucket_id order by 1, 2;
SQL
)"
DIFF="$(diff <(grep -E '^(table|bucket_rows)' "$SET/counts.tsv" | sort) <(printf '%s\n' "$GOT" | sort) | grep -E '^[<>]' | head -5 || true)"
NT="$(grep -c '^table' "$SET/counts.tsv")"; NR="$(awk -F'\t' '$1=="table"{s+=$3} END{print s}' "$SET/counts.tsv")"
[ -z "$DIFF" ] && pass "จำนวนแถวตรงทุกตาราง ($NT ตาราง · $NR แถว)" || miss "จำนวนแถวไม่ตรง (ไม่แสดงชื่อข้อมูล): $(printf '%s\n' "$DIFF" | cut -f2 | sort -u | head -5 | tr '\n' ' ')"

# ไฟล์ Storage ใน storage.tar เทียบแถว storage.objects ที่กู้
FILES="$(tar -tf "$SET/storage.tar" | awk -F/ '!/\/$/ && NF >= 5 { n[$4]++ } END { for (b in n) printf "%s\t%d\n", b, n[b] }' | sort)"
ROWS="$(printf '%s\n' "$GOT" | awk -F'\t' '$1=="bucket_rows"{print $2"\t"$3}' | sort)"
[ "$FILES" = "$ROWS" ] && pass "ไฟล์ Storage ตรงกับแถวทุก bucket ($(printf '%s\n' "$FILES" | awk -F'\t' '{s+=$2} END{print s+0}') ไฟล์)" || miss "ไฟล์ Storage ไม่ตรงกับแถว"

# ไฟล์ตรวจของการขึ้นระบบ บนฐานที่กู้
# sec2 (#15): มี go-live-sec2-check.sql = ระบบขึ้น sec2 แล้ว → ต้อง ✓ ด้วย · go-live-3-check ยอม ✗ เฉพาะตัวที่ sec2 แทน
S2="$REPO/go-live-sec2-check.sql"
S4="$REPO/go-live-4-check.sql"
for f in go-live-2-check.sql go-live-sec-check.sql go-live-anon-check.sql $([ -f "$S2" ] && echo go-live-sec2-check.sql) $([ -f "$S4" ] && echo go-live-4-check.sql); do
  [ -f "$REPO/$f" ] || { miss "ไม่มีไฟล์ $f ใน $REPO"; continue; }
  OUT="$(PSQL -d "$CHECK_DB" < "$REPO/$f" 2>&1 || true)"
  HEAD="$(printf '%s\n' "$OUT" | grep -m1 -oE '(✓|✗) [^|]*ครบ[^|]*|(✓|✗) [^|]*ไม่ครบ[^|]*' || true)"
  case "$HEAD" in
    "✓"*) pass "$f: $HEAD" ;;
    *)
      # ฐานหลังชุด 3: go-live-2-check ขึ้น ✗ เฉพาะฟังก์ชันที่ชุด 3 แทนแล้ว (แถว gone_fn | fn ใน go-live-3-check.sql · ดู b2-check.sh) → ผ่าน เมื่อ go-live-3-check ✓ ด้วย
      B2="" H3=""
      if [ "$f" = go-live-2-check.sql ] && B2="$(b2_after_b3 "$OUT" "$REPO/go-live-3-check.sql" "$S2" "$S4")"; then
        O3="$(PSQL -d "$CHECK_DB" < "$REPO/go-live-3-check.sql" 2>&1 || true)"
        H3="$(printf '%s\n' "$O3" | grep -m1 -oE '(✓|✗) [^|[:cntrl:]]*' || true)"
        case "$H3" in "✗"*) R3="" && R3="$(b3_after_sec2 "$O3" "$S2" "$S4")" && H3="✓ $R3" ;; esac
      fi
      case "$H3" in
        "✓"*) pass "$f: ✓ $B2 · go-live-3-check.sql: $H3" ;;
        *)    miss "$f: ${HEAD:-อ่านผลไม่ได้}${H3:+ · go-live-3-check.sql: $H3}" ;;
      esac ;;
  esac
done

[ "${KEEP:-0}" = 1 ] || PSQL -d postgres -c "drop database if exists $CHECK_DB with (force);"
echo "$([ $bad -eq 0 ] && echo ✓ ซ้อมกู้ผ่าน || echo ✗ ซ้อมกู้ไม่ผ่าน) $ok/$((ok + bad))"
FINISHED=1
if [ $bad -eq 0 ]; then notify ok "ซ้อมกู้ผ่าน $ok/$ok" "ชุด $(basename "$SET")"
else notify fail "ซ้อมกู้ไม่ผ่าน $ok/$((ok + bad))" "ชุด $(basename "$SET")$FAILS"; fi
[ $bad -eq 0 ]

#!/usr/bin/env bash
# ผลของ go-live-2-check บนฐานหลังชุด 3 (ใช้ใน restore-check.sh · ตรรกะเดียวกับ scripts/b3-replaced.mjs ของ verify / rehearse)
#   go-live-2-check.sql ล็อกที่ tag go-live-2 (ห้ามแก้) → ฟังก์ชันที่ชุด 3 ลบตัวเดิมแล้วสร้างใหม่ จะขึ้น ✗ ที่แถวของตัวเดิม
#   ยอมได้เฉพาะแถวที่ประกาศใน go-live-3-check.sql เป็น ('gone_fn', '<ชื่อ>') และ ✓ + ✗ ที่ยอม = ทั้งหมด พอดี
#   ★ 2026-12-15 (ไฟล์ 42): ('fn', '<ชื่อ>') ก็ยอม = ชุด 3 แทนเนื้อโค้ดของตัวชื่อ / พารามิเตอร์เดิม (go-live-3-check ตรวจ md5 ตัวใหม่)
#   (ผู้เรียกต้องตรวจ go-live-3-check ให้ ✓ ด้วย — ยืนยันว่าตัวเดิมหายจริง และตัวใหม่ตรง md5)
#
# b2_after_b3 "<ผล go-live-2-check (psql -tA · คั่นด้วย tab หรือ |)>" <path go-live-3-check.sql>
#   ผ่าน → exit 0 · พิมพ์ "ครบ <ok>/<all> + <n> ตัวที่ชุด 3 แทนแล้ว"   ไม่ผ่าน → exit 1 · ไม่พิมพ์อะไร
# sec2 (#15): ตัวกลาง — ยอม ✗ ได้เฉพาะชื่อที่ประกาศในไฟล์ตรวจของชุดหลัง (แถว ('gone_fn' | 'fn', '<ชื่อ>'))
#   after_replaced "<ผลไฟล์ตรวจ>" "<คำในข้อความ เช่น ชุด 3>" <ไฟล์ตรวจที่ประกาศชื่อ ...> (ไฟล์ที่ไม่มี = ข้าม)
_replaced_names() {
  local f
  for f in "$@"; do
    [ -f "$f" ] && grep -oE "\('(gone_fn|fn)', *'[^']+'" "$f" | sed -E "s/^\('(gone_fn|fn)', *'//; s/'\$//"
  done
  return 0
}
after_replaced() {
  local out="$1" label="$2" head gone bad left n okn all
  shift 2
  head="$(printf '%s\n' "$out" | head -1)"
  case "$head" in "✗"*) ;; *) return 1 ;; esac
  gone="$(_replaced_names "$@")"
  [ -n "$gone" ] || return 1
  bad="$(printf '%s\n' "$out" | sed 1d | grep '^✗' | awk -F'[\t|]' '{ s = $NF; sub(/[ \t]+$/, "", s); print s }' || true)"
  [ -n "$bad" ] || return 1
  left="$(printf '%s\n' "$bad" | grep -vxF -f <(printf '%s\n' "$gone") || true)"
  [ -z "$left" ] || return 1
  n="$(printf '%s\n' "$bad" | grep -c .)"
  okn="$(printf '%s\n' "$head" | grep -oE '[0-9]+/[0-9]+' | head -1 | cut -d/ -f1)"
  all="$(printf '%s\n' "$head" | grep -oE '[0-9]+/[0-9]+' | head -1 | cut -d/ -f2)"
  [ -n "$okn" ] && [ -n "$all" ] && [ $((okn + n)) -eq "$all" ] || return 1
  echo "ครบ $okn/$all + $n ตัวที่${label}แทนแล้ว"
}

# b2_after_b3 "<ผล go-live-2-check>" <go-live-3-check.sql> [go-live-sec2-check.sql] [go-live-4-check.sql]
#   sec2: ชื่อของ sec2 ที่ชนกับชุด 2 อยู่ในรายการของชุด 3 แล้ว (test_62 pin) → ข้อความ / จำนวนเดิม
b2_after_b3() {
  [ -f "$2" ] || return 1
  after_replaced "$1" "ชุด 3 " "$2" ${3:+"$3"} ${4:+"$4"}
}

# b3_after_sec2 "<ผล go-live-3-check>" <go-live-sec2-check.sql> [go-live-4-check.sql]   (ผู้เรียกต้องตรวจ go-live-sec2-check ให้ ✓ ด้วย)
b3_after_sec2() {
  [ -f "$2" ] || return 1
  after_replaced "$1" " sec2 " "$2" ${3:+"$3"}
}

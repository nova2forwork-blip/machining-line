#!/usr/bin/env bash
# รุ่น image ของ Supabase ตามไฟล์ล็อก deploy/local/docker-compose.pin.yml
#
# ใช้:  deploy/local/images.sh check            ตรวจ container ที่รันอยู่ ว่าใช้ image ตรงไฟล์ล็อก (tag + digest) — ขั้นตรวจรับเครื่อง
#       deploy/local/images.sh list             แสดงรุ่นในไฟล์ล็อก
#       deploy/local/images.sh pull             ดึงทุกตัวตามไฟล์ล็อก
#       deploy/local/images.sh save <โฟลเดอร์>   เก็บทุกตัวเป็นไฟล์ (เครื่องสำรองที่ไม่มีเน็ต) · load <โฟลเดอร์> = โหลดกลับ
# ตัวเลือก: PIN_FILE=<ไฟล์ล็อก> · REQUIRED="db storage rest realtime auth kong" (ต้องรันอยู่ · ตัวอื่นถ้ารันอยู่ต้องตรงรุ่น)
# check: ตรงครบ = exit 0 · ไม่ตรง / ไม่ได้รัน = exit 1 + บอกตัวที่ผิด
set -euo pipefail

PIN_FILE="${PIN_FILE:-$(cd "$(dirname "$0")" && pwd)/docker-compose.pin.yml}"
REQUIRED="${REQUIRED:-db storage rest realtime auth kong}"
[ -f "$PIN_FILE" ] || { echo "✗ ไม่มีไฟล์ล็อก $PIN_FILE"; exit 2; }

# service <tab> image เต็ม (ref:tag@sha256:…)
pins() { awk '/^services:/{s=1;next} s && /^  [a-z_-]+:/{svc=$1; sub(":","",svc)} s && /^    image:/{print svc "\t" $2}' "$PIN_FILE"; }
repo_of() { local r="${1%@*}"; r="${r%:*}"; printf '%s' "$r"; }          # public.ecr.aws/supabase/storage-api
path_of() { repo_of "$1" | sed -E 's#^[^/]+\.[^/]+/##'; }                # supabase/storage-api (ไม่สน registry)
tag_of()  { local r="${1%@*}"; printf '%s' "${r##*:}"; }
dig_of()  { printf '%s' "${1##*@}"; }

case "${1:-check}" in
  list) pins | while IFS=$'\t' read -r s i; do printf '%-10s %s:%s\n' "$s" "$(path_of "$i")" "$(tag_of "$i")"; done ;;
  pull) pins | while IFS=$'\t' read -r s i; do docker pull -q "$i" >/dev/null && echo "✓ $s $(tag_of "$i")"; done ;;
  save)
    D="${2:?ใส่โฟลเดอร์ที่จะเก็บ}"; mkdir -p "$D"
    # เก็บด้วยชื่อ repo:tag (ไม่ใช่ @digest) — ทดสอบแล้ว: save ด้วย digest แล้ว load = ได้แต่ image ID ไม่มีชื่อ · ด้วย tag = ได้ชื่อ + digest กลับมา
    IMGS=()
    while IFS=$'\t' read -r _ i; do
      docker image inspect "$i" >/dev/null 2>&1 || docker pull -q "$i" >/dev/null
      docker tag "$i" "${i%@*}"; IMGS+=("${i%@*}")
    done < <(pins)
    docker save "${IMGS[@]}" -o "$D/supabase-images.tar"
    cp "$PIN_FILE" "$D/docker-compose.pin.yml"
    (cd "$D" && sha256sum supabase-images.tar docker-compose.pin.yml > SHA256SUMS)
    echo "✓ เก็บ ${#IMGS[@]} image → $D/supabase-images.tar ($(du -h "$D/supabase-images.tar" | cut -f1))" ;;
  load)
    D="${2:?ใส่โฟลเดอร์ที่เก็บไว้}"
    (cd "$D" && sha256sum -c --quiet SHA256SUMS) || { echo "✗ ไฟล์ image เสีย (SHA256SUMS ไม่ตรง)"; exit 1; }
    docker load -i "$D/supabase-images.tar" >/dev/null
    cmp -s "$D/docker-compose.pin.yml" "$PIN_FILE" || echo "⚠ ไฟล์ล็อกที่เก็บไว้ไม่ตรงกับ $PIN_FILE — ใช้ไฟล์ที่เก็บไว้คู่กับ image"
    # compose หา image ด้วย <tag>@<digest> — ต้องหาเจอในเครื่องโดยไม่ต้องออกเน็ต
    miss=0
    while IFS=$'\t' read -r s i; do
      if docker image inspect "$i" >/dev/null 2>&1; then echo "  ✓ $s $(tag_of "$i")"; else echo "  ✗ $s: โหลดแล้วแต่หา $(tag_of "$i")@digest ไม่เจอ"; miss=$((miss + 1)); fi
    done < <(PIN_FILE="$D/docker-compose.pin.yml" pins)
    [ "$miss" -eq 0 ] && echo "✓ โหลดครบ ใช้ได้โดยไม่ต้องออกเน็ต" || { echo "✗ $miss ตัวหาด้วย digest ไม่เจอ (Docker ที่ไม่ได้ใช้ containerd image store ไม่เก็บ digest ตอน load) — เปิด containerd image store หรือออกเน็ตแล้ว images.sh pull"; exit 1; } ;;
  check)
    # container ที่รันอยู่: path ของ image (ไม่สน registry) → tag ที่สั่ง + digest ของ image จริง
    RUN="$(docker ps --format '{{.Names}}' | while read -r n; do
      cfg="$(docker inspect --format '{{.Config.Image}}' "$n")"; id="$(docker inspect --format '{{.Image}}' "$n")"
      printf '%s\t%s\t%s\t%s\n' "$n" "$(path_of "$cfg")" "$(tag_of "$cfg")" "$(docker image inspect "$id" --format '{{join .RepoDigests " "}}')"
    done)"
    bad=0; ok=0
    while IFS=$'\t' read -r svc img; do
      p="$(path_of "$img")"; t="$(tag_of "$img")"; d="$(dig_of "$img")"
      rows="$(printf '%s\n' "$RUN" | awk -F'\t' -v p="$p" '$2==p')"
      if [ -z "$rows" ]; then
        if [[ " $REQUIRED " == *" $svc "* ]]; then echo "  ✗ $svc ($p) ไม่ได้รันอยู่"; bad=$((bad + 1)); else echo "  · $svc ไม่ได้รัน (ไม่บังคับ)"; fi
        continue
      fi
      while IFS=$'\t' read -r name _ rtag rdig; do
        if [[ " $rdig " == *"@$d"* ]]; then echo "  ✓ $svc $t ($name)"; ok=$((ok + 1))
        else echo "  ✗ $svc ($name) ใช้ $rtag · ต้องเป็น $t (digest ไม่ตรงไฟล์ล็อก)"; bad=$((bad + 1)); fi
      done <<< "$rows"
    done < <(pins)
    if [ "$bad" -eq 0 ]; then echo "✓ รุ่น image ตรงไฟล์ล็อก $ok ตัว"; else echo "✗ รุ่น image ไม่ตรง $bad ตัว — แก้ด้วย: docker compose -f docker-compose.yml -f docker-compose.pin.yml up -d"; exit 1; fi ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac

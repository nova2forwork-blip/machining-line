#!/usr/bin/env bash
# แจ้งผล backup / ซ้อมกู้ — ใช้ร่วมกันโดย backup.sh และ restore-check.sh (source ไฟล์นี้ ไม่ได้รันเอง)
#
# notify <ok|warn|fail> "<หัวข้อ>" "<รายละเอียด>"
#   ทุกครั้ง: เขียนไฟล์สถานะ STATUS_FILE (1 บรรทัดล่าสุด + ต่อท้าย STATUS_FILE.log) — เปิดดูได้แม้ไม่มีเน็ต
#   ping:     PING_URL (healthchecks.io / Uptime Kuma push) — ok → "<url>" · fail → "<url>/fail" · ไม่ ping ตามเวลา = ระบบนั้นเตือนเอง
#   webhook:  ALERT_WEBHOOK (POST JSON) รูปแบบ ALERT_FORMAT = text (Slack / Google Chat / Mattermost · ค่าเริ่ม)
#             | content (Discord) | teams (Teams incoming webhook) | raw ({status,title,detail,host,time})
#   อีเมล:    ALERT_EMAIL (คั่นด้วยช่องว่าง) ผ่านคำสั่ง mail (apt install mailutils หรือ bsd-mailx + msmtp-mta)
#   ส่งเมื่อ: ALERT_ON = fail (ค่าเริ่ม: แจ้งเฉพาะ warn / fail) | always (แจ้งทุกรอบ รวมสำเร็จ)
# ส่งไม่ออก (เน็ตดับ / webhook ผิด) = เขียนลงไฟล์สถานะว่าส่งไม่ออก ไม่ทำให้ backup ล้ม

_json() { local s=$1; s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\n'/\\n}; s=${s//$'\r'/}; s=${s//$'\t'/\\t}; printf '"%s"' "$s"; }

notify() {
  local level=$1 title=$2 detail=${3:-} host now icon line body sent=""
  host="$(hostname 2>/dev/null || echo server)"; now="$(date '+%Y-%m-%d %H:%M:%S')"
  case "$level" in ok) icon="✓" ;; warn) icon="⚠" ;; *) icon="✗" ;; esac
  line="$now	$level	$title	${detail//$'\n'/ · }"

  if [ -n "${STATUS_FILE:-}" ]; then
    { mkdir -p "$(dirname "$STATUS_FILE")" && printf '%s\n' "$line" > "$STATUS_FILE" && printf '%s\n' "$line" >> "$STATUS_FILE.log"; } 2>/dev/null \
      || echo "⚠ เขียนไฟล์สถานะ $STATUS_FILE ไม่ได้" >&2
  fi

  if [ -n "${PING_URL:-}" ]; then
    printf '%s · %s' "$title" "$detail" | curl -fsS -m 10 --retry 3 --data-binary @- "$PING_URL$([ "$level" = fail ] && echo /fail)" >/dev/null 2>&1 && sent="$sent ping" || sent="$sent ping(ส่งไม่ออก)"
  fi

  [ "$level" = ok ] && [ "${ALERT_ON:-fail}" != always ] && { [ -z "$sent" ] || echo "  แจ้ง:$sent"; return 0; }
  local text="$icon [$host] $title"$'\n'"$detail"

  if [ -n "${ALERT_WEBHOOK:-}" ]; then
    case "${ALERT_FORMAT:-text}" in
      content) body="{\"content\":$(_json "$text")}" ;;
      teams)   body="{\"text\":$(_json "${text//$'\n'/<br>}")}" ;;
      raw)     body="{\"status\":$(_json "$level"),\"title\":$(_json "$title"),\"detail\":$(_json "$detail"),\"host\":$(_json "$host"),\"time\":$(_json "$now")}" ;;
      *)       body="{\"text\":$(_json "$text")}" ;;
    esac
    printf '%s' "$body" | curl -fsS -m 15 --retry 3 -H 'Content-Type: application/json; charset=utf-8' --data-binary @- "$ALERT_WEBHOOK" >/dev/null 2>&1 \
      && sent="$sent webhook" || sent="$sent webhook(ส่งไม่ออก)"
  fi

  if [ -n "${ALERT_EMAIL:-}" ]; then
    if command -v mail >/dev/null 2>&1; then
      # shellcheck disable=SC2086
      printf '%s\n' "$text" | mail -s "$icon [$host] $title" $ALERT_EMAIL 2>/dev/null && sent="$sent อีเมล" || sent="$sent อีเมล(ส่งไม่ออก)"
    else
      sent="$sent อีเมล(ไม่มีคำสั่ง mail)"
    fi
  fi

  echo "  แจ้ง:${sent:- (ไม่ได้ตั้งช่องทาง — ตั้ง ALERT_WEBHOOK / ALERT_EMAIL / PING_URL)}"
  case "$sent" in *"ส่งไม่ออก"*|*"ไม่มีคำสั่ง"*) [ -n "${STATUS_FILE:-}" ] && printf '%s\t%s\n' "$now" "แจ้งเตือนส่งไม่ออก:$sent" >> "$STATUS_FILE.log" 2>/dev/null ;; esac
  return 0
}

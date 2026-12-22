#!/usr/bin/env bash
# Installs or updates the Agent API monitor. Run as root on the server:
#   bash /opt/flowfi/agent-api/ops/install-monitor.sh
# Asks for the Telegram bot token once (typed here only, never shown or logged). Running it again only updates the code.
#   --new-token   ask for the token again
set -euo pipefail
cd "$(dirname "$0")"
CONF=/etc/flowfi-monitor/monitor.env
AGENT_ENV=/etc/flowfi-agent/agent.env
LIB=/usr/local/lib/flowfi-monitor

[ "$(id -u)" = 0 ] || { echo "Bu komut root ile çalışmalı."; exit 1; }
[ -f "$AGENT_ENV" ] || { echo "$AGENT_ENV bulunamadı."; exit 1; }

# The token goes to curl through stdin, so it doesn't show up in the process list.
tg() { printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$TOKEN" "$1" | curl -sS -m 20 -K - 2>/dev/null || true; }
# Last value of a setting in the agent's env file, without quotes.
setting() { sed -n "s/^$1=//p" "$AGENT_ENV" | tail -n 1 | tr -d "\"'\r"; }

if [ ! -f "$CONF" ] || [ "${1:-}" = "--new-token" ]; then
  while :; do
    read -rsp "Telegram bot tokenini yapistir ve Enter'a bas (ekranda gorunmez): " TOKEN; echo
    TOKEN="$(printf %s "$TOKEN" | tr -d '[:space:]')"
    if [[ ! "$TOKEN" =~ ^[0-9]{5,}:[A-Za-z0-9_-]{30,}$ ]]; then echo "Bu bir bot tokenine benzemiyor, tekrar dene."; continue; fi
    BOT="$(tg getMe | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);if(j.ok)console.log(j.result.username)}catch{}})')"
    [ -n "$BOT" ] && break
    echo "Telegram bu tokeni kabul etmedi, tekrar dene."
  done
  echo "Bot bulundu: @$BOT"
  while :; do
    # The latest private chat with the bot. Shown for confirmation: anyone can write to a bot.
    CHAT="$(tg getUpdates | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const c=JSON.parse(s).result.map(u=>u.message?.chat).filter(c=>c?.type==="private").at(-1);if(c)console.log(c.id+" "+[c.first_name,c.last_name,c.username&&"@"+c.username].filter(Boolean).join(" ").replace(/[^\p{L}\p{N} @_.-]/gu,""))}catch{}})')"
    if [ -n "$CHAT" ]; then
      read -rp "Alarmlar su kisiye gidecek: ${CHAT#* }  Dogru mu? (e/h): " YES
      [[ "$YES" =~ ^[eE] ]] && break
    fi
    read -rp "Telefonundan @$BOT botuna 'merhaba' yaz, sonra burada Enter'a bas: " _
  done
  PAY_TO="$(setting PAY_TO)"
  [[ "$PAY_TO" =~ ^0x[0-9a-fA-F]{40}$ ]] || { echo "PAY_TO okunamadi."; exit 1; }
  install -d -m 700 -o root -g root /etc/flowfi-monitor
  ( umask 077
    { echo "TELEGRAM_TOKEN=$TOKEN"; echo "TELEGRAM_CHAT_ID=${CHAT%% *}"; echo "EXPECTED_PAY_TO=$PAY_TO"
      RPC="$(setting ARC_RPC_URL)"; [ -z "$RPC" ] || echo "ARC_RPC_URL=$RPC"; } > "$CONF.tmp" )
  mv "$CONF.tmp" "$CONF"
fi

id flowfi-monitor >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin flowfi-monitor
install -d -m 755 "$LIB"
install -m 644 monitor.mjs "$LIB/monitor.mjs"
install -m 644 flowfi-monitor.service flowfi-monitor.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now flowfi-monitor.timer >/dev/null 2>&1

echo "Ilk kontrol calisiyor..."
if systemctl start flowfi-monitor.service; then
  # The confirmation goes through the installed settings, so it proves the whole path works.
  TOKEN="$(sed -n 's/^TELEGRAM_TOKEN=//p' "$CONF")"; CHAT_ID="$(sed -n 's/^TELEGRAM_CHAT_ID=//p' "$CONF")"
  if tg "sendMessage?chat_id=$CHAT_ID&text=FlowFi%20Agent%20API%20izleme%20kuruldu" | grep -q '"ok":true'; then
    echo "TAMAM: izleme kuruldu, Telegram'a mesaj gonderildi."
  else echo "HATA: Telegram mesaji gonderilemedi."; exit 1; fi
else
  echo "HATA: ilk kontrol basarisiz. Son satirlar:"; journalctl -u flowfi-monitor -n 8 --no-pager -o cat; exit 1
fi

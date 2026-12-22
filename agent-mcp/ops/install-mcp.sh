#!/usr/bin/env bash
# Installs or updates the MCP server next to the Agent API. Run as root on the server:
#   bash /opt/flowfi/agent-mcp/ops/install-mcp.sh
# The paid API is not touched. The web server's settings are changed only after they pass a check, and are put back if the
# site doesn't answer afterwards. Running it again is safe.
set -euo pipefail
cd "$(dirname "$0")/.."
SITE=agent.flowfi.finance
CADDY="${CADDYFILE:-/etc/caddy/Caddyfile}"
BASE="${BASE_URL:-https://$SITE}"
LOCAL=http://127.0.0.1:8403
PING='{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

die() { echo "HATA: $*"; exit 1; }
mcp_ok() { curl -s -m 15 -X POST "$1/mcp" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$PING" 2>/dev/null | grep -q '"prepare_swap"'; }
api_ok() { curl -s -m 15 "$BASE/health" 2>/dev/null | grep -q '"ok":true'; }
wait_for() { for _ in $(seq 1 15); do "$@" && return 0; sleep 1; done; return 1; }

[ "$(id -u)" = 0 ] || die "Bu komut root ile calismali."
[ -f ../agent-api/bridge.mjs ] && [ -d ../agent-api/node_modules/viem ] || die "Agent API klasoru eksik."
api_ok || die "Agent API su an cevap vermiyor. Once o duzelmeli, hicbir sey degistirilmedi."

echo "1/3 Paketler kuruluyor..."
npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null

echo "2/3 MCP servisi baslatiliyor..."
install -m 644 ops/flowfi-mcp.service /etc/systemd/system/flowfi-mcp.service
systemctl daemon-reload
systemctl enable flowfi-mcp >/dev/null 2>&1
systemctl restart flowfi-mcp
if ! wait_for mcp_ok "$LOCAL"; then journalctl -u flowfi-mcp -n 8 --no-pager -o cat; die "MCP servisi cevap vermedi. Site ayarina dokunulmadi, Agent API calisiyor."; fi

echo "3/3 Site ayari kontrol ediliyor..."
if ! grep -q '127\.0\.0\.1:8403' "$CADDY"; then
  [ "$(grep -cE "^$SITE[[:space:]]*\{[[:space:]]*$" "$CADDY")" = 1 ] || { cat "$CADDY"; die "Caddyfile beklenen sekilde degil, dokunmadim. Bu ekrani Claude'a at."; }
  NEW="$(mktemp)"; trap 'rm -f "$NEW"' EXIT
  awk -v site="$SITE" '{ print } $0 ~ "^" site "[[:space:]]*\\{[[:space:]]*$" {
    print "    @mcp path /mcp /mcp/"
    print "    handle @mcp {"
    print "        request_body {"
    print "            max_size 64KB"
    print "        }"
    print "        reverse_proxy 127.0.0.1:8403"
    print "    }" }' "$CADDY" > "$NEW"
  caddy validate --config "$NEW" --adapter caddyfile >/dev/null 2>&1 || die "Yeni site ayari kontrolden gecmedi, eskisi duruyor."
  BACKUP="$CADDY.mcp-oncesi"
  cp -p "$CADDY" "$BACKUP"
  cat "$NEW" > "$CADDY"
  if ! { systemctl reload caddy && wait_for mcp_ok "$BASE" && api_ok; }; then
    cat "$BACKUP" > "$CADDY"; systemctl reload caddy || true
    die "Site yeni ayarla cevap vermedi, eski ayar geri yuklendi. Agent API calisiyor."
  fi
else
  wait_for mcp_ok "$BASE" || die "MCP servisi calisiyor ama disaridan acilmiyor."
fi
echo "TAMAM: MCP canli: $BASE/mcp"

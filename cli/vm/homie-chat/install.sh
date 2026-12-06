#!/usr/bin/env bash
# Installs the Homie chat gateway on the agent VM as a systemd service. Run as root on the VM after
# `everfleet up` has bootstrapped it (Node, keyd, Hermes and the skill under /opt/keyd). Idempotent.
#
# From the repo root on the operator machine, with `ssh <vm>` standing for the PQ SSH command you use
# to reach the VM:
#   tar -czf - -C cli/vm keyd.mjs homie-chat | ssh <vm> 'rm -rf /tmp/homie-chat-src && mkdir /tmp/homie-chat-src && tar -xzf - -C /tmp/homie-chat-src'
#   ssh <vm> 'bash /tmp/homie-chat-src/homie-chat/install.sh'
#
# The bearer token is generated here, on the VM, into /etc/homie-chat.env (0600) and never printed.
# Read it over SSH when you set HOMIE_CHAT_TOKEN on Vercel. Rerunning keeps the existing token.
set -euo pipefail

SRC=$(cd "$(dirname "$0")" && pwd)
DEST=/opt/keyd/homie-chat
ENV_FILE=/etc/homie-chat.env
UNIT=/etc/systemd/system/homie-chat.service
PORT=${HOMIE_GATEWAY_PORT:-8787}

[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }
for p in /opt/keyd/node_modules /opt/keyd/dao.sepolia.json /opt/keyd/dao-liquidity-planner/scripts/validate.mjs /usr/local/bin/hermes-run; do
  [[ -e $p ]] || { echo "missing $p: run everfleet up first" >&2; exit 2; }
done
NODE=$(command -v node) || { echo "node not on PATH" >&2; exit 2; }

# keyd gains `pubkeys` (public fields only, never creates keys). Same file everfleet ships from this branch.
if [[ -f $SRC/../keyd.mjs ]]; then
  install -m 0755 "$SRC/../keyd.mjs" /opt/keyd/keyd.mjs
fi
install -d -m 0755 "$DEST"
install -m 0644 "$SRC/gateway.mjs" "$SRC/proposal.mjs" "$DEST/"

if [[ ! -f $ENV_FILE ]]; then
  umask 077
  cat > "$ENV_FILE" <<ENV
HOMIE_CHAT_TOKEN=$(openssl rand -hex 32)
HOMIE_GATEWAY_HOST=127.0.0.1
HOMIE_GATEWAY_PORT=$PORT
HOMIE_RPC=https://ethereum-sepolia-rpc.publicnode.com
# Set to off to answer and validate drafts without signing anything.
HOMIE_PROPOSE=on
HOMIE_PROPOSALS_PER_HOUR=2
HOMIE_PROPOSALS_PER_DAY=6
HOMIE_MAX_WETH=0.01
ENV
  echo "wrote $ENV_FILE with a new token"
else
  echo "kept $ENV_FILE"
fi
chmod 0600 "$ENV_FILE"

cat > "$UNIT" <<UNIT
[Unit]
Description=Homie chat gateway (website chat to Hermes, proposals through keyd)
After=network-online.target
Wants=network-online.target

[Service]
User=root
Environment=HOME=/root KEYD_DIR=/run/keyd
EnvironmentFile=$ENV_FILE
ExecStart=$NODE $DEST/gateway.mjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable homie-chat >/dev/null
systemctl restart homie-chat
sleep 2
systemctl is-active --quiet homie-chat || { journalctl -u homie-chat -n 30 --no-pager >&2; exit 3; }

PORT=$(sed -n 's/^HOMIE_GATEWAY_PORT=//p' "$ENV_FILE")
PORT=${PORT:-8787}
TLS_CERT=$(sed -n 's/^HOMIE_TLS_CERT_FILE=//p' "$ENV_FILE")
TOKEN=$(sed -n 's/^HOMIE_CHAT_TOKEN=//p' "$ENV_FILE")
HEALTH_URL="http://127.0.0.1:$PORT/health"
CURL_ARGS=(--max-time 12)
if [[ -n $TLS_CERT ]]; then
  HEALTH_URL="https://127.0.0.1:$PORT/health"
  CURL_ARGS+=(--cacert "${HOMIE_TLS_CA_FILE:-$TLS_CERT}")
fi
HEALTH=$(printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" | curl -fsS --config - "${CURL_ARGS[@]}" "$HEALTH_URL")
echo "health: $HEALTH"
[[ -r /run/keyd/venice ]] || echo "warning: no Venice key in /run/keyd (rerun everfleet up after a reboot)"
echo "homie-chat installed on port $PORT."

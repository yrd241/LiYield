#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANVIL_LOG="${ROOT_DIR}/.anvil.log"
SERVER_LOG="${ROOT_DIR}/.server.log"
WEB_LOG="${ROOT_DIR}/.web.log"
PRIVATE_KEY="${PRIVATE_KEY:-0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80}"
RPC_URL="${LIYIELD_RPC_URL:-http://127.0.0.1:8545}"
DEPLOYMENT_FILE="${LIYIELD_KEEPER_DEPLOYMENT_FILE:-packages/contracts/deployments/contracts.local.json}"
WEB_PORT="${PORT:-3030}"

cleanup() {
  if [[ -n "${ANVIL_PID:-}" ]]; then kill "${ANVIL_PID}" >/dev/null 2>&1 || true; fi
  if [[ -n "${SERVER_PID:-}" ]]; then kill "${SERVER_PID}" >/dev/null 2>&1 || true; fi
  if [[ -n "${WEB_PID:-}" ]]; then kill "${WEB_PID}" >/dev/null 2>&1 || true; fi
}

trap cleanup EXIT

echo "Starting anvil..."
anvil --host 127.0.0.1 --port 8545 >"${ANVIL_LOG}" 2>&1 &
ANVIL_PID=$!
sleep 2

echo "Deploying demo contracts..."
(
  cd "${ROOT_DIR}"
  npm run manage -- deploy \
    --private-key "${PRIVATE_KEY}" \
    --rpc-url "${RPC_URL}"
)

cp "${ROOT_DIR}/${DEPLOYMENT_FILE}" \
  "${ROOT_DIR}/apps/web/src/lib/generated/contracts.local.json"
echo "Synced deployment manifest to apps/web/src/lib/generated/contracts.local.json"

echo "Starting server..."
(
  cd "${ROOT_DIR}"
  export PRIVATE_KEY="${PRIVATE_KEY}"
  export LIYIELD_RPC_URL="${RPC_URL}"
  export LIYIELD_KEEPER_DEPLOYMENT_FILE="${DEPLOYMENT_FILE}"
  npm run server:dev >"${SERVER_LOG}" 2>&1
) &
SERVER_PID=$!

echo "Starting web app..."
(
  cd "${ROOT_DIR}"
  PORT="${WEB_PORT}" npm run web:dev >"${WEB_LOG}" 2>&1
) &
WEB_PID=$!

cat <<EOF
Demo stack is starting.

- Anvil RPC: ${RPC_URL}
- Server:    http://127.0.0.1:8787
- Web:       http://127.0.0.1:${WEB_PORT}

Default background services now start with the server:
- auto refresh / ETF price history
- Earn snapshot persistence
- keeper scheduler
- oracle valuation scheduler
- market oracle scheduler
- term lifecycle scheduler

Default demo wallet:
- Address:    0x70997970C51812dc3A010C7d01b50e0d17dc79C8
- Private key: 0x59c6995e998f97a5a0044976f0945386d7c52c7831a7c8b9154a5f3724cf5e45

Logs:
- .anvil.log
- .server.log
- .web.log

Press Ctrl+C to stop all services.
EOF

wait

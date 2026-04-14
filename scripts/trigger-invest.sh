#!/usr/bin/env bash
set -euo pipefail

# Manually trigger a keeper cycle (exit + enter) and actually broadcast transactions.
#
# Usage:
#   LIYIELD_SERVER_BASE=http://127.0.0.1:8787 \
#   LIYIELD_ADMIN_TOKEN=... \
#   ETF_ID=liyield-core \
#   ./scripts/trigger-invest.sh
#
# Notes:
# - Requires the server to be running.
# - If LIYIELD_ADMIN_TOKEN is set on the server, you must also set it here.
# - DRY_RUN=false to broadcast on-chain (omit or true = dry-run; server default is dry-run).
# - Server needs LIYIELD_KEEPER_PRIVATE_KEY or PRIVATE_KEY, LIFI_API_KEY, deployment file, etc.

BASE_URL="${LIYIELD_SERVER_BASE:-http://127.0.0.1:8787}"
ETF_ID="${ETF_ID:-liyield-core}"
DRY_RUN="${DRY_RUN:-false}"

URL="${BASE_URL}/api/keeper/execute-rebalance?etfId=${ETF_ID}&dryRun=${DRY_RUN}"

echo "Triggering keeper rebalance:"
echo "  url:     ${URL}"
echo "  dryRun:  ${DRY_RUN}"
echo

if [[ -n "${LIYIELD_ADMIN_TOKEN:-}" ]]; then
  curl -sS -X POST "${URL}" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${LIYIELD_ADMIN_TOKEN}" \
    -d '{}' \
    | node -e 'let d=""; process.stdin.on("data",c=>d+=c); process.stdin.on("end",()=>{ try{ console.log(JSON.stringify(JSON.parse(d),null,2)); } catch { console.log(d); process.exitCode=1; } });'
else
  curl -sS -X POST "${URL}" \
    -H "Content-Type: application/json" \
    -d '{}' \
    | node -e 'let d=""; process.stdin.on("data",c=>d+=c); process.stdin.on("end",()=>{ try{ console.log(JSON.stringify(JSON.parse(d),null,2)); } catch { console.log(d); process.exitCode=1; } });'
fi


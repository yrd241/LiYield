# LiYield
LiYield is a cross-chain DeFi ETF powered by LI.FI Earn and its advanced Composer.

## Monorepo

- **Contracts**: `packages/contracts` (Foundry)
- **Server**: `packages/server` (Hono + TypeScript)
- **Web UI**: `apps/web` (Next.js + Tailwind + RainbowKit)

## Quickstart

```bash
cd /Users/adong/web3/hackathon/LiYield
npm install
```

Start API server:

```bash
npm run server:dev
```

Start web UI:

```bash
npm run web:dev
```

## Web UI (`apps/web`)

The UI reads index data from `NEXT_PUBLIC_API_BASE` (default `http://localhost:8787`).

Optional:

```bash
cd apps/web
echo 'NEXT_PUBLIC_API_BASE=http://localhost:8787' > .env.local
```

Routes:

- `/` — index dashboard (TVL / equal weight toggle)
- `/lending` — lending UI shell (next: wire contract calls)

## Chain-off server (`packages/server`)

Aggregates [DefiLlama yields](https://yields.llama.fi/pools), computes index weights, persists snapshots, and exposes LI.FI quote hints for vault targets.

```bash
cd packages/server && npm install && npm run dev
```

- `GET /` — mini docs page (HTML in browser, JSON in curl)
- `GET /health` — liveness
- `GET /api/index?mode=tvl|equal` — weighted basket (TVL or equal)
- `GET /api/yields/preview?limit=50` — raw pool sample (cached)
- `GET /api/lifi/hints` — Composer `toChain` + placeholder `toToken` notes
- `POST /api/admin/refresh` — save snapshot to `packages/server/data/index-snapshot.json`
- `GET /api/keeper/rebalance` — diff vs last saved snapshot

Tune filters in `packages/server/src/config.ts` (`defaultIndexAllowlist`). Optional: `LIYIELD_ADMIN_TOKEN` (Bearer) to lock admin/keeper routes in production; if unset, those routes stay open for local dev.

## Contracts (`packages/contracts`)

```bash
cd packages/contracts
forge build
forge test
```

Includes:

- `LiYieldVault.sol` — ERC-4626 vault; share token is `liYIELD`
- `LiYieldLending.sol` — minimal collateralized lending (placeholder price/oracle)

## Notes: proxy (optional)

If installs/builds hang due to network, you can route npm/Foundry downloads through your local proxy (example: `localhost:7897`):

```bash
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897
export NO_PROXY=localhost,127.0.0.1
```

# LiYield
LiYield is a cross-chain DeFi ETF powered by LI.FI Earn and its advanced Composer.

Language: English | [中文](/Users/ww/Documents/LiYield/README.zh-CN.md)

## Product Flow

LiYield is modeled as a vault-first ETF product, not a user-by-user routing UI.

1. Users deposit assets into the LiYield vault.
2. The vault mints ETF shares (`liYIELD`) to represent each user's proportional claim.
3. The backend keeper reads the vault treasury's investable balance.
4. The keeper applies the strategy defined in `packages/server/src/config.ts`.
5. The keeper requests LI.FI quotes and routes treasury funds into supported Earn targets.
6. Index composition, target weights, and projected APY are exposed to the frontend through the server API.
7. Users track index state and, later, can use `liYIELD` as collateral in the lending module.

The key rule is:

- Users deposit into the protocol vault.
- The keeper deploys pooled treasury capital.
- The backend does not directly trade from user wallets.

## System Roles

- `apps/web`: subscription UI, index dashboard, and later deposit / redeem / borrow entrypoints.
- `packages/server`: strategy catalog, index computation, keeper allocation planning, and rebalance helpers.
- `packages/contracts`: vault shares (`liYIELD`) plus the minimal lending module.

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
Users deposit capital into the LiYield vault; a backend keeper later allocates treasury funds into Earn targets via LI.FI.

Optional:

```bash
cd apps/web
echo 'NEXT_PUBLIC_API_BASE=http://localhost:8787' > .env.local
```

Routes:

- `/` — index dashboard (strategy / equal weight toggle)
- `/lending` — lending UI shell (next: wire contract calls)

What the UI should eventually do:

- Show index composition, strategy weights, projected APY, and later NAV / price history.
- Let users deposit into the vault and receive `liYIELD`.
- Show whether treasury capital is idle, deployed, or pending keeper execution.
- Let users use `liYIELD` as collateral once the lending flow is wired.

## Chain-off server (`packages/server`)

Maintains an Earn-target strategy catalog, computes index weights, persists snapshots, and exposes keeper allocation planning for vault treasury deployments via LI.FI Composer.

```bash
cd packages/server && npm install && npm run dev
```

- `GET /` — mini docs page (HTML in browser, JSON in curl)
- `GET /health` — liveness
- `GET /api/index?mode=strategy|equal` — weighted basket (strategy or equal)
- `GET /api/earn/targets` — current Earn target catalog used by the strategy
- `POST /api/keeper/allocation-plan` — split treasury funds across targets and fetch LI.FI quotes
- `POST /api/admin/refresh` — save snapshot to `packages/server/data/index-snapshot.json`
- `GET /api/keeper/rebalance` — diff vs last saved snapshot

Tune targets in `packages/server/src/config.ts` (`defaultEarnTargets`). Optional: `LIFI_API_KEY` for partner-authenticated LI.FI calls, and `LIYIELD_ADMIN_TOKEN` (Bearer) to lock admin/keeper routes in production; if unset, those routes stay open for local dev.

Server responsibilities:

- Keep the canonical target list for the ETF strategy.
- Convert strategy weights into an index snapshot for the frontend.
- Generate keeper execution plans from treasury balances.
- Compare stored snapshots with current targets to decide whether rebalancing is needed.

## Contracts (`packages/contracts`)

```bash
cd packages/contracts
forge build
forge test
```

Includes:

- `LiYieldVault.sol` — ERC-4626 vault; share token is `liYIELD`
- `LiYieldLending.sol` — minimal collateralized lending (placeholder price/oracle)

Current contract intent:

- `LiYieldVault.sol` is the place users deposit capital and receive ETF shares.
- Treasury deployment into underlying Earn targets is still orchestrated off-chain by the keeper.
- `LiYieldLending.sol` is downstream utility for `liYIELD`, not part of initial subscription execution.

## Current Scope

Implemented now:

- Earn-first strategy catalog in the server
- index dashboard with strategy / equal modes
- keeper allocation-plan endpoint using LI.FI quotes
- minimal vault + lending contracts

Not implemented yet:

- user deposit / redeem transactions wired from the UI
- real treasury accounting and live NAV history
- keeper execution pipeline that submits the LI.FI routes on behalf of the treasury
- production-grade oracle / risk controls for lending

## Notes: proxy (optional)

If installs/builds hang due to network, you can route npm/Foundry downloads through your local proxy (example: `localhost:7897`):

```bash
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897
export NO_PROXY=localhost,127.0.0.1
```

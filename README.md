# LiYield
LiYield is a cross-chain DeFi ETF powered by LI.FI Earn and its advanced Composer.

Language: English | [中文](/Users/ww/Documents/LiYield/README.zh-CN.md)

## Product Flow

LiYield is modeled as a vault-first ETF platform, where each ETF is backed by its own strategy.

1. Users deposit assets into the LiYield vault.
2. The vault mints ETF shares (`liYIELD`) to represent each user's proportional claim.
3. The backend keeper reads the vault treasury's investable balance.
4. The keeper loads the ETF's strategy definition from `packages/server/src/config.ts`.
5. The current default strategy rebalances weekly and selects the top 3 pools by trailing 7-day yield.
6. Targets that fall out of the top 3 are exited on the next rebalance cycle.
7. The keeper requests LI.FI quotes and routes treasury funds into the selected Earn targets.
8. ETF price is computed from NAV and total shares, and price points are recorded by the background refresh scheduler.
9. Index composition, target weights, and projected APY are exposed to the frontend through the server API.
10. Users track index state and, later, can use `liYIELD` as collateral in a Yield Swap market.

The key rule is:

- Users deposit into the protocol vault.
- The keeper deploys pooled treasury capital.
- The backend does not directly trade from user wallets.

## ETF Token + Yield Swap

LiYield's derivative layer is intended to follow a simple structure:

- `liYIELD` is the ETF share token.
- `liYIELD` is also the collateral asset posted into the yield derivatives market.
- The derivative market is a `Yield Swap`, not a second ETF.

In this model:

- The ETF price still represents `NAV / totalShares`.
- The Yield Swap represents a view on future realized strategy yield over a defined window such as 7D or 30D.
- Users do not trade ETF price direction in the swap; they trade future yield direction.

Conceptually, the Yield Swap is linked to the ETF through the same underlying strategy and realized return series:

- ETF layer: current basket value
- Yield Swap layer: future yield expectation and later settlement against realized yield

Typical structure of the swap:

- A user posts `liYIELD` as collateral.
- The user enters a fixed-vs-floating yield position.
- Long yield: receive floating realized strategy yield, pay fixed rate.
- Short yield: pay floating realized strategy yield, receive fixed rate.

Typical user use cases:

- Speculate that the ETF's future yield will increase or decrease.
- Hedge an existing `liYIELD` holding against weaker future strategy yield.
- Add leverage to a yield view without selling the ETF spot position.
- Run relative-value or arbitrage trades against other onchain yield markets.

Typical user types:

- Advanced DeFi users
- Yield traders
- Hedgers already holding the ETF
- Relative-value and arbitrage traders

This is generally not the first product for passive users who only want basket exposure. Those users are better served by simply holding `liYIELD`, while active users can use the Yield Swap layer for long/short yield views.

## System Roles

- `apps/web`: subscription UI, index dashboard, and later deposit / redeem / Yield Swap entrypoints.
- `packages/server`: ETF registry, strategy catalog, index computation, price tracking, keeper allocation planning, and rebalance helpers.
- `packages/contracts`: ETF vault shares (`liYIELD`) plus the future Yield Swap layer.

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
- `/yield-swap` — Yield Swap UI shell
- `/lending` — compatibility redirect to `/yield-swap`

What the UI should eventually do:

- Show ETF composition, strategy rules, projected APY, and ETF price / price history.
- Let users deposit into the vault and receive `liYIELD`.
- Show whether treasury capital is idle, deployed, or pending keeper execution.
- Let users post `liYIELD` into the Yield Swap market for long/short yield exposure.

## Chain-off server (`packages/server`)

Maintains an ETF registry plus strategy catalog, computes allocations, persists snapshots, records ETF prices, and exposes keeper allocation planning for vault treasury deployments via LI.FI Composer.

```bash
cd packages/server && npm install && npm run dev
```

- `GET /` — mini docs page (HTML in browser, JSON in curl)
- `GET /health` — liveness
- `GET /api/etfs` — list configured ETFs and their bound strategies
- `GET /api/index?etfId=liyield-core&mode=strategy|equal` — ETF snapshot for a given strategy mode
- `GET /api/earn/targets?etfId=liyield-core` — current candidate targets and strategy-selected targets
- `GET /api/etfs/:etfId/price` — realtime ETF price derived from NAV / shares
- `GET /api/etfs/:etfId/price/history` — recorded ETF price points
- `POST /api/keeper/allocation-plan` — split treasury funds across selected targets and fetch LI.FI quotes
- `POST /api/admin/refresh` — manually save a snapshot and append a new ETF price point
- `GET /api/keeper/rebalance` — diff vs last saved snapshot

Tune ETFs, strategies, and targets in `packages/server/src/config.ts` (`defaultEtfs`, `defaultStrategies`, `defaultEarnTargets`). Optional: `LIFI_API_KEY` for partner-authenticated LI.FI calls, `LIYIELD_ADMIN_TOKEN` (Bearer) to lock admin/keeper routes in production, and `LIYIELD_AUTO_REFRESH_ENABLED` / `LIYIELD_AUTO_REFRESH_INTERVAL_MS` / `LIYIELD_AUTO_REFRESH_INITIAL_DELAY_MS` to control background price recording.

Current default strategy:

- Rebalance cadence: weekly
- Selection rule: trailing 7-day APY
- Selection count: top 3 pools
- Weighting: equal weight across the selected 3 pools
- Exit rule: pools that are no longer in the top 3 are removed on rebalance

Current price recording behavior:

- A background scheduler starts when the server boots.
- By default it refreshes all configured ETFs every 1 hour.
- Each refresh persists the latest snapshot and appends a new ETF price point.
- `POST /api/admin/refresh` remains available for manual refreshes.

Server responsibilities:

- Keep the canonical ETF and strategy registry.
- Convert strategy rules into an ETF snapshot for the frontend.
- Calculate and expose ETF price from NAV and total shares.
- Record ETF price history on scheduled refresh.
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
- `SettlementIndex.sol` — publishes realized strategy yield for settlement windows such as 7D / 30D
- `YieldSwapMarket.sol` — `liYIELD`-collateralized AMM-like fixed-vs-floating yield market for long / short views on future strategy yield

Current contract intent:

- `LiYieldVault.sol` is the place users deposit capital and receive ETF shares.
- Treasury deployment into underlying Earn targets is still orchestrated off-chain by the keeper.
- `SettlementIndex.sol` defines the realized yield input used to settle term markets.
- `YieldSwapMarket.sol` prices `fixedRateBps` from a term-level quote curve, then settles against realized yield from `SettlementIndex.sol`.

## Current Scope

Implemented now:

- ETF + strategy registry in the server
- weekly top-3-by-7d-yield strategy skeleton
- index dashboard with strategy / equal modes
- realtime ETF price computation and persisted price history
- keeper allocation-plan endpoint using LI.FI quotes
- minimal vault + yield swap contracts

Not implemented yet:

- user deposit / redeem transactions wired from the UI
- real treasury accounting and market-backed live NAV history
- keeper execution pipeline that submits the LI.FI routes on behalf of the treasury
- production-grade settlement, oracle, and risk controls for Yield Swap

## Notes: proxy (optional)

If installs/builds hang due to network, you can route npm/Foundry downloads through your local proxy (example: `localhost:7897`):

```bash
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897
export NO_PROXY=localhost,127.0.0.1
```

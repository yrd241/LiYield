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

## Derivatives Architecture

The derivatives stack should be read in two layers:

- Current repo state: a minimal on-chain skeleton with collateral custody, AMM-like fixed-rate quoting, and term settlement.
- Target production design: add mark-to-market risk checks, liquidation, insurance, and richer quote / settlement services around the core contracts.

### Derivatives Subsystem

```mermaid
flowchart TD
    T[Trader] -->|deposit collateral| YM[YieldSwapMarket.sol]
    T -->|open long or short| YM
    T -->|reduce close settle| YM

    LP[LP] -->|deposit liquidity| YM
    YM -->|withdraw liquidity| LP

    TR[Treasury] -->|seed reserve| YM
    TR -->|fund insurance| IF[Insurance Fund]
    IF -->|backstop bad debt and payouts| YM

    RM[Risk Manager] -->|set risk and fee params| YM
    TM[Term Manager] -->|configure term| YM
    MO[Mark Rate Oracle] -->|update mark rate| YM

    SO[Settlement Oracle] -->|publish realized rate| SI[SettlementIndex.sol]
    SI -->|term settlement input| YM

    YM -->|lock collateral and record positions| PS[Position State]
    YM -->|update LP NAV and open interest| MS[Market State]
    YM -->|pay profit or absorb loss| T
```

### YieldSwapMarket Flow

This is the standalone flow for the current contract design:

- Traders post `liYIELD` as collateral, open fixed-vs-floating yield positions, and later reduce, close, liquidate, or settle them in `YieldSwapMarket.sol`.
- LPs also post `liYIELD`, but into the public liquidity pool, receiving implicit LP share accounting through `liquidityShares`.
- Treasury still provides protocol reserve and insurance so the market can start with protocol-side backing before public LP depth is large enough.
- `Mark Rate Oracle` updates mark rates for both the active and upcoming managed terms, supporting account health and early close logic.
- `Settlement Oracle` publishes the final realized yield into `SettlementIndex.sol`, and `YieldSwapMarket.sol` consumes it for maturity settlement.
- Positive trader PnL is paid from LP liquidity first, then protocol settlement reserve, then insurance. Trader losses and trading fees flow back into LP liquidity first, or protocol reserve when no LP capital exists.

### What Each Derivatives Module Does

On-chain core:

- `YieldSwapMarket.sol`: holds `liYIELD` collateral, stores term markets, computes quoted `fixedRateBps`, opens positions, and settles PnL at maturity.
- `SettlementIndex.sol`: publishes the realized yield for each settlement term such as `7D` or `30D`.
- Settlement liquidity pool: acts as the protocol-side balance sheet that pays profitable traders and receives trader losses.

Off-chain support:

- Quote + Risk Service: computes forward-yield inputs, configures term base rates, and returns safe user-facing quotes before a trade is sent on-chain.
- Risk Watcher: marks positions against current ETF price and current term rates, tracks health, and flags accounts that should be liquidated.
- Settlement Publisher / Keeper: computes realized strategy yield for the completed term and publishes it into `SettlementIndex`.

### Trade Lifecycle

1. The trader deposits `liYIELD` as collateral into `YieldSwapMarket`.
2. The frontend or server asks for the current term quote.
3. `YieldSwapMarket` prices a `fixedRateBps` from:
   - term `baseRateBps`
   - open-interest skew between longs and shorts
   - available settlement liquidity
   - trade size
4. The user opens either `LongYield` or `ShortYield` with a limit on acceptable rate.
5. The position remains open until either:
   - the term matures and it is settled normally, or
   - the account breaches maintenance margin and is liquidated early.
6. At maturity, `SettlementIndex` publishes realized yield and `YieldSwapMarket` transfers final PnL between trader collateral and settlement liquidity.

### Margin Model

The production design should use three risk layers:

- Initial margin: minimum collateral required to open a position.
- Maintenance margin: lower threshold below which the account becomes liquidatable.
- Settlement liquidity / insurance: protocol-side capital buffer used to absorb profitable payouts and liquidation edge cases.

Practical interpretation:

- `collateralAmount` is the trader's posted margin.
- `notional` is the exposure being traded.
- High `notional / collateral` means higher leverage and tighter liquidation distance.

The current contract now computes account health in USD terms, not raw `liYIELD` units:

- `collateralValueUsd = collateralBalance * etfPriceUsd`
- `unrealizedPnLUsd = unrealizedPnLAssets * etfPriceUsd`
- `equityUsd = collateralValueUsd + unrealizedPnLUsd`
- `marginRatio = equityUsd / notionalUsd`
- liquidate when `marginRatio < maintenanceMarginRatio`

The unrealized PnL is marked from the current term rate, not just the final settlement rate:

- long yield loses when current fixed-rate market moves above the entry rate
- short yield loses when current fixed-rate market moves below the entry rate

### Liquidation Design

Liquidation is implemented in the current contracts as a mark-rate-based partial liquidation flow:

1. A watcher computes account health from:
   - posted `liYIELD` collateral value
   - open notional
   - current mark rate for the term
   - current ETF price if collateral is valued in USD terms
2. If the account falls below maintenance margin, anyone or approved liquidators can call `liquidatePosition`.
3. Liquidation closes all or part of the position at the current mark rate.
4. Losses are taken from trader collateral first.
5. A liquidation penalty is split between:
   - liquidator reward
   - insurance / settlement liquidity
6. Any remaining collateral is returned to the trader.

Recommended production liquidation rules:

- support partial liquidation before full liquidation
- cap liquidation size per call to reduce market impact
- charge a liquidation fee in `liYIELD`
- route residual bad debt into an insurance bucket
- freeze new opens if settlement liquidity falls below a safe threshold

### Liquidation Flow

```mermaid
flowchart TD
    LQ[Liquidator] -->|call liquidatePosition| YM[YieldSwapMarket.sol]
    YM -->|read markRate and account state| AH[getAccountHealth]
    AH -->|healthy| R1[revert]
    AH -->|liquidatable| LS[choose closeNotional slice]

    LS --> PNL[realize marked PnL]
    PNL -->|profit for account| PF[pay from LP then reserve then insurance]
    PNL -->|loss for account| LF[deduct trader collateral]
    LF --> WF[loss flows back to LP or reserve]

    PNL --> PEN[charge liquidation penalty]
    PEN --> LR[liquidator reward]
    PEN --> IF[insurance fund top-up]

    PEN --> UPD[unlock collateral and reduce position]
    UPD --> OI[update term open interest]
    OI --> DONE[emit PositionLiquidated]
```

The current contract implementation behaves as follows:

- `getAccountHealth` uses the current `markRateBps`, current collateral balance, and total notional to decide whether a position owner is liquidatable.
- `liquidatePosition` only closes a slice of the position, capped by `maxLiquidationPortionBps`.
- Marked PnL is realized first, then the liquidation penalty is charged on the collateral slice being closed.
- Liquidator penalty is split 50/50 between direct liquidator reward and insurance fund top-up.
- Trader losses and trading fees flow back into LP liquidity first, or protocol reserve if no LP capital is active.
- If the account loss exceeds remaining collateral during liquidation, insurance absorbs the shortfall before it is moved into settlement reserve.

### Liquidation Spec

Recommended additions to the derivatives contracts:

- `maintenanceMarginBps`: minimum margin ratio required to stay open
- `liquidationPenaltyBps`: penalty charged when liquidation is triggered
- `insuranceFundBalance`: buffer reserved for bad debt and payout stress
- `maxLiquidationPortionBps`: per-call cap for partial liquidation size
- `markRateBpsByTerm`: latest mark rate used for unrealized PnL checks

Suggested contract entrypoints:

- `getAccountHealth(address user, bytes32 termId) -> (equity, marginRatioBps, isLiquidatable)`
- `liquidatePosition(uint256 positionId, uint256 closeNotional)`
- `updateMarkRate(bytes32 termId, uint256 markRateBps)` or a trusted oracle hook
- `fundInsurance(uint256 amount)` and `sweepInsuranceSurplus(...)` with governance controls

Suggested health calculation:

- `collateralValue = collateralBalance * etfPrice`
- `unrealizedPnL = notional * (entryRate - markRate)` for shorts, inverse sign for longs
- `equity = collateralValue + unrealizedPnL`
- `marginRatioBps = equity * 10_000 / notionalValue`

Suggested liquidation execution:

1. Read the current mark rate for the term.
2. Compute the account health.
3. If healthy, revert.
4. Choose `closeNotional`, capped by `maxLiquidationPortionBps`.
5. Realize PnL on the closed slice using the mark rate.
6. Deduct liquidation penalty from remaining collateral.
7. Pay part of the penalty to the liquidator and send the rest to insurance.
8. Keep the residual position open only if the account is back above maintenance margin.
9. If equity is negative after liquidation, socialize the shortfall through insurance or emergency controls.

### Insurance And Bad Debt

The system should explicitly separate two protocol-side buckets:

- Settlement liquidity: the pool used for normal trader PnL settlement
- Insurance fund: the backstop used when trader collateral is insufficient

Recommended waterfall:

1. Trader collateral absorbs losses first.
2. Liquidation penalty tops up insurance and rewards the liquidator.
3. Insurance fund covers remaining bad debt.
4. If insurance is depleted, pause new position opens.
5. If losses still remain, trigger emergency actions such as socialized loss or governance intervention.

### Marking And Monitoring

The risk watcher should continuously publish or verify:

- ETF spot price
- current forward/mark rate for each active term
- long/short open interest imbalance
- settlement liquidity utilization

Operational assumption for the current market design:

- ETF collateral price and term `markRate` should both be refreshed at least once per hour.
- If either the collateral USD price or the term mark rate is older than the configured heartbeat, `getAccountHealth`, liquidation, and early close flows revert on stale oracle data.

Alerting thresholds worth exposing to the UI:

- user account health
- distance to liquidation
- term utilization
- insurance coverage ratio
- time remaining to settlement

### Current Repo vs Target State

Current contracts already do:

- collateral deposit / withdrawal
- term configuration
- AMM-like fixed-rate quoting
- long / short position creation with slippage protection
- final term settlement against `SettlementIndex`

Not implemented yet in contracts:

- maintenance margin checks
- mark-to-market unrealized PnL accounting
- liquidation entrypoints
- partial liquidation
- insurance fund accounting
- auto-deleveraging or emergency shutdown

So the current code should be treated as the settlement core, not a production-ready derivatives risk engine.

## System Roles

- `apps/web`: subscription UI, index dashboard, and later deposit / redeem / Yield Swap entrypoints.
- `packages/server`: ETF registry, strategy catalog, index computation, price tracking, keeper allocation planning, and rebalance helpers.
- `packages/contracts`: ETF vault shares (`liYIELD`) plus the future Yield Swap layer.

## Architecture

```mermaid
flowchart TD
    U[User Wallet] --> W[apps/web<br/>Dashboard + Deposit + Yield Swap UI]
    W --> S[packages/server<br/>ETF registry + strategy engine + keeper planner]
    U --> V[LiYieldVault.sol<br/>Deposit assets / mint liYIELD]
    V --> T[Vault Treasury]
    S --> Q[LI.FI API / Composer]
    Q --> E[Earn Targets<br/>Selected pools]
    T -->|keeper executes routes| E

    V --> L[liYIELD]
    L --> Y[YieldSwapMarket.sol<br/>Post collateral / open long-short yield]
    SI[SettlementIndex.sol<br/>Publish realized term yield] --> Y

    S --> P[Price + Snapshot Storage]
    P --> W
    S --> W
```

The system has three distinct flows that run in parallel:

- Capital flow: users deposit into `LiYieldVault`, the vault treasury is later deployed by the keeper into selected Earn targets.
- Data flow: the server computes ETF composition, target weights, price, and history, then serves that state to the web app.
- Derivatives flow: users can post `liYIELD` into `YieldSwapMarket`, where positions settle against realized yield published by `SettlementIndex`.

### Vault / Keeper / Oracle Interaction

```mermaid
flowchart TD
    U[User] -->|deposit asset| V[LiYieldVault]
    V -->|mint shares| L[liYIELD]

    V -->|idle assets and treasury balance| K[Keeper]
    K -->|read strategy and allocation plan| S[Server]
    S -->|selected targets and target weights| K

    K -->|deploy target position| V
    V -->|transfer treasury funds| E[Keeper Executor]
    E -->|cross chain route and deposit| T[Earn Targets]

    T -->|positions balances and usd values| O[Oracle]
    O -->|lifi earn portfolio input| S

    O -->|report position value or target value| V
    V -->|update deployed assets and nav basis| S

    O -->|publish settlement rate| SI[SettlementIndex]
    SI -->|settlement reference| Y[YieldSwapMarket]
```

Interaction split:

- Fund deployment: `Keeper` reads vault idle assets, gets strategy output from the server, then calls `LiYieldVault.deployToTargetWithPosition`.
- Position execution: the vault transfers treasury funds to the approved keeper executor, which completes the off-chain / cross-chain LI.FI route into Earn targets.
- Valuation: `Oracle` reads portfolio state, maps it back to vault managed positions, then reports position-level or target-level value to the vault.
- Settlement: `Oracle` computes realized yield for a term and publishes it into `SettlementIndex`, which is then consumed by `YieldSwapMarket`.

### Module Breakdown

`apps/web`

- `src/app/page.tsx`: ETF dashboard, price display, strategy summary, and index composition UI.
- `src/app/yield-swap/page.tsx`: entry shell for long / short yield trading on top of `liYIELD`.
- `src/lib/api.ts`: frontend fetch layer for ETF snapshots, price, and history.
- Role: present ETF state, guide deposits, and later expose Yield Swap entrypoints without embedding strategy logic in the client.

`packages/server`

- `src/config.ts`: canonical registry for ETFs, strategies, Earn targets, and scheduler settings.
- `src/services/indexEngine.ts`: turns strategy rules into a current ETF snapshot and selected target set.
- `src/services/allocationPlan.ts`: converts treasury balances into keeper execution plans and LI.FI quotes.
- `src/keeper/execution.ts`: turns allocation plans into a keeper execution state machine with dry-run, vault position registration, LI.FI route execution, and failure recording.
- `src/oracle/reporter.ts`: builds position / target valuation reports, computes term realized yield, and publishes through injectable contract publishers.
- `src/services/price.ts`: computes ETF price from NAV and total shares.
- `src/services/refresh.ts`: background scheduler that refreshes snapshots and appends price points.
- `src/services/snapshotFile.ts`: persists ETF snapshots and price history to local storage.
- `src/index.ts`: API surface for the dashboard, keeper routes, and admin refresh flow.
- Role: act as the control plane for ETF state, strategy selection, price recording, and keeper orchestration.

`packages/contracts`

- `src/LiYieldVault.sol`: ERC-4626 vault where users deposit assets and receive `liYIELD`.
- `src/YieldSwapMarket.sol`: term market where `liYIELD` collateral is used to open long / short future-yield positions, with fixed rate quotes coming from an AMM-like curve.
- `src/SettlementIndex.sol`: publishes the realized strategy yield for a settlement term like 7D or 30D.
- Role: hold user claims on ETF assets, custody derivative collateral, and settle fixed-vs-floating yield positions on-chain.

### How The Pieces Fit Together

1. A user deposits into `LiYieldVault`, which mints `liYIELD`.
2. The server reads the ETF's configured strategy and computes the current target basket.
3. The keeper asks the server for an allocation plan, then uses LI.FI routes to move treasury assets into Earn targets.
4. The server refresh loop records ETF snapshots and price history for the frontend.
5. If the user wants yield exposure rather than just ETF exposure, they post `liYIELD` into `YieldSwapMarket`.
6. `YieldSwapMarket` quotes a fixed rate from the term curve, records the position, and later settles it using realized yield from `SettlementIndex`.

### Derivative APY Curve And Settlement Basis

The Yield Swap underlying should not be a point-in-time pool APY. It should be the realized portfolio yield of `LiYield ETF` over a specific term.

- The UI can still render this as a `term APY curve`
- The settlement layer should rely on the underlying `term valuation / NAV curve`
- At maturity, the system first computes the term return and then annualizes it into `realizedRateBps`
- `markRateBps / fixedRateBps / realizedRateBps` are now aligned to the same "annualized term yield" convention

The server now persists this term-level layer:

- `oracle_term_valuation_snapshots`
  stores `reportId / computedAt / totalValue` for each oracle valuation captured during a given `termId`
- `oracle_term_settlement_basis`
  stores the currently bound `startReportId / endReportId / latestReportId / settlementReportId` for a term

This allows the system to:

- replay a term-specific valuation curve instead of only reading global valuation reports
- derive settlement automatically from tracked term anchors, without always manually passing `startReportId / endReportId`
- expose an indicative derivatives-side annualized term-yield curve through `GET /api/oracle/term-apy-curve`
- automatically freeze `endReportId` and settle matured terms in the background scheduler

## Monorepo

- **Contracts**: `packages/contracts` (Foundry)
- **Server**: `packages/server` (Hono + TypeScript)
- **Web UI**: `apps/web` (Next.js + Tailwind + RainbowKit)

## Quickstart

```bash
cd /Users/adong/web3/hackathon/LiYield
npm install
```

Recommended one-command startup:

```bash
npm run demo
```

This now starts:

- `anvil`
- contract deployment
- server with default background services enabled
- web UI on port `3030`

Default background services started by the server:

- ETF snapshot / price refresh
- Earn snapshot persistence
- keeper scheduler
- oracle valuation scheduler
- market oracle scheduler
- term lifecycle scheduler

Weekly term cadence:

- the default `7D` trading term is aligned to a fixed weekly window
- each term starts on Monday `08:00 UTC` and matures on the next Monday `08:00 UTC`
- the scheduler creates the `upcoming term` during the configured rollover lead window before maturity

Manual startup is still available if you want to run each piece separately:

```bash
anvil
export PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
export LIYIELD_RPC_URL=http://127.0.0.1:8545
npm run manage -- deploy --private-key $PRIVATE_KEY --rpc-url $LIYIELD_RPC_URL
export LIYIELD_KEEPER_DEPLOYMENT_FILE=packages/contracts/deployments/contracts.local.json
npm run server:dev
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
- `GET /api/earn/vaults?chainId=8453&asset=USDC&sortBy=apy&limit=5` — query LI.FI Earn vault discovery data
- `GET /api/earn/portfolio/:address` — query LI.FI Earn portfolio positions
- `GET /api/earn/snapshots?etfId=liyield-core&targetId=morpho&limit=20` — read persisted Earn data snapshots
- `GET /api/etfs/:etfId/price` — realtime ETF price derived from NAV / shares
- `GET /api/etfs/:etfId/price/history` — recorded ETF price points
- `POST /api/keeper/allocation-plan` — split treasury funds across selected targets and fetch LI.FI quotes
- `POST /api/keeper/execute-allocation-plan` — build or execute the keeper allocation state machine; defaults to dry-run and does not submit real transactions
- `GET /api/keeper/runs` — list saved keeper execution runs, filterable by `etfId`, `runId`, and `limit`
- `POST /api/keeper/retry-run` — retry failed tasks from a saved keeper run; defaults to dry-run
- `POST /api/keeper/execute-rebalance` — read the last snapshot, generate exit/enter tasks, source vault idle assets, and execute one keeper cycle
- `POST /api/keeper/reconcile-runs` — poll LI.FI route status and finalize exit-side vault divestment accounting
- `POST /api/oracle/valuation-report` — aggregate position values into target NAV reports, optionally publishing through a vault publisher
- `POST /api/oracle/auto-valuation` — read LI.FI Earn portfolio positions for the configured oracle owner, map them onto vault managed positions, and optionally publish on-chain
- `POST /api/oracle/market-state` — by default compute `markRateBps` for both the active and upcoming managed terms plus the ETF collateral USD price; when `termId` is provided it only processes that single term
- `GET /api/oracle/market-states?termId=TERM-7D-001&limit=200` — query annualized term-yield / mark-rate history for the derivatives side
- `GET /api/oracle/term-apy-curve?termId=TERM-7D-001&limit=200` — return the annualized term-yield curve with `points`, `latestPoint`, and a `summary`; legacy `indicativeApy / realizedApy` fields remain, and the clearer alias `annualizedRate` is now included
- `GET /api/oracle/term-status?termId=TERM-7D-001` — return the term lifecycle status, latest market point, and current settlement-tracking state for term dashboards/details
- `POST /api/oracle/settlement-report` — compute realized yield from start/end NAV and net flows, optionally publishing to `SettlementIndex`
- `POST /api/oracle/settlement-from-valuations` — derive settlement from explicit valuation reports or from the tracked term settlement basis, and optionally publish on-chain
- `POST /api/oracle/auto-settlement` — scan matured unsettled terms, freeze `endReportId`, and generate settlement automatically
- `GET /api/oracle/valuation-reports` — list saved valuation reports
- `GET /api/oracle/settlement-reports` — list saved settlement reports, filterable by `termId`
- `GET /api/oracle/term-valuations?termId=TERM-7D-001&limit=200` — list the valuation curve captured for a term
- `GET /api/oracle/term-basis?termId=TERM-7D-001` — inspect the currently bound settlement anchors for a term
- `POST /api/admin/refresh` — manually save a snapshot and append a new ETF price point
- `POST /api/admin/earn-snapshot` — manually collect and persist one LI.FI Earn data snapshot
- `GET /api/keeper/rebalance` — diff vs last saved snapshot

Tune ETFs, strategies, and targets in `packages/server/src/config.ts` (`defaultEtfs`, `defaultStrategies`, `defaultEarnTargets`). Optional environment variables: `PRIVATE_KEY` as the simplest local default signer for keeper/oracle/term-manager flows, `LIFI_API_KEY` for partner-authenticated LI.FI and LI.FI Earn calls, `LIFI_EARN_API_BASE_URL` for the Earn Data API base URL (default `https://earn.li.fi/v1`), `LIYIELD_ADMIN_TOKEN` (Bearer) to lock admin/keeper routes in production, `LIYIELD_AUTO_REFRESH_ENABLED` / `LIYIELD_EARN_SNAPSHOT_ENABLED` / `LIYIELD_KEEPER_SCHEDULER_ENABLED` / `LIYIELD_ORACLE_SCHEDULER_ENABLED` / `LIYIELD_MARKET_ORACLE_SCHEDULER_ENABLED` / `LIYIELD_TERM_SCHEDULER_ENABLED` to disable background jobs when explicitly set to `false`, `LIYIELD_ORACLE_AUTO_PUBLISH_ENABLED` / `LIYIELD_MARKET_ORACLE_AUTO_PUBLISH_ENABLED` / `LIYIELD_TERM_AUTO_CONFIGURE_ONCHAIN_ENABLED` to disable on-chain automation when explicitly set to `false`, `LIYIELD_KEEPER_PRIVATE_KEY` / `LIYIELD_ORACLE_PRIVATE_KEY` / `LIYIELD_TERM_MANAGER_PRIVATE_KEY` for dedicated signer overrides, `LIYIELD_KEEPER_DEPLOYMENT_FILE` / `LIYIELD_KEEPER_EXECUTOR_ADDRESS` / `LIYIELD_ORACLE_PORTFOLIO_OWNER` / `LIYIELD_ORACLE_PUBLISH_MODE` for operator configuration, the various `*_INTERVAL_MS` / `*_INITIAL_DELAY_MS` scheduler tuning flags for cadence control, and `LIYIELD_RPC_URL` or `LIYIELD_RPC_URL_<chainId>` for chain RPC access.

Recommended split of responsibility across the derivatives-side read APIs:

- `market-states`: raw time-series points for debugging hourly mark-rate / collateral-price updates
- `term-apy-curve`: chart-oriented API for the full APY curve plus aggregated summary
- `term-status`: term-oriented API for lifecycle state (`active`, `matured`, `settled`) and settlement tracking (`untracked`, `tracking`, `ready_to_settle`, `settled`)

Current default strategy:

- Rebalance cadence: weekly
- Selection rule: trailing 7-day APY
- Selection count: top 3 pools
- Weighting: equal weight across the selected 3 pools
- Exit rule: pools that are no longer in the top 3 are removed on rebalance
- Candidate universe: dynamically discovered from the LI.FI Earn market and filtered by the strategy's `dynamicUniverse` query; local `defaultEarnTargets` / `candidateTargetIds` act as fallback seed data when discovery is unavailable or explicitly disabled

Current price recording behavior:

- A background scheduler starts when the server boots.
- By default it refreshes all configured ETFs every 1 hour.
- Each refresh persists the latest snapshot and appends a new ETF price point.
- A separate Earn snapshot scheduler also starts on server boot.
- By default it records configured ETF candidate Earn targets every 15 minutes.
- Each Earn snapshot stores `targetId`, chain, protocol, market, APY, 7d APY, TVL, LP price, transaction capability, strategy selection, weight, and rank.
- The current persistence layer is SQLite; production can later migrate to Postgres and/or a time-series backend if needed.
- `POST /api/admin/refresh` remains available for manual refreshes.
- The keeper can also run as a real on-chain scheduler, source vault idle assets, submit LI.FI `transactionRequest`s, and reconcile completed exit routes back into vault accounting.
- A separate oracle scheduler can consume LI.FI Earn portfolio positions, build valuation reports, and optionally publish position / target values on-chain.
- A separate market oracle scheduler can compute mark rates for both the active and upcoming managed terms from weighted selected-vault APY, compute ETF collateral USD price from the current index snapshot, and publish them on-chain every hour.

Server responsibilities:

- Keep the canonical ETF and strategy registry.
- Convert strategy rules into an ETF snapshot for the frontend.
- Fetch vault APY, TVL, LP-token price, transactional capability, and portfolio positions from the LI.FI Earn Data API.
- Calculate and expose ETF price from NAV and total shares.
- Record ETF price history on scheduled refresh.
- Generate keeper execution plans from treasury balances.
- Run keeper dry-run / on-chain execution state machines with `pending/dry_run/running/succeeded/failed/skipped` statuses.
- Build exit / enter rebalance tasks from stored snapshots and current target balances.
- Reconcile submitted LI.FI routes and finalize exit-side vault divestment accounting.
- Build oracle valuation reports from LI.FI Earn portfolio positions, derive settlement from stored valuations, and optionally publish both on-chain.
- Compute hourly market oracle updates for `YieldSwapMarket`, including `markRateBps` and ETF collateral USD price.
- Store keeper runs, oracle reports, Earn snapshots, managed terms, ETF snapshots, and price history in SQLite for debugging, replay, and deterministic local testing.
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
- LI.FI Earn Data API integration for APY/TVL/portfolio data with static fallback
- keeper allocation-plan endpoint using LI.FI quotes
- keeper execution state machine, real signer/RPC adapters, dry-run API, local run storage, manual retry, automatic scheduler, and execution lock
- oracle valuation / settlement modules with LI.FI portfolio-backed value source, on-chain publishers, local report storage, manual APIs, and automatic valuation scheduler
- minimal vault + yield swap contracts

Not implemented yet:

- user deposit / redeem transactions wired from the UI
- real treasury accounting and market-backed live NAV history
- production-grade database topology, replication, and backup; the current default is local SQLite
- richer multichain oracle verification beyond LI.FI portfolio data, oracle signed reports, quorum, and dispute windows
- production-grade Yield Swap risk controls

## Notes: proxy (optional)

If installs/builds hang due to network, you can route npm/Foundry downloads through your local proxy (example: `localhost:7897`):

```bash
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897
export NO_PROXY=localhost,127.0.0.1
```

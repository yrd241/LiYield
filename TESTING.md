# LiYield 后端测试规格

本文档说明 LiYield 后端测试体系。这里的“后端”不是单指 HTTP server，而是三层：

- `contracts`：链上状态层，负责 vault、ETF token、Yield Swap 仓位、结算、清算。
- `keeper`：链下执行层，负责根据策略结果生成调仓任务、生成 allocation plan，后续会负责执行 LI.FI/Earn 交易、清算 watcher、settlement 发布。
- `server`：API 与数据层，负责 ETF/strategy 数据、价格历史、snapshot、LI.FI quote 封装、keeper/admin 接口。

目标是每个模块都能独立测试，之后再逐步接入：

1. 先测纯函数和模块行为。
2. 再测单个服务的输入输出。
3. 再测跨模块业务场景。
4. 最后测真实链上/外部 API 集成。

## 运行命令

运行所有后端测试：

```bash
npm run backend:test
```

只运行 server + keeper 测试：

```bash
npm run server:test
```

只运行合约测试：

```bash
cd packages/contracts
forge test
```

类型检查：

```bash
npm run typecheck -w @liyield/server
```

## 模块总览

| 模块 | 代码位置 | 当前职责 | 当前测试方式 |
| --- | --- | --- | --- |
| `LiYieldVault` | `packages/contracts/src/LiYieldVault.sol` | ERC-4626 vault，用户存入底层资产并获得 `liYIELD` ETF token | Foundry 合约测试、链上场景测试 |
| `SettlementIndex` | `packages/contracts/src/SettlementIndex.sol` | 发布某个 term 的 realized strategy yield，作为 Yield Swap 到期结算基准 | Foundry 合约测试、链上场景测试 |
| `YieldSwapMarket` | `packages/contracts/src/YieldSwapMarket.sol` | 抵押 `liYIELD`、AMM-like fixed rate quote、开多/开空收益率、盯市、清算、到期结算 | Foundry 合约测试、链上场景测试 |
| `strategyEngine` | `packages/server/src/services/strategyEngine.ts` | 按过去 7 天 APY 排名、选择 Top N、计算权重、生成 strategy summary | Node 单元测试 |
| `allocationPlan` | `packages/server/src/services/allocationPlan.ts` | 按权重拆分 treasury 可投资金额，对每个目标生成 LI.FI quote 计划 | Node 单元测试、场景测试，quote fetcher 使用 mock |
| `rebalancePlanner` | `packages/server/src/keeper/rebalancePlanner.ts` | 把 snapshot diff 转换成 keeper 可执行任务：`exit`、`enter`、`rebalance` | Node 单元测试、场景测试 |
| `app` | `packages/server/src/app.ts` | HTTP API 路由，不启动 listener，可直接用 `app.request()` 测试 | Node API 测试 |
| `refresh/price/snapshot` | `packages/server/src/services/refresh.ts`、`price.ts`、`snapshotFile.ts` | 定时刷新 ETF snapshot、记录 price history、读写本地 JSON | 后续需要补文件系统隔离测试 |
| `lifi` | `packages/server/src/services/lifi.ts` | 封装 LI.FI token metadata 和 quote API | 当前通过 mock quote 间接测试；真实 API 集成测试待补 |

## Contracts 测试

### 模块功能

#### `LiYieldVault`

职责：

- 接收底层资产，例如 demo 里的 `dUSDC`。
- 根据 ERC-4626 规则铸造 vault share，也就是 `liYIELD`。
- 为 Yield Swap 提供可抵押资产。

当前限制：

- 还没有真实 treasury 投资回流。
- 当前 share price 主要还是 ERC-4626 默认 accounting，不是由真实 Earn 持仓驱动。

#### `SettlementIndex`

职责：

- owner 发布某个 `termId` 的最终 realized yield。
- `YieldSwapMarket` 结算时读取该 realized yield。

当前限制：

- 当前是 trusted owner 发布。
- 没有 dispute window、oracle 多签、延迟生效、链下证明。

#### `YieldSwapMarket`

职责：

- 用户把 `liYIELD` 存为 collateral。
- 用户开 `LongYield` 或 `ShortYield` 仓位。
- 合约根据 term 的 AMM-like 曲线计算每笔仓位的 `fixedRateBps`。
- owner 更新 mark rate，合约计算 account health。
- 不健康仓位可以被部分清算。
- 到期后根据 `SettlementIndex.realizedRateBps` 逐仓结算 PnL。

关键状态：

- `collateralBalance[user]`：用户总抵押余额。
- `lockedCollateral[user]`：被仓位占用的抵押余额。
- `settlementLiquidity`：协议作为对手盘支付盈利的一层资金。
- `insuranceFundBalance`：保险金，吸收坏账或补充正 PnL。
- `termMarkets[termId]`：每个 term 的 base rate、rate scalar、mark rate、long/short open interest。
- `positions[positionId]`：每笔 Yield Swap 仓位。

### 已实现合约单元/行为测试

文件：`packages/contracts/test/LiYield.t.sol`

| 测试用例 | 测试目标 | 关键断言 |
| --- | --- | --- |
| `test_openLongYieldAndSettleProfit` | 用户做多未来收益率，到期 realized rate 高于 fixed rate，用户盈利 | 仓位 settled；用户 collateral 增加；locked collateral 归零 |
| `test_openShortYieldAndSettleLoss` | 用户做空未来收益率，到期 realized rate 高于 fixed rate，用户亏损 | 用户 collateral 减少；locked collateral 归零 |
| `test_cannotWithdrawLockedCollateral` | 用户不能提走被仓位锁住的 collateral | `withdrawCollateral` revert `InsufficientAvailableCollateral` |
| `test_longQuoteMovesHigherAfterLongOpenInterest` | long OI 上升后，继续开 long 的 fixed rate 变贵 | 第二次 long quote 大于第一次 long quote |
| `test_openLongYieldRevertsWhenRateMovesPastLimit` | stale quote 不能绕过滑点保护 | 第二个用户用旧 quote 开 long 时 revert `RateSlippage` |
| `test_getAccountHealthBecomesLiquidatable` | mark rate 不利变化后，账户健康度跌破维持保证金 | `isLiquidatable == true` |
| `test_liquidatePositionPartial` | 可清算仓位可以被部分清算 | position notional 减半；liquidator 获得奖励；insurance fund 增加；剩余仓位未 settled |
| `test_cannotLiquidateHealthyPosition` | 健康仓位不能被清算 | revert `PositionNotLiquidatable` |

### 已实现合约场景测试

文件：`packages/contracts/test/LiYieldScenario.t.sol`

| 场景编号 | 测试用例 | 场景说明 | 覆盖模块 |
| --- | --- | --- | --- |
| C-SC-001 | `test_scenarioVaultDepositCollateralLongYieldAndSettlementWithdrawal` | 用户存入底层资产拿到 `liYIELD`，抵押 `liYIELD`，开 long yield，到期 realized yield 高于 fixed rate，结算盈利并提走 collateral | Vault、Market、SettlementIndex |
| C-SC-002 | `test_scenarioShortYieldWinsWhenRealizedYieldFalls` | 用户做空未来收益率，到期 realized yield 低于 fixed rate，short 仓位盈利 | Market、SettlementIndex |
| C-SC-003 | `test_scenarioPositionCannotSettleBeforeSettlementIndexPublishes` | 用户开仓后，SettlementIndex 尚未发布 realized yield，提前 settle 必须失败 | Market、SettlementIndex |
| C-SC-004 | `test_scenarioLiquidationCannotCloseMoreThanConfiguredMaxPortion` | 仓位已可清算，但 liquidator 试图一次性关闭超过最大比例，必须失败 | Market 风控 |
| C-SC-005 | `test_scenarioAdverseMarkRateLiquidatesBeforeSettlementThenRemainingPositionSettles` | 用户开 long 后 mark rate 不利变化，仓位被部分清算，剩余仓位之后到期结算 | Market 清算、SettlementIndex |

## Keeper 测试

### 模块功能

#### `rebalancePlanner`

职责：

- 输入：两次 ETF snapshot 的权重差异 `RebalanceDiff[]`。
- 输出：keeper 可执行任务：
  - `exit`：上期有权重，本期权重为 0。
  - `enter`：上期权重为 0，本期有权重。
  - `rebalance`：两期都有权重，但权重发生变化。
  - `null`：权重无变化，不需要任务。

当前限制：

- 只做任务分类，不执行交易。
- 还没有任务状态机，例如 `pending/running/succeeded/failed/retrying`。
- 还没有链上交易 hash、失败原因、重试次数、执行锁。

#### `allocationPlan`

职责：

- 输入 treasury 可投资金额和当前 ETF target weights。
- 按 `weightBps` 拆分资金。
- 对每个目标池调用 quote fetcher，生成可执行路由信息。
- 某个目标 quote 失败时，不让整个 plan 失败，而是在该 allocation item 上挂 `error`。

当前限制：

- 只生成计划，不执行 LI.FI/Earn 交易。
- 当前测试里 quote fetcher 是 mock，不打真实 LI.FI。

### 已实现 Keeper 单元测试

文件：`packages/server/src/keeper/rebalancePlanner.test.ts`

| 测试用例 | 测试目标 | 关键断言 |
| --- | --- | --- |
| `classifyRebalanceDiff maps diff rows to keeper task kinds` | 验证 diff 到 keeper task kind 的分类逻辑 | 正确返回 `exit`、`enter`、`rebalance` 或 `null` |
| `buildKeeperRebalancePlan groups exits, entries, and weight changes` | 验证从一组 diff 生成分组任务计划 | exits/entries/rebalances 分组正确 |

### 已实现 Keeper 场景测试

文件：`packages/server/src/scenarios/weeklyRebalanceScenario.test.ts`

| 场景编号 | 测试用例 | 场景说明 | 覆盖模块 |
| --- | --- | --- | --- |
| K-SC-001 | `scenario: weekly strategy rotation creates one exit and one entry keeper task` | 上周 Top 3 是 `ethena/morpho/renzo`，本周 Top 3 是 `morpho/renzo/etherfi`；keeper 应生成一个 exit、一个 enter、一个 rebalance | `diffSnapshots`、`rebalancePlanner` |
| K-SC-002 | `scenario: first keeper rebalance treats every selected target as an entry` | 系统首次运行，没有 previous snapshot；当前所有 selected targets 都应被视为 entry | `diffSnapshots`、`rebalancePlanner` |
| K-SC-003 | `scenario: unchanged weekly top 3 creates no keeper tasks` | 上周和本周成分、权重都没变；keeper 不应生成任何任务 | `diffSnapshots`、`rebalancePlanner` |
| K-SC-004 | `scenario: keeper allocation plan quotes every selected target and preserves per-target amounts` | treasury 有 1000 单位资金，三个目标权重约等于 1/3；allocation plan 应拆成 `333/333/334` 并逐个 quote | `allocationPlan`、mock quote fetcher |

## Server 测试

### 模块功能

#### `app`

职责：

- 提供 HTTP API。
- 把 API 路由和 server listener 分离，便于测试。
- 当前对外接口包括：
  - `/health`
  - `/api/etfs`
  - `/api/index`
  - `/api/earn/targets`
  - `/api/etfs/:etfId/price`
  - `/api/etfs/:etfId/price/history`
  - `/api/keeper/allocation-plan`
  - `/api/keeper/rebalance`
  - `/api/admin/refresh`
  - `/api/admin/snapshot`

当前限制：

- admin auth 只是本地可用的 bearer token 保护；未设置 token 时默认开放。
- API 测试目前只覆盖不依赖外网的基础接口。

#### `strategyEngine`

职责：

- 按过去 7 天 APY 排序。
- 在 `strategy` 模式下选 Top N。
- 在 `equal` 模式下返回所有候选 targets。
- 计算等权 `weightBps`。
- 生成 strategy summary 和 next rebalance 时间。

#### `indexEngine`

职责：

- 读取 ETF 配置和 strategy 配置。
- 解析候选 target。
- 选择目标 target 并生成 ETF snapshot。
- 拉取 LI.FI token metadata，补充 symbol、price 等信息。

当前限制：

- Earn targets 仍是静态配置。
- 真实 APY 和真实 Earn pool discovery 未接。
- `priceUsd` 还不是真实 NAV 驱动。

#### `price/refresh/snapshotFile`

职责：

- `refresh` 定时生成 snapshot 并追加 price history。
- `price` 读取实时 price 或历史 price。
- `snapshotFile` 读写本地 JSON。

当前限制：

- price 当前仍然是 `navUsd / totalShares`。
- 文件系统测试还没有隔离临时目录。

### 已实现 Server API 测试

文件：`packages/server/src/app.test.ts`

| 测试用例 | 测试目标 | 关键断言 |
| --- | --- | --- |
| `GET /health returns service status without starting a listener` | 不启动实际端口，直接测试 Hono app | 返回 `ok: true` 和 `service: liyield-server` |
| `GET /api/etfs returns configured ETFs without external network calls` | 测试 ETF 注册表接口，不依赖外部网络 | 返回 `liyield-core` 和 `weekly-top3-apy7d` |

### 已实现 Server Service 测试

文件：`packages/server/src/services/strategyEngine.test.ts`

| 测试用例 | 测试目标 | 关键断言 |
| --- | --- | --- |
| `rankTargetsByApy7d sorts targets by trailing 7d yield descending` | APY 排序正确 | 返回顺序为高 APY 到低 APY |
| `selectTargets selects top N for strategy mode and all ranked targets for equal mode` | 策略模式和 equal 模式行为不同 | `strategy` 只取 Top N；`equal` 返回所有候选 |
| `computeEqualWeights always sums to 10000 bps` | 等权权重精度 | 任意 count 权重总和为 10000 |
| `buildStrategySummary includes cadence, selection metadata, and next rebalance` | strategy summary 正确 | selected/candidate 数量和 next rebalance 时间正确 |

文件：`packages/server/src/services/allocationPlan.test.ts`

| 测试用例 | 测试目标 | 关键断言 |
| --- | --- | --- |
| `splitWeightedAmounts allocates rounding remainder to the last target` | 整数拆分资金时处理尾差 | 100 按 3334/3333/3333 拆成 `33/33/34` |
| `buildAllocationPlan splits treasury amount and calls quote fetcher per target` | allocation plan 正确调用 quote fetcher | 每个 target 有一个 quote call；金额按权重拆分 |
| `buildAllocationPlan keeps failed LI.FI quote as item-level error` | 单个 quote 失败不影响整体计划 | 失败 target 的 `quote: null`，并保留 error message |

## 场景测试用例库

下面是建议长期维护的场景测试库。状态说明：

- `implemented`：已经有自动化测试。
- `next`：下一批最值得实现。
- `planned`：后续生产化阶段应补。

### ETF / Strategy / Keeper 场景

| ID | 状态 | 场景 | 期望结果 |
| --- | --- | --- | --- |
| ETF-SC-001 | implemented | 首次启动，没有 previous snapshot | 当前 Top 3 全部生成 `enter` 任务 |
| ETF-SC-002 | implemented | 周调仓后一个旧池掉出，一个新池进入 | 生成一个 `exit`、一个 `enter`，保留池如果权重变动则生成 `rebalance` |
| ETF-SC-003 | implemented | 周调仓后 Top 3 完全不变，权重也不变 | keeper 不生成任务 |
| ETF-SC-004 | implemented | allocation plan 对三个目标等权拆分 1000 | 金额为 `333/333/334`，每个目标都有 quote |
| ETF-SC-005 | next | Top 3 完全轮换，例如 `A/B/C` 变成 `D/E/F` | 生成 3 个 `exit` 和 3 个 `enter` |
| ETF-SC-006 | next | 某个目标 quote 失败，其余目标 quote 成功 | plan 返回成功，失败项带 error，keeper 可选择跳过或重试 |
| ETF-SC-007 | next | 可投资金额为 0 | 不应生成有效 quote 任务，或明确返回 validation error |
| ETF-SC-008 | next | 候选池数量少于 Top N | 策略只选择实际存在的池，权重仍总和 10000 |
| ETF-SC-009 | planned | 策略切换，例如 Top 3 APY 切换为风险加权策略 | snapshot 中 strategy id 和 target 选择符合新策略 |
| ETF-SC-010 | planned | keeper 执行过程中某条 LI.FI 交易失败 | 任务进入 failed/retry 状态，不影响其他任务 |
| ETF-SC-011 | planned | keeper 重试成功 | 任务从 failed/retrying 变为 succeeded，并记录最终 tx hash |
| ETF-SC-012 | planned | rebalance 正在执行时又触发新的 rebalance | 应有执行锁，避免重复部署资金 |

### NAV / Price 场景

| ID | 状态 | 场景 | 期望结果 |
| --- | --- | --- | --- |
| NAV-SC-001 | planned | vault 有 idle cash，没有 deployed positions | NAV 等于 idle cash，price 等于 NAV / shares |
| NAV-SC-002 | planned | 一个 Earn position 产生收益 | NAV 上升，price history 追加更高价格点 |
| NAV-SC-003 | planned | 某个 Earn position 亏损或可赎回价值下降 | NAV 下降，price history 反映价格下跌 |
| NAV-SC-004 | planned | keeper 调仓产生执行滑点 | NAV 扣除滑点损耗 |
| NAV-SC-005 | planned | price refresh 多次执行 | history 按时间追加，limit 参数只返回最近 N 条 |
| NAV-SC-006 | planned | totalShares 为 0 | price 返回 0 或明确错误，不能除零 |

### Yield Swap 场景

| ID | 状态 | 场景 | 期望结果 |
| --- | --- | --- | --- |
| YS-SC-001 | implemented | 用户 deposit vault -> 抵押 `liYIELD` -> long yield -> 到期盈利 -> withdraw | 用户最终 `liYIELD` 增加，locked collateral 归零 |
| YS-SC-002 | implemented | short yield，realized yield 低于 fixed rate | short 用户盈利 |
| YS-SC-003 | implemented | settlement 尚未发布就尝试结算 | revert `SettlementNotAvailable` |
| YS-SC-004 | implemented | 不利 mark rate 触发部分清算，剩余仓位再结算 | position notional 减少；liquidator 收奖励；剩余仓位可 settle |
| YS-SC-005 | implemented | 清算关闭比例超过最大允许比例 | revert `InvalidLiquidationSize` |
| YS-SC-006 | implemented | long OI 增加后继续开 long | fixed rate 抬高 |
| YS-SC-007 | implemented | 使用 stale quote 开仓 | revert `RateSlippage` |
| YS-SC-008 | implemented | 健康仓位被清算 | revert `PositionNotLiquidatable` |
| YS-SC-009 | next | 同一用户同一 term 下有多笔 long/short 仓位 | health 计算聚合全部未结算仓位 |
| YS-SC-010 | next | settlement liquidity 不足但 insurance 足够 | 用户盈利优先从 settlement liquidity 支付，不足部分由 insurance 支付 |
| YS-SC-011 | next | settlement liquidity 和 insurance 都不足 | settle 应 revert `InsufficientSettlementLiquidity` |
| YS-SC-012 | next | 仓位被完全清算 | position `settled == true`，OI 完全扣减 |
| YS-SC-013 | planned | mark rate 未发布就读取 health | revert `MarkRateNotAvailable` |
| YS-SC-014 | planned | term 未配置就 quote/open | revert `TermNotConfigured` |
| YS-SC-015 | planned | owner 更新 risk parameters | 新参数影响后续清算判断 |
| YS-SC-016 | planned | 多用户同时开 long 和 short | AMM quote 围绕 open interest skew 动态变化 |

### Server API 场景

| ID | 状态 | 场景 | 期望结果 |
| --- | --- | --- | --- |
| API-SC-001 | implemented | 不启动 listener，直接请求 `/health` | 返回服务状态 |
| API-SC-002 | implemented | 请求 `/api/etfs` | 返回已配置 ETF |
| API-SC-003 | next | 请求 `/api/index?mode=strategy` | 返回 Top 3 strategy snapshot |
| API-SC-004 | next | 请求 `/api/index?mode=equal` | 返回所有候选 targets 且等权 |
| API-SC-005 | next | 请求不存在的 ETF id | 返回明确错误 |
| API-SC-006 | next | admin token 设置后，未带 token 请求 keeper/admin 接口 | 返回 401 |
| API-SC-007 | next | admin token 设置后，带正确 token 请求 keeper/admin 接口 | 返回 200 |
| API-SC-008 | planned | `/api/admin/refresh` 写入 snapshot 和 price history | 文件中出现对应记录 |
| API-SC-009 | planned | `/api/etfs/:id/price/history?limit=3` | 只返回最近 3 条 |

## 当前覆盖统计

| Area | Test Count | 状态 |
| --- | ---: | --- |
| Contracts unit / behavior | 8 | Passing |
| Contracts scenarios | 5 | Passing |
| Keeper unit | 2 | Passing |
| Keeper / allocation scenarios | 4 | Passing |
| Server API | 2 | Passing |
| Server services | 5 | Passing |
| Total backend tests | 26 | Passing |

## 当前缺口

- 真实 LI.FI Earn integration test 尚未实现，目前 quote 使用 mock。
- Keeper 还没有执行状态机测试，目前只有任务规划和 allocation plan。
- NAV 还没有真实持仓估值测试，目前 price 仍基于配置里的 `navUsd / totalShares`。
- Price history 文件系统测试尚未隔离临时目录。
- Yield Swap 还没有 fuzz / invariant 测试。
- SettlementIndex 还没有 oracle 争议、延迟窗口、多签发布等生产级测试。
- 前端 UI 测试不在当前范围内。

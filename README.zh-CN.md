# LiYield
LiYield 是一个由 LI.FI Earn 和 Composer 驱动的跨链 DeFi ETF 原型。

语言: 中文 | [English](/Users/ww/Documents/LiYield/README.md)

## 产品流程

LiYield 采用的是“先入金到 vault，再由 keeper 统一执行”的 ETF 模式。每一个 ETF 背后都绑定一个独立的 strategy，而不是让用户自己逐笔路由到底层收益池。

1. 用户先将资产存入 LiYield vault。
2. Vault 铸造 ETF 份额代币 `liYIELD`，表示用户对总资产的按份额权益。
3. 后端 keeper 读取 vault treasury 当前可投资的资金余额。
4. Keeper 加载该 ETF 对应的 strategy 定义。
5. 当前默认 strategy 为“每周调仓一次，按过去 7 天收益率筛选收益最高的 3 个资金池”。
6. 不再位于 Top 3 的池子会在下一次调仓时退出。
7. Keeper 请求 LI.FI quote，并将 treasury 资金路由到入选的 Earn targets。
8. ETF price 由 NAV 和总份额计算得出；后台定时刷新任务会持续记录价格点。
9. 指数组成、目标权重和预估 APY 通过 server API 暴露给前端。
10. 用户查看指数状态，并在后续把 `liYIELD` 作为抵押物接入 Yield Swap 市场。

核心原则是：

- 用户只负责把钱存入协议的 vault。
- Keeper 负责部署协议池中的统一资金。
- 后端不会直接从用户钱包发起交易。

## ETF Token + Yield Swap

LiYield 的第二层产品建议收敛成非常明确的结构：

- `liYIELD` 是 ETF 份额代币。
- `liYIELD` 同时也是收益率衍生品市场中的抵押资产。
- 这个衍生品市场采用 `Yield Swap`，而不是再做一个新的 ETF。

在这个模型里：

- ETF price 仍然表示 `NAV / totalShares`
- Yield Swap 交易的是未来某个时间窗口内的 realized strategy yield
- 用户在 swap 中交易的不是 ETF 价格方向，而是未来收益率方向

ETF 和 Yield Swap 通过同一套 strategy 与 realized return 数据相连接：

- ETF 层：表示当前一篮子资产的净值
- Yield Swap 层：表示未来收益率预期，并在到期时按 realized yield 结算

Swap 的典型结构是：

- 用户使用 `liYIELD` 作为抵押品
- 用户进入一个 fixed-vs-floating 的收益率互换头寸
- 做多收益率：收浮动 realized strategy yield，付固定利率
- 做空收益率：付浮动 realized strategy yield，收固定利率

这一层产品的典型用途包括：

- 投机未来收益率会上升还是下降
- 在已经持有 `liYIELD` 的情况下，对冲未来 strategy yield 下滑风险
- 在不卖出 ETF 现货的前提下，放大对收益率的观点
- 与其他链上收益市场做相对价值或套利交易

典型用户群体包括：

- 高阶 DeFi 用户
- 收益策略交易员
- 已持有 ETF 的对冲用户
- 做相对价值和套利的交易者

这通常不是面向纯被动用户的第一层产品。对于只想获得一篮子收益敞口的用户，直接持有 `liYIELD` 往往更合适；而更主动的用户可以在 Yield Swap 层表达收益率多空观点。

## 衍生品架构

这部分最好拆成两层来理解：

- 当前仓库状态：已经有最小版链上骨架，包含抵押物托管、AMM-like 固定利率报价和 term 结算。
- 目标生产架构：在核心合约之外，还需要补上盯市风险控制、清算、保险金和更完整的报价 / 结算服务。

### 衍生品子系统

```mermaid
flowchart TD
    T[交易者] -->|存入抵押物| YM[YieldSwapMarket.sol]
    T -->|开多或开空| YM
    T -->|减仓 平仓 结算| YM

    LP[流动性提供者] -->|存入流动性| YM
    YM -->|提取流动性| LP

    TR[协议 Treasury] -->|注入结算储备| YM
    TR -->|注入保险金| IF[Insurance Fund]
    IF -->|兜底坏账和赔付| YM

    RM[风控管理者] -->|设置风控和费率参数| YM
    TM[Term 管理者] -->|配置 term| YM
    MO[Mark Rate Oracle] -->|更新盯市利率| YM

    SO[Settlement Oracle] -->|发布最终收益率| SI[SettlementIndex.sol]
    SI -->|提供 term 结算输入| YM

    YM -->|锁定抵押物并记录仓位| PS[仓位状态]
    YM -->|更新 LP 净值和未平仓量| MS[市场状态]
    YM -->|向交易者赔付或吸收亏损| T
```

### YieldSwapMarket 单独流程

这张图只描述当前合约真实支持的 `YieldSwapMarket` 资金和状态流转：

- 交易者把 `liYIELD` 作为抵押物存进 `YieldSwapMarket.sol`，然后开 fixed-vs-floating 的收益率仓位，并在之后减仓、平仓、被清算或到期结算。
- LP 也存入 `liYIELD`，但进入的是公开流动性池，内部通过 `liquidityShares` 做份额记账。
- 协议 Treasury 继续提供 settlement reserve 和 insurance，保证市场在公开 LP 深度不足时也能启动。
- `Mark Rate Oracle` 负责同时更新 active + upcoming term 的盯市利率，用于健康度、主动减仓和平仓。
- `Settlement Oracle` 把 term 最终 realized yield 写入 `SettlementIndex.sol`，再由 `YieldSwapMarket.sol` 读取并完成到期结算。
- 交易者盈利时，资金先从 LP 流动性扣减，再扣协议 settlement reserve，最后动用 insurance。交易者亏损和交易手续费则优先回流 LP 流动性；如果当前没有 LP 资金，则回流协议 reserve。

### 各个衍生品模块做什么

链上核心：

- `YieldSwapMarket.sol`：托管 `liYIELD` 抵押物，保存 term market 状态，计算 `fixedRateBps` 报价，开仓，并在到期时完成 PnL 结算。
- `SettlementIndex.sol`：为 `7D`、`30D` 等结算 term 发布最终的 realized yield。
- Settlement liquidity pool：协议侧的对手盘资金池，用来支付用户盈利，并接收用户亏损。

链下辅助：

- 报价与风控服务：计算 forward-yield 输入，配置各个 term 的 base rate，并在用户发送交易前给出可接受的报价。
- Risk Watcher：按当前 ETF price 和当前 term rate 对仓位做盯市，持续跟踪健康度，并标记应被清算的账户。
- Settlement Publisher / Keeper：在 term 结束后计算 realized strategy yield，并写入 `SettlementIndex`。

### 一笔交易如何流转

1. 交易用户先把 `liYIELD` 存入 `YieldSwapMarket` 作为抵押物。
2. 前端或 server 请求当前 term 的报价。
3. `YieldSwapMarket` 根据以下因素得出 `fixedRateBps`：
   - term 的 `baseRateBps`
   - long 和 short 的 open interest 偏斜
   - 可用 settlement liquidity
   - 本次交易规模
4. 用户带着自己的限价开 `LongYield` 或 `ShortYield` 仓位。
5. 仓位打开后，会一直持续到以下两种情况之一：
   - term 到期，正常结算
   - 账户跌破 maintenance margin，被提前清算
6. 到期后，`SettlementIndex` 发布 realized yield，`YieldSwapMarket` 再在用户抵押物和 settlement liquidity 之间转移最终 PnL。

### 保证金模型

生产版建议至少有三层风控：

- Initial margin：开仓时的最低抵押要求
- Maintenance margin：低于这个阈值后仓位可被清算
- Settlement liquidity / insurance：协议侧缓冲资金，用于支付盈利方和兜底极端情况

在产品上可以这样理解：

- `collateralAmount`：用户交的保证金
- `notional`：用户交易的名义敞口
- `notional / collateral` 越高，实际杠杆越高，离清算越近

当前合约里的健康度已经改成按美元口径计算，而不是直接按 `liYIELD` 数量计算：

- `collateralValueUsd = collateralBalance * etfPriceUsd`
- `unrealizedPnLUsd = unrealizedPnLAssets * etfPriceUsd`
- `equityUsd = collateralValueUsd + unrealizedPnLUsd`
- `marginRatio = equityUsd / notionalUsd`
- 当 `marginRatio < maintenanceMarginRatio` 时进入可清算状态

这里的 `unrealizedPnL` 使用当前 term 的 mark rate 来计算，而不是等最终 settlement：

- 做多收益率时，如果当前固定利率市场继续上行，旧多头会先承受浮亏
- 做空收益率时，如果当前固定利率市场继续下行，旧空头会先承受浮亏

### 清算设计

当前合约已经实现了基于 mark rate 的 partial liquidation，实际流程如下：

1. 风控 watcher 结合以下数据计算账户健康度：
   - 抵押的 `liYIELD` 数量及其当前价值
   - 未平仓 notional
   - 当前 term 的 mark rate
   - ETF 当前 price（如果保证金按美元价值计）
2. 当账户低于 maintenance margin 后，任何人或白名单 liquidator 都可以调用 `liquidatePosition`。
3. 清算时按当前 mark rate 平掉全部或部分仓位。
4. 亏损先从用户抵押物里扣除。
5. 清算罚金在以下两方之间分配：
   - liquidator 奖励
   - insurance / settlement liquidity
6. 剩余抵押物再返还给用户。

建议的生产版清算规则：

- 优先支持 partial liquidation，而不是一次性全平
- 每次清算限制最大规模，降低冲击
- 清算手续费以 `liYIELD` 计提
- 剩余坏账进入 insurance bucket
- 当 settlement liquidity 过低时，禁止继续开新仓

### 清算流程图

```mermaid
flowchart TD
    LQ[清算者] -->|调用 liquidatePosition| YM[YieldSwapMarket.sol]
    YM -->|读取 markRate 和账户状态| AH[getAccountHealth]
    AH -->|账户健康| R1[回退]
    AH -->|可清算| LS[确定本次 closeNotional]

    LS --> PNL[实现盯市 PnL]
    PNL -->|账户盈利| PF[先由 LP 再由 reserve 再由 insurance 支付]
    PNL -->|账户亏损| LF[先扣交易者抵押物]
    LF --> WF[亏损回流 LP 或 reserve]

    PNL --> PEN[收取 liquidation penalty]
    PEN --> LR[清算者奖励]
    PEN --> IF[补充 insurance fund]

    PEN --> UPD[解锁部分抵押并缩减仓位]
    UPD --> OI[更新 term open interest]
    OI --> DONE[触发 PositionLiquidated 事件]
```

当前合约里的清算行为可以概括为：

- `getAccountHealth` 用当前 `markRateBps`、账户抵押余额和总 notional 计算健康度，并判断是否进入可清算状态。
- `liquidatePosition` 只允许部分清算，单次最多受 `maxLiquidationPortionBps` 限制。
- 合约先实现被清掉那部分仓位的盯市 PnL，再对对应 collateral slice 收取清算罚金。
- 清算罚金按 50/50 分给 liquidator 奖励和 insurance fund。
- 交易者亏损和交易费会优先回流 LP 流动性；如果当前没有 LP 资金，则回流协议 reserve。
- 如果清算时账户亏损超过剩余抵押，insurance 会先承接 shortfall，再把覆盖金额转入 settlement reserve。

### 清算规格

建议在衍生品合约层增加这些关键状态：

- `maintenanceMarginBps`：维持仓位所需的最低保证金率
- `liquidationPenaltyBps`：触发清算时收取的罚金比例
- `insuranceFundBalance`：用于兜底坏账和极端结算压力的保险金余额
- `maxLiquidationPortionBps`：单次 partial liquidation 可处理的最大比例
- `markRateBpsByTerm`：每个 term 当前用于盯市的 mark rate

建议补充的合约接口：

- `getAccountHealth(address user, bytes32 termId) -> (equity, marginRatioBps, isLiquidatable)`
- `liquidatePosition(uint256 positionId, uint256 closeNotional)`
- `updateMarkRate(bytes32 termId, uint256 markRateBps)` 或可信 oracle hook
- `fundInsurance(uint256 amount)` 与带治理权限的 `sweepInsuranceSurplus(...)`

建议的健康度计算方式：

- `collateralValue = collateralBalance * etfPrice`
- `unrealizedPnL = notional * (entryRate - markRate)` 适用于空头，多头符号相反
- `equity = collateralValue + unrealizedPnL`
- `marginRatioBps = equity * 10_000 / notionalValue`

建议的清算执行流程：

1. 读取该 term 当前的 mark rate。
2. 计算账户健康度。
3. 如果账户仍然健康，则回退。
4. 选择 `closeNotional`，并受 `maxLiquidationPortionBps` 限制。
5. 按 mark rate 对被关闭的那部分仓位实现 PnL。
6. 从剩余抵押物中扣除 liquidation penalty。
7. 罚金的一部分给 liquidator，剩余部分进入 insurance。
8. 只有当剩余仓位的健康度重新回到 maintenance margin 之上时，才允许保留该仓位。
9. 如果清算后 equity 仍为负数，则由 insurance 或 emergency controls 承接缺口。

### 保险金与坏账处理

协议侧最好明确区分两个资金桶：

- Settlement liquidity：用于正常交易盈亏结算的协议资金池
- Insurance fund：在用户抵押物不足时用于兜底坏账的保险池

建议的损失吸收顺序：

1. 先由用户抵押物承担亏损。
2. 再由 liquidation penalty 补充 insurance 并奖励 liquidator。
3. 剩余坏账由 insurance fund 承担。
4. 如果 insurance 被耗尽，则暂停新开仓。
5. 如果仍有缺口，再进入治理介入或社会化损失等紧急流程。

### 盯市与监控

Risk watcher 应持续发布或校验这些风险输入：

- ETF 当前 spot price
- 每个活跃 term 的 forward/mark rate
- long/short open interest 失衡情况
- settlement liquidity 利用率

当前市场设计的运行约束是：

- ETF 抵押物美元价格和 term `markRate` 都应至少每小时更新一次。
- 如果抵押物 USD price 或 term mark rate 超过配置 heartbeat 仍未更新，`getAccountHealth`、清算和提前减仓/平仓都会因为 oracle 数据过期而回退。

建议在前端暴露这些风险指标：

- 用户账户健康度
- 距离清算还有多远
- term 利用率
- insurance 覆盖率
- 距离到期结算剩余时间

### 当前仓库与目标状态

当前合约已经支持：

- 抵押物存取
- term 配置
- AMM-like 固定利率报价
- 带滑点保护的 long / short 开仓
- 基于 `SettlementIndex` 的 term 最终结算

当前还没做的部分：

- maintenance margin 检查
- 基于盯市的 unrealized PnL 计算
- liquidation 入口
- partial liquidation
- insurance fund 记账
- auto-deleveraging 或 emergency shutdown

所以现在这套代码更适合作为“结算核心骨架”，还不能算生产级的衍生品风险引擎。

## 系统职责

- `apps/web`: 申购入口、指数看板，以及后续的存入 / 赎回 / Yield Swap 入口。
- `packages/server`: ETF 注册表、策略目录、指数计算、价格记录、keeper 分配计划和再平衡辅助逻辑。
- `packages/contracts`: `liYIELD` ETF 份额逻辑，以及后续的 Yield Swap 层。

## 架构图

```mermaid
flowchart TD
    U[用户钱包] --> W[apps/web<br/>Dashboard + Deposit + Yield Swap UI]
    W --> S[packages/server<br/>ETF 注册表 + 策略引擎 + keeper planner]
    U --> V[LiYieldVault.sol<br/>存入资产 / 铸造 liYIELD]
    V --> T[Vault Treasury]
    S --> Q[LI.FI API / Composer]
    Q --> E[Earn Targets<br/>策略选中的收益池]
    T -->|keeper 执行路由| E

    V --> L[liYIELD]
    L --> Y[YieldSwapMarket.sol<br/>抵押 / 开多空收益率仓位]
    SI[SettlementIndex.sol<br/>发布 term realized yield] --> Y

    S --> P[价格与快照存储]
    P --> W
    S --> W
```

整个系统同时存在三条主线：

- 资金流：用户先把资金存进 `LiYieldVault`，随后 keeper 再把 vault treasury 部署到底层 Earn targets。
- 数据流：server 计算 ETF 成分、目标权重、价格与历史曲线，再把这些状态提供给前端。
- 衍生品流：用户可以把 `liYIELD` 抵押到 `YieldSwapMarket`，并按 `SettlementIndex` 发布的 realized yield 结算收益率多空仓位。

### Vault / Keeper / Oracle 交互图

```mermaid
flowchart TD
    U[用户] -->|存入资产| V[LiYieldVault]
    V -->|铸造份额| L[liYIELD]

    V -->|idle assets 和 treasury 余额| K[Keeper]
    K -->|读取策略与 allocation plan| S[Server]
    S -->|返回入选目标与权重| K

    K -->|部署 target position| V
    V -->|转出 treasury 资金| E[Keeper Executor]
    E -->|跨链路由并存入| T[Earn Targets]

    T -->|仓位余额和 usd 价值| O[Oracle]
    O -->|lifi earn portfolio 输入| S

    O -->|上报 position 或 target 价值| V
    V -->|更新 deployed assets 和 nav 基础| S

    O -->|发布 settlement rate| SI[SettlementIndex]
    SI -->|结算基准| Y[YieldSwapMarket]
```

可以拆成四段理解：

- 资金部署：`Keeper` 读取 vault 的 idle assets，从 `Server` 获取 strategy 结果，再调用 `LiYieldVault.deployToTargetWithPosition`。
- 仓位执行：vault 把 treasury 资金转给白名单 keeper executor，由 executor 完成链下 / 跨链的 LI.FI 路由并进入 Earn targets。
- 估值上报：`Oracle` 读取底层 portfolio 状态，映射回 vault managed positions，然后按 position 或 target 维度把价值上报给 vault。
- 结算发布：`Oracle` 计算某个 term 的 realized yield，并写入 `SettlementIndex`，后续由 `YieldSwapMarket` 消费。

### 模块拆解

`apps/web`

- `src/app/page.tsx`：ETF 首页，看板里展示 ETF price、策略摘要和成分池。
- `src/app/yield-swap/page.tsx`：Yield Swap 入口页面，后续承接 long / short yield 交易。
- `src/lib/api.ts`：前端获取 ETF snapshot、price 和 history 的 API 封装。
- 职责：负责展示 ETF 状态、引导用户存入，以及后续暴露 Yield Swap 交互入口；不在前端直接实现策略逻辑。

`packages/server`

- `src/config.ts`：ETF、strategy、Earn target 和定时任务配置的总注册表。
- `src/services/indexEngine.ts`：把策略规则转换成当前 ETF 快照和选中目标池。
- `src/services/allocationPlan.ts`：根据 treasury 余额生成 keeper 分配计划，并向 LI.FI 请求 quote。
- `src/keeper/execution.ts`：把 allocation plan 转换成 keeper 执行状态机，支持 dry-run、vault position 注册、LI.FI route 执行和失败记录。
- `src/oracle/reporter.ts`：生成 position / target 估值报告，计算 term realized yield，并通过可注入 publisher 发布到合约。
- `src/services/price.ts`：根据 NAV 和总份额计算 ETF price。
- `src/services/refresh.ts`：后台 scheduler，定时刷新快照并记录价格点。
- `src/services/snapshotFile.ts`：把 ETF 快照和价格历史持久化到本地文件。
- `src/index.ts`：对外暴露 dashboard、keeper 和 admin 刷新接口。
- 职责：作为 ETF 的控制平面，统一负责策略选择、价格记录、状态持久化和 keeper 编排。

`packages/contracts`

- `src/LiYieldVault.sol`：ERC-4626 vault，用户在这里存入资产并获得 `liYIELD`。
- `src/YieldSwapMarket.sol`：收益率 term market，用户用 `liYIELD` 做抵押，根据 AMM-like 曲线获得固定利率报价并开 long / short 仓位。
- `src/SettlementIndex.sol`：为 7D / 30D 等 term 发布最终的 realized strategy yield。
- 职责：在链上保存用户对 ETF 资产的份额、托管衍生品抵押物，并完成 fixed-vs-floating yield 的最终结算。

### 模块如何协作

1. 用户先存入 `LiYieldVault`，合约铸造 `liYIELD`。
2. Server 读取 ETF 绑定的 strategy，计算当前应持有的目标池组合。
3. Keeper 向 server 获取 allocation plan，再通过 LI.FI 路由把 treasury 资金部署到底层 Earn targets。
4. Server 的后台刷新任务持续记录 ETF snapshot 和 price history，供前端展示。
5. 如果用户想交易未来收益率，而不是只持有 ETF，就把 `liYIELD` 抵押进 `YieldSwapMarket`。
6. `YieldSwapMarket` 先从 term 曲线给出固定利率报价，开仓后在到期时按 `SettlementIndex` 的 realized yield 结算。

### 衍生品 APY 曲线与结算基准

Yield Swap 对应的标的不是某个池子某一刻的瞬时 APY，而是 `LiYield ETF` 在一个 term 期间的组合实现收益率。

- 展示层可以继续画成一条 `term APY curve`
- 真正用于结算的底层数据是 `term valuation / NAV curve`
- 到期时先计算 term 区间收益率，再统一换算成年化利率 `realizedRateBps`
- 交易中的 `markRateBps / fixedRateBps / realizedRateBps` 现在统一为同一口径的“term 对应年化收益率”

当前 server 已补上这层 term 级持久化：

- `oracle_term_valuation_snapshots`
  记录某个 `termId` 期间每次 oracle valuation 对应的 `reportId / computedAt / totalValue`
- `oracle_term_settlement_basis`
  记录某个 term 当前绑定的 `startReportId / endReportId / latestReportId / settlementReportId`

这意味着现在可以：

- 按 term 回放估值曲线，而不是只看全局 valuation report
- 让 `POST /api/oracle/settlement-from-valuations` 在不手填 `startReportId / endReportId` 的情况下，直接从 term basis 自动解析结算锚点
- 让 `GET /api/oracle/term-apy-curve` 直接返回衍生品交易侧使用的年化 term 收益率曲线
- 在后台 scheduler 中对已到期但未结算的 term 自动冻结 `endReportId` 并执行 settlement

## Monorepo

- **Contracts**: `packages/contracts` (Foundry)
- **Server**: `packages/server` (Hono + TypeScript)
- **Web UI**: `apps/web` (Next.js + Tailwind + RainbowKit)

## 快速开始

```bash
cd /Users/adong/web3/hackathon/LiYield
npm install
```

推荐的一键启动方式：

```bash
npm run demo
```

这会自动完成：

- 启动 `anvil`
- 部署合约
- 启动 server，并默认拉起全部后台链下服务
- 启动前端，端口为 `3030`

server 默认会拉起这些后台服务：

- ETF snapshot / price refresh
- Earn snapshot 持久化
- keeper scheduler
- oracle valuation scheduler
- market oracle scheduler
- term lifecycle scheduler

Weekly term 节奏：

- 默认的 `7D term` 使用固定周节奏
- 每一期都在周一 `08:00 UTC` 开始，并在下一个周一 `08:00 UTC` 到期
- scheduler 会在配置好的 rollover lead window 内提前创建 `upcoming term`

如果你想手动分别启动，也可以这样：

```bash
anvil
export PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
export LIYIELD_RPC_URL=http://127.0.0.1:8545
npm run manage -- deploy --private-key $PRIVATE_KEY --rpc-url $LIYIELD_RPC_URL
export LIYIELD_KEEPER_DEPLOYMENT_FILE=packages/contracts/deployments/contracts.local.json
npm run server:dev
npm run web:dev
```

## 前端 (`apps/web`)

前端通过 `NEXT_PUBLIC_API_BASE` 读取指数数据，默认值为 `http://localhost:8787`。
用户先将资金存入 LiYield vault，后端 keeper 再通过 LI.FI 把 treasury 资金分配到 Earn targets。

可选配置：

```bash
cd apps/web
echo 'NEXT_PUBLIC_API_BASE=http://localhost:8787' > .env.local
```

页面路由：

- `/` — 指数首页（`strategy / equal` 两种模式）
- `/yield-swap` — Yield Swap 页面骨架
- `/lending` — 兼容旧入口，自动跳转到 `/yield-swap`

前端最终应承担的职责：

- 展示 ETF 成分、策略规则、预估 APY，以及 ETF price / 价格历史
- 让用户存入 vault 并获得 `liYIELD`
- 展示 treasury 资金是 idle、已部署还是等待 keeper 执行
- 让用户把 `liYIELD` 作为抵押物接入 Yield Swap 市场，做多或做空未来收益率

## 链下服务 (`packages/server`)

Server 维护 ETF 注册表和策略目录，计算资金分配，持久化快照，记录 ETF 价格，并通过 LI.FI Composer 为 vault treasury 生成 keeper 分配计划。

```bash
cd packages/server && npm install && npm run dev
```

接口包括：

- `GET /` — 简单文档页（浏览器返回 HTML，curl 返回 JSON）
- `GET /health` — 健康检查
- `GET /api/etfs` — 返回当前配置的 ETF 列表及其绑定的 strategy
- `GET /api/index?etfId=liyield-core&mode=strategy|equal` — 返回指定 ETF 的快照
- `GET /api/earn/targets?etfId=liyield-core` — 返回该 ETF 的候选池和策略选中池
- `GET /api/earn/vaults?chainId=8453&asset=USDC&sortBy=apy&limit=5` — 查询 LI.FI Earn vault discovery 数据
- `GET /api/earn/portfolio/:address` — 查询 LI.FI Earn portfolio positions
- `GET /api/earn/snapshots?etfId=liyield-core&targetId=morpho&limit=20` — 查询已落盘的 Earn 数据快照
- `GET /api/etfs/:etfId/price` — 返回实时 ETF price（NAV / totalShares）
- `GET /api/etfs/:etfId/price/history` — 返回已记录的 ETF 价格点
- `POST /api/keeper/allocation-plan` — 按入选目标拆分 treasury 资金并生成 LI.FI quotes
- `POST /api/keeper/execute-allocation-plan` — 生成或执行 keeper allocation 状态机；默认 dry-run，不发真实交易
- `GET /api/keeper/runs` — 查询已保存的 keeper execution runs，可按 `etfId`、`runId`、`limit` 过滤
- `POST /api/keeper/retry-run` — 重试指定 keeper run 里失败的任务，默认 dry-run
- `POST /api/keeper/execute-rebalance` — 自动读取上次 snapshot、生成 exit/enter 任务、读取 vault idle assets 并执行一轮 keeper cycle
- `POST /api/keeper/reconcile-runs` — 轮询 LI.FI 路由状态，完成 exit run 的链上 divestment 记账
- `POST /api/oracle/valuation-report` — 汇总 position value，生成 target NAV 报告，可通过 publisher 上报 vault
- `POST /api/oracle/auto-valuation` — 读取配置好的 oracle owner 的 LI.FI Earn portfolio positions，映射到 vault managed positions，并可选上链发布
- `POST /api/oracle/market-state` — 默认计算 active + upcoming 两个 managed term 的 `markRateBps`，并同步计算 ETF 抵押物 USD price；如果显式传入 `termId`，则只处理单个 term
- `GET /api/oracle/market-states?termId=TERM-7D-001&limit=200` — 查询衍生品侧的年化 term 收益率 / mark rate 历史
- `GET /api/oracle/term-apy-curve?termId=TERM-7D-001&limit=200` — 返回某个 term 的年化收益率曲线，包含 `points`、`latestPoint`、`summary`，其中保留兼容字段 `indicativeApy / realizedApy`，同时新增语义更明确的 `annualizedRate`
- `GET /api/oracle/term-status?termId=TERM-7D-001` — 返回 term 生命周期状态、最新 market point、当前 settlement tracking 状态，适合做 term 卡片/详情页
- `POST /api/oracle/settlement-report` — 根据起止 NAV 和净流入计算 realized yield，可通过 publisher 写入 `SettlementIndex`
- `POST /api/oracle/settlement-from-valuations` — 基于两份 valuation report 或 term basis 自动生成 settlement，并可选上链发布
- `POST /api/oracle/auto-settlement` — 扫描已到期未结算的 term，自动冻结 `endReportId` 并生成 settlement
- `GET /api/oracle/valuation-reports` — 查询已保存的 valuation reports
- `GET /api/oracle/settlement-reports` — 查询已保存的 settlement reports，可按 `termId` 过滤
- `GET /api/oracle/term-valuations?termId=TERM-7D-001&limit=200` — 查询某个 term 的 valuation 曲线
- `GET /api/oracle/term-basis?termId=TERM-7D-001` — 查询某个 term 当前绑定的 settlement basis
- `POST /api/admin/refresh` — 手动保存快照并追加一个新的 ETF 价格点
- `POST /api/admin/earn-snapshot` — 手动采集并持久化一次 LI.FI Earn 数据快照
- `GET /api/keeper/rebalance` — 对比当前目标和上次快照，生成再平衡 diff

可在 `packages/server/src/config.ts` 的 `defaultEtfs`、`defaultStrategies`、`defaultEarnTargets` 中分别调整 ETF、strategy 和目标池。可选环境变量：

- `PRIVATE_KEY`：本地最简启动时的默认签名私钥；keeper / oracle / term manager 未单独配置时都会回退到它
- `LIFI_API_KEY`：用于携带合作方身份调用 LI.FI / LI.FI Earn API
- `LIFI_EARN_API_BASE_URL`：LI.FI Earn Data API base URL，默认 `https://earn.li.fi/v1`
- `LIYIELD_ADMIN_TOKEN`：用于保护 admin / keeper 路由；本地未设置时默认开放

其中衍生品侧几个关键接口的职责建议这样区分：

- `market-states`：原始时序点，适合调试 mark rate / collateral price 的小时级更新是否正常
- `term-apy-curve`：交易图表接口，返回该 term 的 APY 曲线以及聚合 summary
- `term-status`：term 级状态接口，返回 active / matured / settled 等生命周期状态，以及当前是否 `untracked` / `tracking` / `ready_to_settle` / `settled`
- `LIYIELD_AUTO_REFRESH_ENABLED` / `LIYIELD_EARN_SNAPSHOT_ENABLED` / `LIYIELD_KEEPER_SCHEDULER_ENABLED` / `LIYIELD_ORACLE_SCHEDULER_ENABLED` / `LIYIELD_MARKET_ORACLE_SCHEDULER_ENABLED` / `LIYIELD_TERM_SCHEDULER_ENABLED`：这些后台任务默认开启；只有显式设为 `false` 才关闭
- `LIYIELD_AUTO_REFRESH_INTERVAL_MS` / `LIYIELD_AUTO_REFRESH_INITIAL_DELAY_MS` / `LIYIELD_EARN_SNAPSHOT_INTERVAL_MS` / `LIYIELD_EARN_SNAPSHOT_INITIAL_DELAY_MS` / `LIYIELD_EARN_SNAPSHOT_HISTORY_LIMIT`：控制自动刷新和 Earn 数据落盘任务的频率与保留数量
- `LIYIELD_KEEPER_PRIVATE_KEY`：keeper 链上执行私钥；未设置时回退到 `PRIVATE_KEY`
- `LIYIELD_KEEPER_DEPLOYMENT_FILE`：keeper 读取的 deployment 文件，默认 `packages/contracts/deployments/contracts.local.json`
- `LIYIELD_KEEPER_EXECUTOR_ADDRESS`：可选的 keeper executor/recipient 地址，不填时默认使用 keeper 私钥地址
- `LIYIELD_KEEPER_SCHEDULER_INTERVAL_MS` / `LIYIELD_KEEPER_SCHEDULER_INITIAL_DELAY_MS`：用于控制后台 keeper 调仓任务节奏
- `LIYIELD_ORACLE_PRIVATE_KEY`：oracle 链上发布私钥；未设置时回退到 `LIYIELD_KEEPER_PRIVATE_KEY` 或 `PRIVATE_KEY`
- `LIYIELD_ORACLE_PORTFOLIO_OWNER`：oracle 估值读取的 LI.FI Earn portfolio 所属地址
- `LIYIELD_ORACLE_SCHEDULER_INTERVAL_MS` / `LIYIELD_ORACLE_SCHEDULER_INITIAL_DELAY_MS`：用于控制后台 oracle valuation 任务节奏
- `LIYIELD_ORACLE_AUTO_PUBLISH_ENABLED` / `LIYIELD_MARKET_ORACLE_AUTO_PUBLISH_ENABLED` / `LIYIELD_TERM_AUTO_CONFIGURE_ONCHAIN_ENABLED`：这些链上自动化默认开启；只有显式设为 `false` 才关闭
- `LIYIELD_ORACLE_PUBLISH_MODE`：控制 oracle 自动估值时按 position 还是 target 维度发布
- `LIYIELD_MARKET_ORACLE_SCHEDULER_INTERVAL_MS` / `LIYIELD_MARKET_ORACLE_SCHEDULER_INITIAL_DELAY_MS`：用于控制每小时发布 `markRate` 和 ETF 抵押物 USD price 的 market oracle 任务节奏
- `LIYIELD_TERM_MANAGER_PRIVATE_KEY`：term manager 私钥；未设置时回退到 `LIYIELD_KEEPER_PRIVATE_KEY` 或 `PRIVATE_KEY`
- `LIYIELD_RPC_URL` 或 `LIYIELD_RPC_URL_<chainId>`：keeper 使用的 RPC URL

当前默认 strategy：

- 调仓频率：每周一次
- 选择规则：过去 7 天收益率
- 选择数量：Top 3 资金池
- 权重方式：3 个入选池等权
- 退出规则：不在 Top 3 中的池子在调仓时退出
- 候选池 universe：默认从 LI.FI Earn 市场动态发现，并按 strategy 的 `dynamicUniverse` 查询条件做筛选；本地 `defaultEarnTargets` / `candidateTargetIds` 只作为 discovery 不可用或被显式关闭时的回退候选集

当前价格记录方式：

- Server 启动时会拉起后台 scheduler
- 默认每 1 小时刷新一次所有已配置 ETF
- 每次刷新都会持久化最新快照，并追加一个 ETF 价格点
- `POST /api/admin/refresh` 仍然可用于手动刷新

当前 Earn 数据持久化方式：

- Server 启动时会拉起独立的 Earn snapshot scheduler
- 默认每 15 分钟采集一次所有已配置 ETF 的候选 Earn targets
- 每条快照会记录 `targetId`、链、协议、market、APY、7d APY、TVL、LP price、是否可交易、是否被策略选中、权重和排名
- 当前默认落盘方式是 SQLite；后续生产环境可再迁移到 Postgres 或时序数据库
- `POST /api/admin/earn-snapshot` 可手动触发一次采集，`GET /api/earn/snapshots` 可查询历史快照

当前 keeper 执行方式：

- 支持真实链上 adapter：keeper 可读取 vault idle assets、调用 `LiYieldVault.deployToTargetWithPosition`、提交 LI.FI `transactionRequest`
- 支持 exit route reconciliation：keeper 会根据 LI.FI status 完成后，再调用 vault `recordPositionDivestment`
- 支持自动 scheduler：可按固定周期执行 keeper cycle，也可通过 `POST /api/keeper/execute-rebalance` 手动触发
- 当前 run / reconcile / report 持久化默认使用 SQLite，生产环境应再补数据库高可用和分布式锁

当前 oracle 执行方式：

- 支持使用 LI.FI Earn portfolio positions 作为估值输入源，并按 target token + chain 映射到 vault managed positions
- 支持真实链上 publisher：可调用 `LiYieldVault.reportPositionValue`、`LiYieldVault.reportTargetValue` 和 `SettlementIndex.setSettlement`
- 支持自动 scheduler：可按固定周期生成 valuation report，并可选自动上链发布
- 支持独立 market oracle scheduler：可按 1 小时周期计算 active + upcoming term 的 `markRateBps` 和 ETF 抵押物 USD price，并可选自动上链发布到 `YieldSwapMarket`
- 支持基于历史 valuation report 直接生成 settlement report，也可通过 `POST /api/oracle/settlement-from-valuations` 手动触发
- 当前 report 持久化默认使用 SQLite，生产环境应再补数据库高可用、签名、quorum 和 dispute 机制

Server 的职责：

- 维护 ETF 与 strategy 的注册表
- 将策略规则转换成前端可消费的 ETF 快照
- 通过 LI.FI Earn Data API 获取 vault APY、TVL、LP token price、transactional capability 和 portfolio positions
- 基于 NAV 和总份额计算并暴露 ETF price
- 为 `YieldSwapMarket` 计算并发布每小时的 `markRateBps` 和 ETF collateral USD price
- 在定时刷新时记录 ETF 价格历史
- 基于 treasury 余额生成 keeper 执行计划
- 执行 keeper dry-run / on-chain 状态机，记录 `pending/dry_run/running/succeeded/failed/skipped`
- 自动读取上次 snapshot，生成 exit / enter 调仓任务
- 对已提交的 LI.FI route 做 status reconciliation，并在 exit 完成后更新 vault deployed accounting
- 生成 oracle valuation report 和 settlement report
- 默认使用 SQLite 保存 keeper runs、oracle reports、Earn snapshots、managed terms、ETF snapshots 和 price history，方便调试、回放和后续迁移
- 比较历史快照和当前目标，判断是否需要再平衡

## 合约 (`packages/contracts`)

```bash
cd packages/contracts
forge build
forge test
```

当前包含：

- `LiYieldVault.sol` — ERC-4626 vault，份额代币为 `liYIELD`
- `SettlementIndex.sol` — 发布 7D / 30D 等结算窗口的 realized strategy yield
- `YieldSwapMarket.sol` — 以 `liYIELD` 为抵押物、通过 AMM-like 利率曲线对固定利率报价的 Yield Swap 市场骨架

当前合约意图：

- `LiYieldVault.sol` 是用户存入资金并获得 ETF 份额的入口
- 底层 Earn target 的实际资金部署仍由 keeper 在链下编排
- `SettlementIndex.sol` 定义了每个结算窗口的 realized yield 输入
- `YieldSwapMarket.sol` 会先基于 term 级曲线给出 `fixedRateBps`，再按 `SettlementIndex.sol` 发布的 realized yield 结算

## 当前范围

已实现：

- server 侧 ETF + strategy 注册表
- “过去 7 天收益 Top 3、周频调仓”策略骨架
- `strategy / equal` 两种模式的指数首页
- ETF 实时价格计算和价格历史记录
- LI.FI Earn Data API 接入，用于 APY/TVL/portfolio 数据；失败时 fallback 静态配置
- 基于 LI.FI quote 的 keeper allocation-plan 接口
- keeper execution 状态机、dry-run API、本地 run 存储、手动 retry 和执行锁
- oracle valuation / settlement 模块、LI.FI portfolio value source、链上 publisher、本地报告存储、手动 API 和自动 scheduler
- 最小版 vault + Yield Swap 合约

尚未实现：

- 从前端发起真实的 deposit / redeem 交易
- 基于真实持仓和市场价值的实时 NAV / 历史价格
- 生产级数据库拓扑、备份和高可用；当前默认是本地 SQLite
- 比 LI.FI portfolio 更强的多链 oracle 校验、oracle 签名报告、quorum 和 dispute window
- Yield Swap 生产级风控机制

## 代理说明（可选）

如果安装或构建过程因为网络问题卡住，可以通过本地代理转发 npm / Foundry 下载请求，例如 `localhost:7897`：

```bash
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897
export NO_PROXY=localhost,127.0.0.1
```

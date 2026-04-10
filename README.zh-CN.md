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

## 系统职责

- `apps/web`: 申购入口、指数看板，以及后续的存入 / 赎回 / Yield Swap 入口。
- `packages/server`: ETF 注册表、策略目录、指数计算、价格记录、keeper 分配计划和再平衡辅助逻辑。
- `packages/contracts`: `liYIELD` ETF 份额逻辑，以及后续的 Yield Swap 层。

## Monorepo

- **Contracts**: `packages/contracts` (Foundry)
- **Server**: `packages/server` (Hono + TypeScript)
- **Web UI**: `apps/web` (Next.js + Tailwind + RainbowKit)

## 快速开始

```bash
cd /Users/adong/web3/hackathon/LiYield
npm install
```

启动 API 服务：

```bash
npm run server:dev
```

启动前端：

```bash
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
- `GET /api/etfs/:etfId/price` — 返回实时 ETF price（NAV / totalShares）
- `GET /api/etfs/:etfId/price/history` — 返回已记录的 ETF 价格点
- `POST /api/keeper/allocation-plan` — 按入选目标拆分 treasury 资金并生成 LI.FI quotes
- `POST /api/admin/refresh` — 手动保存快照并追加一个新的 ETF 价格点
- `GET /api/keeper/rebalance` — 对比当前目标和上次快照，生成再平衡 diff

可在 `packages/server/src/config.ts` 的 `defaultEtfs`、`defaultStrategies`、`defaultEarnTargets` 中分别调整 ETF、strategy 和目标池。可选环境变量：

- `LIFI_API_KEY`：用于携带合作方身份调用 LI.FI API
- `LIYIELD_ADMIN_TOKEN`：用于保护 admin / keeper 路由；本地未设置时默认开放
- `LIYIELD_AUTO_REFRESH_ENABLED` / `LIYIELD_AUTO_REFRESH_INTERVAL_MS` / `LIYIELD_AUTO_REFRESH_INITIAL_DELAY_MS`：用于控制后台自动价格记录任务

当前默认 strategy：

- 调仓频率：每周一次
- 选择规则：过去 7 天收益率
- 选择数量：Top 3 资金池
- 权重方式：3 个入选池等权
- 退出规则：不在 Top 3 中的池子在调仓时退出

当前价格记录方式：

- Server 启动时会拉起后台 scheduler
- 默认每 1 小时刷新一次所有已配置 ETF
- 每次刷新都会持久化最新快照，并追加一个 ETF 价格点
- `POST /api/admin/refresh` 仍然可用于手动刷新

Server 的职责：

- 维护 ETF 与 strategy 的注册表
- 将策略规则转换成前端可消费的 ETF 快照
- 基于 NAV 和总份额计算并暴露 ETF price
- 在定时刷新时记录 ETF 价格历史
- 基于 treasury 余额生成 keeper 执行计划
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
- 基于 LI.FI quote 的 keeper allocation-plan 接口
- 最小版 vault + Yield Swap 合约

尚未实现：

- 从前端发起真实的 deposit / redeem 交易
- 基于真实持仓和市场价值的实时 NAV / 历史价格
- keeper 代 treasury 实际提交并执行 LI.FI 路由
- Yield Swap 生产级结算、预言机和风控机制

## 代理说明（可选）

如果安装或构建过程因为网络问题卡住，可以通过本地代理转发 npm / Foundry 下载请求，例如 `localhost:7897`：

```bash
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897
export NO_PROXY=localhost,127.0.0.1
```

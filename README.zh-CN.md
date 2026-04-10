# LiYield
LiYield 是一个由 LI.FI Earn 和 Composer 驱动的跨链 DeFi ETF 原型。

语言: 中文 | [English](/Users/ww/Documents/LiYield/README.md)

## 产品流程

LiYield 采用的是“先入金到 vault，再由 keeper 统一执行”的 ETF 模式，而不是让用户自己逐笔路由到底层收益池。

1. 用户先将资产存入 LiYield vault。
2. Vault 铸造 ETF 份额代币 `liYIELD`，表示用户对总资产的按份额权益。
3. 后端 keeper 读取 vault treasury 当前可投资的资金余额。
4. Keeper 按 `packages/server/src/config.ts` 中定义的策略执行资金分配。
5. Keeper 请求 LI.FI quote，并将 treasury 资金路由到支持的 Earn targets。
6. 指数组成、目标权重和预估 APY 通过 server API 暴露给前端。
7. 用户查看指数状态，并在后续把 `liYIELD` 作为抵押物接入借贷模块。

核心原则是：

- 用户只负责把钱存入协议的 vault。
- Keeper 负责部署协议池中的统一资金。
- 后端不会直接从用户钱包发起交易。

## 系统职责

- `apps/web`: 申购入口、指数看板，以及后续的存入 / 赎回 / 借贷入口。
- `packages/server`: 策略目标目录、指数计算、keeper 分配计划和再平衡辅助逻辑。
- `packages/contracts`: `liYIELD` 份额逻辑和最小借贷模块。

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
- `/lending` — 借贷页 UI 骨架（下一步接真实合约调用）

前端最终应承担的职责：

- 展示指数成分、策略权重、预估 APY，以及后续的 NAV / 价格历史
- 让用户存入 vault 并获得 `liYIELD`
- 展示 treasury 资金是 idle、已部署还是等待 keeper 执行
- 在借贷流程接通后，让用户用 `liYIELD` 做抵押

## 链下服务 (`packages/server`)

Server 维护 Earn-target 策略目录，计算指数权重，持久化快照，并通过 LI.FI Composer 为 vault treasury 生成 keeper 分配计划。

```bash
cd packages/server && npm install && npm run dev
```

接口包括：

- `GET /` — 简单文档页（浏览器返回 HTML，curl 返回 JSON）
- `GET /health` — 健康检查
- `GET /api/index?mode=strategy|equal` — 指数快照（策略权重 / 等权）
- `GET /api/earn/targets` — 当前策略使用的 Earn target 列表
- `POST /api/keeper/allocation-plan` — 按目标权重拆分 treasury 资金并生成 LI.FI quotes
- `POST /api/admin/refresh` — 将最新快照保存到 `packages/server/data/index-snapshot.json`
- `GET /api/keeper/rebalance` — 对比当前目标和上次快照，生成再平衡 diff

可在 `packages/server/src/config.ts` 的 `defaultEarnTargets` 中调整目标池。可选环境变量：

- `LIFI_API_KEY`：用于携带合作方身份调用 LI.FI API
- `LIYIELD_ADMIN_TOKEN`：用于保护 admin / keeper 路由；本地未设置时默认开放

Server 的职责：

- 维护 ETF 策略的目标池列表
- 将策略权重转换成前端可消费的指数快照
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
- `LiYieldLending.sol` — 最小借贷合约（当前价格源 / 风控仍是占位实现）

当前合约意图：

- `LiYieldVault.sol` 是用户存入资金并获得 ETF 份额的入口
- 底层 Earn target 的实际资金部署仍由 keeper 在链下编排
- `LiYieldLending.sol` 是 `liYIELD` 的下游用途，不属于初始申购流程本身

## 当前范围

已实现：

- server 侧 Earn-first 策略目录
- `strategy / equal` 两种模式的指数首页
- 基于 LI.FI quote 的 keeper allocation-plan 接口
- 最小版 vault + lending 合约

尚未实现：

- 从前端发起真实的 deposit / redeem 交易
- 真实 treasury 会计和实时 NAV / 历史价格
- keeper 代 treasury 实际提交并执行 LI.FI 路由
- 借贷模块生产级预言机和风控机制

## 代理说明（可选）

如果安装或构建过程因为网络问题卡住，可以通过本地代理转发 npm / Foundry 下载请求，例如 `localhost:7897`：

```bash
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897
export NO_PROXY=localhost,127.0.0.1
```

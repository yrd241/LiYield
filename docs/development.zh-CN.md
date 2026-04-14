# LiYield 开发与运行

## Monorepo 结构

- `packages/contracts`：Foundry 合约
- `packages/server`：Hono + TypeScript 服务
- `apps/web`：Next.js 前端

## 启动方式

### 推荐：本地完整演示

```bash
npm install
npm run demo
```

`npm run demo` 会自动：

- 启动 `anvil`
- 部署本地合约
- 设置本地开发所需环境变量
- 启动 server
- 启动 web

适合第一次跑项目和演示完整链路。

### 仅启动应用层

```bash
npm run dev
```

这条命令只会并发执行：

- `npm run server:dev`
- `npm run web:dev`

它不会自动启动本地链，也不会自动部署合约。

### 手动启动

```bash
anvil
export PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
export LIYIELD_RPC_URL=http://127.0.0.1:8545
npm run manage -- deploy --private-key $PRIVATE_KEY --rpc-url $LIYIELD_RPC_URL
export LIYIELD_KEEPER_DEPLOYMENT_FILE=packages/contracts/deployments/contracts.local.json
npm run server:dev
npm run web:dev
```

## 部署文件与私钥

### 默认 deployment manifest

当前代码里的默认部署文件是：

```bash
packages/contracts/deployments/contracts.base.json
```

如果你跑本地 `anvil`，通常需要显式改成：

```bash
export LIYIELD_KEEPER_DEPLOYMENT_FILE=packages/contracts/deployments/contracts.local.json
```

### 私钥回退规则

- `keeper`：`LIYIELD_KEEPER_PRIVATE_KEY` -> `PRIVATE_KEY`
- `oracle`：`LIYIELD_ORACLE_PRIVATE_KEY` -> `LIYIELD_KEEPER_PRIVATE_KEY` -> `PRIVATE_KEY`
- `term manager`：`LIYIELD_TERM_MANAGER_PRIVATE_KEY` -> `LIYIELD_KEEPER_PRIVATE_KEY` -> `PRIVATE_KEY`

最简单的本地配置是：

```bash
export PRIVATE_KEY=0x你的私钥
```

## Server 默认后台服务

Server 启动后会按配置拉起这些 scheduler：

- ETF snapshot / price refresh
- Earn snapshot persistence
- keeper scheduler
- oracle valuation scheduler
- market oracle scheduler
- term lifecycle scheduler

这些任务默认开启，只有显式把对应的 `LIYIELD_*_ENABLED=false` 才会关闭。

## 常用环境变量

### 链与签名相关

- `PRIVATE_KEY`
- `LIYIELD_KEEPER_PRIVATE_KEY`
- `LIYIELD_ORACLE_PRIVATE_KEY`
- `LIYIELD_TERM_MANAGER_PRIVATE_KEY`
- `LIYIELD_RPC_URL`
- `LIYIELD_RPC_URL_<chainId>`
- `LIYIELD_KEEPER_DEPLOYMENT_FILE`

### 后台任务开关

- `LIYIELD_AUTO_REFRESH_ENABLED`
- `LIYIELD_EARN_SNAPSHOT_ENABLED`
- `LIYIELD_KEEPER_SCHEDULER_ENABLED`
- `LIYIELD_ORACLE_SCHEDULER_ENABLED`
- `LIYIELD_MARKET_ORACLE_SCHEDULER_ENABLED`
- `LIYIELD_TERM_SCHEDULER_ENABLED`

### 自动上链相关

- `LIYIELD_ORACLE_AUTO_PUBLISH_ENABLED`
- `LIYIELD_MARKET_ORACLE_AUTO_PUBLISH_ENABLED`
- `LIYIELD_TERM_AUTO_CONFIGURE_ONCHAIN_ENABLED`

### 外部数据源

- `LIFI_API_KEY`
- `LIFI_API_BASE_URL`
- `LIFI_EARN_API_BASE_URL`

### 前端

前端现在请求的是相对路径 `/api/...`。

如果你设置了 `LIYIELD_API_PROXY_TARGET`，Next.js 会把 `/api/:path*` rewrite 到这个后端地址：

```bash
LIYIELD_API_PROXY_TARGET=http://127.0.0.1:8787
```

如需本地覆盖：

```bash
cd apps/web
echo 'LIYIELD_API_PROXY_TARGET=http://127.0.0.1:8787' > .env.local
```

如果没有设置 `LIYIELD_API_PROXY_TARGET`，Next.js 不会再默认回退到 `localhost`。
这时 `/api` 需要由外层反向代理自己处理。

前端开发端口由 `WEB_PORT` 控制，默认是 `3030`。
这样即使部署环境里预先注入了后端用的 `PORT=8787`，也不会把 Next.js 前端一起带到 `8787`。

```bash
cd apps/web
echo 'WEB_PORT=3030' >> .env.local
```

如果你打开的是 `http://localhost:3030` 前端页面，浏览器里应看到请求先命中当前站点的 `/api/...`；只有在设置了 `LIYIELD_API_PROXY_TARGET` 时，Next.js 才会继续代理到后端。
如果你直接打开的是 `http://localhost:8787` 后端页面，那么相对路径 `/api/...` 在浏览器里自然会解析成 `http://localhost:8787/api/...`。

## Server 主要职责

- 维护 ETF、strategy、target registry
- 生成 ETF snapshot 与 price history
- 封装 LI.FI Earn 数据
- 生成并执行 keeper allocation / rebalance 流程
- 生成 valuation / settlement / market state
- 管理 managed term 生命周期

## 主要接口分组

### ETF / Index

- `GET /api/etfs`
- `GET /api/index`
- `GET /api/etfs/:etfId/price`
- `GET /api/etfs/:etfId/price/history`

### Earn

- `GET /api/earn/targets`
- `GET /api/earn/vaults`
- `GET /api/earn/portfolio/:address`
- `GET /api/earn/snapshots`

### Keeper

- `POST /api/keeper/allocation-plan`
- `POST /api/keeper/execute-allocation-plan`
- `POST /api/keeper/execute-rebalance`
- `POST /api/keeper/reconcile-runs`
- `GET /api/keeper/runs`

### Oracle / Term

- `POST /api/oracle/valuation-report`
- `POST /api/oracle/auto-valuation`
- `POST /api/oracle/market-state`
- `GET /api/oracle/market-states`
- `GET /api/oracle/term-apy-curve`
- `GET /api/oracle/term-status`
- `POST /api/oracle/settlement-report`
- `POST /api/oracle/settlement-from-valuations`
- `POST /api/oracle/auto-settlement`

### Admin

- `POST /api/admin/refresh`
- `POST /api/admin/earn-snapshot`

## 相关文档

- [项目架构](architecture.zh-CN.md)
- [合约说明](contracts.md)
- [测试说明](testing.md)

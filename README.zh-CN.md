# LiYield

LiYield 是一个由 LI.FI Earn 和 Composer 驱动的跨链 DeFi ETF + Yield Swap 原型。

语言: 中文 | [English](README.md)

## 项目核心

LiYield 想解决的是两个问题：

1. 把一篮子链上收益池封装成一个可持有的 ETF 份额代币 `liYIELD`
2. 再让用户围绕这份 ETF 的未来收益率，而不是价格方向，去做 Yield Swap 交易

当前仓库里的核心闭环是：

1. 用户把资金存入 `LiYieldVault`
2. Vault 铸造 ETF 份额代币 `liYIELD`
3. 链下 keeper 按策略把 vault treasury 部署到入选的 Earn targets
4. Server 持续维护 ETF 快照、价格点、keeper/oracle 状态和 term 生命周期
5. 用户可把 `liYIELD` 作为抵押物接入 `YieldSwapMarket`，交易未来一段时间内的 realized yield

这个模型的关键约束是：

- 用户先进入 vault，不直接自己逐笔路由到底层池子
- 资金部署、估值、结算和调仓由链下服务统一编排
- 衍生品层交易的是 strategy yield，而不是 ETF price

## 当前仓库包含什么

- `packages/contracts`：`LiYieldVault`、`SettlementIndex`、`YieldSwapMarket`
- `packages/server`：ETF/strategy 注册表、快照与价格、keeper/oracle/term scheduler、HTTP API
- `apps/web`：ETF 首页和 Yield Swap 页面骨架

当前定位是“可演示、可测试的原型”，不是生产就绪协议。

## 快速开始

安装依赖：

```bash
npm install
```

推荐的一键本地演示方式：

```bash
npm run demo
```

这会自动：

- 启动 `anvil`
- 部署本地合约
- 启动 server，并拉起默认后台链下服务
- 启动前端

如果你只运行：

```bash
npm run dev
```

它只会启动 `server + web`，不会自动启动本地链，也不会部署合约。

## 文档

- [项目架构](docs/architecture.zh-CN.md)
- [开发与运行](docs/development.zh-CN.md)
- [合约说明](docs/contracts.md)
- [测试说明](docs/testing.md)
- [衍生品场景报告](docs/derivatives-scenario-report.md)

英文入口：

- [Architecture](docs/architecture.md)
- [Development](docs/development.md)


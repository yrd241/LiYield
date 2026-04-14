# LiYield 架构

## 一句话定义

LiYield 是一个把“收益 ETF”与“收益率衍生品”叠在一起的原型协议：

- 第一层是 ETF：用户存入资产，拿到 `liYIELD`
- 第二层是 Yield Swap：用户使用 `liYIELD` 作为抵押物，交易未来 term 的 realized yield

## 产品结构

### 1. ETF 层

ETF 层负责把一篮子收益来源封装成一个统一入口：

1. 用户把底层资产存入 `LiYieldVault`
2. Vault 按 ERC-4626 规则铸造份额代币 `liYIELD`
3. Keeper 按 strategy 选择底层目标池并统一执行部署
4. Server 记录快照、价格和组合状态

当前默认 strategy 是周频调仓的 Top 3 APY 模型：

- 观察过去 7 天收益率
- 选择排名最高的 3 个池子
- 等权配置
- 下一次调仓时退出掉出 Top 3 的池子

### 2. Yield Swap 层

Yield Swap 不交易 ETF 价格涨跌，而是交易某个 term 内的 realized strategy yield。

- `liYIELD` 是抵押物
- 交易者开 `fixed vs floating` 的收益率仓位
- 多头收浮动 realized yield、付固定利率
- 空头付浮动 realized yield、收固定利率

这一层的意义是给 `liYIELD` 增加第二种用途：

- 表达对未来收益率上升或下降的观点
- 对冲已经持有的 ETF 收益率风险
- 做收益率相对价值交易

## 系统角色

### 用户

- 向 vault 存入底层资产
- 持有 `liYIELD`
- 在 Yield Swap 市场中把 `liYIELD` 当作抵押物

### Vault

- 托管底层资产
- 铸造和销毁 `liYIELD`
- 维护 idle / deployed accounting

### Keeper

- 读取 ETF 对应 strategy
- 为 treasury 生成 rebalance / allocation plan
- 执行或模拟执行底层部署
- 跟踪外部执行状态并回写 accounting

### Oracle / Market Oracle / Term Manager

- 生成估值报告
- 发布 settlement 或 position/target value
- 更新 mark rate 和 collateral price
- 管理 term 生命周期和必要的链上配置

### Server

- 暴露前端和运维依赖的 API
- 持久化 snapshots、price history、keeper runs、oracle reports、managed terms
- 启动后台 scheduler

## 关键数据流

### ETF 数据流

```text
User deposit
  -> LiYieldVault
  -> mint liYIELD
  -> keeper selects targets
  -> treasury deployed to Earn targets
  -> server refreshes snapshot and price
  -> web reads ETF composition and price history
```

### Yield Swap 数据流

```text
liYIELD collateral
  -> YieldSwapMarket
  -> mark rate updates during the term
  -> realized yield published at maturity
  -> SettlementIndex provides settlement input
  -> positions settle against LP / reserve / insurance
```

## 当前仓库实现到哪一层

当前代码已经覆盖了一个可运行原型的主链路：

- Vault share token 和基础 accounting
- Top-3-yield strategy 骨架
- ETF snapshot 与 price history
- keeper / oracle / market oracle / term scheduler
- Yield Swap 最小合约骨架
- 基于 term 的 market state、valuation、settlement 数据流

## 还不是生产架构的部分

生产化仍然缺这些能力：

- 更强的报价与风控服务
- 更完整的 liquidation watcher 与风控阈值管理
- 多签名或多源 oracle、quorum、dispute window
- 更稳定的数据库和任务编排基础设施
- 前端真实 deposit / redeem / trading 交易闭环

## 进一步阅读

- [开发与运行](development.zh-CN.md)
- [合约说明](contracts.md)
- [测试说明](testing.md)

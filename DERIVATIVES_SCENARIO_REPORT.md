# YieldSwapMarket Scenario Report

本文整理 `packages/contracts/test/LiYieldScenario.t.sol` 中衍生品市场场景测试的关键数据变化，方便检查：

- LP 资金是否按预期增减
- trader 抵押、开仓、减仓、平仓、结算后的余额是否正常
- oracle 更新、清算、到期结算是否符合合约逻辑

测试命令：

```bash
cd packages/contracts
forge test --match-contract LiYieldScenarioTest
```

结果：

- `12 / 12` 通过

## 基线配置

每个 scenario 在独立 `setUp()` 下运行，初始公共参数一致：

| 项目 | 数值 |
| --- | --- |
| `baseRateBps` | `500` |
| `rateScalarBps` | `1000` |
| `settlementLiquidity` | `100e18` |
| `insuranceFundBalance` | `20e18` |
| 默认无 LP 池时有效流动性 | `120e18` |
| 默认 fresh long quote (`10e18`) | `583 bps` |
| 默认 fresh short quote (`10e18`) | `417 bps` |

默认 quote 由如下公式得到：

```text
quotedRateBps = baseRateBps + rateScalarBps * postTradeSkew / effectiveLiquidity
```

其中：

- `postTradeSkew = longOpenInterest - shortOpenInterest + tradeSkew`
- `effectiveLiquidity = lpLiquidityAssets + settlementLiquidity + insuranceFundBalance`

## 场景汇总

| 编号 | 用例 | 关注点 | 结论 |
| --- | --- | --- | --- |
| `C-SC-001` | `test_scenarioVaultDepositCollateralLongYieldAndSettlementWithdrawal` | long 到期盈利 | 正常 |
| `C-SC-002` | `test_scenarioShortYieldWinsWhenRealizedYieldFalls` | short 到期盈利 | 正常 |
| `C-SC-003` | `test_scenarioPositionCannotSettleBeforeSettlementIndexPublishes` | 未发布 settlement 不可结算 | 正常 |
| `C-SC-004` | `test_scenarioLiquidationCannotCloseMoreThanConfiguredMaxPortion` | 超过最大清算比例应失败 | 正常 |
| `C-SC-005` | `test_scenarioAdverseMarkRateLiquidatesBeforeSettlementThenRemainingPositionSettles` | 部分清算后剩余仓位再结算 | 正常 |
| `C-SC-006` | `test_scenarioLpProvidesLiquidityTraderPaysFeesAndLpWithdrawsProfit` | LP 收 fee | 正常 |
| `C-SC-007` | `test_scenarioCollateralOpenReduceCloseAndWithdrawAll` | 抵押、减仓、平仓、提取 collateral | 正常 |
| `C-SC-008` | `test_scenarioMaturedTermSettlesAfterOraclePublishesRealizedRate` | maturity + settlement | 正常 |
| `C-SC-009` | `test_scenarioOracleUpdatesMoveHealthAndStaleOracleBlocksRiskActions` | oracle 更新与 stale | 正常 |
| `C-SC-010` | `test_scenarioMultipleLpsShareTraderLossProRata` | 多 LP 按 share 分润 | 正常 |
| `C-SC-011` | `test_scenarioQuoteCurveMovesWithLongShortSkewAcrossTraders` | 多 trader 下的报价曲线 | 正常 |
| `C-SC-012` | `test_scenarioLargeTraderProfitConsumesLpThenSettlementThenInsurance` | 大额盈利逐层消耗准备金 | 正常 |

## 详细数据

### C-SC-001 Long 到期盈利

| 项目 | 数值 |
| --- | --- |
| 用户 | `alice` |
| 存入 vault | `100e18` |
| 抵押 collateral | `5e18` |
| notional | `10e18` |
| fixed quote | `583 bps` |
| realized rate | `700 bps` |
| PnL | `0.117e18` |
| 结算后 collateralBalance | `5.117e18` |
| 提取后 vault balance | `100.117e18` |

判断：

- long 在 `realized > fixed` 时盈利，金额和公式一致
- `lockedCollateral` 归零，withdraw 正常

### C-SC-002 Short 到期盈利

| 项目 | 数值 |
| --- | --- |
| 用户 | `alice` |
| 抵押 collateral | `5e18` |
| notional | `10e18` |
| fixed quote | `417 bps` |
| realized rate | `200 bps` |
| PnL | `0.217e18` |
| 结算后 collateralBalance | `5.217e18` |

判断：

- short 在 `realized < fixed` 时盈利，方向正常

### C-SC-003 未发布 Settlement 不可结算

| 项目 | 数值 |
| --- | --- |
| 仓位类型 | `LongYield` |
| fixed quote | `583 bps` |
| 预期行为 | `settlePosition` revert `SettlementNotAvailable` |

判断：

- 到期前/未发布 settlement 时不能提前结算，逻辑正常

### C-SC-004 超过最大比例清算失败

| 项目 | 数值 |
| --- | --- |
| 用户 collateral | `2e18` |
| notional | `10e18` |
| markRate 更新后 | `1200 bps` |
| 试图清算 | `6e18` |
| 最大允许 | `5e18` (`50%`) |
| 结果 | revert `InvalidLiquidationSize` |

判断：

- 清算上限保护有效

### C-SC-005 部分清算后剩余仓位结算

| 项目 | 数值 |
| --- | --- |
| 用户 collateral | `2e18` |
| notional | `10e18` |
| fixed quote | `583 bps` |
| markRate | `1200 bps` |
| 浮亏 | `0.617e18` |
| equity | `1.383e18` |
| margin ratio | `13.83%` |
| 维持保证金 | `15%` |
| 部分清算量 | `5e18` |
| liquidator reward | `0.025e18` |
| 保险金补充 | `0.025e18` |
| 剩余 notional | `5e18` |
| 后续 settlement rate | `650 bps` |

判断：

- 先触发部分清算，再按剩余 notional 进行到期结算
- 清算奖励和保险金 top-up 都正常

### C-SC-006 LP 收取开平仓费

场景参数：

| 项目 | 数值 |
| --- | --- |
| LP | `bob` |
| LP deposit | `50e18` |
| trader | `alice` |
| open fee | `100 bps` |
| close fee | `50 bps` |
| effective liquidity | `170e18` |
| long quote (`10e18`) | `558 bps` |
| markRate | `558 bps` |
| trader marked PnL | `0` |
| total fees to LP pool | `0.15e18` |
| LP withdraw assets | `50.15e18` |

判断：

- trader 没有盈亏时，LP 只吃手续费
- LP 不能在 open interest 存在时退出

### C-SC-007 抵押、减仓、平仓、提取 collateral

| 项目 | 数值 |
| --- | --- |
| 用户 collateral | `10e18` |
| fixed quote | `583 bps` |
| markRate | `400 bps` |
| 总盈利 | `0.183e18` |
| 先减仓 | `5e18` |
| 减仓后剩余 collateral | `2e18` |
| 减仓后剩余 notional | `5e18` |
| 最终可提取 collateral | `10.183e18` |
| 最终 vault balance | `100.183e18` |

判断：

- 减仓按切片 realization 生效
- 平仓后 `lockedCollateral = 0`
- 用户可把全部可用 collateral 提回 vault

### C-SC-008 带 Maturity 的 Term 到期结算

| 项目 | 数值 |
| --- | --- |
| term | `maturedTermId` |
| collateral | `5e18` |
| notional | `10e18` |
| fixed quote | `583 bps` |
| realized rate | `900 bps` |
| PnL | `0.317e18` |
| 结算后 collateralBalance | `5.317e18` |
| 提取后 vault balance | `100.317e18` |

判断：

- `maturityTimestamp` 生效
- 到期前不能结算，到期后 settlement 可正常读取和执行

### C-SC-009 Oracle 更新与 Stale 风险阻断

| 项目 | 数值 |
| --- | --- |
| 用户 collateral | `2e18` |
| fixed quote | `583 bps` |
| markRate | `1200 bps` |
| priceUsd | `1.0` |
| equity | `1.383e18` |
| margin ratio | `13.83%` |
| 结果 | `liquidatable = true` |
| heartbeat | `1 hour` |
| stale 后行为 | `getAccountHealth` / `closePosition` / `liquidatePosition` 全部 revert `OracleDataStale` |
| 刷新 oracle 后 | 风险动作恢复可执行 |

判断：

- 健康度依赖实时 `markRate + collateralPriceUsd`
- stale oracle 会阻断所有依赖风险数据的动作

### C-SC-010 多 LP 按 Share 比例分润

| 项目 | 数值 |
| --- | --- |
| LP1 | `bob` deposit `30e18` |
| LP2 | `carol` deposit `20e18` |
| 总 LP 资产 | `50e18` |
| trader | `alice` |
| fixed quote | `558 bps` |
| markRate | `958 bps` |
| trader loss | `0.4e18` |
| LP 池结算后总资产 | `50.4e18` |
| LP1 提取 | `30.24e18` |
| LP2 提取 | `20.16e18` |

判断：

- 两个 LP 按 share 比例获得亏损回流
- 分润比例和初始 `30:20` 完全一致

### C-SC-011 多 Trader 下的 Quote Curve 变化

| 阶段 | fresh long quote | fresh short quote |
| --- | --- | --- |
| 初始，无 open interest | `583` | `417` |
| 第一位 trader 开 `10e18` long 后 | `666` | `500` |
| 第二位 trader 再开 `10e18` short 后 | `583` | `417` |

对应状态：

| 项目 | 数值 |
| --- | --- |
| 第一位 trader notional | `10e18` long |
| 第二位 trader notional | `10e18` short |
| 最终 totalOpenInterest | `20e18` |
| 最终 long OI / short OI | `10e18 / 10e18` |

判断：

- 报价曲线确实随 `openInterestSkew` 变化
- 市场重新平衡后，fresh quote 回到初始水平

### C-SC-012 大额盈利逐层消耗 LP / Settlement / Insurance

| 项目 | 数值 |
| --- | --- |
| LP | `bob` deposit `20e18` |
| trader | `alice` |
| collateral | `30e18` |
| notional | `560e18` |
| effective liquidity | `140e18` |
| fixed quote | `4500 bps` |
| realized rate | `7000 bps` |
| trader profit | `140e18` |
| 结算后 LP assets | `0` |
| 结算后 settlementLiquidity | `0` |
| 结算后 insuranceFundBalance | `0` |
| trader collateralBalance | `170e18` |

判断：

- 正 PnL 的消耗顺序正确：
  `lpLiquidityAssets -> settlementLiquidity -> insuranceFundBalance`
- 该场景验证了大仓位盈利不会跳过中间层资金池

## 总结

从这 12 个 scenario 看，当前 `YieldSwapMarket` 的数据变化是自洽的：

- `quote curve` 会按 `skew / liquidity` 正常移动
- `collateralBalance / lockedCollateral / notional` 在开仓、减仓、平仓、结算后能闭环
- `LP pool / settlement liquidity / insurance fund` 的资金流向符合合约设计
- `oracle stale` 可以正确阻断风险动作
- `liquidation` 的比例限制、奖励和保险池补充都正常

当前比较值得继续看的不是“数据是否错了”，而是“参数是否合理”：

- `baseRateBps = 500`
- `rateScalarBps = 1000`
- `maintenanceMarginBps = 1500`
- `liquidationPenaltyBps = 500`

这些参数会显著影响：

- quote 曲线陡峭程度
- 仓位多快进入可清算状态
- LP 风险暴露
- 大仓位结算时 reserves 被吃掉的速度

如果下一步要继续，我建议再补一份 `parameter sensitivity report`，专门看这些参数变化后：

- quote 会怎么变
- 健康度阈值会怎么变
- LP / insurance 被消耗的速度会怎么变

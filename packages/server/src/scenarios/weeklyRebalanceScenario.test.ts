import assert from "node:assert/strict";
import test from "node:test";

import { buildKeeperRebalancePlan } from "../keeper/rebalancePlanner.js";
import { buildAllocationPlan, type QuoteFetcher } from "../services/allocationPlan.js";
import { diffSnapshots } from "../services/rebalance.js";
import type { IndexSnapshot, WeightedVault } from "../types.js";

function vault(id: string, weightBps: number, rank7d: number): WeightedVault {
  return {
    targetId: id,
    poolId: id,
    chain: rank7d % 2 === 0 ? "Base" : "Ethereum",
    chainId: rank7d % 2 === 0 ? 8453 : 1,
    project: "Demo",
    market: id,
    symbol: id.toUpperCase(),
    toToken: `0x${id.padEnd(40, "0").slice(0, 40)}`,
    category: "vault",
    tvlUsd: 0,
    apy: 5,
    recentApy7d: 10 - rank7d,
    weightBps,
    rank7d,
    selectedByStrategy: true,
    priceUsd: 1,
    composerReady: true,
    thesis: "scenario",
  };
}

function snapshot(computedAt: string, vaults: WeightedVault[]): IndexSnapshot {
  return {
    computedAt,
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "scenario",
    },
    strategy: {
      id: "weekly-top3-apy7d",
      name: "Weekly Top 3 APY",
      description: "scenario",
      rebalanceCadence: "weekly",
      lookbackDays: 7,
      selectionMetric: "apy_7d",
      selectionTopN: 3,
      weighting: "equal",
      candidateCount: 4,
      selectedCount: 3,
      nextRebalanceAt: "2026-04-08T00:00:00.000Z",
    },
    totalTvlUsd: 1_000_000,
    totalShares: 1_000_000,
    priceUsd: 1,
    vaults,
  };
}

test("scenario: weekly strategy rotation creates one exit and one entry keeper task", () => {
  const previous = snapshot("2026-04-01T00:00:00.000Z", [
    vault("ethena", 3334, 1),
    vault("morpho", 3333, 2),
    vault("renzo", 3333, 3),
  ]);
  const next = snapshot("2026-04-08T00:00:00.000Z", [
    vault("morpho", 3334, 1),
    vault("renzo", 3333, 2),
    vault("etherfi", 3333, 3),
  ]);

  const diff = diffSnapshots(previous, next);
  const plan = buildKeeperRebalancePlan(diff);

  assert.deepEqual(
    plan.exits.map((task) => task.poolId),
    ["ethena"]
  );
  assert.deepEqual(
    plan.entries.map((task) => task.poolId),
    ["etherfi"]
  );
  assert.deepEqual(
    plan.rebalances.map((task) => task.poolId),
    ["morpho"]
  );
});

test("scenario: first keeper rebalance treats every selected target as an entry", () => {
  const firstSnapshot = snapshot("2026-04-01T00:00:00.000Z", [
    vault("ethena", 3334, 1),
    vault("morpho", 3333, 2),
    vault("renzo", 3333, 3),
  ]);

  const diff = diffSnapshots(null, firstSnapshot);
  const plan = buildKeeperRebalancePlan(diff);

  assert.equal(plan.exits.length, 0);
  assert.equal(plan.rebalances.length, 0);
  assert.deepEqual(
    plan.entries.map((task) => task.poolId),
    ["ethena", "morpho", "renzo"]
  );
});

test("scenario: unchanged weekly top 3 creates no keeper tasks", () => {
  const previous = snapshot("2026-04-01T00:00:00.000Z", [
    vault("ethena", 3334, 1),
    vault("morpho", 3333, 2),
    vault("renzo", 3333, 3),
  ]);
  const next = snapshot("2026-04-08T00:00:00.000Z", [
    vault("ethena", 3334, 1),
    vault("morpho", 3333, 2),
    vault("renzo", 3333, 3),
  ]);

  const diff = diffSnapshots(previous, next);
  const plan = buildKeeperRebalancePlan(diff);

  assert.equal(plan.tasks.length, 0);
});

test("scenario: keeper allocation plan quotes every selected target and preserves per-target amounts", async () => {
  const next = snapshot("2026-04-08T00:00:00.000Z", [
    vault("morpho", 3334, 1),
    vault("renzo", 3333, 2),
    vault("etherfi", 3333, 3),
  ]);
  const quoteCalls: Array<{ toToken: string; fromAmount: string }> = [];
  const quoteFetcher: QuoteFetcher = async (req) => {
    quoteCalls.push({ toToken: req.toToken, fromAmount: req.fromAmount });
    return {
      tool: "lifi-demo",
      fromAmount: req.fromAmount,
      toAmount: req.fromAmount,
      toAmountMin: req.fromAmount,
      executionDuration: 30,
    };
  };

  const plan = await buildAllocationPlan(
    {
      etfId: "liyield-core",
      treasuryChain: 8453,
      treasuryToken: "0x0000000000000000000000000000000000000001",
      investableAmount: "1000",
      treasuryAddress: "0x0000000000000000000000000000000000000002",
      mode: "strategy",
    },
    {
      snapshotBuilder: async () => next,
      quoteFetcher,
    }
  );

  assert.deepEqual(
    plan.allocations.map((item) => `${item.targetId}:${item.allocatedAmount}`),
    ["morpho:333", "renzo:333", "etherfi:334"]
  );
  assert.deepEqual(
    quoteCalls.map((call) => call.fromAmount),
    ["333", "333", "334"]
  );
  assert.equal(plan.allocations.every((item) => item.quote?.tool === "lifi-demo"), true);
});

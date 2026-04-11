import assert from "node:assert/strict";
import test from "node:test";

import type { IndexSnapshot, WeightedVault } from "../types.js";
import { buildAllocationPlan, splitWeightedAmounts, type QuoteFetcher } from "./allocationPlan.js";

function vault(id: string, weightBps: number, chainId: number): WeightedVault {
  return {
    targetId: id,
    poolId: id,
    chain: `Chain ${chainId}`,
    chainId,
    project: "Demo",
    market: id,
    symbol: id.toUpperCase(),
    toToken: `0x${String(chainId).padStart(40, "0")}`,
    category: "vault",
    tvlUsd: 0,
    apy: 5,
    recentApy7d: 6,
    weightBps,
    rank7d: chainId,
    selectedByStrategy: true,
    priceUsd: 1,
    composerReady: true,
    thesis: "test",
  };
}

function snapshot(vaults: WeightedVault[]): IndexSnapshot {
  return {
    computedAt: "2026-04-01T00:00:00.000Z",
    mode: "strategy",
    etf: {
      id: "demo",
      symbol: "DEMO",
      name: "Demo ETF",
      description: "test",
    },
    strategy: {
      id: "weekly",
      name: "Weekly",
      description: "test",
      rebalanceCadence: "weekly",
      lookbackDays: 7,
      selectionMetric: "apy_7d",
      selectionTopN: 3,
      weighting: "equal",
      candidateCount: vaults.length,
      selectedCount: vaults.length,
      nextRebalanceAt: "2026-04-08T00:00:00.000Z",
    },
    totalTvlUsd: 100,
    totalShares: 100,
    priceUsd: 1,
    vaults,
  };
}

test("splitWeightedAmounts allocates rounding remainder to the last target", () => {
  const amounts = splitWeightedAmounts(100n, [vault("a", 3334, 1), vault("b", 3333, 2), vault("c", 3333, 3)]);
  assert.deepEqual(amounts, [33n, 33n, 34n]);
});

test("buildAllocationPlan splits treasury amount and calls quote fetcher per target", async () => {
  const calls: unknown[] = [];
  const quoteFetcher: QuoteFetcher = async (req) => {
    calls.push(req);
    return {
      tool: "demo",
      fromAmount: req.fromAmount,
      toAmount: `${req.fromAmount}0`,
      toAmountMin: req.fromAmount,
      executionDuration: 12,
    };
  };

  const plan = await buildAllocationPlan(
    {
      etfId: "demo",
      treasuryChain: 8453,
      treasuryToken: "0x0000000000000000000000000000000000000001",
      investableAmount: "100",
      treasuryAddress: "0x0000000000000000000000000000000000000002",
      recipientAddress: "0x0000000000000000000000000000000000000003",
      mode: "strategy",
      slippage: 0.01,
    },
    {
      quoteFetcher,
      snapshotBuilder: async () => snapshot([vault("a", 5000, 1), vault("b", 5000, 2)]),
    }
  );

  assert.equal(calls.length, 2);
  assert.deepEqual(
    plan.allocations.map((item) => item.allocatedAmount),
    ["50", "50"]
  );
  assert.equal(plan.allocations[0].quote?.toAmount, "500");
  assert.equal(plan.treasury.recipientAddress, "0x0000000000000000000000000000000000000003");
});

test("buildAllocationPlan keeps failed LI.FI quote as item-level error", async () => {
  const plan = await buildAllocationPlan(
    {
      treasuryChain: 8453,
      treasuryToken: "0x0000000000000000000000000000000000000001",
      investableAmount: "100",
      treasuryAddress: "0x0000000000000000000000000000000000000002",
    },
    {
      quoteFetcher: async (req) => {
        if (req.toChain === 2) throw new Error("quote unavailable");
        return { fromAmount: req.fromAmount, toAmount: req.fromAmount };
      },
      snapshotBuilder: async () => snapshot([vault("a", 5000, 1), vault("b", 5000, 2)]),
    }
  );

  assert.equal(plan.allocations[0].error, undefined);
  assert.equal(plan.allocations[1].quote, null);
  assert.match(plan.allocations[1].error ?? "", /quote unavailable/);
});

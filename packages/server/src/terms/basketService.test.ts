import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { EarnDataSnapshot, IndexSnapshot, WeightedVault } from "../types.js";
import { writeSnapshot } from "../services/snapshotFile.js";
import { appendEarnDataSnapshot } from "../services/earnSnapshotStore.js";
import { captureManagedTermBasket, ensureManagedTermBasket } from "./basketService.js";

function tempStore() {
  const dir = mkdtempSync(join(tmpdir(), "liyield-term-basket-"));
  return { dbPath: join(dir, "test.sqlite") };
}

function vault(input: Partial<WeightedVault> & Pick<WeightedVault, "targetId" | "weightBps" | "recentApy7d">): WeightedVault {
  return {
    targetId: input.targetId,
    poolId: input.poolId ?? input.targetId,
    chain: input.chain ?? "Ethereum",
    chainId: input.chainId ?? 1,
    project: input.project ?? "Test",
    market: input.market ?? input.targetId,
    symbol: input.symbol ?? input.targetId,
    toToken: input.toToken ?? `0x${input.targetId.padEnd(40, "0").slice(0, 40)}`,
    category: input.category ?? "vault",
    tvlUsd: input.tvlUsd ?? 1_000,
    apy: input.apy ?? input.recentApy7d,
    recentApy7d: input.recentApy7d,
    weightBps: input.weightBps,
    rank7d: input.rank7d ?? 1,
    selectedByStrategy: input.selectedByStrategy ?? input.weightBps > 0,
    priceUsd: input.priceUsd ?? 1,
    composerReady: input.composerReady ?? true,
    earnDataUpdatedAt: input.earnDataUpdatedAt,
    earnDataSource: input.earnDataSource ?? "lifi-earn",
    thesis: input.thesis ?? "test",
  };
}

function snapshot(vaults: WeightedVault[]): IndexSnapshot {
  return {
    computedAt: "2026-04-12T14:30:00.000Z",
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "test",
    },
    strategy: {
      id: "weekly-top3-apy7d",
      name: "Weekly Top 3 APY",
      description: "test",
      rebalanceCadence: "weekly",
      lookbackDays: 7,
      selectionMetric: "apy_7d",
      selectionTopN: 3,
      weighting: "equal",
      candidateCount: vaults.length,
      selectedCount: vaults.filter((item) => item.selectedByStrategy).length,
      nextRebalanceAt: "2026-04-19T14:30:00.000Z",
    },
    totalTvlUsd: 50_000,
    totalShares: 50_000,
    priceUsd: 1,
    vaults,
  };
}

function earnSnapshot(vaults: WeightedVault[]): EarnDataSnapshot {
  return {
    snapshotId: "earn:liyield-core:2026-04-12T14:30:00.000Z",
    computedAt: "2026-04-12T14:30:00.000Z",
    etfId: "liyield-core",
    mode: "strategy",
    strategyId: "weekly-top3-apy7d",
    selectedTargetIds: vaults.filter((item) => item.selectedByStrategy).map((item) => item.targetId),
    vaults,
  };
}

test("captureManagedTermBasket freezes selected vaults from the persisted snapshot", async () => {
  const store = tempStore();
  const selectedA = vault({ targetId: "a", weightBps: 5000, recentApy7d: 7, rank7d: 2 });
  const selectedB = vault({ targetId: "b", weightBps: 5000, recentApy7d: 5, rank7d: 3 });
  const candidateC = vault({ targetId: "c", weightBps: 0, recentApy7d: 9, rank7d: 1, selectedByStrategy: false });

  await writeSnapshot(snapshot([selectedA, selectedB]), store);
  await appendEarnDataSnapshot(earnSnapshot([candidateC, selectedA, selectedB]), store);

  const basket = await captureManagedTermBasket("TERM-7D-001", "liyield-core", {
    snapshotStore: store,
    earnSnapshotStore: store,
    basketStore: store,
  });

  assert.deepEqual(
    basket.selectedVaults.map((item) => item.targetId),
    ["a", "b"]
  );
  assert.deepEqual(
    basket.candidateVaults.map((item) => [item.targetId, item.selectedByStrategy, item.weightBps]),
    [
      ["c", false, 0],
      ["a", true, 5000],
      ["b", true, 5000],
    ]
  );
});

test("ensureManagedTermBasket reuses the stored basket instead of recapturing", async () => {
  const store = tempStore();
  await writeSnapshot(snapshot([vault({ targetId: "x", weightBps: 10000, recentApy7d: 4 })]), store);

  const first = await ensureManagedTermBasket("TERM-7D-009", "liyield-core", {
    snapshotStore: store,
    basketStore: store,
  });

  await writeSnapshot(snapshot([vault({ targetId: "y", weightBps: 10000, recentApy7d: 20 })]), store);

  const second = await ensureManagedTermBasket("TERM-7D-009", "liyield-core", {
    snapshotStore: store,
    basketStore: store,
  });

  assert.equal(first.snapshotComputedAt, second.snapshotComputedAt);
  assert.deepEqual(second.selectedVaults.map((item) => item.targetId), ["x"]);
});

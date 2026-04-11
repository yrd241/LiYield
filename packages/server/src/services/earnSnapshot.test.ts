import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import type { IndexSnapshot, WeightedVault } from "../types.js";
import { buildEarnDataSnapshot, recordEarnDataSnapshot } from "./earnSnapshot.js";
import { readEarnDataSnapshots } from "./earnSnapshotStore.js";

function vault(targetId: string, selectedByStrategy: boolean, weightBps: number): WeightedVault {
  return {
    targetId,
    poolId: targetId,
    chain: "Base",
    chainId: 8453,
    project: "Morpho",
    market: "USDC",
    symbol: "mUSDC",
    toToken: "0xVault",
    category: "vault",
    tvlUsd: 1000,
    apy: 8,
    recentApy7d: 9,
    weightBps,
    rank7d: selectedByStrategy ? 1 : 2,
    selectedByStrategy,
    priceUsd: 1,
    composerReady: true,
    earnDataUpdatedAt: "2026-04-08T00:00:00.000Z",
    earnDataSource: "lifi-earn",
    thesis: "test",
  };
}

function indexSnapshot(): IndexSnapshot {
  return {
    computedAt: "2026-04-08T00:00:00.000Z",
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "test",
    },
    strategy: {
      id: "weekly-top3-apy7d",
      name: "Weekly",
      description: "test",
      rebalanceCadence: "weekly",
      lookbackDays: 7,
      selectionMetric: "apy_7d",
      selectionTopN: 1,
      weighting: "equal",
      candidateCount: 2,
      selectedCount: 1,
      nextRebalanceAt: "2026-04-15T00:00:00.000Z",
    },
    totalTvlUsd: 100,
    totalShares: 100,
    priceUsd: 1,
    vaults: [vault("morpho", true, 10_000)],
  };
}

async function storeOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-earn-snapshot-test-"));
  return { filePath: join(dir, "earn-snapshots.sqlite") };
}

test("buildEarnDataSnapshot records selected targets and all candidate Earn vault rows", async () => {
  const snapshot = await buildEarnDataSnapshot("liyield-core", "strategy", {
    indexSnapshotBuilder: async () => indexSnapshot(),
    targetCatalogBuilder: async () => [vault("morpho", true, 10_000), vault("renzo", false, 0)],
  });

  assert.equal(snapshot.snapshotId, "earn:liyield-core:2026-04-08T00:00:00.000Z");
  assert.deepEqual(snapshot.selectedTargetIds, ["morpho"]);
  assert.deepEqual(
    snapshot.vaults.map((item) => item.targetId),
    ["morpho", "renzo"]
  );
  assert.equal(snapshot.vaults[0].earnDataSource, "lifi-earn");
});

test("recordEarnDataSnapshot persists the collected Earn snapshot", async () => {
  const store = await storeOptions();
  await recordEarnDataSnapshot("liyield-core", "strategy", {
    store,
    indexSnapshotBuilder: async () => indexSnapshot(),
    targetCatalogBuilder: async () => [vault("morpho", true, 10_000)],
  });

  const snapshots = await readEarnDataSnapshots({ etfId: "liyield-core" }, store);

  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].selectedTargetIds[0], "morpho");
  assert.equal(snapshots[0].vaults[0].recentApy7d, 9);
});

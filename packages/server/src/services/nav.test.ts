import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { appendValuationReport } from "../oracle/reportStore.js";
import { buildValuationReport } from "../oracle/reporter.js";
import type { IndexSnapshot, WeightedVault } from "../types.js";
import { hydrateSnapshotWithLiveNav, resolveLiveNavState } from "./nav.js";

async function reportStoreOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-nav-test-"));
  return { filePath: join(dir, "oracle-reports.sqlite") };
}

function vault(targetId: string, tvlUsd = 0): WeightedVault {
  return {
    targetId,
    poolId: targetId,
    chain: "Base",
    chainId: 8453,
    project: "Demo",
    market: targetId,
    symbol: targetId.toUpperCase(),
    toToken: "0x0000000000000000000000000000000000000004",
    category: "vault",
    tvlUsd,
    apy: 5,
    recentApy7d: 6,
    weightBps: 10_000,
    rank7d: 1,
    selectedByStrategy: true,
    priceUsd: 1,
    composerReady: true,
    thesis: "test",
  };
}

function snapshot(vaults: WeightedVault[]): IndexSnapshot {
  return {
    computedAt: "2026-04-12T00:00:00.000Z",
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
      selectionTopN: 1,
      weighting: "equal",
      candidateCount: vaults.length,
      selectedCount: vaults.length,
      nextRebalanceAt: "2026-04-19T00:00:00.000Z",
    },
    totalTvlUsd: 0.01,
    totalShares: 0.01,
    priceUsd: 1,
    vaults,
  };
}

test("resolveLiveNavState combines latest oracle valuation with vault idle assets and total shares", async () => {
  const reportStore = await reportStoreOptions();
  await appendValuationReport(
    buildValuationReport(
      [
        { positionId: "1", targetId: "morpho", value: "2500000000000000000" },
        { positionId: "2", targetId: "renzo", value: "500000000000000000" },
      ],
      new Date("2026-04-12T00:00:00.000Z")
    ),
    [],
    reportStore
  );

  const live = await resolveLiveNavState(
    { navUsd: 0.01, totalShares: 0.01 },
    {
      reportStore,
      readInvestableAssets: async () => 1000000000000000000n,
      readAssetDecimals: async () => 18,
      readTotalShares: async () => 2000000000000000000n,
      readShareDecimals: async () => 18,
    }
  );

  assert.equal(live.investedNavUsd, 3);
  assert.equal(live.idleAssetsUsd, 1);
  assert.equal(live.navUsd, 4);
  assert.equal(live.totalShares, 2);
  assert.equal(live.priceUsd, 2);
  assert.equal(live.targetValuesUsd.get("morpho"), 2.5);
  assert.equal(live.targetValuesUsd.get("renzo"), 0.5);
  assert.equal(live.source, "oracle+vault");
});

test("hydrateSnapshotWithLiveNav updates ETF NAV, price, and per-target TVL from live state", async () => {
  const reportStore = await reportStoreOptions();
  await appendValuationReport(
    buildValuationReport(
      [{ positionId: "1", targetId: "morpho", value: "3000000000000000000" }],
      new Date("2026-04-12T00:00:00.000Z")
    ),
    [],
    reportStore
  );

  const hydrated = await hydrateSnapshotWithLiveNav(snapshot([vault("morpho"), vault("renzo", 0.2)]), {
    reportStore,
    readInvestableAssets: async () => 500000000000000000n,
    readAssetDecimals: async () => 18,
    readTotalShares: async () => 1000000000000000000n,
    readShareDecimals: async () => 18,
  });

  assert.equal(hydrated.totalTvlUsd, 3.5);
  assert.equal(hydrated.totalShares, 1);
  assert.equal(hydrated.priceUsd, 3.5);
  assert.equal(hydrated.vaults[0].tvlUsd, 3);
  assert.equal(hydrated.vaults[1].tvlUsd, 0.2);
});

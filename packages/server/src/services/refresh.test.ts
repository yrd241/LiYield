import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { appendValuationReport } from "../oracle/reportStore.js";
import { buildValuationReport } from "../oracle/reporter.js";
import type { IndexSnapshot, WeightedVault } from "../types.js";
import { appendPriceHistory, readLastSnapshot, readPriceHistory, writeSnapshot } from "./snapshotFile.js";
import { projectSyntheticNavSnapshot, refreshEtfSnapshot } from "./refresh.js";

async function sqliteStoreOptions(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  return { filePath: join(dir, "store.sqlite") };
}

function vault(targetId: string, input: Partial<WeightedVault> = {}): WeightedVault {
  return {
    targetId,
    poolId: targetId,
    chain: "Ethereum",
    chainId: 1,
    project: "Demo",
    market: targetId,
    symbol: targetId.toUpperCase(),
    toToken: "0x0000000000000000000000000000000000000001",
    category: "vault",
    tvlUsd: 100,
    apy: 10,
    recentApy7d: 10,
    weightBps: 10_000,
    rank7d: 1,
    selectedByStrategy: true,
    priceUsd: 1,
    composerReady: true,
    thesis: "test",
    ...input,
  };
}

function snapshot(input: {
  computedAt: string;
  totalTvlUsd: number;
  totalShares: number;
  priceUsd: number;
  vaults: WeightedVault[];
}): IndexSnapshot {
  return {
    computedAt: input.computedAt,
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
      candidateCount: input.vaults.length,
      selectedCount: input.vaults.filter((item) => item.selectedByStrategy).length,
      nextRebalanceAt: "2026-04-19T00:00:00.000Z",
    },
    totalTvlUsd: input.totalTvlUsd,
    totalShares: input.totalShares,
    priceUsd: input.priceUsd,
    vaults: input.vaults,
  };
}

test("projectSyntheticNavSnapshot advances ETF NAV continuously from previous price history", () => {
  const previous = snapshot({
    computedAt: "2026-04-10T00:00:00.000Z",
    totalTvlUsd: 100,
    totalShares: 100,
    priceUsd: 1,
    vaults: [vault("morpho", { apy: 36.5, priceUsd: 1 })],
  });
  const current = snapshot({
    computedAt: "2026-04-11T00:00:00.000Z",
    totalTvlUsd: 100,
    totalShares: 100,
    priceUsd: 1,
    vaults: [vault("morpho", { apy: 36.5, priceUsd: 1.02 })],
  });

  const projected = projectSyntheticNavSnapshot(
    current,
    previous,
    {
      etfId: "liyield-core",
      timestamp: "2026-04-10T00:00:00.000Z",
      priceUsd: 1,
      navUsd: 100,
      totalShares: 100,
    },
    new Date("2026-04-11T00:00:00.000Z")
  );

  assert.equal(projected.computedAt, "2026-04-11T00:00:00.000Z");
  assert.equal(projected.totalShares, 100);
  assert.ok(projected.priceUsd > 1.02);
  assert.ok(projected.priceUsd < 1.021);
  assert.ok(projected.totalTvlUsd > 102);
  assert.ok(projected.totalTvlUsd < 102.1);
});

test("refreshEtfSnapshot uses synthetic NAV when latest valuation report is empty", async () => {
  const snapshotStore = await sqliteStoreOptions("liyield-refresh-snapshot-");
  const reportStore = await sqliteStoreOptions("liyield-refresh-report-");

  await writeSnapshot(
    snapshot({
      computedAt: "2026-04-10T00:00:00.000Z",
      totalTvlUsd: 100,
      totalShares: 100,
      priceUsd: 1,
      vaults: [vault("morpho", { apy: 36.5, priceUsd: 1 })],
    }),
    snapshotStore
  );
  await appendPriceHistory(
    {
      etfId: "liyield-core",
      timestamp: "2026-04-10T00:00:00.000Z",
      priceUsd: 1,
      navUsd: 100,
      totalShares: 100,
    },
    snapshotStore
  );

  const refreshed = await refreshEtfSnapshot("liyield-core", "strategy", snapshotStore, {
    now: () => new Date("2026-04-11T00:00:00.000Z"),
    reportStore,
    snapshotBuilder: async (_ttl, _mode, _etfId) =>
      snapshot({
        computedAt: "2026-04-11T00:00:00.000Z",
        totalTvlUsd: 100,
        totalShares: 100,
        priceUsd: 1,
        vaults: [vault("morpho", { apy: 36.5, priceUsd: 1.02 })],
      }),
  });

  assert.ok(refreshed);
  assert.ok(refreshed.priceUsd > 1.02);
  const stored = await readLastSnapshot("liyield-core", snapshotStore);
  assert.ok(stored);
  assert.equal(stored?.computedAt, "2026-04-11T00:00:00.000Z");
  const history = await readPriceHistory("liyield-core", snapshotStore);
  assert.equal(history.length, 2);
  assert.equal(history[1]?.timestamp, "2026-04-11T00:00:00.000Z");
  assert.ok((history[1]?.priceUsd ?? 0) > 1.02);
});

test("refreshEtfSnapshot keeps builder NAV when a live valuation report exists", async () => {
  const snapshotStore = await sqliteStoreOptions("liyield-refresh-live-snapshot-");
  const reportStore = await sqliteStoreOptions("liyield-refresh-live-report-");

  await appendValuationReport(
    buildValuationReport(
      [{ positionId: "1", targetId: "morpho", value: "1000000000000000000" }],
      new Date("2026-04-11T00:00:00.000Z")
    ),
    [],
    reportStore
  );

  const refreshed = await refreshEtfSnapshot("liyield-core", "strategy", snapshotStore, {
    now: () => new Date("2026-04-11T00:00:00.000Z"),
    reportStore,
    snapshotBuilder: async (_ttl, _mode, _etfId) =>
      snapshot({
        computedAt: "2026-04-11T00:00:00.000Z",
        totalTvlUsd: 150,
        totalShares: 100,
        priceUsd: 1.5,
        vaults: [vault("morpho", { apy: 12, priceUsd: 1.05 })],
      }),
    liveNavHydrator: async (snap) => snap,
  });

  assert.ok(refreshed);
  assert.equal(refreshed.priceUsd, 1.5);
  assert.equal(refreshed.totalTvlUsd, 150);
});

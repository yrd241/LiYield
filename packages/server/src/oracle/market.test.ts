import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { replaceManagedTerms } from "../terms/store.js";
import type { IndexSnapshot, WeightedVault } from "../types.js";
import { buildMarketOracleUpdate, runMarketOracleCycle } from "./market.js";

function weightedVault(id: string, weightBps: number, recentApy7d: number): WeightedVault {
  return {
    targetId: id,
    poolId: id,
    chain: "Base",
    chainId: 8453,
    project: "Demo",
    market: id,
    symbol: id.toUpperCase(),
    toToken: "0x0000000000000000000000000000000000000004",
    category: "vault",
    tvlUsd: 0,
    apy: recentApy7d,
    recentApy7d,
    weightBps,
    rank7d: 1,
    selectedByStrategy: weightBps > 0,
    priceUsd: 1,
    composerReady: true,
    thesis: "test",
  };
}

function snapshot(vaults: WeightedVault[], priceUsd = 1.25): IndexSnapshot {
  return {
    computedAt: "2026-04-11T00:00:00.000Z",
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "test",
    },
    strategy: {
      id: "weekly",
      name: "Weekly",
      description: "test",
      rebalanceCadence: "weekly",
      lookbackDays: 7,
      selectionMetric: "apy_7d",
      selectionTopN: 2,
      weighting: "equal",
      candidateCount: vaults.length,
      selectedCount: vaults.filter((vault) => vault.selectedByStrategy).length,
      nextRebalanceAt: "2026-04-18T00:00:00.000Z",
    },
    totalTvlUsd: 100,
    totalShares: 80,
    priceUsd,
    vaults,
  };
}

async function termStoreOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-market-oracle-term-test-"));
  return { filePath: join(dir, "terms.sqlite") };
}

test("buildMarketOracleUpdate computes weighted mark rate from selected vault APY and ETF USD price", async () => {
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-002",
        sequence: 2,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-10T00:00:00.000Z",
        maturityAt: "2026-04-17T00:00:00.000Z",
        createdAt: "2026-04-10T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );

  const update = await buildMarketOracleUpdate(
    "liyield-core",
    {},
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      termStore,
      snapshotBuilder: async () =>
        snapshot([weightedVault("morpho", 6000, 8.0), weightedVault("renzo", 4000, 5.0)], 1.25),
    }
  );

  assert.equal(update.termId, "TERM-7D-002");
  assert.equal(update.markRateBps, 680);
  assert.equal(update.markRateSource, "weighted-selected-apy7d");
  assert.equal(update.collateralPriceUsd, 1.25);
  assert.equal(update.collateralPriceUsdAtomic, "1250000000000000000");
});

test("buildMarketOracleUpdate falls back to active term base rate when no selected vaults exist", async () => {
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-003",
        sequence: 3,
        durationDays: 7,
        baseRateBps: 575,
        rateScalarBps: 1000,
        startsAt: "2026-04-10T00:00:00.000Z",
        maturityAt: "2026-04-17T00:00:00.000Z",
        createdAt: "2026-04-10T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );

  const update = await buildMarketOracleUpdate(
    "liyield-core",
    {},
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      termStore,
      snapshotBuilder: async () => snapshot([weightedVault("cash", 0, 4.5)], 0.98),
    }
  );

  assert.equal(update.termId, "TERM-7D-003");
  assert.equal(update.markRateBps, 575);
  assert.equal(update.markRateSource, "active-term-base-rate");
  assert.equal(update.collateralPriceUsdAtomic, "980000000000000000");
});

test("runMarketOracleCycle publishes mark rate and collateral USD price", async () => {
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-004",
        sequence: 4,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-10T00:00:00.000Z",
        maturityAt: "2026-04-17T00:00:00.000Z",
        createdAt: "2026-04-10T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );

  const published: string[] = [];
  const result = await runMarketOracleCycle(
    "liyield-core",
    { publish: true },
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      termStore,
      snapshotBuilder: async () => snapshot([weightedVault("morpho", 10_000, 7.2)], 1.1),
      publisher: {
        updateMarkRate: async ({ termId, markRateBps }) => {
          published.push(`mark:${termId}:${markRateBps}`);
          return { txHash: "0xmark" };
        },
        updateCollateralPriceUsd: async ({ collateralPriceUsdAtomic }) => {
          published.push(`price:${collateralPriceUsdAtomic.toString()}`);
          return { txHash: "0xprice" };
        },
      },
    }
  );

  assert.equal(result.update.termId, "TERM-7D-004");
  assert.equal(result.update.markRateBps, 720);
  assert.deepEqual(published, ["mark:TERM-7D-004:720", "price:1100000000000000000"]);
  assert.deepEqual(result.published, [
    { kind: "markRate", status: "published", txHash: "0xmark" },
    { kind: "collateralPrice", status: "published", txHash: "0xprice" },
  ]);
});

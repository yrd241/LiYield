import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { readManagedTerms, replaceManagedTerms } from "../terms/store.js";
import { appendPriceHistory, writeSnapshot } from "../services/snapshotFile.js";
import type { IndexSnapshot, WeightedVault } from "../types.js";
import { buildMarketOracleUpdate, buildMarketOracleUpdates, runMarketOracleCycle } from "./market.js";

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

async function snapshotStoreOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-market-oracle-snapshot-test-"));
  return { filePath: join(dir, "snapshots.sqlite") };
}

test("buildMarketOracleUpdate computes a lookback annualized mark rate from NAV history", async () => {
  const termStore = await termStoreOptions();
  const snapshotStore = await snapshotStoreOptions();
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
  await writeSnapshot(snapshot([weightedVault("morpho", 6000, 8.0), weightedVault("renzo", 4000, 5.0)], 1.0008), snapshotStore);
  await appendPriceHistory(
    {
      etfId: "liyield-core",
      timestamp: "2026-04-04T00:00:00.000Z",
      priceUsd: 1,
      navUsd: 80,
      totalShares: 80,
    },
    snapshotStore
  );

  const update = await buildMarketOracleUpdate(
    "liyield-core",
    {},
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      termStore,
      snapshotStore,
    }
  );

  assert.equal(update.termId, "TERM-7D-002");
  assert.equal(update.baseRateBps, 417);
  assert.equal(update.baseRateSource, "nav-lookback-return");
  assert.equal(update.markRateBps, 417);
  assert.equal(update.markRateSource, "nav-lookback-return");
  assert.equal(update.collateralPriceUsd, 1.0008);
  assert.equal(update.collateralPriceUsdAtomic, "1000800000000000000");
});

test("buildMarketOracleUpdate falls back to active term base rate when NAV history is unavailable", async () => {
  const termStore = await termStoreOptions();
  const snapshotStore = await snapshotStoreOptions();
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
  await writeSnapshot(snapshot([weightedVault("cash", 0, 4.5)], 0.98), snapshotStore);

  const update = await buildMarketOracleUpdate(
    "liyield-core",
    {},
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      termStore,
      snapshotStore,
    }
  );

  assert.equal(update.termId, "TERM-7D-003");
  assert.equal(update.baseRateBps, 575);
  assert.equal(update.baseRateSource, "active-term-base-rate");
  assert.equal(update.markRateBps, 575);
  assert.equal(update.markRateSource, "active-term-base-rate");
  assert.equal(update.collateralPriceUsdAtomic, "980000000000000000");
});

test("buildMarketOracleUpdate keeps base rate positive but allows a negative mark rate from NAV lookback", async () => {
  const termStore = await termStoreOptions();
  const snapshotStore = await snapshotStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-NEG",
        sequence: 6,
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
  await writeSnapshot(snapshot([weightedVault("cash", 10_000, 4.5)], 0.999), snapshotStore);
  await appendPriceHistory(
    {
      etfId: "liyield-core",
      timestamp: "2026-04-04T00:00:00.000Z",
      priceUsd: 1,
      navUsd: 80,
      totalShares: 80,
    },
    snapshotStore
  );

  const update = await buildMarketOracleUpdate(
    "liyield-core",
    {},
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      termStore,
      snapshotStore,
    }
  );

  assert.equal(update.termId, "TERM-7D-NEG");
  assert.equal(update.baseRateBps, 575);
  assert.equal(update.baseRateSource, "active-term-base-rate");
  assert.equal(update.markRateBps, -522);
  assert.equal(update.markRateSource, "nav-lookback-return");
});

test("buildMarketOracleUpdates returns both active and upcoming managed terms when termId is omitted", async () => {
  const termStore = await termStoreOptions();
  const snapshotStore = await snapshotStoreOptions();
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
      {
        termId: "TERM-7D-005",
        sequence: 5,
        durationDays: 7,
        baseRateBps: 525,
        rateScalarBps: 1000,
        startsAt: "2026-04-17T00:00:00.000Z",
        maturityAt: "2026-04-24T00:00:00.000Z",
        createdAt: "2026-04-11T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );
  await writeSnapshot(snapshot([weightedVault("morpho", 10_000, 7.2)], 1.0004), snapshotStore);
  await appendPriceHistory(
    {
      etfId: "liyield-core",
      timestamp: "2026-04-04T00:00:00.000Z",
      priceUsd: 1,
      navUsd: 80,
      totalShares: 80,
    },
    snapshotStore
  );

  const updates = await buildMarketOracleUpdates(
    "liyield-core",
    {},
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      termStore,
      snapshotStore,
    }
  );

  assert.deepEqual(
    updates.map((update) => [update.termId, update.baseRateBps, update.markRateBps]),
    [
      ["TERM-7D-004", 208, 208],
      ["TERM-7D-005", 208, 208],
    ]
  );
});

test("runMarketOracleCycle publishes mark rate and collateral USD price", async () => {
  const termStore = await termStoreOptions();
  const snapshotStore = await snapshotStoreOptions();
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
      {
        termId: "TERM-7D-005",
        sequence: 5,
        durationDays: 7,
        baseRateBps: 525,
        rateScalarBps: 1000,
        startsAt: "2026-04-17T00:00:00.000Z",
        maturityAt: "2026-04-24T00:00:00.000Z",
        createdAt: "2026-04-11T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );
  await writeSnapshot(snapshot([weightedVault("morpho", 10_000, 7.2)], 1.0004), snapshotStore);
  await appendPriceHistory(
    {
      etfId: "liyield-core",
      timestamp: "2026-04-04T00:00:00.000Z",
      priceUsd: 1,
      navUsd: 80,
      totalShares: 80,
    },
    snapshotStore
  );

  const published: string[] = [];
  const result = await runMarketOracleCycle(
    "liyield-core",
    { publish: true },
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      termStore,
      snapshotStore,
      publisher: {
        configureTerm: async (term) => {
          published.push(`base:${term.termId}:${term.baseRateBps}`);
          return { txHash: "0xbase" };
        },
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
  assert.equal(result.update.baseRateBps, 208);
  assert.equal(result.update.markRateBps, 208);
  assert.equal(result.stored.update.termId, "TERM-7D-004");
  assert.deepEqual(
    result.updates?.map((update) => update.termId),
    ["TERM-7D-004", "TERM-7D-005"]
  );
  assert.deepEqual(published, [
    "base:TERM-7D-004:208",
    "base:TERM-7D-005:208",
    "mark:TERM-7D-004:208",
    "mark:TERM-7D-005:208",
    "price:1000400000000000000",
  ]);
  assert.deepEqual(result.published, [
    { kind: "baseRate", termId: "TERM-7D-004", status: "published", txHash: "0xbase" },
    { kind: "baseRate", termId: "TERM-7D-005", status: "published", txHash: "0xbase" },
    { kind: "markRate", termId: "TERM-7D-004", status: "published", txHash: "0xmark" },
    { kind: "markRate", termId: "TERM-7D-005", status: "published", txHash: "0xmark" },
    { kind: "collateralPrice", status: "published", txHash: "0xprice" },
  ]);
  assert.equal(result.storedStates?.length, 2);

  const terms = await readManagedTerms(termStore);
  assert.deepEqual(
    terms.map((term) => [term.termId, term.baseRateBps]),
    [
      ["TERM-7D-004", 208],
      ["TERM-7D-005", 208],
    ]
  );
});

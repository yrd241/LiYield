import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { serverConfig } from "../config.js";
import { getTargetById } from "../services/etfRegistry.js";
import {
  appendMarketOracleState,
  appendTermValuationSnapshot,
  appendValuationReport,
  readTermSettlementBasis,
} from "./reportStore.js";
import { buildValuationReport } from "./reporter.js";
import {
  buildLifiPortfolioValuationReport,
  buildTermApyCurve,
  buildTermStatus,
  runAutoPositionSettlementForSettledTerms,
  runAutoSettlementForMaturedTerms,
  settleTermPositions,
  runOracleSettlementCycle,
} from "./service.js";
import { replaceManagedTerms } from "../terms/store.js";

async function reportStoreOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-oracle-service-test-"));
  return { filePath: join(dir, "oracle-reports.sqlite") };
}

async function termStoreOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-oracle-term-test-"));
  return { filePath: join(dir, "terms.sqlite") };
}

test("buildLifiPortfolioValuationReport values onchain token balances with live prices", async () => {
  const previous = serverConfig.dynamicUniverseEnabled;
  serverConfig.dynamicUniverseEnabled = false;
  try {
    const morpho = getTargetById("morpho-steakhouse-usdc-base");
    const { owner, report } = await buildLifiPortfolioValuationReport("liyield-core", {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      portfolioOwner: () => "0xoracle",
      assetDecimalsReader: async () => 6,
      tokenDecimalsReader: async () => 18,
      tokenBalanceReader: async () => 100000000000000000000n,
      tokenFetcher: async () => ({
        address: morpho.toToken,
        chainId: morpho.chainId,
        symbol: "mUSDC",
        decimals: 18,
        priceUSD: "1.2",
      }),
      earnVaultFetcher: async () => null,
      managedPositionsReader: async (targetId) => {
        if (targetId !== morpho.id) return [];
        return [
          {
            positionId: 1n,
            targetId: "0x01",
            destinationChainId: BigInt(morpho.chainId),
            executor: "0x0000000000000000000000000000000000000001",
            externalPositionId: "0x01",
            principalAssets: 60n,
            reportedValue: 60n,
            openedAt: 0n,
            lastUpdated: 0n,
            status: 1,
          },
          {
            positionId: 2n,
            targetId: "0x01",
            destinationChainId: BigInt(morpho.chainId),
            executor: "0x0000000000000000000000000000000000000001",
            externalPositionId: "0x02",
            principalAssets: 40n,
            reportedValue: 40n,
            openedAt: 0n,
            lastUpdated: 0n,
            status: 1,
          },
        ];
      },
    });

    assert.equal(owner, "0xoracle");
    assert.equal(report.computedAt, "2026-04-11T00:00:00.000Z");
    assert.deepEqual(report.positions, [
      { positionId: "1", targetId: morpho.id, value: "72000000" },
      { positionId: "2", targetId: morpho.id, value: "48000000" },
    ]);
    assert.deepEqual(report.targets, [
      { targetId: morpho.id, value: "120000000" },
    ]);
  } finally {
    serverConfig.dynamicUniverseEnabled = previous;
  }
});

test("buildLifiPortfolioValuationReport deduplicates balanceOf reads for shared executors", async () => {
  const previous = serverConfig.dynamicUniverseEnabled;
  serverConfig.dynamicUniverseEnabled = false;
  try {
    const morpho = getTargetById("morpho-steakhouse-usdc-base");
    const balanceCalls: string[] = [];
    const { report } = await buildLifiPortfolioValuationReport("liyield-core", {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      portfolioOwner: () => "0xoracle",
      assetDecimalsReader: async () => 6,
      tokenDecimalsReader: async () => 18,
      tokenBalanceReader: async (_chainId, _token, holder) => {
        balanceCalls.push(holder);
        return 50000000000000000000n;
      },
      tokenFetcher: async () => ({
        address: morpho.toToken,
        chainId: morpho.chainId,
        symbol: "mUSDC",
        decimals: 18,
        priceUSD: "2",
      }),
      earnVaultFetcher: async () => null,
      managedPositionsReader: async (targetId) => {
        if (targetId !== morpho.id) return [];
        return [
          {
            positionId: 1n,
            targetId: "0x01",
            destinationChainId: BigInt(morpho.chainId),
            executor: "0x0000000000000000000000000000000000000001",
            externalPositionId: "0x01",
            principalAssets: 60n,
            reportedValue: 60n,
            openedAt: 0n,
            lastUpdated: 0n,
            status: 1,
          },
          {
            positionId: 2n,
            targetId: "0x01",
            destinationChainId: BigInt(morpho.chainId),
            executor: "0x0000000000000000000000000000000000000001",
            externalPositionId: "0x02",
            principalAssets: 40n,
            reportedValue: 40n,
            openedAt: 0n,
            lastUpdated: 0n,
            status: 1,
          },
        ];
      },
    });

    assert.deepEqual(balanceCalls, ["0x0000000000000000000000000000000000000001"]);
    assert.deepEqual(report.positions, [
      { positionId: "1", targetId: morpho.id, value: "60000000" },
      { positionId: "2", targetId: morpho.id, value: "40000000" },
    ]);
    assert.deepEqual(report.targets, [{ targetId: morpho.id, value: "100000000" }]);
  } finally {
    serverConfig.dynamicUniverseEnabled = previous;
  }
});

test("buildLifiPortfolioValuationReport falls back to onchain reported values when balanceOf pricing is unavailable", async () => {
  const previous = serverConfig.dynamicUniverseEnabled;
  serverConfig.dynamicUniverseEnabled = false;
  try {
    const morpho = getTargetById("morpho-steakhouse-usdc-base");
    const { report } = await buildLifiPortfolioValuationReport("liyield-core", {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      portfolioOwner: () => "0xoracle",
      tokenDecimalsReader: async () => null,
      tokenBalanceReader: async () => null,
      tokenFetcher: async () => null,
      earnVaultFetcher: async () => null,
      assetDecimalsReader: async () => 6,
      managedPositionsReader: async (targetId) => {
        if (targetId !== morpho.id) return [];
        return [
          {
            positionId: 1n,
            targetId: "0x01",
            destinationChainId: BigInt(morpho.chainId),
            executor: "0x0000000000000000000000000000000000000001",
            externalPositionId: "0x01",
            principalAssets: 60n,
            reportedValue: 90n,
            openedAt: 0n,
            lastUpdated: 0n,
            status: 1,
          },
          {
            positionId: 2n,
            targetId: "0x01",
            destinationChainId: BigInt(morpho.chainId),
            executor: "0x0000000000000000000000000000000000000001",
            externalPositionId: "0x02",
            principalAssets: 40n,
            reportedValue: 60n,
            openedAt: 0n,
            lastUpdated: 0n,
            status: 1,
          },
        ];
      },
    });

    assert.deepEqual(report.positions, [
      { positionId: "1", targetId: morpho.id, value: "90" },
      { positionId: "2", targetId: morpho.id, value: "60" },
    ]);
    assert.deepEqual(report.targets, [
      { targetId: morpho.id, value: "150" },
    ]);
  } finally {
    serverConfig.dynamicUniverseEnabled = previous;
  }
});

test("runOracleSettlementCycle derives settlement from stored valuation reports", async () => {
  const reportStore = await reportStoreOptions();
  const start = await appendValuationReport(
    buildValuationReport(
      [
        { positionId: "1", targetId: "morpho", value: "1000" },
        { positionId: "2", targetId: "renzo", value: "500" },
      ],
      new Date("2026-04-01T00:00:00.000Z")
    ),
    [],
    reportStore
  );
  const end = await appendValuationReport(
    buildValuationReport(
      [
        { positionId: "1", targetId: "morpho", value: "1100" },
        { positionId: "2", targetId: "renzo", value: "550" },
      ],
      new Date("2026-04-08T00:00:00.000Z")
    ),
    [],
    reportStore
  );

  const result = await runOracleSettlementCycle(
    {
      termId: "TERM-7D-001",
      startReportId: start.reportId,
      endReportId: end.reportId,
      netFlows: "50",
      publish: true,
    },
    {
      reportStore,
      publisher: async (report) => {
        assert.equal(report.termRateBps, 666);
        assert.equal(report.realizedRateBps, 34727);
        return { txHash: "0xsettled" };
      },
    }
  );

  assert.equal(result.report.termId, "TERM-7D-001");
  assert.equal(result.report.termRateBps, 666);
  assert.equal(result.report.realizedRateBps, 34727);
  assert.equal(result.published?.status, "published");
  assert.equal(result.published?.txHash, "0xsettled");
  assert.equal(result.stored.report.termId, "TERM-7D-001");
});

test("runOracleSettlementCycle resolves the default settlement term from term registry when omitted", async () => {
  const reportStore = await reportStoreOptions();
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-01T00:00:00.000Z",
        maturityAt: "2026-04-08T00:00:00.000Z",
        createdAt: "2026-04-01T00:00:00.000Z",
        source: "scheduler",
      },
      {
        termId: "TERM-7D-002",
        sequence: 2,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-08T00:00:00.000Z",
        maturityAt: "2026-04-15T00:00:00.000Z",
        createdAt: "2026-04-08T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );

  const start = await appendValuationReport(
    buildValuationReport([{ positionId: "1", targetId: "morpho", value: "1000" }], new Date("2026-04-01T00:00:00.000Z")),
    [],
    reportStore
  );
  const end = await appendValuationReport(
    buildValuationReport([{ positionId: "1", targetId: "morpho", value: "1050" }], new Date("2026-04-08T00:00:00.000Z")),
    [],
    reportStore
  );

  const result = await runOracleSettlementCycle(
    {
      startReportId: start.reportId,
      endReportId: end.reportId,
    },
    {
      now: () => new Date("2026-04-11T00:00:00.000Z"),
      reportStore,
      termStore,
    }
  );

  assert.equal(result.report.termId, "TERM-7D-001");
  assert.equal(result.report.termRateBps, 500);
  assert.equal(result.report.realizedRateBps, 26071);
  assert.equal(result.stored.report.termId, "TERM-7D-001");
});

test("runOracleSettlementCycle resolves start/end anchors from tracked term valuation history", async () => {
  const reportStore = await reportStoreOptions();
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-01T00:00:00.000Z",
        maturityAt: "2026-04-08T00:00:00.000Z",
        createdAt: "2026-04-01T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );

  const start = await appendValuationReport(
    buildValuationReport([{ positionId: "1", targetId: "morpho", value: "1000" }], new Date("2026-04-01T00:00:00.000Z")),
    [],
    reportStore
  );
  const end = await appendValuationReport(
    buildValuationReport([{ positionId: "1", targetId: "morpho", value: "1100" }], new Date("2026-04-08T00:00:00.000Z")),
    [],
    reportStore
  );
  await appendTermValuationSnapshot(
    {
      termId: "TERM-7D-001",
      startsAt: "2026-04-01T00:00:00.000Z",
      maturityAt: "2026-04-08T00:00:00.000Z",
    },
    start,
    reportStore
  );
  await appendTermValuationSnapshot(
    {
      termId: "TERM-7D-001",
      startsAt: "2026-04-01T00:00:00.000Z",
      maturityAt: "2026-04-08T00:00:00.000Z",
    },
    end,
    reportStore
  );

  const result = await runOracleSettlementCycle(
    {
      termId: "TERM-7D-001",
    },
    {
      reportStore,
      termStore,
    }
  );
  const basis = await readTermSettlementBasis("TERM-7D-001", reportStore);

  assert.equal(result.report.termRateBps, 1000);
  assert.equal(result.report.realizedRateBps, 52142);
  assert.equal(result.report.startValue, "1000");
  assert.equal(result.report.endValue, "1100");
  assert.equal(basis?.startReportId, start.reportId);
  assert.equal(basis?.endReportId, end.reportId);
  assert.equal(basis?.settlementReportId, result.stored.reportId);
});

test("buildTermApyCurve returns indicative APY points plus final realized settlement when available", async () => {
  const reportStore = await reportStoreOptions();
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-01T00:00:00.000Z",
        maturityAt: "2026-04-08T00:00:00.000Z",
        createdAt: "2026-04-01T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );
  await appendMarketOracleState(
    {
      computedAt: "2026-04-01T00:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-7D-001",
      baseRateBps: 700,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1,
      collateralPriceUsdAtomic: "1000000000000000000",
      markRateBps: 700,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    reportStore
  );
  await appendMarketOracleState(
    {
      computedAt: "2026-04-02T00:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-7D-001",
      baseRateBps: 720,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1.01,
      collateralPriceUsdAtomic: "1010000000000000000",
      markRateBps: 720,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    reportStore
  );
  const start = await appendValuationReport(
    buildValuationReport([{ positionId: "1", targetId: "morpho", value: "1000" }], new Date("2026-04-01T00:00:00.000Z")),
    [],
    reportStore
  );
  const end = await appendValuationReport(
    buildValuationReport([{ positionId: "1", targetId: "morpho", value: "1050" }], new Date("2026-04-08T00:00:00.000Z")),
    [],
    reportStore
  );
  await appendTermValuationSnapshot(
    {
      termId: "TERM-7D-001",
      startsAt: "2026-04-01T00:00:00.000Z",
      maturityAt: "2026-04-08T00:00:00.000Z",
    },
    start,
    reportStore
  );
  await appendTermValuationSnapshot(
    {
      termId: "TERM-7D-001",
      startsAt: "2026-04-01T00:00:00.000Z",
      maturityAt: "2026-04-08T00:00:00.000Z",
    },
    end,
    reportStore
  );
  await runOracleSettlementCycle(
    { termId: "TERM-7D-001" },
    { reportStore, termStore }
  );
  const curve = await buildTermApyCurve("TERM-7D-001", { reportStore });

  assert.equal(curve.points.length, 2);
  assert.equal(curve.points[0]?.indicativeApy, 7);
  assert.equal(curve.points[0]?.annualizedRate, 7);
  assert.equal(curve.points[1]?.indicativeApy, 7.2);
  assert.equal(curve.points[1]?.annualizedRate, 7.2);
  assert.equal(curve.latestPoint?.markRateBps, 720);
  assert.equal(curve.summary.pointCount, 2);
  assert.equal(curve.summary.latestAnnualizedRate, 7.2);
  assert.equal(curve.summary.settlementStatus, "settled");
  assert.equal(curve.summary.realizedRateBps, 26071);
  assert.equal(curve.summary.realizedApy, 260.71);
  assert.equal(curve.summary.realizedAnnualizedRate, 260.71);
  assert.equal(curve.settlement?.realizedRateBps, 26071);
  assert.equal(curve.settlement?.realizedApy, 260.71);
  assert.equal(curve.settlement?.annualizedRate, 260.71);
});

test("buildTermStatus returns managed term status with latest APY point", async () => {
  const reportStore = await reportStoreOptions();
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-08T00:00:00.000Z",
        maturityAt: "2026-04-15T00:00:00.000Z",
        createdAt: "2026-04-08T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );
  await appendMarketOracleState(
    {
      computedAt: "2026-04-08T12:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-7D-001",
      baseRateBps: 735,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1.03,
      collateralPriceUsdAtomic: "1030000000000000000",
      markRateBps: 735,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    reportStore
  );

  const status = await buildTermStatus("TERM-7D-001", {
    reportStore,
    termStore,
    now: () => new Date("2026-04-10T00:00:00.000Z"),
  });

  assert.equal(status.termId, "TERM-7D-001");
  assert.equal(status.term?.termId, "TERM-7D-001");
  assert.equal(status.term?.status, "active");
  assert.equal(status.latestPoint?.indicativeApy, 7.35);
  assert.equal(status.latestPoint?.annualizedRate, 7.35);
  assert.equal(status.summary.pointCount, 1);
  assert.equal(status.summary.latestCollateralPriceUsd, 1.03);
  assert.equal(status.summary.latestAnnualizedRate, 7.35);
  assert.equal(status.summary.settlementStatus, "untracked");
  assert.equal(status.settlement, null);
});

test("buildTermApyCurve appends a live point newer than stored history", async () => {
  const reportStore = await reportStoreOptions();
  await appendMarketOracleState(
    {
      computedAt: "2026-04-08T12:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-7D-001",
      baseRateBps: 735,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1.03,
      collateralPriceUsdAtomic: "1030000000000000000",
      markRateBps: 735,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    reportStore
  );

  const curve = await buildTermApyCurve("TERM-7D-001", {
    reportStore,
    latestPoint: {
      computedAt: "2026-04-08T12:05:00.000Z",
      markRateBps: 742,
      indicativeApy: 7.42,
      annualizedRate: 7.42,
      collateralPriceUsd: 1.031,
    },
  });

  assert.equal(curve.points.length, 2);
  assert.equal(curve.points[1]?.markRateBps, 742);
  assert.equal(curve.latestPoint?.markRateBps, 742);
  assert.equal(curve.summary.latestCollateralPriceUsd, 1.031);
});

test("buildTermApyCurve filters stored points by computedAfter window", async () => {
  const reportStore = await reportStoreOptions();
  await appendMarketOracleState(
    {
      computedAt: "2026-04-08T10:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-7D-001",
      baseRateBps: 700,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1,
      collateralPriceUsdAtomic: "1000000000000000000",
      markRateBps: 700,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    reportStore
  );
  await appendMarketOracleState(
    {
      computedAt: "2026-04-08T12:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-7D-001",
      baseRateBps: 735,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1.03,
      collateralPriceUsdAtomic: "1030000000000000000",
      markRateBps: 735,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    reportStore
  );

  const curve = await buildTermApyCurve("TERM-7D-001", {
    reportStore,
    computedAfter: "2026-04-08T11:00:00.000Z",
  });

  assert.equal(curve.points.length, 1);
  assert.equal(curve.points[0]?.markRateBps, 735);
  assert.equal(curve.latestPoint?.markRateBps, 735);
});

test("runAutoSettlementForMaturedTerms freezes end anchor and settles matured terms once", async () => {
  const reportStore = await reportStoreOptions();
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-01T00:00:00.000Z",
        maturityAt: "2026-04-08T00:00:00.000Z",
        createdAt: "2026-04-01T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );
  const start = await appendValuationReport(
    buildValuationReport([{ positionId: "1", targetId: "morpho", value: "1000" }], new Date("2026-04-01T00:00:00.000Z")),
    [],
    reportStore
  );
  const end = await appendValuationReport(
    buildValuationReport([{ positionId: "1", targetId: "morpho", value: "1100" }], new Date("2026-04-07T00:00:00.000Z")),
    [],
    reportStore
  );
  await appendTermValuationSnapshot(
    {
      termId: "TERM-7D-001",
      startsAt: "2026-04-01T00:00:00.000Z",
      maturityAt: "2026-04-08T00:00:00.000Z",
    },
    start,
    reportStore
  );
  await appendTermValuationSnapshot(
    {
      termId: "TERM-7D-001",
      startsAt: "2026-04-01T00:00:00.000Z",
      maturityAt: "2026-04-08T00:00:00.000Z",
    },
    end,
    reportStore
  );

  const first = await runAutoSettlementForMaturedTerms(
    { publish: false },
    {
      now: () => new Date("2026-04-10T00:00:00.000Z"),
      reportStore,
      termStore,
    }
  );
  const second = await runAutoSettlementForMaturedTerms(
    { publish: false },
    {
      now: () => new Date("2026-04-10T00:00:00.000Z"),
      reportStore,
      termStore,
    }
  );
  const basis = await readTermSettlementBasis("TERM-7D-001", reportStore);

  assert.equal(first.results[0]?.action, "settled");
  assert.equal(first.results[0]?.realizedRateBps, 52142);
  assert.equal(second.results[0]?.action, "skipped");
  assert.equal(second.results[0]?.reason, "already settled");
  assert.equal(basis?.endReportId, end.reportId);
});

test("settleTermPositions settles every remaining open position for a term", async () => {
  const settled: bigint[] = [];
  const result = await settleTermPositions("TERM-7D-001", {
    listPositionsForTerm: async () => [
      {
        positionId: 0n,
        owner: "0x0000000000000000000000000000000000000001",
        termId: "0x01",
        side: 0,
        collateralAmount: 1n,
        notional: 10n,
        fixedRateBps: 500n,
        settled: false,
      },
      {
        positionId: 1n,
        owner: "0x0000000000000000000000000000000000000002",
        termId: "0x01",
        side: 1,
        collateralAmount: 2n,
        notional: 20n,
        fixedRateBps: 600n,
        settled: false,
      },
    ],
    settlePosition: async (positionId) => {
      settled.push(positionId);
      return { txHash: `0x${positionId.toString(16)}` };
    },
  });

  assert.deepEqual(settled, [0n, 1n]);
  assert.equal(result.length, 2);
  assert.equal(result[0]?.action, "settled");
  assert.equal(result[0]?.positionId, "0");
  assert.equal(result[1]?.positionId, "1");
});

test("runAutoPositionSettlementForSettledTerms skips matured terms without published settlement", async () => {
  const reportStore = await reportStoreOptions();
  const termStore = await termStoreOptions();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-01T00:00:00.000Z",
        maturityAt: "2026-04-08T00:00:00.000Z",
        createdAt: "2026-04-01T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    termStore
  );

  const result = await runAutoPositionSettlementForSettledTerms(
    {},
    {
      now: () => new Date("2026-04-10T00:00:00.000Z"),
      reportStore,
      termStore,
      listPositionsForTerm: async () => {
        throw new Error("should not read positions when settlement is missing");
      },
      settlePosition: async () => {
        throw new Error("should not settle when settlement is missing");
      },
    }
  );

  assert.equal(result.results.length, 1);
  assert.equal(result.results[0]?.action, "skipped");
  assert.equal(result.results[0]?.reason, "settlement not published");
});

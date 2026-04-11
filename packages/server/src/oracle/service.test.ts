import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { serverConfig } from "../config.js";
import { getTargetById } from "../services/etfRegistry.js";
import { appendValuationReport } from "./reportStore.js";
import { buildValuationReport } from "./reporter.js";
import { buildLifiPortfolioValuationReport, runOracleSettlementCycle } from "./service.js";
import { replaceManagedTerms } from "../terms/store.js";

async function reportStoreOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-oracle-service-test-"));
  return { filePath: join(dir, "oracle-reports.sqlite") };
}

async function termStoreOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-oracle-term-test-"));
  return { filePath: join(dir, "terms.sqlite") };
}

test("buildLifiPortfolioValuationReport maps LI.FI portfolio values onto managed positions", async () => {
  const previous = serverConfig.dynamicUniverseEnabled;
  serverConfig.dynamicUniverseEnabled = false;
  try {
  const morpho = getTargetById("morpho-steakhouse-usdc-base");
  const renzo = getTargetById("renzo-ezeth-ethereum");
  const { owner, report } = await buildLifiPortfolioValuationReport("liyield-core", {
    now: () => new Date("2026-04-11T00:00:00.000Z"),
    portfolioOwner: () => "0xportfolio",
    portfolioFetcher: async () => [
      {
        chainId: morpho.chainId,
        protocolName: morpho.protocol,
        assetAddress: morpho.toToken,
        assetSymbol: "USDC",
        balanceUsd: "150",
        balanceNative: "150",
      },
      {
        chainId: renzo.chainId,
        protocolName: renzo.protocol,
        assetAddress: renzo.toToken,
        assetSymbol: "ezETH",
        balanceUsd: "90",
        balanceNative: "90",
      },
      {
        chainId: 1,
        protocolName: morpho.protocol,
        assetAddress: morpho.toToken,
        assetSymbol: "USDC",
        balanceUsd: "999",
        balanceNative: "999",
      },
    ],
    managedPositionsReader: async (targetId) => {
      if (targetId === morpho.id) {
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
      }
      if (targetId === renzo.id) {
        return [
          {
            positionId: 3n,
            targetId: "0x02",
            destinationChainId: BigInt(renzo.chainId),
            executor: "0x0000000000000000000000000000000000000002",
            externalPositionId: "0x03",
            principalAssets: 25n,
            reportedValue: 0n,
            openedAt: 0n,
            lastUpdated: 0n,
            status: 1,
          },
        ];
      }
      return [];
    },
  });

  assert.equal(owner, "0xportfolio");
  assert.equal(report.computedAt, "2026-04-11T00:00:00.000Z");
  assert.deepEqual(report.positions, [
    { positionId: "1", targetId: morpho.id, value: "90000000000000000000" },
    { positionId: "2", targetId: morpho.id, value: "60000000000000000000" },
    { positionId: "3", targetId: renzo.id, value: "90000000000000000000" },
  ]);
  assert.deepEqual(report.targets, [
    { targetId: morpho.id, value: "150000000000000000000" },
    { targetId: renzo.id, value: "90000000000000000000" },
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
        assert.equal(report.realizedRateBps, 666);
        return { txHash: "0xsettled" };
      },
    }
  );

  assert.equal(result.report.termId, "TERM-7D-001");
  assert.equal(result.report.realizedRateBps, 666);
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
  assert.equal(result.report.realizedRateBps, 500);
  assert.equal(result.stored.report.termId, "TERM-7D-001");
});

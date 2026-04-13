import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { buildSettlementReport, buildValuationReport } from "./reporter.js";
import {
  appendMarketOracleState,
  appendSettlementReport,
  appendTermValuationSnapshot,
  appendValuationReport,
  readMarketOracleStates,
  readTermSettlementBasis,
  readSettlementReports,
  readTermValuationSnapshots,
  readValuationReports,
} from "./reportStore.js";

async function storeOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-oracle-store-test-"));
  return { filePath: join(dir, "oracle-reports.sqlite") };
}

test("oracle report store persists valuation reports with hashes", async () => {
  const options = await storeOptions();
  const report = buildValuationReport(
    [{ positionId: "1", targetId: "morpho", value: "100" }],
    new Date("2026-04-08T00:00:00.000Z")
  );

  const stored = await appendValuationReport(report, [], options);
  const reports = await readValuationReports({}, options);

  assert.match(stored.reportHash, /^0x[0-9a-f]{64}$/);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].reportId, stored.reportId);
});

test("oracle report store filters settlement reports by term", async () => {
  const options = await storeOptions();
  await appendSettlementReport(buildSettlementReport("TERM-A", { startValue: "100", endValue: "110" }), null, options);
  await appendSettlementReport(buildSettlementReport("TERM-B", { startValue: "100", endValue: "120" }), null, options);

  const reports = await readSettlementReports({ termId: "TERM-A" }, options);

  assert.equal(reports.length, 1);
  assert.equal(reports[0].report.termId, "TERM-A");
  assert.equal(reports[0].report.realizedRateBps, 1000);
});

test("oracle report store persists term valuation snapshots and tracks settlement basis", async () => {
  const options = await storeOptions();
  const stored = await appendValuationReport(
    buildValuationReport(
      [
        { positionId: "1", targetId: "morpho", value: "1000" },
        { positionId: "2", targetId: "renzo", value: "500" },
      ],
      new Date("2026-04-08T00:00:00.000Z")
    ),
    [],
    options
  );

  const tracked = await appendTermValuationSnapshot(
    {
      termId: "TERM-7D-001",
      startsAt: "2026-04-08T00:00:00.000Z",
      maturityAt: "2026-04-15T00:00:00.000Z",
    },
    stored,
    options
  );
  const snapshots = await readTermValuationSnapshots({ termId: "TERM-7D-001" }, options);
  const basis = await readTermSettlementBasis("TERM-7D-001", options);

  assert.equal(tracked.snapshot.totalValue, "1500");
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].reportId, stored.reportId);
  assert.equal(basis?.startReportId, stored.reportId);
  assert.equal(basis?.latestReportId, stored.reportId);
  assert.equal(basis?.startValue, "1500");
  assert.equal(basis?.endReportId, null);
});

test("oracle report store persists market oracle states and filters by term", async () => {
  const options = await storeOptions();
  await appendMarketOracleState(
    {
      computedAt: "2026-04-08T00:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-A",
      baseRateBps: 700,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1.02,
      collateralPriceUsdAtomic: "1020000000000000000",
      markRateBps: 720,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    options
  );
  await appendMarketOracleState(
    {
      computedAt: "2026-04-08T01:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-B",
      baseRateBps: 660,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1.03,
      collateralPriceUsdAtomic: "1030000000000000000",
      markRateBps: 680,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    options
  );

  const states = await readMarketOracleStates({ termId: "TERM-A" }, options);
  assert.equal(states.length, 1);
  assert.equal(states[0].update.baseRateBps, 700);
  assert.equal(states[0].update.markRateBps, 720);
  assert.equal(states[0].termId, "TERM-A");
});

test("oracle report store filters market oracle states by computed_at window", async () => {
  const options = await storeOptions();
  await appendMarketOracleState(
    {
      computedAt: "2026-04-08T00:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-A",
      baseRateBps: 700,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1.02,
      collateralPriceUsdAtomic: "1020000000000000000",
      markRateBps: 720,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    options
  );
  await appendMarketOracleState(
    {
      computedAt: "2026-04-08T02:00:00.000Z",
      etfId: "liyield-core",
      termId: "TERM-A",
      baseRateBps: 710,
      baseRateSource: "weighted-selected-apy7d",
      collateralPriceUsd: 1.03,
      collateralPriceUsdAtomic: "1030000000000000000",
      markRateBps: 730,
      markRateSource: "weighted-selected-apy7d",
      collateralPriceSource: "index-price",
    },
    [],
    options
  );

  const states = await readMarketOracleStates(
    {
      termId: "TERM-A",
      computedAfter: "2026-04-08T01:00:00.000Z",
      computedBefore: "2026-04-08T03:00:00.000Z",
    },
    options
  );

  assert.equal(states.length, 1);
  assert.equal(states[0].update.markRateBps, 730);
  assert.equal(states[0].update.computedAt, "2026-04-08T02:00:00.000Z");
});

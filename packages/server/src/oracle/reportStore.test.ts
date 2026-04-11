import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { buildSettlementReport, buildValuationReport } from "./reporter.js";
import {
  appendSettlementReport,
  appendValuationReport,
  readSettlementReports,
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

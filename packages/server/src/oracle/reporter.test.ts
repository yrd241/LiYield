import assert from "node:assert/strict";
import test from "node:test";

import {
  annualizeRateBps,
  annualizedRateBpsFromApyPercent,
  buildSettlementReport,
  buildValuationReport,
  collectValuationReport,
  computeRealizedRateBps,
  publishPositionValuations,
  publishSettlementReport,
  publishTargetValuations,
} from "./reporter.js";

test("buildValuationReport aggregates position values by target", () => {
  const report = buildValuationReport(
    [
      { positionId: "1", targetId: "morpho", value: "100" },
      { positionId: "2", targetId: "morpho", value: "50" },
      { positionId: "3", targetId: "ethena", value: "200" },
    ],
    new Date("2026-04-08T00:00:00.000Z")
  );

  assert.equal(report.computedAt, "2026-04-08T00:00:00.000Z");
  assert.deepEqual(report.targets, [
    { targetId: "morpho", value: "150" },
    { targetId: "ethena", value: "200" },
  ]);
});

test("collectValuationReport fetches only active positions from a value source", async () => {
  const report = await collectValuationReport(
    [
      { positionId: "1", targetId: "morpho", status: "active" },
      { positionId: "2", targetId: "morpho", status: "closed" },
    ],
    async (position) => BigInt(position.positionId) * 100n,
    new Date("2026-04-08T00:00:00.000Z")
  );

  assert.deepEqual(report.positions, [{ positionId: "1", targetId: "morpho", value: "100" }]);
  assert.deepEqual(report.targets, [{ targetId: "morpho", value: "100" }]);
});

test("publishPositionValuations and publishTargetValuations call the configured publisher", async () => {
  const report = buildValuationReport([
    { positionId: "1", targetId: "morpho", value: "100" },
    { positionId: "2", targetId: "morpho", value: "50" },
  ]);
  const calls: string[] = [];

  const positionResults = await publishPositionValuations(report, {
    reportPositionValue: async (position) => {
      calls.push(`position:${position.positionId}:${position.value}`);
      return { txHash: `0xpos${position.positionId}` };
    },
  });
  const targetResults = await publishTargetValuations(report, {
    reportTargetValue: async (target) => {
      calls.push(`target:${target.targetId}:${target.value}`);
      return { txHash: "0xtarget" };
    },
  });

  assert.deepEqual(calls, ["position:1:100", "position:2:50", "target:morpho:150"]);
  assert.equal(positionResults.every((result) => result.status === "published"), true);
  assert.equal(targetResults[0].txHash, "0xtarget");
});

test("computeRealizedRateBps subtracts net flows and clamps losses by default", () => {
  assert.equal(computeRealizedRateBps({ startValue: "1000", endValue: "1120", netFlows: "20" }), 1000);
  assert.equal(computeRealizedRateBps({ startValue: "1000", endValue: "900" }), 0);
  assert.equal(computeRealizedRateBps({ startValue: "1000", endValue: "900", clampNegativeToZero: false }), -1000);
});

test("annualizeRateBps converts a term return into a term-consistent annualized APR", () => {
  assert.equal(annualizeRateBps(500, 7 * 24 * 60 * 60 * 1000), 26071);
  assert.equal(annualizeRateBps(-250, 7 * 24 * 60 * 60 * 1000), -13035);
});

test("annualizedRateBpsFromApyPercent converts trailing annualized APY into a term-consistent APR", () => {
  assert.equal(annualizedRateBpsFromApyPercent(6.8, 7 * 24 * 60 * 60 * 1000), 658);
  assert.equal(annualizedRateBpsFromApyPercent(7.2, 7 * 24 * 60 * 60 * 1000), 696);
});

test("publishSettlementReport publishes realized rate through configured publisher", async () => {
  const report = buildSettlementReport("TERM-7D-001", {
    startValue: "1000",
    endValue: "1080",
    netFlows: "0",
    termStartsAt: "2026-04-01T00:00:00.000Z",
    termMaturityAt: "2026-04-08T00:00:00.000Z",
  });
  const result = await publishSettlementReport(report, async (input) => {
    assert.equal(input.realizedRateBps, 41714);
    return { txHash: "0xsettlement" };
  });

  assert.equal(report.termRateBps, 800);
  assert.equal(report.realizedRateBps, 41714);
  assert.equal(report.annualizationDurationDays, 7);
  assert.equal(result.kind, "settlement");
  assert.equal(result.status, "published");
  assert.equal(result.txHash, "0xsettlement");
});

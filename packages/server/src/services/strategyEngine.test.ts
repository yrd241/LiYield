import assert from "node:assert/strict";
import test from "node:test";

import type { EarnTargetConfig, EtfConfig, EtfStrategyConfig } from "../types.js";
import { buildStrategySummary, computeEqualWeights, rankTargetsByApy7d, selectTargets } from "./strategyEngine.js";

function target(id: string, recentApy7d: number): EarnTargetConfig {
  return {
    id,
    chain: "Ethereum",
    chainId: 1,
    protocol: "Demo",
    market: id,
    category: "vault",
    toToken: `0x${id.padEnd(40, "0").slice(0, 40)}`,
    expectedApy: recentApy7d,
    recentApy7d,
    thesis: "test",
  };
}

test("rankTargetsByApy7d sorts targets by trailing 7d yield descending", () => {
  const ranked = rankTargetsByApy7d([target("a", 3), target("b", 9), target("c", 5)]);
  assert.deepEqual(
    ranked.map((item) => item.id),
    ["b", "c", "a"]
  );
});

test("selectTargets selects top N for strategy mode and all ranked targets for equal mode", () => {
  const targets = [target("a", 3), target("b", 9), target("c", 5), target("d", 7)];

  assert.deepEqual(
    selectTargets(targets, "strategy", 3).map((item) => item.id),
    ["b", "d", "c"]
  );
  assert.deepEqual(
    selectTargets(targets, "equal", 3).map((item) => item.id),
    ["b", "d", "c", "a"]
  );
});

test("computeEqualWeights always sums to 10000 bps", () => {
  assert.deepEqual(computeEqualWeights(0), []);
  assert.deepEqual(computeEqualWeights(1), [10_000]);
  assert.deepEqual(computeEqualWeights(3), [3334, 3333, 3333]);
  assert.equal(
    computeEqualWeights(6).reduce((sum, item) => sum + item, 0),
    10_000
  );
});

test("buildStrategySummary includes cadence, selection metadata, and next rebalance", () => {
  const etf: EtfConfig = {
    id: "demo",
    symbol: "DEMO",
    name: "Demo ETF",
    description: "test",
    strategyId: "weekly",
    totalShares: 1_000,
    navUsd: 1_000,
  };
  const strategy: EtfStrategyConfig = {
    id: "weekly",
    name: "Weekly",
    description: "test",
    rebalanceCadence: "weekly",
    lookbackDays: 7,
    selectionMetric: "apy_7d",
    selectionTopN: 3,
    weighting: "equal",
    candidateTargetIds: ["a", "b", "c"],
  };
  const summary = buildStrategySummary(
    etf,
    strategy,
    [target("a", 1), target("b", 2), target("c", 3)],
    [target("c", 3), target("b", 2)],
    new Date("2026-04-01T00:00:00.000Z")
  );

  assert.equal(summary.id, "weekly");
  assert.equal(summary.candidateCount, 3);
  assert.equal(summary.selectedCount, 2);
  assert.equal(summary.nextRebalanceAt, "2026-04-08T00:00:00.000Z");
});

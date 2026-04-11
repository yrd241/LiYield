import assert from "node:assert/strict";
import test from "node:test";

import { buildKeeperRebalancePlan, classifyRebalanceDiff } from "./rebalancePlanner.js";

test("classifyRebalanceDiff maps diff rows to keeper task kinds", () => {
  assert.equal(
    classifyRebalanceDiff({
      poolId: "a",
      chain: "Ethereum",
      symbol: "A",
      previousWeightBps: 3000,
      nextWeightBps: 0,
      deltaWeightBps: -3000,
    }),
    "exit"
  );
  assert.equal(
    classifyRebalanceDiff({
      poolId: "b",
      chain: "Base",
      symbol: "B",
      previousWeightBps: 0,
      nextWeightBps: 3333,
      deltaWeightBps: 3333,
    }),
    "enter"
  );
  assert.equal(
    classifyRebalanceDiff({
      poolId: "c",
      chain: "Ethereum",
      symbol: "C",
      previousWeightBps: 2000,
      nextWeightBps: 3333,
      deltaWeightBps: 1333,
    }),
    "rebalance"
  );
  assert.equal(
    classifyRebalanceDiff({
      poolId: "d",
      chain: "Ethereum",
      symbol: "D",
      previousWeightBps: 3333,
      nextWeightBps: 3333,
      deltaWeightBps: 0,
    }),
    null
  );
});

test("buildKeeperRebalancePlan groups exits, entries, and weight changes", () => {
  const plan = buildKeeperRebalancePlan([
    {
      poolId: "exit",
      chain: "Ethereum",
      symbol: "EXIT",
      previousWeightBps: 3333,
      nextWeightBps: 0,
      deltaWeightBps: -3333,
    },
    {
      poolId: "enter",
      chain: "Base",
      symbol: "ENTER",
      previousWeightBps: 0,
      nextWeightBps: 3333,
      deltaWeightBps: 3333,
    },
    {
      poolId: "same",
      chain: "Ethereum",
      symbol: "SAME",
      previousWeightBps: 3334,
      nextWeightBps: 3334,
      deltaWeightBps: 0,
    },
  ]);

  assert.equal(plan.tasks.length, 2);
  assert.equal(plan.exits[0].poolId, "exit");
  assert.equal(plan.entries[0].poolId, "enter");
  assert.equal(plan.rebalances.length, 0);
});

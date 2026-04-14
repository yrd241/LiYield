import assert from "node:assert/strict";
import test from "node:test";

import type { AllocationPlan } from "../types.js";
import { buildKeeperExecutionTasks, executeKeeperAllocationPlan, retryFailedKeeperExecutionRun } from "./execution.js";

function allocationPlan(): AllocationPlan {
  return {
    computedAt: "2026-04-08T00:00:00.000Z",
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "test",
    },
    treasury: {
      chainId: 8453,
      token: "0x0000000000000000000000000000000000000001",
      investableAmount: "1000",
      treasuryAddress: "0x0000000000000000000000000000000000000002",
      recipientAddress: "0x0000000000000000000000000000000000000003",
      slippage: 0.01,
    },
    allocations: [
      {
        targetId: "morpho",
        chain: "Base",
        chainId: 8453,
        project: "Morpho",
        market: "USDC",
        symbol: "USDC",
        weightBps: 5000,
        allocatedAmount: "600",
        toToken: "0x0000000000000000000000000000000000000004",
        expectedApy: 7,
        recentApy7d: 8,
        rank7d: 1,
        thesis: "test",
        quote: { tool: "lifi", fromAmount: "600", toAmount: "599", toAmountMin: "590" },
      },
      {
        targetId: "renzo",
        chain: "Ethereum",
        chainId: 1,
        project: "Renzo",
        market: "ezETH",
        symbol: "ezETH",
        weightBps: 5000,
        allocatedAmount: "400",
        toToken: "0x0000000000000000000000000000000000000005",
        expectedApy: 5,
        recentApy7d: 6,
        rank7d: 2,
        thesis: "test",
        quote: null,
        error: "quote unavailable",
      },
    ],
  };
}

test("buildKeeperExecutionTasks creates executable tasks and skips failed quotes", () => {
  const tasks = buildKeeperExecutionTasks(allocationPlan(), {
    idGenerator: ({ item }) => `position:${item.targetId}`,
  });

  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].status, "pending");
  assert.equal(tasks[0].externalPositionId, "position:morpho");
  assert.equal(tasks[1].status, "skipped");
  assert.equal(tasks[1].error, "quote unavailable");
});

test("executeKeeperAllocationPlan dry-run does not call execution adapters", async () => {
  const run = await executeKeeperAllocationPlan(
    allocationPlan(),
    {
      idGenerator: ({ item }) => `position:${item.targetId}`,
      registerVaultPosition: async () => {
        throw new Error("should not be called");
      },
      executeRoute: async () => {
        throw new Error("should not be called");
      },
    },
    { dryRun: true }
  );

  assert.equal(run.summary.dryRun, 1);
  assert.equal(run.summary.skipped, 1);
  assert.equal(run.summary.failed, 0);
});

test("executeKeeperAllocationPlan registers vault position and executes route", async () => {
  const calls: string[] = [];
  const run = await executeKeeperAllocationPlan(
    allocationPlan(),
    {
      now: () => new Date("2026-04-08T00:00:00.000Z"),
      idGenerator: ({ item }) => `position:${item.targetId}`,
      registerVaultPosition: async (input) => {
        calls.push(`vault:${input.targetId}:${input.externalPositionId}`);
        return { positionId: "1", txHash: "0xvault" };
      },
      executeRoute: async (input) => {
        calls.push(`route:${input.targetId}:${input.quote.tool}`);
        return { executionId: "lifi-exec-1", txHash: "0xroute" };
      },
    },
    { dryRun: false }
  );

  assert.deepEqual(calls, ["vault:morpho:position:morpho", "route:morpho:lifi"]);
  assert.equal(run.summary.succeeded, 1);
  assert.equal(run.summary.skipped, 1);
  assert.equal(run.tasks[0].positionId, "1");
  assert.equal(run.tasks[0].routeExecutionId, "lifi-exec-1");
});

test("executeKeeperAllocationPlan uses single atomic tx when registerVaultPositionWithRoute is set", async () => {
  const calls: string[] = [];
  const plan = allocationPlan();
  const planWithTx = {
    ...plan,
    allocations: plan.allocations.map((item, index) =>
      index === 0 && item.quote
        ? {
            ...item,
            quote: {
              ...item.quote,
              routeId: "route-atomic",
              transactionRequest: {
                to: "0x00000000000000000000000000000000000000aa",
                data: "0xcafe",
                chainId: 8453,
              },
            },
          }
        : item
    ),
  };

  const run = await executeKeeperAllocationPlan(
    planWithTx,
    {
      now: () => new Date("2026-04-08T00:00:00.000Z"),
      idGenerator: ({ item }) => `position:${item.targetId}`,
      registerVaultPositionWithRoute: async (input) => {
        calls.push(`atomic:${input.targetId}:${input.lifiCalldata}`);
        return { positionId: "9", txHash: "0xatomic" };
      },
      registerVaultPosition: async () => {
        throw new Error("should not be called");
      },
      executeRoute: async () => {
        throw new Error("should not be called");
      },
    },
    { dryRun: false }
  );

  assert.deepEqual(calls, ["atomic:morpho:0xcafe"]);
  assert.equal(run.summary.succeeded, 1);
  assert.equal(run.tasks[0].positionId, "9");
  assert.equal(run.tasks[0].vaultTxHash, "0xatomic");
  assert.equal(run.tasks[0].routeTxHash, "0xatomic");
  assert.equal(run.tasks[0].routeExecutionId, "route-atomic");
});

test("executeKeeperAllocationPlan records failed adapter execution without stopping other task accounting", async () => {
  const run = await executeKeeperAllocationPlan(
    allocationPlan(),
    {
      idGenerator: ({ item }) => `position:${item.targetId}`,
      registerVaultPosition: async () => ({ positionId: "1" }),
      executeRoute: async () => {
        throw new Error("route reverted");
      },
    },
    { dryRun: false }
  );

  assert.equal(run.summary.failed, 1);
  assert.equal(run.summary.skipped, 1);
  assert.equal(run.tasks[0].positionId, "1");
  assert.match(run.tasks[0].error ?? "", /route reverted/);
});

test("retryFailedKeeperExecutionRun retries only failed tasks", async () => {
  const failedRun = await executeKeeperAllocationPlan(
    allocationPlan(),
    {
      idGenerator: ({ item }) => `position:${item.targetId}`,
      registerVaultPosition: async () => ({ positionId: "1" }),
      executeRoute: async () => {
        throw new Error("first attempt failed");
      },
    },
    { dryRun: false }
  );

  let registerCalls = 0;
  const retried = await retryFailedKeeperExecutionRun(
    failedRun,
    {
      now: () => new Date("2026-04-08T00:00:00.000Z"),
      registerVaultPosition: async () => {
        registerCalls += 1;
        return { positionId: "2", txHash: "0xretryvault" };
      },
      executeRoute: async () => ({ executionId: "retry-exec", txHash: "0xretryroute" }),
    },
    { dryRun: false }
  );

  assert.equal(retried.tasks.length, 1);
  assert.equal(retried.summary.succeeded, 1);
  assert.equal(registerCalls, 0);
  assert.equal(retried.tasks[0].positionId, "1");
  assert.equal(retried.tasks[0].attempts, 2);
});

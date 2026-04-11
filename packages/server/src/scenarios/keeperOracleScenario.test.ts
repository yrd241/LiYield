import assert from "node:assert/strict";
import test from "node:test";

import { executeKeeperAllocationPlan } from "../keeper/execution.js";
import {
  buildSettlementReport,
  collectValuationReport,
  publishPositionValuations,
  publishSettlementReport,
} from "../oracle/reporter.js";
import type { AllocationPlan } from "../types.js";

function plan(): AllocationPlan {
  return {
    computedAt: "2026-04-08T00:00:00.000Z",
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "scenario",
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
        allocatedAmount: "500",
        toToken: "0x0000000000000000000000000000000000000004",
        expectedApy: 7,
        recentApy7d: 8,
        rank7d: 1,
        thesis: "scenario",
        quote: { tool: "lifi", fromAmount: "500", toAmount: "500", toAmountMin: "495" },
      },
      {
        targetId: "ethena",
        chain: "Ethereum",
        chainId: 1,
        project: "Ethena",
        market: "sUSDe",
        symbol: "sUSDe",
        weightBps: 5000,
        allocatedAmount: "500",
        toToken: "0x0000000000000000000000000000000000000005",
        expectedApy: 8,
        recentApy7d: 9,
        rank7d: 2,
        thesis: "scenario",
        quote: { tool: "lifi", fromAmount: "500", toAmount: "500", toAmountMin: "495" },
      },
    ],
  };
}

test("scenario: keeper execution creates positions, oracle reports values, settlement rate is published", async () => {
  const createdPositions: Array<{ positionId: string; targetId: string }> = [];
  let nextPositionId = 1;

  const execution = await executeKeeperAllocationPlan(
    plan(),
    {
      idGenerator: ({ item }) => `external:${item.targetId}`,
      registerVaultPosition: async (input) => {
        const positionId = String(nextPositionId++);
        createdPositions.push({ positionId, targetId: input.targetId });
        return { positionId, txHash: `0xvault${positionId}` };
      },
      executeRoute: async (input) => ({
        executionId: input.externalPositionId,
        txHash: `0xroute${input.targetId}`,
      }),
    },
    { dryRun: false }
  );

  assert.equal(execution.summary.succeeded, 2);
  assert.deepEqual(createdPositions, [
    { positionId: "1", targetId: "morpho" },
    { positionId: "2", targetId: "ethena" },
  ]);

  const valuation = await collectValuationReport(
    createdPositions.map((position) => ({ ...position, status: "active" as const })),
    async (position) => (position.targetId === "morpho" ? 530n : 550n),
    new Date("2026-04-15T00:00:00.000Z")
  );
  const publishedPositions = await publishPositionValuations(valuation, {
    reportPositionValue: async () => ({ txHash: "0xoracle" }),
  });

  assert.deepEqual(valuation.targets, [
    { targetId: "morpho", value: "530" },
    { targetId: "ethena", value: "550" },
  ]);
  assert.equal(publishedPositions.every((result) => result.status === "published"), true);

  const settlement = buildSettlementReport("TERM-7D-001", {
    startValue: "1000",
    endValue: "1080",
  });
  const publishedSettlement = await publishSettlementReport(settlement, async () => ({ txHash: "0xsettlement" }));

  assert.equal(settlement.realizedRateBps, 800);
  assert.equal(publishedSettlement.status, "published");
});

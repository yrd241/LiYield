import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { IndexSnapshot, WeightedVault } from "../types.js";
import { buildKeeperExitTasks, runKeeperCycle } from "./orchestrator.js";

function vault(targetId: string, weightBps: number, selectedByStrategy: boolean): WeightedVault {
  return {
    targetId,
    poolId: targetId,
    chain: targetId.includes("base") ? "Base" : "Ethereum",
    chainId: targetId.includes("base") ? 8453 : 1,
    project: "Demo",
    market: targetId,
    symbol: targetId.toUpperCase(),
    toToken:
      targetId === "etherfi-weeth-ethereum"
        ? "0xcd5fE23C85820F7B72D0926FC9B05B43E359b7ee"
        : "0x7BfA7C4f149E7415b73bdeDfe609237e29CBF34A",
    category: "vault",
    tvlUsd: 0,
    apy: 5,
    recentApy7d: 6,
    weightBps,
    rank7d: 1,
    selectedByStrategy,
    priceUsd: 1,
    composerReady: true,
    earnDataSource: "lifi-earn",
    thesis: "test",
  };
}

function snapshot(vaults: WeightedVault[], computedAt = "2026-04-08T00:00:00.000Z"): IndexSnapshot {
  return {
    computedAt,
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "test",
    },
    strategy: {
      id: "weekly-top3-apy7d",
      name: "Weekly",
      description: "test",
      rebalanceCadence: "weekly",
      lookbackDays: 7,
      selectionMetric: "apy_7d",
      selectionTopN: 3,
      weighting: "equal",
      candidateCount: vaults.length,
      selectedCount: vaults.length,
      nextRebalanceAt: "2026-04-15T00:00:00.000Z",
    },
    totalTvlUsd: 1000,
    totalShares: 1000,
    priceUsd: 1,
    vaults,
  };
}

test("buildKeeperExitTasks builds exit routes and divestment reductions from snapshot diff", async () => {
  const prev = snapshot([vault("etherfi-weeth-ethereum", 5000, true), vault("morpho-steakhouse-usdc-base", 5000, true)]);
  const next = snapshot([vault("morpho-steakhouse-usdc-base", 10000, true)], "2026-04-15T00:00:00.000Z");

  const tasks = await buildKeeperExitTasks(next, {
    readLastSnapshot: async () => prev,
    readVaultAssetAddress: async () => "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    readVaultChainId: () => 31337,
    keeperRecipientAddress: () => "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    vaultAddress: () => "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
    portfolioFetcher: async () => [
      {
        chainId: 1,
        protocolName: "Ether.fi",
        assetAddress: "0xcd5fE23C85820F7B72D0926FC9B05B43E359b7ee",
        assetSymbol: "weETH",
        balanceUsd: "900",
        balanceNative: "1000",
      },
    ],
    managedPositionsReader: async () => [
      {
        positionId: 3n,
        targetId: "0x0",
        destinationChainId: 1n,
        executor: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
        externalPositionId: "0x0",
        principalAssets: 900n,
        reportedValue: 900n,
        openedAt: 0n,
        lastUpdated: 0n,
        status: 1,
      },
    ],
    quoteFetcher: async (req) => ({
      tool: "lifi",
      fromAmount: req.fromAmount,
      toAmount: req.fromAmount,
      transactionRequest: {
        to: "0x1111111111111111111111111111111111111111",
        data: "0x1234",
        chainId: req.fromChain,
      },
    }),
  });

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].kind, "exit");
  assert.equal(tasks[0].amount, "1000");
  assert.deepEqual(tasks[0].positionReductions, [{ positionId: "3", valueReduction: "900", closePosition: true }]);
});

test("runKeeperCycle builds enter allocation from vault idle assets and executes mocked tasks", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "liyield-orch-"));
  const next = snapshot([vault("morpho-steakhouse-usdc-base", 10000, true)]);
  const result = await runKeeperCycle("liyield-core", {
    readLastSnapshot: async () => null,
    snapshotBuilder: async () => next,
    targetCatalogBuilder: async () => [vault("morpho-steakhouse-usdc-base", 10000, true)],
    readInvestableAssets: async () => 500n,
    readVaultAssetAddress: async () => "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    readVaultChainId: () => 31337,
    keeperRecipientAddress: () => "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    vaultAddress: () => "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
    allocationPlanBuilder: async () => ({
      computedAt: "2026-04-08T00:00:00.000Z",
      mode: "strategy",
      etf: next.etf,
      treasury: {
        chainId: 31337,
        token: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
        investableAmount: "500",
        treasuryAddress: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
        recipientAddress: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
        slippage: 0.005,
      },
      allocations: [
        {
          targetId: "morpho-steakhouse-usdc-base",
          chain: "Base",
          chainId: 8453,
          project: "Morpho",
          market: "USDC",
          symbol: "mUSDC",
          weightBps: 10000,
          allocatedAmount: "500",
          toToken: "0x7BfA7C4f149E7415b73bdeDfe609237e29CBF34A",
          expectedApy: 6,
          recentApy7d: 6,
          rank7d: 1,
          thesis: "test",
          quote: { tool: "lifi", fromAmount: "500" },
        },
      ],
    }),
    keeperExecution: {
      registerVaultPosition: async () => ({ positionId: "1", txHash: "0xvault" }),
      executeRoute: async () => ({ executionId: "exec-1", txHash: "0xroute" }),
    },
    persistSnapshot: false,
    writeSnapshot: async () => undefined,
    earnSnapshotStore: { filePath: join(tmp, "earn.sqlite") },
  }, { dryRun: false });

  assert.equal(result.exitRun, null);
  assert.equal(result.enterPlan?.treasury.investableAmount, "500");
  assert.equal(result.enterRun?.summary.succeeded, 1);
});

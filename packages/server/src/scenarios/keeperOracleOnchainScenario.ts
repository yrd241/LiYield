import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { createPublicClient, defineChain, erc20Abi, getAddress, http, parseUnits } from "viem";

import { rpcUrlForChain } from "../config.js";
import { executeKeeperAllocationPlan } from "../keeper/execution.js";
import {
  keeperExecutorAddress,
  loadKeeperDeployment,
  readManagedPositionsByTarget,
  registerVaultPositionOnchain,
  vaultAddress,
  vaultChainId,
} from "../keeper/onchain.js";
import { publishSettlementOnchain, reportPositionValueOnchain, reportTargetValueOnchain } from "../oracle/onchain.js";
import { runOracleSettlementCycle, runOracleValuationCycle } from "../oracle/service.js";
import { getTargetById } from "../services/etfRegistry.js";
import { ensureTermLifecycle } from "../terms/service.js";
import type { AllocationPlan } from "../types.js";

const vaultViewAbi = [
  {
    type: "function",
    name: "availableIdleAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "targetPositions",
    stateMutability: "view",
    inputs: [{ name: "targetId", type: "bytes32" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "deployedAssets", type: "uint256" },
          { name: "lastUpdated", type: "uint256" },
          { name: "exists", type: "bool" },
        ],
      },
    ],
  },
] as const;

const settlementIndexAbi = [
  {
    type: "function",
    name: "getSettlement",
    stateMutability: "view",
    inputs: [{ name: "termId", type: "bytes32" }],
    outputs: [
      { name: "realizedRateBps", type: "uint256" },
      { name: "publishedAt", type: "uint256" },
      { name: "isSet", type: "bool" },
    ],
  },
] as const;

function localChain(chainId: number) {
  return defineChain({
    id: chainId,
    name: `liyield-${chainId}`,
    nativeCurrency: {
      name: "Ether",
      symbol: "ETH",
      decimals: 18,
    },
    rpcUrls: {
      default: {
        http: [rpcUrlForChain(chainId)],
      },
    },
  });
}

function envString(key: string, fallback: string): string {
  const value = process.env[key];
  return value && value.length > 0 ? value : fallback;
}

function envCsv(key: string, fallback: string[]): string[] {
  const value = process.env[key];
  if (!value || value.length === 0) return fallback;
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function buildScenarioPlan(): AllocationPlan {
  const deployment = loadKeeperDeployment();
  const target = getTargetById(envString("LIYIELD_SCENARIO_TARGET_ID", "morpho-steakhouse-usdc-base"));
  const allocationInputs = envCsv("LIYIELD_SCENARIO_ALLOCATIONS", ["1000"]);
  const allocations = allocationInputs.map((amountInput, index) => {
    const allocatedAmount = parseUnits(amountInput, 18).toString();
    const baseWeight = Math.floor(10_000 / allocationInputs.length);
    const weightBps = index === allocationInputs.length - 1 ? 10_000 - baseWeight * index : baseWeight;
    return {
      targetId: target.id,
      chain: target.chain,
      chainId: target.chainId,
      project: target.protocol,
      market: `${target.market}-${index + 1}`,
      symbol: "USDC",
      weightBps,
      allocatedAmount,
      toToken: target.toToken,
      expectedApy: target.expectedApy,
      recentApy7d: target.recentApy7d,
      rank7d: index + 1,
      thesis: target.thesis,
      quote: {
        tool: "mock-lifi-route",
        fromAmount: allocatedAmount,
        toAmount: allocatedAmount,
        toAmountMin: allocatedAmount,
      },
    };
  });
  const investableAmount = allocations.reduce((sum, item) => sum + BigInt(item.allocatedAmount), 0n).toString();

  return {
    computedAt: "2026-04-11T00:00:00.000Z",
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "on-chain keeper oracle scenario",
    },
    treasury: {
      chainId: deployment.chainId,
      token: deployment.mockErc20,
      investableAmount,
      treasuryAddress: vaultAddress(),
      recipientAddress: keeperExecutorAddress(),
      slippage: 0.01,
    },
    allocations,
  };
}

async function main() {
  const deployment = loadKeeperDeployment();
  const chainId = vaultChainId();
  const chain = localChain(chainId);
  const settlementTermId = deployment.termId;
  if (!settlementTermId) {
    throw new Error("deployment manifest is missing termId");
  }
  const client = createPublicClient({
    chain,
    transport: http(rpcUrlForChain(chainId)),
  });
  const reportStore = {
    filePath: join(await mkdtemp(join(tmpdir(), "liyield-oracle-scenario-")), "oracle-reports.sqlite"),
  };
  const termStore = { filePath: join(await mkdtemp(join(tmpdir(), "liyield-term-scenario-")), "terms.sqlite") };
  const plan = buildScenarioPlan();
  const target = getTargetById(plan.allocations[0].targetId);
  const publishMode = envString("LIYIELD_SCENARIO_PUBLISH_MODE", "position") as "position" | "target";
  const startBalanceUsd = envString("LIYIELD_SCENARIO_START_BALANCE_USD", "1000");
  const endBalanceUsd = envString("LIYIELD_SCENARIO_END_BALANCE_USD", "1080");
  const netFlows = envString("LIYIELD_SCENARIO_SETTLEMENT_NET_FLOWS", "0");
  const termLifecycle = await ensureTermLifecycle({
    store: termStore,
    deploymentLoader: () => deployment,
    autoConfigureOnchain: false,
  });
  if (!termLifecycle.activeTerm?.termId) {
    throw new Error("no active managed term available for scenario");
  }

  const keeperRun = await executeKeeperAllocationPlan(
    plan,
    {
      idGenerator: ({ index }) => `scenario-external-position-${index + 1}`,
      registerVaultPosition: async (input) =>
        registerVaultPositionOnchain({
          targetId: input.targetId,
          recipientAddress: getAddress(input.recipientAddress),
          amount: BigInt(input.amount),
          destinationChainId: input.destinationChainId,
          externalPositionId: input.externalPositionId,
        }),
      executeRoute: async (input) => ({
        executionId: input.externalPositionId,
        txHash: "0xmock-route",
      }),
    },
    { dryRun: false }
  );

  const keeperPosition = keeperRun.tasks[0];
  const keeperTokenBalance = (await client.readContract({
    address: getAddress(deployment.mockErc20),
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [getAddress(keeperExecutorAddress())],
  })) as bigint;
  const idleAssetsAfterDeploy = (await client.readContract({
    address: vaultAddress(),
    abi: vaultViewAbi,
    functionName: "availableIdleAssets",
  })) as bigint;

  const startValuation = await runOracleValuationCycle(
    "liyield-core",
    { publish: false },
    {
      reportStore,
      portfolioOwner: () => keeperExecutorAddress(),
      managedPositionsReader: readManagedPositionsByTarget,
      portfolioFetcher: async () => [
        {
          chainId: target.chainId,
          protocolName: target.protocol,
          assetAddress: target.toToken,
          assetSymbol: "USDC",
          balanceUsd: startBalanceUsd,
          balanceNative: startBalanceUsd,
        },
      ],
    }
  );

  const endValuation = await runOracleValuationCycle(
    "liyield-core",
    { publish: true, publishMode },
    {
      reportStore,
      publisher:
        publishMode === "position"
          ? {
              reportPositionValue: reportPositionValueOnchain,
            }
          : {
              reportTargetValue: reportTargetValueOnchain,
            },
      portfolioOwner: () => keeperExecutorAddress(),
      managedPositionsReader: readManagedPositionsByTarget,
      portfolioFetcher: async () => [
        {
          chainId: target.chainId,
          protocolName: target.protocol,
          assetAddress: target.toToken,
          assetSymbol: "USDC",
          balanceUsd: endBalanceUsd,
          balanceNative: endBalanceUsd,
        },
      ],
    }
  );

  const activePositions = await readManagedPositionsByTarget(target.id);
  const targetPosition = (await client.readContract({
    address: vaultAddress(),
    abi: vaultViewAbi,
    functionName: "targetPositions",
    args: [activePositions[0].targetId],
  })) as { deployedAssets: bigint; lastUpdated: bigint; exists: boolean };

  const settlement = await runOracleSettlementCycle(
    {
      startReportId: startValuation.stored.reportId,
      endReportId: endValuation.stored.reportId,
      netFlows,
      publish: true,
    },
    {
      reportStore,
      termStore,
      publisher: publishSettlementOnchain,
    }
  );

  const onchainSettlement = (await client.readContract({
    address: getAddress(deployment.settlementIndex),
    abi: settlementIndexAbi,
    functionName: "getSettlement",
    args: [settlementTermId],
  })) as unknown as readonly [bigint, bigint, boolean];

  const summary = {
    keeperRunId: keeperRun.runId,
    keeperSummary: keeperRun.summary,
    publishMode,
    startBalanceUsd,
    endBalanceUsd,
    netFlows,
    positionId: keeperPosition.positionId,
    positionIds: keeperRun.tasks.map((task) => task.positionId).filter((value): value is string => Boolean(value)),
    vaultTxHash: keeperPosition.vaultTxHash,
    routeExecutionId: keeperPosition.routeExecutionId,
    keeperExecutorBalance: keeperTokenBalance.toString(),
    idleAssetsAfterDeploy: idleAssetsAfterDeploy.toString(),
    positionReportedValueAfterOracle: activePositions[0]?.reportedValue.toString(),
    positionReportedValuesAfterOracle: activePositions.map((position) => position.reportedValue.toString()),
    targetDeployedValueAfterOracle: targetPosition.deployedAssets.toString(),
    startReportId: startValuation.stored.reportId,
    endReportId: endValuation.stored.reportId,
    settlementReportId: settlement.stored.reportId,
    settlementRateBps: settlement.report.realizedRateBps,
    onchainSettlementRateBps: Number(onchainSettlement[0]),
    onchainSettlementPublished: onchainSettlement[2],
  };

  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

void main().catch((error) => {
  const message = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});

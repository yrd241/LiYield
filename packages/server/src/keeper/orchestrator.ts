import { serverConfig } from "../config.js";
import { fetchEarnPortfolioPositions } from "../services/earn.js";
import { createEarnDataSnapshot } from "../services/earnSnapshot.js";
import { type EarnSnapshotStoreOptions, appendEarnDataSnapshot } from "../services/earnSnapshotStore.js";
import { targetFromWeightedVault } from "../services/etfRegistry.js";
import { buildIndexSnapshot, buildTargetCatalog } from "../services/indexEngine.js";
import { fetchQuoteSummary, type QuoteRequest } from "../services/lifi.js";
import { diffSnapshots } from "../services/rebalance.js";
import { readLastSnapshot, writeSnapshot } from "../services/snapshotFile.js";
import type { AllocationPlan, EarnPortfolioPosition, IndexSnapshot } from "../types.js";
import { buildAllocationPlan, type AllocationPlanDeps } from "../services/allocationPlan.js";
import { buildKeeperRebalancePlan } from "./rebalancePlanner.js";
import {
  executeKeeperAllocationPlan,
  executeKeeperTasks,
  type KeeperExecutionDeps,
  type KeeperExecutionRun,
  type KeeperExecutionTask,
} from "./execution.js";
import {
  keeperExecutorAddress,
  readManagedPositionsByTarget,
  readVaultInvestableAssets,
  vaultAddress,
  vaultAssetAddress,
  vaultChainId,
  type VaultManagedPosition,
} from "./onchain.js";

export type KeeperCycleDeps = {
  now?: () => Date;
  snapshotBuilder?: typeof buildIndexSnapshot;
  allocationPlanBuilder?: typeof buildAllocationPlan;
  allocationPlan?: AllocationPlanDeps;
  keeperExecution?: KeeperExecutionDeps;
  quoteFetcher?: (req: QuoteRequest) => ReturnType<typeof fetchQuoteSummary>;
  portfolioFetcher?: typeof fetchEarnPortfolioPositions;
  readInvestableAssets?: () => Promise<bigint>;
  readVaultAssetAddress?: () => Promise<string>;
  readVaultChainId?: () => number;
  readLastSnapshot?: typeof readLastSnapshot;
  writeSnapshot?: typeof writeSnapshot;
  keeperRecipientAddress?: () => string;
  vaultAddress?: () => string;
  managedPositionsReader?: typeof readManagedPositionsByTarget;
  targetCatalogBuilder?: typeof buildTargetCatalog;
  earnSnapshotStore?: EarnSnapshotStoreOptions;
  persistSnapshot?: boolean;
};

export type KeeperCycleResult = {
  previousSnapshot: IndexSnapshot | null;
  nextSnapshot: IndexSnapshot;
  diff: ReturnType<typeof diffSnapshots>;
  keeperPlan: ReturnType<typeof buildKeeperRebalancePlan>;
  investableAmount: string;
  exitRun: KeeperExecutionRun | null;
  enterPlan: AllocationPlan | null;
  enterRun: KeeperExecutionRun | null;
};

function portfolioBalanceByTarget(
  positions: EarnPortfolioPosition[],
  targetToken: string
): EarnPortfolioPosition | null {
  const normalized = targetToken.toLowerCase();
  return positions.find((position) => position.assetAddress.toLowerCase() === normalized) ?? null;
}

function resolveTaskTarget(taskId: string, previousSnapshot: IndexSnapshot | null, nextSnapshot: IndexSnapshot) {
  const fromPrevious = previousSnapshot?.vaults.find((vault) => vault.targetId === taskId);
  if (fromPrevious) return targetFromWeightedVault(fromPrevious);
  const fromNext = nextSnapshot.vaults.find((vault) => vault.targetId === taskId);
  if (fromNext) return targetFromWeightedVault(fromNext);
  throw new Error(`Target metadata unavailable for keeper task: ${taskId}`);
}

function computePartialAmount(total: bigint, previousWeightBps: number, nextWeightBps: number): bigint {
  if (previousWeightBps <= 0) return 0n;
  if (nextWeightBps <= 0) return total;
  const delta = previousWeightBps - nextWeightBps;
  if (delta <= 0) return 0n;
  return (total * BigInt(delta)) / BigInt(previousWeightBps);
}

function computePositionReductions(
  positions: VaultManagedPosition[],
  previousWeightBps: number,
  nextWeightBps: number
): Array<{ positionId: string; valueReduction: string; closePosition: boolean }> {
  if (positions.length === 0) return [];
  const totalReportedValue = positions.reduce((sum, position) => sum + position.reportedValue, 0n);
  if (totalReportedValue === 0n) return [];

  const targetReduction =
    nextWeightBps <= 0 ? totalReportedValue : (totalReportedValue * BigInt(previousWeightBps - nextWeightBps)) / BigInt(previousWeightBps);
  let assigned = 0n;

  return positions.map((position, index) => {
    const isLast = index === positions.length - 1;
    const valueReduction = nextWeightBps <= 0
      ? position.reportedValue
      : isLast
        ? targetReduction - assigned
        : (targetReduction * position.reportedValue) / totalReportedValue;
    assigned += valueReduction;
    return {
      positionId: position.positionId.toString(),
      valueReduction: valueReduction.toString(),
      closePosition: nextWeightBps <= 0 || valueReduction === position.reportedValue,
    };
  }).filter((reduction) => BigInt(reduction.valueReduction) > 0n);
}

export async function buildKeeperExitTasks(
  nextSnapshot: IndexSnapshot,
  deps: KeeperCycleDeps = {}
): Promise<KeeperExecutionTask[]> {
  const previousSnapshot = await (deps.readLastSnapshot ?? readLastSnapshot)(nextSnapshot.etf.id);
  const diff = diffSnapshots(previousSnapshot, nextSnapshot);
  const keeperPlan = buildKeeperRebalancePlan(diff);
  const quoteFetcher = deps.quoteFetcher ?? fetchQuoteSummary;
  const portfolioFetcher = deps.portfolioFetcher ?? fetchEarnPortfolioPositions;
  const managedPositionsReader = deps.managedPositionsReader ?? readManagedPositionsByTarget;
  const recipientAddress = deps.keeperRecipientAddress?.() ?? keeperExecutorAddress();
  const toAddress = deps.vaultAddress?.() ?? vaultAddress();
  const toToken = await (deps.readVaultAssetAddress ?? vaultAssetAddress)();
  const vaultChain = deps.readVaultChainId?.() ?? vaultChainId();
  const portfolio = await portfolioFetcher(recipientAddress, serverConfig.lifiCacheTtlMs);

  const tasks = await Promise.all(
    keeperPlan.tasks
      .filter((task) => task.kind === "exit" || (task.kind === "rebalance" && task.deltaWeightBps < 0))
      .map(async (task, index) => {
        const target = resolveTaskTarget(task.poolId, previousSnapshot, nextSnapshot);
        const matchedPosition = portfolioBalanceByTarget(portfolio, target.toToken);
        const sourceBalance = matchedPosition ? BigInt(matchedPosition.balanceNative) : 0n;
        const amount = computePartialAmount(sourceBalance, task.previousWeightBps, task.nextWeightBps);
        const reductions = computePositionReductions(
          await managedPositionsReader(target.id),
          task.previousWeightBps,
          task.nextWeightBps
        );

        let quote = null;
        let error: string | undefined;
        if (amount > 0n) {
          try {
            quote = await quoteFetcher({
              fromChain: target.chainId,
              toChain: vaultChain,
              fromToken: target.toToken,
              toToken,
              fromAmount: amount.toString(),
              fromAddress: recipientAddress,
              toAddress,
              slippage: 0.005,
            });
          } catch (quoteError) {
            error = quoteError instanceof Error ? quoteError.message : "failed to quote exit route";
          }
        } else {
          error = "no receipt token balance to exit";
        }

        return {
          taskId: `${nextSnapshot.etf.id}:exit:${task.poolId}:${index}`,
          kind: "exit" as const,
          status: error || !quote || reductions.length === 0 ? "skipped" : "pending",
          targetId: task.poolId,
          chainId: target.chainId,
          amount: amount.toString(),
          recipientAddress: toAddress,
          externalPositionId: `exit:${nextSnapshot.etf.id}:${task.poolId}:${nextSnapshot.computedAt}`,
          sourceToken: target.toToken,
          destinationToken: toToken,
          quote,
          attempts: 0,
          routeStatusRequest: undefined,
          positionReductions: reductions,
          reconciliation: {
            status: "pending",
          },
          error: error ?? (reductions.length === 0 ? "no active vault positions for target" : undefined),
        } satisfies KeeperExecutionTask;
      })
  );

  return tasks;
}

export async function buildVaultBackedAllocationPlan(
  etfId: string,
  deps: KeeperCycleDeps = {}
): Promise<AllocationPlan | null> {
  const investableAssets = await (deps.readInvestableAssets ?? readVaultInvestableAssets)();
  if (investableAssets <= 0n) return null;

  const recipientAddress = deps.keeperRecipientAddress?.() ?? keeperExecutorAddress();
  const builder = deps.allocationPlanBuilder ?? buildAllocationPlan;

  return builder(
    {
      etfId,
      treasuryChain: deps.readVaultChainId?.() ?? vaultChainId(),
      treasuryToken: await (deps.readVaultAssetAddress ?? vaultAssetAddress)(),
      investableAmount: investableAssets.toString(),
      treasuryAddress: deps.vaultAddress?.() ?? vaultAddress(),
      recipientAddress,
      mode: "strategy",
      slippage: 0.005,
    },
    deps.allocationPlan
  );
}

export async function runKeeperCycle(
  etfId: string,
  deps: KeeperCycleDeps = {},
  options: { dryRun?: boolean } = {}
): Promise<KeeperCycleResult> {
  const snapshotBuilder = deps.snapshotBuilder ?? buildIndexSnapshot;
  const previousSnapshot = await (deps.readLastSnapshot ?? readLastSnapshot)(etfId);
  const nextSnapshot = await snapshotBuilder(serverConfig.lifiCacheTtlMs, "strategy", etfId);
  const diff = diffSnapshots(previousSnapshot, nextSnapshot);
  const keeperPlan = buildKeeperRebalancePlan(diff);

  const exitTasks = await buildKeeperExitTasks(nextSnapshot, deps);
  const exitRun = exitTasks.length
    ? await executeKeeperTasks(etfId, exitTasks, deps.keeperExecution, options, "keeper-exit")
    : null;

  const enterPlan = await buildVaultBackedAllocationPlan(etfId, deps);
  const enterRun = enterPlan ? await executeKeeperAllocationPlan(enterPlan, deps.keeperExecution, options) : null;

  if (!options.dryRun && (deps.persistSnapshot ?? true)) {
    await (deps.writeSnapshot ?? writeSnapshot)(nextSnapshot);
    const targetCatalog = await (deps.targetCatalogBuilder ?? buildTargetCatalog)(serverConfig.lifiCacheTtlMs, etfId);
    await appendEarnDataSnapshot(createEarnDataSnapshot(nextSnapshot, targetCatalog), deps.earnSnapshotStore);
  }

  return {
    previousSnapshot,
    nextSnapshot,
    diff,
    keeperPlan,
    investableAmount: enterPlan?.treasury.investableAmount ?? "0",
    exitRun,
    enterPlan,
    enterRun,
  };
}

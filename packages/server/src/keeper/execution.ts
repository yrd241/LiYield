import { createHash } from "node:crypto";

import type { AllocationPlan, AllocationPlanItem, QuoteSummary } from "../types.js";

export type KeeperExecutionTaskKind = "enter" | "exit";
export type KeeperExecutionTaskStatus = "pending" | "dry_run" | "running" | "succeeded" | "failed" | "skipped";
export type KeeperExecutionReconciliationStatus = "none" | "pending" | "completed" | "failed";

export type KeeperRouteStatusRequest = {
  txHash: string;
  fromChain: number;
  toChain?: number;
  bridge?: string;
};

export type KeeperPositionReduction = {
  positionId: string;
  valueReduction: string;
  closePosition: boolean;
};

export type KeeperExecutionTask = {
  taskId: string;
  kind: KeeperExecutionTaskKind;
  status: KeeperExecutionTaskStatus;
  targetId: string;
  chainId: number;
  amount: string;
  recipientAddress: string;
  externalPositionId: string;
  sourceToken?: string;
  destinationToken?: string;
  quote: QuoteSummary | null;
  attempts: number;
  positionId?: string;
  vaultTxHash?: string;
  routeTxHash?: string;
  routeExecutionId?: string;
  routeStatusRequest?: KeeperRouteStatusRequest;
  positionReductions?: KeeperPositionReduction[];
  reconciliation: {
    status: KeeperExecutionReconciliationStatus;
    updatedAt?: string;
    message?: string;
    settlementTxHashes?: string[];
  };
  error?: string;
};

export type KeeperExecutionRun = {
  runId: string;
  etfId: string;
  dryRun: boolean;
  startedAt: string;
  finishedAt: string;
  tasks: KeeperExecutionTask[];
  summary: {
    total: number;
    succeeded: number;
    failed: number;
    skipped: number;
    dryRun: number;
  };
};

export type VaultPositionRegistrarInput = {
  targetId: string;
  recipientAddress: string;
  amount: string;
  destinationChainId: number;
  externalPositionId: string;
};

export type VaultPositionWithRouteInput = VaultPositionRegistrarInput & {
  /** ABI-encoded LI.FI Diamond calldata from the quote's `transactionRequest.data` */
  lifiCalldata: string;
  /** Decimal string native value from `transactionRequest.value` (vault → executor → LI.FI). */
  lifiValueWei?: string;
};

export type VaultPositionRegistrarResult = {
  positionId: string;
  txHash?: string;
};

export type RouteExecutorInput = {
  kind: KeeperExecutionTaskKind;
  targetId: string;
  chainId: number;
  amount: string;
  recipientAddress: string;
  externalPositionId: string;
  sourceToken?: string;
  destinationToken?: string;
  quote: QuoteSummary;
};

export type RouteExecutorResult = {
  executionId: string;
  txHash?: string;
  statusRequest?: KeeperRouteStatusRequest;
};

export function deriveRouteStatusRequest(input: RouteExecutorInput, txHash: string): KeeperRouteStatusRequest {
  const firstStep = input.quote.includedSteps?.[0];
  return {
    txHash,
    fromChain: firstStep?.action?.fromChainId ?? input.chainId,
    toChain: firstStep?.action?.toChainId,
    bridge: firstStep?.toolDetails?.key ?? firstStep?.tool ?? firstStep?.estimate?.tool,
  };
}

export type KeeperExecutionDeps = {
  now?: () => Date;
  idGenerator?: (input: { plan: AllocationPlan; item: AllocationPlanItem; index: number }) => string;
  registerVaultPosition?: (input: VaultPositionRegistrarInput) => Promise<VaultPositionRegistrarResult>;
  /** When set (with `LIYIELD_KEEPER_EXECUTOR_ADDRESS`), enter uses one vault tx: deploy + LI.FI. */
  registerVaultPositionWithRoute?: (input: VaultPositionWithRouteInput) => Promise<VaultPositionRegistrarResult>;
  executeRoute?: (input: RouteExecutorInput) => Promise<RouteExecutorResult>;
};

export type KeeperExecutionOptions = {
  dryRun?: boolean;
};

function defaultIdGenerator(input: { plan: AllocationPlan; item: AllocationPlanItem; index: number }): string {
  const material = [
    input.plan.computedAt,
    input.plan.etf.id,
    input.item.targetId,
    input.item.chainId,
    input.item.allocatedAmount,
    input.index,
  ].join(":");
  return `0x${createHash("sha256").update(material).digest("hex")}`;
}

function summarize(tasks: readonly KeeperExecutionTask[]): KeeperExecutionRun["summary"] {
  return {
    total: tasks.length,
    succeeded: tasks.filter((task) => task.status === "succeeded").length,
    failed: tasks.filter((task) => task.status === "failed").length,
    skipped: tasks.filter((task) => task.status === "skipped").length,
    dryRun: tasks.filter((task) => task.status === "dry_run").length,
  };
}

function taskError(item: AllocationPlanItem): string | undefined {
  if (BigInt(item.allocatedAmount) === 0n) return "allocated amount is zero";
  if (!item.quote) return item.error ?? "missing LI.FI quote";
  return undefined;
}

function baseReconciliation(kind: KeeperExecutionTaskKind): KeeperExecutionTask["reconciliation"] {
  return {
    status: kind === "exit" ? "pending" : "none",
  };
}

export function buildKeeperExecutionTasks(plan: AllocationPlan, deps: KeeperExecutionDeps = {}): KeeperExecutionTask[] {
  const idGenerator = deps.idGenerator ?? defaultIdGenerator;

  return plan.allocations.map((item, index) => {
    const error = taskError(item);
    const externalPositionId = idGenerator({ plan, item, index });
    return {
      taskId: `${plan.etf.id}:${item.targetId}:${index}`,
      kind: "enter",
      status: error ? "skipped" : "pending",
      targetId: item.targetId,
      chainId: item.chainId,
      amount: item.allocatedAmount,
      recipientAddress: plan.treasury.recipientAddress,
      externalPositionId,
      sourceToken: plan.treasury.token,
      destinationToken: item.toToken,
      quote: item.quote,
      attempts: 0,
      reconciliation: baseReconciliation("enter"),
      error,
    };
  });
}

export async function executeKeeperTasks(
  etfId: string,
  tasks: KeeperExecutionTask[],
  deps: KeeperExecutionDeps = {},
  options: KeeperExecutionOptions = {},
  runPrefix = "keeper"
): Promise<KeeperExecutionRun> {
  const now = deps.now ?? (() => new Date());
  const dryRun = options.dryRun ?? true;
  const startedAt = now();

  for (const task of tasks) {
    if (task.status === "skipped") continue;
    if (dryRun) {
      task.status = "dry_run";
      continue;
    }

    task.status = "running";
    task.attempts += 1;

    try {
      if (!task.quote) {
        throw new Error("missing LI.FI quote");
      }
      const needEnterRegister = task.kind === "enter" && !task.positionId;
      const canEnterRegister = Boolean(deps.registerVaultPosition || deps.registerVaultPositionWithRoute);
      if (!deps.executeRoute || (needEnterRegister && !canEnterRegister)) {
        throw new Error("keeper execution adapter not configured");
      }

      const lifiData = task.quote.transactionRequest?.data;
      const useAtomicEnter =
        task.kind === "enter" &&
        !task.positionId &&
        Boolean(deps.registerVaultPositionWithRoute && lifiData && lifiData !== "0x");

      if (useAtomicEnter) {
        const vaultResult = await deps.registerVaultPositionWithRoute!({
          targetId: task.targetId,
          recipientAddress: task.recipientAddress,
          amount: task.amount,
          destinationChainId: task.chainId,
          externalPositionId: task.externalPositionId,
          lifiCalldata: lifiData,
          lifiValueWei: task.quote.transactionRequest?.value,
        });
        task.positionId = vaultResult.positionId;
        task.vaultTxHash = vaultResult.txHash;
        const txHash = vaultResult.txHash ?? "";
        task.routeExecutionId = task.quote.routeId ?? txHash;
        task.routeTxHash = vaultResult.txHash;
        if (txHash) {
          const routeInput: RouteExecutorInput = {
            kind: task.kind,
            targetId: task.targetId,
            chainId: task.chainId,
            amount: task.amount,
            recipientAddress: task.recipientAddress,
            externalPositionId: task.externalPositionId,
            sourceToken: task.sourceToken,
            destinationToken: task.destinationToken,
            quote: task.quote,
          };
          task.routeStatusRequest = deriveRouteStatusRequest(routeInput, txHash);
        }
        if (task.routeStatusRequest) {
          task.reconciliation = {
            ...task.reconciliation,
            status: task.kind === "exit" ? "pending" : "none",
          };
        }
        task.status = "succeeded";
        continue;
      }

      if (task.kind === "enter" && !task.positionId && deps.registerVaultPosition) {
        const vaultResult = await deps.registerVaultPosition({
          targetId: task.targetId,
          recipientAddress: task.recipientAddress,
          amount: task.amount,
          destinationChainId: task.chainId,
          externalPositionId: task.externalPositionId,
        });
        task.positionId = vaultResult.positionId;
        task.vaultTxHash = vaultResult.txHash;
      }

      const routeResult = await deps.executeRoute!({
        kind: task.kind,
        targetId: task.targetId,
        chainId: task.chainId,
        amount: task.amount,
        recipientAddress: task.recipientAddress,
        externalPositionId: task.externalPositionId,
        sourceToken: task.sourceToken,
        destinationToken: task.destinationToken,
        quote: task.quote,
      });

      task.routeExecutionId = routeResult.executionId;
      task.routeTxHash = routeResult.txHash;
      task.routeStatusRequest = routeResult.statusRequest;
      if (routeResult.statusRequest) {
        task.reconciliation = {
          ...task.reconciliation,
          status: task.kind === "exit" ? "pending" : "none",
        };
      }
      task.status = "succeeded";
    } catch (error) {
      task.status = "failed";
      task.error = error instanceof Error ? error.message : "unknown keeper execution error";
      task.reconciliation = {
        ...task.reconciliation,
        status: task.kind === "exit" ? "failed" : task.reconciliation.status,
        updatedAt: now().toISOString(),
        message: task.error,
      };
    }
  }

  const finishedAt = now();
  return {
    runId: `${runPrefix}:${etfId}:${startedAt.toISOString()}`,
    etfId,
    dryRun,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    tasks,
    summary: summarize(tasks),
  };
}

export async function executeKeeperAllocationPlan(
  plan: AllocationPlan,
  deps: KeeperExecutionDeps = {},
  options: KeeperExecutionOptions = {}
): Promise<KeeperExecutionRun> {
  return executeKeeperTasks(plan.etf.id, buildKeeperExecutionTasks(plan, deps), deps, options);
}

export async function retryFailedKeeperExecutionRun(
  previousRun: KeeperExecutionRun,
  deps: KeeperExecutionDeps = {},
  options: KeeperExecutionOptions = {}
): Promise<KeeperExecutionRun> {
  const tasks: KeeperExecutionTask[] = previousRun.tasks
    .filter((task) => task.status === "failed")
    .map((task) => ({
      ...task,
      status: "pending",
      error: undefined,
      routeTxHash: undefined,
      routeExecutionId: undefined,
      routeStatusRequest: undefined,
    }));

  return executeKeeperTasks(previousRun.etfId, tasks, deps, options, "keeper-retry");
}

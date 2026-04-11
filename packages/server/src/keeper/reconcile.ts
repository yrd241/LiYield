import { fetchLifiStatus, type LifiStatusResponse } from "../services/lifi.js";
import type { KeeperExecutionRun, KeeperExecutionTask, KeeperPositionReduction } from "./execution.js";

export type KeeperReconcileDeps = {
  now?: () => Date;
  routeStatusFetcher?: (input: {
    txHash: string;
    fromChain: number;
    toChain?: number;
    bridge?: string;
  }) => Promise<LifiStatusResponse>;
  finalizeExitReductions?: (
    reductions: KeeperPositionReduction[],
    task: KeeperExecutionTask
  ) => Promise<{ txHashes: string[] }>;
};

export function hasPendingReconciliation(run: KeeperExecutionRun): boolean {
  return run.tasks.some((task) => task.reconciliation.status === "pending" && task.routeStatusRequest);
}

export async function reconcileKeeperExecutionRun(
  run: KeeperExecutionRun,
  deps: KeeperReconcileDeps = {}
): Promise<KeeperExecutionRun> {
  const now = deps.now ?? (() => new Date());
  const routeStatusFetcher = deps.routeStatusFetcher ?? fetchLifiStatus;

  const tasks = await Promise.all(
    run.tasks.map(async (task) => {
      if (task.reconciliation.status !== "pending" || !task.routeStatusRequest) {
        return task;
      }

      try {
        const status = await routeStatusFetcher(task.routeStatusRequest);
        const normalized = status.status.toUpperCase();

        if (normalized === "DONE") {
          let settlementTxHashes: string[] | undefined;
          if (task.kind === "exit" && task.positionReductions?.length) {
            if (!deps.finalizeExitReductions) {
              throw new Error("exit finalizer not configured");
            }
            const finalized = await deps.finalizeExitReductions(task.positionReductions, task);
            settlementTxHashes = finalized.txHashes;
          }

          return {
            ...task,
            reconciliation: {
              status: "completed" as const,
              updatedAt: now().toISOString(),
              message: status.receiving?.txHash ?? status.sending?.txHash ?? "route completed",
              settlementTxHashes,
            },
          };
        }

        if (normalized === "FAILED" || normalized === "INVALID" || normalized === "NOT_FOUND") {
          return {
            ...task,
            reconciliation: {
              status: "failed" as const,
              updatedAt: now().toISOString(),
              message: status.substatus ?? status.status,
            },
          };
        }

        return task;
      } catch (error) {
        return {
          ...task,
          reconciliation: {
            status: "failed" as const,
            updatedAt: now().toISOString(),
            message: error instanceof Error ? error.message : "unknown reconcile error",
          },
        };
      }
    })
  );

  return {
    ...run,
    finishedAt: now().toISOString(),
    tasks,
  };
}

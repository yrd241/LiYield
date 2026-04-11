import { serverConfig } from "../config.js";
import { finalizeExitDivestments } from "./adapters.js";
import type { KeeperExecutionRun } from "./execution.js";
import { type KeeperReconcileDeps, hasPendingReconciliation, reconcileKeeperExecutionRun } from "./reconcile.js";
import {
  appendKeeperExecutionRun,
  readKeeperExecutionRuns,
  type KeeperRunStoreOptions,
  upsertKeeperExecutionRun,
} from "./runStore.js";

export async function persistKeeperRun(run: KeeperExecutionRun | null, store: KeeperRunStoreOptions = {}): Promise<void> {
  if (!run) return;
  await appendKeeperExecutionRun(run, store);
}

export async function reconcileStoredKeeperRuns(
  store: KeeperRunStoreOptions = {},
  deps: KeeperReconcileDeps = {}
): Promise<KeeperExecutionRun[]> {
  const runs = await readKeeperExecutionRuns({ limit: 100 }, store);
  const updated: KeeperExecutionRun[] = [];

  for (const run of runs) {
    if (!hasPendingReconciliation(run)) continue;
    const reconciled = await reconcileKeeperExecutionRun(run, {
      finalizeExitReductions: finalizeExitDivestments,
      ...deps,
    });
    await upsertKeeperExecutionRun(reconciled, store);
    updated.push(reconciled);
  }

  return updated;
}

export function startKeeperScheduler(
  fn: () => Promise<void>,
  input: {
    enabled?: boolean;
    intervalMs?: number;
    initialDelayMs?: number;
  } = {}
): NodeJS.Timeout | null {
  const enabled = input.enabled ?? serverConfig.keeperSchedulerEnabled;
  if (!enabled) {
    console.info("LiYield keeper scheduler disabled");
    return null;
  }

  const intervalMs = input.intervalMs ?? serverConfig.keeperSchedulerIntervalMs;
  const initialDelayMs = input.initialDelayMs ?? serverConfig.keeperSchedulerInitialDelayMs;

  const run = async () => {
    try {
      await fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Keeper scheduler cycle failed: ${message}`);
    }
  };

  const timeout = setTimeout(() => {
    void run();
  }, initialDelayMs);

  const interval = setInterval(() => {
    void run();
  }, intervalMs);

  console.info(`LiYield keeper scheduler enabled: interval=${intervalMs}ms initialDelay=${initialDelayMs}ms`);

  void timeout;
  return interval;
}

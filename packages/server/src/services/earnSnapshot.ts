import { defaultEtfId, serverConfig } from "../config.js";
import type { EarnDataSnapshot, IndexSnapshot, IndexWeightMode, WeightedVault } from "../types.js";
import { listEtfs } from "./etfRegistry.js";
import { buildIndexSnapshot, buildTargetCatalog } from "./indexEngine.js";
import { appendEarnDataSnapshot, type EarnSnapshotStoreOptions } from "./earnSnapshotStore.js";

export type EarnSnapshotDeps = {
  indexSnapshotBuilder?: (cacheTtlMs: number, mode: IndexWeightMode, etfId: string) => Promise<IndexSnapshot>;
  targetCatalogBuilder?: (cacheTtlMs: number, etfId: string) => Promise<WeightedVault[]>;
  store?: EarnSnapshotStoreOptions;
};

export async function buildEarnDataSnapshot(
  etfId = defaultEtfId,
  mode: IndexWeightMode = "strategy",
  deps: EarnSnapshotDeps = {}
): Promise<EarnDataSnapshot> {
  const indexSnapshot = await (deps.indexSnapshotBuilder ?? buildIndexSnapshot)(serverConfig.lifiCacheTtlMs, mode, etfId);
  const vaults = await (deps.targetCatalogBuilder ?? buildTargetCatalog)(serverConfig.lifiCacheTtlMs, etfId);

  return {
    snapshotId: `earn:${etfId}:${indexSnapshot.computedAt}`,
    computedAt: indexSnapshot.computedAt,
    etfId,
    mode,
    strategyId: indexSnapshot.strategy.id,
    selectedTargetIds: indexSnapshot.vaults.map((vault) => vault.targetId),
    vaults,
  };
}

export async function recordEarnDataSnapshot(
  etfId = defaultEtfId,
  mode: IndexWeightMode = "strategy",
  deps: EarnSnapshotDeps = {}
): Promise<EarnDataSnapshot> {
  const snapshot = await buildEarnDataSnapshot(etfId, mode, deps);
  await appendEarnDataSnapshot(snapshot, deps.store);
  return snapshot;
}

export function startEarnSnapshotScheduler(): NodeJS.Timeout | null {
  if (!serverConfig.earnSnapshotEnabled) {
    console.info("LiYield Earn snapshot scheduler disabled");
    return null;
  }

  const etfIds = listEtfs().map((etf) => etf.id);
  const run = async () => {
    for (const etfId of etfIds) {
      try {
        const snapshot = await recordEarnDataSnapshot(etfId, "strategy");
        console.info(
          `Recorded Earn data snapshot for ${etfId} at ${snapshot.computedAt} (vaults=${snapshot.vaults.length})`
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Earn snapshot failed for ETF ${etfId}: ${message}`);
      }
    }
  };

  const timeout = setTimeout(() => {
    void run();
  }, serverConfig.earnSnapshotInitialDelayMs);

  const interval = setInterval(() => {
    void run();
  }, serverConfig.earnSnapshotIntervalMs);

  console.info(
    `LiYield Earn snapshot scheduler enabled: interval=${serverConfig.earnSnapshotIntervalMs}ms initialDelay=${serverConfig.earnSnapshotInitialDelayMs}ms`
  );

  void timeout;
  return interval;
}

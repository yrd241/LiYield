import { defaultEtfId, serverConfig } from "../config.js";
import type { EarnDataSnapshot, IndexSnapshot, IndexWeightMode, WeightedVault } from "../types.js";
import { listEtfs } from "./etfRegistry.js";
import { buildIndexSnapshot, buildTargetCatalog } from "./indexEngine.js";
import { appendEarnDataSnapshot, readLatestEarnDataSnapshot, type EarnSnapshotStoreOptions } from "./earnSnapshotStore.js";
import { readLastSnapshot } from "./snapshotFile.js";
import type { SqliteStoreOptions } from "./sqlite.js";

export type EarnSnapshotDeps = {
  indexSnapshotBuilder?: (cacheTtlMs: number, mode: IndexWeightMode, etfId: string) => Promise<IndexSnapshot>;
  targetCatalogBuilder?: (cacheTtlMs: number, etfId: string) => Promise<WeightedVault[]>;
  store?: EarnSnapshotStoreOptions;
  snapshotStore?: SqliteStoreOptions;
};

export function createEarnDataSnapshot(
  indexSnapshot: IndexSnapshot,
  vaults: WeightedVault[]
): EarnDataSnapshot {
  return {
    snapshotId: `earn:${indexSnapshot.etf.id}:${indexSnapshot.computedAt}`,
    computedAt: indexSnapshot.computedAt,
    etfId: indexSnapshot.etf.id,
    mode: indexSnapshot.mode,
    strategyId: indexSnapshot.strategy.id,
    selectedTargetIds: indexSnapshot.vaults.map((vault) => vault.targetId),
    vaults,
  };
}

export async function buildEarnDataSnapshot(
  etfId = defaultEtfId,
  mode: IndexWeightMode = "strategy",
  deps: EarnSnapshotDeps = {}
): Promise<EarnDataSnapshot> {
  const indexSnapshot = await (deps.indexSnapshotBuilder ?? buildIndexSnapshot)(serverConfig.lifiCacheTtlMs, mode, etfId);
  const vaults = await (deps.targetCatalogBuilder ?? buildTargetCatalog)(serverConfig.lifiCacheTtlMs, etfId);

  return createEarnDataSnapshot(indexSnapshot, vaults);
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

export async function recordPersistedEarnDataSnapshot(
  etfId = defaultEtfId,
  deps: EarnSnapshotDeps = {}
): Promise<EarnDataSnapshot | null> {
  const snapshot = await readLastSnapshot(etfId, deps.snapshotStore);
  if (!snapshot) return null;

  const existing = await readLatestEarnDataSnapshot(etfId, deps.store);
  if (existing?.computedAt === snapshot.computedAt) {
    return existing;
  }

  const materialized = createEarnDataSnapshot(snapshot, snapshot.vaults);
  await appendEarnDataSnapshot(materialized, deps.store);
  return materialized;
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
        const snapshot = await recordPersistedEarnDataSnapshot(etfId);
        if (!snapshot) continue;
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

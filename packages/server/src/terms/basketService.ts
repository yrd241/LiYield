import { defaultEtfId } from "../config.js";
import { readLatestEarnDataSnapshot, type EarnSnapshotStoreOptions } from "../services/earnSnapshotStore.js";
import { readLastSnapshot } from "../services/snapshotFile.js";
import type { SqliteStoreOptions } from "../services/sqlite.js";
import type { IndexWeightMode, ManagedTermBasket, WeightedVault } from "../types.js";
import {
  readManagedTermBasket,
  upsertManagedTermBasket,
  type TermBasketStoreOptions,
} from "./basketStore.js";

type TermBasketDeps = {
  now?: () => Date;
  snapshotStore?: SqliteStoreOptions;
  earnSnapshotStore?: EarnSnapshotStoreOptions;
  basketStore?: TermBasketStoreOptions;
};

function sortVaults(vaults: readonly WeightedVault[]): WeightedVault[] {
  return vaults
    .slice()
    .sort((a, b) => a.rank7d - b.rank7d || b.weightBps - a.weightBps || a.targetId.localeCompare(b.targetId));
}

function materializeCandidateVaults(
  snapshotVaults: readonly WeightedVault[],
  earnVaults: readonly WeightedVault[]
): WeightedVault[] {
  const selectedById = new Map(snapshotVaults.map((vault) => [vault.targetId, vault]));
  const sourceVaults = earnVaults.length > 0 ? earnVaults : snapshotVaults;

  return sortVaults(
    sourceVaults.map((vault) => {
      const selected = selectedById.get(vault.targetId);
      return selected
        ? {
            ...vault,
            weightBps: selected.weightBps,
            selectedByStrategy: true,
          }
        : {
            ...vault,
            weightBps: 0,
            selectedByStrategy: false,
          };
    })
  );
}

function selectedVaultsFromSnapshot(snapshotVaults: readonly WeightedVault[]): WeightedVault[] {
  return sortVaults(snapshotVaults.filter((vault) => vault.selectedByStrategy && vault.weightBps > 0));
}

export async function captureManagedTermBasket(
  termId: string,
  etfId = defaultEtfId,
  deps: TermBasketDeps = {}
): Promise<ManagedTermBasket> {
  const now = deps.now?.() ?? new Date();
  const snapshot = await readLastSnapshot(etfId, deps.snapshotStore);
  if (!snapshot) {
    throw new Error(`cannot capture term basket for ${termId}: no persisted strategy snapshot found`);
  }

  const earnSnapshot = await readLatestEarnDataSnapshot(etfId, deps.earnSnapshotStore);
  const candidateVaults =
    earnSnapshot && earnSnapshot.computedAt === snapshot.computedAt
      ? materializeCandidateVaults(snapshot.vaults, earnSnapshot.vaults)
      : materializeCandidateVaults(snapshot.vaults, []);
  const selectedVaults = selectedVaultsFromSnapshot(snapshot.vaults);

  return upsertManagedTermBasket(
    {
      termId,
      etfId,
      mode: snapshot.mode as IndexWeightMode,
      capturedAt: now.toISOString(),
      snapshotComputedAt: snapshot.computedAt,
      earnSnapshotComputedAt: earnSnapshot?.computedAt ?? null,
      candidateVaults,
      selectedVaults,
      source: "persisted-snapshot",
    },
    deps.basketStore
  );
}

export async function ensureManagedTermBasket(
  termId: string,
  etfId = defaultEtfId,
  deps: TermBasketDeps = {}
): Promise<ManagedTermBasket> {
  const existing = await readManagedTermBasket(termId, deps.basketStore);
  if (existing) return existing;
  return captureManagedTermBasket(termId, etfId, deps);
}

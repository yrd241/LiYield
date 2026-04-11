import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { serverConfig } from "../config.js";
import type { EarnDataSnapshot } from "../types.js";
import { dataPath } from "./dataDir.js";

export type EarnSnapshotStoreOptions = {
  filePath?: string;
  maxSnapshotsPerEtf?: number;
};

type EarnSnapshotsFile = {
  snapshots: EarnDataSnapshot[];
};

function storePath(options: EarnSnapshotStoreOptions = {}): string {
  return options.filePath ?? dataPath("earn-snapshots.json");
}

async function readFileState(options: EarnSnapshotStoreOptions = {}): Promise<EarnSnapshotsFile> {
  try {
    const raw = await readFile(storePath(options), "utf8");
    return JSON.parse(raw) as EarnSnapshotsFile;
  } catch {
    return { snapshots: [] };
  }
}

function trimSnapshots(state: EarnSnapshotsFile, etfId: string, maxSnapshotsPerEtf: number): EarnSnapshotsFile {
  if (maxSnapshotsPerEtf <= 0) return state;

  const etfSnapshots = state.snapshots.filter((snapshot) => snapshot.etfId === etfId);
  if (etfSnapshots.length <= maxSnapshotsPerEtf) return state;

  const dropCount = etfSnapshots.length - maxSnapshotsPerEtf;
  const snapshotIdsToDrop = new Set(etfSnapshots.slice(0, dropCount).map((snapshot) => snapshot.snapshotId));
  return {
    snapshots: state.snapshots.filter((snapshot) => !snapshotIdsToDrop.has(snapshot.snapshotId)),
  };
}

async function writeFileState(state: EarnSnapshotsFile, options: EarnSnapshotStoreOptions = {}): Promise<void> {
  const filePath = storePath(options);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(state, null, 2), "utf8");
}

export async function appendEarnDataSnapshot(
  snapshot: EarnDataSnapshot,
  options: EarnSnapshotStoreOptions = {}
): Promise<EarnDataSnapshot> {
  const state = await readFileState(options);
  state.snapshots.push(snapshot);
  const trimmed = trimSnapshots(state, snapshot.etfId, options.maxSnapshotsPerEtf ?? serverConfig.earnSnapshotHistoryLimit);
  await writeFileState(trimmed, options);
  return snapshot;
}

export async function readEarnDataSnapshots(
  input: { etfId?: string; targetId?: string; limit?: number } = {},
  options: EarnSnapshotStoreOptions = {}
): Promise<EarnDataSnapshot[]> {
  const state = await readFileState(options);
  const filtered = state.snapshots.filter((snapshot) => {
    if (input.etfId && snapshot.etfId !== input.etfId) return false;
    if (input.targetId && !snapshot.vaults.some((vault) => vault.targetId === input.targetId)) return false;
    return true;
  });
  const newestFirst = filtered.slice().reverse();
  if (!input.limit || input.limit <= 0) return newestFirst;
  return newestFirst.slice(0, input.limit);
}

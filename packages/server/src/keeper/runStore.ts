import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { dataPath } from "../services/dataDir.js";
import type { KeeperExecutionRun } from "./execution.js";

export type KeeperRunStoreOptions = {
  filePath?: string;
};

type KeeperRunsFile = {
  runs: KeeperExecutionRun[];
};

function storePath(options: KeeperRunStoreOptions = {}): string {
  return options.filePath ?? dataPath("keeper-runs.json");
}

async function readFileState(options: KeeperRunStoreOptions = {}): Promise<KeeperRunsFile> {
  try {
    const raw = await readFile(storePath(options), "utf8");
    return JSON.parse(raw) as KeeperRunsFile;
  } catch {
    return { runs: [] };
  }
}

async function writeFileState(state: KeeperRunsFile, options: KeeperRunStoreOptions = {}): Promise<void> {
  const filePath = storePath(options);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(state, null, 2), "utf8");
}

export async function appendKeeperExecutionRun(
  run: KeeperExecutionRun,
  options: KeeperRunStoreOptions = {}
): Promise<KeeperExecutionRun> {
  const state = await readFileState(options);
  state.runs.push(run);
  await writeFileState(state, options);
  return run;
}

export async function upsertKeeperExecutionRun(
  run: KeeperExecutionRun,
  options: KeeperRunStoreOptions = {}
): Promise<KeeperExecutionRun> {
  const state = await readFileState(options);
  const index = state.runs.findIndex((stored) => stored.runId === run.runId);
  if (index >= 0) {
    state.runs[index] = run;
  } else {
    state.runs.push(run);
  }
  await writeFileState(state, options);
  return run;
}

export async function readKeeperExecutionRuns(
  input: { etfId?: string; limit?: number } = {},
  options: KeeperRunStoreOptions = {}
): Promise<KeeperExecutionRun[]> {
  const state = await readFileState(options);
  const filtered = input.etfId ? state.runs.filter((run) => run.etfId === input.etfId) : state.runs;
  const newestFirst = filtered.slice().reverse();
  if (!input.limit || input.limit <= 0) return newestFirst;
  return newestFirst.slice(0, input.limit);
}

export async function getKeeperExecutionRun(
  runId: string,
  options: KeeperRunStoreOptions = {}
): Promise<KeeperExecutionRun | null> {
  const state = await readFileState(options);
  return state.runs.find((run) => run.runId === runId) ?? null;
}

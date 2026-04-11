import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { dataPath } from "../services/dataDir.js";

export type TermStoreOptions = {
  filePath?: string;
};

export type ManagedTermRecord = {
  termId: string;
  sequence: number;
  durationDays: number;
  baseRateBps: number;
  rateScalarBps: number;
  startsAt: string;
  maturityAt: string;
  createdAt: string;
  source: "bootstrap" | "scheduler" | "manual";
  configuredOnchainAt?: string;
  configureTxHash?: string;
};

type TermStoreFile = {
  terms: ManagedTermRecord[];
};

function storePath(options: TermStoreOptions = {}): string {
  return options.filePath ?? dataPath("terms.json");
}

async function readState(options: TermStoreOptions = {}): Promise<TermStoreFile> {
  try {
    const raw = await readFile(storePath(options), "utf8");
    return JSON.parse(raw) as TermStoreFile;
  } catch {
    return { terms: [] };
  }
}

async function writeState(state: TermStoreFile, options: TermStoreOptions = {}): Promise<void> {
  const filePath = storePath(options);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(state, null, 2), "utf8");
}

export async function readManagedTerms(options: TermStoreOptions = {}): Promise<ManagedTermRecord[]> {
  const state = await readState(options);
  return state.terms.slice().sort((a, b) => a.sequence - b.sequence);
}

export async function upsertManagedTerm(
  record: ManagedTermRecord,
  options: TermStoreOptions = {}
): Promise<ManagedTermRecord> {
  const state = await readState(options);
  const index = state.terms.findIndex((term) => term.termId === record.termId);
  if (index >= 0) {
    state.terms[index] = record;
  } else {
    state.terms.push(record);
  }
  state.terms.sort((a, b) => a.sequence - b.sequence);
  await writeState(state, options);
  return record;
}

export async function replaceManagedTerms(
  records: ManagedTermRecord[],
  options: TermStoreOptions = {}
): Promise<ManagedTermRecord[]> {
  const sorted = records.slice().sort((a, b) => a.sequence - b.sequence);
  await writeState({ terms: sorted }, options);
  return sorted;
}

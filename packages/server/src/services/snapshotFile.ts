import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { defaultEtfId } from "../config.js";
import type { EtfPricePoint, IndexSnapshot } from "../types.js";
import { serverDataDir } from "./dataDir.js";

function snapshotPath(etfId: string): string {
  return join(serverDataDir, `${etfId}-snapshot.json`);
}

function priceHistoryPath(etfId: string): string {
  return join(serverDataDir, `${etfId}-price-history.json`);
}

export async function readLastSnapshot(etfId = defaultEtfId): Promise<IndexSnapshot | null> {
  try {
    const raw = await readFile(snapshotPath(etfId), "utf8");
    return JSON.parse(raw) as IndexSnapshot;
  } catch {
    return null;
  }
}

export async function writeSnapshot(snap: IndexSnapshot): Promise<void> {
  await mkdir(serverDataDir, { recursive: true });
  await writeFile(snapshotPath(snap.etf.id), JSON.stringify(snap, null, 2), "utf8");
}

export async function readPriceHistory(etfId = defaultEtfId): Promise<EtfPricePoint[]> {
  try {
    const raw = await readFile(priceHistoryPath(etfId), "utf8");
    return JSON.parse(raw) as EtfPricePoint[];
  } catch {
    return [];
  }
}

export async function appendPriceHistory(point: EtfPricePoint): Promise<void> {
  await mkdir(serverDataDir, { recursive: true });
  const existing = await readPriceHistory(point.etfId);
  existing.push(point);
  await writeFile(priceHistoryPath(point.etfId), JSON.stringify(existing, null, 2), "utf8");
}

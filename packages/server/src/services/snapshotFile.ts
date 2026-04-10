import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { IndexSnapshot } from "../types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, "..", "..", "data");
const snapshotPath = join(dataDir, "index-snapshot.json");

export async function readLastSnapshot(): Promise<IndexSnapshot | null> {
  try {
    const raw = await readFile(snapshotPath, "utf8");
    return JSON.parse(raw) as IndexSnapshot;
  } catch {
    return null;
  }
}

export async function writeSnapshot(snap: IndexSnapshot): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  await writeFile(snapshotPath, JSON.stringify(snap, null, 2), "utf8");
}

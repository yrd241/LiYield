import { serverConfig } from "../config.js";
import type { EarnDataSnapshot } from "../types.js";
import { type SqliteStoreOptions, withSqlite } from "./sqlite.js";

export type EarnSnapshotStoreOptions = SqliteStoreOptions & {
  maxSnapshotsPerEtf?: number;
};

function initEarnSnapshotTable(options: EarnSnapshotStoreOptions = {}): void {
  withSqlite((db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS earn_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        etf_id TEXT NOT NULL,
        computed_at TEXT NOT NULL,
        payload TEXT NOT NULL
      )
    `);
  }, options);
}

export async function appendEarnDataSnapshot(
  snapshot: EarnDataSnapshot,
  options: EarnSnapshotStoreOptions = {}
): Promise<EarnDataSnapshot> {
  initEarnSnapshotTable(options);
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO earn_snapshots (snapshot_id, etf_id, computed_at, payload)
        VALUES (?, ?, ?, ?)
      `
    ).run(snapshot.snapshotId, snapshot.etfId, snapshot.computedAt, JSON.stringify(snapshot));

    const maxSnapshotsPerEtf = options.maxSnapshotsPerEtf ?? serverConfig.earnSnapshotHistoryLimit;
    if (maxSnapshotsPerEtf > 0) {
      db.prepare(
        `
          DELETE FROM earn_snapshots
          WHERE etf_id = ?
            AND snapshot_id NOT IN (
              SELECT snapshot_id
              FROM earn_snapshots
              WHERE etf_id = ?
              ORDER BY computed_at DESC, rowid DESC
              LIMIT ?
            )
        `
      ).run(snapshot.etfId, snapshot.etfId, maxSnapshotsPerEtf);
    }
  }, options);
  return snapshot;
}

export async function readEarnDataSnapshots(
  input: { etfId?: string; targetId?: string; limit?: number } = {},
  options: EarnSnapshotStoreOptions = {}
): Promise<EarnDataSnapshot[]> {
  initEarnSnapshotTable(options);
  return withSqlite((db) => {
    const where = input.etfId ? "WHERE etf_id = ?" : "";
    const sqlLimit = !input.targetId && input.limit && input.limit > 0 ? "LIMIT ?" : "";
    const stmt = db.prepare(
      `
        SELECT payload
        FROM earn_snapshots
        ${where}
        ORDER BY computed_at DESC, rowid DESC
        ${sqlLimit}
      `
    );
    const rows = input.etfId
      ? !input.targetId && input.limit && input.limit > 0
        ? stmt.all(input.etfId, input.limit)
        : stmt.all(input.etfId)
      : !input.targetId && input.limit && input.limit > 0
        ? stmt.all(input.limit)
        : stmt.all();

    const filtered = rows
      .map((row) => JSON.parse(String(row.payload)) as EarnDataSnapshot)
      .filter((snapshot) => {
        if (input.targetId && !snapshot.vaults.some((vault) => vault.targetId === input.targetId)) return false;
        return true;
      });

    if (!input.limit || input.limit <= 0) return filtered;
    return filtered.slice(0, input.limit);
  }, options);
}

export async function readLatestEarnDataSnapshot(
  etfId: string,
  options: EarnSnapshotStoreOptions = {}
): Promise<EarnDataSnapshot | null> {
  const [latest] = await readEarnDataSnapshots({ etfId, limit: 1 }, options);
  return latest ?? null;
}

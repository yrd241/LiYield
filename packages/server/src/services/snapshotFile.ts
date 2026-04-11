import { defaultEtfId } from "../config.js";
import type { EtfPricePoint, IndexSnapshot } from "../types.js";
import { type SqliteStoreOptions, withSqlite } from "./sqlite.js";

function initSnapshotTables(options: SqliteStoreOptions = {}): void {
  withSqlite((db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS latest_snapshots (
        etf_id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS price_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        etf_id TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        payload TEXT NOT NULL
      );
    `);
  }, options);
}

export async function readLastSnapshot(
  etfId = defaultEtfId,
  options: SqliteStoreOptions = {}
): Promise<IndexSnapshot | null> {
  initSnapshotTables(options);
  return withSqlite((db) => {
    const row = db.prepare("SELECT payload FROM latest_snapshots WHERE etf_id = ?").get(etfId);
    if (!row) return null;
    return JSON.parse(String(row.payload)) as IndexSnapshot;
  }, options);
}

export async function writeSnapshot(snap: IndexSnapshot, options: SqliteStoreOptions = {}): Promise<void> {
  initSnapshotTables(options);
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO latest_snapshots (etf_id, updated_at, payload)
        VALUES (?, ?, ?)
        ON CONFLICT(etf_id) DO UPDATE SET
          updated_at = excluded.updated_at,
          payload = excluded.payload
      `
    ).run(snap.etf.id, snap.computedAt, JSON.stringify(snap));
  }, options);
}

export async function readPriceHistory(
  etfId = defaultEtfId,
  options: SqliteStoreOptions = {}
): Promise<EtfPricePoint[]> {
  initSnapshotTables(options);
  return withSqlite((db) => {
    const rows = db
      .prepare("SELECT payload FROM price_history WHERE etf_id = ? ORDER BY timestamp ASC, id ASC")
      .all(etfId);
    return rows.map((row) => JSON.parse(String(row.payload)) as EtfPricePoint);
  }, options);
}

export async function appendPriceHistory(point: EtfPricePoint, options: SqliteStoreOptions = {}): Promise<void> {
  initSnapshotTables(options);
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO price_history (etf_id, timestamp, payload)
        VALUES (?, ?, ?)
      `
    ).run(point.etfId, point.timestamp, JSON.stringify(point));
  }, options);
}

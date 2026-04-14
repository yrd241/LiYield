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

export async function clearSnapshotsAndPrices(
  etfId = defaultEtfId,
  options: SqliteStoreOptions = {}
): Promise<{ deletedLatest: number; deletedHistory: number }> {
  initSnapshotTables(options);
  return withSqlite((db) => {
    const latest = db.prepare("DELETE FROM latest_snapshots WHERE etf_id = ?").run(etfId);
    const history = db.prepare("DELETE FROM price_history WHERE etf_id = ?").run(etfId);
    return {
      deletedLatest: Number(latest.changes ?? 0),
      deletedHistory: Number(history.changes ?? 0),
    };
  }, options);
}

export async function clearAllLocalEtfState(
  etfId = defaultEtfId,
  options: SqliteStoreOptions = {}
): Promise<{
  deletedLatestSnapshots: number;
  deletedPriceHistory: number;
  deletedKeeperRuns: number;
  deletedEarnSnapshots: number;
  deletedOracleMarketStates: number;
  deletedManagedTermBaskets: number;
}> {
  initSnapshotTables(options);
  return withSqlite((db) => {
    // Ensure other modules' tables exist if they've been used already.
    db.exec(`
      CREATE TABLE IF NOT EXISTS keeper_runs (
        run_id TEXT PRIMARY KEY,
        etf_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS earn_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        etf_id TEXT NOT NULL,
        computed_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS oracle_market_states (
        state_id TEXT PRIMARY KEY,
        etf_id TEXT NOT NULL,
        term_id TEXT NOT NULL,
        computed_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS managed_term_baskets (
        term_id TEXT PRIMARY KEY,
        etf_id TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
    `);

    const latest = db.prepare("DELETE FROM latest_snapshots WHERE etf_id = ?").run(etfId);
    const history = db.prepare("DELETE FROM price_history WHERE etf_id = ?").run(etfId);
    const keeperRuns = db.prepare("DELETE FROM keeper_runs WHERE etf_id = ?").run(etfId);
    const earnSnapshots = db.prepare("DELETE FROM earn_snapshots WHERE etf_id = ?").run(etfId);
    const oracleMarketStates = db.prepare("DELETE FROM oracle_market_states WHERE etf_id = ?").run(etfId);
    const termBaskets = db.prepare("DELETE FROM managed_term_baskets WHERE etf_id = ?").run(etfId);

    return {
      deletedLatestSnapshots: Number(latest.changes ?? 0),
      deletedPriceHistory: Number(history.changes ?? 0),
      deletedKeeperRuns: Number(keeperRuns.changes ?? 0),
      deletedEarnSnapshots: Number(earnSnapshots.changes ?? 0),
      deletedOracleMarketStates: Number(oracleMarketStates.changes ?? 0),
      deletedManagedTermBaskets: Number(termBaskets.changes ?? 0),
    };
  }, options);
}

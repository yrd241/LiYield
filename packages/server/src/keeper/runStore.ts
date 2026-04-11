import { type SqliteStoreOptions, withSqlite } from "../services/sqlite.js";
import type { KeeperExecutionRun } from "./execution.js";

export type KeeperRunStoreOptions = SqliteStoreOptions;

function initKeeperRunTable(options: KeeperRunStoreOptions = {}): void {
  withSqlite((db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS keeper_runs (
        run_id TEXT PRIMARY KEY,
        etf_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        payload TEXT NOT NULL
      )
    `);
  }, options);
}

export async function appendKeeperExecutionRun(
  run: KeeperExecutionRun,
  options: KeeperRunStoreOptions = {}
): Promise<KeeperExecutionRun> {
  initKeeperRunTable(options);
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO keeper_runs (run_id, etf_id, started_at, payload)
        VALUES (?, ?, ?, ?)
      `
    ).run(run.runId, run.etfId, run.startedAt, JSON.stringify(run));
  }, options);
  return run;
}

export async function upsertKeeperExecutionRun(
  run: KeeperExecutionRun,
  options: KeeperRunStoreOptions = {}
): Promise<KeeperExecutionRun> {
  initKeeperRunTable(options);
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO keeper_runs (run_id, etf_id, started_at, payload)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          etf_id = excluded.etf_id,
          started_at = excluded.started_at,
          payload = excluded.payload
      `
    ).run(run.runId, run.etfId, run.startedAt, JSON.stringify(run));
  }, options);
  return run;
}

export async function readKeeperExecutionRuns(
  input: { etfId?: string; limit?: number } = {},
  options: KeeperRunStoreOptions = {}
): Promise<KeeperExecutionRun[]> {
  initKeeperRunTable(options);
  return withSqlite((db) => {
    const where = input.etfId ? "WHERE etf_id = ?" : "";
    const limit = input.limit && input.limit > 0 ? "LIMIT ?" : "";
    const stmt = db.prepare(
      `
        SELECT payload
        FROM keeper_runs
        ${where}
        ORDER BY started_at DESC, rowid DESC
        ${limit}
      `
    );
    const rows = input.etfId
      ? input.limit && input.limit > 0
        ? stmt.all(input.etfId, input.limit)
        : stmt.all(input.etfId)
      : input.limit && input.limit > 0
        ? stmt.all(input.limit)
        : stmt.all();
    return rows.map((row) => JSON.parse(String(row.payload)) as KeeperExecutionRun);
  }, options);
}

export async function getKeeperExecutionRun(
  runId: string,
  options: KeeperRunStoreOptions = {}
): Promise<KeeperExecutionRun | null> {
  initKeeperRunTable(options);
  return withSqlite((db) => {
    const row = db.prepare("SELECT payload FROM keeper_runs WHERE run_id = ?").get(runId);
    if (!row) return null;
    return JSON.parse(String(row.payload)) as KeeperExecutionRun;
  }, options);
}

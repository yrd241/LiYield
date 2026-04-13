import { type SqliteStoreOptions, withSqlite } from "../services/sqlite.js";
import {
  settlementReportHash,
  valuationReportHash,
  type PublishedReportResult,
  type SettlementReport,
  type ValuationReport,
} from "./reporter.js";
import type { ManagedTermRecord } from "../terms/store.js";
import type { MarketOraclePublishResult, MarketOracleUpdate } from "./market.js";

export type OracleReportStoreOptions = SqliteStoreOptions;

export type StoredValuationReport = {
  reportId: string;
  reportHash: string;
  createdAt: string;
  report: ValuationReport;
  published: PublishedReportResult[];
};

export type StoredSettlementReport = {
  reportId: string;
  reportHash: string;
  createdAt: string;
  report: SettlementReport;
  published: PublishedReportResult | null;
};

export type StoredTermValuationSnapshot = {
  snapshotId: string;
  termId: string;
  termStartsAt: string;
  termMaturityAt: string;
  reportId: string;
  reportHash: string;
  computedAt: string;
  totalValue: string;
  createdAt: string;
};

export type StoredTermSettlementBasis = {
  termId: string;
  termStartsAt: string;
  termMaturityAt: string;
  startReportId: string | null;
  startComputedAt: string | null;
  startValue: string | null;
  endReportId: string | null;
  endComputedAt: string | null;
  endValue: string | null;
  latestReportId: string | null;
  latestComputedAt: string | null;
  latestValue: string | null;
  settlementReportId: string | null;
  settlementRealizedRateBps: number | null;
  settledAt: string | null;
  updatedAt: string;
};

export type StoredMarketOracleState = {
  stateId: string;
  etfId: string;
  termId: string;
  createdAt: string;
  update: MarketOracleUpdate;
  published: MarketOraclePublishResult[];
};

function totalReportValue(report: ValuationReport): string {
  return report.targets.reduce((sum, target) => sum + BigInt(target.value), 0n).toString();
}

function initOracleReportTables(options: OracleReportStoreOptions = {}): void {
  withSqlite((db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS oracle_valuation_reports (
        report_id TEXT PRIMARY KEY,
        report_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        computed_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS oracle_settlement_reports (
        report_id TEXT PRIMARY KEY,
        term_id TEXT NOT NULL,
        report_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS oracle_term_valuation_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        term_id TEXT NOT NULL,
        report_id TEXT NOT NULL,
        computed_at TEXT NOT NULL,
        payload TEXT NOT NULL,
        UNIQUE(term_id, report_id)
      );

      CREATE TABLE IF NOT EXISTS oracle_term_settlement_basis (
        term_id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS oracle_market_states (
        state_id TEXT PRIMARY KEY,
        etf_id TEXT NOT NULL,
        term_id TEXT NOT NULL,
        computed_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
    `);
  }, options);
}

export async function appendValuationReport(
  report: ValuationReport,
  published: PublishedReportResult[] = [],
  options: OracleReportStoreOptions = {}
): Promise<StoredValuationReport> {
  initOracleReportTables(options);
  const reportHash = valuationReportHash(report);
  const stored: StoredValuationReport = {
    reportId: `valuation:${report.computedAt}:${reportHash.slice(2, 10)}`,
    reportHash,
    createdAt: new Date().toISOString(),
    report,
    published,
  };
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO oracle_valuation_reports (report_id, report_hash, created_at, computed_at, payload)
        VALUES (?, ?, ?, ?, ?)
      `
    ).run(stored.reportId, stored.reportHash, stored.createdAt, stored.report.computedAt, JSON.stringify(stored));
  }, options);
  return stored;
}

export async function appendSettlementReport(
  report: SettlementReport,
  published: PublishedReportResult | null = null,
  options: OracleReportStoreOptions = {}
): Promise<StoredSettlementReport> {
  initOracleReportTables(options);
  const reportHash = settlementReportHash(report);
  const stored: StoredSettlementReport = {
    reportId: `settlement:${report.termId}:${reportHash.slice(2, 10)}`,
    reportHash,
    createdAt: new Date().toISOString(),
    report,
    published,
  };
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO oracle_settlement_reports (report_id, term_id, report_hash, created_at, payload)
        VALUES (?, ?, ?, ?, ?)
      `
    ).run(stored.reportId, stored.report.termId, stored.reportHash, stored.createdAt, JSON.stringify(stored));
  }, options);
  return stored;
}

export async function readValuationReports(
  input: { limit?: number } = {},
  options: OracleReportStoreOptions = {}
): Promise<StoredValuationReport[]> {
  initOracleReportTables(options);
  return withSqlite((db) => {
    const limit = input.limit && input.limit > 0 ? "LIMIT ?" : "";
    const stmt = db.prepare(
      `
        SELECT payload
        FROM oracle_valuation_reports
        ORDER BY computed_at DESC, rowid DESC
        ${limit}
      `
    );
    const rows = input.limit && input.limit > 0 ? stmt.all(input.limit) : stmt.all();
    return rows.map((row) => JSON.parse(String(row.payload)) as StoredValuationReport);
  }, options);
}

export async function readSettlementReports(
  input: { termId?: string; limit?: number } = {},
  options: OracleReportStoreOptions = {}
): Promise<StoredSettlementReport[]> {
  initOracleReportTables(options);
  return withSqlite((db) => {
    const where = input.termId ? "WHERE term_id = ?" : "";
    const limit = input.limit && input.limit > 0 ? "LIMIT ?" : "";
    const stmt = db.prepare(
      `
        SELECT payload
        FROM oracle_settlement_reports
        ${where}
        ORDER BY created_at DESC, rowid DESC
        ${limit}
      `
    );
    const rows = input.termId
      ? input.limit && input.limit > 0
        ? stmt.all(input.termId, input.limit)
        : stmt.all(input.termId)
      : input.limit && input.limit > 0
        ? stmt.all(input.limit)
        : stmt.all();
    return rows.map((row) => JSON.parse(String(row.payload)) as StoredSettlementReport);
  }, options);
}

export async function readTermValuationSnapshots(
  input: { termId: string; limit?: number } ,
  options: OracleReportStoreOptions = {}
): Promise<StoredTermValuationSnapshot[]> {
  initOracleReportTables(options);
  return withSqlite((db) => {
    const limit = input.limit && input.limit > 0 ? "LIMIT ?" : "";
    const stmt = db.prepare(
      `
        SELECT payload
        FROM oracle_term_valuation_snapshots
        WHERE term_id = ?
        ORDER BY computed_at ASC, rowid ASC
        ${limit}
      `
    );
    const rows = input.limit && input.limit > 0 ? stmt.all(input.termId, input.limit) : stmt.all(input.termId);
    return rows.map((row) => JSON.parse(String(row.payload)) as StoredTermValuationSnapshot);
  }, options);
}

export async function readTermSettlementBasis(
  termId: string,
  options: OracleReportStoreOptions = {}
): Promise<StoredTermSettlementBasis | null> {
  initOracleReportTables(options);
  return withSqlite((db) => {
    const row = db
      .prepare(
        `
          SELECT payload
          FROM oracle_term_settlement_basis
          WHERE term_id = ?
        `
      )
      .get(termId);
    if (!row) return null;
    return JSON.parse(String(row.payload)) as StoredTermSettlementBasis;
  }, options);
}

export async function upsertTermSettlementBasis(
  basis: StoredTermSettlementBasis,
  options: OracleReportStoreOptions = {}
): Promise<StoredTermSettlementBasis> {
  initOracleReportTables(options);
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO oracle_term_settlement_basis (term_id, updated_at, payload)
        VALUES (?, ?, ?)
        ON CONFLICT(term_id) DO UPDATE SET
          updated_at = excluded.updated_at,
          payload = excluded.payload
      `
    ).run(basis.termId, basis.updatedAt, JSON.stringify(basis));
  }, options);
  return basis;
}

export async function appendTermValuationSnapshot(
  term: Pick<ManagedTermRecord, "termId" | "startsAt" | "maturityAt">,
  storedReport: StoredValuationReport,
  options: OracleReportStoreOptions = {}
): Promise<{ snapshot: StoredTermValuationSnapshot; basis: StoredTermSettlementBasis }> {
  initOracleReportTables(options);
  const totalValue = totalReportValue(storedReport.report);
  const snapshot: StoredTermValuationSnapshot = {
    snapshotId: `term-valuation:${term.termId}:${storedReport.reportId}`,
    termId: term.termId,
    termStartsAt: term.startsAt,
    termMaturityAt: term.maturityAt,
    reportId: storedReport.reportId,
    reportHash: storedReport.reportHash,
    computedAt: storedReport.report.computedAt,
    totalValue,
    createdAt: new Date().toISOString(),
  };

  withSqlite((db) => {
    db.prepare(
      `
        INSERT OR IGNORE INTO oracle_term_valuation_snapshots (snapshot_id, term_id, report_id, computed_at, payload)
        VALUES (?, ?, ?, ?, ?)
      `
    ).run(snapshot.snapshotId, snapshot.termId, snapshot.reportId, snapshot.computedAt, JSON.stringify(snapshot));
  }, options);

  const existing = await readTermSettlementBasis(term.termId, options);
  const basis: StoredTermSettlementBasis = {
    termId: term.termId,
    termStartsAt: term.startsAt,
    termMaturityAt: term.maturityAt,
    startReportId: existing?.startReportId ?? storedReport.reportId,
    startComputedAt: existing?.startComputedAt ?? storedReport.report.computedAt,
    startValue: existing?.startValue ?? totalValue,
    endReportId: existing?.endReportId ?? null,
    endComputedAt: existing?.endComputedAt ?? null,
    endValue: existing?.endValue ?? null,
    latestReportId: storedReport.reportId,
    latestComputedAt: storedReport.report.computedAt,
    latestValue: totalValue,
    settlementReportId: existing?.settlementReportId ?? null,
    settlementRealizedRateBps: existing?.settlementRealizedRateBps ?? null,
    settledAt: existing?.settledAt ?? null,
    updatedAt: new Date().toISOString(),
  };
  await upsertTermSettlementBasis(basis, options);
  return { snapshot, basis };
}

export async function appendMarketOracleState(
  update: MarketOracleUpdate,
  published: StoredMarketOracleState["published"] = [],
  options: OracleReportStoreOptions = {}
): Promise<StoredMarketOracleState> {
  initOracleReportTables(options);
  const stored: StoredMarketOracleState = {
    stateId: `market:${update.termId}:${update.computedAt}`,
    etfId: update.etfId,
    termId: update.termId,
    createdAt: new Date().toISOString(),
    update,
    published,
  };
  withSqlite((db) => {
    db.prepare(
      `
        INSERT INTO oracle_market_states (state_id, etf_id, term_id, computed_at, payload)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(state_id) DO UPDATE SET
          etf_id = excluded.etf_id,
          term_id = excluded.term_id,
          computed_at = excluded.computed_at,
          payload = excluded.payload
      `
    ).run(stored.stateId, stored.etfId, stored.termId, stored.update.computedAt, JSON.stringify(stored));
  }, options);
  return stored;
}

export async function readMarketOracleStates(
  input: { etfId?: string; termId?: string; limit?: number; computedAfter?: string; computedBefore?: string } = {},
  options: OracleReportStoreOptions = {}
): Promise<StoredMarketOracleState[]> {
  initOracleReportTables(options);
  return withSqlite((db) => {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (input.etfId) {
      clauses.push("etf_id = ?");
      params.push(input.etfId);
    }
    if (input.termId) {
      clauses.push("term_id = ?");
      params.push(input.termId);
    }
    if (input.computedAfter) {
      clauses.push("computed_at >= ?");
      params.push(input.computedAfter);
    }
    if (input.computedBefore) {
      clauses.push("computed_at <= ?");
      params.push(input.computedBefore);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = input.limit && input.limit > 0 ? "LIMIT ?" : "";
    if (input.limit && input.limit > 0) {
      params.push(input.limit);
    }
    const rows = db
      .prepare(
        `
          SELECT payload
          FROM oracle_market_states
          ${where}
          ORDER BY computed_at DESC, rowid DESC
          ${limit}
        `
      )
      .all(...params);
    return rows.map((row) => JSON.parse(String(row.payload)) as StoredMarketOracleState);
  }, options);
}

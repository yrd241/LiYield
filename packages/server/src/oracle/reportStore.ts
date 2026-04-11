import { type SqliteStoreOptions, withSqlite } from "../services/sqlite.js";
import {
  settlementReportHash,
  valuationReportHash,
  type PublishedReportResult,
  type SettlementReport,
  type ValuationReport,
} from "./reporter.js";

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

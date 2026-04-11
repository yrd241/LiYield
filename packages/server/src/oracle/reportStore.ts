import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { dataPath } from "../services/dataDir.js";
import {
  settlementReportHash,
  valuationReportHash,
  type PublishedReportResult,
  type SettlementReport,
  type ValuationReport,
} from "./reporter.js";

export type OracleReportStoreOptions = {
  filePath?: string;
};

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

type OracleReportsFile = {
  valuations: StoredValuationReport[];
  settlements: StoredSettlementReport[];
};

function storePath(options: OracleReportStoreOptions = {}): string {
  return options.filePath ?? dataPath("oracle-reports.json");
}

async function readFileState(options: OracleReportStoreOptions = {}): Promise<OracleReportsFile> {
  try {
    const raw = await readFile(storePath(options), "utf8");
    return JSON.parse(raw) as OracleReportsFile;
  } catch {
    return { valuations: [], settlements: [] };
  }
}

async function writeFileState(state: OracleReportsFile, options: OracleReportStoreOptions = {}): Promise<void> {
  const filePath = storePath(options);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(state, null, 2), "utf8");
}

export async function appendValuationReport(
  report: ValuationReport,
  published: PublishedReportResult[] = [],
  options: OracleReportStoreOptions = {}
): Promise<StoredValuationReport> {
  const state = await readFileState(options);
  const reportHash = valuationReportHash(report);
  const stored: StoredValuationReport = {
    reportId: `valuation:${report.computedAt}:${reportHash.slice(2, 10)}`,
    reportHash,
    createdAt: new Date().toISOString(),
    report,
    published,
  };
  state.valuations.push(stored);
  await writeFileState(state, options);
  return stored;
}

export async function appendSettlementReport(
  report: SettlementReport,
  published: PublishedReportResult | null = null,
  options: OracleReportStoreOptions = {}
): Promise<StoredSettlementReport> {
  const state = await readFileState(options);
  const reportHash = settlementReportHash(report);
  const stored: StoredSettlementReport = {
    reportId: `settlement:${report.termId}:${reportHash.slice(2, 10)}`,
    reportHash,
    createdAt: new Date().toISOString(),
    report,
    published,
  };
  state.settlements.push(stored);
  await writeFileState(state, options);
  return stored;
}

export async function readValuationReports(
  input: { limit?: number } = {},
  options: OracleReportStoreOptions = {}
): Promise<StoredValuationReport[]> {
  const state = await readFileState(options);
  const newestFirst = state.valuations.slice().reverse();
  if (!input.limit || input.limit <= 0) return newestFirst;
  return newestFirst.slice(0, input.limit);
}

export async function readSettlementReports(
  input: { termId?: string; limit?: number } = {},
  options: OracleReportStoreOptions = {}
): Promise<StoredSettlementReport[]> {
  const state = await readFileState(options);
  const filtered = input.termId
    ? state.settlements.filter((stored) => stored.report.termId === input.termId)
    : state.settlements;
  const newestFirst = filtered.slice().reverse();
  if (!input.limit || input.limit <= 0) return newestFirst;
  return newestFirst.slice(0, input.limit);
}

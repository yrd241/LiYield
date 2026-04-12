import { createHash } from "node:crypto";

export type ManagedPositionSnapshot = {
  positionId: string;
  targetId: string;
  status: "active" | "closed";
};

export type PositionValueReport = {
  positionId: string;
  targetId: string;
  value: string;
};

export type TargetValueReport = {
  targetId: string;
  value: string;
};

export type ValuationReport = {
  computedAt: string;
  positions: PositionValueReport[];
  targets: TargetValueReport[];
};

export type PositionValueSource = (position: ManagedPositionSnapshot) => Promise<bigint>;

export type VaultOraclePublisher = {
  reportPositionValue?: (report: PositionValueReport) => Promise<{ txHash?: string }>;
  reportTargetValue?: (report: TargetValueReport) => Promise<{ txHash?: string }>;
};

export type PublishedReportResult = {
  kind: "position" | "target" | "settlement";
  id: string;
  value: string;
  status: "published" | "failed";
  txHash?: string;
  error?: string;
};

export type SettlementRateInput = {
  startValue: string;
  endValue: string;
  netFlows?: string;
  clampNegativeToZero?: boolean;
  termStartsAt?: string;
  termMaturityAt?: string;
};

export type SettlementReport = {
  termId: string;
  realizedRateBps: number;
  termRateBps: number;
  annualizationDurationDays: number | null;
  startValue: string;
  endValue: string;
  netFlows: string;
};

export type SettlementPublisher = (report: SettlementReport) => Promise<{ txHash?: string }>;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_YEAR = 365 * MS_PER_DAY;

function hashJson(value: unknown): string {
  return `0x${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

export function valuationReportHash(report: ValuationReport): string {
  return hashJson(report);
}

export function settlementReportHash(report: SettlementReport): string {
  return hashJson(report);
}

export function buildValuationReport(
  positions: readonly PositionValueReport[],
  now: Date = new Date()
): ValuationReport {
  const targetTotals = new Map<string, bigint>();

  for (const position of positions) {
    const value = BigInt(position.value);
    targetTotals.set(position.targetId, (targetTotals.get(position.targetId) ?? 0n) + value);
  }

  return {
    computedAt: now.toISOString(),
    positions: positions.map((position) => ({ ...position })),
    targets: Array.from(targetTotals.entries()).map(([targetId, value]) => ({
      targetId,
      value: value.toString(),
    })),
  };
}

export async function collectValuationReport(
  positions: readonly ManagedPositionSnapshot[],
  source: PositionValueSource,
  now: Date = new Date()
): Promise<ValuationReport> {
  const activePositions = positions.filter((position) => position.status === "active");
  const reports = await Promise.all(
    activePositions.map(async (position) => ({
      positionId: position.positionId,
      targetId: position.targetId,
      value: (await source(position)).toString(),
    }))
  );
  return buildValuationReport(reports, now);
}

export async function publishPositionValuations(
  report: ValuationReport,
  publisher: VaultOraclePublisher
): Promise<PublishedReportResult[]> {
  if (!publisher.reportPositionValue) {
    return report.positions.map((position) => ({
      kind: "position",
      id: position.positionId,
      value: position.value,
      status: "failed",
      error: "position valuation publisher not configured",
    }));
  }

  const results: PublishedReportResult[] = [];
  for (const position of report.positions) {
    try {
      const result = await publisher.reportPositionValue?.(position);
      results.push({
        kind: "position",
        id: position.positionId,
        value: position.value,
        status: "published",
        txHash: result?.txHash,
      } satisfies PublishedReportResult);
    } catch (error) {
      results.push({
        kind: "position",
        id: position.positionId,
        value: position.value,
        status: "failed",
        error: error instanceof Error ? error.message : "unknown position valuation publish error",
      } satisfies PublishedReportResult);
    }
  }
  return results;
}

export async function publishTargetValuations(
  report: ValuationReport,
  publisher: VaultOraclePublisher
): Promise<PublishedReportResult[]> {
  if (!publisher.reportTargetValue) {
    return report.targets.map((target) => ({
      kind: "target",
      id: target.targetId,
      value: target.value,
      status: "failed",
      error: "target valuation publisher not configured",
    }));
  }

  const results: PublishedReportResult[] = [];
  for (const target of report.targets) {
    try {
      const result = await publisher.reportTargetValue?.(target);
      results.push({
        kind: "target",
        id: target.targetId,
        value: target.value,
        status: "published",
        txHash: result?.txHash,
      } satisfies PublishedReportResult);
    } catch (error) {
      results.push({
        kind: "target",
        id: target.targetId,
        value: target.value,
        status: "failed",
        error: error instanceof Error ? error.message : "unknown target valuation publish error",
      } satisfies PublishedReportResult);
    }
  }
  return results;
}

export function computeRealizedRateBps(input: SettlementRateInput): number {
  const startValue = BigInt(input.startValue);
  if (startValue <= 0n) {
    throw new Error("startValue must be positive");
  }

  const endValue = BigInt(input.endValue);
  const netFlows = BigInt(input.netFlows ?? "0");
  const pnl = endValue - startValue - netFlows;
  if (pnl < 0n && input.clampNegativeToZero !== false) {
    return 0;
  }

  const bps = (pnl * 10_000n) / startValue;
  const value = Number(bps);
  if (!Number.isSafeInteger(value)) {
    throw new Error("realizedRateBps exceeds safe integer range");
  }
  return value;
}

function resolveAnnualizationDurationMs(input: SettlementRateInput): number | null {
  if (!input.termStartsAt || !input.termMaturityAt) {
    return null;
  }
  const startMs = new Date(input.termStartsAt).getTime();
  const endMs = new Date(input.termMaturityAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  return endMs - startMs;
}

export function annualizeRateBps(rateBps: number, durationMs: number): number {
  if (!Number.isFinite(rateBps)) {
    throw new Error(`rateBps must be finite: ${rateBps}`);
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error(`durationMs must be positive: ${durationMs}`);
  }

  const annualized = (BigInt(rateBps) * BigInt(MS_PER_YEAR)) / BigInt(Math.trunc(durationMs));
  const value = Number(annualized);
  if (!Number.isSafeInteger(value)) {
    throw new Error("annualizedRateBps exceeds safe integer range");
  }
  return value;
}

export function annualizedRateBpsFromApyPercent(apyPercent: number, durationMs: number): number {
  if (!Number.isFinite(apyPercent)) {
    throw new Error(`apyPercent must be finite: ${apyPercent}`);
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error(`durationMs must be positive: ${durationMs}`);
  }

  const termYears = durationMs / MS_PER_YEAR;
  const termReturn = Math.pow(1 + apyPercent / 100, termYears) - 1;
  const annualizedApr = termReturn / termYears;
  return Math.max(0, Math.round(annualizedApr * 10_000));
}

export function buildSettlementReport(termId: string, input: SettlementRateInput): SettlementReport {
  const termRateBps = computeRealizedRateBps(input);
  const annualizationDurationMs = resolveAnnualizationDurationMs(input);
  return {
    termId,
    realizedRateBps: annualizationDurationMs === null ? termRateBps : annualizeRateBps(termRateBps, annualizationDurationMs),
    termRateBps,
    annualizationDurationDays: annualizationDurationMs === null ? null : annualizationDurationMs / MS_PER_DAY,
    startValue: input.startValue,
    endValue: input.endValue,
    netFlows: input.netFlows ?? "0",
  };
}

export async function publishSettlementReport(
  report: SettlementReport,
  publisher?: SettlementPublisher
): Promise<PublishedReportResult> {
  if (!publisher) {
    return {
      kind: "settlement",
      id: report.termId,
      value: String(report.realizedRateBps),
      status: "failed",
      error: "settlement publisher not configured",
    };
  }

  try {
    const result = await publisher(report);
    return {
      kind: "settlement",
      id: report.termId,
      value: String(report.realizedRateBps),
      status: "published",
      txHash: result.txHash,
    };
  } catch (error) {
    return {
      kind: "settlement",
      id: report.termId,
      value: String(report.realizedRateBps),
      status: "failed",
      error: error instanceof Error ? error.message : "unknown settlement publish error",
    };
  }
}

import { parseUnits } from "viem";

import { defaultEtfId, serverConfig } from "../config.js";
import { getEtfConfig, getStrategyConfig, getTargetById, resolveCandidateTargets } from "../services/etfRegistry.js";
import { fetchEarnPortfolioPositions } from "../services/earn.js";
import {
  appendSettlementReport,
  appendTermValuationSnapshot,
  appendValuationReport,
  readMarketOracleStates,
  readTermSettlementBasis,
  readTermValuationSnapshots,
  readValuationReports,
  upsertTermSettlementBasis,
  type OracleReportStoreOptions,
  type StoredValuationReport,
} from "./reportStore.js";
import {
  buildSettlementReport,
  buildValuationReport,
  publishPositionValuations,
  publishSettlementReport,
  publishTargetValuations,
  type PublishedReportResult,
  type PositionValueReport,
  type SettlementPublisher,
  type ValuationReport,
  type VaultOraclePublisher,
} from "./reporter.js";
import { oraclePortfolioOwner } from "./onchain.js";
import {
  readVaultAssetDecimals,
  readManagedPositionsByTarget,
  type VaultManagedPosition,
  type YieldSwapPositionSnapshot,
} from "../keeper/onchain.js";
import { listManagedTermsWithStatus, resolveSettlementTerm } from "../terms/service.js";
import type { TermStoreOptions } from "../terms/store.js";

export type OracleValuationDeps = {
  now?: () => Date;
  portfolioFetcher?: typeof fetchEarnPortfolioPositions;
  managedPositionsReader?: typeof readManagedPositionsByTarget;
  portfolioOwner?: () => string;
  publisher?: VaultOraclePublisher;
  reportStore?: OracleReportStoreOptions;
  termStore?: TermStoreOptions;
};

export type OracleSettlementDeps = {
  now?: () => Date;
  publisher?: SettlementPublisher;
  reportStore?: OracleReportStoreOptions;
  termStore?: TermStoreOptions;
};

export type AutoSettlementResult = {
  termId: string;
  action: "settled" | "skipped";
  reason?: string;
  reportId?: string;
  realizedRateBps?: number;
};

export type AutoPositionSettlementResult = {
  termId: string;
  positionId?: string;
  action: "settled" | "skipped" | "failed";
  reason?: string;
  txHash?: string;
};

export type TermSettlementStatus = "untracked" | "tracking" | "ready_to_settle" | "settled";

export type OraclePositionSettlementDeps = {
  now?: () => Date;
  reportStore?: OracleReportStoreOptions;
  termStore?: TermStoreOptions;
  listPositionsForTerm?: (termId: string) => Promise<YieldSwapPositionSnapshot[]>;
  settlePosition?: (positionId: bigint) => Promise<{ txHash: string }>;
};

export type TermApyCurvePoint = {
  computedAt: string;
  markRateBps: number;
  indicativeApy: number;
  annualizedRate: number;
  collateralPriceUsd: number;
};

function pointFromMarketUpdate(update: {
  computedAt: string;
  markRateBps: number;
  collateralPriceUsd: number;
}): TermApyCurvePoint {
  return {
    computedAt: update.computedAt,
    markRateBps: update.markRateBps,
    indicativeApy: update.markRateBps / 100,
    annualizedRate: update.markRateBps / 100,
    collateralPriceUsd: update.collateralPriceUsd,
  };
}

function mergeLivePoint(points: TermApyCurvePoint[], livePoint?: TermApyCurvePoint | null): TermApyCurvePoint[] {
  if (!livePoint) return points;
  const next = points.slice();
  const existingIndex = next.findIndex((point) => point.computedAt === livePoint.computedAt);
  if (existingIndex >= 0) {
    next[existingIndex] = livePoint;
    return next;
  }

  const liveMs = new Date(livePoint.computedAt).getTime();
  if (!Number.isFinite(liveMs)) {
    return next;
  }

  const insertAt = next.findIndex((point) => {
    const pointMs = new Date(point.computedAt).getTime();
    return Number.isFinite(pointMs) && pointMs > liveMs;
  });
  if (insertAt === -1) {
    next.push(livePoint);
  } else {
    next.splice(insertAt, 0, livePoint);
  }
  return next;
}

export type TermApyCurveSummary = {
  pointCount: number;
  latestComputedAt: string | null;
  latestMarkRateBps: number | null;
  latestIndicativeApy: number | null;
  latestAnnualizedRate: number | null;
  latestCollateralPriceUsd: number | null;
  settlementStatus: TermSettlementStatus;
  startReportId: string | null;
  endReportId: string | null;
  latestReportId: string | null;
  settledAt: string | null;
  realizedRateBps: number | null;
  realizedApy: number | null;
  realizedAnnualizedRate: number | null;
};

export type OracleValuationCycleResult = {
  owner: string;
  report: ValuationReport;
  published: PublishedReportResult[];
  stored: Awaited<ReturnType<typeof appendValuationReport>>;
  termSnapshot?: Awaited<ReturnType<typeof captureTermTrackedValuation>> | null;
};

/**
 * Convert a USD string (Earn portfolio `balanceUsd`) into the vault asset units.
 *
 * Our vault accounting (`reportedValue`, `totalDeployedAssets`) is denominated in the underlying asset units
 * (USDC on Base = 6 decimals). Using 18 decimals here inflates on-chain accounting by 1e12.
 */
function usdToAssetUnits(value: string, assetDecimals: number): bigint {
  return parseUnits(value, assetDecimals);
}

function allocationBasis(position: VaultManagedPosition): bigint {
  return position.reportedValue > 0n ? position.reportedValue : position.principalAssets;
}

function distributeTargetValue(
  positions: readonly VaultManagedPosition[],
  totalValue: bigint
): PositionValueReport[] {
  if (positions.length === 0) return [];
  const totalBasis = positions.reduce((sum, position) => sum + allocationBasis(position), 0n);
  if (totalBasis === 0n) {
    return positions.map((position, index) => ({
      positionId: position.positionId.toString(),
      targetId: "",
      value: index === positions.length - 1 ? totalValue.toString() : "0",
    }));
  }

  let assigned = 0n;
  return positions.map((position, index) => {
    const isLast = index === positions.length - 1;
    const value = isLast ? totalValue - assigned : (totalValue * allocationBasis(position)) / totalBasis;
    assigned += value;
    return {
      positionId: position.positionId.toString(),
      targetId: "",
      value: value.toString(),
    };
  });
}

export async function buildLifiPortfolioValuationReport(
  etfId = defaultEtfId,
  deps: OracleValuationDeps = {}
): Promise<{ owner: string; report: ValuationReport }> {
  const etf = getEtfConfig(etfId);
  const strategy = getStrategyConfig(etf.strategyId);
  // IMPORTANT: valuation must include both dynamically discovered targets *and* the strategy's
  // statically configured candidate ids. Vault-managed positions are keyed by `targetId` and
  // can be created under a previous universe snapshot. If we only value the latest discovered
  // ids, we can fail to find any active positions and incorrectly fall back NAV to static.
  const [dynamicTargets, staticTargets] = await Promise.all([
    resolveCandidateTargets(strategy, serverConfig.lifiCacheTtlMs),
    Promise.resolve(
      strategy.candidateTargetIds
        .map((id) => {
          try {
            return getTargetById(id);
          } catch {
            return null;
          }
        })
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
    ),
  ]);
  const targets = (() => {
    const deduped = new Map<string, (typeof dynamicTargets)[number]>();
    // Prefer dynamic metadata when ids overlap (same id).
    for (const t of staticTargets) deduped.set(t.id, t);
    for (const t of dynamicTargets) deduped.set(t.id, t);
    return [...deduped.values()];
  })();
  const owner = deps.portfolioOwner?.() ?? oraclePortfolioOwner();
  const portfolioFetcher = deps.portfolioFetcher ?? fetchEarnPortfolioPositions;
  const managedPositionsReader = deps.managedPositionsReader ?? readManagedPositionsByTarget;
  const portfolio = await portfolioFetcher(owner, serverConfig.lifiCacheTtlMs);
  const assetDecimals = await readVaultAssetDecimals();
  const now = deps.now?.() ?? new Date();

  const positionReports: PositionValueReport[] = [];

  for (const target of targets) {
    const activePositions = await managedPositionsReader(target.id);
    if (activePositions.length === 0) continue;

    const targetIdLower = target.id.toLowerCase();
    const projectLower = String(target.protocol ?? "").toLowerCase();
    const toTokenLower = target.toToken.toLowerCase();
    const matched = portfolio.find((position) => {
      if (position.chainId !== target.chainId) return false;
      const assetAddressLower = position.assetAddress.toLowerCase();
      const assetSymbolLower = (position.assetSymbol ?? "").toLowerCase();
      const protocolLower = (position.protocolName ?? "").toLowerCase();

      // Preferred: exact asset address match (toToken from target catalog).
      if (assetAddressLower === toTokenLower) return true;

      // Fallbacks: Earn portfolio sometimes reports the underlying / a different "asset" than our toToken.
      // Use stable heuristics to still attribute value to the intended target.
      if (assetSymbolLower && targetIdLower.includes(assetSymbolLower)) return true;
      if (projectLower && protocolLower.includes(projectLower) && assetSymbolLower && targetIdLower.includes(assetSymbolLower)) {
        return true;
      }
      return false;
    });
    const totalValue = usdToAssetUnits(matched?.balanceUsd ?? "0", assetDecimals);
    const distributed = distributeTargetValue(activePositions, totalValue).map((position) => ({
      ...position,
      targetId: target.id,
    }));
    positionReports.push(...distributed);
  }

  return {
    owner,
    report: buildValuationReport(positionReports, now),
  };
}

export async function runOracleValuationCycle(
  etfId = defaultEtfId,
  input: { publish?: boolean; publishMode?: "position" | "target" } = {},
  deps: OracleValuationDeps = {}
): Promise<OracleValuationCycleResult> {
  const { owner, report } = await buildLifiPortfolioValuationReport(etfId, deps);
  const publishMode = input.publishMode ?? serverConfig.oraclePublishMode;
  const published =
    input.publish === true
      ? publishMode === "target"
        ? await publishTargetValuations(report, deps.publisher ?? {})
        : await publishPositionValuations(report, deps.publisher ?? {})
      : [];
  const stored = await appendValuationReport(report, published, deps.reportStore);
  const termSnapshot = await captureTermTrackedValuation(stored, {
    reportStore: deps.reportStore,
    termStore: deps.termStore,
  });
  return {
    owner,
    report,
    published,
    stored,
    termSnapshot,
  };
}

function totalReportValue(report: ValuationReport): string {
  return report.targets.reduce((sum, target) => sum + BigInt(target.value), 0n).toString();
}

function resolveTrackedTerm(
  computedAt: string,
  terms: Awaited<ReturnType<typeof listManagedTermsWithStatus>>
) {
  const computedAtMs = new Date(computedAt).getTime();
  return (
    terms.find((term) => {
      const startsAtMs = new Date(term.startsAt).getTime();
      const maturityAtMs = new Date(term.maturityAt).getTime();
      return computedAtMs >= startsAtMs && computedAtMs <= maturityAtMs;
    }) ?? null
  );
}

export async function captureTermTrackedValuation(
  stored: Awaited<ReturnType<typeof appendValuationReport>>,
  deps: { reportStore?: OracleReportStoreOptions; termStore?: TermStoreOptions } = {}
) {
  const terms = await listManagedTermsWithStatus({
    store: deps.termStore,
    now: () => new Date(stored.report.computedAt),
  });
  const trackedTerm = resolveTrackedTerm(stored.report.computedAt, terms);
  if (!trackedTerm) return null;
  return appendTermValuationSnapshot(trackedTerm, stored, deps.reportStore);
}

export async function freezeTermEndAnchor(
  termId: string,
  deps: Pick<OracleSettlementDeps, "reportStore"> = {}
) {
  const basis = await readTermSettlementBasis(termId, deps.reportStore);
  if (!basis) return null;
  if (basis.endReportId || !basis.latestReportId) return basis;

  const reports = await readValuationReports({ limit: 10_000 }, deps.reportStore);
  const latest = findValuationReportById(reports, basis.latestReportId);
  const updated = {
    ...basis,
    endReportId: latest.reportId,
    endComputedAt: latest.report.computedAt,
    endValue: totalReportValue(latest.report),
    updatedAt: new Date().toISOString(),
  };
  await upsertTermSettlementBasis(updated, deps.reportStore);
  return updated;
}

export async function buildTermApyCurve(
  termId: string,
  deps: Pick<OracleSettlementDeps, "reportStore"> & {
    limit?: number;
    latestPoint?: TermApyCurvePoint | null;
    computedAfter?: string;
    computedBefore?: string;
  } = {}
): Promise<{
  termId: string;
  points: TermApyCurvePoint[];
  latestPoint: TermApyCurvePoint | null;
  summary: TermApyCurveSummary;
  settlement: {
    realizedRateBps: number;
    realizedApy: number;
    annualizedRate: number;
    settledAt: string | null;
  } | null;
}> {
  const states = await readMarketOracleStates(
    {
      termId,
      limit: deps.limit ?? 10_000,
      computedAfter: deps.computedAfter,
      computedBefore: deps.computedBefore,
    },
    deps.reportStore
  );
  const storedPoints = states
    .slice()
    .reverse()
    .map((state) => pointFromMarketUpdate(state.update));
  const points = mergeLivePoint(storedPoints, deps.latestPoint);
  const basis = await readTermSettlementBasis(termId, deps.reportStore);
  const settlementStatus: TermSettlementStatus = basis?.settlementReportId
    ? "settled"
    : basis?.startReportId && basis?.latestReportId && basis?.endReportId
      ? "ready_to_settle"
      : basis?.startReportId || basis?.latestReportId
        ? "tracking"
        : "untracked";
  const latestPoint = points[points.length - 1] ?? null;
  const realizedRateBps = basis?.settlementRealizedRateBps ?? null;
  return {
    termId,
    points,
    latestPoint,
    summary: {
      pointCount: points.length,
      latestComputedAt: latestPoint?.computedAt ?? null,
      latestMarkRateBps: latestPoint?.markRateBps ?? null,
      latestIndicativeApy: latestPoint?.indicativeApy ?? null,
      latestAnnualizedRate: latestPoint?.annualizedRate ?? null,
      latestCollateralPriceUsd: latestPoint?.collateralPriceUsd ?? null,
      settlementStatus,
      startReportId: basis?.startReportId ?? null,
      endReportId: basis?.endReportId ?? null,
      latestReportId: basis?.latestReportId ?? null,
      settledAt: basis?.settledAt ?? null,
      realizedRateBps,
      realizedApy: realizedRateBps === null ? null : realizedRateBps / 100,
      realizedAnnualizedRate: realizedRateBps === null ? null : realizedRateBps / 100,
    },
    settlement:
      realizedRateBps === null || realizedRateBps === undefined
        ? null
        : {
            realizedRateBps,
            realizedApy: realizedRateBps / 100,
            annualizedRate: realizedRateBps / 100,
            settledAt: basis?.settledAt ?? null,
          },
  };
}

export async function buildTermStatus(
  termId: string,
  deps: Pick<OracleSettlementDeps, "reportStore" | "termStore" | "now"> & { latestPoint?: TermApyCurvePoint | null } = {}
): Promise<{
  termId: string;
  term: Awaited<ReturnType<typeof listManagedTermsWithStatus>>[number] | null;
  latestPoint: TermApyCurvePoint | null;
  summary: TermApyCurveSummary;
  settlement: {
    realizedRateBps: number;
    realizedApy: number;
    annualizedRate: number;
    settledAt: string | null;
  } | null;
}> {
  const terms = await listManagedTermsWithStatus({ now: deps.now, store: deps.termStore });
  const term = terms.find((item) => item.termId === termId) ?? null;
  const curve = await buildTermApyCurve(termId, {
    reportStore: deps.reportStore,
    limit: 1,
    latestPoint: deps.latestPoint,
  });
  return {
    termId,
    term,
    latestPoint: curve.latestPoint,
    summary: curve.summary,
    settlement: curve.settlement,
  };
}

function findValuationReportById(reports: StoredValuationReport[], reportId: string): StoredValuationReport {
  const found = reports.find((report) => report.reportId === reportId);
  if (!found) {
    throw new Error(`valuation report not found: ${reportId}`);
  }
  return found;
}

export async function runOracleSettlementCycle(
  input: {
    termId?: string;
    startReportId?: string;
    endReportId?: string;
    netFlows?: string;
    publish?: boolean;
    clampNegativeToZero?: boolean;
  },
  deps: OracleSettlementDeps = {}
): Promise<{
    report: ReturnType<typeof buildSettlementReport>;
    published: PublishedReportResult | null;
    stored: Awaited<ReturnType<typeof appendSettlementReport>>;
  }> {
  const resolvedTermId = input.termId ?? (await resolveSettlementTerm({ now: deps.now, store: deps.termStore }))?.termId;
  if (!resolvedTermId) {
    throw new Error("no managed settlement term available");
  }

  const reports = await readValuationReports({ limit: 10_000 }, deps.reportStore);
  const basis = await readTermSettlementBasis(resolvedTermId, deps.reportStore);
  const termSnapshots =
    !input.startReportId || !input.endReportId
      ? await readTermValuationSnapshots({ termId: resolvedTermId, limit: 10_000 }, deps.reportStore)
      : [];
  const resolvedStartReportId = input.startReportId ?? basis?.startReportId ?? termSnapshots[0]?.reportId;
  const resolvedEndReportId =
    input.endReportId ?? basis?.endReportId ?? basis?.latestReportId ?? termSnapshots[termSnapshots.length - 1]?.reportId;
  if (!resolvedStartReportId || !resolvedEndReportId) {
    throw new Error(`missing term valuation anchors for ${resolvedTermId}`);
  }
  const start = findValuationReportById(reports, resolvedStartReportId);
  const end = findValuationReportById(reports, resolvedEndReportId);
  const termStartsAt = basis?.termStartsAt ?? termSnapshots[0]?.termStartsAt ?? start.report.computedAt;
  const termMaturityAt =
    basis?.termMaturityAt ?? termSnapshots[termSnapshots.length - 1]?.termMaturityAt ?? end.report.computedAt;

  const report = buildSettlementReport(resolvedTermId, {
    startValue: totalReportValue(start.report),
    endValue: totalReportValue(end.report),
    netFlows: input.netFlows ?? "0",
    clampNegativeToZero: input.clampNegativeToZero,
    termStartsAt,
    termMaturityAt,
  });
  const published = input.publish ? await publishSettlementReport(report, deps.publisher) : null;
  const stored = await appendSettlementReport(report, published, deps.reportStore);
  await upsertTermSettlementBasis(
    {
      termId: resolvedTermId,
      termStartsAt,
      termMaturityAt,
      startReportId: start.reportId,
      startComputedAt: start.report.computedAt,
      startValue: totalReportValue(start.report),
      endReportId: end.reportId,
      endComputedAt: end.report.computedAt,
      endValue: totalReportValue(end.report),
      latestReportId: basis?.latestReportId ?? end.reportId,
      latestComputedAt: basis?.latestComputedAt ?? end.report.computedAt,
      latestValue: basis?.latestValue ?? totalReportValue(end.report),
      settlementReportId: stored.reportId,
      settlementRealizedRateBps: stored.report.realizedRateBps,
      settledAt: stored.createdAt,
      updatedAt: new Date().toISOString(),
    },
    deps.reportStore
  );
  return { report, published, stored };
}

export async function runAutoSettlementForMaturedTerms(
  input: {
    publish?: boolean;
    clampNegativeToZero?: boolean;
    termId?: string;
  } = {},
  deps: OracleSettlementDeps = {}
): Promise<{ results: AutoSettlementResult[] }> {
  const now = deps.now?.() ?? new Date();
  const terms = await listManagedTermsWithStatus({ now: () => now, store: deps.termStore });
  const candidates = input.termId
    ? terms.filter((term) => term.termId === input.termId)
    : terms.filter((term) => term.status === "matured");

  const results: AutoSettlementResult[] = [];
  for (const term of candidates) {
    const basis = await readTermSettlementBasis(term.termId, deps.reportStore);
    if (!basis?.startReportId) {
      results.push({ termId: term.termId, action: "skipped", reason: "missing startReportId" });
      continue;
    }
    if (!basis.latestReportId) {
      results.push({ termId: term.termId, action: "skipped", reason: "missing latestReportId" });
      continue;
    }
    if (basis.settlementReportId) {
      results.push({
        termId: term.termId,
        action: "skipped",
        reason: "already settled",
        reportId: basis.settlementReportId,
        realizedRateBps: basis.settlementRealizedRateBps ?? undefined,
      });
      continue;
    }

    await freezeTermEndAnchor(term.termId, deps);
    const settlement = await runOracleSettlementCycle(
      {
        termId: term.termId,
        publish: input.publish,
        clampNegativeToZero: input.clampNegativeToZero,
      },
      deps
    );
    results.push({
      termId: term.termId,
      action: "settled",
      reportId: settlement.stored.reportId,
      realizedRateBps: settlement.report.realizedRateBps,
    });
  }

  return { results };
}

export async function settleTermPositions(
  termId: string,
  deps: Pick<OraclePositionSettlementDeps, "listPositionsForTerm" | "settlePosition">
): Promise<AutoPositionSettlementResult[]> {
  if (!deps.listPositionsForTerm || !deps.settlePosition) {
    return [{ termId, action: "skipped", reason: "position settlement executor unavailable" }];
  }

  const positions = await deps.listPositionsForTerm(termId);
  if (positions.length === 0) {
    return [{ termId, action: "skipped", reason: "no open positions" }];
  }

  const results: AutoPositionSettlementResult[] = [];
  for (const position of positions) {
    try {
      const settled = await deps.settlePosition(position.positionId);
      results.push({
        termId,
        positionId: position.positionId.toString(),
        action: "settled",
        txHash: settled.txHash,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({
        termId,
        positionId: position.positionId.toString(),
        action: "failed",
        reason: message,
      });
    }
  }

  return results;
}

export async function runAutoPositionSettlementForSettledTerms(
  input: { termId?: string } = {},
  deps: OraclePositionSettlementDeps = {}
): Promise<{ results: AutoPositionSettlementResult[] }> {
  const now = deps.now?.() ?? new Date();
  const terms = await listManagedTermsWithStatus({ now: () => now, store: deps.termStore });
  const candidates = input.termId
    ? terms.filter((term) => term.termId === input.termId)
    : terms.filter((term) => term.status === "matured");

  const results: AutoPositionSettlementResult[] = [];
  for (const term of candidates) {
    const basis = await readTermSettlementBasis(term.termId, deps.reportStore);
    if (!basis?.settlementReportId) {
      results.push({ termId: term.termId, action: "skipped", reason: "settlement not published" });
      continue;
    }

    const settled = await settleTermPositions(term.termId, deps);
    results.push(...settled);
  }

  return { results };
}

export function startOracleScheduler(fn: () => Promise<void>): { interval: NodeJS.Timeout; initialRun: NodeJS.Timeout } | null {
  if (!serverConfig.oracleSchedulerEnabled) {
    console.info("LiYield oracle scheduler disabled");
    return null;
  }

  const run = async () => {
    try {
      await fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Oracle scheduler cycle failed: ${message}`);
    }
  };

  const initialRun = setTimeout(() => {
    void run();
  }, serverConfig.oracleSchedulerInitialDelayMs);

  const interval = setInterval(() => {
    void run();
  }, serverConfig.oracleSchedulerIntervalMs);

  console.info(
    `LiYield oracle scheduler enabled: interval=${serverConfig.oracleSchedulerIntervalMs}ms initialDelay=${serverConfig.oracleSchedulerInitialDelayMs}ms`
  );

  return { interval, initialRun };
}

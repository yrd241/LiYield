import { parseUnits } from "viem";

import { defaultEtfId, serverConfig } from "../config.js";
import { getEtfConfig, getStrategyConfig, resolveCandidateTargets } from "../services/etfRegistry.js";
import { fetchEarnPortfolioPositions } from "../services/earn.js";
import {
  appendSettlementReport,
  appendValuationReport,
  readValuationReports,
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
import { readManagedPositionsByTarget, type VaultManagedPosition } from "../keeper/onchain.js";
import { resolveSettlementTerm } from "../terms/service.js";
import type { TermStoreOptions } from "../terms/store.js";

export type OracleValuationDeps = {
  now?: () => Date;
  portfolioFetcher?: typeof fetchEarnPortfolioPositions;
  managedPositionsReader?: typeof readManagedPositionsByTarget;
  portfolioOwner?: () => string;
  publisher?: VaultOraclePublisher;
  reportStore?: OracleReportStoreOptions;
};

export type OracleSettlementDeps = {
  now?: () => Date;
  publisher?: SettlementPublisher;
  reportStore?: OracleReportStoreOptions;
  termStore?: TermStoreOptions;
};

export type OracleValuationCycleResult = {
  owner: string;
  report: ValuationReport;
  published: PublishedReportResult[];
  stored: Awaited<ReturnType<typeof appendValuationReport>>;
};

function usdToAssetUnits(value: string): bigint {
  return parseUnits(value, 18);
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
  const targets = await resolveCandidateTargets(strategy, serverConfig.lifiCacheTtlMs);
  const owner = deps.portfolioOwner?.() ?? oraclePortfolioOwner();
  const portfolioFetcher = deps.portfolioFetcher ?? fetchEarnPortfolioPositions;
  const managedPositionsReader = deps.managedPositionsReader ?? readManagedPositionsByTarget;
  const portfolio = await portfolioFetcher(owner, serverConfig.lifiCacheTtlMs);
  const now = deps.now?.() ?? new Date();

  const positionReports: PositionValueReport[] = [];

  for (const target of targets) {
    const activePositions = await managedPositionsReader(target.id);
    if (activePositions.length === 0) continue;

    const matched = portfolio.find(
      (position) =>
        position.chainId === target.chainId && position.assetAddress.toLowerCase() === target.toToken.toLowerCase()
    );
    const totalValue = usdToAssetUnits(matched?.balanceUsd ?? "0");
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
  return {
    owner,
    report,
    published,
    stored,
  };
}

function totalReportValue(report: ValuationReport): string {
  return report.targets.reduce((sum, target) => sum + BigInt(target.value), 0n).toString();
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
    startReportId: string;
    endReportId: string;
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
  const reports = await readValuationReports({ limit: 10_000 }, deps.reportStore);
  const start = findValuationReportById(reports, input.startReportId);
  const end = findValuationReportById(reports, input.endReportId);
  const resolvedTermId = input.termId ?? (await resolveSettlementTerm({ now: deps.now, store: deps.termStore }))?.termId;
  if (!resolvedTermId) {
    throw new Error("no managed settlement term available");
  }

  const report = buildSettlementReport(resolvedTermId, {
    startValue: totalReportValue(start.report),
    endValue: totalReportValue(end.report),
    netFlows: input.netFlows ?? "0",
    clampNegativeToZero: input.clampNegativeToZero,
  });
  const published = input.publish ? await publishSettlementReport(report, deps.publisher) : null;
  const stored = await appendSettlementReport(report, published, deps.reportStore);
  return { report, published, stored };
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

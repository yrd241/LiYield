import { defaultEtfId } from "../config.js";
import type {
  EarnTargetConfig,
  EtfConfig,
  IndexSnapshot,
  IndexWeightMode,
  LifiToken,
  StrategySummary,
  WeightedVault,
} from "../types.js";
import { getEtfConfig, getStrategyConfig, resolveCandidateTargets } from "./etfRegistry.js";
import { fetchLifiToken } from "./lifi.js";

function rankTargetsByApy7d(targets: EarnTargetConfig[]): EarnTargetConfig[] {
  return [...targets].sort((a, b) => b.recentApy7d - a.recentApy7d);
}

function selectTargets(targets: EarnTargetConfig[], mode: IndexWeightMode, topN: number): EarnTargetConfig[] {
  const ranked = rankTargetsByApy7d(targets);
  return mode === "equal" ? ranked : ranked.slice(0, topN);
}

function computeWeights(count: number): number[] {
  if (count === 0) return [];
  const base = Math.floor(10_000 / count);
  const remainder = 10_000 - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

function nextRebalanceAt(now: Date): string {
  const next = new Date(now);
  next.setUTCDate(next.getUTCDate() + 7);
  return next.toISOString();
}

function toUsd(value?: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildStrategySummary(
  etf: EtfConfig,
  candidateTargets: EarnTargetConfig[],
  selectedTargets: EarnTargetConfig[],
  now: Date
): StrategySummary {
  const strategy = getStrategyConfig(etf.strategyId);
  return {
    id: strategy.id,
    name: strategy.name,
    description: strategy.description,
    rebalanceCadence: strategy.rebalanceCadence,
    lookbackDays: strategy.lookbackDays,
    selectionMetric: strategy.selectionMetric,
    selectionTopN: strategy.selectionTopN,
    weighting: strategy.weighting,
    candidateCount: candidateTargets.length,
    selectedCount: selectedTargets.length,
    nextRebalanceAt: nextRebalanceAt(now),
  };
}

function buildVaults(
  etf: EtfConfig,
  candidateTargets: EarnTargetConfig[],
  selectedTargets: EarnTargetConfig[],
  tokenMeta: Map<string, LifiToken | null>
): WeightedVault[] {
  const selectedIds = new Set(selectedTargets.map((target) => target.id));
  const ranking = new Map(rankTargetsByApy7d(candidateTargets).map((target, index) => [target.id, index + 1]));
  const weights = computeWeights(selectedTargets.length);

  return selectedTargets.map((target, index) => {
    const token = tokenMeta.get(target.id) ?? null;
    return {
      targetId: target.id,
      poolId: target.id,
      chain: target.chain,
      chainId: target.chainId,
      project: target.protocol,
      market: target.market,
      symbol: token?.symbol ?? target.market,
      toToken: target.toToken,
      category: target.category,
      tvlUsd: (etf.navUsd * weights[index]) / 10_000,
      apy: target.expectedApy,
      recentApy7d: target.recentApy7d,
      weightBps: weights[index],
      rank7d: ranking.get(target.id) ?? index + 1,
      selectedByStrategy: selectedIds.has(target.id),
      priceUsd: toUsd(token?.priceUSD),
      composerReady: true,
      thesis: target.thesis,
    };
  });
}

function buildCandidateVaultCatalog(
  candidateTargets: EarnTargetConfig[],
  selectedTargets: EarnTargetConfig[],
  tokenMeta: Map<string, LifiToken | null>
): WeightedVault[] {
  const selectedIds = new Set(selectedTargets.map((target) => target.id));
  const ranking = new Map(rankTargetsByApy7d(candidateTargets).map((target, index) => [target.id, index + 1]));
  const weights = computeWeights(selectedTargets.length);
  const selectedWeights = new Map(selectedTargets.map((target, index) => [target.id, weights[index]]));

  return candidateTargets
    .slice()
    .sort((a, b) => (ranking.get(a.id) ?? 999) - (ranking.get(b.id) ?? 999))
    .map((target) => {
      const token = tokenMeta.get(target.id) ?? null;
      return {
        targetId: target.id,
        poolId: target.id,
        chain: target.chain,
        chainId: target.chainId,
        project: target.protocol,
        market: target.market,
        symbol: token?.symbol ?? target.market,
        toToken: target.toToken,
        category: target.category,
        tvlUsd: 0,
        apy: target.expectedApy,
        recentApy7d: target.recentApy7d,
        weightBps: selectedWeights.get(target.id) ?? 0,
        rank7d: ranking.get(target.id) ?? 0,
        selectedByStrategy: selectedIds.has(target.id),
        priceUsd: toUsd(token?.priceUSD),
        composerReady: true,
        thesis: target.thesis,
      };
    });
}

export async function buildIndexSnapshot(
  cacheTtlMs: number,
  mode: IndexWeightMode,
  etfId = defaultEtfId
): Promise<IndexSnapshot> {
  const etf = getEtfConfig(etfId);
  const strategy = getStrategyConfig(etf.strategyId);
  const candidateTargets = resolveCandidateTargets(strategy);
  const selectedTargets = selectTargets(candidateTargets, mode, strategy.selectionTopN);
  const tokenEntries = await Promise.all(
    selectedTargets.map(async (target) => [target.id, await fetchLifiToken(target.chainId, target.toToken, cacheTtlMs)] as const)
  );
  const tokenMeta = new Map(tokenEntries);
  const now = new Date();
  const vaults = buildVaults(etf, candidateTargets, selectedTargets, tokenMeta);

  return {
    computedAt: now.toISOString(),
    mode,
    etf: {
      id: etf.id,
      symbol: etf.symbol,
      name: etf.name,
      description: etf.description,
    },
    strategy: buildStrategySummary(etf, candidateTargets, selectedTargets, now),
    totalTvlUsd: etf.navUsd,
    totalShares: etf.totalShares,
    priceUsd: etf.totalShares > 0 ? etf.navUsd / etf.totalShares : 0,
    vaults,
  };
}

export async function buildTargetCatalog(cacheTtlMs: number, etfId = defaultEtfId): Promise<WeightedVault[]> {
  const etf = getEtfConfig(etfId);
  const strategy = getStrategyConfig(etf.strategyId);
  const candidateTargets = resolveCandidateTargets(strategy);
  const selectedTargets = selectTargets(candidateTargets, "strategy", strategy.selectionTopN);
  const tokenEntries = await Promise.all(
    candidateTargets.map(async (target) => [target.id, await fetchLifiToken(target.chainId, target.toToken, cacheTtlMs)] as const)
  );

  return buildCandidateVaultCatalog(candidateTargets, selectedTargets, new Map(tokenEntries));
}

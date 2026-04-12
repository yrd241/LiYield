import { defaultEtfId } from "../config.js";
import type {
  EarnVaultData,
  EarnTargetConfig,
  EtfConfig,
  IndexSnapshot,
  IndexWeightMode,
  LifiToken,
  WeightedVault,
} from "../types.js";
import { fetchEarnVault, mergeEarnVaultData } from "./earn.js";
import { getEtfConfig, getStrategyConfig, resolveCandidateTargets } from "./etfRegistry.js";
import { fetchLifiToken } from "./lifi.js";
import { hydrateSnapshotWithLiveNav } from "./nav.js";
import { buildStrategySummary, computeEqualWeights, rankTargetsByApy7d, selectTargets } from "./strategyEngine.js";
import { fetchVaultNavOnchain } from "./vaultNav.js";

function toUsd(value?: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildVaults(
  etf: EtfConfig,
  candidateTargets: EarnTargetConfig[],
  selectedTargets: EarnTargetConfig[],
  tokenMeta: Map<string, LifiToken | null>,
  earnVaults: Map<string, EarnVaultData | null>,
  /** When set, per-row "allocation" USD = this NAV × weight (on-chain vault assets). */
  allocationNavUsd: number | null
): WeightedVault[] {
  const selectedIds = new Set(selectedTargets.map((target) => target.id));
  const ranking = new Map(rankTargetsByApy7d(candidateTargets).map((target, index) => [target.id, index + 1]));
  const weights = computeEqualWeights(selectedTargets.length);

  return selectedTargets.map((target, index) => {
    const token = tokenMeta.get(target.id) ?? null;
    const earn = mergeEarnVaultData(target, earnVaults.get(target.id) ?? null);
    return {
      targetId: target.id,
      poolId: target.id,
      chain: target.chain,
      chainId: target.chainId,
      project: target.protocol,
      market: target.market,
      symbol: token?.symbol ?? earn.lpTokenSymbol ?? target.market,
      toToken: target.toToken,
      category: target.category,
      tvlUsd:
        allocationNavUsd !== null
          ? (allocationNavUsd * weights[index]) / 10_000
          : earn.tvlUsd ?? (etf.navUsd * weights[index]) / 10_000,
      apy: earn.apy,
      recentApy7d: earn.recentApy7d,
      weightBps: weights[index],
      rank7d: ranking.get(target.id) ?? index + 1,
      selectedByStrategy: selectedIds.has(target.id),
      priceUsd: earn.priceUsd ?? toUsd(token?.priceUSD),
      composerReady: earn.composerReady,
      earnDataUpdatedAt: earn.earnDataUpdatedAt,
      earnDataSource: earn.earnDataSource,
      thesis: target.thesis,
    };
  });
}

function buildCandidateVaultCatalog(
  candidateTargets: EarnTargetConfig[],
  selectedTargets: EarnTargetConfig[],
  tokenMeta: Map<string, LifiToken | null>,
  earnVaults: Map<string, EarnVaultData | null>
): WeightedVault[] {
  const selectedIds = new Set(selectedTargets.map((target) => target.id));
  const ranking = new Map(rankTargetsByApy7d(candidateTargets).map((target, index) => [target.id, index + 1]));
  const weights = computeEqualWeights(selectedTargets.length);
  const selectedWeights = new Map(selectedTargets.map((target, index) => [target.id, weights[index]]));

  return candidateTargets
    .slice()
    .sort((a, b) => (ranking.get(a.id) ?? 999) - (ranking.get(b.id) ?? 999))
    .map((target) => {
      const token = tokenMeta.get(target.id) ?? null;
      const earn = mergeEarnVaultData(target, earnVaults.get(target.id) ?? null);
      return {
        targetId: target.id,
        poolId: target.id,
        chain: target.chain,
        chainId: target.chainId,
        project: target.protocol,
        market: target.market,
        symbol: token?.symbol ?? earn.lpTokenSymbol ?? target.market,
        toToken: target.toToken,
        category: target.category,
        tvlUsd: earn.tvlUsd ?? 0,
        apy: earn.apy,
        recentApy7d: earn.recentApy7d,
        weightBps: selectedWeights.get(target.id) ?? 0,
        rank7d: ranking.get(target.id) ?? 0,
        selectedByStrategy: selectedIds.has(target.id),
        priceUsd: earn.priceUsd ?? toUsd(token?.priceUSD),
        composerReady: earn.composerReady,
        earnDataUpdatedAt: earn.earnDataUpdatedAt,
        earnDataSource: earn.earnDataSource,
        thesis: target.thesis,
      };
    });
}

async function loadEarnVaults(
  targets: readonly EarnTargetConfig[],
  cacheTtlMs: number
): Promise<Map<string, EarnVaultData | null>> {
  const earnEntries = await Promise.all(
    targets.map(async (target) => [target.id, await fetchEarnVault(target.chainId, target.toToken, cacheTtlMs)] as const)
  );
  return new Map(earnEntries);
}

function applyEarnRuntimeData(
  targets: readonly EarnTargetConfig[],
  earnVaults: Map<string, EarnVaultData | null>
): EarnTargetConfig[] {
  return targets.map((target) => {
    const earn = mergeEarnVaultData(target, earnVaults.get(target.id) ?? null);
    return {
      ...target,
      expectedApy: earn.apy,
      recentApy7d: earn.recentApy7d,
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
  const vaultNav = await fetchVaultNavOnchain();
  const navBasis = vaultNav?.navUsd ?? etf.navUsd;
  const sharesBasis = vaultNav?.totalSharesHuman ?? etf.totalShares;
  const priceBasis =
    vaultNav != null
      ? vaultNav.priceUsd
      : etf.totalShares > 0
        ? etf.navUsd / etf.totalShares
        : 0;

  const candidateTargets = await resolveCandidateTargets(strategy, cacheTtlMs);
  const earnVaults = await loadEarnVaults(candidateTargets, cacheTtlMs);
  const runtimeTargets = applyEarnRuntimeData(candidateTargets, earnVaults);
  const selectedTargets = selectTargets(runtimeTargets, mode, strategy.selectionTopN);
  const tokenEntries = await Promise.all(
    selectedTargets.map(async (target) => [target.id, await fetchLifiToken(target.chainId, target.toToken, cacheTtlMs)] as const)
  );
  const tokenMeta = new Map(tokenEntries);
  const now = new Date();
  const vaults = buildVaults(
    etf,
    runtimeTargets,
    selectedTargets,
    tokenMeta,
    earnVaults,
    vaultNav != null ? vaultNav.navUsd : null
  );

  const snapshot = {
    computedAt: now.toISOString(),
    mode,
    etf: {
      id: etf.id,
      symbol: etf.symbol,
      name: etf.name,
      description: etf.description,
    },
    strategy: buildStrategySummary(etf, strategy, candidateTargets, selectedTargets, now),
    totalTvlUsd: navBasis,
    totalShares: sharesBasis,
    priceUsd: priceBasis,
    vaults,
    navSource: vaultNav != null ? "onchain" : "fallback",
  };

  try {
    return await hydrateSnapshotWithLiveNav(snapshot);
  } catch {
    return snapshot;
  }
}

export async function buildTargetCatalog(cacheTtlMs: number, etfId = defaultEtfId): Promise<WeightedVault[]> {
  const etf = getEtfConfig(etfId);
  const strategy = getStrategyConfig(etf.strategyId);
  const candidateTargets = await resolveCandidateTargets(strategy, cacheTtlMs);
  const earnVaults = await loadEarnVaults(candidateTargets, cacheTtlMs);
  const runtimeTargets = applyEarnRuntimeData(candidateTargets, earnVaults);
  const selectedTargets = selectTargets(runtimeTargets, "strategy", strategy.selectionTopN);
  const tokenEntries = await Promise.all(
    runtimeTargets.map(async (target) => [target.id, await fetchLifiToken(target.chainId, target.toToken, cacheTtlMs)] as const)
  );

  return buildCandidateVaultCatalog(runtimeTargets, selectedTargets, new Map(tokenEntries), earnVaults);
}

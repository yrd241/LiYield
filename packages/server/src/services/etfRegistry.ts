import { defaultEarnTargets, defaultEtfId, defaultEtfs, defaultStrategies, serverConfig } from "../config.js";
import type { EarnTargetConfig, EtfConfig, EtfStrategyConfig, WeightedVault } from "../types.js";
import { fetchEarnVaults, type EarnClientDeps } from "./earn.js";

const targetRegistry = new Map<string, EarnTargetConfig>(defaultEarnTargets.map((target) => [target.id, target]));

export function getEtfConfig(etfId = defaultEtfId): EtfConfig {
  const etf = defaultEtfs.find((item) => item.id === etfId);
  if (!etf) {
    throw new Error(`Unknown ETF: ${etfId}`);
  }
  return etf;
}

export function listEtfs(): EtfConfig[] {
  return [...defaultEtfs];
}

export function getStrategyConfig(strategyId: string): EtfStrategyConfig {
  const strategy = defaultStrategies.find((item) => item.id === strategyId);
  if (!strategy) {
    throw new Error(`Unknown strategy: ${strategyId}`);
  }
  return strategy;
}

export function getTargetById(targetId: string): EarnTargetConfig {
  const target = targetRegistry.get(targetId);
  if (!target) {
    throw new Error(`Unknown target: ${targetId}`);
  }
  return target;
}

function registerTargets(targets: readonly EarnTargetConfig[]) {
  for (const target of targets) {
    targetRegistry.set(target.id, target);
  }
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function inferCategory(input: {
  tags: string[];
  protocolName?: string;
  name?: string;
}): EarnTargetConfig["category"] {
  const haystack = [...input.tags, input.protocolName ?? "", input.name ?? ""].join(" ").toLowerCase();
  if (
    haystack.includes("staking") ||
    haystack.includes("restaking") ||
    haystack.includes("lst") ||
    haystack.includes("lsd")
  ) {
    return "staking";
  }
  if (haystack.includes("lend") || haystack.includes("borrow") || haystack.includes("money market")) {
    return "lending";
  }
  return "vault";
}

function targetFromDiscoveryVault(vault: Awaited<ReturnType<typeof fetchEarnVaults>>[number]): EarnTargetConfig | null {
  if (!vault.address || !vault.chainId) return null;

  const protocol = vault.protocolName?.trim() || "Unknown";
  const market = vault.name?.trim() || vault.lpTokenSymbol?.trim() || vault.address;
  const id = slugify(vault.slug?.trim() || `${protocol}-${market}-${vault.chainId}`);

  const apy = vault.analytics.apyTotal ?? vault.analytics.apy7d ?? 0;
  const apy7d = vault.analytics.apy7d ?? vault.analytics.apyTotal ?? 0;

  return {
    id,
    chain: vault.network?.trim() || `Chain ${vault.chainId}`,
    chainId: vault.chainId,
    protocol,
    market,
    category: inferCategory({ tags: vault.tags, protocolName: vault.protocolName, name: vault.name }),
    toToken: vault.address,
    expectedApy: apy,
    recentApy7d: apy7d,
    thesis: "Dynamically discovered from the LI.FI Earn market and ranked by trailing 7-day yield.",
  };
}

function isDiscoveryVaultEligible(vault: Awaited<ReturnType<typeof fetchEarnVaults>>[number]): boolean {
  // LI.FI Earn sometimes omits `apyTotal` but provides `apy7d`.
  // In that case, treat the trailing metric as the "current" yield for guardrails.
  const currentApy = vault.analytics.apyTotal ?? vault.analytics.apy7d ?? 0;
  const recentApy7d = vault.analytics.apy7d ?? currentApy;
  const priceUsd = vault.lpTokenPriceUsd;

  if (serverConfig.dynamicUniverseRequirePositiveCurrentApy && currentApy <= 0) {
    return false;
  }
  if (!Number.isFinite(recentApy7d) || recentApy7d < 0 || recentApy7d > serverConfig.dynamicUniverseMaxRecentApy7d) {
    return false;
  }
  if (priceUsd !== null && (!Number.isFinite(priceUsd) || priceUsd <= 0 || priceUsd > serverConfig.dynamicUniverseMaxPriceUsd)) {
    return false;
  }
  return true;
}

export function targetFromWeightedVault(vault: WeightedVault): EarnTargetConfig {
  const target: EarnTargetConfig = {
    id: vault.targetId,
    chain: vault.chain,
    chainId: vault.chainId,
    protocol: vault.project,
    market: vault.market,
    category: vault.category,
    toToken: vault.toToken,
    expectedApy: vault.apy,
    recentApy7d: vault.recentApy7d,
    thesis: vault.thesis,
  };
  registerTargets([target]);
  return target;
}

export async function resolveDynamicUniverseFromEarn(
  strategy: EtfStrategyConfig,
  cacheTtlMs: number,
  deps: EarnClientDeps = {}
): Promise<EarnTargetConfig[]> {
  if (strategy.dynamicUniverse?.source !== "lifi-earn") return [];

  // baseOnly mode should constrain discovery at the source (LI.FI Earn query),
  // not after-the-fact, otherwise "top N" results across all chains can crowd
  // out Base vaults and leave too few candidates after filtering.
  const baseOnlyChainId = serverConfig.baseOnly ? serverConfig.baseOnlyChainId : undefined;

  const results = await Promise.all(
    strategy.dynamicUniverse.queries.map((query) =>
      fetchEarnVaults(
        {
          chainId: query.chainId ?? baseOnlyChainId,
          asset: query.asset,
          protocol: query.protocol,
          sortBy: query.sortBy,
          limit: query.limit,
        },
        cacheTtlMs,
        deps
      )
    )
  );

  const deduped = new Map<string, EarnTargetConfig>();
  for (const vault of results.flat()) {
    if (strategy.dynamicUniverse.transactionalOnly && !vault.isTransactional) continue;
    if (strategy.dynamicUniverse.redeemableOnly && !vault.isRedeemable) continue;
    if (!isDiscoveryVaultEligible(vault)) continue;
    const normalized = targetFromDiscoveryVault(vault);
    if (!normalized) continue;
    deduped.set(normalized.id, normalized);
  }

  const targets = [...deduped.values()];
  registerTargets(targets);
  return targets;
}

export async function resolveCandidateTargets(
  strategy: EtfStrategyConfig,
  cacheTtlMs: number
): Promise<EarnTargetConfig[]> {
  const filterByChain = (targets: EarnTargetConfig[]): EarnTargetConfig[] => {
    if (!serverConfig.baseOnly) return targets;
    return targets.filter((t) => t.chainId === serverConfig.baseOnlyChainId);
  };

  const staticTargets = filterByChain(strategy.candidateTargetIds.map(getTargetById));

  const dynamicTargets = serverConfig.dynamicUniverseEnabled
    ? await resolveDynamicUniverseFromEarn(strategy, cacheTtlMs)
    : [];
  if (dynamicTargets.length > 0) {
    const filteredDynamicTargets = filterByChain(dynamicTargets);
    // IMPORTANT: even when dynamic discovery succeeds, keep the static candidate set.
    // Vault-managed positions are keyed by the string `targetId` used at deploy time;
    // if we only return the latest discovered ids, keepers/oracles may miss active positions
    // created under a previous (static) universe snapshot.
    const deduped = new Map<string, EarnTargetConfig>();
    for (const t of staticTargets) deduped.set(t.id, t);
    for (const t of filteredDynamicTargets) deduped.set(t.id, t);
    const merged = [...deduped.values()];
    registerTargets(merged);
    return merged;
  }

  if (strategy.dynamicUniverse?.fallbackToStatic === false && strategy.dynamicUniverse) {
    return [];
  }

  registerTargets(staticTargets);
  return staticTargets;
}

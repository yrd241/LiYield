import { defaultEarnTargets, serverConfig } from "../config.js";
import type { EarnTargetConfig, IndexSnapshot, IndexWeightMode, LifiToken, WeightedVault } from "../types.js";
import { fetchLifiToken } from "./lifi.js";

function normalizeWeights(targets: readonly EarnTargetConfig[]): number[] {
  const total = targets.reduce((sum, target) => sum + target.targetWeightBps, 0);
  if (total <= 0) {
    return targets.map(() => 0);
  }

  let assigned = 0;
  return targets.map((target, index) => {
    const raw = Math.floor((target.targetWeightBps / total) * 10_000);
    const weight = index === targets.length - 1 ? 10_000 - assigned : raw;
    assigned += weight;
    return weight;
  });
}

export function applyWeights(targets: readonly EarnTargetConfig[], mode: IndexWeightMode): WeightedVault[] {
  if (targets.length === 0) return [];

  const weights =
    mode === "equal"
      ? targets.map((_, index) => {
          const base = Math.floor(10_000 / targets.length);
          const remainder = 10_000 - base * targets.length;
          return base + (index < remainder ? 1 : 0);
        })
      : normalizeWeights(targets);

  return targets.map((target, index) => ({
    targetId: target.id,
    poolId: target.id,
    chain: target.chain,
    chainId: target.chainId,
    project: target.protocol,
    market: target.market,
    symbol: target.market,
    toToken: target.toToken,
    category: target.category,
    tvlUsd: (serverConfig.strategyNavUsd * weights[index]) / 10_000,
    apy: target.expectedApy,
    weightBps: weights[index],
    priceUsd: null,
    composerReady: true,
    thesis: target.thesis,
  }));
}

function toUsd(value?: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mergeTokenMeta(vault: WeightedVault, token: LifiToken | null): WeightedVault {
  return {
    ...vault,
    symbol: token?.symbol ?? vault.symbol,
    priceUsd: toUsd(token?.priceUSD),
  };
}

export async function buildIndexSnapshot(cacheTtlMs: number, mode: IndexWeightMode): Promise<IndexSnapshot> {
  const baseVaults = applyWeights(defaultEarnTargets, mode);
  const enriched = await Promise.all(
    baseVaults.map(async (vault) => {
      const token = await fetchLifiToken(vault.chainId, vault.toToken, cacheTtlMs);
      return mergeTokenMeta(vault, token);
    })
  );

  return {
    computedAt: new Date().toISOString(),
    mode,
    totalTvlUsd: enriched.reduce((sum, vault) => sum + vault.tvlUsd, 0),
    vaults: enriched,
  };
}

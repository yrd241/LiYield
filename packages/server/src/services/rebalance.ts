import type { IndexSnapshot, WeightedVault } from "../types.js";

export type RebalanceDiff = {
  poolId: string;
  chain: string;
  symbol: string;
  /** Basis points delta vs previous snapshot (+ = increase target). */
  deltaWeightBps: number;
  previousWeightBps: number;
  nextWeightBps: number;
};

/** Compare two index snapshots for keeper / monitoring (not on-chain proof). */
export function diffSnapshots(prev: IndexSnapshot | null, next: IndexSnapshot): RebalanceDiff[] {
  if (!prev) {
    return next.vaults.map((v) => ({
      poolId: v.poolId,
      chain: v.chain,
      symbol: v.symbol,
      deltaWeightBps: v.weightBps,
      previousWeightBps: 0,
      nextWeightBps: v.weightBps,
    }));
  }

  const prevMap = new Map<string, WeightedVault>();
  for (const v of prev.vaults) prevMap.set(v.poolId, v);

  const out: RebalanceDiff[] = [];
  const seen = new Set<string>();

  for (const v of next.vaults) {
    seen.add(v.poolId);
    const p = prevMap.get(v.poolId);
    const prevBps = p?.weightBps ?? 0;
    out.push({
      poolId: v.poolId,
      chain: v.chain,
      symbol: v.symbol,
      deltaWeightBps: v.weightBps - prevBps,
      previousWeightBps: prevBps,
      nextWeightBps: v.weightBps,
    });
  }

  for (const v of prev.vaults) {
    if (seen.has(v.poolId)) continue;
    out.push({
      poolId: v.poolId,
      chain: v.chain,
      symbol: v.symbol,
      deltaWeightBps: -v.weightBps,
      previousWeightBps: v.weightBps,
      nextWeightBps: 0,
    });
  }

  return out;
}

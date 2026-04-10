import { defaultIndexAllowlist } from "../config.js";
import type { DefillamaYieldPool, IndexSnapshot, IndexWeightMode, WeightedVault } from "../types.js";
import { fetchAllYields } from "./defillama.js";

function normalizeProject(p: string): string {
  return p.toLowerCase().replace(/\s+/g, "-");
}

export function filterPoolsForIndex(
  pools: DefillamaYieldPool[],
  allow = defaultIndexAllowlist
): DefillamaYieldPool[] {
  const projects = new Set(allow.projects.map(normalizeProject));
  const chains = new Set(allow.chains.map((c) => c.toLowerCase()));

  const anyProject = allow.projects.length === 0;
  const anyChain = allow.chains.length === 0;

  return pools.filter((p) => {
    if (p.tvlUsd < allow.minTvlUsd) return false;
    if (!anyChain && !chains.has(p.chain.toLowerCase())) return false;
    if (!anyProject && !projects.has(normalizeProject(p.project))) return false;
    return true;
  });
}

export function applyWeights(
  pools: DefillamaYieldPool[],
  mode: IndexWeightMode
): WeightedVault[] {
  if (pools.length === 0) return [];

  const sorted = [...pools].sort((a, b) => b.tvlUsd - a.tvlUsd);

  if (mode === "equal") {
    const w = Math.floor(10_000 / sorted.length);
    const remainder = 10_000 - w * sorted.length;
    return sorted.map((p, i) => ({
      poolId: p.pool,
      chain: p.chain,
      project: p.project,
      symbol: p.symbol,
      tvlUsd: p.tvlUsd,
      apy: p.apy,
      weightBps: w + (i < remainder ? 1 : 0),
    }));
  }

  const totalTvl = sorted.reduce((s, p) => s + p.tvlUsd, 0);
  if (totalTvl <= 0) return [];

  let assigned = 0;
  const out: WeightedVault[] = sorted.map((p, i) => {
    const raw = (p.tvlUsd / totalTvl) * 10_000;
    const bps = i === sorted.length - 1 ? 10_000 - assigned : Math.floor(raw);
    assigned += bps;
    return {
      poolId: p.pool,
      chain: p.chain,
      project: p.project,
      symbol: p.symbol,
      tvlUsd: p.tvlUsd,
      apy: p.apy,
      weightBps: bps,
    };
  });
  return out;
}

export async function buildIndexSnapshot(
  cacheTtlMs: number,
  mode: IndexWeightMode
): Promise<IndexSnapshot> {
  const all = await fetchAllYields(cacheTtlMs);
  const filtered = filterPoolsForIndex(all).slice(0, defaultIndexAllowlist.maxPools);
  const vaults = applyWeights(filtered, mode);
  const totalTvlUsd = vaults.reduce((s, v) => s + v.tvlUsd, 0);

  return {
    computedAt: new Date().toISOString(),
    mode,
    totalTvlUsd,
    vaults,
  };
}

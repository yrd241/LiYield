import { env } from "./env";

export type IndexWeightMode = "strategy" | "equal";

export type WeightedVault = {
  targetId: string;
  poolId: string;
  chain: string;
  chainId: number;
  project: string;
  market: string;
  symbol: string;
  toToken: string;
  category: string;
  tvlUsd: number;
  apy: number;
  recentApy7d: number;
  weightBps: number;
  rank7d: number;
  selectedByStrategy: boolean;
  priceUsd: number | null;
  composerReady: boolean;
  thesis: string;
};

export type IndexSnapshot = {
  computedAt: string;
  mode: IndexWeightMode;
  etf: {
    id: string;
    symbol: string;
    name: string;
    description: string;
  };
  strategy: {
    id: string;
    name: string;
    description: string;
    rebalanceCadence: string;
    lookbackDays: number;
    selectionMetric: string;
    selectionTopN: number;
    weighting: string;
    candidateCount: number;
    selectedCount: number;
    nextRebalanceAt: string;
  };
  totalTvlUsd: number;
  totalShares: number;
  priceUsd: number;
  vaults: WeightedVault[];
};

export async function fetchIndex(mode: IndexWeightMode, etfId = "liyield-core"): Promise<IndexSnapshot> {
  const url = new URL("/api/index", env.apiBase);
  url.searchParams.set("mode", mode);
  url.searchParams.set("etfId", etfId);
  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return (await res.json()) as IndexSnapshot;
}

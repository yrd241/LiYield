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
  navSource?: "onchain" | "fallback";
};

export type EtfPricePoint = {
  etfId: string;
  timestamp: string;
  priceUsd: number;
  navUsd: number;
  totalShares: number;
};

export type TradingTerm = {
  termId: string;
  termIdHex: `0x${string}`;
  sequence: number;
  durationDays: number;
  baseRateBps: number;
  rateScalarBps: number;
  startsAt: string;
  maturityAt: string;
  createdAt: string;
  source: "bootstrap" | "scheduler" | "manual";
  configuredOnchainAt?: string;
  configureTxHash?: string;
  status: "upcoming" | "active" | "matured";
};

export async function fetchIndex(mode: IndexWeightMode, etfId = "liyield-core"): Promise<IndexSnapshot> {
  const url = new URL("/api/index", env.apiBase);
  url.searchParams.set("mode", mode);
  url.searchParams.set("etfId", etfId);
  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return (await res.json()) as IndexSnapshot;
}

export async function fetchPriceHistory(etfId = "liyield-core", limit = 48): Promise<EtfPricePoint[]> {
  const url = new URL(`/api/etfs/${etfId}/price/history`, env.apiBase);
  url.searchParams.set("limit", String(limit));
  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${res.status}`);
  const json = (await res.json()) as { etfId: string; history: EtfPricePoint[] };
  return json.history;
}

export async function fetchTradingTerms(): Promise<{
  activeTerm: TradingTerm | null;
  upcomingTerm: TradingTerm | null;
}> {
  const url = new URL("/api/terms/trading", env.apiBase);
  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return (await res.json()) as {
    activeTerm: TradingTerm | null;
    upcomingTerm: TradingTerm | null;
  };
}

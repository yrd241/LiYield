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
  termName?: string;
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

export type MarketOraclePublishResult = {
  kind: "baseRate" | "markRate" | "collateralPrice";
  status: "published" | "skipped";
  txHash?: string;
  termId?: string;
};

export type MarketOracleUpdate = {
  computedAt: string;
  etfId: string;
  termId: string;
  baseRateBps: number;
  baseRateSource: "weighted-selected-apy7d" | "active-term-base-rate" | "nav-lookback-return";
  collateralPriceUsd: number;
  collateralPriceUsdAtomic: string;
  markRateBps: number;
  markRateSource: "weighted-selected-apy7d" | "active-term-base-rate" | "nav-lookback-return";
  collateralPriceSource: "index-price";
};

export type MarketOracleCycleResult = {
  update: MarketOracleUpdate;
  updates?: MarketOracleUpdate[];
  stored?: {
    stateId: string;
    termId: string;
    createdAt: string;
  };
  storedStates?: Array<{
    stateId: string;
    termId: string;
    createdAt: string;
  }>;
  published: MarketOraclePublishResult[];
};

export type TermStatusSnapshot = {
  termId: string;
  term: TradingTerm | null;
  latestPoint: {
    computedAt: string;
    markRateBps: number;
    indicativeApy: number;
    annualizedRate: number;
    collateralPriceUsd: number;
  } | null;
  summary: {
    pointCount: number;
    latestIndicativeApy: number | null;
    latestAnnualizedRate: number | null;
    realizedIndicativeApy: number | null;
    realizedAnnualizedRate: number | null;
    settlementStatus: "untracked" | "tracking" | "ready_to_settle" | "settled";
  };
};

export type TermApyCurvePoint = {
  computedAt: string;
  markRateBps: number;
  indicativeApy: number;
  annualizedRate: number;
  collateralPriceUsd: number;
};

export type TermApyCurveSnapshot = {
  termId: string;
  points: TermApyCurvePoint[];
  latestPoint: TermApyCurvePoint | null;
  summary: {
    pointCount: number;
    latestComputedAt: string | null;
    latestMarkRateBps: number | null;
    latestIndicativeApy: number | null;
    latestAnnualizedRate: number | null;
    latestCollateralPriceUsd: number | null;
    settlementStatus: "untracked" | "tracking" | "ready_to_settle" | "settled";
    startReportId: string | null;
    endReportId: string | null;
    latestReportId: string | null;
    settledAt: string | null;
    realizedRateBps: number | null;
    realizedApy: number | null;
    realizedAnnualizedRate: number | null;
  };
  settlement: {
    realizedRateBps: number;
    realizedApy: number;
    annualizedRate: number;
    settledAt: string | null;
  } | null;
};

export type TermCurveWindow = "1h" | "6h" | "24h" | "7d";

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

export async function fetchTermStatus(termId: string): Promise<TermStatusSnapshot> {
  const url = new URL("/api/oracle/term-status", env.apiBase);
  url.searchParams.set("termId", termId);
  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return (await res.json()) as TermStatusSnapshot;
}

export async function fetchTermApyCurve(
  termId: string,
  options: { limit?: number; window?: TermCurveWindow } = {}
): Promise<TermApyCurveSnapshot> {
  const url = new URL("/api/oracle/term-apy-curve", env.apiBase);
  url.searchParams.set("termId", termId);
  url.searchParams.set("limit", String(options.limit ?? 72));
  if (options.window) {
    url.searchParams.set("window", options.window);
  }
  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return (await res.json()) as TermApyCurveSnapshot;
}

export async function triggerMarketOracleCycle(input: {
  etfId?: string;
  termId?: string;
  publish?: boolean;
} = {}): Promise<MarketOracleCycleResult> {
  const url = new URL("/api/oracle/market-state", env.apiBase);
  const res = await fetch(url.toString(), {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      etfId: input.etfId,
      termId: input.termId,
      publish: input.publish ?? false,
    }),
  });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return (await res.json()) as MarketOracleCycleResult;
}

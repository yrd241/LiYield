export type IndexWeightMode = "strategy" | "equal";
export type RebalanceCadence = "weekly";
export type StrategyMetric = "apy_7d";
export type StrategyWeighting = "equal";

export type EarnTargetConfig = {
  id: string;
  chain: string;
  chainId: number;
  protocol: string;
  market: string;
  category: "staking" | "vault" | "lending";
  toToken: string;
  expectedApy: number;
  recentApy7d: number;
  thesis: string;
};

export type EtfStrategyConfig = {
  id: string;
  name: string;
  description: string;
  rebalanceCadence: RebalanceCadence;
  lookbackDays: number;
  selectionMetric: StrategyMetric;
  selectionTopN: number;
  weighting: StrategyWeighting;
  candidateTargetIds: string[];
};

export type EtfConfig = {
  id: string;
  symbol: string;
  name: string;
  description: string;
  strategyId: string;
  totalShares: number;
  navUsd: number;
};

export type LifiToken = {
  address: string;
  chainId: number;
  symbol: string;
  name?: string;
  decimals?: number;
  priceUSD?: string;
  logoURI?: string;
};

export type WeightedVault = {
  targetId: string;
  poolId: string;
  chain: string;
  chainId: number;
  project: string;
  market: string;
  symbol: string;
  toToken: string;
  category: EarnTargetConfig["category"];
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

export type StrategySummary = {
  id: string;
  name: string;
  description: string;
  rebalanceCadence: RebalanceCadence;
  lookbackDays: number;
  selectionMetric: StrategyMetric;
  selectionTopN: number;
  weighting: StrategyWeighting;
  candidateCount: number;
  selectedCount: number;
  nextRebalanceAt: string;
};

export type EtfSummary = {
  id: string;
  symbol: string;
  name: string;
  description: string;
};

export type EtfPricePoint = {
  etfId: string;
  timestamp: string;
  priceUsd: number;
  navUsd: number;
  totalShares: number;
};

export type IndexSnapshot = {
  computedAt: string;
  mode: IndexWeightMode;
  etf: EtfSummary;
  strategy: StrategySummary;
  totalTvlUsd: number;
  totalShares: number;
  priceUsd: number;
  vaults: WeightedVault[];
};

export type AllocationPlanRequest = {
  etfId?: string;
  treasuryChain: number;
  treasuryToken: string;
  investableAmount: string;
  treasuryAddress: string;
  recipientAddress?: string;
  mode?: IndexWeightMode;
  slippage?: number;
};

export type QuoteSummary = {
  tool?: string;
  fromAmount: string;
  toAmount?: string;
  toAmountMin?: string;
  executionDuration?: number;
};

export type AllocationPlanItem = {
  targetId: string;
  chain: string;
  chainId: number;
  project: string;
  market: string;
  symbol: string;
  weightBps: number;
  allocatedAmount: string;
  toToken: string;
  expectedApy: number;
  recentApy7d: number;
  rank7d: number;
  thesis: string;
  quote: QuoteSummary | null;
  error?: string;
};

export type AllocationPlan = {
  computedAt: string;
  mode: IndexWeightMode;
  etf: EtfSummary;
  treasury: {
    chainId: number;
    token: string;
    investableAmount: string;
    treasuryAddress: string;
    recipientAddress: string;
    slippage: number;
  };
  allocations: AllocationPlanItem[];
};

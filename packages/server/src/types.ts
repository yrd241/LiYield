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

export type EarnUniverseQuery = {
  chainId?: number;
  asset?: string;
  protocol?: string;
  sortBy?: "apy" | "tvl";
  limit?: number;
};

export type DynamicUniverseConfig = {
  source: "lifi-earn";
  queries: EarnUniverseQuery[];
  transactionalOnly?: boolean;
  redeemableOnly?: boolean;
  fallbackToStatic?: boolean;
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
  dynamicUniverse?: DynamicUniverseConfig;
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

export type EarnVaultAnalytics = {
  apyBase: number | null;
  apyReward: number | null;
  apyTotal: number | null;
  apy1d: number | null;
  apy7d: number | null;
  apy30d: number | null;
  tvlUsd: number | null;
  updatedAt?: string;
  syncedAt?: string;
};

export type EarnVaultData = {
  address: string;
  chainId: number;
  network?: string;
  slug?: string;
  name?: string;
  description?: string | null;
  protocolName?: string;
  underlyingSymbols: string[];
  lpTokenSymbol?: string;
  lpTokenPriceUsd: number | null;
  tags: string[];
  isTransactional: boolean;
  isRedeemable: boolean;
  analytics: EarnVaultAnalytics;
};

export type EarnPortfolioPosition = {
  chainId: number;
  protocolName: string;
  assetAddress: string;
  assetSymbol: string;
  assetDecimals?: number;
  balanceUsd: string;
  balanceNative: string;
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
  earnDataUpdatedAt?: string;
  earnDataSource?: "lifi-earn" | "static";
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
  /** Set on API responses: vault `totalAssets` read vs ETF config fallbacks. */
  navSource?: "onchain" | "fallback";
};

export type EarnDataSnapshot = {
  snapshotId: string;
  computedAt: string;
  etfId: string;
  mode: IndexWeightMode;
  strategyId: string;
  selectedTargetIds: string[];
  vaults: WeightedVault[];
};

export type ManagedTermBasket = {
  termId: string;
  etfId: string;
  mode: IndexWeightMode;
  capturedAt: string;
  snapshotComputedAt: string;
  earnSnapshotComputedAt: string | null;
  candidateVaults: WeightedVault[];
  selectedVaults: WeightedVault[];
  source: "persisted-snapshot" | "live-fallback";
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

export type LifiTransactionRequest = {
  from?: string;
  to: string;
  data?: string;
  value?: string;
  gasLimit?: string;
  gasPrice?: string;
  chainId?: number;
};

export type LifiQuoteStep = {
  id?: string;
  type?: string;
  tool?: string;
  toolDetails?: {
    key?: string;
    name?: string;
  };
  action?: {
    fromChainId?: number;
    toChainId?: number;
  };
  estimate?: {
    tool?: string;
  };
};

export type QuoteSummary = {
  tool?: string;
  fromAmount: string;
  toAmount?: string;
  toAmountMin?: string;
  executionDuration?: number;
  approvalAddress?: string;
  routeId?: string;
  transactionRequest?: LifiTransactionRequest;
  includedSteps?: LifiQuoteStep[];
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

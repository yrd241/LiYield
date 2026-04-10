export type IndexWeightMode = "strategy" | "equal";

export type EarnTargetConfig = {
  id: string;
  chain: string;
  chainId: number;
  protocol: string;
  market: string;
  category: "staking" | "vault" | "lending";
  toToken: string;
  targetWeightBps: number;
  expectedApy: number;
  thesis: string;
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
  weightBps: number;
  priceUsd: number | null;
  composerReady: boolean;
  thesis: string;
  /** Share of index NAV in basis points (10000 = 100%). */
};

export type IndexSnapshot = {
  computedAt: string;
  mode: IndexWeightMode;
  totalTvlUsd: number;
  vaults: WeightedVault[];
};

export type AllocationPlanRequest = {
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
  thesis: string;
  quote: QuoteSummary | null;
  error?: string;
};

export type AllocationPlan = {
  computedAt: string;
  mode: IndexWeightMode;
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

/** Raw pool row from https://yields.llama.fi/pools (subset). */
export type DefillamaYieldPool = {
  chain: string;
  project: string;
  symbol: string;
  pool: string;
  tvlUsd: number;
  apy: number;
  apyBase?: number;
  apyReward?: number;
  underlyingTokens?: string[];
  poolMeta?: string | null;
};

export type IndexWeightMode = "tvl" | "equal";

export type WeightedVault = {
  poolId: string;
  chain: string;
  project: string;
  symbol: string;
  tvlUsd: number;
  apy: number;
  weightBps: number;
  /** Share of index TVL in basis points (10000 = 100%). */
};

export type IndexSnapshot = {
  computedAt: string;
  mode: IndexWeightMode;
  totalTvlUsd: number;
  vaults: WeightedVault[];
};

export type LifiRouteHint = {
  description: string;
  /** Target vault receipt token — use as `toToken` in LI.FI quote for Composer deposit. */
  toToken: string;
  toChainId: number;
  /** Example source: USDC on same chain — tune per UI. */
  suggestedFromToken?: string;
};

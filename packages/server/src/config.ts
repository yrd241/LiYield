import process from "node:process";

export const defaultEarnTargets = [
  {
    id: "lido-wsteth-ethereum",
    chain: "Ethereum",
    chainId: 1,
    protocol: "Lido",
    market: "wstETH",
    category: "staking",
    toToken: "0x7f39c581f595b53c5cb5bb49d6b0b8d5ffbdb8a9",
    targetWeightBps: 5500,
    expectedApy: 3.4,
    thesis: "Core ETH staking sleeve with deep liquidity and broad LI.FI support.",
  },
  {
    id: "morpho-steakhouse-usdc-base",
    chain: "Base",
    chainId: 8453,
    protocol: "Morpho",
    market: "Steakhouse USDC",
    category: "vault",
    toToken: "0x7BfA7C4f149E7415b73bdeDfe609237e29CBF34A",
    targetWeightBps: 4500,
    expectedApy: 7.1,
    thesis: "USD lending sleeve for the index, routed as a Base vault receipt token via Composer.",
  },
] as const;

export const serverConfig = {
  port: Number(process.env.PORT) || 8787,
  /** Cache LI.FI token metadata for this many ms. */
  lifiCacheTtlMs: 5 * 60 * 1000,
  /** Optional bearer token for /api/keeper/* and /api/admin/* */
  adminToken: process.env.LIYIELD_ADMIN_TOKEN ?? "",
  /** Optional LI.FI partner API key. */
  lifiApiKey: process.env.LIFI_API_KEY ?? "",
  /** Base URL for LI.FI API. */
  lifiApiBaseUrl: process.env.LIFI_API_BASE_URL ?? "https://li.quest/v1",
  /** Synthetic index notional for dashboard allocations until live NAV accounting is wired in. */
  strategyNavUsd: Number(process.env.LIYIELD_INDEX_NAV_USD) || 1_000_000,
};

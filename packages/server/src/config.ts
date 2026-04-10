import process from "node:process";

import type { EarnTargetConfig, EtfConfig, EtfStrategyConfig } from "./types.js";

export const defaultEarnTargets: readonly EarnTargetConfig[] = [
  {
    id: "ethena-susde-ethereum",
    chain: "Ethereum",
    chainId: 1,
    protocol: "Ethena",
    market: "sUSDe",
    category: "vault",
    toToken: "0x9D39A5DE30E57443BFF2A8307A4256C8797A3497",
    expectedApy: 8.4,
    recentApy7d: 8.8,
    thesis: "High-yield stable sleeve selected when short-term cash-and-carry conditions are strong.",
  },
  {
    id: "morpho-steakhouse-usdc-base",
    chain: "Base",
    chainId: 8453,
    protocol: "Morpho",
    market: "Steakhouse USDC",
    category: "vault",
    toToken: "0x7BfA7C4f149E7415b73bdeDfe609237e29CBF34A",
    expectedApy: 7.1,
    recentApy7d: 7.5,
    thesis: "USD lending sleeve on Base, used when recent lending yield remains competitive.",
  },
  {
    id: "renzo-ezeth-ethereum",
    chain: "Ethereum",
    chainId: 1,
    protocol: "Renzo",
    market: "ezETH",
    category: "staking",
    toToken: "0xbf5495Efe5DB9ce00f80364C8B423567e58d2110",
    expectedApy: 5.4,
    recentApy7d: 5.6,
    thesis: "Liquid restaking sleeve for higher ETH beta when 7-day yield ranks near the top.",
  },
  {
    id: "etherfi-weeth-ethereum",
    chain: "Ethereum",
    chainId: 1,
    protocol: "Ether.fi",
    market: "weETH",
    category: "staking",
    toToken: "0xcd5fE23C85820F7B72D0926FC9B05B43E359b7ee",
    expectedApy: 4.7,
    recentApy7d: 4.9,
    thesis: "ETH staking sleeve with solid carry, retained only when its recent yield stays in the top set.",
  },
  {
    id: "lido-wsteth-ethereum",
    chain: "Ethereum",
    chainId: 1,
    protocol: "Lido",
    market: "wstETH",
    category: "staking",
    toToken: "0x7f39c581f595b53c5cb5bb49d6b0b8d5ffbdb8a9",
    expectedApy: 3.4,
    recentApy7d: 3.5,
    thesis: "Deep-liquidity staking sleeve that acts as fallback when other sleeves lose momentum.",
  },
] as const;

export const defaultStrategies: readonly EtfStrategyConfig[] = [
  {
    id: "weekly-top3-apy7d",
    name: "Weekly Top 3 APY",
    description: "Rebalance weekly into the three pools with the highest trailing 7-day yield, equally weighted.",
    rebalanceCadence: "weekly",
    lookbackDays: 7,
    selectionMetric: "apy_7d",
    selectionTopN: 3,
    weighting: "equal",
    candidateTargetIds: defaultEarnTargets.map((target) => target.id),
  },
] as const;

export const defaultEtfs: readonly EtfConfig[] = [
  {
    id: "liyield-core",
    symbol: "liYIELD",
    name: "LiYield Core ETF",
    description: "Weekly top-3 momentum ETF over supported Earn targets.",
    strategyId: "weekly-top3-apy7d",
    totalShares: 1_000_000,
    navUsd: 1_000_000,
  },
] as const;

export const defaultEtfId = defaultEtfs[0].id;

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
  /** Default history length returned by the price history endpoint. */
  priceHistoryLimit: Number(process.env.LIYIELD_PRICE_HISTORY_LIMIT) || 52,
  /** Enable background snapshot + price recording on an interval. */
  autoRefreshEnabled: process.env.LIYIELD_AUTO_REFRESH_ENABLED !== "false",
  /** Background refresh interval in milliseconds. Default: 1 hour. */
  autoRefreshIntervalMs: Number(process.env.LIYIELD_AUTO_REFRESH_INTERVAL_MS) || 60 * 60 * 1000,
  /** Delay before the first scheduled refresh after boot. Default: 10 seconds. */
  autoRefreshInitialDelayMs: Number(process.env.LIYIELD_AUTO_REFRESH_INITIAL_DELAY_MS) || 10 * 1000,
};

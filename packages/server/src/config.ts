import { config as loadEnv } from "dotenv";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import type { EarnTargetConfig, EtfConfig, EtfStrategyConfig } from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__dirname, "../.env") });

const isNodeTestRuntime = process.execArgv.includes("--test");

/**
 * Read vault NAV from chain for `/api/index` and index snapshots.
 * Evaluated per call so tests can toggle `process.env` without reloading modules.
 */
export function readVaultNavOnchainEnabled(): boolean {
  return isNodeTestRuntime
    ? process.env.LIYIELD_VAULT_NAV_ONCHAIN_ENABLED === "true"
    : process.env.LIYIELD_VAULT_NAV_ONCHAIN_ENABLED !== "false";
}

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
    description: "Rebalance weekly into the three Base pools with the highest trailing 7-day yield, equally weighted.",
    rebalanceCadence: "weekly",
    lookbackDays: 7,
    selectionMetric: "apy_7d",
    selectionTopN: 3,
    weighting: "equal",
    candidateTargetIds: defaultEarnTargets
      .filter((target) => target.chainId === 8453)
      .map((target) => target.id),
    dynamicUniverse: {
      source: "lifi-earn",
      queries: [
        { chainId: 8453, sortBy: "apy", limit: 10 },
      ],
      transactionalOnly: true,
      redeemableOnly: true,
      fallbackToStatic: true,
    },
  },
] as const;

export const defaultEtfs: readonly EtfConfig[] = [
  {
    id: "liyield-core",
    symbol: "liYIELD",
    name: "LiYield Core ETF",
    description: "Weekly top-3 momentum ETF over supported Earn targets.",
    strategyId: "weekly-top3-apy7d",
    totalShares: 0.01,
    navUsd: 0.01,
  },
] as const;

export const defaultEtfId = defaultEtfs[0].id;

export const serverConfig = {
  port: Number(process.env.PORT) || 8787,
  /** Demo mode: restrict candidate targets to Base (chainId 8453) only. */
  baseOnly:
    process.env.LIYIELD_BASE_ONLY === "true" ||
    process.env.LIYIELD_BASE_ONLY === "1",
  /** ChainId used when `baseOnly` is enabled (defaults to Base mainnet). */
  baseOnlyChainId: Number(process.env.LIYIELD_BASE_ONLY_CHAIN_ID) || 8453,
  /** Cache LI.FI token metadata for this many ms. */
  lifiCacheTtlMs: 5 * 60 * 1000,
  /** Optional bearer token for /api/keeper/* and /api/admin/* */
  adminToken: process.env.LIYIELD_ADMIN_TOKEN ?? "",
  /** Optional LI.FI partner API key. */
  lifiApiKey: process.env.LIFI_API_KEY ?? "",
  /** Base URL for LI.FI API. */
  lifiApiBaseUrl: process.env.LIFI_API_BASE_URL ?? "https://li.quest/v1",
  /** Base URL for LI.FI Earn Data API. */
  lifiEarnApiBaseUrl: process.env.LIFI_EARN_API_BASE_URL ?? "https://earn.li.fi/v1",
  /** Enable dynamic candidate-universe discovery from LI.FI Earn. Defaults to off under node --test. */
  dynamicUniverseEnabled: process.env.LIYIELD_DYNAMIC_UNIVERSE_ENABLED
    ? process.env.LIYIELD_DYNAMIC_UNIVERSE_ENABLED !== "false"
    : !isNodeTestRuntime,
  /** Guardrail: reject dynamically discovered vaults whose current APY is non-positive. */
  dynamicUniverseRequirePositiveCurrentApy:
    process.env.LIYIELD_DYNAMIC_UNIVERSE_REQUIRE_POSITIVE_CURRENT_APY !== "false",
  /** Guardrail: ignore dynamically discovered vaults with implausibly high trailing 7d APY. */
  dynamicUniverseMaxRecentApy7d: Number(process.env.LIYIELD_DYNAMIC_UNIVERSE_MAX_RECENT_APY7D) || 50,
  /** Guardrail: ignore dynamically discovered vaults with implausible share prices. */
  dynamicUniverseMaxPriceUsd: Number(process.env.LIYIELD_DYNAMIC_UNIVERSE_MAX_PRICE_USD) || 1_000_000,
  /** Default history length returned by the price history endpoint. */
  priceHistoryLimit: Number(process.env.LIYIELD_PRICE_HISTORY_LIMIT) || 52,
  /** Enable background snapshot + price recording on an interval. */
  autoRefreshEnabled: process.env.LIYIELD_AUTO_REFRESH_ENABLED !== "false",
  /** Background refresh interval in milliseconds. Default: 1 minute for local demo visibility. */
  autoRefreshIntervalMs: Number(process.env.LIYIELD_AUTO_REFRESH_INTERVAL_MS) || 60 * 1000,
  /** Delay before the first scheduled refresh after boot. Default: 10 seconds. */
  autoRefreshInitialDelayMs: Number(process.env.LIYIELD_AUTO_REFRESH_INITIAL_DELAY_MS) || 10 * 1000,
  /** Enable background LI.FI Earn data persistence on an interval. */
  earnSnapshotEnabled: process.env.LIYIELD_EARN_SNAPSHOT_ENABLED !== "false",
  /** LI.FI Earn refresh cadence is roughly 15 minutes, so this should not be materially lower in production. */
  earnSnapshotIntervalMs: Number(process.env.LIYIELD_EARN_SNAPSHOT_INTERVAL_MS) || 15 * 60 * 1000,
  /** Delay before the first scheduled Earn snapshot after boot. Default: 15 seconds. */
  earnSnapshotInitialDelayMs: Number(process.env.LIYIELD_EARN_SNAPSHOT_INITIAL_DELAY_MS) || 15 * 1000,
  /** Max locally persisted Earn snapshots per ETF in the local SQLite store. */
  earnSnapshotHistoryLimit: Number(process.env.LIYIELD_EARN_SNAPSHOT_HISTORY_LIMIT) || 1000,
  /** Path to the deployment file used by server-side keepers (default: Base mainnet manifest in repo). */
  keeperDeploymentFile:
    process.env.LIYIELD_KEEPER_DEPLOYMENT_FILE ?? "packages/contracts/deployments/contracts.base.json",
  /** Keeper private key used for on-chain transactions. Falls back to PRIVATE_KEY for simple local startup. */
  keeperPrivateKey: process.env.LIYIELD_KEEPER_PRIVATE_KEY ?? process.env.PRIVATE_KEY ?? "",
  /** Optional override for the keeper executor/recipient address. */
  keeperExecutorAddress: process.env.LIYIELD_KEEPER_EXECUTOR_ADDRESS ?? "",
  /**
   * When true, keeper skips on-chain `setTreasuryRecipient` auto-approval before deploy.
   * Use only if you have pre-approved recipients on the vault (e.g. LiYieldExecutor).
   */
  skipVaultTreasuryRecipientApproval: process.env.LIYIELD_SKIP_VAULT_TREASURY_RECIPIENT_APPROVAL === "true",
  /** Enable automatic keeper rebalancing. */
  keeperSchedulerEnabled: process.env.LIYIELD_KEEPER_SCHEDULER_ENABLED !== "false",
  /** How often the keeper cycle should run. Default: 1 hour. */
  keeperSchedulerIntervalMs: Number(process.env.LIYIELD_KEEPER_SCHEDULER_INTERVAL_MS) || 60 * 60 * 1000,
  /** Delay before the first keeper cycle after boot. Default: 20 seconds. */
  keeperSchedulerInitialDelayMs: Number(process.env.LIYIELD_KEEPER_SCHEDULER_INITIAL_DELAY_MS) || 20 * 1000,
  /** Polling interval for LI.FI route status reconciliation. Default: 30 seconds. */
  keeperRouteStatusPollIntervalMs: Number(process.env.LIYIELD_KEEPER_ROUTE_STATUS_POLL_INTERVAL_MS) || 30 * 1000,
  /** Oracle private key used for on-chain valuation and settlement publishing. Falls back to keeper key / PRIVATE_KEY. */
  oraclePrivateKey: process.env.LIYIELD_ORACLE_PRIVATE_KEY ?? process.env.LIYIELD_KEEPER_PRIVATE_KEY ?? process.env.PRIVATE_KEY ?? "",
  /** Address whose LI.FI Earn portfolio should be used as the oracle value source. */
  oraclePortfolioOwner: process.env.LIYIELD_ORACLE_PORTFOLIO_OWNER ?? "",
  /** Whether background oracle valuation cycles should run automatically. */
  oracleSchedulerEnabled: process.env.LIYIELD_ORACLE_SCHEDULER_ENABLED !== "false",
  /** Oracle valuation scheduler cadence in milliseconds. Default: 15 minutes. */
  oracleSchedulerIntervalMs: Number(process.env.LIYIELD_ORACLE_SCHEDULER_INTERVAL_MS) || 15 * 60 * 1000,
  /** Initial delay before the first oracle cycle. Default: 25 seconds. */
  oracleSchedulerInitialDelayMs: Number(process.env.LIYIELD_ORACLE_SCHEDULER_INITIAL_DELAY_MS) || 25 * 1000,
  /** When true, scheduled/manual oracle valuation cycles also publish on-chain. */
  oracleAutoPublishEnabled: process.env.LIYIELD_ORACLE_AUTO_PUBLISH_ENABLED !== "false",
  /** Default publish mode for oracle valuation cycles. */
  oraclePublishMode: (process.env.LIYIELD_ORACLE_PUBLISH_MODE ?? "position") as "position" | "target",
  /** Whether the market oracle scheduler should update mark rate + collateral USD price automatically. */
  marketOracleSchedulerEnabled: process.env.LIYIELD_MARKET_ORACLE_SCHEDULER_ENABLED !== "false",
  /** Market oracle cadence in milliseconds. Default: 1 hour. */
  marketOracleSchedulerIntervalMs: Number(process.env.LIYIELD_MARKET_ORACLE_SCHEDULER_INTERVAL_MS) || 60 * 60 * 1000,
  /** Initial delay before the first market oracle cycle. Default: 35 seconds. */
  marketOracleSchedulerInitialDelayMs: Number(process.env.LIYIELD_MARKET_ORACLE_SCHEDULER_INITIAL_DELAY_MS) || 35 * 1000,
  /** When true, scheduled market oracle cycles also publish mark rate + collateral USD price on-chain. */
  marketOracleAutoPublishEnabled: process.env.LIYIELD_MARKET_ORACLE_AUTO_PUBLISH_ENABLED !== "false",
  /** Enable automatic term lifecycle management. */
  termSchedulerEnabled: process.env.LIYIELD_TERM_SCHEDULER_ENABLED !== "false",
  /** Term lifecycle scheduler cadence in milliseconds. Default: 1 hour. */
  termSchedulerIntervalMs: Number(process.env.LIYIELD_TERM_SCHEDULER_INTERVAL_MS) || 60 * 60 * 1000,
  /** Initial delay before the first term lifecycle check. Default: 30 seconds. */
  termSchedulerInitialDelayMs: Number(process.env.LIYIELD_TERM_SCHEDULER_INITIAL_DELAY_MS) || 30 * 1000,
  /** Default term duration in days. */
  termDurationDays: Number(process.env.LIYIELD_TERM_DURATION_DAYS) || 7,
  /** How far ahead of maturity a next term should be prepared. Default: 24 hours. */
  termRolloverLeadMs: Number(process.env.LIYIELD_TERM_ROLLOVER_LEAD_MS) || 24 * 60 * 60 * 1000,
  /** Default term base fixed rate used for new term creation. */
  termBaseRateBps: Number(process.env.LIYIELD_TERM_BASE_RATE_BPS) || 500,
  /** Default term rate scalar used for new term creation. */
  termRateScalarBps: Number(process.env.LIYIELD_TERM_RATE_SCALAR_BPS) || 1000,
  /** Private key used for on-chain term configuration. Falls back to keeper key / PRIVATE_KEY when unset. */
  termManagerPrivateKey:
    process.env.LIYIELD_TERM_MANAGER_PRIVATE_KEY ?? process.env.LIYIELD_KEEPER_PRIVATE_KEY ?? process.env.PRIVATE_KEY ?? "",
  /** When true, active terms are configured on-chain automatically. */
  termAutoConfigureOnchainEnabled: process.env.LIYIELD_TERM_AUTO_CONFIGURE_ONCHAIN_ENABLED !== "false",
};

export function rpcUrlForChain(chainId: number): string {
  if (chainId === 8453) {
    const base =
      process.env.LIYIELD_BASE_RPC_URL ??
      process.env.LIYIELD_RPC_URL_8453 ??
      process.env.LIYIELD_RPC_URL;
    if (base && base.length > 0) return base;
    return "wss://base.drpc.org";
  }
  const envKey = `LIYIELD_RPC_URL_${chainId}`;
  const fromSpecific = process.env[envKey];
  if (fromSpecific && fromSpecific.length > 0) return fromSpecific;
  const fromDefault = process.env.LIYIELD_RPC_URL;
  if (fromDefault && fromDefault.length > 0) return fromDefault;
  if (chainId === 31337) return "http://127.0.0.1:8545";
  throw new Error(`Missing RPC URL for chain ${chainId}. Set ${envKey} or LIYIELD_RPC_URL.`);
}

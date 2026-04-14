import { serverConfig } from "../config.js";
import type { EarnPortfolioPosition, EarnVaultData } from "../types.js";

type CacheEntry<T> = {
  at: number;
  value: T;
};

export type EarnVaultsQuery = {
  chainId?: number;
  asset?: string;
  protocol?: string;
  sortBy?: "apy" | "tvl";
  limit?: number;
  cursor?: string;
};

export type EarnClientDeps = {
  fetcher?: typeof fetch;
  now?: () => number;
};

type UnknownRecord = Record<string, unknown>;

const earnVaultCache = new Map<string, CacheEntry<EarnVaultData | null>>();
const earnVaultListCache = new Map<string, CacheEntry<EarnVaultData[]>>();

function apiUrl(path: string): URL {
  const base = serverConfig.lifiEarnApiBaseUrl.endsWith("/")
    ? serverConfig.lifiEarnApiBaseUrl
    : `${serverConfig.lifiEarnApiBaseUrl}/`;
  return new URL(path, base);
}

function getHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    accept: "application/json",
  };

  if (serverConfig.lifiApiKey) {
    headers["x-lifi-api-key"] = serverConfig.lifiApiKey;
  }

  return headers;
}

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === "object" ? (value as UnknownRecord) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function apyToPercent(value: unknown): number | null {
  const parsed = asNumber(value);
  if (parsed === null) return null;
  return Math.abs(parsed) <= 1 ? parsed * 100 : parsed;
}

function toStringArray(value: unknown): string[] {
  return asArray(value)
    .map((item) => {
      if (typeof item === "string") return item;
      const record = asRecord(item);
      return asString(record.symbol) ?? asString(record.name);
    })
    .filter((item): item is string => Boolean(item));
}

function firstDefined<T>(...values: Array<T | undefined | null>): T | undefined {
  return values.find((value): value is T => value !== undefined && value !== null);
}

function normalizeVault(raw: unknown): EarnVaultData {
  const vault = asRecord(raw);
  const analytics = asRecord(firstDefined(vault.analytics, vault.metrics, vault.apy));
  const analyticsApy = asRecord(analytics.apy);
  const analyticsTvl = asRecord(analytics.tvl);
  const analyticsApyValue = asNumber(analytics.apy);
  const analyticsTvlValue = asNumber(analytics.tvl);
  const lpToken = asRecord(firstDefined(vault.lpToken, vault.shareToken, vault.token));
  const protocol = asRecord(vault.protocol);
  const network = asRecord(vault.network);
  const capabilities = asRecord(firstDefined(vault.capabilities, vault.transactionalCapabilities));
  const vaultApy = asRecord(vault.apy);
  const vaultTvl = asRecord(firstDefined(vault.tvl, vault.totalValueLocked));
  const vaultApyValue = asNumber(vault.apy);
  const vaultTvlValue = asNumber(firstDefined(vault.tvl, vault.totalValueLocked));

  const chainId = asNumber(firstDefined(vault.chainId, network.chainId)) ?? 0;
  const address = asString(firstDefined(vault.address, vault.vaultAddress, lpToken.address)) ?? "";
  const apyTotal = firstDefined(
    analyticsApy.total,
    analyticsApyValue,
    analytics.totalApy,
    analytics.apyTotal,
    analytics.netApy,
    vaultApy.total,
    vaultApyValue,
    vault.apy,
    vault.expectedApy
  );
  const tvlUsd = firstDefined(
    analyticsTvl.usd,
    analyticsTvlValue,
    analytics.tvlUsd,
    vaultTvl.usd,
    vaultTvlValue,
    vault.tvlUsd,
    vault.totalValueLockedUsd
  );

  return {
    address,
    chainId,
    network: asString(firstDefined(vault.network, network.name, vault.chain)),
    slug: asString(firstDefined(vault.slug, vault.id)),
    name: asString(firstDefined(vault.name, vault.marketName)),
    description: asString(vault.description) ?? null,
    protocolName: asString(firstDefined(vault.protocolName, protocol.name, protocol.slug)),
    underlyingSymbols: toStringArray(firstDefined(vault.underlyingTokens, vault.assets, vault.underlyings)),
    lpTokenSymbol: asString(firstDefined(vault.symbol, lpToken.symbol)),
    lpTokenPriceUsd: asNumber(firstDefined(vault.priceUsd, vault.priceUSD, lpToken.priceUsd, lpToken.priceUSD)),
    tags: toStringArray(vault.tags),
    isTransactional: Boolean(firstDefined(vault.isTransactional, capabilities.deposit, capabilities.deposits, vault.depositSupported)),
    isRedeemable: Boolean(firstDefined(vault.isRedeemable, capabilities.withdraw, capabilities.withdrawals, vault.withdrawSupported)),
    analytics: {
      apyBase: apyToPercent(firstDefined(analyticsApy.base, analytics.baseApy, analytics.apyBase, vaultApy.base)),
      apyReward: apyToPercent(firstDefined(analyticsApy.reward, analytics.rewardApy, analytics.apyReward, vaultApy.reward)),
      apyTotal: apyToPercent(apyTotal),
      apy1d: apyToPercent(firstDefined(analytics.apy1d, analytics.apy24h)),
      apy7d: apyToPercent(firstDefined(analytics.apy7d, analytics.apy7Day, analytics.sevenDayApy)),
      apy30d: apyToPercent(firstDefined(analytics.apy30d, analytics.apy30Day, analytics.thirtyDayApy)),
      tvlUsd: asNumber(tvlUsd),
      updatedAt: asString(firstDefined(analytics.updatedAt, vault.updatedAt)),
      syncedAt: asString(firstDefined(vault.syncedAt, vault.lastSyncedAt)),
    },
  };
}

function unwrapVaultList(data: unknown): unknown[] {
  const record = asRecord(data);
  // LI.FI Earn endpoints are not fully consistent in list key naming.
  // Examples seen:
  // - GET /earn/vaults         → { vaults: [...] } or { data/items: [...] }
  // - GET /earn/portfolio/...  → { positions: [...] }
  return asArray(firstDefined(record.vaults, record.positions, record.data, record.items, data));
}

function cacheKey(parts: UnknownRecord): string {
  return JSON.stringify(parts, Object.keys(parts).sort());
}

export async function fetchEarnVault(
  chainId: number,
  address: string,
  ttlMs: number,
  deps: EarnClientDeps = {}
): Promise<EarnVaultData | null> {
  const key = `${chainId}:${address.toLowerCase()}`;
  const now = deps.now?.() ?? Date.now();
  const cached = earnVaultCache.get(key);
  if (cached && now - cached.at < ttlMs) {
    return cached.value;
  }

  const url = apiUrl(`earn/vaults/${chainId}/${address}`);
  const fetcher = deps.fetcher ?? fetch;
  try {
    const res = await fetcher(url, { headers: getHeaders() });
    if (!res.ok) {
      earnVaultCache.set(key, { at: now, value: null });
      return null;
    }

    const data = await res.json();
    const vault = normalizeVault(asRecord(data).vault ?? asRecord(data).data ?? data);
    earnVaultCache.set(key, { at: now, value: vault });
    return vault;
  } catch {
    earnVaultCache.set(key, { at: now, value: null });
    return null;
  }
}

export async function fetchEarnVaults(
  query: EarnVaultsQuery,
  ttlMs: number,
  deps: EarnClientDeps = {}
): Promise<EarnVaultData[]> {
  const key = cacheKey(query as UnknownRecord);
  const now = deps.now?.() ?? Date.now();
  const cached = earnVaultListCache.get(key);
  if (cached && now - cached.at < ttlMs) {
    return cached.value;
  }

  const url = apiUrl("earn/vaults");
  if (query.chainId !== undefined) url.searchParams.set("chainId", String(query.chainId));
  if (query.asset) url.searchParams.set("asset", query.asset);
  if (query.protocol) url.searchParams.set("protocol", query.protocol);
  if (query.sortBy) url.searchParams.set("sortBy", query.sortBy);
  if (query.limit !== undefined) url.searchParams.set("limit", String(query.limit));
  if (query.cursor) url.searchParams.set("cursor", query.cursor);

  const fetcher = deps.fetcher ?? fetch;
  try {
    const res = await fetcher(url, { headers: getHeaders() });
    if (!res.ok) {
      earnVaultListCache.set(key, { at: now, value: [] });
      return [];
    }

    const data = await res.json();
    const vaults = unwrapVaultList(data).map(normalizeVault);
    earnVaultListCache.set(key, { at: now, value: vaults });
    return vaults;
  } catch {
    earnVaultListCache.set(key, { at: now, value: [] });
    return [];
  }
}

export async function fetchEarnPortfolioPositions(
  userAddress: string,
  ttlMs: number,
  deps: EarnClientDeps = {}
): Promise<EarnPortfolioPosition[]> {
  const url = apiUrl(`earn/portfolio/${userAddress}/positions`);
  const fetcher = deps.fetcher ?? fetch;
  try {
    const res = await fetcher(url, { headers: getHeaders() });
    if (!res.ok) {
      return [];
    }

    const data = await res.json();
    return unwrapVaultList(data).map((raw) => {
      const position = asRecord(raw);
      const asset = asRecord(firstDefined(position.asset, position.token, position.vault));
      return {
        chainId: asNumber(firstDefined(position.chainId, asset.chainId)) ?? 0,
        protocolName: asString(firstDefined(position.protocolName, asRecord(position.protocol).name)) ?? "",
        assetAddress: asString(firstDefined(position.assetAddress, asset.address)) ?? "",
        assetSymbol: asString(firstDefined(position.assetSymbol, asset.symbol)) ?? "",
        assetDecimals: asNumber(firstDefined(position.assetDecimals, asset.decimals)) ?? undefined,
        balanceUsd: String(firstDefined(position.balanceUsd, position.valueUsd, "0")),
        balanceNative: String(firstDefined(position.balanceNative, position.balance, "0")),
      };
    });
  } catch {
    return [];
  }
}

export function mergeEarnVaultData<T extends { expectedApy: number; recentApy7d: number }>(
  target: T,
  earnVault: EarnVaultData | null
): T & {
  tvlUsd: number | null;
  apy: number;
  recentApy7d: number;
  lpTokenSymbol?: string;
  priceUsd: number | null;
  composerReady: boolean;
  earnDataUpdatedAt?: string;
  earnDataSource: "lifi-earn" | "static";
} {
  return {
    ...target,
    tvlUsd: earnVault?.analytics.tvlUsd ?? null,
    apy: earnVault?.analytics.apyTotal ?? earnVault?.analytics.apy7d ?? target.expectedApy,
    recentApy7d:
      earnVault?.analytics.apy7d ??
      earnVault?.analytics.apyTotal ??
      target.recentApy7d,
    lpTokenSymbol: earnVault?.lpTokenSymbol,
    priceUsd: earnVault?.lpTokenPriceUsd ?? null,
    composerReady: earnVault?.isTransactional ?? true,
    earnDataUpdatedAt: earnVault?.analytics.updatedAt ?? earnVault?.analytics.syncedAt,
    earnDataSource: earnVault ? "lifi-earn" : "static",
  };
}

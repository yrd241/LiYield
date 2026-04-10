import { serverConfig } from "../config.js";
import type { LifiToken, QuoteSummary } from "../types.js";

type CacheEntry<T> = {
  at: number;
  value: T;
};

const tokenCache = new Map<string, CacheEntry<LifiToken | null>>();

function apiUrl(path: string): URL {
  const base = serverConfig.lifiApiBaseUrl.endsWith("/")
    ? serverConfig.lifiApiBaseUrl
    : `${serverConfig.lifiApiBaseUrl}/`;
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

function tokenCacheKey(chainId: number, token: string): string {
  return `${chainId}:${token.toLowerCase()}`;
}

export async function fetchLifiToken(chainId: number, token: string, ttlMs: number): Promise<LifiToken | null> {
  const key = tokenCacheKey(chainId, token);
  const now = Date.now();
  const cached = tokenCache.get(key);
  if (cached && now - cached.at < ttlMs) {
    return cached.value;
  }

  const url = apiUrl("token");
  url.searchParams.set("chain", String(chainId));
  url.searchParams.set("token", token);

  const res = await fetch(url, {
    headers: getHeaders(),
  });

  if (!res.ok) {
    tokenCache.set(key, { at: now, value: null });
    return null;
  }

  const data = (await res.json()) as LifiToken;
  tokenCache.set(key, { at: now, value: data });
  return data;
}

export type QuoteRequest = {
  fromChain: number;
  toChain: number;
  fromToken: string;
  toToken: string;
  fromAmount: string;
  fromAddress: string;
  toAddress: string;
  slippage?: number;
};

export async function fetchQuoteSummary(req: QuoteRequest): Promise<QuoteSummary> {
  const url = apiUrl("quote");
  url.searchParams.set("fromChain", String(req.fromChain));
  url.searchParams.set("toChain", String(req.toChain));
  url.searchParams.set("fromToken", req.fromToken);
  url.searchParams.set("toToken", req.toToken);
  url.searchParams.set("fromAmount", req.fromAmount);
  url.searchParams.set("fromAddress", req.fromAddress);
  url.searchParams.set("toAddress", req.toAddress);
  if (req.slippage !== undefined) {
    url.searchParams.set("slippage", String(req.slippage));
  }

  const res = await fetch(url, {
    headers: getHeaders(),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`LI.FI quote HTTP ${res.status}: ${text.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    tool?: string;
    estimate?: {
      fromAmount?: string;
      toAmount?: string;
      toAmountMin?: string;
      executionDuration?: number;
    };
    action?: {
      fromAmount?: string;
    };
  };

  return {
    tool: data.tool,
    fromAmount: data.action?.fromAmount ?? req.fromAmount,
    toAmount: data.estimate?.toAmount,
    toAmountMin: data.estimate?.toAmountMin,
    executionDuration: data.estimate?.executionDuration,
  };
}

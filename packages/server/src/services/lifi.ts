import { serverConfig } from "../config.js";
import type { LifiQuoteStep, LifiToken, LifiTransactionRequest, QuoteSummary } from "../types.js";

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

  try {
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
  } catch {
    tokenCache.set(key, { at: now, value: null });
    return null;
  }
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

export type LifiStatusRequest = {
  txHash: string;
  fromChain: number;
  toChain?: number;
  bridge?: string;
};

export type LifiStatusResponse = {
  status: string;
  substatus?: string;
  sending?: {
    txHash?: string;
  };
  receiving?: {
    txHash?: string;
  };
  bridge?: string;
};

function normalizeSteps(value: unknown): LifiQuoteStep[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((step) => {
    const record = step && typeof step === "object" ? (step as Record<string, unknown>) : {};
    const toolDetails =
      record.toolDetails && typeof record.toolDetails === "object"
        ? (record.toolDetails as Record<string, unknown>)
        : undefined;
    const action =
      record.action && typeof record.action === "object" ? (record.action as Record<string, unknown>) : undefined;
    const estimate =
      record.estimate && typeof record.estimate === "object" ? (record.estimate as Record<string, unknown>) : undefined;
    return {
      id: typeof record.id === "string" ? record.id : undefined,
      type: typeof record.type === "string" ? record.type : undefined,
      tool: typeof record.tool === "string" ? record.tool : undefined,
      toolDetails: toolDetails
        ? {
            key: typeof toolDetails.key === "string" ? toolDetails.key : undefined,
            name: typeof toolDetails.name === "string" ? toolDetails.name : undefined,
          }
        : undefined,
      action: action
        ? {
            fromChainId: typeof action.fromChainId === "number" ? action.fromChainId : undefined,
            toChainId: typeof action.toChainId === "number" ? action.toChainId : undefined,
          }
        : undefined,
      estimate: estimate
        ? {
            tool: typeof estimate.tool === "string" ? estimate.tool : undefined,
          }
        : undefined,
    };
  });
}

function normalizeTransactionRequest(value: unknown): LifiTransactionRequest | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.to !== "string") return undefined;
  return {
    from: typeof record.from === "string" ? record.from : undefined,
    to: record.to,
    data: typeof record.data === "string" ? record.data : undefined,
    value: typeof record.value === "string" ? record.value : undefined,
    gasLimit: typeof record.gasLimit === "string" ? record.gasLimit : undefined,
    gasPrice: typeof record.gasPrice === "string" ? record.gasPrice : undefined,
    chainId: typeof record.chainId === "number" ? record.chainId : undefined,
  };
}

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
    id?: string;
    transactionRequest?: unknown;
    estimate?: {
      fromAmount?: string;
      toAmount?: string;
      toAmountMin?: string;
      executionDuration?: number;
      approvalAddress?: string;
    };
    action?: {
      fromAmount?: string;
    };
    includedSteps?: unknown;
  };

  return {
    tool: data.tool,
    fromAmount: data.action?.fromAmount ?? req.fromAmount,
    toAmount: data.estimate?.toAmount,
    toAmountMin: data.estimate?.toAmountMin,
    executionDuration: data.estimate?.executionDuration,
    approvalAddress: data.estimate?.approvalAddress,
    routeId: data.id,
    transactionRequest: normalizeTransactionRequest(data.transactionRequest),
    includedSteps: normalizeSteps(data.includedSteps),
  };
}

export async function fetchLifiStatus(req: LifiStatusRequest): Promise<LifiStatusResponse> {
  const url = apiUrl("status");
  url.searchParams.set("txHash", req.txHash);
  url.searchParams.set("fromChain", String(req.fromChain));
  if (req.toChain !== undefined) {
    url.searchParams.set("toChain", String(req.toChain));
  }
  if (req.bridge) {
    url.searchParams.set("bridge", req.bridge);
  }

  const res = await fetch(url, {
    headers: getHeaders(),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`LI.FI status HTTP ${res.status}: ${text.slice(0, 200)}`);
  }

  return (await res.json()) as LifiStatusResponse;
}

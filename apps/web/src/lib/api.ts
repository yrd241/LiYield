import { env } from "./env";

export type IndexWeightMode = "strategy" | "equal";

export type WeightedVault = {
  targetId: string;
  poolId: string;
  chain: string;
  chainId: number;
  project: string;
  market: string;
  symbol: string;
  toToken: string;
  category: string;
  tvlUsd: number;
  apy: number;
  weightBps: number;
  priceUsd: number | null;
  composerReady: boolean;
  thesis: string;
};

export type IndexSnapshot = {
  computedAt: string;
  mode: IndexWeightMode;
  totalTvlUsd: number;
  vaults: WeightedVault[];
};

export async function fetchIndex(mode: IndexWeightMode): Promise<IndexSnapshot> {
  const url = new URL("/api/index", env.apiBase);
  url.searchParams.set("mode", mode);
  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return (await res.json()) as IndexSnapshot;
}

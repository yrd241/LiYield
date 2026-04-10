import { env } from "./env";

export type IndexWeightMode = "tvl" | "equal";

export type WeightedVault = {
  poolId: string;
  chain: string;
  project: string;
  symbol: string;
  tvlUsd: number;
  apy: number;
  weightBps: number;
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


import type { DefillamaYieldPool } from "../types.js";

const YIELDS_URL = "https://yields.llama.fi/pools";

let cache: { at: number; pools: DefillamaYieldPool[] } | null = null;

export async function fetchAllYields(ttlMs: number): Promise<DefillamaYieldPool[]> {
  const now = Date.now();
  if (cache && now - cache.at < ttlMs) {
    return cache.pools;
  }

  const res = await fetch(YIELDS_URL, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`DefiLlama yields HTTP ${res.status}`);
  }
  const data = (await res.json()) as { data?: DefillamaYieldPool[] } | DefillamaYieldPool[];
  const pools = Array.isArray(data) ? data : data.data ?? [];
  cache = { at: now, pools };
  return pools;
}

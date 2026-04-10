import process from "node:process";

/**
 * Pools allowed into the synthetic index. Tune `pool` IDs from DefiLlama yields UI
 * or GET /api/admin/pools-preview (filter chains) once server is running.
 */
export const defaultIndexAllowlist = {
  /** Max pools to keep after sorting by TVL (MVP cap). */
  maxPools: 8,
  /** Only include if TVL >= this USD (filters dust). */
  minTvlUsd: 500_000,
  /** Subset of DefiLlama `project` slugs. Empty = any project on allowed chains. */
  projects: [] as string[],
  /** Subset of chain names as returned by DefiLlama (e.g. "Ethereum", "Base"). Empty = any chain. */
  chains: ["Base", "Arbitrum", "Ethereum"] as string[],
};

export const serverConfig = {
  port: Number(process.env.PORT) || 8787,
  /** Cache DefiLlama yields for this many ms. */
  yieldsCacheTtlMs: 5 * 60 * 1000,
  /** Optional bearer token for /api/keeper/* and /api/admin/* */
  adminToken: process.env.LIYIELD_ADMIN_TOKEN ?? "",
};

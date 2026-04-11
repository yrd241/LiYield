import { defaultEtfId, serverConfig } from "../config.js";
import { listEtfs } from "./etfRegistry.js";
import { appendPriceHistory, readLastSnapshot } from "./snapshotFile.js";
import type { SqliteStoreOptions } from "./sqlite.js";

export async function refreshEtfSnapshot(
  etfId = defaultEtfId,
  mode: "strategy" | "equal" = "strategy",
  store: SqliteStoreOptions = {}
) {
  if (mode !== "strategy") {
    throw new Error("Only persisted strategy snapshots can be refreshed");
  }

  const snap = await readLastSnapshot(etfId, store);
  if (!snap) return null;

  await appendPriceHistory({
    etfId: snap.etf.id,
    timestamp: new Date().toISOString(),
    priceUsd: snap.priceUsd,
    navUsd: snap.totalTvlUsd,
    totalShares: snap.totalShares,
  }, store);
  return snap;
}

export function startAutoRefreshScheduler(): NodeJS.Timeout | null {
  if (!serverConfig.autoRefreshEnabled) {
    console.info("LiYield auto-refresh scheduler disabled");
    return null;
  }

  const etfIds = listEtfs().map((etf) => etf.id);
  const run = async () => {
    for (const etfId of etfIds) {
      try {
        const snap = await refreshEtfSnapshot(etfId, "strategy");
        if (!snap) continue;
        console.info(
          `Recorded ETF price point for ${snap.etf.symbol} at ${snap.computedAt} (price=${snap.priceUsd.toFixed(6)})`
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Auto-refresh failed for ETF ${etfId}: ${message}`);
      }
    }
  };

  const timeout = setTimeout(() => {
    void run();
  }, serverConfig.autoRefreshInitialDelayMs);

  const interval = setInterval(() => {
    void run();
  }, serverConfig.autoRefreshIntervalMs);

  console.info(
    `LiYield auto-refresh scheduler enabled: interval=${serverConfig.autoRefreshIntervalMs}ms initialDelay=${serverConfig.autoRefreshInitialDelayMs}ms`
  );

  // Keep timeout referenced by the interval lifecycle.
  void timeout;
  return interval;
}

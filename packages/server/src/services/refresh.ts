import { defaultEtfId, serverConfig } from "../config.js";
import { listEtfs } from "./etfRegistry.js";
import { buildIndexSnapshot } from "./indexEngine.js";
import { appendPriceHistory, writeSnapshot } from "./snapshotFile.js";

export async function refreshEtfSnapshot(etfId = defaultEtfId, mode: "strategy" | "equal" = "strategy") {
  const snap = await buildIndexSnapshot(0, mode, etfId);
  await writeSnapshot(snap);
  await appendPriceHistory({
    etfId: snap.etf.id,
    timestamp: snap.computedAt,
    priceUsd: snap.priceUsd,
    navUsd: snap.totalTvlUsd,
    totalShares: snap.totalShares,
  });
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

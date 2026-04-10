import { defaultEtfId, serverConfig } from "../config.js";
import type { EtfPricePoint } from "../types.js";
import { buildIndexSnapshot } from "./indexEngine.js";
import { readPriceHistory } from "./snapshotFile.js";

export async function getRealtimePrice(etfId = defaultEtfId): Promise<EtfPricePoint> {
  const snapshot = await buildIndexSnapshot(serverConfig.lifiCacheTtlMs, "strategy", etfId);
  return {
    etfId: snapshot.etf.id,
    timestamp: snapshot.computedAt,
    priceUsd: snapshot.priceUsd,
    navUsd: snapshot.totalTvlUsd,
    totalShares: snapshot.totalShares,
  };
}

export async function getPriceHistory(etfId = defaultEtfId, limit = serverConfig.priceHistoryLimit): Promise<EtfPricePoint[]> {
  const history = await readPriceHistory(etfId);
  if (limit <= 0) return history;
  return history.slice(-limit);
}

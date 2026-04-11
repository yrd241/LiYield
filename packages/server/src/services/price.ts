import { defaultEtfId, serverConfig } from "../config.js";
import type { EtfPricePoint } from "../types.js";
import { readLastSnapshot, readPriceHistory } from "./snapshotFile.js";
import type { SqliteStoreOptions } from "./sqlite.js";

export async function getRealtimePrice(
  etfId = defaultEtfId,
  store: SqliteStoreOptions = {}
): Promise<EtfPricePoint | null> {
  const snapshot = await readLastSnapshot(etfId, store);
  if (!snapshot) return null;
  return {
    etfId: snapshot.etf.id,
    timestamp: snapshot.computedAt,
    priceUsd: snapshot.priceUsd,
    navUsd: snapshot.totalTvlUsd,
    totalShares: snapshot.totalShares,
  };
}

export async function getPriceHistory(
  etfId = defaultEtfId,
  limit = serverConfig.priceHistoryLimit,
  store: SqliteStoreOptions = {}
): Promise<EtfPricePoint[]> {
  const history = await readPriceHistory(etfId, store);
  if (limit <= 0) return history;
  return history.slice(-limit);
}

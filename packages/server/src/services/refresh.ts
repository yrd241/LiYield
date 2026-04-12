import { defaultEtfId, serverConfig } from "../config.js";
import { readValuationReports, type OracleReportStoreOptions } from "../oracle/reportStore.js";
import type { EtfPricePoint, IndexSnapshot, WeightedVault } from "../types.js";
import { buildIndexSnapshot } from "./indexEngine.js";
import { listEtfs } from "./etfRegistry.js";
import { hydrateSnapshotWithLiveNav } from "./nav.js";
import { appendPriceHistory, readLastSnapshot, readPriceHistory, writeSnapshot } from "./snapshotFile.js";
import type { SqliteStoreOptions } from "./sqlite.js";

const MS_PER_YEAR = 365 * 24 * 60 * 60 * 1000;

export type RefreshDeps = {
  now?: () => Date;
  snapshotBuilder?: typeof buildIndexSnapshot;
  reportStore?: OracleReportStoreOptions;
  liveNavHydrator?: typeof hydrateSnapshotWithLiveNav;
};

function selectedVaults(snapshot: IndexSnapshot): WeightedVault[] {
  return snapshot.vaults.filter((vault) => vault.selectedByStrategy && vault.weightBps > 0);
}

function asPricePoint(snapshot: IndexSnapshot): EtfPricePoint {
  return {
    etfId: snapshot.etf.id,
    timestamp: snapshot.computedAt,
    priceUsd: snapshot.priceUsd,
    navUsd: snapshot.totalTvlUsd,
    totalShares: snapshot.totalShares,
  };
}

function growthFromApy(apyPercent: number, elapsedMs: number): number {
  if (!Number.isFinite(apyPercent) || elapsedMs <= 0) return 0;
  const clamped = Math.max(-99.99, apyPercent);
  return Math.pow(1 + clamped / 100, elapsedMs / MS_PER_YEAR) - 1;
}

function priceReturn(currentPriceUsd: number | null, previousPriceUsd: number | null): number {
  if (
    currentPriceUsd === null ||
    previousPriceUsd === null ||
    !Number.isFinite(currentPriceUsd) ||
    !Number.isFinite(previousPriceUsd) ||
    currentPriceUsd <= 0 ||
    previousPriceUsd <= 0
  ) {
    return 0;
  }
  return currentPriceUsd / previousPriceUsd - 1;
}

export function projectSyntheticNavSnapshot(
  current: IndexSnapshot,
  previous: IndexSnapshot | null,
  lastPoint: EtfPricePoint | null,
  now: Date = new Date()
): IndexSnapshot {
  const baseline = lastPoint ?? (previous ? asPricePoint(previous) : null);
  if (!baseline || !Number.isFinite(baseline.priceUsd) || baseline.priceUsd <= 0) {
    return {
      ...current,
      computedAt: now.toISOString(),
    };
  }

  const elapsedMs = now.getTime() - new Date(baseline.timestamp).getTime();
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return {
      ...current,
      computedAt: now.toISOString(),
      priceUsd: baseline.priceUsd,
      totalTvlUsd: baseline.navUsd,
      totalShares: current.totalShares > 0 ? current.totalShares : baseline.totalShares,
    };
  }

  const currentSelected = selectedVaults(current);
  const totalWeight = currentSelected.reduce((sum, vault) => sum + vault.weightBps, 0);
  if (currentSelected.length === 0 || totalWeight <= 0) {
    return {
      ...current,
      computedAt: now.toISOString(),
      priceUsd: baseline.priceUsd,
      totalTvlUsd: baseline.priceUsd * (current.totalShares > 0 ? current.totalShares : baseline.totalShares),
      totalShares: current.totalShares > 0 ? current.totalShares : baseline.totalShares,
    };
  }

  const previousById = new Map((previous?.vaults ?? []).map((vault) => [vault.targetId, vault]));
  const basketReturn =
    currentSelected.reduce((sum, vault) => {
      const previousVault = previousById.get(vault.targetId);
      const totalReturn =
        (1 + growthFromApy(vault.apy, elapsedMs)) * (1 + priceReturn(vault.priceUsd, previousVault?.priceUsd ?? null)) - 1;
      return sum + totalReturn * vault.weightBps;
    }, 0) / totalWeight;

  const nextPriceUsd = Math.max(0, baseline.priceUsd * (1 + basketReturn));
  const totalShares = current.totalShares > 0 ? current.totalShares : baseline.totalShares;

  return {
    ...current,
    computedAt: now.toISOString(),
    priceUsd: nextPriceUsd,
    totalShares,
    totalTvlUsd: nextPriceUsd * totalShares,
  };
}

export async function refreshEtfSnapshot(
  etfId = defaultEtfId,
  mode: "strategy" | "equal" = "strategy",
  store: SqliteStoreOptions = {},
  deps: RefreshDeps = {}
) {
  if (mode !== "strategy") {
    throw new Error("Only persisted strategy snapshots can be refreshed");
  }

  const now = deps.now?.() ?? new Date();
  const previous = await readLastSnapshot(etfId, store);
  const snapshotBuilder = deps.snapshotBuilder ?? buildIndexSnapshot;
  const liveNavHydrator = deps.liveNavHydrator ?? hydrateSnapshotWithLiveNav;
  const built = await snapshotBuilder(serverConfig.lifiCacheTtlMs, mode, etfId);
  const latestValuation = (await readValuationReports({ limit: 1 }, deps.reportStore))[0]?.report ?? null;
  const hasLiveValuation = Boolean(latestValuation && latestValuation.targets.length > 0);
  const history = await readPriceHistory(etfId, store);
  const lastPoint = history[history.length - 1] ?? null;

  const refreshed = hasLiveValuation
    ? {
        ...(await liveNavHydrator(built).catch(() => built)),
        computedAt: now.toISOString(),
      }
    : projectSyntheticNavSnapshot(built, previous, lastPoint, now);

  await writeSnapshot(refreshed, store);

  await appendPriceHistory({
    etfId: refreshed.etf.id,
    timestamp: now.toISOString(),
    priceUsd: refreshed.priceUsd,
    navUsd: refreshed.totalTvlUsd,
    totalShares: refreshed.totalShares,
  }, store);
  return refreshed;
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

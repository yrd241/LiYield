import { defaultEtfId, serverConfig } from "../config.js";
import { buildIndexSnapshot } from "../services/indexEngine.js";
import { ensureTermLifecycle } from "../terms/service.js";
import type { IndexSnapshot } from "../types.js";
import type { TermStoreOptions } from "../terms/store.js";

export type MarketOraclePublisher = {
  updateMarkRate?: (input: { termId: string; markRateBps: number }) => Promise<{ txHash: string }>;
  updateCollateralPriceUsd?: (input: {
    collateralPriceUsd: number;
    collateralPriceUsdAtomic: bigint;
  }) => Promise<{ txHash: string }>;
};

export type MarketOracleDeps = {
  now?: () => Date;
  snapshotBuilder?: typeof buildIndexSnapshot;
  termStore?: TermStoreOptions;
  publisher?: MarketOraclePublisher;
};

export type MarketOracleUpdate = {
  computedAt: string;
  etfId: string;
  termId: string;
  collateralPriceUsd: number;
  collateralPriceUsdAtomic: string;
  markRateBps: number;
  markRateSource: "weighted-selected-apy7d" | "active-term-base-rate";
  collateralPriceSource: "index-price";
};

function weightedRecentApy7d(snapshot: IndexSnapshot): number | null {
  const selectedVaults = snapshot.vaults.filter((vault) => vault.selectedByStrategy && vault.weightBps > 0);
  if (selectedVaults.length === 0) return null;
  const totalWeight = selectedVaults.reduce((sum, vault) => sum + vault.weightBps, 0);
  if (totalWeight <= 0) return null;
  const weightedApy = selectedVaults.reduce((sum, vault) => sum + vault.recentApy7d * vault.weightBps, 0) / totalWeight;
  return Number.isFinite(weightedApy) ? weightedApy : null;
}

function usdToAtomic(value: number): bigint {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`invalid collateralPriceUsd: ${value}`);
  }
  const scaled = Math.round(value * 1e8);
  return BigInt(scaled) * 10n ** 10n;
}

export async function buildMarketOracleUpdate(
  etfId = defaultEtfId,
  input: { termId?: string } = {},
  deps: MarketOracleDeps = {}
): Promise<MarketOracleUpdate> {
  const now = deps.now?.() ?? new Date();
  const snapshotBuilder = deps.snapshotBuilder ?? buildIndexSnapshot;
  const snapshot = await snapshotBuilder(serverConfig.lifiCacheTtlMs, "strategy", etfId);
  const lifecycle = await ensureTermLifecycle({
    now: deps.now,
    store: deps.termStore,
    autoConfigureOnchain: false,
  });
  const activeTerm = lifecycle.activeTerm;
  const termId = input.termId ?? activeTerm?.termId;
  if (!termId) {
    throw new Error("no active managed trading term available");
  }

  const weightedApy = weightedRecentApy7d(snapshot);
  const fallbackBaseRateBps = activeTerm?.baseRateBps ?? serverConfig.termBaseRateBps;
  const markRateBps = weightedApy === null ? fallbackBaseRateBps : Math.max(0, Math.round(weightedApy * 100));
  const markRateSource = weightedApy === null ? "active-term-base-rate" : "weighted-selected-apy7d";
  const collateralPriceUsdAtomic = usdToAtomic(snapshot.priceUsd);

  return {
    computedAt: now.toISOString(),
    etfId,
    termId,
    collateralPriceUsd: snapshot.priceUsd,
    collateralPriceUsdAtomic: collateralPriceUsdAtomic.toString(),
    markRateBps,
    markRateSource,
    collateralPriceSource: "index-price",
  };
}

export async function runMarketOracleCycle(
  etfId = defaultEtfId,
  input: { termId?: string; publish?: boolean } = {},
  deps: MarketOracleDeps = {}
): Promise<{
  update: MarketOracleUpdate;
  published: Array<{
    kind: "markRate" | "collateralPrice";
    status: "published" | "skipped";
    txHash?: string;
  }>;
}> {
  const update = await buildMarketOracleUpdate(etfId, input, deps);
  if (!input.publish) {
    return { update, published: [] };
  }

  const published: Array<{
    kind: "markRate" | "collateralPrice";
    status: "published" | "skipped";
    txHash?: string;
  }> = [];

  if (deps.publisher?.updateMarkRate) {
    const result = await deps.publisher.updateMarkRate({
      termId: update.termId,
      markRateBps: update.markRateBps,
    });
    published.push({ kind: "markRate", status: "published", txHash: result.txHash });
  } else {
    published.push({ kind: "markRate", status: "skipped" });
  }

  if (deps.publisher?.updateCollateralPriceUsd) {
    const result = await deps.publisher.updateCollateralPriceUsd({
      collateralPriceUsd: update.collateralPriceUsd,
      collateralPriceUsdAtomic: BigInt(update.collateralPriceUsdAtomic),
    });
    published.push({ kind: "collateralPrice", status: "published", txHash: result.txHash });
  } else {
    published.push({ kind: "collateralPrice", status: "skipped" });
  }

  return { update, published };
}

export function startMarketOracleScheduler(fn: () => Promise<void>): { interval: NodeJS.Timeout; initialRun: NodeJS.Timeout } | null {
  if (!serverConfig.marketOracleSchedulerEnabled) {
    console.info("LiYield market oracle scheduler disabled");
    return null;
  }

  const run = async () => {
    try {
      await fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Market oracle scheduler cycle failed: ${message}`);
    }
  };

  const initialRun = setTimeout(() => {
    void run();
  }, serverConfig.marketOracleSchedulerInitialDelayMs);

  const interval = setInterval(() => {
    void run();
  }, serverConfig.marketOracleSchedulerIntervalMs);

  console.info(
    `LiYield market oracle scheduler enabled: interval=${serverConfig.marketOracleSchedulerIntervalMs}ms initialDelay=${serverConfig.marketOracleSchedulerInitialDelayMs}ms`
  );

  return { interval, initialRun };
}

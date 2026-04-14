import { defaultEtfId, serverConfig } from "../config.js";
import { getEtfConfig, getStrategyConfig } from "../services/etfRegistry.js";
import { buildIndexSnapshot } from "../services/indexEngine.js";
import { readLastSnapshot, readPriceHistory } from "../services/snapshotFile.js";
import type { EarnSnapshotStoreOptions } from "../services/earnSnapshotStore.js";
import type { SqliteStoreOptions } from "../services/sqlite.js";
import { ensureTermLifecycle, type ManagedTerm } from "../terms/service.js";
import { upsertManagedTerm } from "../terms/store.js";
import type { EtfPricePoint, IndexSnapshot } from "../types.js";
import type { TermStoreOptions } from "../terms/store.js";
import type { TermBasketStoreOptions } from "../terms/basketStore.js";
import { appendMarketOracleState, type OracleReportStoreOptions } from "./reportStore.js";
export type MarketOraclePublisher = {
  configureTerm?: (term: ManagedTerm) => Promise<{ txHash: string }>;
  updateMarkRate?: (input: { termId: string; markRateBps: number }) => Promise<{ txHash: string }>;
  updateCollateralPriceUsd?: (input: {
    collateralPriceUsd: number;
    collateralPriceUsdAtomic: bigint;
  }) => Promise<{ txHash: string }>;
};

export type MarketOracleDeps = {
  now?: () => Date;
  snapshotBuilder?: typeof buildIndexSnapshot;
  snapshotStore?: SqliteStoreOptions;
  earnSnapshotStore?: EarnSnapshotStoreOptions;
  termBasketStore?: TermBasketStoreOptions;
  termStore?: TermStoreOptions;
  reportStore?: OracleReportStoreOptions;
  publisher?: MarketOraclePublisher;
};

export type MarketOraclePublishResult = {
  kind: "baseRate" | "markRate" | "collateralPrice";
  status: "published" | "skipped";
  txHash?: string;
  termId?: string;
};

export type MarketOracleUpdate = {
  computedAt: string;
  etfId: string;
  termId: string;
  baseRateBps: number;
  baseRateSource: "weighted-selected-apy7d" | "active-term-base-rate" | "nav-lookback-return";
  collateralPriceUsd: number;
  collateralPriceUsdAtomic: string;
  markRateBps: number;
  markRateSource: "weighted-selected-apy7d" | "active-term-base-rate" | "nav-lookback-return";
  collateralPriceSource: "index-price";
};

export type MarketOracleCycleResult = {
  update: MarketOracleUpdate;
  updates?: MarketOracleUpdate[];
  stored: Awaited<ReturnType<typeof appendMarketOracleState>>;
  storedStates?: Array<Awaited<ReturnType<typeof appendMarketOracleState>>>;
  published: MarketOraclePublishResult[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_MS = 365 * DAY_MS;

async function loadOracleSnapshot(
  etfId: string,
  deps: MarketOracleDeps
): Promise<IndexSnapshot> {
  if (deps.snapshotBuilder) {
    return deps.snapshotBuilder(serverConfig.lifiCacheTtlMs, "strategy", etfId);
  }
  const persisted = await readLastSnapshot(etfId, deps.snapshotStore);
  if (persisted) return persisted;
  return buildIndexSnapshot(serverConfig.lifiCacheTtlMs, "strategy", etfId);
}

function snapshotAsPricePoint(snapshot: IndexSnapshot): EtfPricePoint {
  return {
    etfId: snapshot.etf.id,
    timestamp: snapshot.computedAt,
    priceUsd: snapshot.priceUsd,
    navUsd: snapshot.totalTvlUsd,
    totalShares: snapshot.totalShares,
  };
}

function isFinitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function resolveLookbackDays(etfId: string): number {
  const etf = getEtfConfig(etfId);
  const strategy = getStrategyConfig(etf.strategyId);
  return strategy.lookbackDays > 0 ? strategy.lookbackDays : serverConfig.termDurationDays;
}

function selectAnchorPoint(history: readonly EtfPricePoint[], anchorTimestampMs: number, currentTimestampMs: number): EtfPricePoint | null {
  const bounded = history.filter((point) => {
    const pointMs = new Date(point.timestamp).getTime();
    return Number.isFinite(pointMs) && pointMs <= currentTimestampMs;
  });
  if (bounded.length === 0) return null;

  let beforeOrAt: EtfPricePoint | null = null;
  let after: EtfPricePoint | null = null;
  for (const point of bounded) {
    const pointMs = new Date(point.timestamp).getTime();
    if (pointMs <= anchorTimestampMs) {
      beforeOrAt = point;
      continue;
    }
    after = point;
    break;
  }
  return beforeOrAt ?? after ?? bounded[0] ?? null;
}

async function deriveNavLookbackRateBps(
  etfId: string,
  snapshot: IndexSnapshot,
  deps: MarketOracleDeps,
  now: Date
): Promise<number | null> {
  if (deps.snapshotBuilder && !deps.snapshotStore) {
    return null;
  }

  const current = snapshotAsPricePoint(snapshot);
  const currentTimestampMs = new Date(current.timestamp).getTime();
  if (!Number.isFinite(currentTimestampMs) || !isFinitePositive(current.priceUsd)) {
    return null;
  }

  const lookbackMs = resolveLookbackDays(etfId) * DAY_MS;
  const history = await readPriceHistory(etfId, deps.snapshotStore);
  const anchor = selectAnchorPoint(history, now.getTime() - lookbackMs, currentTimestampMs);
  if (!anchor || !isFinitePositive(anchor.priceUsd)) {
    return null;
  }

  const anchorTimestampMs = new Date(anchor.timestamp).getTime();
  const elapsedMs = currentTimestampMs - anchorTimestampMs;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return null;
  }

  const returnFraction = current.priceUsd / anchor.priceUsd - 1;
  if (!Number.isFinite(returnFraction)) {
    return null;
  }
  return Math.floor((returnFraction * YEAR_MS * 10_000) / elapsedMs);
}

function usdToAtomic(value: number): bigint {
  if (!Number.isFinite(value) || value <= 0) {
    return 0n;
  }
  const scaled = Math.round(value * 1e8);
  return BigInt(scaled) * 10n ** 10n;
}

function uniqueManagedTerms(terms: Array<ManagedTerm | null | undefined>): ManagedTerm[] {
  const seen = new Set<string>();
  const ordered: ManagedTerm[] = [];
  for (const term of terms) {
    if (!term || seen.has(term.termId)) continue;
    seen.add(term.termId);
    ordered.push(term);
  }
  return ordered;
}

function resolveTargetTerms(
  input: { termId?: string },
  managed: Awaited<ReturnType<typeof ensureTermLifecycle>>
): ManagedTerm[] {
  if (input.termId) {
    const requested = managed.terms.find((term) => term.termId === input.termId);
    if (!requested) {
      throw new Error(`managed trading term not found: ${input.termId}`);
    }
    return [requested];
  }

  const targets = uniqueManagedTerms([managed.activeTerm, managed.upcomingTerm]);
  if (targets.length === 0) {
    throw new Error("no active or upcoming managed trading term available");
  }
  return targets;
}

function buildUpdateFromSnapshot(
  etfId: string,
  term: Pick<ManagedTerm, "termId" | "baseRateBps">,
  navLookbackRateBps: number | null,
  snapshot: IndexSnapshot,
  computedAt: string
): MarketOracleUpdate {
  const fallbackBaseRateBps = term.baseRateBps ?? serverConfig.termBaseRateBps;
  const hasSignedLookback = navLookbackRateBps !== null;
  const dynamicBaseRateBps = hasSignedLookback && navLookbackRateBps >= 0 ? navLookbackRateBps : fallbackBaseRateBps;
  const baseRateSource = hasSignedLookback && navLookbackRateBps >= 0 ? "nav-lookback-return" : "active-term-base-rate";
  const markRateBps = hasSignedLookback ? navLookbackRateBps : fallbackBaseRateBps;
  const markRateSource = hasSignedLookback ? "nav-lookback-return" : "active-term-base-rate";
  const collateralPriceUsdAtomic = usdToAtomic(snapshot.priceUsd);

  return {
    computedAt,
    etfId,
    termId: term.termId,
    baseRateBps: dynamicBaseRateBps,
    baseRateSource,
    collateralPriceUsd: snapshot.priceUsd,
    collateralPriceUsdAtomic: collateralPriceUsdAtomic.toString(),
    markRateBps,
    markRateSource,
    collateralPriceSource: "index-price",
  };
}

export async function buildMarketOracleUpdates(
  etfId = defaultEtfId,
  input: { termId?: string } = {},
  deps: MarketOracleDeps = {}
): Promise<MarketOracleUpdate[]> {
  const now = deps.now?.() ?? new Date();
  const snapshot = await loadOracleSnapshot(etfId, deps);
  const navLookbackRateBps = await deriveNavLookbackRateBps(etfId, snapshot, deps, now);
  const lifecycle = await ensureTermLifecycle({
    now: deps.now,
    store: deps.termStore,
    autoConfigureOnchain: false,
  });
  const terms = resolveTargetTerms(input, lifecycle);
  return Promise.all(
    terms.map(async (term) => {
      return buildUpdateFromSnapshot(etfId, term, navLookbackRateBps, snapshot, now.toISOString());
    })
  );
}

export async function buildMarketOracleUpdate(
  etfId = defaultEtfId,
  input: { termId?: string } = {},
  deps: MarketOracleDeps = {}
): Promise<MarketOracleUpdate> {
  const [update] = await buildMarketOracleUpdates(etfId, input, deps);
  if (!update) {
    throw new Error("no managed trading term available");
  }
  return update;
}

export async function runMarketOracleCycle(
  etfId = defaultEtfId,
  input: { termId?: string; publish?: boolean } = {},
  deps: MarketOracleDeps = {}
): Promise<MarketOracleCycleResult> {
  const lifecycle = await ensureTermLifecycle({
    now: deps.now,
    store: deps.termStore,
    autoConfigureOnchain: false,
  });
  const targetTerms = resolveTargetTerms(input, lifecycle);
  const updates = await buildMarketOracleUpdates(etfId, input, deps);
  const [update] = updates;
  if (!update) {
    throw new Error("no managed trading term available");
  }
  if (!input.publish) {
    const storedStates = await Promise.all(updates.map((entry) => appendMarketOracleState(entry, [], deps.reportStore)));
    return { update, updates, stored: storedStates[0], storedStates, published: [] };
  }

  const published: MarketOraclePublishResult[] = [];

  for (const term of targetTerms) {
    const entry = updates.find((candidate) => candidate.termId === term.termId);
    if (!entry || entry.baseRateBps === term.baseRateBps) {
      continue;
    }

    const refreshedTerm: ManagedTerm = {
      ...term,
      baseRateBps: entry.baseRateBps,
    };

    if (deps.publisher?.configureTerm) {
      const result = await deps.publisher.configureTerm(refreshedTerm);
      published.push({ kind: "baseRate", termId: entry.termId, status: "published", txHash: result.txHash });
      await upsertManagedTerm(
        {
          ...term,
          baseRateBps: entry.baseRateBps,
          configuredOnchainAt: new Date().toISOString(),
          configureTxHash: result.txHash,
        },
        deps.termStore
      );
    } else {
      published.push({ kind: "baseRate", termId: entry.termId, status: "skipped" });
    }
  }

  for (const entry of updates) {
    if (deps.publisher?.updateMarkRate) {
      const result = await deps.publisher.updateMarkRate({
        termId: entry.termId,
        markRateBps: entry.markRateBps,
      });
      published.push({ kind: "markRate", termId: entry.termId, status: "published", txHash: result.txHash });
    } else {
      published.push({ kind: "markRate", termId: entry.termId, status: "skipped" });
    }
  }

  let collateralPublication: MarketOraclePublishResult;
  const collateralAtomic = BigInt(update.collateralPriceUsdAtomic);
  if (deps.publisher?.updateCollateralPriceUsd && collateralAtomic > 0n && update.collateralPriceUsd > 0) {
    const result = await deps.publisher.updateCollateralPriceUsd({
      collateralPriceUsd: update.collateralPriceUsd,
      collateralPriceUsdAtomic: collateralAtomic,
    });
    collateralPublication = { kind: "collateralPrice", status: "published", txHash: result.txHash };
  } else if (deps.publisher?.updateCollateralPriceUsd) {
    collateralPublication = { kind: "collateralPrice", status: "skipped" };
  } else {
    collateralPublication = { kind: "collateralPrice", status: "skipped" };
  }
  published.push(collateralPublication);

  const storedStates = await Promise.all(
    updates.map((entry, index) =>
      appendMarketOracleState(
        entry,
        index === 0 ? published.filter((item) => item.termId === entry.termId || item.kind === "collateralPrice") : published.filter((item) => item.termId === entry.termId),
        deps.reportStore
      )
    )
  );
  return { update, updates, stored: storedStates[0], storedStates, published };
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

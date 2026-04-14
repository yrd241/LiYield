import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { keccak256, toBytes } from "viem";

import { defaultEtfId, serverConfig } from "./config.js";
import { createDefaultKeeperExecutionDeps, finalizeExitDivestments } from "./keeper/adapters.js";
import {
  executeKeeperAllocationPlan,
  retryFailedKeeperExecutionRun,
  type KeeperExecutionDeps,
} from "./keeper/execution.js";
import { withKeeperLock } from "./keeper/lock.js";
import { runKeeperCycle } from "./keeper/orchestrator.js";
import { type KeeperReconcileDeps } from "./keeper/reconcile.js";
import { buildKeeperRebalancePlan } from "./keeper/rebalancePlanner.js";
import { reconcileStoredKeeperRuns } from "./keeper/service.js";
import {
  appendKeeperExecutionRun,
  getKeeperExecutionRun,
  readKeeperExecutionRuns,
  type KeeperRunStoreOptions,
} from "./keeper/runStore.js";
import { adminAuth } from "./middleware/adminAuth.js";

/**
 * Parse ?dryRun= for HTTP query strings. Zod's z.coerce.boolean() treats any non-empty string
 * (including "false") as true — unsafe for dry-run toggles.
 */
function parseDryRunQuery(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw === "") return defaultValue;
  const v = raw.trim().toLowerCase();
  if (["false", "0", "no", "off"].includes(v)) return false;
  if (["true", "1", "yes", "on"].includes(v)) return true;
  return defaultValue;
}
import {
  appendSettlementReport,
  appendValuationReport,
  readMarketOracleStates,
  readTermSettlementBasis,
  readTermValuationSnapshots,
  readSettlementReports,
  readValuationReports,
  type OracleReportStoreOptions,
} from "./oracle/reportStore.js";
import {
  buildSettlementReport,
  buildValuationReport,
  publishPositionValuations,
  publishSettlementReport,
  publishTargetValuations,
  type SettlementPublisher,
  type VaultOraclePublisher,
} from "./oracle/reporter.js";
import {
  buildMarketOracleUpdate,
  runMarketOracleCycle,
  type MarketOraclePublisher,
} from "./oracle/market.js";
import {
  reportPositionValueOnchain,
  reportTargetValueOnchain,
  publishSettlementOnchain,
  updateCollateralPriceUsdOnchain,
  updateMarketMarkRateOnchain,
} from "./oracle/onchain.js";
import {
  buildTermStatus,
  captureTermTrackedValuation,
  buildTermApyCurve,
  runAutoSettlementForMaturedTerms,
  runOracleSettlementCycle,
  runOracleValuationCycle,
} from "./oracle/service.js";
import { buildAllocationPlan, type AllocationPlanDeps } from "./services/allocationPlan.js";
import { fetchEarnPortfolioPositions, fetchEarnVaults } from "./services/earn.js";
import { recordEarnDataSnapshot, recordPersistedEarnDataSnapshot, type EarnSnapshotDeps } from "./services/earnSnapshot.js";
import {
  readLatestEarnDataSnapshot,
  readEarnDataSnapshots,
  type EarnSnapshotStoreOptions,
} from "./services/earnSnapshotStore.js";
import { listEtfs } from "./services/etfRegistry.js";
import { buildIndexSnapshot } from "./services/indexEngine.js";
import { getPriceHistory, getRealtimePrice } from "./services/price.js";
import { diffSnapshots } from "./services/rebalance.js";
import { refreshEtfSnapshot } from "./services/refresh.js";
import { hydrateSnapshotWithLiveNav } from "./services/nav.js";
import { clearAllLocalEtfState, clearSnapshotsAndPrices, readLastSnapshot } from "./services/snapshotFile.js";
import type { SqliteStoreOptions } from "./services/sqlite.js";
import { ensureTermLifecycle, listManagedTermsWithStatus, resolveSettlementTerm } from "./terms/service.js";
import { type TermStoreOptions } from "./terms/store.js";
import { configureManagedTermOnchain } from "./terms/onchain.js";

const modeSchema = z.enum(["strategy", "equal"]).optional().default("strategy");
const etfIdSchema = z.string().min(1).optional().default(defaultEtfId);
const earnVaultSortSchema = z.enum(["apy", "tvl"]).optional();
const termCurveWindowSchema = z.enum(["1h", "6h", "24h", "7d"]).optional();

function resolveTermCurveWindow(window: z.infer<typeof termCurveWindowSchema>): number | null {
  switch (window) {
    case "1h":
      return 60 * 60 * 1000;
    case "6h":
      return 6 * 60 * 60 * 1000;
    case "24h":
      return 24 * 60 * 60 * 1000;
    case "7d":
      return 7 * 24 * 60 * 60 * 1000;
    default:
      return null;
  }
}

function deriveTermName(maturityAt: string): string {
  const date = new Date(maturityAt);
  if (Number.isNaN(date.getTime())) {
    return "term-unknown";
  }
  const yyyy = String(date.getUTCFullYear());
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `term-${yyyy}${mm}${dd}`;
}

const allocationPlanSchema = z.object({
  etfId: z.string().min(1).optional(),
  treasuryChain: z.number().int().positive(),
  treasuryToken: z.string().min(1),
  investableAmount: z.string().regex(/^\d+$/),
  treasuryAddress: z.string().min(1),
  recipientAddress: z.string().min(1).optional(),
  mode: z.enum(["strategy", "equal"]).optional(),
  slippage: z.number().positive().max(1).optional(),
});

const executeAllocationPlanSchema = allocationPlanSchema.extend({
  dryRun: z.boolean().optional().default(true),
});

const retryKeeperRunSchema = z.object({
  runId: z.string().min(1),
  dryRun: z.boolean().optional().default(true),
});

const valuationReportSchema = z.object({
  publish: z.boolean().optional().default(false),
  publishMode: z.enum(["position", "target"]).optional().default("position"),
  positions: z.array(
    z.object({
      positionId: z.string().min(1),
      targetId: z.string().min(1),
      value: z.string().regex(/^\d+$/),
    })
  ),
});

const settlementReportSchema = z.object({
  publish: z.boolean().optional().default(false),
  termId: z.string().min(1).optional(),
  startValue: z.string().regex(/^\d+$/),
  endValue: z.string().regex(/^\d+$/),
  netFlows: z.string().regex(/^-?\d+$/).optional(),
  clampNegativeToZero: z.boolean().optional(),
});

const oracleAutoValuationSchema = z.object({
  publish: z.boolean().optional().default(false),
  publishMode: z.enum(["position", "target"]).optional(),
  etfId: z.string().min(1).optional(),
});

const oracleAutoSettlementSchema = z.object({
  publish: z.boolean().optional().default(false),
  termId: z.string().min(1).optional(),
  startReportId: z.string().min(1).optional(),
  endReportId: z.string().min(1).optional(),
  netFlows: z.string().regex(/^-?\d+$/).optional(),
  clampNegativeToZero: z.boolean().optional(),
});

const oracleAutoSettleMaturedSchema = z.object({
  publish: z.boolean().optional().default(false),
  termId: z.string().min(1).optional(),
  clampNegativeToZero: z.boolean().optional(),
});

const marketOracleSchema = z.object({
  publish: z.boolean().optional().default(false),
  etfId: z.string().min(1).optional(),
  termId: z.string().min(1).optional(),
});

const ensureTermsSchema = z.object({
  forceCreateNext: z.boolean().optional().default(false),
  configureOnchain: z.boolean().optional(),
});

export type AppDeps = {
  allocationPlan?: AllocationPlanDeps;
  keeperExecution?: KeeperExecutionDeps;
  keeperRunStore?: KeeperRunStoreOptions;
  keeperReconcile?: KeeperReconcileDeps;
  keeperCycleRunner?: typeof runKeeperCycle;
  keeperRunsReconciler?: typeof reconcileStoredKeeperRuns;
  vaultOraclePublisher?: VaultOraclePublisher;
  settlementPublisher?: SettlementPublisher;
  oracleValuationRunner?: typeof runOracleValuationCycle;
  oracleSettlementRunner?: typeof runOracleSettlementCycle;
  oracleAutoSettlementRunner?: typeof runAutoSettlementForMaturedTerms;
  marketOracleRunner?: typeof runMarketOracleCycle;
  oracleReportStore?: OracleReportStoreOptions;
  marketOraclePublisher?: MarketOraclePublisher;
  earnSnapshot?: EarnSnapshotDeps;
  earnSnapshotStore?: EarnSnapshotStoreOptions;
  snapshotStore?: SqliteStoreOptions;
  /** Override for tests; production uses `buildIndexSnapshot`. */
  indexSnapshotBuilder?: typeof buildIndexSnapshot;
  termStore?: TermStoreOptions;
  termLifecycleRunner?: typeof ensureTermLifecycle;
};

export function createApp(deps: AppDeps = {}): Hono {
  const app = new Hono();
  const keeperExecutionDeps =
    deps.keeperExecution ?? (serverConfig.keeperPrivateKey ? createDefaultKeeperExecutionDeps() : undefined);
  const keeperCycleRunner = deps.keeperCycleRunner ?? runKeeperCycle;
  const keeperRunsReconciler = deps.keeperRunsReconciler ?? reconcileStoredKeeperRuns;
  const vaultOraclePublisher =
    deps.vaultOraclePublisher ??
    (serverConfig.oraclePrivateKey || serverConfig.keeperPrivateKey
      ? {
          reportPositionValue: reportPositionValueOnchain,
          reportTargetValue: reportTargetValueOnchain,
        }
      : undefined);
  const settlementPublisher =
    deps.settlementPublisher ??
    (serverConfig.oraclePrivateKey || serverConfig.keeperPrivateKey ? publishSettlementOnchain : undefined);
  const oracleValuationRunner = deps.oracleValuationRunner ?? runOracleValuationCycle;
  const oracleSettlementRunner = deps.oracleSettlementRunner ?? runOracleSettlementCycle;
  const oracleAutoSettlementRunner = deps.oracleAutoSettlementRunner ?? runAutoSettlementForMaturedTerms;
  const marketOracleRunner = deps.marketOracleRunner ?? runMarketOracleCycle;
  const marketOraclePublisher =
    deps.marketOraclePublisher ??
    (serverConfig.oraclePrivateKey || serverConfig.keeperPrivateKey
      ? {
          configureTerm: configureManagedTermOnchain,
          updateMarkRate: updateMarketMarkRateOnchain,
          updateCollateralPriceUsd: updateCollateralPriceUsdOnchain,
        }
      : undefined);
  const termLifecycleRunner = deps.termLifecycleRunner ?? ensureTermLifecycle;
  const indexSnapshotBuilder = deps.indexSnapshotBuilder ?? buildIndexSnapshot;

  app.use(
    "/*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "OPTIONS"],
    })
  );

  app.get("/", (c) => {
    const accept = c.req.header("accept") ?? "";
    if (accept.includes("text/html")) {
      return c.html(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"/><title>LiYield API</title></head>
<body style="font-family:system-ui,sans-serif;max-width:42rem;margin:2rem auto;padding:0 1rem">
<h1>LiYield server</h1>
<p>API is running. Try:</p>
<ul>
<li><a href="/health">/health</a></li>
<li><a href="/api/etfs">/api/etfs</a></li>
<li><a href="/api/index">/api/index</a> — <code>?etfId=${defaultEtfId}&mode=strategy|equal</code> (strategy = persisted weights + live on-chain NAV when enabled; equal = fully live)</li>
<li><a href="/api/earn/targets">/api/earn/targets</a> — <code>?etfId=${defaultEtfId}</code></li>
<li><a href="/api/earn/vaults?chainId=8453&asset=USDC&sortBy=apy&limit=5">/api/earn/vaults</a></li>
<li><a href="/api/earn/snapshots">/api/earn/snapshots</a> — <code>?etfId=${defaultEtfId}&limit=20</code></li>
<li><a href="/api/terms">/api/terms</a></li>
<li><a href="/api/terms/active">/api/terms/active</a></li>
<li><a href="/api/etfs/${defaultEtfId}/price">/api/etfs/${defaultEtfId}/price</a></li>
<li><code>POST /api/keeper/allocation-plan</code></li>
<li><code>POST /api/keeper/execute-allocation-plan</code></li>
<li><code>GET /api/keeper/runs</code></li>
<li><code>POST /api/keeper/retry-run</code></li>
<li><code>POST /api/keeper/execute-rebalance</code></li>
<li><code>POST /api/keeper/reconcile-runs</code></li>
<li><code>POST /api/oracle/valuation-report</code></li>
<li><code>POST /api/oracle/auto-valuation</code></li>
<li><code>POST /api/oracle/market-state</code></li>
<li><code>POST /api/oracle/settlement-report</code></li>
<li><code>POST /api/oracle/settlement-from-valuations</code></li>
<li><code>POST /api/oracle/auto-settlement</code></li>
<li><code>GET /api/oracle/market-states</code></li>
<li><code>GET /api/oracle/term-apy-curve</code></li>
<li><code>GET /api/oracle/term-status</code></li>
<li><code>GET /api/oracle/valuation-reports</code></li>
<li><code>GET /api/oracle/settlement-reports</code></li>
<li><code>GET /api/oracle/term-valuations</code></li>
<li><code>GET /api/oracle/term-basis</code></li>
<li><code>POST /api/admin/earn-snapshot</code></li>
<li><code>POST /api/admin/terms/ensure</code></li>
</ul>
</body></html>`);
    }

    return c.json({
      service: "liyield-server",
      docs: "Open in browser for HTML, or use the links below.",
      endpoints: {
        health: "/health",
        etfs: "/api/etfs",
        index: `/api/index?etfId=${defaultEtfId}&mode=strategy`,
        earnTargets: `/api/earn/targets?etfId=${defaultEtfId}`,
        earnVaults: "/api/earn/vaults?chainId=8453&asset=USDC&sortBy=apy&limit=5",
        earnPortfolio: "/api/earn/portfolio/:address",
        earnSnapshots: `/api/earn/snapshots?etfId=${defaultEtfId}&limit=20`,
        terms: "/api/terms",
        activeTerms: "/api/terms/active",
        tradingTerms: "/api/terms/trading",
        etfPrice: `/api/etfs/${defaultEtfId}/price`,
        etfPriceHistory: `/api/etfs/${defaultEtfId}/price/history`,
        keeperAllocationPlan: "POST /api/keeper/allocation-plan",
        keeperExecuteAllocationPlan: "POST /api/keeper/execute-allocation-plan",
        keeperRuns: "GET /api/keeper/runs",
        keeperRetryRun: "POST /api/keeper/retry-run",
        keeperExecuteRebalance: "POST /api/keeper/execute-rebalance",
        keeperReconcileRuns: "POST /api/keeper/reconcile-runs",
        oracleValuationReport: "POST /api/oracle/valuation-report",
        oracleAutoValuation: "POST /api/oracle/auto-valuation",
        oracleMarketState: "POST /api/oracle/market-state",
        oracleSettlementReport: "POST /api/oracle/settlement-report",
        oracleSettlementFromValuations: "POST /api/oracle/settlement-from-valuations",
        oracleAutoSettlement: "POST /api/oracle/auto-settlement",
        oracleMarketStates: "GET /api/oracle/market-states",
        oracleTermApyCurve: "GET /api/oracle/term-apy-curve",
        oracleTermStatus: "GET /api/oracle/term-status",
        oracleValuationReports: "GET /api/oracle/valuation-reports",
        oracleSettlementReports: "GET /api/oracle/settlement-reports",
        oracleTermValuations: "GET /api/oracle/term-valuations",
        oracleTermBasis: "GET /api/oracle/term-basis",
        adminEarnSnapshot: "POST /api/admin/earn-snapshot",
        adminEnsureTerms: "POST /api/admin/terms/ensure",
      },
    });
  });

  app.get("/health", (c) =>
    c.json({
      ok: true,
      service: "liyield-server",
      time: new Date().toISOString(),
    })
  );

  app.get("/api/etfs", (c) => {
    const etfs = listEtfs().map((etf) => ({
      id: etf.id,
      symbol: etf.symbol,
      name: etf.name,
      description: etf.description,
      strategyId: etf.strategyId,
    }));

    return c.json({ etfs });
  });

  app.get("/api/index", async (c) => {
    const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    if (mode === "equal") {
      const snap = await indexSnapshotBuilder(serverConfig.lifiCacheTtlMs, "equal", etfId);
      return c.json(snap);
    }
    const snap = await readLastSnapshot(etfId, deps.snapshotStore);
    if (!snap) {
      return c.json({ error: "No persisted rebalance snapshot found. Run a rebalance first." }, 404);
    }
    // Persisted strategy snapshots store weights/metadata. For headline NAV/price we want:
    // latest oracle valuation (invested NAV, via LI.FI Earn portfolio) + vault idle assets.
    // Do NOT overwrite with ERC-4626 totalAssets() here, because after deploying funds the vault may hold ~0 idle.
    const hydrated = await hydrateSnapshotWithLiveNav(snap).catch(() => snap);
    // Preserve existing navSource if present; otherwise default to "fallback" for UI + tests.
    return c.json({ ...hydrated, navSource: hydrated.navSource ?? "fallback" });
  });

  app.get("/api/earn/targets", async (c) => {
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const snapshot = await readLatestEarnDataSnapshot(etfId, deps.earnSnapshotStore);
    if (!snapshot) {
      return c.json({ error: "No persisted rebalance target catalog found. Run a rebalance first." }, 404);
    }
    return c.json({
      computedAt: snapshot.computedAt,
      etfId,
      targets: snapshot.vaults,
    });
  });

  app.get("/api/earn/vaults", async (c) => {
    const chainIdRaw = c.req.query("chainId");
    const limitRaw = c.req.query("limit");
    const vaults = await fetchEarnVaults(
      {
        chainId: chainIdRaw ? z.coerce.number().int().positive().parse(chainIdRaw) : undefined,
        asset: c.req.query("asset") ?? undefined,
        protocol: c.req.query("protocol") ?? undefined,
        sortBy: earnVaultSortSchema.parse(c.req.query("sortBy") ?? undefined),
        limit: limitRaw ? z.coerce.number().int().positive().max(100).parse(limitRaw) : undefined,
      },
      serverConfig.lifiCacheTtlMs
    );

    return c.json({
      computedAt: new Date().toISOString(),
      vaults,
    });
  });

  app.get("/api/earn/portfolio/:address", async (c) => {
    const address = z.string().min(1).parse(c.req.param("address"));
    const positions = await fetchEarnPortfolioPositions(address, serverConfig.lifiCacheTtlMs);
    return c.json({
      computedAt: new Date().toISOString(),
      address,
      positions,
    });
  });

  app.get("/api/earn/snapshots", async (c) => {
    const limit = Math.max(0, Number(c.req.query("limit")) || 20);
    const etfId = c.req.query("etfId") ?? undefined;
    const targetId = c.req.query("targetId") ?? undefined;
    const snapshots = await readEarnDataSnapshots({ etfId, targetId, limit }, deps.earnSnapshotStore);
    return c.json({ snapshots });
  });

  app.get("/api/terms", async (c) => {
    const terms = await listManagedTermsWithStatus({ store: deps.termStore });
    return c.json({ terms });
  });

  app.get("/api/terms/active", async (c) => {
    const result = await termLifecycleRunner({
      store: deps.termStore,
      autoConfigureOnchain: false,
    });
    return c.json({
      activeTerm: result.activeTerm,
      upcomingTerm: result.upcomingTerm,
      terms: result.terms,
    });
  });

  app.get("/api/terms/trading", async (c) => {
    const result = await termLifecycleRunner({
      store: deps.termStore,
      autoConfigureOnchain: false,
    });
    const serializeTerm = (term: NonNullable<typeof result.activeTerm> | null) =>
      term
        ? {
            ...term,
            termName: term.termName ?? deriveTermName(term.maturityAt),
            termIdHex: keccak256(toBytes(term.termId)),
          }
        : null;

    return c.json({
      activeTerm: serializeTerm(result.activeTerm),
      upcomingTerm: serializeTerm(result.upcomingTerm),
    });
  });

  app.get("/api/etfs/:etfId/price", async (c) => {
    const etfId = etfIdSchema.parse(c.req.param("etfId") ?? defaultEtfId);
    const price = await getRealtimePrice(etfId, deps.snapshotStore);
    if (!price) {
      return c.json({ error: "No persisted rebalance snapshot found. Run a rebalance first." }, 404);
    }
    return c.json(price);
  });

  app.get("/api/etfs/:etfId/price/history", async (c) => {
    const etfId = etfIdSchema.parse(c.req.param("etfId") ?? defaultEtfId);
    const limit = Math.max(0, Number(c.req.query("limit")) || serverConfig.priceHistoryLimit);
    const history = await getPriceHistory(etfId, limit, deps.snapshotStore);
    return c.json({ etfId, history });
  });

  app.post("/api/admin/etfs/:etfId/price/reset", adminAuth, async (c) => {
    const etfId = etfIdSchema.parse(c.req.param("etfId") ?? defaultEtfId);
    const result = await clearSnapshotsAndPrices(etfId, deps.snapshotStore);
    return c.json({ ok: true, etfId, ...result });
  });

  app.post("/api/admin/etfs/:etfId/reset-local", adminAuth, async (c) => {
    const etfId = etfIdSchema.parse(c.req.param("etfId") ?? defaultEtfId);
    const result = await clearAllLocalEtfState(etfId, deps.snapshotStore);
    return c.json({ ok: true, etfId, ...result });
  });

  app.post("/api/keeper/allocation-plan", adminAuth, async (c) => {
    const json = await c.req.json();
    const input = allocationPlanSchema.parse(json);
    const plan = await buildAllocationPlan(input, deps.allocationPlan);
    return c.json(plan);
  });

  app.post("/api/keeper/execute-allocation-plan", adminAuth, async (c) => {
    const json = await c.req.json();
    const input = executeAllocationPlanSchema.parse(json);
    const { dryRun, ...allocationInput } = input;
    const allocationPlan = await buildAllocationPlan(allocationInput, deps.allocationPlan);
    const execution = await withKeeperLock(allocationPlan.etf.id, async () =>
      executeKeeperAllocationPlan(allocationPlan, keeperExecutionDeps, { dryRun })
    );
    await appendKeeperExecutionRun(execution, deps.keeperRunStore);
    return c.json({ allocationPlan, execution });
  });

  app.post("/api/keeper/retry-run", adminAuth, async (c) => {
    const json = await c.req.json();
    const input = retryKeeperRunSchema.parse(json);
    const previousRun = await getKeeperExecutionRun(input.runId, deps.keeperRunStore);
    if (!previousRun) return c.json({ error: "keeper run not found" }, 404);

    const execution = await withKeeperLock(previousRun.etfId, async () =>
      retryFailedKeeperExecutionRun(previousRun, keeperExecutionDeps, { dryRun: input.dryRun })
    );
    await appendKeeperExecutionRun(execution, deps.keeperRunStore);
    return c.json({ previousRun, execution });
  });

  app.post("/api/keeper/execute-rebalance", adminAuth, async (c) => {
    const dryRun = parseDryRunQuery(c.req.query("dryRun"), true);
    const skipEnter = (c.req.query("skipEnter") ?? "").trim().toLowerCase() === "true";
    const skipExit = (c.req.query("skipExit") ?? "").trim().toLowerCase() === "true";
    const forceExitAll = (c.req.query("forceExitAll") ?? "").trim().toLowerCase() === "true";
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const result = await withKeeperLock(etfId, async () =>
      keeperCycleRunner(
        etfId,
        {
          allocationPlan: deps.allocationPlan,
          keeperExecution: keeperExecutionDeps,
        },
        { dryRun, skipEnter, skipExit, forceExitAll }
      )
    );

    if (result.exitRun) {
      await appendKeeperExecutionRun(result.exitRun, deps.keeperRunStore);
    }
    if (result.enterRun) {
      await appendKeeperExecutionRun(result.enterRun, deps.keeperRunStore);
    }
    return c.json(result);
  });

  app.post("/api/keeper/reconcile-runs", adminAuth, async (c) => {
    const updatedRuns = await keeperRunsReconciler(deps.keeperRunStore, {
      finalizeExitReductions: async (reductions) => finalizeExitDivestments(reductions),
      ...deps.keeperReconcile,
    });
    return c.json({ updatedRuns });
  });

  app.get("/api/keeper/runs", adminAuth, async (c) => {
    const runId = c.req.query("runId");
    if (runId) {
      const run = await getKeeperExecutionRun(runId, deps.keeperRunStore);
      if (!run) return c.json({ run: null }, 404);
      return c.json({ run });
    }

    const limit = Math.max(0, Number(c.req.query("limit")) || 20);
    const etfId = c.req.query("etfId") ?? undefined;
    const runs = await readKeeperExecutionRuns({ etfId, limit }, deps.keeperRunStore);
    return c.json({ runs });
  });

  app.post("/api/oracle/valuation-report", adminAuth, async (c) => {
    const json = await c.req.json();
    const input = valuationReportSchema.parse(json);
    const report = buildValuationReport(input.positions);
    const published = input.publish
      ? input.publishMode === "target"
        ? await publishTargetValuations(report, vaultOraclePublisher ?? {})
        : await publishPositionValuations(report, vaultOraclePublisher ?? {})
      : [];
    const stored = await appendValuationReport(report, published, deps.oracleReportStore);
    const termSnapshot = await captureTermTrackedValuation(stored, {
      reportStore: deps.oracleReportStore,
      termStore: deps.termStore,
    });

    return c.json({ report, published, stored, termSnapshot });
  });

  app.post("/api/oracle/auto-valuation", adminAuth, async (c) => {
    const json = await c.req.json().catch(() => ({}));
    const input = oracleAutoValuationSchema.parse(json);
    const result = await oracleValuationRunner(
      input.etfId ?? defaultEtfId,
      {
        publish: input.publish,
        publishMode: input.publishMode,
      },
      {
        publisher: vaultOraclePublisher,
        reportStore: deps.oracleReportStore,
        termStore: deps.termStore,
      }
    );
    return c.json(result);
  });

  app.post("/api/oracle/market-state", adminAuth, async (c) => {
    const json = await c.req.json().catch(() => ({}));
    const input = marketOracleSchema.parse(json);
    const result = await marketOracleRunner(
      input.etfId ?? defaultEtfId,
      {
        termId: input.termId,
        publish: input.publish,
      },
      {
        publisher: marketOraclePublisher,
        termStore: deps.termStore,
        reportStore: deps.oracleReportStore,
      }
    );
    return c.json(result);
  });

  app.post("/api/oracle/settlement-report", adminAuth, async (c) => {
    const json = await c.req.json();
    const input = settlementReportSchema.parse(json);
    const term = input.termId
      ? (await listManagedTermsWithStatus({ store: deps.termStore })).find((item) => item.termId === input.termId) ?? null
      : await resolveSettlementTerm({ store: deps.termStore });
    const termId = term?.termId ?? input.termId;
    if (!termId) {
      return c.json({ error: "no managed settlement term available" }, 400);
    }
    const report = buildSettlementReport(termId, {
      ...input,
      termStartsAt: term?.startsAt,
      termMaturityAt: term?.maturityAt,
    });
    const published = input.publish ? await publishSettlementReport(report, settlementPublisher) : null;
    const stored = await appendSettlementReport(report, published, deps.oracleReportStore);
    return c.json({ report, published, stored });
  });

  app.post("/api/oracle/settlement-from-valuations", adminAuth, async (c) => {
    const json = await c.req.json();
    const input = oracleAutoSettlementSchema.parse(json);
    const result = await oracleSettlementRunner(input, {
      publisher: settlementPublisher,
      reportStore: deps.oracleReportStore,
      termStore: deps.termStore,
    });
    return c.json(result);
  });

  app.post("/api/oracle/auto-settlement", adminAuth, async (c) => {
    const json = await c.req.json().catch(() => ({}));
    const input = oracleAutoSettleMaturedSchema.parse(json);
    const result = await oracleAutoSettlementRunner(input, {
      publisher: settlementPublisher,
      reportStore: deps.oracleReportStore,
      termStore: deps.termStore,
    });
    return c.json(result);
  });

  app.get("/api/oracle/valuation-reports", adminAuth, async (c) => {
    const limit = Math.max(0, Number(c.req.query("limit")) || 20);
    const reports = await readValuationReports({ limit }, deps.oracleReportStore);
    return c.json({ reports });
  });

  app.get("/api/oracle/market-states", adminAuth, async (c) => {
    const limit = Math.max(0, Number(c.req.query("limit")) || 50);
    const etfId = c.req.query("etfId") ?? undefined;
    const termId = c.req.query("termId") ?? undefined;
    const states = await readMarketOracleStates({ etfId, termId, limit }, deps.oracleReportStore);
    return c.json({ states });
  });

  app.get("/api/oracle/term-apy-curve", adminAuth, async (c) => {
    const termId = c.req.query("termId");
    if (!termId) {
      return c.json({ error: "termId is required" }, 400);
    }
    const window = termCurveWindowSchema.parse(c.req.query("window") ?? undefined);
    const limit = Math.max(0, Number(c.req.query("limit")) || 200);
    const computedAfter = (() => {
      const windowMs = resolveTermCurveWindow(window);
      if (windowMs === null) return undefined;
      return new Date(Date.now() - windowMs).toISOString();
    })();
    const latestPoint = await buildMarketOracleUpdate(defaultEtfId, { termId }, {
      snapshotStore: deps.snapshotStore,
      termStore: deps.termStore,
    })
      .then((update) => ({
        computedAt: update.computedAt,
        markRateBps: update.markRateBps,
        indicativeApy: update.markRateBps / 100,
        annualizedRate: update.markRateBps / 100,
        collateralPriceUsd: update.collateralPriceUsd,
      }))
      .catch(() => null);
    const curve = await buildTermApyCurve(termId, {
      reportStore: deps.oracleReportStore,
      limit,
      computedAfter,
      latestPoint,
    });
    return c.json(curve);
  });

  app.get("/api/oracle/term-status", adminAuth, async (c) => {
    const termId = c.req.query("termId");
    if (!termId) {
      return c.json({ error: "termId is required" }, 400);
    }
    const latestPoint = await buildMarketOracleUpdate(defaultEtfId, { termId }, {
      snapshotStore: deps.snapshotStore,
      termStore: deps.termStore,
    })
      .then((update) => ({
        computedAt: update.computedAt,
        markRateBps: update.markRateBps,
        indicativeApy: update.markRateBps / 100,
        annualizedRate: update.markRateBps / 100,
        collateralPriceUsd: update.collateralPriceUsd,
      }))
      .catch(() => null);
    const status = await buildTermStatus(termId, {
      reportStore: deps.oracleReportStore,
      termStore: deps.termStore,
      latestPoint,
    });
    return c.json(status);
  });

  app.get("/api/oracle/settlement-reports", adminAuth, async (c) => {
    const limit = Math.max(0, Number(c.req.query("limit")) || 20);
    const termId = c.req.query("termId") ?? undefined;
    const reports = await readSettlementReports({ termId, limit }, deps.oracleReportStore);
    return c.json({ reports });
  });

  app.get("/api/oracle/term-valuations", adminAuth, async (c) => {
    const termId = c.req.query("termId");
    if (!termId) {
      return c.json({ error: "termId is required" }, 400);
    }
    const limit = Math.max(0, Number(c.req.query("limit")) || 200);
    const snapshots = await readTermValuationSnapshots({ termId, limit }, deps.oracleReportStore);
    return c.json({ termId, snapshots });
  });

  app.get("/api/oracle/term-basis", adminAuth, async (c) => {
    const termId = c.req.query("termId");
    if (!termId) {
      return c.json({ error: "termId is required" }, 400);
    }
    const basis = await readTermSettlementBasis(termId, deps.oracleReportStore);
    return c.json({ termId, basis });
  });

  app.post("/api/admin/refresh", adminAuth, async (c) => {
    const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const snap = await refreshEtfSnapshot(etfId, mode, deps.snapshotStore);
    if (!snap) {
      return c.json({ error: "No persisted rebalance snapshot found. Run a rebalance first." }, 409);
    }
    return c.json({ saved: true, snapshot: snap });
  });

  app.post("/api/admin/earn-snapshot", adminAuth, async (c) => {
    const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    let snapshot = await recordPersistedEarnDataSnapshot(etfId, {
      ...deps.earnSnapshot,
      store: deps.earnSnapshot?.store ?? deps.earnSnapshotStore,
      snapshotStore: deps.snapshotStore,
    });
    if (!snapshot && deps.earnSnapshot) {
      snapshot = await recordEarnDataSnapshot(etfId, mode, {
        ...deps.earnSnapshot,
        store: deps.earnSnapshot.store ?? deps.earnSnapshotStore,
        snapshotStore: deps.snapshotStore,
      });
    }
    if (!snapshot) {
      return c.json({ error: "No persisted rebalance snapshot found. Run a rebalance first." }, 409);
    }
    return c.json({ saved: true, snapshot });
  });

  app.post("/api/admin/terms/ensure", adminAuth, async (c) => {
    const json = await c.req.json().catch(() => ({}));
    const input = ensureTermsSchema.parse(json);
    const configureOnchain = input.configureOnchain ?? serverConfig.termAutoConfigureOnchainEnabled;
    const result = await termLifecycleRunner({
      store: deps.termStore,
      forceCreateNext: input.forceCreateNext,
      autoConfigureOnchain: configureOnchain,
      onchainConfigurer: configureOnchain ? configureManagedTermOnchain : undefined,
    });
    return c.json(result);
  });

  app.get("/api/admin/snapshot", adminAuth, async (c) => {
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const snap = await readLastSnapshot(etfId, deps.snapshotStore);
    if (!snap) return c.json({ snapshot: null });
    return c.json({ snapshot: snap });
  });

  app.get("/api/keeper/rebalance", adminAuth, async (c) => {
    const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const prev = await readLastSnapshot(etfId, deps.snapshotStore);
    const next = await buildIndexSnapshot(serverConfig.lifiCacheTtlMs, mode, etfId);
    const diff = diffSnapshots(prev, next);
    const keeperPlan = buildKeeperRebalancePlan(diff);
    return c.json({
      etfId,
      previousComputedAt: prev?.computedAt ?? null,
      nextComputedAt: next.computedAt,
      diff,
      keeperPlan,
      nextSnapshot: next,
    });
  });

  return app;
}

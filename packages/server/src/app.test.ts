import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import type { IndexSnapshot, WeightedVault } from "./types.js";
import { createApp } from "./app.js";
import { appendEarnDataSnapshot } from "./services/earnSnapshotStore.js";
import { writeSnapshot } from "./services/snapshotFile.js";
import { replaceManagedTerms } from "./terms/store.js";

function vault(id: string): WeightedVault {
  return {
    targetId: id,
    poolId: id,
    chain: "Base",
    chainId: 8453,
    project: "Demo",
    market: id,
    symbol: id.toUpperCase(),
    toToken: "0x0000000000000000000000000000000000000004",
    category: "vault",
    tvlUsd: 0,
    apy: 5,
    recentApy7d: 6,
    weightBps: 10_000,
    rank7d: 1,
    selectedByStrategy: true,
    priceUsd: 1,
    composerReady: true,
    thesis: "test",
  };
}

function snapshot(): IndexSnapshot {
  return {
    computedAt: "2026-04-08T00:00:00.000Z",
    mode: "strategy",
    etf: {
      id: "liyield-core",
      symbol: "liYIELD",
      name: "LiYield Core ETF",
      description: "test",
    },
    strategy: {
      id: "weekly",
      name: "Weekly",
      description: "test",
      rebalanceCadence: "weekly",
      lookbackDays: 7,
      selectionMetric: "apy_7d",
      selectionTopN: 1,
      weighting: "equal",
      candidateCount: 1,
      selectedCount: 1,
      nextRebalanceAt: "2026-04-15T00:00:00.000Z",
    },
    totalTvlUsd: 100,
    totalShares: 100,
    priceUsd: 1,
    vaults: [vault("morpho")],
  };
}

async function tempStorePaths() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-server-test-"));
  return {
    keeperRunStore: { filePath: join(dir, "keeper-runs.sqlite") },
    oracleReportStore: { filePath: join(dir, "oracle-reports.sqlite") },
    earnSnapshotStore: { filePath: join(dir, "earn-snapshots.sqlite") },
    snapshotStore: { filePath: join(dir, "snapshots.sqlite") },
    termStore: { filePath: join(dir, "terms.sqlite") },
  };
}

test("GET /health returns service status without starting a listener", async () => {
  const res = await createApp().request("/health");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ok: boolean; service: string };
  assert.equal(body.ok, true);
  assert.equal(body.service, "liyield-server");
});

test("GET /api/etfs returns configured ETFs without external network calls", async () => {
  const res = await createApp().request("/api/etfs");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { etfs: Array<{ id: string; strategyId: string }> };
  assert.equal(body.etfs.length, 1);
  assert.equal(body.etfs[0].id, "liyield-core");
  assert.equal(body.etfs[0].strategyId, "weekly-top3-apy7d");
});

test("GET /api/index returns the persisted rebalance snapshot from the database", async () => {
  const prevNav = process.env.LIYIELD_VAULT_NAV_ONCHAIN_ENABLED;
  process.env.LIYIELD_VAULT_NAV_ONCHAIN_ENABLED = "false";
  try {
    const stores = await tempStorePaths();
    await writeSnapshot(snapshot(), stores.snapshotStore);

    const res = await createApp(stores).request("/api/index?etfId=liyield-core&mode=strategy");

    assert.equal(res.status, 200);
    const body = (await res.json()) as IndexSnapshot;
    assert.equal(body.computedAt, "2026-04-08T00:00:00.000Z");
    assert.equal(body.vaults[0].targetId, "morpho");
    assert.equal(body.navSource, "fallback");
    assert.equal(body.totalTvlUsd, 100);
  } finally {
    if (prevNav === undefined) delete process.env.LIYIELD_VAULT_NAV_ONCHAIN_ENABLED;
    else process.env.LIYIELD_VAULT_NAV_ONCHAIN_ENABLED = prevNav;
  }
});

test("GET /api/index mode=equal returns a live-built snapshot", async () => {
  const stores = await tempStorePaths();
  const res = await createApp({
    ...stores,
    indexSnapshotBuilder: async (_ttl, mode, id) => ({
      ...snapshot(),
      mode,
      etf: { ...snapshot().etf, id },
      vaults: [vault("morpho"), { ...vault("renzo"), weightBps: 5000, rank7d: 2 }],
    }),
  }).request("/api/index?etfId=liyield-core&mode=equal");

  assert.equal(res.status, 200);
  const body = (await res.json()) as IndexSnapshot;
  assert.equal(body.mode, "equal");
  assert.equal(body.vaults.length, 2);
});

test("GET /api/earn/targets returns the persisted rebalance candidate catalog from the database", async () => {
  const stores = await tempStorePaths();
  await appendEarnDataSnapshot(
    {
      snapshotId: "earn:liyield-core:2026-04-08T00:00:00.000Z",
      computedAt: "2026-04-08T00:00:00.000Z",
      etfId: "liyield-core",
      mode: "strategy",
      strategyId: "weekly-top3-apy7d",
      selectedTargetIds: ["morpho"],
      vaults: [vault("morpho"), { ...vault("renzo"), selectedByStrategy: false, weightBps: 0 }],
    },
    stores.earnSnapshotStore
  );

  const res = await createApp(stores).request("/api/earn/targets?etfId=liyield-core");

  assert.equal(res.status, 200);
  const body = (await res.json()) as { targets: WeightedVault[] };
  assert.equal(body.targets.length, 2);
  assert.equal(body.targets[0].targetId, "morpho");
  assert.equal(body.targets[1].targetId, "renzo");
});

test("POST /api/keeper/execute-allocation-plan returns dry-run execution plan", async () => {
  const stores = await tempStorePaths();
  const res = await createApp({
    ...stores,
    allocationPlan: {
      snapshotBuilder: async () => snapshot(),
      quoteFetcher: async (req) => ({ tool: "mock-lifi", fromAmount: req.fromAmount, toAmount: req.fromAmount }),
    },
  }).request("/api/keeper/execute-allocation-plan", {
    method: "POST",
    body: JSON.stringify({
      treasuryChain: 8453,
      treasuryToken: "0x0000000000000000000000000000000000000001",
      investableAmount: "100",
      treasuryAddress: "0x0000000000000000000000000000000000000002",
    }),
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as { execution: { summary: { dryRun: number; failed: number } } };
  assert.equal(body.execution.summary.dryRun, 1);
  assert.equal(body.execution.summary.failed, 0);

  const runsRes = await createApp(stores).request("/api/keeper/runs");
  assert.equal(runsRes.status, 200);
  const runsBody = (await runsRes.json()) as { runs: unknown[] };
  assert.equal(runsBody.runs.length, 1);
});

test("POST /api/oracle/valuation-report aggregates and publishes position values", async () => {
  const stores = await tempStorePaths();
  const published: string[] = [];
  const res = await createApp({
    ...stores,
    vaultOraclePublisher: {
      reportPositionValue: async (report) => {
        published.push(`${report.positionId}:${report.value}`);
        return { txHash: "0xoracle" };
      },
    },
  }).request("/api/oracle/valuation-report", {
    method: "POST",
    body: JSON.stringify({
      publish: true,
      positions: [
        { positionId: "1", targetId: "morpho", value: "100" },
        { positionId: "2", targetId: "morpho", value: "50" },
      ],
    }),
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as { report: { targets: Array<{ targetId: string; value: string }> } };
  assert.deepEqual(body.report.targets, [{ targetId: "morpho", value: "150" }]);
  assert.deepEqual(published, ["1:100", "2:50"]);

  const reportsRes = await createApp(stores).request("/api/oracle/valuation-reports");
  assert.equal(reportsRes.status, 200);
  const reportsBody = (await reportsRes.json()) as { reports: unknown[] };
  assert.equal(reportsBody.reports.length, 1);
});

test("POST /api/oracle/settlement-report computes and publishes realized yield", async () => {
  const stores = await tempStorePaths();
  const res = await createApp({
    ...stores,
    settlementPublisher: async (report) => {
      assert.equal(report.realizedRateBps, 800);
      return { txHash: "0xsettlement" };
    },
  }).request("/api/oracle/settlement-report", {
    method: "POST",
    body: JSON.stringify({
      publish: true,
      termId: "TERM-7D-001",
      startValue: "1000",
      endValue: "1080",
    }),
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as { report: { realizedRateBps: number }; published: { status: string } };
  assert.equal(body.report.realizedRateBps, 800);
  assert.equal(body.published.status, "published");

  const reportsRes = await createApp(stores).request("/api/oracle/settlement-reports?termId=TERM-7D-001");
  assert.equal(reportsRes.status, 200);
  const reportsBody = (await reportsRes.json()) as { reports: unknown[] };
  assert.equal(reportsBody.reports.length, 1);
});

test("POST /api/oracle/settlement-report resolves default term from registry when termId is omitted", async () => {
  const stores = await tempStorePaths();
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-01T00:00:00.000Z",
        maturityAt: "2026-04-08T00:00:00.000Z",
        createdAt: "2026-04-01T00:00:00.000Z",
        source: "scheduler",
      },
    ],
    stores.termStore
  );

  const res = await createApp(stores).request("/api/oracle/settlement-report", {
    method: "POST",
    body: JSON.stringify({
      startValue: "1000",
      endValue: "1050",
    }),
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as { report: { termId: string; realizedRateBps: number } };
  assert.equal(body.report.termId, "TERM-7D-001");
  assert.equal(body.report.realizedRateBps, 500);
});

test("POST /api/oracle/auto-valuation runs the LI.FI-backed oracle valuation cycle", async () => {
  const stores = await tempStorePaths();
  const res = await createApp({
    ...stores,
    oracleValuationRunner: async () => ({
      owner: "0xoracle",
      report: {
        computedAt: "2026-04-08T00:00:00.000Z",
        positions: [{ positionId: "1", targetId: "morpho", value: "100" }],
        targets: [{ targetId: "morpho", value: "100" }],
      },
      published: [{ kind: "target", id: "morpho", value: "100", status: "published", txHash: "0x1" }],
      stored: {
        reportId: "valuation:demo",
        reportHash: "0xhash",
        createdAt: "2026-04-08T00:00:01.000Z",
        report: {
          computedAt: "2026-04-08T00:00:00.000Z",
          positions: [{ positionId: "1", targetId: "morpho", value: "100" }],
          targets: [{ targetId: "morpho", value: "100" }],
        },
        published: [{ kind: "target", id: "morpho", value: "100", status: "published", txHash: "0x1" }],
      },
    }),
  }).request("/api/oracle/auto-valuation", {
    method: "POST",
    body: JSON.stringify({
      etfId: "liyield-core",
      publish: true,
      publishMode: "target",
    }),
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as { owner: string; report: { targets: Array<{ targetId: string }> } };
  assert.equal(body.owner, "0xoracle");
  assert.deepEqual(body.report.targets, [{ targetId: "morpho", value: "100" }]);
});

test("POST /api/oracle/market-state computes and publishes mark rate plus collateral USD price", async () => {
  const stores = await tempStorePaths();
  const res = await createApp({
    ...stores,
    marketOracleRunner: async () => ({
      update: {
        computedAt: "2026-04-11T00:00:00.000Z",
        etfId: "liyield-core",
        termId: "TERM-7D-002",
        collateralPriceUsd: 1.25,
        collateralPriceUsdAtomic: "1250000000000000000",
        markRateBps: 680,
        markRateSource: "weighted-selected-apy7d",
        collateralPriceSource: "index-price",
      },
      published: [
        { kind: "markRate", status: "published", txHash: "0xmark" },
        { kind: "collateralPrice", status: "published", txHash: "0xprice" },
      ],
    }),
  }).request("/api/oracle/market-state", {
    method: "POST",
    body: JSON.stringify({
      etfId: "liyield-core",
      publish: true,
    }),
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    update: { termId: string; markRateBps: number; collateralPriceUsd: number };
    published: Array<{ kind: string; status: string }>;
  };
  assert.equal(body.update.termId, "TERM-7D-002");
  assert.equal(body.update.markRateBps, 680);
  assert.equal(body.update.collateralPriceUsd, 1.25);
  assert.deepEqual(body.published, [
    { kind: "markRate", status: "published", txHash: "0xmark" },
    { kind: "collateralPrice", status: "published", txHash: "0xprice" },
  ]);
});

test("POST /api/oracle/settlement-from-valuations derives settlement from stored valuation history", async () => {
  const stores = await tempStorePaths();
  const res = await createApp({
    ...stores,
    oracleSettlementRunner: async (input) => {
      const termId = input.termId ?? "TERM-7D-001";
      return {
        report: {
          termId,
          realizedRateBps: 750,
          startValue: "1000",
          endValue: "1075",
          netFlows: input.netFlows ?? "0",
        },
        published: { kind: "settlement", id: termId, value: "750", status: "published", txHash: "0xsettlement" },
        stored: {
          reportId: "settlement:demo",
          reportHash: "0xhash",
          createdAt: "2026-04-08T00:00:00.000Z",
          report: {
            termId,
            realizedRateBps: 750,
            startValue: "1000",
            endValue: "1075",
            netFlows: input.netFlows ?? "0",
          },
          published: { kind: "settlement", id: termId, value: "750", status: "published", txHash: "0xsettlement" },
        },
      };
    },
  }).request("/api/oracle/settlement-from-valuations", {
    method: "POST",
    body: JSON.stringify({
      termId: "TERM-7D-001",
      startReportId: "valuation:start",
      endReportId: "valuation:end",
      netFlows: "25",
      publish: true,
    }),
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as { report: { termId: string; realizedRateBps: number }; published: { status: string } };
  assert.equal(body.report.termId, "TERM-7D-001");
  assert.equal(body.report.realizedRateBps, 750);
  assert.equal(body.published.status, "published");
});

test("term endpoints expose lifecycle state and manual ensure", async () => {
  const stores = await tempStorePaths();
  const lifecycle = {
    terms: [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-11T00:00:00.000Z",
        maturityAt: "2026-04-18T00:00:00.000Z",
        createdAt: "2026-04-11T00:00:00.000Z",
        source: "bootstrap" as const,
        status: "active" as const,
      },
    ],
    activeTerm: {
      termId: "TERM-7D-001",
      sequence: 1,
      durationDays: 7,
      baseRateBps: 500,
      rateScalarBps: 1000,
      startsAt: "2026-04-11T00:00:00.000Z",
      maturityAt: "2026-04-18T00:00:00.000Z",
      createdAt: "2026-04-11T00:00:00.000Z",
      source: "bootstrap" as const,
      status: "active" as const,
    },
    upcomingTerm: null,
    createdTerms: [],
    configuredTerms: [],
  };

  const ensureRes = await createApp({
    ...stores,
    termLifecycleRunner: async () => lifecycle,
  }).request("/api/admin/terms/ensure", {
    method: "POST",
    body: JSON.stringify({}),
  });

  assert.equal(ensureRes.status, 200);
  const ensureBody = (await ensureRes.json()) as { activeTerm: { termId: string } };
  assert.equal(ensureBody.activeTerm.termId, "TERM-7D-001");

  const activeRes = await createApp({
    ...stores,
    termLifecycleRunner: async () => lifecycle,
  }).request("/api/terms/active");

  assert.equal(activeRes.status, 200);
  const activeBody = (await activeRes.json()) as { activeTerm: { termId: string } };
  assert.equal(activeBody.activeTerm.termId, "TERM-7D-001");

  const tradingRes = await createApp({
    ...stores,
    termLifecycleRunner: async () => lifecycle,
  }).request("/api/terms/trading");

  assert.equal(tradingRes.status, 200);
  const tradingBody = (await tradingRes.json()) as {
    activeTerm: { termId: string; termIdHex: `0x${string}` };
    upcomingTerm: null;
  };
  assert.equal(tradingBody.activeTerm.termId, "TERM-7D-001");
  assert.equal(
    tradingBody.activeTerm.termIdHex,
    "0x4916b27876bd7d3e26d8b9e33b36f95689179057cd1bacb84952f24f9f3ca95f"
  );
});

test("POST /api/admin/earn-snapshot persists Earn data snapshots and exposes history", async () => {
  const stores = await tempStorePaths();
  const res = await createApp({
    ...stores,
    earnSnapshot: {
      indexSnapshotBuilder: async () => snapshot(),
      targetCatalogBuilder: async () => [vault("morpho"), vault("renzo")],
    },
  }).request("/api/admin/earn-snapshot", {
    method: "POST",
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as { saved: boolean; snapshot: { vaults: unknown[] } };
  assert.equal(body.saved, true);
  assert.equal(body.snapshot.vaults.length, 2);

  const historyRes = await createApp(stores).request("/api/earn/snapshots?etfId=liyield-core&limit=1");
  assert.equal(historyRes.status, 200);
  const historyBody = (await historyRes.json()) as { snapshots: Array<{ selectedTargetIds: string[] }> };
  assert.equal(historyBody.snapshots.length, 1);
  assert.deepEqual(historyBody.snapshots[0].selectedTargetIds, ["morpho"]);
});

test("POST /api/keeper/execute-rebalance persists exit and enter runs from the keeper cycle", async () => {
  const stores = await tempStorePaths();
  const res = await createApp({
    ...stores,
    keeperCycleRunner: async () => ({
      previousSnapshot: null,
      nextSnapshot: snapshot(),
      diff: [],
      keeperPlan: { tasks: [], exits: [], entries: [], rebalances: [] },
      investableAmount: "100",
      exitRun: {
        runId: "exit-run",
        etfId: "liyield-core",
        dryRun: true,
        startedAt: "2026-04-08T00:00:00.000Z",
        finishedAt: "2026-04-08T00:00:00.000Z",
        tasks: [],
        summary: { total: 0, succeeded: 0, failed: 0, skipped: 0, dryRun: 0 },
      },
      enterPlan: null,
      enterRun: {
        runId: "enter-run",
        etfId: "liyield-core",
        dryRun: true,
        startedAt: "2026-04-08T00:00:00.000Z",
        finishedAt: "2026-04-08T00:00:00.000Z",
        tasks: [],
        summary: { total: 0, succeeded: 0, failed: 0, skipped: 0, dryRun: 0 },
      },
    }),
  }).request("/api/keeper/execute-rebalance?etfId=liyield-core&dryRun=true", {
    method: "POST",
  });

  assert.equal(res.status, 200);
  const runsRes = await createApp(stores).request("/api/keeper/runs");
  const runsBody = (await runsRes.json()) as { runs: Array<{ runId: string }> };
  assert.deepEqual(
    runsBody.runs.map((run) => run.runId).sort(),
    ["enter-run", "exit-run"]
  );
});

test("POST /api/keeper/reconcile-runs returns updated keeper runs", async () => {
  const res = await createApp({
    keeperRunsReconciler: async () => [
      {
        runId: "run-1",
        etfId: "liyield-core",
        dryRun: false,
        startedAt: "2026-04-08T00:00:00.000Z",
        finishedAt: "2026-04-08T00:01:00.000Z",
        tasks: [],
        summary: { total: 0, succeeded: 0, failed: 0, skipped: 0, dryRun: 0 },
      },
    ],
  }).request("/api/keeper/reconcile-runs", {
    method: "POST",
  });

  assert.equal(res.status, 200);
  const body = (await res.json()) as { updatedRuns: Array<{ runId: string }> };
  assert.deepEqual(body.updatedRuns.map((run) => run.runId), ["run-1"]);
});

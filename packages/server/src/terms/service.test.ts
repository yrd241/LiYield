import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { ensureTermLifecycle, listManagedTermsWithStatus } from "./service.js";
import { replaceManagedTerms, type ManagedTermRecord } from "./store.js";

async function tempStore() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-terms-service-"));
  return { filePath: join(dir, "terms.sqlite") };
}

function deployment(termLabel = "TERM-7D-001") {
  return {
    chainId: 31337,
    deployer: "0x0000000000000000000000000000000000000001",
    termLabel,
    termId: "0x1111111111111111111111111111111111111111111111111111111111111111" as const,
    mockErc20: "0x0000000000000000000000000000000000000002",
    vault: "0x0000000000000000000000000000000000000003",
    settlementIndex: "0x0000000000000000000000000000000000000004",
    yieldSwapMarket: "0x0000000000000000000000000000000000000005",
  };
}

test("ensureTermLifecycle bootstraps an initial active term and configures it on-chain", async () => {
  const store = await tempStore();
  const configured: string[] = [];
  const now = new Date("2026-04-11T00:00:00.000Z");

  const result = await ensureTermLifecycle({
    now: () => now,
    store,
    deploymentLoader: () => deployment(),
    autoConfigureOnchain: true,
    onchainConfigurer: async (term) => {
      configured.push(term.termId);
      return { txHash: "0xterm" };
    },
  });

  assert.equal(result.activeTerm?.termId, "TERM-7D-001");
  assert.equal(result.activeTerm?.status, "active");
  assert.equal(result.activeTerm?.startsAt, "2026-04-06T08:00:00.000Z");
  assert.equal(result.activeTerm?.maturityAt, "2026-04-13T08:00:00.000Z");
  assert.equal(result.createdTerms.length, 0);
  assert.deepEqual(configured, ["TERM-7D-001"]);
  assert.equal(result.configuredTerms.length, 1);
  assert.equal(result.configuredTerms[0].configureTxHash, "0xterm");
});

test("ensureTermLifecycle creates an upcoming term near maturity", async () => {
  const store = await tempStore();
  const records: ManagedTermRecord[] = [
    {
      termId: "TERM-7D-001",
      sequence: 1,
      durationDays: 7,
      baseRateBps: 500,
      rateScalarBps: 1000,
      startsAt: "2026-04-06T08:00:00.000Z",
      maturityAt: "2026-04-13T08:00:00.000Z",
      createdAt: "2026-04-01T00:00:00.000Z",
      source: "scheduler",
      configuredOnchainAt: "2026-04-01T00:01:00.000Z",
    },
  ];
  await replaceManagedTerms(records, store);

  const result = await ensureTermLifecycle({
    now: () => new Date("2026-04-12T12:00:00.000Z"),
    store,
    deploymentLoader: () => deployment(),
    rolloverLeadMs: 24 * 60 * 60 * 1000,
  });

  assert.equal(result.activeTerm?.termId, "TERM-7D-001");
  assert.equal(result.upcomingTerm?.termId, "TERM-7D-002");
  assert.equal(result.createdTerms.length, 1);
  assert.equal(result.createdTerms[0].startsAt, "2026-04-13T08:00:00.000Z");
  assert.equal(result.createdTerms[0].maturityAt, "2026-04-20T08:00:00.000Z");
});

test("ensureTermLifecycle auto-configures both active and upcoming terms", async () => {
  const store = await tempStore();
  const configured: string[] = [];
  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-06T08:00:00.000Z",
        maturityAt: "2026-04-13T08:00:00.000Z",
        createdAt: "2026-04-01T00:00:00.000Z",
        source: "scheduler",
        configuredOnchainAt: "2026-04-01T00:01:00.000Z",
      },
    ],
    store
  );

  const result = await ensureTermLifecycle({
    now: () => new Date("2026-04-12T12:00:00.000Z"),
    store,
    autoConfigureOnchain: true,
    rolloverLeadMs: 24 * 60 * 60 * 1000,
    onchainConfigurer: async (term) => {
      configured.push(term.termId);
      return { txHash: `0x${term.sequence}` };
    },
  });

  assert.equal(result.activeTerm?.termId, "TERM-7D-001");
  assert.equal(result.upcomingTerm?.termId, "TERM-7D-002");
  assert.deepEqual(configured, ["TERM-7D-002"]);
  assert.equal(result.configuredTerms.length, 1);
  assert.equal(result.configuredTerms[0].termId, "TERM-7D-002");
});

test("listManagedTermsWithStatus marks matured and upcoming terms correctly", async () => {
  const store = await tempStore();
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
    {
      termId: "TERM-7D-002",
      sequence: 2,
      durationDays: 7,
      baseRateBps: 500,
      rateScalarBps: 1000,
      startsAt: "2026-04-13T08:00:00.000Z",
      maturityAt: "2026-04-20T08:00:00.000Z",
      createdAt: "2026-04-08T00:00:00.000Z",
      source: "scheduler",
    },
    ],
    store
  );

  const terms = await listManagedTermsWithStatus({
    now: () => new Date("2026-04-11T00:00:00.000Z"),
    store,
  });

  assert.deepEqual(
    terms.map((term) => [term.termId, term.status]),
    [
      ["TERM-7D-001", "matured"],
      ["TERM-7D-002", "upcoming"],
    ]
  );
});

test("ensureTermLifecycle aligns weekly terms to Monday 08:00 UTC boundaries", async () => {
  const store = await tempStore();

  const result = await ensureTermLifecycle({
    now: () => new Date("2026-04-12T23:59:59.000Z"),
    store,
    deploymentLoader: () => deployment(),
  });

  assert.equal(result.activeTerm?.startsAt, "2026-04-06T08:00:00.000Z");
  assert.equal(result.activeTerm?.maturityAt, "2026-04-13T08:00:00.000Z");
});

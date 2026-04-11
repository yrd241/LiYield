import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { readManagedTerms, replaceManagedTerms, upsertManagedTerm } from "./store.js";

async function tempStore() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-terms-store-"));
  return { filePath: join(dir, "terms.sqlite") };
}

test("upsertManagedTerm stores and updates records by termId", async () => {
  const store = await tempStore();

  await upsertManagedTerm(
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
    store
  );

  await upsertManagedTerm(
    {
      termId: "TERM-7D-001",
      sequence: 1,
      durationDays: 7,
      baseRateBps: 600,
      rateScalarBps: 1200,
      startsAt: "2026-04-01T00:00:00.000Z",
      maturityAt: "2026-04-08T00:00:00.000Z",
      createdAt: "2026-04-01T00:00:00.000Z",
      source: "manual",
      configuredOnchainAt: "2026-04-01T00:05:00.000Z",
    },
    store
  );

  const terms = await readManagedTerms(store);
  assert.equal(terms.length, 1);
  assert.equal(terms[0].baseRateBps, 600);
  assert.equal(terms[0].source, "manual");
  assert.equal(terms[0].configuredOnchainAt, "2026-04-01T00:05:00.000Z");
});

test("replaceManagedTerms persists sorted sequences", async () => {
  const store = await tempStore();

  await replaceManagedTerms(
    [
      {
        termId: "TERM-7D-002",
        sequence: 2,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-08T00:00:00.000Z",
        maturityAt: "2026-04-15T00:00:00.000Z",
        createdAt: "2026-04-08T00:00:00.000Z",
        source: "scheduler",
      },
      {
        termId: "TERM-7D-001",
        sequence: 1,
        durationDays: 7,
        baseRateBps: 500,
        rateScalarBps: 1000,
        startsAt: "2026-04-01T00:00:00.000Z",
        maturityAt: "2026-04-08T00:00:00.000Z",
        createdAt: "2026-04-01T00:00:00.000Z",
        source: "bootstrap",
      },
    ],
    store
  );

  const terms = await readManagedTerms(store);
  assert.deepEqual(
    terms.map((term) => term.termId),
    ["TERM-7D-001", "TERM-7D-002"]
  );
});

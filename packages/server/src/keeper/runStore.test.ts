import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import type { KeeperExecutionRun } from "./execution.js";
import { appendKeeperExecutionRun, getKeeperExecutionRun, readKeeperExecutionRuns, upsertKeeperExecutionRun } from "./runStore.js";

async function storeOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-keeper-store-test-"));
  return { filePath: join(dir, "keeper-runs.sqlite") };
}

function run(id: string, etfId: string): KeeperExecutionRun {
  return {
    runId: id,
    etfId,
    dryRun: true,
    startedAt: "2026-04-08T00:00:00.000Z",
    finishedAt: "2026-04-08T00:00:00.000Z",
    tasks: [],
    summary: {
      total: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      dryRun: 0,
    },
  };
}

test("keeper run store appends, filters, and returns newest runs first", async () => {
  const options = await storeOptions();
  await appendKeeperExecutionRun(run("run-1", "a"), options);
  await appendKeeperExecutionRun(run("run-2", "b"), options);
  await appendKeeperExecutionRun(run("run-3", "a"), options);

  const all = await readKeeperExecutionRuns({ limit: 2 }, options);
  assert.deepEqual(
    all.map((item) => item.runId),
    ["run-3", "run-2"]
  );

  const filtered = await readKeeperExecutionRuns({ etfId: "a" }, options);
  assert.deepEqual(
    filtered.map((item) => item.runId),
    ["run-3", "run-1"]
  );

  const found = await getKeeperExecutionRun("run-2", options);
  assert.equal(found?.etfId, "b");
});

test("keeper run store upserts by run id", async () => {
  const options = await storeOptions();
  await appendKeeperExecutionRun(run("run-1", "a"), options);
  await upsertKeeperExecutionRun(
    {
      ...run("run-1", "a"),
      summary: {
        total: 1,
        succeeded: 1,
        failed: 0,
        skipped: 0,
        dryRun: 0,
      },
    },
    options
  );

  const found = await getKeeperExecutionRun("run-1", options);
  assert.equal(found?.summary.succeeded, 1);
});

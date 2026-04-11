import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import type { EarnDataSnapshot, WeightedVault } from "../types.js";
import { appendEarnDataSnapshot, readEarnDataSnapshots } from "./earnSnapshotStore.js";

async function storeOptions() {
  const dir = await mkdtemp(join(tmpdir(), "liyield-earn-snapshot-store-test-"));
  return { filePath: join(dir, "earn-snapshots.sqlite"), maxSnapshotsPerEtf: 2 };
}

function vault(targetId: string): WeightedVault {
  return {
    targetId,
    poolId: targetId,
    chain: "Base",
    chainId: 8453,
    project: "Morpho",
    market: "USDC",
    symbol: "mUSDC",
    toToken: "0xVault",
    category: "vault",
    tvlUsd: 1000,
    apy: 8,
    recentApy7d: 9,
    weightBps: 10_000,
    rank7d: 1,
    selectedByStrategy: true,
    priceUsd: 1,
    composerReady: true,
    earnDataSource: "lifi-earn",
    thesis: "test",
  };
}

function snapshot(id: string, etfId: string, targetId: string): EarnDataSnapshot {
  return {
    snapshotId: id,
    computedAt: `2026-04-08T00:00:0${id.at(-1) ?? "0"}.000Z`,
    etfId,
    mode: "strategy",
    strategyId: "weekly-top3-apy7d",
    selectedTargetIds: [targetId],
    vaults: [vault(targetId)],
  };
}

test("earn snapshot store appends, filters, and trims per ETF", async () => {
  const options = await storeOptions();
  await appendEarnDataSnapshot(snapshot("s1", "etf-a", "morpho"), options);
  await appendEarnDataSnapshot(snapshot("s2", "etf-a", "etherfi"), options);
  await appendEarnDataSnapshot(snapshot("s3", "etf-b", "morpho"), options);
  await appendEarnDataSnapshot(snapshot("s4", "etf-a", "renzo"), options);

  const etfA = await readEarnDataSnapshots({ etfId: "etf-a" }, options);
  assert.deepEqual(
    etfA.map((item) => item.snapshotId),
    ["s4", "s2"]
  );

  const morpho = await readEarnDataSnapshots({ targetId: "morpho" }, options);
  assert.deepEqual(
    morpho.map((item) => item.snapshotId),
    ["s3"]
  );

  const limited = await readEarnDataSnapshots({ limit: 1 }, options);
  assert.equal(limited.length, 1);
  assert.equal(limited[0].snapshotId, "s4");
});

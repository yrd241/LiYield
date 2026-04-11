import assert from "node:assert/strict";
import test from "node:test";

import type { KeeperExecutionRun } from "./execution.js";
import { reconcileKeeperExecutionRun } from "./reconcile.js";

function pendingExitRun(): KeeperExecutionRun {
  return {
    runId: "keeper-exit:liyield-core:2026-04-08T00:00:00.000Z",
    etfId: "liyield-core",
    dryRun: false,
    startedAt: "2026-04-08T00:00:00.000Z",
    finishedAt: "2026-04-08T00:00:00.000Z",
    summary: {
      total: 1,
      succeeded: 1,
      failed: 0,
      skipped: 0,
      dryRun: 0,
    },
    tasks: [
      {
        taskId: "exit-1",
        kind: "exit",
        status: "succeeded",
        targetId: "etherfi-weeth-ethereum",
        chainId: 1,
        amount: "1000",
        recipientAddress: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
        externalPositionId: "exit:1",
        sourceToken: "0xcd5fE23C85820F7B72D0926FC9B05B43E359b7ee",
        destinationToken: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
        quote: {
          tool: "lifi",
          fromAmount: "1000",
        },
        attempts: 1,
        routeTxHash: "0xroute",
        routeExecutionId: "exec-1",
        routeStatusRequest: {
          txHash: "0xroute",
          fromChain: 1,
          toChain: 31337,
          bridge: "stargate",
        },
        positionReductions: [{ positionId: "3", valueReduction: "900", closePosition: true }],
        reconciliation: {
          status: "pending",
        },
      },
    ],
  };
}

test("reconcileKeeperExecutionRun finalizes completed exit routes", async () => {
  const finalized: string[] = [];
  const run = await reconcileKeeperExecutionRun(pendingExitRun(), {
    now: () => new Date("2026-04-09T00:00:00.000Z"),
    routeStatusFetcher: async () => ({
      status: "DONE",
      receiving: { txHash: "0xreceive" },
    }),
    finalizeExitReductions: async (reductions) => {
      finalized.push(...reductions.map((item) => item.positionId));
      return { txHashes: ["0xdivest"] };
    },
  });

  assert.equal(run.tasks[0].reconciliation.status, "completed");
  assert.deepEqual(run.tasks[0].reconciliation.settlementTxHashes, ["0xdivest"]);
  assert.deepEqual(finalized, ["3"]);
});

test("reconcileKeeperExecutionRun marks failed LI.FI routes as failed", async () => {
  const run = await reconcileKeeperExecutionRun(pendingExitRun(), {
    now: () => new Date("2026-04-09T00:00:00.000Z"),
    routeStatusFetcher: async () => ({
      status: "FAILED",
      substatus: "OUT_OF_GAS",
    }),
  });

  assert.equal(run.tasks[0].reconciliation.status, "failed");
  assert.match(run.tasks[0].reconciliation.message ?? "", /OUT_OF_GAS/);
});

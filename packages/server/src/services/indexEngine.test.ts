import assert from "node:assert/strict";
import test from "node:test";

import { buildIndexSnapshot } from "./indexEngine.js";

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

test("buildIndexSnapshot ranks targets using LI.FI Earn APY data when available", async (t) => {
  const apyByVault = new Map([
    ["0x9d39a5de30e57443bff2a8307a4256c8797a3497", 0.01],
    ["0x7bfa7c4f149e7415b73bdedfe609237e29cbf34a", 0.02],
    ["0xbf5495efe5db9ce00f80364c8b423567e58d2110", 0.03],
    ["0xcd5fe23c85820f7b72d0926fc9b05b43e359b7ee", 0.04],
    ["0x7f39c581f595b53c5cb5bb49d6b0b8d5ffbdb8a9", 0.05],
  ]);

  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input).toLowerCase();
    if (url.includes("/earn/vaults/")) {
      const address = url.split("/").at(-1) ?? "";
      return jsonResponse({
        address,
        chainId: url.includes("/8453/") ? 8453 : 1,
        analytics: {
          apyTotal: apyByVault.get(address) ?? 0,
          apy7d: apyByVault.get(address) ?? 0,
          tvlUsd: "1000",
        },
        capabilities: { deposit: true, withdraw: true },
      });
    }

    return jsonResponse({
      address: "0xToken",
      chainId: 1,
      symbol: "EARN",
      priceUSD: "1",
    });
  });

  const snapshot = await buildIndexSnapshot(0, "strategy");

  assert.deepEqual(
    snapshot.vaults.map((vault) => vault.targetId),
    ["lido-wsteth-ethereum", "etherfi-weeth-ethereum", "renzo-ezeth-ethereum"]
  );
  assert.deepEqual(
    snapshot.vaults.map((vault) => vault.recentApy7d),
    [5, 4, 3]
  );
  assert.equal(snapshot.vaults.every((vault) => vault.earnDataSource === "lifi-earn"), true);
});

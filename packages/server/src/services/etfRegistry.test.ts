import assert from "node:assert/strict";
import test from "node:test";

import { getStrategyConfig, getTargetById, resolveDynamicUniverseFromEarn } from "./etfRegistry.js";

test("default APY strategy scopes both dynamic and fallback candidates to Base", () => {
  const strategy = getStrategyConfig("weekly-top3-apy7d");

  assert.ok(strategy.dynamicUniverse);
  assert.deepEqual(
    strategy.dynamicUniverse?.queries,
    [{ chainId: 8453, sortBy: "apy", limit: 10 }]
  );

  assert.ok(strategy.candidateTargetIds.length > 0);
  assert.ok(
    strategy.candidateTargetIds.every((targetId) => getTargetById(targetId).chainId === 8453)
  );
});

test("dynamic universe discovery accepts Base vaults with nested analytics APY payloads", async () => {
  const strategy = getStrategyConfig("weekly-top3-apy7d");
  const targets = await resolveDynamicUniverseFromEarn(strategy, 60_000, {
    fetcher: async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              address: "0x12AFDeFb2237a5963e7BAb3e2D46ad0eee70406e",
              chainId: 8453,
              network: "Base",
              name: "RE7USDC",
              slug: "8453-re7usdc",
              protocol: { name: "morpho-v1" },
              analytics: {
                apy: {
                  base: 0.0690482,
                  total: 0.0690482,
                  reward: 0,
                },
                tvl: { usd: "2040178" },
                apy7d: 4.36417,
              },
              isTransactional: true,
              isRedeemable: true,
              tags: ["stablecoin", "single"],
            },
          ],
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        }
      ),
  });

  assert.equal(targets.length, 1);
  assert.equal(targets[0]?.chainId, 8453);
  assert.equal(targets[0]?.protocol, "morpho-v1");
  assert.equal(targets[0]?.market, "RE7USDC");
  assert.ok(Math.abs((targets[0]?.expectedApy ?? 0) - 6.90482) < 1e-9);
  assert.equal(targets[0]?.recentApy7d, 4.36417);
});

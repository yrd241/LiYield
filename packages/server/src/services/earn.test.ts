import assert from "node:assert/strict";
import test from "node:test";

import { fetchEarnPortfolioPositions, fetchEarnVault, fetchEarnVaults, mergeEarnVaultData } from "./earn.js";

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

test("fetchEarnVault normalizes LI.FI Earn vault analytics into percent APY and USD TVL", async () => {
  const calls: string[] = [];
  const vault = await fetchEarnVault(8453, "0xVault", 60_000, {
    now: () => 1,
    fetcher: async (url) => {
      calls.push(String(url));
      return jsonResponse({
        address: "0xVault",
        chainId: 8453,
        protocol: { name: "Morpho" },
        lpToken: { symbol: "mUSDC", priceUSD: "1.01" },
        analytics: {
          apyTotal: "0.0825",
          apy7d: "0.091",
          tvlUsd: "123456.78",
          updatedAt: "2026-04-08T00:00:00.000Z",
        },
        capabilities: {
          deposit: true,
          withdraw: true,
        },
        underlyingTokens: [{ symbol: "USDC" }],
      });
    },
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0], /earn\/vaults\/8453\/0xVault$/);
  assert.equal(vault?.protocolName, "Morpho");
  assert.equal(vault?.analytics.apyTotal, 8.25);
  assert.equal(vault?.analytics.apy7d, 9.1);
  assert.equal(vault?.analytics.tvlUsd, 123456.78);
  assert.equal(vault?.isTransactional, true);
});

test("fetchEarnVaults sends filtering query params and normalizes list responses", async () => {
  let requestedUrl = "";
  const vaults = await fetchEarnVaults(
    { chainId: 8453, asset: "USDC", protocol: "Morpho", sortBy: "apy", limit: 5 },
    60_000,
    {
      now: () => 2,
      fetcher: async (url) => {
        requestedUrl = String(url);
        return jsonResponse({
          vaults: [
            {
              address: "0xVault",
              chainId: 8453,
              protocolName: "Morpho",
              analytics: { apy: 7.5, tvl: 1000 },
            },
          ],
        });
      },
    }
  );

  assert.match(requestedUrl, /chainId=8453/);
  assert.match(requestedUrl, /asset=USDC/);
  assert.match(requestedUrl, /protocol=Morpho/);
  assert.match(requestedUrl, /sortBy=apy/);
  assert.match(requestedUrl, /limit=5/);
  assert.equal(vaults.length, 1);
  assert.equal(vaults[0].analytics.apyTotal, 7.5);
});

test("fetchEarnVaults normalizes nested analytics objects from the live LI.FI Earn shape", async () => {
  const vaults = await fetchEarnVaults(
    { chainId: 8453, sortBy: "apy", limit: 1 },
    60_000,
    {
      now: () => 3,
      fetcher: async () =>
        jsonResponse({
          data: [
            {
              address: "0xVault",
              chainId: 8453,
              network: "Base",
              protocol: { name: "pendle" },
              analytics: {
                apy: {
                  base: 0.2712156,
                  total: 0.2712156,
                  reward: null,
                },
                tvl: {
                  usd: "176371",
                },
                apy7d: 25.213459999999998,
                updatedAt: "2026-04-14T12:02:33.332Z",
              },
              isTransactional: true,
              isRedeemable: true,
              underlyingTokens: [{ symbol: "sKAITO" }],
            },
          ],
        }),
    }
  );

  assert.equal(vaults.length, 1);
  assert.equal(vaults[0].chainId, 8453);
  assert.equal(vaults[0].protocolName, "pendle");
  assert.equal(vaults[0].analytics.apyBase, 27.12156);
  assert.equal(vaults[0].analytics.apyTotal, 27.12156);
  assert.equal(vaults[0].analytics.apy7d, 25.213459999999998);
  assert.equal(vaults[0].analytics.tvlUsd, 176371);
  assert.equal(vaults[0].isTransactional, true);
  assert.equal(vaults[0].isRedeemable, true);
});

test("fetchEarnPortfolioPositions normalizes portfolio positions", async () => {
  const positions = await fetchEarnPortfolioPositions("0xUser", 60_000, {
    fetcher: async () =>
      jsonResponse({
        data: [
          {
            chainId: 8453,
            protocolName: "Morpho",
            asset: { address: "0xAsset", symbol: "mUSDC", decimals: 18 },
            balanceUsd: "123.45",
            balanceNative: "1000000000000000000",
          },
        ],
      }),
  });

  assert.deepEqual(positions, [
    {
      chainId: 8453,
      protocolName: "Morpho",
      assetAddress: "0xAsset",
      assetSymbol: "mUSDC",
      assetDecimals: 18,
      balanceUsd: "123.45",
      balanceNative: "1000000000000000000",
    },
  ]);
});

test("mergeEarnVaultData falls back to static target data when Earn data is unavailable", () => {
  const merged = mergeEarnVaultData(
    {
      expectedApy: 5,
      recentApy7d: 6,
    },
    null
  );

  assert.equal(merged.apy, 5);
  assert.equal(merged.recentApy7d, 6);
  assert.equal(merged.composerReady, true);
  assert.equal(merged.earnDataSource, "static");
});

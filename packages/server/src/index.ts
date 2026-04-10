import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

import { serverConfig } from "./config.js";
import { adminAuth } from "./middleware/adminAuth.js";
import { fetchAllYields } from "./services/defillama.js";
import { buildIndexSnapshot } from "./services/indexEngine.js";
import { diffSnapshots } from "./services/rebalance.js";
import { readLastSnapshot, writeSnapshot } from "./services/snapshotFile.js";
import { chainNameToId } from "./services/chainIds.js";

const app = new Hono();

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
<li><a href="/api/index">/api/index</a> — <code>?mode=tvl</code> or <code>equal</code></li>
<li><a href="/api/lifi/hints">/api/lifi/hints</a></li>
<li><a href="/api/yields/preview?limit=20">/api/yields/preview</a></li>
</ul>
</body></html>`);
  }
  return c.json({
    service: "liyield-server",
    docs: "Open in browser for HTML, or use the links below.",
    endpoints: {
      health: "/health",
      index: "/api/index?mode=tvl",
      lifiHints: "/api/lifi/hints",
      yieldsPreview: "/api/yields/preview?limit=50",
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

const modeSchema = z.enum(["tvl", "equal"]).optional().default("tvl");

app.get("/api/index", async (c) => {
  const mode = modeSchema.parse(c.req.query("mode") ?? "tvl");
  const snap = await buildIndexSnapshot(serverConfig.yieldsCacheTtlMs, mode);
  return c.json(snap);
});

/** Cached DefiLlama rows (large JSON — use sparingly). */
app.get("/api/yields/preview", async (c) => {
  const pools = await fetchAllYields(serverConfig.yieldsCacheTtlMs);
  const limit = Math.min(Number(c.req.query("limit")) || 50, 500);
  return c.json({
    total: pools.length,
    pools: pools.slice(0, limit),
  });
});

app.get("/api/lifi/hints", async (c) => {
  const snap = await buildIndexSnapshot(serverConfig.yieldsCacheTtlMs, "tvl");
  const hints = snap.vaults.map((v) => {
    const chainId = chainNameToId(v.chain);
    return {
      poolId: v.poolId,
      chain: v.chain,
      chainId: chainId ?? null,
      project: v.project,
      symbol: v.symbol,
      weightBps: v.weightBps,
      apy: v.apy,
      lifiQuoteParams: chainId
        ? {
            toChain: chainId,
            toToken: "<vault-share-token-address>",
            note: "Set toToken to the vault receipt token for LI.FI Composer (GET /v1/quote).",
          }
        : null,
    };
  });
  return c.json({
    computedAt: snap.computedAt,
    hints,
  });
});

app.post("/api/admin/refresh", adminAuth, async (c) => {
  const mode = modeSchema.parse(c.req.query("mode") ?? "tvl");
  const snap = await buildIndexSnapshot(0, mode);
  await writeSnapshot(snap);
  return c.json({ saved: true, snapshot: snap });
});

app.get("/api/admin/snapshot", adminAuth, async (c) => {
  const snap = await readLastSnapshot();
  if (!snap) return c.json({ snapshot: null });
  return c.json({ snapshot: snap });
});

app.get("/api/keeper/rebalance", adminAuth, async (c) => {
  const mode = modeSchema.parse(c.req.query("mode") ?? "tvl");
  const prev = await readLastSnapshot();
  const next = await buildIndexSnapshot(serverConfig.yieldsCacheTtlMs, mode);
  const diff = diffSnapshots(prev, next);
  return c.json({
    previousComputedAt: prev?.computedAt ?? null,
    nextComputedAt: next.computedAt,
    diff,
    nextSnapshot: next,
  });
});

serve(
  {
    fetch: app.fetch,
    port: serverConfig.port,
  },
  (info) => {
    console.info(`LiYield server listening on http://localhost:${info.port}`);
  }
);

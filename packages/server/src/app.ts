import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

import { defaultEtfId, serverConfig } from "./config.js";
import { buildKeeperRebalancePlan } from "./keeper/rebalancePlanner.js";
import { adminAuth } from "./middleware/adminAuth.js";
import { buildAllocationPlan } from "./services/allocationPlan.js";
import { listEtfs } from "./services/etfRegistry.js";
import { buildIndexSnapshot, buildTargetCatalog } from "./services/indexEngine.js";
import { getPriceHistory, getRealtimePrice } from "./services/price.js";
import { diffSnapshots } from "./services/rebalance.js";
import { refreshEtfSnapshot } from "./services/refresh.js";
import { readLastSnapshot } from "./services/snapshotFile.js";

const modeSchema = z.enum(["strategy", "equal"]).optional().default("strategy");
const etfIdSchema = z.string().min(1).optional().default(defaultEtfId);

const allocationPlanSchema = z.object({
  etfId: z.string().min(1).optional(),
  treasuryChain: z.number().int().positive(),
  treasuryToken: z.string().min(1),
  investableAmount: z.string().regex(/^\d+$/),
  treasuryAddress: z.string().min(1),
  recipientAddress: z.string().min(1).optional(),
  mode: z.enum(["strategy", "equal"]).optional(),
  slippage: z.number().positive().max(1).optional(),
});

export function createApp(): Hono {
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
<li><a href="/api/etfs">/api/etfs</a></li>
<li><a href="/api/index">/api/index</a> — <code>?etfId=${defaultEtfId}&mode=strategy</code></li>
<li><a href="/api/earn/targets">/api/earn/targets</a> — <code>?etfId=${defaultEtfId}</code></li>
<li><a href="/api/etfs/${defaultEtfId}/price">/api/etfs/${defaultEtfId}/price</a></li>
<li><code>POST /api/keeper/allocation-plan</code></li>
</ul>
</body></html>`);
    }

    return c.json({
      service: "liyield-server",
      docs: "Open in browser for HTML, or use the links below.",
      endpoints: {
        health: "/health",
        etfs: "/api/etfs",
        index: `/api/index?etfId=${defaultEtfId}&mode=strategy`,
        earnTargets: `/api/earn/targets?etfId=${defaultEtfId}`,
        etfPrice: `/api/etfs/${defaultEtfId}/price`,
        etfPriceHistory: `/api/etfs/${defaultEtfId}/price/history`,
        keeperAllocationPlan: "POST /api/keeper/allocation-plan",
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

  app.get("/api/etfs", (c) => {
    const etfs = listEtfs().map((etf) => ({
      id: etf.id,
      symbol: etf.symbol,
      name: etf.name,
      description: etf.description,
      strategyId: etf.strategyId,
    }));

    return c.json({ etfs });
  });

  app.get("/api/index", async (c) => {
    const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const snap = await buildIndexSnapshot(serverConfig.lifiCacheTtlMs, mode, etfId);
    return c.json(snap);
  });

  app.get("/api/earn/targets", async (c) => {
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const targets = await buildTargetCatalog(serverConfig.lifiCacheTtlMs, etfId);
    return c.json({
      computedAt: new Date().toISOString(),
      etfId,
      targets,
    });
  });

  app.get("/api/etfs/:etfId/price", async (c) => {
    const etfId = etfIdSchema.parse(c.req.param("etfId") ?? defaultEtfId);
    const price = await getRealtimePrice(etfId);
    return c.json(price);
  });

  app.get("/api/etfs/:etfId/price/history", async (c) => {
    const etfId = etfIdSchema.parse(c.req.param("etfId") ?? defaultEtfId);
    const limit = Math.max(0, Number(c.req.query("limit")) || serverConfig.priceHistoryLimit);
    const history = await getPriceHistory(etfId, limit);
    return c.json({ etfId, history });
  });

  app.post("/api/keeper/allocation-plan", adminAuth, async (c) => {
    const json = await c.req.json();
    const input = allocationPlanSchema.parse(json);
    const plan = await buildAllocationPlan(input);
    return c.json(plan);
  });

  app.post("/api/admin/refresh", adminAuth, async (c) => {
    const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const snap = await refreshEtfSnapshot(etfId, mode);
    return c.json({ saved: true, snapshot: snap });
  });

  app.get("/api/admin/snapshot", adminAuth, async (c) => {
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const snap = await readLastSnapshot(etfId);
    if (!snap) return c.json({ snapshot: null });
    return c.json({ snapshot: snap });
  });

  app.get("/api/keeper/rebalance", adminAuth, async (c) => {
    const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
    const etfId = etfIdSchema.parse(c.req.query("etfId") ?? defaultEtfId);
    const prev = await readLastSnapshot(etfId);
    const next = await buildIndexSnapshot(serverConfig.lifiCacheTtlMs, mode, etfId);
    const diff = diffSnapshots(prev, next);
    const keeperPlan = buildKeeperRebalancePlan(diff);
    return c.json({
      etfId,
      previousComputedAt: prev?.computedAt ?? null,
      nextComputedAt: next.computedAt,
      diff,
      keeperPlan,
      nextSnapshot: next,
    });
  });

  return app;
}

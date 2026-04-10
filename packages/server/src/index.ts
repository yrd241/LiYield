import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

import { buildAllocationPlan } from "./services/allocationPlan.js";
import { serverConfig } from "./config.js";
import { adminAuth } from "./middleware/adminAuth.js";
import { buildIndexSnapshot } from "./services/indexEngine.js";
import { diffSnapshots } from "./services/rebalance.js";
import { readLastSnapshot, writeSnapshot } from "./services/snapshotFile.js";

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
<li><a href="/api/index">/api/index</a> — <code>?mode=strategy</code> or <code>equal</code></li>
<li><a href="/api/earn/targets">/api/earn/targets</a></li>
<li><code>POST /api/keeper/allocation-plan</code></li>
</ul>
</body></html>`);
  }

  return c.json({
    service: "liyield-server",
    docs: "Open in browser for HTML, or use the links below.",
    endpoints: {
      health: "/health",
      index: "/api/index?mode=strategy",
      earnTargets: "/api/earn/targets",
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

const modeSchema = z.enum(["strategy", "equal"]).optional().default("strategy");

app.get("/api/index", async (c) => {
  const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
  const snap = await buildIndexSnapshot(serverConfig.lifiCacheTtlMs, mode);
  return c.json(snap);
});

app.get("/api/earn/targets", async (c) => {
  const snap = await buildIndexSnapshot(serverConfig.lifiCacheTtlMs, "strategy");
  return c.json({
    computedAt: snap.computedAt,
    targets: snap.vaults,
  });
});

const allocationPlanSchema = z.object({
  treasuryChain: z.number().int().positive(),
  treasuryToken: z.string().min(1),
  investableAmount: z.string().regex(/^\d+$/),
  treasuryAddress: z.string().min(1),
  recipientAddress: z.string().min(1).optional(),
  mode: z.enum(["strategy", "equal"]).optional(),
  slippage: z.number().positive().max(1).optional(),
});

app.post("/api/keeper/allocation-plan", adminAuth, async (c) => {
  const json = await c.req.json();
  const input = allocationPlanSchema.parse(json);
  const plan = await buildAllocationPlan(input);
  return c.json(plan);
});

app.post("/api/admin/refresh", adminAuth, async (c) => {
  const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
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
  const mode = modeSchema.parse(c.req.query("mode") ?? "strategy");
  const prev = await readLastSnapshot();
  const next = await buildIndexSnapshot(serverConfig.lifiCacheTtlMs, mode);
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

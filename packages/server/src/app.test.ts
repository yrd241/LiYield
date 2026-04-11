import assert from "node:assert/strict";
import test from "node:test";

import { createApp } from "./app.js";

test("GET /health returns service status without starting a listener", async () => {
  const res = await createApp().request("/health");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ok: boolean; service: string };
  assert.equal(body.ok, true);
  assert.equal(body.service, "liyield-server");
});

test("GET /api/etfs returns configured ETFs without external network calls", async () => {
  const res = await createApp().request("/api/etfs");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { etfs: Array<{ id: string; strategyId: string }> };
  assert.equal(body.etfs.length, 1);
  assert.equal(body.etfs[0].id, "liyield-core");
  assert.equal(body.etfs[0].strategyId, "weekly-top3-apy7d");
});

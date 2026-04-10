import type { Context, Next } from "hono";

import { serverConfig } from "../config.js";

/** If `LIYIELD_ADMIN_TOKEN` is unset, admin routes are open (local dev only — set token in production). */
export async function adminAuth(c: Context, next: Next) {
  const token = serverConfig.adminToken;
  if (!token) {
    await next();
    return;
  }
  const header = c.req.header("authorization");
  const bearer = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  if (bearer !== token) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
}

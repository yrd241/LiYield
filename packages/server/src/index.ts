import { serve } from "@hono/node-server";

import { createApp } from "./app.js";
import { serverConfig } from "./config.js";
import { startAutoRefreshScheduler } from "./services/refresh.js";

startAutoRefreshScheduler();

serve(
  {
    fetch: createApp().fetch,
    port: serverConfig.port,
  },
  (info) => {
    console.info(`LiYield server listening on http://localhost:${info.port}`);
  }
);

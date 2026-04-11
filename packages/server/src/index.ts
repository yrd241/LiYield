import { serve } from "@hono/node-server";

import { createApp } from "./app.js";
import { serverConfig } from "./config.js";
import { runKeeperCycle } from "./keeper/orchestrator.js";
import { persistKeeperRun, reconcileStoredKeeperRuns, startKeeperScheduler } from "./keeper/service.js";
import { runMarketOracleCycle, startMarketOracleScheduler } from "./oracle/market.js";
import {
  publishSettlementOnchain,
  reportPositionValueOnchain,
  reportTargetValueOnchain,
  updateCollateralPriceUsdOnchain,
  updateMarketMarkRateOnchain,
} from "./oracle/onchain.js";
import { runOracleValuationCycle, startOracleScheduler } from "./oracle/service.js";
import { startEarnSnapshotScheduler } from "./services/earnSnapshot.js";
import { listEtfs } from "./services/etfRegistry.js";
import { startAutoRefreshScheduler } from "./services/refresh.js";
import { configureManagedTermOnchain } from "./terms/onchain.js";
import { ensureTermLifecycle, startTermScheduler } from "./terms/service.js";

startAutoRefreshScheduler();
startEarnSnapshotScheduler();
startTermScheduler(async () => {
  const result = await ensureTermLifecycle({
    autoConfigureOnchain: serverConfig.termAutoConfigureOnchainEnabled,
    onchainConfigurer: serverConfig.termAutoConfigureOnchainEnabled ? configureManagedTermOnchain : undefined,
  });
  if (result.createdTerms.length > 0 || result.configuredTerms.length > 0) {
    console.info(
      `Term lifecycle updated: created=${result.createdTerms.length} configured=${result.configuredTerms.length}`
    );
  }
});
startKeeperScheduler(async () => {
  await reconcileStoredKeeperRuns();
  if (serverConfig.keeperPrivateKey) {
    for (const etf of listEtfs()) {
      const result = await runKeeperCycle(etf.id, {}, { dryRun: false });
      await persistKeeperRun(result.exitRun);
      await persistKeeperRun(result.enterRun);
    }
  }
});
startOracleScheduler(async () => {
  for (const etf of listEtfs()) {
    await runOracleValuationCycle(
      etf.id,
      {
        publish: serverConfig.oracleAutoPublishEnabled,
        publishMode: serverConfig.oraclePublishMode,
      },
      {
        publisher: {
          reportPositionValue: reportPositionValueOnchain,
          reportTargetValue: reportTargetValueOnchain,
        },
      }
    );
  }
});
startMarketOracleScheduler(async () => {
  for (const etf of listEtfs()) {
    await runMarketOracleCycle(
      etf.id,
      {
        publish: serverConfig.marketOracleAutoPublishEnabled,
      },
      {
        publisher: {
          updateMarkRate: updateMarketMarkRateOnchain,
          updateCollateralPriceUsd: updateCollateralPriceUsdOnchain,
        },
      }
    );
  }
});

serve(
  {
    fetch: createApp().fetch,
    port: serverConfig.port,
  },
  (info) => {
    console.info(`LiYield server listening on http://localhost:${info.port}`);
  }
);

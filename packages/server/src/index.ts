import { serve } from "@hono/node-server";

import { createApp } from "./app.js";
import { rpcUrlForChain, serverConfig } from "./config.js";
import { getKeeperDeploymentPath, loadKeeperDeployment } from "./keeper/onchain.js";
import { runKeeperCycle } from "./keeper/orchestrator.js";
import { runRedeemFulfillmentCycle } from "./keeper/redeemQueue.js";
import { persistKeeperRun, reconcileStoredKeeperRuns, startKeeperScheduler } from "./keeper/service.js";
import { runMarketOracleCycle, startMarketOracleScheduler } from "./oracle/market.js";
import {
  publishSettlementOnchain,
  reportPositionValueOnchain,
  reportTargetValueOnchain,
  updateCollateralPriceUsdOnchain,
  updateMarketMarkRateOnchain,
} from "./oracle/onchain.js";
import {
  runAutoPositionSettlementForSettledTerms,
  runAutoSettlementForMaturedTerms,
  runOracleValuationCycle,
  startOracleScheduler,
} from "./oracle/service.js";
import { readYieldSwapOpenPositionsForTerm, settleYieldSwapPositionOnchain } from "./keeper/onchain.js";
import { startEarnSnapshotScheduler } from "./services/earnSnapshot.js";
import { listEtfs } from "./services/etfRegistry.js";
import { startAutoRefreshScheduler } from "./services/refresh.js";
import { configureManagedTermOnchain } from "./terms/onchain.js";
import { ensureTermLifecycle, startTermScheduler } from "./terms/service.js";
import { createDefaultKeeperExecutionDeps } from "./keeper/adapters.js";

function logKeeperDeploymentBootstrap() {
  try {
    const path = getKeeperDeploymentPath();
    const dep = loadKeeperDeployment();
    const rpc = rpcUrlForChain(dep.chainId);
    const rpcHint = rpc.startsWith("wss") || rpc.startsWith("ws") ? "websocket RPC" : rpc;
    console.info(`[LiYield] Keeper deployment: ${path}`);
    console.info(`[LiYield] Vault chainId=${dep.chainId} vault=${dep.vault} → ${rpcHint}`);
    if (dep.chainId === 31337) {
      console.info(
        "[LiYield] Anvil / local chain (31337). Server default deployment is Base; you pointed LIYIELD_KEEPER_DEPLOYMENT_FILE at a local manifest."
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[LiYield] Keeper deployment not loaded (${message})`);
  }
}

logKeeperDeploymentBootstrap();

startAutoRefreshScheduler();
startEarnSnapshotScheduler();
startTermScheduler(async () => {
  const marketAddr = loadKeeperDeployment().yieldSwapMarket;
  if (!marketAddr || marketAddr === "0x0000000000000000000000000000000000000000") {
    console.info("[TermScheduler] yieldSwapMarket not deployed, skipping term lifecycle.");
    return;
  }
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
    // Scheduler-driven keeper runs need the same execution adapters as the HTTP API.
    // Without these, runs will fail with "keeper execution adapter not configured".
    const keeperExecution = createDefaultKeeperExecutionDeps();
    try {
      const redeemResult = await runRedeemFulfillmentCycle();
      // If we cannot fulfill pending redeem requests due to insufficient idle liquidity,
      // proactively trigger an exit-only keeper cycle to divest and free idle assets.
      if ("insufficientIdle" in redeemResult && redeemResult.insufficientIdle) {
        console.warn(
          `[RedeemQueue] Insufficient idle assets (need=${redeemResult.assetsNeeded} idle=${redeemResult.idleAvailable}). Triggering exit-only divestment cycle.`
        );
        for (const etf of listEtfs()) {
          const result = await runKeeperCycle(
            etf.id,
            { keeperExecution },
            { dryRun: false, skipEnter: true, forceExitAll: true }
          );
          await persistKeeperRun(result.exitRun);
        }
      }
    } catch (err) {
      console.warn(`[RedeemQueue] Fulfillment cycle skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
    for (const etf of listEtfs()) {
      const result = await runKeeperCycle(etf.id, { keeperExecution }, { dryRun: false });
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
  const autoSettlement = await runAutoSettlementForMaturedTerms({
    publish: serverConfig.oracleAutoPublishEnabled,
  });
  const settled = autoSettlement.results.filter((result) => result.action === "settled");
  if (settled.length > 0) {
    console.info(`Oracle auto-settlement completed for ${settled.length} matured term(s)`);
  }

  const autoPositionSettlement = await runAutoPositionSettlementForSettledTerms(
    {},
    {
      listPositionsForTerm: readYieldSwapOpenPositionsForTerm,
      settlePosition: settleYieldSwapPositionOnchain,
    }
  );
  const settledPositions = autoPositionSettlement.results.filter((result) => result.action === "settled");
  if (settledPositions.length > 0) {
    console.info(`Keeper auto-settled ${settledPositions.length} yield-swap position(s)`);
  }
});
startMarketOracleScheduler(async () => {
  for (const etf of listEtfs()) {
    try {
      await runMarketOracleCycle(
        etf.id,
        {
          publish: serverConfig.marketOracleAutoPublishEnabled,
        },
        {
          publisher: {
            configureTerm: configureManagedTermOnchain,
            updateMarkRate: updateMarketMarkRateOnchain,
            updateCollateralPriceUsd: updateCollateralPriceUsdOnchain,
          },
        }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Market oracle publish failed for ${etf.id}; storing off-chain point only (${message})`);
      await runMarketOracleCycle(
        etf.id,
        {
          publish: false,
        },
        {
          publisher: {
            configureTerm: configureManagedTermOnchain,
            updateMarkRate: updateMarketMarkRateOnchain,
            updateCollateralPriceUsd: updateCollateralPriceUsdOnchain,
          },
        }
      );
    }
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

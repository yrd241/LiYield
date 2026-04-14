import type { OracleReportStoreOptions } from "../oracle/reportStore.js";
import { readValuationReports } from "../oracle/reportStore.js";
import type { IndexSnapshot } from "../types.js";
import {
  readVaultAssetDecimals,
  readVaultInvestableAssets,
  readVaultShareDecimals,
  readVaultTotalShares,
} from "../keeper/onchain.js";

function fixedPointToNumber(value: bigint, decimals: number): number {
  const negative = value < 0n;
  const normalized = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const whole = normalized / scale;
  const fraction = normalized % scale;
  const fractionDigits = fraction.toString().padStart(decimals, "0").replace(/0+$/g, "");
  const asString = `${negative ? "-" : ""}${whole.toString()}${fractionDigits ? `.${fractionDigits}` : ""}`;
  return Number(asString);
}

function valuationTargetsToUsdMap(report: Awaited<ReturnType<typeof readValuationReports>>[number]["report"], assetDecimals: number) {
  return new Map(report.targets.map((target) => [target.targetId, fixedPointToNumber(BigInt(target.value), assetDecimals)]));
}

export type LiveNavState = {
  navUsd: number;
  totalShares: number;
  priceUsd: number;
  idleAssetsUsd: number;
  investedNavUsd: number;
  targetValuesUsd: Map<string, number>;
  valuationComputedAt?: string;
  source: "oracle+vault" | "vault-idle" | "static";
};

export type LiveNavDeps = {
  reportStore?: OracleReportStoreOptions;
  readInvestableAssets?: () => Promise<bigint>;
  readAssetDecimals?: () => Promise<number>;
  readTotalShares?: () => Promise<bigint>;
  readShareDecimals?: () => Promise<number>;
};

export async function resolveLiveNavState(
  fallback: { navUsd: number; totalShares: number },
  deps: LiveNavDeps = {}
): Promise<LiveNavState> {
  const reports = await readValuationReports({ limit: 1 }, deps.reportStore);
  const latestReport = reports[0]?.report;
  const [idleAssetsRaw, assetDecimals, totalSharesRaw, shareDecimals] = await Promise.all([
    (deps.readInvestableAssets ?? readVaultInvestableAssets)(),
    (deps.readAssetDecimals ?? readVaultAssetDecimals)(),
    (deps.readTotalShares ?? readVaultTotalShares)(),
    (deps.readShareDecimals ?? readVaultShareDecimals)(),
  ]);

  // Valuation reports are expressed in underlying asset units (e.g. USDC 6 decimals).
  const targetValuesUsd = latestReport ? valuationTargetsToUsdMap(latestReport, assetDecimals) : new Map<string, number>();
  const investedNavUsd = latestReport
    ? fixedPointToNumber(
        latestReport.targets.reduce((sum, target) => sum + BigInt(target.value), 0n),
        assetDecimals
      )
    : 0;

  const idleAssetsUsd = fixedPointToNumber(idleAssetsRaw, assetDecimals);
  const totalShares = fixedPointToNumber(totalSharesRaw, shareDecimals) || fallback.totalShares;
  const navUsd = investedNavUsd + idleAssetsUsd;

  if (!Number.isFinite(navUsd) || navUsd <= 0 || !Number.isFinite(totalShares) || totalShares <= 0) {
    return {
      navUsd: fallback.navUsd,
      totalShares: fallback.totalShares,
      priceUsd: fallback.totalShares > 0 ? fallback.navUsd / fallback.totalShares : 0,
      idleAssetsUsd: 0,
      investedNavUsd: 0,
      targetValuesUsd: new Map(),
      source: "static",
    };
  }

  return {
    navUsd,
    totalShares,
    priceUsd: navUsd / totalShares,
    idleAssetsUsd,
    investedNavUsd,
    targetValuesUsd,
    valuationComputedAt: latestReport?.computedAt,
    source: latestReport ? "oracle+vault" : "vault-idle",
  };
}

export async function hydrateSnapshotWithLiveNav(
  snapshot: IndexSnapshot,
  deps: LiveNavDeps = {}
): Promise<IndexSnapshot> {
  const live = await resolveLiveNavState(
    {
      navUsd: snapshot.totalTvlUsd,
      totalShares: snapshot.totalShares,
    },
    deps
  );

  return {
    ...snapshot,
    totalTvlUsd: live.navUsd,
    totalShares: live.totalShares,
    priceUsd: live.priceUsd,
    vaults: snapshot.vaults.map((vault) => ({
      ...vault,
      tvlUsd: live.targetValuesUsd.get(vault.targetId) ?? vault.tvlUsd,
    })),
  };
}

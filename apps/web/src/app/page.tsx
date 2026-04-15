"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Sparkles } from "lucide-react";

import { TopNav } from "../components/TopNav";
import { useLocale } from "../lib/i18n/LocaleProvider";
import { Card, CardTitle, CardValue } from "../components/Card";
import { ModeToggle } from "../components/ModeToggle";
import { PriceChart } from "../components/PriceChart";
import { VaultPanel } from "../components/VaultPanel";
import { WeightBar } from "../components/WeightBar";
import { fetchIndex, type IndexWeightMode } from "../lib/api";
import { apiUrl } from "../lib/env";
import { formatPct, formatUsd } from "../lib/format";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

export default function Home() {
  const { t } = useLocale();
  const [mode, setMode] = useState<IndexWeightMode>("strategy");
  const etfId = "liyield-core";
  const q = useQuery({
    queryKey: ["index", etfId, mode],
    queryFn: () => fetchIndex(mode, etfId),
    refetchInterval: UI_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: true,
  });

  const metrics = useMemo(() => {
    const snap = q.data;
    if (!snap) return null;
    const total = snap.totalTvlUsd;
    const weightedApy =
      total > 0
        ? snap.vaults.reduce((s, v) => s + v.apy * (v.weightBps / 10_000), 0)
        : 0;
    const uniqueChains = new Set(snap.vaults.map((v) => v.chain)).size;
    return { total, weightedApy, uniqueChains, priceUsd: snap.priceUsd };
  }, [q.data]);

  return (
    <div className="min-h-screen">
      <TopNav />
      <main className="mx-auto max-w-6xl px-4 py-10">
        <div className="flex flex-col gap-8">
          <section className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="max-w-2xl">
              <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">
                {q.data?.etf.name ?? t("home_fallbackTitle")}
              </h1>
              <p className="mt-2 text-white/60">{t("home_hero")}</p>
              <p className="mt-2 text-xs text-white/45">
                {t("home_strategyLine", {
                  name: q.data?.strategy.name ?? "Weekly Top 3 APY",
                  cadence: q.data?.strategy.rebalanceCadence ?? "weekly",
                  topN: q.data?.strategy.selectionTopN ?? 3,
                  lookback: q.data?.strategy.lookbackDays ?? 7,
                })}
              </p>
            </div>
            <ModeToggle value={mode} onChange={setMode} />
          </section>

          {q.isError ? (
            <Card className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-300" />
              <div>
                <div className="font-medium text-white">{t("home_apiErrorTitle")}</div>
                <div className="mt-1 text-sm text-white/60">{t("home_apiErrorBody")}</div>
                {q.error instanceof Error && q.error.message ? (
                  <div className="mt-2 rounded-lg bg-white/5 px-3 py-2 font-mono text-xs text-red-200/90">
                    {q.error.message}
                  </div>
                ) : null}
              </div>
            </Card>
          ) : null}

          <section className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardTitle>
                {t(
                  q.data?.navSource === "onchain" ? "home_navTitle_onchain" : "home_navTitle_fallback"
                )}
              </CardTitle>
              <CardValue>{metrics ? formatUsd(metrics.total) : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">
                {t("home_updated")} {q.data?.computedAt ?? "—"}
              </div>
            </Card>
            <Card>
              <CardTitle>{t("home_priceTitle")}</CardTitle>
              <CardValue>{metrics ? formatUsd(metrics.priceUsd) : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">
                {t("home_shares")} {q.data?.totalShares?.toLocaleString("en-US") ?? "—"}
              </div>
            </Card>
            <Card>
              <CardTitle>{t("home_apyTitle")}</CardTitle>
              <CardValue>{metrics ? formatPct(metrics.weightedApy) : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">
                {t("home_weights")}{" "}
                {mode === "strategy" ? t("home_weights_strategy") : t("home_weights_equal")}
              </div>
            </Card>
            <Card>
              <CardTitle>{t("home_chainsTitle")}</CardTitle>
              <CardValue>{metrics ? metrics.uniqueChains : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">{t("home_chainsHint")}</div>
            </Card>
          </section>

          <PriceChart etfId={etfId} />

          <section className="glass rounded-3xl p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-lg font-semibold text-white">{t("home_constituents")}</div>
                <div className="mt-1 text-sm text-white/60">{t("home_constituentsSub")}</div>
              </div>
              <a
                className="rounded-full bg-white/10 px-4 py-2 text-sm text-white/80 ring-1 ring-white/10 hover:bg-white/15"
                href={apiUrl(`/api/index?etfId=${etfId}&mode=strategy`)}
                target="_blank"
                rel="noreferrer"
              >
                {t("home_viewJson")}
              </a>
            </div>

            <div className="mt-6 overflow-hidden rounded-2xl border border-white/10">
              <div className="grid grid-cols-12 bg-white/5 px-4 py-3 text-xs font-medium text-white/60">
                <div className="col-span-3">{t("home_col_target")}</div>
                <div className="col-span-2">{t("home_col_chain")}</div>
                <div className="col-span-2 text-right">{t("home_col_allocation")}</div>
                <div className="col-span-3 text-right">{t("home_col_apy")}</div>
                <div className="col-span-2 text-right">{t("home_col_weight")}</div>
              </div>
              <div className="divide-y divide-white/10">
                {(q.data?.vaults ?? []).map((v) => (
                  <div key={v.poolId} className="grid grid-cols-12 items-center px-4 py-4">
                    <div className="col-span-3">
                      <div className="text-sm font-semibold text-white">
                        {v.project} <span className="text-white/60">{v.market}</span>
                      </div>
                      <div className="mt-1 text-xs text-white/50 font-mono">
                        {v.toToken.slice(0, 8)}…{v.toToken.slice(-6)}
                      </div>
                    </div>
                    <div className="col-span-2 text-sm text-white/70">{v.chain}</div>
                    <div className="col-span-2 text-right text-sm tabular-nums text-white/80">
                      {formatUsd(v.tvlUsd)}
                    </div>
                    <div className="col-span-3 text-right text-sm tabular-nums text-white/80">
                      <span>{formatPct(v.apy)}</span>
                      <div className="text-[11px] text-white/40">
                        {t("home_rank7d", { rank: v.rank7d })}
                      </div>
                    </div>
                    <div className="col-span-2 flex justify-end">
                      <WeightBar bps={v.weightBps} />
                    </div>
                  </div>
                ))}
                {!q.isLoading && (q.data?.vaults?.length ?? 0) === 0 ? (
                  <div className="px-4 py-8 text-sm text-white/60">{t("home_noTargets")}</div>
                ) : null}
              </div>
            </div>
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            <VaultPanel />
            <Card className="relative overflow-hidden">
              <div className="absolute -left-10 -bottom-10 h-40 w-40 rounded-full bg-sky-500/25 blur-3xl" />
              <div className="text-lg font-semibold text-white">{t("home_tradeTitle")}</div>
              <div className="mt-2 text-sm text-white/60">{t("home_tradeBody")}</div>
              <a
                href="/yield-swap"
                className="mt-5 inline-flex w-full items-center justify-center rounded-2xl bg-white/10 px-4 py-3 text-sm font-semibold text-white ring-1 ring-white/10 hover:bg-white/15"
              >
                {t("home_openSwap")}
              </a>
            </Card>
          </section>
        </div>
      </main>
      <footer className="mx-auto max-w-6xl px-4 pb-10 pt-8">
        <div className="flex flex-col items-center gap-4 border-t border-white/10 pt-8">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/5 px-3 py-1 text-xs text-white/70 ring-1 ring-white/10">
            <Sparkles className="h-4 w-4" />
            {t("home_badge")}
          </div>
          <p className="text-center text-xs text-white/40">{t("home_footer")}</p>
        </div>
      </footer>
    </div>
  );
}

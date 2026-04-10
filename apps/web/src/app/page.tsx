"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Sparkles } from "lucide-react";

import { TopNav } from "../components/TopNav";
import { Card, CardTitle, CardValue } from "../components/Card";
import { ModeToggle } from "../components/ModeToggle";
import { WeightBar } from "../components/WeightBar";
import { fetchIndex, type IndexWeightMode } from "../lib/api";
import { formatPct, formatUsd } from "../lib/format";

export default function Home() {
  const [mode, setMode] = useState<IndexWeightMode>("strategy");
  const etfId = "liyield-core";
  const q = useQuery({
    queryKey: ["index", etfId, mode],
    queryFn: () => fetchIndex(mode, etfId),
    refetchInterval: 60_000,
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
              <div className="inline-flex items-center gap-2 rounded-full bg-white/5 px-3 py-1 text-xs text-white/70 ring-1 ring-white/10">
                <Sparkles className="h-4 w-4" />
                Powered by LI.FI Composer + Earn-target strategy
              </div>
              <h1 className="mt-4 text-3xl font-semibold tracking-tight text-white md:text-4xl">
                {q.data?.etf.name ?? "LiYield Index Dashboard"}
              </h1>
              <p className="mt-2 text-white/60">
                Users subscribe by depositing into the LiYield vault, then a backend keeper routes treasury capital into
                supported Earn targets via LI.FI Composer.
              </p>
              <p className="mt-2 text-xs text-white/45">
                Strategy: {q.data?.strategy.name ?? "Weekly Top 3 APY"}.
                {" "}Rebalances {q.data?.strategy.rebalanceCadence ?? "weekly"} using the top{" "}
                {q.data?.strategy.selectionTopN ?? 3} pools by trailing {q.data?.strategy.lookbackDays ?? 7}-day yield.
              </p>
            </div>
            <ModeToggle value={mode} onChange={setMode} />
          </section>

          {q.isError ? (
            <Card className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-300" />
              <div>
                <div className="font-medium text-white">API unreachable</div>
                <div className="mt-1 text-sm text-white/60">
                  Ensure the server is running at <span className="font-mono">localhost:8787</span>. You can change it
                  via <span className="font-mono">NEXT_PUBLIC_API_BASE</span>.
                </div>
              </div>
            </Card>
          ) : null}

          <section className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardTitle>Total Index NAV (synthetic)</CardTitle>
              <CardValue>{metrics ? formatUsd(metrics.total) : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">Updated: {q.data?.computedAt ?? "—"}</div>
            </Card>
            <Card>
              <CardTitle>ETF Price</CardTitle>
              <CardValue>{metrics ? formatUsd(metrics.priceUsd) : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">
                Shares: {q.data?.totalShares?.toLocaleString("en-US") ?? "—"}
              </div>
            </Card>
            <Card>
              <CardTitle>Strategy APY (by weights)</CardTitle>
              <CardValue>{metrics ? formatPct(metrics.weightedApy) : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">Weights: {mode === "strategy" ? "Strategy" : "Equal"}</div>
            </Card>
            <Card>
              <CardTitle>Chains covered</CardTitle>
              <CardValue>{metrics ? metrics.uniqueChains : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">Targets come from the Earn strategy catalog</div>
            </Card>
          </section>

          <section className="glass rounded-3xl p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-lg font-semibold text-white">Constituents</div>
                <div className="mt-1 text-sm text-white/60">
                  This is the current basket returned by your chain-off server.
                </div>
              </div>
              <a
                className="rounded-full bg-white/10 px-4 py-2 text-sm text-white/80 ring-1 ring-white/10 hover:bg-white/15"
                href={`http://localhost:8787/api/index?etfId=${etfId}&mode=strategy`}
                target="_blank"
                rel="noreferrer"
              >
                View API JSON
              </a>
            </div>

            <div className="mt-6 overflow-hidden rounded-2xl border border-white/10">
              <div className="grid grid-cols-12 bg-white/5 px-4 py-3 text-xs font-medium text-white/60">
                <div className="col-span-3">Target</div>
                <div className="col-span-2">Chain</div>
                <div className="col-span-2 text-right">Allocation</div>
                <div className="col-span-3 text-right">APY</div>
                <div className="col-span-2 text-right">Weight</div>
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
                      <div className="text-[11px] text-white/40">7d rank #{v.rank7d}</div>
                    </div>
                    <div className="col-span-2 flex justify-end">
                      <WeightBar bps={v.weightBps} />
                    </div>
                  </div>
                ))}
                {!q.isLoading && (q.data?.vaults?.length ?? 0) === 0 ? (
                  <div className="px-4 py-8 text-sm text-white/60">
                    No Earn targets are configured. Tune <span className="font-mono">packages/server/src/config.ts</span>.
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            <Card className="relative overflow-hidden">
              <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-violet-500/30 blur-3xl" />
              <div className="text-lg font-semibold text-white">Deposit Into LiYield</div>
              <div className="mt-2 text-sm text-white/60">
                User flow: deposit into the vault and mint shares. Keeper flow: read investable treasury, split by
                strategy weights, then request LI.FI <span className="font-mono">/v1/quote</span> per Earn target.
              </div>
              <button
                type="button"
                className="mt-5 w-full rounded-2xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 px-4 py-3 text-sm font-semibold text-white shadow-[0_14px_60px_rgba(124,58,237,0.25)] hover:opacity-95"
              >
                Vault Deposit Soon
              </button>
            </Card>
            <Card className="relative overflow-hidden">
              <div className="absolute -left-10 -bottom-10 h-40 w-40 rounded-full bg-sky-500/25 blur-3xl" />
              <div className="text-lg font-semibold text-white">Trade Yield With liYIELD</div>
              <div className="mt-2 text-sm text-white/60">
                Post your ETF shares as collateral and take a long or short view on future realized strategy yield.
              </div>
              <a
                href="/yield-swap"
                className="mt-5 inline-flex w-full items-center justify-center rounded-2xl bg-white/10 px-4 py-3 text-sm font-semibold text-white ring-1 ring-white/10 hover:bg-white/15"
              >
                Open Yield Swap
              </a>
            </Card>
          </section>
        </div>
      </main>
      <footer className="mx-auto max-w-6xl px-4 pb-10 pt-2 text-xs text-white/40">
        Prototype UI — users deposit into the vault first; keeper allocation and on-chain execution are the next integration steps.
      </footer>
    </div>
  );
}

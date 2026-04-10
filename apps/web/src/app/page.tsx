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
  const [mode, setMode] = useState<IndexWeightMode>("tvl");
  const q = useQuery({
    queryKey: ["index", mode],
    queryFn: () => fetchIndex(mode),
    refetchInterval: 60_000,
  });

  const metrics = useMemo(() => {
    const snap = q.data;
    if (!snap) return null;
    const total = snap.vaults.reduce((s, v) => s + v.tvlUsd, 0);
    const weightedApy =
      total > 0
        ? snap.vaults.reduce((s, v) => s + v.apy * (v.weightBps / 10_000), 0)
        : 0;
    const uniqueChains = new Set(snap.vaults.map((v) => v.chain)).size;
    return { total, weightedApy, uniqueChains };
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
                Powered by LI.FI Composer + DefiLlama yields
              </div>
              <h1 className="mt-4 text-3xl font-semibold tracking-tight text-white md:text-4xl">
                LiYield Index Dashboard
              </h1>
              <p className="mt-2 text-white/60">
                Explore the synthetic “DeFi ETF” basket, then mint <span className="text-white">liYIELD</span> and use
                it as collateral to borrow or lever up.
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

          <section className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardTitle>Total TVL (sum of constituents)</CardTitle>
              <CardValue>{metrics ? formatUsd(metrics.total) : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">Updated: {q.data?.computedAt ?? "—"}</div>
            </Card>
            <Card>
              <CardTitle>Index APY (by weights)</CardTitle>
              <CardValue>{metrics ? formatPct(metrics.weightedApy) : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">Weights: {mode === "tvl" ? "TVL" : "Equal"}</div>
            </Card>
            <Card>
              <CardTitle>Chains covered</CardTitle>
              <CardValue>{metrics ? metrics.uniqueChains : "—"}</CardValue>
              <div className="mt-3 text-xs text-white/50">MVP uses allowlist in server config</div>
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
                href="http://localhost:8787/api/index"
                target="_blank"
                rel="noreferrer"
              >
                View API JSON
              </a>
            </div>

            <div className="mt-6 overflow-hidden rounded-2xl border border-white/10">
              <div className="grid grid-cols-12 bg-white/5 px-4 py-3 text-xs font-medium text-white/60">
                <div className="col-span-4">Vault</div>
                <div className="col-span-2">Chain</div>
                <div className="col-span-2 text-right">TVL</div>
                <div className="col-span-2 text-right">APY</div>
                <div className="col-span-2 text-right">Weight</div>
              </div>
              <div className="divide-y divide-white/10">
                {(q.data?.vaults ?? []).map((v) => (
                  <div key={v.poolId} className="grid grid-cols-12 items-center px-4 py-4">
                    <div className="col-span-4">
                      <div className="text-sm font-semibold text-white">
                        {v.project} <span className="text-white/60">{v.symbol}</span>
                      </div>
                      <div className="mt-1 text-xs text-white/50 font-mono">
                        {v.poolId.slice(0, 8)}…{v.poolId.slice(-6)}
                      </div>
                    </div>
                    <div className="col-span-2 text-sm text-white/70">{v.chain}</div>
                    <div className="col-span-2 text-right text-sm tabular-nums text-white/80">
                      {formatUsd(v.tvlUsd)}
                    </div>
                    <div className="col-span-2 text-right text-sm tabular-nums text-white/80">
                      {formatPct(v.apy)}
                    </div>
                    <div className="col-span-2 flex justify-end">
                      <WeightBar bps={v.weightBps} />
                    </div>
                  </div>
                ))}
                {!q.isLoading && (q.data?.vaults?.length ?? 0) === 0 ? (
                  <div className="px-4 py-8 text-sm text-white/60">
                    No pools matched your allowlist. Tune <span className="font-mono">packages/server/src/config.ts</span>.
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            <Card className="relative overflow-hidden">
              <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-violet-500/30 blur-3xl" />
              <div className="text-lg font-semibold text-white">Buy liYIELD</div>
              <div className="mt-2 text-sm text-white/60">
                Next step: wire LI.FI <span className="font-mono">/v1/quote</span> to deposit into each vault receipt token
                (`toToken`). UI placeholders are ready.
              </div>
              <button
                type="button"
                className="mt-5 w-full rounded-2xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 px-4 py-3 text-sm font-semibold text-white shadow-[0_14px_60px_rgba(124,58,237,0.25)] hover:opacity-95"
              >
                Coming soon
              </button>
            </Card>
            <Card className="relative overflow-hidden">
              <div className="absolute -left-10 -bottom-10 h-40 w-40 rounded-full bg-sky-500/25 blur-3xl" />
              <div className="text-lg font-semibold text-white">Use liYIELD as collateral</div>
              <div className="mt-2 text-sm text-white/60">
                Deposit your liToken into the lending module to borrow stablecoins, or loop for leverage.
              </div>
              <a
                href="/lending"
                className="mt-5 inline-flex w-full items-center justify-center rounded-2xl bg-white/10 px-4 py-3 text-sm font-semibold text-white ring-1 ring-white/10 hover:bg-white/15"
              >
                Open Lending
              </a>
            </Card>
          </section>
        </div>
      </main>
      <footer className="mx-auto max-w-6xl px-4 pb-10 pt-2 text-xs text-white/40">
        Prototype UI — on-chain execution & LI.FI routes are the next integration step.
      </footer>
    </div>
  );
}

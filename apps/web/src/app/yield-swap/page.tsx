"use client";

import { ArrowLeftRight, ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";

import { TopNav } from "../../components/TopNav";
import { Card } from "../../components/Card";

export default function YieldSwapPage() {
  return (
    <div className="min-h-screen">
      <TopNav />
      <main className="mx-auto max-w-6xl px-4 py-10">
        <div className="flex flex-col gap-6">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Yield Swap</h1>
            <p className="mt-2 max-w-3xl text-white/60">
              Post <span className="text-white">liYIELD</span> as collateral, then take a fixed-vs-floating position on
              future realized strategy yield. This page is the UI shell for the next phase of the protocol.
            </p>
          </div>

          <section className="grid gap-4 md:grid-cols-3">
            <Card className="relative overflow-hidden">
              <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-fuchsia-500/25 blur-3xl" />
              <div className="flex items-center gap-2 text-sm text-white/70">
                <ShieldCheck className="h-4 w-4" /> Collateral
              </div>
              <div className="mt-3 text-lg font-semibold text-white">Post liYIELD</div>
              <div className="mt-2 text-sm text-white/60">
                Deposit ETF shares into the Yield Swap market as collateral for long or short yield positions.
              </div>
              <button
                type="button"
                className="mt-5 w-full rounded-2xl bg-white/10 px-4 py-3 text-sm font-semibold text-white ring-1 ring-white/10 hover:bg-white/15"
              >
                Coming soon
              </button>
            </Card>

            <Card className="relative overflow-hidden">
              <div className="absolute -left-10 -bottom-10 h-40 w-40 rounded-full bg-violet-500/25 blur-3xl" />
              <div className="flex items-center gap-2 text-sm text-white/70">
                <TrendingUp className="h-4 w-4" /> Long yield
              </div>
              <div className="mt-3 text-lg font-semibold text-white">Receive floating</div>
              <div className="mt-2 text-sm text-white/60">
                Go long future yield by receiving realized strategy return and paying a fixed rate over the term.
              </div>
              <button
                type="button"
                className="mt-5 w-full rounded-2xl bg-white/10 px-4 py-3 text-sm font-semibold text-white ring-1 ring-white/10 hover:bg-white/15"
              >
                Coming soon
              </button>
            </Card>

            <Card className="relative overflow-hidden">
              <div className="absolute -right-10 -bottom-10 h-40 w-40 rounded-full bg-sky-500/25 blur-3xl" />
              <div className="flex items-center gap-2 text-sm text-white/70">
                <TrendingDown className="h-4 w-4" /> Short yield
              </div>
              <div className="mt-3 text-lg font-semibold text-white">Receive fixed</div>
              <div className="mt-2 text-sm text-white/60">
                Hedge or short future yield by paying realized strategy return and receiving a fixed rate over the term.
              </div>
              <button
                type="button"
                className="mt-5 w-full rounded-2xl bg-white/10 px-4 py-3 text-sm font-semibold text-white ring-1 ring-white/10 hover:bg-white/15"
              >
                Coming soon
              </button>
            </Card>
          </section>

          <Card>
            <div className="flex items-center gap-2 text-sm font-medium text-white/70">
              <ArrowLeftRight className="h-4 w-4" />
              Next integration
            </div>
            <div className="mt-2 text-sm text-white/60">
              Hook this page to the future Yield Swap stack:
              <div className="mt-3 grid gap-2 rounded-2xl border border-white/10 bg-black/20 p-4 font-mono text-xs text-white/70">
                <div>- approve(liYIELD -&gt; YieldSwapMarket)</div>
                <div>- depositCollateral(amount)</div>
                <div>- openLongYield(term, notional, fixedRate)</div>
                <div>- openShortYield(term, notional, fixedRate)</div>
                <div>- settlePosition(positionId)</div>
                <div>- withdrawCollateral(amount)</div>
              </div>
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}

"use client";

import { ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";

import { Card } from "../../components/Card";
import { CollateralPanel } from "../../components/CollateralPanel";
import { OpenPositionForm } from "../../components/OpenPositionForm";
import { PositionsList } from "../../components/PositionsList";
import { TopNav } from "../../components/TopNav";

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
              future realized strategy yield over the configured 7-day term.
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
                Deposit ETF shares into the market before opening positions. Locked collateral becomes margin.
              </div>
            </Card>

            <Card className="relative overflow-hidden">
              <div className="absolute -left-10 -bottom-10 h-40 w-40 rounded-full bg-violet-500/25 blur-3xl" />
              <div className="flex items-center gap-2 text-sm text-white/70">
                <TrendingUp className="h-4 w-4" /> Long yield
              </div>
              <div className="mt-3 text-lg font-semibold text-white">Receive floating</div>
              <div className="mt-2 text-sm text-white/60">
                Go long future yield by receiving realized strategy return and paying the quoted fixed rate.
              </div>
            </Card>

            <Card className="relative overflow-hidden">
              <div className="absolute -right-10 -bottom-10 h-40 w-40 rounded-full bg-sky-500/25 blur-3xl" />
              <div className="flex items-center gap-2 text-sm text-white/70">
                <TrendingDown className="h-4 w-4" /> Short yield
              </div>
              <div className="mt-3 text-lg font-semibold text-white">Receive fixed</div>
              <div className="mt-2 text-sm text-white/60">
                Hedge or short future yield by paying realized strategy return and receiving the fixed leg.
              </div>
            </Card>
          </section>

          <CollateralPanel />
          <OpenPositionForm />
          <PositionsList />
        </div>
      </main>
    </div>
  );
}

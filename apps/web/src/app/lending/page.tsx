"use client";

import { TopNav } from "../../components/TopNav";
import { Card } from "../../components/Card";
import { ArrowRight, Lock, TrendingUp } from "lucide-react";

export default function LendingPage() {
  return (
    <div className="min-h-screen">
      <TopNav />
      <main className="mx-auto max-w-6xl px-4 py-10">
        <div className="flex flex-col gap-6">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Lending</h1>
            <p className="mt-2 max-w-2xl text-white/60">
              Stake <span className="text-white">liYIELD</span> as collateral to borrow, or loop for leverage. This page is
              the polished shell; next we’ll connect it to your deployed contracts.
            </p>
          </div>

          <section className="grid gap-4 md:grid-cols-3">
            <Card className="relative overflow-hidden">
              <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-fuchsia-500/25 blur-3xl" />
              <div className="flex items-center gap-2 text-sm text-white/70">
                <Lock className="h-4 w-4" /> Deposit collateral
              </div>
              <div className="mt-3 text-lg font-semibold text-white">Stake liYIELD</div>
              <div className="mt-2 text-sm text-white/60">
                Deposit your index shares into <span className="font-mono">LiYieldLending</span>.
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
                <ArrowRight className="h-4 w-4" /> Borrow against collateral
              </div>
              <div className="mt-3 text-lg font-semibold text-white">Borrow stablecoins</div>
              <div className="mt-2 text-sm text-white/60">
                Borrow asset liquidity must be seeded by the owner. Replace the placeholder oracle before production.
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
                <TrendingUp className="h-4 w-4" /> Leverage
              </div>
              <div className="mt-3 text-lg font-semibold text-white">Loop for leverage</div>
              <div className="mt-2 text-sm text-white/60">
                Use borrowed funds to mint/buy more liYIELD and re-stake. (UI flow later.)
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
            <div className="text-sm font-medium text-white/70">Next integration</div>
            <div className="mt-2 text-sm text-white/60">
              Hook this page to contract calls:
              <div className="mt-3 grid gap-2 rounded-2xl border border-white/10 bg-black/20 p-4 font-mono text-xs text-white/70">
                <div>- approve(liYIELD → LiYieldLending)</div>
                <div>- depositCollateral(amount)</div>
                <div>- borrow(amount)</div>
                <div>- repay(amount)</div>
                <div>- withdrawCollateral(amount)</div>
              </div>
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}


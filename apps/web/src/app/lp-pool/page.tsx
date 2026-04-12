"use client";

import { Coins, ShieldCheck, Waves } from "lucide-react";

import { Card } from "../../components/Card";
import { LiquidityPanel } from "../../components/LiquidityPanel";
import { TopNav } from "../../components/TopNav";

function InfoCard({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        {icon}
        {title}
      </div>
      <div className="mt-2 text-sm leading-6 text-white/60">{description}</div>
    </div>
  );
}

export default function LpPoolPage() {
  return (
    <div className="min-h-screen">
      <TopNav />
      <main className="mx-auto max-w-[1480px] px-4 py-8">
        <div className="flex flex-col gap-5">
          <Card className="relative overflow-hidden">
            <div className="absolute -right-20 -top-16 h-52 w-52 rounded-full bg-emerald-500/16 blur-3xl" />
            <div className="absolute -left-12 bottom-0 h-40 w-40 rounded-full bg-cyan-500/14 blur-3xl" />
            <div className="relative">
              <div className="flex items-center gap-2 text-xs uppercase tracking-[0.22em] text-white/45">
                <Waves className="h-3.5 w-3.5" />
                Public Liquidity
              </div>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white md:text-4xl">LP Pool</h1>
              <p className="mt-2 max-w-3xl text-sm text-white/60">
                Provide shared liYIELD liquidity to back trader PnL, absorb fees, and support the protocol-as-counterparty
                market.
              </p>
            </div>
          </Card>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0">
              <LiquidityPanel />
            </div>

            <div className="flex flex-col gap-4 xl:sticky xl:top-24">
              <InfoCard
                icon={<Coins className="h-4 w-4 text-emerald-300" />}
                title="LP Mechanics"
                description="LP deposits mint pool shares. Trader losses and protocol fees accrete to pool assets, while trader profits are paid out from LP liquidity, settlement reserves, and insurance in sequence."
              />
              <InfoCard
                icon={<ShieldCheck className="h-4 w-4 text-cyan-300" />}
                title="Risk Notes"
                description="LP liquidity is locked while open interest exists. Withdrawals also respect the configured cooldown, so this page is for managing longer-lived liquidity rather than instant exits."
              />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

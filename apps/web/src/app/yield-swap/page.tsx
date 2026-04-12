"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AreaChart, FlaskConical, X } from "lucide-react";

import { Card } from "../../components/Card";
import { CollateralPanel } from "../../components/CollateralPanel";
import { MarketAdminPanel } from "../../components/MarketAdminPanel";
import { MarketOraclePanel } from "../../components/MarketOraclePanel";
import { OpenPositionForm, QuotePanel, useOrderPanelState } from "../../components/OpenPositionForm";
import { PositionsList } from "../../components/PositionsList";
import { TermReturnChart } from "../../components/TermReturnChart";
import { TopNav } from "../../components/TopNav";
import { WalletStatusPanel } from "../../components/WalletStatusPanel";
import { fetchTradingTerms, type TradingTerm } from "../../lib/api";

function SidebarSection({
  title,
  description,
  children,
  defaultOpen = false,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details
      open={defaultOpen}
      className="group overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] open:bg-white/[0.04]"
    >
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 px-4 py-3">
        <div>
          <div className="text-sm font-semibold text-white">{title}</div>
          <div className="mt-1 text-xs text-white/50">{description}</div>
        </div>
        <div className="text-xs text-white/40 transition group-open:rotate-90">›</div>
      </summary>
      <div className="border-t border-white/10 p-3">{children}</div>
    </details>
  );
}

export default function YieldSwapPage() {
  const [selectedTermId, setSelectedTermId] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);

  const termsQuery = useQuery({
    queryKey: ["trading-terms"],
    queryFn: fetchTradingTerms,
    refetchInterval: 60_000,
  });

  const termOptions = useMemo(() => {
    const options = [termsQuery.data?.activeTerm, termsQuery.data?.upcomingTerm].filter(Boolean) as TradingTerm[];
    const seen = new Set<string>();
    return options.filter((term) => {
      if (seen.has(term.termId)) return false;
      seen.add(term.termId);
      return true;
    });
  }, [termsQuery.data]);

  useEffect(() => {
    if (!selectedTermId && termOptions.length > 0) {
      setSelectedTermId(termOptions[0].termId);
    }
  }, [selectedTermId, termOptions]);

  const selectedTerm = termOptions.find((term) => term.termId === selectedTermId) ?? termOptions[0] ?? null;
  const orderState = useOrderPanelState(selectedTerm);

  return (
    <div className="min-h-screen">
      <TopNav />
      <main className="mx-auto max-w-[1560px] px-4 py-8">
        <div className="flex min-w-0 flex-col gap-5">
          <Card className="relative overflow-hidden">
            <div className="absolute -right-16 -top-12 h-48 w-48 rounded-full bg-orange-500/18 blur-3xl" />
            <div className="absolute -left-20 bottom-0 h-40 w-40 rounded-full bg-sky-500/14 blur-3xl" />
            <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs uppercase tracking-[0.22em] text-white/45">
                  <AreaChart className="h-3.5 w-3.5" />
                  Trading Desk
                </div>
                <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white md:text-4xl">Yield Swap</h1>
                <p className="mt-2 max-w-3xl text-sm text-white/60">
                  Switch terms, inspect the annualized return history, place orders, and monitor your positions from a
                  focused trading surface.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setToolsOpen(true)}
                className="inline-flex items-center justify-center gap-2 self-start rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm font-semibold text-white/75 transition hover:bg-white/[0.07] hover:text-white"
              >
                <FlaskConical className="h-4 w-4" />
                Dev Tools
              </button>
            </div>
          </Card>

          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0 flex flex-col gap-5">
              <TermReturnChart term={selectedTerm} termOptions={termOptions} onSelectTerm={setSelectedTermId} />
              <PositionsList />
            </div>
            <div className="min-w-0 flex flex-col gap-4 xl:sticky xl:top-6">
              <QuotePanel orderState={orderState} />
              <OpenPositionForm orderState={orderState} compact />
            </div>
          </div>
        </div>

        {toolsOpen ? (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm">
            <div className="absolute inset-y-0 right-0 w-full max-w-[420px] overflow-y-auto border-l border-white/10 bg-slate-950/95 p-4 shadow-2xl">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-white">Dev Tools</div>
                  <div className="mt-1 text-xs text-white/45">
                    Testing panels are hidden from the trading surface and live here temporarily.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setToolsOpen(false)}
                  className="rounded-xl border border-white/10 bg-white/[0.04] p-2 text-white/70 transition hover:bg-white/[0.07] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-col gap-4">
                <SidebarSection title="Wallet" description="Connection state and active chain." defaultOpen>
                  <WalletStatusPanel />
                </SidebarSection>

                <SidebarSection title="Margin" description="Deposit and withdraw liYIELD collateral.">
                  <CollateralPanel />
                </SidebarSection>

                <SidebarSection title="Market Oracle" description="Inspect oracle feeds and run manual market-oracle cycles.">
                  <MarketOraclePanel />
                </SidebarSection>

                <SidebarSection title="Admin Tools" description="Manual mark rate, collateral price, and settlement publishing.">
                  <MarketAdminPanel />
                </SidebarSection>
              </div>
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}

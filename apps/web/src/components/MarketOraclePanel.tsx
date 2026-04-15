"use client";

import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Activity, Clock3, Orbit, RefreshCcw } from "lucide-react";

import { Card } from "./Card";
import {
  fetchTermStatus,
  fetchTradingTerms,
  triggerMarketOracleCycle,
  type MarketOracleCycleResult,
  type TradingTerm,
} from "../lib/api";
import { formatAnnualizedReturnFromBps, formatPct, formatUsd } from "../lib/format";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

function formatTime(input: string | null | undefined): string {
  if (!input) return "—";
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return input;
  return date.toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function TermStatusCard({
  label,
  term,
}: {
  label: string;
  term: TradingTerm | null;
}) {
  const statusQuery = useQuery({
    queryKey: ["term-status", term?.termId],
    queryFn: () => fetchTermStatus(term!.termId),
    enabled: Boolean(term?.termId),
    refetchInterval: UI_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: true,
  });

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-white/45">{label}</div>
          <div className="mt-1 text-base font-semibold text-white">{term?.termName ?? term?.termId ?? "—"}</div>
          <div className="mt-1 text-xs text-white/45">{term?.termId ?? "—"}</div>
        </div>
        <div className="rounded-full bg-white/8 px-3 py-1 text-xs text-white/70 ring-1 ring-white/10">
          {term?.status ?? "missing"}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/8">
          <div className="text-xs text-white/45">Latest mark annualized return</div>
          <div className="mt-1 text-lg font-semibold text-white">
            {statusQuery.data?.latestPoint ? formatAnnualizedReturnFromBps(statusQuery.data.latestPoint.markRateBps) : "—"}
          </div>
          <div className="mt-1 text-xs text-white/45">
            NAV-derived annualized return: {statusQuery.data?.latestPoint ? formatPct(statusQuery.data.latestPoint.annualizedRate) : "—"}
          </div>
        </div>

        <div className="rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/8">
          <div className="text-xs text-white/45">Collateral price</div>
          <div className="mt-1 text-lg font-semibold text-white">
            {statusQuery.data?.latestPoint ? formatUsd(statusQuery.data.latestPoint.collateralPriceUsd) : "—"}
          </div>
          <div className="mt-1 text-xs text-white/45">
            Settlement: {statusQuery.data?.summary.settlementStatus ?? "—"}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-white/45">
        <span>Starts: {formatTime(term?.startsAt)}</span>
        <span>Matures: {formatTime(term?.maturityAt)}</span>
        <span>Points: {statusQuery.data?.summary.pointCount ?? 0}</span>
      </div>
    </Card>
  );
}

function LastRunPanel({ result }: { result: MarketOracleCycleResult | undefined }) {
  if (!result) {
    return (
      <Card className="text-sm text-white/55">
        Trigger one manual market-oracle cycle to inspect the active and upcoming term annualized-return feed.
      </Card>
    );
  }

  const updates = result.updates ?? [result.update];
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-center gap-2 text-sm text-white/70">
        <Activity className="h-4 w-4" />
        Latest batch response
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {updates.map((update) => (
          <div key={`${update.termId}:${update.computedAt}`} className="rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/8">
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-white">{update.termId}</div>
              <div className="text-xs text-white/45">{update.markRateSource}</div>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <div className="text-xs text-white/45">Mark annualized return</div>
                <div className="mt-1 text-lg font-semibold text-white">{formatAnnualizedReturnFromBps(update.markRateBps)}</div>
              </div>
              <div>
                <div className="text-xs text-white/45">Collateral price</div>
                <div className="mt-1 text-lg font-semibold text-white">{formatUsd(update.collateralPriceUsd)}</div>
              </div>
            </div>
            <div className="mt-3 text-xs text-white/45">Computed: {formatTime(update.computedAt)}</div>
          </div>
        ))}
      </div>

      <div className="rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/8">
        <div className="text-xs uppercase tracking-[0.2em] text-white/45">Published</div>
        <div className="mt-3 flex flex-wrap gap-2">
          {result.published.map((item, index) => (
            <div
              key={`${item.kind}:${item.termId ?? "shared"}:${index}`}
              className="rounded-full bg-white/8 px-3 py-1 text-xs text-white/70 ring-1 ring-white/10"
            >
              {item.kind}
              {item.termId ? `:${item.termId}` : ""}
              {" · "}
              {item.status}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

export function MarketOraclePanel() {
  const termsQuery = useQuery({
    queryKey: ["trading-terms"],
    queryFn: fetchTradingTerms,
    refetchInterval: UI_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: true,
  });

  const cycleMutation = useMutation({
    mutationFn: () => triggerMarketOracleCycle({ etfId: "liyield-core", publish: false }),
  });

  const terms = useMemo(
    () => [
      { label: "Active term", term: termsQuery.data?.activeTerm ?? null },
      { label: "Upcoming term", term: termsQuery.data?.upcomingTerm ?? null },
    ],
    [termsQuery.data]
  );

  return (
    <section className="grid gap-4">
      <Card className="relative overflow-hidden">
        <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-emerald-500/20 blur-3xl" />
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm text-white/70">
              <Orbit className="h-4 w-4" />
              Market Oracle
            </div>
            <div className="mt-2 text-lg font-semibold text-white">Active + upcoming term feed</div>
            <div className="mt-2 max-w-3xl text-sm text-white/60">
              This panel shows the two managed trading terms and lets you manually run one market-oracle cycle to inspect
              NAV-derived annualized-return updates returned in <span className="font-mono">updates[]</span>.
            </div>
          </div>

          <button
            type="button"
            onClick={() => cycleMutation.mutate()}
            disabled={cycleMutation.isPending}
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-white/10 px-4 py-3 text-sm font-semibold text-white ring-1 ring-white/10 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCcw className={`h-4 w-4 ${cycleMutation.isPending ? "animate-spin" : ""}`} />
            {cycleMutation.isPending ? "Running…" : "Run Market Oracle"}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-white/45">
          <span className="inline-flex items-center gap-1">
            <Clock3 className="h-3.5 w-3.5" />
            Terms refresh every 5s
          </span>
          {cycleMutation.error ? (
            <span className="text-rose-300">
              {(cycleMutation.error as Error).message}
            </span>
          ) : null}
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        {terms.map(({ label, term }) => (
          <TermStatusCard key={label} label={label} term={term} />
        ))}
      </div>

      <LastRunPanel result={cycleMutation.data} />
    </section>
  );
}

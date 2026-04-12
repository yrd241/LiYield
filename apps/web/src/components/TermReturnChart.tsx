"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, CalendarDays, Dot } from "lucide-react";

import { Card } from "./Card";
import { fetchTermApyCurve, type TradingTerm } from "../lib/api";
import { formatAnnualizedReturnFromBps, formatUsd } from "../lib/format";

function formatPointTime(input: string) {
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return input;
  return date.toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function TermReturnChart({
  term,
  termOptions,
  onSelectTerm,
}: {
  term: TradingTerm | null;
  termOptions: TradingTerm[];
  onSelectTerm: (termId: string) => void;
}) {
  const curveQuery = useQuery({
    queryKey: ["term-apy-curve", term?.termId],
    queryFn: () => fetchTermApyCurve(term!.termId, 96),
    enabled: Boolean(term?.termId),
    refetchInterval: 60_000,
  });

  const chart = useMemo(() => {
    const points = curveQuery.data?.points ?? [];
    if (points.length === 0) return null;

    const width = 880;
    const height = 250;
    const padX = 18;
    const padY = 20;
    const values = points.map((point) => point.markRateBps / 100);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;

    const polyline = points
      .map((point, index) => {
        const x = padX + (index / Math.max(points.length - 1, 1)) * (width - padX * 2);
        const y = height - padY - ((point.markRateBps / 100 - min) / range) * (height - padY * 2);
        return `${x},${y}`;
      })
      .join(" ");

    return {
      width,
      height,
      polyline,
      min,
      max,
      first: points[0],
      last: points[points.length - 1],
    };
  }, [curveQuery.data]);

  return (
    <Card className="relative min-w-0 w-full self-start overflow-hidden p-0">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent" />
      <div className="border-b border-white/10 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs uppercase tracking-[0.22em] text-white/45">
              <Activity className="h-3.5 w-3.5" />
              Annualized Return
            </div>
            <div className="mt-2 text-xl font-semibold text-white">{term?.termName ?? term?.termId ?? "No term selected"}</div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/45">
              <span className="inline-flex items-center gap-1">
                <CalendarDays className="h-3.5 w-3.5" />
                {term?.maturityAt ? `Maturity ${formatPointTime(term.maturityAt)}` : "No maturity"}
              </span>
              <span className="inline-flex items-center gap-1">
                <Dot className="h-4 w-4" />
                {curveQuery.data?.summary.pointCount ?? 0} points
              </span>
            </div>
          </div>

          <div className="min-w-[220px] lg:min-w-[240px]">
            <div className="text-[11px] uppercase tracking-[0.18em] text-white/45">Terms</div>
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              {termOptions.map((item) => {
                const selected = item.termId === term?.termId;
                return (
                  <button
                    key={item.termId}
                    type="button"
                    onClick={() => onSelectTerm(item.termId)}
                    className={`rounded-2xl border px-3 py-2 text-left transition ${
                      selected
                        ? "border-amber-300/40 bg-amber-300/14 text-white"
                        : "border-white/10 bg-white/[0.03] text-white/75 hover:bg-white/[0.05]"
                    }`}
                  >
                    <div className="text-sm font-semibold">{item.termName ?? item.termId}</div>
                    <div className="mt-1 text-[10px] uppercase tracking-[0.16em] text-white/45">{item.status}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="px-5 py-5">
        <div className="mb-4 grid gap-3 text-right sm:grid-cols-3">
          <div className="rounded-xl bg-white/[0.03] px-3 py-3">
            <div className="text-[11px] uppercase tracking-[0.18em] text-white/45">Latest</div>
            <div className="mt-1 text-lg font-semibold text-white">
              {curveQuery.data?.latestPoint ? formatAnnualizedReturnFromBps(curveQuery.data.latestPoint.markRateBps) : "—"}
            </div>
          </div>
          <div className="rounded-xl bg-white/[0.03] px-3 py-3">
            <div className="text-[11px] uppercase tracking-[0.18em] text-white/45">Collateral</div>
            <div className="mt-1 text-lg font-semibold text-white">
              {curveQuery.data?.latestPoint ? formatUsd(curveQuery.data.latestPoint.collateralPriceUsd) : "—"}
            </div>
          </div>
          <div className="rounded-xl bg-white/[0.03] px-3 py-3">
            <div className="text-[11px] uppercase tracking-[0.18em] text-white/45">Settlement</div>
            <div className="mt-1 text-lg font-semibold text-white">
              {curveQuery.data?.settlement ? formatAnnualizedReturnFromBps(curveQuery.data.settlement.realizedRateBps) : "—"}
            </div>
          </div>
        </div>

        {chart ? (
          <>
            <svg viewBox={`0 0 ${chart.width} ${chart.height}`} className="h-64 w-full">
              <defs>
                <linearGradient id="term-return-line" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#f97316" />
                  <stop offset="50%" stopColor="#facc15" />
                  <stop offset="100%" stopColor="#38bdf8" />
                </linearGradient>
                <linearGradient id="term-return-fill" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="rgba(250,204,21,0.28)" />
                  <stop offset="100%" stopColor="rgba(250,204,21,0.01)" />
                </linearGradient>
              </defs>
              <rect x="0" y="0" width={chart.width} height={chart.height} rx="18" fill="rgba(255,255,255,0.02)" />
              <line x1="18" y1="20" x2="18" y2="230" stroke="rgba(255,255,255,0.08)" />
              <line x1="18" y1="230" x2="862" y2="230" stroke="rgba(255,255,255,0.08)" />
              <polyline
                fill="none"
                stroke="url(#term-return-line)"
                strokeWidth="4"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={chart.polyline}
              />
            </svg>

            <div className="mt-3 flex items-center justify-between text-xs text-white/45">
              <span>{formatPointTime(chart.first.computedAt)}</span>
              <span>
                Range {chart.min.toFixed(2)}% - {chart.max.toFixed(2)}%
              </span>
              <span>{formatPointTime(chart.last.computedAt)}</span>
            </div>
          </>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-14 text-center text-sm text-white/55">
            {curveQuery.isLoading
              ? "Loading annualized return history..."
              : term
                ? "No recorded annualized return points yet for this term."
                : "Select a term first."}
          </div>
        )}
      </div>
    </Card>
  );
}

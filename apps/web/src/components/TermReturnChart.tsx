"use client";

import { useMemo, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, CalendarDays, Dot } from "lucide-react";

import { Card } from "./Card";
import { fetchTermApyCurve, type TermCurveWindow, type TradingTerm } from "../lib/api";
import { formatAnnualizedReturnFromBps, formatUsd } from "../lib/format";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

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
  const [window, setWindow] = useState<TermCurveWindow>("24h");
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const curveQuery = useQuery({
    queryKey: ["term-apy-curve", term?.termId, window],
    queryFn: () => fetchTermApyCurve(term!.termId, { limit: 400, window }),
    enabled: Boolean(term?.termId),
    refetchInterval: UI_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: true,
  });

  const chart = useMemo(() => {
    const points = curveQuery.data?.points ?? [];
    if (points.length === 0) return null;

    const width = 1000;
    const height = 250;
    const padX = 10;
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

    const plottedPoints = points.map((point, index) => ({
      ...point,
      x: padX + (index / Math.max(points.length - 1, 1)) * (width - padX * 2),
      y: height - padY - ((point.markRateBps / 100 - min) / range) * (height - padY * 2),
    }));

    return {
      width,
      height,
      polyline,
      points: plottedPoints,
      min,
      max,
      first: points[0],
      last: points[points.length - 1],
    };
  }, [curveQuery.data]);

  const hoveredPoint = chart && hoveredIndex !== null ? chart.points[hoveredIndex] ?? null : null;

  function handleChartMove(event: ReactMouseEvent<SVGSVGElement>) {
    if (!chart || chart.points.length === 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = bounds.width > 0 ? (event.clientX - bounds.left) / bounds.width : 0;
    const clampedRatio = Math.min(1, Math.max(0, ratio));
    const index = Math.round(clampedRatio * Math.max(chart.points.length - 1, 0));
    setHoveredIndex(index);
  }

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
            <div className="flex items-center justify-between gap-3">
              <div className="text-[11px] uppercase tracking-[0.18em] text-white/45">Terms</div>
              <div className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-1">
                {(["1h", "6h", "24h", "7d"] as const).map((item) => {
                  const selected = item === window;
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setWindow(item)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.14em] transition ${
                        selected ? "bg-white text-slate-950" : "text-white/55 hover:text-white"
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            </div>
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
            <div className="relative">
              <svg
                viewBox={`0 0 ${chart.width} ${chart.height}`}
                preserveAspectRatio="none"
                className="h-64 w-full"
                onMouseMove={handleChartMove}
                onMouseLeave={() => setHoveredIndex(null)}
              >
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
                <line x1="10" y1="20" x2="10" y2="230" stroke="rgba(255,255,255,0.08)" />
                <line x1="10" y1="230" x2="990" y2="230" stroke="rgba(255,255,255,0.08)" />
                <polyline
                  fill="none"
                  stroke="url(#term-return-line)"
                  strokeWidth="4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={chart.polyline}
                />
                {hoveredPoint ? (
                  <>
                    <line
                      x1={hoveredPoint.x}
                      y1="20"
                      x2={hoveredPoint.x}
                      y2="230"
                      stroke="rgba(255,255,255,0.28)"
                      strokeDasharray="4 4"
                    />
                    <line
                      x1="10"
                      y1={hoveredPoint.y}
                      x2="990"
                      y2={hoveredPoint.y}
                      stroke="rgba(255,255,255,0.18)"
                      strokeDasharray="4 4"
                    />
                    <circle cx={hoveredPoint.x} cy={hoveredPoint.y} r="5" fill="#ffffff" fillOpacity="0.95" />
                    <circle cx={hoveredPoint.x} cy={hoveredPoint.y} r="8" fill="#ffffff" fillOpacity="0.12" />
                  </>
                ) : null}
              </svg>
              {hoveredPoint ? (
                <>
                  <div
                    className="pointer-events-none absolute -translate-y-1/2 rounded-full border border-white/10 bg-slate-950/85 px-2 py-1 text-[11px] font-medium text-white/85"
                    style={{
                      left: 4,
                      top: `${(hoveredPoint.y / chart.height) * 100}%`,
                    }}
                  >
                    {formatAnnualizedReturnFromBps(hoveredPoint.markRateBps)}
                  </div>
                  <div
                    className="pointer-events-none absolute -translate-x-1/2 rounded-full border border-white/10 bg-slate-950/85 px-2 py-1 text-[11px] font-medium text-white/85"
                    style={{
                      left: `${(hoveredPoint.x / chart.width) * 100}%`,
                      bottom: 6,
                    }}
                  >
                    {formatPointTime(hoveredPoint.computedAt)}
                  </div>
                </>
              ) : null}
            </div>

            <div className="mt-3 flex items-center justify-between text-xs text-white/45">
              <span>{formatPointTime(chart.first.computedAt)}</span>
              <span>
                {window.toUpperCase()} range {chart.min.toFixed(2)}% - {chart.max.toFixed(2)}%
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

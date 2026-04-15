"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { fetchPriceHistory } from "../lib/api";
import { formatUsd } from "../lib/format";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

export function PriceChart({ etfId }: { etfId: string }) {
  const q = useQuery({
    queryKey: ["price-history", etfId],
    queryFn: () => fetchPriceHistory(etfId, 48),
    refetchInterval: UI_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: true,
  });

  const chart = useMemo(() => {
    const history = q.data ?? [];
    if (history.length === 0) return null;

    const width = 820;
    const height = 220;
    const pad = 24;
    const prices = history.map((point) => point.priceUsd);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const range = max - min || 1;

    const points = history
      .map((point, index) => {
        const x = pad + (index / Math.max(history.length - 1, 1)) * (width - pad * 2);
        const y = height - pad - ((point.priceUsd - min) / range) * (height - pad * 2);
        return `${x},${y}`;
      })
      .join(" ");

    return {
      width,
      height,
      points,
      min,
      max,
      latest: history[history.length - 1],
      first: history[0],
      labels: [
        new Date(history[0].timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        new Date(history[history.length - 1].timestamp).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      ],
    };
  }, [q.data]);

  return (
    <div className="glass rounded-3xl p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-lg font-semibold text-white">ETF Price History</div>
          <div className="mt-1 text-sm text-white/60">Recent recorded price points from the server refresh loop.</div>
        </div>
        <div className="text-right">
          <div className="text-xs text-white/50">Latest</div>
          <div className="text-xl font-semibold text-white">
            {chart ? formatUsd(chart.latest.priceUsd) : "—"}
          </div>
        </div>
      </div>

      {chart ? (
        <div className="mt-6">
          <svg viewBox={`0 0 ${chart.width} ${chart.height}`} className="h-64 w-full">
            <defs>
              <linearGradient id="price-line" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#7C3AED" />
                <stop offset="50%" stopColor="#D946EF" />
                <stop offset="100%" stopColor="#38BDF8" />
              </linearGradient>
            </defs>
            <line x1="24" y1="24" x2="24" y2="196" stroke="rgba(255,255,255,0.1)" />
            <line x1="24" y1="196" x2="796" y2="196" stroke="rgba(255,255,255,0.1)" />
            <polyline
              fill="none"
              stroke="url(#price-line)"
              strokeWidth="4"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={chart.points}
            />
          </svg>
          <div className="mt-3 flex items-center justify-between text-xs text-white/45">
            <span>{chart.labels[0]}</span>
            <span>
              Range {formatUsd(chart.min)} - {formatUsd(chart.max)}
            </span>
            <span>{chart.labels[1]}</span>
          </div>
        </div>
      ) : (
        <div className="mt-6 rounded-2xl border border-white/10 bg-white/5 px-4 py-10 text-center text-sm text-white/60">
          {q.isLoading ? "Loading price history..." : "No recorded price points yet. Trigger the server refresh loop first."}
        </div>
      )}
    </div>
  );
}

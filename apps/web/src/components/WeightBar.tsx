export function WeightBar({ bps }: { bps: number }) {
  const pct = Math.max(0, Math.min(100, bps / 100));
  return (
    <div className="flex items-center gap-3">
      <div className="h-2 w-32 overflow-hidden rounded-full bg-white/10">
        <div
          className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="w-14 text-right text-xs tabular-nums text-white/70">{pct.toFixed(2)}%</div>
    </div>
  );
}


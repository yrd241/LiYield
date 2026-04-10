export function Logo() {
  return (
    <div className="flex items-center gap-2">
      <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-violet-500 via-fuchsia-500 to-sky-400 shadow-[0_12px_40px_rgba(124,58,237,0.35)]" />
      <div className="leading-tight">
        <div className="text-sm font-semibold tracking-tight text-white">LiYield</div>
        <div className="text-[11px] text-white/60">DeFi Index + liToken Lending</div>
      </div>
    </div>
  );
}


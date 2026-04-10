export function formatUsd(n: number): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: n >= 100 ? 0 : 2,
    }).format(n);
  } catch {
    return `$${n.toFixed(2)}`;
  }
}

export function formatPct(n: number): string {
  if (!Number.isFinite(n)) return "-";
  return `${n.toFixed(2)}%`;
}


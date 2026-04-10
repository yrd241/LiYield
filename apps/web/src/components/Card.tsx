import { clsx } from "clsx";

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={clsx("glass rounded-2xl p-5", className)}>{children}</div>;
}

export function CardTitle({ children }: { children: React.ReactNode }) {
  return <div className="text-sm font-medium text-white/70">{children}</div>;
}

export function CardValue({ children }: { children: React.ReactNode }) {
  return <div className="mt-2 text-2xl font-semibold tracking-tight text-white">{children}</div>;
}


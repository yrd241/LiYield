"use client";

import Link from "next/link";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { clsx } from "clsx";

import { Logo } from "./Logo";

function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={clsx(
        "rounded-full px-3 py-1.5 text-sm text-white/70 transition",
        "hover:text-white hover:bg-white/10"
      )}
    >
      {children}
    </Link>
  );
}

export function TopNav() {
  return (
    <header className="sticky top-0 z-10 border-b border-white/10 bg-black/20 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="hover:opacity-90 transition">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            <NavLink href="/">Dashboard</NavLink>
            <NavLink href="/yield-swap">Yield Swap</NavLink>
          </nav>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
          <div className="hidden md:block text-xs text-white/50">
            API: <span className="font-mono text-white/70">/api/index</span>
          </div>
          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/20 p-1 pl-2">
            <span className="hidden text-[10px] font-medium uppercase tracking-wide text-white/45 sm:inline">
              EVM
            </span>
            <ConnectButton showBalance={false} chainStatus="icon" />
          </div>
          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/20 p-1 pl-2">
            <span className="hidden text-[10px] font-medium uppercase tracking-wide text-white/45 sm:inline">
              Solana
            </span>
            <WalletMultiButton className="!h-10 !rounded-lg !bg-violet-600 !px-3 !text-sm hover:!bg-violet-500" />
          </div>
        </div>
      </div>
    </header>
  );
}

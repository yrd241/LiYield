"use client";

import Link from "next/link";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { clsx } from "clsx";

import { useLocale } from "../lib/i18n/LocaleProvider";
import { LanguageMenu } from "./LanguageMenu";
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
  const { t } = useLocale();
  return (
    <header className="sticky top-0 z-10 border-b border-white/10 bg-black/20 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="hover:opacity-90 transition">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            <NavLink href="/">{t("nav_dashboard")}</NavLink>
            <NavLink href="/yield-swap">{t("nav_yieldSwap")}</NavLink>
          </nav>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
          {process.env.NODE_ENV === "development" ? (
            <div className="hidden md:block text-xs text-white/50">
              {t("nav_api")} <span className="font-mono text-white/70">/api/index</span>
            </div>
          ) : null}
          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/20 p-1 pl-2">
            <ConnectButton showBalance={false} chainStatus="icon" />
          </div>
          <LanguageMenu />
        </div>
      </div>
    </header>
  );
}

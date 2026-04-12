"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";

import { useLocale } from "../lib/i18n/LocaleProvider";
import { LanguageMenu } from "./LanguageMenu";
import { Logo } from "./Logo";
import { WalletControls } from "./WalletControls";

function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const isActive = pathname === href;

  return (
    <Link
      href={href}
      className={clsx(
        "rounded-full px-3 py-1.5 text-sm transition",
        isActive ? "bg-white/10 text-white" : "text-white/70",
        "hover:bg-white/10 hover:text-white"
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
          <Link href="/" className="transition hover:opacity-90">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            <NavLink href="/">{t("nav_dashboard")}</NavLink>
            <NavLink href="/yield-swap">{t("nav_yieldSwap")}</NavLink>
            <NavLink href="/lp-pool">{t("nav_lpPool")}</NavLink>
          </nav>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
          {process.env.NODE_ENV === "development" ? (
            <div className="hidden text-xs text-white/50 md:block">
              {t("nav_api")} <span className="font-mono text-white/70">/api/index</span>
            </div>
          ) : null}
          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/20 p-1 pl-2">
            <span className="hidden text-[10px] font-medium uppercase tracking-wide text-white/45 sm:inline">
              EVM
            </span>
            <WalletControls compact />
          </div>
          <LanguageMenu />
        </div>
      </div>
    </header>
  );
}

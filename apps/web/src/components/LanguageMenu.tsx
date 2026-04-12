"use client";

import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";

import { LOCALE_FLAGS, LOCALE_LABELS, type Locale } from "../lib/i18n/messages";
import { useLocale } from "../lib/i18n/LocaleProvider";

const LOCALES: Locale[] = ["en", "zh-CN"];

export function LanguageMenu() {
  const { locale, setLocale, t } = useLocale();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, []);

  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={clsx(
          "flex h-10 w-10 items-center justify-center rounded-xl border transition",
          "border-white/15 bg-gradient-to-b from-white/12 to-white/[0.06]",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]",
          "hover:border-white/25 hover:from-white/16 hover:to-white/10",
          open && "border-fuchsia-400/40 ring-2 ring-fuchsia-500/25"
        )}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={t("lang_menu")}
        title={LOCALE_LABELS[locale]}
      >
        <span className="text-[1.35rem] leading-none" role="img" aria-hidden>
          {LOCALE_FLAGS[locale]}
        </span>
      </button>
      {open ? (
        <ul
          role="listbox"
          aria-label={t("lang_menu")}
          className="absolute right-0 z-30 mt-2 min-w-[11.5rem] overflow-hidden rounded-2xl border border-white/12 bg-zinc-950/95 py-1.5 shadow-2xl shadow-black/50 ring-1 ring-white/10 backdrop-blur-xl"
        >
          {LOCALES.map((loc) => (
            <li key={loc} role="option" aria-selected={locale === loc}>
              <button
                type="button"
                onClick={() => {
                  setLocale(loc);
                  setOpen(false);
                }}
                className={clsx(
                  "flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition",
                  locale === loc
                    ? "bg-fuchsia-500/15 text-white"
                    : "text-white/80 hover:bg-white/8 hover:text-white"
                )}
              >
                <span className="text-xl leading-none" aria-hidden>
                  {LOCALE_FLAGS[loc]}
                </span>
                <span className="font-medium">{LOCALE_LABELS[loc]}</span>
                {locale === loc ? (
                  <span className="ml-auto text-xs font-medium text-fuchsia-300/90">✓</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

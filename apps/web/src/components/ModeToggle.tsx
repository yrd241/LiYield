"use client";

import { clsx } from "clsx";
import type { IndexWeightMode } from "../lib/api";
import { useLocale } from "../lib/i18n/LocaleProvider";

function ModeButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "rounded-full px-3 py-1.5 text-sm transition",
        active
          ? "bg-white text-black"
          : "bg-white/10 text-white/70 hover:bg-white/15 hover:text-white"
      )}
    >
      {label}
    </button>
  );
}

export function ModeToggle({
  value,
  onChange,
}: {
  value: IndexWeightMode;
  onChange: (v: IndexWeightMode) => void;
}) {
  const { t } = useLocale();
  return (
    <div className="flex items-center gap-2 rounded-full bg-white/5 p-1 ring-1 ring-white/10">
      <ModeButton
        active={value === "strategy"}
        label={t("mode_strategy")}
        onClick={() => onChange("strategy")}
      />
      <ModeButton
        active={value === "equal"}
        label={t("mode_equal")}
        onClick={() => onChange("equal")}
      />
    </div>
  );
}

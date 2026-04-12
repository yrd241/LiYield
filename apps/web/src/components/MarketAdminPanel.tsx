"use client";

import { useEffect, useMemo, useState } from "react";
import { useAccount, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { parseUnits, type Hex } from "viem";

import { fetchTradingTerms, type TradingTerm } from "../lib/api";
import { contracts, termId as fallbackTermId } from "../lib/contracts";

type ManagedTermOption = {
  label: string;
  termId: Hex;
  termLabel: string;
  termName: string;
};

function buildOptions(terms: { activeTerm: TradingTerm | null; upcomingTerm: TradingTerm | null } | undefined): ManagedTermOption[] {
  const options: ManagedTermOption[] = [];
  if (terms?.activeTerm) {
    options.push({
      label: "Active",
      termId: terms.activeTerm.termIdHex,
      termLabel: terms.activeTerm.termId,
      termName: terms.activeTerm.termName ?? terms.activeTerm.termId,
    });
  }
  if (terms?.upcomingTerm) {
    options.push({
      label: "Upcoming",
      termId: terms.upcomingTerm.termIdHex,
      termLabel: terms.upcomingTerm.termId,
      termName: terms.upcomingTerm.termName ?? terms.upcomingTerm.termId,
    });
  }
  if (options.length === 0) {
    options.push({ label: "Fallback", termId: fallbackTermId, termLabel: "TERM-7D-001", termName: "Demo Term" });
  }
  return options;
}

export function MarketAdminPanel() {
  const { isConnected } = useAccount();
  const [terms, setTerms] = useState<{ activeTerm: TradingTerm | null; upcomingTerm: TradingTerm | null }>();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [markRateInput, setMarkRateInput] = useState("850");
  const [priceInput, setPriceInput] = useState("1.08");
  const [settlementInput, setSettlementInput] = useState("900");
  const { writeContractAsync, data: hash, isPending, error } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });

  useEffect(() => {
    let cancelled = false;
    fetchTradingTerms()
      .then((result) => {
        if (!cancelled) setTerms(result);
      })
      .catch(() => {
        if (!cancelled) setTerms(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const options = useMemo(() => buildOptions(terms), [terms]);
  const selected = options[selectedIndex] ?? options[0];

  async function updateMarkRate() {
    await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "updateMarkRate",
      args: [selected.termId, BigInt(markRateInput)],
    });
  }

  async function updateCollateralPrice() {
    await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "updateCollateralPriceUsd",
      args: [parseUnits(priceInput || "0", 18)],
    });
  }

  async function publishSettlement() {
    await writeContractAsync({
      ...contracts.settlementIndex,
      functionName: "setSettlement",
      args: [selected.termId, BigInt(settlementInput)],
    });
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">Oracle / Admin Actions</div>
      <div className="mt-2 text-sm text-white/60">
        Local demo controls for pushing mark annualized return, collateral price, and settlement annualized return on-chain.
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {options.map((option, index) => (
          <button
            key={`${option.label}:${option.termLabel}`}
            type="button"
            onClick={() => setSelectedIndex(index)}
            className={`rounded-full px-3 py-1.5 text-xs transition ${
              selectedIndex === index ? "bg-white text-black" : "bg-white/10 text-white/70 hover:bg-white/15"
            }`}
          >
            {option.label}: {option.termName}
          </button>
        ))}
      </div>

      <div className="mt-3 text-xs text-white/45">Selected term code: {selected.termLabel}</div>

      <div className="mt-5 grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Update mark annualized return (bps)</div>
          <input
            value={markRateInput}
            onChange={(event) => setMarkRateInput(event.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <button
            type="button"
            disabled={!isConnected || isPending}
            onClick={updateMarkRate}
            className="mt-3 w-full rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Push mark annualized return
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Update collateral price (USD)</div>
          <input
            value={priceInput}
            onChange={(event) => setPriceInput(event.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <button
            type="button"
            disabled={!isConnected || isPending}
            onClick={updateCollateralPrice}
            className="mt-3 w-full rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Push collateral price
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Publish settlement annualized return (bps)</div>
          <input
            value={settlementInput}
            onChange={(event) => setSettlementInput(event.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <button
            type="button"
            disabled={!isConnected || isPending}
            onClick={publishSettlement}
            className="mt-3 w-full rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            Publish settlement
          </button>
        </div>
      </div>

      <div className="mt-4 text-xs text-white/45">
        {receipt.isLoading
          ? "Transaction pending..."
          : receipt.isSuccess
            ? `Last tx confirmed: ${hash}`
            : error?.message ?? "Requires a wallet with oracle / settlement privileges on the local deployment."}
      </div>
    </div>
  );
}

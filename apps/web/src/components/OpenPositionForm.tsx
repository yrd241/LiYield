"use client";

import { useMemo, useState } from "react";
import { useAccount, useReadContracts, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { parseUnits } from "viem";

import { contracts, hasDemoDeployment, termId } from "../lib/contracts";
import { formatPct } from "../lib/format";

type Side = "long" | "short";
const ZERO = BigInt(0);
const RATE_BUFFER = BigInt(50);

export function OpenPositionForm() {
  const { isConnected } = useAccount();
  const [side, setSide] = useState<Side>("long");
  const [notionalInput, setNotionalInput] = useState("10");
  const [collateralInput, setCollateralInput] = useState("2");
  const { writeContractAsync, data: hash, isPending, error } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });

  const notional = useMemo(() => {
    try {
      return notionalInput ? parseUnits(notionalInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [notionalInput]);

  const collateral = useMemo(() => {
    try {
      return collateralInput ? parseUnits(collateralInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [collateralInput]);

  const reads = useReadContracts({
    contracts: [
      {
        ...contracts.yieldSwapMarket,
        functionName: "quoteFixedRateBps",
        args: [termId, side === "long" ? 0 : 1, notional],
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "termMarkets",
        args: [termId],
      },
    ],
    query: {
      enabled: hasDemoDeployment && isConnected && notional > ZERO,
    },
  });

  const quotedRate = reads.data?.[0].result as bigint | undefined;
  const termMarket = reads.data?.[1].result as
    | readonly [bigint, bigint, bigint, bigint, bigint, boolean, boolean]
    | undefined;

  const limitRate =
    quotedRate === undefined
      ? undefined
      : side === "long"
        ? quotedRate + RATE_BUFFER
        : quotedRate > RATE_BUFFER
          ? quotedRate - RATE_BUFFER
          : ZERO;

  async function openPosition() {
    if (quotedRate === undefined || limitRate === undefined || notional <= ZERO || collateral <= ZERO) return;

    if (side === "long") {
      await writeContractAsync({
        ...contracts.yieldSwapMarket,
        functionName: "openLongYield",
        args: [termId, collateral, notional, limitRate],
      });
      return;
    }

    await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "openShortYield",
      args: [termId, collateral, notional, limitRate],
    });
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-lg font-semibold text-white">Open Yield Position</div>
          <div className="mt-1 text-sm text-white/60">
            Quote the current fixed rate from the on-chain term curve, then open a long or short yield position.
          </div>
        </div>
        <div className="flex rounded-full bg-white/5 p-1 ring-1 ring-white/10">
          {(["long", "short"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setSide(value)}
              className={`rounded-full px-3 py-1.5 text-sm transition ${
                side === value ? "bg-white text-black" : "text-white/70 hover:bg-white/10 hover:text-white"
              }`}
            >
              {value === "long" ? "Long yield" : "Short yield"}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-[1.2fr_0.8fr]">
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm text-white/70">
              Notional
              <input
                value={notionalInput}
                onChange={(e) => setNotionalInput(e.target.value)}
                className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
              />
            </label>
            <label className="text-sm text-white/70">
              Collateral
              <input
                value={collateralInput}
                onChange={(e) => setCollateralInput(e.target.value)}
                className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={!isConnected || !hasDemoDeployment || notional <= ZERO || collateral <= ZERO || isPending}
            onClick={openPosition}
            className="mt-4 w-full rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            Open {side === "long" ? "long" : "short"} position
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Market state</div>
          <div className="mt-3 space-y-2 text-sm text-white/70">
            <div>Quoted fixed rate: {quotedRate !== undefined ? formatPct(Number(quotedRate) / 100) : "—"}</div>
            <div>Limit rate: {limitRate !== undefined ? formatPct(Number(limitRate) / 100) : "—"}</div>
            <div>Base rate: {termMarket ? formatPct(Number(termMarket[0]) / 100) : "—"}</div>
            <div>Mark rate: {termMarket ? formatPct(Number(termMarket[2]) / 100) : "—"}</div>
            <div>Long OI: {termMarket ? Number(termMarket[3]) / 1e18 : "—"}</div>
            <div>Short OI: {termMarket ? Number(termMarket[4]) / 1e18 : "—"}</div>
          </div>
        </div>
      </div>

      <div className="mt-4 text-xs text-white/45">
        {receipt.isLoading ? "Transaction pending..." : receipt.isSuccess ? `Last tx confirmed: ${hash}` : error?.message ?? ""}
      </div>
    </div>
  );
}

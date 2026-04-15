"use client";

import { useEffect, useMemo, useState } from "react";
import { waitForTransactionReceipt } from "@wagmi/core";
import { useAccount, useConfig, useReadContracts, useWriteContract } from "wagmi";
import { formatUnits, maxUint256, parseUnits, type Hex, zeroAddress } from "viem";

import { fetchTradingTerms, type TradingTerm } from "../lib/api";
import { contracts, hasDemoDeployment, termId as fallbackTermId } from "../lib/contracts";
import { formatAnnualizedReturnFromBps } from "../lib/format";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

type Side = "long" | "short";
const ZERO = BigInt(0);
const RATE_BUFFER = BigInt(50);
const DEFAULT_INITIAL_MARGIN_BPS = BigInt(2_000);

function formatTokenInput(value: bigint) {
  const raw = formatUnits(value, 18);
  return raw.replace(/\.?0+$/, "");
}

export function useOrderPanelState(selectedTerm?: TradingTerm | null) {
  const { address, isConnected } = useAccount();
  const user = address ?? zeroAddress;
  const [side, setSide] = useState<Side>("long");
  const [notionalInput, setNotionalInput] = useState("10");
  const [collateralInput, setCollateralInput] = useState("");
  const [activeTermId, setActiveTermId] = useState<Hex>(fallbackTermId);
  const [activeTermLabel, setActiveTermLabel] = useState("Demo Term");
  const [activeTermCode, setActiveTermCode] = useState("TERM-7D-001");

  useEffect(() => {
    if (selectedTerm) {
      setActiveTermId(selectedTerm.termIdHex);
      setActiveTermLabel(selectedTerm.termName ?? selectedTerm.termId);
      setActiveTermCode(selectedTerm.termId);
      return;
    }

    let cancelled = false;

    async function loadTradingTerm() {
      try {
        const result = await fetchTradingTerms();
        if (!cancelled && result.activeTerm) {
          setActiveTermId(result.activeTerm.termIdHex);
          setActiveTermLabel(result.activeTerm.termName ?? result.activeTerm.termId);
          setActiveTermCode(result.activeTerm.termId);
        }
      } catch {
        if (!cancelled) {
          setActiveTermId(fallbackTermId);
          setActiveTermLabel("Demo Term");
          setActiveTermCode("TERM-7D-001");
        }
      }
    }

    void loadTradingTerm();
    return () => {
      cancelled = true;
    };
  }, [selectedTerm]);

  const notional = useMemo(() => {
    try {
      return notionalInput ? parseUnits(notionalInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [notionalInput]);

  const reads = useReadContracts({
    contracts: [
      {
        ...contracts.yieldSwapMarket,
        functionName: "availableCollateral",
        args: [user],
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "collateralBalance",
        args: [user],
      },
      {
        ...contracts.vault,
        functionName: "balanceOf",
        args: [user],
      },
      {
        ...contracts.vault,
        functionName: "allowance",
        args: [user, contracts.yieldSwapMarket.address],
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "openPositionFeeBps",
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "initialMarginBps",
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "quoteFixedRateBps",
        args: [activeTermId, side === "long" ? 0 : 1, notional],
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "termMarkets",
        args: [activeTermId],
      },
    ],
    query: {
      enabled: hasDemoDeployment,
      refetchInterval: UI_REFRESH_INTERVAL_MS,
    },
  });

  const availableCollateral = reads.data?.[0].result as bigint | undefined;
  const totalCollateral = reads.data?.[1].result as bigint | undefined;
  const walletShares = reads.data?.[2].result as bigint | undefined;
  const walletAllowance = reads.data?.[3].result as bigint | undefined;
  const openFeeBps = (reads.data?.[4].result as bigint | undefined) ?? ZERO;
  const initialMarginBps = (reads.data?.[5].result as bigint | undefined) ?? DEFAULT_INITIAL_MARGIN_BPS;
  const quotedRate = reads.data?.[6].result as bigint | undefined;
  const termMarket = reads.data?.[7].result as
    | readonly [bigint, bigint, bigint, bigint, bigint, bigint, boolean, boolean, bigint]
    | undefined;

  const limitRate =
    quotedRate === undefined
      ? undefined
      : side === "long"
        ? quotedRate + RATE_BUFFER
        : quotedRate > RATE_BUFFER
          ? quotedRate - RATE_BUFFER
          : ZERO;
  const minimumCollateral = initialMarginBps > ZERO ? (notional * initialMarginBps) / BigInt(10_000) : ZERO;
  useEffect(() => {
    setCollateralInput((current) => {
      const fallback = formatTokenInput(minimumCollateral);
      if (!current.trim()) return fallback;
      try {
        return parseUnits(current, 18) < minimumCollateral ? fallback : current;
      } catch {
        return fallback;
      }
    });
  }, [minimumCollateral]);

  const collateral = useMemo(() => {
    try {
      return collateralInput ? parseUnits(collateralInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [collateralInput]);
  const isCollateralBelowMinimum = collateral < minimumCollateral;
  const estimatedFee = (notional * openFeeBps) / BigInt(10_000);
  const requiredCollateral = collateral + estimatedFee;
  const collateralShortfall =
    availableCollateral === undefined || availableCollateral >= requiredCollateral
      ? ZERO
      : requiredCollateral - availableCollateral;
  const needsAutoDeposit = collateralShortfall > ZERO;
  const needsApproval = needsAutoDeposit && (walletAllowance ?? ZERO) < collateralShortfall;
  const hasEnoughWalletShares = !needsAutoDeposit || ((walletShares ?? ZERO) >= collateralShortfall);

  return {
    address,
    isConnected,
    user,
    side,
    setSide,
    notionalInput,
    setNotionalInput,
    collateralInput,
    setCollateralInput,
    activeTermId,
    activeTermLabel,
    activeTermCode,
    notional,
    collateral,
    availableCollateral,
    totalCollateral,
    walletShares,
    walletAllowance,
    openFeeBps,
    initialMarginBps,
    quotedRate,
    termMarket,
    limitRate,
    minimumCollateral,
    isCollateralBelowMinimum,
    estimatedFee,
    requiredCollateral,
    collateralShortfall,
    needsAutoDeposit,
    needsApproval,
    hasEnoughWalletShares,
  };
}

export function QuotePanel({
  orderState,
}: {
  orderState: ReturnType<typeof useOrderPanelState>;
}) {
  const { side, setSide, activeTermLabel, activeTermCode, quotedRate, termMarket, limitRate } = orderState;

  return (
    <div className="glass rounded-2xl p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-white">Quote</div>
          <div className="mt-0.5 text-[11px] text-white/45">
            {activeTermLabel} ({activeTermCode})
          </div>
        </div>
      </div>

      <div className="mt-3 flex rounded-full bg-white/5 p-1 ring-1 ring-white/10">
        {(["long", "short"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setSide(value)}
            className={`flex-1 rounded-full px-2.5 py-1.5 text-xs font-medium transition ${
              side === value ? "bg-white text-slate-950" : "text-white/70 hover:bg-white/10 hover:text-white"
            }`}
          >
            {value === "long" ? "Long Return" : "Short Return"}
          </button>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
          <div className="text-[11px] text-white/45">Quote</div>
          <div className="mt-1 text-base font-semibold text-white">
            {quotedRate !== undefined ? formatAnnualizedReturnFromBps(Number(quotedRate)) : "—"}
          </div>
        </div>
        <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
          <div className="text-[11px] text-white/45">{side === "long" ? "Max Accept" : "Min Accept"}</div>
          <div className="mt-1 text-base font-semibold text-white">
            {limitRate !== undefined ? formatAnnualizedReturnFromBps(Number(limitRate)) : "—"}
          </div>
        </div>
        <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
          <div className="text-[11px] text-white/45">Base APY</div>
          <div className="mt-1 text-sm font-semibold text-white">
            {termMarket ? formatAnnualizedReturnFromBps(Number(termMarket[0])) : "—"}
          </div>
        </div>
        <div className="rounded-xl bg-white/[0.04] px-3 py-2.5">
          <div className="text-[11px] text-white/45">Mark APY</div>
          <div className="mt-1 text-sm font-semibold text-white">
            {termMarket ? formatAnnualizedReturnFromBps(Number(termMarket[3])) : "—"}
          </div>
        </div>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-white/[0.03] px-3 py-2">
          <div className="text-[11px] text-white/45">Long OI</div>
          <div className="mt-0.5 text-sm font-semibold text-white">
            {termMarket ? Number(termMarket[4]) / 1e18 : "—"}
          </div>
        </div>
        <div className="rounded-xl bg-white/[0.03] px-3 py-2">
          <div className="text-[11px] text-white/45">Short OI</div>
          <div className="mt-0.5 text-sm font-semibold text-white">
            {termMarket ? Number(termMarket[5]) / 1e18 : "—"}
          </div>
        </div>
      </div>
    </div>
  );
}

export function OpenPositionForm({
  orderState,
  compact = false,
}: {
  orderState: ReturnType<typeof useOrderPanelState>;
  compact?: boolean;
}) {
  const config = useConfig();
  const [lastHash, setLastHash] = useState<Hex | undefined>();
  const [statusMessage, setStatusMessage] = useState("");
  const { writeContractAsync, isPending, error } = useWriteContract();
  const {
    isConnected,
    side,
    notionalInput,
    setNotionalInput,
    collateralInput,
    setCollateralInput,
    activeTermId,
    activeTermLabel,
    activeTermCode,
    notional,
    collateral,
    availableCollateral,
    totalCollateral,
    walletShares,
    walletAllowance,
    openFeeBps,
    quotedRate,
    limitRate,
    minimumCollateral,
    isCollateralBelowMinimum,
    estimatedFee,
    requiredCollateral,
    collateralShortfall,
    needsAutoDeposit,
    needsApproval,
    hasEnoughWalletShares,
  } = orderState;

  const canOpen =
    isConnected &&
    hasDemoDeployment &&
    notional > ZERO &&
    collateral > ZERO &&
    !isCollateralBelowMinimum &&
    quotedRate !== undefined &&
    limitRate !== undefined &&
    hasEnoughWalletShares &&
    !isPending;

  async function openPosition() {
    if (quotedRate === undefined || limitRate === undefined || notional <= ZERO || collateral <= ZERO) return;

    try {
      setStatusMessage("");

      if (needsApproval) {
        setStatusMessage(`Approving liYIELD for collateral top-up of ${Number(collateralShortfall) / 1e18}...`);
        const approveHash = await writeContractAsync({
          ...contracts.vault,
          functionName: "approve",
          args: [contracts.yieldSwapMarket.address, maxUint256],
        });
        setLastHash(approveHash);
        await waitForTransactionReceipt(config, { hash: approveHash });
      }

      if (needsAutoDeposit) {
        setStatusMessage(`Depositing collateral top-up of ${Number(collateralShortfall) / 1e18} liYIELD...`);
        const depositHash = await writeContractAsync({
          ...contracts.yieldSwapMarket,
          functionName: "depositCollateral",
          args: [collateralShortfall],
        });
        setLastHash(depositHash);
        await waitForTransactionReceipt(config, { hash: depositHash });
      }

      setStatusMessage(`Opening ${side === "long" ? "long annualized return" : "short annualized return"} position...`);

      if (side === "long") {
        const openHash = await writeContractAsync({
          ...contracts.yieldSwapMarket,
          functionName: "openLongYield",
          args: [activeTermId, collateral, notional, limitRate],
        });
        setLastHash(openHash);
        await waitForTransactionReceipt(config, { hash: openHash });
        setStatusMessage(`Opened long annualized-return position. Tx: ${openHash}`);
        return;
      }

      const openHash = await writeContractAsync({
        ...contracts.yieldSwapMarket,
        functionName: "openShortYield",
        args: [activeTermId, collateral, notional, limitRate],
      });
      setLastHash(openHash);
      await waitForTransactionReceipt(config, { hash: openHash });
      setStatusMessage(`Opened short annualized-return position. Tx: ${openHash}`);
    } catch {
      setStatusMessage("");
    }
  }

  return (
    <div className={`glass rounded-2xl ${compact ? "p-4" : "p-5"}`}>
      <div>
        <div className={`${compact ? "text-base" : "text-lg"} font-semibold text-white`}>Place Order</div>
      </div>

      <div className="mt-3 rounded-2xl border border-white/10 bg-black/10 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-white/70">
            Position Size
            <input
              value={notionalInput}
              onChange={(e) => setNotionalInput(e.target.value)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
            />
          </label>
          <label className="text-sm text-white/70">
            Margin
            <input
              value={collateralInput}
              onChange={(e) => setCollateralInput(e.target.value)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
            />
          </label>
        </div>

        <button
          type="button"
          disabled={!canOpen}
          onClick={openPosition}
          className="mt-4 w-full rounded-xl bg-gradient-to-r from-orange-500 via-amber-400 to-sky-400 px-4 py-3 text-sm font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {needsAutoDeposit
            ? `Auto deposit + open ${side === "long" ? "long return" : "short return"}`
            : `Open ${side === "long" ? "long return" : "short return"} position`}
        </button>

        <div className="mt-4 space-y-1.5 text-xs text-white/50">
          <div>Minimum margin: {Number(minimumCollateral) / 1e18} liYIELD</div>
          <div>Available margin: {availableCollateral !== undefined ? Number(availableCollateral) / 1e18 : "—"} liYIELD</div>
          <div>Deposited margin: {totalCollateral !== undefined ? Number(totalCollateral) / 1e18 : "—"} liYIELD</div>
          <div>Wallet liYIELD: {walletShares !== undefined ? Number(walletShares) / 1e18 : "—"} liYIELD</div>
          <div>Required margin: {Number(requiredCollateral) / 1e18} liYIELD</div>
        </div>

        {isCollateralBelowMinimum && notional > ZERO ? (
          <div className="mt-3 text-xs font-medium text-rose-300">
            Margin must be at least {Number(minimumCollateral) / 1e18} liYIELD.
          </div>
        ) : null}
        {needsAutoDeposit && collateral > ZERO ? (
          <div className="mt-3 text-xs font-medium text-amber-300">Missing margin will be auto-deposited before opening.</div>
        ) : null}
        {!hasEnoughWalletShares && collateral > ZERO ? (
          <div className="mt-3 text-xs font-medium text-rose-300">Wallet balance is not enough to cover the missing margin.</div>
        ) : null}
      </div>

      <div className="mt-4 text-xs text-white/45">
        {statusMessage || error?.message || (lastHash ? `Last tx submitted: ${lastHash}` : "")}
      </div>
    </div>
  );
}

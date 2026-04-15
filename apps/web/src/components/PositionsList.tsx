"use client";

import { useEffect, useMemo, useState } from "react";
import { useAccount, useReadContract, useReadContracts, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { formatUnits, parseUnits } from "viem";

import { contracts, hasDemoDeployment } from "../lib/contracts";
import { fetchTradingTerms, type TradingTerm } from "../lib/api";
import { formatAnnualizedReturnFromBps, formatPct, formatUsd } from "../lib/format";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

const ZERO = BigInt(0);
const BPS = BigInt(10_000);
const YEAR_SECONDS = BigInt(365 * 24 * 60 * 60);

function toToken(value: bigint) {
  return Number(formatUnits(value, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function toSignedToken(value: bigint) {
  const sign = value > ZERO ? "+" : value < ZERO ? "-" : "";
  const absolute = value < ZERO ? -value : value;
  return `${sign}${Number(formatUnits(absolute, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 })}`;
}

export function PositionsList() {
  const { address, isConnected } = useAccount();
  const [liquidationInputs, setLiquidationInputs] = useState<Record<string, string>>({});
  const [tradingTerms, setTradingTerms] = useState<{ activeTerm: TradingTerm | null; upcomingTerm: TradingTerm | null }>();
  const { writeContractAsync, data: hash, isPending, error } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    async function loadTradingTerms() {
      try {
        const result = await fetchTradingTerms();
        if (!cancelled) setTradingTerms(result);
      } catch {
        if (!cancelled) setTradingTerms(undefined);
      }
    }

    void loadTradingTerms();
    timer = window.setInterval(() => {
      void loadTradingTerms();
    }, UI_REFRESH_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, []);

  const termMetaByHex = useMemo(() => {
    const map = new Map<string, { label: string }>();
    for (const term of [tradingTerms?.activeTerm, tradingTerms?.upcomingTerm]) {
      if (!term) continue;
      map.set(term.termIdHex.toLowerCase(), {
        label: term.termName ?? term.termId,
      });
    }
    return map;
  }, [tradingTerms]);

  const nextPosition = useReadContract({
    ...contracts.yieldSwapMarket,
    functionName: "nextPositionId",
    query: { enabled: isConnected && hasDemoDeployment, refetchInterval: UI_REFRESH_INTERVAL_MS },
  });

  const ids = useMemo(() => {
    const count = Number(nextPosition.data ?? ZERO);
    return Array.from({ length: count }, (_, index) => BigInt(index));
  }, [nextPosition.data]);

  const positions = useReadContracts({
    contracts: ids.map((id) => ({
      ...contracts.yieldSwapMarket,
      functionName: "positions",
      args: [id],
    })),
    query: {
      enabled: isConnected && hasDemoDeployment && ids.length > 0,
      refetchInterval: UI_REFRESH_INTERVAL_MS,
    },
  });

  const mine = useMemo(() => {
    if (!address) return [];
    return (positions.data ?? [])
      .map((item, index) => {
        const value = item.result as
          | readonly [string, `0x${string}`, number, bigint, bigint, bigint, boolean]
          | undefined;
        if (!value) return null;
        return {
          id: ids[index],
          owner: value[0],
          termId: value[1],
          side: value[2],
          collateralAmount: value[3],
          notional: value[4],
          fixedRateBps: value[5],
          settled: value[6],
        };
      })
      .filter(
        (item): item is NonNullable<typeof item> =>
          item !== null &&
          item.owner.toLowerCase() === address.toLowerCase() &&
          !item.settled &&
          item.notional > ZERO
      );
  }, [address, ids, positions.data]);

  const health = useReadContracts({
    contracts: mine.map((position) => ({
      ...contracts.yieldSwapMarket,
      functionName: "getAccountHealth",
      args: [position.owner as `0x${string}`, position.termId],
    })),
    query: {
      enabled: isConnected && hasDemoDeployment && mine.length > 0,
      refetchInterval: UI_REFRESH_INTERVAL_MS,
    },
  });

  const termMarkets = useReadContracts({
    contracts: mine.map((position) => ({
      ...contracts.yieldSwapMarket,
      functionName: "termMarkets",
      args: [position.termId],
    })),
    query: {
      enabled: isConnected && hasDemoDeployment && mine.length > 0,
      refetchInterval: UI_REFRESH_INTERVAL_MS,
    },
  });

  const collateralPrice = useReadContract({
    ...contracts.yieldSwapMarket,
    functionName: "collateralPriceUsd",
    query: { enabled: isConnected && hasDemoDeployment, refetchInterval: UI_REFRESH_INTERVAL_MS },
  });

  async function liquidate(positionId: bigint, closeNotional: bigint) {
    if (closeNotional <= ZERO) return;
    await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "liquidatePosition",
      args: [positionId, closeNotional],
    });
  }

  async function close(positionId: bigint) {
    await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "closePosition",
      args: [positionId],
    });
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">Your Positions</div>
      <div className="mt-2 text-sm text-white/60">
        Demo view of on-chain positions stored in <span className="font-mono">YieldSwapMarket</span>.
      </div>

      <div className="mt-5 overflow-x-auto rounded-2xl border border-white/10">
        <div className="grid grid-cols-[44px_minmax(120px,1.3fr)_68px_72px_72px_84px_84px_96px_104px_84px_120px] bg-white/5 px-3 py-3 text-[10px] font-medium uppercase tracking-[0.12em] text-white/50">
          <div>ID</div>
          <div>Term</div>
          <div className="text-center">Side</div>
          <div className="text-right">Size</div>
          <div className="text-right">Margin</div>
          <div className="text-right">Fixed</div>
          <div className="text-right">Mark</div>
          <div className="text-right">PnL (USD)</div>
          <div className="text-right">PnL (LY)</div>
          <div className="text-center">Health</div>
          <div className="text-right">Actions</div>
        </div>
        <div className="divide-y divide-white/10">
          {mine.map((position, index) => {
            const healthResult = health.data?.[index].result as readonly [bigint, bigint, boolean] | undefined;
            const termMarket = termMarkets.data?.[index].result as
              | readonly [bigint, bigint, bigint, bigint, bigint, bigint, boolean, boolean, bigint]
              | undefined;
            const liquidationInput = liquidationInputs[position.id.toString()] ?? "";
            let closeNotional = ZERO;
            try {
              closeNotional = liquidationInput ? parseUnits(liquidationInput, 18) : ZERO;
            } catch {
              closeNotional = ZERO;
            }
            const markRateBps = termMarket ? termMarket[3] : undefined;
            const termDurationSeconds = termMarket ? termMarket[8] : undefined;
            const rateDelta =
              markRateBps === undefined
                ? undefined
                : position.side === 0
                  ? BigInt(markRateBps) - BigInt(position.fixedRateBps)
                  : BigInt(position.fixedRateBps) - BigInt(markRateBps);
            const unrealizedPnl =
              rateDelta === undefined || termDurationSeconds === undefined
                ? undefined
                : (position.notional * rateDelta * termDurationSeconds) / (BPS * YEAR_SECONDS);
            const collateralPriceUsd = collateralPrice.data as bigint | undefined;
            const unrealizedPnlUsd =
              unrealizedPnl === undefined || collateralPriceUsd === undefined
                ? undefined
                : Number(formatUnits((unrealizedPnl * collateralPriceUsd) / 10n ** 18n, 18));

            return (
              <div
                key={position.id.toString()}
                className="grid grid-cols-[44px_minmax(120px,1.3fr)_68px_72px_72px_84px_84px_96px_104px_84px_120px] items-center px-3 py-3 text-[13px]"
              >
                <div className="font-medium text-white">#{position.id.toString()}</div>
                <div className="min-w-0">
                  <div className="truncate text-white/85">
                    {termMetaByHex.get(position.termId.toLowerCase())?.label ?? "Unknown Term"}
                  </div>
                </div>
                <div className="flex justify-center">
                  <span
                    className={`inline-flex rounded-full px-2 py-1 text-[10px] font-semibold ${
                      position.side === 0 ? "bg-emerald-500/12 text-emerald-200" : "bg-rose-500/12 text-rose-200"
                    }`}
                  >
                    {position.side === 0 ? "Long" : "Short"}
                  </span>
                </div>
                <div className="text-right text-white/80">{toToken(position.notional)}</div>
                <div className="text-right text-white/80">{toToken(position.collateralAmount)}</div>
                <div className="text-right text-white/80">{formatAnnualizedReturnFromBps(Number(position.fixedRateBps))}</div>
                <div className="text-right text-white/80">
                  {termMarket ? formatAnnualizedReturnFromBps(Number(termMarket[3])) : "—"}
                </div>
                <div
                  className={`text-right ${
                    unrealizedPnlUsd === undefined
                      ? "text-white/50"
                      : unrealizedPnlUsd > 0
                        ? "text-emerald-300"
                        : unrealizedPnlUsd < 0
                          ? "text-rose-300"
                          : "text-white/70"
                  }`}
                >
                  {unrealizedPnlUsd === undefined ? "—" : formatUsd(unrealizedPnlUsd)}
                </div>
                <div
                  className={`text-right ${
                    unrealizedPnl === undefined
                      ? "text-white/50"
                      : unrealizedPnl > ZERO
                        ? "text-emerald-300"
                        : unrealizedPnl < ZERO
                          ? "text-rose-300"
                          : "text-white/70"
                  }`}
                >
                  {unrealizedPnl === undefined ? "—" : `${toSignedToken(unrealizedPnl)} LY`}
                </div>
                <div className="flex flex-col items-center gap-1">
                  <span
                    className={`inline-flex rounded-full px-2 py-1 text-[10px] font-semibold ${
                      healthResult?.[2]
                        ? "bg-rose-500/12 text-rose-200"
                        : "bg-emerald-500/12 text-emerald-200"
                    }`}
                  >
                    {healthResult?.[2] ? "Liq" : "Safe"}
                  </span>
                  <span className="text-[11px] text-white/45">
                    {healthResult ? formatPct(Number(healthResult[1]) / 100) : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => close(position.id)}
                    disabled={isPending}
                    className="rounded-full bg-white/10 px-2 py-1 text-[10px] font-semibold text-white ring-1 ring-white/10 disabled:opacity-40"
                  >
                    Close
                  </button>
                  {healthResult?.[2] ? (
                    <>
                      <input
                        value={liquidationInput}
                        onChange={(event) =>
                          setLiquidationInputs((current) => ({
                            ...current,
                            [position.id.toString()]: event.target.value,
                          }))
                        }
                        placeholder="size"
                        className="w-12 rounded-full border border-white/10 bg-black/30 px-2 py-1 text-[10px] text-white outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => liquidate(position.id, closeNotional)}
                        disabled={isPending || closeNotional <= ZERO}
                        className="rounded-full bg-rose-500/15 px-2 py-1 text-[10px] font-semibold text-rose-200 ring-1 ring-rose-400/20 disabled:opacity-40"
                      >
                        Liq
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })}
          {mine.length === 0 ? (
            <div className="px-4 py-8 text-sm text-white/60">No positions found for the connected wallet yet.</div>
          ) : null}
        </div>
      </div>

      <div className="mt-4 text-xs text-white/45">
        {receipt.isLoading ? "Transaction pending..." : receipt.isSuccess ? `Last tx confirmed: ${hash}` : error?.message ?? ""}
      </div>
    </div>
  );
}

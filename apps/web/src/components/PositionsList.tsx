"use client";

import { useMemo } from "react";
import { useAccount, useReadContract, useReadContracts, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { formatUnits } from "viem";

import { contracts, hasDemoDeployment } from "../lib/contracts";
import { formatPct } from "../lib/format";

const ZERO = BigInt(0);

function toToken(value: bigint) {
  return Number(formatUnits(value, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function PositionsList() {
  const { address, isConnected } = useAccount();
  const { writeContractAsync, data: hash, isPending, error } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });

  const nextPosition = useReadContract({
    ...contracts.yieldSwapMarket,
    functionName: "nextPositionId",
    query: { enabled: isConnected && hasDemoDeployment },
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
    query: { enabled: isConnected && hasDemoDeployment && ids.length > 0 },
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
      .filter((item): item is NonNullable<typeof item> => item !== null && item.owner.toLowerCase() === address.toLowerCase());
  }, [address, ids, positions.data]);

  async function settle(positionId: bigint) {
    await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "settlePosition",
      args: [positionId],
    });
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">Your Positions</div>
      <div className="mt-2 text-sm text-white/60">
        Demo view of on-chain positions stored in <span className="font-mono">YieldSwapMarket</span>.
      </div>

      <div className="mt-5 overflow-hidden rounded-2xl border border-white/10">
        <div className="grid grid-cols-12 bg-white/5 px-4 py-3 text-xs font-medium text-white/60">
          <div className="col-span-2">ID</div>
          <div className="col-span-2">Side</div>
          <div className="col-span-2 text-right">Notional</div>
          <div className="col-span-2 text-right">Collateral</div>
          <div className="col-span-2 text-right">Fixed rate</div>
          <div className="col-span-2 text-right">Action</div>
        </div>
        <div className="divide-y divide-white/10">
          {mine.map((position) => (
            <div key={position.id.toString()} className="grid grid-cols-12 items-center px-4 py-4 text-sm">
              <div className="col-span-2 text-white">#{position.id.toString()}</div>
              <div className="col-span-2 text-white/80">{position.side === 0 ? "Long" : "Short"}</div>
              <div className="col-span-2 text-right text-white/80">{toToken(position.notional)}</div>
              <div className="col-span-2 text-right text-white/80">{toToken(position.collateralAmount)}</div>
              <div className="col-span-2 text-right text-white/80">{formatPct(Number(position.fixedRateBps) / 100)}</div>
              <div className="col-span-2 text-right">
                {position.settled ? (
                  <span className="text-xs text-emerald-300">Settled</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => settle(position.id)}
                    disabled={isPending}
                    className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white ring-1 ring-white/10 disabled:opacity-40"
                  >
                    Settle
                  </button>
                )}
              </div>
            </div>
          ))}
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

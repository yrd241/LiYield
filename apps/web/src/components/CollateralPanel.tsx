"use client";

import { useMemo, useState } from "react";
import { useAccount, useReadContracts, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { formatUnits, maxUint256, parseUnits, zeroAddress } from "viem";

import { contracts, hasDemoDeployment } from "../lib/contracts";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

const ZERO = BigInt(0);

function pretty(value?: bigint) {
  if (value === undefined) return "—";
  return Number(formatUnits(value, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function CollateralPanel() {
  const { address, isConnected } = useAccount();
  const [depositInput, setDepositInput] = useState("5");
  const [withdrawInput, setWithdrawInput] = useState("1");
  const { writeContractAsync, data: hash, isPending, error } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });

  const enabled = isConnected && hasDemoDeployment && address !== undefined;
  const user = address ?? zeroAddress;

  const data = useReadContracts({
    contracts: [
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
        functionName: "collateralBalance",
        args: [user],
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "lockedCollateral",
        args: [user],
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "availableCollateral",
        args: [user],
      },
    ],
    query: { enabled, refetchInterval: UI_REFRESH_INTERVAL_MS },
  });

  const walletShares = data.data?.[0].result as bigint | undefined;
  const allowance = data.data?.[1].result as bigint | undefined;
  const deposited = data.data?.[2].result as bigint | undefined;
  const locked = data.data?.[3].result as bigint | undefined;
  const available = data.data?.[4].result as bigint | undefined;

  const depositAmount = useMemo(() => {
    try {
      return depositInput ? parseUnits(depositInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [depositInput]);
  const withdrawAmount = useMemo(() => {
    try {
      return withdrawInput ? parseUnits(withdrawInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [withdrawInput]);

  const needsApproval = depositAmount > ZERO && (allowance ?? ZERO) < depositAmount;

  async function approve() {
    await writeContractAsync({
      ...contracts.vault,
      functionName: "approve",
      args: [contracts.yieldSwapMarket.address, maxUint256],
    });
  }

  async function depositCollateral() {
    if (depositAmount <= ZERO) return;
    await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "depositCollateral",
      args: [depositAmount],
    });
  }

  async function withdrawCollateral() {
    if (withdrawAmount <= ZERO) return;
    await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "withdrawCollateral",
      args: [withdrawAmount],
    });
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">Margin</div>
      <div className="mt-2 text-sm text-white/60">
        Move <span className="font-mono">liYIELD</span> into the Yield Swap market. Open positions will lock part of this
        balance as margin.
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-4">
        {[
          ["Wallet liYIELD", pretty(walletShares)],
          ["Deposited Margin", pretty(deposited)],
          ["Locked", pretty(locked)],
          ["Available Margin", pretty(available)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="text-xs text-white/50">{label}</div>
            <div className="mt-2 text-xl font-semibold text-white">{value}</div>
          </div>
        ))}
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Add margin</div>
          <input
            value={depositInput}
            onChange={(e) => setDepositInput(e.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <div className="mt-3 grid gap-2">
            <button
              type="button"
              disabled={!enabled || !needsApproval || isPending}
              onClick={approve}
              className="rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {needsApproval ? "Approve liYIELD" : "Approved"}
            </button>
            <button
              type="button"
              disabled={!enabled || depositAmount <= ZERO || needsApproval || isPending}
              onClick={depositCollateral}
              className="rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              Add margin
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Withdraw margin</div>
          <input
            value={withdrawInput}
            onChange={(e) => setWithdrawInput(e.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <button
            type="button"
            disabled={!enabled || withdrawAmount <= ZERO || isPending}
            onClick={withdrawCollateral}
            className="mt-3 w-full rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Withdraw available margin
          </button>
        </div>
      </div>

      <div className="mt-4 text-xs text-white/45">
        {!isConnected
          ? "Connect a wallet on the Foundry/Anvil chain to manage margin."
          : receipt.isLoading
            ? "Transaction pending..."
            : receipt.isSuccess
              ? `Last tx confirmed: ${hash}`
              : error?.message ?? `Wallet: ${address}`}
      </div>
    </div>
  );
}

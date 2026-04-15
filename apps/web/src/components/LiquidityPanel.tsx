"use client";

import { useMemo, useState } from "react";
import { readContract, waitForTransactionReceipt } from "@wagmi/core";
import { useAccount, useConfig, useReadContracts, useWriteContract } from "wagmi";
import { BaseError, formatUnits, maxUint256, parseUnits, zeroAddress } from "viem";

import { contracts, hasDemoDeployment } from "../lib/contracts";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

const ZERO = BigInt(0);

function formatToken(value?: bigint, digits = 4) {
  if (value === undefined) return "—";
  return Number(formatUnits(value, 18)).toLocaleString("en-US", {
    maximumFractionDigits: digits,
  });
}

export function LiquidityPanel() {
  const { address, isConnected } = useAccount();
  const config = useConfig();
  const [depositInput, setDepositInput] = useState("20");
  const [withdrawInput, setWithdrawInput] = useState("5");
  const [lastHash, setLastHash] = useState<`0x${string}` | undefined>();
  const [statusMessage, setStatusMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { writeContractAsync, isPending, error } = useWriteContract();

  const enabled = isConnected && hasDemoDeployment && address !== undefined;
  const user = address ?? zeroAddress;

  const depositAmount = useMemo(() => {
    try {
      return depositInput ? parseUnits(depositInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [depositInput]);

  const withdrawShares = useMemo(() => {
    try {
      return withdrawInput ? parseUnits(withdrawInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [withdrawInput]);

  const reads = useReadContracts({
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
        functionName: "liquidityShares",
        args: [user],
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "lpLiquidityAssets",
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "totalLiquidityShares",
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "settlementLiquidity",
      },
      {
        ...contracts.yieldSwapMarket,
        functionName: "insuranceFundBalance",
      },
    ],
    query: { enabled, refetchInterval: UI_REFRESH_INTERVAL_MS },
  });

  const walletShares = reads.data?.[0].result as bigint | undefined;
  const allowance = reads.data?.[1].result as bigint | undefined;
  const lpShares = reads.data?.[2].result as bigint | undefined;
  const lpAssets = reads.data?.[3].result as bigint | undefined;
  const totalLpShares = reads.data?.[4].result as bigint | undefined;
  const settlementLiquidity = reads.data?.[5].result as bigint | undefined;
  const insuranceFund = reads.data?.[6].result as bigint | undefined;

  const needsApproval = depositAmount > ZERO && (allowance ?? ZERO) < depositAmount;
  const hasEnoughWalletShares = depositAmount <= ZERO || (walletShares ?? ZERO) >= depositAmount;

  function formatError(err: unknown) {
    if (err instanceof BaseError) {
      return err.shortMessage || err.message;
    }
    if (err instanceof Error) {
      return err.message;
    }
    return "Unknown transaction error";
  }

  async function approve() {
    const hash = await writeContractAsync({
      ...contracts.vault,
      functionName: "approve",
      args: [contracts.yieldSwapMarket.address, maxUint256],
    });
    setLastHash(hash);
    await waitForTransactionReceipt(config, { hash });
    await reads.refetch();
    return hash;
  }

  async function depositLiquidity() {
    if (depositAmount <= ZERO) return;
    const hash = await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "depositLiquidity",
      args: [depositAmount],
    });
    setLastHash(hash);
    await waitForTransactionReceipt(config, { hash });
    await reads.refetch();
    return hash;
  }

  async function withdrawLiquidity() {
    if (withdrawShares <= ZERO) return;
    const hash = await writeContractAsync({
      ...contracts.yieldSwapMarket,
      functionName: "withdrawLiquidity",
      args: [withdrawShares],
    });
    setLastHash(hash);
    await waitForTransactionReceipt(config, { hash });
    await reads.refetch();
  }

  async function approveAndDeposit() {
    if (!hasEnoughWalletShares || depositAmount <= ZERO) return;

    try {
      setIsSubmitting(true);
      setStatusMessage("");
      const latestAllowance = (await readContract(config, {
        ...contracts.vault,
        functionName: "allowance",
        args: [user, contracts.yieldSwapMarket.address],
      })) as bigint;

      if (latestAllowance < depositAmount) {
        setStatusMessage(`Approving ${formatToken(depositAmount)} liYIELD for LP deposit...`);
        const approvalHash = await approve();
        setStatusMessage(`Approval confirmed: ${approvalHash}. Submitting LP deposit...`);
      } else {
        setStatusMessage(`Allowance already sufficient. Submitting LP deposit...`);
      }

      setStatusMessage(`Depositing ${formatToken(depositAmount)} liYIELD into LP pool...`);
      const depositHash = await depositLiquidity();
      setStatusMessage(`LP deposit complete: ${depositHash}`);
    } catch (err) {
      setStatusMessage(`LP flow stopped: ${formatError(err)}`);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">LP Pool</div>
      <div className="mt-2 text-sm text-white/60">
        Deposit <span className="font-mono">liYIELD</span> into the shared LP pool so positions have public liquidity.
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-4">
        {[
          ["Wallet liYIELD", formatToken(walletShares)],
          ["Your LP shares", formatToken(lpShares)],
          ["Pool assets", formatToken(lpAssets)],
          ["Total LP shares", formatToken(totalLpShares)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="text-xs text-white/50">{label}</div>
            <div className="mt-2 text-xl font-semibold text-white">{value}</div>
          </div>
        ))}
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">Settlement reserve</div>
          <div className="mt-2 text-xl font-semibold text-white">{formatToken(settlementLiquidity)}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">Insurance fund</div>
          <div className="mt-2 text-xl font-semibold text-white">{formatToken(insuranceFund)}</div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Deposit LP liquidity</div>
          <input
            value={depositInput}
            onChange={(event) => setDepositInput(event.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <div className="mt-3 grid gap-2">
            <button
              type="button"
              disabled={!enabled || depositAmount <= ZERO || !hasEnoughWalletShares || isPending || isSubmitting}
              onClick={approveAndDeposit}
              className="rounded-xl bg-gradient-to-r from-emerald-500 via-cyan-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isSubmitting ? "Submitting..." : needsApproval ? "Approve + deposit liquidity" : "Deposit liquidity"}
            </button>
            {!hasEnoughWalletShares && depositAmount > ZERO ? (
              <div className="text-xs text-rose-300">Wallet balance is not enough for this LP deposit.</div>
            ) : null}
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Withdraw LP shares</div>
          <input
            value={withdrawInput}
            onChange={(event) => setWithdrawInput(event.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <button
            type="button"
            disabled={!enabled || withdrawShares <= ZERO || isPending || isSubmitting}
            onClick={withdrawLiquidity}
            className="mt-3 w-full rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Withdraw liquidity
          </button>
        </div>
      </div>

      <div className="mt-4 text-xs text-white/45">
        {statusMessage || error?.message || (lastHash ? `Last tx confirmed: ${lastHash}` : "")}
      </div>
    </div>
  );
}

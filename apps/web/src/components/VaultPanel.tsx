"use client";

import { useMemo, useState } from "react";
import { useAccount, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { formatUnits, maxUint256, parseUnits, zeroAddress } from "viem";

import { contracts, hasDemoDeployment } from "../lib/contracts";

const ZERO = BigInt(0);
const ASSET_DECIMALS = 18;

function formatToken(value?: bigint, digits = 4) {
  if (value === undefined) return "—";
  return Number(formatUnits(value, ASSET_DECIMALS)).toLocaleString("en-US", {
    maximumFractionDigits: digits,
  });
}

export function VaultPanel() {
  const { address, isConnected } = useAccount();
  const [depositInput, setDepositInput] = useState("100");
  const [redeemInput, setRedeemInput] = useState("10");
  const { writeContractAsync, data: hash, isPending, error } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });

  const enabled = isConnected && hasDemoDeployment && address !== undefined;
  const user = address ?? zeroAddress;

  const depositAmount = useMemo(() => {
    try {
      return depositInput ? parseUnits(depositInput, ASSET_DECIMALS) : ZERO;
    } catch {
      return ZERO;
    }
  }, [depositInput]);

  const redeemAmount = useMemo(() => {
    try {
      return redeemInput ? parseUnits(redeemInput, ASSET_DECIMALS) : ZERO;
    } catch {
      return ZERO;
    }
  }, [redeemInput]);

  const reads = useReadContracts({
    contracts: [
      {
        ...contracts.mockErc20,
        functionName: "balanceOf",
        args: [user],
      },
      {
        ...contracts.mockErc20,
        functionName: "allowance",
        args: [user, contracts.vault.address],
      },
      {
        ...contracts.vault,
        functionName: "balanceOf",
        args: [user],
      },
      {
        ...contracts.vault,
        functionName: "previewDeposit",
        args: [depositAmount],
      },
      {
        ...contracts.vault,
        functionName: "previewRedeem",
        args: [redeemAmount],
      },
    ],
    query: { enabled },
  });

  const assetBalance = reads.data?.[0].result as bigint | undefined;
  const allowance = reads.data?.[1].result as bigint | undefined;
  const shareBalance = reads.data?.[2].result as bigint | undefined;
  const previewShares = reads.data?.[3].result as bigint | undefined;
  const previewAssets = reads.data?.[4].result as bigint | undefined;

  const needsApproval = depositAmount > ZERO && (allowance ?? ZERO) < depositAmount;

  async function approve() {
    await writeContractAsync({
      ...contracts.mockErc20,
      functionName: "approve",
      args: [contracts.vault.address, maxUint256],
    });
  }

  async function deposit() {
    if (depositAmount <= ZERO || !address) return;
    await writeContractAsync({
      ...contracts.vault,
      functionName: "deposit",
      args: [depositAmount, address],
    });
  }

  async function redeem() {
    if (redeemAmount <= ZERO || !address) return;
    await writeContractAsync({
      ...contracts.vault,
      functionName: "redeem",
      args: [redeemAmount, address, address],
    });
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">Vault</div>
      <div className="mt-2 text-sm text-white/60">
        Minimal local demo flow: deposit demo USDC into the vault, mint <span className="font-mono">liYIELD</span>, and
        redeem shares back out.
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-3">
        {[
          ["Wallet dUSDC", formatToken(assetBalance, 2)],
          ["Wallet liYIELD", formatToken(shareBalance)],
          ["Next deposit preview", formatToken(previewShares)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="text-xs text-white/50">{label}</div>
            <div className="mt-2 text-xl font-semibold text-white">{value}</div>
          </div>
        ))}
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Deposit dUSDC</div>
          <input
            value={depositInput}
            onChange={(event) => setDepositInput(event.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <div className="mt-2 text-xs text-white/45">Preview mint: {formatToken(previewShares)} liYIELD</div>
          <div className="mt-3 grid gap-2">
            <button
              type="button"
              disabled={!enabled || !needsApproval || isPending}
              onClick={approve}
              className="rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {needsApproval ? "Approve dUSDC" : "Approved"}
            </button>
            <button
              type="button"
              disabled={!enabled || depositAmount <= ZERO || needsApproval || isPending}
              onClick={deposit}
              className="rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              Deposit to vault
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Redeem liYIELD</div>
          <input
            value={redeemInput}
            onChange={(event) => setRedeemInput(event.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
          />
          <div className="mt-2 text-xs text-white/45">Preview redeem: {formatToken(previewAssets, 2)} dUSDC</div>
          <button
            type="button"
            disabled={!enabled || redeemAmount <= ZERO || isPending}
            onClick={redeem}
            className="mt-3 w-full rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Redeem shares
          </button>
        </div>
      </div>

      <div className="mt-4 text-xs text-white/45">
        {!isConnected
          ? "Connect an EVM wallet on the local Anvil chain to test the vault flow."
          : receipt.isLoading
            ? "Transaction pending..."
            : receipt.isSuccess
              ? `Last tx confirmed: ${hash}`
              : error?.message ?? `Wallet: ${address}`}
      </div>
    </div>
  );
}

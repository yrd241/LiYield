"use client";

import { useMemo, useState } from "react";
import { useAccount, useReadContracts, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { formatUnits, maxUint256, parseUnits, zeroAddress } from "viem";

import { contracts, hasDemoDeployment } from "../lib/contracts";

const ZERO = BigInt(0);

function formatTokenAmount(value?: bigint) {
  if (value === undefined) return "—";
  return Number(formatUnits(value, 18)).toLocaleString("en-US", {
    maximumFractionDigits: 4,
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

  const balances = useReadContracts({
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
        functionName: "totalAssets",
      },
    ],
    query: { enabled },
  });

  const tokenBalance = balances.data?.[0].result as bigint | undefined;
  const tokenAllowance = balances.data?.[1].result as bigint | undefined;
  const shareBalance = balances.data?.[2].result as bigint | undefined;
  const totalAssets = balances.data?.[3].result as bigint | undefined;

  const depositAmount = useMemo(() => {
    try {
      return depositInput ? parseUnits(depositInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [depositInput]);

  const redeemAmount = useMemo(() => {
    try {
      return redeemInput ? parseUnits(redeemInput, 18) : ZERO;
    } catch {
      return ZERO;
    }
  }, [redeemInput]);

  const needsApproval = depositAmount > ZERO && (tokenAllowance ?? ZERO) < depositAmount;

  async function approve() {
    await writeContractAsync({
      ...contracts.mockErc20,
      functionName: "approve",
      args: [contracts.vault.address, maxUint256],
    });
  }

  async function deposit() {
    if (!address || depositAmount <= ZERO) return;
    await writeContractAsync({
      ...contracts.vault,
      functionName: "deposit",
      args: [depositAmount, address],
    });
  }

  async function redeem() {
    if (!address || redeemAmount <= ZERO) return;
    await writeContractAsync({
      ...contracts.vault,
      functionName: "redeem",
      args: [redeemAmount, address, address],
    });
  }

  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">Deposit Into LiYield</div>
      <div className="mt-2 text-sm text-white/60">
        Deposit demo <span className="font-mono">dUSDC</span> into the vault to mint{" "}
        <span className="font-mono">liYIELD</span>. This is the first step before using shares as Yield Swap collateral.
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">dUSDC balance</div>
          <div className="mt-2 text-xl font-semibold text-white">{formatTokenAmount(tokenBalance)}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">liYIELD balance</div>
          <div className="mt-2 text-xl font-semibold text-white">{formatTokenAmount(shareBalance)}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">Vault assets</div>
          <div className="mt-2 text-xl font-semibold text-white">{formatTokenAmount(totalAssets)}</div>
        </div>
      </div>

      {!hasDemoDeployment ? (
        <div className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          Local demo contracts are not deployed yet. Run <span className="font-mono">npm run demo</span> or the Foundry
          deploy script first.
        </div>
      ) : null}

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Deposit dUSDC</div>
          <input
            value={depositInput}
            onChange={(e) => setDepositInput(e.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
            placeholder="100"
          />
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
            onChange={(e) => setRedeemInput(e.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
            placeholder="10"
          />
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
          ? "Connect a wallet on the Foundry/Anvil chain to interact with the demo vault."
          : receipt.isLoading
            ? "Transaction pending..."
            : receipt.isSuccess
              ? `Last tx confirmed: ${hash}`
              : error?.message ?? `Wallet: ${address}`}
      </div>
    </div>
  );
}

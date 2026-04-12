"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { Transaction, VersionedTransaction } from "@solana/web3.js";
import {
  useAccount,
  useChainId,
  useConfig,
  useReadContracts,
  useSendTransaction,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { encodeFunctionData, formatUnits, maxUint256, parseUnits, zeroAddress } from "viem";
import type { Address } from "viem";

import { contracts, hasDemoDeployment, liYieldVaultAbi, mockErc20Abi, VAULT_BASE_ADDRESS, hasBaseDeployment } from "../lib/contracts";
import {
  ASSET_DECIMALS,
  BASE_CHAIN_ID,
  SOLANA_USDC,
  SUPPORTED_SOURCE_CHAINS,
  USDC_BASE,
  USDC_BY_CHAIN,
} from "../lib/constants";

const ZERO = BigInt(0);
const LIFI_API = "https://li.quest/v1";
const LIFI_GAS_LIMIT = "300000";

// Minimal ERC-20 ABI for balance + allowance + approve
const erc20Abi = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

function formatUsdc(value?: bigint) {
  if (value === undefined) return "—";
  return Number(formatUnits(value, ASSET_DECIMALS)).toLocaleString("en-US", {
    maximumFractionDigits: 2,
  });
}

function formatShares(value?: bigint) {
  if (value === undefined) return "—";
  return Number(formatUnits(value, ASSET_DECIMALS)).toLocaleString("en-US", {
    maximumFractionDigits: 4,
  });
}

type LifiQuote = {
  id: string;
  /** EVM: full request; Solana → EVM: base64 serialized tx in `data` only (see LI.FI docs). */
  transactionRequest: {
    to?: string;
    data: string;
    value?: string;
    from?: string;
    chainId?: number;
    gasLimit?: string;
    gasPrice?: string;
  };
  estimate: {
    toAmount: string;
    feeCosts: Array<{ amount: string; token: { symbol: string; decimals: number } }>;
    executionDuration: number;
  };
  action: {
    fromChainId: number;
    toChainId: number;
    fromAmount: string;
  };
};

type DepositStep = "idle" | "approving" | "depositing" | "bridging";

/** Reads the actual chainId from the local JSON-RPC node at 127.0.0.1:8545 (Anvil / local geth). */
async function getLocalRpcChainId(): Promise<number | null> {
  try {
    const res = await fetch("http://127.0.0.1:8545", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "eth_chainId", params: [], id: 1 }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return parseInt(data.result, 16);
  } catch {
    return null;
  }
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function deserializeSolanaTx(data: string): VersionedTransaction | Transaction {
  const bytes = base64ToUint8Array(data);
  try {
    return VersionedTransaction.deserialize(bytes);
  } catch {
    return Transaction.from(bytes);
  }
}

export function VaultPanel() {
  const { address, isConnected } = useAccount();
  const connectedChainId = useChainId();
  const { switchChainAsync } = useSwitchChain();
  const wagmiConfig = useConfig();
  const { publicKey, sendTransaction: sendSolanaTx } = useWallet();
  const { connection } = useConnection();

  const [depositInput, setDepositInput] = useState("100");
  const [redeemInput, setRedeemInput] = useState("10");
  // Chain ID can be numeric (EVM) or string like "SOL" (non-EVM)
  const [selectedChainId, setSelectedChainId] = useState<number | string>(BASE_CHAIN_ID);
  const [depositStep, setDepositStep] = useState<DepositStep>("idle");
  const [solanaSending, setSolanaSending] = useState(false);
  const [lastSolanaSig, setLastSolanaSig] = useState<string | null>(null);

  // Sync selected chain with connected EVM chain on first load
  useEffect(() => {
    if (connectedChainId && USDC_BY_CHAIN[connectedChainId]) {
      setSelectedChainId(connectedChainId);
    }
  }, [connectedChainId]);

  const [lifiQuote, setLifiQuote] = useState<LifiQuote | null>(null);
  const [quotePending, setQuotePending] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  // Write hooks
  const { writeContractAsync, isPending: writePending, error: writeError } = useWriteContract();
  const { sendTransactionAsync, isPending: sendPending, data: sendHash } = useSendTransaction();
  const [localHash, setLocalHash] = useState<`0x${string}` | undefined>();

  const txHash = localHash ?? sendHash;
  const receipt = useWaitForTransactionReceipt({ hash: txHash });

  const isPending = writePending || sendPending || depositStep !== "idle" || solanaSending;

  const isLocalDemo = !hasBaseDeployment && hasDemoDeployment;
  const [localAnvilChainId, setLocalAnvilChainId] = useState<number | null>(null);

  useEffect(() => {
    if (!isLocalDemo) {
      setLocalAnvilChainId(null);
      return;
    }
    let cancelled = false;
    getLocalRpcChainId().then((id) => {
      if (!cancelled && id !== null) setLocalAnvilChainId(id);
    });
    return () => {
      cancelled = true;
    };
  }, [isLocalDemo]);

  const selectedChain = SUPPORTED_SOURCE_CHAINS.find(
    (c) => String(c.id) === String(selectedChainId)
  );
  const isEvmChain = selectedChain?.isEvm !== false;
  const isSolana = selectedChainId === "SOL";
  const isBase = selectedChainId === BASE_CHAIN_ID;

  // EVM-only: numeric chain ID and USDC token address
  const evmChainId = isEvmChain ? (selectedChainId as number) : undefined;
  const usdcAddress = evmChainId !== undefined
    ? (USDC_BY_CHAIN[evmChainId] as Address | undefined)
    : undefined;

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

  const user = address ?? zeroAddress;

  // ---------- On-chain reads ----------
  // Base USDC balance + allowance to vault
  const baseReads = useReadContracts({
    contracts: [
      {
        address: USDC_BASE,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [user],
        chainId: BASE_CHAIN_ID,
      },
      {
        address: USDC_BASE,
        abi: erc20Abi,
        functionName: "allowance",
        args: [user, VAULT_BASE_ADDRESS],
        chainId: BASE_CHAIN_ID,
      },
      {
        address: VAULT_BASE_ADDRESS,
        abi: liYieldVaultAbi,
        functionName: "balanceOf",
        args: [user],
        chainId: BASE_CHAIN_ID,
      },
      {
        address: VAULT_BASE_ADDRESS,
        abi: liYieldVaultAbi,
        functionName: "totalAssets",
        chainId: BASE_CHAIN_ID,
      },
    ],
    query: { enabled: isConnected && hasBaseDeployment },
  });

  // Demo token allowance (local JSON-RPC at 127.0.0.1:8545 — use on-chain chainId)
  const demoReads = useReadContracts({
    contracts: [
      {
        address: contracts.mockErc20.address,
        abi: mockErc20Abi,
        functionName: "allowance",
        args: [user, contracts.vault.address],
        chainId: localAnvilChainId ?? undefined,
      },
    ],
    query: {
      enabled:
        isConnected && !hasBaseDeployment && hasDemoDeployment && localAnvilChainId != null,
    },
  });

  // Source-chain USDC balance + LiFi allowance (EVM cross-chain only)
  const sourceReads = useReadContracts({
    contracts: [
      {
        address: usdcAddress!,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [user],
        chainId: evmChainId!,
      },
      {
        address: usdcAddress!,
        abi: erc20Abi,
        functionName: "allowance",
        args: [user, (lifiQuote?.transactionRequest.to ?? zeroAddress) as Address],
        chainId: evmChainId!,
      },
    ],
    query: { enabled: isConnected && isEvmChain && !isBase && !!usdcAddress },
  });

  const baseUsdcBalance = baseReads.data?.[0].result as bigint | undefined;
  const baseUsdcAllowance = baseReads.data?.[1].result as bigint | undefined;
  const liYieldBalance = baseReads.data?.[2].result as bigint | undefined;
  const totalAssets = baseReads.data?.[3].result as bigint | undefined;

  const demoAllowance = demoReads.data?.[0].result as bigint | undefined;

  const sourceUsdcBalance = isBase ? baseUsdcBalance : (sourceReads.data?.[0].result as bigint | undefined);
  const sourceLifiAllowance = sourceReads.data?.[1].result as bigint | undefined;

  // ---------- LiFi quote ----------
  const fetchLifiQuote = useCallback(async () => {
    if (depositAmount <= ZERO || !hasBaseDeployment || !address) return;

    const fromAddress = isEvmChain ? address : publicKey?.toBase58();
    if (!fromAddress) return;

    // Shares are always received by the connected EVM wallet on Base.
    const vaultReceiver = address ?? zeroAddress;

    // For EVM: use USDC address; for Solana: use SPL USDC
    const fromToken = isEvmChain ? usdcAddress : SOLANA_USDC;
    if (!fromToken) return;

    setQuotePending(true);
    setQuoteError(null);
    setLifiQuote(null);

    try {
      const depositCallData = encodeFunctionData({
        abi: liYieldVaultAbi,
        functionName: "deposit",
        args: [BigInt(0), vaultReceiver],
      });

      const params = new URLSearchParams({
        fromChain: String(selectedChainId),
        toChain: String(BASE_CHAIN_ID),
        fromToken,
        toToken: USDC_BASE,
        fromAmount: String(depositAmount),
        fromAddress,
        toContractAddress: VAULT_BASE_ADDRESS,
        toContractCallData: depositCallData,
        toContractGasLimit: LIFI_GAS_LIMIT,
        slippage: "0.005",
      });

      const res = await fetch(`${LIFI_API}/quote?${params}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message ?? `LiFi API error ${res.status}`);
      }
      const quote: LifiQuote = await res.json();

      // Re-encode with actual output amount
      const toAmount = BigInt(quote.estimate.toAmount);
      const finalCallData = encodeFunctionData({
        abi: liYieldVaultAbi,
        functionName: "deposit",
        args: [toAmount, vaultReceiver],
      });

      const params2 = new URLSearchParams({
        fromChain: String(selectedChainId),
        toChain: String(BASE_CHAIN_ID),
        fromToken,
        toToken: USDC_BASE,
        fromAmount: String(depositAmount),
        fromAddress,
        toContractAddress: VAULT_BASE_ADDRESS,
        toContractCallData: finalCallData,
        toContractGasLimit: LIFI_GAS_LIMIT,
        slippage: "0.005",
      });

      const res2 = await fetch(`${LIFI_API}/quote?${params2}`);
      if (!res2.ok) {
        const err = await res2.json().catch(() => ({}));
        throw new Error(err.message ?? `LiFi API error ${res2.status}`);
      }
      const quote2: LifiQuote = await res2.json();
      setLifiQuote(quote2);
    } catch (err: unknown) {
      setQuoteError(err instanceof Error ? err.message : "Failed to get quote");
    } finally {
      setQuotePending(false);
    }
  }, [address, usdcAddress, isEvmChain, depositAmount, selectedChainId, publicKey]);

  // ---------- Combined deposit handler ----------
  async function handleDeposit() {
    if (depositAmount <= ZERO || !address) return;
    if (isSolana && !publicKey) return;

    try {
      if (!hasBaseDeployment && hasDemoDeployment) {
        const rpcChainId = await getLocalRpcChainId();
        if (rpcChainId === null) return;
        if (connectedChainId !== rpcChainId) {
          await switchChainAsync({ chainId: rpcChainId });
        }
        const demoAmount = parseUnits(depositInput, 18);
        if ((demoAllowance ?? ZERO) < demoAmount) {
          setDepositStep("approving");
          const approveHash = await writeContractAsync({
            ...contracts.mockErc20,
            functionName: "approve",
            args: [contracts.vault.address, maxUint256],
            chainId: rpcChainId,
          });
          setLocalHash(approveHash);
          await waitForTransactionReceipt(wagmiConfig, { hash: approveHash, chainId: rpcChainId });
        }
        setDepositStep("depositing");
        const depositHash = await writeContractAsync({
          ...contracts.vault,
          functionName: "deposit",
          args: [demoAmount, address!],
          chainId: rpcChainId,
        });
        setLocalHash(depositHash);
      } else if (isBase) {
        // Base direct deposit
        if ((baseUsdcAllowance ?? ZERO) < depositAmount) {
          setDepositStep("approving");
          const approveHash = await writeContractAsync({
            address: USDC_BASE,
            abi: erc20Abi,
            functionName: "approve",
            args: [VAULT_BASE_ADDRESS, maxUint256],
            chainId: BASE_CHAIN_ID,
          });
          setLocalHash(approveHash);
          await waitForTransactionReceipt(wagmiConfig, { hash: approveHash, chainId: BASE_CHAIN_ID });
        }
        setDepositStep("depositing");
        const depositHash = await writeContractAsync({
          address: VAULT_BASE_ADDRESS,
          abi: liYieldVaultAbi,
          functionName: "deposit",
          args: [depositAmount, address],
          chainId: BASE_CHAIN_ID,
        });
        setLocalHash(depositHash);
      } else if (isEvmChain) {
        // EVM cross-chain via LiFi
        if (!lifiQuote || !usdcAddress || !lifiQuote.transactionRequest.to) return;
        if (connectedChainId !== evmChainId) {
          await switchChainAsync({ chainId: evmChainId! });
        }
        if ((sourceLifiAllowance ?? ZERO) < depositAmount) {
          setDepositStep("approving");
          const spender = lifiQuote.transactionRequest.to as Address;
          const approveHash = await writeContractAsync({
            address: usdcAddress,
            abi: erc20Abi,
            functionName: "approve",
            args: [spender, maxUint256],
            chainId: evmChainId,
          });
          setLocalHash(approveHash);
          await waitForTransactionReceipt(wagmiConfig, { hash: approveHash, chainId: evmChainId });
        }
        setDepositStep("bridging");
        const tx = lifiQuote.transactionRequest;
        const bridgeHash = await sendTransactionAsync({
          to: tx.to as Address,
          data: tx.data as `0x${string}`,
          value: BigInt(tx.value ?? "0"),
          chainId: evmChainId,
          ...(tx.gasLimit ? { gas: BigInt(tx.gasLimit) } : {}),
        });
        setLocalHash(bridgeHash);
      } else if (isSolana) {
        if (!lifiQuote?.transactionRequest?.data || !sendSolanaTx) return;
        setLastSolanaSig(null);
        setDepositStep("bridging");
        setSolanaSending(true);
        const raw = lifiQuote.transactionRequest.data;
        const vtx = deserializeSolanaTx(raw);
        const sig = await sendSolanaTx(vtx, connection, {
          skipPreflight: false,
          preflightCommitment: "confirmed",
        });
        setLastSolanaSig(sig);
      }
    } finally {
      setDepositStep("idle");
      setSolanaSending(false);
    }
  }

  async function redeem() {
    if (!address || redeemAmount <= ZERO) return;
    const hash = await writeContractAsync({
      address: VAULT_BASE_ADDRESS,
      abi: liYieldVaultAbi,
      functionName: "redeem",
      args: [redeemAmount, address, address],
      chainId: BASE_CHAIN_ID,
    });
    setLocalHash(hash);
  }

  const depositButtonLabel = () => {
    if (depositStep === "approving") return "Approving…";
    if (depositStep === "depositing") return "Depositing…";
    if (depositStep === "bridging") return "Bridging…";
    if (isLocalDemo) return "Deposit (demo)";
    if (isBase) return "Deposit";
    if (isSolana) return "Bridge & Deposit";
    return lifiQuote ? "Bridge & Deposit" : "Bridge & Deposit";
  };

  const depositDisabled =
    !isConnected ||
    !address ||
    depositAmount <= ZERO ||
    isPending ||
    (!isLocalDemo && !hasBaseDeployment) ||
    (isLocalDemo && localAnvilChainId == null) ||
    (!isBase && !isLocalDemo && isEvmChain && !lifiQuote) ||
    (isSolana && (!publicKey || !lifiQuote));

  const statusText = (() => {
    if (!isConnected) return "Connect a wallet to deposit USDC into the LiYield vault on Base.";
    if (receipt.isLoading) return "Transaction pending…";
    if (isSolana && lastSolanaSig) return `Solana submitted: ${lastSolanaSig}`;
    if (receipt.isSuccess && txHash) return `Confirmed: ${txHash}`;
    if (writeError) return writeError.message;
    return address ? `Wallet: ${address}` : "";
  })();

  const estimatedMinutes = lifiQuote
    ? Math.ceil(lifiQuote.estimate.executionDuration / 60)
    : null;

  const sourceName = selectedChain?.name ?? "Unknown";
  const chainSelectLocked = isPending;

  return (
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">Deposit Into LiYield</div>
      <div className="mt-2 text-sm text-white/60">
        Deposit <span className="font-mono">USDC</span> from any supported chain into the vault on{" "}
        <span className="font-mono">Base</span> to mint <span className="font-mono">liYIELD</span> shares.
      </div>

      {/* Balances row */}
      <div className="mt-5 grid gap-3 md:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">USDC balance ({sourceName})</div>
          <div className="mt-2 text-xl font-semibold text-white">
            {isSolana ? "—" : formatUsdc(sourceUsdcBalance)}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">liYIELD balance</div>
          <div className="mt-2 text-xl font-semibold text-white">{formatShares(liYieldBalance)}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">Vault assets (USDC)</div>
          <div className="mt-2 text-xl font-semibold text-white">{formatUsdc(totalAssets)}</div>
        </div>
      </div>

      {/* Warning if vault not deployed */}
      {!hasBaseDeployment && !isLocalDemo && (
        <div className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          Base vault not deployed yet. Update{" "}
          <span className="font-mono">contracts.base.json</span> with the deployed addresses.
        </div>
      )}

      {/* Local demo banner */}
      {isLocalDemo && (
        <div className="mt-4 rounded-2xl border border-sky-400/20 bg-sky-400/10 px-4 py-3 text-sm text-sky-100">
          Running in local demo mode (dUSDC on Anvil). Deploy to Base to enable LiFi cross-chain deposits.
        </div>
      )}

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        {/* ---- Deposit panel ---- */}
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Deposit USDC</div>

          {/* Source chain selector */}
          {!isLocalDemo && (
            <div className="mt-3">
              <label className="text-xs text-white/50">Source chain</label>
              <select
                value={String(selectedChainId)}
                disabled={chainSelectLocked}
                onChange={(e) => {
                  const chain = SUPPORTED_SOURCE_CHAINS.find((c) => String(c.id) === e.target.value);
                  setSelectedChainId(chain?.isEvm === false ? e.target.value : Number(e.target.value));
                  setLifiQuote(null);
                  setQuoteError(null);
                  setLastSolanaSig(null);
                }}
                className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none disabled:cursor-not-allowed disabled:opacity-50"
              >
                {SUPPORTED_SOURCE_CHAINS.map((chain) => (
                  <option key={String(chain.id)} value={String(chain.id)}>
                    {chain.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isSolana && (
            <div className="mt-3 space-y-2">
              <label className="text-xs text-white/50">Solana wallet (sign bridge transaction)</label>
              <div className="flex flex-wrap items-center gap-2">
                <WalletMultiButton className="!rounded-xl !bg-violet-600 hover:!bg-violet-500" />
              </div>
              {publicKey && (
                <div className="text-xs font-mono text-white/50 truncate">
                  {publicKey.toBase58()}
                </div>
              )}
              <p className="text-xs text-white/40">
                Connect an EVM wallet above for vault shares on Base, and Solana here to spend USDC.
              </p>
            </div>
          )}

          {/* Amount input */}
          <input
            value={depositInput}
            disabled={chainSelectLocked}
            onChange={(e) => {
              setDepositInput(e.target.value);
              setLifiQuote(null);
              setQuoteError(null);
            }}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none disabled:cursor-not-allowed disabled:opacity-50"
            placeholder="100"
          />

          {/* LiFi quote block (cross-chain only) */}
          {!isBase && !isLocalDemo && (
            <div className="mt-3">
              <button
                type="button"
                disabled={
                  depositAmount <= ZERO ||
                  quotePending ||
                  !isConnected ||
                  !hasBaseDeployment ||
                  !address ||
                  chainSelectLocked ||
                  (isSolana && !publicKey)
                }
                onClick={fetchLifiQuote}
                className="w-full rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {quotePending ? "Fetching quote…" : "Get quote"}
              </button>

              {quoteError && (
                <div className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {quoteError}
                </div>
              )}

              {lifiQuote && (
                <div className="mt-2 rounded-xl bg-white/5 px-3 py-2 text-xs text-white/70 space-y-1">
                  <div className="flex justify-between">
                    <span>You receive (USDC on Base)</span>
                    <span className="text-white font-medium">
                      {formatUsdc(BigInt(lifiQuote.estimate.toAmount))}
                    </span>
                  </div>
                  {lifiQuote.estimate.feeCosts.map((fee, i) => (
                    <div key={i} className="flex justify-between">
                      <span>Bridge fee</span>
                      <span>
                        {Number(formatUnits(BigInt(fee.amount), fee.token.decimals)).toFixed(4)}{" "}
                        {fee.token.symbol}
                      </span>
                    </div>
                  ))}
                  {estimatedMinutes !== null && (
                    <div className="flex justify-between">
                      <span>Est. time</span>
                      <span>~{estimatedMinutes} min</span>
                    </div>
                  )}
                </div>
              )}

              {isSolana && lifiQuote && (
                <div className="mt-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/60">
                  Approve the transaction in your Solana wallet. Final settlement to Base is handled by the route.
                </div>
              )}
            </div>
          )}

          {/* Single deposit button */}
          <div className="mt-3">
            <button
              type="button"
              disabled={depositDisabled}
              onClick={handleDeposit}
              className="w-full rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {depositButtonLabel()}
            </button>
          </div>
        </div>

        {/* ---- Redeem panel ---- */}
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">Redeem liYIELD</div>
          <div className="mt-1 text-xs text-white/40">Redeems shares for USDC on Base</div>
          <input
            value={redeemInput}
            onChange={(e) => setRedeemInput(e.target.value)}
            className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none"
            placeholder="10"
          />
          <button
            type="button"
            disabled={!isConnected || redeemAmount <= ZERO || isPending || (!isLocalDemo && !hasBaseDeployment)}
            onClick={
              isLocalDemo
                ? async () => {
                    if (!address || redeemAmount <= ZERO) return;
                    const rpcChainId = await getLocalRpcChainId();
                    if (rpcChainId === null) return;
                    if (connectedChainId !== rpcChainId) {
                      await switchChainAsync({ chainId: rpcChainId });
                    }
                    const demoAmount = parseUnits(redeemInput, 18);
                    const hash = await writeContractAsync({
                      ...contracts.vault,
                      functionName: "redeem",
                      args: [demoAmount, address, address],
                      chainId: rpcChainId,
                    });
                    setLocalHash(hash);
                  }
                : redeem
            }
            className="mt-3 w-full rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Redeem shares
          </button>
        </div>
      </div>

      <div className="mt-4 truncate text-xs text-white/45">{statusText}</div>
    </div>
  );
}

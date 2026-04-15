"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useAccount,
  useChainId,
  useConfig,
  useReadContract,
  useReadContracts,
  useSendTransaction,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { readContract, waitForTransactionReceipt } from "wagmi/actions";
import { encodeFunctionData, formatUnits, getAddress, maxUint256, parseUnits, zeroAddress } from "viem";
import type { Address } from "viem";

import {
  contracts,
  demoDeployment,
  hasDemoDeployment,
  liYieldVaultAbi,
  localChainId,
  VAULT_BASE_ADDRESS,
  hasBaseDeployment,
} from "../lib/contracts";
import {
  ASSET_DECIMALS,
  BASE_CHAIN_ID,
  SUPPORTED_SOURCE_CHAINS,
  USDC_BASE,
  USDC_BY_CHAIN,
} from "../lib/constants";
import { env } from "../lib/env";
import { useLocale } from "../lib/i18n/LocaleProvider";
import { UI_REFRESH_INTERVAL_MS } from "../lib/polling";

const ZERO = BigInt(0);
/** Slider 0…1000 → 0%…100% in 0.1% steps. */
const AMOUNT_SLIDER_STEPS = 1000;
const AMOUNT_SLIDER_STEPS_BI = 1000n;
const LIFI_API = "https://li.quest/v1";
/** LiFi integrator id (fee tier / analytics). */
const LIFI_INTEGRATOR = "liyield";
/** Gas LiFi should reserve for `vault.deposit` on Base (destination execution). */
const LIFI_DEST_VAULT_GAS_LIMIT = "500000";
/**
 * GET /quote preview `toAmountMin` can be slightly above what Stargate/LZ actually delivers on Base.
 * `vault.deposit(assets, …)` pulls exactly `assets`; if assets > balance, the dest leg reverts (wallet still receives USDC elsewhere).
 */
const LIFI_USDC_DEST_BUFFER_UNITS = 200n;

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

function formatToken(
  value: bigint | undefined,
  decimals: number,
  maximumFractionDigits: number = 2
) {
  if (value === undefined) return "—";
  return Number(formatUnits(value, decimals)).toLocaleString("en-US", {
    maximumFractionDigits,
  });
}

function formatUsdc(value?: bigint) {
  return formatToken(value, ASSET_DECIMALS);
}

function formatShares(value?: bigint) {
  return formatToken(value, ASSET_DECIMALS, 4);
}

/** Human-readable amount for the deposit input (no trailing zeros). */
function formatAmountForInput(amount: bigint, decimals: number): string {
  const s = formatUnits(amount, decimals);
  if (!s.includes(".")) return s;
  return s.replace(/\.?0+$/, "") || "0";
}

type LifiQuote = {
  id: string;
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
    /** Spender for ERC-20 approve; often differs from `transactionRequest.to`. */
    approvalAddress?: string;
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

function isSupportedEvmUsdcSource(chainId: number | undefined): boolean {
  if (chainId === undefined || !Number.isFinite(chainId)) return false;
  return Boolean(
    USDC_BY_CHAIN[chainId] && SUPPORTED_SOURCE_CHAINS.some((c) => c.id === chainId)
  );
}

export function VaultPanel() {
  const { t } = useLocale();
  const { address, isConnected } = useAccount();
  const connectedChainId = useChainId();
  const { switchChainAsync } = useSwitchChain();
  const wagmiConfig = useConfig();

  const [depositInput, setDepositInput] = useState("");
  const [redeemInput, setRedeemInput] = useState("");
  const [depositStep, setDepositStep] = useState<DepositStep>("idle");
  const [executorHoldings, setExecutorHoldings] = useState<bigint | null>(null);
  const [lastRedeemKind, setLastRedeemKind] = useState<"redeem" | "requestRedeem" | null>(null);
  const [hasMounted, setHasMounted] = useState(false);

  const sourceChainId =
    isConnected && connectedChainId !== undefined ? connectedChainId : BASE_CHAIN_ID;

  const evmNumericChainId =
    !isConnected || connectedChainId === undefined
      ? undefined
      : isSupportedEvmUsdcSource(connectedChainId)
        ? connectedChainId
        : undefined;

  const evmSourceReady =
    isConnected &&
    connectedChainId !== undefined &&
    isSupportedEvmUsdcSource(connectedChainId);

  const [lifiQuote, setLifiQuote] = useState<LifiQuote | null>(null);
  const [quotePending, setQuotePending] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [vaultActionError, setVaultActionError] = useState<string | null>(null);
  const [bridgeConfirmOpen, setBridgeConfirmOpen] = useState(false);
  const executorAddress = useMemo(() => {
    if (!env.keeperExecutorAddress) return null;
    try {
      return getAddress(env.keeperExecutorAddress);
    } catch {
      return null;
    }
  }, []);
  const demoUserAddress = useMemo(() => getAddress(demoDeployment.demoUser), []);

  // Write hooks
  const { writeContractAsync, isPending: writePending, error: writeError } = useWriteContract();
  const { sendTransactionAsync, isPending: sendPending, data: sendHash } = useSendTransaction();
  const [localHash, setLocalHash] = useState<`0x${string}` | undefined>();

  const txHash = localHash ?? sendHash;
  const receipt = useWaitForTransactionReceipt({ hash: txHash });

  const isPending = writePending || sendPending || depositStep !== "idle";

  const isLocalDemo = !hasBaseDeployment && hasDemoDeployment;
  /** Mock ERC-20 on Anvil uses 18 decimals; USDC / liYIELD on Base use 6. */
  const depositInputDecimals = isLocalDemo ? 18 : ASSET_DECIMALS;
  /** liYIELD shares: demo vault uses 18-decimal mock path; Base vault uses USDC/share 6 decimals. */
  const redeemInputDecimals = isLocalDemo ? 18 : ASSET_DECIMALS;
  const [localAnvilChainId, setLocalAnvilChainId] = useState<number | null>(null);

  useEffect(() => {
    setHasMounted(true);
  }, []);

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

  // After a deposit tx confirms on Base, immediately read executor's receipt token balances on-chain.
  // This bypasses the LiFi portfolio indexer delay (which can be several hours).
  const txConfirmed = receipt.isSuccess && Boolean(txHash);
  useEffect(() => {
    if (!txConfirmed || !hasBaseDeployment || !executorAddress) return;
    let cancelled = false;
    fetch("/api/index")
      .then((r) => r.json())
      .then(async (snapshot: { vaults?: Array<{ chainId: number; toToken: string }> }) => {
        const baseTargets = (snapshot.vaults ?? []).filter(
          (v) => v.chainId === BASE_CHAIN_ID && v.toToken
        );
        if (baseTargets.length === 0) return;
        const balances = await Promise.allSettled(
          baseTargets.map((v) =>
            readContract(wagmiConfig, {
              address: v.toToken as Address,
              abi: erc20Abi,
              functionName: "balanceOf",
              args: [executorAddress],
              chainId: BASE_CHAIN_ID,
            })
          )
        );
        if (cancelled) return;
        const total = balances.reduce((sum, r) => {
          if (r.status === "fulfilled") return sum + (r.value as bigint);
          return sum;
        }, 0n);
        setExecutorHoldings(total);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [executorAddress, txConfirmed, wagmiConfig]);

  const selectedChain = SUPPORTED_SOURCE_CHAINS.find((c) => c.id === connectedChainId);
  const isBase = isConnected && connectedChainId === BASE_CHAIN_ID;

  const usdcAddress =
    evmNumericChainId !== undefined
      ? (USDC_BY_CHAIN[evmNumericChainId] as Address | undefined)
      : undefined;

  const depositAmount = useMemo(() => {
    try {
      const t = depositInput.trim();
      return t ? parseUnits(t, depositInputDecimals) : ZERO;
    } catch {
      return ZERO;
    }
  }, [depositInput, depositInputDecimals]);

  const redeemAmount = useMemo(() => {
    try {
      const t = redeemInput.trim();
      return t ? parseUnits(t, redeemInputDecimals) : ZERO;
    } catch {
      return ZERO;
    }
  }, [redeemInput, redeemInputDecimals]);

  const user = isLocalDemo ? (address ? getAddress(address) : demoUserAddress) : address ?? zeroAddress;

  const lifiErc20Spender = useMemo((): Address | undefined => {
    if (!lifiQuote) return undefined;
    const approval = lifiQuote.estimate.approvalAddress?.trim();
    if (approval) return approval as Address;
    const to = lifiQuote.transactionRequest.to;
    return to ? (to as Address) : undefined;
  }, [lifiQuote]);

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
        address: VAULT_BASE_ADDRESS,
        abi: liYieldVaultAbi,
        functionName: "balanceOf",
        args: [user],
        chainId: BASE_CHAIN_ID,
      },
      {
        address: VAULT_BASE_ADDRESS,
        abi: liYieldVaultAbi,
        functionName: "availableIdleAssets",
        chainId: BASE_CHAIN_ID,
      },
      {
        address: VAULT_BASE_ADDRESS,
        abi: liYieldVaultAbi,
        functionName: "maxRedeem",
        args: [user],
        chainId: BASE_CHAIN_ID,
      },
    ],
    query: {
      enabled: isConnected && hasBaseDeployment,
      refetchInterval: UI_REFRESH_INTERVAL_MS,
    },
  });

  // Source-chain USDC balance: single readContract on selected chain (multicall batch was flaky for mainnet RPC).
  const {
    data: crossChainUsdcBalance,
    isPending: crossChainUsdcBalancePending,
  } = useReadContract({
    address: usdcAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address && usdcAddress ? [getAddress(address)] : undefined,
    chainId: evmNumericChainId,
    query: {
      enabled:
        isConnected &&
        Boolean(address) &&
        !isBase &&
        evmNumericChainId !== undefined &&
        Boolean(usdcAddress),
      refetchInterval: UI_REFRESH_INTERVAL_MS,
    },
  });

  const demoBalanceReads = useReadContracts({
    contracts: [
      {
        address: contracts.mockErc20.address,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [user],
        chainId: localAnvilChainId ?? undefined,
      },
      {
        address: contracts.vault.address,
        abi: liYieldVaultAbi,
        functionName: "availableIdleAssets",
        chainId: localAnvilChainId ?? undefined,
      },
    ],
    query: {
      enabled: isLocalDemo && localAnvilChainId != null,
      refetchInterval: UI_REFRESH_INTERVAL_MS,
    },
  });

  const {
    data: demoVaultShareBalance,
  } = useReadContract({
    address: contracts.vault.address,
    abi: liYieldVaultAbi,
    functionName: "balanceOf",
    args: [user],
    chainId: localAnvilChainId ?? undefined,
    query: {
      enabled: isLocalDemo && localAnvilChainId != null,
      refetchInterval: UI_REFRESH_INTERVAL_MS,
    },
  });

  const baseUsdcBalance = baseReads.data?.[0].result as bigint | undefined;
  const liYieldBalance = baseReads.data?.[1].result as bigint | undefined;
  const vaultIdleAssets = baseReads.data?.[2].result as bigint | undefined;
  const maxRedeemShares = baseReads.data?.[3].result as bigint | undefined;

  const willQueueRedeem = useMemo(() => {
    if (!isConnected || !hasBaseDeployment || !address) return false;
    if (redeemAmount <= ZERO) return false;
    if (maxRedeemShares === undefined) return false;
    return redeemAmount > maxRedeemShares;
  }, [isConnected, address, redeemAmount, maxRedeemShares]);

  const sourceUsdcBalance = isBase ? baseUsdcBalance : crossChainUsdcBalance;
  const demoTokenBalance = demoBalanceReads.data?.[0].result as bigint | undefined;
  const demoVaultAssets = demoBalanceReads.data?.[1].result as bigint | undefined;

  const depositBalanceWei = useMemo(() => {
    if (isLocalDemo) return demoTokenBalance;
    if (isBase) return baseUsdcBalance;
    return sourceUsdcBalance;
  }, [isLocalDemo, isBase, demoTokenBalance, baseUsdcBalance, sourceUsdcBalance]);

  const redeemBalanceWei = useMemo(() => {
    if (isLocalDemo) return demoVaultShareBalance;
    return liYieldBalance;
  }, [isLocalDemo, demoVaultShareBalance, liYieldBalance]);

  const depositSliderValue = useMemo(() => {
    if (!depositBalanceWei || depositBalanceWei <= ZERO || depositAmount <= ZERO) return 0;
    const raw = (depositAmount * AMOUNT_SLIDER_STEPS_BI) / depositBalanceWei;
    return Math.min(AMOUNT_SLIDER_STEPS, Math.max(0, Math.round(Number(raw))));
  }, [depositAmount, depositBalanceWei]);

  const redeemSliderValue = useMemo(() => {
    if (!redeemBalanceWei || redeemBalanceWei <= ZERO || redeemAmount <= ZERO) return 0;
    const raw = (redeemAmount * AMOUNT_SLIDER_STEPS_BI) / redeemBalanceWei;
    return Math.min(AMOUNT_SLIDER_STEPS, Math.max(0, Math.round(Number(raw))));
  }, [redeemAmount, redeemBalanceWei]);

  const depositSliderDisabled =
    isPending || depositBalanceWei === undefined || depositBalanceWei <= ZERO;

  const redeemSliderDisabled =
    isPending || redeemBalanceWei === undefined || redeemBalanceWei <= ZERO;

  function applyDepositSlider(sl: number) {
    const b = depositBalanceWei;
    if (b === undefined || b <= ZERO) return;
    const clamped = Math.min(AMOUNT_SLIDER_STEPS, Math.max(0, Math.round(sl)));
    const amount = (b * BigInt(clamped)) / AMOUNT_SLIDER_STEPS_BI;
    setDepositInput(formatAmountForInput(amount, depositInputDecimals));
    setLifiQuote(null);
    setQuoteError(null);
  }

  function applyRedeemSlider(sl: number) {
    const b = redeemBalanceWei;
    if (b === undefined || b <= ZERO) return;
    const clamped = Math.min(AMOUNT_SLIDER_STEPS, Math.max(0, Math.round(sl)));
    const amount = (b * BigInt(clamped)) / AMOUNT_SLIDER_STEPS_BI;
    setRedeemInput(formatAmountForInput(amount, redeemInputDecimals));
  }

  function applyDepositPercent(pct: 25 | 50 | 75 | "max") {
    const b = depositBalanceWei;
    if (b === undefined || b <= ZERO) return;
    const amount = pct === "max" ? b : (b * BigInt(pct)) / 100n;
    setDepositInput(formatAmountForInput(amount, depositInputDecimals));
    setLifiQuote(null);
    setQuoteError(null);
  }

  function applyRedeemPercent(pct: 25 | 50 | 75 | "max") {
    const b = redeemBalanceWei;
    if (b === undefined || b <= ZERO) return;
    const amount = pct === "max" ? b : (b * BigInt(pct)) / 100n;
    setRedeemInput(formatAmountForInput(amount, redeemInputDecimals));
  }

  // ---------- LiFi quote ----------
  const fetchLifiQuote = useCallback(async () => {
    if (depositAmount <= ZERO || !hasBaseDeployment || !address) return;
    if (!usdcAddress || evmNumericChainId === undefined) return;

    const fromAddress = address;
    const fromToken = usdcAddress;

    setQuotePending(true);
    setQuoteError(null);
    setLifiQuote(null);

    try {
      const vaultReceiverAddr = getAddress(address);

      const previewParams = new URLSearchParams({
        fromChain: String(sourceChainId),
        toChain: String(BASE_CHAIN_ID),
        fromToken,
        toToken: USDC_BASE,
        fromAmount: String(depositAmount),
        fromAddress,
        toAddress: fromAddress,
        slippage: "0.005",
        integrator: LIFI_INTEGRATOR,
      });
      const previewRes = await fetch(`${LIFI_API}/quote?${previewParams}`);
      if (!previewRes.ok) {
        const err = await previewRes.json().catch(() => ({}));
        throw new Error(err.message ?? `LiFi preview error ${previewRes.status}`);
      }
      const previewJson = (await previewRes.json()) as {
        estimate?: { toAmount?: string; toAmountMin?: string };
      };
      const previewDestMin = BigInt(
        previewJson.estimate?.toAmountMin ?? previewJson.estimate?.toAmount ?? "0"
      );
      if (previewDestMin <= ZERO) {
        throw new Error("LiFi returned no destination USDC for this route; try another amount.");
      }
      const vaultDepositAssets =
        previewDestMin > LIFI_USDC_DEST_BUFFER_UNITS
          ? previewDestMin - LIFI_USDC_DEST_BUFFER_UNITS
          : previewDestMin;

      const depositCalldata = encodeFunctionData({
        abi: liYieldVaultAbi,
        functionName: "deposit",
        args: [vaultDepositAssets, vaultReceiverAddr],
      });

      const ccBody = {
        fromChain: evmNumericChainId,
        toChain: BASE_CHAIN_ID,
        fromToken,
        toToken: USDC_BASE,
        fromAddress,
        fromAmount: String(depositAmount),
        contractCalls: [
          {
            fromAmount: String(vaultDepositAssets),
            fromTokenAddress: USDC_BASE,
            toTokenAddress: USDC_BASE,
            toContractAddress: VAULT_BASE_ADDRESS,
            toContractCallData: depositCalldata,
            toContractGasLimit: LIFI_DEST_VAULT_GAS_LIMIT,
          },
        ],
        slippage: 0.005,
        integrator: LIFI_INTEGRATOR,
      };

      const ccRes = await fetch(`${LIFI_API}/quote/contractCalls`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ccBody),
      });
      if (!ccRes.ok) {
        const err = await ccRes.json().catch(() => ({}));
        throw new Error(err.message ?? `LiFi contractCalls error ${ccRes.status}`);
      }
      const quote = (await ccRes.json()) as LifiQuote;
      const est = quote.estimate;
      if (est && (!est.toAmount || est.toAmount === "0")) {
        quote.estimate = {
          ...est,
          toAmount: String(vaultDepositAssets),
          feeCosts: est.feeCosts ?? [],
          executionDuration: est.executionDuration ?? 0,
        };
      }
      setLifiQuote(quote);
    } catch (err: unknown) {
      setQuoteError(err instanceof Error ? err.message : "Failed to get quote");
    } finally {
      setQuotePending(false);
    }
  }, [address, usdcAddress, depositAmount, sourceChainId, evmNumericChainId]);

  // ---------- Combined deposit handler ----------
  async function handleDeposit() {
    if (depositAmount <= ZERO || !address) return;

    setVaultActionError(null);
    try {
      if (!hasBaseDeployment && hasDemoDeployment) {
        const rpcChainId = await getLocalRpcChainId();
        if (rpcChainId === null) return;
        if (connectedChainId !== rpcChainId) {
          await switchChainAsync({ chainId: rpcChainId });
        }
        const demoAllowanceOnChain = await readContract(wagmiConfig, {
          ...contracts.mockErc20,
          functionName: "allowance",
          args: [address, contracts.vault.address],
          chainId: rpcChainId,
        });
        if (demoAllowanceOnChain < depositAmount) {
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
          args: [depositAmount, address!],
          chainId: rpcChainId,
        });
        setLocalHash(depositHash);
        const depReceipt = await waitForTransactionReceipt(wagmiConfig, {
          hash: depositHash,
          chainId: rpcChainId,
        });
        if (depReceipt.status !== "success") {
          throw new Error("Demo deposit reverted on-chain — see tx on your explorer.");
        }
      } else if (isBase) {
        // Base direct deposit
        if (connectedChainId !== BASE_CHAIN_ID) {
          await switchChainAsync({ chainId: BASE_CHAIN_ID });
        }
        const usdcAllowance = await readContract(wagmiConfig, {
          address: USDC_BASE,
          abi: erc20Abi,
          functionName: "allowance",
          args: [address, VAULT_BASE_ADDRESS],
          chainId: BASE_CHAIN_ID,
        });
        if (usdcAllowance < depositAmount) {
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
          args: [depositAmount, getAddress(address)],
          chainId: BASE_CHAIN_ID,
        });
        setLocalHash(depositHash);
        const depReceipt = await waitForTransactionReceipt(wagmiConfig, {
          hash: depositHash,
          chainId: BASE_CHAIN_ID,
        });
        if (depReceipt.status !== "success") {
          throw new Error(
            "Deposit reverted on-chain (USDC was not moved). Open the tx on BaseScan and check Internal Tx / Logs."
          );
        }
      } else {
        // Cross-chain EVM via LiFi
        if (!lifiQuote || !usdcAddress || !lifiQuote.transactionRequest.to) return;
        const lifiSpender = lifiErc20Spender;
        if (!lifiSpender) return;
        if (connectedChainId !== evmNumericChainId) {
          await switchChainAsync({ chainId: evmNumericChainId! });
        }
        const bridgeAllowance = await readContract(wagmiConfig, {
          address: usdcAddress,
          abi: erc20Abi,
          functionName: "allowance",
          args: [address, lifiSpender],
          chainId: evmNumericChainId,
        });
        if (bridgeAllowance < depositAmount) {
          setDepositStep("approving");
          const approveHash = await writeContractAsync({
            address: usdcAddress,
            abi: erc20Abi,
            functionName: "approve",
            args: [lifiSpender, maxUint256],
            chainId: evmNumericChainId,
          });
          setLocalHash(approveHash);
          await waitForTransactionReceipt(wagmiConfig, {
            hash: approveHash,
            chainId: evmNumericChainId,
          });
        }
        setDepositStep("bridging");
        const tx = lifiQuote.transactionRequest;
        const bridgeHash = await sendTransactionAsync({
          to: tx.to as Address,
          data: tx.data as `0x${string}`,
          value: BigInt(tx.value ?? "0"),
          chainId: evmNumericChainId,
          // LiFi often returns a very padded `gasLimit`. Passing it makes wallets require
          // balance >= gasLimit * maxFeePerGas + value, which triggers false "insufficient funds"
          // on L2s (e.g. Arbitrum) even when actual gas is far lower. Let the wallet/RPC estimate.
        });
        setLocalHash(bridgeHash);
        const bridgeReceipt = await waitForTransactionReceipt(wagmiConfig, {
          hash: bridgeHash,
          chainId: evmNumericChainId,
        });
        if (bridgeReceipt.status !== "success") {
          throw new Error("Bridge transaction reverted — USDC was not sent. Check the tx on your source-chain explorer.");
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Deposit failed";
      setVaultActionError(message);
      console.error("[VaultPanel] handleDeposit", err);
    } finally {
      setDepositStep("idle");
    }
  }

  async function redeem() {
    if (!address || redeemAmount <= ZERO) return;
    setVaultActionError(null);
    try {
      if (connectedChainId !== BASE_CHAIN_ID) {
        await switchChainAsync({ chainId: BASE_CHAIN_ID });
      }
      const shouldQueue =
        (maxRedeemShares !== undefined && redeemAmount > maxRedeemShares) ||
        (vaultIdleAssets !== undefined &&
          (await readContract(wagmiConfig, {
            address: VAULT_BASE_ADDRESS,
            abi: liYieldVaultAbi,
            functionName: "previewRedeem",
            args: [redeemAmount],
            chainId: BASE_CHAIN_ID,
          }).catch(() => ZERO)) > vaultIdleAssets);

      setLastRedeemKind(shouldQueue ? "requestRedeem" : "redeem");
      const hash = shouldQueue
        ? await writeContractAsync({
            address: VAULT_BASE_ADDRESS,
            abi: liYieldVaultAbi,
            functionName: "requestRedeem",
            args: [redeemAmount, address],
            chainId: BASE_CHAIN_ID,
          })
        : await writeContractAsync({
            address: VAULT_BASE_ADDRESS,
            abi: liYieldVaultAbi,
            functionName: "redeem",
            args: [redeemAmount, address, address],
            chainId: BASE_CHAIN_ID,
          });
      setLocalHash(hash);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Redeem failed";
      setVaultActionError(message);
      console.error("[VaultPanel] redeem", err);
      setLastRedeemKind(null);
    }
  }

  const depositButtonLabel = () => {
    if (depositStep === "approving") return t("vault_btn_approving");
    if (depositStep === "depositing") return t("vault_btn_depositing");
    if (depositStep === "bridging") return t("vault_btn_bridging");
    if (isLocalDemo) return t("vault_btn_demo");
    if (isBase) return t("vault_btn_deposit");
    return t("vault_btn_bridgeDeposit");
  };

  const depositDisabled =
    !isConnected ||
    !address ||
    depositAmount <= ZERO ||
    isPending ||
    (!isLocalDemo && !hasBaseDeployment) ||
    (isLocalDemo && localAnvilChainId == null) ||
    (!isBase && !isLocalDemo && !evmSourceReady);

  const statusText = (() => {
    if (!isConnected) return t("status_connect");
    if (vaultActionError) return vaultActionError;
    if (receipt.isLoading) return t("status_pending");
    if (receipt.isSuccess && txHash) return t("status_confirmed", { hash: txHash });
    if (writeError) return writeError.message;
    return address ? t("status_wallet", { address }) : "";
  })();

  const estimatedMinutes = lifiQuote
    ? Math.ceil(lifiQuote.estimate.executionDuration / 60)
    : null;

  const sourceName = isLocalDemo
    ? t("source_chain", { id: localAnvilChainId ?? localChainId })
    : !hasMounted || !isConnected
      ? t("source_evm")
      : selectedChain?.name ?? t("source_chain", { id: connectedChainId ?? 0 });
  const chainSelectLocked = isPending;

  const isCrossChainDeposit = !isLocalDemo && !isBase;

  const bridgeConfirmAmountText = lifiQuote
    ? formatUsdc(BigInt(lifiQuote.estimate.toAmount))
    : "—";

  function openBridgeModal() {
    setBridgeConfirmOpen(true);
    setLifiQuote(null);
    setQuoteError(null);
  }

  function closeBridgeModal() {
    setBridgeConfirmOpen(false);
    setLifiQuote(null);
    setQuoteError(null);
  }

  function onDepositButtonClick() {
    if (depositDisabled) return;
    if (isCrossChainDeposit && depositStep === "idle") {
      openBridgeModal();
      return;
    }
    void handleDeposit();
  }

  function confirmBridgeDeposit() {
    if (!lifiQuote || quotePending || quoteError) return;
    setBridgeConfirmOpen(false);
    void handleDeposit();
  }

  useEffect(() => {
    if (!bridgeConfirmOpen || !isCrossChainDeposit) return;
    if (depositAmount <= ZERO || !address || !hasBaseDeployment) return;
    if (!evmSourceReady) return;
    void fetchLifiQuote();
  }, [bridgeConfirmOpen, isCrossChainDeposit, depositAmount, address, evmSourceReady, fetchLifiQuote]);

  useEffect(() => {
    if (!bridgeConfirmOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setBridgeConfirmOpen(false);
      setLifiQuote(null);
      setQuoteError(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bridgeConfirmOpen]);

  return (
    <>
    <div className="glass rounded-2xl p-5">
      <div className="text-lg font-semibold text-white">{t("vault_title")}</div>
      <div className="mt-2 text-sm text-white/60">{t("vault_subtitle")}</div>

      {/* Balances row */}
      <div className="mt-5 grid gap-3 md:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">{t("vault_usdcBal", { name: sourceName })}</div>
          <div className="mt-2 text-xl font-semibold text-white">
            {isLocalDemo
              ? formatToken(demoTokenBalance, depositInputDecimals)
              : isBase
              ? formatUsdc(baseUsdcBalance)
              : crossChainUsdcBalancePending
                ? "…"
                : formatUsdc(crossChainUsdcBalance)}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">{t("vault_shareBal")}</div>
          <div className="mt-2 text-xl font-semibold text-white">
            {isLocalDemo
              ? formatToken(demoVaultShareBalance, redeemInputDecimals, 4)
              : formatShares(liYieldBalance)}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="text-xs text-white/50">{t("vault_assets")}</div>
          <div className="mt-2 text-xl font-semibold text-white">
            {isLocalDemo
              ? formatToken(demoVaultAssets, depositInputDecimals)
              : formatUsdc(vaultIdleAssets)}
          </div>
        </div>
      </div>

      {/* Executor on-chain holdings — shown immediately after deposit tx confirms (no indexer delay) */}
      {hasBaseDeployment && executorAddress && executorHoldings !== null && executorHoldings > 0n && (
        <div className="mt-3 rounded-2xl border border-emerald-400/20 bg-emerald-400/10 p-4">
          <div className="text-xs text-emerald-200/70">Executor Holdings (on-chain, live)</div>
          <div className="mt-2 text-xl font-semibold text-emerald-100">
            {executorHoldings.toString()} receipt token units
          </div>
          <div className="mt-1 text-xs text-emerald-200/50">
            Balance of executor{" "}
            <code className="font-mono">{executorAddress}</code> across all yield targets
          </div>
        </div>
      )}

      {/* Warning if vault not deployed */}
      {!hasBaseDeployment && !isLocalDemo && (
        <div className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          {t("vault_notDeployed")}
        </div>
      )}

      {/* Local demo banner */}
      {isLocalDemo && (
        <div className="mt-4 rounded-2xl border border-sky-400/20 bg-sky-400/10 px-4 py-3 text-sm text-sky-100">
          {t("vault_demoBanner")}
        </div>
      )}

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        {/* ---- Deposit panel ---- */}
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">{t("vault_depositCard")}</div>

          {!isLocalDemo && (
            <div className="mt-3 space-y-2">
              <label className="text-xs text-white/50">{t("vault_source")}</label>
              {!isConnected ? (
                <p className="text-xs text-white/45 leading-relaxed">{t("vault_hint_connectEvm")}</p>
              ) : !isSupportedEvmUsdcSource(connectedChainId) ? (
                <p className="text-xs text-amber-200/90 leading-relaxed">{t("vault_hint_unsupported")}</p>
              ) : (
                <p className="text-xs text-white/45 leading-relaxed">
                  {t("vault_hint_evmOkPrefix")}
                  <span className="font-medium text-white/80">{selectedChain?.name}</span>
                  {t("vault_hint_evmOkSuffix")}
                </p>
              )}
            </div>
          )}

          <div className="mt-3 grid grid-cols-4 gap-2">
            {([25, 50, 75] as const).map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={depositSliderDisabled}
                onClick={() => applyDepositPercent(pct)}
                className="w-full rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-center text-xs font-medium text-white/80 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {pct}%
              </button>
            ))}
            <button
              type="button"
              disabled={depositSliderDisabled}
              onClick={() => applyDepositPercent("max")}
              className="w-full rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-center text-xs font-medium text-white/80 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t("vault_max")}
            </button>
          </div>
          <div className="mt-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs text-white/50">{t("vault_size")}</label>
              <span className="text-xs tabular-nums text-white/45">
                {depositSliderDisabled ? "—" : `${(depositSliderValue / 10).toFixed(1)}%`}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={AMOUNT_SLIDER_STEPS}
              step={1}
              value={depositSliderDisabled ? 0 : depositSliderValue}
              disabled={depositSliderDisabled}
              onChange={(e) => applyDepositSlider(Number(e.target.value))}
              aria-label={t("vault_depositSizeAria")}
              className="mt-2 h-2 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-fuchsia-400 disabled:cursor-not-allowed disabled:opacity-40 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-fuchsia-400 [&::-webkit-slider-thumb]:shadow [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:cursor-grab [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-fuchsia-400"
            />
          </div>
          <input
            value={depositInput}
            disabled={chainSelectLocked}
            onChange={(e) => {
              setDepositInput(e.target.value);
              setLifiQuote(null);
              setQuoteError(null);
            }}
            className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none disabled:cursor-not-allowed disabled:opacity-50"
            placeholder="0"
            inputMode="decimal"
          />

          {/* Single deposit button */}
          <div className="mt-3">
            <button
              type="button"
              disabled={depositDisabled}
              onClick={onDepositButtonClick}
              className="w-full rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {depositButtonLabel()}
            </button>
          </div>
        </div>

        {/* ---- Redeem panel ---- */}
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-sm font-medium text-white">{t("vault_redeemCard")}</div>
          <div className="mt-1 text-xs text-white/40">{t("vault_redeemSub")}</div>
          {isConnected && hasBaseDeployment && maxRedeemShares !== undefined ? (
            <div className="mt-2 text-xs text-white/50">
              {t("vault_redeemHint_max")}{" "}
              <span className="font-mono tabular-nums text-white/70">
                {formatShares(maxRedeemShares)}
              </span>
            </div>
          ) : null}
          <div className="mt-3 grid grid-cols-4 gap-2">
            {([25, 50, 75] as const).map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={redeemSliderDisabled}
                onClick={() => applyRedeemPercent(pct)}
                className="w-full rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-center text-xs font-medium text-white/80 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {pct}%
              </button>
            ))}
            <button
              type="button"
              disabled={redeemSliderDisabled}
              onClick={() => applyRedeemPercent("max")}
              className="w-full rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-center text-xs font-medium text-white/80 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t("vault_max")}
            </button>
          </div>
          <div className="mt-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs text-white/50">{t("vault_size")}</label>
              <span className="text-xs tabular-nums text-white/45">
                {redeemSliderDisabled ? "—" : `${(redeemSliderValue / 10).toFixed(1)}%`}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={AMOUNT_SLIDER_STEPS}
              step={1}
              value={redeemSliderDisabled ? 0 : redeemSliderValue}
              disabled={redeemSliderDisabled}
              onChange={(e) => applyRedeemSlider(Number(e.target.value))}
              aria-label={t("vault_redeemSizeAria")}
              className="mt-2 h-2 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-fuchsia-400 disabled:cursor-not-allowed disabled:opacity-40 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-fuchsia-400 [&::-webkit-slider-thumb]:shadow [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:cursor-grab [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-fuchsia-400"
            />
          </div>
          <input
            value={redeemInput}
            disabled={isPending}
            onChange={(e) => setRedeemInput(e.target.value)}
            className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none disabled:cursor-not-allowed disabled:opacity-50"
            placeholder="0"
            inputMode="decimal"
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
                    const hash = await writeContractAsync({
                      ...contracts.vault,
                      functionName: "redeem",
                      args: [redeemAmount, address, address],
                      chainId: rpcChainId,
                    });
                    setLocalHash(hash);
                  }
                : redeem
            }
            className="mt-3 w-full rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {willQueueRedeem ? t("vault_redeemBtn_queue") : t("vault_redeemBtn")}
          </button>
        </div>
      </div>

      <div className="mt-4 truncate text-xs text-white/45">{statusText}</div>
    </div>

    {bridgeConfirmOpen ? (
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
        <button
          type="button"
          className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          aria-label={t("vault_modalCloseBackdrop")}
          onClick={closeBridgeModal}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="bridge-confirm-title"
          className="relative z-10 w-full max-w-md rounded-2xl border border-white/15 bg-zinc-950/95 p-6 shadow-2xl ring-1 ring-white/10"
        >
          <h2 id="bridge-confirm-title" className="text-lg font-semibold text-white">
            {t("vault_bridgeConfirmTitle")}
          </h2>

          {quotePending || (!lifiQuote && !quoteError) ? (
            <p className="mt-4 text-sm text-white/70">{t("vault_fetchingQuote")}</p>
          ) : quoteError ? (
            <div className="mt-4 space-y-3">
              <div className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-300">{quoteError}</div>
              <button
                type="button"
                onClick={() => void fetchLifiQuote()}
                className="w-full rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/10 hover:bg-white/15"
              >
                {t("vault_quoteRetry")}
              </button>
            </div>
          ) : lifiQuote ? (
            <>
              <div className="mt-4 space-y-1 rounded-xl bg-white/5 px-3 py-2 text-xs text-white/70">
                <div className="flex justify-between">
                  <span>{t("vault_youReceive")}</span>
                  <span className="font-medium text-white">
                    {formatUsdc(BigInt(lifiQuote.estimate.toAmount))}
                  </span>
                </div>
                {lifiQuote.estimate.feeCosts.map((fee, i) => (
                  <div key={i} className="flex justify-between">
                    <span>{t("vault_bridgeFee")}</span>
                    <span>
                      {Number(formatUnits(BigInt(fee.amount), fee.token.decimals)).toFixed(4)}{" "}
                      {fee.token.symbol}
                    </span>
                  </div>
                ))}
                {estimatedMinutes !== null && (
                  <div className="flex justify-between">
                    <span>{t("vault_estTime")}</span>
                    <span>{t("vault_estMin", { n: estimatedMinutes })}</span>
                  </div>
                )}
              </div>
              <p className="mt-3 text-sm leading-relaxed text-white/70">
                {t("vault_bridgeConfirmBody", { amount: bridgeConfirmAmountText })}
              </p>
            </>
          ) : null}

          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={closeBridgeModal}
              className="rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-white/85 hover:bg-white/10"
            >
              {t("vault_bridgeConfirmCancel")}
            </button>
            <button
              type="button"
              disabled={!lifiQuote || quotePending || Boolean(quoteError)}
              onClick={confirmBridgeDeposit}
              className="rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t("vault_bridgeConfirmOk")}
            </button>
          </div>
        </div>
      </div>
    ) : null}
    </>
  );
}

import { createWalletClient, defineChain, getAddress, http, keccak256, toBytes, type Hex } from "viem";
import { nonceManager, privateKeyToAccount } from "viem/accounts";

import { rpcUrlForChain, serverConfig } from "../config.js";
import { loadKeeperDeployment, publicClient as sharedPublicClient, targetIdHex, vaultAddress, vaultChainId } from "../keeper/onchain.js";
import type { PositionValueReport, SettlementReport, TargetValueReport } from "./reporter.js";

const vaultOracleAbi = [
  {
    type: "function",
    name: "reportPositionValue",
    stateMutability: "nonpayable",
    inputs: [
      { name: "positionId", type: "uint256" },
      { name: "newValue", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "reportTargetValue",
    stateMutability: "nonpayable",
    inputs: [
      { name: "targetId", type: "bytes32" },
      { name: "newValue", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

const settlementIndexAbi = [
  {
    type: "function",
    name: "setSettlement",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "realizedRateBps", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

const yieldSwapMarketOracleAbi = [
  {
    type: "function",
    name: "updateMarkRate",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "markRateBps", type: "int256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "updateCollateralPriceUsd",
    stateMutability: "nonpayable",
    inputs: [{ name: "collateralPriceUsd", type: "uint256" }],
    outputs: [],
  },
] as const;

const walletClients = new Map<number, ReturnType<typeof createWalletClient>>();

function chainForId(chainId: number) {
  return defineChain({
    id: chainId,
    name: `liyield-${chainId}`,
    nativeCurrency: {
      name: "Ether",
      symbol: "ETH",
      decimals: 18,
    },
    rpcUrls: {
      default: {
        http: [rpcUrlForChain(chainId)],
      },
    },
  });
}

export function oracleAccount() {
  const sourcePk = serverConfig.oraclePrivateKey || serverConfig.keeperPrivateKey;
  if (!sourcePk) {
    throw new Error("LIYIELD_ORACLE_PRIVATE_KEY is not configured");
  }
  const pk = sourcePk.startsWith("0x") ? (sourcePk as Hex) : (`0x${sourcePk}` as Hex);
  return privateKeyToAccount(pk, { nonceManager });
}

function walletClient(chainId: number) {
  const cached = walletClients.get(chainId);
  if (cached) return cached;
  const client = createWalletClient({
    account: oracleAccount(),
    chain: chainForId(chainId),
    transport: http(rpcUrlForChain(chainId)),
  });
  walletClients.set(chainId, client);
  return client;
}

export function oraclePortfolioOwner(): string {
  return serverConfig.oraclePortfolioOwner || oracleAccount().address;
}

function settlementIndexAddress() {
  return getAddress(loadKeeperDeployment().settlementIndex);
}

function yieldSwapMarketAddress() {
  return getAddress(loadKeeperDeployment().yieldSwapMarket);
}

function asTermId(termId: string): Hex {
  return /^0x[0-9a-fA-F]{64}$/.test(termId) ? (termId as Hex) : keccak256(toBytes(termId));
}

export async function reportPositionValueOnchain(report: PositionValueReport): Promise<{ txHash: string }> {
  const chainId = vaultChainId();
  const sendTransaction = walletClient(chainId).writeContract as (input: {
    address: `0x${string}`;
    abi: typeof vaultOracleAbi;
    functionName: "reportPositionValue";
    args: [bigint, bigint];
    account: ReturnType<typeof oracleAccount>;
    chain: ReturnType<typeof chainForId>;
  }) => Promise<Hex>;

  const hash = await sendTransaction({
    address: vaultAddress(),
    abi: vaultOracleAbi,
    functionName: "reportPositionValue",
    args: [BigInt(report.positionId), BigInt(report.value)],
    account: oracleAccount(),
    chain: chainForId(chainId),
  });
  await sharedPublicClient(chainId).waitForTransactionReceipt({ hash });
  return { txHash: hash };
}

export async function reportTargetValueOnchain(report: TargetValueReport): Promise<{ txHash: string }> {
  const chainId = vaultChainId();
  const sendTransaction = walletClient(chainId).writeContract as (input: {
    address: `0x${string}`;
    abi: typeof vaultOracleAbi;
    functionName: "reportTargetValue";
    args: [Hex, bigint];
    account: ReturnType<typeof oracleAccount>;
    chain: ReturnType<typeof chainForId>;
  }) => Promise<Hex>;

  const hash = await sendTransaction({
    address: vaultAddress(),
    abi: vaultOracleAbi,
    functionName: "reportTargetValue",
    args: [targetIdHex(report.targetId), BigInt(report.value)],
    account: oracleAccount(),
    chain: chainForId(chainId),
  });
  await sharedPublicClient(chainId).waitForTransactionReceipt({ hash });
  return { txHash: hash };
}

export async function publishSettlementOnchain(report: SettlementReport): Promise<{ txHash: string }> {
  const chainId = vaultChainId();
  const sendTransaction = walletClient(chainId).writeContract as (input: {
    address: `0x${string}`;
    abi: typeof settlementIndexAbi;
    functionName: "setSettlement";
    args: [Hex, bigint];
    account: ReturnType<typeof oracleAccount>;
    chain: ReturnType<typeof chainForId>;
  }) => Promise<Hex>;

  const hash = await sendTransaction({
    address: settlementIndexAddress(),
    abi: settlementIndexAbi,
    functionName: "setSettlement",
    args: [asTermId(report.termId), BigInt(report.realizedRateBps)],
    account: oracleAccount(),
    chain: chainForId(chainId),
  });
  await sharedPublicClient(chainId).waitForTransactionReceipt({ hash });
  return { txHash: hash };
}

export async function updateMarketMarkRateOnchain(input: {
  termId: string;
  markRateBps: number;
}): Promise<{ txHash: string }> {
  const chainId = vaultChainId();
  const sendTransaction = walletClient(chainId).writeContract as (input: {
    address: `0x${string}`;
    abi: typeof yieldSwapMarketOracleAbi;
    functionName: "updateMarkRate";
    args: [Hex, bigint];
    account: ReturnType<typeof oracleAccount>;
    chain: ReturnType<typeof chainForId>;
  }) => Promise<Hex>;

  const hash = await sendTransaction({
    address: yieldSwapMarketAddress(),
    abi: yieldSwapMarketOracleAbi,
    functionName: "updateMarkRate",
    args: [asTermId(input.termId), BigInt(input.markRateBps)],
    account: oracleAccount(),
    chain: chainForId(chainId),
  });
  await sharedPublicClient(chainId).waitForTransactionReceipt({ hash });
  return { txHash: hash };
}

export async function updateCollateralPriceUsdOnchain(input: {
  collateralPriceUsdAtomic: bigint;
}): Promise<{ txHash: string }> {
  const chainId = vaultChainId();
  const sendTransaction = walletClient(chainId).writeContract as (input: {
    address: `0x${string}`;
    abi: typeof yieldSwapMarketOracleAbi;
    functionName: "updateCollateralPriceUsd";
    args: [bigint];
    account: ReturnType<typeof oracleAccount>;
    chain: ReturnType<typeof chainForId>;
  }) => Promise<Hex>;

  const hash = await sendTransaction({
    address: yieldSwapMarketAddress(),
    abi: yieldSwapMarketOracleAbi,
    functionName: "updateCollateralPriceUsd",
    args: [input.collateralPriceUsdAtomic],
    account: oracleAccount(),
    chain: chainForId(chainId),
  });
  await sharedPublicClient(chainId).waitForTransactionReceipt({ hash });
  return { txHash: hash };
}

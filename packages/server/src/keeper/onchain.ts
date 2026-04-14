import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import {
  createPublicClient,
  createWalletClient,
  erc20Abi,
  getAddress,
  http,
  keccak256,
  maxUint256,
  toBytes,
  webSocket,
  type Address,
  type Hex,
  type Transport,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { rpcUrlForChain, serverConfig } from "../config.js";
import type { EarnPortfolioPosition } from "../types.js";
import { defineLocalChain } from "./chain.js";

export type KeeperDeployment = {
  chainId: number;
  deployer: string;
  demoUser?: string;
  termLabel?: string;
  termId?: Hex;
  /** Vault underlying asset; for Base deployments this matches `usdc`. */
  mockErc20: string;
  usdc?: string;
  vault: string;
  settlementIndex: string;
  yieldSwapMarket: string;
};

type ExecutorDeployment = {
  chainId?: number;
  executor: string;
  vault?: string;
};

export type VaultManagedPosition = {
  positionId: bigint;
  targetId: Hex;
  destinationChainId: bigint;
  executor: Address;
  externalPositionId: Hex;
  principalAssets: bigint;
  reportedValue: bigint;
  openedAt: bigint;
  lastUpdated: bigint;
  status: number;
};

export type YieldSwapPositionSnapshot = {
  positionId: bigint;
  owner: Address;
  termId: Hex;
  side: number;
  collateralAmount: bigint;
  notional: bigint;
  fixedRateBps: bigint;
  settled: boolean;
};

type ManagedPositionRecordObject = {
  targetId: Hex;
  destinationChainId: bigint;
  executor: Address;
  externalPositionId: Hex;
  principalAssets: bigint;
  reportedValue: bigint;
  openedAt: bigint;
  lastUpdated: bigint;
  status: number | bigint;
};

const vaultKeeperAbi = [
  {
    type: "function",
    name: "asset",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "availableIdleAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approvedTreasuryRecipients",
    stateMutability: "view",
    inputs: [{ name: "recipient", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "setTreasuryRecipient",
    stateMutability: "nonpayable",
    inputs: [
      { name: "recipient", type: "address" },
      { name: "approved", type: "bool" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "nextManagedPositionId",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "deployToTargetWithPosition",
    stateMutability: "nonpayable",
    inputs: [
      { name: "targetId", type: "bytes32" },
      { name: "recipient", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "destinationChainId", type: "uint256" },
      { name: "externalPositionId", type: "bytes32" },
    ],
    outputs: [{ name: "positionId", type: "uint256" }],
  },
  {
    type: "function",
    name: "deployToTargetWithPositionAndExecute",
    stateMutability: "payable",
    inputs: [
      { name: "targetId", type: "bytes32" },
      { name: "recipient", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "destinationChainId", type: "uint256" },
      { name: "externalPositionId", type: "bytes32" },
      { name: "lifiCalldata", type: "bytes" },
    ],
    outputs: [{ name: "positionId", type: "uint256" }],
  },
  {
    type: "function",
    name: "getTargetManagedPositionIds",
    stateMutability: "view",
    inputs: [{ name: "targetId", type: "bytes32" }],
    outputs: [{ name: "", type: "uint256[]" }],
  },
  {
    type: "function",
    name: "managedPositions",
    stateMutability: "view",
    inputs: [{ name: "positionId", type: "uint256" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "targetId", type: "bytes32" },
          { name: "destinationChainId", type: "uint256" },
          { name: "executor", type: "address" },
          { name: "externalPositionId", type: "bytes32" },
          { name: "principalAssets", type: "uint256" },
          { name: "reportedValue", type: "uint256" },
          { name: "openedAt", type: "uint256" },
          { name: "lastUpdated", type: "uint256" },
          { name: "status", type: "uint8" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "recordPositionDivestment",
    stateMutability: "nonpayable",
    inputs: [
      { name: "positionId", type: "uint256" },
      { name: "valueReduction", type: "uint256" },
      { name: "closePosition", type: "bool" },
    ],
    outputs: [],
  },
] as const;

const yieldSwapMarketKeeperAbi = [
  {
    type: "function",
    name: "nextPositionId",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "positions",
    stateMutability: "view",
    inputs: [{ name: "positionId", type: "uint256" }],
    outputs: [
      { name: "owner", type: "address" },
      { name: "termId", type: "bytes32" },
      { name: "side", type: "uint8" },
      { name: "collateralAmount", type: "uint256" },
      { name: "notional", type: "uint256" },
      { name: "fixedRateBps", type: "uint256" },
      { name: "settled", type: "bool" },
    ],
  },
  {
    type: "function",
    name: "settlePosition",
    stateMutability: "nonpayable",
    inputs: [{ name: "positionId", type: "uint256" }],
    outputs: [],
  },
] as const;

const publicClients = new Map<number, ReturnType<typeof createPublicClient>>();
const walletClients = new Map<number, ReturnType<typeof createWalletClient>>();
let deploymentCache: KeeperDeployment | null = null;
let executorDeploymentCache: ExecutorDeployment | null = null;

/** Supports `http(s)://` and `ws(s)://` RPC URLs (e.g. drpc WebSocket on Base). */
export function transportFromRpcUrl(url: string): Transport {
  const u = url.trim();
  if (u.startsWith("wss://") || u.startsWith("ws://")) {
    return webSocket(u);
  }
  return http(u);
}

export function chainForId(chainId: number) {
  return defineLocalChain(chainId, rpcUrlForChain(chainId));
}

/** Resolved path to the keeper deployment JSON (for logs / tooling). */
export function getKeeperDeploymentPath(): string {
  if (isAbsolute(serverConfig.keeperDeploymentFile)) {
    return serverConfig.keeperDeploymentFile;
  }

  const cwdCandidate = join(process.cwd(), serverConfig.keeperDeploymentFile);
  if (existsSync(cwdCandidate)) {
    return cwdCandidate;
  }

  const repoRootCandidate = join(process.cwd(), "..", "..", serverConfig.keeperDeploymentFile);
  if (existsSync(repoRootCandidate)) {
    return repoRootCandidate;
  }

  return cwdCandidate;
}

function deploymentPath(): string {
  return getKeeperDeploymentPath();
}

export function loadKeeperDeployment(): KeeperDeployment {
  if (deploymentCache) return deploymentCache;
  const raw = readFileSync(deploymentPath(), "utf8");
  deploymentCache = JSON.parse(raw) as KeeperDeployment;
  return deploymentCache;
}

function executorDeploymentPath(): string {
  const configured = process.env.LIYIELD_EXECUTOR_DEPLOYMENT_FILE?.trim();
  if (configured) {
    if (isAbsolute(configured)) return configured;
    return join(process.cwd(), configured);
  }

  const candidates = [
    join(process.cwd(), "packages", "contracts", "deployments", "executor.json"),
    join(process.cwd(), "..", "..", "packages", "contracts", "deployments", "executor.json"),
    join(process.cwd(), "apps", "web", "src", "lib", "generated", "executor.json"),
    join(process.cwd(), "..", "..", "apps", "web", "src", "lib", "generated", "executor.json"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0];
}

export function loadExecutorDeployment(): ExecutorDeployment | null {
  if (executorDeploymentCache) return executorDeploymentCache;
  const p = executorDeploymentPath();
  if (!existsSync(p)) return null;
  try {
    const raw = readFileSync(p, "utf8");
    executorDeploymentCache = JSON.parse(raw) as ExecutorDeployment;
    return executorDeploymentCache;
  } catch {
    return null;
  }
}

export function keeperAccount() {
  if (!serverConfig.keeperPrivateKey) {
    throw new Error("LIYIELD_KEEPER_PRIVATE_KEY is not configured");
  }
  const pk = serverConfig.keeperPrivateKey.startsWith("0x")
    ? (serverConfig.keeperPrivateKey as Hex)
    : (`0x${serverConfig.keeperPrivateKey}` as Hex);
  // No viem nonceManager: Bloxroute and some RPCs reject "gapped-nonce" sends when
  // local nonce gets ahead of chain after a failed eth_sendRawTransaction.
  return privateKeyToAccount(pk);
}

export function keeperExecutorAddress(): Address {
  if (serverConfig.keeperExecutorAddress) {
    return getAddress(serverConfig.keeperExecutorAddress);
  }
  const dep = loadExecutorDeployment();
  if (dep?.executor) {
    return getAddress(dep.executor);
  }
  return keeperAccount().address;
}

export function vaultChainId(): number {
  return loadKeeperDeployment().chainId;
}

export function vaultAddress(): Address {
  return getAddress(loadKeeperDeployment().vault);
}

export function yieldSwapMarketAddress(): Address {
  return getAddress(loadKeeperDeployment().yieldSwapMarket);
}

export function vaultAssetAddress(): Promise<Address> {
  const client = publicClient(vaultChainId());
  return client.readContract({
    address: vaultAddress(),
    abi: vaultKeeperAbi,
    functionName: "asset",
  }) as Promise<Address>;
}

export async function readVaultAssetDecimals(): Promise<number> {
  return (await publicClient(vaultChainId()).readContract({
    address: await vaultAssetAddress(),
    abi: erc20Abi,
    functionName: "decimals",
  })) as number;
}

export async function readVaultShareDecimals(): Promise<number> {
  return (await publicClient(vaultChainId()).readContract({
    address: vaultAddress(),
    abi: erc20Abi,
    functionName: "decimals",
  })) as number;
}

export async function readVaultTotalShares(): Promise<bigint> {
  return (await publicClient(vaultChainId()).readContract({
    address: vaultAddress(),
    abi: erc20Abi,
    functionName: "totalSupply",
  })) as bigint;
}

export async function readTokenBalanceOnchain(
  chainId: number,
  tokenAddress: string,
  holderAddress: string
): Promise<bigint | null> {
  try {
    return (await publicClient(chainId).readContract({
      address: getAddress(tokenAddress),
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [getAddress(holderAddress)],
    })) as bigint;
  } catch {
    return null;
  }
}

export function publicClient(chainId: number) {
  const cached = publicClients.get(chainId);
  if (cached) return cached;
  const client = createPublicClient({
    chain: chainForId(chainId),
    transport: transportFromRpcUrl(rpcUrlForChain(chainId)),
  });
  publicClients.set(chainId, client);
  return client;
}

export function walletClient(chainId: number) {
  const cached = walletClients.get(chainId);
  if (cached) return cached;
  const client = createWalletClient({
    account: keeperAccount(),
    chain: chainForId(chainId),
    transport: transportFromRpcUrl(rpcUrlForChain(chainId)),
  });
  walletClients.set(chainId, client);
  return client;
}

export function targetIdHex(targetId: string): Hex {
  return keccak256(toBytes(targetId));
}

export function externalPositionIdHex(value: string): Hex {
  if (value.startsWith("0x") && value.length === 66) {
    return value as Hex;
  }
  return keccak256(toBytes(value));
}

export async function readVaultInvestableAssets(): Promise<bigint> {
  return (await publicClient(vaultChainId()).readContract({
    address: vaultAddress(),
    abi: vaultKeeperAbi,
    functionName: "availableIdleAssets",
  })) as bigint;
}

export async function ensureTreasuryRecipientApproved(recipient: Address): Promise<void> {
  if (serverConfig.skipVaultTreasuryRecipientApproval) {
    return;
  }

  const chainId = vaultChainId();
  const vault = vaultAddress();
  const client = publicClient(chainId);
  const approved = (await client.readContract({
    address: vault,
    abi: vaultKeeperAbi,
    functionName: "approvedTreasuryRecipients",
    args: [recipient],
  })) as boolean;

  if (approved) return;

  console.info(
    `[keeper] treasury recipient not approved on-chain; sending setTreasuryRecipient vault=${vault} recipient=${recipient} chainId=${chainId}`,
  );

  const hash = await walletClient(chainId).writeContract({
    address: vault,
    abi: vaultKeeperAbi,
    functionName: "setTreasuryRecipient",
    args: [recipient, true],
    account: keeperAccount(),
    chain: chainForId(chainId),
  });
  await publicClient(chainId).waitForTransactionReceipt({ hash });
}

export async function registerVaultPositionOnchain(input: {
  targetId: string;
  recipientAddress: Address;
  amount: bigint;
  destinationChainId: number;
  externalPositionId: string;
}): Promise<{ positionId: string; txHash: Hex }> {
  const chainId = vaultChainId();
  const vault = vaultAddress();
  await ensureTreasuryRecipientApproved(input.recipientAddress);

  const nextId = (await publicClient(chainId).readContract({
    address: vault,
    abi: vaultKeeperAbi,
    functionName: "nextManagedPositionId",
  })) as bigint;

  const hash = await walletClient(chainId).writeContract({
    address: vault,
    abi: vaultKeeperAbi,
    functionName: "deployToTargetWithPosition",
    args: [
      targetIdHex(input.targetId),
      input.recipientAddress,
      input.amount,
      BigInt(input.destinationChainId),
      externalPositionIdHex(input.externalPositionId),
    ],
    account: keeperAccount(),
    chain: chainForId(chainId),
  });
  await publicClient(chainId).waitForTransactionReceipt({ hash });
  return {
    positionId: nextId.toString(),
    txHash: hash,
  };
}

/** One tx: vault bookkeeping + transfer to LiYieldExecutor + LI.FI (reverts together if routing fails). */
export async function registerVaultPositionWithLifiOnchain(input: {
  targetId: string;
  recipientAddress: Address;
  amount: bigint;
  destinationChainId: number;
  externalPositionId: string;
  lifiCalldata: Hex;
  /** Native ETH forwarded vault → executor → LI.FI (from quote `transactionRequest.value`). */
  value?: bigint;
}): Promise<{ positionId: string; txHash: Hex }> {
  const chainId = vaultChainId();
  const vault = vaultAddress();
  await ensureTreasuryRecipientApproved(input.recipientAddress);

  const nextId = (await publicClient(chainId).readContract({
    address: vault,
    abi: vaultKeeperAbi,
    functionName: "nextManagedPositionId",
  })) as bigint;

  const hash = await walletClient(chainId).writeContract({
    address: vault,
    abi: vaultKeeperAbi,
    functionName: "deployToTargetWithPositionAndExecute",
    args: [
      targetIdHex(input.targetId),
      input.recipientAddress,
      input.amount,
      BigInt(input.destinationChainId),
      externalPositionIdHex(input.externalPositionId),
      input.lifiCalldata,
    ],
    value: input.value,
    account: keeperAccount(),
    chain: chainForId(chainId),
  });
  await publicClient(chainId).waitForTransactionReceipt({ hash });
  return {
    positionId: nextId.toString(),
    txHash: hash,
  };
}

export async function readManagedPositionsByTarget(targetId: string): Promise<VaultManagedPosition[]> {
  const chainId = vaultChainId();
  const vault = vaultAddress();
  const client = publicClient(chainId);
  const positionIds = (await client.readContract({
    address: vault,
    abi: vaultKeeperAbi,
    functionName: "getTargetManagedPositionIds",
    args: [targetIdHex(targetId)],
  })) as bigint[];

  const positions = await Promise.all(
    positionIds.map(async (positionId) => {
      const record = (await client.readContract({
        address: vault,
        abi: vaultKeeperAbi,
        functionName: "managedPositions",
        args: [positionId],
      })) as
        | readonly [Hex, bigint, Address, Hex, bigint, bigint, bigint, bigint, number | bigint]
        | ManagedPositionRecordObject;
      const normalized: ManagedPositionRecordObject = Array.isArray(record)
        ? {
            targetId: record[0],
            destinationChainId: record[1],
            executor: record[2],
            externalPositionId: record[3],
            principalAssets: record[4],
            reportedValue: record[5],
            openedAt: record[6],
            lastUpdated: record[7],
            status: record[8],
          }
        : (record as ManagedPositionRecordObject);
      return {
        positionId,
        targetId: normalized.targetId,
        destinationChainId: normalized.destinationChainId,
        executor: normalized.executor,
        externalPositionId: normalized.externalPositionId,
        principalAssets: normalized.principalAssets,
        reportedValue: normalized.reportedValue,
        openedAt: normalized.openedAt,
        lastUpdated: normalized.lastUpdated,
        status: Number(normalized.status),
      } satisfies VaultManagedPosition;
    })
  );

  return positions.filter((position) => position.status === 1);
}

export async function recordPositionDivestmentsOnchain(
  reductions: Array<{ positionId: string; valueReduction: string; closePosition: boolean }>
): Promise<Hex[]> {
  const chainId = vaultChainId();
  const hashes: Hex[] = [];
  for (const reduction of reductions) {
    const hash = await walletClient(chainId).writeContract({
      address: vaultAddress(),
      abi: vaultKeeperAbi,
      functionName: "recordPositionDivestment",
      args: [BigInt(reduction.positionId), BigInt(reduction.valueReduction), reduction.closePosition],
      account: keeperAccount(),
      chain: chainForId(chainId),
    });
    await publicClient(chainId).waitForTransactionReceipt({ hash });
    hashes.push(hash);
  }
  return hashes;
}

export async function readYieldSwapPositions(): Promise<YieldSwapPositionSnapshot[]> {
  const chainId = vaultChainId();
  const market = yieldSwapMarketAddress();
  const client = publicClient(chainId);
  const nextPositionId = (await client.readContract({
    address: market,
    abi: yieldSwapMarketKeeperAbi,
    functionName: "nextPositionId",
  })) as bigint;

  const positions: YieldSwapPositionSnapshot[] = [];
  for (let positionId = 0n; positionId < nextPositionId; positionId += 1n) {
    const record = (await client.readContract({
      address: market,
      abi: yieldSwapMarketKeeperAbi,
      functionName: "positions",
      args: [positionId],
    })) as readonly [Address, Hex, number, bigint, bigint, bigint, boolean];

    if (record[0] === getAddress("0x0000000000000000000000000000000000000000")) {
      continue;
    }

    positions.push({
      positionId,
      owner: record[0],
      termId: record[1],
      side: Number(record[2]),
      collateralAmount: record[3],
      notional: record[4],
      fixedRateBps: record[5],
      settled: record[6],
    });
  }

  return positions;
}

export async function readYieldSwapOpenPositionsForTerm(termId: string): Promise<YieldSwapPositionSnapshot[]> {
  const expectedTermId = keccak256(toBytes(termId)).toLowerCase();
  const positions = await readYieldSwapPositions();
  return positions.filter(
    (position) => !position.settled && position.notional > 0n && position.termId.toLowerCase() === expectedTermId
  );
}

export async function settleYieldSwapPositionOnchain(positionId: bigint): Promise<{ txHash: Hex }> {
  const chainId = vaultChainId();
  const hash = await walletClient(chainId).writeContract({
    address: yieldSwapMarketAddress(),
    abi: yieldSwapMarketKeeperAbi,
    functionName: "settlePosition",
    args: [positionId],
    account: keeperAccount(),
    chain: chainForId(chainId),
  });
  await publicClient(chainId).waitForTransactionReceipt({ hash });
  return { txHash: hash };
}

function isNativeTokenAddress(token: string): boolean {
  const normalized = token.toLowerCase();
  return (
    normalized === "0x0000000000000000000000000000000000000000" ||
    normalized === "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
  );
}

export async function ensureTokenAllowance(input: {
  chainId: number;
  token: Address;
  spender: Address;
  amount: bigint;
}): Promise<void> {
  if (isNativeTokenAddress(input.token)) return;
  const owner = keeperExecutorAddress();
  const client = publicClient(input.chainId);
  const allowance = (await client.readContract({
    address: input.token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, input.spender],
  })) as bigint;
  if (allowance >= input.amount) return;

  const hash = await walletClient(input.chainId).writeContract({
    address: input.token,
    abi: erc20Abi,
    functionName: "approve",
    args: [input.spender, maxUint256],
    account: keeperAccount(),
    chain: chainForId(input.chainId),
  });
  await publicClient(input.chainId).waitForTransactionReceipt({ hash });
}

export type OnchainPositionTarget = {
  chainId: number;
  toToken: string;
  targetId: string;
};

export async function readExecutorOnchainPositions(
  executorAddress: string,
  targets: OnchainPositionTarget[]
): Promise<EarnPortfolioPosition[]> {
  const executor = getAddress(executorAddress);

  const byChain = new Map<number, OnchainPositionTarget[]>();
  for (const t of targets) {
    const list = byChain.get(t.chainId) ?? [];
    list.push(t);
    byChain.set(t.chainId, list);
  }

  const positions: EarnPortfolioPosition[] = [];

  for (const [chainId, chainTargets] of byChain) {
    const client = publicClient(chainId);
    // Avoid viem multicall here: our chain definitions are minimal and may not
    // configure Multicall3 addresses, which causes multicall() to throw and
    // silently zero-out exit sizing. Individual calls are slower but robust.
    const results = await Promise.allSettled(
      chainTargets.map((t) =>
        client.readContract({
          address: getAddress(t.toToken),
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [executor],
        }) as Promise<bigint>
      )
    );

    for (let i = 0; i < chainTargets.length; i++) {
      const t = chainTargets[i];
      const r = results[i];
      if (!r || r.status === "rejected") {
        console.warn(
          `[keeper] balanceOf failed token=${t.toToken} chainId=${chainId}:`,
          r && r.status === "rejected" ? r.reason : "unknown error"
        );
        continue;
      }
      positions.push({
        chainId,
        protocolName: "",
        assetAddress: getAddress(t.toToken),
        assetSymbol: "",
        balanceNative: (r.value ?? 0n).toString(),
        balanceUsd: "0",
      });
    }
  }

  // Deduplicate: same (chainId, assetAddress) → keep highest balance
  const seen = new Map<string, EarnPortfolioPosition>();
  for (const pos of positions) {
    const key = `${pos.chainId}:${pos.assetAddress.toLowerCase()}`;
    const existing = seen.get(key);
    if (!existing || BigInt(pos.balanceNative) > BigInt(existing.balanceNative)) {
      seen.set(key, pos);
    }
  }
  return [...seen.values()];
}

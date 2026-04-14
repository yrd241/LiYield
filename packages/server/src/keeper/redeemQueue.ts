import { type Address, type Hex } from "viem";

import {
  keeperAccount,
  publicClient,
  vaultAddress,
  vaultChainId,
  walletClient,
  chainForId,
} from "./onchain.js";

// ─── ABI fragments ──────────────────────────────────────────────────────────

const redeemQueueAbi = [
  {
    type: "function",
    name: "getPendingRedeemRequestIds",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256[]" }],
  },
  {
    type: "function",
    name: "redeemRequests",
    stateMutability: "view",
    inputs: [{ name: "requestId", type: "uint256" }],
    outputs: [
      { name: "owner", type: "address" },
      { name: "receiver", type: "address" },
      { name: "shares", type: "uint256" },
      { name: "requestedAt", type: "uint256" },
      { name: "status", type: "uint8" },
    ],
  },
  {
    type: "function",
    name: "pendingRedeemAssetsNeeded",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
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
    name: "fulfillRedeemBatch",
    stateMutability: "nonpayable",
    inputs: [{ name: "requestIds", type: "uint256[]" }],
    outputs: [],
  },
] as const;

// ─── Types ───────────────────────────────────────────────────────────────────

export type PendingRedeemRequest = {
  requestId: bigint;
  owner: Address;
  receiver: Address;
  shares: bigint;
  requestedAt: bigint;
};

export type RedeemFulfillmentResult = {
  fulfilledCount: number;
  txHash: Hex;
  insufficientIdle: false;
} | {
  fulfilledCount: 0;
  txHash: undefined;
  insufficientIdle: true;
  idleAvailable: bigint;
  assetsNeeded: bigint;
};

// ─── Onchain reads ───────────────────────────────────────────────────────────

export async function readPendingRedeemRequests(): Promise<PendingRedeemRequest[]> {
  const chainId = vaultChainId();
  const vault = vaultAddress();
  const client = publicClient(chainId);

  const ids = await client.readContract({
    address: vault,
    abi: redeemQueueAbi,
    functionName: "getPendingRedeemRequestIds",
  }) as bigint[];

  if (ids.length === 0) return [];

  const requests = await Promise.all(
    ids.map(async (id) => {
      const [owner, receiver, shares, requestedAt] = await client.readContract({
        address: vault,
        abi: redeemQueueAbi,
        functionName: "redeemRequests",
        args: [id],
      }) as [Address, Address, bigint, bigint, number];
      return { requestId: id, owner, receiver, shares, requestedAt };
    })
  );

  return requests;
}

// ─── Onchain writes ──────────────────────────────────────────────────────────

async function fulfillRedeemBatchOnchain(requestIds: bigint[]): Promise<Hex> {
  const chainId = vaultChainId();
  const vault = vaultAddress();

  const hash = await walletClient(chainId).writeContract({
    address: vault,
    abi: redeemQueueAbi,
    functionName: "fulfillRedeemBatch",
    args: [requestIds],
    account: keeperAccount(),
    chain: chainForId(chainId),
  });

  await publicClient(chainId).waitForTransactionReceipt({ hash });
  return hash;
}

// ─── Fulfillment cycle ───────────────────────────────────────────────────────

/// Check pending redeem requests and fulfill all of them if idle liquidity is sufficient.
/// Logs a warning if idle is insufficient so the operator knows divestment is needed.
export async function runRedeemFulfillmentCycle(): Promise<RedeemFulfillmentResult> {
  const chainId = vaultChainId();
  const vault = vaultAddress();
  const client = publicClient(chainId);

  const [pendingIds, assetsNeeded, idleAvailable] = await Promise.all([
    client.readContract({ address: vault, abi: redeemQueueAbi, functionName: "getPendingRedeemRequestIds" }) as Promise<bigint[]>,
    client.readContract({ address: vault, abi: redeemQueueAbi, functionName: "pendingRedeemAssetsNeeded" }) as Promise<bigint>,
    client.readContract({ address: vault, abi: redeemQueueAbi, functionName: "availableIdleAssets" }) as Promise<bigint>,
  ]);

  if (pendingIds.length === 0) {
    return { fulfilledCount: 0, txHash: undefined, insufficientIdle: false };
  }

  if (idleAvailable < assetsNeeded) {
    console.warn(
      `[RedeemQueue] ${pendingIds.length} pending request(s) need ${assetsNeeded} assets but only ${idleAvailable} idle available. Divestment required.`
    );
    return { fulfilledCount: 0, txHash: undefined, insufficientIdle: true, idleAvailable, assetsNeeded };
  }

  const txHash = await fulfillRedeemBatchOnchain(pendingIds);
  console.info(`[RedeemQueue] Fulfilled ${pendingIds.length} redeem request(s) txHash=${txHash}`);
  return { fulfilledCount: pendingIds.length, txHash, insufficientIdle: false };
}

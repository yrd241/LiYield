import { getAddress, type Address, type Hex } from "viem";

import { serverConfig } from "../config.js";
import type { KeeperExecutionDeps, RouteExecutorInput, RouteExecutorResult } from "./execution.js";
import { deriveRouteStatusRequest } from "./execution.js";
import {
  chainForId,
  ensureTokenAllowance,
  keeperAccount,
  keeperExecutorAddress,
  publicClient,
  recordPositionDivestmentsOnchain,
  registerVaultPositionOnchain,
  registerVaultPositionWithLifiOnchain,
  targetIdHex,
  walletClient,
} from "./onchain.js";

const executorAbi = [
  {
    type: "function",
    name: "execute",
    stateMutability: "payable",
    inputs: [
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "targetId", type: "bytes32" },
      { name: "lifiCalldata", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

function asAddress(value: string | undefined): Address | undefined {
  return value ? getAddress(value) : undefined;
}

function toBigIntOrUndefined(value: string | undefined): bigint | undefined {
  return value ? BigInt(value) : undefined;
}

export async function executeRouteOnchain(input: RouteExecutorInput): Promise<RouteExecutorResult> {
  const tx = input.quote.transactionRequest;
  if (!tx?.to) {
    throw new Error("LI.FI quote does not contain transactionRequest");
  }

  const chainId = tx.chainId ?? input.chainId;

  // Executor contract mode: keeper calls LiYieldExecutor.execute() which holds the
  // funds and forwards the LI.FI calldata on-chain. No EOA ever holds the assets.
  if (serverConfig.keeperExecutorAddress) {
    if (!input.sourceToken) {
      throw new Error("sourceToken is required when using executor contract mode");
    }
    const hash = await walletClient(chainId).writeContract({
      address: keeperExecutorAddress(),
      abi: executorAbi,
      functionName: "execute",
      args: [
        getAddress(input.sourceToken),
        BigInt(input.amount),
        targetIdHex(input.targetId),
        (tx.data ?? "0x") as Hex,
      ],
      value: toBigIntOrUndefined(tx.value),
      account: keeperAccount(),
      chain: chainForId(chainId),
    });
    await publicClient(chainId).waitForTransactionReceipt({ hash });
    return {
      executionId: input.quote.routeId ?? hash,
      txHash: hash,
      statusRequest: deriveRouteStatusRequest(input, hash),
    };
  }

  // EOA mode (default): keeper EOA calls LI.FI router directly.
  const to = asAddress(tx.to);
  if (!to) {
    throw new Error("LI.FI transactionRequest.to is invalid");
  }

  if (input.sourceToken && input.quote.approvalAddress) {
    await ensureTokenAllowance({
      chainId,
      token: getAddress(input.sourceToken),
      spender: getAddress(input.quote.approvalAddress),
      amount: BigInt(input.amount),
    });
  }

  const client = walletClient(chainId);
  const sendTransaction = client.sendTransaction as (input: {
    account: ReturnType<typeof keeperAccount>;
    to: Address;
    data?: Hex;
    value?: bigint;
    gas?: bigint;
    gasPrice?: bigint;
  }) => Promise<Hex>;
  const hash = await sendTransaction({
    account: keeperAccount(),
    to,
    data: (tx.data ?? "0x") as Hex,
    value: toBigIntOrUndefined(tx.value),
    gas: toBigIntOrUndefined(tx.gasLimit),
    gasPrice: toBigIntOrUndefined(tx.gasPrice),
  });
  await publicClient(chainId).waitForTransactionReceipt({ hash });

  return {
    executionId: input.quote.routeId ?? hash,
    txHash: hash,
    statusRequest: deriveRouteStatusRequest(input, hash),
  };
}

export function createDefaultKeeperExecutionDeps(): KeeperExecutionDeps {
  const deps: KeeperExecutionDeps = {
    registerVaultPosition: async (input) =>
      registerVaultPositionOnchain({
        targetId: input.targetId,
        recipientAddress: getAddress(input.recipientAddress),
        amount: BigInt(input.amount),
        destinationChainId: input.destinationChainId,
        externalPositionId: input.externalPositionId,
      }),
    executeRoute: executeRouteOnchain,
  };
  if (serverConfig.keeperExecutorAddress) {
    deps.registerVaultPositionWithRoute = async (input) =>
      registerVaultPositionWithLifiOnchain({
        targetId: input.targetId,
        recipientAddress: getAddress(input.recipientAddress),
        amount: BigInt(input.amount),
        destinationChainId: input.destinationChainId,
        externalPositionId: input.externalPositionId,
        lifiCalldata: input.lifiCalldata as Hex,
        value: toBigIntOrUndefined(input.lifiValueWei),
      });
  }
  return deps;
}

export async function finalizeExitDivestments(input: Array<{ positionId: string; valueReduction: string; closePosition: boolean }>) {
  const hashes = await recordPositionDivestmentsOnchain(input);
  return { txHashes: hashes };
}

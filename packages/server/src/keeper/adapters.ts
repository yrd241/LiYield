import { getAddress, type Address, type Hex } from "viem";

import type { KeeperExecutionDeps, KeeperRouteStatusRequest, RouteExecutorInput, RouteExecutorResult } from "./execution.js";
import {
  ensureTokenAllowance,
  keeperAccount,
  publicClient,
  recordPositionDivestmentsOnchain,
  registerVaultPositionOnchain,
  walletClient,
} from "./onchain.js";

function asAddress(value: string | undefined): Address | undefined {
  return value ? getAddress(value) : undefined;
}

function toBigIntOrUndefined(value: string | undefined): bigint | undefined {
  return value ? BigInt(value) : undefined;
}

function deriveStatusRequest(input: RouteExecutorInput, txHash: string): KeeperRouteStatusRequest {
  const firstStep = input.quote.includedSteps?.[0];
  return {
    txHash,
    fromChain: firstStep?.action?.fromChainId ?? input.chainId,
    toChain: firstStep?.action?.toChainId,
    bridge: firstStep?.toolDetails?.key ?? firstStep?.tool ?? firstStep?.estimate?.tool,
  };
}

export async function executeRouteOnchain(input: RouteExecutorInput): Promise<RouteExecutorResult> {
  const tx = input.quote.transactionRequest;
  if (!tx?.to) {
    throw new Error("LI.FI quote does not contain transactionRequest");
  }

  const chainId = tx.chainId ?? input.chainId;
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
    statusRequest: deriveStatusRequest(input, hash),
  };
}

export function createDefaultKeeperExecutionDeps(): KeeperExecutionDeps {
  return {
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
}

export async function finalizeExitDivestments(input: Array<{ positionId: string; valueReduction: string; closePosition: boolean }>) {
  const hashes = await recordPositionDivestmentsOnchain(input);
  return { txHashes: hashes };
}

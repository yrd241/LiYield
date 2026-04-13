import { createWalletClient, defineChain, getAddress, http, keccak256, toBytes, type Hex } from "viem";
import { nonceManager, privateKeyToAccount } from "viem/accounts";

import { rpcUrlForChain, serverConfig } from "../config.js";
import { loadKeeperDeployment, publicClient as sharedPublicClient, vaultChainId, type KeeperDeployment } from "../keeper/onchain.js";
import type { ManagedTerm } from "./service.js";

const yieldSwapMarketAbi = [
  {
    type: "function",
    name: "configureTermWithMaturity",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "baseRateBps", type: "uint256" },
      { name: "rateScalarBps", type: "uint256" },
      { name: "maturityTimestamp", type: "uint256" },
    ],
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

export function termManagerAccount() {
  const sourcePk = serverConfig.termManagerPrivateKey || serverConfig.keeperPrivateKey;
  if (!sourcePk) {
    throw new Error("LIYIELD_TERM_MANAGER_PRIVATE_KEY is not configured");
  }
  const pk = sourcePk.startsWith("0x") ? (sourcePk as Hex) : (`0x${sourcePk}` as Hex);
  return privateKeyToAccount(pk, { nonceManager });
}

function walletClient(chainId: number) {
  const cached = walletClients.get(chainId);
  if (cached) return cached;
  const client = createWalletClient({
    account: termManagerAccount(),
    chain: chainForId(chainId),
    transport: http(rpcUrlForChain(chainId)),
  });
  walletClients.set(chainId, client);
  return client;
}

function deployment(): KeeperDeployment {
  return loadKeeperDeployment();
}

function marketAddress() {
  return getAddress(deployment().yieldSwapMarket);
}

function asTermId(termId: string): Hex {
  return /^0x[0-9a-fA-F]{64}$/.test(termId) ? (termId as Hex) : keccak256(toBytes(termId));
}

export async function configureManagedTermOnchain(term: ManagedTerm): Promise<{ txHash: string }> {
  const chainId = vaultChainId();
  const maturityTimestamp = BigInt(Math.floor(new Date(term.maturityAt).getTime() / 1000));
  const sendTransaction = walletClient(chainId).writeContract as (input: {
    address: `0x${string}`;
    abi: typeof yieldSwapMarketAbi;
    functionName: "configureTermWithMaturity";
    args: [Hex, bigint, bigint, bigint];
    account: ReturnType<typeof termManagerAccount>;
    chain: ReturnType<typeof chainForId>;
  }) => Promise<Hex>;

  const hash = await sendTransaction({
    address: marketAddress(),
    abi: yieldSwapMarketAbi,
    functionName: "configureTermWithMaturity",
    args: [asTermId(term.termId), BigInt(term.baseRateBps), BigInt(term.rateScalarBps), maturityTimestamp],
    account: termManagerAccount(),
    chain: chainForId(chainId),
  });
  await sharedPublicClient(chainId).waitForTransactionReceipt({ hash });
  return { txHash: hash };
}

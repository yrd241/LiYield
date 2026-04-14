import { defineChain } from "viem";
import { base, mainnet } from "viem/chains";

export function defineLocalChain(chainId: number, rpcUrl: string) {
  // Prefer canonical chain metadata when available (EIP-1559, multicall, etc.).
  if (chainId === base.id) {
    return {
      ...base,
      rpcUrls: { ...base.rpcUrls, default: { ...base.rpcUrls.default, http: [rpcUrl] } },
    };
  }
  if (chainId === mainnet.id) {
    return {
      ...mainnet,
      rpcUrls: { ...mainnet.rpcUrls, default: { ...mainnet.rpcUrls.default, http: [rpcUrl] } },
    };
  }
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
        http: [rpcUrl],
      },
    },
  });
}

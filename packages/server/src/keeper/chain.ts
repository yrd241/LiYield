import { defineChain } from "viem";

export function defineLocalChain(chainId: number, rpcUrl: string) {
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

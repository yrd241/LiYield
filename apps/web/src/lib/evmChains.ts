import { defineChain } from "viem";
import { base } from "wagmi/chains";

/** Public HTTP RPC for Base (read path + wallet_addEthereumChain). */
export const defaultBaseRpcHttp =
  typeof process.env.NEXT_PUBLIC_BASE_RPC_URL === "string" && process.env.NEXT_PUBLIC_BASE_RPC_URL.length > 0
    ? process.env.NEXT_PUBLIC_BASE_RPC_URL
    : "https://mainnet.base.org";

/** Anvil default chain id — full metadata so MetaMask can add the network. */
export const anvilLocalChain = defineChain({
  id: 31337,
  name: "Anvil Local",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["http://127.0.0.1:8545"] },
  },
});

/** Some setups use 1337 for localhost — same RPC as Anvil in this repo. */
export const localhostAltChain = defineChain({
  id: 1337,
  name: "Localhost",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["http://127.0.0.1:8545"] },
  },
});

export { base };

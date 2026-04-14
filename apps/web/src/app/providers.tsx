"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, getDefaultConfig, lightTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { defineChain } from "viem";
import { WagmiProvider, cookieStorage, createStorage, fallback, http, noopStorage } from "wagmi";
import { mainnet, arbitrum, base, optimism, polygon, avalanche, bsc, linea, zkSync, polygonZkEvm, scroll, gnosis } from "wagmi/chains";

import { LocaleProvider } from "../lib/i18n/LocaleProvider";

// Support both Anvil default (31337) and MetaMask localhost default (1337)
const localChain31337 = defineChain({
  id: 31337,
  name: "Local",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
});
const localChain1337 = defineChain({
  id: 1337,
  name: "Local",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
});

const chains = [
  base,
  mainnet,
  arbitrum,
  optimism,
  polygon,
  avalanche,
  bsc,
  linea,
  zkSync,
  polygonZkEvm,
  scroll,
  gnosis,
  localChain31337,
  localChain1337,
] as const;

// Custom `transports` replaces wagmi defaults entirely — include every chain or
// readContract / getPublicClient on Base etc. fails with "transports[chainId] is not a function".
const defaultTransports = Object.fromEntries(chains.map((chain) => [chain.id, http()])) as Record<
  number,
  ReturnType<typeof http>
>;

const transports = {
  ...defaultTransports,
  // Default viem mainnet RPC (eth.merkle.io) often fails or rate-limits browser reads; use fallbacks.
  [mainnet.id]: fallback([
    http("https://cloudflare-eth.com"),
    http("https://ethereum.publicnode.com"),
    http(),
  ]),
  [31337]: http("http://127.0.0.1:8545"),
  [1337]: http("http://127.0.0.1:8545"),
};

const config = getDefaultConfig({
  appName: "LiYield",
  projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "liyield-demo",
  chains,
  transports,
  storage: createStorage({
    storage: typeof window === "undefined" ? noopStorage : cookieStorage,
  }),
  ssr: true,
});

const queryClient = new QueryClient();

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          modalSize="compact"
          theme={lightTheme({
            accentColor: "#7C3AED",
            accentColorForeground: "white",
            borderRadius: "medium",
          })}
        >
          <LocaleProvider>{children}</LocaleProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

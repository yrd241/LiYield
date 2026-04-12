"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, getDefaultConfig, lightTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, fallback, http } from "wagmi";
import { mainnet, arbitrum, base, optimism, polygon, avalanche, bsc, linea, zkSync, polygonZkEvm, scroll, gnosis, foundry } from "wagmi/chains";

import { SolanaWalletProvider } from "./solana-wallet-provider";

// Support both Anvil default (31337) and MetaMask localhost default (1337)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const localChain31337 = { ...foundry, name: "Local" } as any; // id: 31337
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const localChain1337 = { ...foundry, id: 1337, name: "Local" } as any;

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
];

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
          <SolanaWalletProvider>{children}</SolanaWalletProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

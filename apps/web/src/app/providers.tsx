"use client";

import "../lib/normalizeLocalStorage";
import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, connectorsForWallets, lightTheme } from "@rainbow-me/rainbowkit";
import { baseAccount, coinbaseWallet, injectedWallet, safeWallet } from "@rainbow-me/rainbowkit/wallets";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { defineChain, type Transport } from "viem";
import { WagmiProvider, cookieStorage, createConfig, createStorage, fallback, http, noopStorage } from "wagmi";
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
  (typeof chains)[number]["id"],
  Transport
>;

const transports: Record<(typeof chains)[number]["id"], Transport> = {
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

const isServer = typeof window === "undefined";
const connectors = isServer
  ? []
  : connectorsForWallets(
      [
        {
          groupName: "Popular",
          wallets: [safeWallet, injectedWallet, baseAccount, coinbaseWallet],
        },
      ],
      {
        appName: "LiYield",
        // Keep the connector config deterministic without pulling WalletConnect into SSR.
        projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "no-walletconnect",
      }
    );

const config = createConfig({
  chains,
  connectors,
  transports,
  storage: createStorage({
    storage: typeof window === "undefined" ? noopStorage : cookieStorage,
  }),
  ssr: false,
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

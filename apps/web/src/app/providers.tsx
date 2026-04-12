"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { foundry } from "wagmi/chains";

import { LocaleProvider } from "../lib/i18n/LocaleProvider";

// Support both Anvil default (31337) and MetaMask localhost default (1337)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const localChain31337 = { ...foundry, name: "Local" } as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const localChain1337 = { ...foundry, id: 1337, name: "Local" } as any;

const config = createConfig({
  chains: [localChain31337, localChain1337],
  connectors: [injected()],
  transports: {
    [31337]: http("http://127.0.0.1:8545"),
    [1337]: http("http://127.0.0.1:8545"),
  },
  ssr: true,
});

const queryClient = new QueryClient();

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <LocaleProvider>{children}</LocaleProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

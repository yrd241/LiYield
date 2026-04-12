"use client";

import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";

import { localChainId } from "../lib/contracts";

export function WalletControls({ compact = false }: { compact?: boolean }) {
  const { chainId, isConnected } = useAccount();
  const { connectAsync, connectors, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChainAsync, isPending: isSwitching } = useSwitchChain();

  const isSupportedLocalChain = chainId === 31337 || chainId === 1337;
  const primaryConnector = connectors.find((connector) => connector.id === "metaMask") ?? connectors[0];

  if (!isConnected) {
    return (
      <button
        type="button"
        disabled={!primaryConnector || isConnecting}
        onClick={() => primaryConnector && connectAsync({ connector: primaryConnector })}
        className={`rounded-xl bg-white px-3 py-2 text-sm font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40 ${
          compact ? "px-2.5 py-1.5 text-xs" : ""
        }`}
      >
        {isConnecting ? "Connecting..." : "Connect wallet"}
      </button>
    );
  }

  if (!isSupportedLocalChain) {
    return (
      <button
        type="button"
        disabled={isSwitching}
        onClick={() => switchChainAsync({ chainId: localChainId })}
        className={`rounded-xl bg-amber-300 px-3 py-2 text-sm font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40 ${
          compact ? "px-2.5 py-1.5 text-xs" : ""
        }`}
      >
        {isSwitching ? "Switching..." : "Switch to local"}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => disconnect()}
      className={`rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm font-semibold text-white ${
        compact ? "px-2.5 py-1.5 text-xs" : ""
      }`}
    >
      Disconnect
    </button>
  );
}

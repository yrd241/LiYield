"use client";

import { useAccount, useChainId } from "wagmi";

import { WalletControls } from "./WalletControls";

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function WalletStatusPanel() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();

  return (
    <div className="glass rounded-2xl p-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="text-lg font-semibold text-white">Wallet</div>
          <div className="mt-2 text-sm text-white/60">
            Connect an EVM wallet on the local Anvil chain before testing vault deposits, LP, collateral, and yield
            positions.
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-white/45">
            <span>Status: {isConnected ? "connected" : "not connected"}</span>
            <span>Address: {address ? shortenAddress(address) : "—"}</span>
            <span>Chain ID: {isConnected ? chainId : "—"}</span>
          </div>
        </div>

        <div className="flex items-center rounded-2xl border border-white/10 bg-white/5 p-2">
          <WalletControls />
        </div>
      </div>
    </div>
  );
}

import { numberToHex } from "viem";

import { anvilLocalChain, base, defaultBaseRpcHttp } from "./evmChains";

type InjectedEip1193 = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
};

function getInjectedProvider(): InjectedEip1193 | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { ethereum?: InjectedEip1193 };
  return w.ethereum ?? null;
}

function isMissingChainError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: number; message?: string };
  if (e.code === 4902) return true;
  const m = e.message?.toLowerCase() ?? "";
  return (
    m.includes("4902") ||
    m.includes("unrecognized chain") ||
    m.includes("chain not added") ||
    m.includes("not connected to the requested chain")
  );
}

/**
 * MetaMask / injected: switch chain, or add then switch when the chain is unknown.
 * Wagmi's switchChain can fail with "Provider is not connected to the requested chain"
 * if addEthereumChain was never sent with valid params.
 */
export async function ensureInjectedChain(chainId: number): Promise<void> {
  const eth = getInjectedProvider();
  if (!eth) throw new Error("No injected wallet (window.ethereum)");

  const hex = numberToHex(chainId);

  const trySwitch = () =>
    eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] }) as Promise<unknown>;

  try {
    await trySwitch();
    return;
  } catch (first: unknown) {
    if (!isMissingChainError(first)) throw first;
  }

  if (chainId === base.id) {
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: hex,
          chainName: "Base",
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: [defaultBaseRpcHttp],
          blockExplorerUrls: ["https://basescan.org"],
        },
      ],
    });
  } else if (chainId === anvilLocalChain.id) {
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: hex,
          chainName: anvilLocalChain.name,
          nativeCurrency: {
            name: anvilLocalChain.nativeCurrency.name,
            symbol: anvilLocalChain.nativeCurrency.symbol,
            decimals: anvilLocalChain.nativeCurrency.decimals,
          },
          rpcUrls: [...anvilLocalChain.rpcUrls.default.http],
        },
      ],
    });
  } else if (chainId === 1337) {
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: hex,
          chainName: "Localhost",
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: ["http://127.0.0.1:8545"],
        },
      ],
    });
  } else {
    throw new Error(`Cannot add chain ${chainId}: not configured in ensureWalletChain`);
  }

  await trySwitch();
}

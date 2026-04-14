import { formatUnits, getAddress, type Address } from "viem";

import { readVaultNavOnchainEnabled } from "../config.js";
import { loadKeeperDeployment, publicClient } from "../keeper/onchain.js";
import type { IndexSnapshot } from "../types.js";

const vaultNavAbi = [
  {
    type: "function",
    name: "totalAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "totalSupply",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint8" }],
  },
  {
    type: "function",
    name: "asset",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
] as const;

const erc20DecimalsAbi = [
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint8" }],
  },
] as const;

export type VaultNavOnchain = {
  /** Underlying assets (e.g. USDC) as USD nominal — assumes ~1:1 for stables. */
  navUsd: number;
  totalSharesHuman: number;
  priceUsd: number;
  totalAssetsWei: bigint;
  totalSupplyWei: bigint;
};

/**
 * Reads ERC-4626 `totalAssets` / `totalSupply` from the deployed LiYield vault.
 * Uses `LIYIELD_KEEPER_DEPLOYMENT_FILE`, `readVaultNavOnchainEnabled()`, and `rpcUrlForChain` (Base default `wss://base.drpc.org`).
 */
export async function fetchVaultNavOnchain(): Promise<VaultNavOnchain | null> {
  if (!readVaultNavOnchainEnabled()) return null;
  try {
    const dep = loadKeeperDeployment();
    const chainId = dep.chainId;
    const vault = getAddress(dep.vault) as Address;
    const client = publicClient(chainId);

    const [totalAssets, totalSupply, shareDecimals, assetAddr] = await Promise.all([
      client.readContract({ address: vault, abi: vaultNavAbi, functionName: "totalAssets" }),
      client.readContract({ address: vault, abi: vaultNavAbi, functionName: "totalSupply" }),
      client.readContract({ address: vault, abi: vaultNavAbi, functionName: "decimals" }),
      client.readContract({ address: vault, abi: vaultNavAbi, functionName: "asset" }),
    ]);

    // If the vault has not minted any shares yet (or was reset), on-chain price will be 0.
    // In that case, return null so callers fall back to configured static NAV/price.
    if (totalSupply === 0n) {
      return null;
    }

    const assetDecimals = await client.readContract({
      address: getAddress(assetAddr),
      abi: erc20DecimalsAbi,
      functionName: "decimals",
    });

    const navUsd = Number(formatUnits(totalAssets, assetDecimals));
    const totalSharesHuman = Number(formatUnits(totalSupply, shareDecimals));
    const priceUsd = totalSharesHuman > 1e-18 ? navUsd / totalSharesHuman : 0;

    if (!Number.isFinite(navUsd) || navUsd <= 0 || !Number.isFinite(totalSharesHuman) || totalSharesHuman <= 0) {
      return null;
    }

    return {
      navUsd,
      totalSharesHuman,
      priceUsd,
      totalAssetsWei: totalAssets,
      totalSupplyWei: totalSupply,
    };
  } catch {
    return null;
  }
}

/** Recompute headline NAV / shares / per-row allocation from on-chain vault reads. */
export function overlayVaultNavOnSnapshot(snap: IndexSnapshot, vaultNav: VaultNavOnchain | null): IndexSnapshot {
  if (!vaultNav) {
    return { ...snap, navSource: "fallback" };
  }
  const { navUsd, totalSharesHuman, priceUsd } = vaultNav;
  const vaults = snap.vaults.map((v) => ({
    ...v,
    tvlUsd: (navUsd * v.weightBps) / 10_000,
  }));
  return {
    ...snap,
    totalTvlUsd: navUsd,
    totalShares: totalSharesHuman,
    priceUsd,
    vaults,
    navSource: "onchain",
  };
}

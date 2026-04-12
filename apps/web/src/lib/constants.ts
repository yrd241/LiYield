import type { Address } from "viem";

/** USDC uses 6 decimals on all major chains. */
export const ASSET_DECIMALS = 6;

/**
 * liYIELD share decimals.
 * ERC-4626 defaults to `asset.decimals() + _decimalsOffset()`.
 * With USDC (6) and offset 0, shares are also 6 decimals.
 */
export const SHARE_DECIMALS = 6;

export const BASE_CHAIN_ID = 8453;

export const USDC_BASE: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

/**
 * Native / canonical USDC per chain (Circle-issued where applicable).
 * Ethereum: `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` — if your wallet shows USDC but balance is 0 here,
 * confirm on Etherscan that the token contract matches; USDT and other stables use different addresses.
 */
export const USDC_BY_CHAIN: Record<number, Address> = {
  1: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",      // Ethereum (mainnet)
  8453: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",   // Base
  42161: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",  // Arbitrum One
  10: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",     // Optimism
  137: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",    // Polygon
  43114: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",  // Avalanche C-Chain
  56: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",     // BNB Chain
  59144: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff",  // Linea
  324: "0x3355df6D4c9C3035724Fd0e3914dE96A5a83aaf",     // zkSync Era
  1101: "0xA8CE8aee21bC2A48a5EF670afCc9274C7bbbC035",   // Polygon zkEVM
  534352: "0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4", // Scroll
  100: "0xDDAfbb505ad214D7b80b1f830fcCc89B60fb7A83",    // Gnosis Chain
  250: "0x04068DA6C83AFCFA0e13ba15A6696662335D5B75",    // Fantom
};

export type SupportedSourceChain = {
  id: number;
  name: string;
};

/** Chains where users can source USDC for cross-chain deposit into the Base vault. */
export const SUPPORTED_SOURCE_CHAINS: SupportedSourceChain[] = [
  { id: 1, name: "Ethereum" },
  { id: 8453, name: "Base" },
  { id: 42161, name: "Arbitrum" },
  { id: 10, name: "Optimism" },
  { id: 137, name: "Polygon" },
  { id: 43114, name: "Avalanche" },
  { id: 56, name: "BNB Chain" },
  { id: 59144, name: "Linea" },
  { id: 324, name: "zkSync Era" },
  { id: 1101, name: "Polygon zkEVM" },
  { id: 534352, name: "Scroll" },
  { id: 100, name: "Gnosis" },
];

export type WhitelistedAsset = {
  symbol: string;
  address: Address | "native";
  decimals: number;
  chainId: number;
  chainName: string;
};

export const WHITELISTED_ASSETS: WhitelistedAsset[] = [
  // Ethereum
  { symbol: "ETH", address: "native", decimals: 18, chainId: 1, chainName: "Ethereum" },
  { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18, chainId: 1, chainName: "Ethereum" },
  { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6, chainId: 1, chainName: "Ethereum" },
  // Base
  { symbol: "ETH", address: "native", decimals: 18, chainId: 8453, chainName: "Base" },
  { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6, chainId: 8453, chainName: "Base" },
  // Arbitrum
  { symbol: "ETH", address: "native", decimals: 18, chainId: 42161, chainName: "Arbitrum" },
  { symbol: "USDC", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6, chainId: 42161, chainName: "Arbitrum" },
  // Optimism
  { symbol: "ETH", address: "native", decimals: 18, chainId: 10, chainName: "Optimism" },
  { symbol: "USDC", address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", decimals: 6, chainId: 10, chainName: "Optimism" },
  // Polygon
  { symbol: "USDC", address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", decimals: 6, chainId: 137, chainName: "Polygon" },
];

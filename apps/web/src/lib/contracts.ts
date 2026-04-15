import type { Address, Hex } from "viem";
import deployment from "./generated/contracts.local.json";
import baseDeployment from "./generated/contracts.base.json";
import { env } from "./env";

export const demoDeployment = deployment as {
  chainId: number;
  deployer: string;
  demoUser: string;
  termLabel: string;
  termId: Hex;
  mockErc20: string;
  vault: string;
  settlementIndex: string;
  yieldSwapMarket: string;
};

export const baseContractDeployment = baseDeployment as {
  chainId: number;
  deployer: string;
  mockErc20: string;
  usdc: string;
  vault: string;
  settlementIndex: string;
  yieldSwapMarket: string;
};

export const termId = demoDeployment.termId;
export const localChainId = demoDeployment.chainId;
export const hasDemoDeployment =
  demoDeployment.mockErc20 !== "0x0000000000000000000000000000000000000000" &&
  demoDeployment.vault !== "0x0000000000000000000000000000000000000000" &&
  demoDeployment.yieldSwapMarket !== "0x0000000000000000000000000000000000000000";

export const hasBaseDeployment =
  !env.forceLocalDemo &&
  baseContractDeployment.vault !== "0x0000000000000000000000000000000000000000";

/** Vault address on Base mainnet (used for LiFi cross-chain deposits). */
export const VAULT_BASE_ADDRESS: Address = baseContractDeployment.vault as Address;

export const mockErc20Abi = [
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }],
  },
  {
    type: "function",
    name: "symbol",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
  },
] as const;

export const liYieldVaultAbi = [
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "asset",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "availableIdleAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "deposit",
    stateMutability: "nonpayable",
    inputs: [
      { name: "assets", type: "uint256" },
      { name: "receiver", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "previewDeposit",
    stateMutability: "view",
    inputs: [{ name: "assets", type: "uint256" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "previewRedeem",
    stateMutability: "view",
    inputs: [{ name: "shares", type: "uint256" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "maxRedeem",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "redeem",
    stateMutability: "nonpayable",
    inputs: [
      { name: "shares", type: "uint256" },
      { name: "receiver", type: "address" },
      { name: "owner", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "requestRedeem",
    stateMutability: "nonpayable",
    inputs: [
      { name: "shares", type: "uint256" },
      { name: "receiver", type: "address" },
    ],
    outputs: [{ name: "requestId", type: "uint256" }],
  },
  {
    type: "function",
    name: "cancelRedeem",
    stateMutability: "nonpayable",
    inputs: [{ name: "requestId", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "getPendingRedeemRequestIds",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256[]" }],
  },
  {
    type: "function",
    name: "redeemRequests",
    stateMutability: "view",
    inputs: [{ name: "requestId", type: "uint256" }],
    outputs: [
      { name: "owner", type: "address" },
      { name: "receiver", type: "address" },
      { name: "shares", type: "uint256" },
      { name: "requestedAt", type: "uint256" },
      { name: "status", type: "uint8" },
    ],
  },
  {
    type: "function",
    name: "totalAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export const yieldSwapMarketAbi = [
  {
    type: "function",
    name: "availableCollateral",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "collateralBalance",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "amount", type: "uint256" }],
  },
  {
    type: "function",
    name: "collateralPriceUsd",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "depositCollateral",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "depositLiquidity",
    stateMutability: "nonpayable",
    inputs: [{ name: "assets", type: "uint256" }],
    outputs: [{ name: "shares", type: "uint256" }],
  },
  {
    type: "function",
    name: "getAccountHealth",
    stateMutability: "view",
    inputs: [
      { name: "user", type: "address" },
      { name: "termId", type: "bytes32" },
    ],
    outputs: [
      { name: "equity", type: "int256" },
      { name: "marginRatioBps", type: "uint256" },
      { name: "isLiquidatable", type: "bool" },
    ],
  },
  {
    type: "function",
    name: "insuranceFundBalance",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "openPositionFeeBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "initialMarginBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "maintenanceMarginBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "liquidatePosition",
    stateMutability: "nonpayable",
    inputs: [
      { name: "positionId", type: "uint256" },
      { name: "closeNotional", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "closePosition",
    stateMutability: "nonpayable",
    inputs: [{ name: "positionId", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "liquidityShares",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "lockedCollateral",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [{ name: "amount", type: "uint256" }],
  },
  {
    type: "function",
    name: "lpLiquidityAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "nextPositionId",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "openLongYield",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "collateralAmount", type: "uint256" },
      { name: "notional", type: "uint256" },
      { name: "maxAcceptedRateBps", type: "uint256" },
    ],
    outputs: [{ name: "positionId", type: "uint256" }],
  },
  {
    type: "function",
    name: "openShortYield",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "collateralAmount", type: "uint256" },
      { name: "notional", type: "uint256" },
      { name: "minAcceptedRateBps", type: "uint256" },
    ],
    outputs: [{ name: "positionId", type: "uint256" }],
  },
  {
    type: "function",
    name: "positions",
    stateMutability: "view",
    inputs: [{ name: "positionId", type: "uint256" }],
    outputs: [
      { name: "owner", type: "address" },
      { name: "termId", type: "bytes32" },
      { name: "side", type: "uint8" },
      { name: "collateralAmount", type: "uint256" },
      { name: "notional", type: "uint256" },
      { name: "fixedRateBps", type: "uint256" },
      { name: "settled", type: "bool" },
    ],
  },
  {
    type: "function",
    name: "quoteFixedRateBps",
    stateMutability: "view",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "side", type: "uint8" },
      { name: "notional", type: "uint256" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "settlePosition",
    stateMutability: "nonpayable",
    inputs: [{ name: "positionId", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "settlementLiquidity",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "termMarkets",
    stateMutability: "view",
    inputs: [{ name: "termId", type: "bytes32" }],
    outputs: [
      { name: "baseRateBps", type: "uint256" },
      { name: "rateScalarBps", type: "uint256" },
      { name: "maturityTimestamp", type: "uint256" },
      { name: "markRateBps", type: "int256" },
      { name: "longOpenInterest", type: "uint256" },
      { name: "shortOpenInterest", type: "uint256" },
      { name: "isConfigured", type: "bool" },
      { name: "hasMarkRate", type: "bool" },
      { name: "durationSeconds", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "totalLiquidityShares",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "updateCollateralPriceUsd",
    stateMutability: "nonpayable",
    inputs: [{ name: "collateralPriceUsd_", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "updateMarkRate",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "markRateBps", type: "int256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "withdrawCollateral",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "withdrawLiquidity",
    stateMutability: "nonpayable",
    inputs: [{ name: "shares", type: "uint256" }],
    outputs: [{ name: "assets", type: "uint256" }],
  },
] as const;

export const settlementIndexAbi = [
  {
    type: "function",
    name: "setSettlement",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "realizedRateBps", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

export const contracts = {
  mockErc20: {
    address: demoDeployment.mockErc20 as Address,
    abi: mockErc20Abi,
  },
  vault: {
    address: demoDeployment.vault as Address,
    abi: liYieldVaultAbi,
  },
  settlementIndex: {
    address: demoDeployment.settlementIndex as Address,
    abi: settlementIndexAbi,
  },
  yieldSwapMarket: {
    address: demoDeployment.yieldSwapMarket as Address,
    abi: yieldSwapMarketAbi,
  },
} as const;

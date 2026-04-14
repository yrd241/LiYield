import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, isAbsolute, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  createPublicClient,
  createWalletClient,
  erc20Abi,
  formatUnits,
  getAddress,
  http,
  keccak256,
  maxUint256,
  parseUnits,
  toBytes,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { serverConfig, rpcUrlForChain } from "../config.js";
import { defineLocalChain } from "../keeper/chain.js";
import type { KeeperDeployment } from "../keeper/onchain.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..", "..", "..");
const defaultDeploymentPath = "packages/contracts/deployments/contracts.base.json";
const defaultBaseDeploymentPath = defaultDeploymentPath;
const defaultWebDeploymentPath = "apps/web/src/lib/generated/contracts.local.json";
const defaultWebBaseDeploymentPath = "apps/web/src/lib/generated/contracts.base.json";
const defaultVaultOnlyDeploymentPath = "packages/contracts/deployments/contracts.vault-only.json";
const defaultWebVaultOnlyDeploymentPath = "apps/web/src/lib/generated/contracts.vault-only.json";
const defaultExecutorDeploymentPath = "packages/contracts/deployments/executor.json";
const defaultWebExecutorDeploymentPath = "apps/web/src/lib/generated/executor.json";

const accessControlAbi = [
  {
    type: "function",
    name: "grantRole",
    stateMutability: "nonpayable",
    inputs: [
      { name: "role", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "revokeRole",
    stateMutability: "nonpayable",
    inputs: [
      { name: "role", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "hasRole",
    stateMutability: "view",
    inputs: [
      { name: "role", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

const vaultAdminAbi = [
  {
    type: "function",
    name: "asset",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "setTreasuryRecipient",
    stateMutability: "nonpayable",
    inputs: [
      { name: "recipient", type: "address" },
      { name: "approved", type: "bool" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "setFeeConfig",
    stateMutability: "nonpayable",
    inputs: [
      { name: "feeRecipient_", type: "address" },
      { name: "managementFeeBps_", type: "uint256" },
    ],
    outputs: [],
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
    name: "totalDeployedAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "managementFeeBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "feeRecipient",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "emergencyMode",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "pause",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    type: "function",
    name: "unpause",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    type: "function",
    name: "activateEmergencyMode",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
  {
    type: "function",
    name: "deactivateEmergencyMode",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
] as const;

const settlementIndexAdminAbi = [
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
  {
    type: "function",
    name: "getSettlement",
    stateMutability: "view",
    inputs: [{ name: "termId", type: "bytes32" }],
    outputs: [
      { name: "realizedRateBps", type: "uint256" },
      { name: "publishedAt", type: "uint256" },
      { name: "isSet", type: "bool" },
    ],
  },
] as const;

const yieldSwapMarketAdminAbi = [
  {
    type: "function",
    name: "seedSettlementLiquidity",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "fundInsurance",
    stateMutability: "nonpayable",
    inputs: [{ name: "amount", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "setRiskParameters",
    stateMutability: "nonpayable",
    inputs: [
      { name: "maintenanceMarginBps_", type: "uint256" },
      { name: "liquidationPenaltyBps_", type: "uint256" },
      { name: "maxLiquidationPortionBps_", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "setFeeParameters",
    stateMutability: "nonpayable",
    inputs: [
      { name: "openPositionFeeBps_", type: "uint256" },
      { name: "closePositionFeeBps_", type: "uint256" },
      { name: "liquidityWithdrawalCooldown_", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "setOracleHeartbeat",
    stateMutability: "nonpayable",
    inputs: [{ name: "oracleHeartbeat_", type: "uint256" }],
    outputs: [],
  },
  {
    type: "function",
    name: "configureTerm",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "baseRateBps", type: "uint256" },
      { name: "rateScalarBps", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "configureTermWithMaturity",
    stateMutability: "nonpayable",
    inputs: [
      { name: "termId", type: "bytes32" },
      { name: "baseRateBps", type: "uint256" },
      { name: "rateScalarBps", type: "uint256" },
      { name: "maturityTimestamp", type: "uint256" },
    ],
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
    name: "updateCollateralPriceUsd",
    stateMutability: "nonpayable",
    inputs: [{ name: "collateralPriceUsd_", type: "uint256" }],
    outputs: [],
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
    name: "liquidationPenaltyBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "maxLiquidationPortionBps",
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
    name: "closePositionFeeBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "liquidityWithdrawalCooldown",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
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
    name: "insuranceFundBalance",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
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
    name: "oracleHeartbeat",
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
] as const;

type ParsedArgs = {
  command: string | undefined;
  positionals: string[];
  flags: Map<string, string | boolean>;
};

function parseArgv(argv: string[]): ParsedArgs {
  const [command, ...rest] = argv;
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < rest.length; i++) {
    const part = rest[i];
    if (!part.startsWith("--")) {
      positionals.push(part);
      continue;
    }

    const key = part.slice(2);
    const next = rest[i + 1];
    if (!next || next.startsWith("--")) {
      flags.set(key, true);
      continue;
    }

    flags.set(key, next);
    i += 1;
  }

  return { command, positionals, flags };
}

function flagValue(args: ParsedArgs, key: string): string | undefined {
  const value = args.flags.get(key);
  return typeof value === "string" ? value : undefined;
}

function flagBoolean(args: ParsedArgs, key: string): boolean {
  const value = args.flags.get(key);
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return ["1", "true", "yes", "on"].includes(value.toLowerCase());
  return false;
}

function requiredFlag(args: ParsedArgs, key: string): string {
  const value = flagValue(args, key);
  if (!value) {
    throw new Error(`Missing required flag --${key}`);
  }
  return value;
}

function requiredPositional(args: ParsedArgs, index: number, name: string): string {
  const value = args.positionals[index];
  if (!value) {
    throw new Error(`Missing required argument ${name}`);
  }
  return value;
}

function resolvePath(input: string): string {
  if (isAbsolute(input)) return input;

  const fromCwd = join(process.cwd(), input);
  if (existsSync(fromCwd)) return fromCwd;

  const fromRepo = join(repoRoot, input);
  if (existsSync(fromRepo)) return fromRepo;

  return fromRepo;
}

function resolveDeploymentPath(input?: string): string {
  return resolvePath(input ?? process.env.LIYIELD_KEEPER_DEPLOYMENT_FILE ?? defaultDeploymentPath);
}

function loadDeployment(input?: string): KeeperDeployment {
  const deploymentPath = resolveDeploymentPath(input);
  const raw = readFileSync(deploymentPath, "utf8");
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (typeof parsed.mockErc20 !== "string" && typeof parsed.usdc === "string") {
    parsed.mockErc20 = parsed.usdc;
  }
  return parsed as KeeperDeployment;
}

function resolvePrivateKey(args: ParsedArgs): Hex {
  const source = resolvePrivateKeyMaybe(args);
  if (!source) {
    throw new Error(
      "Missing private key. Pass --private-key or set LIYIELD_ADMIN_PRIVATE_KEY / LIYIELD_KEEPER_PRIVATE_KEY / PRIVATE_KEY."
    );
  }

  return source;
}

function resolvePrivateKeyMaybe(args: ParsedArgs): Hex | null {
  const source =
    flagValue(args, "private-key") ??
    process.env.LIYIELD_ADMIN_PRIVATE_KEY ??
    process.env.LIYIELD_KEEPER_PRIVATE_KEY ??
    process.env.LIYIELD_ORACLE_PRIVATE_KEY ??
    process.env.LIYIELD_TERM_MANAGER_PRIVATE_KEY ??
    process.env.PRIVATE_KEY;

  if (!source) return null;
  return (source.startsWith("0x") ? source : `0x${source}`) as Hex;
}

function rpcUrl(args: ParsedArgs, deployment?: KeeperDeployment): string {
  return flagValue(args, "rpc-url") ?? process.env.LIYIELD_RPC_URL ?? rpcUrlForChain(deployment?.chainId ?? 31337);
}

function chainId(args: ParsedArgs, deployment?: KeeperDeployment): number {
  const fromFlag = flagValue(args, "chain-id");
  if (fromFlag) return Number(fromFlag);
  if (deployment) return deployment.chainId;
  return 31337;
}

function signer(args: ParsedArgs, deployment?: KeeperDeployment) {
  const pk = resolvePrivateKey(args);
  const account = privateKeyToAccount(pk);
  const chain = defineLocalChain(chainId(args, deployment), rpcUrl(args, deployment));
  const publicClient = createPublicClient({ chain, transport: http(chain.rpcUrls.default.http[0]) });
  const walletClient = createWalletClient({ account, chain, transport: http(chain.rpcUrls.default.http[0]) });
  return { account, chain, publicClient, walletClient };
}

function addressOfContract(contract: string, deployment: KeeperDeployment): Address {
  switch (contract) {
    case "vault":
      return getAddress(deployment.vault);
    case "market":
      return getAddress(deployment.yieldSwapMarket);
    case "settlement":
      return getAddress(deployment.settlementIndex);
    case "token":
      return getAddress(deployment.mockErc20);
    default:
      throw new Error(`Unknown contract "${contract}". Use vault | market | settlement | token.`);
  }
}

function roleHex(input: string): Hex {
  if (/^0x[0-9a-fA-F]{64}$/.test(input)) return input as Hex;
  if (input === "DEFAULT_ADMIN_ROLE") return `0x${"00".repeat(32)}` as Hex;
  return keccak256(toBytes(input));
}

function asTermId(input: string): Hex {
  if (/^0x[0-9a-fA-F]{64}$/.test(input)) return input as Hex;
  return keccak256(toBytes(input));
}

function parseTokenAmount(value: string): bigint {
  return parseUnits(value, 18);
}

function parseUsdPrice(value: string): bigint {
  return parseUnits(value, 18);
}

function parseTimestamp(value: string): bigint {
  if (/^\d+$/.test(value)) return BigInt(value);
  return BigInt(Math.floor(new Date(value).getTime() / 1000));
}

async function writeContractAndWait(input: {
  args: ParsedArgs;
  deployment: KeeperDeployment;
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  callArgs?: readonly unknown[];
}) {
  const { account, chain, publicClient, walletClient } = signer(input.args, input.deployment);
  const hash = await (walletClient.writeContract as unknown as (params: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
    account: typeof account;
    chain: typeof chain;
  }) => Promise<Hex>)({
    address: input.address,
    abi: input.abi,
    functionName: input.functionName,
    args: input.callArgs,
    account,
    chain,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`${input.functionName} tx: ${hash}`);
  return hash;
}

async function ensureAllowance(input: {
  args: ParsedArgs;
  deployment: KeeperDeployment;
  token: Address;
  spender: Address;
  amount: bigint;
}) {
  const { account, publicClient } = signer(input.args, input.deployment);
  const allowance = (await publicClient.readContract({
    address: input.token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account.address, input.spender],
  })) as bigint;

  if (allowance >= input.amount) return;

  await writeContractAndWait({
    args: input.args,
    deployment: input.deployment,
    address: input.token,
    abi: erc20Abi,
    functionName: "approve",
    callArgs: [input.spender, maxUint256],
  });
}

function printHelp() {
  console.log(`LiYield management CLI

Usage:
  npm run manage -- <command> [args] [--flags]

Commands:
  deploy [--rpc-url URL] [--private-key KEY] [--output FILE] [--sync-web]
  deploy-base [--rpc-url URL] [--private-key KEY] [--output FILE] [--sync-web]
              (Base USDC vault; writes deployments/contracts.base.json by default)
  deploy-vault [--rpc-url URL] [--private-key KEY] [--output FILE] [--sync-web] [--verify] [--etherscan-api-key KEY]
               (vault + liYIELD only; set LIYIELD_VAULT_ASSET for underlying token)
  deploy-market [--rpc-url URL] [--private-key KEY] [--deployment-file FILE] [--output FILE] [--sync-web] [--verify] [--etherscan-api-key KEY]
               (SettlementIndex + YieldSwapMarket for an existing vault; defaults to deployments/contracts.vault-only.json)
  deploy-yield-swap-market [--rpc-url URL] [--private-key KEY] [--deployment-file FILE] [--output FILE] [--sync-web] [--verify] [--etherscan-api-key KEY]
               (deploy YieldSwapMarket only; requires vault + settlementIndex in manifest)
  deploy-executor [--rpc-url URL] [--private-key KEY] [--output FILE] [--sync-web] [--verify] [--etherscan-api-key KEY]
                  (deploy LiYieldExecutor; requires LIYIELD_VAULT + LIYIELD_LIFI_ROUTER; optional LIYIELD_EXECUTOR_TOKENS)
  sync-deployment [--from FILE] [--to FILE]
  status [--deployment-file FILE] [--term-id TERM]
  init [--deployment-file FILE] [--treasury-recipient ADDR] [--management-fee-bps N] [--fee-recipient ADDR]
       [--maintenance-margin-bps N] [--liquidation-penalty-bps N] [--max-liquidation-portion-bps N]
       [--open-position-fee-bps N] [--close-position-fee-bps N] [--liquidity-withdrawal-cooldown SECONDS]
       [--oracle-heartbeat SECONDS] [--mark-rate-bps N] [--collateral-price-usd PRICE]
       [--seed-settlement-liquidity AMOUNT] [--fund-insurance AMOUNT]
  grant-role <contract> <role> <account> [--deployment-file FILE]
  revoke-role <contract> <role> <account> [--deployment-file FILE]
  set-treasury-recipient <account> <approved> [--deployment-file FILE]
  set-vault-fee <recipient> <managementFeeBps> [--deployment-file FILE]
  configure-term <term> <baseRateBps> <rateScalarBps> [--maturity TIMESTAMP_OR_ISO] [--deployment-file FILE]
  update-mark-rate <term> <markRateBps> [--deployment-file FILE]
  update-collateral-price <priceUsd> [--deployment-file FILE]
  publish-settlement <term> <realizedRateBps> [--deployment-file FILE]
  seed-settlement-liquidity <amount> [--deployment-file FILE]
  fund-insurance <amount> [--deployment-file FILE]
  set-market-risk <maintenanceMarginBps> <liquidationPenaltyBps> <maxLiquidationPortionBps> [--deployment-file FILE]
  set-market-fees <openPositionFeeBps> <closePositionFeeBps> <liquidityWithdrawalCooldown> [--deployment-file FILE]
  set-market-heartbeat <seconds> [--deployment-file FILE]
  pause-vault [--deployment-file FILE]
  unpause-vault [--deployment-file FILE]
  emergency-on [--deployment-file FILE]
  emergency-off [--deployment-file FILE]

Notes:
  - Non-hex term ids and role names are hashed with keccak256.
  - Token/liYIELD amounts use 18 decimals.
  - Collateral price uses USD with 18 decimals, e.g. 1.25
`);
}

function syncDeploymentManifest(fromInput?: string, toInput?: string) {
  const from = resolveDeploymentPath(fromInput);
  const to = resolvePath(toInput ?? defaultWebDeploymentPath);
  copyFileSync(from, to);
  console.log(`Synced deployment manifest: ${from} -> ${to}`);
}

function runDeploy(args: ParsedArgs) {
  const contractsDir = join(repoRoot, "packages/contracts");
  const output = resolveDeploymentPath(flagValue(args, "output"));
  const env = {
    ...process.env,
    PRIVATE_KEY: resolvePrivateKey(args),
    LIYIELD_DEPLOYMENT_OUTPUT_FILE: output,
  };
  const forgeArgs = [
    "script",
    "script/Deploy.s.sol:Deploy",
    "--rpc-url",
    rpcUrl(args),
    "--broadcast",
  ];

  execFileSync("forge", forgeArgs, {
    cwd: contractsDir,
    env,
    stdio: "inherit",
  });

  console.log(`Deployment manifest written to ${output}`);

  if (flagBoolean(args, "sync-web")) {
    syncDeploymentManifest(output, flagValue(args, "web-output"));
  }
}

function runDeployBase(args: ParsedArgs) {
  const contractsDir = join(repoRoot, "packages/contracts");
  const output = flagValue(args, "output")
    ? resolvePath(flagValue(args, "output")!)
    : resolvePath(defaultBaseDeploymentPath);
  const etherscanKey = flagValue(args, "etherscan-api-key") ?? process.env.ETHERSCAN_API_KEY;
  const env = {
    ...process.env,
    PRIVATE_KEY: resolvePrivateKey(args),
    LIYIELD_DEPLOYMENT_OUTPUT_FILE: output,
  };
  const forgeArgs = [
    "script",
    "script/DeployBase.s.sol:DeployBase",
    "--rpc-url",
    rpcUrl(args),
    "--broadcast",
    ...(flagBoolean(args, "verify") && etherscanKey ? ["--verify", "--etherscan-api-key", etherscanKey] : []),
  ];

  execFileSync("forge", forgeArgs, {
    cwd: contractsDir,
    env,
    stdio: "inherit",
  });

  console.log(`Deployment manifest written to ${output}`);

  if (flagBoolean(args, "sync-web")) {
    syncDeploymentManifest(
      output,
      flagValue(args, "web-output") ?? defaultWebBaseDeploymentPath,
    );
  }
}

function runDeployVault(args: ParsedArgs) {
  const contractsDir = join(repoRoot, "packages/contracts");
  const output = flagValue(args, "output")
    ? resolvePath(flagValue(args, "output")!)
    : resolvePath(defaultVaultOnlyDeploymentPath);
  const etherscanKey = flagValue(args, "etherscan-api-key") ?? process.env.ETHERSCAN_API_KEY;
  const env = {
    ...process.env,
    PRIVATE_KEY: resolvePrivateKey(args),
    LIYIELD_DEPLOYMENT_OUTPUT_FILE: output,
  };
  const forgeArgs = [
    "script",
    "script/DeployVaultOnly.s.sol:DeployVaultOnly",
    "--rpc-url",
    rpcUrl(args),
    "--broadcast",
    ...(flagBoolean(args, "verify") && etherscanKey ? ["--verify", "--etherscan-api-key", etherscanKey] : []),
  ];

  execFileSync("forge", forgeArgs, {
    cwd: contractsDir,
    env,
    stdio: "inherit",
  });

  console.log(`Deployment manifest written to ${output}`);

  if (flagBoolean(args, "sync-web")) {
    // `deploy-vault` is often used on Base to iterate on the vault without the market.
    // The web app reads Base vault address from `contracts.base.json`, so keep it in sync
    // unless the user explicitly chose a different web output file.
    let alsoSyncBase = false;
    try {
      const raw = readFileSync(output, "utf8");
      const parsed = JSON.parse(raw) as { chainId?: number };
      alsoSyncBase = parsed.chainId === 8453 && !flagValue(args, "web-output");
    } catch {
      // ignore: if we can't parse, fall back to the original single sync behavior.
    }
    syncDeploymentManifest(
      output,
      flagValue(args, "web-output") ?? defaultWebVaultOnlyDeploymentPath,
    );
    if (alsoSyncBase) {
      syncDeploymentManifest(output, defaultWebBaseDeploymentPath);
    }
  }
}

function runDeployMarket(args: ParsedArgs) {
  const contractsDir = join(repoRoot, "packages/contracts");
  const deploymentFile = resolveDeploymentPath(flagValue(args, "deployment-file") ?? defaultVaultOnlyDeploymentPath);
  const deployment = loadDeployment(deploymentFile);
  const output = flagValue(args, "output") ? resolvePath(flagValue(args, "output")!) : resolvePath(deploymentFile);
  const etherscanKey = flagValue(args, "etherscan-api-key") ?? process.env.ETHERSCAN_API_KEY;

  const usdc = (deployment as unknown as { usdc?: string }).usdc ?? deployment.mockErc20;
  if (!deployment.vault || deployment.vault === zeroAddress) {
    throw new Error(
      `deploy-market requires an existing vault in ${deploymentFile}. Run deploy-vault first (or pass a manifest with "vault").`,
    );
  }

  const env = {
    ...process.env,
    PRIVATE_KEY: resolvePrivateKey(args),
    LIYIELD_DEPLOYMENT_OUTPUT_FILE: output,
    LIYIELD_VAULT: deployment.vault,
    ...(usdc ? { LIYIELD_USDC: usdc } : {}),
  };
  const forgeArgs = [
    "script",
    "script/DeployMarketOnly.s.sol:DeployMarketOnly",
    "--rpc-url",
    rpcUrl(args, deployment),
    "--broadcast",
    ...(flagBoolean(args, "verify") && etherscanKey ? ["--verify", "--etherscan-api-key", etherscanKey] : []),
  ];

  execFileSync("forge", forgeArgs, {
    cwd: contractsDir,
    env,
    stdio: "inherit",
  });

  console.log(`Deployment manifest written to ${output}`);

  if (flagBoolean(args, "sync-web")) {
    syncDeploymentManifest(output, flagValue(args, "web-output") ?? defaultWebVaultOnlyDeploymentPath);
  }
}

function runDeployYieldSwapMarket(args: ParsedArgs) {
  const contractsDir = join(repoRoot, "packages/contracts");
  const deploymentFile = resolveDeploymentPath(flagValue(args, "deployment-file") ?? defaultVaultOnlyDeploymentPath);
  const deployment = loadDeployment(deploymentFile);
  const output = flagValue(args, "output") ? resolvePath(flagValue(args, "output")!) : resolvePath(deploymentFile);
  const etherscanKey = flagValue(args, "etherscan-api-key") ?? process.env.ETHERSCAN_API_KEY;

  const usdc = (deployment as unknown as { usdc?: string }).usdc ?? deployment.mockErc20;
  if (!deployment.vault || deployment.vault === zeroAddress) {
    throw new Error(
      `deploy-yield-swap-market requires an existing vault in ${deploymentFile}. Run deploy-vault first (or pass a manifest with "vault").`,
    );
  }
  if (!deployment.settlementIndex || deployment.settlementIndex === zeroAddress) {
    throw new Error(
      `deploy-yield-swap-market requires an existing settlementIndex in ${deploymentFile}. Run deploy-market first (or pass a manifest with "settlementIndex").`,
    );
  }

  const env = {
    ...process.env,
    PRIVATE_KEY: resolvePrivateKey(args),
    LIYIELD_DEPLOYMENT_OUTPUT_FILE: output,
    LIYIELD_VAULT: deployment.vault,
    LIYIELD_SETTLEMENT_INDEX: deployment.settlementIndex,
    ...(usdc ? { LIYIELD_USDC: usdc } : {}),
  };
  const forgeArgs = [
    "script",
    "script/DeployYieldSwapMarketOnly.s.sol:DeployYieldSwapMarketOnly",
    "--rpc-url",
    rpcUrl(args, deployment),
    "--broadcast",
    ...(flagBoolean(args, "verify") && etherscanKey ? ["--verify", "--etherscan-api-key", etherscanKey] : []),
  ];

  execFileSync("forge", forgeArgs, {
    cwd: contractsDir,
    env,
    stdio: "inherit",
  });

  console.log(`Deployment manifest written to ${output}`);

  if (flagBoolean(args, "sync-web")) {
    syncDeploymentManifest(output, flagValue(args, "web-output") ?? defaultWebVaultOnlyDeploymentPath);
  }
}

function runDeployExecutor(args: ParsedArgs) {
  const contractsDir = join(repoRoot, "packages/contracts");
  const output = flagValue(args, "output")
    ? resolvePath(flagValue(args, "output")!)
    : resolvePath(defaultExecutorDeploymentPath);
  const etherscanKey = flagValue(args, "etherscan-api-key") ?? process.env.ETHERSCAN_API_KEY;
  const env = {
    ...process.env,
    PRIVATE_KEY: resolvePrivateKey(args),
    LIYIELD_DEPLOYMENT_OUTPUT_FILE: output,
  };
  const forgeArgs = [
    "script",
    "script/DeployExecutor.s.sol:DeployExecutor",
    "--rpc-url",
    rpcUrl(args),
    "--broadcast",
    ...(flagBoolean(args, "verify") && etherscanKey ? ["--verify", "--etherscan-api-key", etherscanKey] : []),
  ];

  execFileSync("forge", forgeArgs, {
    cwd: contractsDir,
    env,
    stdio: "inherit",
  });

  console.log(`Deployment manifest written to ${output}`);

  if (flagBoolean(args, "sync-web")) {
    syncDeploymentManifest(
      output,
      flagValue(args, "web-output") ?? defaultWebExecutorDeploymentPath,
    );
  }
}

async function runStatus(args: ParsedArgs) {
  const deployment = loadDeployment(flagValue(args, "deployment-file"));
  const publicClient = createPublicClient({
    chain: defineLocalChain(chainId(args, deployment), rpcUrl(args, deployment)),
    transport: http(rpcUrl(args, deployment)),
  });
  const maybePrivateKey = resolvePrivateKeyMaybe(args);
  const account = maybePrivateKey ? privateKeyToAccount(maybePrivateKey) : null;
  const termInput = flagValue(args, "term-id") ?? deployment.termId ?? deployment.termLabel;
  const termId = termInput ? asTermId(termInput) : null;

  const assetAddress = (await publicClient.readContract({
    address: getAddress(deployment.vault),
    abi: vaultAdminAbi,
    functionName: "asset",
  })) as Address;
  const idleAssets = (await publicClient.readContract({
    address: getAddress(deployment.vault),
    abi: vaultAdminAbi,
    functionName: "availableIdleAssets",
  })) as bigint;
  const totalDeployedAssets = (await publicClient.readContract({
    address: getAddress(deployment.vault),
    abi: vaultAdminAbi,
    functionName: "totalDeployedAssets",
  })) as bigint;
  const feeRecipient = (await publicClient.readContract({
    address: getAddress(deployment.vault),
    abi: vaultAdminAbi,
    functionName: "feeRecipient",
  })) as Address;
  const managementFeeBps = (await publicClient.readContract({
    address: getAddress(deployment.vault),
    abi: vaultAdminAbi,
    functionName: "managementFeeBps",
  })) as bigint;
  const emergencyMode = (await publicClient.readContract({
    address: getAddress(deployment.vault),
    abi: vaultAdminAbi,
    functionName: "emergencyMode",
  })) as boolean;

  const marketAddr = getAddress(deployment.yieldSwapMarket);
  const settlementAddr = getAddress(deployment.settlementIndex);
  const marketDeployed = marketAddr !== zeroAddress;
  const settlementDeployed = settlementAddr !== zeroAddress;

  let settlementLiquidity = 0n;
  let insuranceFundBalance = 0n;
  let collateralPriceUsd = 0n;
  let oracleHeartbeat = 0n;
  if (marketDeployed) {
    settlementLiquidity = (await publicClient.readContract({
      address: marketAddr,
      abi: yieldSwapMarketAdminAbi,
      functionName: "settlementLiquidity",
    })) as bigint;
    insuranceFundBalance = (await publicClient.readContract({
      address: marketAddr,
      abi: yieldSwapMarketAdminAbi,
      functionName: "insuranceFundBalance",
    })) as bigint;
    collateralPriceUsd = (await publicClient.readContract({
      address: marketAddr,
      abi: yieldSwapMarketAdminAbi,
      functionName: "collateralPriceUsd",
    })) as bigint;
    oracleHeartbeat = (await publicClient.readContract({
      address: marketAddr,
      abi: yieldSwapMarketAdminAbi,
      functionName: "oracleHeartbeat",
    })) as bigint;
  }

  let signerLiYield = 0n;
  let signerAsset = 0n;
  if (account) {
    signerLiYield = (await publicClient.readContract({
      address: getAddress(deployment.vault),
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account.address],
    })) as bigint;
    signerAsset = (await publicClient.readContract({
      address: assetAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account.address],
    })) as bigint;
  }

  console.log("Deployment");
  console.table([
    { key: "deploymentFile", value: resolveDeploymentPath(flagValue(args, "deployment-file")) },
    { key: "chainId", value: String(deployment.chainId) },
    { key: "signer", value: account?.address ?? "(read-only)" },
    { key: "mockErc20", value: deployment.mockErc20 },
    { key: "vault", value: deployment.vault },
    { key: "settlementIndex", value: deployment.settlementIndex },
    { key: "yieldSwapMarket", value: deployment.yieldSwapMarket },
  ]);

  console.log("Vault");
  console.table([
    { key: "idleAssets", value: formatUnits(idleAssets, 18) },
    { key: "totalDeployedAssets", value: formatUnits(totalDeployedAssets, 18) },
    { key: "managementFeeBps", value: managementFeeBps.toString() },
    { key: "feeRecipient", value: feeRecipient },
    { key: "emergencyMode", value: String(emergencyMode) },
  ]);

  console.log(marketDeployed ? "Market" : "Market (not deployed in manifest)");
  console.table([
    { key: "settlementLiquidity", value: formatUnits(settlementLiquidity, 18) },
    { key: "insuranceFundBalance", value: formatUnits(insuranceFundBalance, 18) },
    { key: "collateralPriceUsd", value: formatUnits(collateralPriceUsd, 18) },
    { key: "oracleHeartbeatSeconds", value: oracleHeartbeat.toString() },
  ]);

  if (account) {
    console.log("Signer Balances");
    console.table([
      { key: "asset", value: formatUnits(signerAsset, 18) },
      { key: "liYIELD", value: formatUnits(signerLiYield, 18) },
    ]);
  }

  if (termId && marketDeployed && settlementDeployed) {
    const rawTermMarket = (await publicClient.readContract({
      address: marketAddr,
      abi: yieldSwapMarketAdminAbi,
      functionName: "termMarkets",
      args: [termId],
    })) as unknown as readonly [bigint, bigint, bigint, bigint, bigint, bigint, boolean, boolean, bigint];
    const termMarket = {
      baseRateBps: rawTermMarket[0],
      rateScalarBps: rawTermMarket[1],
      maturityTimestamp: rawTermMarket[2],
      markRateBps: rawTermMarket[3],
      longOpenInterest: rawTermMarket[4],
      shortOpenInterest: rawTermMarket[5],
      isConfigured: rawTermMarket[6],
      hasMarkRate: rawTermMarket[7],
    };
    const settlement = (await publicClient.readContract({
      address: settlementAddr,
      abi: settlementIndexAdminAbi,
      functionName: "getSettlement",
      args: [termId],
    })) as readonly [bigint, bigint, boolean];
    console.log("Term");
    console.table([
      { key: "termInput", value: termInput ?? "" },
      { key: "termId", value: termId },
      { key: "isConfigured", value: String(termMarket.isConfigured) },
      { key: "baseRateBps", value: termMarket.baseRateBps.toString() },
      { key: "rateScalarBps", value: termMarket.rateScalarBps.toString() },
      { key: "markRateBps", value: termMarket.markRateBps.toString() },
      { key: "hasMarkRate", value: String(termMarket.hasMarkRate) },
      { key: "maturityTimestamp", value: termMarket.maturityTimestamp.toString() },
      { key: "longOpenInterest", value: formatUnits(termMarket.longOpenInterest, 18) },
      { key: "shortOpenInterest", value: formatUnits(termMarket.shortOpenInterest, 18) },
      { key: "settlementIsSet", value: String(settlement[2]) },
      { key: "settlementRateBps", value: settlement[0].toString() },
      { key: "settlementPublishedAt", value: settlement[1].toString() },
    ]);
  }
}

async function runInit(args: ParsedArgs) {
  const deployment = loadDeployment(flagValue(args, "deployment-file"));
  const { account } = signer(args, deployment);

  const treasuryRecipient = flagValue(args, "treasury-recipient") || serverConfig.keeperExecutorAddress || account.address;
  await writeContractAndWait({
    args,
    deployment,
    address: getAddress(deployment.vault),
    abi: vaultAdminAbi,
    functionName: "setTreasuryRecipient",
    callArgs: [getAddress(treasuryRecipient), true],
  });

  const feeBps = flagValue(args, "management-fee-bps");
  if (feeBps) {
    await writeContractAndWait({
      args,
      deployment,
      address: getAddress(deployment.vault),
      abi: vaultAdminAbi,
      functionName: "setFeeConfig",
      callArgs: [getAddress(flagValue(args, "fee-recipient") ?? account.address), BigInt(feeBps)],
    });
  }

  const riskArgs = [
    flagValue(args, "maintenance-margin-bps"),
    flagValue(args, "liquidation-penalty-bps"),
    flagValue(args, "max-liquidation-portion-bps"),
  ];
  if (riskArgs.every(Boolean)) {
    await writeContractAndWait({
      args,
      deployment,
      address: getAddress(deployment.yieldSwapMarket),
      abi: yieldSwapMarketAdminAbi,
      functionName: "setRiskParameters",
      callArgs: riskArgs.map((value) => BigInt(value!)),
    });
  }

  const feeArgs = [
    flagValue(args, "open-position-fee-bps"),
    flagValue(args, "close-position-fee-bps"),
    flagValue(args, "liquidity-withdrawal-cooldown"),
  ];
  if (feeArgs.every(Boolean)) {
    await writeContractAndWait({
      args,
      deployment,
      address: getAddress(deployment.yieldSwapMarket),
      abi: yieldSwapMarketAdminAbi,
      functionName: "setFeeParameters",
      callArgs: feeArgs.map((value) => BigInt(value!)),
    });
  }

  const heartbeat = flagValue(args, "oracle-heartbeat");
  if (heartbeat) {
    await writeContractAndWait({
      args,
      deployment,
      address: getAddress(deployment.yieldSwapMarket),
      abi: yieldSwapMarketAdminAbi,
      functionName: "setOracleHeartbeat",
      callArgs: [BigInt(heartbeat)],
    });
  }

  const markRateBps = flagValue(args, "mark-rate-bps");
  const collateralPriceUsd = flagValue(args, "collateral-price-usd");
  const termInput = flagValue(args, "term-id") ?? deployment.termId ?? deployment.termLabel;

  if (markRateBps && termInput) {
    await writeContractAndWait({
      args,
      deployment,
      address: getAddress(deployment.yieldSwapMarket),
      abi: yieldSwapMarketAdminAbi,
      functionName: "updateMarkRate",
      callArgs: [asTermId(termInput), BigInt(markRateBps)],
    });
  }

  if (collateralPriceUsd) {
    await writeContractAndWait({
      args,
      deployment,
      address: getAddress(deployment.yieldSwapMarket),
      abi: yieldSwapMarketAdminAbi,
      functionName: "updateCollateralPriceUsd",
      callArgs: [parseUsdPrice(collateralPriceUsd)],
    });
  }

  const settlementSeed = flagValue(args, "seed-settlement-liquidity");
  if (settlementSeed) {
    const amount = parseTokenAmount(settlementSeed);
    await ensureAllowance({
      args,
      deployment,
      token: getAddress(deployment.vault),
      spender: getAddress(deployment.yieldSwapMarket),
      amount,
    });
    await writeContractAndWait({
      args,
      deployment,
      address: getAddress(deployment.yieldSwapMarket),
      abi: yieldSwapMarketAdminAbi,
      functionName: "seedSettlementLiquidity",
      callArgs: [amount],
    });
  }

  const insuranceFunding = flagValue(args, "fund-insurance");
  if (insuranceFunding) {
    const amount = parseTokenAmount(insuranceFunding);
    await ensureAllowance({
      args,
      deployment,
      token: getAddress(deployment.vault),
      spender: getAddress(deployment.yieldSwapMarket),
      amount,
    });
    await writeContractAndWait({
      args,
      deployment,
      address: getAddress(deployment.yieldSwapMarket),
      abi: yieldSwapMarketAdminAbi,
      functionName: "fundInsurance",
      callArgs: [amount],
    });
  }
}

async function main() {
  const args = parseArgv(process.argv.slice(2));

  switch (args.command) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      printHelp();
      return;
    case "deploy":
      runDeploy(args);
      return;
    case "deploy-base":
      runDeployBase(args);
      return;
    case "deploy-vault":
      runDeployVault(args);
      return;
    case "deploy-market":
      runDeployMarket(args);
      return;
    case "deploy-yield-swap-market":
      runDeployYieldSwapMarket(args);
      return;
    case "deploy-executor":
      runDeployExecutor(args);
      return;
    case "sync-deployment":
      syncDeploymentManifest(flagValue(args, "from"), flagValue(args, "to"));
      return;
    case "status":
      await runStatus(args);
      return;
    case "init":
      await runInit(args);
      return;
    case "grant-role": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: addressOfContract(requiredPositional(args, 0, "contract"), deployment),
        abi: accessControlAbi,
        functionName: "grantRole",
        callArgs: [
          roleHex(requiredPositional(args, 1, "role")),
          getAddress(requiredPositional(args, 2, "account")),
        ],
      });
      return;
    }
    case "revoke-role": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: addressOfContract(requiredPositional(args, 0, "contract"), deployment),
        abi: accessControlAbi,
        functionName: "revokeRole",
        callArgs: [
          roleHex(requiredPositional(args, 1, "role")),
          getAddress(requiredPositional(args, 2, "account")),
        ],
      });
      return;
    }
    case "set-treasury-recipient": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.vault),
        abi: vaultAdminAbi,
        functionName: "setTreasuryRecipient",
        callArgs: [
          getAddress(requiredPositional(args, 0, "account")),
          ["1", "true", "yes"].includes(requiredPositional(args, 1, "approved").toLowerCase()),
        ],
      });
      return;
    }
    case "set-vault-fee": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.vault),
        abi: vaultAdminAbi,
        functionName: "setFeeConfig",
        callArgs: [
          getAddress(requiredPositional(args, 0, "recipient")),
          BigInt(requiredPositional(args, 1, "managementFeeBps")),
        ],
      });
      return;
    }
    case "configure-term": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      const maturity = flagValue(args, "maturity");
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.yieldSwapMarket),
        abi: yieldSwapMarketAdminAbi,
        functionName: maturity ? "configureTermWithMaturity" : "configureTerm",
        callArgs: maturity
          ? [
              asTermId(requiredPositional(args, 0, "term")),
              BigInt(requiredPositional(args, 1, "baseRateBps")),
              BigInt(requiredPositional(args, 2, "rateScalarBps")),
              parseTimestamp(maturity),
            ]
          : [
              asTermId(requiredPositional(args, 0, "term")),
              BigInt(requiredPositional(args, 1, "baseRateBps")),
              BigInt(requiredPositional(args, 2, "rateScalarBps")),
            ],
      });
      return;
    }
    case "update-mark-rate": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.yieldSwapMarket),
        abi: yieldSwapMarketAdminAbi,
        functionName: "updateMarkRate",
        callArgs: [
          asTermId(requiredPositional(args, 0, "term")),
          BigInt(requiredPositional(args, 1, "markRateBps")),
        ],
      });
      return;
    }
    case "update-collateral-price": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.yieldSwapMarket),
        abi: yieldSwapMarketAdminAbi,
        functionName: "updateCollateralPriceUsd",
        callArgs: [parseUsdPrice(requiredPositional(args, 0, "priceUsd"))],
      });
      return;
    }
    case "publish-settlement": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.settlementIndex),
        abi: settlementIndexAdminAbi,
        functionName: "setSettlement",
        callArgs: [
          asTermId(requiredPositional(args, 0, "term")),
          BigInt(requiredPositional(args, 1, "realizedRateBps")),
        ],
      });
      return;
    }
    case "seed-settlement-liquidity": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      const amount = parseTokenAmount(requiredPositional(args, 0, "amount"));
      await ensureAllowance({
        args,
        deployment,
        token: getAddress(deployment.vault),
        spender: getAddress(deployment.yieldSwapMarket),
        amount,
      });
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.yieldSwapMarket),
        abi: yieldSwapMarketAdminAbi,
        functionName: "seedSettlementLiquidity",
        callArgs: [amount],
      });
      return;
    }
    case "fund-insurance": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      const amount = parseTokenAmount(requiredPositional(args, 0, "amount"));
      await ensureAllowance({
        args,
        deployment,
        token: getAddress(deployment.vault),
        spender: getAddress(deployment.yieldSwapMarket),
        amount,
      });
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.yieldSwapMarket),
        abi: yieldSwapMarketAdminAbi,
        functionName: "fundInsurance",
        callArgs: [amount],
      });
      return;
    }
    case "set-market-risk": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.yieldSwapMarket),
        abi: yieldSwapMarketAdminAbi,
        functionName: "setRiskParameters",
        callArgs: [
          BigInt(requiredPositional(args, 0, "maintenanceMarginBps")),
          BigInt(requiredPositional(args, 1, "liquidationPenaltyBps")),
          BigInt(requiredPositional(args, 2, "maxLiquidationPortionBps")),
        ],
      });
      return;
    }
    case "set-market-fees": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.yieldSwapMarket),
        abi: yieldSwapMarketAdminAbi,
        functionName: "setFeeParameters",
        callArgs: [
          BigInt(requiredPositional(args, 0, "openPositionFeeBps")),
          BigInt(requiredPositional(args, 1, "closePositionFeeBps")),
          BigInt(requiredPositional(args, 2, "liquidityWithdrawalCooldown")),
        ],
      });
      return;
    }
    case "set-market-heartbeat": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.yieldSwapMarket),
        abi: yieldSwapMarketAdminAbi,
        functionName: "setOracleHeartbeat",
        callArgs: [BigInt(requiredPositional(args, 0, "seconds"))],
      });
      return;
    }
    case "pause-vault": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.vault),
        abi: vaultAdminAbi,
        functionName: "pause",
      });
      return;
    }
    case "unpause-vault": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.vault),
        abi: vaultAdminAbi,
        functionName: "unpause",
      });
      return;
    }
    case "emergency-on": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.vault),
        abi: vaultAdminAbi,
        functionName: "activateEmergencyMode",
      });
      return;
    }
    case "emergency-off": {
      const deployment = loadDeployment(flagValue(args, "deployment-file"));
      await writeContractAndWait({
        args,
        deployment,
        address: getAddress(deployment.vault),
        abi: vaultAdminAbi,
        functionName: "deactivateEmergencyMode",
      });
      return;
    }
    default:
      throw new Error(`Unknown command "${args.command}". Run with help to see supported commands.`);
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("fetch failed") || message.includes("HTTP request failed")) {
    console.error(
      `RPC request failed. Check that the target chain is running and that --rpc-url / LIYIELD_RPC_URL is correct. Current default: ${process.env.LIYIELD_RPC_URL ?? "http://127.0.0.1:8545"}`
    );
  } else {
    console.error(message);
  }
  process.exit(1);
});

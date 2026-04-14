#!/usr/bin/env node
import { readFileSync } from "node:fs";
import process from "node:process";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  getAddress,
  http,
  keccak256,
  toBytes,
  formatUnits,
} from "viem";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");

function parseArgv(argv) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i++) {
    const part = argv[i];
    if (!part.startsWith("--")) continue;
    const key = part.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      flags.set(key, true);
    } else {
      flags.set(key, next);
      i += 1;
    }
  }
  return flags;
}

function flagValue(flags, key) {
  const v = flags.get(key);
  return typeof v === "string" ? v : undefined;
}

function resolvePath(input) {
  if (!input) return input;
  if (isAbsolute(input)) return input;
  return join(repoRoot, input);
}

function loadJson(path) {
  const raw = readFileSync(path, "utf8");
  return JSON.parse(raw);
}

function roleHex(name) {
  // matches on-chain: bytes32 public constant KEEPER_ROLE = keccak256("KEEPER_ROLE")
  return keccak256(toBytes(name));
}

const accessControlAbi = [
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
] ;

const vaultReadAbi = [
  {
    type: "function",
    name: "paused",
    stateMutability: "view",
    inputs: [],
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
    name: "freeIdleAssets",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "pendingRedeemAssetsNeeded",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approvedTreasuryRecipients",
    stateMutability: "view",
    inputs: [{ name: "recipient", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
] ;

const erc20ReadAbi = [
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] ;

const executorReadAbi = [
  {
    type: "function",
    name: "vault",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "lifiRouter",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    type: "function",
    name: "approvedTokens",
    stateMutability: "view",
    inputs: [{ name: "token", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
] ;

async function main() {
  const flags = parseArgv(process.argv.slice(2));
  const deploymentFile =
    resolvePath(flagValue(flags, "deployment-file")) ??
    resolvePath(process.env.LIYIELD_KEEPER_DEPLOYMENT_FILE ?? "packages/contracts/deployments/contracts.base.json");
  const executorFile =
    resolvePath(flagValue(flags, "executor-file")) ??
    resolvePath("packages/contracts/deployments/executor.json");
  const rpcUrl =
    flagValue(flags, "rpc-url") ??
    process.env.LIYIELD_BASE_RPC_URL ??
    process.env.LIYIELD_RPC_URL_8453 ??
    process.env.LIYIELD_RPC_URL ??
    "https://mainnet.base.org";

  const dep = loadJson(deploymentFile);
  const exec = loadJson(executorFile);

  const vault = getAddress(dep.vault);
  const keeper = getAddress(flagValue(flags, "keeper") ?? process.env.LIYIELD_KEEPER_ADDRESS ?? dep.deployer);
  const recipient = getAddress(flagValue(flags, "recipient") ?? process.env.LIYIELD_KEEPER_EXECUTOR_ADDRESS ?? exec.executor);

  const client = createPublicClient({
    transport: http(rpcUrl),
  });

  const [paused, asset, idle, freeIdle, pendingNeeded, approved] = await Promise.all([
    client.readContract({ address: vault, abi: vaultReadAbi, functionName: "paused" }),
    client.readContract({ address: vault, abi: vaultReadAbi, functionName: "asset" }),
    client.readContract({ address: vault, abi: vaultReadAbi, functionName: "availableIdleAssets" }),
    client.readContract({ address: vault, abi: vaultReadAbi, functionName: "freeIdleAssets" }),
    client.readContract({ address: vault, abi: vaultReadAbi, functionName: "pendingRedeemAssetsNeeded" }),
    client.readContract({ address: vault, abi: vaultReadAbi, functionName: "approvedTreasuryRecipients", args: [recipient] }),
  ]);

  const [executorVault, executorRouter, executorTokenApproved] = await Promise.all([
    client.readContract({ address: recipient, abi: executorReadAbi, functionName: "vault" }).catch(() => null),
    client.readContract({ address: recipient, abi: executorReadAbi, functionName: "lifiRouter" }).catch(() => null),
    client.readContract({
      address: recipient,
      abi: executorReadAbi,
      functionName: "approvedTokens",
      args: [getAddress(asset)],
    }).catch(() => null),
  ]);

  const [assetDecimals, vaultAssetBal] = await Promise.all([
    client.readContract({ address: getAddress(asset), abi: erc20ReadAbi, functionName: "decimals" }),
    client.readContract({ address: getAddress(asset), abi: erc20ReadAbi, functionName: "balanceOf", args: [vault] }),
  ]);

  const [hasKeeperRole, hasTreasuryRole] = await Promise.all([
    client.readContract({
      address: vault,
      abi: accessControlAbi,
      functionName: "hasRole",
      args: [roleHex("KEEPER_ROLE"), keeper],
    }),
    client.readContract({
      address: vault,
      abi: accessControlAbi,
      functionName: "hasRole",
      args: [roleHex("TREASURY_ROLE"), keeper],
    }),
  ]);

  const fmt = (x) => formatUnits(x, Number(assetDecimals));

  console.log("LiYield Vault permission preflight");
  console.log(`- deploymentFile: ${deploymentFile}`);
  console.log(`- executorFile:   ${executorFile}`);
  console.log(`- rpcUrl:         ${rpcUrl}`);
  console.log(`- vault:          ${vault}`);
  console.log(`- keeper:         ${keeper}`);
  console.log(`- recipient:      ${recipient}`);
  console.log("");
  console.log("Vault state");
  console.log(`- paused:                    ${paused}`);
  console.log(`- asset:                     ${getAddress(asset)}`);
  console.log(`- vault asset balance:        ${fmt(vaultAssetBal)}`);
  console.log(`- availableIdleAssets():      ${fmt(idle)}`);
  console.log(`- pendingRedeemAssetsNeeded():${fmt(pendingNeeded)}`);
  console.log(`- freeIdleAssets():           ${fmt(freeIdle)}`);
  console.log("");
  console.log("Guards for deployToTargetWithPositionAndExecute()");
  console.log(`- hasRole(KEEPER_ROLE, keeper):      ${hasKeeperRole}`);
  console.log(`- approvedTreasuryRecipients(recipient): ${approved}`);
  console.log(`- hasRole(TREASURY_ROLE, keeper):    ${hasTreasuryRole} (only needed if you expect auto-approval via keeper)`);
  console.log("");
  console.log("Executor sanity checks (for atomic deploy)");
  console.log(`- executor.vault():          ${executorVault ? getAddress(executorVault) : "(unreadable)"}`);
  console.log(`- executor.lifiRouter():      ${executorRouter ? getAddress(executorRouter) : "(unreadable)"}`);
  console.log(`- executor.approvedTokens(asset): ${executorTokenApproved === null ? "(unreadable)" : String(executorTokenApproved)}`);
  console.log("");
  const blockers = [];
  if (paused) blockers.push("vault is paused");
  if (!hasKeeperRole) blockers.push("keeper missing KEEPER_ROLE");
  if (!approved) blockers.push("recipient/executor not approved in approvedTreasuryRecipients");
  if (freeIdle === 0n) blockers.push("freeIdleAssets() is zero (no idle liquidity or all reserved for redeems)");
  if (executorVault && getAddress(executorVault) !== vault) {
    blockers.push(`executor.vault() != vault (executor wired to ${getAddress(executorVault)})`);
  }
  if (executorTokenApproved === false) {
    blockers.push("executor does not approve vault asset token (approvedTokens[asset] = false)");
  }
  if (blockers.length === 0) {
    console.log("Result: OK — preconditions look satisfied.");
  } else {
    console.log("Result: BLOCKED — likely revert reason(s):");
    for (const b of blockers) console.log(`- ${b}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});


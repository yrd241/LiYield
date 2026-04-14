#!/usr/bin/env node
import { readFileSync } from "node:fs";
import process from "node:process";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  decodeErrorResult,
  encodeFunctionData,
  getAddress,
  http,
  keccak256,
  toBytes,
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
  const start = raw.indexOf("{");
  if (start === -1) {
    throw new Error(`No JSON object found in ${path}`);
  }
  return JSON.parse(raw.slice(start));
}

function targetIdHex(targetId) {
  return keccak256(toBytes(targetId));
}

const vaultWriteAbi = [
  {
    type: "function",
    name: "deployToTargetWithPositionAndExecute",
    stateMutability: "payable",
    inputs: [
      { name: "targetId", type: "bytes32" },
      { name: "recipient", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "destinationChainId", type: "uint256" },
      { name: "externalPositionId", type: "bytes32" },
      { name: "lifiCalldata", type: "bytes" },
    ],
    outputs: [{ name: "positionId", type: "uint256" }],
  },
] ;

const executorErrorsAbi = [
  { type: "error", name: "TokenNotApproved", inputs: [{ name: "token", type: "address" }] },
  { type: "error", name: "LifiCallFailed", inputs: [] },
  { type: "error", name: "ZeroAddress", inputs: [] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "OnlyVault", inputs: [] },
] ;

const vaultErrorsAbi = [
  { type: "error", name: "InvalidTarget", inputs: [] },
  { type: "error", name: "InsufficientIdleAssets", inputs: [] },
  { type: "error", name: "TreasuryRecipientNotApproved", inputs: [] },
  { type: "error", name: "InvalidAmount", inputs: [] },
] ;

function tryDecode(abi, data) {
  try {
    const decoded = decodeErrorResult({ abi, data });
    return decoded;
  } catch {
    return null;
  }
}

async function main() {
  const flags = parseArgv(process.argv.slice(2));
  const rpcUrl = flagValue(flags, "rpc-url") ?? process.env.LIYIELD_BASE_RPC_URL ?? process.env.LIYIELD_RPC_URL ?? "";
  if (!rpcUrl) throw new Error("Missing --rpc-url (or LIYIELD_BASE_RPC_URL / LIYIELD_RPC_URL)");

  const resultsFile = resolvePath(flagValue(flags, "results-file") ?? "results.json");
  const results = loadJson(resultsFile);
  const enterRun = results.enterRun;
  if (!enterRun?.tasks?.length) throw new Error("results.json does not contain enterRun.tasks");

  const failing = enterRun.tasks.filter((t) => t.status === "failed");
  if (failing.length === 0) {
    console.log("No failed enter tasks in results.json");
    return;
  }

  const vault = getAddress(results.enterPlan.treasury.treasuryAddress);
  const keeper = getAddress(flagValue(flags, "keeper") ?? "0x888888f3849795a4dDAf31B964Ed2C8fb85998Fa");
  const recipient = getAddress(results.enterPlan.treasury.recipientAddress);

  const client = createPublicClient({ transport: http(rpcUrl) });

  console.log(`rpcUrl:    ${rpcUrl}`);
  console.log(`vault:     ${vault}`);
  console.log(`keeper:    ${keeper}`);
  console.log(`recipient: ${recipient}`);
  console.log("");

  for (const task of failing) {
    const lifiCalldata = task.quote?.transactionRequest?.data;
    if (!lifiCalldata) {
      console.log(`- ${task.taskId}: missing quote.transactionRequest.data`);
      continue;
    }
    const args = [
      targetIdHex(task.targetId),
      recipient,
      BigInt(task.amount),
      BigInt(task.chainId),
      task.externalPositionId,
      lifiCalldata,
    ];

    const data = encodeFunctionData({
      abi: vaultWriteAbi,
      functionName: "deployToTargetWithPositionAndExecute",
      args,
    });

    try {
      await client.request({
        method: "eth_call",
        params: [
          {
            from: keeper,
            to: vault,
            data,
          },
          "latest",
        ],
      });
      console.log(`- ${task.taskId}: call succeeded (unexpected)`);
    } catch (err) {
      const e = err;
      const raw =
        e?.data ??
        e?.error?.data ??
        e?.cause?.data ??
        e?.cause?.error?.data ??
        e?.cause?.cause?.data ??
        e?.cause?.cause?.error?.data;
      console.log(`- ${task.taskId}: reverted`);
      if (typeof raw === "string" && raw.startsWith("0x")) {
        const decodedVault = tryDecode(vaultErrorsAbi, raw);
        const decodedExec = tryDecode(executorErrorsAbi, raw);
        const decoded = decodedVault ?? decodedExec;
        if (decoded) {
          console.log(`  error: ${decoded.errorName}`);
          if (decoded.args && decoded.args.length > 0) {
            console.log(`  args:  ${decoded.args.map(String).join(", ")}`);
          }
        } else {
          console.log(`  raw:   ${raw.slice(0, 74)}${raw.length > 74 ? "…" : ""}`);
        }
      } else {
        const msg = e?.shortMessage ?? e?.message ?? String(e);
        console.log(`  message: ${msg}`);
        if (e?.details) {
          console.log(`  details: ${String(e.details).slice(0, 400)}${String(e.details).length > 400 ? "…" : ""}`);
        }
      }
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});


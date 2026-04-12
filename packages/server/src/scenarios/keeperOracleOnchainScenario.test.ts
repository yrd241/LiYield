import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import test from "node:test";

const ANVIL_PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

type ScenarioInput = {
  allocations?: string[];
  startBalanceUsd?: string;
  endBalanceUsd?: string;
  publishMode?: "position" | "target";
  netFlows?: string;
};

type ScenarioSummary = {
  keeperSummary: { total: number; succeeded: number; failed: number };
  publishMode: "position" | "target";
  positionId?: string;
  positionIds: string[];
  keeperExecutorBalance: string;
  idleAssetsAfterDeploy: string;
  positionReportedValueAfterOracle?: string;
  positionReportedValuesAfterOracle: string[];
  targetDeployedValueAfterOracle: string;
  settlementRateBps: number;
  onchainSettlementRateBps: number;
  onchainSettlementPublished: boolean;
  startReportId: string;
  endReportId: string;
  settlementReportId: string;
};

function onceExit(child: ReturnType<typeof spawn>, name: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    let stdout = "";
    let stderr = "";

    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(`${name} exited with code ${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`));
        return;
      }
      resolvePromise({ stdout, stderr });
    });
  });
}

async function getFreePort(): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("failed to allocate free port"));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolvePromise(port);
      });
    });
    server.once("error", reject);
  });
}

async function waitForRpc(rpcUrl: string, timeoutMs = 15_000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_chainId",
          params: [],
        }),
      });
      if (response.ok) {
        return;
      }
    } catch {
      // Retry until timeout.
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
  }
  throw new Error(`anvil RPC did not become ready within ${timeoutMs}ms`);
}

async function runOnchainScenario(input: ScenarioInput = {}): Promise<ScenarioSummary> {
  const repoRoot = resolve(import.meta.dirname, "../../../..");
  const contractsDir = join(repoRoot, "packages/contracts");
  const deploymentDir = await mkdtemp(join(contractsDir, "deployments/liyield-test-"));
  const deploymentFile = join(deploymentDir, "contracts.local.json");
  const port = await getFreePort();
  const rpcUrl = `http://127.0.0.1:${port}`;

  const anvil = spawn("anvil", ["--host", "127.0.0.1", "--port", String(port)], {
    cwd: repoRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    await waitForRpc(rpcUrl);

    const deploy = spawn(
      "forge",
      ["script", "script/Deploy.s.sol:Deploy", "--rpc-url", rpcUrl, "--broadcast"],
      {
        cwd: contractsDir,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          PRIVATE_KEY: ANVIL_PRIVATE_KEY,
          LIYIELD_DEPLOYMENT_OUTPUT_FILE: deploymentFile,
        },
      }
    );
    await onceExit(deploy, "forge script");

    const scenario = spawn(
      "node",
      ["--import", "tsx", "packages/server/src/scenarios/keeperOracleOnchainScenario.ts"],
      {
        cwd: repoRoot,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          LIYIELD_DYNAMIC_UNIVERSE_ENABLED: "false",
          LIYIELD_KEEPER_DEPLOYMENT_FILE: deploymentFile,
          LIYIELD_KEEPER_PRIVATE_KEY: ANVIL_PRIVATE_KEY,
          LIYIELD_ORACLE_PRIVATE_KEY: ANVIL_PRIVATE_KEY,
          LIYIELD_RPC_URL_31337: rpcUrl,
          LIYIELD_SCENARIO_ALLOCATIONS: input.allocations?.join(",") ?? "1000",
          LIYIELD_SCENARIO_START_BALANCE_USD: input.startBalanceUsd ?? "1000",
          LIYIELD_SCENARIO_END_BALANCE_USD: input.endBalanceUsd ?? "1080",
          LIYIELD_SCENARIO_PUBLISH_MODE: input.publishMode ?? "position",
          LIYIELD_SCENARIO_SETTLEMENT_NET_FLOWS: input.netFlows ?? "0",
        },
      }
    );
    const { stdout } = await onceExit(scenario, "keeperOracleOnchainScenario");
    return JSON.parse(stdout.trim()) as ScenarioSummary;
  } finally {
    anvil.kill("SIGTERM");
  }
}

test("scenario: contracts, keeper, and oracle link together through on-chain adapters", { timeout: 60_000, concurrency: false }, async () => {
  const summary = await runOnchainScenario();

  assert.equal(summary.keeperSummary.total, 1);
  assert.equal(summary.keeperSummary.succeeded, 1);
  assert.equal(summary.keeperSummary.failed, 0);
  assert.equal(summary.publishMode, "position");
  assert.equal(summary.positionId, "1");
  assert.deepEqual(summary.positionIds, ["1"]);
  assert.equal(summary.keeperExecutorBalance, "51000000000000000000000");
  assert.equal(summary.idleAssetsAfterDeploy, "49000000000000000000000");
  assert.equal(summary.positionReportedValueAfterOracle, "1080000000000000000000");
  assert.deepEqual(summary.positionReportedValuesAfterOracle, ["1080000000000000000000"]);
  assert.equal(summary.targetDeployedValueAfterOracle, "1080000000000000000000");
  assert.equal(summary.settlementRateBps, 41714);
  assert.equal(summary.onchainSettlementRateBps, 41714);
  assert.equal(summary.onchainSettlementPublished, true);
  assert.match(summary.startReportId, /^valuation:/);
  assert.match(summary.endReportId, /^valuation:/);
  assert.match(summary.settlementReportId, /^settlement:/);
});

test("scenario: oracle loss path marks position down and settlement clamps negative yield to zero", { timeout: 60_000, concurrency: false }, async () => {
  const summary = await runOnchainScenario({
    startBalanceUsd: "1000",
    endBalanceUsd: "920",
  });

  assert.equal(summary.keeperSummary.succeeded, 1);
  assert.equal(summary.positionReportedValueAfterOracle, "920000000000000000000");
  assert.deepEqual(summary.positionReportedValuesAfterOracle, ["920000000000000000000"]);
  assert.equal(summary.targetDeployedValueAfterOracle, "920000000000000000000");
  assert.equal(summary.settlementRateBps, 0);
  assert.equal(summary.onchainSettlementRateBps, 0);
  assert.equal(summary.onchainSettlementPublished, true);
});

test("scenario: target-level oracle publish updates aggregate target value while position accounting stays unchanged", { timeout: 60_000, concurrency: false }, async () => {
  const summary = await runOnchainScenario({
    publishMode: "target",
    startBalanceUsd: "1000",
    endBalanceUsd: "1040",
  });

  assert.equal(summary.publishMode, "target");
  assert.equal(summary.keeperSummary.succeeded, 1);
  assert.equal(summary.positionReportedValueAfterOracle, "1000000000000000000000");
  assert.deepEqual(summary.positionReportedValuesAfterOracle, ["1000000000000000000000"]);
  assert.equal(summary.targetDeployedValueAfterOracle, "1040000000000000000000");
  assert.equal(summary.settlementRateBps, 20857);
  assert.equal(summary.onchainSettlementRateBps, 20857);
});

test("scenario: multi-position oracle valuation distributes target value proportionally across on-chain positions", { timeout: 60_000, concurrency: false }, async () => {
  const summary = await runOnchainScenario({
    allocations: ["400", "600"],
    startBalanceUsd: "1000",
    endBalanceUsd: "1200",
  });

  assert.equal(summary.keeperSummary.total, 2);
  assert.equal(summary.keeperSummary.succeeded, 2);
  assert.deepEqual(summary.positionIds, ["1", "2"]);
  assert.deepEqual(summary.positionReportedValuesAfterOracle, ["480000000000000000000", "720000000000000000000"]);
  assert.equal(summary.targetDeployedValueAfterOracle, "1200000000000000000000");
  assert.equal(summary.settlementRateBps, 104285);
  assert.equal(summary.onchainSettlementRateBps, 104285);
});

import { serverConfig } from "../config.js";
import type { AllocationPlan, AllocationPlanItem, AllocationPlanRequest, WeightedVault } from "../types.js";
import { buildIndexSnapshot } from "./indexEngine.js";
import { fetchQuoteSummary, type QuoteRequest } from "./lifi.js";

export type QuoteFetcher = (req: QuoteRequest) => ReturnType<typeof fetchQuoteSummary>;
export type SnapshotBuilder = typeof buildIndexSnapshot;

export type AllocationPlanDeps = {
  quoteFetcher?: QuoteFetcher;
  snapshotBuilder?: SnapshotBuilder;
};

export function splitAmount(total: bigint, weightBps: number, assigned: bigint, isLast: boolean): bigint {
  if (isLast) return total - assigned;
  return (total * BigInt(weightBps)) / 10_000n;
}

export function splitWeightedAmounts(total: bigint, vaults: readonly Pick<WeightedVault, "weightBps">[]): bigint[] {
  let assigned = 0n;
  return vaults.map((vault, index) => {
    const amount = splitAmount(total, vault.weightBps, assigned, index === vaults.length - 1);
    assigned += amount;
    return amount;
  });
}

export async function buildAllocationPlan(req: AllocationPlanRequest, deps: AllocationPlanDeps = {}): Promise<AllocationPlan> {
  const mode = req.mode ?? "strategy";
  const total = BigInt(req.investableAmount);
  const recipientAddress = req.recipientAddress ?? req.treasuryAddress;
  const snapshotBuilder = deps.snapshotBuilder ?? buildIndexSnapshot;
  const quoteFetcher = deps.quoteFetcher ?? fetchQuoteSummary;
  const snapshot = await snapshotBuilder(serverConfig.lifiCacheTtlMs, mode, req.etfId);
  const splitAmounts = splitWeightedAmounts(total, snapshot.vaults);

  const allocations: AllocationPlanItem[] = await Promise.all(
    snapshot.vaults.map(async (vault, index) => {
      return quoteAllocation(vault, {
        treasuryChain: req.treasuryChain,
        treasuryToken: req.treasuryToken,
        allocatedAmount: splitAmounts[index].toString(),
        treasuryAddress: req.treasuryAddress,
        recipientAddress,
        slippage: req.slippage ?? 0.005,
        quoteFetcher,
      });
    })
  );

  return {
    computedAt: new Date().toISOString(),
    mode,
    etf: snapshot.etf,
    treasury: {
      chainId: req.treasuryChain,
      token: req.treasuryToken,
      investableAmount: req.investableAmount,
      treasuryAddress: req.treasuryAddress,
      recipientAddress,
      slippage: req.slippage ?? 0.005,
    },
    allocations,
  };
}

async function quoteAllocation(
  vault: WeightedVault,
  input: {
    treasuryChain: number;
    treasuryToken: string;
    allocatedAmount: string;
    treasuryAddress: string;
    recipientAddress: string;
    slippage: number;
    quoteFetcher: QuoteFetcher;
  }
): Promise<AllocationPlanItem> {
  try {
    const quote = await input.quoteFetcher({
      fromChain: input.treasuryChain,
      toChain: vault.chainId,
      fromToken: input.treasuryToken,
      toToken: vault.toToken,
      fromAmount: input.allocatedAmount,
      fromAddress: input.recipientAddress,
      toAddress: input.recipientAddress,
      slippage: input.slippage,
    });

    return {
      targetId: vault.targetId,
      chain: vault.chain,
      chainId: vault.chainId,
      project: vault.project,
      market: vault.market,
      symbol: vault.symbol,
      weightBps: vault.weightBps,
      allocatedAmount: input.allocatedAmount,
      toToken: vault.toToken,
      expectedApy: vault.apy,
      recentApy7d: vault.recentApy7d,
      rank7d: vault.rank7d,
      thesis: vault.thesis,
      quote,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown LI.FI quote error";
    return {
      targetId: vault.targetId,
      chain: vault.chain,
      chainId: vault.chainId,
      project: vault.project,
      market: vault.market,
      symbol: vault.symbol,
      weightBps: vault.weightBps,
      allocatedAmount: input.allocatedAmount,
      toToken: vault.toToken,
      expectedApy: vault.apy,
      recentApy7d: vault.recentApy7d,
      rank7d: vault.rank7d,
      thesis: vault.thesis,
      quote: null,
      error: message,
    };
  }
}

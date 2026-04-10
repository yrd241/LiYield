import type { AllocationPlan, AllocationPlanItem, AllocationPlanRequest, WeightedVault } from "../types.js";
import { buildIndexSnapshot } from "./indexEngine.js";
import { fetchQuoteSummary } from "./lifi.js";

function splitAmount(total: bigint, weightBps: number, assigned: bigint, isLast: boolean): bigint {
  if (isLast) return total - assigned;
  return (total * BigInt(weightBps)) / 10_000n;
}

export async function buildAllocationPlan(req: AllocationPlanRequest): Promise<AllocationPlan> {
  const mode = req.mode ?? "strategy";
  const total = BigInt(req.investableAmount);
  const recipientAddress = req.recipientAddress ?? req.treasuryAddress;
  const snapshot = await buildIndexSnapshot(0, mode, req.etfId);

  let assigned = 0n;
  const allocations: AllocationPlanItem[] = await Promise.all(
    snapshot.vaults.map(async (vault, index) => {
      const allocatedAmount = splitAmount(total, vault.weightBps, assigned, index === snapshot.vaults.length - 1);
      assigned += allocatedAmount;

      return quoteAllocation(vault, {
        treasuryChain: req.treasuryChain,
        treasuryToken: req.treasuryToken,
        allocatedAmount: allocatedAmount.toString(),
        treasuryAddress: req.treasuryAddress,
        recipientAddress,
        slippage: req.slippage ?? 0.005,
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
  }
): Promise<AllocationPlanItem> {
  try {
    const quote = await fetchQuoteSummary({
      fromChain: input.treasuryChain,
      toChain: vault.chainId,
      fromToken: input.treasuryToken,
      toToken: vault.toToken,
      fromAmount: input.allocatedAmount,
      fromAddress: input.treasuryAddress,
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

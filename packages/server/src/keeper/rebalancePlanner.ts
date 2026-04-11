import type { RebalanceDiff } from "../services/rebalance.js";

export type KeeperTaskKind = "exit" | "enter" | "rebalance";

export type KeeperTask = {
  kind: KeeperTaskKind;
  poolId: string;
  chain: string;
  symbol: string;
  previousWeightBps: number;
  nextWeightBps: number;
  deltaWeightBps: number;
};

export type KeeperRebalancePlan = {
  tasks: KeeperTask[];
  exits: KeeperTask[];
  entries: KeeperTask[];
  rebalances: KeeperTask[];
};

export function classifyRebalanceDiff(diff: RebalanceDiff): KeeperTaskKind | null {
  if (diff.previousWeightBps > 0 && diff.nextWeightBps === 0) return "exit";
  if (diff.previousWeightBps === 0 && diff.nextWeightBps > 0) return "enter";
  if (diff.previousWeightBps !== diff.nextWeightBps) return "rebalance";
  return null;
}

export function buildKeeperRebalancePlan(diffs: readonly RebalanceDiff[]): KeeperRebalancePlan {
  const tasks = diffs.flatMap((diff) => {
    const kind = classifyRebalanceDiff(diff);
    if (!kind) return [];
    return [
      {
        kind,
        poolId: diff.poolId,
        chain: diff.chain,
        symbol: diff.symbol,
        previousWeightBps: diff.previousWeightBps,
        nextWeightBps: diff.nextWeightBps,
        deltaWeightBps: diff.deltaWeightBps,
      },
    ];
  });

  return {
    tasks,
    exits: tasks.filter((task) => task.kind === "exit"),
    entries: tasks.filter((task) => task.kind === "enter"),
    rebalances: tasks.filter((task) => task.kind === "rebalance"),
  };
}

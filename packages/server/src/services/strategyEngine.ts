import type { EarnTargetConfig, EtfConfig, EtfStrategyConfig, IndexWeightMode, StrategySummary } from "../types.js";

export function rankTargetsByApy7d(targets: readonly EarnTargetConfig[]): EarnTargetConfig[] {
  return [...targets].sort((a, b) => b.recentApy7d - a.recentApy7d);
}

export function selectTargets(
  targets: readonly EarnTargetConfig[],
  mode: IndexWeightMode,
  topN: number
): EarnTargetConfig[] {
  const ranked = rankTargetsByApy7d(targets);
  return mode === "equal" ? ranked : ranked.slice(0, topN);
}

export function computeEqualWeights(count: number): number[] {
  if (count === 0) return [];
  const base = Math.floor(10_000 / count);
  const remainder = 10_000 - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

export function nextWeeklyRebalanceAt(now: Date): string {
  const next = new Date(now);
  next.setUTCDate(next.getUTCDate() + 7);
  return next.toISOString();
}

export function buildStrategySummary(
  etf: EtfConfig,
  strategy: EtfStrategyConfig,
  candidateTargets: readonly EarnTargetConfig[],
  selectedTargets: readonly EarnTargetConfig[],
  now: Date
): StrategySummary {
  return {
    id: strategy.id,
    name: strategy.name,
    description: strategy.description,
    rebalanceCadence: strategy.rebalanceCadence,
    lookbackDays: strategy.lookbackDays,
    selectionMetric: strategy.selectionMetric,
    selectionTopN: strategy.selectionTopN,
    weighting: strategy.weighting,
    candidateCount: candidateTargets.length,
    selectedCount: selectedTargets.length,
    nextRebalanceAt: nextWeeklyRebalanceAt(now),
  };
}

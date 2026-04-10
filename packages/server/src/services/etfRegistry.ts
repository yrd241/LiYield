import { defaultEarnTargets, defaultEtfId, defaultEtfs, defaultStrategies } from "../config.js";
import type { EarnTargetConfig, EtfConfig, EtfStrategyConfig } from "../types.js";

export function getEtfConfig(etfId = defaultEtfId): EtfConfig {
  const etf = defaultEtfs.find((item) => item.id === etfId);
  if (!etf) {
    throw new Error(`Unknown ETF: ${etfId}`);
  }
  return etf;
}

export function listEtfs(): EtfConfig[] {
  return [...defaultEtfs];
}

export function getStrategyConfig(strategyId: string): EtfStrategyConfig {
  const strategy = defaultStrategies.find((item) => item.id === strategyId);
  if (!strategy) {
    throw new Error(`Unknown strategy: ${strategyId}`);
  }
  return strategy;
}

export function getTargetById(targetId: string): EarnTargetConfig {
  const target = defaultEarnTargets.find((item) => item.id === targetId);
  if (!target) {
    throw new Error(`Unknown target: ${targetId}`);
  }
  return target;
}

export function resolveCandidateTargets(strategy: EtfStrategyConfig): EarnTargetConfig[] {
  return strategy.candidateTargetIds.map(getTargetById);
}

import type { LeaderboardEntry } from './aggregation.js';

export type ParetoXAxis = 'modelDurationSec' | 'wallClockSec' | 'costUsd' | 'reasoningTokens';

export interface ParetoPoint {
  entityKey: string;
  displayLabel: string;
  canonicalModelId: string | null;
  provider: string | null;
  providers: string[];
  effortTier: string | null;
  harness: string | null;
  elo: number;
  avgScore: number;
  xValue: number;
  reasoningTokens: number | null;
  isParetoOptimal: boolean;
}

function getX(entry: LeaderboardEntry, axis: ParetoXAxis): number | null {
  switch (axis) {
    case 'modelDurationSec':
      return entry.avgModelDurationSec;
    case 'wallClockSec':
      return entry.avgWallClockSec;
    case 'costUsd':
      return entry.avgCostUsd;
    case 'reasoningTokens':
      return entry.avgReasoningTokens;
  }
}

export function computeParetoFrontier(
  entries: readonly LeaderboardEntry[],
  axis: ParetoXAxis,
  yMetric: 'avgScore' | 'elo' = 'avgScore',
): ParetoPoint[] {
  const candidates: ParetoPoint[] = [];
  for (const entry of entries) {
    const xValue = getX(entry, axis);
    if (xValue === null || !Number.isFinite(xValue)) continue;
    candidates.push({
      entityKey: entry.entityKey,
      displayLabel: entry.displayLabel,
      canonicalModelId: entry.canonicalModelId,
      provider: entry.provider,
      providers: entry.providers,
      effortTier: entry.effortTier,
      harness: entry.harness,
      elo: entry.elo,
      avgScore: entry.avgScore,
      xValue,
      reasoningTokens: entry.avgReasoningTokens,
      isParetoOptimal: false,
    });
  }

  for (const point of candidates) {
    const y = yMetric === 'elo' ? point.elo : point.avgScore;
    const dominated = candidates.some((other) => {
      if (other.entityKey === point.entityKey) return false;
      const oy = yMetric === 'elo' ? other.elo : other.avgScore;
      return other.xValue <= point.xValue && oy >= y && (other.xValue < point.xValue || oy > y);
    });
    point.isParetoOptimal = !dominated;
  }

  return candidates.sort((a, b) => a.xValue - b.xValue);
}

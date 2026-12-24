import type { EffortTier, PurityLevel, RunStatus, SliceMode, TelemetryTier } from '../types/taxonomy.js';
import type { HardChecks } from '../types/bundle.js';
import { computeBradleyTerryElo, type MatchExperiment } from './bradley-terry.js';

export interface AggregationRecord {
  experimentId: string;
  experimentTitle: string;
  domain: string;
  createdAt: string;
  runKey: string;
  canonicalModelId: string;
  rawModelId: string;
  provider: string | null;
  effortRaw: string;
  effortTier: EffortTier;
  harness: string;
  telemetryTier: TelemetryTier;
  status: RunStatus;
  purity: PurityLevel;
  totalScore: number;
  grade: string;
  dimensionScores: Record<string, number>;
  wallClockSec: number | null;
  modelDurationSec: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  reportedCostUsd: number | null;
  estimatedCostUsd: number | null;
  turnCount: number | null;
  toolCallCount: number | null;
  toolErrorCount: number | null;
  thinkChars: number | null;
  peakThinkChars: number | null;
  hardChecks: HardChecks | null;
  judgeModel?: string;
  experimentMeanScore?: number;
  experimentPairWinRate?: number;
}

export type ConfidenceLevel = 'low' | 'medium' | 'high';

export interface AggregationOptions {
  mergeProviders?: boolean;
}

export interface LeaderboardEntry {
  entityKey: string;
  displayLabel: string;
  canonicalModelId: string | null;
  provider: string | null;
  providers: string[];
  effortTier: EffortTier | null;
  harness: string | null;
  elo: number;
  eloLow: number;
  eloHigh: number;
  wins: number;
  losses: number;
  ties: number;
  matches: number;
  winRate: number;
  sampleCount: number;
  experimentCount: number;
  confidenceLevel: ConfidenceLevel;
  avgScore: number;
  medianScore: number;
  p10Score: number;
  minScore: number;
  maxScore: number;
  failRate: number;
  avgRelativeMargin: number;
  hardCheckPassRate: number | null;
  avgWallClockSec: number | null;
  avgModelDurationSec: number | null;
  avgReasoningTokens: number | null;
  avgCostUsd: number | null;
  costIsEstimated: boolean;
  avgTurns: number | null;
  avgToolsPerTurn: number | null;
  toolErrorRate: number | null;
  dimensionAverages: Record<string, number>;
}

export interface RecommendationSpotlight {
  ceiling: LeaderboardEntry | null;
  mostReliable: LeaderboardEntry | null;
  fastest: LeaderboardEntry | null;
  bestValue: LeaderboardEntry | null;
}

export function buildEntityIdentity(
  rec: Pick<AggregationRecord, 'canonicalModelId' | 'provider' | 'effortTier' | 'harness'>,
  sliceMode: SliceMode,
  options: AggregationOptions = {},
): {
  entityKey: string;
  displayLabel: string;
  canonicalModelId: string | null;
  provider: string | null;
  effortTier: EffortTier | null;
  harness: string | null;
} {
  const mergeProviders = options.mergeProviders ?? false;
  const providerKey = rec.provider ?? 'unknown';

  if (sliceMode === 'same-agent') {
    if (!mergeProviders) {
      return {
        entityKey: `${rec.canonicalModelId}::${rec.effortTier}::${providerKey}`,
        displayLabel: rec.provider
          ? `${rec.canonicalModelId} (${rec.effortTier}) [${rec.provider}]`
          : `${rec.canonicalModelId} (${rec.effortTier})`,
        canonicalModelId: rec.canonicalModelId,
        provider: rec.provider,
        effortTier: rec.effortTier,
        harness: null,
      };
    }
    return {
      entityKey: `${rec.canonicalModelId}::${rec.effortTier}`,
      displayLabel: `${rec.canonicalModelId} (${rec.effortTier})`,
      canonicalModelId: rec.canonicalModelId,
      provider: null,
      effortTier: rec.effortTier,
      harness: null,
    };
  }
  if (sliceMode === 'compare-harness') {
    return {
      entityKey: `${rec.harness}::${rec.effortTier}`,
      displayLabel: `${rec.harness} (${rec.effortTier})`,
      canonicalModelId: null,
      provider: null,
      effortTier: rec.effortTier,
      harness: rec.harness,
    };
  }
  if (sliceMode === 'compare-provider') {
    return {
      entityKey: `${providerKey}::${rec.effortTier}`,
      displayLabel: `${providerKey} (${rec.effortTier})`,
      canonicalModelId: null,
      provider: rec.provider ?? 'unknown',
      effortTier: rec.effortTier,
      harness: null,
    };
  }
  if (!mergeProviders) {
    return {
      entityKey: `${rec.canonicalModelId}::${rec.effortTier}::${providerKey}::${rec.harness}`,
      displayLabel: rec.provider
        ? `${rec.canonicalModelId} (${rec.effortTier}) [${rec.provider}] @ ${rec.harness}`
        : `${rec.canonicalModelId} (${rec.effortTier}) @ ${rec.harness}`,
      canonicalModelId: rec.canonicalModelId,
      provider: rec.provider,
      effortTier: rec.effortTier,
      harness: rec.harness,
    };
  }
  return {
    entityKey: `${rec.canonicalModelId}::${rec.effortTier}::${rec.harness}`,
    displayLabel: `${rec.canonicalModelId} (${rec.effortTier}) @ ${rec.harness}`,
    canonicalModelId: rec.canonicalModelId,
    provider: null,
    effortTier: rec.effortTier,
    harness: rec.harness,
  };
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0] ?? 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const current = sorted[base] ?? 0;
  const next = sorted[base + 1] ?? current;
  return current + rest * (next - current);
}

function confidenceFromCount(count: number): ConfidenceLevel {
  if (count >= 8) return 'high';
  if (count >= 3) return 'medium';
  return 'low';
}

function evaluateHardChecksPassed(checks: HardChecks | null): boolean | null {
  if (!checks) return null;
  const flags: boolean[] = [];
  for (const val of [
    checks.buildPass,
    checks.testsPass,
    checks.lintPass,
    checks.typecheckPass,
    checks.rulesCompliant,
  ]) {
    if (typeof val === 'boolean') flags.push(val);
  }
  if (checks.customChecks) {
    for (const val of Object.values(checks.customChecks)) {
      if (typeof val === 'boolean') flags.push(val);
    }
  }
  if (flags.length === 0) return null;
  return flags.every(Boolean);
}

export function computeLeaderboard(
  records: readonly AggregationRecord[],
  sliceMode: SliceMode,
  options: AggregationOptions = {},
): LeaderboardEntry[] {
  if (records.length === 0) return [];

  // Experiment means for relative margin calculation
  const expMeans = new Map<string, number>();
  const expScores = new Map<string, number[]>();
  const matchExperimentsMap = new Map<string, MatchExperiment>();

  for (const rec of records) {
    const arr = expScores.get(rec.experimentId) ?? [];
    arr.push(rec.totalScore);
    expScores.set(rec.experimentId, arr);

    const id = buildEntityIdentity(rec, sliceMode, options);
    let me = matchExperimentsMap.get(rec.experimentId);
    if (!me) {
      me = { experimentId: rec.experimentId, entries: [] };
      matchExperimentsMap.set(rec.experimentId, me);
    }
    me.entries.push({ entityKey: id.entityKey, score: rec.totalScore });
  }

  for (const [expId, arr] of expScores.entries()) {
    expMeans.set(expId, mean(arr) ?? 0);
  }

  const btMap = computeBradleyTerryElo([...matchExperimentsMap.values()]);

  const buckets = new Map<
    string,
    {
      identity: ReturnType<typeof buildEntityIdentity>;
      records: AggregationRecord[];
    }
  >();

  for (const rec of records) {
    const identity = buildEntityIdentity(rec, sliceMode, options);
    const existing = buckets.get(identity.entityKey);
    if (existing) {
      existing.records.push(rec);
    } else {
      buckets.set(identity.entityKey, { identity, records: [rec] });
    }
  }

  const entries: LeaderboardEntry[] = [];

  for (const { identity, records: group } of buckets.values()) {
    const scores = group.map((r) => r.totalScore).sort((a, b) => a - b);
    const margins = group.map(
      (r) => r.totalScore - (r.experimentMeanScore ?? expMeans.get(r.experimentId) ?? r.totalScore),
    );
    const failCount = group.filter((r) => r.totalScore < 75 || r.status !== 'completed').length;
    const expCount = new Set(group.map((r) => r.experimentId)).size;

    const hardFlags = group
      .map((r) => evaluateHardChecksPassed(r.hardChecks))
      .filter((v): v is boolean => v !== null);

    const wallValues = group.map((r) => r.wallClockSec).filter((v): v is number => v !== null && Number.isFinite(v));
    const modelDurValues = group
      .map((r) => r.modelDurationSec)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const reasonValues = group
      .map((r) => r.reasoningTokens)
      .filter((v): v is number => v !== null && Number.isFinite(v));

    let costIsEstimated = false;
    const costValues: number[] = [];
    for (const r of group) {
      if (r.reportedCostUsd !== null && r.reportedCostUsd > 0) {
        costValues.push(r.reportedCostUsd);
      } else if (r.estimatedCostUsd !== null && r.estimatedCostUsd > 0) {
        costValues.push(r.estimatedCostUsd);
        costIsEstimated = true;
      }
    }

    const turnValues = group.map((r) => r.turnCount).filter((v): v is number => v !== null && v > 0);
    const toolsPerTurnValues = group
      .filter((r) => r.turnCount !== null && r.turnCount > 0 && r.toolCallCount !== null)
      .map((r) => (r.toolCallCount as number) / (r.turnCount as number));
    const totalToolCalls = group.reduce((acc, r) => acc + (r.toolCallCount ?? 0), 0);
    const totalToolErrors = group.reduce((acc, r) => acc + (r.toolErrorCount ?? 0), 0);

    const dimSums = new Map<string, { sum: number; count: number }>();
    for (const r of group) {
      for (const [k, v] of Object.entries(r.dimensionScores)) {
        const cur = dimSums.get(k);
        if (cur) {
          cur.sum += v;
          cur.count += 1;
        } else {
          dimSums.set(k, { sum: v, count: 1 });
        }
      }
    }
    const dimensionAverages: Record<string, number> = {};
    for (const [k, v] of dimSums.entries()) {
      dimensionAverages[k] = round1(v.sum / v.count);
    }

    const bt = btMap.get(identity.entityKey);
    const providers = [
      ...new Set(group.map((r) => r.provider).filter((v): v is string => v !== null)),
    ].sort();

    entries.push({
      entityKey: identity.entityKey,
      displayLabel: identity.displayLabel,
      canonicalModelId: identity.canonicalModelId,
      provider: identity.provider,
      providers,
      effortTier: identity.effortTier,
      harness: identity.harness,
      elo: bt?.elo ?? 1500,
      eloLow: bt?.eloLow ?? 1500,
      eloHigh: bt?.eloHigh ?? 1500,
      wins: bt?.wins ?? 0,
      losses: bt?.losses ?? 0,
      ties: bt?.ties ?? 0,
      matches: bt?.matches ?? 0,
      winRate: bt?.winRate ?? 0,
      sampleCount: group.length,
      experimentCount: expCount,
      confidenceLevel: confidenceFromCount(group.length),
      avgScore: round1(mean(scores) ?? 0),
      medianScore: round1(quantile(scores, 0.5)),
      p10Score: round1(quantile(scores, 0.1)),
      minScore: round1(scores[0] ?? 0),
      maxScore: round1(scores[scores.length - 1] ?? 0),
      failRate: round1((failCount / group.length) * 100),
      avgRelativeMargin: round1(mean(margins) ?? 0),
      hardCheckPassRate:
        hardFlags.length > 0
          ? round1((hardFlags.filter(Boolean).length / hardFlags.length) * 100)
          : null,
      avgWallClockSec: wallValues.length > 0 ? round1(mean(wallValues) ?? 0) : null,
      avgModelDurationSec: modelDurValues.length > 0 ? round1(mean(modelDurValues) ?? 0) : null,
      avgReasoningTokens: reasonValues.length > 0 ? Math.round(mean(reasonValues) ?? 0) : null,
      avgCostUsd: costValues.length > 0 ? round4(mean(costValues) ?? 0) : null,
      costIsEstimated,
      avgTurns: turnValues.length > 0 ? round1(mean(turnValues) ?? 0) : null,
      avgToolsPerTurn:
        toolsPerTurnValues.length > 0 ? Math.round((mean(toolsPerTurnValues) ?? 0) * 100) / 100 : null,
      toolErrorRate:
        totalToolCalls > 0 ? round1((totalToolErrors / totalToolCalls) * 100) : null,
      dimensionAverages,
    });
  }

  entries.sort((a, b) => b.elo - a.elo || b.avgScore - a.avgScore);
  return entries;
}

export function computeRecommendations(entries: readonly LeaderboardEntry[]): RecommendationSpotlight {
  if (entries.length === 0) {
    return { ceiling: null, mostReliable: null, fastest: null, bestValue: null };
  }

  const ceiling = entries[0] ?? null;

  const mostReliable =
    [...entries].sort(
      (a, b) =>
        a.failRate - b.failRate ||
        b.p10Score - a.p10Score ||
        b.minScore - a.minScore ||
        b.avgScore - a.avgScore,
    )[0] ?? null;

  const qualifyingForSpeed = entries.filter((e) => e.avgScore >= 75);
  const speedPool = qualifyingForSpeed.length > 0 ? qualifyingForSpeed : entries;
  const withLatency = speedPool.filter(
    (e) => e.avgModelDurationSec !== null || e.avgWallClockSec !== null,
  );
  const fastest =
    withLatency.sort((a, b) => {
      const ta = a.avgModelDurationSec ?? a.avgWallClockSec ?? Number.POSITIVE_INFINITY;
      const tb = b.avgModelDurationSec ?? b.avgWallClockSec ?? Number.POSITIVE_INFINITY;
      return ta - tb;
    })[0] ?? null;

  const valuePool = qualifyingForSpeed.length > 0 ? qualifyingForSpeed : entries;
  const withCost = valuePool.filter((e) => e.avgCostUsd !== null && e.avgCostUsd > 0);
  let bestValue: LeaderboardEntry | null = null;
  if (withCost.length > 0) {
    bestValue =
      withCost.sort(
        (a, b) => b.avgScore / (b.avgCostUsd as number) - a.avgScore / (a.avgCostUsd as number),
      )[0] ?? null;
  } else {
    const withTok = valuePool.filter(
      (e) => e.avgReasoningTokens !== null && e.avgReasoningTokens > 0,
    );
    bestValue =
      withTok.sort(
        (a, b) =>
          b.avgScore / (b.avgReasoningTokens as number) -
          a.avgScore / (a.avgReasoningTokens as number),
      )[0] ?? null;
  }

  return { ceiling, mostReliable, fastest, bestValue };
}

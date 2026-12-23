import { EFFORT_TIER_ORDER, type EffortTier } from '../types/taxonomy.js';
import type { AggregationRecord } from './aggregation.js';

export interface EffortTierPoint {
  effortTier: EffortTier;
  sampleCount: number;
  avgScore: number;
  avgModelDurationSec: number | null;
  avgWallClockSec: number | null;
  avgReasoningTokens: number | null;
  avgCostUsd: number | null;
}

export interface EffortScalingOptions {
  mergeProviders?: boolean;
}

export interface EffortTransition {
  canonicalModelId: string;
  provider: string | null;
  harness: string;
  fromTier: EffortTier;
  toTier: EffortTier;
  pairedCount: number;
  deltaScore: number;
  deltaModelDurationSec: number | null;
  deltaReasoningTokens: number | null;
  deltaCostUsd: number | null;
  scorePer10kReasoningTokens: number | null;
  isOverthinkingRegression: boolean;
}

export interface ModelEffortSeries {
  canonicalModelId: string;
  provider: string | null;
  providers: string[];
  harness: string;
  points: EffortTierPoint[];
  transitions: EffortTransition[];
}

export interface EffortScalingResult {
  series: ModelEffortSeries[];
  regressions: EffortTransition[];
  pairedExperimentCount: number;
}

function avg(arr: readonly number[]): number | null {
  if (arr.length === 0) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function tierIndex(tier: EffortTier): number {
  return EFFORT_TIER_ORDER.indexOf(tier);
}

export function computeEffortScaling(
  records: readonly AggregationRecord[],
  options: EffortScalingOptions = {},
): EffortScalingResult {
  const mergeProviders = options.mergeProviders ?? false;

  // Strictly pair within (experimentId, canonicalModelId, provider, harness) having >= 2 distinct ordered tiers
  const expGroups = new Map<string, AggregationRecord[]>();
  for (const rec of records) {
    if (tierIndex(rec.effortTier) < 0) continue;
    const key = `${rec.experimentId}\0${rec.canonicalModelId}\0${rec.provider ?? ''}\0${rec.harness}`;
    const arr = expGroups.get(key) ?? [];
    arr.push(rec);
    expGroups.set(key, arr);
  }

  const pairedExpIds = new Set<string>();
  const modelHarnessTiers = new Map<string, Map<EffortTier, AggregationRecord[]>>();
  const seriesMeta = new Map<
    string,
    { canonicalModelId: string; provider: string | null; harness: string }
  >();
  const transitionPairs = new Map<
    string,
    Array<{
      from: AggregationRecord;
      to: AggregationRecord;
      seriesKey: string;
      canonicalModelId: string;
      provider: string | null;
      harness: string;
    }>
  >();

  for (const group of expGroups.values()) {
    const byTier = new Map<EffortTier, AggregationRecord>();
    for (const r of group) {
      if (!byTier.has(r.effortTier)) {
        byTier.set(r.effortTier, r);
      }
    }
    if (byTier.size < 2) continue;

    const first = group[0];
    if (!first) continue;
    pairedExpIds.add(first.experimentId);

    const seriesProvider = mergeProviders ? null : first.provider;
    const seriesKey = mergeProviders
      ? `${first.canonicalModelId}\0\0${first.harness}`
      : `${first.canonicalModelId}\0${first.provider ?? ''}\0${first.harness}`;

    if (!seriesMeta.has(seriesKey)) {
      seriesMeta.set(seriesKey, {
        canonicalModelId: first.canonicalModelId,
        provider: seriesProvider,
        harness: first.harness,
      });
    }

    const tierBucket = modelHarnessTiers.get(seriesKey) ?? new Map<EffortTier, AggregationRecord[]>();
    for (const [tier, rec] of byTier.entries()) {
      const list = tierBucket.get(tier) ?? [];
      list.push(rec);
      tierBucket.set(tier, list);
    }
    modelHarnessTiers.set(seriesKey, tierBucket);

    const ordered = [...byTier.entries()].sort((a, b) => tierIndex(a[0]) - tierIndex(b[0]));
    for (let i = 0; i < ordered.length - 1; i += 1) {
      const fromPair = ordered[i];
      const toPair = ordered[i + 1];
      if (!fromPair || !toPair) continue;
      const tKey = `${seriesKey}\0${fromPair[0]}\0${toPair[0]}`;
      const list = transitionPairs.get(tKey) ?? [];
      list.push({
        from: fromPair[1],
        to: toPair[1],
        seriesKey,
        canonicalModelId: first.canonicalModelId,
        provider: seriesProvider,
        harness: first.harness,
      });
      transitionPairs.set(tKey, list);
    }
  }

  const transitionsBySeries = new Map<string, EffortTransition[]>();
  const regressions: EffortTransition[] = [];

  for (const list of transitionPairs.values()) {
    const head = list[0];
    if (!head) continue;
    const dScores = list.map((p) => p.to.totalScore - p.from.totalScore);
    const dModelDur = list
      .filter((p) => p.from.modelDurationSec !== null && p.to.modelDurationSec !== null)
      .map((p) => (p.to.modelDurationSec as number) - (p.from.modelDurationSec as number));
    const dReason = list
      .filter((p) => p.from.reasoningTokens !== null && p.to.reasoningTokens !== null)
      .map((p) => (p.to.reasoningTokens as number) - (p.from.reasoningTokens as number));
    const dCost = list
      .map((p) => {
        const fc = p.from.reportedCostUsd ?? p.from.estimatedCostUsd;
        const tc = p.to.reportedCostUsd ?? p.to.estimatedCostUsd;
        return fc !== null && tc !== null ? tc - fc : null;
      })
      .filter((v): v is number => v !== null);

    const deltaScore = Math.round((avg(dScores) ?? 0) * 10) / 10;
    const deltaReasoningTokens = dReason.length > 0 ? Math.round(avg(dReason) ?? 0) : null;
    const deltaModelDurationSec =
      dModelDur.length > 0 ? Math.round((avg(dModelDur) ?? 0) * 10) / 10 : null;
    const deltaCostUsd = dCost.length > 0 ? Math.round((avg(dCost) ?? 0) * 10000) / 10000 : null;

    const scorePer10kReasoningTokens =
      deltaReasoningTokens !== null && deltaReasoningTokens > 0
        ? Math.round(((deltaScore / deltaReasoningTokens) * 10000) * 100) / 100
        : null;

    const isOverthinkingRegression =
      deltaReasoningTokens !== null && deltaReasoningTokens > 0 && deltaScore < 0;

    const transition: EffortTransition = {
      canonicalModelId: head.canonicalModelId,
      provider: head.provider,
      harness: head.harness,
      fromTier: head.from.effortTier,
      toTier: head.to.effortTier,
      pairedCount: list.length,
      deltaScore,
      deltaModelDurationSec,
      deltaReasoningTokens,
      deltaCostUsd,
      scorePer10kReasoningTokens,
      isOverthinkingRegression,
    };

    const arr = transitionsBySeries.get(head.seriesKey) ?? [];
    arr.push(transition);
    transitionsBySeries.set(head.seriesKey, arr);

    if (isOverthinkingRegression) regressions.push(transition);
  }

  const series: ModelEffortSeries[] = [];
  for (const [seriesKey, tierMap] of modelHarnessTiers.entries()) {
    const meta = seriesMeta.get(seriesKey);
    if (!meta) continue;
    const providerSet = new Set<string>();
    const points: EffortTierPoint[] = [...tierMap.entries()]
      .sort((a, b) => tierIndex(a[0]) - tierIndex(b[0]))
      .map(([effortTier, recs]) => {
        for (const r of recs) {
          if (r.provider !== null) providerSet.add(r.provider);
        }
        const scores = recs.map((r) => r.totalScore);
        const mDur = recs
          .map((r) => r.modelDurationSec)
          .filter((v): v is number => v !== null);
        const wDur = recs.map((r) => r.wallClockSec).filter((v): v is number => v !== null);
        const rTok = recs
          .map((r) => r.reasoningTokens)
          .filter((v): v is number => v !== null);
        const costs = recs
          .map((r) => r.reportedCostUsd ?? r.estimatedCostUsd)
          .filter((v): v is number => v !== null && v > 0);
        return {
          effortTier,
          sampleCount: recs.length,
          avgScore: Math.round((avg(scores) ?? 0) * 10) / 10,
          avgModelDurationSec: mDur.length > 0 ? Math.round((avg(mDur) ?? 0) * 10) / 10 : null,
          avgWallClockSec: wDur.length > 0 ? Math.round((avg(wDur) ?? 0) * 10) / 10 : null,
          avgReasoningTokens: rTok.length > 0 ? Math.round(avg(rTok) ?? 0) : null,
          avgCostUsd: costs.length > 0 ? Math.round((avg(costs) ?? 0) * 10000) / 10000 : null,
        };
      });

    const transitions = (transitionsBySeries.get(seriesKey) ?? []).sort(
      (a, b) => tierIndex(a.fromTier) - tierIndex(b.fromTier),
    );
    series.push({
      canonicalModelId: meta.canonicalModelId,
      provider: meta.provider,
      providers: [...providerSet].sort(),
      harness: meta.harness,
      points,
      transitions,
    });
  }

  series.sort(
    (a, b) =>
      a.canonicalModelId.localeCompare(b.canonicalModelId) ||
      (a.provider ?? '').localeCompare(b.provider ?? '') ||
      a.harness.localeCompare(b.harness),
  );

  return {
    series,
    regressions,
    pairedExperimentCount: pairedExpIds.size,
  };
}

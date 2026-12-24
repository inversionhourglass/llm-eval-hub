import {
  DEFAULT_DRIFT_DETECTION_SETTINGS,
  type DriftDetectionSettings,
  type DriftStatus,
  type EffortTier,
  type RunStatus,
  type SliceMode,
  type TimeBucket,
} from '../types/taxonomy.js';
import { parseDateBoundMs, parseTimestampMs } from '../normalize/time.js';
import { buildEntityIdentity, type AggregationRecord } from './aggregation.js';

const MS_PER_DAY = 86_400_000;
const TIE_TOLERANCE = 1.0;

export interface WindowStats {
  experimentCount: number;
  sampleCount: number;
  avgScore: number | null;
  avgRelativeMargin: number | null;
  winRate: number | null;
  failRate: number | null;
  judges: string[];
}

export interface EntityDrift {
  entityKey: string;
  displayLabel: string;
  canonicalModelId: string | null;
  provider: string | null;
  effortTier: EffortTier | null;
  harness: string | null;
  status: DriftStatus;
  recent: WindowStats;
  baseline: WindowStats;
  deltaRelativeMargin: number | null;
  deltaAvgScore: number | null;
  deltaWinRate: number | null;
  deltaFailRate: number | null;
  judgeMismatch: boolean;
  reasonCodes: string[];
}

export interface DriftAnalysisResult {
  recentWindow: { from: string; to: string };
  baselineWindow: { to: string };
  settings: DriftDetectionSettings;
  degradedCount: number;
  watchCount: number;
  improvedCount: number;
  alerts: EntityDrift[];
  byEntityKey: Record<string, EntityDrift>;
}

export interface TimeSeriesBucketPoint {
  bucket: string;
  sampleCount: number;
  experimentCount: number;
  avgScore: number;
  avgRelativeMargin: number;
  winRate: number;
  failRate: number;
}

export interface MultiEntityTimeSeries {
  bucket: 'day' | 'week' | 'month';
  buckets: string[];
  series: Array<{
    entityKey: string;
    displayLabel: string;
    points: Array<TimeSeriesBucketPoint | null>;
  }>;
}

export interface EntityTimelinePoint {
  experimentId: string;
  experimentTitle: string;
  domain: string;
  createdAt: string;
  totalScore: number;
  relativeMargin: number;
  rollingAvgScore: number;
  rollingAvgRelativeMargin: number;
  status: RunStatus;
  effortTier: EffortTier;
  provider: string | null;
  harness: string;
  grade: string;
}

export interface EntityTimelineResult {
  rollingWindow: number;
  baselineAvgScore: number | null;
  baselineAvgRelativeMargin: number | null;
  points: EntityTimelinePoint[];
}

export interface DriftSplitOptions {
  dateFrom?: string;
  dateTo?: string;
  defaultRecentDays: number;
  nowMs?: number;
}

export interface DriftComputeOptions {
  mergeProviders?: boolean;
  dateFrom?: string;
  dateTo?: string;
  settings?: Partial<DriftDetectionSettings>;
  nowMs?: number;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function resolveDriftSettings(partial?: Partial<DriftDetectionSettings>): DriftDetectionSettings {
  return {
    defaultRecentDays:
      partial?.defaultRecentDays ?? DEFAULT_DRIFT_DETECTION_SETTINGS.defaultRecentDays,
    minSamples: partial?.minSamples ?? DEFAULT_DRIFT_DETECTION_SETTINGS.minSamples,
    warningMarginDrop:
      partial?.warningMarginDrop ?? DEFAULT_DRIFT_DETECTION_SETTINGS.warningMarginDrop,
    criticalMarginDrop:
      partial?.criticalMarginDrop ?? DEFAULT_DRIFT_DETECTION_SETTINGS.criticalMarginDrop,
    failRateSpikePp: partial?.failRateSpikePp ?? DEFAULT_DRIFT_DETECTION_SETTINGS.failRateSpikePp,
  };
}

function computePairWinRateForScore(
  score: number,
  peerScores: readonly number[],
  tieTolerance = TIE_TOLERANCE,
): number {
  if (peerScores.length <= 1) return 50;
  let wins = 0;
  let total = 0;
  let skippedSelf = false;
  for (const other of peerScores) {
    if (!skippedSelf && other === score) {
      skippedSelf = true;
      continue;
    }
    total += 1;
    const diff = score - other;
    if (Math.abs(diff) <= tieTolerance) wins += 0.5;
    else if (diff > 0) wins += 1;
  }
  return total > 0 ? round1((wins / total) * 100) : 50;
}

/**
 * Fill missing `experimentMeanScore` and `experimentPairWinRate` values using
 * all records sharing each `experimentId` in the provided collection.
 */
export function enrichExperimentContext(
  records: readonly AggregationRecord[],
): AggregationRecord[] {
  const scoresByExp = new Map<string, number[]>();
  for (const r of records) {
    if (r.experimentMeanScore !== undefined && r.experimentPairWinRate !== undefined) continue;
    const list = scoresByExp.get(r.experimentId);
    if (list) list.push(r.totalScore);
    else scoresByExp.set(r.experimentId, [r.totalScore]);
  }

  if (scoresByExp.size === 0) return [...records];

  const meansByExp = new Map<string, number>();
  for (const [expId, scores] of scoresByExp.entries()) {
    meansByExp.set(expId, mean(scores) ?? 0);
  }

  return records.map((r) => {
    if (r.experimentMeanScore !== undefined && r.experimentPairWinRate !== undefined) {
      return r;
    }
    const scores = scoresByExp.get(r.experimentId) ?? [r.totalScore];
    return {
      ...r,
      experimentMeanScore: r.experimentMeanScore ?? (meansByExp.get(r.experimentId) ?? r.totalScore),
      experimentPairWinRate:
        r.experimentPairWinRate ?? computePairWinRateForScore(r.totalScore, scores),
    };
  });
}

function getRelativeMargin(rec: AggregationRecord): number {
  return rec.totalScore - (rec.experimentMeanScore ?? rec.totalScore);
}

function getRecordWinRate(rec: AggregationRecord): number {
  return rec.experimentPairWinRate ?? 50;
}

function computeWindowStats(records: readonly AggregationRecord[]): WindowStats {
  if (records.length === 0) {
    return {
      experimentCount: 0,
      sampleCount: 0,
      avgScore: null,
      avgRelativeMargin: null,
      winRate: null,
      failRate: null,
      judges: [],
    };
  }
  const expIds = new Set<string>();
  const judges = new Set<string>();
  let scoreSum = 0;
  let marginSum = 0;
  let winRateSum = 0;
  let failCount = 0;

  for (const r of records) {
    expIds.add(r.experimentId);
    if (r.judgeModel) judges.add(r.judgeModel);
    scoreSum += r.totalScore;
    marginSum += getRelativeMargin(r);
    winRateSum += getRecordWinRate(r);
    if (r.totalScore < 75 || r.status !== 'completed') failCount += 1;
  }

  const n = records.length;
  return {
    experimentCount: expIds.size,
    sampleCount: n,
    avgScore: round1(scoreSum / n),
    avgRelativeMargin: round1(marginSum / n),
    winRate: round1(winRateSum / n),
    failRate: round1((failCount / n) * 100),
    judges: [...judges].sort(),
  };
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function evaluateDriftClassification(
  recent: WindowStats,
  baseline: WindowStats,
  settings: DriftDetectionSettings,
): {
  status: DriftStatus;
  deltaRelativeMargin: number | null;
  deltaAvgScore: number | null;
  deltaWinRate: number | null;
  deltaFailRate: number | null;
  judgeMismatch: boolean;
  reasonCodes: string[];
} {
  const deltaRelativeMargin =
    recent.avgRelativeMargin !== null && baseline.avgRelativeMargin !== null
      ? round1(recent.avgRelativeMargin - baseline.avgRelativeMargin)
      : null;
  const deltaAvgScore =
    recent.avgScore !== null && baseline.avgScore !== null
      ? round1(recent.avgScore - baseline.avgScore)
      : null;
  const deltaWinRate =
    recent.winRate !== null && baseline.winRate !== null
      ? round1(recent.winRate - baseline.winRate)
      : null;
  const deltaFailRate =
    recent.failRate !== null && baseline.failRate !== null
      ? round1(recent.failRate - baseline.failRate)
      : null;

  const judgeMismatch =
    recent.judges.length > 0 &&
    baseline.judges.length > 0 &&
    !areStringArraysEqual(recent.judges, baseline.judges);

  if (
    recent.experimentCount < settings.minSamples ||
    baseline.experimentCount < settings.minSamples ||
    deltaRelativeMargin === null
  ) {
    return {
      status: 'insufficient',
      deltaRelativeMargin,
      deltaAvgScore,
      deltaWinRate,
      deltaFailRate,
      judgeMismatch,
      reasonCodes: ['insufficient-samples'],
    };
  }

  const reasonCodes: string[] = [];
  let status: DriftStatus = 'stable';

  if (deltaRelativeMargin <= -settings.criticalMarginDrop) {
    status = 'degraded';
    reasonCodes.push('critical-margin-drop');
  } else if (
    deltaRelativeMargin <= -settings.warningMarginDrop &&
    deltaFailRate !== null &&
    deltaFailRate >= settings.failRateSpikePp
  ) {
    status = 'degraded';
    reasonCodes.push('margin-and-fail-spike');
  } else if (deltaRelativeMargin <= -settings.warningMarginDrop) {
    status = 'watch';
    reasonCodes.push('warning-margin-drop');
  } else if (deltaWinRate !== null && deltaWinRate <= -15 && deltaRelativeMargin < -1.0) {
    status = 'watch';
    reasonCodes.push('win-rate-drop');
  } else if (deltaAvgScore !== null && deltaAvgScore <= -5.0 && deltaRelativeMargin < -1.5) {
    status = 'watch';
    reasonCodes.push('score-drop');
  } else if (deltaRelativeMargin >= settings.warningMarginDrop) {
    status = 'improved';
    reasonCodes.push('margin-improved');
  }

  if (judgeMismatch) {
    reasonCodes.push('judge-mismatch');
  }

  return {
    status,
    deltaRelativeMargin,
    deltaAvgScore,
    deltaWinRate,
    deltaFailRate,
    judgeMismatch,
    reasonCodes,
  };
}

export function splitRecordsForDrift(
  allRecords: readonly AggregationRecord[],
  options: DriftSplitOptions,
): {
  recent: AggregationRecord[];
  baseline: AggregationRecord[];
  recentStartMs: number;
  recentEndMs: number;
} {
  const anchorMs = options.nowMs ?? Date.now();
  const fromMs = parseDateBoundMs(options.dateFrom, 'start');
  const toMs = parseDateBoundMs(options.dateTo, 'end');

  let recentStartMs: number;
  let recentEndMs: number;
  if (fromMs !== null) {
    recentStartMs = fromMs;
    recentEndMs = toMs ?? anchorMs;
  } else if (toMs !== null) {
    recentEndMs = toMs;
    recentStartMs = toMs - options.defaultRecentDays * MS_PER_DAY;
  } else {
    recentEndMs = anchorMs;
    recentStartMs = anchorMs - options.defaultRecentDays * MS_PER_DAY;
  }

  const recent: AggregationRecord[] = [];
  const baseline: AggregationRecord[] = [];
  for (const r of allRecords) {
    const ts = parseTimestampMs(r.createdAt);
    if (ts === null) continue;
    if (ts >= recentStartMs && ts <= recentEndMs) {
      recent.push(r);
    } else if (ts < recentStartMs) {
      baseline.push(r);
    }
  }

  return { recent, baseline, recentStartMs, recentEndMs };
}

export function computeDriftAnalysis(
  allRecords: readonly AggregationRecord[],
  sliceMode: SliceMode,
  options: DriftComputeOptions = {},
): DriftAnalysisResult {
  const settings = resolveDriftSettings(options.settings);
  const enriched = enrichExperimentContext(allRecords);
  const { recent, baseline, recentStartMs, recentEndMs } = splitRecordsForDrift(enriched, {
    dateFrom: options.dateFrom,
    dateTo: options.dateTo,
    defaultRecentDays: settings.defaultRecentDays,
    nowMs: options.nowMs,
  });

  const mergeProviders = options.mergeProviders === true;
  type Identity = ReturnType<typeof buildEntityIdentity>;
  const recentMap = new Map<string, { identity: Identity; records: AggregationRecord[] }>();
  const baselineMap = new Map<string, { identity: Identity; records: AggregationRecord[] }>();
  const allEntityKeys = new Set<string>();

  for (const rec of recent) {
    const identity = buildEntityIdentity(rec, sliceMode, { mergeProviders });
    allEntityKeys.add(identity.entityKey);
    const bucket = recentMap.get(identity.entityKey);
    if (bucket) bucket.records.push(rec);
    else recentMap.set(identity.entityKey, { identity, records: [rec] });
  }

  for (const rec of baseline) {
    const identity = buildEntityIdentity(rec, sliceMode, { mergeProviders });
    allEntityKeys.add(identity.entityKey);
    const bucket = baselineMap.get(identity.entityKey);
    if (bucket) bucket.records.push(rec);
    else baselineMap.set(identity.entityKey, { identity, records: [rec] });
  }

  const byEntityKey: Record<string, EntityDrift> = {};
  const alerts: EntityDrift[] = [];
  let degradedCount = 0;
  let watchCount = 0;
  let improvedCount = 0;

  for (const key of allEntityKeys) {
    const recBucket = recentMap.get(key);
    const baseBucket = baselineMap.get(key);
    const identity = recBucket?.identity ?? baseBucket?.identity;
    if (!identity) continue;

    const recentStats = computeWindowStats(recBucket?.records ?? []);
    const baselineStats = computeWindowStats(baseBucket?.records ?? []);
    const evaluated = evaluateDriftClassification(recentStats, baselineStats, settings);

    const drift: EntityDrift = {
      entityKey: identity.entityKey,
      displayLabel: identity.displayLabel,
      canonicalModelId: identity.canonicalModelId,
      provider: identity.provider,
      effortTier: identity.effortTier,
      harness: identity.harness,
      status: evaluated.status,
      recent: recentStats,
      baseline: baselineStats,
      deltaRelativeMargin: evaluated.deltaRelativeMargin,
      deltaAvgScore: evaluated.deltaAvgScore,
      deltaWinRate: evaluated.deltaWinRate,
      deltaFailRate: evaluated.deltaFailRate,
      judgeMismatch: evaluated.judgeMismatch,
      reasonCodes: evaluated.reasonCodes,
    };

    byEntityKey[key] = drift;
    if (drift.status === 'degraded') {
      degradedCount += 1;
      alerts.push(drift);
    } else if (drift.status === 'watch') {
      watchCount += 1;
      alerts.push(drift);
    } else if (drift.status === 'improved') {
      improvedCount += 1;
    }
  }

  const rankStatus = (s: DriftStatus): number => (s === 'degraded' ? 0 : s === 'watch' ? 1 : 2);
  alerts.sort(
    (a, b) =>
      rankStatus(a.status) - rankStatus(b.status) ||
      (a.deltaRelativeMargin ?? 0) - (b.deltaRelativeMargin ?? 0),
  );

  return {
    recentWindow: {
      from: new Date(recentStartMs).toISOString(),
      to: new Date(recentEndMs).toISOString(),
    },
    baselineWindow: {
      to: new Date(recentStartMs).toISOString(),
    },
    settings,
    degradedCount,
    watchCount,
    improvedCount,
    alerts,
    byEntityKey,
  };
}

export function computeSingleEntityDrift(
  domainAllRecords: readonly AggregationRecord[],
  entityMeta: {
    entityKey: string;
    displayLabel: string;
    canonicalModelId: string | null;
    provider: string | null;
    effortTier: EffortTier | null;
    harness: string | null;
  },
  options: {
    dateFrom?: string;
    dateTo?: string;
    settings?: Partial<DriftDetectionSettings>;
    nowMs?: number;
  } = {},
): EntityDrift | null {
  if (domainAllRecords.length === 0) return null;
  const settings = resolveDriftSettings(options.settings);
  const enriched = enrichExperimentContext(domainAllRecords);
  const { recent, baseline } = splitRecordsForDrift(enriched, {
    dateFrom: options.dateFrom,
    dateTo: options.dateTo,
    defaultRecentDays: settings.defaultRecentDays,
    nowMs: options.nowMs,
  });

  const recentStats = computeWindowStats(recent);
  const baselineStats = computeWindowStats(baseline);
  const evaluated = evaluateDriftClassification(recentStats, baselineStats, settings);

  return {
    entityKey: entityMeta.entityKey,
    displayLabel: entityMeta.displayLabel,
    canonicalModelId: entityMeta.canonicalModelId,
    provider: entityMeta.provider,
    effortTier: entityMeta.effortTier,
    harness: entityMeta.harness,
    status: evaluated.status,
    recent: recentStats,
    baseline: baselineStats,
    deltaRelativeMargin: evaluated.deltaRelativeMargin,
    deltaAvgScore: evaluated.deltaAvgScore,
    deltaWinRate: evaluated.deltaWinRate,
    deltaFailRate: evaluated.deltaFailRate,
    judgeMismatch: evaluated.judgeMismatch,
    reasonCodes: evaluated.reasonCodes,
  };
}

function formatUtcBucket(tsMs: number, bucket: 'day' | 'week' | 'month'): string {
  const d = new Date(tsMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  if (bucket === 'month') return `${year}-${month}`;
  if (bucket === 'day') {
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  // ISO week start (Monday) in UTC
  const dayOfWeek = d.getUTCDay(); // 0=Sun..6=Sat
  const offset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(Date.UTC(year, d.getUTCMonth(), d.getUTCDate() + offset));
  const my = monday.getUTCFullYear();
  const mm = String(monday.getUTCMonth() + 1).padStart(2, '0');
  const md = String(monday.getUTCDate()).padStart(2, '0');
  return `${my}-${mm}-${md}`;
}

function resolveAutoBucket(records: readonly AggregationRecord[]): 'day' | 'week' | 'month' {
  let minMs = Number.POSITIVE_INFINITY;
  let maxMs = Number.NEGATIVE_INFINITY;
  for (const r of records) {
    const ts = parseTimestampMs(r.createdAt);
    if (ts === null) continue;
    if (ts < minMs) minMs = ts;
    if (ts > maxMs) maxMs = ts;
  }
  if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) return 'day';
  const spanDays = (maxMs - minMs) / MS_PER_DAY;
  if (spanDays <= 21) return 'day';
  if (spanDays <= 120) return 'week';
  return 'month';
}

export function computeMultiEntityTimeSeries(
  records: readonly AggregationRecord[],
  sliceMode: SliceMode,
  options: {
    mergeProviders?: boolean;
    bucket?: TimeBucket;
    maxEntities?: number;
    topEntityKeys?: readonly string[];
  } = {},
): MultiEntityTimeSeries {
  const requestedBucket = options.bucket ?? 'auto';
  const resolvedBucket: 'day' | 'week' | 'month' =
    requestedBucket === 'auto' ? resolveAutoBucket(records) : requestedBucket;
  const maxEntities = options.maxEntities ?? 6;
  const mergeProviders = options.mergeProviders === true;

  if (records.length === 0) {
    return { bucket: resolvedBucket, buckets: [], series: [] };
  }

  const enriched = enrichExperimentContext(records);
  const entityLabels = new Map<string, string>();
  const entityCounts = new Map<string, number>();
  const bucketSet = new Set<string>();
  const grouped = new Map<string, Map<string, AggregationRecord[]>>();

  for (const rec of enriched) {
    const ts = parseTimestampMs(rec.createdAt);
    if (ts === null) continue;
    const bucketKey = formatUtcBucket(ts, resolvedBucket);
    bucketSet.add(bucketKey);

    const identity = buildEntityIdentity(rec, sliceMode, { mergeProviders });
    entityLabels.set(identity.entityKey, identity.displayLabel);
    entityCounts.set(identity.entityKey, (entityCounts.get(identity.entityKey) ?? 0) + 1);

    let entityBuckets = grouped.get(identity.entityKey);
    if (!entityBuckets) {
      entityBuckets = new Map<string, AggregationRecord[]>();
      grouped.set(identity.entityKey, entityBuckets);
    }
    const arr = entityBuckets.get(bucketKey);
    if (arr) arr.push(rec);
    else entityBuckets.set(bucketKey, [rec]);
  }

  const buckets = [...bucketSet].sort();

  let chosenKeys: string[];
  if (options.topEntityKeys && options.topEntityKeys.length > 0) {
    chosenKeys = options.topEntityKeys.filter((k) => grouped.has(k)).slice(0, maxEntities);
  } else {
    chosenKeys = [...entityCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, maxEntities)
      .map(([k]) => k);
  }

  const series = chosenKeys.map((entityKey) => {
    const entityBuckets = grouped.get(entityKey);
    const points: Array<TimeSeriesBucketPoint | null> = buckets.map((bucket) => {
      const list = entityBuckets?.get(bucket);
      if (!list || list.length === 0) return null;
      const stats = computeWindowStats(list);
      return {
        bucket,
        sampleCount: stats.sampleCount,
        experimentCount: stats.experimentCount,
        avgScore: stats.avgScore ?? 0,
        avgRelativeMargin: stats.avgRelativeMargin ?? 0,
        winRate: stats.winRate ?? 0,
        failRate: stats.failRate ?? 0,
      };
    });
    return {
      entityKey,
      displayLabel: entityLabels.get(entityKey) ?? entityKey,
      points,
    };
  });

  return { bucket: resolvedBucket, buckets, series };
}

export function computeEntityTimeline(
  scopedRecords: readonly AggregationRecord[],
  options: {
    rollingWindow?: number;
    baselineRecords?: readonly AggregationRecord[];
  } = {},
): EntityTimelineResult {
  const rollingWindow = Math.max(1, options.rollingWindow ?? 5);
  const sorted = [...scopedRecords].sort((a, b) => {
    const ta = parseTimestampMs(a.createdAt) ?? 0;
    const tb = parseTimestampMs(b.createdAt) ?? 0;
    return ta - tb;
  });

  const points: EntityTimelinePoint[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const rec = sorted[i];
    if (!rec) continue;
    const start = Math.max(0, i - rollingWindow + 1);
    let scoreSum = 0;
    let marginSum = 0;
    const count = i - start + 1;
    for (let j = start; j <= i; j += 1) {
      const item = sorted[j];
      if (!item) continue;
      scoreSum += item.totalScore;
      marginSum += getRelativeMargin(item);
    }
    points.push({
      experimentId: rec.experimentId,
      experimentTitle: rec.experimentTitle,
      domain: rec.domain,
      createdAt: rec.createdAt,
      totalScore: round1(rec.totalScore),
      relativeMargin: round1(getRelativeMargin(rec)),
      rollingAvgScore: round1(scoreSum / count),
      rollingAvgRelativeMargin: round1(marginSum / count),
      status: rec.status,
      effortTier: rec.effortTier,
      provider: rec.provider,
      harness: rec.harness,
      grade: rec.grade,
    });
  }

  const base = options.baselineRecords ?? [];
  const baselineAvgScore =
    base.length > 0 ? round1(base.reduce((s, r) => s + r.totalScore, 0) / base.length) : null;
  const baselineAvgRelativeMargin =
    base.length > 0
      ? round1(base.reduce((s, r) => s + getRelativeMargin(r), 0) / base.length)
      : null;

  return {
    rollingWindow,
    baselineAvgScore,
    baselineAvgRelativeMargin,
    points,
  };
}

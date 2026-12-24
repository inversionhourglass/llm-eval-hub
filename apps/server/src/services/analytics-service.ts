import {
  computeDriftAnalysis,
  computeEffortScaling,
  computeEntityTimeline,
  computeLeaderboard,
  computeMultiEntityTimeSeries,
  computeParetoFrontier,
  computeRecommendations,
  computeSingleEntityDrift,
  getHarnessCapability,
  parseDateBoundMs,
  parseTimestampMs,
  resolveCanonicalProvider,
  splitRecordsForDrift,
  type AggregationRecord,
  type EffortTier,
  type HardChecks,
  type JudgingMode,
  type ParetoXAxis,
  type PurityLevel,
  type RunStatus,
  type SliceMode,
  type TelemetryTier,
  type TimeBucket,
} from '@llm-eval-hub/schema';
import type { HubDatabase } from '../db/database.js';
import { cachedAnalytics } from './analytics-cache.js';

export interface AnalyticsFilter {
  domain?: string;
  namespace?: string;
  tags?: string[];
  complexity?: string;
  clarity?: string;
  repoType?: string;
  harness?: string;
  canonicalModel?: string;
  provider?: string;
  mergeProviders?: boolean;
  judgeModel?: string;
  judgingMode?: JudgingMode;
  purity?: PurityLevel[];
  sliceMode?: SliceMode;
  paretoX?: ParetoXAxis;
  bucket?: TimeBucket;
  dateFrom?: string;
  dateTo?: string;
  nowMs?: number;
}

interface JoinedRow {
  experiment_id: string;
  experiment_title: string;
  domain: string;
  created_at: string;
  tags_json: string;
  complexity: string;
  clarity: string;
  repo_type: string;
  judge_model: string;
  judging_mode: string;
  run_key: string;
  canonical_model_id: string;
  raw_model_id: string;
  provider: string | null;
  effort_raw: string;
  effort_tier: string;
  harness: string;
  telemetry_tier: string;
  status: string;
  purity: string;
  total_score: number;
  grade: string;
  dimension_scores_json: string;
  wall_clock_sec: number | null;
  model_duration_sec: number | null;
  reasoning_tokens: number | null;
  total_tokens: number | null;
  reported_cost_usd: number | null;
  estimated_cost_usd: number | null;
  turn_count: number | null;
  tool_call_count: number | null;
  tool_error_count: number | null;
  think_chars: number | null;
  peak_think_chars: number | null;
  hard_checks_json: string | null;
}

interface ExpRunScoreRow {
  experiment_id: string;
  run_key: string;
  total_score: number;
}

function getCacheNowBucketMs(explicitNowMs?: number): number {
  if (explicitNowMs !== undefined) return explicitNowMs;
  return Math.floor(Date.now() / 60_000) * 60_000;
}

function filterRecordsByDateRange(
  records: readonly AggregationRecord[],
  dateFrom?: string,
  dateTo?: string,
): AggregationRecord[] {
  const fromMs = parseDateBoundMs(dateFrom, 'start');
  const toMs = parseDateBoundMs(dateTo, 'end');
  if (fromMs === null && toMs === null) return [...records];

  return records.filter((r) => {
    const ts = parseTimestampMs(r.createdAt);
    if (ts === null) return false;
    if (fromMs !== null && ts < fromMs) return false;
    if (toMs !== null && ts > toMs) return false;
    return true;
  });
}

function summarizeRecordMetadata(records: readonly AggregationRecord[], tagsByExp: Map<string, string[]>) {
  const tagSet = new Set<string>();
  const harnessSet = new Set<string>();
  const modelSet = new Set<string>();
  const providerSet = new Set<string>();
  const judgeSet = new Set<string>();
  let hasTaintedRuns = false;

  for (const r of records) {
    const tags = tagsByExp.get(r.experimentId);
    if (tags) {
      for (const t of tags) tagSet.add(t);
    }
    harnessSet.add(r.harness);
    modelSet.add(r.canonicalModelId);
    if (r.provider !== null) providerSet.add(r.provider);
    if (r.judgeModel) judgeSet.add(r.judgeModel);
    if (r.purity === 'tainted') hasTaintedRuns = true;
  }

  return {
    judgesPresent: [...judgeSet].sort(),
    availableTags: [...tagSet].sort(),
    availableHarnesses: [...harnessSet].sort(),
    availableModels: [...modelSet].sort(),
    availableProviders: [...providerSet].sort(),
    hasTaintedRuns,
  };
}

/**
 * Attach experiment-wide `experimentMeanScore` and pairwise `experimentPairWinRate`
 * computed across ALL primary runs in each experiment, ensuring accurate relative
 * margins and win rates even when the active query filters to a single model/provider/harness.
 */
function attachExperimentContextStats(
  db: HubDatabase,
  records: AggregationRecord[],
): AggregationRecord[] {
  if (records.length === 0) return records;

  const expIds = [...new Set(records.map((r) => r.experimentId))];
  const scoresByExp = new Map<string, Array<{ runKey: string; score: number }>>();

  const chunkSize = 400;
  for (let i = 0; i < expIds.length; i += chunkSize) {
    const chunk = expIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db.sqlite
      .prepare(`
        SELECT r.experiment_id, r.run_key, s.total_score
        FROM run_scores s
        JOIN evaluations ev ON ev.id = s.evaluation_id AND ev.is_primary = 1
        JOIN runs r ON r.id = s.run_id
        WHERE r.experiment_id IN (${placeholders})
      `)
      .all(...chunk) as unknown as ExpRunScoreRow[];

    for (const row of rows) {
      const list = scoresByExp.get(row.experiment_id);
      const entry = { runKey: row.run_key, score: Number(row.total_score) };
      if (list) list.push(entry);
      else scoresByExp.set(row.experiment_id, [entry]);
    }
  }

  const meanByExp = new Map<string, number>();
  const winRateByKey = new Map<string, number>();

  for (const [expId, entries] of scoresByExp.entries()) {
    const sum = entries.reduce((acc, e) => acc + e.score, 0);
    meanByExp.set(expId, sum / entries.length);

    for (const a of entries) {
      let wins = 0;
      let total = 0;
      for (const b of entries) {
        if (a.runKey === b.runKey) continue;
        total += 1;
        const diff = a.score - b.score;
        if (Math.abs(diff) <= 1.0) wins += 0.5;
        else if (diff > 0) wins += 1;
      }
      const winRate = total > 0 ? Math.round((wins / total) * 1000) / 10 : 50;
      winRateByKey.set(`${expId}\0${a.runKey}`, winRate);
    }
  }

  return records.map((r) => ({
    ...r,
    experimentMeanScore: meanByExp.get(r.experimentId) ?? r.totalScore,
    experimentPairWinRate: winRateByKey.get(`${r.experimentId}\0${r.runKey}`) ?? 50,
  }));
}

function queryJoinedRecords(
  db: HubDatabase,
  filter: AnalyticsFilter,
  options: { applyDateFilter?: boolean } = {},
): {
  records: AggregationRecord[];
  tagsByExp: Map<string, string[]>;
  judgesPresent: string[];
  availableTags: string[];
  availableHarnesses: string[];
  availableModels: string[];
  availableProviders: string[];
  hasTaintedRuns: boolean;
} {
  const applyDateFilter = options.applyDateFilter !== false;
  const where: string[] = ['ev.is_primary = 1'];
  const params: Array<string | number> = [];

  if (filter.domain) {
    where.push('e.domain = ?');
    params.push(filter.domain);
  }
  if (filter.namespace) {
    where.push('e.namespace = ?');
    params.push(filter.namespace);
  }
  if (filter.complexity) {
    where.push('e.complexity = ?');
    params.push(filter.complexity);
  }
  if (filter.clarity) {
    where.push('e.clarity = ?');
    params.push(filter.clarity);
  }
  if (filter.repoType) {
    where.push('e.repo_type = ?');
    params.push(filter.repoType);
  }
  if (filter.harness) {
    where.push('r.harness = ?');
    params.push(filter.harness);
  }
  if (filter.canonicalModel) {
    where.push('r.canonical_model_id = ?');
    params.push(filter.canonicalModel);
  }
  if (filter.judgeModel) {
    where.push('ev.judge_model = ?');
    params.push(filter.judgeModel);
  }
  if (filter.judgingMode) {
    where.push('ev.judging_mode = ?');
    params.push(filter.judgingMode);
  }

  const purityList = filter.purity && filter.purity.length > 0 ? filter.purity : ['clean', 'partial-leak'];
  where.push(`r.purity IN (${purityList.map(() => '?').join(',')})`);
  params.push(...purityList);

  const sql = `
    SELECT
      e.id AS experiment_id,
      e.title AS experiment_title,
      e.domain AS domain,
      e.created_at AS created_at,
      e.tags_json AS tags_json,
      e.complexity AS complexity,
      e.clarity AS clarity,
      e.repo_type AS repo_type,
      ev.judge_model AS judge_model,
      ev.judging_mode AS judging_mode,
      r.run_key AS run_key,
      r.canonical_model_id AS canonical_model_id,
      r.raw_model_id AS raw_model_id,
      r.provider AS provider,
      r.effort_raw AS effort_raw,
      r.effort_tier AS effort_tier,
      r.harness AS harness,
      r.telemetry_tier AS telemetry_tier,
      r.status AS status,
      r.purity AS purity,
      s.total_score AS total_score,
      s.grade AS grade,
      s.dimension_scores_json AS dimension_scores_json,
      r.wall_clock_sec AS wall_clock_sec,
      r.model_duration_sec AS model_duration_sec,
      r.reasoning_tokens AS reasoning_tokens,
      r.total_tokens AS total_tokens,
      r.reported_cost_usd AS reported_cost_usd,
      r.estimated_cost_usd AS estimated_cost_usd,
      r.turn_count AS turn_count,
      r.tool_call_count AS tool_call_count,
      r.tool_error_count AS tool_error_count,
      r.think_chars AS think_chars,
      r.peak_think_chars AS peak_think_chars,
      r.hard_checks_json AS hard_checks_json
    FROM run_scores s
    JOIN evaluations ev ON ev.id = s.evaluation_id
    JOIN runs r ON r.id = s.run_id
    JOIN experiments e ON e.id = r.experiment_id
    WHERE ${where.join(' AND ')}
    ORDER BY e.created_at DESC
  `;

  const rows = db.sqlite.prepare(sql).all(...params) as unknown as JoinedRow[];
  const fromMs = applyDateFilter ? parseDateBoundMs(filter.dateFrom, 'start') : null;
  const toMs = applyDateFilter ? parseDateBoundMs(filter.dateTo, 'end') : null;

  const tagsByExp = new Map<string, string[]>();
  const allProvidersSet = new Set<string>();
  const filterTags = filter.tags?.map((t) => t.trim().toLowerCase()).filter(Boolean) ?? [];
  const filterProvider = filter.provider?.trim().toLowerCase() || null;
  const records: AggregationRecord[] = [];

  for (const row of rows) {
    if (fromMs !== null || toMs !== null) {
      const ts = parseTimestampMs(row.created_at);
      if (ts === null) continue;
      if (fromMs !== null && ts < fromMs) continue;
      if (toMs !== null && ts > toMs) continue;
    }

    const tags = JSON.parse(row.tags_json) as string[];
    const lowerTags = tags.map((t) => t.toLowerCase());
    if (filterTags.length > 0 && !filterTags.every((ft) => lowerTags.includes(ft))) {
      continue;
    }

    const provider = resolveCanonicalProvider(row.raw_model_id, row.provider);
    if (provider !== null) allProvidersSet.add(provider);
    if (filterProvider) {
      if (filterProvider === 'unknown' ? provider !== null : provider !== filterProvider) {
        continue;
      }
    }

    if (!tagsByExp.has(row.experiment_id)) {
      tagsByExp.set(row.experiment_id, tags);
    }

    records.push({
      experimentId: row.experiment_id,
      experimentTitle: row.experiment_title,
      domain: row.domain,
      createdAt: row.created_at,
      runKey: row.run_key,
      canonicalModelId: row.canonical_model_id,
      rawModelId: row.raw_model_id,
      provider,
      effortRaw: row.effort_raw,
      effortTier: row.effort_tier as EffortTier,
      harness: row.harness,
      telemetryTier: row.telemetry_tier as TelemetryTier,
      status: row.status as RunStatus,
      purity: row.purity as PurityLevel,
      totalScore: Number(row.total_score),
      grade: row.grade,
      dimensionScores: JSON.parse(row.dimension_scores_json) as Record<string, number>,
      wallClockSec: row.wall_clock_sec,
      modelDurationSec: row.model_duration_sec,
      reasoningTokens: row.reasoning_tokens,
      totalTokens: row.total_tokens,
      reportedCostUsd: row.reported_cost_usd,
      estimatedCostUsd: row.estimated_cost_usd,
      turnCount: row.turn_count,
      toolCallCount: row.tool_call_count,
      toolErrorCount: row.tool_error_count,
      thinkChars: row.think_chars,
      peakThinkChars: row.peak_think_chars,
      hardChecks: row.hard_checks_json ? (JSON.parse(row.hard_checks_json) as HardChecks) : null,
      judgeModel: row.judge_model,
    });
  }

  // Sort strictly by parsed UTC timestamp descending
  records.sort((a, b) => (parseTimestampMs(b.createdAt) ?? 0) - (parseTimestampMs(a.createdAt) ?? 0));

  const meta = summarizeRecordMetadata(records, tagsByExp);
  return {
    records,
    tagsByExp,
    ...meta,
    availableProviders: [...allProvidersSet].sort(),
  };
}

export function getOverviewAnalytics(db: HubDatabase, filter: AnalyticsFilter) {
  const sliceMode: SliceMode = filter.sliceMode ?? 'same-agent';
  const paretoX: ParetoXAxis = filter.paretoX ?? 'modelDurationSec';
  const mergeProviders = filter.mergeProviders === true;
  const bucket: TimeBucket = filter.bucket ?? 'auto';
  const nowMs = getCacheNowBucketMs(filter.nowMs);

  return cachedAnalytics(
    db,
    [
      'overview',
      filter.domain ?? 'backend',
      filter.namespace ?? null,
      filter.tags ?? null,
      filter.complexity ?? null,
      filter.clarity ?? null,
      filter.repoType ?? null,
      filter.harness ?? null,
      filter.canonicalModel ?? null,
      filter.provider ?? null,
      mergeProviders,
      filter.judgeModel ?? null,
      filter.judgingMode ?? null,
      filter.purity ?? null,
      sliceMode,
      paretoX,
      bucket,
      filter.dateFrom ?? null,
      filter.dateTo ?? null,
      nowMs,
    ],
    () => {
      // Query without date bounds so drift detection always has the historical baseline prior to dateFrom
      const { records: rawAllRecords, tagsByExp, availableProviders } = queryJoinedRecords(
        db,
        filter,
        { applyDateFilter: false },
      );
      const allRecords = attachExperimentContextStats(db, rawAllRecords);
      const windowRecords = filterRecordsByDateRange(allRecords, filter.dateFrom, filter.dateTo);
      const meta = summarizeRecordMetadata(windowRecords, tagsByExp);

      const rawLeaderboard = computeLeaderboard(windowRecords, sliceMode, { mergeProviders });
      const driftSettings = db.getSettings().driftDetection;
      const drift = computeDriftAnalysis(allRecords, sliceMode, {
        mergeProviders,
        dateFrom: filter.dateFrom,
        dateTo: filter.dateTo,
        settings: driftSettings,
        nowMs,
      });

      const leaderboard = rawLeaderboard.map((entry) => ({
        ...entry,
        drift: drift.byEntityKey[entry.entityKey] ?? null,
      }));

      const recommendations = computeRecommendations(leaderboard);
      const pareto = computeParetoFrontier(leaderboard, paretoX, 'avgScore');
      const timeSeries = computeMultiEntityTimeSeries(windowRecords, sliceMode, {
        mergeProviders,
        bucket,
        maxEntities: 6,
        topEntityKeys: leaderboard.map((e) => e.entityKey),
      });
      const experimentIds = [...new Set(windowRecords.map((r) => r.experimentId))];

      const allJudgesRows = db.sqlite
        .prepare('SELECT DISTINCT judge_model FROM evaluations WHERE is_primary = 1 ORDER BY judge_model ASC')
        .all() as Array<{ judge_model: string }>;
      const allNamespacesRows = db.sqlite
        .prepare('SELECT DISTINCT namespace FROM experiments ORDER BY namespace ASC')
        .all() as Array<{ namespace: string }>;

      return {
        domain: filter.domain ?? 'backend',
        sliceMode,
        mergeProviders,
        paretoX,
        leaderboard,
        recommendations,
        pareto,
        driftSummary: {
          recentWindow: drift.recentWindow,
          baselineWindow: drift.baselineWindow,
          settings: drift.settings,
          degradedCount: drift.degradedCount,
          watchCount: drift.watchCount,
          improvedCount: drift.improvedCount,
          alerts: drift.alerts,
        },
        timeSeries,
        meta: {
          experimentCount: experimentIds.length,
          runCount: windowRecords.length,
          judgesPresent: meta.judgesPresent,
          hasMixedJudges: meta.judgesPresent.length > 1,
          hasTaintedRuns: meta.hasTaintedRuns,
          availableTags: meta.availableTags,
          availableHarnesses: meta.availableHarnesses,
          availableModels: meta.availableModels,
          availableProviders: filter.provider ? availableProviders : meta.availableProviders,
          allJudges: allJudgesRows.map((r) => r.judge_model),
          allNamespaces: allNamespacesRows.map((r) => r.namespace),
        },
      };
    },
  );
}

export function getDomainSummary(
  db: HubDatabase,
  namespace?: string,
  mergeProviders = false,
  dateFrom?: string,
  dateTo?: string,
) {
  return cachedAnalytics(
    db,
    ['domain-summary', namespace ?? null, mergeProviders, dateFrom ?? null, dateTo ?? null],
    () => {
      const domains = db.listDomains();
      return domains.map((d) => {
        const { records } = queryJoinedRecords(db, {
          domain: d.id,
          namespace,
          dateFrom,
          dateTo,
          purity: ['clean', 'partial-leak', 'tainted'],
        });
        const expCount = new Set(records.map((r) => r.experimentId)).size;
        const lb = computeLeaderboard(records, 'combined', { mergeProviders });
        const latest = records[0]?.createdAt ?? null;
        return {
          domain: d,
          experimentCount: expCount,
          runCount: records.length,
          topEntry: lb[0] ?? null,
          latestAt: latest,
        };
      });
    },
  );
}

export function getEffortScalingAnalytics(db: HubDatabase, filter: AnalyticsFilter) {
  const mergeProviders = filter.mergeProviders === true;
  return cachedAnalytics(
    db,
    [
      'effort-scaling',
      filter.domain ?? null,
      filter.namespace ?? null,
      filter.tags ?? null,
      filter.complexity ?? null,
      filter.clarity ?? null,
      filter.repoType ?? null,
      filter.harness ?? null,
      filter.canonicalModel ?? null,
      filter.provider ?? null,
      mergeProviders,
      filter.judgeModel ?? null,
      filter.judgingMode ?? null,
      filter.purity ?? null,
      filter.dateFrom ?? null,
      filter.dateTo ?? null,
    ],
    () => {
      const {
        records,
        judgesPresent,
        hasTaintedRuns,
        availableHarnesses,
        availableModels,
        availableProviders,
      } = queryJoinedRecords(db, filter);
      const scaling = computeEffortScaling(records, { mergeProviders });
      return {
        ...scaling,
        mergeProviders,
        meta: {
          runCount: records.length,
          judgesPresent,
          hasTaintedRuns,
          availableHarnesses,
          availableModels,
          availableProviders,
        },
      };
    },
  );
}

export interface EntityProfileOptions {
  domain?: string;
  provider?: string;
  mergeProviders?: boolean;
  dateFrom?: string;
  dateTo?: string;
  nowMs?: number;
}

export function getEntityProfile(
  db: HubDatabase,
  type: 'model' | 'harness',
  id: string,
  options: EntityProfileOptions = {},
) {
  const mergeProviders = options.mergeProviders === true;
  const nowMs = getCacheNowBucketMs(options.nowMs);
  const selectedProvider =
    type === 'model' ? options.provider?.trim().toLowerCase() || null : null;

  return cachedAnalytics(
    db,
    [
      'entity-profile',
      type,
      id,
      options.domain ?? null,
      selectedProvider,
      mergeProviders,
      options.dateFrom ?? null,
      options.dateTo ?? null,
      nowMs,
    ],
    () => {
      const filter: AnalyticsFilter = {
        purity: ['clean', 'partial-leak', 'tainted'],
        ...(type === 'model' ? { canonicalModel: id } : { harness: id }),
      };
      const { records: rawAllRecords } = queryJoinedRecords(db, filter, {
        applyDateFilter: false,
      });
      const allRecords = attachExperimentContextStats(db, rawAllRecords);

      const availableProviders = [
        ...new Set(allRecords.map((r) => r.provider).filter((v): v is string => v !== null)),
      ].sort();

      const entityScopedAll =
        type === 'model' && selectedProvider
          ? allRecords.filter((r) =>
              selectedProvider === 'unknown' ? r.provider === null : r.provider === selectedProvider,
            )
          : allRecords;

      const scopedRecords = filterRecordsByDateRange(
        entityScopedAll,
        options.dateFrom,
        options.dateTo,
      );

      const allWindowRecords = filterRecordsByDateRange(allRecords, options.dateFrom, options.dateTo);

      const allByDomainMap = new Map<string, AggregationRecord[]>();
      for (const r of allWindowRecords) {
        const list = allByDomainMap.get(r.domain) ?? [];
        list.push(r);
        allByDomainMap.set(r.domain, list);
      }

      const availableDomains = [
        ...new Set(entityScopedAll.map((r) => r.domain)),
      ].sort();

      const byDomainMap = new Map<string, AggregationRecord[]>();
      for (const r of scopedRecords) {
        const list = byDomainMap.get(r.domain) ?? [];
        list.push(r);
        byDomainMap.set(r.domain, list);
      }

      const domainBreakdown = [...byDomainMap.entries()].map(([dom, recs]) => {
        const avgScore = recs.reduce((s, r) => s + r.totalScore, 0) / recs.length;
        const avgTurns = recs.filter((r) => r.turnCount !== null).map((r) => r.turnCount as number);
        return {
          domain: dom,
          runCount: recs.length,
          experimentCount: new Set(recs.map((r) => r.experimentId)).size,
          avgScore: Math.round(avgScore * 10) / 10,
          minScore: Math.min(...recs.map((r) => r.totalScore)),
          avgTurns:
            avgTurns.length > 0
              ? Math.round((avgTurns.reduce((a, b) => a + b, 0) / avgTurns.length) * 10) / 10
              : null,
        };
      });

      const radarDomain =
        options.domain ?? domainBreakdown[0]?.domain ?? availableDomains[0] ?? 'backend';
      const radarRecs = byDomainMap.get(radarDomain) ?? [];
      const dimSums = new Map<string, { sum: number; count: number }>();
      for (const r of radarRecs) {
        for (const [k, v] of Object.entries(r.dimensionScores)) {
          const cur = dimSums.get(k) ?? { sum: 0, count: 0 };
          cur.sum += v;
          cur.count += 1;
          dimSums.set(k, cur);
        }
      }
      const radarDomainDef = db.getDomain(radarDomain);
      const rubricRadar = (radarDomainDef?.dimensions ?? []).map((dim) => {
        const agg = dimSums.get(dim.id);
        const avgVal = agg ? Math.round((agg.sum / agg.count) * 10) / 10 : 0;
        return {
          id: dim.id,
          labelZh: dim.labelZh,
          labelEn: dim.labelEn,
          maxWeight: dim.weight,
          avgScore: avgVal,
          pct: dim.weight > 0 ? Math.round((avgVal / dim.weight) * 1000) / 10 : 0,
        };
      });

      // Domain-isolated drift & chronological timeline for `radarDomain`
      const domainAllRecords = entityScopedAll.filter((r) => r.domain === radarDomain);
      const driftSettings = db.getSettings().driftDetection;
      const { baseline: domainBaselineRecords } = splitRecordsForDrift(domainAllRecords, {
        dateFrom: options.dateFrom,
        dateTo: options.dateTo,
        defaultRecentDays: driftSettings.defaultRecentDays,
        nowMs,
      });

      const drift = computeSingleEntityDrift(
        domainAllRecords,
        type === 'model'
          ? {
              entityKey: `${id}::${selectedProvider ?? 'all'}`,
              displayLabel: selectedProvider ? `${id} [${selectedProvider}]` : id,
              canonicalModelId: id,
              provider: selectedProvider,
              effortTier: null,
              harness: null,
            }
          : {
              entityKey: id,
              displayLabel: id,
              canonicalModelId: null,
              provider: null,
              effortTier: null,
              harness: id,
            },
        {
          dateFrom: options.dateFrom,
          dateTo: options.dateTo,
          settings: driftSettings,
          nowMs,
        },
      );

      const timeline = computeEntityTimeline(radarRecs, {
        rollingWindow: 5,
        baselineRecords: domainBaselineRecords,
      });

      const turnRecs = scopedRecords.filter((r) => r.turnCount !== null && r.turnCount > 0);
      const toolsTotal = scopedRecords.reduce((s, r) => s + (r.toolCallCount ?? 0), 0);
      const errorsTotal = scopedRecords.reduce((s, r) => s + (r.toolErrorCount ?? 0), 0);
      const thinkRecs = scopedRecords.filter((r) => r.thinkChars !== null);
      const peakThinkRecs = scopedRecords.filter((r) => r.peakThinkChars !== null);

      const persona = {
        runCount: scopedRecords.length,
        experimentCount: new Set(scopedRecords.map((r) => r.experimentId)).size,
        avgScore:
          scopedRecords.length > 0
            ? Math.round((scopedRecords.reduce((s, r) => s + r.totalScore, 0) / scopedRecords.length) * 10) / 10
            : null,
        avgTurns:
          turnRecs.length > 0
            ? Math.round((turnRecs.reduce((s, r) => s + (r.turnCount as number), 0) / turnRecs.length) * 10) / 10
            : null,
        avgToolsPerTurn:
          turnRecs.length > 0
            ? Math.round(
                (turnRecs.reduce((s, r) => s + (r.toolCallCount ?? 0) / (r.turnCount as number), 0) /
                  turnRecs.length) *
                  100,
              ) / 100
            : null,
        toolErrorRate: toolsTotal > 0 ? Math.round((errorsTotal / toolsTotal) * 1000) / 10 : null,
        avgThinkChars:
          thinkRecs.length > 0
            ? Math.round(thinkRecs.reduce((s, r) => s + (r.thinkChars as number), 0) / thinkRecs.length)
            : null,
        peakThinkChars:
          peakThinkRecs.length > 0
            ? Math.max(...peakThinkRecs.map((r) => r.peakThinkChars as number))
            : null,
      };

      const telemetryDistribution: Record<string, number> = { L1: 0, L2: 0, L3: 0 };
      for (const r of scopedRecords) {
        telemetryDistribution[r.telemetryTier] = (telemetryDistribution[r.telemetryTier] ?? 0) + 1;
      }

      const providerComparison =
        type === 'model'
          ? computeLeaderboard(allByDomainMap.get(radarDomain) ?? [], 'compare-provider')
          : [];

      const peerSlice = computeLeaderboard(
        byDomainMap.get(radarDomain) ?? [],
        type === 'model' ? 'compare-harness' : 'same-agent',
        { mergeProviders },
      );

      return {
        type,
        id,
        selectedProvider,
        availableProviders,
        availableDomains,
        radarDomain,
        mergeProviders,
        capability: type === 'harness' ? getHarnessCapability(id) ?? null : null,
        persona,
        telemetryDistribution,
        domainBreakdown,
        rubricRadar,
        drift,
        timeline,
        providerComparison,
        peerComparison: peerSlice,
        recentRuns: scopedRecords.slice(0, 30),
      };
    },
  );
}

export function listAllProfiles(
  db: HubDatabase,
  options: { mergeProviders?: boolean; dateFrom?: string; dateTo?: string } = {},
) {
  const mergeProviders = options.mergeProviders === true;
  return cachedAnalytics(
    db,
    ['profiles', mergeProviders, options.dateFrom ?? null, options.dateTo ?? null],
    () => {
      const fromMs = parseDateBoundMs(options.dateFrom, 'start');
      const toMs = parseDateBoundMs(options.dateTo, 'end');

      const modelRawRows = db.sqlite
        .prepare(`
          SELECT r.canonical_model_id, r.raw_model_id, r.provider, r.harness, r.experiment_id, s.total_score, e.created_at
          FROM runs r
          JOIN experiments e ON e.id = r.experiment_id
          JOIN evaluations ev ON ev.experiment_id = r.experiment_id AND ev.is_primary = 1
          JOIN run_scores s ON s.evaluation_id = ev.id AND s.run_id = r.id
        `)
        .all() as Array<{
        canonical_model_id: string;
        raw_model_id: string;
        provider: string | null;
        harness: string;
        experiment_id: string;
        total_score: number;
        created_at: string;
      }>;

      const modelBuckets = new Map<
        string,
        {
          id: string;
          provider: string | null;
          providers: Set<string>;
          harnesses: Set<string>;
          experiments: Set<string>;
          runCount: number;
          scoreSum: number;
        }
      >();

      const harnessBuckets = new Map<
        string,
        {
          id: string;
          experiments: Set<string>;
          models: Set<string>;
          runCount: number;
          scoreSum: number;
        }
      >();

      for (const row of modelRawRows) {
        if (fromMs !== null || toMs !== null) {
          const ts = parseTimestampMs(row.created_at);
          if (ts === null) continue;
          if (fromMs !== null && ts < fromMs) continue;
          if (toMs !== null && ts > toMs) continue;
        }

        const canonicalProvider = resolveCanonicalProvider(row.raw_model_id, row.provider);
        const key = mergeProviders
          ? row.canonical_model_id
          : `${row.canonical_model_id}\0${canonicalProvider ?? 'unknown'}`;
        let bucket = modelBuckets.get(key);
        if (!bucket) {
          bucket = {
            id: row.canonical_model_id,
            provider: mergeProviders ? null : canonicalProvider,
            providers: new Set<string>(),
            harnesses: new Set<string>(),
            experiments: new Set<string>(),
            runCount: 0,
            scoreSum: 0,
          };
          modelBuckets.set(key, bucket);
        }
        if (canonicalProvider !== null) bucket.providers.add(canonicalProvider);
        bucket.harnesses.add(row.harness);
        bucket.experiments.add(row.experiment_id);
        bucket.runCount += 1;
        bucket.scoreSum += Number(row.total_score);

        let hb = harnessBuckets.get(row.harness);
        if (!hb) {
          hb = {
            id: row.harness,
            experiments: new Set<string>(),
            models: new Set<string>(),
            runCount: 0,
            scoreSum: 0,
          };
          harnessBuckets.set(row.harness, hb);
        }
        hb.experiments.add(row.experiment_id);
        hb.models.add(row.canonical_model_id);
        hb.runCount += 1;
        hb.scoreSum += Number(row.total_score);
      }

      const models = [...modelBuckets.values()]
        .map((b) => ({
          id: b.id,
          provider: b.provider,
          providers: [...b.providers].sort(),
          runCount: b.runCount,
          experimentCount: b.experiments.size,
          harnessCount: b.harnesses.size,
          avgScore: Math.round((b.scoreSum / b.runCount) * 10) / 10,
        }))
        .sort((a, b) => b.avgScore - a.avgScore || a.id.localeCompare(b.id));

      const harnesses = [...harnessBuckets.values()]
        .map((hb) => ({
          id: hb.id,
          runCount: hb.runCount,
          experimentCount: hb.experiments.size,
          modelCount: hb.models.size,
          avgScore: Math.round((hb.scoreSum / hb.runCount) * 10) / 10,
          capability: getHarnessCapability(hb.id) ?? null,
        }))
        .sort((a, b) => b.runCount - a.runCount || a.id.localeCompare(b.id));

      return {
        mergeProviders,
        models,
        harnesses,
      };
    },
  );
}

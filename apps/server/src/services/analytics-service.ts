import {
  computeEffortScaling,
  computeLeaderboard,
  computeParetoFrontier,
  computeRecommendations,
  getHarnessCapability,
  type AggregationRecord,
  type EffortTier,
  type HardChecks,
  type JudgingMode,
  type ParetoXAxis,
  type PurityLevel,
  type RunStatus,
  type SliceMode,
  type TelemetryTier,
} from '@llm-eval-hub/schema';
import type { HubDatabase } from '../db/database.js';

export interface AnalyticsFilter {
  domain?: string;
  namespace?: string;
  tags?: string[];
  complexity?: string;
  clarity?: string;
  repoType?: string;
  harness?: string;
  canonicalModel?: string;
  judgeModel?: string;
  judgingMode?: JudgingMode;
  purity?: PurityLevel[];
  sliceMode?: SliceMode;
  paretoX?: ParetoXAxis;
  dateFrom?: string;
  dateTo?: string;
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

function queryJoinedRecords(
  db: HubDatabase,
  filter: AnalyticsFilter,
): { records: AggregationRecord[]; judgesPresent: string[]; availableTags: string[]; availableHarnesses: string[]; availableModels: string[]; hasTaintedRuns: boolean } {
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
  if (filter.dateFrom) {
    where.push('e.created_at >= ?');
    params.push(filter.dateFrom);
  }
  if (filter.dateTo) {
    where.push('e.created_at <= ?');
    params.push(filter.dateTo);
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
  const tagSet = new Set<string>();
  const harnessSet = new Set<string>();
  const modelSet = new Set<string>();
  const judgeSet = new Set<string>();
  let hasTaintedRuns = false;

  const filterTags = filter.tags?.map((t) => t.trim().toLowerCase()).filter(Boolean) ?? [];
  const records: AggregationRecord[] = [];

  for (const row of rows) {
    const tags = JSON.parse(row.tags_json) as string[];
    const lowerTags = tags.map((t) => t.toLowerCase());
    if (filterTags.length > 0 && !filterTags.every((ft) => lowerTags.includes(ft))) {
      continue;
    }

    for (const t of tags) tagSet.add(t);
    harnessSet.add(row.harness);
    modelSet.add(row.canonical_model_id);
    judgeSet.add(row.judge_model);
    if (row.purity === 'tainted') hasTaintedRuns = true;

    records.push({
      experimentId: row.experiment_id,
      experimentTitle: row.experiment_title,
      domain: row.domain,
      createdAt: row.created_at,
      runKey: row.run_key,
      canonicalModelId: row.canonical_model_id,
      rawModelId: row.raw_model_id,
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
    });
  }

  return {
    records,
    judgesPresent: [...judgeSet].sort(),
    availableTags: [...tagSet].sort(),
    availableHarnesses: [...harnessSet].sort(),
    availableModels: [...modelSet].sort(),
    hasTaintedRuns,
  };
}

export function getOverviewAnalytics(db: HubDatabase, filter: AnalyticsFilter) {
  const sliceMode: SliceMode = filter.sliceMode ?? 'same-agent';
  const paretoX: ParetoXAxis = filter.paretoX ?? 'modelDurationSec';
  const {
    records,
    judgesPresent,
    availableTags,
    availableHarnesses,
    availableModels,
    hasTaintedRuns,
  } = queryJoinedRecords(db, filter);

  const leaderboard = computeLeaderboard(records, sliceMode);
  const recommendations = computeRecommendations(leaderboard);
  const pareto = computeParetoFrontier(leaderboard, paretoX, 'avgScore');
  const experimentIds = [...new Set(records.map((r) => r.experimentId))];

  // Provide global filter choices for the domain even if narrowed by judge/tag
  const allJudgesRows = db.sqlite
    .prepare('SELECT DISTINCT judge_model FROM evaluations WHERE is_primary = 1 ORDER BY judge_model ASC')
    .all() as Array<{ judge_model: string }>;
  const allNamespacesRows = db.sqlite
    .prepare('SELECT DISTINCT namespace FROM experiments ORDER BY namespace ASC')
    .all() as Array<{ namespace: string }>;

  return {
    domain: filter.domain ?? 'backend',
    sliceMode,
    paretoX,
    leaderboard,
    recommendations,
    pareto,
    meta: {
      experimentCount: experimentIds.length,
      runCount: records.length,
      judgesPresent,
      hasMixedJudges: judgesPresent.length > 1,
      hasTaintedRuns,
      availableTags,
      availableHarnesses,
      availableModels,
      allJudges: allJudgesRows.map((r) => r.judge_model),
      allNamespaces: allNamespacesRows.map((r) => r.namespace),
    },
  };
}

export function getDomainSummary(db: HubDatabase, namespace?: string) {
  const domains = db.listDomains();
  return domains.map((d) => {
    const { records } = queryJoinedRecords(db, {
      domain: d.id,
      namespace,
      purity: ['clean', 'partial-leak', 'tainted'],
    });
    const expCount = new Set(records.map((r) => r.experimentId)).size;
    const lb = computeLeaderboard(records, 'combined');
    const latest = records[0]?.createdAt ?? null;
    return {
      domain: d,
      experimentCount: expCount,
      runCount: records.length,
      topEntry: lb[0] ?? null,
      latestAt: latest,
    };
  });
}

export function getEffortScalingAnalytics(db: HubDatabase, filter: AnalyticsFilter) {
  const { records, judgesPresent, hasTaintedRuns, availableHarnesses, availableModels } =
    queryJoinedRecords(db, filter);
  const scaling = computeEffortScaling(records);
  return {
    ...scaling,
    meta: {
      runCount: records.length,
      judgesPresent,
      hasTaintedRuns,
      availableHarnesses,
      availableModels,
    },
  };
}

export function getEntityProfile(
  db: HubDatabase,
  type: 'model' | 'harness',
  id: string,
  domain?: string,
) {
  const filter: AnalyticsFilter = {
    purity: ['clean', 'partial-leak', 'tainted'],
    ...(type === 'model' ? { canonicalModel: id } : { harness: id }),
  };
  const { records } = queryJoinedRecords(db, filter);

  const byDomainMap = new Map<string, AggregationRecord[]>();
  for (const r of records) {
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
      avgTurns: avgTurns.length > 0 ? Math.round((avgTurns.reduce((a, b) => a + b, 0) / avgTurns.length) * 10) / 10 : null,
    };
  });

  const radarDomain = domain ?? domainBreakdown[0]?.domain ?? 'backend';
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

  const turnRecs = records.filter((r) => r.turnCount !== null && r.turnCount > 0);
  const toolsTotal = records.reduce((s, r) => s + (r.toolCallCount ?? 0), 0);
  const errorsTotal = records.reduce((s, r) => s + (r.toolErrorCount ?? 0), 0);
  const thinkRecs = records.filter((r) => r.thinkChars !== null);
  const peakThinkRecs = records.filter((r) => r.peakThinkChars !== null);

  const persona = {
    runCount: records.length,
    experimentCount: new Set(records.map((r) => r.experimentId)).size,
    avgScore:
      records.length > 0
        ? Math.round((records.reduce((s, r) => s + r.totalScore, 0) / records.length) * 10) / 10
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
  for (const r of records) {
    telemetryDistribution[r.telemetryTier] = (telemetryDistribution[r.telemetryTier] ?? 0) + 1;
  }

  const peerSlice = computeLeaderboard(records, type === 'model' ? 'compare-harness' : 'same-agent');

  return {
    type,
    id,
    radarDomain,
    capability: type === 'harness' ? getHarnessCapability(id) ?? null : null,
    persona,
    telemetryDistribution,
    domainBreakdown,
    rubricRadar,
    peerComparison: peerSlice,
    recentRuns: records.slice(0, 30),
  };
}

export function listAllProfiles(db: HubDatabase) {
  const modelRows = db.sqlite
    .prepare(`
      SELECT r.canonical_model_id AS id, COUNT(*) AS run_count, COUNT(DISTINCT r.experiment_id) AS exp_count,
             COUNT(DISTINCT r.harness) AS harness_count, ROUND(AVG(s.total_score), 1) AS avg_score
      FROM runs r
      JOIN evaluations ev ON ev.experiment_id = r.experiment_id AND ev.is_primary = 1
      JOIN run_scores s ON s.evaluation_id = ev.id AND s.run_id = r.id
      GROUP BY r.canonical_model_id
      ORDER BY avg_score DESC
    `)
    .all() as Array<Record<string, unknown>>;

  const harnessRows = db.sqlite
    .prepare(`
      SELECT r.harness AS id, COUNT(*) AS run_count, COUNT(DISTINCT r.experiment_id) AS exp_count,
             COUNT(DISTINCT r.canonical_model_id) AS model_count, ROUND(AVG(s.total_score), 1) AS avg_score
      FROM runs r
      JOIN evaluations ev ON ev.experiment_id = r.experiment_id AND ev.is_primary = 1
      JOIN run_scores s ON s.evaluation_id = ev.id AND s.run_id = r.id
      GROUP BY r.harness
      ORDER BY run_count DESC
    `)
    .all() as Array<Record<string, unknown>>;

  return {
    models: modelRows.map((r) => ({
      id: String(r.id),
      runCount: Number(r.run_count),
      experimentCount: Number(r.exp_count),
      harnessCount: Number(r.harness_count),
      avgScore: Number(r.avg_score),
    })),
    harnesses: harnessRows.map((r) => ({
      id: String(r.id),
      runCount: Number(r.run_count),
      experimentCount: Number(r.exp_count),
      modelCount: Number(r.model_count),
      avgScore: Number(r.avg_score),
      capability: getHarnessCapability(String(r.id)) ?? null,
    })),
  };
}

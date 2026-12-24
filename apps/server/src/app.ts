import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  DomainDefinitionSchema,
  DriftDetectionSettingsSchema,
  HARNESS_CAPABILITIES,
  HubSettingsSchema,
  ModelPricingSchema,
  computeGrade,
  parseDateBoundMs,
  parseLegacyBenchmarkHtml,
  parseTimestampMs,
  renderExperimentHtml,
  renderSummaryHtml,
  type DecisionMatrixRow,
  type ExperimentDetail,
  type HardChecks,
  type JudgingMode,
  type ParetoXAxis,
  type PurityLevel,
  type RunArtifactFlags,
  type SliceMode,
  type StoredEvaluation,
  type StoredExperiment,
  type StoredRun,
  type TimeBucket,
  type TopicHeatmap,
} from '@llm-eval-hub/schema';
import type { HubDatabase } from './db/database.js';
import type { ArtifactStore } from './storage/artifact-store.js';
import { ingestEvalBundle, recomputeAliasesAndCosts } from './services/ingest-service.js';
import {
  getDomainSummary,
  getEffortScalingAnalytics,
  getEntityProfile,
  getOverviewAnalytics,
  listAllProfiles,
  type AnalyticsFilter,
} from './services/analytics-service.js';

export interface AppDependencies {
  db: HubDatabase;
  artifactStore: ArtifactStore;
  apiToken?: string;
  webDistDir?: string;
  version?: string;
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function parseCsvParam(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const items = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function parseAnalyticsFilter(query: Record<string, string | undefined>): AnalyticsFilter {
  const purityRaw = parseCsvParam(query.purity) as PurityLevel[] | undefined;
  return {
    domain: query.domain || undefined,
    namespace: query.namespace || undefined,
    tags: parseCsvParam(query.tags),
    complexity: query.complexity || undefined,
    clarity: query.clarity || undefined,
    repoType: query.repoType || undefined,
    harness: query.harness || undefined,
    canonicalModel: query.canonicalModel || undefined,
    provider: query.provider || undefined,
    mergeProviders: query.mergeProviders === 'true' || query.mergeProviders === '1',
    judgeModel: query.judgeModel || undefined,
    judgingMode:
      query.judgingMode === 'blind' || query.judgingMode === 'open'
        ? (query.judgingMode as JudgingMode)
        : undefined,
    purity: purityRaw,
    sliceMode:
      query.sliceMode === 'same-agent' ||
      query.sliceMode === 'compare-harness' ||
      query.sliceMode === 'compare-provider' ||
      query.sliceMode === 'combined'
        ? (query.sliceMode as SliceMode)
        : undefined,
    paretoX:
      query.paretoX === 'modelDurationSec' ||
      query.paretoX === 'wallClockSec' ||
      query.paretoX === 'costUsd' ||
      query.paretoX === 'reasoningTokens'
        ? (query.paretoX as ParetoXAxis)
        : undefined,
    bucket:
      query.bucket === 'auto' ||
      query.bucket === 'day' ||
      query.bucket === 'week' ||
      query.bucket === 'month'
        ? (query.bucket as TimeBucket)
        : undefined,
    dateFrom: query.dateFrom || undefined,
    dateTo: query.dateTo || undefined,
  };
}

function loadExperimentDetail(
  db: HubDatabase,
  artifactStore: ArtifactStore,
  experimentId: string,
  includeArtifacts = false,
): ExperimentDetail | null {
  const expRow = db.sqlite
    .prepare('SELECT * FROM experiments WHERE id = ?')
    .get(experimentId) as Record<string, unknown> | undefined;
  if (!expRow) return null;

  const experiment: StoredExperiment = {
    id: String(expRow.id),
    title: String(expRow.title),
    namespace: String(expRow.namespace),
    projectRef: expRow.project_ref === null ? null : String(expRow.project_ref),
    domain: String(expRow.domain),
    proposedDomain: expRow.proposed_domain === null ? null : String(expRow.proposed_domain),
    proposedDomainReason:
      expRow.proposed_domain_reason === null ? null : String(expRow.proposed_domain_reason),
    experimentMode: String(expRow.experiment_mode) as StoredExperiment['experimentMode'],
    judgingMode: String(expRow.judging_mode) as StoredExperiment['judgingMode'],
    interactionMode: String(expRow.interaction_mode) as StoredExperiment['interactionMode'],
    taskSummary: String(expRow.task_summary),
    complexity: String(expRow.complexity) as StoredExperiment['complexity'],
    clarity: String(expRow.clarity) as StoredExperiment['clarity'],
    repoType: String(expRow.repo_type) as StoredExperiment['repoType'],
    tags: JSON.parse(String(expRow.tags_json)),
    baseCommit: expRow.base_commit === null ? null : String(expRow.base_commit),
    rubricId: expRow.rubric_id === null ? null : String(expRow.rubric_id),
    rubricWeights: expRow.rubric_weights_json ? JSON.parse(String(expRow.rubric_weights_json)) : null,
    orchestrator: {
      agent: String(expRow.orchestrator_agent),
      model: String(expRow.orchestrator_model),
      effortRaw: expRow.orchestrator_effort === null ? undefined : String(expRow.orchestrator_effort),
    },
    hasSensitiveArtifacts: Boolean(expRow.has_sensitive_artifacts),
    createdAt: String(expRow.created_at),
    importedAt: String(expRow.imported_at),
  };

  const runRows = db.sqlite
    .prepare('SELECT * FROM runs WHERE experiment_id = ? ORDER BY run_key ASC')
    .all(experimentId) as Array<Record<string, unknown>>;

  const runKeyByDbId = new Map<string, string>();
  const runs: StoredRun[] = runRows.map((r) => {
    const dbId = String(r.id);
    const runKey = String(r.run_key);
    runKeyByDbId.set(dbId, runKey);
    return {
      dbId,
      id: runKey,
      label: String(r.label),
      harness: String(r.harness),
      harnessVersion: r.harness_version === null ? undefined : String(r.harness_version),
      provider: r.provider === null ? undefined : String(r.provider),
      rawModelId: String(r.raw_model_id),
      canonicalModelId: String(r.canonical_model_id),
      effortRaw: String(r.effort_raw),
      effortTier: String(r.effort_tier) as StoredRun['effortTier'],
      telemetryTier: String(r.telemetry_tier) as StoredRun['telemetryTier'],
      status: String(r.status) as StoredRun['status'],
      purity: String(r.purity) as StoredRun['purity'],
      purityNote: r.purity_note === null ? undefined : String(r.purity_note),
      humanInterventions: Number(r.human_interventions ?? 0),
      billingMode: String(r.billing_mode) as StoredRun['billingMode'],
      commitSha: r.commit_sha === null ? undefined : String(r.commit_sha),
      wallClockSec: r.wall_clock_sec === null ? undefined : Number(r.wall_clock_sec),
      modelDurationSec: r.model_duration_sec === null ? undefined : Number(r.model_duration_sec),
      inputTokens: r.input_tokens === null ? undefined : Number(r.input_tokens),
      outputTokens: r.output_tokens === null ? undefined : Number(r.output_tokens),
      cacheReadTokens: r.cache_read_tokens === null ? undefined : Number(r.cache_read_tokens),
      cacheWriteTokens: r.cache_write_tokens === null ? undefined : Number(r.cache_write_tokens),
      reasoningTokens: r.reasoning_tokens === null ? undefined : Number(r.reasoning_tokens),
      totalTokens: r.total_tokens === null ? undefined : Number(r.total_tokens),
      reportedCostUsd: r.reported_cost_usd === null ? undefined : Number(r.reported_cost_usd),
      estimatedCostUsd: r.estimated_cost_usd === null ? null : Number(r.estimated_cost_usd),
      turnCount: r.turn_count === null ? undefined : Number(r.turn_count),
      toolCallCount: r.tool_call_count === null ? undefined : Number(r.tool_call_count),
      toolErrorCount: r.tool_error_count === null ? undefined : Number(r.tool_error_count),
      thinkChars: r.think_chars === null ? undefined : Number(r.think_chars),
      thinkBlockCount: r.think_block_count === null ? undefined : Number(r.think_block_count),
      avgThinkChars: r.avg_think_chars === null ? undefined : Number(r.avg_think_chars),
      peakThinkChars: r.peak_think_chars === null ? undefined : Number(r.peak_think_chars),
      filesChanged: r.files_changed === null ? undefined : Number(r.files_changed),
      additions: r.additions === null ? undefined : Number(r.additions),
      deletions: r.deletions === null ? undefined : Number(r.deletions),
      hardChecks: r.hard_checks_json ? (JSON.parse(String(r.hard_checks_json)) as HardChecks) : undefined,
      artifactFlags: JSON.parse(String(r.artifact_flags_json)) as RunArtifactFlags,
    };
  });

  const evalRows = db.sqlite
    .prepare('SELECT * FROM evaluations WHERE experiment_id = ? ORDER BY is_primary DESC, created_at DESC')
    .all(experimentId) as Array<Record<string, unknown>>;

  const evaluations: StoredEvaluation[] = evalRows.map((ev) => {
    const evalId = String(ev.id);
    const scoreRows = db.sqlite
      .prepare('SELECT * FROM run_scores WHERE evaluation_id = ? ORDER BY rank ASC')
      .all(evalId) as Array<Record<string, unknown>>;

    return {
      id: evalId,
      experimentId,
      isPrimary: Boolean(ev.is_primary),
      kind: String(ev.kind) as StoredEvaluation['kind'],
      judge: {
        agent: String(ev.judge_agent),
        model: String(ev.judge_model),
        effortRaw: ev.judge_effort === null ? undefined : String(ev.judge_effort),
      },
      judgingMode: String(ev.judging_mode) as StoredEvaluation['judgingMode'],
      parentEvaluationId: ev.parent_evaluation_id === null ? null : String(ev.parent_evaluation_id),
      summaryMarkdown: ev.summary_markdown === null ? null : String(ev.summary_markdown),
      decisionMatrix: ev.decision_matrix_json
        ? (JSON.parse(String(ev.decision_matrix_json)) as DecisionMatrixRow[])
        : [],
      topicHeatmap: ev.topic_heatmap_json
        ? (JSON.parse(String(ev.topic_heatmap_json)) as TopicHeatmap)
        : null,
      runScores: scoreRows.map((s) => ({
        runId: runKeyByDbId.get(String(s.run_id)) ?? String(s.run_id),
        totalScore: Number(s.total_score),
        grade: String(s.grade),
        rank: Number(s.rank),
        dimensionScores: JSON.parse(String(s.dimension_scores_json)) as Record<string, number>,
        subtitle: s.subtitle === null ? undefined : String(s.subtitle),
        pros: JSON.parse(String(s.pros_json)) as string[],
        cons: JSON.parse(String(s.cons_json)) as string[],
        calibrationNote: s.calibration_note === null ? undefined : String(s.calibration_note),
      })),
      createdAt: String(ev.created_at),
    };
  });

  const domainDef = db.getDomain(experiment.domain);
  const detail: ExperimentDetail = {
    experiment,
    runs,
    evaluations,
    rubricDimensions: domainDef?.dimensions.map((d) => ({
      id: d.id,
      labelZh: d.labelZh,
      labelEn: d.labelEn,
      weight: experiment.rubricWeights?.[d.id] ?? d.weight,
    })),
  };

  if (includeArtifacts) {
    detail.rawPrompt = artifactStore.readPrompt(experimentId);
    detail.diffPatches = {};
    detail.thinkingTraces = {};
    detail.diffSummaries = {};
    for (const run of runs) {
      if (run.artifactFlags.hasDiffPatch) {
        const patch = artifactStore.readDiffPatch(experimentId, run.id);
        if (patch) detail.diffPatches[run.id] = patch;
      }
      if (run.artifactFlags.hasThinking) {
        const turns = artifactStore.readThinking(experimentId, run.id);
        if (turns) detail.thinkingTraces[run.id] = turns;
      }
      if (run.artifactFlags.hasDiffSummary) {
        const sum = artifactStore.readDiffSummary(experimentId, run.id);
        if (sum) detail.diffSummaries[run.id] = sum;
      }
    }
  }

  return detail;
}

export function createApp({ db, artifactStore, apiToken, webDistDir, version }: AppDependencies): Hono {
  const app = new Hono();

  app.use('/api/*', cors());

  // Optional Bearer auth for mutating routes
  app.use('/api/*', async (c, next) => {
    if (apiToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
      const auth = c.req.header('authorization') ?? '';
      if (auth !== `Bearer ${apiToken}`) {
        return c.json({ error: 'Unauthorized: invalid or missing API token' }, 401);
      }
    }
    await next();
  });

  app.get('/api/health', (c) =>
    c.json({
      status: 'ok',
      version: version ?? process.env.HUB_VERSION ?? '0.1.0',
      timestamp: new Date().toISOString(),
    }),
  );

  // Ingest standard EvalBundle v1 (supports JSON or gzipped JSON)
  app.post('/api/ingest', async (c) => {
    try {
      const encoding = c.req.header('content-encoding') ?? '';
      let payload: unknown;
      if (encoding.includes('gzip')) {
        const buf = Buffer.from(await c.req.arrayBuffer());
        payload = JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
      } else {
        payload = await c.req.json();
      }
      const result = ingestEvalBundle(db, artifactStore, payload);
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof z.ZodError) {
        return c.json({ error: 'Invalid EvalBundle schema', details: err.issues }, 400);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // Ingest legacy standalone HTML report directly
  app.post('/api/ingest/legacy-html', async (c) => {
    try {
      const body = z
        .object({
          html: z.string().min(50),
          includeDiffPatch: z.boolean().optional(),
          includeThinking: z.boolean().optional(),
          metricsOnly: z.boolean().optional(),
          namespace: z.string().optional(),
        })
        .parse(await c.req.json());

      const bundle = parseLegacyBenchmarkHtml(body.html, {
        includeDiffPatch: body.includeDiffPatch ?? false,
        includeThinking: body.includeThinking ?? true,
        metricsOnly: body.metricsOnly ?? false,
        namespace: body.namespace,
      });
      const result = ingestEvalBundle(db, artifactStore, bundle);
      return c.json(result, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // List experiments
  app.get('/api/experiments', (c) => {
    const domain = c.req.query('domain');
    const namespace = c.req.query('namespace');
    const fromMs = parseDateBoundMs(c.req.query('dateFrom'), 'start');
    const toMs = parseDateBoundMs(c.req.query('dateTo'), 'end');
    const where: string[] = [];
    const params: string[] = [];
    if (domain) {
      where.push('e.domain = ?');
      params.push(domain);
    }
    if (namespace) {
      where.push('e.namespace = ?');
      params.push(namespace);
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db.sqlite
      .prepare(`
        SELECT e.*,
          (SELECT COUNT(*) FROM runs r WHERE r.experiment_id = e.id) AS run_count,
          (SELECT COUNT(*) FROM evaluations ev WHERE ev.experiment_id = e.id) AS evaluation_count,
          (SELECT ev.judge_model FROM evaluations ev WHERE ev.experiment_id = e.id AND ev.is_primary = 1 LIMIT 1) AS primary_judge,
          (SELECT r.canonical_model_id || ' (' || r.effort_tier || ')' || CASE WHEN r.provider IS NOT NULL AND r.provider != '' THEN ' [' || r.provider || ']' ELSE '' END FROM evaluations ev
            JOIN run_scores s ON s.evaluation_id = ev.id
            JOIN runs r ON r.id = s.run_id
            WHERE ev.experiment_id = e.id AND ev.is_primary = 1
            ORDER BY s.rank ASC LIMIT 1) AS top_run_label,
          (SELECT s.total_score FROM evaluations ev
            JOIN run_scores s ON s.evaluation_id = ev.id
            WHERE ev.experiment_id = e.id AND ev.is_primary = 1
            ORDER BY s.rank ASC LIMIT 1) AS top_score
        FROM experiments e
        ${whereClause}
        ORDER BY e.created_at DESC
      `)
      .all(...params) as Array<Record<string, unknown>>;

    const filteredRows = rows
      .filter((r) => {
        if (fromMs === null && toMs === null) return true;
        const ts = parseTimestampMs(String(r.created_at));
        if (ts === null) return false;
        if (fromMs !== null && ts < fromMs) return false;
        if (toMs !== null && ts > toMs) return false;
        return true;
      })
      .sort(
        (a, b) =>
          (parseTimestampMs(String(b.created_at)) ?? 0) -
          (parseTimestampMs(String(a.created_at)) ?? 0),
      );

    return c.json(
      filteredRows.map((r) => ({
        id: String(r.id),
        title: String(r.title),
        namespace: String(r.namespace),
        domain: String(r.domain),
        proposedDomain: r.proposed_domain === null ? null : String(r.proposed_domain),
        experimentMode: String(r.experiment_mode),
        judgingMode: String(r.judging_mode),
        complexity: String(r.complexity),
        clarity: String(r.clarity),
        repoType: String(r.repo_type),
        tags: JSON.parse(String(r.tags_json)),
        hasSensitiveArtifacts: Boolean(r.has_sensitive_artifacts),
        runCount: Number(r.run_count),
        evaluationCount: Number(r.evaluation_count),
        primaryJudge: r.primary_judge === null ? null : String(r.primary_judge),
        topRunLabel: r.top_run_label === null ? null : String(r.top_run_label),
        topScore: r.top_score === null ? null : Number(r.top_score),
        createdAt: String(r.created_at),
      })),
    );
  });

  // Experiment detail (metrics layer; artifacts loaded lazily)
  app.get('/api/experiments/:id', (c) => {
    const detail = loadExperimentDetail(db, artifactStore, c.req.param('id'), false);
    if (!detail) return c.json({ error: 'Experiment not found' }, 404);
    return c.json(detail);
  });

  app.delete('/api/experiments/:id', (c) => {
    const id = c.req.param('id');
    const info = db.sqlite.prepare('DELETE FROM experiments WHERE id = ?').run(id);
    if (info.changes === 0) return c.json({ error: 'Experiment not found' }, 404);
    db.bumpMutationVersion();
    artifactStore.purgeExperiment(id);
    return c.json({ deleted: true, id });
  });

  // Purge ONLY sensitive artifacts, preserving all SQLite metrics & evaluations
  app.delete('/api/experiments/:id/artifacts', (c) => {
    const id = c.req.param('id');
    const exp = db.sqlite.prepare('SELECT id FROM experiments WHERE id = ?').get(id);
    if (!exp) return c.json({ error: 'Experiment not found' }, 404);
    artifactStore.purgeExperiment(id);
    db.transaction(() => {
      db.sqlite.prepare('UPDATE experiments SET has_sensitive_artifacts = 0 WHERE id = ?').run(id);
      const cleared = JSON.stringify({
        hasThinking: false,
        hasDiffSummary: false,
        hasDiffPatch: false,
        hasPrompt: false,
        attachmentCount: 0,
      });
      db.sqlite.prepare('UPDATE runs SET artifact_flags_json = ? WHERE experiment_id = ?').run(cleared, id);
    });
    return c.json({ purged: true, id });
  });

  // Lazy sensitive artifact endpoints
  app.get('/api/experiments/:id/artifacts/prompt', (c) => {
    try {
      const prompt = artifactStore.readPrompt(c.req.param('id'));
      if (prompt === null) return c.json({ error: 'Prompt artifact not available' }, 404);
      return c.json({ prompt });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Bad request' }, 400);
    }
  });

  app.get('/api/experiments/:id/artifacts/thinking/:runKey', (c) => {
    try {
      const turns = artifactStore.readThinking(c.req.param('id'), c.req.param('runKey'));
      if (!turns) return c.json({ error: 'Thinking artifact not available' }, 404);
      return c.json({ turns });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Bad request' }, 400);
    }
  });

  app.get('/api/experiments/:id/artifacts/diff-summary/:runKey', (c) => {
    try {
      const files = artifactStore.readDiffSummary(c.req.param('id'), c.req.param('runKey'));
      if (!files) return c.json({ error: 'Diff summary not available' }, 404);
      return c.json({ files });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Bad request' }, 400);
    }
  });

  app.get('/api/experiments/:id/artifacts/diff/:runKey', (c) => {
    try {
      const patch = artifactStore.readDiffPatch(c.req.param('id'), c.req.param('runKey'));
      if (patch === null) return c.json({ error: 'Diff patch not available' }, 404);
      return c.json({ patch });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Bad request' }, 400);
    }
  });

  app.get('/api/experiments/:id/artifacts/attachments/:runKey', (c) => {
    try {
      const attachments = artifactStore.readAttachments(c.req.param('id'), c.req.param('runKey'));
      if (!attachments) return c.json({ error: 'Attachments not available' }, 404);
      return c.json({ attachments });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Bad request' }, 400);
    }
  });

  // Append secondary evaluation / human calibration (never overwrites original judge!)
  app.post('/api/experiments/:id/evaluations', async (c) => {
    const experimentId = c.req.param('id');
    const expExists = db.sqlite.prepare('SELECT id FROM experiments WHERE id = ?').get(experimentId);
    if (!expExists) return c.json({ error: 'Experiment not found' }, 404);

    try {
      const schema = z.object({
        kind: z.enum(['llm-judge', 'human-calibrated', 'human-only']).default('human-calibrated'),
        setPrimary: z.boolean().default(true),
        parentEvaluationId: z.string().optional(),
        judge: z.object({
          agent: z.string().min(1),
          model: z.string().min(1),
          effortRaw: z.string().optional(),
        }),
        judgingMode: z.enum(['blind', 'open']).default('open'),
        summaryMarkdown: z.string().optional(),
        runScores: z
          .array(
            z.object({
              runId: z.string().min(1),
              totalScore: z.number().min(0).max(100),
              dimensionScores: z.record(z.string(), z.number().nonnegative()),
              subtitle: z.string().optional(),
              pros: z.array(z.string()).default([]),
              cons: z.array(z.string()).default([]),
              calibrationNote: z.string().optional(),
            }),
          )
          .min(1),
      });
      const body = schema.parse(await c.req.json());

      const runRows = db.sqlite
        .prepare('SELECT id, run_key FROM runs WHERE experiment_id = ?')
        .all(experimentId) as Array<{ id: string; run_key: string }>;
      const runDbIdMap = new Map(runRows.map((r) => [r.run_key, r.id]));

      const evalId = `eval-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      const now = new Date().toISOString();

      db.transaction(() => {
        if (body.setPrimary) {
          db.sqlite.prepare('UPDATE evaluations SET is_primary = 0 WHERE experiment_id = ?').run(experimentId);
        }
        db.sqlite
          .prepare(`
            INSERT INTO evaluations (
              id, experiment_id, is_primary, kind, judge_agent, judge_model, judge_effort,
              judging_mode, parent_evaluation_id, summary_markdown, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            evalId,
            experimentId,
            body.setPrimary ? 1 : 0,
            body.kind,
            body.judge.agent,
            body.judge.model,
            body.judge.effortRaw ?? null,
            body.judgingMode,
            body.parentEvaluationId ?? null,
            body.summaryMarkdown ?? null,
            now,
          );

        const sorted = [...body.runScores].sort((a, b) => b.totalScore - a.totalScore);
        const insertScore = db.sqlite.prepare(`
          INSERT INTO run_scores (
            id, evaluation_id, run_id, total_score, grade, rank,
            dimension_scores_json, subtitle, pros_json, cons_json, calibration_note
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        sorted.forEach((s, idx) => {
          const dbRunId = runDbIdMap.get(s.runId);
          if (!dbRunId) throw new Error(`Unknown runId "${s.runId}"`);
          insertScore.run(
            `sc-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`,
            evalId,
            dbRunId,
            s.totalScore,
            computeGrade(s.totalScore),
            idx + 1,
            JSON.stringify(s.dimensionScores),
            s.subtitle ?? null,
            JSON.stringify(s.pros),
            JSON.stringify(s.cons),
            s.calibrationNote ?? null,
          );
        });
      });

      return c.json({ id: evalId, isPrimary: body.setPrimary }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.patch('/api/experiments/:id/evaluations/:evalId/primary', (c) => {
    const expId = c.req.param('id');
    const evalId = c.req.param('evalId');
    const exists = db.sqlite
      .prepare('SELECT id FROM evaluations WHERE id = ? AND experiment_id = ?')
      .get(evalId, expId);
    if (!exists) return c.json({ error: 'Evaluation not found' }, 404);
    db.transaction(() => {
      db.sqlite.prepare('UPDATE evaluations SET is_primary = 0 WHERE experiment_id = ?').run(expId);
      db.sqlite.prepare('UPDATE evaluations SET is_primary = 1 WHERE id = ?').run(evalId);
    });
    return c.json({ updated: true, primaryEvaluationId: evalId });
  });

  // Analytics endpoints
  app.get('/api/analytics/overview', (c) => {
    const filter = parseAnalyticsFilter(c.req.query());
    if (!filter.domain) filter.domain = 'backend';
    return c.json(getOverviewAnalytics(db, filter));
  });

  app.get('/api/analytics/domain-summary', (c) => {
    const mergeProviders = c.req.query('mergeProviders') === 'true' || c.req.query('mergeProviders') === '1';
    return c.json(
      getDomainSummary(
        db,
        c.req.query('namespace') || undefined,
        mergeProviders,
        c.req.query('dateFrom') || undefined,
        c.req.query('dateTo') || undefined,
      ),
    );
  });

  app.get('/api/analytics/effort-scaling', (c) => {
    const filter = parseAnalyticsFilter(c.req.query());
    return c.json(getEffortScalingAnalytics(db, filter));
  });

  app.get('/api/analytics/profiles', (c) => {
    const mergeProviders = c.req.query('mergeProviders') === 'true' || c.req.query('mergeProviders') === '1';
    return c.json(
      listAllProfiles(db, {
        mergeProviders,
        dateFrom: c.req.query('dateFrom') || undefined,
        dateTo: c.req.query('dateTo') || undefined,
      }),
    );
  });

  app.get('/api/analytics/entities/:type/:id', (c) => {
    const type = c.req.param('type');
    if (type !== 'model' && type !== 'harness') {
      return c.json({ error: 'Entity type must be "model" or "harness"' }, 400);
    }
    const mergeProviders = c.req.query('mergeProviders') === 'true' || c.req.query('mergeProviders') === '1';
    return c.json(
      getEntityProfile(db, type, c.req.param('id'), {
        domain: c.req.query('domain') || undefined,
        provider: c.req.query('provider') || undefined,
        mergeProviders,
        dateFrom: c.req.query('dateFrom') || undefined,
        dateTo: c.req.query('dateTo') || undefined,
      }),
    );
  });

  // Taxonomy & governance inbox
  app.get('/api/taxonomy/domains', (c) => c.json(db.listDomains()));

  app.post('/api/taxonomy/domains', async (c) => {
    try {
      const def = DomainDefinitionSchema.parse(await c.req.json());
      db.upsertDomain({ ...def, isBuiltin: false });
      return c.json(def, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/api/taxonomy/proposals', (c) => {
    const status = c.req.query('status');
    const rows = (
      status
        ? db.sqlite.prepare('SELECT * FROM domain_proposals WHERE status = ? ORDER BY created_at DESC').all(status)
        : db.sqlite.prepare('SELECT * FROM domain_proposals ORDER BY created_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return c.json(
      rows.map((r) => ({
        id: String(r.id),
        proposedDomain: String(r.proposed_domain),
        fallbackDomain: String(r.fallback_domain),
        reason: r.reason === null ? null : String(r.reason),
        experimentId: String(r.experiment_id),
        status: String(r.status),
        resolvedTargetDomain: r.resolved_target_domain === null ? null : String(r.resolved_target_domain),
        createdAt: String(r.created_at),
        resolvedAt: r.resolved_at === null ? null : String(r.resolved_at),
      })),
    );
  });

  app.post('/api/taxonomy/proposals/:id/resolve', async (c) => {
    const propId = c.req.param('id');
    const prop = db.sqlite.prepare('SELECT * FROM domain_proposals WHERE id = ?').get(propId) as
      | Record<string, unknown>
      | undefined;
    if (!prop) return c.json({ error: 'Proposal not found' }, 404);

    try {
      const body = z
        .object({
          action: z.enum(['approve-new', 'merge-alias', 'demote-tag', 'reject']),
          targetDomain: z.string().optional(),
          labelZh: z.string().optional(),
          labelEn: z.string().optional(),
        })
        .parse(await c.req.json());

      const proposedDomain = String(prop.proposed_domain);
      const fallbackDomain = String(prop.fallback_domain);
      const experimentId = String(prop.experiment_id);
      const now = new Date().toISOString();

      db.transaction(() => {
        if (body.action === 'approve-new') {
          const baseDef = db.getDomain(fallbackDomain);
          if (!baseDef) throw new Error('Fallback domain not found');
          db.upsertDomain({
            id: proposedDomain,
            labelZh: body.labelZh ?? proposedDomain,
            labelEn: body.labelEn ?? proposedDomain,
            descriptionZh: String(prop.reason ?? ''),
            descriptionEn: String(prop.reason ?? ''),
            isBuiltin: false,
            rubricId: `${proposedDomain}-v1`,
            rubricVersion: 1,
            dimensions: baseDef.dimensions,
          });
          db.sqlite
            .prepare('UPDATE experiments SET domain = ? WHERE id = ? OR proposed_domain = ?')
            .run(proposedDomain, experimentId, proposedDomain);
          db.sqlite
            .prepare('UPDATE domain_proposals SET status = ?, resolved_target_domain = ?, resolved_at = ? WHERE id = ?')
            .run('approved', proposedDomain, now, propId);
        } else if (body.action === 'merge-alias') {
          const target = body.targetDomain ?? fallbackDomain;
          if (!db.getDomain(target)) throw new Error(`Target domain "${target}" not found`);
          db.sqlite.prepare('UPDATE experiments SET domain = ? WHERE id = ?').run(target, experimentId);
          db.sqlite
            .prepare('UPDATE domain_proposals SET status = ?, resolved_target_domain = ?, resolved_at = ? WHERE id = ?')
            .run('merged', target, now, propId);
        } else if (body.action === 'demote-tag') {
          const expRow = db.sqlite
            .prepare('SELECT tags_json FROM experiments WHERE id = ?')
            .get(experimentId) as { tags_json: string } | undefined;
          if (expRow) {
            const tags = new Set<string>(JSON.parse(expRow.tags_json));
            tags.add(proposedDomain);
            db.sqlite
              .prepare('UPDATE experiments SET tags_json = ? WHERE id = ?')
              .run(JSON.stringify([...tags]), experimentId);
          }
          db.sqlite
            .prepare('UPDATE domain_proposals SET status = ?, resolved_target_domain = ?, resolved_at = ? WHERE id = ?')
            .run('merged', fallbackDomain, now, propId);
        } else {
          db.sqlite
            .prepare('UPDATE domain_proposals SET status = ?, resolved_at = ? WHERE id = ?')
            .run('rejected', now, propId);
        }
      });

      return c.json({ resolved: true, id: propId, action: body.action });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // Model aliases
  app.get('/api/aliases', (c) => c.json(db.listAliases()));

  app.post('/api/aliases', async (c) => {
    try {
      const body = z
        .object({
          pattern: z.string().min(1),
          canonicalModelId: z.string().min(1),
          family: z.string().optional(),
        })
        .parse(await c.req.json());
      const id = `alias-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      db.sqlite
        .prepare(`
          INSERT INTO model_aliases (id, pattern, canonical_model_id, family, created_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(pattern) DO UPDATE SET canonical_model_id = excluded.canonical_model_id, family = excluded.family
        `)
        .run(id, body.pattern.trim(), body.canonicalModelId.trim(), body.family ?? null, new Date().toISOString());
      db.bumpMutationVersion();
      return c.json({ id, ...body }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete('/api/aliases/:id', (c) => {
    db.sqlite.prepare('DELETE FROM model_aliases WHERE id = ?').run(c.req.param('id'));
    db.bumpMutationVersion();
    return c.json({ deleted: true });
  });

  app.post('/api/aliases/recompute', (c) => c.json(recomputeAliasesAndCosts(db)));

  // Reference pricing
  app.get('/api/pricing', (c) => c.json(db.listPricing()));

  app.put('/api/pricing/:modelId', async (c) => {
    try {
      const modelId = c.req.param('modelId');
      const body = ModelPricingSchema.omit({ canonicalModelId: true }).parse(await c.req.json());
      const now = new Date().toISOString();
      db.sqlite
        .prepare(`
          INSERT INTO model_pricing (
            canonical_model_id, input_per_1m, output_per_1m, cache_read_per_1m,
            reasoning_per_1m, currency, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(canonical_model_id) DO UPDATE SET
            input_per_1m = excluded.input_per_1m,
            output_per_1m = excluded.output_per_1m,
            cache_read_per_1m = excluded.cache_read_per_1m,
            reasoning_per_1m = excluded.reasoning_per_1m,
            currency = excluded.currency,
            updated_at = excluded.updated_at
        `)
        .run(
          modelId,
          body.inputPer1M,
          body.outputPer1M,
          body.cacheReadPer1M,
          body.reasoningPer1M,
          body.currency,
          now,
        );
      db.bumpMutationVersion();
      return c.json({ canonicalModelId: modelId, ...body, updatedAt: now });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete('/api/pricing/:modelId', (c) => {
    db.sqlite.prepare('DELETE FROM model_pricing WHERE canonical_model_id = ?').run(c.req.param('modelId'));
    db.bumpMutationVersion();
    return c.json({ deleted: true });
  });

  // Hub settings & Harness capabilities
  app.get('/api/settings', (c) => c.json(db.getSettings()));

  app.put('/api/settings', async (c) => {
    try {
      const patchSchema = HubSettingsSchema.omit({ driftDetection: true })
        .partial()
        .extend({
          driftDetection: DriftDetectionSettingsSchema.partial().optional(),
        });
      const patch = patchSchema.parse(await c.req.json());
      return c.json(db.updateSettings(patch));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/api/harnesses', (c) => c.json(HARNESS_CAPABILITIES));

  // Offline HTML exports
  app.get('/api/export/experiment/:filename', (c) => {
    const raw = c.req.param('filename');
    const id = raw.endsWith('.html') ? raw.slice(0, -5) : raw;
    const sanitized = c.req.query('sanitized') !== 'false';
    const lang = c.req.query('lang') === 'en' ? 'en' : 'zh-CN';
    const detail = loadExperimentDetail(db, artifactStore, id, !sanitized);
    if (!detail) return c.json({ error: 'Experiment not found' }, 404);
    const html = renderExperimentHtml(detail, { sanitized, lang });
    return c.html(html, 200, {
      'Content-Disposition': `attachment; filename="${id}${sanitized ? '-sanitized' : ''}.html"`,
    });
  });

  app.get('/api/export/summary.html', (c) => {
    const filter = parseAnalyticsFilter(c.req.query());
    if (!filter.domain) filter.domain = 'backend';
    const lang = c.req.query('lang') === 'en' ? 'en' : 'zh-CN';
    const overview = getOverviewAnalytics(db, filter);
    const filterParts: string[] = [];
    if (filter.provider) filterParts.push(`provider=${filter.provider}`);
    filterParts.push(overview.mergeProviders ? 'providers=merged' : 'providers=separated');
    if (filter.dateFrom) filterParts.push(`from=${filter.dateFrom}`);
    if (filter.dateTo) filterParts.push(`to=${filter.dateTo}`);
    const driftByEntityKey: Record<string, { status: string; deltaRelativeMargin: number | null }> = {};
    for (const row of overview.leaderboard) {
      if (row.drift) {
        driftByEntityKey[row.entityKey] = {
          status: row.drift.status,
          deltaRelativeMargin: row.drift.deltaRelativeMargin,
        };
      }
    }
    const html = renderSummaryHtml(
      {
        domain: overview.domain,
        sliceMode: overview.sliceMode,
        mergeProviders: overview.mergeProviders,
        experimentCount: overview.meta.experimentCount,
        runCount: overview.meta.runCount,
        leaderboard: overview.leaderboard,
        recommendations: overview.recommendations,
        filtersSummary: filterParts.join(' · '),
        driftSummary: {
          degradedCount: overview.driftSummary.degradedCount,
          watchCount: overview.driftSummary.watchCount,
          recentWindow: overview.driftSummary.recentWindow,
        },
        driftByEntityKey,
      },
      { lang },
    );
    return c.html(html, 200, {
      'Content-Disposition': `attachment; filename="eval-summary-${overview.domain}.html"`,
    });
  });

  // Static SPA hosting for single-container deployment
  if (webDistDir && fs.existsSync(webDistDir)) {
    const resolvedRoot = path.resolve(webDistDir);
    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'API route not found' }, 404);
      }
      const reqRel = c.req.path === '/' ? 'index.html' : c.req.path.replace(/^\/+/, '');
      const candidate = path.resolve(resolvedRoot, reqRel);
      const safeTarget =
        candidate.startsWith(resolvedRoot) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
          ? candidate
          : path.join(resolvedRoot, 'index.html');
      const ext = path.extname(safeTarget).toLowerCase();
      const body = fs.readFileSync(safeTarget);
      return c.body(body, 200, {
        'Content-Type': MIME_MAP[ext] ?? 'application/octet-stream',
      });
    });
  }

  return app;
}

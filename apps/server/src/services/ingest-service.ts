import crypto from 'node:crypto';
import {
  EvalBundleV1Schema,
  computeGrade,
  estimateCostUsd,
  normalizeEffortTier,
  normalizeIsoTimestamp,
  resolveCanonicalModel,
  resolveCanonicalProvider,
  type DomainProposal,
  type EvalBundleV1,
  type RunArtifactFlags,
  type RunMetrics,
} from '@llm-eval-hub/schema';
import type { HubDatabase } from '../db/database.js';
import type { ArtifactStore } from '../storage/artifact-store.js';

export interface IngestResult {
  experimentId: string;
  domain: string;
  runCount: number;
  evaluationCount: number;
  hasSensitiveArtifacts: boolean;
  domainProposal: DomainProposal | null;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function sanitizeId(raw: string | undefined, prefix: string): string {
  if (!raw) return makeId(prefix);
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80);
  return cleaned.length > 0 ? cleaned : makeId(prefix);
}

function computeAvg(run: RunMetrics): number | null {
  if (run.avgThinkChars !== undefined) return run.avgThinkChars;
  if (run.thinkChars !== undefined && run.thinkBlockCount && run.thinkBlockCount > 0) {
    return Math.round((run.thinkChars / run.thinkBlockCount) * 10) / 10;
  }
  return null;
}

export function ingestEvalBundle(
  db: HubDatabase,
  artifactStore: ArtifactStore,
  rawBundle: unknown,
): IngestResult {
  const bundle: EvalBundleV1 = EvalBundleV1Schema.parse(rawBundle);
  const settings = db.getSettings();
  const aliases = db.listAliases();
  const pricingList = db.listPricing();
  const pricingMap = new Map(pricingList.map((p) => [p.canonicalModelId, p]));

  const exp = bundle.experiment;
  const fallbackDomain = db.getDomain(exp.domain);
  if (!fallbackDomain) {
    throw new Error(`Unknown canonical domain "${exp.domain}"`);
  }

  const now = new Date().toISOString();
  let experimentId = sanitizeId(exp.id, 'exp');
  const existingExp = db.sqlite
    .prepare('SELECT id FROM experiments WHERE id = ?')
    .get(experimentId);
  if (existingExp) {
    experimentId = makeId('exp');
  }

  let effectiveDomain = exp.domain;
  let pendingProposal: DomainProposal | null = null;
  const proposedRaw = exp.proposedDomain?.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');

  if (proposedRaw && proposedRaw !== exp.domain) {
    const existingProposed = db.getDomain(proposedRaw);
    if (settings.domainGovernanceMode === 'auto') {
      if (!existingProposed) {
        db.upsertDomain({
          id: proposedRaw,
          labelZh: exp.proposedDomain!.trim(),
          labelEn: exp.proposedDomain!.trim(),
          descriptionZh: exp.proposedDomainReason ?? `由编排者自动创建的扩展域（继承自 ${fallbackDomain.labelZh}）`,
          descriptionEn: exp.proposedDomainReason ?? `Auto-created domain inheriting rubric from ${fallbackDomain.id}`,
          isBuiltin: false,
          rubricId: `${proposedRaw}-v1`,
          rubricVersion: 1,
          dimensions: fallbackDomain.dimensions,
        });
      }
      effectiveDomain = proposedRaw;
    } else if (settings.domainGovernanceMode === 'review' && !existingProposed) {
      pendingProposal = {
        id: makeId('prop'),
        proposedDomain: proposedRaw,
        fallbackDomain: exp.domain,
        reason: exp.proposedDomainReason ?? null,
        experimentId,
        status: 'pending',
        resolvedTargetDomain: null,
        createdAt: now,
        resolvedAt: null,
      };
    }
  }

  // Handle artifacts strictly according to bundle uploadPolicy AND server settings
  const metricsOnly = bundle.uploadPolicy?.metricsOnly === true;
  const includeDiffPatch =
    !metricsOnly && settings.acceptDiffPatch && (bundle.uploadPolicy?.includeDiffPatch ?? false);
  const includeThinking =
    !metricsOnly && settings.acceptThinkingTrace && (bundle.uploadPolicy?.includeThinking ?? true);

  let hasAnySensitiveArtifact = false;
  let hasPrompt = false;
  if (!metricsOnly && bundle.artifacts?.rawPrompt && bundle.artifacts.rawPrompt.trim().length > 0) {
    artifactStore.writePrompt(experimentId, bundle.artifacts.rawPrompt);
    hasPrompt = true;
    hasAnySensitiveArtifact = true;
  }

  const runArtifactFlagsMap = new Map<string, RunArtifactFlags>();
  for (const run of bundle.runs) {
    const runArt = !metricsOnly ? bundle.artifacts?.runs?.[run.id] : undefined;
    if (runArt) {
      const flags = artifactStore.writeRunArtifacts(experimentId, run.id, runArt, {
        acceptThinking: includeThinking,
        acceptDiffPatch: includeDiffPatch,
        hasPrompt,
      });
      if (flags.hasThinking || flags.hasDiffPatch || flags.hasPrompt || flags.attachmentCount > 0) {
        hasAnySensitiveArtifact = true;
      }
      runArtifactFlagsMap.set(run.id, flags);
    } else {
      runArtifactFlagsMap.set(run.id, {
        hasThinking: false,
        hasDiffSummary: false,
        hasDiffPatch: false,
        hasPrompt,
        attachmentCount: 0,
      });
    }
  }

  try {
    db.transaction(() => {
      db.sqlite
        .prepare(`
          INSERT INTO experiments (
            id, title, namespace, project_ref, domain, proposed_domain, proposed_domain_reason,
            experiment_mode, judging_mode, interaction_mode, task_summary, complexity, clarity,
            repo_type, tags_json, base_commit, rubric_id, rubric_weights_json,
            orchestrator_agent, orchestrator_model, orchestrator_effort,
            has_sensitive_artifacts, created_at, imported_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          experimentId,
          exp.title,
          exp.namespace ?? 'default',
          exp.projectRef ?? null,
          effectiveDomain,
          exp.proposedDomain ?? null,
          exp.proposedDomainReason ?? null,
          exp.experimentMode,
          exp.judgingMode,
          exp.interactionMode,
          exp.taskSummary,
          exp.complexity,
          exp.clarity,
          exp.repoType,
          JSON.stringify(exp.tags ?? []),
          exp.baseCommit ?? null,
          exp.rubricId ?? fallbackDomain.rubricId,
          exp.rubricWeights ? JSON.stringify(exp.rubricWeights) : null,
          exp.orchestrator.agent,
          exp.orchestrator.model,
          exp.orchestrator.effortRaw ?? null,
          hasAnySensitiveArtifact ? 1 : 0,
          normalizeIsoTimestamp(exp.createdAt) ?? now,
          now,
        );

      const runDbIdMap = new Map<string, string>();
      const insertRun = db.sqlite.prepare(`
        INSERT INTO runs (
          id, experiment_id, run_key, label, harness, harness_version, provider,
          raw_model_id, canonical_model_id, effort_raw, effort_tier, telemetry_tier,
          status, purity, purity_note, human_interventions, billing_mode, commit_sha,
          wall_clock_sec, model_duration_sec, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, reasoning_tokens, total_tokens,
          reported_cost_usd, estimated_cost_usd, turn_count, tool_call_count, tool_error_count,
          think_chars, think_block_count, avg_think_chars, peak_think_chars,
          files_changed, additions, deletions, hard_checks_json, artifact_flags_json
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `);

      for (const run of bundle.runs) {
        const dbRunId = makeId('run');
        runDbIdMap.set(run.id, dbRunId);
        const canonicalProvider = resolveCanonicalProvider(run.rawModelId, run.provider);
        const canonicalModelId = resolveCanonicalModel(run.rawModelId, canonicalProvider, aliases);
        const effortTier = run.effortTier ?? normalizeEffortTier(run.effortRaw);
        const estimatedCostUsd =
          run.reportedCostUsd !== undefined && run.reportedCostUsd > 0
            ? run.reportedCostUsd
            : estimateCostUsd(
                {
                  inputTokens: run.inputTokens,
                  outputTokens: run.outputTokens,
                  cacheReadTokens: run.cacheReadTokens,
                  reasoningTokens: run.reasoningTokens,
                },
                pricingMap.get(canonicalModelId),
              );
        const flags = runArtifactFlagsMap.get(run.id) ?? {
          hasThinking: false,
          hasDiffSummary: false,
          hasDiffPatch: false,
          hasPrompt,
          attachmentCount: 0,
        };

        insertRun.run(
          dbRunId,
          experimentId,
          run.id,
          run.label,
          run.harness,
          run.harnessVersion ?? null,
          canonicalProvider,
          run.rawModelId,
          canonicalModelId,
          run.effortRaw,
          effortTier,
          run.telemetryTier,
          run.status,
          run.purity,
          run.purityNote ?? null,
          run.humanInterventions ?? 0,
          run.billingMode ?? 'unknown',
          run.commitSha ?? null,
          run.wallClockSec ?? null,
          run.modelDurationSec ?? null,
          run.inputTokens ?? null,
          run.outputTokens ?? null,
          run.cacheReadTokens ?? null,
          run.cacheWriteTokens ?? null,
          run.reasoningTokens ?? null,
          run.totalTokens ?? null,
          run.reportedCostUsd ?? null,
          estimatedCostUsd,
          run.turnCount ?? null,
          run.toolCallCount ?? null,
          run.toolErrorCount ?? null,
          run.thinkChars ?? null,
          run.thinkBlockCount ?? null,
          computeAvg(run),
          run.peakThinkChars ?? null,
          run.filesChanged ?? null,
          run.additions ?? null,
          run.deletions ?? null,
          run.hardChecks ? JSON.stringify(run.hardChecks) : null,
          JSON.stringify(flags),
        );
      }

      const insertEval = db.sqlite.prepare(`
        INSERT INTO evaluations (
          id, experiment_id, is_primary, kind, judge_agent, judge_model, judge_effort,
          judging_mode, parent_evaluation_id, summary_markdown, decision_matrix_json,
          topic_heatmap_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertScore = db.sqlite.prepare(`
        INSERT INTO run_scores (
          id, evaluation_id, run_id, total_score, grade, rank,
          dimension_scores_json, subtitle, pros_json, cons_json, calibration_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const explicitPrimaryIdx = bundle.evaluations.findIndex((e) => e.isPrimary);
      const primaryIdx = explicitPrimaryIdx >= 0 ? explicitPrimaryIdx : 0;

      bundle.evaluations.forEach((ev, idx) => {
        const evalId = sanitizeId(ev.id, 'eval');
        insertEval.run(
          evalId,
          experimentId,
          idx === primaryIdx ? 1 : 0,
          ev.kind,
          ev.judge.agent,
          ev.judge.model,
          ev.judge.effortRaw ?? null,
          ev.judgingMode,
          ev.parentEvaluationId ?? null,
          ev.summaryMarkdown ?? null,
          ev.decisionMatrix ? JSON.stringify(ev.decisionMatrix) : null,
          ev.topicHeatmap ? JSON.stringify(ev.topicHeatmap) : null,
          ev.createdAt ?? now,
        );

        const sortedScores = [...ev.runScores].sort((a, b) => b.totalScore - a.totalScore);
        sortedScores.forEach((score, rankIdx) => {
          const dbRunId = runDbIdMap.get(score.runId);
          if (!dbRunId) return;
          insertScore.run(
            makeId('sc'),
            evalId,
            dbRunId,
            score.totalScore,
            score.grade ?? computeGrade(score.totalScore),
            score.rank ?? rankIdx + 1,
            JSON.stringify(score.dimensionScores),
            score.subtitle ?? null,
            JSON.stringify(score.pros ?? []),
            JSON.stringify(score.cons ?? []),
            score.calibrationNote ?? null,
          );
        });
      });

      if (pendingProposal) {
        db.sqlite
          .prepare(`
            INSERT INTO domain_proposals (
              id, proposed_domain, fallback_domain, reason, experiment_id, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            pendingProposal.id,
            pendingProposal.proposedDomain,
            pendingProposal.fallbackDomain,
            pendingProposal.reason,
            pendingProposal.experimentId,
            pendingProposal.status,
            pendingProposal.createdAt,
          );
      }
    });
  } catch (err) {
    artifactStore.purgeExperiment(experimentId);
    throw err;
  }

  return {
    experimentId,
    domain: effectiveDomain,
    runCount: bundle.runs.length,
    evaluationCount: bundle.evaluations.length,
    hasSensitiveArtifacts: hasAnySensitiveArtifact,
    domainProposal: pendingProposal,
  };
}

export function recomputeAliasesAndCosts(db: HubDatabase): { updatedRuns: number } {
  const aliases = db.listAliases();
  const pricingMap = new Map(db.listPricing().map((p) => [p.canonicalModelId, p]));
  const rows = db.sqlite
    .prepare(
      `SELECT id, raw_model_id, provider, input_tokens, output_tokens, cache_read_tokens, reasoning_tokens, reported_cost_usd FROM runs`,
    )
    .all() as Array<Record<string, unknown>>;

  const update = db.sqlite.prepare(
    'UPDATE runs SET canonical_model_id = ?, provider = ?, estimated_cost_usd = ? WHERE id = ?',
  );

  let updatedRuns = 0;
  db.transaction(() => {
    for (const r of rows) {
      const canonicalProvider = resolveCanonicalProvider(
        String(r.raw_model_id),
        r.provider === null ? null : String(r.provider),
      );
      const canonical = resolveCanonicalModel(
        String(r.raw_model_id),
        canonicalProvider,
        aliases,
      );
      const reported = r.reported_cost_usd === null ? null : Number(r.reported_cost_usd);
      const est =
        reported !== null && reported > 0
          ? reported
          : estimateCostUsd(
              {
                inputTokens: r.input_tokens === null ? null : Number(r.input_tokens),
                outputTokens: r.output_tokens === null ? null : Number(r.output_tokens),
                cacheReadTokens: r.cache_read_tokens === null ? null : Number(r.cache_read_tokens),
                reasoningTokens: r.reasoning_tokens === null ? null : Number(r.reasoning_tokens),
              },
              pricingMap.get(canonical),
            );
      update.run(canonical, canonicalProvider, est, String(r.id));
      updatedRuns += 1;
    }
  });
  return { updatedRuns };
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EvalBundleV1 } from '@llm-eval-hub/schema';
import { openHubDatabase, type HubDatabase } from '../src/db/database.js';
import { ArtifactStore } from '../src/storage/artifact-store.js';
import { createApp } from '../src/app.js';

function makeBundle(overrides?: Partial<EvalBundleV1>): EvalBundleV1 {
  return {
    schemaVersion: '1.0',
    experiment: {
      title: 'Backend Cleanup Benchmark',
      namespace: 'team-a',
      domain: 'backend',
      proposedDomain: 'scheduler-ops',
      proposedDomainReason: 'Recurring cron safety task',
      experimentMode: 'model-controlled',
      judgingMode: 'blind',
      interactionMode: 'zero-touch',
      taskSummary: 'Clean empty periodic dungeon plans',
      complexity: 'L',
      clarity: 'ambiguous',
      repoType: 'brownfield',
      tags: ['typescript', 'mongodb'],
      orchestrator: { agent: 'orca', model: 'coord-v1' },
      createdAt: '2026-12-22T12:00:00.000Z',
    },
    runs: [
      {
        id: 'glm-max',
        label: 'glm-5.4 (max)',
        harness: 'pi',
        provider: 'zai-coding-cn',
        rawModelId: 'glm-5.4',
        effortRaw: 'max',
        telemetryTier: 'L3',
        status: 'completed',
        purity: 'clean',
        humanInterventions: 0,
        billingMode: 'subscription',
        wallClockSec: 2500,
        modelDurationSec: 1000,
        inputTokens: 100000,
        outputTokens: 20000,
        reasoningTokens: 45000,
        turnCount: 120,
        toolCallCount: 140,
        toolErrorCount: 4,
        hardChecks: { buildPass: true, testsPass: true, rulesCompliant: true },
      },
      {
        id: 'glm-low',
        label: 'glm-5.4 (low)',
        harness: 'pi',
        provider: 'zai-coding-cn',
        rawModelId: 'glm-5.4',
        effortRaw: 'low',
        telemetryTier: 'L3',
        status: 'completed',
        purity: 'clean',
        humanInterventions: 0,
        billingMode: 'subscription',
        wallClockSec: 1300,
        modelDurationSec: 400,
        inputTokens: 80000,
        outputTokens: 15000,
        reasoningTokens: 9000,
        turnCount: 65,
        toolCallCount: 68,
        toolErrorCount: 1,
        hardChecks: { buildPass: true, testsPass: true, rulesCompliant: true },
      },
    ],
    evaluations: [
      {
        kind: 'llm-judge',
        isPrimary: true,
        judge: { agent: 'antigravity', model: 'judge-pro' },
        judgingMode: 'blind',
        runScores: [
          { runId: 'glm-max', totalScore: 93, dimensionScores: { requirements: 23, architecture: 18 }, pros: ['IXSCAN'], cons: ['slow'] },
          { runId: 'glm-low', totalScore: 84, dimensionScores: { requirements: 23, architecture: 18 }, pros: ['fast'], cons: ['no index'] },
        ],
      },
    ],
    artifacts: {
      rawPrompt: 'SECRET_REQUIREMENT_TEXT',
      runs: {
        'glm-max': {
          diffSummary: [{ path: 'server/src/job.ts', additions: 50, deletions: 2 }],
          diffPatch: 'SHOULD_NOT_BE_STORED_BY_DEFAULT',
          thinkingTurns: [{ turn: 1, think: 'SECRET_THOUGHT', text: '', tools: [] }],
        },
        'glm-low': {
          thinkingTurns: [{ turn: 1, think: 'LOW_THOUGHT', text: '', tools: [] }],
        },
      },
    },
    ...overrides,
  };
}

describe('llm-eval-hub server API', () => {
  let tmpDir: string;
  let db: HubDatabase;
  let artifactStore: ArtifactStore;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-hub-srv-'));
    db = openHubDatabase(tmpDir);
    artifactStore = new ArtifactStore(tmpDir);
    app = createApp({ db, artifactStore });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects single-run experiments', async () => {
    const bad = makeBundle();
    bad.runs = [bad.runs[0]!];
    const res = await app.request('/api/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bad),
    });
    expect(res.status).toBe(400);
  });

  it('enforces dual-layer separation, omits diffPatch by default, queues domain proposal, and purges artifacts safely', async () => {
    const res = await app.request('/api/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeBundle()),
    });
    expect(res.status).toBe(201);
    const created = (await res.json()) as { experimentId: string; domain: string; domainProposal: { id: string } | null };
    expect(created.domain).toBe('backend');
    expect(created.domainProposal).not.toBeNull();

    // Diff patch omitted by default
    const diffRes = await app.request(`/api/experiments/${created.experimentId}/artifacts/diff/glm-max`);
    expect(diffRes.status).toBe(404);

    // Thinking trace stored gzipped on disk
    const thinkRes = await app.request(`/api/experiments/${created.experimentId}/artifacts/thinking/glm-max`);
    expect(thinkRes.status).toBe(200);
    const thinkJson = (await thinkRes.json()) as { turns: Array<{ think: string }> };
    expect(thinkJson.turns[0]?.think).toBe('SECRET_THOUGHT');

    // Approve domain proposal -> auto-reclassifies experiment
    const propId = created.domainProposal!.id;
    const approveRes = await app.request(`/api/taxonomy/proposals/${propId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve-new', labelZh: '调度运维', labelEn: 'Scheduler Ops' }),
    });
    expect(approveRes.status).toBe(200);

    const detailAfter = (await (await app.request(`/api/experiments/${created.experimentId}`)).json()) as {
      experiment: { domain: string };
      runs: Array<{ id: string; estimatedCostUsd: number | null; canonicalModelId: string }>;
    };
    expect(detailAfter.experiment.domain).toBe('scheduler-ops');
    expect(detailAfter.runs[0]?.canonicalModelId).toBe('glm-5.4');
    expect(detailAfter.runs[0]?.estimatedCostUsd).toBeGreaterThan(0);

    // Purge sensitive artifacts while keeping metrics intact
    const purgeRes = await app.request(`/api/experiments/${created.experimentId}/artifacts`, {
      method: 'DELETE',
    });
    expect(purgeRes.status).toBe(200);
    expect((await app.request(`/api/experiments/${created.experimentId}/artifacts/thinking/glm-max`)).status).toBe(404);

    // Overview analytics still intact under promoted domain
    const overview = (await (await app.request('/api/analytics/overview?domain=scheduler-ops&sliceMode=same-agent')).json()) as {
      leaderboard: Array<{ canonicalModelId: string; elo: number }>;
    };
    expect(overview.leaderboard).toHaveLength(2);
    expect(overview.leaderboard[0]?.elo).toBeGreaterThan(overview.leaderboard[1]?.elo ?? 0);
  });

  it('supports human calibration evaluation without overwriting original judge', async () => {
    const res = await app.request('/api/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeBundle({ experiment: { ...makeBundle().experiment, proposedDomain: undefined } })),
    });
    const { experimentId } = (await res.json()) as { experimentId: string };

    const calRes = await app.request(`/api/experiments/${experimentId}/evaluations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'human-calibrated',
        setPrimary: true,
        judge: { agent: 'human', model: 'owner' },
        judgingMode: 'open',
        runScores: [
          { runId: 'glm-low', totalScore: 95, dimensionScores: { requirements: 25 }, pros: ['simple'], cons: [], calibrationNote: 'Prefer simplicity' },
          { runId: 'glm-max', totalScore: 88, dimensionScores: { requirements: 22 }, pros: ['deep'], cons: ['overkill'] },
        ],
      }),
    });
    expect(calRes.status).toBe(201);

    const detail = (await (await app.request(`/api/experiments/${experimentId}`)).json()) as {
      evaluations: Array<{ isPrimary: boolean; kind: string; runScores: Array<{ runId: string; totalScore: number }> }>;
    };
    expect(detail.evaluations).toHaveLength(2);
    const primary = detail.evaluations.find((e) => e.isPrimary)!;
    const orig = detail.evaluations.find((e) => !e.isPrimary)!;
    expect(primary.kind).toBe('human-calibrated');
    expect(primary.runScores[0]?.runId).toBe('glm-low');
    expect(orig.kind).toBe('llm-judge');
    expect(orig.runScores[0]?.runId).toBe('glm-max');

    // Sanitized HTML export excludes secret prompt
    const expHtml = await (await app.request(`/api/export/experiment/${experimentId}.html?sanitized=true&lang=en`)).text();
    expect(expHtml).not.toContain('SECRET_REQUIREMENT_TEXT');
  });

  it('enforces HUB_API_TOKEN on mutating routes when configured', async () => {
    const securedApp = createApp({ db, artifactStore, apiToken: 'top-secret' });
    const getRes = await securedApp.request('/api/health');
    expect(getRes.status).toBe(200);

    const denied = await securedApp.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domainGovernanceMode: 'strict' }),
    });
    expect(denied.status).toBe(401);

    const allowed = await securedApp.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer top-secret' },
      body: JSON.stringify({ domainGovernanceMode: 'strict' }),
    });
    expect(allowed.status).toBe(200);
  });

  it('separates same canonical model across providers by default and supports opt-in merging and verification', async () => {
    const provBundle: EvalBundleV1 = {
      schemaVersion: '1.0',
      experiment: {
        title: 'Provider Degradation Check',
        namespace: 'default',
        domain: 'backend',
        experimentMode: 'model-controlled',
        judgingMode: 'blind',
        interactionMode: 'zero-touch',
        taskSummary: 'Compare official vs relay provider on identical task',
        complexity: 'M',
        clarity: 'spec-clear',
        repoType: 'brownfield',
        tags: ['typescript'],
        orchestrator: { agent: 'orca', model: 'coord-v1' },
        createdAt: '2026-12-23T10:00:00.000Z',
      },
      runs: [
        {
          id: 'glm-zai',
          label: 'glm-5.4 [zai]',
          harness: 'pi',
          provider: 'zai-coding-cn',
          rawModelId: 'glm-5.4',
          effortRaw: 'max',
          telemetryTier: 'L3',
          status: 'completed',
          purity: 'clean',
          humanInterventions: 0,
          billingMode: 'api',
          modelDurationSec: 300,
          reasoningTokens: 20000,
          toolCallCount: 40,
          toolErrorCount: 1,
        },
        {
          id: 'glm-or',
          label: 'glm-5.4 [openrouter]',
          harness: 'pi',
          rawModelId: 'openrouter/z-ai/glm-5.4',
          effortRaw: 'max',
          telemetryTier: 'L3',
          status: 'completed',
          purity: 'clean',
          humanInterventions: 0,
          billingMode: 'api',
          modelDurationSec: 350,
          reasoningTokens: 8000,
          toolCallCount: 40,
          toolErrorCount: 6,
        },
      ],
      evaluations: [
        {
          kind: 'llm-judge',
          isPrimary: true,
          judge: { agent: 'antigravity', model: 'judge-pro' },
          judgingMode: 'blind',
          runScores: [
            { runId: 'glm-zai', totalScore: 93, dimensionScores: { requirements: 24 }, pros: ['accurate'], cons: [] },
            { runId: 'glm-or', totalScore: 72, dimensionScores: { requirements: 18 }, pros: ['cheap'], cons: ['degraded'] },
          ],
        },
      ],
    };

    const ingestRes = await app.request('/api/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(provBundle),
    });
    expect(ingestRes.status).toBe(201);

    // Register alias for openrouter/z-ai/glm-5.4 -> glm-5.4 and recompute (also backfills provider)
    const aliasRes = await app.request('/api/aliases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pattern: 'openrouter/z-ai/glm-5.4', canonicalModelId: 'glm-5.4', family: 'glm' }),
    });
    expect(aliasRes.status).toBe(201);

    // Simulate legacy null provider row before recompute
    db.sqlite.prepare("UPDATE runs SET provider = NULL WHERE run_key = 'glm-or'").run();
    const recompRes = await app.request('/api/aliases/recompute', { method: 'POST' });
    expect(recompRes.status).toBe(200);
    const orRow = db.sqlite
      .prepare("SELECT provider, canonical_model_id FROM runs WHERE run_key = 'glm-or'")
      .get() as { provider: string | null; canonical_model_id: string };
    expect(orRow.provider).toBe('openrouter');
    expect(orRow.canonical_model_id).toBe('glm-5.4');

    // Default overview: separated into 2 rows
    const defaultOv = (await (
      await app.request('/api/analytics/overview?domain=backend&sliceMode=same-agent')
    ).json()) as {
      mergeProviders: boolean;
      leaderboard: Array<{ provider: string | null; avgScore: number }>;
      meta: { availableProviders: string[] };
    };
    expect(defaultOv.mergeProviders).toBe(false);
    expect(defaultOv.leaderboard).toHaveLength(2);
    expect(defaultOv.leaderboard[0]?.provider).toBe('zai-coding-cn');
    expect(defaultOv.leaderboard[1]?.provider).toBe('openrouter');
    expect(defaultOv.meta.availableProviders).toEqual(['openrouter', 'zai-coding-cn']);

    // Opt-in mergeProviders=true: collapses into 1 row
    const mergedOv = (await (
      await app.request('/api/analytics/overview?domain=backend&sliceMode=same-agent&mergeProviders=true')
    ).json()) as {
      mergeProviders: boolean;
      leaderboard: Array<{ provider: string | null; providers: string[]; avgScore: number }>;
    };
    expect(mergedOv.mergeProviders).toBe(true);
    expect(mergedOv.leaderboard).toHaveLength(1);
    expect(mergedOv.leaderboard[0]?.provider).toBeNull();
    expect(mergedOv.leaderboard[0]?.providers).toEqual(['openrouter', 'zai-coding-cn']);
    expect(mergedOv.leaderboard[0]?.avgScore).toBe(82.5);

    // Filter by single provider while preserving availableProviders choices
    const filteredOv = (await (
      await app.request('/api/analytics/overview?domain=backend&sliceMode=same-agent&provider=zai-coding-cn')
    ).json()) as {
      leaderboard: Array<{ provider: string | null }>;
      meta: { availableProviders: string[] };
    };
    expect(filteredOv.leaderboard).toHaveLength(1);
    expect(filteredOv.leaderboard[0]?.provider).toBe('zai-coding-cn');
    expect(filteredOv.meta.availableProviders).toEqual(['openrouter', 'zai-coding-cn']);

    // compare-provider slice mode
    const cmpOv = (await (
      await app.request('/api/analytics/overview?domain=backend&sliceMode=compare-provider&canonicalModel=glm-5.4')
    ).json()) as {
      leaderboard: Array<{ provider: string | null; elo: number }>;
    };
    expect(cmpOv.leaderboard).toHaveLength(2);
    expect(cmpOv.leaderboard[0]?.provider).toBe('zai-coding-cn');
    expect(cmpOv.leaderboard[0]?.elo).toBeGreaterThan(cmpOv.leaderboard[1]?.elo ?? 0);

    // Profiles directory defaults to separated entries, collapses with ?mergeProviders=true
    const sepProfiles = (await (await app.request('/api/analytics/profiles')).json()) as {
      models: Array<{ id: string; provider: string | null }>;
    };
    expect(sepProfiles.models).toHaveLength(2);

    const mergedProfiles = (await (
      await app.request('/api/analytics/profiles?mergeProviders=true')
    ).json()) as {
      models: Array<{ id: string; provider: string | null; providers: string[] }>;
    };
    expect(mergedProfiles.models).toHaveLength(1);
    expect(mergedProfiles.models[0]?.providers).toEqual(['openrouter', 'zai-coding-cn']);

    // Entity profile scoped to provider while providerComparison retains both providers
    const detail = (await (
      await app.request('/api/analytics/entities/model/glm-5.4?provider=zai-coding-cn')
    ).json()) as {
      selectedProvider: string | null;
      persona: { avgScore: number | null };
      providerComparison: Array<{ provider: string | null }>;
    };
    expect(detail.selectedProvider).toBe('zai-coding-cn');
    expect(detail.persona.avgScore).toBe(93);
    expect(detail.providerComparison).toHaveLength(2);
  });

  it('normalizes timezone timestamps, filters across all endpoints by dateFrom/dateTo, detects drift, and invalidates cache on settings updates', async () => {
    const ingestPair = async (title: string, createdAt: string, scoreA: number, scoreB: number) => {
      const bundle: EvalBundleV1 = {
        schemaVersion: '1.0',
        experiment: {
          title,
          namespace: 'default',
          domain: 'backend',
          experimentMode: 'model-controlled',
          judgingMode: 'blind',
          interactionMode: 'zero-touch',
          taskSummary: title,
          complexity: 'M',
          clarity: 'spec-clear',
          repoType: 'brownfield',
          tags: ['ts'],
          orchestrator: { agent: 'orca', model: 'coord' },
          createdAt,
        },
        runs: [
          {
            id: 'model-a',
            label: 'Model A (high)',
            harness: 'pi',
            provider: 'relay',
            rawModelId: 'model-a',
            effortRaw: 'high',
            telemetryTier: 'L2',
            status: 'completed',
            purity: 'clean',
            humanInterventions: 0,
            billingMode: 'api',
          },
          {
            id: 'model-b',
            label: 'Model B (high)',
            harness: 'pi',
            provider: 'official',
            rawModelId: 'model-b',
            effortRaw: 'high',
            telemetryTier: 'L2',
            status: 'completed',
            purity: 'clean',
            humanInterventions: 0,
            billingMode: 'api',
          },
        ],
        evaluations: [
          {
            kind: 'llm-judge',
            isPrimary: true,
            judge: { agent: 'antigravity', model: 'judge-v1' },
            judgingMode: 'blind',
            runScores: [
              { runId: 'model-a', totalScore: scoreA, dimensionScores: { requirements: 20 }, pros: [], cons: [] },
              { runId: 'model-b', totalScore: scoreB, dimensionScores: { requirements: 20 }, pros: [], cons: [] },
            ],
          },
        ],
      };
      const res = await app.request('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bundle),
      });
      expect(res.status).toBe(201);
      return (await res.json()) as { experimentId: string };
    };

    const daysAgoIso = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const tzSampleDate = new Date(Date.now() - 45 * 86_400_000);
    const tzOffsetStr = `${tzSampleDate.getUTCFullYear()}-${String(tzSampleDate.getUTCMonth() + 1).padStart(2, '0')}-${String(tzSampleDate.getUTCDate()).padStart(2, '0')}T08:00:00+08:00`;

    // 3 historical experiments (45-60d ago): model-a leads strongly (+12 margin vs mean? +6 vs mean, -6 for B)
    const expHist1 = await ingestPair('hist-1', tzOffsetStr, 92, 80);
    await ingestPair('hist-2', daysAgoIso(52), 91, 79);
    await ingestPair('hist-3', daysAgoIso(60), 90, 78);

    // Check UTC normalization on ingest
    const storedHist1 = db.sqlite
      .prepare('SELECT created_at FROM experiments WHERE id = ?')
      .get(expHist1.experimentId) as { created_at: string };
    expect(storedHist1.created_at.endsWith('Z')).toBe(true);
    expect(storedHist1.created_at).toContain('T00:00:00.000Z');

    // 3 recent experiments (2-10d ago): model-a drops sharply relative to model-b
    await ingestPair('rec-1', daysAgoIso(10), 74, 88);
    await ingestPair('rec-2', daysAgoIso(6), 73, 89);
    await ingestPair('rec-3', daysAgoIso(2), 72, 90);

    // Overview detects model-a degraded + returns timeSeries
    const ov1 = (await (
      await app.request('/api/analytics/overview?domain=backend&sliceMode=same-agent')
    ).json()) as {
      driftSummary: { degradedCount: number; alerts: Array<{ canonicalModelId: string | null; status: string }> };
      leaderboard: Array<{ canonicalModelId: string | null; drift: { status: string } | null }>;
      timeSeries: { buckets: string[]; series: Array<{ entityKey: string }> };
    };
    expect(ov1.driftSummary.degradedCount).toBe(1);
    expect(ov1.driftSummary.alerts[0]?.canonicalModelId).toBe('model-a');
    expect(ov1.driftSummary.alerts[0]?.status).toBe('degraded');
    expect(ov1.leaderboard.find((r) => r.canonicalModelId === 'model-a')?.drift?.status).toBe('degraded');
    expect(ov1.timeSeries.buckets.length).toBeGreaterThanOrEqual(2);

    // Date-range filtering applies across endpoints
    const recentFrom = daysAgoIso(20).slice(0, 10);
    const expListFiltered = (await (
      await app.request(`/api/experiments?domain=backend&dateFrom=${recentFrom}`)
    ).json()) as Array<{ title: string }>;
    expect(expListFiltered).toHaveLength(3);

    const domSummaryFiltered = (await (
      await app.request(`/api/analytics/domain-summary?dateFrom=${recentFrom}`)
    ).json()) as Array<{ domain: { id: string }; experimentCount: number }>;
    expect(domSummaryFiltered.find((d) => d.domain.id === 'backend')?.experimentCount).toBe(3);

    const profilesFiltered = (await (
      await app.request(`/api/analytics/profiles?dateFrom=${recentFrom}`)
    ).json()) as { models: Array<{ id: string; experimentCount: number }> };
    expect(profilesFiltered.models.find((m) => m.id === 'model-a')?.experimentCount).toBe(3);

    const scalingFiltered = (await (
      await app.request(`/api/analytics/effort-scaling?domain=backend&dateFrom=${recentFrom}`)
    ).json()) as { meta: { runCount: number } };
    expect(scalingFiltered.meta.runCount).toBe(6);

    const exportHtml = await (
      await app.request(`/api/export/summary.html?domain=backend&dateFrom=${recentFrom}&lang=en`)
    ).text();
    expect(exportHtml).toContain(`from=${recentFrom}`);

    // Entity profile returns drift & chronological timeline (6 points total)
    const entity = (await (
      await app.request('/api/analytics/entities/model/model-a?domain=backend&provider=relay')
    ).json()) as {
      drift: { status: string; deltaRelativeMargin: number | null } | null;
      timeline: { points: Array<{ experimentTitle: string; relativeMargin: number }> };
    };
    expect(entity.drift?.status).toBe('degraded');
    expect(entity.drift?.deltaRelativeMargin).toBeLessThan(-5);
    expect(entity.timeline.points).toHaveLength(6);
    expect(entity.timeline.points[0]?.experimentTitle).toBe('hist-3');
    expect(entity.timeline.points[5]?.experimentTitle).toBe('rec-3');
    // Crucial check: relativeMargin is computed against experiment peer (model-b), NOT 0!
    expect(entity.timeline.points[0]?.relativeMargin).toBe(6);
    expect(entity.timeline.points[5]?.relativeMargin).toBe(-9);

    // Update driftDetection settings via PUT /api/settings -> cache immediately invalidates
    const patchRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ driftDetection: { minSamples: 5 } }),
    });
    expect(patchRes.status).toBe(200);

    const ov2 = (await (
      await app.request('/api/analytics/overview?domain=backend&sliceMode=same-agent')
    ).json()) as {
      driftSummary: { degradedCount: number; settings: { minSamples: number } };
      leaderboard: Array<{ canonicalModelId: string | null; drift: { status: string } | null }>;
    };
    expect(ov2.driftSummary.settings.minSamples).toBe(5);
    expect(ov2.driftSummary.degradedCount).toBe(0);
    expect(ov2.leaderboard.find((r) => r.canonicalModelId === 'model-a')?.drift?.status).toBe('insufficient');
  });

  it('backfills legacy effort_tier rows via idempotent migration v2 while preserving manual overrides', async () => {
    const ingestRes = await app.request('/api/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeBundle({
          runs: [
            {
              id: 'r-minimal',
              label: 'm (minimal)',
              harness: 'codex',
              provider: 'openai',
              rawModelId: 'gpt-5',
              effortRaw: 'minimal',
              telemetryTier: 'L2',
              status: 'completed',
              purity: 'clean',
              humanInterventions: 0,
            },
            {
              id: 'r-xhigh',
              label: 'm (xhigh)',
              harness: 'codex',
              provider: 'openai',
              rawModelId: 'gpt-5',
              effortRaw: 'xhigh',
              telemetryTier: 'L2',
              status: 'completed',
              purity: 'clean',
              humanInterventions: 0,
            },
            {
              id: 'r-extra-high',
              label: 'm (extra-high)',
              harness: 'codex',
              provider: 'openai',
              rawModelId: 'gpt-5',
              effortRaw: 'extra-high',
              telemetryTier: 'L2',
              status: 'completed',
              purity: 'clean',
              humanInterventions: 0,
            },
            {
              id: 'r-budget-2k',
              label: 'm (budget:2000)',
              harness: 'codex',
              provider: 'openai',
              rawModelId: 'gpt-5',
              effortRaw: 'budget:2000',
              telemetryTier: 'L2',
              status: 'completed',
              purity: 'clean',
              humanInterventions: 0,
            },
            {
              id: 'r-budget-32k',
              label: 'm (budget:32000)',
              harness: 'codex',
              provider: 'openai',
              rawModelId: 'gpt-5',
              effortRaw: 'budget:32000',
              telemetryTier: 'L2',
              status: 'completed',
              purity: 'clean',
              humanInterventions: 0,
            },
            {
              id: 'r-max',
              label: 'm (max)',
              harness: 'codex',
              provider: 'openai',
              rawModelId: 'gpt-5',
              effortRaw: 'max',
              telemetryTier: 'L2',
              status: 'completed',
              purity: 'clean',
              humanInterventions: 0,
            },
            {
              id: 'r-manual',
              label: 'm (custom override)',
              harness: 'codex',
              provider: 'openai',
              rawModelId: 'gpt-5',
              effortRaw: 'custom-label',
              effortTier: 'high',
              telemetryTier: 'L2',
              status: 'completed',
              purity: 'clean',
              humanInterventions: 0,
            },
          ],
          evaluations: [
            {
              kind: 'llm-judge',
              isPrimary: true,
              judge: { agent: 'antigravity', model: 'judge-pro' },
              judgingMode: 'blind',
              runScores: [
                { runId: 'r-minimal', totalScore: 70, dimensionScores: { requirements: 20 } },
                { runId: 'r-xhigh', totalScore: 90, dimensionScores: { requirements: 20 } },
                { runId: 'r-extra-high', totalScore: 89, dimensionScores: { requirements: 20 } },
                { runId: 'r-budget-2k', totalScore: 72, dimensionScores: { requirements: 20 } },
                { runId: 'r-budget-32k', totalScore: 91, dimensionScores: { requirements: 20 } },
                { runId: 'r-max', totalScore: 92, dimensionScores: { requirements: 20 } },
                { runId: 'r-manual', totalScore: 85, dimensionScores: { requirements: 20 } },
              ],
            },
          ],
        }),
      ),
    });
    expect(ingestRes.status).toBe(201);

    // Simulate pre-migration v1 DB state
    const setLegacyTier = db.sqlite.prepare('UPDATE runs SET effort_tier = ? WHERE run_key = ?');
    setLegacyTier.run('low', 'r-minimal');
    setLegacyTier.run('max', 'r-xhigh');
    setLegacyTier.run('custom', 'r-extra-high');
    setLegacyTier.run('low', 'r-budget-2k');
    setLegacyTier.run('max', 'r-budget-32k');
    setLegacyTier.run('max', 'r-max');
    setLegacyTier.run('high', 'r-manual');
    db.sqlite.prepare('DELETE FROM schema_migrations WHERE version = 2').run();

    const dataDir = db.dataDir;
    db.close();

    // Re-open triggers migration v2 backfill
    db = openHubDatabase(dataDir);
    const readTiers = () => {
      const rows = db.sqlite
        .prepare('SELECT run_key, effort_tier FROM runs ORDER BY run_key ASC')
        .all() as Array<{ run_key: string; effort_tier: string }>;
      return Object.fromEntries(rows.map((r) => [r.run_key, r.effort_tier]));
    };

    expect(readTiers()).toEqual({
      'r-budget-2k': 'minimal',
      'r-budget-32k': 'xhigh',
      'r-extra-high': 'xhigh',
      'r-manual': 'high',
      'r-max': 'max',
      'r-minimal': 'minimal',
      'r-xhigh': 'xhigh',
    });

    const m2 = db.sqlite
      .prepare('SELECT version FROM schema_migrations WHERE version = 2')
      .get() as { version: number } | undefined;
    expect(m2?.version).toBe(2);

    // Re-open again to verify idempotency
    db.close();
    db = openHubDatabase(dataDir);
    expect(readTiers()).toEqual({
      'r-budget-2k': 'minimal',
      'r-budget-32k': 'xhigh',
      'r-extra-high': 'xhigh',
      'r-manual': 'high',
      'r-max': 'max',
      'r-minimal': 'minimal',
      'r-xhigh': 'xhigh',
    });
    const m2Count = db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM schema_migrations WHERE version = 2')
      .get() as { cnt: number };
    expect(m2Count.cnt).toBe(1);
  });
});

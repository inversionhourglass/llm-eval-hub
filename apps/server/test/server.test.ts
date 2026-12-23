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
});

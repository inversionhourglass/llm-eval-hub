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
});

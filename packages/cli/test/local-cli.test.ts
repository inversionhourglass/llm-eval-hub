import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EvalBundleV1 } from '@llm-eval-hub/schema';
import { openHubDatabase } from '@llm-eval-hub/server';
import { readHubConfig, setHubConfigKey, unsetHubConfigKey } from '../src/local/config.js';
import { installSkill } from '../src/local/skill-installer.js';
import { getDefaultDataDir } from '../src/local/paths.js';
import { ingestBundleSmart } from '../src/local/ingest-smart.js';

let prevHome: string | undefined;
let tmpHome: string;

beforeEach(() => {
  prevHome = process.env.EVAL_HUB_HOME;
  tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-hub-local-test-'));
  process.env.EVAL_HUB_HOME = tmpHome;
});

afterEach(() => {
  if (prevHome === undefined) delete process.env.EVAL_HUB_HOME;
  else process.env.EVAL_HUB_HOME = prevHome;
  fs.rmSync(tmpHome, { recursive: true, force: true });
});

function sampleBundle(): EvalBundleV1 {
  return {
    schemaVersion: '1.0',
    experiment: {
      title: 'Local Direct Ingest Test',
      namespace: 'default',
      domain: 'backend',
      experimentMode: 'model-controlled',
      judgingMode: 'blind',
      interactionMode: 'zero-touch',
      taskSummary: 'Direct SQLite write without running daemon',
      complexity: 'S',
      clarity: 'spec-clear',
      repoType: 'brownfield',
      tags: ['local'],
      orchestrator: { agent: 'manual', model: 'human' },
      createdAt: '2026-12-24T00:00:00.000Z',
    },
    runs: [
      {
        id: 'r1',
        label: 'A',
        harness: 'pi',
        rawModelId: 'glm-5.4',
        effortRaw: 'high',
        telemetryTier: 'L1',
        status: 'completed',
        purity: 'clean',
        humanInterventions: 0,
        billingMode: 'unknown',
      },
      {
        id: 'r2',
        label: 'B',
        harness: 'pi',
        rawModelId: 'glm-5.4',
        effortRaw: 'low',
        telemetryTier: 'L1',
        status: 'completed',
        purity: 'clean',
        humanInterventions: 0,
        billingMode: 'unknown',
      },
    ],
    evaluations: [
      {
        kind: 'llm-judge',
        isPrimary: true,
        judge: { agent: 'human', model: 'reviewer' },
        judgingMode: 'blind',
        runScores: [
          { runId: 'r1', totalScore: 90, dimensionScores: { requirements: 24 }, pros: ['clean'], cons: [] },
          { runId: 'r2', totalScore: 80, dimensionScores: { requirements: 20 }, pros: ['fast'], cons: [] },
        ],
      },
    ],
  };
}

describe('Local Hub CLI helpers', () => {
  it('supports config set, get, and unset round-trip', () => {
    expect(readHubConfig()).toEqual({});
    setHubConfigKey('server', 'http://192.168.1.50:3100/');
    setHubConfigKey('port', '3200');
    expect(readHubConfig()).toEqual({
      server: 'http://192.168.1.50:3100',
      port: 3200,
    });
    unsetHubConfigKey('server');
    expect(readHubConfig()).toEqual({ port: 3200 });
  });

  it('ingests directly into local dataDir when no server is configured or running', async () => {
    const out = await ingestBundleSmart(sampleBundle(), {});
    expect(out.mode).toBe('local-direct');
    const dataDir = getDefaultDataDir();
    const db = openHubDatabase(dataDir);
    try {
      const row = db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM experiments').get() as { cnt: number };
      expect(Number(row.cnt)).toBe(1);
    } finally {
      db.close();
    }
  });

  it('installs bundled eval-benchmark skill into custom directory', () => {
    const customDir = path.join(tmpHome, 'my-skills', 'eval-benchmark');
    const res = installSkill({ target: 'custom', dir: customDir, mode: 'copy' });
    expect(res.installed).toEqual([customDir]);
    expect(fs.existsSync(path.join(customDir, 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(customDir, 'references', 'rubrics.md'))).toBe(true);
  });
});

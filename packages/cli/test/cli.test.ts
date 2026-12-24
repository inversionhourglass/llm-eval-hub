import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { EvalBundleV1Schema } from '@llm-eval-hub/schema';
import { getAdapter } from '../src/adapters/index.js';
import { buildJudgePacket, unblindAndAssembleBundle, type CollectedWorkspace } from '../src/blind/judging.js';

const tmpDirs: string[] = [];
function makeTmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-hub-cli-'));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Trace Adapters (L1/L2/L3)', () => {
  it('parses pi JSONL with thinking, duration, cost, tool error, and shared-memory hint', () => {
    const dir = makeTmp();
    const f = path.join(dir, 'pi.jsonl');
    const lines = [
      { type: 'session', timestamp: '2026-12-22T10:00:00.000Z', cwd: '/tmp/wt' },
      { type: 'model_change', provider: 'zai-coding-cn', modelId: 'glm-5.4' },
      { type: 'thinking_level_change', thinkingLevel: 'high' },
      { type: 'custom_message', customType: 'memorix', content: 'memory brief' },
      {
        type: 'message',
        timestamp: '2026-12-22T10:00:05.000Z',
        message: {
          role: 'assistant',
          provider: 'zai-coding-cn',
          model: 'glm-5.4',
          thinkingLevel: 'high',
          durationMs: 4200,
          timestamp: 1797933605000,
          content: [
            { type: 'thinking', thinking: 'Checking invariants carefully.' },
            { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'pnpm test' } },
          ],
          usage: { input: 1000, output: 200, cacheRead: 100, cacheWrite: 0, reasoning: 150, totalTokens: 1300, cost: { total: 0.05 } },
        },
      },
      {
        type: 'message',
        timestamp: '2026-12-22T10:00:09.000Z',
        message: { role: 'toolResult', toolCallId: 'c1', toolName: 'bash', isError: true, durationMs: 300 },
      },
    ];
    fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n'));

    const res = getAdapter('pi').parse(f);
    expect(res.telemetryTier).toBe('L3');
    expect(res.rawModelId).toBe('zai-coding-cn/glm-5.4');
    expect(res.effortRaw).toBe('high');
    expect(res.reasoningTokens).toBe(150);
    expect(res.modelDurationSec).toBe(4.2);
    expect(res.reportedCostUsd).toBe(0.05);
    expect(res.toolErrorCount).toBe(1);
    expect(res.autoPurityHints).toContain('shared_memory_message:memorix');
    expect(res.autoPurityHints).not.toContain('shared_memory_tool:bash');
  });

  it('parses omp, codex, claude-code, and opencode SQLite fixtures', () => {
    const dir = makeTmp();

    // OMP
    const ompFile = path.join(dir, 'omp.jsonl');
    fs.writeFileSync(
      ompFile,
      [
        { type: 'model_change', model: 'openai-codex/gpt-5.6-luna' },
        { type: 'thinking_level_change', thinkingLevel: 'max' },
        {
          type: 'message',
          timestamp: '2026-10-01T02:00:00.000Z',
          message: {
            role: 'assistant',
            duration: 3000,
            content: [{ type: 'thinking', thinking: 'OMP reasoning' }],
            usage: { input: 500, output: 100, reasoningTokens: 80, totalTokens: 600, cost: { total: 0.02 } },
          },
        },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n'),
    );
    const ompRes = getAdapter('omp').parse(ompFile);
    expect(ompRes.telemetryTier).toBe('L3');
    expect(ompRes.reasoningTokens).toBe(80);
    expect(ompRes.provider).toBe('openai-codex');

    // Codex (encrypted reasoning -> L2 graceful degrade)
    const codexFile = path.join(dir, 'codex.jsonl');
    fs.writeFileSync(
      codexFile,
      [
        { type: 'session_meta', timestamp: '2026-12-22T09:00:00.000Z', payload: { cli_version: '0.179.0', model_provider: 'openai' } },
        { type: 'event_msg', timestamp: '2026-12-22T09:00:02.000Z', payload: { type: 'thread_settings_applied', thread_settings: { model: 'gpt-5', reasoning_effort: 'high' } } },
        { type: 'event_msg', timestamp: '2026-12-22T09:01:00.000Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 2000, output_tokens: 400, reasoning_output_tokens: 300, total_tokens: 2400 } } } },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n'),
    );
    const codexRes = getAdapter('codex').parse(codexFile);
    expect(codexRes.telemetryTier).toBe('L2');
    expect(codexRes.effortRaw).toBe('high');
    expect(codexRes.reasoningTokens).toBe(300);

    // Claude Code
    const claudeFile = path.join(dir, 'claude.jsonl');
    fs.writeFileSync(
      claudeFile,
      [
        { type: 'attachment', timestamp: '2026-10-15T06:00:00.000Z', version: '2.1.201', attachment: { command: 'memorix hook' } },
        {
          type: 'assistant',
          timestamp: '2026-10-15T06:00:10.000Z',
          message: {
            model: 'claude-sonnet',
            content: [{ type: 'thinking', thinking: 'Claude deep thought' }, { type: 'tool_use', name: 'Read', input: { path: 'a.ts' } }],
            usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 },
          },
        },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n'),
    );
    const claudeRes = getAdapter('claude-code').parse(claudeFile);
    expect(claudeRes.telemetryTier).toBe('L3');
    expect(claudeRes.autoPurityHints).toContain('shared_memory_hook:memorix');
    expect(claudeRes.autoPurityHints).not.toContain('shared_memory_tool:read');
    expect(claudeRes.toolCallCount).toBe(1);

    // OpenCode SQLite
    const ocDbPath = path.join(dir, 'opencode.db');
    const ocDb = new DatabaseSync(ocDbPath);
    ocDb.exec(`
      CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, time_created INTEGER, time_updated INTEGER);
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
    `);
    ocDb.prepare('INSERT INTO session VALUES (?, ?, ?, ?)').run('s1', '/repo', 1000, 11000);
    ocDb.prepare('INSERT INTO message VALUES (?, ?, ?, ?)').run(
      'm1',
      's1',
      2000,
      JSON.stringify({ role: 'assistant', providerID: 'opencode-go', modelID: 'gpt-5.6-luna', cost: 0.03, tokens: { input: 500, output: 100, reasoning: 40 } }),
    );
    ocDb.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('p1', 'm1', 's1', 2100, JSON.stringify({ type: 'reasoning', text: 'OC reasoning' }));
    ocDb.close();

    const ocRes = getAdapter('opencode').parse(ocDbPath, { sessionId: 's1' });
    expect(ocRes.telemetryTier).toBe('L3');
    expect(ocRes.wallClockSec).toBe(10);
    expect(ocRes.reportedCostUsd).toBe(0.03);
  });

  it('detects generic non-memorix global memory tools across adapters without false positives', () => {
    const dir = makeTmp();

    // PI/OMP: generic custom_message + mem0 tool call + ordinary bash
    const piFile = path.join(dir, 'pi-generic-mem.jsonl');
    fs.writeFileSync(
      piFile,
      [
        { type: 'custom_message', customType: 'shared-memory', content: 'prior context' },
        {
          type: 'message',
          timestamp: '2026-12-22T10:00:05.000Z',
          message: {
            role: 'assistant',
            content: [
              { type: 'toolCall', id: 'c1', name: 'mem0_search', arguments: { query: 'auth' } },
              { type: 'toolCall', id: 'c2', name: 'bash', arguments: { command: 'ls' } },
              { type: 'toolCall', id: 'c3', name: 'read_file', arguments: { path: 'src/index.ts' } },
            ],
          },
        },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n'),
    );
    const piRes = getAdapter('omp').parse(piFile);
    expect(piRes.autoPurityHints).toContain('shared_memory_message:shared-memory');
    expect(piRes.autoPurityHints).toContain('shared_memory_tool:mem0_search');
    expect(piRes.autoPurityHints).toHaveLength(2);

    // Claude Code: openmemory hook + MCP memory tool + ordinary Read
    const claudeFile = path.join(dir, 'claude-generic-mem.jsonl');
    fs.writeFileSync(
      claudeFile,
      [
        { type: 'attachment', timestamp: '2026-10-15T06:00:00.000Z', attachment: { command: 'openmemory hook' } },
        { type: 'attachment', timestamp: '2026-10-15T06:00:01.000Z', attachment: { hookName: 'pre-session', command: 'run-memory-hook' } },
        {
          type: 'assistant',
          timestamp: '2026-10-15T06:00:10.000Z',
          message: {
            model: 'claude-sonnet',
            content: [
              { type: 'tool_use', name: 'mcp__memory__read_graph', input: {} },
              { type: 'tool_use', name: 'Read', input: { path: 'README.md' } },
            ],
          },
        },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n'),
    );
    const claudeRes = getAdapter('claude-code').parse(claudeFile);
    expect(claudeRes.autoPurityHints).toContain('shared_memory_hook:openmemory');
    expect(claudeRes.autoPurityHints).toContain('shared_memory_hook:pre-session');
    expect(claudeRes.autoPurityHints).toContain('shared_memory_tool:mcp__memory__read_graph');
    expect(claudeRes.autoPurityHints).toHaveLength(3);

    // Codex: MCP memory function_call + ordinary tool
    const codexFile = path.join(dir, 'codex-generic-mem.jsonl');
    fs.writeFileSync(
      codexFile,
      [
        { type: 'response_item', timestamp: '2026-12-22T09:00:03.000Z', payload: { type: 'function_call', name: 'mcp__memory__search_nodes', arguments: { query: 'x' } } },
        { type: 'response_item', timestamp: '2026-12-22T09:00:04.000Z', payload: { type: 'function_call', name: 'shell', arguments: { cmd: 'git status' } } },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n'),
    );
    const codexRes = getAdapter('codex').parse(codexFile);
    expect(codexRes.autoPurityHints).toEqual(['shared_memory_tool:mcp__memory__search_nodes']);

    // OpenCode: recall_memory tool + ordinary read_file
    const ocDbPath = path.join(dir, 'opencode-mem.db');
    const ocDb = new DatabaseSync(ocDbPath);
    ocDb.exec(`
      CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, time_created INTEGER, time_updated INTEGER);
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);
    `);
    ocDb.prepare('INSERT INTO session VALUES (?, ?, ?, ?)').run('s2', '/repo', 1000, 5000);
    ocDb.prepare('INSERT INTO message VALUES (?, ?, ?, ?)').run('m1', 's2', 2000, JSON.stringify({ role: 'assistant' }));
    ocDb.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('p1', 'm1', 's2', 2100, JSON.stringify({ type: 'tool', tool: 'recall_memory', state: { status: 'completed', input: {} } }));
    ocDb.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('p2', 'm1', 's2', 2200, JSON.stringify({ type: 'tool', tool: 'read_file', state: { status: 'completed', input: {} } }));
    ocDb.close();

    const ocRes = getAdapter('opencode').parse(ocDbPath, { sessionId: 's2' });
    expect(ocRes.autoPurityHints).toEqual(['shared_memory_tool:recall_memory']);
  });
});

describe('Blind Judging round-trip', () => {
  it('scrubs model names in judge packet and cleanly restores identities on unblind', () => {
    const collected: CollectedWorkspace = {
      experiment: {
        title: 'Blind Test',
        namespace: 'default',
        domain: 'backend',
        experimentMode: 'model-controlled',
        judgingMode: 'blind',
        interactionMode: 'zero-touch',
        taskSummary: 'Compare safely',
        complexity: 'M',
        clarity: 'spec-clear',
        repoType: 'brownfield',
        tags: [],
        orchestrator: { agent: 'orca', model: 'coord' },
        createdAt: '2026-12-23T00:00:00.000Z',
      },
      runs: [
        {
          id: 'exp-glm54-max',
          label: 'glm-5.4 (max)',
          harness: 'pi',
          provider: 'zai-coding-cn',
          rawModelId: 'zai-coding-cn/glm-5.4',
          effortRaw: 'max',
          effortTier: 'max',
          telemetryTier: 'L3',
          status: 'completed',
          purity: 'clean',
          humanInterventions: 0,
          billingMode: 'api',
        },
        {
          id: 'exp-k32f-low',
          label: 'k3.2-flash (low)',
          harness: 'pi',
          provider: 'kimi-coding',
          rawModelId: 'kimi-coding/k3.2-flash',
          effortRaw: 'low',
          effortTier: 'low',
          telemetryTier: 'L3',
          status: 'completed',
          purity: 'clean',
          humanInterventions: 0,
          billingMode: 'api',
        },
      ],
      artifacts: {
        runs: {
          'exp-glm54-max': {
            thinkingTurns: [{ turn: 1, think: 'I am running in /wt/exp-glm54-max as glm-5.4', text: '', tools: [] }],
          },
          'exp-k32f-low': {
            thinkingTurns: [{ turn: 1, think: 'Using k3.2-flash fast path', text: '', tools: [] }],
          },
        },
      },
    };

    const { packet, blindMap } = buildJudgePacket(collected, { seed: 'fixed' });
    const serialized = JSON.stringify(packet);
    expect(serialized).not.toContain('glm-5.4');
    expect(serialized).not.toContain('k3.2-flash');
    expect(serialized).not.toContain('zai-coding-cn');
    expect(packet.candidates.map((c) => c.candidateId).sort()).toEqual(['Candidate-A', 'Candidate-B']);

    const bundle = unblindAndAssembleBundle(collected, blindMap, {
      judge: { agent: 'antigravity', model: 'judge-v1' },
      candidateScores: [
        { candidateId: 'Candidate-A', totalScore: 88, dimensionScores: { requirements: 22 }, pros: ['ok'], cons: [] },
        { candidateId: 'Candidate-B', totalScore: 91, dimensionScores: { requirements: 24 }, pros: ['great'], cons: [] },
      ],
    });

    const validated = EvalBundleV1Schema.safeParse(bundle);
    expect(validated.success).toBe(true);
    expect(bundle.experiment.judgingMode).toBe('blind');
    expect(bundle.evaluations[0]?.runScores.map((s) => s.runId).sort()).toEqual([
      'exp-glm54-max',
      'exp-k32f-low',
    ]);
  });
});

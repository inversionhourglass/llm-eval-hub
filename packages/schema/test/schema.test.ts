import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DOMAINS,
  EFFORT_TIER_ORDER,
  EvalBundleV1Schema,
  HARNESS_CAPABILITIES,
  compareEffortTiers,
  computeBradleyTerryElo,
  computeDriftAnalysis,
  computeEffortScaling,
  computeEntityTimeline,
  computeGrade,
  computeLeaderboard,
  computeMultiEntityTimeSeries,
  computeParetoFrontier,
  computeRecommendations,
  estimateCostUsd,
  normalizeEffortTier,
  normalizeIsoTimestamp,
  parseDateBoundMs,
  renderExperimentHtml,
  resolveCanonicalModel,
  resolveCanonicalProvider,
  type AggregationRecord,
  type ExperimentDetail,
} from '../src/index.js';

function makeMinimalBundle() {
  return {
    schemaVersion: '1.0' as const,
    experiment: {
      title: 'Test Compare',
      domain: 'backend',
      experimentMode: 'model-controlled' as const,
      judgingMode: 'blind' as const,
      interactionMode: 'zero-touch' as const,
      taskSummary: 'Implement cleanup job',
      complexity: 'M' as const,
      clarity: 'ambiguous' as const,
      repoType: 'brownfield' as const,
      tags: ['typescript'],
      orchestrator: { agent: 'orca', model: 'orchestrator-v1' },
      createdAt: '2026-12-23T00:00:00.000Z',
    },
    runs: [
      {
        id: 'r1',
        label: 'A',
        harness: 'pi',
        rawModelId: 'zai-coding-cn/glm-5.4',
        effortRaw: 'max',
        telemetryTier: 'L1' as const,
        status: 'completed' as const,
        purity: 'clean' as const,
      },
      {
        id: 'r2',
        label: 'B',
        harness: 'pi',
        rawModelId: 'kimi-coding/k3.2-flash',
        effortRaw: 'low',
        telemetryTier: 'L1' as const,
        status: 'completed' as const,
        purity: 'clean' as const,
      },
    ],
    evaluations: [
      {
        judge: { agent: 'antigravity', model: 'judge-v1' },
        judgingMode: 'blind' as const,
        runScores: [
          { runId: 'r1', totalScore: 92, dimensionScores: { requirements: 24 }, pros: ['solid'], cons: [] },
          { runId: 'r2', totalScore: 78, dimensionScores: { requirements: 19 }, pros: ['fast'], cons: [] },
        ],
      },
    ],
  };
}

describe('EvalBundleV1Schema & defaults', () => {
  it('accepts minimal L1 comparative bundle with 2 runs', () => {
    const parsed = EvalBundleV1Schema.safeParse(makeMinimalBundle());
    expect(parsed.success).toBe(true);
  });

  it('rejects single-run bundle', () => {
    const bundle = makeMinimalBundle();
    bundle.runs = [bundle.runs[0]!];
    const parsed = EvalBundleV1Schema.safeParse(bundle);
    expect(parsed.success).toBe(false);
  });

  it('rejects duplicate run ids and unknown score runIds', () => {
    const dup = makeMinimalBundle();
    dup.runs[1] = { ...dup.runs[0]! };
    expect(EvalBundleV1Schema.safeParse(dup).success).toBe(false);

    const badRef = makeMinimalBundle();
    badRef.evaluations[0]!.runScores[0]!.runId = 'missing';
    expect(EvalBundleV1Schema.safeParse(badRef).success).toBe(false);
  });

  it('ships 10 built-in domains whose rubric weights sum to 100', () => {
    expect(DEFAULT_DOMAINS).toHaveLength(10);
    for (const domain of DEFAULT_DOMAINS) {
      const total = domain.dimensions.reduce((s, d) => s + d.weight, 0);
      expect(total).toBe(100);
    }
    expect(HARNESS_CAPABILITIES.some((h) => h.id === 'pi' && h.maxTelemetryTier === 'L3')).toBe(true);
  });
});

describe('Normalizers', () => {
  it('maps effort levels across naming schemes (7 ordered tiers + custom)', () => {
    expect(EFFORT_TIER_ORDER).toEqual([
      'none',
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    expect(normalizeEffortTier('off')).toBe('none');
    expect(normalizeEffortTier('minimal')).toBe('minimal');
    expect(normalizeEffortTier('min')).toBe('minimal');
    expect(normalizeEffortTier('lite')).toBe('minimal');
    expect(normalizeEffortTier('low')).toBe('low');
    expect(normalizeEffortTier('fast')).toBe('low');
    expect(normalizeEffortTier('default')).toBe('medium');
    expect(normalizeEffortTier('deep')).toBe('high');
    expect(normalizeEffortTier('xhigh')).toBe('xhigh');
    expect(normalizeEffortTier('extra-high')).toBe('xhigh');
    expect(normalizeEffortTier('extra_high')).toBe('xhigh');
    expect(normalizeEffortTier('extrahigh')).toBe('xhigh');
    expect(normalizeEffortTier('very-high')).toBe('xhigh');
    expect(normalizeEffortTier('very_high')).toBe('xhigh');
    expect(normalizeEffortTier('max')).toBe('max');
    expect(normalizeEffortTier('maximum')).toBe('max');
    expect(normalizeEffortTier('ultra')).toBe('max');
    expect(normalizeEffortTier('extreme')).toBe('max');
    expect(normalizeEffortTier('budget:0')).toBe('none');
    expect(normalizeEffortTier('budget:2000')).toBe('minimal');
    expect(normalizeEffortTier('budget:6000')).toBe('low');
    expect(normalizeEffortTier('budget:14000')).toBe('medium');
    expect(normalizeEffortTier('budget:28000')).toBe('high');
    expect(normalizeEffortTier('budget:32000')).toBe('xhigh');
    expect(normalizeEffortTier('budget:64000')).toBe('max');
    expect(normalizeEffortTier('weird-custom')).toBe('custom');

    const sorted = ['custom', 'max', 'low', 'xhigh', 'none', 'high', 'minimal', 'medium'] as const;
    expect([...sorted].sort(compareEffortTiers)).toEqual([
      'none',
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
      'custom',
    ]);
  });

  it('resolves canonical model aliases across providers', () => {
    expect(resolveCanonicalModel('glm-5.4', 'zai-coding-cn')).toBe('glm-5.4');
    expect(resolveCanonicalModel('zhipu/glm-5.4', undefined)).toBe('glm-5.4');
    expect(resolveCanonicalModel('vendor/New-Model', undefined)).toBe('new-model');
  });

  it('resolves canonical providers with fallback prefix parsing', () => {
    expect(resolveCanonicalProvider('glm-5.4', '  ZAI-Coding-CN  ')).toBe('zai-coding-cn');
    expect(resolveCanonicalProvider('zhipu/glm-5.4', null)).toBe('zhipu');
    expect(resolveCanonicalProvider('openrouter/z-ai/glm-5.4', undefined)).toBe('openrouter');
    expect(resolveCanonicalProvider('glm-5.4', null)).toBeNull();
  });

  it('estimates cost and computes grade', () => {
    const cost = estimateCostUsd(
      { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 0, reasoningTokens: 0 },
      { inputPer1M: 1.0, outputPer1M: 4.0, cacheReadPer1M: 0, reasoningPer1M: 0 },
    );
    expect(cost).toBe(3);
    expect(computeGrade(93)).toBe('S');
    expect(computeGrade(81)).toBe('B+');
    expect(computeGrade(66)).toBe('C+');
  });
});

describe('Bradley-Terry Elo & Aggregation', () => {
  it('calibrates sparse linked matches and yields deterministic CI bounds', () => {
    const matches = [
      {
        experimentId: 'e1',
        entries: [
          { entityKey: 'anchor', score: 80 },
          { entityKey: 'weak', score: 65 },
        ],
      },
      {
        experimentId: 'e2',
        entries: [
          { entityKey: 'strong', score: 92 },
          { entityKey: 'anchor', score: 78 },
        ],
      },
      {
        experimentId: 'e3',
        entries: [
          { entityKey: 'strong', score: 88 },
          { entityKey: 'anchor', score: 88.5 }, // tie within 1.0 tolerance
        ],
      },
    ];

    const r1 = computeBradleyTerryElo(matches, { tieTolerance: 1.0, seed: 42, bootstrapSamples: 100 });
    const r2 = computeBradleyTerryElo(matches, { tieTolerance: 1.0, seed: 42, bootstrapSamples: 100 });

    const strong = r1.get('strong')!;
    const anchor = r1.get('anchor')!;
    const weak = r1.get('weak')!;
    expect(strong.elo).toBeGreaterThan(anchor.elo);
    expect(anchor.elo).toBeGreaterThan(weak.elo);
    expect(strong.ties).toBe(1);
    expect(strong.eloLow).toBeLessThanOrEqual(strong.elo);
    expect(strong.eloHigh).toBeGreaterThanOrEqual(strong.elo);
    expect(r1.get('strong')).toEqual(r2.get('strong'));
  });

  it('computes paired effort scaling, regressions, recommendations, and pareto frontier', () => {
    const base: Omit<
      AggregationRecord,
      'runKey' | 'effortRaw' | 'effortTier' | 'totalScore' | 'grade' | 'modelDurationSec' | 'reasoningTokens' | 'reportedCostUsd'
    > = {
      experimentId: 'e1',
      experimentTitle: 'Exp 1',
      domain: 'backend',
      createdAt: '2026-12-22T00:00:00.000Z',
      canonicalModelId: 'model-x',
      rawModelId: 'model-x',
      provider: 'zai-coding-cn',
      harness: 'pi',
      telemetryTier: 'L3',
      status: 'completed',
      purity: 'clean',
      dimensionScores: { requirements: 20 },
      wallClockSec: 1000,
      totalTokens: 10000,
      estimatedCostUsd: null,
      turnCount: 20,
      toolCallCount: 40,
      toolErrorCount: 2,
      thinkChars: 5000,
      peakThinkChars: 1000,
      hardChecks: { buildPass: true, testsPass: true, rulesCompliant: true },
    };

    const records: AggregationRecord[] = [
      { ...base, runKey: 'low', effortRaw: 'low', effortTier: 'low', totalScore: 80, grade: 'B+', modelDurationSec: 100, reasoningTokens: 5000, reportedCostUsd: 0.5 },
      { ...base, runKey: 'high', effortRaw: 'high', effortTier: 'high', totalScore: 90, grade: 'A+', modelDurationSec: 250, reasoningTokens: 15000, reportedCostUsd: 1.5 },
      { ...base, runKey: 'max', effortRaw: 'max', effortTier: 'max', totalScore: 87, grade: 'A', modelDurationSec: 400, reasoningTokens: 45000, reportedCostUsd: 3.0 },
    ];

    const scaling = computeEffortScaling(records);
    expect(scaling.pairedExperimentCount).toBe(1);
    expect(scaling.regressions).toHaveLength(1);
    expect(scaling.regressions[0]?.fromTier).toBe('high');
    expect(scaling.regressions[0]?.toTier).toBe('max');

    const lb = computeLeaderboard(records, 'same-agent');
    expect(lb[0]?.effortTier).toBe('high');
    const recs = computeRecommendations(lb);
    expect(recs.ceiling?.effortTier).toBe('high');
    expect(recs.fastest?.effortTier).toBe('low');

    const pareto = computeParetoFrontier(lb, 'modelDurationSec', 'avgScore');
    expect(pareto.find((p) => p.effortTier === 'max')?.isParetoOptimal).toBe(false);
    expect(pareto.find((p) => p.effortTier === 'high')?.isParetoOptimal).toBe(true);
    expect(pareto.find((p) => p.effortTier === 'low')?.isParetoOptimal).toBe(true);
  });

  it('keeps minimal, low, high, xhigh, and max distinct within a single experiment for effort scaling', () => {
    const base: Omit<
      AggregationRecord,
      'runKey' | 'effortRaw' | 'effortTier' | 'totalScore' | 'grade' | 'modelDurationSec' | 'reasoningTokens' | 'reportedCostUsd'
    > = {
      experimentId: 'e-7tier',
      experimentTitle: '7-Tier Effort Scaling',
      domain: 'backend',
      createdAt: '2026-12-26T00:00:00.000Z',
      canonicalModelId: 'model-z',
      rawModelId: 'model-z',
      provider: 'openai',
      harness: 'codex',
      telemetryTier: 'L3',
      status: 'completed',
      purity: 'clean',
      dimensionScores: { requirements: 20 },
      wallClockSec: 1000,
      totalTokens: 10000,
      estimatedCostUsd: null,
      turnCount: 20,
      toolCallCount: 40,
      toolErrorCount: 1,
      thinkChars: 5000,
      peakThinkChars: 1000,
      hardChecks: { buildPass: true, testsPass: true, rulesCompliant: true },
    };

    const records: AggregationRecord[] = [
      { ...base, runKey: 'r-minimal', effortRaw: 'minimal', effortTier: 'minimal', totalScore: 76, grade: 'B', modelDurationSec: 80, reasoningTokens: 2000, reportedCostUsd: 0.2 },
      { ...base, runKey: 'r-low', effortRaw: 'low', effortTier: 'low', totalScore: 81, grade: 'B+', modelDurationSec: 120, reasoningTokens: 5000, reportedCostUsd: 0.5 },
      { ...base, runKey: 'r-high', effortRaw: 'high', effortTier: 'high', totalScore: 88, grade: 'A', modelDurationSec: 220, reasoningTokens: 16000, reportedCostUsd: 1.4 },
      { ...base, runKey: 'r-xhigh', effortRaw: 'xhigh', effortTier: 'xhigh', totalScore: 93, grade: 'A+', modelDurationSec: 340, reasoningTokens: 32000, reportedCostUsd: 2.5 },
      { ...base, runKey: 'r-max', effortRaw: 'max', effortTier: 'max', totalScore: 91, grade: 'A+', modelDurationSec: 480, reasoningTokens: 55000, reportedCostUsd: 4.0 },
    ];

    const scaling = computeEffortScaling(records);
    expect(scaling.pairedExperimentCount).toBe(1);
    expect(scaling.series).toHaveLength(1);
    expect(scaling.series[0]?.points.map((p) => p.effortTier)).toEqual([
      'minimal',
      'low',
      'high',
      'xhigh',
      'max',
    ]);
    expect(scaling.series[0]?.transitions.map((t) => `${t.fromTier}->${t.toTier}`)).toEqual([
      'minimal->low',
      'low->high',
      'high->xhigh',
      'xhigh->max',
    ]);
    expect(scaling.regressions).toHaveLength(1);
    expect(scaling.regressions[0]?.fromTier).toBe('xhigh');
    expect(scaling.regressions[0]?.toTier).toBe('max');
  });

  it('separates providers by default, supports opt-in mergeProviders, and prevents cross-provider effort pairing', () => {
    const base: AggregationRecord = {
      experimentId: 'e-prov',
      experimentTitle: 'Provider Verification',
      domain: 'backend',
      createdAt: '2026-12-23T00:00:00.000Z',
      runKey: 'r',
      canonicalModelId: 'glm-5.4',
      rawModelId: 'glm-5.4',
      provider: 'zai-coding-cn',
      effortRaw: 'high',
      effortTier: 'high',
      harness: 'pi',
      telemetryTier: 'L3',
      status: 'completed',
      purity: 'clean',
      totalScore: 90,
      grade: 'A+',
      dimensionScores: { requirements: 23 },
      wallClockSec: 600,
      modelDurationSec: 200,
      reasoningTokens: 12000,
      totalTokens: 20000,
      reportedCostUsd: 0.4,
      estimatedCostUsd: null,
      turnCount: 15,
      toolCallCount: 25,
      toolErrorCount: 1,
      thinkChars: 4000,
      peakThinkChars: 800,
      hardChecks: { buildPass: true, testsPass: true },
    };

    const records: AggregationRecord[] = [
      { ...base, runKey: 'zai-high', provider: 'zai-coding-cn', totalScore: 92, effortTier: 'high', effortRaw: 'high' },
      { ...base, runKey: 'or-high', provider: 'openrouter', totalScore: 74, effortTier: 'high', effortRaw: 'high' },
    ];

    // Default: separated by provider
    const separated = computeLeaderboard(records, 'same-agent');
    expect(separated).toHaveLength(2);
    expect(separated[0]?.provider).toBe('zai-coding-cn');
    expect(separated[0]?.displayLabel).toContain('[zai-coding-cn]');
    expect(separated[1]?.provider).toBe('openrouter');
    expect(separated[1]?.displayLabel).toContain('[openrouter]');

    // Opt-in mergeProviders: collapses into 1 row with providers list
    const merged = computeLeaderboard(records, 'same-agent', { mergeProviders: true });
    expect(merged).toHaveLength(1);
    expect(merged[0]?.provider).toBeNull();
    expect(merged[0]?.providers).toEqual(['openrouter', 'zai-coding-cn']);
    expect(merged[0]?.avgScore).toBe(83);

    // compare-provider slice mode
    const compared = computeLeaderboard(records, 'compare-provider');
    expect(compared).toHaveLength(2);
    expect(compared[0]?.provider).toBe('zai-coding-cn');
    expect(compared[0]?.elo).toBeGreaterThan(compared[1]?.elo ?? 0);

    // Effort scaling MUST NEVER cross-pair Provider A low with Provider B high even when mergeProviders=true
    const crossProviderOnly: AggregationRecord[] = [
      { ...base, runKey: 'a-low', provider: 'zai-coding-cn', effortTier: 'low', effortRaw: 'low', totalScore: 80 },
      { ...base, runKey: 'b-high', provider: 'openrouter', effortTier: 'high', effortRaw: 'high', totalScore: 70 },
    ];
    expect(computeEffortScaling(crossProviderOnly).pairedExperimentCount).toBe(0);
    expect(computeEffortScaling(crossProviderOnly, { mergeProviders: true }).pairedExperimentCount).toBe(0);

    // Valid within-provider pairs stay separated by default and merge across providers when opt-in
    const validPairs: AggregationRecord[] = [
      { ...base, runKey: 'a-low', provider: 'zai-coding-cn', effortTier: 'low', effortRaw: 'low', totalScore: 82 },
      { ...base, runKey: 'a-high', provider: 'zai-coding-cn', effortTier: 'high', effortRaw: 'high', totalScore: 92 },
      { ...base, runKey: 'b-low', provider: 'openrouter', effortTier: 'low', effortRaw: 'low', totalScore: 70 },
      { ...base, runKey: 'b-high', provider: 'openrouter', effortTier: 'high', effortRaw: 'high', totalScore: 76 },
    ];
    const sepScaling = computeEffortScaling(validPairs);
    expect(sepScaling.pairedExperimentCount).toBe(1);
    expect(sepScaling.series).toHaveLength(2);
    expect(sepScaling.series.map((s) => s.provider)).toEqual(['openrouter', 'zai-coding-cn']);

    const mergedScaling = computeEffortScaling(validPairs, { mergeProviders: true });
    expect(mergedScaling.series).toHaveLength(1);
    expect(mergedScaling.series[0]?.provider).toBeNull();
    expect(mergedScaling.series[0]?.providers).toEqual(['openrouter', 'zai-coding-cn']);
    expect(mergedScaling.series[0]?.transitions[0]?.pairedCount).toBe(2);
  });
});

describe('HTML Exporter', () => {
  it('strips prompt, diff, and thinking traces when sanitized=true', () => {
    const detail: ExperimentDetail = {
      experiment: {
        id: 'e1',
        title: 'Sanitize Test',
        namespace: 'default',
        projectRef: 'demo',
        domain: 'backend',
        proposedDomain: null,
        proposedDomainReason: null,
        experimentMode: 'model-controlled',
        judgingMode: 'blind',
        interactionMode: 'zero-touch',
        taskSummary: 'Clean task summary',
        complexity: 'M',
        clarity: 'spec-clear',
        repoType: 'brownfield',
        tags: [],
        baseCommit: null,
        rubricId: 'backend-v1',
        rubricWeights: null,
        orchestrator: { agent: 'orca', model: 'coord' },
        hasSensitiveArtifacts: true,
        createdAt: '2026-12-23T00:00:00.000Z',
        importedAt: '2026-12-23T00:00:00.000Z',
      },
      runs: [
        {
          id: 'r1',
          dbId: 'db1',
          label: 'glm-5.4 (high)',
          harness: 'pi',
          rawModelId: 'glm-5.4',
          canonicalModelId: 'glm-5.4',
          effortRaw: 'high',
          effortTier: 'high',
          telemetryTier: 'L3',
          status: 'completed',
          purity: 'clean',
          humanInterventions: 0,
          billingMode: 'api',
          estimatedCostUsd: null,
          artifactFlags: { hasThinking: true, hasDiffSummary: false, hasDiffPatch: true, hasPrompt: true, attachmentCount: 0 },
        },
      ],
      evaluations: [
        {
          id: 'ev1',
          experimentId: 'e1',
          isPrimary: true,
          kind: 'llm-judge',
          judge: { agent: 'antigravity', model: 'judge' },
          judgingMode: 'blind',
          parentEvaluationId: null,
          summaryMarkdown: null,
          decisionMatrix: [],
          topicHeatmap: null,
          runScores: [
            { runId: 'r1', totalScore: 90, grade: 'A+', rank: 1, dimensionScores: { requirements: 24 }, pros: ['good'], cons: [] },
          ],
          createdAt: '2026-12-23T00:00:00.000Z',
        },
      ],
      rawPrompt: 'TOP_SECRET_PROMPT',
      diffPatches: { r1: 'SECRET_DIFF_LINE' },
      thinkingTraces: { r1: [{ turn: 1, think: 'SECRET_THINKING', text: '', tools: [] }] },
    };

    const sanitizedHtml = renderExperimentHtml(detail, { sanitized: true, lang: 'en' });
    expect(sanitizedHtml).not.toContain('TOP_SECRET_PROMPT');
    expect(sanitizedHtml).not.toContain('SECRET_DIFF_LINE');
    expect(sanitizedHtml).not.toContain('SECRET_THINKING');

    const fullHtml = renderExperimentHtml(detail, { sanitized: false, lang: 'zh-CN' });
    expect(fullHtml).toContain('TOP_SECRET_PROMPT');
    expect(fullHtml).toContain('SECRET_DIFF_LINE');
    expect(fullHtml).toContain('SECRET_THINKING');
  });
});

describe('Time Normalization, Drift Detection & Trends', () => {
  const nowMs = Date.parse('2026-12-24T00:00:00.000Z');

  function makeRec(overrides: Partial<AggregationRecord> & { experimentId: string; createdAt: string; canonicalModelId: string; totalScore: number }): AggregationRecord {
    return {
      experimentTitle: overrides.experimentId,
      domain: 'backend',
      runKey: `${overrides.experimentId}-${overrides.canonicalModelId}-${overrides.provider ?? 'none'}`,
      rawModelId: overrides.canonicalModelId,
      provider: 'official',
      effortRaw: 'high',
      effortTier: 'high',
      harness: 'pi',
      telemetryTier: 'L3',
      status: 'completed',
      purity: 'clean',
      grade: computeGrade(overrides.totalScore),
      dimensionScores: { requirements: 20 },
      wallClockSec: 300,
      modelDurationSec: 120,
      reasoningTokens: 5000,
      totalTokens: 10000,
      reportedCostUsd: 0.2,
      estimatedCostUsd: null,
      turnCount: 10,
      toolCallCount: 15,
      toolErrorCount: 0,
      thinkChars: 2000,
      peakThinkChars: 500,
      hardChecks: { buildPass: true, testsPass: true },
      judgeModel: 'judge-v1',
      ...overrides,
    };
  }

  it('normalizes timezone offsets and date-only end bounds to UTC', () => {
    expect(normalizeIsoTimestamp('2026-12-24T08:00:00+08:00')).toBe('2026-12-24T00:00:00.000Z');
    expect(normalizeIsoTimestamp('2026-12-24')).toBe('2026-12-24T00:00:00.000Z');
    expect(normalizeIsoTimestamp('not-a-date')).toBeNull();
    expect(parseDateBoundMs('2026-12-24', 'start')).toBe(Date.parse('2026-12-24T00:00:00.000Z'));
    expect(parseDateBoundMs('2026-12-24', 'end')).toBe(Date.parse('2026-12-24T23:59:59.999Z'));
  });

  it('detects degraded vs watch vs insufficient and resists task difficulty shifts', () => {
    // 3 baseline experiments (45-55d ago), 3 recent experiments (5-15d ago)
    const baseDates = ['2026-10-30T00:00:00Z', '2026-11-05T00:00:00Z', '2026-11-10T00:00:00Z'];
    const recDates = ['2026-12-10T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-20T00:00:00Z'];

    const degradedRecords: AggregationRecord[] = [
      ...baseDates.flatMap((dt, i) => [
        makeRec({ experimentId: `b-${i}`, createdAt: dt, canonicalModelId: 'model-a', totalScore: 92 }),
        makeRec({ experimentId: `b-${i}`, createdAt: dt, canonicalModelId: 'model-b', totalScore: 80 }),
      ]),
      ...recDates.flatMap((dt, i) => [
        makeRec({ experimentId: `r-${i}`, createdAt: dt, canonicalModelId: 'model-a', totalScore: 76 }),
        makeRec({ experimentId: `r-${i}`, createdAt: dt, canonicalModelId: 'model-b', totalScore: 88 }),
      ]),
    ];

    const drift = computeDriftAnalysis(degradedRecords, 'same-agent', { nowMs });
    expect(drift.degradedCount).toBe(1);
    expect(drift.improvedCount).toBe(1);
    const aKey = 'model-a::high::official';
    expect(drift.byEntityKey[aKey]?.status).toBe('degraded');
    expect(drift.byEntityKey[aKey]?.deltaRelativeMargin).toBe(-12);
    expect(drift.alerts[0]?.entityKey).toBe(aKey);

    // Watch: drop of -4 relative margin (between 3.0 and 5.0)
    const watchRecords: AggregationRecord[] = [
      ...baseDates.flatMap((dt, i) => [
        makeRec({ experimentId: `wb-${i}`, createdAt: dt, canonicalModelId: 'model-a', totalScore: 88 }),
        makeRec({ experimentId: `wb-${i}`, createdAt: dt, canonicalModelId: 'model-b', totalScore: 80 }),
      ]),
      ...recDates.flatMap((dt, i) => [
        makeRec({ experimentId: `wr-${i}`, createdAt: dt, canonicalModelId: 'model-a', totalScore: 84 }),
        makeRec({ experimentId: `wr-${i}`, createdAt: dt, canonicalModelId: 'model-b', totalScore: 84 }),
      ]),
    ];
    const watchDrift = computeDriftAnalysis(watchRecords, 'same-agent', { nowMs });
    expect(watchDrift.byEntityKey[aKey]?.status).toBe('watch');
    expect(watchDrift.byEntityKey[aKey]?.deltaRelativeMargin).toBe(-4);

    // Difficulty shift immunity: BOTH models drop 12 raw points -> deltaRelativeMargin === 0 -> stable
    const hardShiftRecords: AggregationRecord[] = [
      ...baseDates.flatMap((dt, i) => [
        makeRec({ experimentId: `hb-${i}`, createdAt: dt, canonicalModelId: 'model-a', totalScore: 92 }),
        makeRec({ experimentId: `hb-${i}`, createdAt: dt, canonicalModelId: 'model-b', totalScore: 88 }),
      ]),
      ...recDates.flatMap((dt, i) => [
        makeRec({ experimentId: `hr-${i}`, createdAt: dt, canonicalModelId: 'model-a', totalScore: 80 }),
        makeRec({ experimentId: `hr-${i}`, createdAt: dt, canonicalModelId: 'model-b', totalScore: 76 }),
      ]),
    ];
    const hardDrift = computeDriftAnalysis(hardShiftRecords, 'same-agent', { nowMs });
    expect(hardDrift.byEntityKey[aKey]?.deltaAvgScore).toBe(-12);
    expect(hardDrift.byEntityKey[aKey]?.deltaRelativeMargin).toBe(0);
    expect(hardDrift.byEntityKey[aKey]?.status).toBe('stable');

    // Insufficient sample gate: only 2 recent experiments
    const smallRecords = degradedRecords.filter((r) => r.experimentId !== 'r-2');
    const smallDrift = computeDriftAnalysis(smallRecords, 'same-agent', { nowMs });
    expect(smallDrift.byEntityKey[aKey]?.status).toBe('insufficient');
    expect(smallDrift.alerts).toHaveLength(0);
  });

  it('isolates drift by provider and flags judge mismatches', () => {
    const baseDates = ['2026-10-30T00:00:00Z', '2026-11-05T00:00:00Z', '2026-11-10T00:00:00Z'];
    const recDates = ['2026-12-10T00:00:00Z', '2026-12-15T00:00:00Z', '2026-12-20T00:00:00Z'];
    const records: AggregationRecord[] = [
      ...baseDates.flatMap((dt, i) => [
        makeRec({ experimentId: `pb-${i}`, createdAt: dt, canonicalModelId: 'glm-5.4', provider: 'official', totalScore: 86, judgeModel: 'judge-v1' }),
        makeRec({ experimentId: `pb-${i}`, createdAt: dt, canonicalModelId: 'glm-5.4', provider: 'relay', totalScore: 86, judgeModel: 'judge-v1' }),
      ]),
      ...recDates.flatMap((dt, i) => [
        makeRec({ experimentId: `pr-${i}`, createdAt: dt, canonicalModelId: 'glm-5.4', provider: 'official', totalScore: 90, judgeModel: 'judge-v2' }),
        makeRec({ experimentId: `pr-${i}`, createdAt: dt, canonicalModelId: 'glm-5.4', provider: 'relay', totalScore: 70, judgeModel: 'judge-v2' }),
      ]),
    ];

    const drift = computeDriftAnalysis(records, 'same-agent', { nowMs });
    expect(drift.byEntityKey['glm-5.4::high::official']?.status).toBe('improved');
    expect(drift.byEntityKey['glm-5.4::high::relay']?.status).toBe('degraded');
    expect(drift.byEntityKey['glm-5.4::high::relay']?.judgeMismatch).toBe(true);
  });

  it('computes auto-bucketed multi-entity time series and chronological entity timeline', () => {
    const shortRecords: AggregationRecord[] = [
      makeRec({ experimentId: 'd1', createdAt: '2026-12-20T00:00:00Z', canonicalModelId: 'm1', totalScore: 90 }),
      makeRec({ experimentId: 'd1', createdAt: '2026-12-20T00:00:00Z', canonicalModelId: 'm2', totalScore: 80 }),
      makeRec({ experimentId: 'd2', createdAt: '2026-12-23T00:00:00Z', canonicalModelId: 'm1', totalScore: 84 }),
    ];
    const dayTs = computeMultiEntityTimeSeries(shortRecords, 'same-agent', { bucket: 'auto' });
    expect(dayTs.bucket).toBe('day');
    expect(dayTs.buckets).toEqual(['2026-12-20', '2026-12-23']);
    const m2Series = dayTs.series.find((s) => s.entityKey.startsWith('m2'))!;
    expect(m2Series.points[0]?.avgScore).toBe(80);
    expect(m2Series.points[1]).toBeNull();

    const longRecords: AggregationRecord[] = [
      makeRec({ experimentId: 'w1', createdAt: '2026-10-01T00:00:00Z', canonicalModelId: 'm1', totalScore: 90 }),
      makeRec({ experimentId: 'w2', createdAt: '2026-11-20T00:00:00Z', canonicalModelId: 'm1', totalScore: 80 }),
    ];
    expect(computeMultiEntityTimeSeries(longRecords, 'same-agent', { bucket: 'auto' }).bucket).toBe('week');

    const veryLongRecords: AggregationRecord[] = [
      makeRec({ experimentId: 'm1', createdAt: '2026-01-01T00:00:00Z', canonicalModelId: 'm1', totalScore: 90 }),
      makeRec({ experimentId: 'm2', createdAt: '2026-12-01T00:00:00Z', canonicalModelId: 'm1', totalScore: 80 }),
    ];
    expect(computeMultiEntityTimeSeries(veryLongRecords, 'same-agent', { bucket: 'auto' }).bucket).toBe('month');

    const timeline = computeEntityTimeline(
      [
        makeRec({ experimentId: 't2', createdAt: '2026-12-10T00:00:00Z', canonicalModelId: 'm1', totalScore: 80, experimentMeanScore: 85 }),
        makeRec({ experimentId: 't1', createdAt: '2026-12-01T00:00:00Z', canonicalModelId: 'm1', totalScore: 90, experimentMeanScore: 85 }),
      ],
      {
        rollingWindow: 5,
        baselineRecords: [
          makeRec({ experimentId: 'tb1', createdAt: '2026-10-01T00:00:00Z', canonicalModelId: 'm1', totalScore: 92, experimentMeanScore: 86 }),
        ],
      },
    );
    expect(timeline.points.map((p) => p.experimentId)).toEqual(['t1', 't2']);
    expect(timeline.points[1]?.rollingAvgScore).toBe(85);
    expect(timeline.points[1]?.rollingAvgRelativeMargin).toBe(0);
    expect(timeline.baselineAvgScore).toBe(92);
    expect(timeline.baselineAvgRelativeMargin).toBe(6);
  });
});

import type {
  DecisionMatrixRow,
  DiffFileStat,
  EvalBundleV1,
  RunArtifacts,
  RunMetrics,
  RunScore,
  ThinkingTurn,
  TopicHeatmap,
} from '../types/bundle.js';
import type { PurityLevel } from '../types/taxonomy.js';
import { computeGrade } from '../normalize/cost.js';
import { normalizeEffortTier } from '../normalize/effort.js';

interface LegacyTurn {
  turn: number;
  ts?: number;
  durMs?: number;
  reasonTok?: number;
  outTok?: number;
  think?: string;
  text?: string;
  tools?: Array<{ n?: string; s?: string; e?: boolean }>;
}

interface LegacyRunData {
  id: string;
  label: string;
  model: string;
  effort: string;
  rank: number;
  totalScore: number;
  grade: string;
  wallClockSec?: number;
  modelDurationSec?: number;
  reasonTok?: number;
  thinkChars?: number;
  blockCount?: number;
  turns?: LegacyTurn[];
}

export interface LegacyHtmlImportOptions {
  includeDiffPatch?: boolean;
  includeThinking?: boolean;
  metricsOnly?: boolean;
  namespace?: string;
  createdAt?: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function parseNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/,/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function inferProvider(model: string): string | undefined {
  if (model.startsWith('glm-')) return 'zai-coding-cn';
  if (model.startsWith('k3.')) return 'kimi-coding';
  return undefined;
}

function classifyPurity(note: string | undefined): { purity: PurityLevel; note?: string } {
  if (!note) return { purity: 'clean' };
  const cleaned = note.trim();
  if (cleaned.includes('检索并阅读了前序记忆')) {
    return { purity: 'tainted', note: cleaned };
  }
  const lower = cleaned.toLowerCase();
  if (
    cleaned.includes('主动规避') ||
    cleaned.includes('邻近 worktree') ||
    cleaned.includes('共享记忆') ||
    lower.includes('shared memory') ||
    lower.includes('memorix context')
  ) {
    return { purity: 'partial-leak', note: cleaned };
  }
  return { purity: 'clean', note: cleaned };
}

const DIM_NAME_MAP: Record<string, string> = {
  需求边界: 'requirements',
  架构并发: 'architecture',
  性能扩展: 'performance',
  测试深度: 'testing',
  规范文档: 'standards',
  效率稳定: 'efficiency',
};

function extractDecisionMatrix(html: string, runIdsByHeader: string[]): DecisionMatrixRow[] {
  const tableMatch = html.match(/<table class="matrix-table">([\s\S]*?)<\/table>/);
  if (!tableMatch?.[1]) return [];
  const tbodyMatch = tableMatch[1].match(/<tbody>([\s\S]*?)<\/tbody>/);
  if (!tbodyMatch?.[1]) return [];

  const rows: DecisionMatrixRow[] = [];
  const trMatches = tbodyMatch[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g);
  for (const tr of trMatches) {
    const content = tr[1] ?? '';
    const thMatch = content.match(/<th[^>]*>([\s\S]*?)<\/th>/);
    if (!thMatch?.[1]) continue;
    const dimension = stripTags(thMatch[1]);
    const tdMatches = [...content.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)];
    const cells: Record<string, { text: string; warn?: boolean }> = {};
    tdMatches.forEach((td, idx) => {
      const runId = runIdsByHeader[idx];
      if (!runId) return;
      const attrs = td[1] ?? '';
      const text = stripTags(td[2] ?? '');
      cells[runId] = {
        text,
        warn: attrs.includes('cell-warn') ? true : undefined,
      };
    });
    rows.push({ dimension, cells });
  }
  return rows;
}

function extractMatrixHeaderRunIds(html: string, legacyRuns: readonly LegacyRunData[]): string[] {
  const tableMatch = html.match(/<table class="matrix-table">([\s\S]*?)<\/table>/);
  if (!tableMatch?.[1]) return [];
  const theadMatch = tableMatch[1].match(/<thead>([\s\S]*?)<\/thead>/);
  if (!theadMatch?.[1]) return [];

  const ths = [...theadMatch[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].slice(1);
  return ths.map((th) => {
    const text = stripTags(th[1] ?? '');
    for (const run of legacyRuns) {
      if (text.includes(run.model) && text.includes(run.effort)) {
        return run.id;
      }
    }
    return text;
  });
}

function extractTopicHeatmap(html: string, legacyRuns: readonly LegacyRunData[]): TopicHeatmap | undefined {
  const tableMatch = html.match(/<table class="heatmap-table">([\s\S]*?)<\/table>/);
  if (!tableMatch?.[1]) return undefined;
  const theadMatch = tableMatch[1].match(/<thead>([\s\S]*?)<\/thead>/);
  const tbodyMatch = tableMatch[1].match(/<tbody>([\s\S]*?)<\/tbody>/);
  if (!theadMatch?.[1] || !tbodyMatch?.[1]) return undefined;

  const topics = [...theadMatch[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)]
    .slice(1)
    .map((m) => stripTags(m[1] ?? ''));
  const counts: Record<string, number[]> = {};

  for (const tr of tbodyMatch[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const tds = [...(tr[1] ?? '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)];
    if (tds.length < 2) continue;
    const label = stripTags(tds[0]?.[1] ?? '');
    const matched = legacyRuns.find((r) => label.includes(r.model) && label.includes(r.effort));
    if (!matched) continue;
    counts[matched.id] = tds.slice(1).map((td) => parseNumber(stripTags(td[1] ?? '')) ?? 0);
  }

  return topics.length > 0 && Object.keys(counts).length > 0 ? { topics, counts } : undefined;
}

export function parseLegacyBenchmarkHtml(
  html: string,
  options: LegacyHtmlImportOptions = {},
): EvalBundleV1 {
  const metricsOnly = options.metricsOnly ?? false;
  const includeDiffPatch = !metricsOnly && (options.includeDiffPatch ?? false);
  const includeThinking = !metricsOnly && (options.includeThinking ?? true);

  const runsDataMatch = html.match(/const RUNS_DATA = (\[[\s\S]*?\]);\s*\n/);
  if (!runsDataMatch?.[1]) {
    throw new Error('Could not locate RUNS_DATA JSON payload in legacy HTML report');
  }

  const legacyRuns = JSON.parse(runsDataMatch[1]) as LegacyRunData[];
  if (!Array.isArray(legacyRuns) || legacyRuns.length < 2) {
    throw new Error('Legacy HTML report must contain at least 2 runs');
  }

  const rawTitle = stripTags(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? 'Legacy Benchmark Report');
  const reqQuoteRaw = stripTags(html.match(/<div class="req-quote">([\s\S]*?)<\/div>/)?.[1] ?? '');
  const reqQuote = reqQuoteRaw.replace(/^测试需求原文：\s*/, '').replace(/^[“"]|[”"]$/g, '');
  const baseCommit = stripTags(html.match(/基准提交\s*<code>([^<]+)<\/code>/)?.[1] ?? '');
  const harnessMatch = html.match(/统一运行框架：\s*<code>([^<]+)<\/code>/);
  const harness = harnessMatch?.[1]?.trim() || 'pi';

  const runs: RunMetrics[] = [];
  const runScores: RunScore[] = [];
  const artifactsRuns: Record<string, RunArtifacts> = {};

  for (const lr of legacyRuns) {
    const cardRegex = new RegExp(`<article class="run-card" id="card-${lr.id}">([\\s\\S]*?)<\\/article>`);
    const cardHtml = html.match(cardRegex)?.[1] ?? '';

    const subtitle = stripTags(cardHtml.match(/<span class="card-subtitle">([\s\S]*?)<\/span>/)?.[1] ?? '') || undefined;
    const commitSha = stripTags(cardHtml.match(/class="grade-label"[^>]*>[\s\S]*?<code>([^<]+)<\/code>/)?.[1] ?? '') || undefined;

    const metaStrip = stripTags(cardHtml.match(/<div class="card-meta-strip">([\s\S]*?)<\/div>/)?.[1] ?? '');
    const avgThinkMatch = metaStrip.match(/均\s*([\d,]+)\/轮/);
    const peakThinkMatch = metaStrip.match(/峰\s*([\d,]+)/);
    const turnsToolsMatch = metaStrip.match(/(\d+)\s*轮\s*\/\s*(\d+)\s*次.*?错\s*(\d+)/);
    const changesMatch = metaStrip.match(/改动:\s*(\d+)\s*文件\s*\(\+(\d+)\/-(\d+)\)/);
    const purityNoteRaw = metaStrip.match(/记忆状态:\s*(.+)$/)?.[1]?.trim();

    const { purity, note: purityNote } = classifyPurity(purityNoteRaw);

    const dimensionScores: Record<string, number> = {};
    for (const row of cardHtml.matchAll(/<div class="dim-bar-row">[\s\S]*?<span class="dim-name">([^<]+)<\/span>[\s\S]*?<span class="dim-val">(\d+(?:\.\d+)?)\/\d+<\/span>/g)) {
      const label = (row[1] ?? '').trim();
      const val = parseNumber(row[2]);
      const dimId = DIM_NAME_MAP[label];
      if (dimId && val !== undefined) {
        dimensionScores[dimId] = val;
      }
    }

    const prosBlock = cardHtml.match(/<div class="pros">[\s\S]*?<ul>([\s\S]*?)<\/ul>/)?.[1] ?? '';
    const consBlock = cardHtml.match(/<div class="cons">[\s\S]*?<ul>([\s\S]*?)<\/ul>/)?.[1] ?? '';
    const pros = [...prosBlock.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => stripTags(m[1] ?? ''));
    const cons = [...consBlock.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => stripTags(m[1] ?? ''));

    const fileChips: DiffFileStat[] = [];
    for (const chip of cardHtml.matchAll(/<span class="file-chip">([^<]+)<small>\+(\d+)\/-(\d+)<\/small><\/span>/g)) {
      fileChips.push({
        path: (chip[1] ?? '').trim(),
        additions: parseNumber(chip[2]) ?? 0,
        deletions: parseNumber(chip[3]) ?? 0,
      });
    }

    const rawDiff = cardHtml.match(/<pre class="code-diff">([\s\S]*?)<\/pre>/)?.[1];
    const diffPatch = rawDiff ? decodeHtmlEntities(rawDiff) : undefined;

    const rulesViolation = cons.some((c) => /as any|: any|红线/.test(c));
    const costMatch = cons.join(' ').match(/\$([\d.]+)/);
    const reportedCostUsd = costMatch?.[1] ? parseNumber(costMatch[1]) : undefined;

    const turns: ThinkingTurn[] = (lr.turns ?? []).map((t) => ({
      turn: t.turn,
      ts: t.ts,
      durMs: t.durMs,
      reasonTok: t.reasonTok,
      outTok: t.outTok,
      think: t.think ?? '',
      text: t.text ?? '',
      tools: (t.tools ?? []).map((tool) => ({
        name: tool.n ?? 'unknown',
        summary: tool.s ?? '',
        isError: Boolean(tool.e),
      })),
    }));

    const outputTokensSum = turns.reduce((acc, t) => acc + (t.outTok ?? 0), 0);
    const turnCount = turnsToolsMatch ? parseNumber(turnsToolsMatch[1]) : turns.length;
    const toolCallCount = turnsToolsMatch
      ? parseNumber(turnsToolsMatch[2])
      : turns.reduce((acc, t) => acc + t.tools.length, 0);
    const toolErrorCount = turnsToolsMatch
      ? parseNumber(turnsToolsMatch[3])
      : turns.reduce((acc, t) => acc + t.tools.filter((x) => x.isError).length, 0);

    const provider = inferProvider(lr.model);
    runs.push({
      id: lr.id,
      label: lr.label || `${lr.model} (${lr.effort})`,
      harness,
      provider,
      rawModelId: provider ? `${provider}/${lr.model}` : lr.model,
      effortRaw: lr.effort,
      effortTier: normalizeEffortTier(lr.effort),
      telemetryTier: 'L3',
      status: 'completed',
      purity,
      purityNote,
      humanInterventions: 0,
      billingMode: reportedCostUsd ? 'api' : 'subscription',
      commitSha,
      wallClockSec: lr.wallClockSec,
      modelDurationSec: lr.modelDurationSec,
      outputTokens: outputTokensSum > 0 ? outputTokensSum : undefined,
      reasoningTokens: lr.reasonTok,
      reportedCostUsd,
      turnCount,
      toolCallCount,
      toolErrorCount,
      thinkChars: lr.thinkChars,
      thinkBlockCount: lr.blockCount,
      avgThinkChars: parseNumber(avgThinkMatch?.[1]),
      peakThinkChars: parseNumber(peakThinkMatch?.[1]),
      filesChanged: parseNumber(changesMatch?.[1]) ?? (fileChips.length || undefined),
      additions: parseNumber(changesMatch?.[2]),
      deletions: parseNumber(changesMatch?.[3]),
      hardChecks: {
        buildPass: true,
        testsPass: true,
        lintPass: true,
        typecheckPass: true,
        rulesCompliant: !rulesViolation,
      },
    });

    runScores.push({
      runId: lr.id,
      totalScore: lr.totalScore,
      grade: lr.grade || computeGrade(lr.totalScore),
      rank: lr.rank,
      dimensionScores,
      subtitle,
      pros,
      cons,
    });

    if (!metricsOnly) {
      artifactsRuns[lr.id] = {
        diffSummary: fileChips.length > 0 ? fileChips : undefined,
        diffPatch: includeDiffPatch ? diffPatch : undefined,
        thinkingTurns: includeThinking && turns.length > 0 ? turns : undefined,
      };
    }
  }

  const headerRunIds = extractMatrixHeaderRunIds(html, legacyRuns);
  const decisionMatrix = extractDecisionMatrix(html, headerRunIds);
  const topicHeatmap = extractTopicHeatmap(html, legacyRuns);

  return {
    schemaVersion: '1.0',
    experiment: {
      id: 'exp-yanyunyunyan-empty-plan-cleanup',
      title: rawTitle,
      namespace: options.namespace ?? 'default',
      projectRef: 'YanYunYunYan',
      domain: 'backend',
      experimentMode: 'model-controlled',
      judgingMode: 'open',
      interactionMode: 'zero-touch',
      taskSummary: reqQuote || rawTitle,
      complexity: 'L',
      clarity: 'ambiguous',
      repoType: 'brownfield',
      tags: ['typescript', 'mongodb', 'scheduler', 'cleanup'],
      baseCommit: baseCommit || undefined,
      rubricId: 'backend-v1',
      orchestrator: {
        agent: 'antigravity',
        model: 'antigravity-coordinator',
      },
      createdAt: options.createdAt ?? '2026-12-22T13:05:00.000Z',
    },
    runs,
    evaluations: [
      {
        kind: 'llm-judge',
        isPrimary: true,
        judge: {
          agent: 'antigravity',
          model: 'antigravity-judge',
        },
        judgingMode: 'open',
        summaryMarkdown: 'Imported from legacy standalone HTML benchmark report.',
        decisionMatrix: decisionMatrix.length > 0 ? decisionMatrix : undefined,
        topicHeatmap,
        runScores,
        createdAt: options.createdAt ?? '2026-12-22T13:05:00.000Z',
      },
    ],
    artifacts: metricsOnly
      ? undefined
      : {
          rawPrompt: reqQuote || undefined,
          runs: artifactsRuns,
        },
    uploadPolicy: {
      metricsOnly,
      includeDiffPatch,
      includeThinking,
    },
  };
}

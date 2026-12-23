import crypto from 'node:crypto';
import type {
  DecisionMatrixRow,
  EvalBundleV1,
  ExperimentMeta,
  RunArtifacts,
  RunMetrics,
  RunScore,
  TopicHeatmap,
} from '@llm-eval-hub/schema';
import { getDefaultDomain } from '@llm-eval-hub/schema';

export interface CollectedWorkspace {
  experiment: ExperimentMeta;
  runs: RunMetrics[];
  artifacts?: {
    rawPrompt?: string;
    runs?: Record<string, RunArtifacts>;
  };
  uploadPolicy?: {
    metricsOnly?: boolean;
    includeDiffPatch?: boolean;
    includeThinking?: boolean;
  };
}

export interface BlindMap {
  judgingMode: 'blind' | 'open';
  candidateToRunId: Record<string, string>;
  runIdToCandidate: Record<string, string>;
}

export interface JudgePacketCandidate {
  candidateId: string;
  telemetryTier: string;
  status: string;
  filesChanged?: number;
  additions?: number;
  deletions?: number;
  hardChecks?: RunMetrics['hardChecks'];
  diffSummary?: RunArtifacts['diffSummary'];
  diffPatch?: string;
  thinkingTurns?: RunArtifacts['thinkingTurns'];
}

export interface JudgePacket {
  judgingMode: 'blind' | 'open';
  domain: string;
  taskSummary: string;
  rubricDimensions: Array<{ id: string; labelZh: string; labelEn: string; weight: number }>;
  candidates: JudgePacketCandidate[];
  instructions: string;
}

export interface JudgeResultInput {
  judge: { agent: string; model: string; effortRaw?: string };
  summaryMarkdown?: string;
  decisionMatrix?: DecisionMatrixRow[];
  topicHeatmap?: TopicHeatmap;
  candidateScores: Array<{
    candidateId: string;
    totalScore: number;
    dimensionScores: Record<string, number>;
    subtitle?: string;
    pros: string[];
    cons: string[];
  }>;
}

function scrubIdentifiers(text: string, tokensToScrub: readonly string[]): string {
  let out = text;
  for (const token of tokensToScrub) {
    if (!token || token.length < 2) continue;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), '[REDACTED]');
  }
  return out;
}

function deterministicShuffle<T>(arr: readonly T[], seedInput?: string): T[] {
  const copy = [...arr];
  const hash = seedInput
    ? crypto.createHash('sha256').update(seedInput).digest()
    : crypto.randomBytes(32);
  let offset = 0;
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const byte = hash[offset % hash.length] ?? 0;
    offset += 1;
    const j = byte % (i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

export function buildJudgePacket(
  collected: CollectedWorkspace,
  options: { open?: boolean; seed?: string } = {},
): { packet: JudgePacket; blindMap: BlindMap } {
  const isBlind = !options.open;
  const orderedRuns = isBlind
    ? deterministicShuffle(collected.runs, options.seed)
    : [...collected.runs];

  const candidateToRunId: Record<string, string> = {};
  const runIdToCandidate: Record<string, string> = {};
  const tokensToScrub = isBlind
    ? collected.runs.flatMap((r) => [
        r.id,
        r.label,
        r.rawModelId,
        r.rawModelId.split('/').pop() ?? '',
        r.provider ?? '',
        r.harness,
      ])
    : [];

  const candidates: JudgePacketCandidate[] = orderedRuns.map((run, idx) => {
    const candidateId = isBlind ? `Candidate-${String.fromCharCode(65 + idx)}` : run.id;
    candidateToRunId[candidateId] = run.id;
    runIdToCandidate[run.id] = candidateId;

    const art = collected.artifacts?.runs?.[run.id];
    const cleanTurns = art?.thinkingTurns?.map((t) => ({
      ...t,
      think: isBlind ? scrubIdentifiers(t.think, tokensToScrub) : t.think,
      text: isBlind ? scrubIdentifiers(t.text, tokensToScrub) : t.text,
      tools: t.tools.map((tool) => ({
        ...tool,
        summary: isBlind ? scrubIdentifiers(tool.summary, tokensToScrub) : tool.summary,
      })),
    }));

    return {
      candidateId,
      telemetryTier: run.telemetryTier,
      status: run.status,
      filesChanged: run.filesChanged,
      additions: run.additions,
      deletions: run.deletions,
      hardChecks: run.hardChecks,
      diffSummary: art?.diffSummary,
      diffPatch: art?.diffPatch ? (isBlind ? scrubIdentifiers(art.diffPatch, tokensToScrub) : art.diffPatch) : undefined,
      thinkingTurns: cleanTurns,
    };
  });

  const domainDef = getDefaultDomain(collected.experiment.domain);
  const rubricDimensions = (domainDef?.dimensions ?? []).map((d) => ({
    id: d.id,
    labelZh: d.labelZh,
    labelEn: d.labelEn,
    weight: collected.experiment.rubricWeights?.[d.id] ?? d.weight,
  }));

  return {
    packet: {
      judgingMode: isBlind ? 'blind' : 'open',
      domain: collected.experiment.domain,
      taskSummary: collected.experiment.taskSummary,
      rubricDimensions,
      candidates,
      instructions: isBlind
        ? 'Score each anonymized Candidate-* independently against rubricDimensions and output judge-result.json. Do NOT guess model identities.'
        : 'Score each run against rubricDimensions and output judge-result.json.',
    },
    blindMap: {
      judgingMode: isBlind ? 'blind' : 'open',
      candidateToRunId,
      runIdToCandidate,
    },
  };
}

export function unblindAndAssembleBundle(
  collected: CollectedWorkspace,
  blindMap: BlindMap,
  judgeResult: JudgeResultInput,
): EvalBundleV1 {
  const mapKey = (candidateId: string): string => {
    const mapped = blindMap.candidateToRunId[candidateId];
    if (!mapped) {
      throw new Error(`Unknown candidateId "${candidateId}" in judge result`);
    }
    return mapped;
  };

  const runScores: RunScore[] = judgeResult.candidateScores.map((cs) => ({
    runId: mapKey(cs.candidateId),
    totalScore: cs.totalScore,
    dimensionScores: cs.dimensionScores,
    subtitle: cs.subtitle,
    pros: cs.pros,
    cons: cs.cons,
  }));

  const decisionMatrix = judgeResult.decisionMatrix?.map((row) => {
    const cells: DecisionMatrixRow['cells'] = {};
    for (const [k, v] of Object.entries(row.cells)) {
      cells[blindMap.candidateToRunId[k] ?? k] = v;
    }
    return { dimension: row.dimension, cells };
  });

  const topicHeatmap = judgeResult.topicHeatmap
    ? {
        topics: judgeResult.topicHeatmap.topics,
        counts: Object.fromEntries(
          Object.entries(judgeResult.topicHeatmap.counts).map(([k, v]) => [
            blindMap.candidateToRunId[k] ?? k,
            v,
          ]),
        ),
      }
    : undefined;

  return {
    schemaVersion: '1.0',
    experiment: {
      ...collected.experiment,
      judgingMode: blindMap.judgingMode,
    },
    runs: collected.runs,
    evaluations: [
      {
        kind: 'llm-judge',
        isPrimary: true,
        judge: judgeResult.judge,
        judgingMode: blindMap.judgingMode,
        summaryMarkdown: judgeResult.summaryMarkdown,
        decisionMatrix,
        topicHeatmap,
        runScores,
        createdAt: new Date().toISOString(),
      },
    ],
    artifacts: collected.artifacts,
    uploadPolicy: collected.uploadPolicy,
  };
}

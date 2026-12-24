export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(errText) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      if (errText) msg = errText;
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export interface DomainDef {
  id: string;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
  descriptionEn: string;
  isBuiltin: boolean;
  rubricId: string;
  rubricVersion: number;
  dimensions: Array<{ id: string; labelZh: string; labelEn: string; weight: number }>;
}

export type TimeBucket = 'auto' | 'day' | 'week' | 'month';

export type DriftStatus = 'degraded' | 'watch' | 'stable' | 'improved' | 'insufficient';

export interface DriftDetectionSettings {
  defaultRecentDays: number;
  minSamples: number;
  warningMarginDrop: number;
  criticalMarginDrop: number;
  failRateSpikePp: number;
}

export interface WindowStats {
  experimentCount: number;
  sampleCount: number;
  avgScore: number | null;
  avgRelativeMargin: number | null;
  winRate: number | null;
  failRate: number | null;
  judges: string[];
}

export interface EntityDrift {
  entityKey: string;
  displayLabel: string;
  canonicalModelId: string | null;
  provider: string | null;
  effortTier: string | null;
  harness: string | null;
  status: DriftStatus;
  recent: WindowStats;
  baseline: WindowStats;
  deltaRelativeMargin: number | null;
  deltaAvgScore: number | null;
  deltaWinRate: number | null;
  deltaFailRate: number | null;
  judgeMismatch: boolean;
  reasonCodes: string[];
}

export interface DriftSummary {
  recentWindow: { from: string; to: string };
  baselineWindow: { to: string };
  settings: DriftDetectionSettings;
  degradedCount: number;
  watchCount: number;
  improvedCount: number;
  alerts: EntityDrift[];
}

export interface TimeSeriesBucketPoint {
  bucket: string;
  sampleCount: number;
  experimentCount: number;
  avgScore: number;
  avgRelativeMargin: number;
  winRate: number;
  failRate: number;
}

export interface MultiEntityTimeSeries {
  bucket: 'day' | 'week' | 'month';
  buckets: string[];
  series: Array<{
    entityKey: string;
    displayLabel: string;
    points: Array<TimeSeriesBucketPoint | null>;
  }>;
}

export interface EntityTimelinePoint {
  experimentId: string;
  experimentTitle: string;
  domain: string;
  createdAt: string;
  totalScore: number;
  relativeMargin: number;
  rollingAvgScore: number;
  rollingAvgRelativeMargin: number;
  status: string;
  effortTier: string;
  provider: string | null;
  harness: string;
  grade: string;
}

export interface EntityTimelineResult {
  rollingWindow: number;
  baselineAvgScore: number | null;
  baselineAvgRelativeMargin: number | null;
  points: EntityTimelinePoint[];
}

export interface LeaderboardRow {
  entityKey: string;
  displayLabel: string;
  canonicalModelId: string | null;
  provider: string | null;
  providers: string[];
  effortTier: string | null;
  harness: string | null;
  elo: number;
  eloLow: number;
  eloHigh: number;
  wins: number;
  losses: number;
  ties: number;
  matches: number;
  winRate: number;
  sampleCount: number;
  experimentCount: number;
  confidenceLevel: 'low' | 'medium' | 'high';
  avgScore: number;
  medianScore: number;
  p10Score: number;
  minScore: number;
  maxScore: number;
  failRate: number;
  avgRelativeMargin: number;
  hardCheckPassRate: number | null;
  avgWallClockSec: number | null;
  avgModelDurationSec: number | null;
  avgReasoningTokens: number | null;
  avgCostUsd: number | null;
  costIsEstimated: boolean;
  avgTurns: number | null;
  avgToolsPerTurn: number | null;
  toolErrorRate: number | null;
  dimensionAverages: Record<string, number>;
  drift?: EntityDrift | null;
}

export interface OverviewResponse {
  domain: string;
  sliceMode: 'same-agent' | 'compare-harness' | 'compare-provider' | 'combined';
  mergeProviders: boolean;
  paretoX: 'modelDurationSec' | 'wallClockSec' | 'costUsd' | 'reasoningTokens';
  leaderboard: LeaderboardRow[];
  driftSummary: DriftSummary;
  timeSeries: MultiEntityTimeSeries;
  recommendations: {
    ceiling: LeaderboardRow | null;
    mostReliable: LeaderboardRow | null;
    fastest: LeaderboardRow | null;
    bestValue: LeaderboardRow | null;
  };
  pareto: Array<{
    entityKey: string;
    displayLabel: string;
    canonicalModelId: string | null;
    provider: string | null;
    providers: string[];
    effortTier: string | null;
    harness: string | null;
    elo: number;
    avgScore: number;
    xValue: number;
    reasoningTokens: number | null;
    isParetoOptimal: boolean;
  }>;
  meta: {
    experimentCount: number;
    runCount: number;
    judgesPresent: string[];
    hasMixedJudges: boolean;
    hasTaintedRuns: boolean;
    availableTags: string[];
    availableHarnesses: string[];
    availableModels: string[];
    availableProviders: string[];
    allJudges: string[];
    allNamespaces: string[];
  };
}

export interface DomainSummaryItem {
  domain: DomainDef;
  experimentCount: number;
  runCount: number;
  topEntry: LeaderboardRow | null;
  latestAt: string | null;
}

export interface ExperimentSummaryItem {
  id: string;
  title: string;
  namespace: string;
  domain: string;
  proposedDomain: string | null;
  experimentMode: string;
  judgingMode: string;
  complexity: string;
  clarity: string;
  repoType: string;
  tags: string[];
  hasSensitiveArtifacts: boolean;
  runCount: number;
  evaluationCount: number;
  primaryJudge: string | null;
  topRunLabel: string | null;
  topScore: number | null;
  createdAt: string;
}

export interface EffortScalingResponse {
  pairedExperimentCount: number;
  mergeProviders: boolean;
  series: Array<{
    canonicalModelId: string;
    provider: string | null;
    providers: string[];
    harness: string;
    points: Array<{
      effortTier: string;
      sampleCount: number;
      avgScore: number;
      avgModelDurationSec: number | null;
      avgWallClockSec: number | null;
      avgReasoningTokens: number | null;
      avgCostUsd: number | null;
    }>;
    transitions: Array<{
      canonicalModelId: string;
      provider: string | null;
      harness: string;
      fromTier: string;
      toTier: string;
      pairedCount: number;
      deltaScore: number;
      deltaModelDurationSec: number | null;
      deltaReasoningTokens: number | null;
      deltaCostUsd: number | null;
      scorePer10kReasoningTokens: number | null;
      isOverthinkingRegression: boolean;
    }>;
  }>;
  regressions: Array<{
    canonicalModelId: string;
    provider: string | null;
    harness: string;
    fromTier: string;
    toTier: string;
    pairedCount: number;
    deltaScore: number;
    deltaReasoningTokens: number | null;
  }>;
  meta: {
    runCount: number;
    availableHarnesses: string[];
    availableModels: string[];
    availableProviders: string[];
  };
}

export interface ThinkingTurnItem {
  turn: number;
  ts?: number;
  durMs?: number;
  reasonTok?: number;
  outTok?: number;
  think: string;
  text: string;
  tools: Array<{ name: string; summary: string; isError: boolean; durationMs?: number }>;
}

export interface HarnessCapItem {
  id: string;
  name: string;
  maxTelemetryTier: 'L1' | 'L2' | 'L3';
  adapterBuiltIn: boolean;
  supportsThinkingText: string;
  supportsReasoningTokens: string;
  supportsModelDuration: string;
  supportsCost: string;
  supportsToolTimeline: string;
  defaultLogPath: string;
  notesZh: string;
  notesEn: string;
}

export interface ExperimentDetailResponse {
  experiment: {
    id: string;
    title: string;
    namespace: string;
    projectRef: string | null;
    domain: string;
    proposedDomain: string | null;
    proposedDomainReason: string | null;
    experimentMode: string;
    judgingMode: string;
    interactionMode: string;
    taskSummary: string;
    complexity: string;
    clarity: string;
    repoType: string;
    tags: string[];
    baseCommit: string | null;
    orchestrator: { agent: string; model: string; effortRaw?: string };
    hasSensitiveArtifacts: boolean;
    createdAt: string;
  };
  runs: Array<{
    id: string;
    label: string;
    harness: string;
    provider?: string;
    rawModelId: string;
    canonicalModelId: string;
    effortRaw: string;
    effortTier: string;
    telemetryTier: string;
    status: string;
    purity: 'clean' | 'partial-leak' | 'tainted';
    purityNote?: string;
    billingMode: string;
    commitSha?: string;
    wallClockSec?: number;
    modelDurationSec?: number;
    reasoningTokens?: number;
    outputTokens?: number;
    reportedCostUsd?: number;
    estimatedCostUsd: number | null;
    turnCount?: number;
    toolCallCount?: number;
    toolErrorCount?: number;
    thinkChars?: number;
    thinkBlockCount?: number;
    avgThinkChars?: number;
    peakThinkChars?: number;
    filesChanged?: number;
    additions?: number;
    deletions?: number;
    hardChecks?: {
      buildPass?: boolean | null;
      testsPass?: boolean | null;
      lintPass?: boolean | null;
      typecheckPass?: boolean | null;
      rulesCompliant?: boolean | null;
    };
    artifactFlags: {
      hasThinking: boolean;
      hasDiffSummary: boolean;
      hasDiffPatch: boolean;
      hasPrompt: boolean;
      attachmentCount: number;
    };
  }>;
  evaluations: Array<{
    id: string;
    isPrimary: boolean;
    kind: string;
    judge: { agent: string; model: string; effortRaw?: string };
    judgingMode: string;
    summaryMarkdown: string | null;
    decisionMatrix: Array<{
      dimension: string;
      cells: Record<string, { text: string; warn?: boolean }>;
    }>;
    topicHeatmap: {
      topics: string[];
      counts: Record<string, number[]>;
    } | null;
    runScores: Array<{
      runId: string;
      totalScore: number;
      grade: string;
      rank: number;
      dimensionScores: Record<string, number>;
      subtitle?: string;
      pros: string[];
      cons: string[];
      calibrationNote?: string;
    }>;
    createdAt: string;
  }>;
  rubricDimensions?: Array<{
    id: string;
    labelZh: string;
    labelEn: string;
    weight: number;
  }>;
}

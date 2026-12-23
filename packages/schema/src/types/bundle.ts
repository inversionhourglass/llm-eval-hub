import { z } from 'zod';
import {
  BillingModeSchema,
  ClaritySchema,
  ComplexitySchema,
  EffortTierSchema,
  ExperimentModeSchema,
  InteractionModeSchema,
  JudgingModeSchema,
  PurityLevelSchema,
  RepoTypeSchema,
  RunStatusSchema,
  TelemetryTierSchema,
  type Clarity,
  type Complexity,
  type EffortTier,
  type ExperimentMode,
  type InteractionMode,
  type JudgingMode,
  type RepoType,
} from './taxonomy.js';

export const ActorRefSchema = z.object({
  agent: z.string().min(1),
  model: z.string().min(1),
  effortRaw: z.string().optional(),
  effortTier: EffortTierSchema.optional(),
});
export type ActorRef = z.infer<typeof ActorRefSchema>;

export const HardChecksSchema = z.object({
  buildPass: z.boolean().nullable().optional(),
  testsPass: z.boolean().nullable().optional(),
  lintPass: z.boolean().nullable().optional(),
  typecheckPass: z.boolean().nullable().optional(),
  rulesCompliant: z.boolean().nullable().optional(),
  customChecks: z.record(z.string(), z.union([z.boolean(), z.string()])).optional(),
});
export type HardChecks = z.infer<typeof HardChecksSchema>;

export const DiffFileStatSchema = z.object({
  path: z.string().min(1),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});
export type DiffFileStat = z.infer<typeof DiffFileStatSchema>;

export const ThinkingToolCallSchema = z.object({
  name: z.string().min(1),
  summary: z.string().default(''),
  isError: z.boolean().default(false),
  durationMs: z.number().nonnegative().optional(),
});
export type ThinkingToolCall = z.infer<typeof ThinkingToolCallSchema>;

export const ThinkingTurnSchema = z.object({
  turn: z.number().int().positive(),
  ts: z.number().optional(),
  durMs: z.number().nonnegative().optional(),
  reasonTok: z.number().nonnegative().optional(),
  outTok: z.number().nonnegative().optional(),
  think: z.string().default(''),
  text: z.string().default(''),
  tools: z.array(ThinkingToolCallSchema).default([]),
});
export type ThinkingTurn = z.infer<typeof ThinkingTurnSchema>;

export const AttachmentMetaSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['image', 'text', 'video-meta', 'link']),
  name: z.string().min(1),
  mimeType: z.string().optional(),
  description: z.string().optional(),
  externalUrl: z.string().optional(),
  inlineDataUrl: z.string().optional(),
  contentText: z.string().optional(),
});
export type AttachmentMeta = z.infer<typeof AttachmentMetaSchema>;

export const RunArtifactFlagsSchema = z.object({
  hasThinking: z.boolean().default(false),
  hasDiffSummary: z.boolean().default(false),
  hasDiffPatch: z.boolean().default(false),
  hasPrompt: z.boolean().default(false),
  attachmentCount: z.number().int().nonnegative().default(0),
});
export type RunArtifactFlags = z.infer<typeof RunArtifactFlagsSchema>;

export const RunMetricsSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  harness: z.string().min(1),
  harnessVersion: z.string().optional(),
  provider: z.string().optional(),
  rawModelId: z.string().min(1),
  effortRaw: z.string().min(1),
  effortTier: EffortTierSchema.optional(),
  telemetryTier: TelemetryTierSchema,
  status: RunStatusSchema,
  purity: PurityLevelSchema,
  purityNote: z.string().optional(),
  humanInterventions: z.number().int().nonnegative().default(0),
  billingMode: BillingModeSchema.default('unknown'),
  commitSha: z.string().optional(),
  wallClockSec: z.number().nonnegative().optional(),
  modelDurationSec: z.number().nonnegative().optional(),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  cacheReadTokens: z.number().int().nonnegative().optional(),
  cacheWriteTokens: z.number().int().nonnegative().optional(),
  reasoningTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  reportedCostUsd: z.number().nonnegative().optional(),
  turnCount: z.number().int().nonnegative().optional(),
  toolCallCount: z.number().int().nonnegative().optional(),
  toolErrorCount: z.number().int().nonnegative().optional(),
  thinkChars: z.number().int().nonnegative().optional(),
  thinkBlockCount: z.number().int().nonnegative().optional(),
  avgThinkChars: z.number().nonnegative().optional(),
  peakThinkChars: z.number().int().nonnegative().optional(),
  filesChanged: z.number().int().nonnegative().optional(),
  additions: z.number().int().nonnegative().optional(),
  deletions: z.number().int().nonnegative().optional(),
  hardChecks: HardChecksSchema.optional(),
});
export type RunMetrics = z.infer<typeof RunMetricsSchema>;

export const RunArtifactsSchema = z.object({
  diffSummary: z.array(DiffFileStatSchema).optional(),
  diffPatch: z.string().optional(),
  thinkingTurns: z.array(ThinkingTurnSchema).optional(),
  attachments: z.array(AttachmentMetaSchema).optional(),
});
export type RunArtifacts = z.infer<typeof RunArtifactsSchema>;

export const RunScoreSchema = z.object({
  runId: z.string().min(1),
  totalScore: z.number().min(0).max(100),
  grade: z.string().optional(),
  rank: z.number().int().positive().optional(),
  dimensionScores: z.record(z.string(), z.number().nonnegative()),
  subtitle: z.string().optional(),
  pros: z.array(z.string()).default([]),
  cons: z.array(z.string()).default([]),
  calibrationNote: z.string().optional(),
});
export type RunScore = z.infer<typeof RunScoreSchema>;

export const DecisionMatrixCellSchema = z.object({
  text: z.string(),
  warn: z.boolean().optional(),
});
export type DecisionMatrixCell = z.infer<typeof DecisionMatrixCellSchema>;

export const DecisionMatrixRowSchema = z.object({
  dimension: z.string().min(1),
  cells: z.record(z.string(), DecisionMatrixCellSchema),
});
export type DecisionMatrixRow = z.infer<typeof DecisionMatrixRowSchema>;

export const TopicHeatmapSchema = z.object({
  topics: z.array(z.string()),
  counts: z.record(z.string(), z.array(z.number().nonnegative())),
});
export type TopicHeatmap = z.infer<typeof TopicHeatmapSchema>;

export const EvaluationKindSchema = z.enum(['llm-judge', 'human-calibrated', 'human-only']);
export type EvaluationKind = z.infer<typeof EvaluationKindSchema>;

export const EvaluationInputSchema = z.object({
  id: z.string().optional(),
  kind: EvaluationKindSchema.default('llm-judge'),
  isPrimary: z.boolean().optional(),
  parentEvaluationId: z.string().optional(),
  judge: ActorRefSchema,
  judgingMode: JudgingModeSchema,
  summaryMarkdown: z.string().optional(),
  decisionMatrix: z.array(DecisionMatrixRowSchema).optional(),
  topicHeatmap: TopicHeatmapSchema.optional(),
  runScores: z.array(RunScoreSchema).min(1),
  createdAt: z.string().optional(),
});
export type EvaluationInput = z.infer<typeof EvaluationInputSchema>;

export const ExperimentMetaSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(1),
  namespace: z.string().min(1).default('default'),
  projectRef: z.string().optional(),
  domain: z.string().min(1).regex(/^[a-z0-9-]+$/),
  proposedDomain: z.string().min(1).optional(),
  proposedDomainReason: z.string().optional(),
  experimentMode: ExperimentModeSchema,
  judgingMode: JudgingModeSchema,
  interactionMode: InteractionModeSchema,
  taskSummary: z.string().min(1),
  complexity: ComplexitySchema,
  clarity: ClaritySchema,
  repoType: RepoTypeSchema,
  tags: z.array(z.string()).default([]),
  baseCommit: z.string().optional(),
  rubricId: z.string().optional(),
  rubricWeights: z.record(z.string(), z.number().positive()).optional(),
  orchestrator: ActorRefSchema,
  createdAt: z.string().min(1),
});
export type ExperimentMeta = z.infer<typeof ExperimentMetaSchema>;

export const UploadPolicySchema = z.object({
  metricsOnly: z.boolean().optional(),
  includeDiffPatch: z.boolean().optional(),
  includeThinking: z.boolean().optional(),
});
export type UploadPolicy = z.infer<typeof UploadPolicySchema>;

export const EvalBundleV1Schema = z
  .object({
    schemaVersion: z.literal('1.0'),
    experiment: ExperimentMetaSchema,
    runs: z.array(RunMetricsSchema).min(2, 'At least 2 comparative runs are required'),
    evaluations: z.array(EvaluationInputSchema).min(1, 'At least 1 evaluation is required'),
    artifacts: z
      .object({
        rawPrompt: z.string().optional(),
        runs: z.record(z.string(), RunArtifactsSchema).optional(),
      })
      .optional(),
    uploadPolicy: UploadPolicySchema.optional(),
  })
  .superRefine((bundle, ctx) => {
    const runIds = new Set<string>();
    for (const [idx, run] of bundle.runs.entries()) {
      if (runIds.has(run.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['runs', idx, 'id'],
          message: `Duplicate run id "${run.id}"`,
        });
      }
      runIds.add(run.id);
    }

    for (const [evalIdx, evaluation] of bundle.evaluations.entries()) {
      for (const [scoreIdx, score] of evaluation.runScores.entries()) {
        if (!runIds.has(score.runId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['evaluations', evalIdx, 'runScores', scoreIdx, 'runId'],
            message: `Unknown runId "${score.runId}" in evaluation`,
          });
        }
      }
    }
  });
export type EvalBundleV1 = z.infer<typeof EvalBundleV1Schema>;

export interface StoredRun extends RunMetrics {
  dbId: string;
  canonicalModelId: string;
  effortTier: EffortTier;
  estimatedCostUsd: number | null;
  artifactFlags: RunArtifactFlags;
}

export interface StoredEvaluation {
  id: string;
  experimentId: string;
  isPrimary: boolean;
  kind: EvaluationKind;
  judge: ActorRef;
  judgingMode: JudgingMode;
  parentEvaluationId: string | null;
  summaryMarkdown: string | null;
  decisionMatrix: DecisionMatrixRow[];
  topicHeatmap: TopicHeatmap | null;
  runScores: Array<
    RunScore & {
      grade: string;
      rank: number;
    }
  >;
  createdAt: string;
}

export interface StoredExperiment {
  id: string;
  title: string;
  namespace: string;
  projectRef: string | null;
  domain: string;
  proposedDomain: string | null;
  proposedDomainReason: string | null;
  experimentMode: ExperimentMode;
  judgingMode: JudgingMode;
  interactionMode: InteractionMode;
  taskSummary: string;
  complexity: Complexity;
  clarity: Clarity;
  repoType: RepoType;
  tags: string[];
  baseCommit: string | null;
  rubricId: string | null;
  rubricWeights: Record<string, number> | null;
  orchestrator: ActorRef;
  hasSensitiveArtifacts: boolean;
  createdAt: string;
  importedAt: string;
}

export interface ExperimentDetail {
  experiment: StoredExperiment;
  runs: StoredRun[];
  evaluations: StoredEvaluation[];
  rubricDimensions?: Array<{
    id: string;
    labelZh: string;
    labelEn: string;
    weight: number;
  }>;
  rawPrompt?: string | null;
  diffSummaries?: Record<string, DiffFileStat[]>;
  diffPatches?: Record<string, string>;
  thinkingTraces?: Record<string, ThinkingTurn[]>;
}

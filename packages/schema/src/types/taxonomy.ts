import { z } from 'zod';

export const RubricDimensionSchema = z.object({
  id: z.string().min(1),
  labelZh: z.string().min(1),
  labelEn: z.string().min(1),
  weight: z.number().positive(),
  descriptionZh: z.string().default(''),
  descriptionEn: z.string().default(''),
});
export type RubricDimension = z.infer<typeof RubricDimensionSchema>;

export const DomainDefinitionSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9-]+$/),
  labelZh: z.string().min(1),
  labelEn: z.string().min(1),
  descriptionZh: z.string().default(''),
  descriptionEn: z.string().default(''),
  isBuiltin: z.boolean().default(false),
  rubricId: z.string().min(1),
  rubricVersion: z.number().int().positive().default(1),
  dimensions: z.array(RubricDimensionSchema).min(1),
});
export type DomainDefinition = z.infer<typeof DomainDefinitionSchema>;

export const DomainProposalStatusSchema = z.enum(['pending', 'approved', 'merged', 'rejected']);
export type DomainProposalStatus = z.infer<typeof DomainProposalStatusSchema>;

export const DomainProposalSchema = z.object({
  id: z.string().min(1),
  proposedDomain: z.string().min(1),
  fallbackDomain: z.string().min(1),
  reason: z.string().nullable().default(null),
  experimentId: z.string().min(1),
  status: DomainProposalStatusSchema.default('pending'),
  resolvedTargetDomain: z.string().nullable().default(null),
  createdAt: z.string(),
  resolvedAt: z.string().nullable().default(null),
});
export type DomainProposal = z.infer<typeof DomainProposalSchema>;

export const DomainGovernanceModeSchema = z.enum(['strict', 'review', 'auto']);
export type DomainGovernanceMode = z.infer<typeof DomainGovernanceModeSchema>;

export const EffortTierSchema = z.enum([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'custom',
]);
export type EffortTier = z.infer<typeof EffortTierSchema>;

export const EFFORT_TIER_ORDER: readonly EffortTier[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

export const TelemetryTierSchema = z.enum(['L1', 'L2', 'L3']);
export type TelemetryTier = z.infer<typeof TelemetryTierSchema>;

export const PurityLevelSchema = z.enum(['clean', 'partial-leak', 'tainted']);
export type PurityLevel = z.infer<typeof PurityLevelSchema>;

export const ExperimentModeSchema = z.enum([
  'model-controlled',
  'harness-controlled',
  'matrix-mixed',
]);
export type ExperimentMode = z.infer<typeof ExperimentModeSchema>;

export const JudgingModeSchema = z.enum(['blind', 'open']);
export type JudgingMode = z.infer<typeof JudgingModeSchema>;

export const InteractionModeSchema = z.enum(['zero-touch', 'human-in-the-loop']);
export type InteractionMode = z.infer<typeof InteractionModeSchema>;

export const BillingModeSchema = z.enum(['api', 'subscription', 'unknown']);
export type BillingMode = z.infer<typeof BillingModeSchema>;

export const RunStatusSchema = z.enum(['completed', 'partial', 'failed', 'timeout']);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const ComplexitySchema = z.enum(['S', 'M', 'L', 'XL']);
export type Complexity = z.infer<typeof ComplexitySchema>;

export const ClaritySchema = z.enum(['spec-clear', 'ambiguous']);
export type Clarity = z.infer<typeof ClaritySchema>;

export const RepoTypeSchema = z.enum(['greenfield', 'brownfield', 'non-code']);
export type RepoType = z.infer<typeof RepoTypeSchema>;

export const SliceModeSchema = z.enum([
  'same-agent',
  'compare-harness',
  'compare-provider',
  'combined',
]);
export type SliceMode = z.infer<typeof SliceModeSchema>;

export const TimeBucketSchema = z.enum(['auto', 'day', 'week', 'month']);
export type TimeBucket = z.infer<typeof TimeBucketSchema>;

export const DriftStatusSchema = z.enum([
  'degraded',
  'watch',
  'stable',
  'improved',
  'insufficient',
]);
export type DriftStatus = z.infer<typeof DriftStatusSchema>;

export const DEFAULT_DRIFT_DETECTION_SETTINGS = {
  defaultRecentDays: 30,
  minSamples: 3,
  warningMarginDrop: 3.0,
  criticalMarginDrop: 5.0,
  failRateSpikePp: 15,
} as const;

export const DriftDetectionSettingsSchema = z.object({
  defaultRecentDays: z.number().int().min(1).max(365).default(30),
  minSamples: z.number().int().min(1).max(50).default(3),
  warningMarginDrop: z.number().positive().max(50).default(3.0),
  criticalMarginDrop: z.number().positive().max(50).default(5.0),
  failRateSpikePp: z.number().positive().max(100).default(15),
});
export type DriftDetectionSettings = z.infer<typeof DriftDetectionSettingsSchema>;

export const ModelAliasSchema = z.object({
  id: z.string().min(1),
  pattern: z.string().min(1),
  canonicalModelId: z.string().min(1),
  family: z.string().nullable().default(null),
  createdAt: z.string().optional(),
});
export type ModelAlias = z.infer<typeof ModelAliasSchema>;

export const ModelPricingSchema = z.object({
  canonicalModelId: z.string().min(1),
  inputPer1M: z.number().nonnegative(),
  outputPer1M: z.number().nonnegative(),
  cacheReadPer1M: z.number().nonnegative().default(0),
  reasoningPer1M: z.number().nonnegative().default(0),
  currency: z.string().min(1).default('USD'),
  updatedAt: z.string().optional(),
});
export type ModelPricing = z.infer<typeof ModelPricingSchema>;

export const HubSettingsSchema = z.object({
  domainGovernanceMode: DomainGovernanceModeSchema.default('review'),
  acceptDiffPatch: z.boolean().default(true),
  acceptThinkingTrace: z.boolean().default(true),
  defaultPurityFilter: z.array(PurityLevelSchema).default(['clean', 'partial-leak']),
  driftDetection: DriftDetectionSettingsSchema.default({
    ...DEFAULT_DRIFT_DETECTION_SETTINGS,
  }),
});
export type HubSettings = z.infer<typeof HubSettingsSchema>;

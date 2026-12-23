import type { ModelPricing } from '../types/taxonomy.js';

export const DEFAULT_MODEL_PRICING: readonly Omit<ModelPricing, 'updatedAt'>[] = [
  {
    canonicalModelId: 'glm-5.4',
    inputPer1M: 1.4,
    outputPer1M: 4.4,
    cacheReadPer1M: 0.28,
    reasoningPer1M: 4.4,
    currency: 'USD',
  },
  {
    canonicalModelId: 'k3.2-flash',
    inputPer1M: 0.4,
    outputPer1M: 1.6,
    cacheReadPer1M: 0.08,
    reasoningPer1M: 1.6,
    currency: 'USD',
  },
  {
    canonicalModelId: 'k3.1-pro',
    inputPer1M: 1.8,
    outputPer1M: 7.2,
    cacheReadPer1M: 0.36,
    reasoningPer1M: 7.2,
    currency: 'USD',
  },
];

export interface TokenUsageInput {
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  reasoningTokens?: number | null;
}

export function estimateCostUsd(
  usage: TokenUsageInput,
  pricing: Pick<ModelPricing, 'inputPer1M' | 'outputPer1M' | 'cacheReadPer1M' | 'reasoningPer1M'> | undefined,
): number | null {
  if (!pricing) return null;
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  const cacheRead = usage.cacheReadTokens ?? 0;
  const reasoning = usage.reasoningTokens ?? 0;
  if (input === 0 && output === 0 && cacheRead === 0 && reasoning === 0) {
    return null;
  }
  const cost =
    (input / 1_000_000) * pricing.inputPer1M +
    (output / 1_000_000) * pricing.outputPer1M +
    (cacheRead / 1_000_000) * pricing.cacheReadPer1M +
    (reasoning / 1_000_000) * pricing.reasoningPer1M;
  return Math.round(cost * 10000) / 10000;
}

export function computeGrade(score: number): string {
  if (score >= 92) return 'S';
  if (score >= 88) return 'A+';
  if (score >= 85) return 'A';
  if (score >= 82) return 'A-';
  if (score >= 78) return 'B+';
  if (score >= 74) return 'B';
  if (score >= 65) return 'C+';
  if (score >= 55) return 'C';
  return 'D';
}

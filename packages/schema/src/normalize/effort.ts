import type { EffortTier } from '../types/taxonomy.js';

export function normalizeEffortTier(raw: string | undefined | null): EffortTier {
  if (!raw) return 'custom';
  const value = raw.trim().toLowerCase();
  if (value === '' || value === 'default' || value === 'auto') return 'medium';
  if (['off', 'none', '0', 'disabled', 'no-thinking'].includes(value)) return 'none';
  if (['minimal', 'min', 'low', 'fast', 'lite'].includes(value)) return 'low';
  if (['medium', 'med', 'normal', 'balanced', 'mid', 'standard'].includes(value)) return 'medium';
  if (['high', 'deep', 'extended'].includes(value)) return 'high';
  if (['max', 'xhigh', 'ultra', 'highest', 'extreme'].includes(value)) return 'max';

  const budgetMatch = value.match(/(?:budget[:=_-]?)?(\d+)\s*(k)?/);
  if (budgetMatch && value.includes('budget')) {
    const num = Number(budgetMatch[1]);
    const tokens = budgetMatch[2] ? num * 1000 : num;
    if (tokens === 0) return 'none';
    if (tokens <= 4000) return 'low';
    if (tokens <= 12000) return 'medium';
    if (tokens <= 28000) return 'high';
    return 'max';
  }

  return 'custom';
}

const ORDER_MAP: Record<EffortTier, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  max: 4,
  custom: 99,
};

export function compareEffortTiers(a: EffortTier, b: EffortTier): number {
  return ORDER_MAP[a] - ORDER_MAP[b];
}

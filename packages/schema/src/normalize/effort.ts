import type { EffortTier } from '../types/taxonomy.js';

export function normalizeEffortTier(raw: string | undefined | null): EffortTier {
  if (!raw) return 'custom';
  const value = raw.trim().toLowerCase();
  if (value === '' || value === 'default' || value === 'auto') return 'medium';
  if (['off', 'none', '0', 'disabled', 'no-thinking'].includes(value)) return 'none';
  if (['minimal', 'min', 'lite'].includes(value)) return 'minimal';
  if (['low', 'fast'].includes(value)) return 'low';
  if (['medium', 'med', 'normal', 'balanced', 'mid', 'standard'].includes(value)) return 'medium';
  if (['high', 'deep', 'extended'].includes(value)) return 'high';
  if (['xhigh', 'extra-high', 'extra_high', 'extrahigh', 'very-high', 'very_high'].includes(value)) {
    return 'xhigh';
  }
  if (['max', 'maximum', 'ultra', 'highest', 'extreme'].includes(value)) return 'max';

  const budgetMatch = value.match(/(?:budget[:=_-]?)?(\d+)\s*(k)?/);
  if (budgetMatch && value.includes('budget')) {
    const num = Number(budgetMatch[1]);
    const tokens = budgetMatch[2] ? num * 1000 : num;
    if (tokens === 0) return 'none';
    if (tokens <= 2000) return 'minimal';
    if (tokens <= 6000) return 'low';
    if (tokens <= 14000) return 'medium';
    if (tokens <= 28000) return 'high';
    if (tokens <= 48000) return 'xhigh';
    return 'max';
  }

  return 'custom';
}

const ORDER_MAP: Record<EffortTier, number> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  custom: 99,
};

export function compareEffortTiers(a: EffortTier, b: EffortTier): number {
  return ORDER_MAP[a] - ORDER_MAP[b];
}

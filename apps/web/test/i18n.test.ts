import { describe, expect, it } from 'vitest';
import { zhCN } from '../src/i18n/zh-CN.js';
import { en } from '../src/i18n/en.js';

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe('i18n key parity', () => {
  it('keeps zh-CN and en dictionaries 100% aligned', () => {
    const zhKeys = collectKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectKeys(en as unknown as Record<string, unknown>);
    expect(zhKeys).toEqual(enKeys);
  });
});

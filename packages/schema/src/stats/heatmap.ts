import type { ThinkingTurn, TopicHeatmap } from '../types/bundle.js';

export interface TopicKeywordRule {
  label: string;
  pattern: RegExp;
}

export const DEFAULT_TOPIC_RULES: readonly TopicKeywordRule[] = [
  { label: '边界/Edge', pattern: /edge case|boundary|边界|遗漏|legacy/gi },
  { label: '并发/锁/事务', pattern: /transaction|race|concurrent|lock|atomic|mvcc|并发|事务|锁/gi },
  { label: '性能/索引', pattern: /index|ixscan|collscan|explain|batch|projection|索引|分批|性能/gi },
  { label: '测试/TDD', pattern: /vitest|jest|assert|test plan|tdd|测试/gi },
  { label: '回滚/备份', pattern: /rollback|backup|mongodump|回滚|备份/gi },
  { label: '安全/权限', pattern: /auth|permission|injection|xss|csrf|security|权限|安全/gi },
];

export function computeTopicHeatmap(
  runTraces: Record<string, readonly ThinkingTurn[]>,
  rules: readonly TopicKeywordRule[] = DEFAULT_TOPIC_RULES,
): TopicHeatmap {
  const topics = rules.map((r) => r.label);
  const counts: Record<string, number[]> = {};

  for (const [runId, turns] of Object.entries(runTraces)) {
    const corpus = turns.map((t) => t.think).join('\n');
    counts[runId] = rules.map((rule) => {
      const regex = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`);
      const matches = corpus.match(regex);
      return matches ? matches.length : 0;
    });
  }

  return { topics, counts };
}

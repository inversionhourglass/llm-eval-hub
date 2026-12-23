import type { ModelAlias } from '../types/taxonomy.js';

export const DEFAULT_MODEL_ALIASES: readonly Omit<ModelAlias, 'createdAt'>[] = [
  { id: 'alias-glm54', pattern: 'zai-coding-cn/glm-5.4', canonicalModelId: 'glm-5.4', family: 'glm' },
  { id: 'alias-glm54-zhipu', pattern: 'zhipu/glm-5.4', canonicalModelId: 'glm-5.4', family: 'glm' },
  { id: 'alias-k32f', pattern: 'kimi-coding/k3.2-flash', canonicalModelId: 'k3.2-flash', family: 'kimi' },
  { id: 'alias-k31p', pattern: 'kimi-coding/k3.1-pro', canonicalModelId: 'k3.1-pro', family: 'kimi' },
  { id: 'alias-gpt56-luna', pattern: 'openai-codex/gpt-5.6-luna', canonicalModelId: 'gpt-5.6-luna', family: 'gpt' },
  { id: 'alias-gpt56-luna-oc', pattern: 'opencode-go/gpt-5.6-luna', canonicalModelId: 'gpt-5.6-luna', family: 'gpt' },
];

function matchPattern(pattern: string, candidate: string): boolean {
  const normalizedPattern = pattern.trim().toLowerCase();
  const normalizedCandidate = candidate.trim().toLowerCase();
  if (normalizedPattern === normalizedCandidate) return true;
  if (!normalizedPattern.includes('*')) return false;
  const escaped = normalizedPattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(normalizedCandidate);
}

export function resolveCanonicalModel(
  rawModelId: string,
  provider: string | undefined | null,
  aliases: readonly Pick<ModelAlias, 'pattern' | 'canonicalModelId'>[] = DEFAULT_MODEL_ALIASES,
): string {
  const trimmedModel = rawModelId.trim();
  const trimmedProvider = provider?.trim();
  const qualified =
    trimmedProvider && !trimmedModel.includes('/')
      ? `${trimmedProvider}/${trimmedModel}`
      : trimmedModel;

  for (const alias of aliases) {
    if (matchPattern(alias.pattern, qualified)) {
      return alias.canonicalModelId;
    }
  }
  for (const alias of aliases) {
    if (matchPattern(alias.pattern, trimmedModel)) {
      return alias.canonicalModelId;
    }
  }

  const lastSlash = trimmedModel.lastIndexOf('/');
  const base = lastSlash >= 0 ? trimmedModel.slice(lastSlash + 1) : trimmedModel;
  return base.toLowerCase();
}

export function resolveCanonicalProvider(
  rawModelId: string,
  provider?: string | null,
): string | null {
  const trimmedProvider = provider?.trim();
  if (trimmedProvider) {
    return trimmedProvider.toLowerCase();
  }
  const trimmedModel = rawModelId.trim();
  const firstSlash = trimmedModel.indexOf('/');
  if (firstSlash > 0) {
    const prefix = trimmedModel.slice(0, firstSlash).trim();
    if (prefix) return prefix.toLowerCase();
  }
  return null;
}

import type { TelemetryTier, ThinkingTurn } from '@llm-eval-hub/schema';

export interface ParsedTraceResult {
  harness: string;
  harnessVersion?: string;
  provider?: string;
  rawModelId?: string;
  effortRaw?: string;
  telemetryTier: TelemetryTier;
  wallClockSec?: number;
  modelDurationSec?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  reportedCostUsd?: number;
  turnCount?: number;
  toolCallCount?: number;
  toolErrorCount?: number;
  thinkChars?: number;
  thinkBlockCount?: number;
  avgThinkChars?: number;
  peakThinkChars?: number;
  thinkingTurns?: ThinkingTurn[];
  autoPurityHints: string[];
}

export interface AdapterParseOptions {
  includeThinking?: boolean;
  redactPrefixes?: string[];
  sessionId?: string;
  worktreePath?: string;
}

export interface TraceAdapter {
  id: string;
  name: string;
  maxTelemetryTier: TelemetryTier;
  parse(inputPath: string, options?: AdapterParseOptions): ParsedTraceResult;
}

export function summarizeToolArgs(args: unknown): string {
  if (args === null || args === undefined) return '';
  if (typeof args === 'string') return args.slice(0, 140);
  if (typeof args === 'object') {
    const obj = args as Record<string, unknown>;
    const first = obj.command ?? obj.cmd ?? obj.path ?? obj.file_path ?? obj.pattern ?? obj.query;
    if (typeof first === 'string') return first.replace(/\s+/g, ' ').slice(0, 140);
    try {
      return JSON.stringify(obj).slice(0, 140);
    } catch {
      return '';
    }
  }
  return String(args).slice(0, 140);
}

export function redactText(text: string, prefixes: readonly string[] = []): string {
  let out = text;
  for (const prefix of prefixes) {
    if (prefix) {
      out = out.split(prefix).join('<WORKTREE>');
    }
  }
  return out;
}

export function computeThinkingStats(turns: readonly ThinkingTurn[]): {
  thinkChars: number;
  thinkBlockCount: number;
  avgThinkChars: number | undefined;
  peakThinkChars: number | undefined;
} {
  let thinkChars = 0;
  let thinkBlockCount = 0;
  let peak = 0;
  for (const t of turns) {
    const len = t.think.trim().length;
    if (len > 0) {
      thinkChars += len;
      thinkBlockCount += 1;
      if (len > peak) peak = len;
    }
  }
  return {
    thinkChars,
    thinkBlockCount,
    avgThinkChars: thinkBlockCount > 0 ? Math.round((thinkChars / thinkBlockCount) * 10) / 10 : undefined,
    peakThinkChars: peak > 0 ? peak : undefined,
  };
}

const KNOWN_MEMORY_TOOL_RE =
  /(?:^|[^a-z0-9])(memorix|mem0|openmemory|graphiti|supermemory|cognee|cipher|letta|memgpt|claude[-_]?mem|basic[-_]?memory|memory[-_]?bank|mcp[-_]?memory)(?:[^a-z0-9]|$)/i;
const GENERIC_MEMORY_CUSTOM_TYPE_RE = /(?:^|[-_.:/])memory(?:$|[-_.:/])/i;
const GENERIC_MEMORY_HOOK_RE = /\bmemory[-_](?:hook|sync|inject|context|recall|search|store|mcp)\b/i;
const GENERIC_MEMORY_TOOL_NAME_RE = /(?:^mcp[-_].*memory|^memory[-_]|[-_]memory(?:[-_]|$))/i;

function sanitizeHintToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function detectSharedMemoryMessageHint(customType: string | undefined): string | undefined {
  if (!customType) return undefined;
  if (!KNOWN_MEMORY_TOOL_RE.test(customType) && !GENERIC_MEMORY_CUSTOM_TYPE_RE.test(customType)) {
    return undefined;
  }
  const token = sanitizeHintToken(customType);
  return token ? `shared_memory_message:${token}` : 'shared_memory_message:memory';
}

export function detectSharedMemoryHookHint(
  command: string | undefined,
  hookName?: string,
): string | undefined {
  const candidates = [command, hookName].filter((s): s is string => typeof s === 'string' && s.length > 0);
  if (candidates.length === 0) return undefined;
  for (const text of candidates) {
    const knownMatch = text.match(KNOWN_MEMORY_TOOL_RE);
    if (knownMatch?.[1]) {
      const token = sanitizeHintToken(knownMatch[1]);
      return token ? `shared_memory_hook:${token}` : 'shared_memory_hook:memory';
    }
  }
  if (candidates.some((text) => GENERIC_MEMORY_HOOK_RE.test(text))) {
    const token = hookName ? sanitizeHintToken(hookName) : '';
    return token ? `shared_memory_hook:${token}` : 'shared_memory_hook:memory';
  }
  return undefined;
}

export function detectSharedMemoryToolHint(toolName: string | undefined): string | undefined {
  if (!toolName) return undefined;
  if (!KNOWN_MEMORY_TOOL_RE.test(toolName) && !GENERIC_MEMORY_TOOL_NAME_RE.test(toolName)) {
    return undefined;
  }
  const token = sanitizeHintToken(toolName);
  return token ? `shared_memory_tool:${token}` : 'shared_memory_tool:memory';
}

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

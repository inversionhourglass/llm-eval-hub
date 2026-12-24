import fs from 'node:fs';
import type { ThinkingToolCall, ThinkingTurn } from '@llm-eval-hub/schema';
import {
  computeThinkingStats,
  detectSharedMemoryHookHint,
  detectSharedMemoryToolHint,
  redactText,
  summarizeToolArgs,
  type AdapterParseOptions,
  type ParsedTraceResult,
  type TraceAdapter,
} from './types.js';

interface ClaudeLine {
  type?: string;
  version?: string;
  timestamp?: string;
  attachment?: {
    hookName?: string;
    command?: string;
  };
  message?: {
    model?: string;
    content?: Array<{
      type?: string;
      thinking?: string;
      text?: string;
      name?: string;
      input?: unknown;
      is_error?: boolean;
    }>;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
    };
  };
}

export const claudeCodeAdapter: TraceAdapter = {
  id: 'claude-code',
  name: 'Claude Code',
  maxTelemetryTier: 'L3',
  parse(inputPath: string, options: AdapterParseOptions = {}): ParsedTraceResult {
    const lines = fs.readFileSync(inputPath, 'utf8').split(/\r?\n/).filter(Boolean);
    const includeThinking = options.includeThinking ?? true;
    const redactPrefixes = options.redactPrefixes ?? [];

    let harnessVersion: string | undefined;
    let rawModelId: string | undefined;
    let firstTs: number | undefined;
    let lastTs: number | undefined;
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let toolCallCount = 0;
    let toolErrorCount = 0;
    const purityHints = new Set<string>();
    const turns: ThinkingTurn[] = [];

    for (const line of lines) {
      let obj: ClaudeLine;
      try {
        obj = JSON.parse(line) as ClaudeLine;
      } catch {
        continue;
      }
      if (obj.version) harnessVersion = obj.version;
      if (obj.timestamp) {
        const ms = Date.parse(obj.timestamp);
        if (Number.isFinite(ms)) {
          if (firstTs === undefined || ms < firstTs) firstTs = ms;
          if (lastTs === undefined || ms > lastTs) lastTs = ms;
        }
      }
      if (obj.type === 'attachment') {
        const hint = detectSharedMemoryHookHint(obj.attachment?.command, obj.attachment?.hookName);
        if (hint) purityHints.add(hint);
      }
      if (obj.type === 'user' && Array.isArray(obj.message?.content)) {
        for (const c of obj.message.content) {
          if (c.type === 'tool_result' && c.is_error) toolErrorCount += 1;
        }
        continue;
      }
      if (obj.type !== 'assistant' || !obj.message) continue;
      if (obj.message.model) rawModelId = obj.message.model;

      const u = obj.message.usage;
      if (u) {
        inputTokens += u.input_tokens ?? 0;
        outputTokens += u.output_tokens ?? 0;
        cacheReadTokens += u.cache_read_input_tokens ?? 0;
        cacheWriteTokens += u.cache_creation_input_tokens ?? 0;
      }

      const thinkParts: string[] = [];
      const textParts: string[] = [];
      const tools: ThinkingToolCall[] = [];
      for (const c of obj.message.content ?? []) {
        if (c.type === 'thinking' && c.thinking) {
          thinkParts.push(redactText(c.thinking, redactPrefixes));
        } else if (c.type === 'text' && c.text) {
          textParts.push(redactText(c.text, redactPrefixes));
        } else if (c.type === 'tool_use') {
          const toolHint = detectSharedMemoryToolHint(c.name);
          if (toolHint) purityHints.add(toolHint);
          tools.push({
            name: c.name ?? 'tool_use',
            summary: redactText(summarizeToolArgs(c.input), redactPrefixes),
            isError: false,
          });
          toolCallCount += 1;
        }
      }

      turns.push({
        turn: turns.length + 1,
        ts: obj.timestamp ? Date.parse(obj.timestamp) : undefined,
        outTok: u?.output_tokens,
        think: thinkParts.join('\n\n'),
        text: textParts.join('\n\n'),
        tools,
      });
    }

    const thinkStats = computeThinkingStats(turns);
    const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
    const wallClockSec =
      firstTs !== undefined && lastTs !== undefined && lastTs >= firstTs
        ? Math.round(((lastTs - firstTs) / 1000) * 10) / 10
        : undefined;

    return {
      harness: 'claude-code',
      harnessVersion,
      rawModelId,
      telemetryTier: thinkStats.thinkBlockCount > 0 ? 'L3' : 'L2',
      wallClockSec,
      inputTokens: inputTokens || undefined,
      outputTokens: outputTokens || undefined,
      cacheReadTokens: cacheReadTokens || undefined,
      cacheWriteTokens: cacheWriteTokens || undefined,
      totalTokens: totalTokens || undefined,
      turnCount: turns.length || undefined,
      toolCallCount: toolCallCount || undefined,
      toolErrorCount,
      thinkChars: thinkStats.thinkChars || undefined,
      thinkBlockCount: thinkStats.thinkBlockCount || undefined,
      avgThinkChars: thinkStats.avgThinkChars,
      peakThinkChars: thinkStats.peakThinkChars,
      thinkingTurns: includeThinking && turns.length > 0 ? turns : undefined,
      autoPurityHints: [...purityHints],
    };
  },
};

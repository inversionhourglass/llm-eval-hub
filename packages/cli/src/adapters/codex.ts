import fs from 'node:fs';
import type { ThinkingTurn } from '@llm-eval-hub/schema';
import {
  computeThinkingStats,
  detectSharedMemoryToolHint,
  redactText,
  summarizeToolArgs,
  type AdapterParseOptions,
  type ParsedTraceResult,
  type TraceAdapter,
} from './types.js';

interface CodexLine {
  timestamp?: string;
  type?: string;
  payload?: {
    type?: string;
    cli_version?: string;
    model_provider?: string;
    model?: string;
    reasoning_effort?: string;
    text?: string;
    name?: string;
    arguments?: unknown;
    thread_settings?: {
      model?: string;
      model_provider_id?: string;
      reasoning_effort?: string;
    };
    summary?: Array<{ text?: string }>;
    info?: {
      total_token_usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cached_input_tokens?: number;
        reasoning_output_tokens?: number;
        total_tokens?: number;
      };
    };
  };
}

export const codexAdapter: TraceAdapter = {
  id: 'codex',
  name: 'Codex CLI / Desktop',
  maxTelemetryTier: 'L3',
  parse(inputPath: string, options: AdapterParseOptions = {}): ParsedTraceResult {
    const lines = fs.readFileSync(inputPath, 'utf8').split(/\r?\n/).filter(Boolean);
    const includeThinking = options.includeThinking ?? true;
    const redactPrefixes = options.redactPrefixes ?? [];

    let harnessVersion: string | undefined;
    let provider: string | undefined;
    let rawModelId: string | undefined;
    let effortRaw: string | undefined;
    let firstTs: number | undefined;
    let lastTs: number | undefined;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    let cacheReadTokens: number | undefined;
    let reasoningTokens: number | undefined;
    let totalTokens: number | undefined;
    let toolCallCount = 0;
    const purityHints = new Set<string>();
    const turns: ThinkingTurn[] = [];

    for (const line of lines) {
      let obj: CodexLine;
      try {
        obj = JSON.parse(line) as CodexLine;
      } catch {
        continue;
      }
      if (obj.timestamp) {
        const ms = Date.parse(obj.timestamp);
        if (Number.isFinite(ms)) {
          if (firstTs === undefined || ms < firstTs) firstTs = ms;
          if (lastTs === undefined || ms > lastTs) lastTs = ms;
        }
      }

      const p = obj.payload;
      if (!p) continue;

      if (obj.type === 'session_meta') {
        harnessVersion = p.cli_version ?? harnessVersion;
        provider = p.model_provider ?? provider;
      } else if (obj.type === 'event_msg') {
        if (p.type === 'thread_settings_applied' && p.thread_settings) {
          rawModelId = p.thread_settings.model ?? rawModelId;
          provider = p.thread_settings.model_provider_id ?? provider;
          effortRaw = p.thread_settings.reasoning_effort ?? effortRaw;
        } else if (p.type === 'token_count' && p.info?.total_token_usage) {
          const u = p.info.total_token_usage;
          inputTokens = u.input_tokens ?? inputTokens;
          outputTokens = u.output_tokens ?? outputTokens;
          cacheReadTokens = u.cached_input_tokens ?? cacheReadTokens;
          reasoningTokens = u.reasoning_output_tokens ?? reasoningTokens;
          totalTokens = u.total_tokens ?? totalTokens;
        } else if (p.type === 'agent_reasoning' && p.text) {
          turns.push({
            turn: turns.length + 1,
            ts: obj.timestamp ? Date.parse(obj.timestamp) : undefined,
            think: redactText(p.text, redactPrefixes),
            text: '',
            tools: [],
          });
        }
      } else if (obj.type === 'response_item') {
        if (p.type === 'reasoning' && Array.isArray(p.summary)) {
          const text = p.summary.map((s) => s.text ?? '').filter(Boolean).join('\n');
          if (text) {
            turns.push({
              turn: turns.length + 1,
              ts: obj.timestamp ? Date.parse(obj.timestamp) : undefined,
              think: redactText(text, redactPrefixes),
              text: '',
              tools: [],
            });
          }
        } else if (p.type === 'function_call') {
          const toolHint = detectSharedMemoryToolHint(p.name);
          if (toolHint) purityHints.add(toolHint);
          toolCallCount += 1;
          turns.push({
            turn: turns.length + 1,
            ts: obj.timestamp ? Date.parse(obj.timestamp) : undefined,
            think: '',
            text: '',
            tools: [
              {
                name: p.name ?? 'function_call',
                summary: redactText(summarizeToolArgs(p.arguments), redactPrefixes),
                isError: false,
              },
            ],
          });
        }
      }
    }

    const thinkStats = computeThinkingStats(turns);
    const wallClockSec =
      firstTs !== undefined && lastTs !== undefined && lastTs >= firstTs
        ? Math.round(((lastTs - firstTs) / 1000) * 10) / 10
        : undefined;

    return {
      harness: 'codex',
      harnessVersion,
      provider,
      rawModelId: provider && rawModelId && !rawModelId.includes('/') ? `${provider}/${rawModelId}` : rawModelId,
      effortRaw,
      telemetryTier: thinkStats.thinkBlockCount > 0 ? 'L3' : 'L2',
      wallClockSec,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      reasoningTokens,
      totalTokens,
      turnCount: turns.length || undefined,
      toolCallCount: toolCallCount || undefined,
      toolErrorCount: 0,
      thinkChars: thinkStats.thinkChars || undefined,
      thinkBlockCount: thinkStats.thinkBlockCount || undefined,
      avgThinkChars: thinkStats.avgThinkChars,
      peakThinkChars: thinkStats.peakThinkChars,
      thinkingTurns: includeThinking && turns.length > 0 ? turns : undefined,
      autoPurityHints: [...purityHints],
    };
  },
};

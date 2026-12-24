import fs from 'node:fs';
import path from 'node:path';
import type { ThinkingToolCall, ThinkingTurn } from '@llm-eval-hub/schema';
import {
  computeThinkingStats,
  detectSharedMemoryMessageHint,
  detectSharedMemoryToolHint,
  redactText,
  summarizeToolArgs,
  type AdapterParseOptions,
  type ParsedTraceResult,
  type TraceAdapter,
} from './types.js';

function resolveJsonlFile(inputPath: string): string {
  const stat = fs.statSync(inputPath);
  if (stat.isFile()) return inputPath;
  const files = fs
    .readdirSync(inputPath)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ full: path.join(inputPath, f), mtime: fs.statSync(path.join(inputPath, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  const latest = files[0];
  if (!latest) throw new Error(`No .jsonl session file found in ${inputPath}`);
  return latest.full;
}

interface ContentPart {
  type?: string;
  thinking?: string;
  text?: string;
  id?: string;
  name?: string;
  arguments?: unknown;
}

interface PiLine {
  type?: string;
  customType?: string;
  timestamp?: string;
  provider?: string;
  modelId?: string;
  model?: string;
  thinkingLevel?: string;
  message?: {
    role?: string;
    provider?: string;
    model?: string;
    thinkingLevel?: string;
    durationMs?: number;
    duration?: number;
    timestamp?: number;
    toolCallId?: string;
    toolName?: string;
    isError?: boolean;
    content?: ContentPart[];
    usage?: {
      input?: number;
      output?: number;
      cacheRead?: number;
      cacheWrite?: number;
      reasoning?: number;
      reasoningTokens?: number;
      totalTokens?: number;
      cost?: { total?: number };
    };
  };
}

function parsePiLikeJsonl(
  harnessId: 'pi' | 'omp',
  inputPath: string,
  options: AdapterParseOptions = {},
): ParsedTraceResult {
  const filePath = resolveJsonlFile(inputPath);
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  const includeThinking = options.includeThinking ?? true;
  const redactPrefixes = options.redactPrefixes ?? [];

  let provider: string | undefined;
  let rawModelId: string | undefined;
  let effortRaw: string | undefined;
  let firstTs: number | undefined;
  let lastTs: number | undefined;
  let modelDurationMs = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let costTotal = 0;
  let toolCallCount = 0;
  let toolErrorCount = 0;
  let hasCost = false;
  let hasDuration = false;
  const purityHints = new Set<string>();

  const turns: ThinkingTurn[] = [];
  const toolByCallId = new Map<string, ThinkingToolCall>();

  const recordTs = (ts: number | undefined) => {
    if (ts === undefined || !Number.isFinite(ts)) return;
    if (firstTs === undefined || ts < firstTs) firstTs = ts;
    if (lastTs === undefined || ts > lastTs) lastTs = ts;
  };

  for (const line of lines) {
    let obj: PiLine;
    try {
      obj = JSON.parse(line) as PiLine;
    } catch {
      continue;
    }

    if (obj.timestamp) {
      const ms = Date.parse(obj.timestamp);
      if (Number.isFinite(ms)) recordTs(ms);
    }

    if (obj.type === 'model_change') {
      if (obj.provider) provider = obj.provider;
      if (obj.modelId) rawModelId = obj.modelId;
      if (obj.model) {
        const slash = obj.model.indexOf('/');
        if (slash > 0) {
          provider = obj.model.slice(0, slash);
          rawModelId = obj.model.slice(slash + 1);
        } else {
          rawModelId = obj.model;
        }
      }
    }

    if (obj.type === 'thinking_level_change' && obj.thinkingLevel) {
      effortRaw = obj.thinkingLevel;
    }

    if (obj.type === 'custom_message') {
      const hint = detectSharedMemoryMessageHint(obj.customType);
      if (hint) purityHints.add(hint);
    }

    if (obj.type !== 'message' || !obj.message) continue;
    const msg = obj.message;
    recordTs(msg.timestamp);

    if (msg.role === 'toolResult') {
      if (msg.toolCallId) {
        const call = toolByCallId.get(msg.toolCallId);
        if (call) {
          call.isError = Boolean(msg.isError);
          if (msg.durationMs !== undefined) call.durationMs = msg.durationMs;
        }
      }
      if (msg.isError) toolErrorCount += 1;
      continue;
    }

    if (msg.role !== 'assistant') continue;
    if (msg.provider) provider = msg.provider;
    if (msg.model) rawModelId = msg.model;
    if (msg.thinkingLevel) effortRaw = msg.thinkingLevel;

    const dur = msg.durationMs ?? msg.duration;
    if (dur !== undefined && Number.isFinite(dur)) {
      modelDurationMs += dur;
      hasDuration = true;
    }

    const usage = msg.usage;
    let turnReasonTok = 0;
    let turnOutTok = 0;
    if (usage) {
      inputTokens += usage.input ?? 0;
      outputTokens += usage.output ?? 0;
      turnOutTok = usage.output ?? 0;
      cacheReadTokens += usage.cacheRead ?? 0;
      cacheWriteTokens += usage.cacheWrite ?? 0;
      const rTok = usage.reasoning ?? usage.reasoningTokens ?? 0;
      reasoningTokens += rTok;
      turnReasonTok = rTok;
      totalTokens += usage.totalTokens ?? 0;
      if (usage.cost?.total !== undefined && usage.cost.total > 0) {
        costTotal += usage.cost.total;
        hasCost = true;
      }
    }

    const thinkParts: string[] = [];
    const textParts: string[] = [];
    const tools: ThinkingToolCall[] = [];

    for (const block of msg.content ?? []) {
      if (block.type === 'thinking' && block.thinking) {
        thinkParts.push(redactText(block.thinking, redactPrefixes));
      } else if (block.type === 'text' && block.text) {
        textParts.push(redactText(block.text, redactPrefixes));
      } else if (block.type === 'toolCall') {
        const toolHint = detectSharedMemoryToolHint(block.name);
        if (toolHint) purityHints.add(toolHint);
        const call: ThinkingToolCall = {
          name: block.name ?? 'tool',
          summary: redactText(summarizeToolArgs(block.arguments), redactPrefixes),
          isError: false,
        };
        tools.push(call);
        toolCallCount += 1;
        if (block.id) toolByCallId.set(block.id, call);
      }
    }

    turns.push({
      turn: turns.length + 1,
      ts: msg.timestamp,
      durMs: dur,
      reasonTok: turnReasonTok || undefined,
      outTok: turnOutTok || undefined,
      think: thinkParts.join('\n\n'),
      text: textParts.join('\n\n'),
      tools,
    });
  }

  const thinkStats = computeThinkingStats(turns);
  const wallClockSec =
    firstTs !== undefined && lastTs !== undefined && lastTs >= firstTs
      ? Math.round(((lastTs - firstTs) / 1000) * 10) / 10
      : undefined;

  return {
    harness: harnessId,
    provider,
    rawModelId: provider && rawModelId && !rawModelId.includes('/') ? `${provider}/${rawModelId}` : rawModelId,
    effortRaw,
    telemetryTier: thinkStats.thinkBlockCount > 0 ? 'L3' : 'L2',
    wallClockSec,
    modelDurationSec: hasDuration ? Math.round((modelDurationMs / 1000) * 10) / 10 : undefined,
    inputTokens: inputTokens || undefined,
    outputTokens: outputTokens || undefined,
    cacheReadTokens: cacheReadTokens || undefined,
    cacheWriteTokens: cacheWriteTokens || undefined,
    reasoningTokens: reasoningTokens || undefined,
    totalTokens: totalTokens || undefined,
    reportedCostUsd: hasCost ? Math.round(costTotal * 10000) / 10000 : undefined,
    turnCount: turns.length || undefined,
    toolCallCount: toolCallCount || undefined,
    toolErrorCount,
    thinkChars: thinkStats.thinkChars || undefined,
    thinkBlockCount: thinkStats.thinkBlockCount || undefined,
    avgThinkChars: thinkStats.avgThinkChars,
    peakThinkChars: thinkStats.peakThinkChars,
    thinkingTurns: includeThinking ? turns : undefined,
    autoPurityHints: [...purityHints],
  };
}

export const piAdapter: TraceAdapter = {
  id: 'pi',
  name: 'PI',
  maxTelemetryTier: 'L3',
  parse: (inputPath, options) => parsePiLikeJsonl('pi', inputPath, options),
};

export const ompAdapter: TraceAdapter = {
  id: 'omp',
  name: 'OMP',
  maxTelemetryTier: 'L3',
  parse: (inputPath, options) => parsePiLikeJsonl('omp', inputPath, options),
};

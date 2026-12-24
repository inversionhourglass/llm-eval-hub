import { DatabaseSync } from 'node:sqlite';
import type { ThinkingToolCall, ThinkingTurn } from '@llm-eval-hub/schema';
import {
  computeThinkingStats,
  detectSharedMemoryToolHint,
  redactText,
  summarizeToolArgs,
  type AdapterParseOptions,
  type ParsedTraceResult,
  type TraceAdapter,
} from './types.js';

export const opencodeAdapter: TraceAdapter = {
  id: 'opencode',
  name: 'OpenCode',
  maxTelemetryTier: 'L3',
  parse(inputPath: string, options: AdapterParseOptions = {}): ParsedTraceResult {
    const db = new DatabaseSync(inputPath, { open: true, readOnly: true });
    const includeThinking = options.includeThinking ?? true;
    const redactPrefixes = options.redactPrefixes ?? [];

    try {
      const tables = new Set(
        (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map(
          (r) => r.name,
        ),
      );
      const sessionTable = tables.has('session_v2') ? 'session_v2' : 'session';
      const messageTable = tables.has('session_message') ? 'session_message' : 'message';
      const partTable = tables.has('session_part') ? 'session_part' : 'part';

      let sessionRow: Record<string, unknown> | undefined;
      if (options.sessionId) {
        sessionRow = db
          .prepare(`SELECT * FROM ${sessionTable} WHERE id = ? LIMIT 1`)
          .get(options.sessionId) as Record<string, unknown> | undefined;
      } else if (options.worktreePath) {
        sessionRow = db
          .prepare(`SELECT * FROM ${sessionTable} WHERE directory = ? ORDER BY time_updated DESC LIMIT 1`)
          .get(options.worktreePath) as Record<string, unknown> | undefined;
      } else {
        sessionRow = db
          .prepare(`SELECT * FROM ${sessionTable} ORDER BY time_updated DESC LIMIT 1`)
          .get() as Record<string, unknown> | undefined;
      }

      if (!sessionRow) {
        throw new Error(`No matching OpenCode session found in ${inputPath}`);
      }

      const sessionId = String(sessionRow.id);
      const timeCreated = Number(sessionRow.time_created ?? 0);
      const timeUpdated = Number(sessionRow.time_updated ?? 0);

      const messages = db
        .prepare(`SELECT id, time_created, data FROM ${messageTable} WHERE session_id = ? ORDER BY time_created ASC`)
        .all(sessionId) as Array<{ id: string; time_created: number; data: string }>;

      const parts = db
        .prepare(`SELECT message_id, data FROM ${partTable} WHERE session_id = ? ORDER BY time_created ASC`)
        .all(sessionId) as Array<{ message_id: string; data: string }>;

      const partsByMsg = new Map<string, Array<Record<string, unknown>>>();
      for (const p of parts) {
        try {
          const parsed = JSON.parse(p.data) as Record<string, unknown>;
          const list = partsByMsg.get(p.message_id) ?? [];
          list.push(parsed);
          partsByMsg.set(p.message_id, list);
        } catch {
          // ignore malformed part
        }
      }

      let rawModelId: string | undefined;
      let provider: string | undefined;
      let inputTokens = 0;
      let outputTokens = 0;
      let cacheReadTokens = 0;
      let reasoningTokens = 0;
      let costTotal = 0;
      let toolCallCount = 0;
      let toolErrorCount = 0;
      const purityHints = new Set<string>();
      const turns: ThinkingTurn[] = [];

      for (const m of messages) {
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(m.data) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (data.role !== 'assistant') continue;
        if (typeof data.modelID === 'string') rawModelId = data.modelID;
        if (typeof data.providerID === 'string') provider = data.providerID;
        if (typeof data.cost === 'number') costTotal += data.cost;

        const tokens = data.tokens as
          | { input?: number; output?: number; reasoning?: number; cache?: { read?: number } }
          | undefined;
        if (tokens) {
          inputTokens += tokens.input ?? 0;
          outputTokens += tokens.output ?? 0;
          reasoningTokens += tokens.reasoning ?? 0;
          cacheReadTokens += tokens.cache?.read ?? 0;
        }

        const msgParts = partsByMsg.get(m.id) ?? [];
        const thinkParts: string[] = [];
        const textParts: string[] = [];
        const tools: ThinkingToolCall[] = [];
        for (const p of msgParts) {
          if (p.type === 'reasoning' && typeof p.text === 'string') {
            thinkParts.push(redactText(p.text, redactPrefixes));
          } else if (p.type === 'text' && typeof p.text === 'string') {
            textParts.push(redactText(p.text, redactPrefixes));
          } else if (p.type === 'tool') {
            const toolName = typeof p.tool === 'string' ? p.tool : 'tool';
            const toolHint = detectSharedMemoryToolHint(typeof p.tool === 'string' ? p.tool : undefined);
            if (toolHint) purityHints.add(toolHint);
            const state = p.state as { status?: string; input?: unknown } | undefined;
            const isError = state?.status === 'error';
            if (isError) toolErrorCount += 1;
            tools.push({
              name: toolName,
              summary: redactText(summarizeToolArgs(state?.input), redactPrefixes),
              isError,
            });
            toolCallCount += 1;
          }
        }

        turns.push({
          turn: turns.length + 1,
          ts: Number(m.time_created) || undefined,
          reasonTok: tokens?.reasoning,
          outTok: tokens?.output,
          think: thinkParts.join('\n\n'),
          text: textParts.join('\n\n'),
          tools,
        });
      }

      const thinkStats = computeThinkingStats(turns);
      const wallClockSec =
        timeCreated > 0 && timeUpdated >= timeCreated
          ? Math.round(((timeUpdated - timeCreated) / 1000) * 10) / 10
          : undefined;

      return {
        harness: 'opencode',
        provider,
        rawModelId: provider && rawModelId && !rawModelId.includes('/') ? `${provider}/${rawModelId}` : rawModelId,
        telemetryTier: thinkStats.thinkBlockCount > 0 ? 'L3' : 'L2',
        wallClockSec,
        inputTokens: inputTokens || undefined,
        outputTokens: outputTokens || undefined,
        cacheReadTokens: cacheReadTokens || undefined,
        reasoningTokens: reasoningTokens || undefined,
        totalTokens: inputTokens + outputTokens + cacheReadTokens + reasoningTokens || undefined,
        reportedCostUsd: costTotal > 0 ? Math.round(costTotal * 10000) / 10000 : undefined,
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
    } finally {
      db.close();
    }
  },
};

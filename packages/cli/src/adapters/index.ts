import fs from 'node:fs';
import { claudeCodeAdapter } from './claude-code.js';
import { codexAdapter } from './codex.js';
import { opencodeAdapter } from './opencode.js';
import { ompAdapter, piAdapter } from './pi-omp.js';
import type { ParsedTraceResult, TraceAdapter } from './types.js';

export const genericAdapter: TraceAdapter = {
  id: 'generic',
  name: 'Generic / Manual',
  maxTelemetryTier: 'L1',
  parse(inputPath: string): ParsedTraceResult {
    if (fs.existsSync(inputPath) && inputPath.endsWith('.json')) {
      const meta = JSON.parse(fs.readFileSync(inputPath, 'utf8')) as Partial<ParsedTraceResult>;
      const hasL2 =
        meta.wallClockSec !== undefined ||
        meta.totalTokens !== undefined ||
        meta.inputTokens !== undefined;
      return {
        harness: meta.harness ?? 'generic',
        telemetryTier: hasL2 ? 'L2' : 'L1',
        autoPurityHints: meta.autoPurityHints ?? [],
        ...meta,
      };
    }
    return {
      harness: 'generic',
      telemetryTier: 'L1',
      autoPurityHints: [],
    };
  },
};

export const ADAPTER_REGISTRY: Record<string, TraceAdapter> = {
  pi: piAdapter,
  omp: ompAdapter,
  codex: codexAdapter,
  'claude-code': claudeCodeAdapter,
  opencode: opencodeAdapter,
  generic: genericAdapter,
};

export function getAdapter(harnessId: string): TraceAdapter {
  return ADAPTER_REGISTRY[harnessId] ?? genericAdapter;
}

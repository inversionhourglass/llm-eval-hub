#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Command } from 'commander';
import {
  EvalBundleV1Schema,
  HARNESS_CAPABILITIES,
  normalizeEffortTier,
  parseLegacyBenchmarkHtml,
  type EvalBundleV1,
  type ExperimentMeta,
  type RunArtifacts,
  type RunMetrics,
} from '@llm-eval-hub/schema';
import { getAdapter } from './adapters/index.js';
import { collectGitDiff } from './git/diff.js';
import {
  buildJudgePacket,
  unblindAndAssembleBundle,
  type BlindMap,
  type CollectedWorkspace,
  type JudgeResultInput,
} from './blind/judging.js';

interface CollectSpec {
  experiment: ExperimentMeta;
  rawPrompt?: string;
  runs: Array<{
    id: string;
    label?: string;
    harness: string;
    logPath?: string;
    worktreePath?: string;
    sessionId?: string;
    provider?: string;
    rawModelId?: string;
    effortRaw?: string;
    status?: RunMetrics['status'];
    purity?: RunMetrics['purity'];
    purityNote?: string;
    billingMode?: RunMetrics['billingMode'];
    humanInterventions?: number;
    hardChecks?: RunMetrics['hardChecks'];
  }>;
}

function applyUploadPolicy(
  bundle: EvalBundleV1,
  opts: { metricsOnly?: boolean; includeDiff?: boolean; thinking?: boolean },
): EvalBundleV1 {
  const metricsOnly = opts.metricsOnly === true;
  const includeDiffPatch = !metricsOnly && opts.includeDiff === true;
  const includeThinking = !metricsOnly && opts.thinking !== false;

  if (metricsOnly) {
    return {
      ...bundle,
      artifacts: undefined,
      uploadPolicy: { metricsOnly: true, includeDiffPatch: false, includeThinking: false },
    };
  }

  const nextRuns: Record<string, RunArtifacts> = {};
  for (const [k, v] of Object.entries(bundle.artifacts?.runs ?? {})) {
    nextRuns[k] = {
      diffSummary: v.diffSummary,
      diffPatch: includeDiffPatch ? v.diffPatch : undefined,
      thinkingTurns: includeThinking ? v.thinkingTurns : undefined,
      attachments: v.attachments,
    };
  }

  return {
    ...bundle,
    artifacts: bundle.artifacts
      ? {
          rawPrompt: bundle.artifacts.rawPrompt,
          runs: nextRuns,
        }
      : undefined,
    uploadPolicy: { metricsOnly: false, includeDiffPatch, includeThinking },
  };
}

async function pushBundleToServer(
  bundle: EvalBundleV1,
  serverUrl: string,
  token?: string,
): Promise<unknown> {
  const url = `${serverUrl.replace(/\/+$/, '')}/api/ingest`;
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(bundle), 'utf8'));
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Content-Encoding': 'gzip',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: 'POST', headers, body: gz });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`Push failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json;
}

const program = new Command();
program
  .name('eval-hub')
  .description('CLI for collecting, blind-judging, validating, and pushing llm-eval-hub benchmarks')
  .version('0.1.0');

program
  .command('adapters')
  .description('Show Harness Capability Matrix (L1/L2/L3 telemetry support)')
  .action(() => {
    const rows = HARNESS_CAPABILITIES.map((h) => ({
      harness: h.id,
      maxTier: h.maxTelemetryTier,
      builtIn: h.adapterBuiltIn ? 'yes' : 'generic',
      thinking: h.supportsThinkingText,
      reasoningTok: h.supportsReasoningTokens,
      modelDur: h.supportsModelDuration,
      cost: h.supportsCost,
      defaultLogPath: h.defaultLogPath,
    }));
    console.table(rows);
  });

program
  .command('init-spec')
  .description('Generate a starter benchmark collection spec JSON')
  .requiredOption('--out <file>', 'Output spec path')
  .action((opts: { out: string }) => {
    const starter: CollectSpec = {
      experiment: {
        title: 'Example Comparative Benchmark',
        namespace: 'default',
        domain: 'backend',
        experimentMode: 'model-controlled',
        judgingMode: 'blind',
        interactionMode: 'zero-touch',
        taskSummary: 'Describe the benchmark task concisely without secrets',
        complexity: 'M',
        clarity: 'ambiguous',
        repoType: 'brownfield',
        tags: ['typescript'],
        baseCommit: 'HEAD~1',
        orchestrator: { agent: 'orca', model: 'coordinator' },
        createdAt: new Date().toISOString(),
      },
      rawPrompt: 'Optional full requirement prompt (stored only in sensitive artifact layer)',
      runs: [
        {
          id: 'run-a',
          harness: 'pi',
          logPath: '/path/to/session-a.jsonl',
          worktreePath: '/path/to/worktree-a',
          purity: 'clean',
          billingMode: 'subscription',
        },
        {
          id: 'run-b',
          harness: 'pi',
          logPath: '/path/to/session-b.jsonl',
          worktreePath: '/path/to/worktree-b',
          purity: 'clean',
          billingMode: 'subscription',
        },
      ],
    };
    fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
    fs.writeFileSync(opts.out, JSON.stringify(starter, null, 2));
    console.log(`Created starter spec at ${opts.out}`);
  });

program
  .command('collect')
  .description('Collect telemetry and optional artifacts across comparative runs')
  .requiredOption('--spec <file>', 'Path to collect spec JSON')
  .requiredOption('--out <dir>', 'Output workspace directory')
  .option('--include-diff', 'Include full git diff patch (default: OFF)', false)
  .option('--no-thinking', 'Exclude raw thinking traces')
  .option('--redact-path <prefix>', 'Path prefix to redact from traces', (v, acc: string[]) => [...acc, v], [])
  .action((opts: { spec: string; out: string; includeDiff: boolean; thinking: boolean; redactPath: string[] }) => {
    const spec = JSON.parse(fs.readFileSync(opts.spec, 'utf8')) as CollectSpec;
    if (spec.runs.length < 2) {
      throw new Error('At least 2 comparative runs are required in spec.runs');
    }

    const runs: RunMetrics[] = [];
    const artifactsRuns: Record<string, RunArtifacts> = {};

    for (const r of spec.runs) {
      const adapter = getAdapter(r.harness);
      const parsed = r.logPath
        ? adapter.parse(r.logPath, {
            includeThinking: opts.thinking,
            redactPrefixes: opts.redactPath,
            sessionId: r.sessionId,
            worktreePath: r.worktreePath,
          })
        : { harness: r.harness, telemetryTier: 'L1' as const, autoPurityHints: [] as string[] };

      const gitInfo =
        r.worktreePath && spec.experiment.baseCommit
          ? collectGitDiff(r.worktreePath, spec.experiment.baseCommit, {
              includePatch: opts.includeDiff,
            })
          : undefined;

      const rawModelId = r.rawModelId ?? parsed.rawModelId ?? 'unknown-model';
      const effortRaw = r.effortRaw ?? parsed.effortRaw ?? 'default';
      const purityNote =
        [r.purityNote, parsed.autoPurityHints.length > 0 ? `Auto hints: ${parsed.autoPurityHints.join(', ')}` : '']
          .filter(Boolean)
          .join(' | ') || undefined;

      runs.push({
        id: r.id,
        label: r.label ?? `${rawModelId} (${effortRaw})`,
        harness: r.harness,
        harnessVersion: parsed.harnessVersion,
        provider: r.provider ?? parsed.provider,
        rawModelId,
        effortRaw,
        effortTier: normalizeEffortTier(effortRaw),
        telemetryTier: parsed.telemetryTier,
        status: r.status ?? 'completed',
        purity: r.purity ?? 'clean',
        purityNote,
        humanInterventions: r.humanInterventions ?? 0,
        billingMode: r.billingMode ?? 'unknown',
        commitSha: gitInfo?.commitSha,
        wallClockSec: parsed.wallClockSec,
        modelDurationSec: parsed.modelDurationSec,
        inputTokens: parsed.inputTokens,
        outputTokens: parsed.outputTokens,
        cacheReadTokens: parsed.cacheReadTokens,
        cacheWriteTokens: parsed.cacheWriteTokens,
        reasoningTokens: parsed.reasoningTokens,
        totalTokens: parsed.totalTokens,
        reportedCostUsd: parsed.reportedCostUsd,
        turnCount: parsed.turnCount,
        toolCallCount: parsed.toolCallCount,
        toolErrorCount: parsed.toolErrorCount,
        thinkChars: parsed.thinkChars,
        thinkBlockCount: parsed.thinkBlockCount,
        avgThinkChars: parsed.avgThinkChars,
        peakThinkChars: parsed.peakThinkChars,
        filesChanged: gitInfo?.filesChanged,
        additions: gitInfo?.additions,
        deletions: gitInfo?.deletions,
        hardChecks: r.hardChecks,
      });

      artifactsRuns[r.id] = {
        diffSummary: gitInfo?.diffSummary,
        diffPatch: opts.includeDiff ? gitInfo?.diffPatch : undefined,
        thinkingTurns: opts.thinking ? parsed.thinkingTurns : undefined,
      };
    }

    const collected: CollectedWorkspace = {
      experiment: spec.experiment,
      runs,
      artifacts: {
        rawPrompt: spec.rawPrompt,
        runs: artifactsRuns,
      },
      uploadPolicy: {
        metricsOnly: false,
        includeDiffPatch: opts.includeDiff,
        includeThinking: opts.thinking,
      },
    };

    fs.mkdirSync(opts.out, { recursive: true });
    fs.writeFileSync(path.join(opts.out, 'collected-runs.json'), JSON.stringify(collected, null, 2));
    console.log(`Collected ${runs.length} runs into ${path.join(opts.out, 'collected-runs.json')}`);
  });

program
  .command('prepare-judge')
  .description('Prepare judge packet (blind anonymized by default)')
  .requiredOption('--dir <dir>', 'Workspace directory containing collected-runs.json')
  .option('--open', 'Disable blind anonymization (open judging)', false)
  .action((opts: { dir: string; open: boolean }) => {
    const collected = JSON.parse(
      fs.readFileSync(path.join(opts.dir, 'collected-runs.json'), 'utf8'),
    ) as CollectedWorkspace;
    const { packet, blindMap } = buildJudgePacket(collected, { open: opts.open });
    const packetDir = path.join(opts.dir, 'judge-packet');
    fs.mkdirSync(packetDir, { recursive: true });
    fs.writeFileSync(path.join(packetDir, 'packet.json'), JSON.stringify(packet, null, 2));
    fs.writeFileSync(path.join(opts.dir, 'blind-map.json'), JSON.stringify(blindMap, null, 2));
    console.log(`Judge packet written to ${packetDir} (mode=${packet.judgingMode})`);
  });

program
  .command('unblind')
  .description('Unblind judge-result.json and assemble validated EvalBundle v1')
  .requiredOption('--dir <dir>', 'Workspace directory with collected-runs.json and blind-map.json')
  .requiredOption('--judge-result <file>', 'Path to judge-result.json')
  .requiredOption('--out <file>', 'Output EvalBundle JSON path')
  .action((opts: { dir: string; judgeResult: string; out: string }) => {
    const collected = JSON.parse(
      fs.readFileSync(path.join(opts.dir, 'collected-runs.json'), 'utf8'),
    ) as CollectedWorkspace;
    const blindMap = JSON.parse(
      fs.readFileSync(path.join(opts.dir, 'blind-map.json'), 'utf8'),
    ) as BlindMap;
    const judgeResult = JSON.parse(fs.readFileSync(opts.judgeResult, 'utf8')) as JudgeResultInput;
    const bundle = EvalBundleV1Schema.parse(unblindAndAssembleBundle(collected, blindMap, judgeResult));
    fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
    fs.writeFileSync(opts.out, JSON.stringify(bundle, null, 2));
    console.log(`Assembled validated EvalBundle v1 at ${opts.out}`);
  });

program
  .command('validate <bundle>')
  .description('Validate an EvalBundle JSON file against Schema v1')
  .action((bundlePath: string) => {
    const raw = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
    const bundle = EvalBundleV1Schema.parse(raw);
    const tierCounts = bundle.runs.reduce<Record<string, number>>((acc, r) => {
      acc[r.telemetryTier] = (acc[r.telemetryTier] ?? 0) + 1;
      return acc;
    }, {});
    console.log(
      `VALID: "${bundle.experiment.title}" | domain=${bundle.experiment.domain} | runs=${bundle.runs.length} | tiers=${JSON.stringify(tierCounts)}`,
    );
  });

program
  .command('push <bundle>')
  .description('Push an EvalBundle JSON file to an llm-eval-hub server')
  .requiredOption('--server <url>', 'Hub server base URL (e.g. http://127.0.0.1:3100)')
  .option('--token <token>', 'Optional Bearer token (defaults to HUB_API_TOKEN env)')
  .option('--metrics-only', 'Strip all sensitive artifacts before upload', false)
  .option('--include-diff', 'Include full git diff patches if present (default: OFF)', false)
  .option('--no-thinking', 'Strip raw thinking traces before upload')
  .action(
    async (
      bundlePath: string,
      opts: { server: string; token?: string; metricsOnly: boolean; includeDiff: boolean; thinking: boolean },
    ) => {
      const parsed = EvalBundleV1Schema.parse(JSON.parse(fs.readFileSync(bundlePath, 'utf8')));
      const filtered = applyUploadPolicy(parsed, {
        metricsOnly: opts.metricsOnly,
        includeDiff: opts.includeDiff,
        thinking: opts.thinking,
      });
      const result = await pushBundleToServer(filtered, opts.server, opts.token ?? process.env.HUB_API_TOKEN);
      console.log('Pushed successfully:', JSON.stringify(result, null, 2));
    },
  );

program
  .command('import-html <htmlPath>')
  .description('Import a legacy standalone HTML benchmark report')
  .option('--out <file>', 'Write converted EvalBundle JSON to file')
  .option('--push', 'Push directly to Hub server', false)
  .option('--server <url>', 'Hub server base URL (when --push is set)')
  .option('--token <token>', 'Optional Bearer token')
  .option('--include-diff', 'Include raw git diff patches (default: OFF)', false)
  .option('--no-thinking', 'Exclude thinking traces')
  .option('--metrics-only', 'Import metrics layer only', false)
  .action(
    async (
      htmlPath: string,
      opts: {
        out?: string;
        push: boolean;
        server?: string;
        token?: string;
        includeDiff: boolean;
        thinking: boolean;
        metricsOnly: boolean;
      },
    ) => {
      const html = fs.readFileSync(htmlPath, 'utf8');
      const bundle = EvalBundleV1Schema.parse(
        parseLegacyBenchmarkHtml(html, {
          includeDiffPatch: opts.includeDiff,
          includeThinking: opts.thinking,
          metricsOnly: opts.metricsOnly,
        }),
      );
      if (opts.out) {
        fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
        fs.writeFileSync(opts.out, JSON.stringify(bundle, null, 2));
        console.log(`Exported EvalBundle to ${opts.out} (${bundle.runs.length} runs)`);
      }
      if (opts.push) {
        if (!opts.server) throw new Error('--server is required when using --push');
        const res = await pushBundleToServer(bundle, opts.server, opts.token ?? process.env.HUB_API_TOKEN);
        console.log('Imported & pushed:', JSON.stringify(res, null, 2));
      }
      if (!opts.out && !opts.push) {
        console.log(`Parsed legacy report: "${bundle.experiment.title}" (${bundle.runs.length} runs)`);
      }
    },
  );

const taxonomy = program.command('taxonomy').description('Manage local taxonomy cache');
taxonomy
  .command('sync')
  .description('Sync canonical domains & rubrics from Hub server')
  .requiredOption('--server <url>', 'Hub server URL')
  .option('--out <file>', 'Output JSON path', './taxonomy-cache.json')
  .action(async (opts: { server: string; out: string }) => {
    const res = await fetch(`${opts.server.replace(/\/+$/, '')}/api/taxonomy/domains`);
    if (!res.ok) throw new Error(`Failed to fetch taxonomy: ${res.status}`);
    const domains = await res.json();
    fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
    fs.writeFileSync(opts.out, JSON.stringify(domains, null, 2));
    console.log(`Synced taxonomy to ${opts.out}`);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error('Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});

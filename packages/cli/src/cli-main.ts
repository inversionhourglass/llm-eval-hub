import fs from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { serve } from '@hono/node-server';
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
import {
  ArtifactStore,
  createApp,
  openHubDatabase,
} from '@llm-eval-hub/server';
import { getAdapter } from './adapters/index.js';
import { collectGitDiff } from './git/diff.js';
import {
  buildJudgePacket,
  unblindAndAssembleBundle,
  type BlindMap,
  type CollectedWorkspace,
  type JudgeResultInput,
} from './blind/judging.js';
import {
  getAppVersion,
  getDefaultDataDir,
  resolveBundledWebDistDir,
} from './local/paths.js';
import {
  ALLOWED_CONFIG_KEYS,
  readHubConfig,
  setHubConfigKey,
  unsetHubConfigKey,
} from './local/config.js';
import {
  getLocalServerStatus,
  openInBrowser,
  readServerLogs,
  startLocalServer,
  stopLocalServer,
} from './local/daemon.js';
import { ingestBundleSmart } from './local/ingest-smart.js';
import { installSkill, type SkillTarget } from './local/skill-installer.js';
import { runDoctor } from './local/doctor.js';
import { checkAndUpdate } from './local/updater.js';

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

const program = new Command();
program
  .name('eval-hub')
  .description('Self-hosted evaluation hub and CLI for benchmarking LLMs, thinking effort, and AI Agent harnesses')
  .version(getAppVersion());

// --- Local Hub Lifecycle ---
program
  .command('serve')
  .description('Run the local Hub server in the foreground')
  .option('--port <port>', 'Port to listen on')
  .option('--host <host>', 'Host to bind to (use 0.0.0.0 for LAN)')
  .option('--data-dir <dir>', 'Data directory (hub.db + artifacts/)')
  .option('--token <token>', 'Optional Bearer token for mutating API routes')
  .option('--open', 'Open browser automatically', false)
  .action(async (opts: { port?: string; host?: string; dataDir?: string; token?: string; open: boolean }) => {
    const cfg = readHubConfig();
    const port = opts.port ? Number(opts.port) : (cfg.port ?? 3100);
    const hostname = opts.host ?? cfg.host ?? '127.0.0.1';
    const dataDir = path.resolve(opts.dataDir ?? cfg.dataDir ?? getDefaultDataDir());
    const apiToken = opts.token ?? process.env.HUB_API_TOKEN ?? cfg.token;
    const webDistDir = resolveBundledWebDistDir();
    const version = getAppVersion();

    const db = openHubDatabase(dataDir);
    const artifactStore = new ArtifactStore(dataDir);
    const app = createApp({ db, artifactStore, apiToken, webDistDir, version });

    serve({ fetch: app.fetch, port, hostname }, (info) => {
      const browseHost = hostname === '0.0.0.0' || hostname === '::' ? '127.0.0.1' : hostname;
      const url = `http://${browseHost}:${info.port}`;
      console.log(`[eval-hub] v${version} listening on http://${hostname}:${info.port} (dataDir=${dataDir})`);
      if (opts.open) openInBrowser(url);
    });

    const shutdown = () => {
      db.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

program
  .command('start')
  .description('Start the local Hub server in the background')
  .option('--port <port>', 'Port to listen on')
  .option('--host <host>', 'Host to bind to (default 127.0.0.1; use 0.0.0.0 for LAN)')
  .option('--data-dir <dir>', 'Data directory')
  .option('--token <token>', 'Optional Bearer token for mutating routes')
  .action(async (opts: { port?: string; host?: string; dataDir?: string; token?: string }) => {
    const state = await startLocalServer({
      port: opts.port ? Number(opts.port) : undefined,
      host: opts.host,
      dataDir: opts.dataDir,
      token: opts.token,
    });
    console.log(`Local Hub running at ${state.url} (pid=${state.pid}, v${state.version}, dataDir=${state.dataDir})`);
  });

program
  .command('stop')
  .description('Stop the background local Hub server (preserves all data)')
  .action(async () => {
    const res = await stopLocalServer();
    if (res.stopped) {
      console.log(`Stopped local Hub server (pid=${res.pid}). Data preserved.`);
    } else {
      console.log('Local Hub server is not running.');
    }
  });

program
  .command('restart')
  .description('Restart the background local Hub server')
  .action(async () => {
    const prev = (await getLocalServerStatus()).state;
    await stopLocalServer();
    const state = await startLocalServer(
      prev ? { port: prev.port, host: prev.host, dataDir: prev.dataDir } : {},
    );
    console.log(`Restarted local Hub at ${state.url} (pid=${state.pid}, v${state.version})`);
  });

program
  .command('status')
  .description('Show status of the local Hub server')
  .action(async () => {
    const status = await getLocalServerStatus();
    if (!status.running || !status.state) {
      console.log('Local Hub is stopped.');
      return;
    }
    console.log(
      `Local Hub is ${status.healthy ? 'healthy' : 'running (unhealthy)'}: ${status.state.url} (pid=${status.state.pid}, v${status.remoteVersion ?? status.state.version}, dataDir=${status.state.dataDir})`,
    );
  });

program
  .command('logs')
  .description('Print recent local Hub server logs')
  .option('-n, --lines <n>', 'Number of lines to show', '80')
  .action((opts: { lines: string }) => {
    const out = readServerLogs(Number(opts.lines) || 80);
    if (!out.trim()) {
      console.log('No server logs yet.');
      return;
    }
    console.log(out);
  });

program
  .command('open')
  .description('Open Hub dashboard in browser (auto-starts local Hub if needed)')
  .option('--local', 'Force opening the local Hub even if a remote server is configured', false)
  .option('--port <port>', 'Port when starting local Hub')
  .action(async (opts: { local: boolean; port?: string }) => {
    const cfg = readHubConfig();
    if (!opts.local && cfg.server) {
      console.log(`Opening configured Hub: ${cfg.server}`);
      openInBrowser(cfg.server);
      return;
    }
    const state = await startLocalServer({
      port: opts.port ? Number(opts.port) : undefined,
    });
    console.log(`Opening local Hub: ${state.url}`);
    openInBrowser(state.url);
  });

// --- Config ---
const configCmd = program
  .command('config')
  .description(`Manage local CLI config (${ALLOWED_CONFIG_KEYS.join(', ')})`);

configCmd
  .command('list')
  .action(() => {
    console.log(JSON.stringify(readHubConfig(), null, 2));
  });

configCmd
  .command('get <key>')
  .action((key: string) => {
    const cfg = readHubConfig() as Record<string, unknown>;
    console.log(cfg[key] ?? '');
  });

configCmd
  .command('set <key> <value>')
  .action((key: string, value: string) => {
    const next = setHubConfigKey(key, value);
    console.log(`Updated ${key}:`, JSON.stringify(next, null, 2));
  });

configCmd
  .command('unset <key>')
  .action((key: string) => {
    const next = unsetHubConfigKey(key);
    console.log(`Removed ${key}:`, JSON.stringify(next, null, 2));
  });

// --- Skill Installer, Doctor, Update ---
program
  .command('install-skill')
  .description('Install bundled eval-benchmark Skill into local Agent skill directories')
  .option('--target <target>', 'auto | agents | gemini | claude | all | custom', 'auto')
  .option('--dir <path>', 'Custom destination directory (when --target custom)')
  .option('--mode <mode>', 'copy | link', 'copy')
  .action((opts: { target: SkillTarget; dir?: string; mode: 'copy' | 'link' }) => {
    const res = installSkill({
      target: opts.target,
      dir: opts.dir,
      mode: opts.mode,
    });
    console.log(`Installed eval-benchmark skill (${res.mode}) from ${res.source}:`);
    for (const p of res.installed) console.log(`  - ${p}`);
  });

program
  .command('doctor')
  .description('Inspect Node version, Hub status, detected agents, and installed skills')
  .action(async () => {
    const report = await runDoctor();
    console.log(`llm-eval-hub CLI: v${report.cliVersion}`);
    console.log(`Node.js:          v${report.nodeVersion} (${report.nodeOk ? 'OK' : 'UNSUPPORTED - need >= 22.5'})`);
    console.log(`Hub home:         ${report.hubHome}`);
    console.log(`Local data dir:   ${report.dataDir}`);
    console.log(`Bundled web UI:   ${report.bundledWebReady ? 'ready' : 'missing'}`);
    console.log(
      `Local server:     ${report.localServer.running ? `${report.localServer.healthy ? 'healthy' : 'unhealthy'} at ${report.localServer.url} (pid=${report.localServer.pid})` : 'stopped'}`,
    );
    if (report.remoteServer.configured) {
      console.log(
        `Remote server:    ${report.remoteServer.url} (${report.remoteServer.reachable ? `reachable v${report.remoteServer.version}` : 'unreachable'}${report.remoteServer.majorMismatch ? ' [MAJOR MISMATCH]' : ''})`,
      );
    } else {
      console.log('Remote server:    not configured (local-first mode)');
    }
    console.log('Detected agent logs:');
    for (const a of report.detectedAgents) {
      console.log(`  - ${a.harness.padEnd(12)} ${a.exists ? '[FOUND]' : '[missing]'} ${a.logPath}`);
    }
    console.log(
      `Installed skills: ${report.installedSkills.length > 0 ? report.installedSkills.join(', ') : '(none - run "eval-hub install-skill")'}`,
    );
  });

program
  .command('update')
  .description('Check for and install the latest llm-eval-hub CLI version from npm')
  .option('--check', 'Only check for updates without installing', false)
  .option('--manager <mgr>', 'Package manager to use (npm | pnpm)', 'npm')
  .action(async (opts: { check: boolean; manager: 'npm' | 'pnpm' }) => {
    const res = await checkAndUpdate({ checkOnly: opts.check, manager: opts.manager });
    console.log(res.message);
    if (res.status === 'error') process.exit(1);
  });

// --- Benchmark Collection & Judging Commands ---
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
  .description('Push an EvalBundle to remote Hub, running local Hub, or directly into local dataDir')
  .option('--server <url>', 'Hub server base URL (optional; defaults to config/local Hub)')
  .option('--token <token>', 'Optional Bearer token (defaults to HUB_API_TOKEN / config)')
  .option('--data-dir <dir>', 'Override local dataDir when writing directly')
  .option('--metrics-only', 'Strip all sensitive artifacts before upload', false)
  .option('--include-diff', 'Include full git diff patches if present (default: OFF)', false)
  .option('--no-thinking', 'Strip raw thinking traces before upload')
  .action(
    async (
      bundlePath: string,
      opts: { server?: string; token?: string; dataDir?: string; metricsOnly: boolean; includeDiff: boolean; thinking: boolean },
    ) => {
      const parsed = EvalBundleV1Schema.parse(JSON.parse(fs.readFileSync(bundlePath, 'utf8')));
      const filtered = applyUploadPolicy(parsed, {
        metricsOnly: opts.metricsOnly,
        includeDiff: opts.includeDiff,
        thinking: opts.thinking,
      });
      const out = await ingestBundleSmart(filtered, {
        server: opts.server,
        token: opts.token,
        dataDir: opts.dataDir,
      });
      console.log(`Saved via ${out.mode} (${out.target}):`, JSON.stringify(out.result, null, 2));
      if (out.mode === 'local-direct') {
        console.log('Run "eval-hub open" to view the dashboard.');
      }
    },
  );

program
  .command('import-html <htmlPath>')
  .description('Import a legacy standalone HTML benchmark report')
  .option('--out <file>', 'Write converted EvalBundle JSON to file')
  .option('--push', 'Ingest into Hub (remote, running local Hub, or direct local dataDir)', false)
  .option('--server <url>', 'Hub server base URL (optional when --push is set)')
  .option('--token <token>', 'Optional Bearer token')
  .option('--data-dir <dir>', 'Override local dataDir when writing directly')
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
        dataDir?: string;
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
        const out = await ingestBundleSmart(bundle, {
          server: opts.server,
          token: opts.token,
          dataDir: opts.dataDir,
        });
        console.log(`Imported via ${out.mode} (${out.target}):`, JSON.stringify(out.result, null, 2));
        if (out.mode === 'local-direct') {
          console.log('Run "eval-hub open" to view the dashboard.');
        }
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
  .option('--server <url>', 'Hub server URL (defaults to config.server)')
  .option('--out <file>', 'Output JSON path', './taxonomy-cache.json')
  .action(async (opts: { server?: string; out: string }) => {
    const server = opts.server ?? readHubConfig().server;
    if (!server) throw new Error('--server is required (or run "eval-hub config set server <url>")');
    const res = await fetch(`${server.replace(/\/+$/, '')}/api/taxonomy/domains`);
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

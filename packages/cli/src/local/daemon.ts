import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  getAppVersion,
  getDefaultDataDir,
  getLogPath,
  getRuntimePath,
  resolveBundledWebDistDir,
  resolveServerRunnerPath,
} from './paths.js';
import { readHubConfig } from './config.js';

export interface RuntimeState {
  pid: number;
  port: number;
  host: string;
  url: string;
  dataDir: string;
  startedAt: string;
  version: string;
}

export interface HealthResult {
  ok: boolean;
  version?: string;
}

export interface LocalServerStatus {
  running: boolean;
  healthy: boolean;
  state: RuntimeState | null;
  remoteVersion?: string;
}

export interface StartServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  token?: string;
}

export function readRuntimeState(): RuntimeState | null {
  const rtPath = getRuntimePath();
  if (!fs.existsSync(rtPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(rtPath, 'utf8')) as RuntimeState;
  } catch {
    return null;
  }
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export async function checkHealth(url: string, timeoutMs = 2000): Promise<HealthResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/api/health`, {
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { status?: string; version?: string };
    return { ok: data.status === 'ok', version: data.version };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function getLocalServerStatus(): Promise<LocalServerStatus> {
  const state = readRuntimeState();
  if (!state) return { running: false, healthy: false, state: null };
  if (!isPidAlive(state.pid)) {
    try {
      fs.unlinkSync(getRuntimePath());
    } catch {
      // ignore cleanup error
    }
    return { running: false, healthy: false, state: null };
  }
  const health = await checkHealth(state.url, 1500);
  return {
    running: true,
    healthy: health.ok,
    state,
    remoteVersion: health.version,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatBrowseUrl(host: string, port: number): string {
  const browseHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  return `http://${browseHost}:${port}`;
}

export async function startLocalServer(opts: StartServerOptions = {}): Promise<RuntimeState> {
  const existing = await getLocalServerStatus();
  if (existing.running && existing.healthy && existing.state) {
    return existing.state;
  }

  const cfg = readHubConfig();
  const port = opts.port ?? cfg.port ?? 3100;
  const host = opts.host ?? cfg.host ?? '127.0.0.1';
  const dataDir = path.resolve(opts.dataDir ?? cfg.dataDir ?? getDefaultDataDir());
  const token = opts.token ?? cfg.token;
  const webDistDir = resolveBundledWebDistDir();
  const version = getAppVersion();
  const url = formatBrowseUrl(host, port);

  const runnerPath = resolveServerRunnerPath();
  const logPath = getLogPath();
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const logFd = fs.openSync(logPath, 'a');
  const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', runnerPath], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      PORT: String(port),
      HOST: host,
      DATA_DIR: dataDir,
      HUB_API_TOKEN: token ?? '',
      HUB_VERSION: version,
      ...(webDistDir ? { WEB_DIST_DIR: webDistDir } : {}),
    },
  });
  child.unref();
  fs.closeSync(logFd);

  if (!child.pid) {
    throw new Error('Failed to spawn local server process');
  }

  const state: RuntimeState = {
    pid: child.pid,
    port,
    host,
    url,
    dataDir,
    startedAt: new Date().toISOString(),
    version,
  };

  for (let i = 0; i < 75; i += 1) {
    if (!isPidAlive(child.pid)) {
      throw new Error(`Local server exited unexpectedly. Check logs: eval-hub logs`);
    }
    const health = await checkHealth(url, 800);
    if (health.ok) {
      const rtPath = getRuntimePath();
      fs.mkdirSync(path.dirname(rtPath), { recursive: true });
      fs.writeFileSync(rtPath, `${JSON.stringify(state, null, 2)}\n`);
      return state;
    }
    await sleep(200);
  }

  try {
    process.kill(child.pid);
  } catch {
    // ignore
  }
  throw new Error(`Timed out waiting for local server at ${url}. Check logs: eval-hub logs`);
}

export async function stopLocalServer(): Promise<{ stopped: boolean; pid?: number }> {
  const state = readRuntimeState();
  if (!state) return { stopped: false };

  if (isPidAlive(state.pid)) {
    try {
      process.kill(state.pid);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
    }
    for (let i = 0; i < 25; i += 1) {
      if (!isPidAlive(state.pid)) break;
      await sleep(200);
    }
  }

  try {
    fs.unlinkSync(getRuntimePath());
  } catch {
    // ignore
  }
  return { stopped: true, pid: state.pid };
}

export function readServerLogs(lines = 80): string {
  const logPath = getLogPath();
  if (!fs.existsSync(logPath)) return '';
  const content = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
  return content.slice(-Math.max(1, lines)).join('\n');
}

export function openInBrowser(url: string): void {
  const platform = process.platform;
  if (platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.unref();
  } else if (platform === 'darwin') {
    const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    child.unref();
  } else {
    const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    child.unref();
  }
}

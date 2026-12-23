import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

declare const __APP_VERSION__: string | undefined;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function getAppVersion(): string {
  if (typeof __APP_VERSION__ === 'string' && __APP_VERSION__.length > 0) {
    return __APP_VERSION__;
  }
  const candidates = [
    path.resolve(__dirname, '..', 'package.json'),
    path.resolve(__dirname, '../..', 'package.json'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      const pkg = JSON.parse(fs.readFileSync(c, 'utf8')) as { version?: string };
      if (pkg.version) return pkg.version;
    }
  }
  return '0.1.0';
}

export function getHubHome(): string {
  return process.env.EVAL_HUB_HOME
    ? path.resolve(process.env.EVAL_HUB_HOME)
    : path.join(os.homedir(), '.llm-eval-hub');
}

export function getConfigPath(): string {
  return path.join(getHubHome(), 'config.json');
}

export function getRuntimePath(): string {
  return path.join(getHubHome(), 'runtime.json');
}

export function getLogPath(): string {
  return path.join(getHubHome(), 'logs', 'server.log');
}

export function getDefaultDataDir(): string {
  return path.join(getHubHome(), 'data');
}

export function resolveBundledWebDistDir(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../assets/web'),
    path.resolve(__dirname, '../../assets/web'),
    path.resolve(__dirname, '../../../../apps/web/dist'),
    path.resolve(__dirname, '../../../apps/web/dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return undefined;
}

export function resolveBundledSkillDir(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../assets/skills/eval-benchmark'),
    path.resolve(__dirname, '../../assets/skills/eval-benchmark'),
    path.resolve(__dirname, '../../../../skills/eval-benchmark'),
    path.resolve(__dirname, '../../../skills/eval-benchmark'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'SKILL.md'))) {
      return dir;
    }
  }
  return undefined;
}

export function resolveServerRunnerPath(): string {
  const candidates = [
    path.resolve(__dirname, 'server-runner.js'),
    path.resolve(__dirname, '../dist/server-runner.js'),
    path.resolve(__dirname, '../../dist/server-runner.js'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Could not locate built server-runner.js. Run "pnpm build" first.');
}

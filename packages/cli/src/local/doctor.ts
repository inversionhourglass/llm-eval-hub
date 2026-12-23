import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readHubConfig } from './config.js';
import { checkHealth, getLocalServerStatus } from './daemon.js';
import { getAppVersion, getDefaultDataDir, getHubHome, resolveBundledWebDistDir } from './paths.js';

export interface DoctorReport {
  cliVersion: string;
  nodeVersion: string;
  nodeOk: boolean;
  hubHome: string;
  dataDir: string;
  bundledWebReady: boolean;
  localServer: {
    running: boolean;
    healthy: boolean;
    url?: string;
    pid?: number;
    version?: string;
  };
  remoteServer: {
    configured: boolean;
    url?: string;
    reachable?: boolean;
    version?: string;
    majorMismatch?: boolean;
  };
  detectedAgents: Array<{ harness: string; logPath: string; exists: boolean }>;
  installedSkills: string[];
}

function parseMajor(version: string | undefined): number | null {
  if (!version) return null;
  const m = version.match(/^v?(\d+)\./);
  return m ? Number(m[1]) : null;
}

export function isNodeSupported(versionStr = process.versions.node): boolean {
  const parts = versionStr.split('.').map((n) => Number(n));
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  return major > 22 || (major === 22 && minor >= 5);
}

export async function runDoctor(): Promise<DoctorReport> {
  const home = os.homedir();
  const cfg = readHubConfig();
  const cliVersion = getAppVersion();
  const local = await getLocalServerStatus();

  const remoteServer: DoctorReport['remoteServer'] = cfg.server
    ? { configured: true, url: cfg.server }
    : { configured: false };
  if (cfg.server) {
    const h = await checkHealth(cfg.server, 2500);
    remoteServer.reachable = h.ok;
    remoteServer.version = h.version;
    const cm = parseMajor(cliVersion);
    const sm = parseMajor(h.version);
    if (cm !== null && sm !== null && cm !== sm) {
      remoteServer.majorMismatch = true;
    }
  }

  const candidates = [
    { harness: 'pi', logPath: path.join(home, '.pi', 'agent', 'sessions') },
    { harness: 'omp', logPath: path.join(home, '.omp', 'agent', 'sessions') },
    { harness: 'codex', logPath: path.join(home, '.codex', 'sessions') },
    { harness: 'claude-code', logPath: path.join(home, '.claude', 'projects') },
    { harness: 'opencode', logPath: path.join(home, '.local', 'share', 'opencode', 'opencode.db') },
  ];

  const skillCandidates = [
    path.join(home, '.agents', 'skills', 'eval-benchmark', 'SKILL.md'),
    path.join(home, '.gemini', 'config', 'skills', 'eval-benchmark', 'SKILL.md'),
    path.join(home, '.claude', 'skills', 'eval-benchmark', 'SKILL.md'),
  ];

  return {
    cliVersion,
    nodeVersion: process.versions.node,
    nodeOk: isNodeSupported(),
    hubHome: getHubHome(),
    dataDir: path.resolve(cfg.dataDir ?? getDefaultDataDir()),
    bundledWebReady: Boolean(resolveBundledWebDistDir()),
    localServer: {
      running: local.running,
      healthy: local.healthy,
      url: local.state?.url,
      pid: local.state?.pid,
      version: local.remoteVersion ?? local.state?.version,
    },
    remoteServer,
    detectedAgents: candidates.map((c) => ({ ...c, exists: fs.existsSync(c.logPath) })),
    installedSkills: skillCandidates.filter((p) => fs.existsSync(p)).map((p) => path.dirname(p)),
  };
}

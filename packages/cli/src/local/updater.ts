import { spawnSync } from 'node:child_process';
import { getAppVersion } from './paths.js';
import { getLocalServerStatus, restartLocalServerHelper } from './updater-helper.js';

export interface UpdateResult {
  currentVersion: string;
  latestVersion: string | null;
  status: 'up-to-date' | 'update-available' | 'updated' | 'not-published' | 'error';
  message: string;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('-')[0]!.split('.').map(Number);
  const pb = b.split('-')[0]!.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

export async function checkAndUpdate(opts: {
  checkOnly?: boolean;
  manager?: 'npm' | 'pnpm';
} = {}): Promise<UpdateResult> {
  const currentVersion = getAppVersion();
  const manager = opts.manager ?? 'npm';

  let latestVersion: string;
  try {
    const res = await fetch('https://registry.npmjs.org/llm-eval-hub/latest');
    if (res.status === 404) {
      return {
        currentVersion,
        latestVersion: null,
        status: 'not-published',
        message: 'Package "llm-eval-hub" is not yet published on npm. Check GitHub Releases.',
      };
    }
    if (!res.ok) {
      return {
        currentVersion,
        latestVersion: null,
        status: 'error',
        message: `Failed to check npm registry (HTTP ${res.status}).`,
      };
    }
    const data = (await res.json()) as { version?: string };
    if (!data.version) {
      return {
        currentVersion,
        latestVersion: null,
        status: 'error',
        message: 'Invalid response from npm registry.',
      };
    }
    latestVersion = data.version;
  } catch (err) {
    return {
      currentVersion,
      latestVersion: null,
      status: 'error',
      message: `Network error checking updates: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (compareSemver(currentVersion, latestVersion) >= 0) {
    return {
      currentVersion,
      latestVersion,
      status: 'up-to-date',
      message: `Already up to date (v${currentVersion}).`,
    };
  }

  if (opts.checkOnly) {
    return {
      currentVersion,
      latestVersion,
      status: 'update-available',
      message: `Update available: v${currentVersion} -> v${latestVersion}. Run "eval-hub update" to upgrade.`,
    };
  }

  const args =
    manager === 'pnpm'
      ? ['add', '-g', `llm-eval-hub@${latestVersion}`]
      : ['install', '-g', `llm-eval-hub@${latestVersion}`];
  const proc = spawnSync(manager, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (proc.status !== 0) {
    return {
      currentVersion,
      latestVersion,
      status: 'error',
      message: `${manager} upgrade exited with code ${proc.status}.`,
    };
  }

  const status = await getLocalServerStatus();
  if (status.running) {
    await restartLocalServerHelper();
  }

  return {
    currentVersion,
    latestVersion,
    status: 'updated',
    message: `Updated llm-eval-hub from v${currentVersion} to v${latestVersion}.`,
  };
}

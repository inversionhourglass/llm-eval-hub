import path from 'node:path';
import zlib from 'node:zlib';
import type { EvalBundleV1 } from '@llm-eval-hub/schema';
import { ArtifactStore, ingestEvalBundle, openHubDatabase } from '@llm-eval-hub/server';
import { readHubConfig } from './config.js';
import { checkHealth, getLocalServerStatus } from './daemon.js';
import { getAppVersion, getDefaultDataDir } from './paths.js';

function warnIfMajorMismatch(serverVersion: string | undefined): void {
  if (!serverVersion) return;
  const cliMajor = getAppVersion().split('.')[0];
  const srvMajor = serverVersion.split('.')[0];
  if (cliMajor && srvMajor && cliMajor !== srvMajor) {
    console.warn(
      `Warning: CLI v${getAppVersion()} major version differs from Hub server v${serverVersion}. Consider upgrading both.`,
    );
  }
}

export async function pushBundleToServer(
  bundle: EvalBundleV1,
  serverUrl: string,
  token?: string,
): Promise<unknown> {
  const base = serverUrl.replace(/\/+$/, '');
  const health = await checkHealth(base, 2000);
  if (health.ok) warnIfMajorMismatch(health.version);

  const url = `${base}/api/ingest`;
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

export async function ingestBundleSmart(
  bundle: EvalBundleV1,
  opts: { server?: string; token?: string; dataDir?: string },
): Promise<{ mode: 'remote-http' | 'local-http' | 'local-direct'; target: string; result: unknown }> {
  const cfg = readHubConfig();
  const explicitServer = opts.server ?? cfg.server;
  const token = opts.token ?? process.env.HUB_API_TOKEN ?? cfg.token;

  if (explicitServer) {
    const result = await pushBundleToServer(bundle, explicitServer, token);
    return { mode: 'remote-http', target: explicitServer, result };
  }

  const localStatus = await getLocalServerStatus();
  if (localStatus.running && localStatus.healthy && localStatus.state) {
    const result = await pushBundleToServer(bundle, localStatus.state.url, token);
    return { mode: 'local-http', target: localStatus.state.url, result };
  }

  // Zero-daemon direct local ingest into ~/.llm-eval-hub/data
  const dataDir = path.resolve(opts.dataDir ?? cfg.dataDir ?? getDefaultDataDir());
  const db = openHubDatabase(dataDir);
  try {
    const artifactStore = new ArtifactStore(dataDir);
    const result = ingestEvalBundle(db, artifactStore, bundle);
    return { mode: 'local-direct', target: dataDir, result };
  } finally {
    db.close();
  }
}

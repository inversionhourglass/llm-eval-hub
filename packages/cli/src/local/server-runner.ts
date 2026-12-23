import path from 'node:path';
import { serve } from '@hono/node-server';
import { ArtifactStore, createApp, openHubDatabase } from '@llm-eval-hub/server';
import { getAppVersion, getDefaultDataDir, resolveBundledWebDistDir } from './paths.js';

const port = Number(process.env.PORT ?? 3100);
const hostname = process.env.HOST ?? '127.0.0.1';
const dataDir = path.resolve(process.env.DATA_DIR ?? getDefaultDataDir());
const apiToken = process.env.HUB_API_TOKEN || undefined;
const webDistDir = process.env.WEB_DIST_DIR
  ? path.resolve(process.env.WEB_DIST_DIR)
  : resolveBundledWebDistDir();
const version = process.env.HUB_VERSION ?? getAppVersion();

const db = openHubDatabase(dataDir);
const artifactStore = new ArtifactStore(dataDir);
const app = createApp({ db, artifactStore, apiToken, webDistDir, version });

serve(
  {
    fetch: app.fetch,
    port,
    hostname,
  },
  (info) => {
    console.log(
      `[eval-hub] server v${version} listening on http://${hostname}:${info.port} (dataDir=${dataDir})`,
    );
  },
);

const shutdown = () => {
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

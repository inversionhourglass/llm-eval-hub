import path from 'node:path';
import { serve } from '@hono/node-server';
import { openHubDatabase } from './db/database.js';
import { ArtifactStore } from './storage/artifact-store.js';
import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 3100);
const hostname = process.env.HOST ?? '0.0.0.0';
const dataDir = path.resolve(process.env.DATA_DIR ?? './data');
const apiToken = process.env.HUB_API_TOKEN || undefined;
const webDistDir = process.env.WEB_DIST_DIR
  ? path.resolve(process.env.WEB_DIST_DIR)
  : path.resolve(process.cwd(), '../web/dist');

const db = openHubDatabase(dataDir);
const artifactStore = new ArtifactStore(dataDir);
const app = createApp({ db, artifactStore, apiToken, webDistDir });

serve(
  {
    fetch: app.fetch,
    port,
    hostname,
  },
  (info) => {
    console.log(`[llm-eval-hub] listening on http://${hostname}:${info.port} (dataDir=${dataDir})`);
  },
);

const shutdown = () => {
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

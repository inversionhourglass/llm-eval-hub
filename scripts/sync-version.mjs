#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const nextVersion = process.argv[2];
if (!nextVersion || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(nextVersion)) {
  console.error('Usage: node scripts/sync-version.mjs <semver> (e.g. 0.2.0)');
  process.exit(1);
}

const targets = [
  'package.json',
  'packages/schema/package.json',
  'packages/cli/package.json',
  'apps/server/package.json',
  'apps/web/package.json',
];

for (const rel of targets) {
  const full = path.join(rootDir, rel);
  const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
  const prev = pkg.version ?? '(none)';
  pkg.version = nextVersion;
  fs.writeFileSync(full, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`${rel}: ${prev} -> ${nextVersion}`);
}

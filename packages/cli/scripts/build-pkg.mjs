import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(cliDir, '../..');
const distDir = path.join(cliDir, 'dist');
const assetsDir = path.join(cliDir, 'assets');

const pkg = JSON.parse(fs.readFileSync(path.join(cliDir, 'package.json'), 'utf8'));

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });
fs.rmSync(assetsDir, { recursive: true, force: true });

const commonExternal = ['commander', 'hono', '@hono/node-server', 'zod', 'node:*'];
const define = {
  __APP_VERSION__: JSON.stringify(pkg.version),
};

// 1. Entry shim with friendly Node >= 22.5.0 check before loading sqlite-dependent modules
await esbuild.build({
  entryPoints: [path.join(cliDir, 'src/bin.ts')],
  outfile: path.join(distDir, 'bin.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['./cli-main.js', 'node:*'],
  banner: { js: '#!/usr/bin/env node' },
  define,
});

// 2. Main CLI bundle (inlines @llm-eval-hub/schema & @llm-eval-hub/server)
await esbuild.build({
  entryPoints: [path.join(cliDir, 'src/cli-main.ts')],
  outfile: path.join(distDir, 'cli-main.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: commonExternal,
  define,
});

// 3. Standalone detached server runner
await esbuild.build({
  entryPoints: [path.join(cliDir, 'src/local/server-runner.ts')],
  outfile: path.join(distDir, 'server-runner.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: commonExternal,
  define,
});

// Make CLI executable on POSIX systems
try {
  fs.chmodSync(path.join(distDir, 'bin.js'), 0o755);
} catch {
  // Windows chmod is a no-op
}

// Copy bundled web assets when built
const webDist = path.join(rootDir, 'apps/web/dist');
if (fs.existsSync(webDist)) {
  fs.cpSync(webDist, path.join(assetsDir, 'web'), { recursive: true });
} else {
  console.warn('[build-pkg] apps/web/dist not found; skipping bundled web assets');
}

// Copy bundled eval-benchmark skill
const skillSrc = path.join(rootDir, 'skills/eval-benchmark');
if (fs.existsSync(skillSrc)) {
  fs.cpSync(skillSrc, path.join(assetsDir, 'skills/eval-benchmark'), { recursive: true });
}

// Copy README & LICENSE for npm tarball completeness
for (const file of ['README.md', 'LICENSE']) {
  const src = path.join(rootDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(cliDir, file));
  }
}

console.log(`[build-pkg] Built llm-eval-hub@${pkg.version} into dist/ and assets/`);

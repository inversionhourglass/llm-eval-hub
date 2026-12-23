import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveBundledSkillDir } from './paths.js';

export type SkillTarget = 'auto' | 'agents' | 'gemini' | 'claude' | 'all' | 'custom';

export interface InstallSkillOptions {
  target?: SkillTarget;
  dir?: string;
  mode?: 'copy' | 'link';
}

export function detectSkillTargetDirs(target: SkillTarget = 'auto', customDir?: string): string[] {
  const home = os.homedir();
  const agentsDir = path.join(home, '.agents', 'skills', 'eval-benchmark');
  const geminiRoot = path.join(home, '.gemini', 'config');
  const geminiDir = path.join(geminiRoot, 'skills', 'eval-benchmark');
  const claudeRoot = path.join(home, '.claude');
  const claudeDir = path.join(claudeRoot, 'skills', 'eval-benchmark');

  switch (target) {
    case 'agents':
      return [agentsDir];
    case 'gemini':
      return [geminiDir];
    case 'claude':
      return [claudeDir];
    case 'all':
      return [agentsDir, geminiDir, claudeDir];
    case 'custom': {
      if (!customDir) throw new Error('--dir is required when --target custom is specified');
      return [path.resolve(customDir)];
    }
    case 'auto':
    default: {
      const dirs = [agentsDir];
      if (fs.existsSync(geminiRoot)) dirs.push(geminiDir);
      if (fs.existsSync(claudeRoot)) dirs.push(claudeDir);
      return dirs;
    }
  }
}

export function installSkill(opts: InstallSkillOptions = {}): {
  source: string;
  installed: string[];
  mode: 'copy' | 'link';
} {
  const source = resolveBundledSkillDir();
  if (!source) {
    throw new Error('Bundled eval-benchmark skill directory not found.');
  }
  const mode = opts.mode ?? 'copy';
  const destinations = detectSkillTargetDirs(opts.target ?? 'auto', opts.dir);
  const installed: string[] = [];

  for (const dest of destinations) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest) || fs.lstatSync(dest, { throwIfNoEntry: false })) {
      fs.rmSync(dest, { recursive: true, force: true });
    }
    if (mode === 'link') {
      fs.symlinkSync(source, dest, process.platform === 'win32' ? 'junction' : 'dir');
    } else {
      fs.cpSync(source, dest, { recursive: true });
    }
    installed.push(dest);
  }

  return { source, installed, mode };
}

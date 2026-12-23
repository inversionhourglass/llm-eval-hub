import { execFileSync } from 'node:child_process';
import type { DiffFileStat } from '@llm-eval-hub/schema';

export interface GitDiffInfo {
  commitSha?: string;
  filesChanged: number;
  additions: number;
  deletions: number;
  diffSummary: DiffFileStat[];
  diffPatch?: string;
}

export function collectGitDiff(
  worktreePath: string,
  baseCommit: string,
  options: { includePatch?: boolean } = {},
): GitDiffInfo {
  const commitSha = execFileSync('git', ['-C', worktreePath, 'rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
  }).trim();

  const numstat = execFileSync('git', ['-C', worktreePath, 'diff', '--numstat', baseCommit, 'HEAD'], {
    encoding: 'utf8',
  });

  const diffSummary: DiffFileStat[] = [];
  let additions = 0;
  let deletions = 0;

  for (const line of numstat.split(/\r?\n/).filter(Boolean)) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const add = parts[0] === '-' ? 0 : Number(parts[0]);
    const del = parts[1] === '-' ? 0 : Number(parts[1]);
    const filePath = parts.slice(2).join('\t');
    additions += Number.isFinite(add) ? add : 0;
    deletions += Number.isFinite(del) ? del : 0;
    diffSummary.push({
      path: filePath,
      additions: Number.isFinite(add) ? add : 0,
      deletions: Number.isFinite(del) ? del : 0,
    });
  }

  let diffPatch: string | undefined;
  if (options.includePatch) {
    diffPatch = execFileSync('git', ['-C', worktreePath, 'diff', baseCommit, 'HEAD'], {
      encoding: 'utf8',
      maxBuffer: 25 * 1024 * 1024,
    });
  }

  return {
    commitSha,
    filesChanged: diffSummary.length,
    additions,
    deletions,
    diffSummary,
    diffPatch,
  };
}

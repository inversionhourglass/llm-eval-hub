import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {
  AttachmentMeta,
  DiffFileStat,
  RunArtifactFlags,
  RunArtifacts,
  ThinkingTurn,
} from '@llm-eval-hub/schema';

const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

function assertSafeSegment(segment: string, label: string): void {
  if (!SAFE_SEGMENT.test(segment) || segment.includes('..')) {
    throw new Error(`Invalid path segment for ${label}: ${segment}`);
  }
}

export class ArtifactStore {
  private readonly rootDir: string;

  constructor(dataDir: string) {
    this.rootDir = path.join(dataDir, 'artifacts');
  }

  private expDir(experimentId: string): string {
    assertSafeSegment(experimentId, 'experimentId');
    return path.join(this.rootDir, experimentId);
  }

  private runDir(experimentId: string, runKey: string): string {
    assertSafeSegment(runKey, 'runKey');
    return path.join(this.expDir(experimentId), 'runs', runKey);
  }

  private writeGz(filePath: string, content: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, zlib.gzipSync(Buffer.from(content, 'utf8')));
  }

  private readGz(filePath: string): string | null {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath);
    return zlib.gunzipSync(raw).toString('utf8');
  }

  writePrompt(experimentId: string, rawPrompt: string): void {
    this.writeGz(path.join(this.expDir(experimentId), 'prompt.txt.gz'), rawPrompt);
  }

  readPrompt(experimentId: string): string | null {
    return this.readGz(path.join(this.expDir(experimentId), 'prompt.txt.gz'));
  }

  writeRunArtifacts(
    experimentId: string,
    runKey: string,
    artifacts: RunArtifacts,
    policy: { acceptThinking: boolean; acceptDiffPatch: boolean; hasPrompt: boolean },
  ): RunArtifactFlags {
    const dir = this.runDir(experimentId, runKey);
    const flags: RunArtifactFlags = {
      hasThinking: false,
      hasDiffSummary: false,
      hasDiffPatch: false,
      hasPrompt: policy.hasPrompt,
      attachmentCount: 0,
    };

    if (policy.acceptThinking && artifacts.thinkingTurns && artifacts.thinkingTurns.length > 0) {
      this.writeGz(path.join(dir, 'thinking.json.gz'), JSON.stringify(artifacts.thinkingTurns));
      flags.hasThinking = true;
    }

    if (artifacts.diffSummary && artifacts.diffSummary.length > 0) {
      this.writeGz(path.join(dir, 'diff-summary.json.gz'), JSON.stringify(artifacts.diffSummary));
      flags.hasDiffSummary = true;
    }

    if (policy.acceptDiffPatch && artifacts.diffPatch && artifacts.diffPatch.trim().length > 0) {
      this.writeGz(path.join(dir, 'diff.patch.gz'), artifacts.diffPatch);
      flags.hasDiffPatch = true;
    }

    if (artifacts.attachments && artifacts.attachments.length > 0) {
      this.writeGz(path.join(dir, 'attachments.json.gz'), JSON.stringify(artifacts.attachments));
      flags.attachmentCount = artifacts.attachments.length;
    }

    return flags;
  }

  readThinking(experimentId: string, runKey: string): ThinkingTurn[] | null {
    const raw = this.readGz(path.join(this.runDir(experimentId, runKey), 'thinking.json.gz'));
    return raw ? (JSON.parse(raw) as ThinkingTurn[]) : null;
  }

  readDiffSummary(experimentId: string, runKey: string): DiffFileStat[] | null {
    const raw = this.readGz(path.join(this.runDir(experimentId, runKey), 'diff-summary.json.gz'));
    return raw ? (JSON.parse(raw) as DiffFileStat[]) : null;
  }

  readDiffPatch(experimentId: string, runKey: string): string | null {
    return this.readGz(path.join(this.runDir(experimentId, runKey), 'diff.patch.gz'));
  }

  readAttachments(experimentId: string, runKey: string): AttachmentMeta[] | null {
    const raw = this.readGz(path.join(this.runDir(experimentId, runKey), 'attachments.json.gz'));
    return raw ? (JSON.parse(raw) as AttachmentMeta[]) : null;
  }

  purgeExperiment(experimentId: string): void {
    const dir = this.expDir(experimentId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

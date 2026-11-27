import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeFilePairs } from '../core/analyzer.js';
import {
  collectGitFilePairs,
  findRepoRoot,
  listAvailableGitBaselines,
} from '../core/git.js';
import { buildRawFileDiff } from '../core/intra-diff.js';
import { normalizePath } from '../core/parser/registry.js';
import type {
  BaselineInfo,
  DiffSession,
  FileDiffPair,
  PresentDiffInput,
  RawFileDiff,
  ReviewState,
  SnapshotMeta,
} from '../core/types.js';
import { DEMO_REGISTRY, loadDemoScenario, type DemoId } from './demo-loader.js';
import { DiskPersistenceStore } from './persistence.js';

export class SessionService {
  readonly store: DiskPersistenceStore;
  private readonly lastInputBySession = new Map<string, PresentDiffInput>();

  constructor(dataDir?: string) {
    this.store = new DiskPersistenceStore(dataDir);
  }

  async resolveUiHtml(): Promise<string> {
    const envPath = process.env.AGENTIC_DIFF_APP_HTML;
    const here = path.dirname(fileURLToPath(import.meta.url));
    const defaultPath = path.resolve(here, '..', '..', 'dist', 'ui', 'index.html');
    const targetPath = envPath ? path.resolve(envPath) : defaultPath;

    try {
      return await fs.readFile(targetPath, 'utf8');
    } catch {
      return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>AgenticDiffChecker — Build Required</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px;color:#e5e7eb;background:#111827;">
  <h2>AgenticDiffChecker UI bundle not found</h2>
  <p>Expected bundled single-file HTML at <code>${targetPath}</code>.</p>
  <p>Run <code>npm run build:ui</code> in the AgenticDiffChecker repository and reopen this view.</p>
</body>
</html>`;
    }
  }

  async createSnapshot(
    repoPath?: string,
    files?: string[],
    label?: string
  ): Promise<SnapshotMeta> {
    const repoRoot = await findRepoRoot(repoPath ?? process.cwd());
    return this.store.createSnapshot(repoRoot, files, label);
  }

  async analyzeRepository(
    input: PresentDiffInput = {},
    reanalyzeOpts?: {
      prevBaseline?: BaselineInfo;
      pruneUnmatchedDecisions?: boolean;
    }
  ): Promise<{
    session: DiffSession;
    filePairs: FileDiffPair[];
  }> {
    const repoRoot = await findRepoRoot(input.repoPath ?? process.cwd());
    const [gitBaselines, snapshots] = await Promise.all([
      listAvailableGitBaselines(repoRoot),
      this.store.listSnapshots(repoRoot),
    ]);

    const snapshotBaselines: BaselineInfo[] = snapshots.map((s) => ({
      kind: 'snapshot',
      snapshotId: s.snapshotId,
      label: `Snapshot: ${s.label ?? s.snapshotId} (${s.fileCount} files)`,
      createdAt: s.createdAt,
    }));
    const availableBaselines: BaselineInfo[] = [...gitBaselines, ...snapshotBaselines];

    let filePairs: FileDiffPair[];
    let baseline: BaselineInfo;

    if (input.snapshotId) {
      const hintFiles = [
        ...(input.decisions?.flatMap((d) => d.files ?? []) ?? []),
        ...(input.correspondences?.flatMap((c) => [
          ...c.from.map((f) => f.file),
          ...c.to.map((t) => t.file),
        ]) ?? []),
      ];
      const snapResult = await this.store.collectSnapshotFilePairs(
        repoRoot,
        input.snapshotId,
        hintFiles
      );
      if (!snapResult) {
        throw new Error(`Snapshot "${input.snapshotId}" not found for repository ${repoRoot}.`);
      }
      filePairs = snapResult.pairs;
      baseline = {
        kind: 'snapshot',
        snapshotId: snapResult.meta.snapshotId,
        label: `Snapshot: ${snapResult.meta.label ?? snapResult.meta.snapshotId}`,
        createdAt: snapResult.meta.createdAt,
      };
    } else {
      const gitResult = await collectGitFilePairs(repoRoot, input.baseline ?? 'HEAD');
      filePairs = gitResult.pairs;
      baseline = gitResult.baseline;
    }

    const prevBaseline = reanalyzeOpts?.prevBaseline;
    const baselineCommitChanged = Boolean(
      prevBaseline?.kind === 'git' &&
        baseline.kind === 'git' &&
        prevBaseline.commitShort &&
        baseline.commitShort &&
        prevBaseline.commitShort !== baseline.commitShort
    );

    const strippedInput: PresentDiffInput = {
      repoPath: input.repoPath,
      baseline: input.baseline,
      snapshotId: input.snapshotId,
    };

    let effectiveInput: PresentDiffInput =
      filePairs.length === 0 || baselineCommitChanged ? strippedInput : input;

    const resolvedBaselines = availableBaselines.length > 0 ? availableBaselines : [baseline];
    let session = await analyzeFilePairs({
      repoRoot,
      baseline,
      availableBaselines: resolvedBaselines,
      filePairs,
      input: effectiveInput,
    });

    if (
      reanalyzeOpts?.pruneUnmatchedDecisions &&
      effectiveInput.decisions &&
      effectiveInput.decisions.length > 0
    ) {
      const keptDecisions = effectiveInput.decisions.filter(
        (_, idx) => (session.decisions[idx]?.correspondenceIds.length ?? 0) > 0
      );
      if (keptDecisions.length !== effectiveInput.decisions.length) {
        const hasMatchedAgentHints = session.correspondences.some((c) => c.source === 'agent');
        effectiveInput =
          keptDecisions.length === 0 && !hasMatchedAgentHints
            ? strippedInput
            : { ...effectiveInput, decisions: keptDecisions };
        session = await analyzeFilePairs({
          sessionId: session.sessionId,
          repoRoot,
          baseline,
          availableBaselines: resolvedBaselines,
          filePairs,
          input: effectiveInput,
        });
      }
    }

    this.lastInputBySession.set(session.sessionId, effectiveInput);
    await this.store.saveSession(session, filePairs);
    return { session, filePairs };
  }

  async createDemoSession(demoId: DemoId = 'ts'): Promise<{ session: DiffSession; filePairs: FileDiffPair[] }> {
    const scenario = await loadDemoScenario(demoId);
    const baseline: BaselineInfo = {
      kind: 'demo',
      demoId: scenario.id,
      label: `Demo: ${scenario.name}`,
    };
    const availableBaselines: BaselineInfo[] = DEMO_REGISTRY.map((d) => ({
      kind: 'demo',
      demoId: d.id,
      label: d.label,
    }));
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline,
      availableBaselines,
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    this.lastInputBySession.set(session.sessionId, scenario.input);
    await this.store.saveSession(session, scenario.filePairs);
    return { session, filePairs: scenario.filePairs };
  }

  async getSession(sessionId?: string): Promise<DiffSession | null> {
    const bundle = await this.store.getSessionBundle(sessionId);
    return bundle?.session ?? null;
  }

  async getRawDiff(sessionId: string, filePath: string): Promise<RawFileDiff | null> {
    const bundle = await this.store.getSessionBundle(sessionId);
    if (!bundle) return null;
    const norm = normalizePath(filePath);
    const pair = bundle.filePairs.find(
      (fp) => normalizePath(fp.path) === norm || (fp.oldPath && normalizePath(fp.oldPath) === norm)
    );
    if (!pair) return null;
    return buildRawFileDiff(pair);
  }

  async saveReviewState(sessionId: string, reviewState: ReviewState): Promise<ReviewState> {
    return this.store.saveReviewState(sessionId, reviewState);
  }

  async reanalyze(params: {
    repoPath?: string;
    baseline?: string;
    snapshotId?: string;
    demoId?: DemoId;
    preserveDecisionsFromSessionId?: string;
  }): Promise<DiffSession> {
    if (params.demoId) {
      const { session } = await this.createDemoSession(params.demoId);
      return session;
    }

    const prevInput = params.preserveDecisionsFromSessionId
      ? this.lastInputBySession.get(params.preserveDecisionsFromSessionId)
      : undefined;

    let prevBaseline: BaselineInfo | undefined;
    if (params.preserveDecisionsFromSessionId) {
      const prev = await this.store.getSessionBundle(params.preserveDecisionsFromSessionId);
      if (prev?.session.baseline.kind === 'demo') {
        const id = (prev.session.baseline.demoId === 'cpp' ? 'cpp' : 'ts') as DemoId;
        const { session } = await this.createDemoSession(id);
        return session;
      }
      prevBaseline = prev?.session.baseline;
    }

    const mergedInput: PresentDiffInput = {
      repoPath: params.repoPath ?? prevInput?.repoPath,
      baseline: params.snapshotId ? undefined : params.baseline ?? prevInput?.baseline ?? 'HEAD',
      snapshotId: params.snapshotId,
      summary: prevInput?.summary,
      decisions: prevInput?.decisions,
      correspondences: prevInput?.correspondences,
      testReport: prevInput?.testReport,
    };

    const { session } = await this.analyzeRepository(mergedInput, {
      prevBaseline,
      pruneUnmatchedDecisions: Boolean(params.preserveDecisionsFromSessionId),
    });
    return session;
  }
}

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  DiffSession,
  FileDiffPair,
  ReviewState,
  SnapshotMeta,
} from '../core/types.js';
import { listDirtyFiles } from '../core/git.js';
import { normalizePath } from '../core/parser/registry.js';

interface StoredSnapshot extends SnapshotMeta {
  contents: Record<string, string | null>;
}

interface StoredSessionBundle {
  session: DiffSession;
  filePairs: FileDiffPair[];
}

export class DiskPersistenceStore {
  private readonly dataDir: string;
  private readonly sessionCache = new Map<string, StoredSessionBundle>();
  private latestSessionId: string | null = null;

  constructor(dataDir?: string) {
    this.dataDir =
      dataDir ??
      process.env.AGENTIC_DIFF_DATA_DIR ??
      path.join(os.tmpdir(), 'agentic-diff-checker-data');
  }

  private get sessionsDir(): string {
    return path.join(this.dataDir, 'sessions');
  }

  private get reviewsDir(): string {
    return path.join(this.dataDir, 'reviews');
  }

  private get snapshotsDir(): string {
    return path.join(this.dataDir, 'snapshots');
  }

  private async ensureDirs(): Promise<void> {
    await Promise.all([
      fs.mkdir(this.sessionsDir, { recursive: true }),
      fs.mkdir(this.reviewsDir, { recursive: true }),
      fs.mkdir(this.snapshotsDir, { recursive: true }),
    ]);
  }

  async createSnapshot(
    repoRoot: string,
    targetFiles?: string[],
    label?: string
  ): Promise<SnapshotMeta> {
    await this.ensureDirs();
    const snapshotId = `snap-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const filesToCapture =
      targetFiles && targetFiles.length > 0
        ? Array.from(new Set(targetFiles.map(normalizePath)))
        : await listDirtyFiles(repoRoot);

    const contents: Record<string, string | null> = {};
    for (const rel of filesToCapture) {
      const fullPath = path.join(repoRoot, rel);
      try {
        const text = await fs.readFile(fullPath, 'utf8');
        contents[rel] = text;
      } catch {
        // File did not exist yet at snapshot time
        contents[rel] = null;
      }
    }

    const stored: StoredSnapshot = {
      snapshotId,
      repoRoot: path.resolve(repoRoot),
      createdAt: new Date().toISOString(),
      label: label?.trim() || `Snapshot ${new Date().toLocaleTimeString()}`,
      fileCount: filesToCapture.length,
      files: filesToCapture,
      contents,
    };

    await fs.writeFile(
      path.join(this.snapshotsDir, `${snapshotId}.json`),
      JSON.stringify(stored, null, 2),
      'utf8'
    );

    const { contents: _c, ...meta } = stored;
    return meta;
  }

  async listSnapshots(repoRoot: string): Promise<SnapshotMeta[]> {
    await this.ensureDirs();
    const resolvedRoot = path.resolve(repoRoot);
    let entries: string[];
    try {
      entries = await fs.readdir(this.snapshotsDir);
    } catch {
      return [];
    }

    const metas: SnapshotMeta[] = [];
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      try {
        const raw = await fs.readFile(path.join(this.snapshotsDir, file), 'utf8');
        const parsed = JSON.parse(raw) as StoredSnapshot;
        if (path.resolve(parsed.repoRoot) === resolvedRoot) {
          const { contents: _c, ...meta } = parsed;
          metas.push(meta);
        }
      } catch {
        // Skip corrupt snapshot files
      }
    }

    metas.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return metas.slice(0, 10);
  }

  async collectSnapshotFilePairs(
    repoRoot: string,
    snapshotId: string,
    extraHintFiles: string[] = []
  ): Promise<{ meta: SnapshotMeta; pairs: FileDiffPair[] } | null> {
    const filePath = path.join(this.snapshotsDir, `${snapshotId}.json`);
    let stored: StoredSnapshot;
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      stored = JSON.parse(raw) as StoredSnapshot;
    } catch {
      return null;
    }

    const dirtyNow = await listDirtyFiles(repoRoot);
    const allPaths = Array.from(
      new Set([
        ...stored.files,
        ...dirtyNow,
        ...extraHintFiles.map(normalizePath),
      ])
    );

    const pairs: FileDiffPair[] = [];
    for (const rel of allPaths) {
      const hasOldEntry = Object.prototype.hasOwnProperty.call(stored.contents, rel);
      const oldText = hasOldEntry ? stored.contents[rel] : undefined;
      let newText: string | null = null;
      try {
        newText = await fs.readFile(path.join(repoRoot, rel), 'utf8');
      } catch {
        newText = null;
      }

      if (oldText === undefined) {
        // File was not part of the snapshot; only include if it is newly added and exists now
        if (newText !== null && extraHintFiles.map(normalizePath).includes(rel)) {
          pairs.push({
            path: rel,
            status: 'added',
            oldContent: '',
            newContent: newText,
          });
        }
        continue;
      }

      if (oldText === null && newText !== null) {
        pairs.push({
          path: rel,
          status: 'added',
          oldContent: '',
          newContent: newText,
        });
      } else if (oldText !== null && newText === null) {
        pairs.push({
          path: rel,
          status: 'deleted',
          oldContent: oldText,
          newContent: '',
        });
      } else if (oldText !== null && newText !== null && oldText !== newText) {
        pairs.push({
          path: rel,
          status: 'modified',
          oldContent: oldText,
          newContent: newText,
        });
      }
    }

    const { contents: _c, ...meta } = stored;
    return { meta, pairs };
  }

  async saveSession(session: DiffSession, filePairs: FileDiffPair[]): Promise<void> {
    await this.ensureDirs();
    const bundle: StoredSessionBundle = { session, filePairs };
    this.sessionCache.set(session.sessionId, bundle);
    this.latestSessionId = session.sessionId;
    await fs.writeFile(
      path.join(this.sessionsDir, `${session.sessionId}.json`),
      JSON.stringify(bundle),
      'utf8'
    );
  }

  getLatestSessionId(): string | null {
    return this.latestSessionId;
  }

  async getSessionBundle(sessionId?: string): Promise<StoredSessionBundle | null> {
    const id = sessionId ?? this.latestSessionId;
    if (!id) return null;

    const cached = this.sessionCache.get(id);
    if (cached) {
      const persistedReview = await this.loadReviewState(id);
      if (persistedReview) {
        cached.session.reviewState = persistedReview;
      }
      return cached;
    }

    try {
      const raw = await fs.readFile(path.join(this.sessionsDir, `${id}.json`), 'utf8');
      const bundle = JSON.parse(raw) as StoredSessionBundle;
      const persistedReview = await this.loadReviewState(id);
      if (persistedReview) {
        bundle.session.reviewState = persistedReview;
      }
      this.sessionCache.set(id, bundle);
      return bundle;
    } catch {
      return null;
    }
  }

  async loadReviewState(sessionId: string): Promise<ReviewState | null> {
    try {
      const raw = await fs.readFile(path.join(this.reviewsDir, `${sessionId}.json`), 'utf8');
      return JSON.parse(raw) as ReviewState;
    } catch {
      return null;
    }
  }

  async saveReviewState(sessionId: string, reviewState: ReviewState): Promise<ReviewState> {
    await this.ensureDirs();
    const updated: ReviewState = {
      ...reviewState,
      sessionId,
      updatedAt: new Date().toISOString(),
    };
    await fs.writeFile(
      path.join(this.reviewsDir, `${sessionId}.json`),
      JSON.stringify(updated, null, 2),
      'utf8'
    );
    const cached = this.sessionCache.get(sessionId);
    if (cached) {
      cached.session.reviewState = updated;
    }
    return updated;
  }
}

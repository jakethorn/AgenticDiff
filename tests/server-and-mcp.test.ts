import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import type { DiffSession, RawFileDiff, ReviewState } from '../src/core/types.js';
import { createMcpServer } from '../src/server/mcp-server.js';
import { SessionService } from '../src/server/session-service.js';

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('MCP Server, Persistence & Snapshot Isolation', () => {
  it('exposes SEP-1865 UI resource, Antigravity entrypoints, and full review round-trip', async () => {
    const dataDir = await makeTempDir('agentic-diff-data-');
    const service = new SessionService(dataDir);
    const server = createMcpServer(service);
    const client = new Client({ name: 'test-client', version: '1.0.0' });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // 1. Verify UI resource metadata & bundled HTML content
      const resources = await client.listResources();
      const appRes = resources.resources.find((r) => r.uri === 'ui://agentic-diff/app.html');
      expect(appRes).toBeDefined();
      expect(appRes!.mimeType).toBe(RESOURCE_MIME_TYPE);

      const readRes = await client.readResource({ uri: 'ui://agentic-diff/app.html' });
      const htmlContent = readRes.contents[0];
      expect(htmlContent && 'text' in htmlContent ? htmlContent.text : '').toContain('<!DOCTYPE html>');

      // 2. Verify tools & _meta fields
      const toolList = await client.listTools();
      const byName = new Map(toolList.tools.map((t) => [t.name, t]));
      expect(byName.has('present_diff')).toBe(true);
      expect(byName.has('open_diff_viewer')).toBe(true);
      expect(byName.has('snapshot_baseline')).toBe(true);
      expect(byName.has('app_get_session')).toBe(true);
      expect(byName.has('app_get_raw_diff')).toBe(true);
      expect(byName.has('app_save_review_state')).toBe(true);
      expect(byName.has('app_reanalyze')).toBe(true);

      const openMeta = byName.get('open_diff_viewer')?._meta as Record<string, unknown>;
      expect((openMeta.ui as { resourceUri?: string })?.resourceUri).toBe(
        'ui://agentic-diff/app.html'
      );
      expect(openMeta['com.google.antigravity/ui']).toBeDefined();

      const appOnlyMeta = byName.get('app_save_review_state')?._meta as Record<string, unknown>;
      expect((appOnlyMeta.ui as { visibility?: string[] })?.visibility).toEqual(['app']);

      // 3. Call open_diff_viewer in demo mode
      const openCall = await client.callTool({
        name: 'open_diff_viewer',
        arguments: { demo: true },
      });
      const openSc = openCall.structuredContent as { session: DiffSession; deferred: boolean };
      expect(openSc.deferred).toBe(false);
      expect(openSc.session.decisions).toHaveLength(4);
      expect(openSc.session.coverageAudit.unexplainedCorrespondenceIds).toHaveLength(1);

      // 4. Call app_get_raw_diff for src/processor.ts
      const rawCall = await client.callTool({
        name: 'app_get_raw_diff',
        arguments: { sessionId: openSc.session.sessionId, filePath: 'src/processor.ts' },
      });
      const rawSc = rawCall.structuredContent as { rawDiff: RawFileDiff };
      expect(rawSc.rawDiff.path).toBe('src/processor.ts');
      expect(rawSc.rawDiff.unifiedPatch).toContain('normalizeAccount');

      // 5. Persist review state via app_save_review_state and re-read via app_get_session
      const nextReview: ReviewState = {
        sessionId: openSc.session.sessionId,
        updatedAt: new Date().toISOString(),
        decisionStatus: { d2: 'approved' },
        correspondenceStatus: {},
        comments: [
          {
            id: 'c1',
            targetType: 'decision',
            targetId: 'd2',
            targetLabel: 'Decision: d2',
            body: 'Clean rename!',
            createdAt: new Date().toISOString(),
          },
        ],
      };

      await client.callTool({
        name: 'app_save_review_state',
        arguments: { sessionId: openSc.session.sessionId, reviewState: nextReview },
      });

      const reloaded = await client.callTool({
        name: 'app_get_session',
        arguments: { sessionId: openSc.session.sessionId },
      });
      const reloadedSc = reloaded.structuredContent as { session: DiffSession };
      expect(reloadedSc.session.reviewState.decisionStatus.d2).toBe('approved');
      expect(reloadedSc.session.reviewState.comments).toHaveLength(1);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('isolates agent edits on an already-dirty git repo using snapshot_baseline', async () => {
    const repoDir = await makeTempDir('agentic-diff-repo-');
    const dataDir = await makeTempDir('agentic-diff-snap-');

    const git = (args: string[]) => execFileAsync('git', args, { cwd: repoDir });
    await git(['init']);
    await git(['config', 'user.email', 'test@example.com']);
    await git(['config', 'user.name', 'Test User']);

    const fileA = path.join(repoDir, 'a.ts');
    const fileB = path.join(repoDir, 'b.ts');
    await fs.writeFile(fileA, 'export function alpha() { return 1; }\n', 'utf8');
    await fs.writeFile(fileB, 'export function beta() { return 2; }\n', 'utf8');
    await git(['add', '.']);
    await git(['commit', '-m', 'Initial commit']);

    // Simulate pre-existing user uncommitted edit in a.ts
    await fs.writeFile(fileA, 'export function alpha() { return 100; }\n', 'utf8');

    const service = new SessionService(dataDir);
    // Agent takes snapshot of dirty tree + target file b.ts before editing
    const snap = await service.createSnapshot(repoDir, ['a.ts', 'b.ts'], 'Before agent edit');

    // Now agent ONLY edits b.ts
    await fs.writeFile(fileB, 'export function betaRenamed() { return 2; }\n', 'utf8');

    // Diff against snapshot should show ONLY b.ts (not user's earlier edit to a.ts!)
    const { session } = await service.analyzeRepository({
      repoPath: repoDir,
      snapshotId: snap.snapshotId,
      decisions: [
        {
          id: 'd1',
          title: 'Rename beta to betaRenamed',
          rationale: 'Clearer naming',
          category: 'refactor',
          files: ['b.ts'],
          symbols: ['beta', 'betaRenamed'],
        },
      ],
    });

    expect(session.files.map((f) => f.path)).toEqual(['b.ts']);
    expect(session.coverageAudit.coveragePercent).toBe(100);
    expect(session.correspondences.find((c) => c.title === 'beta → betaRenamed')).toBeDefined();
  });

  it('drops decisions, testReport, and custom summary when analyzeFilePairs receives zero changed files', async () => {
    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'git', ref: 'HEAD', commitShort: 'abc1234', label: 'HEAD (abc1234)' },
      filePairs: [],
      input: {
        summary: 'Stale summary from previous diff',
        decisions: [
          {
            id: 'd1',
            title: 'Stale decision',
            rationale: 'Should not survive an empty diff',
            category: 'feature',
            files: ['src/foo.ts'],
          },
        ],
        testReport: {
          suites: [{ name: 'Unit', passed: 5, failed: 0 }],
        },
      },
    });

    expect(session.files).toEqual([]);
    expect(session.decisions).toEqual([]);
    expect(session.correspondences).toEqual([]);
    expect(session.testReport).toBeUndefined();
    expect(session.summary).toBe('No changes detected');
    expect(session.coverageAudit.hasAgentMetadata).toBe(false);
  });

  it('clears stale decisions and testReport on reanalyze after changes are committed or reverted, and prunes reverted decisions', async () => {
    const repoDir = await makeTempDir('agentic-diff-reanalyze-');
    const dataDir = await makeTempDir('agentic-diff-reanalyze-data-');

    const git = (args: string[]) => execFileAsync('git', args, { cwd: repoDir });
    await git(['init']);
    await git(['config', 'user.email', 'test@example.com']);
    await git(['config', 'user.name', 'Test User']);

    const fileA = path.join(repoDir, 'a.ts');
    const fileB = path.join(repoDir, 'b.ts');
    await fs.writeFile(fileA, 'export function alpha() { return 1; }\n', 'utf8');
    await fs.writeFile(fileB, 'export function beta() { return 2; }\n', 'utf8');
    await git(['add', '.']);
    await git(['commit', '-m', 'Initial commit']);

    // Edit both files and present with 2 decisions + testReport
    await fs.writeFile(fileA, 'export function alpha() { return 10; }\n', 'utf8');
    await fs.writeFile(fileB, 'export function beta() { return 20; }\n', 'utf8');

    const service = new SessionService(dataDir);
    const { session: initial } = await service.analyzeRepository({
      repoPath: repoDir,
      baseline: 'HEAD',
      summary: 'Updated alpha and beta',
      decisions: [
        {
          id: 'd-alpha',
          title: 'Update alpha return value',
          rationale: 'Returns 10',
          category: 'feature',
          files: ['a.ts'],
        },
        {
          id: 'd-beta',
          title: 'Update beta return value',
          rationale: 'Returns 20',
          category: 'feature',
          files: ['b.ts'],
        },
      ],
      testReport: {
        suites: [{ name: 'Unit', passed: 2, failed: 0 }],
      },
    });

    expect(initial.decisions).toHaveLength(2);
    expect(initial.testReport).toBeDefined();

    // 1. Revert only b.ts on the same baseline -> d-beta should be pruned, d-alpha + testReport preserved
    await git(['checkout', '--', 'b.ts']);
    const afterPartialRevert = await service.reanalyze({
      repoPath: repoDir,
      baseline: 'HEAD',
      preserveDecisionsFromSessionId: initial.sessionId,
    });
    expect(afterPartialRevert.files.map((f) => f.path)).toEqual(['a.ts']);
    expect(afterPartialRevert.decisions.map((d) => d.id)).toEqual(['d-alpha']);
    expect(afterPartialRevert.testReport).toBeDefined();

    // 2. Commit remaining change -> working tree clean -> decisions, testReport, summary cleared
    await git(['add', '.']);
    await git(['commit', '-m', 'Commit alpha']);
    const afterCommit = await service.reanalyze({
      repoPath: repoDir,
      baseline: 'HEAD',
      preserveDecisionsFromSessionId: afterPartialRevert.sessionId,
    });
    expect(afterCommit.files).toEqual([]);
    expect(afterCommit.decisions).toEqual([]);
    expect(afterCommit.testReport).toBeUndefined();
    expect(afterCommit.summary).toBe('No changes detected');
    expect(afterCommit.coverageAudit.hasAgentMetadata).toBe(false);

    // 3. Even if user edits a new file after committing before refreshing from the pre-commit session,
    // HEAD moved so old decisions/testReport must NOT leak onto the new commit's diff
    const fileC = path.join(repoDir, 'c.ts');
    await fs.writeFile(fileC, 'export function gamma() { return 3; }\n', 'utf8');
    const afterCommitThenEdit = await service.reanalyze({
      repoPath: repoDir,
      baseline: 'HEAD',
      preserveDecisionsFromSessionId: afterPartialRevert.sessionId,
    });
    expect(afterCommitThenEdit.files.map((f) => f.path)).toEqual(['c.ts']);
    expect(afterCommitThenEdit.decisions).toEqual([]);
    expect(afterCommitThenEdit.testReport).toBeUndefined();
    expect(afterCommitThenEdit.coverageAudit.hasAgentMetadata).toBe(false);
  });

  it('clears decisions and testReport on reanalyze when all uncommitted changes are reverted without moving HEAD', async () => {
    const repoDir = await makeTempDir('agentic-diff-revert-all-');
    const dataDir = await makeTempDir('agentic-diff-revert-all-data-');

    const git = (args: string[]) => execFileAsync('git', args, { cwd: repoDir });
    await git(['init']);
    await git(['config', 'user.email', 'test@example.com']);
    await git(['config', 'user.name', 'Test User']);

    const fileA = path.join(repoDir, 'a.ts');
    await fs.writeFile(fileA, 'export function alpha() { return 1; }\n', 'utf8');
    await git(['add', '.']);
    await git(['commit', '-m', 'Initial commit']);

    await fs.writeFile(fileA, 'export function alpha() { return 99; }\n', 'utf8');

    const service = new SessionService(dataDir);
    const { session: initial } = await service.analyzeRepository({
      repoPath: repoDir,
      baseline: 'HEAD',
      summary: 'Change alpha to 99',
      decisions: [
        {
          id: 'd1',
          title: 'Change alpha',
          rationale: 'Updated constant',
          category: 'feature',
          files: ['a.ts'],
        },
      ],
      testReport: {
        suites: [{ name: 'Unit', passed: 1, failed: 0 }],
      },
    });

    expect(initial.decisions).toHaveLength(1);

    await git(['checkout', '--', 'a.ts']);
    const afterRevertAll = await service.reanalyze({
      repoPath: repoDir,
      baseline: 'HEAD',
      preserveDecisionsFromSessionId: initial.sessionId,
    });

    expect(afterRevertAll.files).toEqual([]);
    expect(afterRevertAll.decisions).toEqual([]);
    expect(afterRevertAll.testReport).toBeUndefined();
    expect(afterRevertAll.summary).toBe('No changes detected');
    expect(afterRevertAll.coverageAudit.hasAgentMetadata).toBe(false);
  });
});

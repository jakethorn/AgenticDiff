import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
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
});

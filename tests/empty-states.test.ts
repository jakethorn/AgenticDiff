import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import type { DiffSession } from '../src/core/types.js';
import type { DiffBridge } from '../src/ui/bridge.js';
import { RawDiffView } from '../src/ui/components/RawDiffView.js';
import { RefactorGraphView } from '../src/ui/components/RefactorGraphView.js';
import { UmlDiffView } from '../src/ui/components/UmlDiffView.js';

async function buildEmptySession(): Promise<DiffSession> {
  return analyzeFilePairs({
    repoRoot: '/virtual',
    baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
    filePairs: [],
  });
}

describe('Empty-diff UI consistency across tabs', () => {
  it('sets empty session summary to "No changes detected"', async () => {
    const session = await buildEmptySession();
    expect(session.summary).toBe('No changes detected');
  });

  it('renders RawDiffView empty state with FileCode2 icon, bold heading, baseline copy, and flex:1 footer anchoring', () => {
    const html = renderToStaticMarkup(
      React.createElement(RawDiffView, {
        sessionId: 'empty-1',
        files: [],
        bufferLines: 5,
        railOpen: true,
        collapsedFolders: new Set<string>(),
        hasAgentMetadata: false,
        onToggleFolder: vi.fn(),
        onSetAllCollapsed: vi.fn(),
        onRevealFile: vi.fn(),
        bridge: {} as DiffBridge,
        onToast: vi.fn(),
      })
    );

    expect(html).toContain('class="empty-state" style="flex:1"');
    expect(html).toContain('lucide-file-code');
    expect(html).toContain('<strong>No changes detected</strong>');
    expect(html).toContain('Working tree matches the selected baseline.');
  });

  it('renders RefactorGraphView empty state with Network icon (matching tab) and bold "No changes detected"', async () => {
    const session = await buildEmptySession();
    const html = renderToStaticMarkup(
      React.createElement(RefactorGraphView, {
        session,
        reviewState: session.reviewState,
        bufferLines: 5,
        defaultCardLayout: 'unified',
        canOpenFile: false,
        onSetCorrStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onSelectDecisionInWorkspace: vi.fn(),
        onOpenFile: vi.fn(),
      })
    );

    expect(html).toContain('class="empty-state" style="flex:1"');
    expect(html).toContain('lucide-network');
    expect(html).not.toContain('lucide-git-branch');
    expect(html).toContain('<strong>No changes detected</strong>');
    expect(html).toContain('Working tree matches the selected baseline.');
  });

  it('renders UmlDiffView empty state with Boxes icon and bold "No changes detected"', async () => {
    const session = await buildEmptySession();
    const html = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session,
        reviewState: session.reviewState,
        bufferLines: 5,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
      })
    );

    expect(html).toContain('lucide-boxes');
    expect(html).toContain('<strong>No changes detected</strong>');
    expect(html).toContain('Working tree matches the selected baseline.');
  });
});

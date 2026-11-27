import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  ApprovalStatus,
  Correspondence,
  FileSummary,
  ReviewComment,
} from '../src/core/types.js';
import { computeFileReviewStatuses } from '../src/core/file-tree.js';
import { FileDiffCard } from '../src/ui/components/FileDiffCard.js';
import { FileTree } from '../src/ui/components/FileTree.js';

function makeFile(path: string): FileSummary {
  return {
    path,
    status: 'modified',
    language: 'typescript',
    parserMode: 'tree-sitter',
    addedLines: 2,
    deletedLines: 1,
    correspondenceIds: [],
    decisionIds: [],
    unexplainedCount: 0,
  };
}

function makeCorr(id: string, filePath: string): Correspondence {
  return {
    id,
    kind: 'modified',
    source: 'ast_exact',
    confidence: 1,
    oldEntityIds: [],
    newEntityIds: [],
    filePaths: [filePath],
    primaryFilePath: filePath,
    title: `symbol ${id}`,
    lineDelta: { added: 1, deleted: 0 },
    changedLineCount: 1,
    intraDiff: {
      lines: [{ type: 'add', newLine: 1, newText: 'const x = 1;' }],
      addedCount: 1,
      deletedCount: 0,
      unchangedCount: 0,
    },
    decisionIds: [],
    crossFileLinks: [],
  };
}

describe('File diff review UX', () => {
  it('renders file diff title as plain non-clickable text without file-title-btn', () => {
    const corr = makeCorr('c1', 'src/example.ts');
    const html = renderToStaticMarkup(
      React.createElement(FileDiffCard, {
        filePath: 'src/example.ts',
        fileStatus: 'modified',
        correspondences: [corr],
        entities: {},
        fileContext: undefined,
        decisions: [],
        hasAgentMetadata: false,
        correspondenceStatus: {},
        comments: [],
        bufferLines: 5,
        defaultLayout: 'split',
        onSetCorrespondencesStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onSelectDecision: vi.fn(),
      } as React.ComponentProps<typeof FileDiffCard>)
    );

    expect(html).toContain('src/example.ts');
    expect(html).not.toContain('file-title-btn');
  });

  it('computes per-file review statuses and highlights approved/flagged entries in FileTree', () => {
    const files = [
      makeFile('src/a.ts'),
      { ...makeFile('src/b.ts'), status: 'added' as const },
      { ...makeFile('src/c.ts'), status: 'deleted' as const },
    ];
    const corrs = [
      makeCorr('c1', 'src/a.ts'),
      makeCorr('c2', 'src/a.ts'),
      makeCorr('c3', 'src/b.ts'),
      makeCorr('c4', 'src/c.ts'),
    ];
    const corrStatus: Record<string, ApprovalStatus> = {
      c1: 'approved',
      c2: 'approved',
      c3: 'flagged',
    };

    const statuses = computeFileReviewStatuses(files, corrs, corrStatus);
    expect(statuses).toEqual({
      'src/a.ts': 'approved',
      'src/b.ts': 'flagged',
      'src/c.ts': 'pending',
    });

    const html = renderToStaticMarkup(
      React.createElement(FileTree, {
        title: 'Files',
        files,
        totalFileCount: files.length,
        selectedPath: null,
        collapsedFolders: new Set<string>(),
        isFiltering: false,
        filterKey: '',
        fileReviewStatuses: statuses,
        onSelectFile: vi.fn(),
        onToggleFolder: vi.fn(),
        onSetAllCollapsed: vi.fn(),
      })
    );

    expect(html).toContain('review-approved');
    expect(html).toContain('review-flagged');

    // Single colored file icon conveys status (no separate A/M/D badge pill in FileTree)
    expect(html).not.toContain('file-tree-status');
    expect(html).toContain('file-tree-icon file status-modified');
    expect(html).toContain('lucide-file-text');
    expect(html).toContain('file-tree-icon file status-added');
    expect(html).toContain('lucide-file-plus');
    expect(html).toContain('file-tree-icon file status-deleted');
    expect(html).toContain('lucide-file-minus');

    // Approved file gets a green tick and flagged file gets a red flag on the right (.file-tree-meta)
    expect(html).toContain('status-icon approved');
    expect(html).toContain('lucide-check');
    expect(html).toContain('status-icon flagged');
    expect(html).toContain('lucide-flag');
    expect(html).not.toContain('status-dot approved');
    expect(html).not.toContain('status-dot flagged');
  });

  it('renders file review comments directly below the header (above the diff table)', () => {
    const corr = makeCorr('c1', 'src/example.ts');
    const comments: ReviewComment[] = [
      {
        id: 'cmt-1',
        targetType: 'correspondence',
        targetId: 'c1',
        targetLabel: 'src/example.ts',
        filePath: 'src/example.ts',
        body: 'Please simplify this branch',
        createdAt: '2026-11-26T00:00:00.000Z',
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(FileDiffCard, {
        filePath: 'src/example.ts',
        fileStatus: 'modified',
        correspondences: [corr],
        entities: {},
        fileContext: undefined,
        decisions: [],
        hasAgentMetadata: false,
        correspondenceStatus: {},
        comments,
        bufferLines: 5,
        defaultLayout: 'split',
        onSetCorrespondencesStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onSelectDecision: vi.fn(),
      } as React.ComponentProps<typeof FileDiffCard>)
    );

    const commentIdx = html.indexOf('comment-section');
    const tableIdx = html.indexOf('diff-scroll');
    expect(commentIdx).toBeGreaterThan(-1);
    expect(tableIdx).toBeGreaterThan(-1);
    expect(commentIdx).toBeLessThan(tableIdx);
  });

  it('hides the diff table while keeping comments visible when collapsed', () => {
    const corr = makeCorr('c1', 'src/example.ts');
    const comments: ReviewComment[] = [
      {
        id: 'cmt-1',
        targetType: 'correspondence',
        targetId: 'c1',
        targetLabel: 'src/example.ts',
        filePath: 'src/example.ts',
        body: 'Keep this comment visible when collapsed',
        createdAt: '2026-11-26T00:00:00.000Z',
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(FileDiffCard, {
        filePath: 'src/example.ts',
        fileStatus: 'modified',
        correspondences: [corr],
        entities: {},
        fileContext: undefined,
        decisions: [],
        hasAgentMetadata: false,
        correspondenceStatus: { c1: 'approved' },
        comments,
        bufferLines: 5,
        defaultLayout: 'split',
        collapsed: true,
        onSetCorrespondencesStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );

    expect(html).not.toContain('diff-scroll');
    expect(html).toContain('Keep this comment visible when collapsed');
  });

  it('does not render the Decisions chip subbar above file diffs', () => {
    const corr = { ...makeCorr('c1', 'src/example.ts'), decisionIds: ['d1'] };
    const html = renderToStaticMarkup(
      React.createElement(FileDiffCard, {
        filePath: 'src/example.ts',
        fileStatus: 'modified',
        correspondences: [corr],
        entities: {},
        fileContext: undefined,
        decisions: [
          {
            id: 'd1',
            title: 'Refactor example handler',
            rationale: 'Simplify flow',
            category: 'refactor',
            correspondenceIds: ['c1'],
            filePaths: ['src/example.ts'],
            lineDelta: { added: 1, deleted: 0 },
            warnings: [],
          },
        ],
        hasAgentMetadata: true,
        correspondenceStatus: {},
        comments: [],
        bufferLines: 5,
        defaultLayout: 'unified',
        onSetCorrespondencesStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );

    expect(html).not.toContain('card-subbar');
    expect(html).not.toContain('Decisions:');
    expect(html).not.toContain('Refactor example handler');
  });
});

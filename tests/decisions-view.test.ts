import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import type { DiffSession } from '../src/core/types.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';
import {
  collectDecisionFiles,
  DecisionsView,
  filterDecisions,
} from '../src/ui/components/DecisionsView.js';

async function buildEmptySession(): Promise<DiffSession> {
  return analyzeFilePairs({
    repoRoot: '/virtual',
    baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
    filePairs: [],
  });
}

async function buildPureAstSession(): Promise<DiffSession> {
  return analyzeFilePairs({
    repoRoot: '/virtual',
    baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
    filePairs: [
      {
        path: 'src/math.ts',
        status: 'modified',
        oldContent: 'export function add(a: number, b: number) { return a + b; }\n',
        newContent: 'export function add(a: number, b: number) { return a + b + 1; }\n',
      },
    ],
  });
}

describe('DecisionsView', () => {
  it('renders empty-diff state with ListChecks icon, flex:1 anchoring, and "No changes detected"', async () => {
    const session = await buildEmptySession();
    const html = renderToStaticMarkup(
      React.createElement(DecisionsView, {
        session,
        reviewState: session.reviewState,
        railOpen: true,
        onSetDecisionStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onOpenInRawDiff: vi.fn(),
      })
    );

    expect(html).toContain('class="empty-state" style="flex:1"');
    expect(html).toContain('lucide-list-checks');
    expect(html).toContain('<strong>No changes detected</strong>');
    expect(html).toContain('Working tree matches the selected baseline.');
  });

  it('renders Pure AST Mode empty state when files changed but no decisions exist', async () => {
    const session = await buildPureAstSession();
    const html = renderToStaticMarkup(
      React.createElement(DecisionsView, {
        session,
        reviewState: session.reviewState,
        railOpen: true,
        onSetDecisionStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onOpenInRawDiff: vi.fn(),
      })
    );

    expect(html).toContain('class="empty-state" style="flex:1"');
    expect(html).toContain('lucide-list-checks');
    expect(html).toContain('<strong>No decisions yet</strong>');
    expect(html).toContain('Ask Agent to Explain');
  });

  it('renders decision rail, detailed explanation, Approve/Flag/comments, and Raw Diff file links without inline code diffs', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const firstDecision = session.decisions[0]!;
    const html = renderToStaticMarkup(
      React.createElement(DecisionsView, {
        session,
        reviewState: {
          ...session.reviewState,
          comments: [
            {
              id: 'c-1',
              targetType: 'decision',
              targetId: firstDecision.id,
              targetLabel: `Decision: ${firstDecision.title}`,
              body: 'Looks solid across header and source.',
              createdAt: '2026-11-27T00:00:00.000Z',
            },
          ],
        },
        railOpen: true,
        onSetDecisionStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onOpenInRawDiff: vi.fn(),
      })
    );

    // Master-detail rail & selected decision content
    expect(html).toContain('class="workspace"');
    expect(html).toContain(`Decisions (${session.decisions.length})`);
    expect(html).toContain(firstDecision.title);
    expect(html).toContain(firstDecision.rationale);
    expect(html).toContain('Approve Decision');
    expect(html).toContain('Flag');
    expect(html).toContain('Looks solid across header and source.');

    // Decision rail metadata shows "category · N files" instead of "+X -Y"
    const railMatch = html.match(/<aside class="rail[^"]*">[\s\S]*?<\/aside>/);
    expect(railMatch).not.toBeNull();
    expect(railMatch![0]).toContain('<span>refactor</span><span>·</span><span>2 files</span>');
    expect(railMatch![0]).not.toContain('delta-add');
    expect(railMatch![0]).not.toContain('delta-del');

    // Related file links to Raw Diff, with NO inline code diff tables, and Comments above Related Files
    const commentsIdx = html.indexOf('Comments (1)');
    const relatedFilesIdx = html.indexOf('Related Files');
    expect(commentsIdx).toBeGreaterThan(-1);
    expect(relatedFilesIdx).toBeGreaterThan(-1);
    expect(commentsIdx).toBeLessThan(relatedFilesIdx);
    expect(html).toContain('include/packet_buffer.hpp');
    expect(html).toContain('src/packet_buffer.cpp');
    expect(html).toContain('Open in Raw Diff');
    expect(html).not.toContain('diff-scroll');
    expect(html).not.toContain('diff-table');
  });

  it('filters decisions by title, rationale, category, or touched file paths and collects related files cleanly', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    expect(filterDecisions(session.decisions, '')).toHaveLength(session.decisions.length);
    expect(filterDecisions(session.decisions, 'string_view').map((d) => d.id)).toEqual(['cpp-d2']);
    expect(filterDecisions(session.decisions, 'bugfix').map((d) => d.id)).toEqual(['cpp-d2']);
    expect(filterDecisions(session.decisions, 'jumbo frames').map((d) => d.id)).toEqual(['cpp-d4']);
    expect(filterDecisions(session.decisions, 'packet_buffer.hpp')).toHaveLength(
      session.decisions.length
    );
    expect(filterDecisions(session.decisions, 'nonexistent-xyz')).toEqual([]);

    const d1 = session.decisions.find((d) => d.id === 'cpp-d1')!;
    const related = collectDecisionFiles(d1, session);
    expect(related.map((f) => f.filePath)).toEqual([
      'include/packet_buffer.hpp',
      'src/packet_buffer.cpp',
    ]);
    expect(related[0]!.symbols.length).toBeGreaterThan(0);
    expect(related[0]!.status).toBe('modified');
  });

  it('canonicalizes renamed file oldPath references into a single enabled Raw Diff link', async () => {
    const base = await buildEmptySession();
    const renamedSession: DiffSession = {
      ...base,
      files: [
        {
          path: 'src/new_util.ts',
          oldPath: 'src/old_util.ts',
          status: 'renamed',
          language: 'typescript',
          parserMode: 'tree-sitter',
          addedLines: 4,
          deletedLines: 3,
          correspondenceIds: ['c-del', 'c-mod'],
          decisionIds: ['d-rename'],
          unexplainedCount: 0,
        },
      ],
      correspondences: [
        {
          id: 'c-del',
          kind: 'deleted',
          source: 'ast_exact',
          confidence: 1,
          oldEntityIds: ['old-fn'],
          newEntityIds: [],
          filePaths: ['src/old_util.ts'],
          primaryFilePath: 'src/old_util.ts',
          title: 'legacyHelper',
          lineDelta: { added: 0, deleted: 3 },
          changedLineCount: 3,
          intraDiff: { lines: [], addedCount: 0, deletedCount: 3, unchangedCount: 0 },
          decisionIds: ['d-rename'],
          crossFileLinks: [],
        },
        {
          id: 'c-mod',
          kind: 'renamed_and_moved',
          source: 'ast_similarity',
          confidence: 1,
          oldEntityIds: ['old-main'],
          newEntityIds: ['new-main'],
          filePaths: ['src/old_util.ts', 'src/new_util.ts'],
          primaryFilePath: 'src/new_util.ts',
          title: 'formatUtil',
          lineDelta: { added: 4, deleted: 0 },
          changedLineCount: 4,
          intraDiff: { lines: [], addedCount: 4, deletedCount: 0, unchangedCount: 0 },
          decisionIds: ['d-rename'],
          crossFileLinks: [],
        },
      ],
      decisions: [
        {
          id: 'd-rename',
          title: 'Rename util module and drop legacyHelper',
          rationale: 'First paragraph explaining rename.\n\nSecond paragraph explaining cleanup.',
          category: 'refactor',
          correspondenceIds: ['c-del', 'c-mod'],
          filePaths: ['src/old_util.ts', 'src/new_util.ts'],
          lineDelta: { added: 4, deleted: 3 },
          warnings: ['Check external imports'],
        },
      ],
    };

    const entries = collectDecisionFiles(renamedSession.decisions[0]!, renamedSession);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.filePath).toBe('src/new_util.ts');
    expect(entries[0]!.status).toBe('renamed');
    expect(entries[0]!.existsInSessionFiles).toBe(true);
    expect(entries[0]!.addedLines).toBe(4);
    expect(entries[0]!.deletedLines).toBe(3);
    expect(entries[0]!.symbols).toEqual(['legacyHelper', 'formatUtil']);

    const html = renderToStaticMarkup(
      React.createElement(DecisionsView, {
        session: renamedSession,
        reviewState: renamedSession.reviewState,
        railOpen: true,
        onSetDecisionStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onOpenInRawDiff: vi.fn(),
      })
    );

    expect(html).toContain('First paragraph explaining rename.');
    expect(html).toContain('Second paragraph explaining cleanup.');
    expect(html.match(/class="decision-detail-paragraph"/g)?.length).toBe(2);
    expect(html).toContain('Check external imports');
    expect(html).not.toContain('src/old_util.ts');
  });

  it('respects controlled selectedDecisionId across remounts and falls back cleanly when stale', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const thirdDecision = session.decisions[2]!;
    const selectedHtml = renderToStaticMarkup(
      React.createElement(DecisionsView, {
        session,
        reviewState: session.reviewState,
        railOpen: true,
        selectedDecisionId: thirdDecision.id,
        onSelectDecision: vi.fn(),
        onSetDecisionStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onOpenInRawDiff: vi.fn(),
      })
    );
    expect(selectedHtml).toContain(`<h2 class="decision-detail-title">${thirdDecision.title}</h2>`);

    const staleHtml = renderToStaticMarkup(
      React.createElement(DecisionsView, {
        session,
        reviewState: session.reviewState,
        railOpen: true,
        selectedDecisionId: 'nonexistent-decision-id',
        onSelectDecision: vi.fn(),
        onSetDecisionStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onOpenInRawDiff: vi.fn(),
      })
    );
    expect(staleHtml).toContain(
      `<h2 class="decision-detail-title">${session.decisions[0]!.title}</h2>`
    );
  });

  it('renders a green tick for approved decisions and a red flag for flagged decisions in the rail', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const html = renderToStaticMarkup(
      React.createElement(DecisionsView, {
        session,
        reviewState: {
          ...session.reviewState,
          decisionStatus: {
            [session.decisions[0]!.id]: 'approved',
            [session.decisions[1]!.id]: 'flagged',
          },
        },
        railOpen: true,
        onSetDecisionStatus: vi.fn(),
        onAddComment: vi.fn(),
        onDeleteComment: vi.fn(),
        onOpenInRawDiff: vi.fn(),
      })
    );

    expect(html).toContain('status-icon approved');
    expect(html).toContain('status-icon flagged');
    expect(html).toContain('status-dot pending');
    expect(html).not.toContain('status-dot approved');
    expect(html).not.toContain('status-dot flagged');
  });
});

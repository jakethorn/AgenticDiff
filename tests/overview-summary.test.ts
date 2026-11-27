import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import type { DiffSession } from '../src/core/types.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';
import {
  buildOverviewMetrics,
  OVERVIEW_TIPS,
  OverviewSummary,
} from '../src/ui/components/OverviewSummary.js';

async function buildDemoSession(demoId: 'ts' | 'cpp'): Promise<DiffSession> {
  const scenario = await loadDemoScenario(demoId);
  return analyzeFilePairs({
    repoRoot: scenario.repoRoot,
    baseline: { kind: 'demo', demoId, label: `Demo: ${scenario.name}` },
    filePairs: scenario.filePairs,
    input: scenario.input,
  });
}

async function buildPureAstSession(): Promise<DiffSession> {
  return analyzeFilePairs({
    repoRoot: '/virtual',
    baseline: { kind: 'git', ref: 'HEAD', commitShort: '0b5ded0', label: 'HEAD (0b5ded0)' },
    filePairs: [
      {
        path: 'src/alpha.ts',
        status: 'modified',
        oldContent: 'export const alpha = 1;\n',
        newContent: 'export const alpha = 2;\n',
      },
      {
        path: 'src/beta.ts',
        status: 'added',
        oldContent: '',
        newContent: 'export const beta = true;\n',
      },
    ],
  });
}

describe('OverviewSummary (All Changes .md view)', () => {
  it('defines 20 unique, non-empty tips for the Overview footer', () => {
    expect(OVERVIEW_TIPS).toHaveLength(20);
    const unique = new Set(OVERVIEW_TIPS.map((t) => t.trim()));
    expect(unique.size).toBe(20);
    for (const tip of OVERVIEW_TIPS) {
      expect(tip.trim().length).toBeGreaterThan(15);
    }
  });

  it('renders Overview heading, custom welcome copy, decisions intro, 5 tab guides including How To, no +X -Y deltas, and tip cycler', async () => {
    const session = await buildDemoSession('cpp');
    const metrics = buildOverviewMetrics(session, session.reviewState);

    expect(metrics.decisionCount).toBe(session.decisions.length);
    expect(metrics.fileCount).toBe(session.files.length);
    expect(metrics.testTotal).toBeGreaterThan(0);
    expect(metrics.testHasFailures).toBe(false);

    const html = renderToStaticMarkup(
      React.createElement(OverviewSummary, {
        session,
        reviewState: session.reviewState,
        onSelectDecision: vi.fn(),
        onOpenTab: vi.fn(),
      })
    );

    expect(html).toContain('class="overview-doc"');
    expect(html).toContain('>Overview</h1>');
    expect(html).toContain(
      'Welcome! AgenticDiff combines your agents decision-making and code changes into understandable diffs, not only showing the change your agent made to the code, but also why. You can also approve, flag or comment on decisions and files, letting your agent know where it went right or wrong.'
    );
    expect(html).toContain(
      'Open a decision below (or from the left sidebar) to see its reasoning and changed files:'
    );
    expect(html).toContain('Inspect diffs across all changed files.');
    expect(html).not.toContain('overview-doc-deltas');
    expect(html).not.toContain('Change Summary');

    expect(html).toContain(`${session.decisions.length}`);
    expect(html).toContain(`${session.files.length}`);
    expect(html).toContain('passed');

    for (const d of session.decisions) {
      expect(html).toContain(d.title);
    }

    // Explains all 5 tabs including How To
    expect(html).toContain('Decisions');
    expect(html).toContain('Files');
    expect(html).toContain('UML Diff');
    expect(html).toContain('Tests');
    expect(html).toContain('How To');

    // Tip cycler footer (without numbering)
    expect(html).toContain('<strong>Tip:</strong>');
    expect(html).not.toContain('1/20');
    expect(html).toContain(OVERVIEW_TIPS[0]!);
    expect(html).toContain('Next tip');
  });

  it('handles Pure AST mode cleanly when there are no agent decisions or test report', async () => {
    const session = await buildPureAstSession();

    const html = renderToStaticMarkup(
      React.createElement(OverviewSummary, {
        session,
        reviewState: session.reviewState,
        onSelectDecision: vi.fn(),
        onOpenTab: vi.fn(),
      })
    );

    expect(html).toContain('class="overview-doc"');
    expect(html).toContain('No agent decisions attached yet');
    expect(html).toContain('Not reported');
    expect(html).toContain('HEAD (0b5ded0)');
    expect(html).toContain('1 added');
    expect(html).toContain('1 modified');
    expect(html).toContain('How To');
  });

  it('does not render a coverage warning callout inside OVERVIEW.md even when unexplained lines exist', async () => {
    const tsSession = await buildDemoSession('ts');
    expect(tsSession.coverageAudit.unexplainedCorrespondenceIds.length).toBeGreaterThan(0);

    const tsHtml = renderToStaticMarkup(
      React.createElement(OverviewSummary, {
        session: tsSession,
        reviewState: tsSession.reviewState,
        onSelectDecision: vi.fn(),
        onOpenTab: vi.fn(),
      })
    );

    expect(tsHtml).not.toContain('overview-callout-warning');
    expect(tsHtml).not.toContain('Review unexplained changes');
  });

  it('highlights test failures and review progress when present', async () => {
    const base = await buildDemoSession('cpp');
    const withFailure: DiffSession = {
      ...base,
      testReport: {
        ...base.testReport!,
        totals: {
          ...base.testReport!.totals,
          failedCases: 2,
          hasFailures: true,
        },
      },
    };
    const reviewedState = {
      ...withFailure.reviewState,
      decisionStatus: { [withFailure.decisions[0]!.id]: 'approved' as const },
      comments: [
        {
          id: 'c1',
          targetType: 'general' as const,
          targetId: 'general',
          targetLabel: 'General Review Note',
          body: 'Looks good so far',
          createdAt: new Date().toISOString(),
        },
      ],
    };

    const html = renderToStaticMarkup(
      React.createElement(OverviewSummary, {
        session: withFailure,
        reviewState: reviewedState,
        onSelectDecision: vi.fn(),
        onOpenTab: vi.fn(),
      })
    );

    expect(html).toContain('overview-stat-danger');
    expect(html).toContain('failed');
    expect(html).toContain('1 of');
    expect(html).toContain('approved');
    expect(html).toContain('1 comment');
  });
});

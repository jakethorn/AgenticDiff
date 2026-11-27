import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import type { DiffSession, FileSummary } from '../src/core/types.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';
import {
  filterTestReport,
  formatDuration,
  resolveTestFilePath,
  TestsView,
} from '../src/ui/components/TestsView.js';

async function buildEmptySession(): Promise<DiffSession> {
  return analyzeFilePairs({
    repoRoot: '/virtual',
    baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
    filePairs: [],
  });
}

async function buildSessionWithoutTests(): Promise<DiffSession> {
  return analyzeFilePairs({
    repoRoot: '/virtual',
    baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
    filePairs: [
      {
        path: 'src/math.ts',
        status: 'modified',
        oldContent: 'export const a = 1;\n',
        newContent: 'export const a = 2;\n',
      },
    ],
  });
}

describe('TestsView', () => {
  it('renders empty-diff state with FlaskConical icon, flex:1 anchoring, and "No changes detected"', async () => {
    const session = await buildEmptySession();
    const html = renderToStaticMarkup(
      React.createElement(TestsView, {
        session,
        railOpen: true,
        onOpenInRawDiff: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );

    expect(html).toContain('class="empty-state" style="flex:1"');
    expect(html).toContain('lucide-flask-conical');
    expect(html).toContain('<strong>No changes detected</strong>');
    expect(html).toContain('Working tree matches the selected baseline.');
  });

  it('renders no-report empty state when diff has changed files but no testReport', async () => {
    const session = await buildSessionWithoutTests();
    const html = renderToStaticMarkup(
      React.createElement(TestsView, {
        session,
        railOpen: true,
        onOpenInRawDiff: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );

    expect(html).toContain('class="empty-state" style="flex:1"');
    expect(html).toContain('lucide-flask-conical');
    expect(html).toContain('<strong>No test results reported</strong>');
  });

  it('renders test suites, build checks, manual checks, new badges, command, linked decisions, and Raw Diff link on cpp demo', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const html = renderToStaticMarkup(
      React.createElement(TestsView, {
        session,
        railOpen: true,
        onOpenInRawDiff: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );

    expect(html).toContain('All checks passing');
    expect(html).toContain('Test Suites (2)');
    expect(html).toContain('Build &amp; Checks (1)');
    expect(html).toContain('Manual Checks (1)');
    expect(html).toContain('DecodeFrameRejectsInvalidCrcWhenStrictEnabled');
    expect(html).toContain('test-badge-new');
    expect(html).toContain('ctest --output-on-failure -R packet_buffer');
    expect(html).toContain('Open in Files');

    // Selecting a build check renders check details
    const checkHtml = renderToStaticMarkup(
      React.createElement(TestsView, {
        session,
        railOpen: true,
        selectedItemId: 'cpp-check-cmake',
        onOpenInRawDiff: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );
    expect(checkHtml).toContain('CMake C++20 Build (-DENABLE_TLS_CHECKSUM=ON)');
    expect(checkHtml).toContain('cmake --build build --target packet_buffer_tests');
    expect(checkHtml).toContain('Compiled cleanly with -Wall -Wextra -Werror');

    // Selecting a manual check renders expected, observed, and related file links
    const manualHtml = renderToStaticMarkup(
      React.createElement(TestsView, {
        session,
        railOpen: true,
        selectedItemId: 'cpp-manual-jumbo',
        onOpenInRawDiff: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );
    expect(manualHtml).toContain('Replay 8 KB jumbo frame capture');
    expect(manualHtml).toContain('Expected');
    expect(manualHtml).toContain('Observed');
    expect(manualHtml).toContain('include/packet_buffer.hpp');
    expect(manualHtml).toContain('Open in Files');
  });

  it('renders failure traces, failure summary banner, and falls back cleanly on stale selectedItemId', async () => {
    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
      filePairs: [
        {
          path: 'tests/broken.test.ts',
          status: 'modified',
          oldContent: 'export const x = 1;\n',
          newContent: 'export const x = 2;\n',
        },
      ],
      input: {
        testReport: {
          suites: [
            {
              id: 's-broken',
              name: 'tests/broken.test.ts',
              filePath: 'tests/broken.test.ts',
              cases: [
                { name: 'passes fine', status: 'passed', durationMs: 4 },
                {
                  name: 'fails assertion',
                  status: 'failed',
                  durationMs: 12,
                  failureMessage: 'AssertionError: expected 1 to be 2',
                },
              ],
            },
          ],
        },
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(TestsView, {
        session,
        railOpen: true,
        selectedItemId: 'stale-nonexistent-id',
        onOpenInRawDiff: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );

    expect(html).toContain('1 failed');
    expect(html).toContain('tests/broken.test.ts');
    expect(html).toContain('test-failure-trace');
    expect(html).toContain('AssertionError: expected 1 to be 2');
  });

  it('filters suites/checks/manual items by mode (all, failed, new) and query, and canonicalizes renamed test files', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++' },
      filePairs: scenario.filePairs,
      input: {
        ...scenario.input,
        testReport: {
          ...scenario.input.testReport,
          checks: [
            ...(scenario.input.testReport?.checks ?? []),
            {
              id: 'c-lint-fail',
              name: 'Clang-Tidy Lint',
              kind: 'lint',
              status: 'failed',
              summary: 'Unused variable warning',
            },
          ],
        },
      },
    });

    const report = session.testReport!;
    const failedOnly = filterTestReport(report, '', 'failed');
    expect(failedOnly.suites).toHaveLength(0);
    expect(failedOnly.checks.map((c) => c.id)).toEqual(['c-lint-fail']);
    expect(failedOnly.manualChecks).toHaveLength(0);

    const newOnly = filterTestReport(report, '', 'new');
    expect(newOnly.suites).toHaveLength(2);
    expect(newOnly.suites[0]!.cases.every((c) => c.isNew)).toBe(true);
    expect(newOnly.checks).toHaveLength(0);

    const byQuery = filterTestReport(report, 'jumbo', 'all');
    expect(byQuery.suites.map((s) => s.id)).toEqual(['cpp-suite-crc']);
    expect(byQuery.manualChecks.map((m) => m.id)).toEqual(['cpp-manual-jumbo']);

    const renamedFiles: FileSummary[] = [
      {
        path: 'tests/new_name.test.ts',
        oldPath: 'tests/old_name.test.ts',
        status: 'renamed',
        language: 'typescript',
        parserMode: 'tree-sitter',
        addedLines: 2,
        deletedLines: 1,
        correspondenceIds: [],
        decisionIds: [],
        unexplainedCount: 0,
      },
    ];
    expect(resolveTestFilePath('tests/old_name.test.ts', renamedFiles)).toBe(
      'tests/new_name.test.ts'
    );
    expect(resolveTestFilePath('tests/missing.test.ts', renamedFiles)).toBeNull();
    expect(formatDuration(undefined)).toBe('');
    expect(formatDuration(42)).toBe('42ms');
    expect(formatDuration(2340)).toBe('2.34s');
  });

  it('renders report.summaryText visibly and never emits an empty metadata section when suite has no command or resolved decisions', async () => {
    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
      filePairs: [
        {
          path: 'src/a.ts',
          status: 'modified',
          oldContent: 'export const a = 1;\n',
          newContent: 'export const a = 2;\n',
        },
      ],
      input: {
        testReport: {
          summaryText: 'All automated and manual checks succeeded cleanly.',
          suites: [
            {
              id: 's-no-cmd',
              name: 'Bare Suite',
              passed: 2,
              decisionIds: ['unresolvable-decision-id'],
            },
          ],
        },
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(TestsView, {
        session,
        railOpen: true,
        onOpenInRawDiff: vi.fn(),
        onSelectDecision: vi.fn(),
      })
    );

    expect(html).toContain('All automated and manual checks succeeded cleanly.');
    expect(html).not.toContain('<section class="decision-detail-section"></section>');
  });
});

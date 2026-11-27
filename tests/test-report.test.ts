import { describe, expect, it } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import { normalizeTestReport } from '../src/core/test-report.js';
import type { TestReportInput } from '../src/core/types.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';

describe('normalizeTestReport & analyzer testReport integration', () => {
  it('returns undefined when input is undefined or has no suites, checks, or manual checks', () => {
    expect(normalizeTestReport(undefined)).toBeUndefined();
    expect(normalizeTestReport({})).toBeUndefined();
    expect(normalizeTestReport({ suites: [], checks: [], manualChecks: [] })).toBeUndefined();
  });

  it('derives suite pass/fail/skip/new counts from per-case results and normalizes file paths', () => {
    const input: TestReportInput = {
      summaryText: 'Ran unit suite and build checks.',
      suites: [
        {
          name: 'tests/uml-view.test.ts',
          kind: 'unit',
          filePath: 'tests\\uml-view.test.ts',
          command: 'npx vitest run tests/uml-view.test.ts',
          durationMs: 194,
          cases: [
            { name: 'renders cards', status: 'passed', durationMs: 25 },
            { name: 'middle-click pan', status: 'passed', durationMs: 4, isNew: true },
            { name: 'handles timeout', status: 'failed', durationMs: 12, failureMessage: 'Expected 1 to be 2' },
            { name: 'legacy edge case', status: 'skipped' },
          ],
          decisionIds: ['d1'],
        },
      ],
      checks: [
        {
          name: 'TypeScript typecheck',
          kind: 'typecheck',
          command: 'npm run typecheck',
          status: 'passed',
          durationMs: 1200,
        },
      ],
      manualChecks: [
        {
          title: 'Middle-click canvas drag in browser',
          kind: 'browser',
          status: 'passed',
          expected: 'Canvas translates by drag delta without autoscroll.',
          observed: 'Shifted translate(25px, 295px) -> translate(145px, 375px), 0 console errors.',
          filePaths: ['src\\ui\\components\\UmlDiffView.tsx'],
          decisionIds: ['d1'],
        },
      ],
    };

    const report = normalizeTestReport(input)!;
    expect(report).toBeDefined();
    expect(report.suites).toHaveLength(1);
    const suite = report.suites[0]!;
    expect(suite.id).toBe('suite-1');
    expect(suite.filePath).toBe('tests/uml-view.test.ts');
    expect(suite.passed).toBe(2);
    expect(suite.failed).toBe(1);
    expect(suite.skipped).toBe(1);
    expect(suite.cases[1]!.isNew).toBe(true);
    expect(suite.cases[2]!.failureMessage).toBe('Expected 1 to be 2');

    expect(report.manualChecks[0]!.filePaths).toEqual(['src/ui/components/UmlDiffView.tsx']);

    expect(report.totals).toEqual({
      totalCases: 4,
      passedCases: 2,
      failedCases: 1,
      skippedCases: 1,
      newCases: 1,
      totalChecks: 1,
      passedChecks: 1,
      failedChecks: 0,
      totalManual: 1,
      passedManual: 1,
      failedManual: 0,
      hasFailures: true,
    });
  });

  it('preserves explicit suite counts when individual cases are omitted', () => {
    const report = normalizeTestReport({
      suites: [
        {
          name: 'Full Vitest Suite',
          command: 'npm test',
          passed: 84,
          failed: 0,
          skipped: 2,
          durationMs: 1800,
        },
      ],
    })!;

    expect(report.suites[0]!.passed).toBe(84);
    expect(report.suites[0]!.failed).toBe(0);
    expect(report.suites[0]!.skipped).toBe(2);
    expect(report.suites[0]!.cases).toEqual([]);
    expect(report.totals.totalCases).toBe(86);
    expect(report.totals.passedCases).toBe(84);
    expect(report.totals.skippedCases).toBe(2);
    expect(report.totals.hasFailures).toBe(false);
  });

  it('marks hasFailures true when a build check or manual check fails even if all unit tests pass', () => {
    const buildFailed = normalizeTestReport({
      suites: [{ name: 'Unit', passed: 5, failed: 0 }],
      checks: [{ name: 'Typecheck', kind: 'typecheck', status: 'failed', summary: '1 TS error' }],
    })!;
    expect(buildFailed.totals.failedChecks).toBe(1);
    expect(buildFailed.totals.hasFailures).toBe(true);

    const manualFailed = normalizeTestReport({
      suites: [{ name: 'Unit', passed: 5, failed: 0 }],
      manualChecks: [{ title: 'Light mode contrast', status: 'failed', observed: 'Badge unreadable' }],
    })!;
    expect(manualFailed.totals.failedManual).toBe(1);
    expect(manualFailed.totals.hasFailures).toBe(true);
  });

  it('populates session.testReport via analyzeFilePairs and built-in demo scenarios', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    expect(session.testReport).toBeDefined();
    expect(session.testReport!.suites.length).toBeGreaterThan(0);
    expect(session.testReport!.checks.length).toBeGreaterThan(0);
    expect(session.testReport!.manualChecks.length).toBeGreaterThan(0);
    expect(session.testReport!.totals.hasFailures).toBe(false);
  });
});

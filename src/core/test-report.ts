import { normalizePath } from './parser/registry.js';
import type {
  BuildCheckResult,
  ManualCheckResult,
  TestCaseResult,
  TestReport,
  TestReportInput,
  TestSuiteResult,
} from './types.js';

function cleanOptionalText(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function cleanDuration(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value);
}

function cleanCount(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function uniqueStrings(values: readonly string[] | undefined): string[] {
  if (!values || values.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function uniqueNormalizedPaths(values: readonly string[] | undefined): string[] {
  if (!values || values.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = normalizePath(trimmed);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function normalizeTestReport(input: TestReportInput | undefined): TestReport | undefined {
  if (!input) return undefined;

  const rawSuites = input.suites ?? [];
  const rawChecks = input.checks ?? [];
  const rawManual = input.manualChecks ?? [];

  if (rawSuites.length === 0 && rawChecks.length === 0 && rawManual.length === 0) {
    return undefined;
  }

  const usedIds = new Set<string>();
  const allocateId = (preferred: string | undefined, fallback: string): string => {
    const base = cleanOptionalText(preferred) ?? fallback;
    if (!usedIds.has(base)) {
      usedIds.add(base);
      return base;
    }
    let suffix = 2;
    while (usedIds.has(`${base}-${suffix}`)) {
      suffix += 1;
    }
    const unique = `${base}-${suffix}`;
    usedIds.add(unique);
    return unique;
  };

  let totalCases = 0;
  let passedCases = 0;
  let failedCases = 0;
  let skippedCases = 0;
  let newCases = 0;

  const suites: TestSuiteResult[] = rawSuites.map((suite, sIdx) => {
    const suiteId = allocateId(suite.id, `suite-${sIdx + 1}`);
    const cases: TestCaseResult[] = (suite.cases ?? []).map((tc, cIdx) => {
      const caseId = cleanOptionalText(tc.id) ?? `${suiteId}-case-${cIdx + 1}`;
      const durationMs = cleanDuration(tc.durationMs);
      const failureMessage = cleanOptionalText(tc.failureMessage);
      return {
        id: caseId,
        name: tc.name.trim() || `Test case #${cIdx + 1}`,
        status: tc.status,
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(tc.isNew ? { isNew: true } : {}),
        ...(failureMessage !== undefined ? { failureMessage } : {}),
      };
    });

    let passed: number;
    let failed: number;
    let skipped: number;
    if (cases.length > 0) {
      passed = cases.filter((c) => c.status === 'passed').length;
      failed = cases.filter((c) => c.status === 'failed').length;
      skipped = cases.filter((c) => c.status === 'skipped').length;
    } else {
      passed = cleanCount(suite.passed);
      failed = cleanCount(suite.failed);
      skipped = cleanCount(suite.skipped);
    }

    totalCases += passed + failed + skipped;
    passedCases += passed;
    failedCases += failed;
    skippedCases += skipped;
    newCases += cases.filter((c) => c.isNew).length;

    const filePath = cleanOptionalText(suite.filePath);
    const command = cleanOptionalText(suite.command);
    const durationMs = cleanDuration(suite.durationMs);
    const output = cleanOptionalText(suite.output);

    return {
      id: suiteId,
      name: suite.name.trim() || (filePath ? normalizePath(filePath) : `Test Suite ${sIdx + 1}`),
      kind: suite.kind ?? 'unit',
      ...(filePath !== undefined ? { filePath: normalizePath(filePath) } : {}),
      ...(command !== undefined ? { command } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      passed,
      failed,
      skipped,
      cases,
      decisionIds: uniqueStrings(suite.decisionIds),
      ...(output !== undefined ? { output } : {}),
    };
  });

  const checks: BuildCheckResult[] = rawChecks.map((check, idx) => {
    const checkId = allocateId(check.id, `check-${idx + 1}`);
    const command = cleanOptionalText(check.command);
    const durationMs = cleanDuration(check.durationMs);
    const summary = cleanOptionalText(check.summary);
    const output = cleanOptionalText(check.output);

    return {
      id: checkId,
      name: check.name.trim() || `Check ${idx + 1}`,
      kind: check.kind ?? 'other',
      ...(command !== undefined ? { command } : {}),
      status: check.status,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(output !== undefined ? { output } : {}),
    };
  });

  const manualChecks: ManualCheckResult[] = rawManual.map((item, idx) => {
    const manualId = allocateId(item.id, `manual-${idx + 1}`);
    const expected = cleanOptionalText(item.expected);
    return {
      id: manualId,
      title: item.title.trim() || `Manual Check ${idx + 1}`,
      kind: item.kind ?? 'manual',
      status: item.status,
      ...(expected !== undefined ? { expected } : {}),
      observed: item.observed.trim(),
      decisionIds: uniqueStrings(item.decisionIds),
      filePaths: uniqueNormalizedPaths(item.filePaths),
    };
  });

  const totalChecks = checks.length;
  const passedChecks = checks.filter((c) => c.status === 'passed').length;
  const failedChecks = checks.filter((c) => c.status === 'failed').length;

  const totalManual = manualChecks.length;
  const passedManual = manualChecks.filter((m) => m.status === 'passed').length;
  const failedManual = manualChecks.filter((m) => m.status === 'failed').length;

  const summaryText = cleanOptionalText(input.summaryText);

  return {
    ...(summaryText !== undefined ? { summaryText } : {}),
    suites,
    checks,
    manualChecks,
    totals: {
      totalCases,
      passedCases,
      failedCases,
      skippedCases,
      newCases,
      totalChecks,
      passedChecks,
      failedChecks,
      totalManual,
      passedManual,
      failedManual,
      hasFailures: failedCases > 0 || failedChecks > 0 || failedManual > 0,
    },
  };
}

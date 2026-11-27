import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  FileCode2,
  FlaskConical,
  Minus,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import type {
  BuildCheckResult,
  DiffSession,
  FileSummary,
  ManualCheckResult,
  TestCaseStatus,
  TestReport,
  TestSuiteResult,
} from '../../core/types.js';

function normalizeRelPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export type TestFilterMode = 'all' | 'failed' | 'new';

export interface TestsViewProps {
  session: DiffSession;
  railOpen: boolean;
  selectedItemId?: string;
  onSelectItem?: (itemId: string) => void;
  onOpenInRawDiff: (filePath: string) => void;
  onSelectDecision: (decisionId: string) => void;
}

export interface FilteredTestReport {
  suites: TestSuiteResult[];
  checks: BuildCheckResult[];
  manualChecks: ManualCheckResult[];
}

type SelectedTestItem =
  | { kind: 'suite'; item: TestSuiteResult }
  | { kind: 'check'; item: BuildCheckResult }
  | { kind: 'manual'; item: ManualCheckResult };

export function formatDuration(ms: number | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function resolveTestFilePath(
  filePath: string | undefined,
  sessionFiles: readonly FileSummary[]
): string | null {
  if (!filePath) return null;
  const norm = normalizeRelPath(filePath);
  for (const f of sessionFiles) {
    if (normalizeRelPath(f.path) === norm) return f.path;
  }
  for (const f of sessionFiles) {
    if (f.oldPath && normalizeRelPath(f.oldPath) === norm) return f.path;
  }
  return null;
}

export function filterTestReport(
  report: TestReport,
  query: string,
  mode: TestFilterMode
): FilteredTestReport {
  const q = query.trim().toLowerCase();

  const suites: TestSuiteResult[] = [];
  for (const suite of report.suites) {
    const suiteMetaMatches =
      !q ||
      suite.name.toLowerCase().includes(q) ||
      (suite.filePath?.toLowerCase().includes(q) ?? false) ||
      (suite.command?.toLowerCase().includes(q) ?? false) ||
      suite.kind.toLowerCase().includes(q);

    let cases = suite.cases;
    if (mode === 'failed') {
      cases = cases.filter((c) => c.status === 'failed');
    } else if (mode === 'new') {
      cases = cases.filter((c) => Boolean(c.isNew));
    }

    if (q && !suiteMetaMatches) {
      cases = cases.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.failureMessage?.toLowerCase().includes(q) ?? false)
      );
    }

    if (mode === 'failed') {
      const hasFailed = suite.cases.length > 0 ? cases.length > 0 : suite.failed > 0 && suiteMetaMatches;
      if (!hasFailed) continue;
    } else if (mode === 'new') {
      if (cases.length === 0) continue;
    } else if (q && !suiteMetaMatches && cases.length === 0) {
      continue;
    }

    suites.push({ ...suite, cases });
  }

  const checks: BuildCheckResult[] =
    mode === 'new'
      ? []
      : report.checks.filter((check) => {
          if (mode === 'failed' && check.status !== 'failed') return false;
          if (!q) return true;
          return (
            check.name.toLowerCase().includes(q) ||
            check.kind.toLowerCase().includes(q) ||
            (check.command?.toLowerCase().includes(q) ?? false) ||
            (check.summary?.toLowerCase().includes(q) ?? false) ||
            (check.output?.toLowerCase().includes(q) ?? false)
          );
        });

  const manualChecks: ManualCheckResult[] =
    mode === 'new'
      ? []
      : report.manualChecks.filter((item) => {
          if (mode === 'failed' && item.status !== 'failed') return false;
          if (!q) return true;
          return (
            item.title.toLowerCase().includes(q) ||
            item.kind.toLowerCase().includes(q) ||
            (item.expected?.toLowerCase().includes(q) ?? false) ||
            item.observed.toLowerCase().includes(q) ||
            item.filePaths.some((fp) => fp.toLowerCase().includes(q))
          );
        });

  return { suites, checks, manualChecks };
}

function splitParagraphs(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function renderStatusIcon(status: TestCaseStatus): React.ReactNode {
  if (status === 'passed') {
    return (
      <span className="status-icon approved" title="Passed" aria-label="Passed">
        <Check size={13} />
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="status-icon flagged" title="Failed" aria-label="Failed">
        <X size={13} />
      </span>
    );
  }
  return (
    <span className="status-icon skipped" title="Skipped" aria-label="Skipped">
      <Minus size={13} />
    </span>
  );
}

function suiteStatus(suite: TestSuiteResult): TestCaseStatus {
  if (suite.failed > 0) return 'failed';
  if (suite.passed > 0) return 'passed';
  return 'skipped';
}

function firstItemId(filtered: FilteredTestReport): string {
  return (
    filtered.suites[0]?.id ??
    filtered.checks[0]?.id ??
    filtered.manualChecks[0]?.id ??
    ''
  );
}

function findSelectedItem(
  filtered: FilteredTestReport,
  selectedId: string
): SelectedTestItem | null {
  for (const s of filtered.suites) {
    if (s.id === selectedId) return { kind: 'suite', item: s };
  }
  for (const c of filtered.checks) {
    if (c.id === selectedId) return { kind: 'check', item: c };
  }
  for (const m of filtered.manualChecks) {
    if (m.id === selectedId) return { kind: 'manual', item: m };
  }
  if (filtered.suites[0]) return { kind: 'suite', item: filtered.suites[0] };
  if (filtered.checks[0]) return { kind: 'check', item: filtered.checks[0] };
  if (filtered.manualChecks[0]) return { kind: 'manual', item: filtered.manualChecks[0] };
  return null;
}

export const TestsView: React.FC<TestsViewProps> = ({
  session,
  railOpen,
  selectedItemId,
  onSelectItem,
  onOpenInRawDiff,
  onSelectDecision,
}) => {
  const report = session.testReport;
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<TestFilterMode>('all');
  const [localSelectedId, setLocalSelectedId] = useState<string>(
    selectedItemId ?? (report ? firstItemId(report) : '')
  );

  const effectiveSelectedId = selectedItemId ?? localSelectedId;
  const selectItem = (id: string) => {
    setLocalSelectedId(id);
    onSelectItem?.(id);
  };

  useEffect(() => {
    setQuery('');
    setFilterMode('all');
    setLocalSelectedId(selectedItemId ?? (report ? firstItemId(report) : ''));
  }, [session.sessionId]);

  useEffect(() => {
    if (selectedItemId) {
      setLocalSelectedId(selectedItemId);
    }
  }, [selectedItemId]);

  const decisionById = useMemo(
    () => new Map(session.decisions.map((d) => [d.id, d])),
    [session.decisions]
  );

  const filtered = useMemo(() => {
    if (!report) return { suites: [], checks: [], manualChecks: [] };
    return filterTestReport(report, query, filterMode);
  }, [filterMode, query, report]);

  const active = useMemo(
    () => findSelectedItem(filtered, effectiveSelectedId),
    [effectiveSelectedId, filtered]
  );

  if (!report && session.files.length === 0) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <FlaskConical size={28} />
        <strong>No changes detected</strong>
        <div>Working tree matches the selected baseline.</div>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <FlaskConical size={28} />
        <strong>No test results reported</strong>
        <div>
          Test suites, build checks, and manual checks reported by the agent will appear here.
        </div>
      </div>
    );
  }

  const { totals } = report;
  const totalFailed = totals.failedCases + totals.failedChecks + totals.failedManual;

  const resolveLinkedDecisions = (decisionIds: readonly string[]) =>
    decisionIds
      .map((id) => decisionById.get(id))
      .filter((d): d is NonNullable<typeof d> => Boolean(d));

  const renderLinkedDecisions = (linked: ReturnType<typeof resolveLinkedDecisions>) => {
    if (linked.length === 0) return null;
    return (
      <div className="test-linked-decisions">
        <span className="test-linked-label">Verifies:</span>
        {linked.map((d) => (
          <button
            key={d.id}
            type="button"
            className="chip"
            onClick={() => onSelectDecision(d.id)}
            title={`View decision: ${d.title}`}
          >
            {d.title}
          </button>
        ))}
      </div>
    );
  };

  return (
    <div className="workspace">
      <aside className={`rail ${railOpen ? '' : 'collapsed'}`}>
        <div
          className={`test-summary-card ${totals.hasFailures ? 'has-failures' : 'all-passing'}`}
        >
          <div className="test-summary-top">
            {totals.hasFailures ? (
              <>
                <AlertCircle size={14} className="status-icon flagged" />
                <span className="test-summary-title">{totalFailed} failed</span>
              </>
            ) : (
              <>
                <Check size={14} className="status-icon approved" />
                <span className="test-summary-title">All checks passing</span>
              </>
            )}
          </div>
          <div className="test-summary-meta">
            {totals.totalCases > 0 && (
              <span>
                {totals.passedCases}/{totals.totalCases} tests
              </span>
            )}
            {totals.totalChecks > 0 && (
              <>
                {totals.totalCases > 0 && <span>·</span>}
                <span>
                  {totals.totalChecks} {totals.totalChecks === 1 ? 'check' : 'checks'}
                </span>
              </>
            )}
            {totals.totalManual > 0 && (
              <>
                {(totals.totalCases > 0 || totals.totalChecks > 0) && <span>·</span>}
                <span>{totals.totalManual} manual</span>
              </>
            )}
          </div>
        </div>

        <div className="rail-search">
          <Search size={13} className="rail-search-icon" />
          <input
            type="text"
            placeholder="Filter tests, checks, files…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="test-filter-row">
          <button
            type="button"
            className={`chip ${filterMode === 'all' ? 'active' : ''}`}
            onClick={() => setFilterMode('all')}
          >
            All
          </button>
          <button
            type="button"
            className={`chip ${filterMode === 'failed' ? 'active' : ''}`}
            onClick={() => setFilterMode((m) => (m === 'failed' ? 'all' : 'failed'))}
          >
            Failed{totalFailed > 0 ? ` (${totalFailed})` : ''}
          </button>
          <button
            type="button"
            className={`chip ${filterMode === 'new' ? 'active' : ''}`}
            onClick={() => setFilterMode((m) => (m === 'new' ? 'all' : 'new'))}
          >
            New{totals.newCases > 0 ? ` (${totals.newCases})` : ''}
          </button>
        </div>

        {filtered.suites.length > 0 && (
          <div className="rail-section">
            <div className="rail-section-title">
              <span>Test Suites ({filtered.suites.length})</span>
            </div>
            {filtered.suites.map((suite) => {
              const isSel = active?.kind === 'suite' && active.item.id === suite.id;
              const dur = formatDuration(suite.durationMs);
              return (
                <button
                  key={suite.id}
                  type="button"
                  className={`rail-item ${isSel ? 'selected' : ''}`}
                  onClick={() => selectItem(suite.id)}
                >
                  <div className="rail-item-top">
                    <span className="rail-item-title">{suite.name}</span>
                    {renderStatusIcon(suiteStatus(suite))}
                  </div>
                  <div className="rail-item-meta">
                    <span>{suite.passed} passed</span>
                    {suite.failed > 0 && (
                      <>
                        <span>·</span>
                        <span className="delta-del">{suite.failed} failed</span>
                      </>
                    )}
                    {dur && (
                      <>
                        <span>·</span>
                        <span>{dur}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {filtered.checks.length > 0 && (
          <div className="rail-section">
            <div className="rail-section-title">
              <span>Build &amp; Checks ({filtered.checks.length})</span>
            </div>
            {filtered.checks.map((check) => {
              const isSel = active?.kind === 'check' && active.item.id === check.id;
              const dur = formatDuration(check.durationMs);
              return (
                <button
                  key={check.id}
                  type="button"
                  className={`rail-item ${isSel ? 'selected' : ''}`}
                  onClick={() => selectItem(check.id)}
                >
                  <div className="rail-item-top">
                    <span className="rail-item-title">{check.name}</span>
                    {renderStatusIcon(check.status)}
                  </div>
                  <div className="rail-item-meta">
                    <span>{check.kind}</span>
                    {dur && (
                      <>
                        <span>·</span>
                        <span>{dur}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {filtered.manualChecks.length > 0 && (
          <div className="rail-section">
            <div className="rail-section-title">
              <span>Manual Checks ({filtered.manualChecks.length})</span>
            </div>
            {filtered.manualChecks.map((item) => {
              const isSel = active?.kind === 'manual' && active.item.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-item ${isSel ? 'selected' : ''}`}
                  onClick={() => selectItem(item.id)}
                >
                  <div className="rail-item-top">
                    <span className="rail-item-title">{item.title}</span>
                    {renderStatusIcon(item.status)}
                  </div>
                  <div className="rail-item-meta">
                    <span>{item.kind}</span>
                    {item.filePaths.length > 0 && (
                      <>
                        <span>·</span>
                        <span>
                          {item.filePaths.length}{' '}
                          {item.filePaths.length === 1 ? 'file' : 'files'}
                        </span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {filtered.suites.length === 0 &&
          filtered.checks.length === 0 &&
          filtered.manualChecks.length === 0 && (
            <div className="file-tree-empty">No matching tests or checks</div>
          )}
      </aside>

      <main className="canvas">
        {report.summaryText && (
          <div className="test-report-banner">{report.summaryText}</div>
        )}
        {!active ? (
          <div className="empty-state" style={{ flex: 1 }}>
            <FlaskConical size={28} />
            <strong>No matching tests or checks</strong>
            <div>Try clearing the active filter.</div>
          </div>
        ) : active.kind === 'suite' ? (
          (() => {
            const suite = active.item;
            const resolvedFile = resolveTestFilePath(suite.filePath, session.files);
            const dur = formatDuration(suite.durationMs);
            const linkedDecisions = resolveLinkedDecisions(suite.decisionIds);
            return (
              <article className="decision-detail-card">
                <header className="decision-detail-head">
                  <div className="decision-title-row">
                    <span className="badge badge-neutral">{suite.kind}</span>
                    <h2 className="decision-detail-title">{suite.name}</h2>
                    <span className="delta-add">{suite.passed} passed</span>
                    {suite.failed > 0 && (
                      <span className="delta-del">{suite.failed} failed</span>
                    )}
                    {suite.skipped > 0 && (
                      <span className="test-muted-count">{suite.skipped} skipped</span>
                    )}
                    {dur && <span className="test-muted-count">{dur}</span>}
                  </div>
                  {resolvedFile && (
                    <div className="decision-detail-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => onOpenInRawDiff(resolvedFile)}
                      >
                        <FileCode2 size={13} />
                        <span>Open in Files</span>
                      </button>
                    </div>
                  )}
                </header>

                {(suite.command || linkedDecisions.length > 0) && (
                  <section className="decision-detail-section">
                    {suite.command && (
                      <div className="test-command-bar">
                        <Terminal size={13} />
                        <code>{suite.command}</code>
                      </div>
                    )}
                    {renderLinkedDecisions(linkedDecisions)}
                  </section>
                )}

                <section className="decision-detail-section">
                  <div className="decision-detail-section-title">
                    Test Cases ({suite.cases.length > 0 ? suite.cases.length : suite.passed + suite.failed + suite.skipped})
                  </div>
                  {suite.cases.length === 0 ? (
                    <div className="decision-detail-empty">
                      Summary counts reported ({suite.passed} passed
                      {suite.failed > 0 ? `, ${suite.failed} failed` : ''}
                      {suite.skipped > 0 ? `, ${suite.skipped} skipped` : ''}).
                    </div>
                  ) : (
                    <div className="test-case-list">
                      {suite.cases.map((tc) => {
                        const caseDur = formatDuration(tc.durationMs);
                        return (
                          <div
                            key={tc.id}
                            className={`test-case-row status-${tc.status}`}
                          >
                            <div className="test-case-main">
                              {renderStatusIcon(tc.status)}
                              <span className="test-case-name">{tc.name}</span>
                              {tc.isNew && <span className="test-badge-new">new</span>}
                              {caseDur && <span className="test-case-dur">{caseDur}</span>}
                            </div>
                            {tc.failureMessage && (
                              <pre className="test-failure-trace">{tc.failureMessage}</pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {suite.output && (
                  <section className="decision-detail-section">
                    <div className="decision-detail-section-title">Output</div>
                    <pre className="test-output-pre">{suite.output}</pre>
                  </section>
                )}
              </article>
            );
          })()
        ) : active.kind === 'check' ? (
          (() => {
            const check = active.item;
            const dur = formatDuration(check.durationMs);
            return (
              <article className="decision-detail-card">
                <header className="decision-detail-head">
                  <div className="decision-title-row">
                    <span className="badge badge-neutral">{check.kind}</span>
                    <h2 className="decision-detail-title">{check.name}</h2>
                    <span
                      className={check.status === 'passed' ? 'delta-add' : 'delta-del'}
                    >
                      {check.status}
                    </span>
                    {dur && <span className="test-muted-count">{dur}</span>}
                  </div>
                </header>

                <section className="decision-detail-section">
                  {check.command && (
                    <div className="test-command-bar">
                      <Terminal size={13} />
                      <code>{check.command}</code>
                    </div>
                  )}
                  {check.summary ? (
                    <p className="decision-detail-paragraph">{check.summary}</p>
                  ) : (
                    <p className="decision-detail-paragraph muted">
                      Check exited with status: {check.status}.
                    </p>
                  )}
                </section>

                {check.output && (
                  <section className="decision-detail-section">
                    <div className="decision-detail-section-title">Command Output</div>
                    <pre
                      className={
                        check.status === 'failed'
                          ? 'test-failure-trace'
                          : 'test-output-pre'
                      }
                    >
                      {check.output}
                    </pre>
                  </section>
                )}
              </article>
            );
          })()
        ) : (
          (() => {
            const item = active.item;
            return (
              <article className="decision-detail-card">
                <header className="decision-detail-head">
                  <div className="decision-title-row">
                    <span className="badge badge-neutral">{item.kind}</span>
                    <h2 className="decision-detail-title">{item.title}</h2>
                    <span
                      className={
                        item.status === 'passed'
                          ? 'delta-add'
                          : item.status === 'failed'
                            ? 'delta-del'
                            : 'test-muted-count'
                      }
                    >
                      {item.status}
                    </span>
                  </div>
                </header>

                {item.expected && (
                  <section className="decision-detail-section">
                    <div className="decision-detail-section-title">Expected</div>
                    <div className="decision-detail-rationale">
                      {splitParagraphs(item.expected).map((p, idx) => (
                        <p key={idx} className="decision-detail-paragraph">
                          {p}
                        </p>
                      ))}
                    </div>
                  </section>
                )}

                <section className="decision-detail-section">
                  <div className="decision-detail-section-title">Observed</div>
                  <div className="decision-detail-rationale">
                    {splitParagraphs(item.observed).map((p, idx) => (
                      <p key={idx} className="decision-detail-paragraph">
                        {p}
                      </p>
                    ))}
                  </div>
                  {renderLinkedDecisions(resolveLinkedDecisions(item.decisionIds))}
                </section>

                {item.filePaths.length > 0 && (
                  <section className="decision-detail-section">
                    <div className="decision-detail-section-title">
                      Related Files ({item.filePaths.length})
                    </div>
                    <div className="decision-file-list">
                      {item.filePaths.map((fp) => {
                        const resolved = resolveTestFilePath(fp, session.files);
                        return (
                          <button
                            key={fp}
                            type="button"
                            className="decision-file-row"
                            disabled={!resolved}
                            onClick={() => {
                              if (resolved) onOpenInRawDiff(resolved);
                            }}
                          >
                            <div className="decision-file-main">
                              <div className="decision-file-path-line">
                                <span className="decision-file-path">{resolved ?? fp}</span>
                              </div>
                            </div>
                            {resolved && (
                              <div className="decision-file-meta">
                                <span className="decision-file-open-link">
                                  <FileCode2 size={12} />
                                  <span>Open in Files</span>
                                </span>
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
              </article>
            );
          })()
        )}
      </main>
    </div>
  );
};

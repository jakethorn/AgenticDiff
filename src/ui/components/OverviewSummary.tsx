import React, { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Boxes,
  Check,
  CheckCircle2,
  FileCode2,
  FileText,
  Flag,
  FlaskConical,
  GitBranch,
  ListChecks,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type { DiffSession, ReviewState } from '../../core/types.js';
import { collectDecisionFiles } from './DecisionsView.js';

export type OverviewTargetTab = 'decisions' | 'raw' | 'uml' | 'tests' | 'howto';

export const OVERVIEW_TIPS: readonly string[] = [
  'Pick any decision or file in the left sidebar to inspect its semantic diff directly.',
  'Use Approve (green tick) or Flag (red flag) on decisions and files to track what looks good and what needs another pass.',
  'Click Send Review to Agent or Copy Review Markdown in the bottom bar to hand all your flags and comments back to your AI in one go.',
  'Clicking a decision in Overview collapses its related file cards by default so you can read the reasoning before expanding the code.',
  'In the UML Diff tab, drag with the middle mouse button to pan the diagram and scroll to zoom in or out.',
  'Click any class, interface, or method inside UML Diff to open its side diff preview without leaving the diagram.',
  'Switch between unified and side-by-side layouts in the Files tab using the layout toggle icons in the file header.',
  'Use the search bar in the left sidebar of Overview to filter symbols, file paths, and changed code lines at once.',
  'Already have uncommitted edits before your AI starts working? Ask your agent to take a snapshot so you can isolate only its changes.',
  'Switch the baseline dropdown in the top bar to compare your working tree against HEAD, an earlier commit like HEAD~1, or a Snapshot.',
  'After committing or reverting changes in git, click the Refresh button in the top bar — stale decisions and test reports clear automatically.',
  'Colored file icons in the sidebar show git status at a glance: green for added, grey for modified, red for deleted, and purple for renamed.',
  'Use the All, Failed, and New filter chips in the Tests tab to jump straight to broken checks or newly added test cases.',
  'In the Tests tab, click any Verifies chip to jump straight to the decision that test suite validates.',
  'Need to adjust how many unchanged lines surround each diff hunk? Open Settings from the gear icon in the top-right corner.',
  'Prefer a bright workspace? Switch between Dark and Light themes anytime inside Settings.',
  'Use + Add Note in the bottom bar to leave general review feedback that is not tied to a single file or decision.',
  'In Pure AST Mode (when no agent decisions are attached), click Ask Agent to Explain in the top bar to generate a grouped explanation prompt.',
  'Click the sidebar toggle button in the top-left corner whenever you want extra horizontal room for side-by-side diffs or UML diagrams.',
  'Looking for a specific workflow? Open the How To tab in the top-right corner and use its search bar to jump straight to any topic.',
];

export interface OverviewSummaryProps {
  session: DiffSession;
  reviewState: ReviewState;
  onSelectDecision: (decisionId: string) => void;
  onOpenTab: (tab: OverviewTargetTab) => void;
}

export interface OverviewMetrics {
  decisionCount: number;
  approvedDecisions: number;
  flaggedDecisions: number;
  fileCount: number;
  addedFiles: number;
  modifiedFiles: number;
  deletedFiles: number;
  renamedFiles: number;
  addedLines: number;
  deletedLines: number;
  testTotal: number;
  testPassed: number;
  testFailed: number;
  testChecksTotal: number;
  testManualTotal: number;
  testHasFailures: boolean;
  hasTestReport: boolean;
  commentCount: number;
  unexplainedSymbols: number;
  unexplainedLines: number;
}

export function buildOverviewMetrics(
  session: DiffSession,
  reviewState: ReviewState
): OverviewMetrics {
  let addedFiles = 0;
  let modifiedFiles = 0;
  let deletedFiles = 0;
  let renamedFiles = 0;
  let addedLines = 0;
  let deletedLines = 0;

  for (const f of session.files) {
    addedLines += f.addedLines;
    deletedLines += f.deletedLines;
    if (f.status === 'added') addedFiles += 1;
    else if (f.status === 'deleted') deletedFiles += 1;
    else if (f.status === 'renamed') renamedFiles += 1;
    else modifiedFiles += 1;
  }

  let approvedDecisions = 0;
  let flaggedDecisions = 0;
  for (const d of session.decisions) {
    const st = reviewState.decisionStatus[d.id];
    if (st === 'approved') approvedDecisions += 1;
    else if (st === 'flagged') flaggedDecisions += 1;
  }

  const report = session.testReport;
  const totals = report?.totals;
  const testTotal = totals ? totals.totalCases + totals.totalChecks + totals.totalManual : 0;
  const testPassed = totals ? totals.passedCases + totals.passedChecks + totals.passedManual : 0;
  const testFailed = totals ? totals.failedCases + totals.failedChecks + totals.failedManual : 0;

  return {
    decisionCount: session.decisions.length,
    approvedDecisions,
    flaggedDecisions,
    fileCount: session.files.length,
    addedFiles,
    modifiedFiles,
    deletedFiles,
    renamedFiles,
    addedLines,
    deletedLines,
    testTotal,
    testPassed,
    testFailed,
    testChecksTotal: totals?.totalChecks ?? 0,
    testManualTotal: totals?.totalManual ?? 0,
    testHasFailures: Boolean(totals?.hasFailures),
    hasTestReport: Boolean(report),
    commentCount: reviewState.comments.length,
    unexplainedSymbols: session.coverageAudit.unexplainedCorrespondenceIds.length,
    unexplainedLines: session.coverageAudit.unexplainedChangedLines,
  };
}

function formatFileBreakdown(m: OverviewMetrics): string {
  const parts: string[] = [];
  if (m.addedFiles > 0) parts.push(`${m.addedFiles} added`);
  if (m.modifiedFiles > 0) parts.push(`${m.modifiedFiles} modified`);
  if (m.renamedFiles > 0) parts.push(`${m.renamedFiles} renamed`);
  if (m.deletedFiles > 0) parts.push(`${m.deletedFiles} deleted`);
  return parts.join(' · ') || 'No file changes';
}

function formatTestSubtext(session: DiffSession, m: OverviewMetrics): string {
  const totals = session.testReport?.totals;
  if (!totals) return 'No test run attached';
  const parts: string[] = [];
  if (totals.totalCases > 0) {
    parts.push(`${totals.passedCases}/${totals.totalCases} tests`);
  }
  if (totals.totalChecks > 0) {
    parts.push(
      `${totals.totalChecks} ${totals.totalChecks === 1 ? 'check' : 'checks'}`
    );
  }
  if (totals.totalManual > 0) {
    parts.push(`${totals.totalManual} manual`);
  }
  if (m.testHasFailures) {
    return `${m.testFailed} failed · ${parts.join(' · ')}`;
  }
  return parts.join(' · ') || 'All checks passed';
}

export const OverviewSummary: React.FC<OverviewSummaryProps> = ({
  session,
  reviewState,
  onSelectDecision,
  onOpenTab,
}) => {
  const [tipIndex, setTipIndex] = useState(0);
  const m = buildOverviewMetrics(session, reviewState);
  const audit = session.coverageAudit;
  const umlNodeCount = session.umlGraph?.nodes.length ?? 0;
  const hasReviewActivity =
    m.approvedDecisions > 0 || m.flaggedDecisions > 0 || m.commentCount > 0;
  const activeTip = OVERVIEW_TIPS[tipIndex] ?? OVERVIEW_TIPS[0]!;

  return (
    <article className="overview-doc">
      <div className="overview-doc-eyebrow">
        <span className="overview-doc-filename">
          <FileText size={12} />
          <span>OVERVIEW.md</span>
        </span>
        <span className="overview-doc-sep">·</span>
        <span className="overview-doc-baseline">
          <GitBranch size={11} />
          <span>{session.baseline.label}</span>
        </span>
      </div>

      <h1 className="overview-doc-h1">Overview</h1>

      <p className="overview-doc-lead">
        Welcome! AgenticDiff combines your agents decision-making and code changes into
        understandable diffs, not only showing the change your agent made to the code, but also
        why. You can also approve, flag or comment on decisions and files, letting your agent know
        where it went right or wrong.
      </p>

      {/* Compact at-a-glance metrics */}
      <div className="overview-metrics">
        <button
          type="button"
          className="overview-stat"
          onClick={() => onOpenTab('decisions')}
        >
          <span className="overview-stat-label">
            <ListChecks size={13} />
            <span>Decisions</span>
          </span>
          <strong className="overview-stat-value">{m.decisionCount}</strong>
          <span className="overview-stat-sub">
            {audit.hasAgentMetadata
              ? `${audit.coveragePercent}% of lines explained`
              : 'Pure AST mode'}
          </span>
        </button>

        <button
          type="button"
          className="overview-stat"
          onClick={() => onOpenTab('raw')}
        >
          <span className="overview-stat-label">
            <FileCode2 size={13} />
            <span>Files Changed</span>
          </span>
          <strong className="overview-stat-value">{m.fileCount}</strong>
          <span className="overview-stat-sub">{formatFileBreakdown(m)}</span>
        </button>

        <button
          type="button"
          className={`overview-stat ${
            m.hasTestReport
              ? m.testHasFailures
                ? 'overview-stat-danger'
                : 'overview-stat-ok'
              : ''
          }`}
          onClick={() => onOpenTab('tests')}
        >
          <span className="overview-stat-label">
            <FlaskConical size={13} />
            <span>Tests &amp; Checks</span>
          </span>
          <strong className="overview-stat-value">
            {m.hasTestReport ? (
              m.testHasFailures ? (
                <span className="overview-stat-status">
                  <XCircle size={16} />
                  <span>{m.testFailed} failed</span>
                </span>
              ) : (
                <span className="overview-stat-status">
                  <CheckCircle2 size={16} />
                  <span>
                    {m.testPassed}/{m.testTotal} passed
                  </span>
                </span>
              )
            ) : (
              'Not reported'
            )}
          </strong>
          <span className="overview-stat-sub">{formatTestSubtext(session, m)}</span>
        </button>
      </div>

      {hasReviewActivity && (
        <p className="overview-progress-note">
          <strong>Review progress:</strong>{' '}
          {m.decisionCount > 0 && (
            <>
              {m.approvedDecisions} of {m.decisionCount} decisions approved
              {m.flaggedDecisions > 0 ? ` · ${m.flaggedDecisions} flagged` : ''}
            </>
          )}
          {m.decisionCount > 0 && m.commentCount > 0 ? ' · ' : ''}
          {m.commentCount > 0 && (
            <>
              {m.commentCount} {m.commentCount === 1 ? 'comment' : 'comments'}
            </>
          )}
        </p>
      )}

      {/* Decisions pointer */}
      <section className="overview-section">
        <h2 className="overview-doc-h2">Decisions</h2>
        {session.decisions.length > 0 ? (
          <>
            <p className="overview-section-intro">
              Open a decision below (or from the left sidebar) to see its reasoning and changed
              files:
            </p>
            <ul className="overview-decision-list">
              {session.decisions.map((d) => {
                const st = reviewState.decisionStatus[d.id] ?? 'pending';
                const fileCount = collectDecisionFiles(d, session).length;
                return (
                  <li key={d.id} className="overview-decision-item">
                    <button
                      type="button"
                      className="overview-decision-link"
                      onClick={() => onSelectDecision(d.id)}
                    >
                      <span className="overview-decision-main">
                        <span className="badge badge-neutral">{d.category}</span>
                        <span className="overview-decision-title">{d.title}</span>
                      </span>
                      <span className="overview-decision-meta">
                        <span>
                          {fileCount} {fileCount === 1 ? 'file' : 'files'}
                        </span>
                        {st === 'approved' && (
                          <span className="status-icon approved" aria-label="Approved">
                            <Check size={12} />
                          </span>
                        )}
                        {st === 'flagged' && (
                          <span className="status-icon flagged" aria-label="Flagged">
                            <Flag size={11} />
                          </span>
                        )}
                        <ArrowRight size={12} className="overview-row-arrow" />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="overview-muted-note">
            No agent decisions attached yet. Select any file in the left sidebar to inspect its
            semantic diff, or click <strong>Ask Agent to Explain</strong> in the top bar to group
            these changes into decisions.
          </p>
        )}
      </section>

      {/* Top tabs guide */}
      <section className="overview-section">
        <h2 className="overview-doc-h2">Explore the Tabs</h2>
        <p className="overview-section-intro">
          Use the tabs at the top to switch views depending on what you want to review:
        </p>
        <ul className="overview-tab-guide">
          <li>
            <button
              type="button"
              className="overview-tab-link"
              onClick={() => onOpenTab('decisions')}
            >
              <ListChecks size={13} />
              <span>Decisions</span>
              {m.decisionCount > 0 && (
                <span className="overview-tab-count">{m.decisionCount}</span>
              )}
            </button>
            <span className="overview-tab-desc">
              Read the rationale for each logical change, comment, and approve or flag decisions.
            </span>
          </li>
          <li>
            <button
              type="button"
              className="overview-tab-link"
              onClick={() => onOpenTab('raw')}
            >
              <FileCode2 size={13} />
              <span>Files</span>
              {m.fileCount > 0 && (
                <span className="overview-tab-count">{m.fileCount}</span>
              )}
            </button>
            <span className="overview-tab-desc">
              Inspect diffs across all changed files.
            </span>
          </li>
          <li>
            <button
              type="button"
              className="overview-tab-link"
              onClick={() => onOpenTab('uml')}
            >
              <Boxes size={13} />
              <span>UML Diff</span>
              {umlNodeCount > 0 && (
                <span className="overview-tab-count">{umlNodeCount}</span>
              )}
            </button>
            <span className="overview-tab-desc">
              Visualize structural changes to classes, interfaces, and dependencies.
            </span>
          </li>
          <li>
            <button
              type="button"
              className="overview-tab-link"
              onClick={() => onOpenTab('tests')}
            >
              <FlaskConical size={13} />
              <span>Tests</span>
              {m.hasTestReport && (
                <span
                  className={`overview-tab-count ${
                    m.testHasFailures ? 'danger' : ''
                  }`}
                >
                  {m.testTotal}
                </span>
              )}
            </button>
            <span className="overview-tab-desc">
              Check automated test suites, build or typecheck status, and manual verification steps.
            </span>
          </li>
          <li>
            <button
              type="button"
              className="overview-tab-link"
              onClick={() => onOpenTab('howto')}
            >
              <BookOpen size={13} />
              <span>How To</span>
            </button>
            <span className="overview-tab-desc">
              Browse the searchable guide for reviewing changes, tests, and sending feedback to your
              AI.
            </span>
          </li>
        </ul>
      </section>

      <footer className="overview-doc-footer">
        <span className="overview-tip-text">
          <strong>Tip:</strong> {activeTip}
        </span>
        <button
          type="button"
          className="overview-tip-btn"
          onClick={() => setTipIndex((prev) => (prev + 1) % OVERVIEW_TIPS.length)}
          title="Show another tip"
        >
          <RefreshCw size={11} />
          <span>Next tip</span>
        </button>
      </footer>
    </article>
  );
};

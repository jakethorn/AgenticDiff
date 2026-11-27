import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Boxes,
  Check,
  CheckCircle2,
  Code2,
  FileCode2,
  Flag,
  FlaskConical,
  GitBranch,
  Layers,
  ListChecks,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AgentDecision,
  ApprovalStatus,
  Correspondence,
  DiffSession,
  ReviewComment,
  ReviewState,
} from '../core/types.js';
import {
  buildFileTree,
  computeFileReviewStatuses,
  filterFilesForTree,
  getAncestorFolderKeys,
  normalizeTreeQuery,
} from '../core/file-tree.js';
import { DiffBridge, type BridgeCapabilities } from './bridge.js';
import {
  collectDecisionFiles,
  DecisionsView,
} from './components/DecisionsView.js';
import { FileDiffCard } from './components/FileDiffCard.js';
import { FileTree } from './components/FileTree.js';
import { HowToView } from './components/HowToView.js';
import { OverviewSummary } from './components/OverviewSummary.js';
import { RawDiffView } from './components/RawDiffView.js';
import { ReviewFooter } from './components/ReviewFooter.js';
import { SettingsDialog } from './components/SettingsDialog.js';
import { TestsView } from './components/TestsView.js';
import { UmlDiffView } from './components/UmlDiffView.js';
import { formatExplainRequestForAgent, formatReviewForAgent } from './review-format.js';

type ActiveTab = 'workspace' | 'decisions' | 'tests' | 'uml' | 'raw' | 'howto';
type RailSelection =
  | { kind: 'all' }
  | { kind: 'decision'; id: string }
  | { kind: 'unexplained' }
  | { kind: 'file'; path: string };

function baselineValue(session: DiffSession): string {
  if (session.baseline.kind === 'git') return `git:${session.baseline.ref}`;
  if (session.baseline.kind === 'snapshot') return `snap:${session.baseline.snapshotId}`;
  return `demo:${session.baseline.demoId ?? 'ts'}`;
}

export const App: React.FC = () => {
  const bridgeRef = useRef<DiffBridge | null>(null);
  if (!bridgeRef.current) {
    bridgeRef.current = new DiffBridge();
  }
  const bridge = bridgeRef.current;

  const [session, setSession] = useState<DiffSession | null>(null);
  const [reviewState, setReviewState] = useState<ReviewState | null>(null);
  const [capabilities, setCapabilities] = useState<BridgeCapabilities>(bridge.getCapabilities());
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [loading, setLoading] = useState(true);
  const [loadingMsg, setLoadingMsg] = useState('Connecting…');
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('workspace');
  const [railOpen, setRailOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth > 760
  );
  const [selection, setSelection] = useState<RailSelection>({ kind: 'all' });
  const [decisionsSelectedId, setDecisionsSelectedId] = useState<string | undefined>(undefined);
  const [selectedTestItemId, setSelectedTestItemId] = useState<string | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');
  const [bufferLines, setBufferLines] = useState<number>(5);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [decisionCommentDrafts, setDecisionCommentDrafts] = useState<Record<string, string>>({});
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [collapsedFileCards, setCollapsedFileCards] = useState<Set<string>>(() => new Set());
  const [decisionExpandedCards, setDecisionExpandedCards] = useState<Set<string>>(() => new Set());

  const defaultCardLayout: 'split' | 'unified' =
    typeof window !== 'undefined' && window.innerWidth >= 900 ? 'split' : 'unified';

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    setDecisionsSelectedId(undefined);
    setSelectedTestItemId(undefined);
  }, [session?.sessionId]);

  useEffect(() => {
    let mounted = true;
    bridge
      .connect({
        onSession: (next) => {
          if (!mounted) return;
          setSession(next);
          setReviewState(next.reviewState);
          setError(null);
          setSelection({ kind: 'all' });
        },
        onLoading: (isLoading, msg) => {
          if (!mounted) return;
          setLoading(isLoading);
          if (msg) setLoadingMsg(msg);
        },
        onError: (errMsg) => {
          if (!mounted) return;
          setError(errMsg);
        },
        onThemeChange: (nextTheme) => {
          if (!mounted) return;
          setTheme(nextTheme);
        },
      })
      .then((caps) => {
        if (!mounted) return;
        setCapabilities(caps);
        setTheme(caps.theme);
      });

    return () => {
      mounted = false;
    };
  }, [bridge]);

  const persistReview = useCallback(
    async (updater: (prev: ReviewState) => ReviewState) => {
      if (!session || !reviewState) return;
      const next = updater(reviewState);
      setReviewState(next);
      try {
        await bridge.saveReviewState(session.sessionId, next);
      } catch (err) {
        showToast(
          `Could not save review state: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    },
    [bridge, reviewState, session, showToast]
  );

  const handleSetDecisionStatus = useCallback(
    (decisionId: string, status: ApprovalStatus) => {
      void persistReview((prev) => ({
        ...prev,
        decisionStatus: { ...prev.decisionStatus, [decisionId]: status },
      }));
    },
    [persistReview]
  );

  const handleSetCorrespondencesStatus = useCallback(
    (corrIds: string[], status: ApprovalStatus) => {
      void persistReview((prev) => {
        const nextMap = { ...prev.correspondenceStatus };
        for (const id of corrIds) nextMap[id] = status;
        return { ...prev, correspondenceStatus: nextMap };
      });
    },
    [persistReview]
  );

  const handleAddComment = useCallback(
    (comment: Omit<ReviewComment, 'id' | 'createdAt'>) => {
      const full: ReviewComment = {
        ...comment,
        id: `cmt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
      };
      void persistReview((prev) => ({
        ...prev,
        comments: [...prev.comments, full],
      }));
    },
    [persistReview]
  );

  const handleDeleteComment = useCallback(
    (commentId: string) => {
      void persistReview((prev) => ({
        ...prev,
        comments: prev.comments.filter((c) => c.id !== commentId),
      }));
    },
    [persistReview]
  );

  const handleBaselineChange = async (encoded: string) => {
    if (!session) return;
    setLoading(true);
    setLoadingMsg('Re-analyzing diff…');
    try {
      let next: DiffSession;
      if (encoded.startsWith('demo:')) {
        const demoId = encoded.slice('demo:'.length) === 'cpp' ? 'cpp' : 'ts';
        next = await bridge.reanalyze({ demoId });
      } else if (encoded.startsWith('snap:')) {
        next = await bridge.reanalyze({
          snapshotId: encoded.slice('snap:'.length),
          preserveDecisionsFromSessionId: session.sessionId,
        });
      } else if (encoded.startsWith('git:')) {
        next = await bridge.reanalyze({
          baseline: encoded.slice('git:'.length),
          preserveDecisionsFromSessionId: session.sessionId,
        });
      } else {
        next = await bridge.reanalyze({
          preserveDecisionsFromSessionId: session.sessionId,
        });
      }
      setSession(next);
      setReviewState(next.reviewState);
      setSelection({ kind: 'all' });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    if (!session) return;
    await handleBaselineChange(baselineValue(session));
  };

  const handleSendReview = async () => {
    if (!session || !reviewState) return;
    const text = formatReviewForAgent(session, reviewState);
    try {
      const outcome = await bridge.sendFeedbackToAgent(text);
      if (outcome === 'sent') {
        showToast('Sent structured review to agent');
      } else if (outcome === 'context_attached') {
        showToast('Attached review to your next message');
      } else {
        showToast('Copied structured Markdown review to clipboard');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAskExplain = async () => {
    if (!session) return;
    const text = formatExplainRequestForAgent(session);
    try {
      const outcome = await bridge.sendFeedbackToAgent(text);
      if (outcome === 'sent') {
        showToast('Asked agent to group & explain these changes');
      } else if (outcome === 'context_attached') {
        showToast('Attached explanation request to your next message');
      } else {
        showToast('Copied explanation prompt to clipboard');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    setCollapsedFolders(new Set());
    setCollapsedFileCards(new Set());
    setDecisionExpandedCards(new Set());
    setDecisionCommentDrafts({});
  }, [session?.sessionId]);

  const activeWorkspaceDecisionId = selection.kind === 'decision' ? selection.id : '';
  useEffect(() => {
    setDecisionExpandedCards(new Set());
  }, [activeWorkspaceDecisionId]);

  const fullFileTree = useMemo(
    () => (session ? buildFileTree(session.files) : []),
    [session]
  );

  const fileStatusByPath = useMemo(() => {
    const map = new Map<string, DiffSession['files'][number]['status']>();
    if (!session) return map;
    for (const f of session.files) {
      map.set(f.path, f.status);
    }
    return map;
  }, [session]);

  const fileReviewStatuses = useMemo(() => {
    if (!session || !reviewState) return {};
    return computeFileReviewStatuses(
      session.files,
      session.correspondences,
      reviewState.correspondenceStatus
    );
  }, [reviewState, session]);

  const totalLineDelta = useMemo(() => {
    if (!session) return { added: 0, deleted: 0 };
    let added = 0;
    let deleted = 0;
    for (const f of session.files) {
      added += f.addedLines;
      deleted += f.deletedLines;
    }
    return { added, deleted };
  }, [session]);

  const oldPathByNewPath = useMemo(() => {
    const map = new Map<string, string>();
    if (!session) return map;
    for (const f of session.files) {
      if (f.oldPath) map.set(f.path, f.oldPath);
    }
    return map;
  }, [session]);

  const handleSetFileCardCollapsed = useCallback((filePath: string, nextCollapsed: boolean) => {
    setCollapsedFileCards((prev) => {
      if (nextCollapsed === prev.has(filePath)) return prev;
      const next = new Set(prev);
      if (nextCollapsed) {
        next.add(filePath);
      } else {
        next.delete(filePath);
      }
      return next;
    });
  }, []);

  const handleToggleFolder = useCallback((folderKey: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderKey)) {
        next.delete(folderKey);
      } else {
        next.add(folderKey);
      }
      return next;
    });
  }, []);

  const handleSetAllCollapsed = useCallback((folderKeys: string[], collapsed: boolean) => {
    setCollapsedFolders(collapsed ? new Set(folderKeys) : new Set());
  }, []);

  const handleRevealFile = useCallback(
    (filePath: string) => {
      const ancestors = getAncestorFolderKeys(fullFileTree, filePath);
      if (ancestors.length === 0) return;
      setCollapsedFolders((prev) => {
        if (!ancestors.some((key) => prev.has(key))) return prev;
        const next = new Set(prev);
        for (const key of ancestors) next.delete(key);
        return next;
      });
    },
    [fullFileTree]
  );

  useEffect(() => {
    if (selection.kind === 'file') {
      handleRevealFile(selection.path);
    }
  }, [handleRevealFile, selection]);

  const changedCorrespondences = useMemo(() => {
    if (!session) return [];
    return session.correspondences.filter((c) => c.kind !== 'unchanged');
  }, [session]);

  const matchesCorrespondenceQuery = useCallback(
    (c: Correspondence, q: string): boolean => {
      const normQ = normalizeTreeQuery(q);
      if (c.title.toLowerCase().includes(q)) return true;
      if (c.primaryFilePath.toLowerCase().includes(normQ)) return true;
      if (
        c.filePaths.some(
          (fp) =>
            fp.toLowerCase().includes(normQ) ||
            (oldPathByNewPath.get(fp)?.toLowerCase().includes(normQ) ?? false)
        )
      ) {
        return true;
      }
      if (c.agentNote?.toLowerCase().includes(q)) return true;
      return c.intraDiff.lines.some(
        (l) =>
          l.oldText?.toLowerCase().includes(q) || l.newText?.toLowerCase().includes(q)
      );
    },
    [oldPathByNewPath]
  );

  const workspaceVisibleFiles = useMemo(() => {
    if (!session) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return session.files;
    const matchedCorrPaths = new Set<string>();
    for (const c of changedCorrespondences) {
      if (matchesCorrespondenceQuery(c, q)) {
        matchedCorrPaths.add(c.primaryFilePath);
        for (const fp of c.filePaths) matchedCorrPaths.add(fp);
      }
    }
    return filterFilesForTree(session.files, searchQuery, matchedCorrPaths);
  }, [changedCorrespondences, matchesCorrespondenceQuery, searchQuery, session]);

  const filteredCorrespondences = useMemo(() => {
    if (!session) return [];
    let list: Correspondence[] = changedCorrespondences;

    if (selection.kind === 'decision') {
      list = list.filter((c) => c.decisionIds.includes(selection.id));
    } else if (selection.kind === 'unexplained') {
      const unexp = new Set(session.coverageAudit.unexplainedCorrespondenceIds);
      list = list.filter((c) => unexp.has(c.id));
    } else if (selection.kind === 'file') {
      list = list.filter((c) => c.filePaths.includes(selection.path));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((c) => matchesCorrespondenceQuery(c, q));
    }

    return list;
  }, [
    changedCorrespondences,
    matchesCorrespondenceQuery,
    searchQuery,
    selection,
    session,
  ]);

  // Group filtered correspondences into ONE merged view per file
  const groupedByFile = useMemo(() => {
    if (!session) return [];
    const byFile = new Map<string, Correspondence[]>();
    for (const corr of filteredCorrespondences) {
      const fp = corr.primaryFilePath;
      const arr = byFile.get(fp) ?? [];
      arr.push(corr);
      byFile.set(fp, arr);
    }

    // Preserve session.files ordering
    const result: Array<{ filePath: string; correspondences: Correspondence[] }> = [];
    for (const f of session.files) {
      const corrs = byFile.get(f.path);
      if (corrs && corrs.length > 0) {
        result.push({ filePath: f.path, correspondences: corrs });
        byFile.delete(f.path);
      }
    }
    for (const [fp, corrs] of byFile.entries()) {
      result.push({ filePath: fp, correspondences: corrs });
    }
    return result;
  }, [filteredCorrespondences, session]);

  const selectedDecision = useMemo<AgentDecision | null>(() => {
    if (!session || selection.kind !== 'decision') return null;
    return session.decisions.find((d) => d.id === selection.id) ?? null;
  }, [selection, session]);

  const showOverviewLanding =
    selection.kind === 'all' &&
    searchQuery.trim().length === 0 &&
    Boolean(session && session.files.length > 0);

  if (loading && !session) {
    return (
      <div className="app-shell">
        <div className="empty-state" style={{ flex: 1 }}>
          <RefreshCw size={24} />
          <div>{loadingMsg}</div>
        </div>
      </div>
    );
  }

  if (error && !session) {
    return (
      <div className="app-shell">
        <div className="empty-state" style={{ flex: 1 }}>
          <AlertTriangle size={28} style={{ color: 'var(--danger)' }} />
          <strong>Failed to load semantic diff</strong>
          <div style={{ maxWidth: 460 }}>{error}</div>
        </div>
      </div>
    );
  }

  if (!session || !reviewState) {
    return (
      <div className="app-shell">
        <div className="empty-state" style={{ flex: 1 }}>
          <Layers size={28} />
          <strong>Waiting for diff session…</strong>
          <div>Run `present_diff` or `open_diff_viewer` to inspect semantic changes.</div>
        </div>
      </div>
    );
  }

  const audit = session.coverageAudit;
  const unexplainedCount = audit.unexplainedCorrespondenceIds.length;

  return (
    <div className="app-shell">
      {/* ==================== TOP BAR ==================== */}
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setRailOpen((v) => !v)}
            title="Toggle navigation rail"
          >
            <PanelLeft size={14} />
          </button>

          <div className="brand">
            <span className="brand-icon">
              <GitBranch size={14} />
            </span>
            <span>AgenticDiff</span>
          </div>

          <select
            className="baseline-select"
            value={baselineValue(session)}
            onChange={(e) => void handleBaselineChange(e.target.value)}
            title="Select baseline ref or snapshot"
          >
            {session.availableBaselines.map((b) => {
              const val =
                b.kind === 'git'
                  ? `git:${b.ref}`
                  : b.kind === 'snapshot'
                    ? `snap:${b.snapshotId}`
                    : `demo:${b.demoId ?? 'ts'}`;
              return (
                <option key={val} value={val}>
                  {b.label}
                </option>
              );
            })}
          </select>

          <button
            type="button"
            className="icon-btn"
            onClick={() => void handleRefresh()}
            disabled={loading}
            title="Refresh diff from disk"
          >
            <RefreshCw size={13} />
          </button>
        </div>

        <div className="topbar-right">
          {audit.hasAgentMetadata ? (
            <button
              type="button"
              className={`audit-pill ${unexplainedCount === 0 ? 'ok' : 'warn'}`}
              onClick={() => {
                setActiveTab('workspace');
                if (unexplainedCount > 0) {
                  setSelection({ kind: 'unexplained' });
                } else {
                  setSelection({ kind: 'all' });
                }
              }}
              title="Deterministic coverage audit comparing agent decisions against actual changed lines"
            >
              {unexplainedCount === 0 ? (
                <>
                  <CheckCircle2 size={13} />
                  <span>
                    100% Explained ({audit.mappedChangedLines}/{audit.totalChangedLines} lines)
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle size={13} />
                  <span>
                    {audit.coveragePercent}% Explained · {unexplainedCount} Unexplained
                  </span>
                </>
              )}
            </button>
          ) : (
            <>
              <span className="audit-pill neutral" title="No agent decisions supplied yet; showing deterministic AST alignment">
                <Code2 size={13} />
                <span>Pure AST Mode</span>
              </span>
              {(capabilities.canSendMessage ||
                capabilities.canUpdateContext ||
                capabilities.mode === 'standalone') && (
                <button
                  type="button"
                  className="icon-btn primary"
                  onClick={() => void handleAskExplain()}
                >
                  <Sparkles size={13} />
                  <span>Ask Agent to Explain</span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={() => setSettingsOpen(true)}
            title="Settings"
            aria-label="Open settings"
          >
            <Settings size={14} />
          </button>
        </div>
      </header>

      {/* ==================== MODE TABS ==================== */}
      <nav className="tabbar">
        <div className="tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'workspace' ? 'active' : ''}`}
            onClick={() => setActiveTab('workspace')}
          >
            <Layers size={14} />
            <span>Overview</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'decisions' ? 'active' : ''}`}
            onClick={() => setActiveTab('decisions')}
          >
            <ListChecks size={14} />
            <span>Decisions</span>
            {session.decisions.length > 0 && (
              <span className="tab-badge">{session.decisions.length}</span>
            )}
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'raw' ? 'active' : ''}`}
            onClick={() => setActiveTab('raw')}
          >
            <FileCode2 size={14} />
            <span>Files</span>
            {session.files.length > 0 && (
              <span className="tab-badge">{session.files.length}</span>
            )}
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'uml' ? 'active' : ''}`}
            onClick={() => setActiveTab('uml')}
          >
            <Boxes size={14} />
            <span>UML Diff</span>
            {session.umlGraph && session.umlGraph.nodes.length > 0 && (
              <span className="tab-badge">{session.umlGraph.nodes.length}</span>
            )}
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'tests' ? 'active' : ''}`}
            onClick={() => setActiveTab('tests')}
          >
            <FlaskConical size={14} />
            <span>Tests</span>
            {session.testReport && (
              <span
                className={`tab-badge ${
                  session.testReport.totals.hasFailures ? 'tab-badge-danger' : ''
                }`}
              >
                {session.testReport.totals.totalCases +
                  session.testReport.totals.totalChecks +
                  session.testReport.totals.totalManual}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          className={`tab-btn tab-btn-right ${activeTab === 'howto' ? 'active' : ''}`}
          onClick={() => setActiveTab('howto')}
        >
          <BookOpen size={14} />
          <span>How To</span>
        </button>
      </nav>

      {/* ==================== TAB CONTENT ==================== */}
      {activeTab === 'workspace' && (
        <div className="workspace">
          <aside className={`rail ${railOpen ? '' : 'collapsed'}`}>
            <div className="rail-search">
              <Search size={13} className="rail-search-icon" />
              <input
                type="text"
                placeholder="Search symbols, files, code…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="rail-section">
              <button
                type="button"
                className={`rail-item ${selection.kind === 'all' ? 'selected' : ''}`}
                onClick={() => setSelection({ kind: 'all' })}
              >
                <div className="rail-item-top">
                  <span className="rail-item-title">All Changes</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                    <span className="delta-add">+{totalLineDelta.added}</span>
                    <span className="delta-del">-{totalLineDelta.deleted}</span>
                  </span>
                </div>
                <div className="rail-item-meta">
                  <span>
                    {session.decisions.length}{' '}
                    {session.decisions.length === 1 ? 'decision' : 'decisions'}
                  </span>
                  <span>·</span>
                  <span>
                    {session.files.length} {session.files.length === 1 ? 'file' : 'files'}
                  </span>
                </div>
              </button>
            </div>

            {audit.hasAgentMetadata && unexplainedCount > 0 && (
              <div className="rail-section">
                <div className="rail-section-title">
                  <span>Coverage Audit Alert</span>
                </div>
                <button
                  type="button"
                  className={`rail-item unexplained-item ${
                    selection.kind === 'unexplained' ? 'selected' : ''
                  }`}
                  onClick={() => setSelection({ kind: 'unexplained' })}
                >
                  <div className="rail-item-top">
                    <span
                      className="rail-item-title"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--warning)' }}
                    >
                      <AlertTriangle size={13} />
                      Unexplained Changes
                    </span>
                    <span className="badge badge-unexplained">{unexplainedCount}</span>
                  </div>
                  <div className="rail-item-meta">
                    <span>{audit.unexplainedChangedLines} changed lines not in decisions</span>
                  </div>
                </button>
              </div>
            )}

            <div className="rail-section">
              <div className="rail-section-title">
                <span>Decisions ({session.decisions.length})</span>
              </div>
              {session.decisions.map((d) => {
                const st = reviewState.decisionStatus[d.id] ?? 'pending';
                const isSel = selection.kind === 'decision' && selection.id === d.id;
                const fileCount = collectDecisionFiles(d, session).length;
                return (
                  <button
                    key={d.id}
                    type="button"
                    className={`rail-item ${isSel ? 'selected' : ''}`}
                    onClick={() => {
                      setSelection({ kind: 'decision', id: d.id });
                      setDecisionsSelectedId(d.id);
                    }}
                  >
                    <div className="rail-item-top">
                      <span className="rail-item-title">{d.title}</span>
                      {st === 'approved' ? (
                        <span className="status-icon approved" title="Status: approved" aria-label="Approved">
                          <Check size={13} />
                        </span>
                      ) : st === 'flagged' ? (
                        <span className="status-icon flagged" title="Status: flagged" aria-label="Flagged">
                          <Flag size={12} />
                        </span>
                      ) : (
                        <span className="status-dot pending" title="Status: pending" />
                      )}
                    </div>
                    <div className="rail-item-meta">
                      <span>{d.category}</span>
                      <span>·</span>
                      <span>
                        {fileCount} {fileCount === 1 ? 'file' : 'files'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <FileTree
              title="Files"
              files={workspaceVisibleFiles}
              totalFileCount={session.files.length}
              selectedPath={selection.kind === 'file' ? selection.path : null}
              collapsedFolders={collapsedFolders}
              isFiltering={searchQuery.trim().length > 0}
              filterKey={searchQuery.trim().toLowerCase()}
              hasAgentMetadata={audit.hasAgentMetadata}
              fileReviewStatuses={fileReviewStatuses}
              onSelectFile={(path) => {
                setSelection({ kind: 'file', path });
                handleSetFileCardCollapsed(path, false);
              }}
              onToggleFolder={handleToggleFolder}
              onSetAllCollapsed={handleSetAllCollapsed}
            />
          </aside>

          <main className="canvas">
            {audit.hintWarnings.length > 0 && (
              <div className="warning-list">
                <strong>Agent Hint Validation Warnings:</strong>
                {audit.hintWarnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}

            {showOverviewLanding ? (
              <OverviewSummary
                session={session}
                reviewState={reviewState}
                onSelectDecision={(decId) => {
                  setSelection({ kind: 'decision', id: decId });
                  setDecisionsSelectedId(decId);
                }}
                onOpenTab={(tab) => setActiveTab(tab)}
              />
            ) : (
              <>
                {selectedDecision && (() => {
                  const decision = selectedDecision;
                  const decisionComments = reviewState.comments.filter(
                    (c) => c.targetType === 'decision' && c.targetId === decision.id
                  );
                  const draft = decisionCommentDrafts[decision.id] ?? '';
                  return (
                    <section key={decision.id} className="decision-banner">
                      <div className="decision-banner-head">
                        <div className="decision-title-row">
                          <span className="badge badge-neutral">{decision.category}</span>
                          <h2 className="decision-title">{decision.title}</h2>
                          <span className="delta-add">+{decision.lineDelta.added}</span>
                          <span className="delta-del">-{decision.lineDelta.deleted}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className={`icon-btn ${
                              reviewState.decisionStatus[decision.id] === 'approved'
                                ? 'active-approved'
                                : ''
                            }`}
                            onClick={() =>
                              handleSetDecisionStatus(
                                decision.id,
                                reviewState.decisionStatus[decision.id] === 'approved'
                                  ? 'pending'
                                  : 'approved'
                              )
                            }
                          >
                            <Check size={13} />
                            <span>Approve Decision</span>
                          </button>
                          <button
                            type="button"
                            className={`icon-btn ${
                              reviewState.decisionStatus[decision.id] === 'flagged'
                                ? 'active-flagged'
                                : ''
                            }`}
                            onClick={() =>
                              handleSetDecisionStatus(
                                decision.id,
                                reviewState.decisionStatus[decision.id] === 'flagged'
                                  ? 'pending'
                                  : 'flagged'
                              )
                            }
                          >
                            <Flag size={13} />
                            <span>Flag</span>
                          </button>
                        </div>
                      </div>

                      <p className="decision-rationale">{decision.rationale}</p>

                      {decision.warnings.length > 0 && (
                        <div className="warning-list">
                          {decision.warnings.map((w, i) => (
                            <div key={i}>• {w}</div>
                          ))}
                        </div>
                      )}

                      <div className="decision-banner-comments">
                        <div className="decision-detail-section-title">
                          Comments ({decisionComments.length})
                        </div>

                        {decisionComments.map((c) => (
                          <div key={c.id} className="comment-item">
                            <div className="comment-body">{c.body}</div>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ height: 22, padding: '0 5px', border: 'none' }}
                              onClick={() => handleDeleteComment(c.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))}

                        <form
                          className="comment-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!draft.trim()) return;
                            handleAddComment({
                              targetType: 'decision',
                              targetId: decision.id,
                              targetLabel: `Decision: ${decision.title}`,
                              body: draft.trim(),
                            });
                            setDecisionCommentDrafts((prev) => ({ ...prev, [decision.id]: '' }));
                          }}
                        >
                          <input
                            type="text"
                            className="comment-input"
                            style={{ minHeight: 30, height: 30, padding: '0 10px' }}
                            placeholder="Comment on this decision…"
                            value={draft}
                            onChange={(e) =>
                              setDecisionCommentDrafts((prev) => ({
                                ...prev,
                                [decision.id]: e.target.value,
                              }))
                            }
                          />
                          <button type="submit" className="icon-btn">
                            Comment
                          </button>
                        </form>
                      </div>
                    </section>
                  );
                })()}

                {selection.kind === 'unexplained' && (
                  <section className="decision-banner unexplained">
                    <div className="decision-title-row">
                      <AlertTriangle size={16} style={{ color: 'var(--warning)' }} />
                      <h2 className="decision-title">Unexplained Changes</h2>
                    </div>
                    <p className="decision-rationale" style={{ color: 'var(--text-primary)' }}>
                      These changes ({audit.unexplainedChangedLines} changed lines) were not referenced
                      by any agent decision. Inspect them carefully or flag them to ask the agent why
                      they changed.
                    </p>
                  </section>
                )}

                {/* One Merged FileDiffCard per File */}
                {groupedByFile.length === 0 && !selectedDecision ? (
                  <div className="empty-state" style={{ flex: 1 }}>
                    <Layers size={28} />
                    <strong>
                      {changedCorrespondences.length === 0
                        ? 'No changes detected'
                        : 'No matching changes'}
                    </strong>
                    <div>
                      {changedCorrespondences.length === 0
                        ? 'Working tree matches the selected baseline.'
                        : 'Try clearing the active search.'}
                    </div>
                  </div>
                ) : (
                  groupedByFile.map(({ filePath, correspondences }) => {
                    const corrIdSet = new Set(correspondences.map((c) => c.id));
                    const fileComments = reviewState.comments.filter(
                      (c) =>
                        c.targetType === 'correspondence' &&
                        (corrIdSet.has(c.targetId) || c.filePath === filePath)
                    );

                    return (
                      <FileDiffCard
                        key={filePath}
                        filePath={filePath}
                        fileStatus={fileStatusByPath.get(filePath)}
                        correspondences={correspondences}
                        entities={session.entities}
                        fileContext={session.fileContexts?.[filePath]}
                        decisions={session.decisions}
                        hasAgentMetadata={audit.hasAgentMetadata}
                        correspondenceStatus={reviewState.correspondenceStatus}
                        comments={fileComments}
                        bufferLines={bufferLines}
                        defaultLayout={defaultCardLayout}
                        collapsed={
                          selection.kind === 'decision'
                            ? !decisionExpandedCards.has(filePath)
                            : collapsedFileCards.has(filePath)
                        }
                        autoCollapseOnReview={groupedByFile.length > 1}
                        onToggleCollapsed={(next) => {
                          if (selection.kind === 'decision') {
                            setDecisionExpandedCards((prev) => {
                              const updated = new Set(prev);
                              if (next) {
                                updated.delete(filePath);
                              } else {
                                updated.add(filePath);
                              }
                              return updated;
                            });
                          } else {
                            handleSetFileCardCollapsed(filePath, next);
                          }
                        }}
                        onSetCorrespondencesStatus={handleSetCorrespondencesStatus}
                        onAddComment={(corrId, label, body) =>
                          handleAddComment({
                            targetType: 'correspondence',
                            targetId: corrId,
                            targetLabel: label,
                            filePath,
                            body,
                          })
                        }
                        onDeleteComment={handleDeleteComment}
                        onSelectDecision={(decId) => setSelection({ kind: 'decision', id: decId })}
                      />
                    );
                  })
                )}
              </>
            )}
          </main>
        </div>
      )}

      {activeTab === 'decisions' && (
        <DecisionsView
          session={session}
          reviewState={reviewState}
          railOpen={railOpen}
          selectedDecisionId={decisionsSelectedId}
          onSelectDecision={setDecisionsSelectedId}
          onSetDecisionStatus={handleSetDecisionStatus}
          onAddComment={handleAddComment}
          onDeleteComment={handleDeleteComment}
          onOpenInRawDiff={(fp) => {
            setSelection({ kind: 'file', path: fp });
            handleRevealFile(fp);
            setActiveTab('raw');
          }}
        />
      )}

      {activeTab === 'tests' && (
        <TestsView
          session={session}
          railOpen={railOpen}
          selectedItemId={selectedTestItemId}
          onSelectItem={setSelectedTestItemId}
          onOpenInRawDiff={(fp) => {
            setSelection({ kind: 'file', path: fp });
            handleRevealFile(fp);
            setActiveTab('raw');
          }}
          onSelectDecision={(decId) => {
            setDecisionsSelectedId(decId);
            setActiveTab('decisions');
          }}
        />
      )}

      {activeTab === 'uml' && (
        <UmlDiffView
          session={session}
          reviewState={reviewState}
          bufferLines={bufferLines}
          onSetCorrespondencesStatus={handleSetCorrespondencesStatus}
          onOpenInWorkspace={(fp) => {
            setActiveTab('workspace');
            setSelection({ kind: 'file', path: fp });
            handleSetFileCardCollapsed(fp, false);
          }}
        />
      )}

      {activeTab === 'raw' && (
        <RawDiffView
          sessionId={session.sessionId}
          files={session.files}
          initialFilePath={selection.kind === 'file' ? selection.path : undefined}
          bufferLines={bufferLines}
          railOpen={railOpen}
          collapsedFolders={collapsedFolders}
          hasAgentMetadata={audit.hasAgentMetadata}
          fileReviewStatuses={fileReviewStatuses}
          onToggleFolder={handleToggleFolder}
          onSetAllCollapsed={handleSetAllCollapsed}
          onRevealFile={handleRevealFile}
          bridge={bridge}
        />
      )}

      {activeTab === 'howto' && (
        <HowToView
          railOpen={railOpen}
          onOpenTab={(tab) => setActiveTab(tab)}
        />
      )}

      {/* ==================== REVIEW FOOTER ==================== */}
      <ReviewFooter
        session={session}
        reviewState={reviewState}
        capabilities={capabilities}
        onAddGeneralComment={(body) =>
          handleAddComment({
            targetType: 'general',
            targetId: 'general',
            targetLabel: 'General Review Note',
            body,
          })
        }
        onSendReview={() => void handleSendReview()}
      />

      <SettingsDialog
        open={settingsOpen}
        bufferLines={bufferLines}
        theme={theme}
        onChangeBufferLines={setBufferLines}
        onChangeTheme={setTheme}
        onClose={() => setSettingsOpen(false)}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

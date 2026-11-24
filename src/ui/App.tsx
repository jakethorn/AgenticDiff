import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Columns2,
  FileCode2,
  Flag,
  GitBranch,
  Layers,
  ListChecks,
  Moon,
  Network,
  PanelLeft,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import type {
  ApprovalStatus,
  Correspondence,
  DiffSession,
  ReviewComment,
  ReviewState,
} from '../core/types.js';
import { DiffBridge, type BridgeCapabilities } from './bridge.js';
import { RawDiffView } from './components/RawDiffView.js';
import { ReviewFooter } from './components/ReviewFooter.js';
import { SymbolCard } from './components/SymbolCard.js';
import { formatExplainRequestForAgent, formatReviewForAgent } from './review-format.js';

type ActiveTab = 'workspace' | 'raw' | 'walkthrough' | 'semantic-file' | 'graph';
type RailSelection =
  | { kind: 'all' }
  | { kind: 'decision'; id: string }
  | { kind: 'unexplained' }
  | { kind: 'file'; path: string };
type KindFilter = 'all' | 'relocated' | 'split_merge' | 'flagged';

function baselineValue(session: DiffSession): string {
  if (session.baseline.kind === 'git') return `git:${session.baseline.ref}`;
  if (session.baseline.kind === 'snapshot') return `snap:${session.baseline.snapshotId}`;
  return 'demo';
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
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [decisionCommentDraft, setDecisionCommentDraft] = useState('');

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

  const handleSetCorrStatus = useCallback(
    (corrId: string, status: ApprovalStatus) => {
      void persistReview((prev) => ({
        ...prev,
        correspondenceStatus: { ...prev.correspondenceStatus, [corrId]: status },
      }));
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
      if (encoded.startsWith('snap:')) {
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

  const handleOpenFile = async (filePath: string) => {
    if (!session) return;
    const opened = await bridge.openWorkspaceFile(session.repoRoot, filePath);
    if (!opened) {
      setSelection({ kind: 'file', path: filePath });
      showToast(`Filtered to ${filePath}`);
    }
  };

  const handleJumpToCorrespondence = (corrId: string) => {
    setSelection({ kind: 'all' });
    setKindFilter('all');
    setSearchQuery('');
    window.setTimeout(() => {
      const el = document.getElementById(`card-${corrId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const changedCorrespondences = useMemo(() => {
    if (!session) return [];
    return session.correspondences.filter((c) => c.kind !== 'unchanged');
  }, [session]);

  const unchangedCorrespondences = useMemo(() => {
    if (!session) return [];
    return session.correspondences.filter((c) => c.kind === 'unchanged');
  }, [session]);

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

    if (kindFilter === 'relocated') {
      list = list.filter(
        (c) => c.kind === 'renamed' || c.kind === 'moved' || c.kind === 'renamed_and_moved'
      );
    } else if (kindFilter === 'split_merge') {
      list = list.filter((c) => c.kind === 'split' || c.kind === 'merged');
    } else if (kindFilter === 'flagged' && reviewState) {
      list = list.filter((c) => reviewState.correspondenceStatus[c.id] === 'flagged');
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((c) => {
        if (c.title.toLowerCase().includes(q)) return true;
        if (c.primaryFilePath.toLowerCase().includes(q)) return true;
        if (c.agentNote?.toLowerCase().includes(q)) return true;
        return c.intraDiff.lines.some(
          (l) =>
            l.oldText?.toLowerCase().includes(q) || l.newText?.toLowerCase().includes(q)
        );
      });
    }

    return list;
  }, [changedCorrespondences, kindFilter, reviewState, searchQuery, selection, session]);

  const selectedDecision = useMemo(() => {
    if (!session || selection.kind !== 'decision') return null;
    return session.decisions.find((d) => d.id === selection.id) ?? null;
  }, [selection, session]);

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
                    : 'demo';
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

          {capabilities.mode === 'standalone' && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              title="Toggle light/dark theme"
            >
              {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
            </button>
          )}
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
            <span>Workspace</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'raw' ? 'active' : ''}`}
            onClick={() => setActiveTab('raw')}
          >
            <FileCode2 size={14} />
            <span>Raw Diff</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'walkthrough' ? 'active' : ''}`}
            onClick={() => setActiveTab('walkthrough')}
          >
            <ListChecks size={14} />
            <span>Walkthrough</span>
            <span className="tab-badge">M2</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'semantic-file' ? 'active' : ''}`}
            onClick={() => setActiveTab('semantic-file')}
          >
            <Columns2 size={14} />
            <span>Semantic File</span>
            <span className="tab-badge">M2</span>
          </button>

          <button
            type="button"
            className={`tab-btn ${activeTab === 'graph' ? 'active' : ''}`}
            onClick={() => setActiveTab('graph')}
          >
            <Network size={14} />
            <span>Refactor Graph</span>
            <span className="tab-badge">M2</span>
          </button>
        </div>

        <div className="summary-strip" title={session.summary}>
          {session.summary}
        </div>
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
                  <span className="rail-item-title">All Semantic Changes</span>
                  <span className="badge badge-neutral">{changedCorrespondences.length}</span>
                </div>
                <div className="rail-item-meta">
                  <span>{session.files.length} files</span>
                  <span>·</span>
                  <span>{session.decisions.length} decisions</span>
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

            {session.decisions.length > 0 && (
              <div className="rail-section">
                <div className="rail-section-title">
                  <span>Agent Decisions ({session.decisions.length})</span>
                </div>
                {session.decisions.map((d) => {
                  const st = reviewState.decisionStatus[d.id] ?? 'pending';
                  const isSel = selection.kind === 'decision' && selection.id === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className={`rail-item ${isSel ? 'selected' : ''}`}
                      onClick={() => setSelection({ kind: 'decision', id: d.id })}
                    >
                      <div className="rail-item-top">
                        <span className="rail-item-title">{d.title}</span>
                        <span className={`status-dot ${st}`} title={`Status: ${st}`} />
                      </div>
                      <div className="rail-item-meta">
                        <span>{d.category}</span>
                        <span>·</span>
                        <span>{d.correspondenceIds.length} sym</span>
                        <span className="delta-add">+{d.lineDelta.added}</span>
                        <span className="delta-del">-{d.lineDelta.deleted}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="rail-section">
              <div className="rail-section-title">
                <span>Files ({session.files.length})</span>
              </div>
              {session.files.map((f) => {
                const isSel = selection.kind === 'file' && selection.path === f.path;
                return (
                  <button
                    key={f.path}
                    type="button"
                    className={`rail-item ${isSel ? 'selected' : ''}`}
                    onClick={() => setSelection({ kind: 'file', path: f.path })}
                  >
                    <div className="rail-item-top">
                      <span
                        className="rail-item-title"
                        style={{ fontFamily: 'var(--font-mono-stack)', fontSize: 11.5 }}
                        title={f.path}
                      >
                        {f.path}
                      </span>
                      {audit.hasAgentMetadata && f.unexplainedCount > 0 && (
                        <AlertTriangle size={12} style={{ color: 'var(--warning)', flexShrink: 0 }} />
                      )}
                    </div>
                    <div className="rail-item-meta">
                      <span>{f.parserMode === 'tree-sitter' ? 'AST' : 'Lines'}</span>
                      <span className="delta-add">+{f.addedLines}</span>
                      <span className="delta-del">-{f.deletedLines}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          <main className="canvas">
            {/* Hint validation warnings */}
            {audit.hintWarnings.length > 0 && (
              <div className="warning-list">
                <strong>Agent Hint Validation Warnings:</strong>
                {audit.hintWarnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}

            {/* Selected Decision Banner */}
            {selectedDecision && (
              <section className="decision-banner">
                <div className="decision-banner-head">
                  <div className="decision-title-row">
                    <span className="badge badge-modified">{selectedDecision.category}</span>
                    <h2 className="decision-title">{selectedDecision.title}</h2>
                    <span className="delta-add">+{selectedDecision.lineDelta.added}</span>
                    <span className="delta-del">-{selectedDecision.lineDelta.deleted}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className={`icon-btn ${
                        reviewState.decisionStatus[selectedDecision.id] === 'approved'
                          ? 'active-approved'
                          : ''
                      }`}
                      onClick={() =>
                        handleSetDecisionStatus(
                          selectedDecision.id,
                          reviewState.decisionStatus[selectedDecision.id] === 'approved'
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
                        reviewState.decisionStatus[selectedDecision.id] === 'flagged'
                          ? 'active-flagged'
                          : ''
                      }`}
                      onClick={() =>
                        handleSetDecisionStatus(
                          selectedDecision.id,
                          reviewState.decisionStatus[selectedDecision.id] === 'flagged'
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

                <p className="decision-rationale">{selectedDecision.rationale}</p>

                {selectedDecision.warnings.length > 0 && (
                  <div className="warning-list">
                    {selectedDecision.warnings.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                )}

                {/* Decision-level comments */}
                {reviewState.comments
                  .filter(
                    (c) => c.targetType === 'decision' && c.targetId === selectedDecision.id
                  )
                  .map((c) => (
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
                    if (!decisionCommentDraft.trim()) return;
                    handleAddComment({
                      targetType: 'decision',
                      targetId: selectedDecision.id,
                      targetLabel: `Decision: ${selectedDecision.title}`,
                      body: decisionCommentDraft.trim(),
                    });
                    setDecisionCommentDraft('');
                  }}
                >
                  <input
                    type="text"
                    className="comment-input"
                    style={{ minHeight: 30, height: 30, padding: '0 10px' }}
                    placeholder="Comment on this decision…"
                    value={decisionCommentDraft}
                    onChange={(e) => setDecisionCommentDraft(e.target.value)}
                  />
                  <button type="submit" className="icon-btn">
                    Comment
                  </button>
                </form>
              </section>
            )}

            {/* Unexplained Banner */}
            {selection.kind === 'unexplained' && (
              <section className="decision-banner unexplained">
                <div className="decision-title-row">
                  <AlertTriangle size={16} style={{ color: 'var(--warning)' }} />
                  <h2 className="decision-title">Unexplained Changes</h2>
                </div>
                <p className="decision-rationale" style={{ color: 'var(--text-primary)' }}>
                  These symbols were modified in the actual file diff ({audit.unexplainedChangedLines}{' '}
                  changed lines) but were not referenced by any agent decision. Inspect them carefully
                  or flag them to ask the agent why they changed.
                </p>
              </section>
            )}

            {/* Quick filter chips */}
            <div className="filter-bar">
              <div className="filter-chips">
                <button
                  type="button"
                  className={`chip ${kindFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setKindFilter('all')}
                >
                  All ({filteredCorrespondences.length})
                </button>
                <button
                  type="button"
                  className={`chip ${kindFilter === 'relocated' ? 'active' : ''}`}
                  onClick={() =>
                    setKindFilter((k) => (k === 'relocated' ? 'all' : 'relocated'))
                  }
                >
                  Renamed / Moved
                </button>
                <button
                  type="button"
                  className={`chip ${kindFilter === 'split_merge' ? 'active' : ''}`}
                  onClick={() =>
                    setKindFilter((k) => (k === 'split_merge' ? 'all' : 'split_merge'))
                  }
                >
                  Split / Merged
                </button>
                <button
                  type="button"
                  className={`chip ${kindFilter === 'flagged' ? 'active' : ''}`}
                  onClick={() => setKindFilter((k) => (k === 'flagged' ? 'all' : 'flagged'))}
                >
                  Flagged
                </button>
              </div>

              {unchangedCorrespondences.length > 0 && (
                <button
                  type="button"
                  className="chip"
                  onClick={() => setShowUnchanged((v) => !v)}
                >
                  {showUnchanged ? 'Hide' : 'Show'} {unchangedCorrespondences.length} unchanged
                  symbol{unchangedCorrespondences.length === 1 ? '' : 's'}
                </button>
              )}
            </div>

            {/* Cards */}
            {filteredCorrespondences.length === 0 ? (
              <div className="empty-state">
                <CheckCircle2 size={28} style={{ color: 'var(--success)' }} />
                <strong>No matching semantic changes</strong>
                <div>
                  {changedCorrespondences.length === 0
                    ? 'Working tree matches the selected baseline.'
                    : 'Try clearing the active search or filter chips.'}
                </div>
              </div>
            ) : (
              filteredCorrespondences.map((corr) => {
                const firstEntity =
                  session.entities[corr.newEntityIds[0] ?? corr.oldEntityIds[0] ?? ''];
                const lineRange = firstEntity
                  ? `L${firstEntity.startLine}-L${firstEntity.endLine}`
                  : undefined;
                return (
                  <SymbolCard
                    key={corr.id}
                    correspondence={corr}
                    entities={session.entities}
                    decisions={session.decisions}
                    hasAgentMetadata={audit.hasAgentMetadata}
                    status={reviewState.correspondenceStatus[corr.id] ?? 'pending'}
                    comments={reviewState.comments.filter(
                      (c) => c.targetType === 'correspondence' && c.targetId === corr.id
                    )}
                    defaultLayout={defaultCardLayout}
                    canOpenFile={capabilities.canOpenWorkspaceFile}
                    onSetStatus={(st) => handleSetCorrStatus(corr.id, st)}
                    onAddComment={(body) =>
                      handleAddComment({
                        targetType: 'correspondence',
                        targetId: corr.id,
                        targetLabel: corr.title,
                        filePath: corr.primaryFilePath,
                        lineRange,
                        body,
                      })
                    }
                    onDeleteComment={handleDeleteComment}
                    onSelectDecision={(decId) => setSelection({ kind: 'decision', id: decId })}
                    onJumpToCorrespondence={handleJumpToCorrespondence}
                    onOpenFile={handleOpenFile}
                  />
                );
              })
            )}

            {/* Optional unchanged symbols */}
            {showUnchanged && unchangedCorrespondences.length > 0 && (
              <>
                <div className="rail-section-title" style={{ marginTop: 8 }}>
                  <span>Unchanged Symbols ({unchangedCorrespondences.length})</span>
                </div>
                {unchangedCorrespondences.map((corr) => (
                  <SymbolCard
                    key={corr.id}
                    correspondence={corr}
                    entities={session.entities}
                    decisions={session.decisions}
                    hasAgentMetadata={audit.hasAgentMetadata}
                    status={reviewState.correspondenceStatus[corr.id] ?? 'pending'}
                    comments={reviewState.comments.filter(
                      (c) => c.targetType === 'correspondence' && c.targetId === corr.id
                    )}
                    defaultLayout={defaultCardLayout}
                    canOpenFile={capabilities.canOpenWorkspaceFile}
                    onSetStatus={(st) => handleSetCorrStatus(corr.id, st)}
                    onAddComment={(body) =>
                      handleAddComment({
                        targetType: 'correspondence',
                        targetId: corr.id,
                        targetLabel: corr.title,
                        filePath: corr.primaryFilePath,
                        body,
                      })
                    }
                    onDeleteComment={handleDeleteComment}
                    onSelectDecision={(decId) => setSelection({ kind: 'decision', id: decId })}
                    onJumpToCorrespondence={handleJumpToCorrespondence}
                    onOpenFile={handleOpenFile}
                  />
                ))}
              </>
            )}
          </main>
        </div>
      )}

      {activeTab === 'raw' && (
        <RawDiffView
          sessionId={session.sessionId}
          files={session.files}
          initialFilePath={selection.kind === 'file' ? selection.path : undefined}
          bridge={bridge}
          onToast={showToast}
        />
      )}

      {(activeTab === 'walkthrough' ||
        activeTab === 'semantic-file' ||
        activeTab === 'graph') && (
        <div className="canvas" style={{ flex: 1 }}>
          <div className="m2-preview">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="badge badge-renamed">Milestone 2 View</span>
              <h2 style={{ margin: 0, fontSize: 16 }}>
                {activeTab === 'walkthrough' && 'Guided Decision Walkthrough'}
                {activeTab === 'semantic-file' && 'Semantic File Side-by-Side Diff'}
                {activeTab === 'graph' && 'Visual Refactor Graph'}
              </h2>
            </div>
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              {activeTab === 'walkthrough' &&
                'Steps through each agent decision one-by-one with a review progress bar and per-step sign-off, powered directly by this session’s canonical decisions[] graph.'}
              {activeTab === 'semantic-file' &&
                'Renders a full two-column file view aligned by matched AST symbols rather than raw line numbers, with cross-location move connectors and colored decision tags.'}
              {activeTab === 'graph' &&
                'Visualizes symbol transforms (renames, moves, 1→N splits, N→1 merges, and cross-file links) as an interactive node-link graph with expandable inline code diffs.'}
            </p>
            <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
              Current session already provides <strong>{session.decisions.length}</strong> decisions,{' '}
              <strong>{changedCorrespondences.length}</strong> typed correspondences, and{' '}
              <strong>{Object.keys(session.entities).length}</strong> parsed AST entities ready for
              this view.
            </div>
            <div>
              <button
                type="button"
                className="icon-btn primary"
                onClick={() => setActiveTab('workspace')}
              >
                Back to Workspace
              </button>
            </div>
          </div>
        </div>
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

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

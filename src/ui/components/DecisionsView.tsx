import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  FileCode2,
  Flag,
  ListChecks,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  AgentDecision,
  ApprovalStatus,
  DiffSession,
  FileSummary,
  ReviewComment,
  ReviewState,
} from '../../core/types.js';

export interface DecisionFileEntry {
  filePath: string;
  status: FileSummary['status'];
  addedLines: number;
  deletedLines: number;
  symbols: string[];
  existsInSessionFiles: boolean;
}

export interface DecisionsViewProps {
  session: DiffSession;
  reviewState: ReviewState;
  railOpen: boolean;
  selectedDecisionId?: string;
  onSelectDecision?: (decisionId: string) => void;
  onSetDecisionStatus: (decisionId: string, status: ApprovalStatus) => void;
  onAddComment: (comment: Omit<ReviewComment, 'id' | 'createdAt'>) => void;
  onDeleteComment: (commentId: string) => void;
  onOpenInRawDiff: (filePath: string) => void;
}

function statusLetter(status: FileSummary['status']): string {
  switch (status) {
    case 'added':
      return 'A';
    case 'deleted':
      return 'D';
    case 'renamed':
      return 'R';
    case 'modified':
    default:
      return 'M';
  }
}

export function filterDecisions(
  decisions: readonly AgentDecision[],
  query: string
): AgentDecision[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...decisions];
  return decisions.filter((d) => {
    if (d.title.toLowerCase().includes(q)) return true;
    if (d.rationale.toLowerCase().includes(q)) return true;
    if (d.category.toLowerCase().includes(q)) return true;
    if (d.filePaths.some((fp) => fp.toLowerCase().includes(q))) return true;
    return false;
  });
}

export function collectDecisionFiles(
  decision: AgentDecision,
  session: DiffSession
): DecisionFileEntry[] {
  const fileSummaryByPath = new Map<string, FileSummary>();
  const fileSummaryByOldPath = new Map<string, FileSummary>();
  for (const file of session.files) {
    fileSummaryByPath.set(file.path, file);
    if (file.oldPath) {
      fileSummaryByOldPath.set(file.oldPath, file);
    }
  }
  const canonicalize = (fp: string): string =>
    fileSummaryByPath.has(fp) ? fp : fileSummaryByOldPath.get(fp)?.path ?? fp;

  const corrById = new Map(session.correspondences.map((c) => [c.id, c]));
  const symbolsByPath = new Map<string, string[]>();
  const deltaByPath = new Map<string, { added: number; deleted: number }>();
  const pathSet = new Set<string>(decision.filePaths.map(canonicalize));

  for (const corrId of decision.correspondenceIds) {
    const corr = corrById.get(corrId);
    if (!corr) continue;
    const rawTouched =
      corr.filePaths.length > 0 ? corr.filePaths : [corr.primaryFilePath];
    const touchedPaths = new Set(rawTouched.map(canonicalize));

    for (const fp of touchedPaths) {
      pathSet.add(fp);
      const existingSymbols = symbolsByPath.get(fp) ?? [];
      if (corr.title && !existingSymbols.includes(corr.title)) {
        existingSymbols.push(corr.title);
      }
      symbolsByPath.set(fp, existingSymbols);
    }

    const primaryPath = canonicalize(corr.primaryFilePath);
    const delta = deltaByPath.get(primaryPath) ?? { added: 0, deleted: 0 };
    delta.added += corr.lineDelta.added;
    delta.deleted += corr.lineDelta.deleted;
    deltaByPath.set(primaryPath, delta);
  }

  // Preserve session.files order first, then any remaining paths alphabetically
  const orderedPaths: string[] = [];
  for (const file of session.files) {
    if (pathSet.has(file.path)) {
      orderedPaths.push(file.path);
      pathSet.delete(file.path);
    }
  }
  for (const remaining of Array.from(pathSet).sort()) {
    orderedPaths.push(remaining);
  }

  return orderedPaths.map((filePath) => {
    const summary = fileSummaryByPath.get(filePath);
    const corrDelta = deltaByPath.get(filePath);
    return {
      filePath,
      status: summary?.status ?? 'modified',
      addedLines: corrDelta ? corrDelta.added : summary?.addedLines ?? 0,
      deletedLines: corrDelta ? corrDelta.deleted : summary?.deletedLines ?? 0,
      symbols: symbolsByPath.get(filePath) ?? [],
      existsInSessionFiles: Boolean(summary),
    };
  });
}

function splitRationaleParagraphs(rationale: string): string[] {
  const trimmed = rationale.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export const DecisionsView: React.FC<DecisionsViewProps> = ({
  session,
  reviewState,
  railOpen,
  selectedDecisionId,
  onSelectDecision,
  onSetDecisionStatus,
  onAddComment,
  onDeleteComment,
  onOpenInRawDiff,
}) => {
  const [query, setQuery] = useState('');
  const [localSelectedId, setLocalSelectedId] = useState<string>(
    selectedDecisionId ?? session.decisions[0]?.id ?? ''
  );
  const [commentDraft, setCommentDraft] = useState('');

  const effectiveSelectedId = selectedDecisionId ?? localSelectedId;
  const selectDecision = (id: string) => {
    setLocalSelectedId(id);
    onSelectDecision?.(id);
  };

  useEffect(() => {
    setQuery('');
    setCommentDraft('');
    setLocalSelectedId(selectedDecisionId ?? session.decisions[0]?.id ?? '');
  }, [session.sessionId]);

  useEffect(() => {
    if (selectedDecisionId && session.decisions.some((d) => d.id === selectedDecisionId)) {
      setLocalSelectedId(selectedDecisionId);
    }
  }, [selectedDecisionId, session.decisions]);

  const visibleDecisions = useMemo(
    () => filterDecisions(session.decisions, query),
    [query, session.decisions]
  );

  const activeDecision = useMemo(() => {
    if (visibleDecisions.length === 0) return null;
    return (
      visibleDecisions.find((d) => d.id === effectiveSelectedId) ??
      visibleDecisions[0] ??
      null
    );
  }, [effectiveSelectedId, visibleDecisions]);

  useEffect(() => {
    setCommentDraft('');
  }, [activeDecision?.id]);

  const relatedFiles = useMemo(
    () => (activeDecision ? collectDecisionFiles(activeDecision, session) : []),
    [activeDecision, session]
  );

  const activeComments = useMemo(() => {
    if (!activeDecision) return [];
    return reviewState.comments.filter(
      (c) => c.targetType === 'decision' && c.targetId === activeDecision.id
    );
  }, [activeDecision, reviewState.comments]);

  if (session.files.length === 0 && session.decisions.length === 0) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <ListChecks size={28} />
        <strong>No changes detected</strong>
        <div>Working tree matches the selected baseline.</div>
      </div>
    );
  }

  if (session.decisions.length === 0) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <ListChecks size={28} />
        <strong>No decisions yet</strong>
        <div>Use &quot;Ask Agent to Explain&quot; to generate structured decisions for this diff.</div>
      </div>
    );
  }

  const isFiltering = query.trim().length > 0;
  const countLabel = isFiltering
    ? `${visibleDecisions.length} / ${session.decisions.length}`
    : `${session.decisions.length}`;

  const activeStatus: ApprovalStatus = activeDecision
    ? reviewState.decisionStatus[activeDecision.id] ?? 'pending'
    : 'pending';
  const rationaleParagraphs = activeDecision
    ? splitRationaleParagraphs(activeDecision.rationale)
    : [];

  return (
    <div className="workspace">
      <aside className={`rail ${railOpen ? '' : 'collapsed'}`}>
        <div className="rail-search">
          <Search size={13} className="rail-search-icon" />
          <input
            type="text"
            placeholder="Filter decisions…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="rail-section">
          <div className="rail-section-title">
            <span>Decisions ({countLabel})</span>
          </div>

          {visibleDecisions.length === 0 ? (
            <div className="file-tree-empty">No matching decisions</div>
          ) : (
            visibleDecisions.map((d) => {
              const st = reviewState.decisionStatus[d.id] ?? 'pending';
              const isSel = activeDecision?.id === d.id;
              const fileCount = collectDecisionFiles(d, session).length;
              return (
                <button
                  key={d.id}
                  type="button"
                  className={`rail-item ${isSel ? 'selected' : ''}`}
                  onClick={() => selectDecision(d.id)}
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
            })
          )}
        </div>
      </aside>

      <main className="canvas">
        {!activeDecision ? (
          <div className="empty-state" style={{ flex: 1 }}>
            <ListChecks size={28} />
            <strong>No matching decisions</strong>
            <div>Try clearing the active filter.</div>
          </div>
        ) : (
          <article className="decision-detail-card">
            <header className="decision-detail-head">
              <div className="decision-title-row">
                <span className="badge badge-neutral">{activeDecision.category}</span>
                <h2 className="decision-detail-title">{activeDecision.title}</h2>
                <span className="delta-add">+{activeDecision.lineDelta.added}</span>
                <span className="delta-del">-{activeDecision.lineDelta.deleted}</span>
              </div>

              <div className="decision-detail-actions">
                <button
                  type="button"
                  className={`icon-btn ${activeStatus === 'approved' ? 'active-approved' : ''}`}
                  onClick={() =>
                    onSetDecisionStatus(
                      activeDecision.id,
                      activeStatus === 'approved' ? 'pending' : 'approved'
                    )
                  }
                >
                  <Check size={13} />
                  <span>Approve Decision</span>
                </button>
                <button
                  type="button"
                  className={`icon-btn ${activeStatus === 'flagged' ? 'active-flagged' : ''}`}
                  onClick={() =>
                    onSetDecisionStatus(
                      activeDecision.id,
                      activeStatus === 'flagged' ? 'pending' : 'flagged'
                    )
                  }
                >
                  <Flag size={13} />
                  <span>Flag</span>
                </button>
              </div>
            </header>

            <section className="decision-detail-section">
              <div className="decision-detail-section-title">Explanation</div>
              <div className="decision-detail-rationale">
                {rationaleParagraphs.length > 0 ? (
                  rationaleParagraphs.map((paragraph, idx) => (
                    <p key={idx} className="decision-detail-paragraph">
                      {paragraph}
                    </p>
                  ))
                ) : (
                  <p className="decision-detail-paragraph muted">
                    No detailed explanation provided for this decision.
                  </p>
                )}
              </div>

              {activeDecision.warnings.length > 0 && (
                <div className="warning-list">
                  {activeDecision.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
            </section>

            <section className="decision-detail-section">
              <div className="decision-detail-section-title">
                Comments ({activeComments.length})
              </div>

              {activeComments.map((c) => (
                <div key={c.id} className="comment-item">
                  <div className="comment-body">{c.body}</div>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 22, padding: '0 5px', border: 'none' }}
                    onClick={() => onDeleteComment(c.id)}
                    aria-label="Delete comment"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}

              <form
                className="comment-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!commentDraft.trim()) return;
                  onAddComment({
                    targetType: 'decision',
                    targetId: activeDecision.id,
                    targetLabel: `Decision: ${activeDecision.title}`,
                    body: commentDraft.trim(),
                  });
                  setCommentDraft('');
                }}
              >
                <input
                  type="text"
                  className="comment-input"
                  style={{ minHeight: 30, height: 30, padding: '0 10px' }}
                  placeholder="Comment on this decision…"
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                />
                <button type="submit" className="icon-btn">
                  Comment
                </button>
              </form>
            </section>

            <section className="decision-detail-section">
              <div className="decision-detail-section-title">
                Related Files ({relatedFiles.length})
              </div>

              {relatedFiles.length === 0 ? (
                <div className="decision-detail-empty">No files linked to this decision.</div>
              ) : (
                <div className="decision-file-list">
                  {relatedFiles.map((entry) => (
                    <button
                      key={entry.filePath}
                      type="button"
                      className="decision-file-row"
                      disabled={!entry.existsInSessionFiles}
                      onClick={() => {
                        if (entry.existsInSessionFiles) {
                          onOpenInRawDiff(entry.filePath);
                        }
                      }}
                      title={
                        entry.existsInSessionFiles
                          ? `Open ${entry.filePath} in Raw Diff`
                          : `${entry.filePath} is not in this diff's changed file list`
                      }
                    >
                      <div className="decision-file-main">
                        <div className="decision-file-path-line">
                          <span className={`file-tree-status status-${entry.status}`}>
                            {statusLetter(entry.status)}
                          </span>
                          <span className="decision-file-path">{entry.filePath}</span>
                        </div>
                        {entry.symbols.length > 0 && (
                          <div className="decision-file-symbols">
                            {entry.symbols.join(' · ')}
                          </div>
                        )}
                      </div>

                      <div className="decision-file-meta">
                        <span className="delta-add">+{entry.addedLines}</span>
                        <span className="delta-del">-{entry.deletedLines}</span>
                        {entry.existsInSessionFiles && (
                          <span className="decision-file-open-link">
                            <FileCode2 size={12} />
                            <span>Open in Raw Diff</span>
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </article>
        )}
      </main>
    </div>
  );
};

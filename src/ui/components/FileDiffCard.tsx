import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Flag,
  MessageSquare,
  Rows3,
  Trash2,
} from 'lucide-react';
import type {
  AgentDecision,
  ApprovalStatus,
  CodeEntity,
  Correspondence,
  FileContextData,
  FileSummary,
  ReviewComment,
} from '../../core/types.js';
import { buildMergedFileView } from '../../core/merge-file-view.js';
import { DiffLinesTable } from './DiffLinesTable.js';

interface FileDiffCardProps {
  filePath: string;
  fileStatus?: FileSummary['status'];
  correspondences: Correspondence[];
  entities: Record<string, CodeEntity>;
  fileContext: FileContextData | undefined;
  decisions: AgentDecision[];
  hasAgentMetadata: boolean;
  correspondenceStatus: Record<string, ApprovalStatus>;
  comments: ReviewComment[];
  bufferLines: number;
  defaultLayout: 'split' | 'unified';
  collapsed?: boolean;
  autoCollapseOnReview?: boolean;
  onToggleCollapsed?: (collapsed: boolean) => void;
  onSetCorrespondencesStatus: (corrIds: string[], status: ApprovalStatus) => void;
  onAddComment: (corrId: string, label: string, body: string) => void;
  onDeleteComment: (commentId: string) => void;
  onSelectDecision: (decisionId: string) => void;
}

export const FileDiffCard: React.FC<FileDiffCardProps> = ({
  filePath,
  fileStatus,
  correspondences,
  entities,
  fileContext,
  decisions,
  hasAgentMetadata,
  correspondenceStatus,
  comments,
  bufferLines,
  defaultLayout,
  collapsed: controlledCollapsed,
  autoCollapseOnReview = true,
  onToggleCollapsed,
  onSetCorrespondencesStatus,
  onAddComment,
  onDeleteComment,
  onSelectDecision,
}) => {
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const collapsed = controlledCollapsed ?? localCollapsed;
  const setCollapsed = (next: boolean) => {
    if (onToggleCollapsed) {
      onToggleCollapsed(next);
    } else {
      setLocalCollapsed(next);
    }
  };
  const [layout, setLayout] = useState<'split' | 'unified'>(defaultLayout);
  const [showCommentBox, setShowCommentBox] = useState(false);
  const [draftComment, setDraftComment] = useState('');
  const [activePairByCorrId, setActivePairByCorrId] = useState<Record<string, number>>({});

  // Apply any split/merge pair override before building the merged file view
  const effectiveCorrs = useMemo(() => {
    return correspondences.map((c) => {
      const pairIdx = activePairByCorrId[c.id] ?? -1;
      if (pairIdx >= 0 && c.pairDiffs?.[pairIdx]) {
        return { ...c, intraDiff: c.pairDiffs[pairIdx]!.diff };
      }
      return c;
    });
  }, [activePairByCorrId, correspondences]);

  const merged = useMemo(
    () => buildMergedFileView(filePath, effectiveCorrs, entities, fileContext, bufferLines),
    [bufferLines, effectiveCorrs, entities, fileContext, filePath]
  );

  const corrIds = useMemo(() => correspondences.map((c) => c.id), [correspondences]);

  const totalAdded = useMemo(
    () => correspondences.reduce((s, c) => s + c.lineDelta.added, 0),
    [correspondences]
  );
  const totalDeleted = useMemo(
    () => correspondences.reduce((s, c) => s + c.lineDelta.deleted, 0),
    [correspondences]
  );

  const fileDecisions = useMemo(() => {
    const idSet = new Set<string>();
    for (const c of correspondences) {
      for (const dId of c.decisionIds) idSet.add(dId);
    }
    return decisions.filter((d) => idSet.has(d.id));
  }, [correspondences, decisions]);

  const unexplainedCount = useMemo(() => {
    if (!hasAgentMetadata) return 0;
    return correspondences.filter((c) => c.kind !== 'unchanged' && c.decisionIds.length === 0)
      .length;
  }, [correspondences, hasAgentMetadata]);

  const aggregateStatus: ApprovalStatus = useMemo(() => {
    const statuses = corrIds.map((id) => correspondenceStatus[id] ?? 'pending');
    if (statuses.some((s) => s === 'flagged')) return 'flagged';
    if (statuses.length > 0 && statuses.every((s) => s === 'approved')) return 'approved';
    return 'pending';
  }, [corrIds, correspondenceStatus]);

  const cardClass = [
    'symbol-card',
    aggregateStatus === 'flagged' ? 'flagged' : '',
    aggregateStatus === 'approved' ? 'approved' : '',
    unexplainedCount > 0 && aggregateStatus === 'pending' ? 'unexplained' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftComment.trim();
    if (!trimmed || corrIds.length === 0) return;
    onAddComment(corrIds[0]!, filePath, trimmed);
    setDraftComment('');
    setShowCommentBox(false);
  };

  return (
    <article id={`file-card-${filePath}`} className={cardClass}>
      <div className="symbol-card-head">
        <div className="symbol-card-title-block">
          <div className="symbol-card-title-line">
            <button
              type="button"
              className="icon-btn"
              style={{ height: 22, padding: '0 4px', border: 'none', background: 'transparent' }}
              onClick={() => setCollapsed(!collapsed)}
              title={collapsed ? 'Expand file diff' : 'Collapse file diff'}
            >
              {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            </button>

            <span className="symbol-name" title={filePath}>
              {filePath}
            </span>

            {unexplainedCount > 0 && (
              <span
                className="badge badge-unexplained"
                title="Contains changes not claimed by any agent decision"
              >
                <AlertTriangle size={11} />
                Unexplained
              </span>
            )}
          </div>
        </div>

        <div className="symbol-card-actions">
          <span className="delta-add">+{totalAdded}</span>
          <span className="delta-del">-{totalDeleted}</span>

          {fileStatus !== 'added' && fileStatus !== 'deleted' && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setLayout((l) => (l === 'split' ? 'unified' : 'split'))}
              title={layout === 'split' ? 'Switch to unified diff' : 'Switch to side-by-side diff'}
            >
              {layout === 'split' ? <Rows3 size={13} /> : <Columns2 size={13} />}
            </button>
          )}

          <button
            type="button"
            className={`icon-btn ${aggregateStatus === 'approved' ? 'active-approved' : ''}`}
            onClick={() => {
              const nextStatus: ApprovalStatus =
                aggregateStatus === 'approved' ? 'pending' : 'approved';
              onSetCorrespondencesStatus(corrIds, nextStatus);
              if (autoCollapseOnReview && nextStatus === 'approved') {
                setCollapsed(true);
              }
            }}
            title="Approve changes in this file"
          >
            <Check size={13} />
          </button>

          <button
            type="button"
            className={`icon-btn ${aggregateStatus === 'flagged' ? 'active-flagged' : ''}`}
            onClick={() => {
              const nextStatus: ApprovalStatus =
                aggregateStatus === 'flagged' ? 'pending' : 'flagged';
              onSetCorrespondencesStatus(corrIds, nextStatus);
              if (autoCollapseOnReview && nextStatus === 'flagged') {
                setCollapsed(true);
              }
            }}
            title="Flag changes in this file for revision"
          >
            <Flag size={13} />
          </button>

          <button
            type="button"
            className={`icon-btn ${showCommentBox ? 'active-comment' : ''}`}
            onClick={() => setShowCommentBox((v) => !v)}
            title="Add review comment on this file"
            aria-expanded={showCommentBox}
          >
            <MessageSquare size={13} />
            {comments.length > 0 && <span>{comments.length}</span>}
          </button>
        </div>
      </div>

      {/* Decisions made for this file listed right above the code */}
      {fileDecisions.length > 0 && (
        <div className="card-subbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--text-tertiary)', fontWeight: 600 }}>Decisions:</span>
            {fileDecisions.map((d) => (
              <button
                key={d.id}
                type="button"
                className="chip"
                style={{ padding: '2px 8px', fontSize: 11 }}
                title={d.rationale}
                onClick={() => onSelectDecision(d.id)}
              >
                {d.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {(comments.length > 0 || showCommentBox) && (
        <div className="comment-section">
          {comments.map((c) => (
            <div key={c.id} className="comment-item">
              <div className="comment-body">{c.body}</div>
              <button
                type="button"
                className="icon-btn"
                style={{ height: 22, padding: '0 5px', border: 'none' }}
                onClick={() => onDeleteComment(c.id)}
                title="Remove comment"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {showCommentBox && (
            <form className="comment-form" onSubmit={handleCommentSubmit}>
              <textarea
                className="comment-input"
                rows={2}
                placeholder={`Comment on ${filePath}…`}
                value={draftComment}
                onChange={(e) => setDraftComment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setShowCommentBox(false);
                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    const trimmed = draftComment.trim();
                    if (!trimmed || corrIds.length === 0) return;
                    onAddComment(corrIds[0]!, filePath, trimmed);
                    setDraftComment('');
                    setShowCommentBox(false);
                  }
                }}
                autoFocus
              />
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="submit" className="icon-btn primary" disabled={!draftComment.trim()}>
                  Add
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShowCommentBox(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {!collapsed && (
        <DiffLinesTable
          rows={merged.rows}
          layout={layout}
          fileStatus={fileStatus}
          entities={entities}
          hasAgentMetadata={hasAgentMetadata}
          activePairByCorrId={activePairByCorrId}
          onSelectPair={(corrId, pairIdx) =>
            setActivePairByCorrId((prev) => ({ ...prev, [corrId]: pairIdx }))
          }
        />
      )}
    </article>
  );
};

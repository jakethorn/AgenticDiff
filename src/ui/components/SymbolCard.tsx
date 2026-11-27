import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  ExternalLink,
  Flag,
  MessageSquare,
  Rows3,
  Sparkles,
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
import {
  collapseDiffLinesWithBuffer,
  expandCorrespondenceWithBuffer,
} from '../../core/merge-file-view.js';
import { DiffLinesTable } from './DiffLinesTable.js';

interface SymbolCardProps {
  correspondence: Correspondence;
  fileStatus?: FileSummary['status'];
  entities: Record<string, CodeEntity>;
  fileContext?: FileContextData;
  decisions: AgentDecision[];
  hasAgentMetadata: boolean;
  status: ApprovalStatus;
  comments: ReviewComment[];
  bufferLines?: number;
  defaultLayout: 'split' | 'unified';
  canOpenFile: boolean;
  onSetStatus: (status: ApprovalStatus) => void;
  onAddComment: (body: string) => void;
  onDeleteComment: (commentId: string) => void;
  onSelectDecision: (decisionId: string) => void;
  onOpenFile: (filePath: string) => void;
}

export const SymbolCard: React.FC<SymbolCardProps> = ({
  correspondence,
  fileStatus,
  entities,
  fileContext,
  decisions,
  hasAgentMetadata,
  status,
  comments,
  bufferLines = 5,
  defaultLayout,
  canOpenFile,
  onSetStatus,
  onAddComment,
  onDeleteComment,
  onSelectDecision,
  onOpenFile,
}) => {
  const [collapsed, setCollapsed] = useState(correspondence.kind === 'unchanged');
  const [layout, setLayout] = useState<'split' | 'unified'>(defaultLayout);
  const [showCommentBox, setShowCommentBox] = useState(false);
  const [draftComment, setDraftComment] = useState('');
  const [activePairIdx, setActivePairIdx] = useState<number>(-1);

  const isUnexplained =
    hasAgentMetadata &&
    correspondence.kind !== 'unchanged' &&
    correspondence.decisionIds.length === 0;

  const matchedDecisions = decisions.filter((d) =>
    correspondence.decisionIds.includes(d.id)
  );

  const bufferedRows = useMemo(() => {
    const overrideLines =
      activePairIdx >= 0 && correspondence.pairDiffs?.[activePairIdx]
        ? correspondence.pairDiffs[activePairIdx]!.diff.lines
        : undefined;
    const expanded = expandCorrespondenceWithBuffer(
      correspondence,
      fileContext,
      bufferLines,
      overrideLines
    );
    return collapseDiffLinesWithBuffer(expanded.lines, bufferLines);
  }, [activePairIdx, bufferLines, correspondence, fileContext]);

  const cardClass = [
    'symbol-card',
    status === 'flagged' ? 'flagged' : '',
    status === 'approved' ? 'approved' : '',
    isUnexplained && status === 'pending' ? 'unexplained' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftComment.trim();
    if (!trimmed) return;
    onAddComment(trimmed);
    setDraftComment('');
    setShowCommentBox(false);
  };

  return (
    <article id={`card-${correspondence.id}`} className={cardClass}>
      <div className="symbol-card-head">
        <div className="symbol-card-title-block">
          <div className="symbol-card-title-line">
            <button
              type="button"
              className="icon-btn"
              style={{ height: 22, padding: '0 4px', border: 'none', background: 'transparent' }}
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? 'Expand diff' : 'Collapse diff'}
            >
              {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            </button>

            <span className="symbol-name">{correspondence.title}</span>

            {isUnexplained && (
              <span className="badge badge-unexplained" title="Changed lines not claimed by any agent decision">
                <AlertTriangle size={11} />
                Unexplained
              </span>
            )}
          </div>

          <div className="symbol-meta-line">
            {correspondence.filePaths.map((fp) => (
              <button
                key={fp}
                type="button"
                className="file-link-btn"
                onClick={() => onOpenFile(fp)}
                title={canOpenFile ? `Open ${fp} in side pane` : fp}
              >
                <span>{fp}</span>
                {canOpenFile && <ExternalLink size={10} />}
              </button>
            ))}
            {correspondence.subtitle && <span>{correspondence.subtitle}</span>}
          </div>
        </div>

        <div className="symbol-card-actions">
          <span className="delta-add">+{correspondence.lineDelta.added}</span>
          <span className="delta-del">-{correspondence.lineDelta.deleted}</span>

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
            className={`icon-btn ${status === 'approved' ? 'active-approved' : ''}`}
            onClick={() => onSetStatus(status === 'approved' ? 'pending' : 'approved')}
            title="Approve this symbol change"
          >
            <Check size={13} />
          </button>

          <button
            type="button"
            className={`icon-btn ${status === 'flagged' ? 'active-flagged' : ''}`}
            onClick={() => onSetStatus(status === 'flagged' ? 'pending' : 'flagged')}
            title="Flag this symbol change for revision"
          >
            <Flag size={13} />
          </button>

          <button
            type="button"
            className={`icon-btn ${showCommentBox ? 'active-comment' : ''}`}
            onClick={() => setShowCommentBox((v) => !v)}
            title="Add review comment"
            aria-expanded={showCommentBox}
          >
            <MessageSquare size={13} />
            {comments.length > 0 && <span>{comments.length}</span>}
          </button>
        </div>
      </div>

      {correspondence.agentNote && (
        <div className="agent-note-box">
          <Sparkles size={13} style={{ color: 'var(--purple)', flexShrink: 0 }} />
          <span>{correspondence.agentNote}</span>
        </div>
      )}

      {matchedDecisions.length > 0 && (
        <div className="card-subbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--text-tertiary)', fontWeight: 600 }}>Decisions:</span>
            {matchedDecisions.map((d) => (
              <button
                key={d.id}
                type="button"
                className="chip"
                style={{ padding: '2px 8px', fontSize: 11 }}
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
                placeholder={`Comment on ${correspondence.title}…`}
                value={draftComment}
                onChange={(e) => setDraftComment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setShowCommentBox(false);
                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    const trimmed = draftComment.trim();
                    if (!trimmed) return;
                    onAddComment(trimmed);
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

      {!collapsed && correspondence.pairDiffs && correspondence.pairDiffs.length > 0 && (
        <div className="split-tabs">
          <button
            type="button"
            className={`chip ${activePairIdx === -1 ? 'active' : ''}`}
            onClick={() => setActivePairIdx(-1)}
          >
            Combined View
          </button>
          {correspondence.pairDiffs.map((pd, idx) => {
            const oldE = entities[pd.oldEntityId];
            const newE = entities[pd.newEntityId];
            return (
              <button
                key={`${pd.oldEntityId}-${pd.newEntityId}`}
                type="button"
                className={`chip ${activePairIdx === idx ? 'active' : ''}`}
                onClick={() => setActivePairIdx(idx)}
              >
                {oldE?.qualifiedName ?? 'old'} → {newE?.qualifiedName ?? 'new'} (
                {Math.round(pd.similarity * 100)}%)
              </button>
            );
          })}
        </div>
      )}

      {!collapsed && (
        <DiffLinesTable rows={bufferedRows} layout={layout} fileStatus={fileStatus} />
      )}
    </article>
  );
};

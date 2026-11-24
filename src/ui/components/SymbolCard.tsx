import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  ExternalLink,
  Flag,
  GitBranch,
  Link2,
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
  CorrespondenceKind,
  ReviewComment,
} from '../../core/types.js';
import { DiffLinesTable } from './DiffLinesTable.js';

interface SymbolCardProps {
  correspondence: Correspondence;
  entities: Record<string, CodeEntity>;
  decisions: AgentDecision[];
  hasAgentMetadata: boolean;
  status: ApprovalStatus;
  comments: ReviewComment[];
  defaultLayout: 'split' | 'unified';
  canOpenFile: boolean;
  onSetStatus: (status: ApprovalStatus) => void;
  onAddComment: (body: string) => void;
  onDeleteComment: (commentId: string) => void;
  onSelectDecision: (decisionId: string) => void;
  onJumpToCorrespondence: (corrId: string) => void;
  onOpenFile: (filePath: string) => void;
}

const KIND_LABELS: Record<CorrespondenceKind, string> = {
  unchanged: 'Unchanged',
  modified: 'Modified',
  renamed: 'Renamed',
  moved: 'Moved',
  renamed_and_moved: 'Renamed & Moved',
  split: 'Split',
  merged: 'Merged',
  added: 'Added',
  deleted: 'Deleted',
};

function provenanceLabel(corr: Correspondence): string {
  switch (corr.source) {
    case 'agent':
      return 'Agent hint';
    case 'ast_exact':
      return 'AST exact';
    case 'ast_similarity':
      return `AST match ${Math.round(corr.confidence * 100)}%`;
    case 'line_fallback':
      return 'Line block';
  }
}

export const SymbolCard: React.FC<SymbolCardProps> = ({
  correspondence,
  entities,
  decisions,
  hasAgentMetadata,
  status,
  comments,
  defaultLayout,
  canOpenFile,
  onSetStatus,
  onAddComment,
  onDeleteComment,
  onSelectDecision,
  onJumpToCorrespondence,
  onOpenFile,
}) => {
  const [collapsed, setCollapsed] = useState(correspondence.kind === 'unchanged');
  const [layout, setLayout] = useState<'split' | 'unified'>(defaultLayout);
  const [showCommentBox, setShowCommentBox] = useState(false);
  const [draftComment, setDraftComment] = useState('');
  const [activePairIdx, setActivePairIdx] = useState<number>(-1); // -1 = combined view

  const isUnexplained =
    hasAgentMetadata &&
    correspondence.kind !== 'unchanged' &&
    correspondence.decisionIds.length === 0;

  const matchedDecisions = decisions.filter((d) =>
    correspondence.decisionIds.includes(d.id)
  );

  const activeDiff =
    activePairIdx >= 0 && correspondence.pairDiffs?.[activePairIdx]
      ? correspondence.pairDiffs[activePairIdx]!.diff
      : correspondence.intraDiff;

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

            <span className={`badge badge-${correspondence.kind}`}>
              {(correspondence.kind === 'split' || correspondence.kind === 'merged') && (
                <GitBranch size={11} />
              )}
              {(correspondence.kind === 'renamed' ||
                correspondence.kind === 'moved' ||
                correspondence.kind === 'renamed_and_moved') && <ArrowRightLeft size={11} />}
              {KIND_LABELS[correspondence.kind]}
            </span>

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
            <span className="badge badge-neutral" style={{ fontSize: 10.5, padding: '1px 6px' }}>
              {provenanceLabel(correspondence)}
            </span>
          </div>
        </div>

        <div className="symbol-card-actions">
          <span className="delta-add">+{correspondence.lineDelta.added}</span>
          <span className="delta-del">-{correspondence.lineDelta.deleted}</span>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setLayout((l) => (l === 'split' ? 'unified' : 'split'))}
            title={layout === 'split' ? 'Switch to unified diff' : 'Switch to side-by-side diff'}
          >
            {layout === 'split' ? <Rows3 size={13} /> : <Columns2 size={13} />}
          </button>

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
            className="icon-btn"
            onClick={() => setShowCommentBox((v) => !v)}
            title="Add review comment"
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

      {correspondence.crossFileLinks.length > 0 && (
        <div className="cross-links-strip">
          <Link2 size={12} style={{ color: 'var(--accent)' }} />
          <span style={{ color: 'var(--text-tertiary)', fontWeight: 600 }}>Linked:</span>
          {correspondence.crossFileLinks.map((link) => (
            <button
              key={link.targetCorrespondenceId}
              type="button"
              className="cross-link-chip"
              onClick={() => onJumpToCorrespondence(link.targetCorrespondenceId)}
            >
              {link.label}
            </button>
          ))}
        </div>
      )}

      {!collapsed && correspondence.pairDiffs && correspondence.pairDiffs.length > 0 && (
        <div className="split-tabs">
          <button
            type="button"
            className={`chip ${activePairIdx === -1 ? 'active' : ''}`}
            onClick={() => setActivePairIdx(-1)}
          >
            Combined {correspondence.kind === 'split' ? 'Split' : 'Merge'} View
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

      {!collapsed && <DiffLinesTable lines={activeDiff.lines} layout={layout} />}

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
              />
              <button type="submit" className="icon-btn primary">
                Add
              </button>
            </form>
          )}
        </div>
      )}
    </article>
  );
};

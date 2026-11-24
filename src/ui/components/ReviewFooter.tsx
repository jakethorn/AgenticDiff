import React, { useState } from 'react';
import { CheckCircle2, Copy, Flag, MessageSquarePlus, Send } from 'lucide-react';
import type { DiffSession, ReviewState } from '../../core/types.js';
import type { BridgeCapabilities } from '../bridge.js';

interface ReviewFooterProps {
  session: DiffSession;
  reviewState: ReviewState;
  capabilities: BridgeCapabilities;
  onAddGeneralComment: (body: string) => void;
  onSendReview: () => void;
}

export const ReviewFooter: React.FC<ReviewFooterProps> = ({
  session,
  reviewState,
  capabilities,
  onAddGeneralComment,
  onSendReview,
}) => {
  const [showGeneralInput, setShowGeneralInput] = useState(false);
  const [draft, setDraft] = useState('');

  const approvedDecisions = Object.values(reviewState.decisionStatus).filter(
    (s) => s === 'approved'
  ).length;
  const approvedSymbols = Object.values(reviewState.correspondenceStatus).filter(
    (s) => s === 'approved'
  ).length;
  const flaggedDecisions = Object.values(reviewState.decisionStatus).filter(
    (s) => s === 'flagged'
  ).length;
  const flaggedSymbols = Object.values(reviewState.correspondenceStatus).filter(
    (s) => s === 'flagged'
  ).length;

  const totalApproved = approvedDecisions + approvedSymbols;
  const totalFlagged = flaggedDecisions + flaggedSymbols;
  const totalComments = reviewState.comments.length;

  const hasFeedback = totalApproved > 0 || totalFlagged > 0 || totalComments > 0;
  const canDirectSend = capabilities.canSendMessage || capabilities.canUpdateContext;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onAddGeneralComment(draft.trim());
    setDraft('');
    setShowGeneralInput(false);
  };

  return (
    <footer className="review-footer">
      <div className="review-stats">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <CheckCircle2 size={13} style={{ color: 'var(--success)' }} />
          <strong>{totalApproved}</strong> approved
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Flag size={13} style={{ color: totalFlagged > 0 ? 'var(--danger)' : 'var(--text-tertiary)' }} />
          <strong>{totalFlagged}</strong> flagged
        </span>
        <span>
          <strong>{totalComments}</strong> comment{totalComments === 1 ? '' : 's'}
        </span>
        <span style={{ color: 'var(--text-tertiary)' }}>
          {session.files.length} file{session.files.length === 1 ? '' : 's'}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {showGeneralInput ? (
          <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="text"
              className="comment-input"
              style={{ minHeight: 28, height: 28, width: 220, padding: '0 8px' }}
              placeholder="General review note…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
            />
            <button type="submit" className="icon-btn primary">
              Add
            </button>
            <button type="button" className="icon-btn" onClick={() => setShowGeneralInput(false)}>
              Cancel
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowGeneralInput(true)}
          >
            <MessageSquarePlus size={13} />
            <span>Add Note</span>
          </button>
        )}

        <button
          type="button"
          className={`icon-btn ${hasFeedback ? 'primary' : ''}`}
          onClick={onSendReview}
          title={
            canDirectSend
              ? 'Send structured review summary directly to the agent'
              : 'Copy structured Markdown review to clipboard'
          }
        >
          {canDirectSend ? <Send size={13} /> : <Copy size={13} />}
          <span>{canDirectSend ? 'Send Review to Agent' : 'Copy Review Markdown'}</span>
        </button>
      </div>
    </footer>
  );
};

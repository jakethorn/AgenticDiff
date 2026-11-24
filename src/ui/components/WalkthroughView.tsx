import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Flag,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  ApprovalStatus,
  Correspondence,
  DiffSession,
  ReviewComment,
  ReviewState,
} from '../../core/types.js';
import { SymbolCard } from './SymbolCard.js';

interface WalkthroughViewProps {
  session: DiffSession;
  reviewState: ReviewState;
  defaultCardLayout: 'split' | 'unified';
  canOpenFile: boolean;
  onSetDecisionStatus: (decisionId: string, status: ApprovalStatus) => void;
  onSetCorrStatus: (corrId: string, status: ApprovalStatus) => void;
  onAddComment: (comment: Omit<ReviewComment, 'id' | 'createdAt'>) => void;
  onDeleteComment: (commentId: string) => void;
  onOpenFile: (filePath: string) => void;
  onJumpToCorrespondence: (corrId: string) => void;
  onAskExplain: () => void;
}

interface WalkthroughStep {
  key: string;
  kind: 'decision' | 'unexplained' | 'file';
  decisionId?: string;
  badge: string;
  title: string;
  rationale: string;
  correspondences: Correspondence[];
  lineDelta: { added: number; deleted: number };
  warnings?: string[];
}

export const WalkthroughView: React.FC<WalkthroughViewProps> = ({
  session,
  reviewState,
  defaultCardLayout,
  canOpenFile,
  onSetDecisionStatus,
  onSetCorrStatus,
  onAddComment,
  onDeleteComment,
  onOpenFile,
  onJumpToCorrespondence,
  onAskExplain,
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [commentDraft, setCommentDraft] = useState('');

  const corrById = useMemo(
    () => new Map(session.correspondences.map((c) => [c.id, c])),
    [session.correspondences]
  );

  const steps: WalkthroughStep[] = useMemo(() => {
    const list: WalkthroughStep[] = [];

    if (session.decisions.length > 0) {
      for (const d of session.decisions) {
        const corrs = d.correspondenceIds
          .map((id) => corrById.get(id))
          .filter((c): c is Correspondence => c !== undefined && c.kind !== 'unchanged');
        list.push({
          key: `dec:${d.id}`,
          kind: 'decision',
          decisionId: d.id,
          badge: d.category,
          title: d.title,
          rationale: d.rationale,
          correspondences: corrs,
          lineDelta: d.lineDelta,
          warnings: d.warnings,
        });
      }

      if (session.coverageAudit.unexplainedCorrespondenceIds.length > 0) {
        const unexpCorrs = session.coverageAudit.unexplainedCorrespondenceIds
          .map((id) => corrById.get(id))
          .filter((c): c is Correspondence => Boolean(c));
        const added = unexpCorrs.reduce((s, c) => s + c.lineDelta.added, 0);
        const deleted = unexpCorrs.reduce((s, c) => s + c.lineDelta.deleted, 0);
        list.push({
          key: 'audit:unexplained',
          kind: 'unexplained',
          badge: 'coverage audit',
          title: 'Unexplained Changes',
          rationale:
            'These symbols changed on disk but were not claimed by any agent decision. Inspect or flag them before signing off.',
          correspondences: unexpCorrs,
          lineDelta: { added, deleted },
        });
      }
    } else {
      // Pure AST fallback: walk through file-by-file
      for (const f of session.files) {
        const corrs = f.correspondenceIds
          .map((id) => corrById.get(id))
          .filter((c): c is Correspondence => c !== undefined && c.kind !== 'unchanged');
        if (corrs.length === 0) continue;
        list.push({
          key: `file:${f.path}`,
          kind: 'file',
          badge: f.language,
          title: f.path,
          rationale: `Pure AST walkthrough for ${f.path} (${corrs.length} semantic change${corrs.length === 1 ? '' : 's'}). Ask the agent to group into logical decisions if desired.`,
          correspondences: corrs,
          lineDelta: { added: f.addedLines, deleted: f.deletedLines },
        });
      }
    }

    return list;
  }, [corrById, session]);

  useEffect(() => {
    setStepIdx(0);
  }, [session.sessionId]);

  useEffect(() => {
    if (stepIdx >= steps.length && steps.length > 0) {
      setStepIdx(steps.length - 1);
    }
  }, [stepIdx, steps.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === 'ArrowRight' && stepIdx < steps.length - 1) {
        setStepIdx((i) => i + 1);
      } else if (e.key === 'ArrowLeft' && stepIdx > 0) {
        setStepIdx((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepIdx, steps.length]);

  if (steps.length === 0) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <CheckCircle2 size={28} style={{ color: 'var(--success)' }} />
        <strong>Nothing to walk through</strong>
        <div>Working tree matches the selected baseline.</div>
      </div>
    );
  }

  const current = steps[stepIdx]!;

  const getStepStatus = (step: WalkthroughStep): ApprovalStatus => {
    if (step.decisionId) {
      return reviewState.decisionStatus[step.decisionId] ?? 'pending';
    }
    const statuses = step.correspondences.map(
      (c) => reviewState.correspondenceStatus[c.id] ?? 'pending'
    );
    if (statuses.some((s) => s === 'flagged')) return 'flagged';
    if (statuses.length > 0 && statuses.every((s) => s === 'approved')) return 'approved';
    return 'pending';
  };

  const reviewedCount = steps.filter((s) => getStepStatus(s) !== 'pending').length;
  const approvedCount = steps.filter((s) => getStepStatus(s) === 'approved').length;
  const progressPct = Math.round((reviewedCount / steps.length) * 100);
  const currentStatus = getStepStatus(current);

  const handleApproveCurrent = (advance: boolean) => {
    if (current.decisionId) {
      onSetDecisionStatus(current.decisionId, 'approved');
    } else {
      for (const c of current.correspondences) {
        onSetCorrStatus(c.id, 'approved');
      }
    }
    if (advance && stepIdx < steps.length - 1) {
      setStepIdx((i) => i + 1);
    }
  };

  const handleFlagCurrent = () => {
    const next: ApprovalStatus = currentStatus === 'flagged' ? 'pending' : 'flagged';
    if (current.decisionId) {
      onSetDecisionStatus(current.decisionId, next);
    } else {
      for (const c of current.correspondences) {
        onSetCorrStatus(c.id, next);
      }
    }
  };

  const stepComments = current.decisionId
    ? reviewState.comments.filter(
        (c) => c.targetType === 'decision' && c.targetId === current.decisionId
      )
    : [];

  return (
    <main className="canvas" style={{ flex: 1 }}>
      {/* Progress & Stepper Bar */}
      <section className="walkthrough-bar">
        <div className="walkthrough-bar-top">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5 }}>
              Step {stepIdx + 1} of {steps.length}
            </strong>
            <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
              {reviewedCount}/{steps.length} reviewed ({approvedCount} approved)
            </span>
            {!session.coverageAudit.hasAgentMetadata && (
              <button type="button" className="icon-btn" onClick={onAskExplain}>
                <Sparkles size={12} />
                <span>Ask Agent to Group into Decisions</span>
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="icon-btn"
              disabled={stepIdx === 0}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            >
              <ArrowLeft size={13} />
              <span>Previous</span>
            </button>
            <button
              type="button"
              className="icon-btn primary"
              onClick={() => handleApproveCurrent(true)}
            >
              <Check size={13} />
              <span>
                {stepIdx < steps.length - 1 ? 'Approve & Next' : 'Approve Step'}
              </span>
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={stepIdx >= steps.length - 1}
              onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
            >
              <span>Next</span>
              <ArrowRight size={13} />
            </button>
          </div>
        </div>

        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="step-pills">
          {steps.map((s, idx) => {
            const st = getStepStatus(s);
            const active = idx === stepIdx;
            return (
              <button
                key={s.key}
                type="button"
                className={`step-pill ${active ? 'active' : ''} ${
                  s.kind === 'unexplained' ? 'warn' : ''
                } status-${st}`}
                onClick={() => setStepIdx(idx)}
                title={s.title}
              >
                <span className="step-pill-num">
                  {s.kind === 'unexplained' ? (
                    <AlertTriangle size={11} />
                  ) : st === 'approved' ? (
                    <Check size={11} />
                  ) : st === 'flagged' ? (
                    <Flag size={11} />
                  ) : (
                    idx + 1
                  )}
                </span>
                <span className="step-pill-label">{s.title}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Current Step Decision Banner */}
      <section
        className={`decision-banner ${current.kind === 'unexplained' ? 'unexplained' : ''}`}
      >
        <div className="decision-banner-head">
          <div className="decision-title-row">
            <span
              className={`badge ${
                current.kind === 'unexplained' ? 'badge-unexplained' : 'badge-modified'
              }`}
            >
              {current.badge}
            </span>
            <h2 className="decision-title">{current.title}</h2>
            <span className="delta-add">+{current.lineDelta.added}</span>
            <span className="delta-del">-{current.lineDelta.deleted}</span>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`icon-btn ${currentStatus === 'approved' ? 'active-approved' : ''}`}
              onClick={() => handleApproveCurrent(false)}
            >
              <Check size={13} />
              <span>{currentStatus === 'approved' ? 'Approved' : 'Approve'}</span>
            </button>
            <button
              type="button"
              className={`icon-btn ${currentStatus === 'flagged' ? 'active-flagged' : ''}`}
              onClick={handleFlagCurrent}
            >
              <Flag size={13} />
              <span>{currentStatus === 'flagged' ? 'Flagged' : 'Flag'}</span>
            </button>
          </div>
        </div>

        <p className="decision-rationale">{current.rationale}</p>

        {current.warnings && current.warnings.length > 0 && (
          <div className="warning-list">
            {current.warnings.map((w, i) => (
              <div key={i}>• {w}</div>
            ))}
          </div>
        )}

        {current.decisionId && (
          <>
            {stepComments.map((c) => (
              <div key={c.id} className="comment-item">
                <div className="comment-body">{c.body}</div>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ height: 22, padding: '0 5px', border: 'none' }}
                  onClick={() => onDeleteComment(c.id)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            <form
              className="comment-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!commentDraft.trim() || !current.decisionId) return;
                onAddComment({
                  targetType: 'decision',
                  targetId: current.decisionId,
                  targetLabel: `Decision: ${current.title}`,
                  body: commentDraft.trim(),
                });
                setCommentDraft('');
              }}
            >
              <input
                type="text"
                className="comment-input"
                style={{ minHeight: 30, height: 30, padding: '0 10px' }}
                placeholder="Comment on this walkthrough step…"
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
              />
              <button type="submit" className="icon-btn">
                Comment
              </button>
            </form>
          </>
        )}
      </section>

      {/* Correspondences in this step */}
      {current.correspondences.map((corr) => {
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
            hasAgentMetadata={session.coverageAudit.hasAgentMetadata}
            status={reviewState.correspondenceStatus[corr.id] ?? 'pending'}
            comments={reviewState.comments.filter(
              (c) => c.targetType === 'correspondence' && c.targetId === corr.id
            )}
            defaultLayout={defaultCardLayout}
            canOpenFile={canOpenFile}
            onSetStatus={(st) => onSetCorrStatus(corr.id, st)}
            onAddComment={(body) =>
              onAddComment({
                targetType: 'correspondence',
                targetId: corr.id,
                targetLabel: corr.title,
                filePath: corr.primaryFilePath,
                lineRange,
                body,
              })
            }
            onDeleteComment={onDeleteComment}
            onSelectDecision={(decId) => {
              const targetIdx = steps.findIndex((s) => s.decisionId === decId);
              if (targetIdx >= 0) setStepIdx(targetIdx);
            }}
            onJumpToCorrespondence={(targetId) => {
              const ownerIdx = steps.findIndex((s) =>
                s.correspondences.some((c) => c.id === targetId)
              );
              if (ownerIdx >= 0) {
                setStepIdx(ownerIdx);
                window.setTimeout(() => {
                  document
                    .getElementById(`card-${targetId}`)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 60);
              } else {
                onJumpToCorrespondence(targetId);
              }
            }}
            onOpenFile={onOpenFile}
          />
        );
      })}
    </main>
  );
};

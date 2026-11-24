import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  ExternalLink,
  FileCode2,
  Flag,
  GitBranch,
  Link2,
  Rows3,
} from 'lucide-react';
import type {
  ApprovalStatus,
  Correspondence,
  DiffSession,
  ReviewState,
} from '../../core/types.js';
import { DiffLinesTable } from './DiffLinesTable.js';

interface SemanticFileViewProps {
  session: DiffSession;
  reviewState: ReviewState;
  initialFilePath?: string;
  canOpenFile: boolean;
  onSetCorrStatus: (corrId: string, status: ApprovalStatus) => void;
  onOpenFile: (filePath: string) => void;
}

const DECISION_COLORS = [
  '#58a6ff',
  '#a371f7',
  '#3fb950',
  '#f0883e',
  '#39c5cf',
  '#db61a2',
];

export const SemanticFileView: React.FC<SemanticFileViewProps> = ({
  session,
  reviewState,
  initialFilePath,
  canOpenFile,
  onSetCorrStatus,
  onOpenFile,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(
    initialFilePath ?? session.files[0]?.path ?? ''
  );
  const [layout, setLayout] = useState<'split' | 'unified'>('split');
  const [decisionFilter, setDecisionFilter] = useState<string | null>(null);
  const [expandAllUnchanged, setExpandAllUnchanged] = useState(false);
  const [expandedUnchangedIds, setExpandedUnchangedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (initialFilePath && session.files.some((f) => f.path === initialFilePath)) {
      setSelectedPath(initialFilePath);
    } else if (!session.files.some((f) => f.path === selectedPath)) {
      setSelectedPath(session.files[0]?.path ?? '');
    }
  }, [initialFilePath, selectedPath, session.files]);

  const decisionColorMap = useMemo(() => {
    const map = new Map<string, string>();
    session.decisions.forEach((d, idx) => {
      map.set(d.id, DECISION_COLORS[idx % DECISION_COLORS.length]!);
    });
    return map;
  }, [session.decisions]);

  const decisionById = useMemo(
    () => new Map(session.decisions.map((d) => [d.id, d])),
    [session.decisions]
  );

  const corrById = useMemo(
    () => new Map(session.correspondences.map((c) => [c.id, c])),
    [session.correspondences]
  );

  // Order ALL correspondences touching `selectedPath` (including unchanged!) in reading order
  const fileSections = useMemo(() => {
    const matching = session.correspondences.filter((c) =>
      c.filePaths.includes(selectedPath)
    );

    const sortKey = (c: Correspondence): number => {
      const newInFile = c.newEntityIds
        .map((id) => session.entities[id])
        .find((e) => e && e.filePath === selectedPath);
      if (newInFile) return newInFile.startLine;
      const oldInFile = c.oldEntityIds
        .map((id) => session.entities[id])
        .find((e) => e && e.filePath === selectedPath);
      if (oldInFile) return oldInFile.startLine;
      return 999_999;
    };

    const sorted = [...matching].sort((a, b) => sortKey(a) - sortKey(b));
    if (!decisionFilter) return sorted;
    if (decisionFilter === '__unexplained__') {
      const unexp = new Set(session.coverageAudit.unexplainedCorrespondenceIds);
      return sorted.filter((c) => unexp.has(c.id));
    }
    return sorted.filter((c) => c.decisionIds.includes(decisionFilter));
  }, [decisionFilter, selectedPath, session]);

  const selectedFileSummary = session.files.find((f) => f.path === selectedPath);

  const handleJumpCrossFile = (targetCorrId: string) => {
    const target = corrById.get(targetCorrId);
    if (!target) return;
    setDecisionFilter(null);
    setSelectedPath(target.primaryFilePath);
    window.setTimeout(() => {
      document
        .getElementById(`sem-sec-${target.id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  if (session.files.length === 0) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <FileCode2 size={28} />
        <div>No changed files in this diff session.</div>
      </div>
    );
  }

  return (
    <div className="workspace">
      {/* Left File & Decision Legend Rail */}
      <aside className="rail">
        <div className="rail-section">
          <div className="rail-section-title">
            <span>Files ({session.files.length})</span>
          </div>
          {session.files.map((f) => (
            <button
              key={f.path}
              type="button"
              className={`rail-item ${f.path === selectedPath ? 'selected' : ''}`}
              onClick={() => setSelectedPath(f.path)}
            >
              <div className="rail-item-top">
                <span
                  className="rail-item-title"
                  style={{ fontFamily: 'var(--font-mono-stack)', fontSize: 11.5 }}
                  title={f.path}
                >
                  {f.path}
                </span>
                {session.coverageAudit.hasAgentMetadata && f.unexplainedCount > 0 && (
                  <AlertTriangle size={12} style={{ color: 'var(--warning)', flexShrink: 0 }} />
                )}
              </div>
              <div className="rail-item-meta">
                <span>{f.parserMode === 'tree-sitter' ? 'AST' : 'Lines'}</span>
                <span className="delta-add">+{f.addedLines}</span>
                <span className="delta-del">-{f.deletedLines}</span>
              </div>
            </button>
          ))}
        </div>

        {session.decisions.length > 0 && (
          <div className="rail-section">
            <div className="rail-section-title">
              <span>Decision Color Filter</span>
              {decisionFilter && (
                <button
                  type="button"
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--accent)',
                    cursor: 'pointer',
                    fontSize: 11,
                  }}
                  onClick={() => setDecisionFilter(null)}
                >
                  Reset
                </button>
              )}
            </div>
            {session.decisions.map((d) => {
              const color = decisionColorMap.get(d.id) ?? '#58a6ff';
              const active = decisionFilter === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  className={`rail-item ${active ? 'selected' : ''}`}
                  onClick={() => setDecisionFilter((curr) => (curr === d.id ? null : d.id))}
                >
                  <div className="rail-item-top">
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 7,
                        minWidth: 0,
                      }}
                    >
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 3,
                          background: color,
                          flexShrink: 0,
                        }}
                      />
                      <span className="rail-item-title">{d.title}</span>
                    </span>
                  </div>
                </button>
              );
            })}
            {session.coverageAudit.unexplainedCorrespondenceIds.length > 0 && (
              <button
                type="button"
                className={`rail-item unexplained-item ${
                  decisionFilter === '__unexplained__' ? 'selected' : ''
                }`}
                onClick={() =>
                  setDecisionFilter((curr) =>
                    curr === '__unexplained__' ? null : '__unexplained__'
                  )
                }
              >
                <div className="rail-item-top">
                  <span
                    className="rail-item-title"
                    style={{ color: 'var(--warning)', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  >
                    <AlertTriangle size={12} />
                    Unexplained ({session.coverageAudit.unexplainedCorrespondenceIds.length})
                  </span>
                </div>
              </button>
            )}
          </div>
        )}
      </aside>

      {/* Main Continuous Semantic File Canvas */}
      <main className="canvas">
        <div className="semantic-file-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-modified">Semantic Aligned File</span>
            <span className="symbol-name">{selectedPath}</span>
            {selectedFileSummary && (
              <>
                <span className="badge badge-neutral">
                  {selectedFileSummary.language} ·{' '}
                  {selectedFileSummary.parserMode === 'tree-sitter' ? 'Tree-sitter AST' : 'Lines'}
                </span>
                <span className="delta-add">+{selectedFileSummary.addedLines}</span>
                <span className="delta-del">-{selectedFileSummary.deletedLines}</span>
              </>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setExpandAllUnchanged((v) => !v)}
            >
              {expandAllUnchanged ? 'Collapse Unchanged' : 'Expand Unchanged'}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setLayout((l) => (l === 'split' ? 'unified' : 'split'))}
            >
              {layout === 'split' ? <Rows3 size={13} /> : <Columns2 size={13} />}
              <span>{layout === 'split' ? 'Unified' : 'Side-by-Side'}</span>
            </button>
            {canOpenFile && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => onOpenFile(selectedPath)}
              >
                <ExternalLink size={13} />
                <span>Open File</span>
              </button>
            )}
          </div>
        </div>

        <div className="semantic-file-sheet">
          {fileSections.length === 0 ? (
            <div className="empty-state">
              <div>No sections match the active decision filter in this file.</div>
            </div>
          ) : (
            fileSections.map((corr) => {
              const oldList = corr.oldEntityIds
                .map((id) => session.entities[id])
                .filter((e): e is NonNullable<typeof e> => Boolean(e));
              const newList = corr.newEntityIds
                .map((id) => session.entities[id])
                .filter((e): e is NonNullable<typeof e> => Boolean(e));
              const oldRange =
                oldList.length > 0
                  ? `Old L${Math.min(...oldList.map((e) => e.startLine))}–${Math.max(...oldList.map((e) => e.endLine))}`
                  : 'New';
              const newRange =
                newList.length > 0
                  ? `New L${Math.min(...newList.map((e) => e.startLine))}–${Math.max(...newList.map((e) => e.endLine))}`
                  : 'Removed';
              const isUnchanged = corr.kind === 'unchanged';
              const isExpanded =
                !isUnchanged || expandAllUnchanged || Boolean(expandedUnchangedIds[corr.id]);
              const isUnexplained =
                session.coverageAudit.hasAgentMetadata &&
                !isUnchanged &&
                corr.decisionIds.length === 0;

              const stripeColor = isUnchanged
                ? 'transparent'
                : isUnexplained
                  ? 'var(--warning)'
                  : decisionColorMap.get(corr.decisionIds[0] ?? '') ?? 'var(--accent)';

              const status = reviewState.correspondenceStatus[corr.id] ?? 'pending';

              return (
                <section
                  key={corr.id}
                  id={`sem-sec-${corr.id}`}
                  className={`sem-section ${isUnchanged ? 'sem-unchanged' : ''}`}
                  style={{ borderLeft: `4px solid ${stripeColor}` }}
                >
                  <div className="sem-section-bar">
                    <div className="sem-section-left">
                      {isUnchanged && (
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ height: 22, padding: '0 4px', border: 'none', background: 'transparent' }}
                          onClick={() =>
                            setExpandedUnchangedIds((prev) => ({
                              ...prev,
                              [corr.id]: !prev[corr.id],
                            }))
                          }
                        >
                          {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                      )}

                      <span className={`badge badge-${corr.kind}`}>
                        {(corr.kind === 'split' || corr.kind === 'merged') && (
                          <GitBranch size={10} />
                        )}
                        {(corr.kind === 'renamed' ||
                          corr.kind === 'moved' ||
                          corr.kind === 'renamed_and_moved') && <ArrowRightLeft size={10} />}
                        {corr.kind.replace(/_/g, ' ')}
                      </span>

                      <span className="symbol-name" style={{ fontSize: 12.5 }}>
                        {corr.title}
                      </span>

                      {/* Explicit Old <-> New line anchor indicator */}
                      <span className="anchor-pill">
                        {oldRange}
                        {' ⇄ '}
                        {newRange}
                      </span>

                      {isUnexplained && (
                        <span className="badge badge-unexplained">
                          <AlertTriangle size={10} /> Unexplained
                        </span>
                      )}

                      {corr.decisionIds.map((dId) => {
                        const d = decisionById.get(dId);
                        if (!d) return null;
                        const col = decisionColorMap.get(dId) ?? 'var(--accent)';
                        return (
                          <span
                            key={dId}
                            className="decision-dot-pill"
                            style={{ borderColor: col }}
                            title={d.rationale}
                          >
                            <span
                              style={{
                                width: 7,
                                height: 7,
                                borderRadius: '50%',
                                background: col,
                              }}
                            />
                            <span>{d.title}</span>
                          </span>
                        );
                      })}
                    </div>

                    <div className="sem-section-right">
                      {!isUnchanged && (
                        <>
                          <span className="delta-add">+{corr.lineDelta.added}</span>
                          <span className="delta-del">-{corr.lineDelta.deleted}</span>
                          <button
                            type="button"
                            className={`icon-btn ${status === 'approved' ? 'active-approved' : ''}`}
                            style={{ height: 24, padding: '0 6px' }}
                            onClick={() =>
                              onSetCorrStatus(corr.id, status === 'approved' ? 'pending' : 'approved')
                            }
                            title="Approve symbol"
                          >
                            <Check size={12} />
                          </button>
                          <button
                            type="button"
                            className={`icon-btn ${status === 'flagged' ? 'active-flagged' : ''}`}
                            style={{ height: 24, padding: '0 6px' }}
                            onClick={() =>
                              onSetCorrStatus(corr.id, status === 'flagged' ? 'pending' : 'flagged')
                            }
                            title="Flag symbol"
                          >
                            <Flag size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {!isUnchanged && corr.crossFileLinks.length > 0 && (
                    <div className="cross-links-strip">
                      <Link2 size={11} style={{ color: 'var(--accent)' }} />
                      {corr.crossFileLinks.map((link) => (
                        <button
                          key={link.targetCorrespondenceId}
                          type="button"
                          className="cross-link-chip"
                          onClick={() => handleJumpCrossFile(link.targetCorrespondenceId)}
                        >
                          {link.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {isExpanded && <DiffLinesTable lines={corr.intraDiff.lines} layout={layout} />}
                </section>
              );
            })
          )}
        </div>
      </main>
    </div>
  );
};

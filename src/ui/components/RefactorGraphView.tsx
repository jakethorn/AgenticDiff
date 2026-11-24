import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  GitBranch,
  Link2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  ApprovalStatus,
  CodeEntity,
  Correspondence,
  CorrespondenceKind,
  DiffSession,
  ReviewComment,
  ReviewState,
} from '../../core/types.js';
import { SymbolCard } from './SymbolCard.js';

interface RefactorGraphViewProps {
  session: DiffSession;
  reviewState: ReviewState;
  defaultCardLayout: 'split' | 'unified';
  canOpenFile: boolean;
  onSetCorrStatus: (corrId: string, status: ApprovalStatus) => void;
  onAddComment: (comment: Omit<ReviewComment, 'id' | 'createdAt'>) => void;
  onDeleteComment: (commentId: string) => void;
  onSelectDecisionInWorkspace: (decisionId: string) => void;
  onOpenFile: (filePath: string) => void;
}

type GraphFilter = 'all' | 'transforms' | 'linked' | 'unexplained';

interface PlacedNode {
  entity: CodeEntity;
  correspondence: Correspondence;
  x: number;
  y: number;
  w: number;
  h: number;
  side: 'old' | 'new';
  isUnexplained: boolean;
}

interface PlacedGroupBox {
  filePath: string;
  side: 'old' | 'new';
  x: number;
  y: number;
  w: number;
  h: number;
}

const NODE_W = 250;
const NODE_H = 54;
const NODE_GAP = 14;
const GROUP_PAD_X = 12;
const GROUP_PAD_TOP = 30;
const GROUP_PAD_BOTTOM = 12;
const GROUP_GAP = 18;
const LEFT_X = 28;
const RIGHT_X = 480;

function edgeColor(kind: CorrespondenceKind, unexplained: boolean): string {
  if (unexplained) return '#d29922';
  switch (kind) {
    case 'renamed':
    case 'renamed_and_moved':
      return '#a371f7';
    case 'moved':
      return '#39c5cf';
    case 'split':
    case 'merged':
      return '#f0883e';
    case 'added':
      return '#3fb950';
    case 'deleted':
      return '#f85149';
    case 'modified':
    default:
      return '#58a6ff';
  }
}

function compactSymbolLabel(qualifiedName: string, maxLen: number): string {
  if (qualifiedName.length <= maxLen) return qualifiedName;
  // For deeply scoped C++ names like `app::net::PacketBuffer::validateHeader`,
  // preserve the rightmost Class::method tail so the actual symbol stays readable!
  const sep = qualifiedName.includes('::') ? '::' : '.';
  const parts = qualifiedName.split(sep);
  if (parts.length > 2) {
    const tail = parts.slice(-2).join(sep);
    if (tail.length <= maxLen) return tail;
    return `${tail.slice(0, maxLen - 1)}…`;
  }
  return `${qualifiedName.slice(0, maxLen - 1)}…`;
}

function truncateLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function cubicPoint(
  t: number,
  x1: number,
  y1: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x2: number,
  y2: number
): { x: number; y: number } {
  const u = 1 - t;
  const x = u * u * u * x1 + 3 * u * u * t * cx1 + 3 * u * t * t * cx2 + t * t * t * x2;
  const y = u * u * u * y1 + 3 * u * u * t * cy1 + 3 * u * t * t * cy2 + t * t * t * y2;
  return { x, y };
}

export const RefactorGraphView: React.FC<RefactorGraphViewProps> = ({
  session,
  reviewState,
  defaultCardLayout,
  canOpenFile,
  onSetCorrStatus,
  onAddComment,
  onDeleteComment,
  onSelectDecisionInWorkspace,
  onOpenFile,
}) => {
  const [graphFilter, setGraphFilter] = useState<GraphFilter>('all');
  const [decisionFilter, setDecisionFilter] = useState<string>('all');
  const [zoom, setZoom] = useState<number>(1);

  const changedCorrs = useMemo(
    () => session.correspondences.filter((c) => c.kind !== 'unchanged'),
    [session.correspondences]
  );

  const visibleCorrs = useMemo(() => {
    let list = changedCorrs;
    if (decisionFilter !== 'all') {
      list = list.filter((c) => c.decisionIds.includes(decisionFilter));
    }
    if (graphFilter === 'transforms') {
      list = list.filter(
        (c) =>
          c.kind === 'renamed' ||
          c.kind === 'moved' ||
          c.kind === 'renamed_and_moved' ||
          c.kind === 'split' ||
          c.kind === 'merged'
      );
    } else if (graphFilter === 'linked') {
      list = list.filter((c) => c.crossFileLinks.length > 0);
    } else if (graphFilter === 'unexplained') {
      const set = new Set(session.coverageAudit.unexplainedCorrespondenceIds);
      list = list.filter((c) => set.has(c.id));
    }
    return list;
  }, [changedCorrs, decisionFilter, graphFilter, session.coverageAudit.unexplainedCorrespondenceIds]);

  const [selectedCorrId, setSelectedCorrId] = useState<string | null>(
    visibleCorrs[0]?.id ?? null
  );

  useEffect(() => {
    if (!visibleCorrs.some((c) => c.id === selectedCorrId)) {
      setSelectedCorrId(visibleCorrs[0]?.id ?? null);
    }
  }, [selectedCorrId, visibleCorrs]);

  const unexplainedSet = useMemo(
    () => new Set(session.coverageAudit.unexplainedCorrespondenceIds),
    [session.coverageAudit.unexplainedCorrespondenceIds]
  );

  // Compute deterministic bipartite layout grouped by file
  const layout = useMemo(() => {
    const oldByFile = new Map<string, Array<{ entity: CodeEntity; corr: Correspondence }>>();
    const newByFile = new Map<string, Array<{ entity: CodeEntity; corr: Correspondence }>>();

    for (const corr of visibleCorrs) {
      for (const id of corr.oldEntityIds) {
        const entity = session.entities[id];
        if (!entity) continue;
        const arr = oldByFile.get(entity.filePath) ?? [];
        arr.push({ entity, corr });
        oldByFile.set(entity.filePath, arr);
      }
      for (const id of corr.newEntityIds) {
        const entity = session.entities[id];
        if (!entity) continue;
        const arr = newByFile.get(entity.filePath) ?? [];
        arr.push({ entity, corr });
        newByFile.set(entity.filePath, arr);
      }
    }

    const placeColumn = (
      map: Map<string, Array<{ entity: CodeEntity; corr: Correspondence }>>,
      side: 'old' | 'new',
      colX: number
    ) => {
      const nodes: PlacedNode[] = [];
      const groups: PlacedGroupBox[] = [];
      let y = 44;

      const sortedFiles = Array.from(map.keys()).sort();
      for (const fp of sortedFiles) {
        const items = map.get(fp)!;
        items.sort((a, b) => a.entity.startLine - b.entity.startLine);

        const groupY = y;
        let innerY = groupY + GROUP_PAD_TOP;
        for (const item of items) {
          nodes.push({
            entity: item.entity,
            correspondence: item.corr,
            x: colX + GROUP_PAD_X,
            y: innerY,
            w: NODE_W,
            h: NODE_H,
            side,
            isUnexplained:
              session.coverageAudit.hasAgentMetadata && unexplainedSet.has(item.corr.id),
          });
          innerY += NODE_H + NODE_GAP;
        }
        const groupH = innerY - groupY - NODE_GAP + GROUP_PAD_BOTTOM;
        groups.push({
          filePath: fp,
          side,
          x: colX,
          y: groupY,
          w: NODE_W + GROUP_PAD_X * 2,
          h: groupH,
        });
        y = groupY + groupH + GROUP_GAP;
      }

      return { nodes, groups, totalHeight: y + 16 };
    };

    const left = placeColumn(oldByFile, 'old', LEFT_X);
    const right = placeColumn(newByFile, 'new', RIGHT_X);

    const nodeByEntityId = new Map<string, PlacedNode>();
    for (const n of [...left.nodes, ...right.nodes]) {
      nodeByEntityId.set(n.entity.id, n);
    }

    // Deduplicated cross-file arcs between right-side anchor nodes
    const visibleIds = new Set(visibleCorrs.map((c) => c.id));
    const crossArcs: Array<{
      id: string;
      fromNode: PlacedNode;
      toNode: PlacedNode;
      kind: 'declaration_definition' | 'interface_implementation' | 'type_usage' | 'related';
      label: string;
      sourceCorrId: string;
      targetCorrId: string;
    }> = [];
    const seenArcPairs = new Set<string>();

    for (const corr of visibleCorrs) {
      const srcEntityId = corr.newEntityIds[0] ?? corr.oldEntityIds[0];
      const srcNode = srcEntityId ? nodeByEntityId.get(srcEntityId) : undefined;
      if (!srcNode) continue;

      for (const link of corr.crossFileLinks) {
        if (!visibleIds.has(link.targetCorrespondenceId)) continue;
        const pairKey = [corr.id, link.targetCorrespondenceId].sort().join('::');
        if (seenArcPairs.has(pairKey)) continue;
        seenArcPairs.add(pairKey);

        const targetCorr = visibleCorrs.find((c) => c.id === link.targetCorrespondenceId);
        const tgtEntityId = targetCorr?.newEntityIds[0] ?? targetCorr?.oldEntityIds[0];
        const tgtNode = tgtEntityId ? nodeByEntityId.get(tgtEntityId) : undefined;
        if (!tgtNode || tgtNode.side !== 'new' || srcNode.side !== 'new') continue;

        crossArcs.push({
          id: pairKey,
          fromNode: srcNode,
          toNode: tgtNode,
          kind: link.kind,
          label: link.kind === 'declaration_definition' ? 'decl ↔ def' : 'type link',
          sourceCorrId: corr.id,
          targetCorrId: link.targetCorrespondenceId,
        });
      }
    }

    const svgWidth = RIGHT_X + NODE_W + GROUP_PAD_X * 2 + (crossArcs.length > 0 ? 155 : 40);
    const svgHeight = Math.max(260, left.totalHeight, right.totalHeight);

    return {
      leftNodes: left.nodes,
      rightNodes: right.nodes,
      groups: [...left.groups, ...right.groups],
      nodeByEntityId,
      crossArcs,
      svgWidth,
      svgHeight,
    };
  }, [session.coverageAudit.hasAgentMetadata, session.entities, unexplainedSet, visibleCorrs]);

  const selectedCorr = visibleCorrs.find((c) => c.id === selectedCorrId) ?? null;

  if (changedCorrs.length === 0) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <GitBranch size={28} />
        <strong>No symbol changes to graph</strong>
        <div>Working tree matches the selected baseline.</div>
      </div>
    );
  }

  return (
    <main className="canvas" style={{ flex: 1 }}>
      {/* Graph Controls */}
      <div className="filter-bar">
        <div className="filter-chips">
          <button
            type="button"
            className={`chip ${graphFilter === 'all' ? 'active' : ''}`}
            onClick={() => setGraphFilter('all')}
          >
            All Changes ({changedCorrs.length})
          </button>
          <button
            type="button"
            className={`chip ${graphFilter === 'transforms' ? 'active' : ''}`}
            onClick={() =>
              setGraphFilter((f) => (f === 'transforms' ? 'all' : 'transforms'))
            }
          >
            Renames / Moves / Splits
          </button>
          <button
            type="button"
            className={`chip ${graphFilter === 'linked' ? 'active' : ''}`}
            onClick={() => setGraphFilter((f) => (f === 'linked' ? 'all' : 'linked'))}
          >
            <Link2 size={11} /> Cross-File Linked
          </button>
          {session.coverageAudit.hasAgentMetadata &&
            session.coverageAudit.unexplainedCorrespondenceIds.length > 0 && (
              <button
                type="button"
                className={`chip ${graphFilter === 'unexplained' ? 'active' : ''}`}
                onClick={() =>
                  setGraphFilter((f) => (f === 'unexplained' ? 'all' : 'unexplained'))
                }
              >
                <AlertTriangle size={11} /> Unexplained
              </button>
            )}

          {session.decisions.length > 0 && (
            <select
              className="baseline-select"
              style={{ height: 26, maxWidth: 240 }}
              value={decisionFilter}
              onChange={(e) => setDecisionFilter(e.target.value)}
            >
              <option value="all">All Decisions ({session.decisions.length})</option>
              {session.decisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))}
            title="Zoom out"
          >
            <ZoomOut size={13} />
          </button>
          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', minWidth: 38, textAlign: 'center' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
            title="Zoom in"
          >
            <ZoomIn size={13} />
          </button>
        </div>
      </div>

      {/* Interactive SVG Canvas */}
      <section className="graph-stage">
        <div className="graph-legend">
          <span className="graph-legend-item">
            <span className="legend-swatch" style={{ background: '#a371f7' }} /> Renamed / Moved
          </span>
          <span className="graph-legend-item">
            <span className="legend-swatch" style={{ background: '#f0883e' }} /> Split / Merged
          </span>
          <span className="graph-legend-item">
            <span className="legend-swatch" style={{ background: '#58a6ff' }} /> Modified
          </span>
          <span className="graph-legend-item">
            <span className="legend-swatch" style={{ background: '#3fb950' }} /> Added
          </span>
          <span className="graph-legend-item">
            <span className="legend-swatch" style={{ background: '#f85149' }} /> Deleted
          </span>
          <span className="graph-legend-item">
            <span
              className="legend-swatch"
              style={{ background: 'transparent', border: '2px dashed #39c5cf' }}
            />{' '}
            Decl ↔ Def / Type Link
          </span>
        </div>

        <div className="graph-scroll">
          {visibleCorrs.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <div>No nodes match the current graph filters.</div>
            </div>
          ) : (
            <svg
              width={Math.round(layout.svgWidth * zoom)}
              height={Math.round(layout.svgHeight * zoom)}
              viewBox={`0 0 ${layout.svgWidth} ${layout.svgHeight}`}
              style={{ display: 'block' }}
            >
              {/* Column Headings */}
              <text
                x={LEFT_X}
                y={24}
                fill="var(--text-tertiary)"
                fontSize="11"
                fontWeight="700"
                letterSpacing="0.06em"
              >
                BASELINE (BEFORE)
              </text>
              <text
                x={RIGHT_X}
                y={24}
                fill="var(--text-tertiary)"
                fontSize="11"
                fontWeight="700"
                letterSpacing="0.06em"
              >
                CURRENT (AFTER)
              </text>

              {/* File Group Containers */}
              {layout.groups.map((g) => (
                <g key={`${g.side}:${g.filePath}`}>
                  <rect
                    x={g.x}
                    y={g.y}
                    width={g.w}
                    height={g.h}
                    rx={10}
                    fill="var(--bg-secondary)"
                    stroke="var(--border-primary)"
                    strokeWidth={1}
                  />
                  <text
                    x={g.x + 12}
                    y={g.y + 19}
                    fill="var(--text-secondary)"
                    fontSize="11"
                    fontFamily="var(--font-mono-stack)"
                    fontWeight="600"
                  >
                    {truncateLabel(g.filePath, 34)}
                  </text>
                </g>
              ))}

              {/* Transform Edges (Old -> New) */}
              {visibleCorrs.map((corr, corrIdx) => {
                const isSel = corr.id === selectedCorrId;
                const isUnexp =
                  session.coverageAudit.hasAgentMetadata && unexplainedSet.has(corr.id);
                const stroke = edgeColor(corr.kind, isUnexp);
                const labelText = corr.kind.replace(/_/g, ' ');
                const pillW = Math.max(54, Math.round(labelText.length * 6.2 + 16));
                const tPos = [0.5, 0.36, 0.64][corrIdx % 3]!;

                return corr.oldEntityIds.flatMap((oldId) => {
                  const from = layout.nodeByEntityId.get(oldId);
                  if (!from) return [];
                  return corr.newEntityIds.map((newId) => {
                    const to = layout.nodeByEntityId.get(newId);
                    if (!to) return null;

                    const x1 = from.x + from.w;
                    const y1 = from.y + from.h / 2;
                    const x2 = to.x;
                    const y2 = to.y + to.h / 2;
                    const ctrlOffset = (x2 - x1) * 0.48;
                    const cx1 = x1 + ctrlOffset;
                    const cx2 = x2 - ctrlOffset;
                    const d = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;
                    const pt = cubicPoint(tPos, x1, y1, cx1, y1, cx2, y2, x2, y2);

                    return (
                      <g
                        key={`${corr.id}:${oldId}->${newId}`}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedCorrId(corr.id)}
                      >
                        <path
                          d={d}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={isSel ? 3 : 2}
                          strokeOpacity={selectedCorrId && !isSel ? 0.35 : 0.92}
                          strokeDasharray={isUnexp ? '5 4' : undefined}
                        />
                        <circle cx={x1} cy={y1} r={3.5} fill={stroke} />
                        <circle cx={x2} cy={y2} r={3.5} fill={stroke} />
                        {(corr.kind !== 'modified' || isSel) && (
                          <g transform={`translate(${pt.x}, ${pt.y})`}>
                            <rect
                              x={-pillW / 2}
                              y={-9}
                              width={pillW}
                              height={18}
                              rx={9}
                              fill="var(--bg-primary)"
                              stroke={stroke}
                              strokeWidth={1}
                            />
                            <text
                              textAnchor="middle"
                              y={3.5}
                              fill={stroke}
                              fontSize="9.5"
                              fontWeight="700"
                            >
                              {labelText}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  });
                });
              })}

              {/* Cross-File Arcs (.hpp <-> .cpp declaration_definition & type_usage) */}
              {layout.crossArcs.map((arc, idx) => {
                const x1 = arc.fromNode.x + arc.fromNode.w;
                const y1 = arc.fromNode.y + arc.fromNode.h / 2;
                const x2 = arc.toNode.x + arc.toNode.w;
                const y2 = arc.toNode.y + arc.toNode.h / 2;
                const bulge = 34 + (idx % 4) * 24;
                const cx = Math.max(x1, x2) + bulge;
                const d = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
                const color =
                  arc.kind === 'declaration_definition' ? '#39c5cf' : '#58a6ff';
                const isSel =
                  arc.sourceCorrId === selectedCorrId || arc.targetCorrId === selectedCorrId;

                return (
                  <g
                    key={arc.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedCorrId(arc.sourceCorrId)}
                  >
                    <path
                      d={d}
                      fill="none"
                      stroke={color}
                      strokeWidth={isSel ? 2.4 : 1.5}
                      strokeDasharray="4 3"
                      strokeOpacity={isSel ? 0.95 : 0.65}
                    />
                    <text
                      x={cx - 4}
                      y={(y1 + y2) / 2}
                      fill={color}
                      fontSize="9.5"
                      fontWeight="600"
                      textAnchor="start"
                    >
                      {arc.label}
                    </text>
                  </g>
                );
              })}

              {/* Entity Nodes */}
              {[...layout.leftNodes, ...layout.rightNodes].map((node) => {
                const isSel = node.correspondence.id === selectedCorrId;
                const accent = edgeColor(node.correspondence.kind, node.isUnexplained);
                const status =
                  reviewState.correspondenceStatus[node.correspondence.id] ?? 'pending';

                return (
                  <g
                    key={node.entity.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedCorrId(node.correspondence.id)}
                  >
                    <rect
                      width={node.w}
                      height={node.h}
                      rx={8}
                      fill={isSel ? 'var(--bg-tertiary)' : 'var(--bg-primary)'}
                      stroke={isSel ? accent : node.isUnexplained ? '#d29922' : 'var(--border-primary)'}
                      strokeWidth={isSel ? 2.2 : 1.2}
                      strokeDasharray={node.isUnexplained ? '4 3' : undefined}
                    />
                    <rect x={0} y={0} width={4} height={node.h} rx={2} fill={accent} />

                    <title>{node.entity.qualifiedName}</title>
                    <text
                      x={12}
                      y={21}
                      fill="var(--text-primary)"
                      fontSize="11.5"
                      fontFamily="var(--font-mono-stack)"
                      fontWeight="650"
                    >
                      {compactSymbolLabel(node.entity.qualifiedName, 30)}
                    </text>

                    <text
                      x={12}
                      y={39}
                      fill="var(--text-secondary)"
                      fontSize="10.5"
                    >
                      {node.entity.kind} · L{node.entity.startLine}–{node.entity.endLine}
                      {node.isUnexplained ? ' · ⚠ unexplained' : ''}
                    </text>

                    {status !== 'pending' && (
                      <circle
                        cx={node.w - 12}
                        cy={14}
                        r={4.5}
                        fill={status === 'approved' ? '#3fb950' : '#f85149'}
                      />
                    )}
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </section>

      {/* Selected Node Inspector */}
      {selectedCorr && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="rail-section-title" style={{ padding: 0 }}>
            <span>Selected Transform Inspector — Click any node or edge above to inspect</span>
          </div>
          <SymbolCard
            correspondence={selectedCorr}
            entities={session.entities}
            decisions={session.decisions}
            hasAgentMetadata={session.coverageAudit.hasAgentMetadata}
            status={reviewState.correspondenceStatus[selectedCorr.id] ?? 'pending'}
            comments={reviewState.comments.filter(
              (c) => c.targetType === 'correspondence' && c.targetId === selectedCorr.id
            )}
            defaultLayout={defaultCardLayout}
            canOpenFile={canOpenFile}
            onSetStatus={(st) => onSetCorrStatus(selectedCorr.id, st)}
            onAddComment={(body) =>
              onAddComment({
                targetType: 'correspondence',
                targetId: selectedCorr.id,
                targetLabel: selectedCorr.title,
                filePath: selectedCorr.primaryFilePath,
                body,
              })
            }
            onDeleteComment={onDeleteComment}
            onSelectDecision={onSelectDecisionInWorkspace}
            onJumpToCorrespondence={(targetId) => setSelectedCorrId(targetId)}
            onOpenFile={onOpenFile}
          />
        </section>
      )}
    </main>
  );
};

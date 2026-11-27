import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Check,
  ExternalLink,
  Eye,
  Flag,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  ApprovalStatus,
  Correspondence,
  DiffSession,
  ReviewState,
  UmlChangeKind,
  UmlEdge,
  UmlEdgeKind,
  UmlMember,
  UmlNode,
  UmlVisibility,
} from '../../core/types.js';
import { buildMergedFileView } from '../../core/merge-file-view.js';
import { computeUmlLayout, filterUmlGraph, type UmlLayoutResult } from '../uml-layout.js';
import { DiffLinesTable } from './DiffLinesTable.js';

export interface UmlSelection {
  nodeId: string;
  memberId?: string;
}

export interface UmlDiffViewProps {
  session: DiffSession;
  reviewState: ReviewState;
  bufferLines: number;
  onSetCorrespondencesStatus: (corrIds: string[], status: ApprovalStatus) => void;
  onOpenInWorkspace: (filePath: string) => void;
  initialDecisionId?: string;
  initialSelection?: UmlSelection | null;
  initialShowUnchangedPublic?: boolean;
}

export const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.8;
const ZOOM_STEP = 0.15;

export const UML_PAN_IGNORE_SELECTOR = '.uml-card, button, a, input, select, .uml-edge';

export function shouldIgnoreCanvasPanTarget(target: EventTarget | null): boolean {
  if (!target) return false;
  const element =
    typeof (target as { closest?: unknown }).closest === 'function'
      ? (target as Element)
      : (target as { parentElement?: Element | null }).parentElement ?? null;
  return Boolean(element?.closest?.(UML_PAN_IGNORE_SELECTOR));
}

export function canStartCanvasPan(button: number, target: EventTarget | null): boolean {
  // Middle mouse button ("mouse click 3", DOM button === 1) pans anywhere over the canvas,
  // including over cards and edges. Left mouse button (button === 0) pans on empty canvas only.
  if (button === 1) return true;
  if (button === 0) return !shouldIgnoreCanvasPanTarget(target);
  return false;
}

const EDGE_KINDS: readonly UmlEdgeKind[] = ['extends', 'implements', 'composition', 'dependency'];

type MarkerVariantSuffix = '' | '-added' | '-deleted' | '-active';

interface MarkerVariantDef {
  suffix: MarkerVariantSuffix;
  color: string;
}

const MARKER_VARIANTS: readonly MarkerVariantDef[] = [
  { suffix: '', color: 'var(--text-secondary)' },
  { suffix: '-added', color: 'var(--success)' },
  { suffix: '-deleted', color: 'var(--danger)' },
  { suffix: '-active', color: 'var(--accent)' },
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function visibilitySymbol(visibility: UmlVisibility): string {
  switch (visibility) {
    case 'public':
      return '+';
    case 'protected':
      return '#';
    case 'private':
      return '-';
  }
}

function nodeStatusBadge(changeKind: UmlNode['changeKind']): { label: string; className: string } {
  switch (changeKind) {
    case 'added':
      return { label: 'A', className: 'status-added' };
    case 'modified':
      return { label: 'M', className: 'status-modified' };
    case 'deleted':
      return { label: 'D', className: 'status-deleted' };
    case 'renamed':
      return { label: 'R', className: 'status-renamed' };
  }
}

function memberDiffBadge(changeKind: UmlChangeKind): { label: string; className: string } | null {
  switch (changeKind) {
    case 'added':
      return { label: '+', className: 'diff-added' };
    case 'deleted':
      return { label: '-', className: 'diff-deleted' };
    case 'renamed':
      return { label: 'rename', className: 'diff-renamed' };
    case 'signature_changed':
      return { label: 'sig', className: 'diff-sig' };
    case 'body_changed':
      return { label: 'body', className: 'diff-body' };
    case 'unchanged':
      return null;
  }
}

function formatMemberLabel(member: UmlMember): string {
  if (member.oldName) {
    return `${member.oldName} → ${member.name}`;
  }
  return member.signature || member.name;
}

function formatMemberTitle(member: UmlMember): string {
  const sig = member.signature || member.name;
  if (member.oldSignature && member.oldSignature !== sig) {
    return `${member.oldSignature} → ${sig}`;
  }
  if (member.oldName) {
    return `${member.oldName} → ${sig}`;
  }
  return sig;
}

/**
 * Filter correspondence IDs to existing, non-unchanged correspondences scoped to the active decision.
 */
export function resolveScopedCorrespondenceIds(
  corrIds: readonly string[],
  corrById: ReadonlyMap<string, Correspondence>,
  decisionId: string
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of corrIds) {
    if (seen.has(id)) continue;
    const corr = corrById.get(id);
    if (!corr || corr.kind === 'unchanged') continue;
    if (decisionId !== 'all' && !corr.decisionIds.includes(decisionId)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function computeReviewStatus(
  corrIds: readonly string[],
  correspondenceStatus: Readonly<Record<string, ApprovalStatus>>
): ApprovalStatus {
  if (corrIds.length === 0) return 'pending';
  const statuses = corrIds.map((id) => correspondenceStatus[id] ?? 'pending');
  if (statuses.some((s) => s === 'flagged')) return 'flagged';
  if (statuses.every((s) => s === 'approved')) return 'approved';
  return 'pending';
}

/**
 * Compute a UML node card's aggregate review status using only correspondences matching the active decision.
 */
export function computeNodeReviewStatus(
  nodeCorrIds: readonly string[],
  corrById: ReadonlyMap<string, Correspondence>,
  decisionId: string,
  correspondenceStatus: Readonly<Record<string, ApprovalStatus>>
): ApprovalStatus {
  return computeReviewStatus(
    resolveScopedCorrespondenceIds(nodeCorrIds, corrById, decisionId),
    correspondenceStatus
  );
}

function edgeVisualProps(
  edge: UmlEdge,
  isActive: boolean
): {
  color: string;
  suffix: MarkerVariantSuffix;
  dashArray?: string;
} {
  const dashArray =
    edge.kind === 'implements' ? '6 4' : edge.kind === 'dependency' ? '4 4' : undefined;

  if (edge.changeKind === 'added') {
    return { color: 'var(--success)', suffix: '-added', dashArray };
  }
  if (edge.changeKind === 'deleted') {
    return { color: 'var(--danger)', suffix: '-deleted', dashArray };
  }
  if (isActive) {
    return { color: 'var(--accent)', suffix: '-active', dashArray };
  }
  return { color: 'var(--text-secondary)', suffix: '', dashArray };
}

function renderMarkerShape(kind: UmlEdgeKind, color: string): React.ReactNode {
  switch (kind) {
    case 'extends':
    case 'implements':
      return (
        <path
          d="M 1 1 L 11 6 L 1 11 Z"
          fill="var(--bg-primary)"
          stroke={color}
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
      );
    case 'composition':
      return (
        <path
          d="M 1 6 L 7 2 L 13 6 L 7 10 Z"
          fill={color}
          stroke={color}
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
      );
    case 'dependency':
      return (
        <path
          d="M 2 2 L 11 6 L 2 10"
          fill="none"
          stroke={color}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
  }
}

function defaultSelectionForNodes(nodes: readonly { id: string; correspondenceIds: string[] }[]): UmlSelection | null {
  const preferred = nodes.find((n) => n.correspondenceIds.length > 0) ?? nodes[0];
  return preferred ? { nodeId: preferred.id } : null;
}

export const UmlDiffView: React.FC<UmlDiffViewProps> = ({
  session,
  reviewState,
  bufferLines,
  onSetCorrespondencesStatus,
  onOpenInWorkspace,
  initialDecisionId,
  initialSelection,
  initialShowUnchangedPublic,
}) => {
  const rawGraph = useMemo(
    () => session.umlGraph ?? { nodes: [], edges: [] },
    [session.umlGraph]
  );

  const [decisionId, setDecisionId] = useState<string>(initialDecisionId ?? 'all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showUnchangedPublic, setShowUnchangedPublic] = useState<boolean>(
    initialShowUnchangedPublic ?? false
  );
  const [expandedUnchangedNodes, setExpandedUnchangedNodes] = useState<Set<string>>(
    () => new Set()
  );
  const [previewOpen, setPreviewOpen] = useState<boolean>(true);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selection, setSelection] = useState<UmlSelection | null>(() =>
    initialSelection !== undefined ? initialSelection : defaultSelectionForNodes(rawGraph.nodes)
  );
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const viewStateRef = useRef({ zoom, pan });
  viewStateRef.current = { zoom, pan };

  const dragRef = useRef<{
    pointerId: number;
    button: number;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: boolean;
  } | null>(null);

  const prevSessionIdRef = useRef<string>(session.sessionId);
  const pendingFitRef = useRef<boolean>(false);

  const filteredGraph = useMemo(
    () =>
      filterUmlGraph(rawGraph, {
        decisionId,
        searchQuery,
        showUnchangedPublic,
        expandedUnchangedNodeIds: expandedUnchangedNodes,
      }),
    [decisionId, expandedUnchangedNodes, rawGraph, searchQuery, showUnchangedPublic]
  );

  const layout = useMemo(() => computeUmlLayout(filteredGraph), [filteredGraph]);

  const effectiveSelection = useMemo<UmlSelection | null>(() => {
    if (filteredGraph.nodes.length === 0) return null;
    if (selection === null) return null;
    const matchedNode = filteredGraph.nodes.find((n) => n.id === selection.nodeId);
    if (!matchedNode) {
      return defaultSelectionForNodes(filteredGraph.nodes);
    }
    if (selection.memberId) {
      const hasMember = [...matchedNode.visibleFields, ...matchedNode.visibleMethods].some(
        (m) => m.id === selection.memberId
      );
      if (!hasMember) {
        return { nodeId: matchedNode.id };
      }
    }
    return selection;
  }, [filteredGraph.nodes, selection]);

  const effectiveSelectedEdgeId = useMemo(() => {
    if (!selectedEdgeId) return null;
    return filteredGraph.edges.some((e) => e.id === selectedEdgeId) ? selectedEdgeId : null;
  }, [filteredGraph.edges, selectedEdgeId]);

  const selectedNode = useMemo(
    () =>
      effectiveSelection
        ? filteredGraph.nodes.find((n) => n.id === effectiveSelection.nodeId) ?? null
        : null,
    [effectiveSelection, filteredGraph.nodes]
  );

  const selectedMember = useMemo(() => {
    if (!selectedNode || !effectiveSelection?.memberId) return null;
    return (
      [...selectedNode.visibleFields, ...selectedNode.visibleMethods].find(
        (m) => m.id === effectiveSelection.memberId
      ) ?? null
    );
  }, [effectiveSelection, selectedNode]);

  const selectedEdgeEndpoints = useMemo(() => {
    if (!effectiveSelectedEdgeId) return null;
    const edge = filteredGraph.edges.find((e) => e.id === effectiveSelectedEdgeId);
    if (!edge) return null;
    return new Set([edge.fromNodeId, edge.toNodeId]);
  }, [effectiveSelectedEdgeId, filteredGraph.edges]);

  const corrById = useMemo(() => {
    const map = new Map<string, Correspondence>();
    for (const c of session.correspondences) {
      map.set(c.id, c);
    }
    return map;
  }, [session.correspondences]);

  const previewCorrIds = useMemo(() => {
    if (!selectedNode) return [];
    const sourceIds = selectedMember ? selectedMember.correspondenceIds : selectedNode.correspondenceIds;
    return resolveScopedCorrespondenceIds(sourceIds, corrById, decisionId);
  }, [corrById, decisionId, selectedMember, selectedNode]);

  const previewCorrs = useMemo(
    () =>
      previewCorrIds
        .map((id) => corrById.get(id))
        .filter((c): c is Correspondence => c !== undefined && c.kind !== 'unchanged'),
    [corrById, previewCorrIds]
  );

  const previewMergedFiles = useMemo(() => {
    if (previewCorrs.length === 0) return [];
    const byFile = new Map<string, Correspondence[]>();
    for (const corr of previewCorrs) {
      const fp = corr.primaryFilePath;
      const list = byFile.get(fp) ?? [];
      list.push(corr);
      byFile.set(fp, list);
    }

    const ordered: Array<{ filePath: string; correspondences: Correspondence[] }> = [];
    for (const f of session.files) {
      const list = byFile.get(f.path);
      if (list && list.length > 0) {
        ordered.push({ filePath: f.path, correspondences: list });
        byFile.delete(f.path);
      }
    }
    for (const [fp, list] of byFile.entries()) {
      ordered.push({ filePath: fp, correspondences: list });
    }

    return ordered.map(({ filePath, correspondences }) => {
      const fileStatus = session.files.find((f) => f.path === filePath)?.status;
      const merged = buildMergedFileView(
        filePath,
        correspondences,
        session.entities,
        session.fileContexts?.[filePath],
        bufferLines
      );
      let added = 0;
      let deleted = 0;
      for (const c of correspondences) {
        added += c.lineDelta.added;
        deleted += c.lineDelta.deleted;
      }
      return { filePath, fileStatus, correspondences, merged, added, deleted };
    });
  }, [bufferLines, previewCorrs, session.entities, session.fileContexts, session.files]);

  const fitToViewport = useCallback(
    (targetLayout: UmlLayoutResult = layout, maxAutoZoom = 1.15) => {
      if (targetLayout.width <= 0 || targetLayout.height <= 0 || !viewportRef.current) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      const rect = viewportRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      const pad = 24;
      const availW = Math.max(100, rect.width - pad * 2);
      const availH = Math.max(100, rect.height - pad * 2);
      const rawFit = Math.min(availW / targetLayout.width, availH / targetLayout.height, maxAutoZoom);
      const nextZoom = Number(clamp(rawFit, MIN_ZOOM, MAX_ZOOM).toFixed(2));
      const nextX = Math.round((rect.width - targetLayout.width * nextZoom) / 2);
      const nextY = Math.round((rect.height - targetLayout.height * nextZoom) / 2);
      setZoom(nextZoom);
      setPan({ x: nextX, y: nextY });
    },
    [layout]
  );

  // Reset per-session filters & selection when switching baselines/sessions
  useEffect(() => {
    if (prevSessionIdRef.current !== session.sessionId) {
      prevSessionIdRef.current = session.sessionId;
      setDecisionId(initialDecisionId ?? 'all');
      setSearchQuery('');
      setExpandedUnchangedNodes(new Set());
      setSelectedEdgeId(null);
      setSelection(defaultSelectionForNodes(rawGraph.nodes));
      pendingFitRef.current = rawGraph.nodes.length > 0;
    }
  }, [initialDecisionId, rawGraph.nodes, session.sessionId]);

  // Execute deferred session-switch auto-fit once filters reset and viewport mounts
  useEffect(() => {
    if (!pendingFitRef.current) return;
    if (
      decisionId !== (initialDecisionId ?? 'all') ||
      searchQuery !== '' ||
      expandedUnchangedNodes.size > 0
    ) {
      return;
    }
    if (!viewportRef.current || layout.width <= 0 || layout.height <= 0) {
      return;
    }
    pendingFitRef.current = false;
    fitToViewport(layout, 1);
  }, [
    decisionId,
    expandedUnchangedNodes,
    fitToViewport,
    initialDecisionId,
    layout,
    searchQuery,
    session.sessionId,
  ]);

  // Initial auto-fit on client mount if diagram overflows viewport
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vp = viewportRef.current;
    if (!vp || layout.width <= 0 || layout.height <= 0) return;
    const rect = vp.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && (layout.width > rect.width || layout.height > rect.height)) {
      fitToViewport(layout, 1);
    }
    // Run only once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const zoomAtPoint = useCallback((nextZoomRaw: number, anchorX: number, anchorY: number) => {
    const { zoom: curZoom, pan: curPan } = viewStateRef.current;
    const nextZoom = Number(clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM).toFixed(2));
    if (nextZoom === curZoom) return;
    const worldX = (anchorX - curPan.x) / curZoom;
    const worldY = (anchorY - curPan.y) / curZoom;
    setZoom(nextZoom);
    setPan({
      x: Math.round(anchorX - worldX * nextZoom),
      y: Math.round(anchorY - worldY * nextZoom),
    });
  }, []);

  const handleStepZoom = useCallback(
    (delta: number) => {
      const vp = viewportRef.current;
      if (!vp) {
        setZoom((z) => Number(clamp(z + delta, MIN_ZOOM, MAX_ZOOM).toFixed(2)));
        return;
      }
      const rect = vp.getBoundingClientRect();
      zoomAtPoint(viewStateRef.current.zoom + delta, rect.width / 2, rect.height / 2);
    },
    [zoomAtPoint]
  );

  // Non-passive wheel zoom listener (handles Ctrl+wheel trackpad pinch and mouse wheel)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vp = viewportRef.current;
    if (!vp) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const anchorX = e.clientX - rect.left;
      const anchorY = e.clientY - rect.top;
      const sensitivity = e.ctrlKey || e.metaKey ? 0.008 : 0.0018;
      const factor = Math.exp(-e.deltaY * sensitivity);
      zoomAtPoint(viewStateRef.current.zoom * factor, anchorX, anchorY);
    };

    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      vp.removeEventListener('wheel', onWheel);
    };
  }, [zoomAtPoint, rawGraph.nodes.length, filteredGraph.nodes.length]);

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canStartCanvasPan(e.button, e.target)) {
      return;
    }
    if (e.button === 1) {
      e.preventDefault();
    }
    dragRef.current = {
      pointerId: e.pointerId,
      button: e.button,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      moved: false,
    };
    setIsPanning(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      drag.moved = true;
    }
    setPan({
      x: drag.origPanX + dx,
      y: drag.origPanY + dy,
    });
  };

  const finishPan = (e: React.PointerEvent<HTMLDivElement>, allowDeselect: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const wasMoved = drag.moved;
    const wasPrimaryButton = drag.button === 0;
    dragRef.current = null;
    setIsPanning(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (allowDeselect && wasPrimaryButton && !wasMoved) {
      setSelection(null);
      setSelectedEdgeId(null);
    }
  };

  const handleSelectNodeHeader = (nodeId: string) => {
    setSelectedEdgeId(null);
    setSelection({ nodeId });
    setPreviewOpen(true);
  };

  const handleSelectMemberRow = (nodeId: string, memberId: string) => {
    setSelectedEdgeId(null);
    setSelection({ nodeId, memberId });
    setPreviewOpen(true);
  };

  const handleSelectEdge = (edge: UmlEdge) => {
    setSelectedEdgeId(edge.id);
    setSelection({ nodeId: edge.fromNodeId });
    setPreviewOpen(true);
  };

  const handleExpandNodeUnchanged = (nodeId: string) => {
    setExpandedUnchangedNodes((prev) => {
      if (prev.has(nodeId)) return prev;
      const next = new Set(prev);
      next.add(nodeId);
      return next;
    });
  };

  const handleResetFilters = () => {
    setDecisionId('all');
    setSearchQuery('');
    setSelectedEdgeId(null);
    setSelection(defaultSelectionForNodes(rawGraph.nodes));
  };

  if (rawGraph.nodes.length === 0) {
    return (
      <main className="uml-view">
        <div className="empty-state" style={{ flex: 1 }}>
          <Boxes size={28} />
          <strong>No changes detected</strong>
          <div>
            {session.files.length === 0
              ? 'Working tree matches the selected baseline.'
              : 'No changed code classes or functions to diagram — non-code files are omitted from UML Diff.'}
          </div>
        </div>
      </main>
    );
  }

  const previewReviewStatus = computeReviewStatus(
    previewCorrIds,
    reviewState.correspondenceStatus
  );
  const primaryPreviewFile =
    previewMergedFiles[0]?.filePath ??
    selectedMember?.filePaths[0] ??
    selectedNode?.filePaths[0] ??
    null;

  const hasGraphSelection = effectiveSelectedEdgeId !== null || selectedNode !== null;

  return (
    <main className="uml-view">
      {/* ==================== UML TOOLBAR ==================== */}
      <div className="uml-toolbar">
        <div className="uml-toolbar-left">
          {session.decisions.length > 0 && (
            <select
              className="baseline-select uml-decision-select"
              value={decisionId}
              onChange={(e) => setDecisionId(e.target.value)}
              aria-label="Filter UML nodes by agent decision"
            >
              <option value="all">All Decisions ({session.decisions.length})</option>
              {session.decisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          )}

          <div className="uml-search-wrap">
            <Search size={13} className="uml-search-icon" />
            <input
              type="text"
              className="uml-search-input"
              placeholder="Filter classes, files, members…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Filter classes, files, or members"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                className="uml-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear UML filter"
                title="Clear filter"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <button
            type="button"
            className={`chip ${showUnchangedPublic ? 'active' : ''}`}
            aria-pressed={showUnchangedPublic}
            onClick={() => setShowUnchangedPublic((v) => !v)}
            title="Show unchanged public fields and methods inside changed classes"
          >
            <Eye size={12} />
            <span>Show unchanged public</span>
          </button>
        </div>

        <div className="uml-toolbar-right">
          <div className="uml-zoom-controls">
            <button
              type="button"
              className="icon-btn"
              onClick={() => handleStepZoom(-ZOOM_STEP)}
              disabled={zoom <= MIN_ZOOM}
              aria-label="Zoom out"
              title="Zoom out"
            >
              <ZoomOut size={13} />
            </button>
            <span className="uml-zoom-readout">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => handleStepZoom(ZOOM_STEP)}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Zoom in"
              title="Zoom in"
            >
              <ZoomIn size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => fitToViewport(layout)}
              title="Fit diagram to viewport"
            >
              <Maximize2 size={12} />
              <span>Fit</span>
            </button>
          </div>

          <button
            type="button"
            className={`icon-btn ${previewOpen ? 'active-comment' : ''}`}
            aria-pressed={previewOpen}
            onClick={() => setPreviewOpen((v) => !v)}
            title={previewOpen ? 'Hide side diff preview' : 'Show side diff preview'}
          >
            {previewOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
            <span>{previewOpen ? 'Hide Preview' : 'Show Preview'}</span>
          </button>
        </div>
      </div>

      {/* ==================== COMPACT LEGEND ==================== */}
      <div className="uml-legend-bar">
        <div className="uml-legend-group">
          <span className="uml-legend-item">
            <svg width="24" height="10" aria-hidden="true">
              <line x1="0" y1="5" x2="17" y2="5" stroke="var(--text-secondary)" strokeWidth="1.4" />
              <path d="M 17 1.5 L 23 5 L 17 8.5 Z" fill="var(--bg-secondary)" stroke="var(--text-secondary)" strokeWidth="1.2" />
            </svg>
            <span>extends</span>
          </span>
          <span className="uml-legend-item">
            <svg width="24" height="10" aria-hidden="true">
              <line x1="0" y1="5" x2="17" y2="5" stroke="var(--text-secondary)" strokeWidth="1.4" strokeDasharray="3 2" />
              <path d="M 17 1.5 L 23 5 L 17 8.5 Z" fill="var(--bg-secondary)" stroke="var(--text-secondary)" strokeWidth="1.2" />
            </svg>
            <span>implements</span>
          </span>
          <span className="uml-legend-item">
            <svg width="24" height="10" aria-hidden="true">
              <path d="M 1 5 L 5.5 2 L 10 5 L 5.5 8 Z" fill="var(--text-secondary)" />
              <line x1="10" y1="5" x2="23" y2="5" stroke="var(--text-secondary)" strokeWidth="1.4" />
            </svg>
            <span>composition</span>
          </span>
          <span className="uml-legend-item">
            <svg width="24" height="10" aria-hidden="true">
              <line x1="0" y1="5" x2="21" y2="5" stroke="var(--text-secondary)" strokeWidth="1.4" strokeDasharray="3 2" />
              <path d="M 16 2 L 22 5 L 16 8" fill="none" stroke="var(--text-secondary)" strokeWidth="1.4" />
            </svg>
            <span>dependency</span>
          </span>
        </div>

        <div className="uml-legend-group">
          <span className="uml-diff-pill diff-added">+</span>
          <span className="uml-diff-pill diff-deleted">-</span>
          <span className="uml-diff-pill diff-renamed">rename</span>
          <span className="uml-diff-pill diff-sig">sig</span>
          <span className="uml-diff-pill diff-body">body</span>
        </div>
      </div>

      {/* ==================== SPLIT STAGE + PREVIEW ==================== */}
      <div className="uml-body">
        {filteredGraph.nodes.length === 0 ? (
          <div className="uml-canvas-viewport uml-canvas-empty">
            <div className="empty-state">
              <Search size={24} />
              <strong>No UML nodes match the current filter.</strong>
              <button type="button" className="icon-btn primary" onClick={handleResetFilters}>
                Reset Filters
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={viewportRef}
            className={`uml-canvas-viewport ${isPanning ? 'is-panning' : ''}`}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
              }
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
              }
            }}
            onPointerDown={handleViewportPointerDown}
            onPointerMove={handleViewportPointerMove}
            onPointerUp={(e) => finishPan(e, true)}
            onPointerCancel={(e) => finishPan(e, false)}
          >
            <div
              className="uml-canvas-transform"
              style={{
                width: layout.width,
                height: layout.height,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: '0 0',
              }}
            >
              {/* SVG Edges Layer */}
              <svg
                className="uml-edges-svg"
                width={layout.width}
                height={layout.height}
                viewBox={`0 0 ${layout.width} ${layout.height}`}
              >
                <defs>
                  {EDGE_KINDS.map((kind) =>
                    MARKER_VARIANTS.map((variant) => {
                      const markerId = `uml-arrow-${kind}${variant.suffix}`;
                      const isComposition = kind === 'composition';
                      return (
                        <marker
                          key={markerId}
                          id={markerId}
                          viewBox={isComposition ? '0 0 14 12' : '0 0 12 12'}
                          refX={isComposition ? 1 : 11}
                          refY={6}
                          markerWidth={isComposition ? 13 : 11}
                          markerHeight={11}
                          orient="auto"
                          markerUnits="userSpaceOnUse"
                        >
                          {renderMarkerShape(kind, variant.color)}
                        </marker>
                      );
                    })
                  )}
                </defs>

                {layout.edges.map((laidEdge) => {
                  const { edge } = laidEdge;
                  const isConnectedToNode =
                    selectedNode !== null &&
                    (edge.fromNodeId === selectedNode.id || edge.toNodeId === selectedNode.id);
                  const isActive =
                    effectiveSelectedEdgeId !== null
                      ? edge.id === effectiveSelectedEdgeId
                      : isConnectedToNode;
                  const isDimmed = hasGraphSelection && !isActive;
                  const visual = edgeVisualProps(edge, isActive);
                  const markerId = `url(#uml-arrow-${edge.kind}${visual.suffix})`;

                  const edgeClasses = [
                    'uml-edge',
                    `edge-${edge.kind}`,
                    `edge-change-${edge.changeKind}`,
                    isActive ? 'active' : '',
                    isDimmed ? 'dimmed' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  const edgeTitle = `${edge.kind}${
                    edge.changeKind !== 'unchanged' ? ` (${edge.changeKind})` : ''
                  }${edge.label ? `: ${edge.label}` : ''}`;

                  return (
                    <g
                      key={edge.id}
                      className={edgeClasses}
                      role="button"
                      tabIndex={0}
                      aria-label={edgeTitle}
                      opacity={isDimmed ? 0.2 : 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectEdge(edge);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          handleSelectEdge(edge);
                        }
                      }}
                    >
                      <title>{edgeTitle}</title>
                      <path
                        d={laidEdge.pathD}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                        className="uml-edge-hit"
                      />
                      <path
                        d={laidEdge.pathD}
                        fill="none"
                        stroke={visual.color}
                        strokeWidth={isActive ? 2.4 : 1.6}
                        strokeDasharray={visual.dashArray}
                        strokeLinecap="round"
                        markerStart={edge.kind === 'composition' ? markerId : undefined}
                        markerEnd={edge.kind !== 'composition' ? markerId : undefined}
                      />
                      {edge.label && (
                        <g transform={`translate(${laidEdge.labelX}, ${laidEdge.labelY})`}>
                          <rect
                            x={-Math.min(72, edge.label.length * 3.5 + 8)}
                            y={-9}
                            width={Math.min(144, edge.label.length * 7 + 16)}
                            height={18}
                            rx={4}
                            fill="var(--bg-secondary)"
                            stroke={visual.color}
                            strokeWidth={0.8}
                          />
                          <text
                            x={0}
                            y={3.5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={600}
                            fill={visual.color}
                          >
                            {edge.label}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* HTML Class Cards Layer */}
              <div className="uml-cards-layer">
                {layout.nodes.map((item) => {
                  const { node } = item;
                  const isNodeSelected = effectiveSelection?.nodeId === node.id;
                  const isEdgeEndpoint = selectedEdgeEndpoints?.has(node.id) ?? false;
                  const nodeReviewStatus = computeNodeReviewStatus(
                    node.correspondenceIds,
                    corrById,
                    decisionId,
                    reviewState.correspondenceStatus
                  );
                  const isUnexplained =
                    session.coverageAudit.hasAgentMetadata && node.unexplainedCount > 0;
                  const statusBadge = nodeStatusBadge(node.changeKind);

                  const cardClasses = [
                    'uml-card',
                    isNodeSelected ? 'selected' : '',
                    !isNodeSelected && isEdgeEndpoint ? 'edge-linked' : '',
                    `change-${node.changeKind}`,
                    isUnexplained && nodeReviewStatus === 'pending' ? 'unexplained' : '',
                    nodeReviewStatus === 'approved' ? 'approved' : '',
                    nodeReviewStatus === 'flagged' ? 'flagged' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  const subtitleText =
                    node.namespace && node.kind !== 'file'
                      ? `${node.namespace} · ${node.filePaths.join(', ')}`
                      : node.namespace || node.filePaths.join(', ');

                  const renderMemberRow = (member: UmlMember) => {
                    const isMemberSelected =
                      isNodeSelected && effectiveSelection?.memberId === member.id;
                    const diffBadge = memberDiffBadge(member.changeKind);
                    const rowClasses = [
                      'uml-member-row',
                      isMemberSelected ? 'selected' : '',
                      member.changeKind === 'unchanged' ? 'unchanged' : `change-${member.changeKind}`,
                    ]
                      .filter(Boolean)
                      .join(' ');

                    return (
                      <button
                        key={member.id}
                        type="button"
                        className={rowClasses}
                        title={formatMemberTitle(member)}
                        aria-pressed={isMemberSelected}
                        onClick={() => handleSelectMemberRow(node.id, member.id)}
                      >
                        <span className="uml-member-vis" aria-hidden="true">
                          {visibilitySymbol(member.visibility)}
                        </span>
                        <span className="uml-member-label">{formatMemberLabel(member)}</span>
                        {diffBadge && (
                          <span className={`uml-diff-pill ${diffBadge.className}`}>
                            {diffBadge.label}
                          </span>
                        )}
                      </button>
                    );
                  };

                  return (
                    <article
                      key={node.id}
                      className={cardClasses}
                      style={{
                        left: item.x,
                        top: item.y,
                        width: item.width,
                      }}
                    >
                      <button
                        type="button"
                        className="uml-card-head"
                        aria-pressed={isNodeSelected && !effectiveSelection?.memberId}
                        onClick={() => handleSelectNodeHeader(node.id)}
                      >
                        <div className="uml-card-head-top">
                          <span className="uml-stereotype">«{node.kind}»</span>
                          <div className="uml-card-head-badges">
                            {isUnexplained && (
                              <span
                                className="uml-unexplained-icon"
                                title={`${node.unexplainedCount} unexplained change${
                                  node.unexplainedCount === 1 ? '' : 's'
                                }`}
                                aria-label="Contains unexplained changes"
                              >
                                <AlertTriangle size={12} />
                              </span>
                            )}
                            <span
                              className={`uml-status-badge ${statusBadge.className}`}
                              title={`Node ${node.changeKind}`}
                            >
                              {statusBadge.label}
                            </span>
                          </div>
                        </div>

                        <div className="uml-card-title" title={node.qualifiedName}>
                          {node.oldName ? `${node.oldName} → ${node.name}` : node.name}
                        </div>

                        {subtitleText && (
                          <div className="uml-card-subtitle" title={subtitleText}>
                            {subtitleText}
                          </div>
                        )}
                      </button>

                      {node.visibleFields.length > 0 && (
                        <div className="uml-compartment uml-compartment-fields">
                          {node.visibleFields.map(renderMemberRow)}
                        </div>
                      )}

                      {node.visibleMethods.length > 0 && (
                        <div className="uml-compartment uml-compartment-methods">
                          {node.visibleMethods.map(renderMemberRow)}
                        </div>
                      )}

                      {node.hiddenUnchangedPublicCount > 0 && (
                        <button
                          type="button"
                          className="uml-card-footer-btn"
                          onClick={() => handleExpandNodeUnchanged(node.id)}
                          title="Reveal unchanged public members on this node"
                        >
                          + {node.hiddenUnchangedPublicCount} unchanged public
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ==================== SIDE DIFF PREVIEW PANE ==================== */}
        {previewOpen && (
          <aside className="uml-preview-pane" aria-label="UML Diff Preview">
            {selectedNode ? (
              <>
                <div className="uml-preview-head">
                  <div className="uml-preview-title-block">
                    <div className="uml-preview-title-row">
                      <span className="uml-stereotype">«{selectedNode.kind}»</span>
                      <span className="uml-preview-title">
                        {selectedNode.oldName
                          ? `${selectedNode.oldName} → ${selectedNode.name}`
                          : selectedNode.name}
                      </span>
                    </div>

                    {selectedMember ? (
                      <div className="uml-preview-member-bar">
                        <code className="uml-preview-member-sig" title={formatMemberTitle(selectedMember)}>
                          {visibilitySymbol(selectedMember.visibility)} {formatMemberTitle(selectedMember)}
                        </code>
                        <button
                          type="button"
                          className="uml-show-full-node-btn"
                          onClick={() => setSelection({ nodeId: selectedNode.id })}
                        >
                          Show full node
                        </button>
                      </div>
                    ) : (
                      <div className="uml-preview-files-summary">
                        {selectedNode.filePaths.join(' · ')}
                      </div>
                    )}
                  </div>

                  <div className="uml-preview-actions">
                    <button
                      type="button"
                      className={`icon-btn ${
                        previewReviewStatus === 'approved' ? 'active-approved' : ''
                      }`}
                      disabled={previewCorrIds.length === 0}
                      onClick={() =>
                        onSetCorrespondencesStatus(
                          previewCorrIds,
                          previewReviewStatus === 'approved' ? 'pending' : 'approved'
                        )
                      }
                      title="Approve changes shown in preview"
                    >
                      <Check size={13} />
                      <span>Approve</span>
                    </button>

                    <button
                      type="button"
                      className={`icon-btn ${
                        previewReviewStatus === 'flagged' ? 'active-flagged' : ''
                      }`}
                      disabled={previewCorrIds.length === 0}
                      onClick={() =>
                        onSetCorrespondencesStatus(
                          previewCorrIds,
                          previewReviewStatus === 'flagged' ? 'pending' : 'flagged'
                        )
                      }
                      title="Flag changes shown in preview"
                    >
                      <Flag size={13} />
                      <span>Flag</span>
                    </button>

                    {primaryPreviewFile && (
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => onOpenInWorkspace(primaryPreviewFile)}
                        title={`Open ${primaryPreviewFile} in Workspace`}
                      >
                        <ExternalLink size={12} />
                        <span>Open in Workspace</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="icon-btn uml-preview-close-btn"
                      onClick={() => setPreviewOpen(false)}
                      aria-label="Close diff preview"
                      title="Close diff preview"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>

                <div className="uml-preview-body">
                  {previewMergedFiles.length === 0 ? (
                    <div className="uml-preview-empty">
                      <strong>No diff hunks for this selection</strong>
                      {selectedMember ? (
                        <>
                          <p>
                            <code>{selectedMember.name}</code>{' '}
                            {selectedMember.changeKind === 'unchanged'
                              ? 'is unchanged in this diff, so there are no changed lines to display.'
                              : 'has no diff hunks for the current filter.'}
                          </p>
                          {selectedMember.lineRange && (
                            <div className="uml-preview-location">
                              {selectedMember.lineRange.filePath}:L
                              {selectedMember.lineRange.startLine}–{selectedMember.lineRange.endLine}
                            </div>
                          )}
                          <button
                            type="button"
                            className="icon-btn primary"
                            onClick={() => setSelection({ nodeId: selectedNode.id })}
                          >
                            Show full node
                          </button>
                        </>
                      ) : (
                        <p>This UML node has no line-level correspondence diffs attached.</p>
                      )}
                    </div>
                  ) : (
                    previewMergedFiles.map((fileEntry) => (
                      <section key={fileEntry.filePath} className="uml-preview-file">
                        <div className="uml-preview-file-head">
                          <span className="uml-preview-file-path" title={fileEntry.filePath}>
                            {fileEntry.filePath}
                          </span>
                          <div className="uml-preview-file-meta">
                            <span className="delta-add">+{fileEntry.added}</span>
                            <span className="delta-del">-{fileEntry.deleted}</span>
                            <button
                              type="button"
                              className="file-link-btn"
                              onClick={() => onOpenInWorkspace(fileEntry.filePath)}
                              title={`Open ${fileEntry.filePath} in Workspace`}
                            >
                              <ExternalLink size={10} />
                              <span>Workspace</span>
                            </button>
                          </div>
                        </div>

                        <DiffLinesTable
                          rows={fileEntry.merged.rows}
                          layout="unified"
                          fileStatus={fileEntry.fileStatus}
                          entities={session.entities}
                          hasAgentMetadata={session.coverageAudit.hasAgentMetadata}
                        />
                      </section>
                    ))
                  )}
                </div>
              </>
            ) : (
              <div className="uml-preview-empty" style={{ flex: 1 }}>
                <div className="uml-preview-empty-top">
                  <button
                    type="button"
                    className="icon-btn uml-preview-close-btn"
                    onClick={() => setPreviewOpen(false)}
                    aria-label="Close diff preview"
                    title="Close diff preview"
                  >
                    <X size={13} />
                  </button>
                </div>
                <Boxes size={22} />
                <strong>Select a class, member, or edge</strong>
                <p>Click any node header, member row, or relationship arrow to inspect its diff.</p>
              </div>
            )}
          </aside>
        )}
      </div>
    </main>
  );
};

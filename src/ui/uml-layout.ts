import dagre from '@dagrejs/dagre';
import type { UmlEdge, UmlGraph, UmlMember, UmlNode, UmlVisibility } from '../core/types.js';

export interface UmlFilterOptions {
  decisionId: string; // 'all' or specific decision ID
  searchQuery: string;
  showUnchangedPublic: boolean;
  expandedUnchangedNodeIds?: ReadonlySet<string>;
}

export interface FilteredUmlNode extends UmlNode {
  visibleFields: UmlMember[];
  visibleMethods: UmlMember[];
  hiddenUnchangedPublicCount: number;
}

export interface FilteredUmlGraph {
  nodes: FilteredUmlNode[];
  edges: UmlEdge[];
}

export interface LaidOutUmlNode {
  node: FilteredUmlNode;
  x: number; // top-left X
  y: number; // top-left Y
  width: number;
  height: number;
}

export interface LaidOutUmlEdge {
  edge: UmlEdge;
  pathD: string;
  labelX: number;
  labelY: number;
}

export interface UmlLayoutResult {
  nodes: LaidOutUmlNode[];
  edges: LaidOutUmlEdge[];
  width: number;
  height: number;
}

const GRAPH_MARGIN_X = 36;
const GRAPH_MARGIN_Y = 36;
const MIN_CARD_WIDTH = 260;
const MAX_CARD_WIDTH = 340;
const CHAR_WIDTH_PX = 7.2;
const CARD_HORIZONTAL_PADDING = 52;
const HEADER_HEIGHT = 52;
const SUBTITLE_EXTRA_HEIGHT = 16;
const COMPARTMENT_PADDING = 10;
const MEMBER_ROW_HEIGHT = 24;
const FOOTER_PILL_HEIGHT = 28;
const MIN_CARD_HEIGHT = 64;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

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

function matchesSearchQuery(node: UmlNode, normalizedQuery: string): boolean {
  if (normalizedQuery.length === 0) {
    return true;
  }

  const candidates: Array<string | undefined> = [
    node.name,
    node.oldName,
    node.qualifiedName,
    node.namespace,
    ...node.filePaths,
  ];

  for (const member of [...node.fields, ...node.methods]) {
    candidates.push(member.name, member.oldName, member.signature);
  }

  return candidates.some(
    (value) => value !== undefined && value.toLowerCase().includes(normalizedQuery)
  );
}

function selectVisibleMembers(
  members: UmlMember[],
  decisionId: string,
  hasMatchingChangedMember: boolean,
  showUnchangedPublic: boolean
): UmlMember[] {
  return members.filter((member) => {
    if (member.changeKind === 'unchanged') {
      return showUnchangedPublic && member.visibility === 'public';
    }
    if (decisionId === 'all' || !hasMatchingChangedMember) {
      return true;
    }
    return member.decisionIds.includes(decisionId);
  });
}

function toFilteredNode(node: UmlNode, options: UmlFilterOptions): FilteredUmlNode {
  const showUnchanged =
    options.showUnchangedPublic ||
    (options.expandedUnchangedNodeIds?.has(node.id) ?? false);

  const allMembers = [...node.fields, ...node.methods];
  const hasMatchingChangedMember =
    options.decisionId !== 'all' &&
    allMembers.some(
      (member) =>
        member.changeKind !== 'unchanged' &&
        member.decisionIds.includes(options.decisionId)
    );

  const visibleFields = selectVisibleMembers(
    node.fields,
    options.decisionId,
    hasMatchingChangedMember,
    showUnchanged
  );
  const visibleMethods = selectVisibleMembers(
    node.methods,
    options.decisionId,
    hasMatchingChangedMember,
    showUnchanged
  );

  const unchangedPublicTotal = allMembers.filter(
    (member) => member.changeKind === 'unchanged' && member.visibility === 'public'
  ).length;

  return {
    ...node,
    visibleFields,
    visibleMethods,
    hiddenUnchangedPublicCount: showUnchanged ? 0 : unchangedPublicTotal,
  };
}

/**
 * Filter a UmlGraph by decision ID, search query, and unchanged-public visibility.
 * Drops edges whose source or target node was filtered out.
 */
export function filterUmlGraph(
  graph: UmlGraph,
  options: UmlFilterOptions
): FilteredUmlGraph {
  const normalizedQuery = options.searchQuery.trim().toLowerCase();

  const filteredNodes: FilteredUmlNode[] = [];
  const keptNodeIds = new Set<string>();

  for (const node of graph.nodes) {
    if (options.decisionId !== 'all' && !node.decisionIds.includes(options.decisionId)) {
      continue;
    }
    if (!matchesSearchQuery(node, normalizedQuery)) {
      continue;
    }
    keptNodeIds.add(node.id);
    filteredNodes.push(toFilteredNode(node, options));
  }

  const filteredEdges = graph.edges.filter(
    (edge) => keptNodeIds.has(edge.fromNodeId) && keptNodeIds.has(edge.toNodeId)
  );

  return {
    nodes: filteredNodes,
    edges: filteredEdges,
  };
}

function estimateCardSize(node: FilteredUmlNode): { width: number; height: number } {
  const headerLines = [
    node.oldName ? `${node.oldName} -> ${node.name}` : node.name,
    node.namespace ?? '',
    `<<${node.kind}>>`,
  ];
  const memberLines = [...node.visibleFields, ...node.visibleMethods].map(
    (member) => `${visibilitySymbol(member.visibility)} ${member.signature || member.name}`
  );

  let maxChars = 0;
  for (const line of [...headerLines, ...memberLines]) {
    if (line.length > maxChars) {
      maxChars = line.length;
    }
  }

  const width = clamp(
    Math.ceil(maxChars * CHAR_WIDTH_PX + CARD_HORIZONTAL_PADDING),
    MIN_CARD_WIDTH,
    MAX_CARD_WIDTH
  );

  const hasSubtitle = Boolean(node.namespace || node.filePaths.length > 0);
  const headerHeight = HEADER_HEIGHT + (hasSubtitle ? SUBTITLE_EXTRA_HEIGHT : 0);
  const fieldsHeight =
    node.visibleFields.length > 0
      ? node.visibleFields.length * MEMBER_ROW_HEIGHT + COMPARTMENT_PADDING
      : 0;
  const methodsHeight =
    node.visibleMethods.length > 0
      ? node.visibleMethods.length * MEMBER_ROW_HEIGHT + COMPARTMENT_PADDING
      : 0;
  const footerHeight = node.hiddenUnchangedPublicCount > 0 ? FOOTER_PILL_HEIGHT : 0;

  const height = Math.max(
    MIN_CARD_HEIGHT,
    headerHeight + fieldsHeight + methodsHeight + footerHeight
  );

  return { width, height };
}

function fmtCoord(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function buildEdgePath(points: ReadonlyArray<{ x: number; y: number }>): string {
  const first = points[0];
  if (!first) {
    return 'M 0 0';
  }
  if (points.length === 1) {
    return `M ${fmtCoord(first.x)} ${fmtCoord(first.y)}`;
  }
  if (points.length === 2) {
    const second = points[1]!;
    return `M ${fmtCoord(first.x)} ${fmtCoord(first.y)} L ${fmtCoord(second.x)} ${fmtCoord(second.y)}`;
  }

  const segments: string[] = [`M ${fmtCoord(first.x)} ${fmtCoord(first.y)}`];
  for (let i = 1; i < points.length - 1; i++) {
    const curr = points[i]!;
    const next = points[i + 1]!;
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    segments.push(
      `Q ${fmtCoord(curr.x)} ${fmtCoord(curr.y)} ${fmtCoord(midX)} ${fmtCoord(midY)}`
    );
  }
  const last = points[points.length - 1]!;
  segments.push(`L ${fmtCoord(last.x)} ${fmtCoord(last.y)}`);
  return segments.join(' ');
}

function computePolylineMidpoint(
  points: ReadonlyArray<{ x: number; y: number }>
): { x: number; y: number } {
  const first = points[0];
  if (!first) {
    return { x: 0, y: 0 };
  }
  if (points.length === 1) {
    return { x: first.x, y: first.y };
  }

  let totalLength = 0;
  const segLengths: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const len = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    segLengths.push(len);
    totalLength += len;
  }

  if (totalLength === 0) {
    return { x: first.x, y: first.y };
  }

  const target = totalLength / 2;
  let walked = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const len = segLengths[i]!;
    if (walked + len >= target && len > 0) {
      const ratio = (target - walked) / len;
      const p0 = points[i]!;
      const p1 = points[i + 1]!;
      return {
        x: p0.x + (p1.x - p0.x) * ratio,
        y: p0.y + (p1.y - p0.y) * ratio,
      };
    }
    walked += len;
  }

  const last = points[points.length - 1]!;
  return { x: last.x, y: last.y };
}

/**
 * Deterministically lay out a FilteredUmlGraph using dagre (top-to-bottom).
 */
export function computeUmlLayout(graph: FilteredUmlGraph): UmlLayoutResult {
  if (graph.nodes.length === 0) {
    return { nodes: [], edges: [], width: 0, height: 0 };
  }

  const sortedNodes = [...graph.nodes].sort(
    (a, b) =>
      compareStrings(a.namespace ?? '', b.namespace ?? '') ||
      compareStrings(a.qualifiedName, b.qualifiedName) ||
      compareStrings(a.id, b.id)
  );
  const nodeIdSet = new Set(sortedNodes.map((n) => n.id));

  const sortedEdges = graph.edges
    .filter((e) => nodeIdSet.has(e.fromNodeId) && nodeIdSet.has(e.toNodeId))
    .sort(
      (a, b) =>
        compareStrings(a.fromNodeId, b.fromNodeId) ||
        compareStrings(a.toNodeId, b.toNodeId) ||
        compareStrings(a.kind, b.kind) ||
        compareStrings(a.id, b.id)
    );

  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({
    rankdir: 'TB',
    nodesep: 48,
    ranksep: 64,
    marginx: GRAPH_MARGIN_X,
    marginy: GRAPH_MARGIN_Y,
  });
  g.setDefaultEdgeLabel(() => ({}));

  const cardSizes = new Map<string, { width: number; height: number }>();
  for (const node of sortedNodes) {
    const size = estimateCardSize(node);
    cardSizes.set(node.id, size);
    g.setNode(node.id, size);
  }

  for (const edge of sortedEdges) {
    const labelWidth = edge.label ? Math.min(180, edge.label.length * 7 + 16) : 0;
    const labelHeight = edge.label ? 20 : 0;
    g.setEdge(
      edge.fromNodeId,
      edge.toNodeId,
      { width: labelWidth, height: labelHeight, labelpos: 'c' },
      edge.id
    );
  }

  dagre.layout(g);

  const graphMetrics = g.graph();
  let canvasWidth = graphMetrics?.width ?? 0;
  let canvasHeight = graphMetrics?.height ?? 0;

  const laidOutNodes: LaidOutUmlNode[] = [];
  const nodeCenters = new Map<string, { x: number; y: number }>();

  for (const node of sortedNodes) {
    const size = cardSizes.get(node.id)!;
    const laidOut = g.node(node.id);
    const centerX = laidOut?.x ?? GRAPH_MARGIN_X + size.width / 2;
    const centerY = laidOut?.y ?? GRAPH_MARGIN_Y + size.height / 2;
    const x = Math.max(0, centerX - size.width / 2);
    const y = Math.max(0, centerY - size.height / 2);

    laidOutNodes.push({
      node,
      x,
      y,
      width: size.width,
      height: size.height,
    });
    nodeCenters.set(node.id, { x: x + size.width / 2, y: y + size.height / 2 });

    canvasWidth = Math.max(canvasWidth, x + size.width + GRAPH_MARGIN_X);
    canvasHeight = Math.max(canvasHeight, y + size.height + GRAPH_MARGIN_Y);
  }

  const laidOutEdges: LaidOutUmlEdge[] = [];
  for (const edge of sortedEdges) {
    const laidOutEdge = g.edge({
      v: edge.fromNodeId,
      w: edge.toNodeId,
      name: edge.id,
    });

    const rawPoints = laidOutEdge?.points;
    const points =
      rawPoints && rawPoints.length > 0
        ? rawPoints
        : [
            nodeCenters.get(edge.fromNodeId) ?? { x: 0, y: 0 },
            nodeCenters.get(edge.toNodeId) ?? { x: 0, y: 0 },
          ];

    const fallbackMid = computePolylineMidpoint(points);
    const labelX =
      typeof laidOutEdge?.x === 'number' && Number.isFinite(laidOutEdge.x)
        ? laidOutEdge.x
        : fallbackMid.x;
    const labelY =
      typeof laidOutEdge?.y === 'number' && Number.isFinite(laidOutEdge.y)
        ? laidOutEdge.y
        : fallbackMid.y;

    for (const pt of points) {
      canvasWidth = Math.max(canvasWidth, pt.x + GRAPH_MARGIN_X);
      canvasHeight = Math.max(canvasHeight, pt.y + GRAPH_MARGIN_Y);
    }
    canvasWidth = Math.max(canvasWidth, labelX + GRAPH_MARGIN_X);
    canvasHeight = Math.max(canvasHeight, labelY + GRAPH_MARGIN_Y);

    laidOutEdges.push({
      edge,
      pathD: buildEdgePath(points),
      labelX,
      labelY,
    });
  }

  return {
    nodes: laidOutNodes,
    edges: laidOutEdges,
    width: canvasWidth,
    height: canvasHeight,
  };
}

import { describe, expect, it } from 'vitest';
import type { UmlEdge, UmlGraph, UmlMember, UmlNode } from '../src/core/types.js';
import {
  computeUmlLayout,
  filterUmlGraph,
  type LaidOutUmlNode,
} from '../src/ui/uml-layout.js';

function makeMember(
  id: string,
  overrides: Partial<UmlMember> = {}
): UmlMember {
  return {
    id,
    kind: 'method',
    name: id,
    visibility: 'public',
    signature: `${id}()`,
    changeKind: 'body_changed',
    correspondenceIds: [`corr-${id}`],
    filePaths: ['src/example.ts'],
    decisionIds: [],
    ...overrides,
  };
}

function makeNode(
  id: string,
  overrides: Partial<UmlNode> = {}
): UmlNode {
  return {
    id,
    kind: 'class',
    name: id,
    qualifiedName: id,
    filePaths: [`src/${id}.ts`],
    changeKind: 'modified',
    fields: [],
    methods: [],
    unchangedPublicCount: 0,
    correspondenceIds: [`corr-${id}`],
    decisionIds: [],
    unexplainedCount: 0,
    lineDelta: { added: 1, deleted: 0 },
    ...overrides,
  };
}

function makeEdge(
  id: string,
  fromNodeId: string,
  toNodeId: string,
  overrides: Partial<UmlEdge> = {}
): UmlEdge {
  return {
    id,
    fromNodeId,
    toNodeId,
    kind: 'extends',
    changeKind: 'unchanged',
    ...overrides,
  };
}

function boxesOverlap(a: LaidOutUmlNode, b: LaidOutUmlNode): boolean {
  const noOverlapX = a.x + a.width <= b.x || b.x + b.width <= a.x;
  const noOverlapY = a.y + a.height <= b.y || b.y + b.height <= a.y;
  return !(noOverlapX || noOverlapY);
}

describe('filterUmlGraph', () => {
  it('filters nodes by decisionId and drops edges whose endpoint is filtered out', () => {
    const nodeA = makeNode('A', { decisionIds: ['d1'] });
    const nodeB = makeNode('B', { decisionIds: ['d1'] });
    const nodeC = makeNode('C', { decisionIds: ['d2'] });

    const edgeAB = makeEdge('e-ab', 'A', 'B');
    const edgeBC = makeEdge('e-bc', 'B', 'C');

    const graph: UmlGraph = {
      nodes: [nodeA, nodeB, nodeC],
      edges: [edgeAB, edgeBC],
    };

    const filtered = filterUmlGraph(graph, {
      decisionId: 'd1',
      searchQuery: '',
      showUnchangedPublic: false,
    });

    expect(filtered.nodes.map((n) => n.id)).toEqual(['A', 'B']);
    expect(filtered.edges).toEqual([edgeAB]);
  });

  it('scopes changed members by decisionId when at least one member matches, and falls back to all changed members otherwise', () => {
    const scopedNode = makeNode('Scoped', {
      decisionIds: ['d1', 'd2'],
      fields: [
        makeMember('f1', { kind: 'field', signature: 'f1: string', decisionIds: ['d1'] }),
        makeMember('f2', { kind: 'field', signature: 'f2: number', decisionIds: ['d2'] }),
      ],
      methods: [
        makeMember('m1', { decisionIds: ['d1'] }),
        makeMember('m2', { decisionIds: ['d2'] }),
      ],
    });

    const headerOnlyNode = makeNode('HeaderOnly', {
      decisionIds: ['d1'],
      methods: [
        makeMember('mUnattributed', { decisionIds: [] }),
        makeMember('mOther', { decisionIds: ['d2'] }),
      ],
    });

    const filtered = filterUmlGraph(
      { nodes: [scopedNode, headerOnlyNode], edges: [] },
      {
        decisionId: 'd1',
        searchQuery: '',
        showUnchangedPublic: false,
      }
    );

    const scopedResult = filtered.nodes.find((n) => n.id === 'Scoped')!;
    expect(scopedResult.visibleFields.map((f) => f.id)).toEqual(['f1']);
    expect(scopedResult.visibleMethods.map((m) => m.id)).toEqual(['m1']);

    const headerOnlyResult = filtered.nodes.find((n) => n.id === 'HeaderOnly')!;
    expect(headerOnlyResult.visibleMethods.map((m) => m.id)).toEqual([
      'mUnattributed',
      'mOther',
    ]);
  });

  it('hides unchanged members by default and reveals unchanged public (not private) members when toggled globally or per-node', () => {
    const node = makeNode('Widget', {
      unchangedPublicCount: 2,
      methods: [
        makeMember('changedMethod', {
          visibility: 'public',
          changeKind: 'signature_changed',
        }),
        makeMember('unchangedPub1', {
          visibility: 'public',
          changeKind: 'unchanged',
          correspondenceIds: [],
        }),
        makeMember('unchangedPub2', {
          visibility: 'public',
          changeKind: 'unchanged',
          correspondenceIds: [],
        }),
        makeMember('unchangedPriv', {
          visibility: 'private',
          changeKind: 'unchanged',
          correspondenceIds: [],
        }),
        makeMember('unchangedProt', {
          visibility: 'protected',
          changeKind: 'unchanged',
          correspondenceIds: [],
        }),
      ],
    });

    const graph: UmlGraph = { nodes: [node], edges: [] };

    const defaultFiltered = filterUmlGraph(graph, {
      decisionId: 'all',
      searchQuery: '',
      showUnchangedPublic: false,
    });
    expect(defaultFiltered.nodes[0]!.visibleMethods.map((m) => m.id)).toEqual([
      'changedMethod',
    ]);
    expect(defaultFiltered.nodes[0]!.hiddenUnchangedPublicCount).toBe(2);

    const globalToggled = filterUmlGraph(graph, {
      decisionId: 'all',
      searchQuery: '',
      showUnchangedPublic: true,
    });
    expect(globalToggled.nodes[0]!.visibleMethods.map((m) => m.id)).toEqual([
      'changedMethod',
      'unchangedPub1',
      'unchangedPub2',
    ]);
    expect(globalToggled.nodes[0]!.hiddenUnchangedPublicCount).toBe(0);

    const perNodeToggled = filterUmlGraph(graph, {
      decisionId: 'all',
      searchQuery: '',
      showUnchangedPublic: false,
      expandedUnchangedNodeIds: new Set([node.id]),
    });
    expect(perNodeToggled.nodes[0]!.visibleMethods.map((m) => m.id)).toEqual([
      'changedMethod',
      'unchangedPub1',
      'unchangedPub2',
    ]);
    expect(perNodeToggled.nodes[0]!.hiddenUnchangedPublicCount).toBe(0);
  });

  it('filters nodes by searchQuery matching node name, namespace, filePath, or member names', () => {
    const authService = makeNode('AuthService', {
      namespace: 'security.auth',
      filePaths: ['src/auth/service.ts'],
      methods: [
        makeMember('verifyToken', { signature: 'verifyToken(jwt: string): boolean' }),
      ],
    });
    const billingService = makeNode('BillingService', {
      namespace: 'commerce.billing',
      filePaths: ['src/billing/invoice.ts'],
      fields: [
        makeMember('currencyCode', { kind: 'field', signature: 'currencyCode: string' }),
      ],
    });
    const edge = makeEdge('e1', 'AuthService', 'BillingService', { kind: 'dependency' });

    const graph: UmlGraph = {
      nodes: [authService, billingService],
      edges: [edge],
    };

    const byMember = filterUmlGraph(graph, {
      decisionId: 'all',
      searchQuery: '  VERIFYTOKEN ',
      showUnchangedPublic: false,
    });
    expect(byMember.nodes.map((n) => n.id)).toEqual(['AuthService']);
    expect(byMember.edges).toEqual([]);

    const byNamespace = filterUmlGraph(graph, {
      decisionId: 'all',
      searchQuery: 'commerce.billing',
      showUnchangedPublic: false,
    });
    expect(byNamespace.nodes.map((n) => n.id)).toEqual(['BillingService']);

    const byFilePath = filterUmlGraph(graph, {
      decisionId: 'all',
      searchQuery: 'invoice.ts',
      showUnchangedPublic: false,
    });
    expect(byFilePath.nodes.map((n) => n.id)).toEqual(['BillingService']);

    const byNodeName = filterUmlGraph(graph, {
      decisionId: 'all',
      searchQuery: 'authservice',
      showUnchangedPublic: false,
    });
    expect(byNodeName.nodes.map((n) => n.id)).toEqual(['AuthService']);
  });
});

describe('computeUmlLayout', () => {
  it('handles empty and edge-less graphs cleanly', () => {
    const emptyResult = computeUmlLayout({ nodes: [], edges: [] });
    expect(emptyResult).toEqual({
      nodes: [],
      edges: [],
      width: 0,
      height: 0,
    });

    const filteredTwo = filterUmlGraph(
      {
        nodes: [
          makeNode('Alpha', { methods: [makeMember('run')] }),
          makeNode('Beta', { fields: [makeMember('count', { kind: 'field', signature: 'count: number' })] }),
        ],
        edges: [],
      },
      { decisionId: 'all', searchQuery: '', showUnchangedPublic: false }
    );

    const twoResult = computeUmlLayout(filteredTwo);
    expect(twoResult.nodes).toHaveLength(2);
    expect(twoResult.edges).toHaveLength(0);
    expect(twoResult.width).toBeGreaterThan(0);
    expect(twoResult.height).toBeGreaterThan(0);
    expect(boxesOverlap(twoResult.nodes[0]!, twoResult.nodes[1]!)).toBe(false);
  });

  it('computes non-overlapping dagre coordinates and valid SVG edge paths for an inheritance chain', () => {
    const nodeA = makeNode('A', {
      namespace: 'core',
      qualifiedName: 'core::A',
      methods: [makeMember('baseMethod', { signature: 'baseMethod(): void' })],
    });
    const nodeB = makeNode('B', {
      namespace: 'core',
      qualifiedName: 'core::B',
      methods: [makeMember('midMethod', { signature: 'midMethod(arg: string): number' })],
    });
    const nodeC = makeNode('C', {
      namespace: 'core',
      qualifiedName: 'core::C',
      unchangedPublicCount: 3,
      methods: [
        makeMember('leafMethod', { signature: 'leafMethod(): boolean' }),
        makeMember('u1', { changeKind: 'unchanged', visibility: 'public', correspondenceIds: [] }),
        makeMember('u2', { changeKind: 'unchanged', visibility: 'public', correspondenceIds: [] }),
        makeMember('u3', { changeKind: 'unchanged', visibility: 'public', correspondenceIds: [] }),
      ],
    });

    const edgeCB = makeEdge('e-cb', 'C', 'B', { kind: 'extends', label: 'extends' });
    const edgeBA = makeEdge('e-ba', 'B', 'A', { kind: 'extends', label: 'extends' });

    const filtered = filterUmlGraph(
      { nodes: [nodeC, nodeA, nodeB], edges: [edgeBA, edgeCB] },
      { decisionId: 'all', searchQuery: '', showUnchangedPublic: false }
    );

    const layout = computeUmlLayout(filtered);
    expect(layout.nodes).toHaveLength(3);
    expect(layout.edges).toHaveLength(2);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);

    for (const laidNode of layout.nodes) {
      expect(laidNode.x).toBeGreaterThanOrEqual(0);
      expect(laidNode.y).toBeGreaterThanOrEqual(0);
      expect(laidNode.width).toBeGreaterThanOrEqual(260);
      expect(laidNode.width).toBeLessThanOrEqual(340);
      expect(laidNode.height).toBeGreaterThan(50);
      expect(laidNode.x + laidNode.width).toBeLessThanOrEqual(layout.width);
      expect(laidNode.y + laidNode.height).toBeLessThanOrEqual(layout.height);
    }

    for (let i = 0; i < layout.nodes.length; i++) {
      for (let j = i + 1; j < layout.nodes.length; j++) {
        expect(boxesOverlap(layout.nodes[i]!, layout.nodes[j]!)).toBe(false);
      }
    }

    for (const laidEdge of layout.edges) {
      expect(laidEdge.pathD).toMatch(/^M\s*-?\d+(\.\d+)?\s+-?\d+(\.\d+)?/);
      expect(Number.isFinite(laidEdge.labelX)).toBe(true);
      expect(Number.isFinite(laidEdge.labelY)).toBe(true);
    }

    // Deterministic ordering regardless of input order
    const filteredReversed = filterUmlGraph(
      { nodes: [nodeA, nodeB, nodeC], edges: [edgeCB, edgeBA] },
      { decisionId: 'all', searchQuery: '', showUnchangedPublic: false }
    );
    const layoutReversed = computeUmlLayout(filteredReversed);
    expect(layoutReversed.nodes.map((n) => ({ id: n.node.id, x: n.x, y: n.y }))).toEqual(
      layout.nodes.map((n) => ({ id: n.node.id, x: n.x, y: n.y }))
    );
  });

  it('preserves multiple edges between the same two nodes (multigraph)', () => {
    const nodeA = makeNode('A');
    const nodeB = makeNode('B');
    const edge1 = makeEdge('e1', 'A', 'B', { kind: 'extends' });
    const edge2 = makeEdge('e2', 'A', 'B', { kind: 'dependency', label: 'uses' });

    const filtered = filterUmlGraph(
      { nodes: [nodeA, nodeB], edges: [edge1, edge2] },
      { decisionId: 'all', searchQuery: '', showUnchangedPublic: false }
    );

    const layout = computeUmlLayout(filtered);
    expect(layout.edges).toHaveLength(2);
    expect(layout.edges.map((e) => e.edge.id).sort()).toEqual(['e1', 'e2']);
  });

  it('accounts for .uml-card-subtitle height (~68px header) whenever namespace or filePaths is present', () => {
    const withFilesOnly = filterUmlGraph(
      { nodes: [makeNode('WithFile', { namespace: undefined, filePaths: ['src/WithFile.ts'] })], edges: [] },
      { decisionId: 'all', searchQuery: '', showUnchangedPublic: false }
    );
    const withoutSubtitle = filterUmlGraph(
      { nodes: [makeNode('NoSubtitle', { namespace: undefined, filePaths: [] })], edges: [] },
      { decisionId: 'all', searchQuery: '', showUnchangedPublic: false }
    );

    const layoutWithFiles = computeUmlLayout(withFilesOnly);
    const layoutWithoutSub = computeUmlLayout(withoutSubtitle);

    expect(layoutWithFiles.nodes[0]!.height).toBeGreaterThanOrEqual(68);
    expect(layoutWithFiles.nodes[0]!.height).toBeGreaterThan(layoutWithoutSub.nodes[0]!.height);
  });
});

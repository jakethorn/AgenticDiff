import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import type { ApprovalStatus, Correspondence, DiffSession, ReviewState } from '../src/core/types.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';
import {
  canStartCanvasPan,
  computeNodeReviewStatus,
  MIN_ZOOM,
  resolveScopedCorrespondenceIds,
  shouldIgnoreCanvasPanTarget,
  UML_PAN_IGNORE_SELECTOR,
  UmlDiffView,
} from '../src/ui/components/UmlDiffView.js';

function makeEmptyReviewState(
  sessionId: string,
  correspondenceStatus: Record<string, ApprovalStatus> = {}
): ReviewState {
  return {
    sessionId,
    updatedAt: '2026-11-26T00:00:00.000Z',
    decisionStatus: {},
    correspondenceStatus,
    comments: [],
  };
}

function makeEmptySession(umlGraph?: DiffSession['umlGraph']): DiffSession {
  return {
    sessionId: 'docs-only-session',
    repoRoot: '/virtual',
    baseline: { kind: 'demo', label: 'Docs only' },
    availableBaselines: [{ kind: 'demo', label: 'Docs only' }],
    generatedAt: '2026-11-26T00:00:00.000Z',
    summary: 'Updated README documentation',
    files: [
      {
        path: 'README.md',
        status: 'modified',
        language: 'markdown',
        parserMode: 'line-fallback',
        addedLines: 3,
        deletedLines: 1,
        correspondenceIds: [],
        decisionIds: [],
        unexplainedCount: 0,
      },
    ],
    fileContexts: {},
    entities: {},
    correspondences: [],
    decisions: [],
    coverageAudit: {
      totalChangedLines: 4,
      mappedChangedLines: 0,
      unexplainedChangedLines: 4,
      coveragePercent: 0,
      unexplainedCorrespondenceIds: [],
      hasAgentMetadata: false,
      hintWarnings: [],
    },
    reviewState: makeEmptyReviewState('docs-only-session'),
    umlGraph,
  };
}

describe('UmlDiffView SSR rendering', () => {
  it('renders empty state when session has no changed UML code nodes (e.g. docs-only diff)', () => {
    const emptySession = makeEmptySession({ nodes: [], edges: [] });
    const html = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session: emptySession,
        reviewState: emptySession.reviewState,
        bufferLines: 5,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
      })
    );

    expect(html).toContain('<strong>No changes detected</strong>');
    expect(html).toContain('No changed code classes or functions to diagram');

    const undefinedGraphSession = makeEmptySession(undefined);
    const undefinedHtml = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session: undefinedGraphSession,
        reviewState: undefinedGraphSession.reviewState,
        bufferLines: 5,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
      })
    );

    expect(undefinedHtml).toContain('<strong>No changes detected</strong>');
    expect(undefinedHtml).toContain('No changed code classes or functions to diagram');
  });

  it('renders UML class cards, visibility symbols, diff badges, SVG edges, decision selector, unchanged-public toggle, and side diff preview', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++ PacketBuffer Refactor' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const html = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session,
        reviewState: session.reviewState,
        bufferLines: 5,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
      })
    );

    expect(html).toContain('All Decisions');
    expect(html).toContain('Show unchanged');
    expect(html).toContain('uml-card');
    expect(html).toContain('uml-arrow-extends');
    expect(html).toContain('uml-arrow-implements');
    expect(html).toContain('uml-arrow-composition');
    expect(html).toContain('uml-arrow-dependency');
    expect(html).toContain('uml-preview-pane');
    expect(html).toContain('diff-scroll');

    // Merged C++ class card + multi-file preview details
    expect(html).toContain('PacketBuffer');
    expect(html).toContain('«class»');
    expect(html).toContain('parseFrame → decodeFrame');
    expect(html).toContain('include/packet_buffer.hpp');
    expect(html).toContain('src/packet_buffer.cpp');
    expect(html).toContain('unchanged public');
    expect(html).toContain('uml-diff-pill');

    // Preview is toggled via top-right pill inside .uml-body (not toolbar Show/Hide Preview or X buttons)
    expect(html).toContain('uml-preview-pill');
    expect(html).not.toContain('Hide Preview');
    expect(html).not.toContain('Show Preview');
    expect(html).not.toContain('uml-preview-close-btn');

    // "Show unchanged" sits to the right of "Fit" with matching icon-btn styling
    const fitIdx = html.indexOf('>Fit</span>');
    const unchangedIdx = html.indexOf('>Show unchanged</span>');
    expect(fitIdx).toBeGreaterThan(-1);
    expect(unchangedIdx).toBeGreaterThan(fitIdx);
    const unchangedBtnStart = html.lastIndexOf('<button', unchangedIdx);
    const unchangedBtnChunk = html.slice(unchangedBtnStart, unchangedIdx);
    expect(unchangedBtnChunk).toContain('class="icon-btn');
    expect(unchangedBtnChunk).not.toContain('class="chip');
  });

  it('renders SVG edge paths with added/deleted markers, connected active highlight, unrelated edge dimming, and review status classes', async () => {
    const oldSrc = `export interface BaseItem {
  id: string;
}

export interface LegacyAudit {
  log(): void;
}

export class LegacyProcessor {
  private audit?: LegacyAudit;
  public keepSame(): number {
    return 42;
  }
  public process(x: BaseItem): void {
    consume(x);
  }
}
`;
    const newSrc = `export interface BaseItem {
  id: string;
  version: number;
}

export interface LegacyAudit {
  log(): void;
  flush(): void;
}

export class ModernProcessor implements BaseItem {
  public id: string;
  public version: number;
  public keepSame(): number {
    return 42;
  }
  public process(): void {
    consumeUpdated();
  }
}
`;

    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'Edges and status test' },
      filePairs: [
        { path: 'src/processor.ts', status: 'modified', oldContent: oldSrc, newContent: newSrc },
      ],
      input: {
        correspondences: [
          {
            kind: 'rename',
            from: [{ file: 'src/processor.ts', symbol: 'LegacyProcessor' }],
            to: [{ file: 'src/processor.ts', symbol: 'ModernProcessor' }],
          },
        ],
      },
    });

    const baseNode = session.umlGraph!.nodes.find((n) => n.name === 'BaseItem')!;
    const auditNode = session.umlGraph!.nodes.find((n) => n.name === 'LegacyAudit')!;
    const corrStatus: Record<string, ApprovalStatus> = {};
    for (const cid of baseNode.correspondenceIds) corrStatus[cid] = 'approved';
    for (const cid of auditNode.correspondenceIds) corrStatus[cid] = 'flagged';

    const reviewState = makeEmptyReviewState(session.sessionId, corrStatus);

    const html = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session,
        reviewState,
        bufferLines: 3,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
      })
    );

    expect(html).toContain('LegacyProcessor → ModernProcessor');
    expect(html).toContain('uml-arrow-implements-added');
    expect(html).toContain('uml-arrow-composition-deleted');
    // Pre-selected first node (BaseItem) leaves ModernProcessor->LegacyAudit unrelated and dimmed
    expect(html).toContain('opacity="0.2"');
    expect(html).toMatch(/class="uml-edge[^"]*active"/);
    expect(html).toMatch(/class="uml-edge[^"]*dimmed"/);
    expect(html).toContain('uml-card selected');
    expect(html).toMatch(/class="uml-card[^"]*approved"/);
    expect(html).toMatch(/class="uml-card[^"]*flagged"/);
  });

  it('renders TypeScript demo «interface» and «file» cards with unexplained warning badges', async () => {
    const scenario = await loadDemoScenario('ts');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'ts', label: 'Demo: TypeScript Account Refactor' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const html = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session,
        reviewState: session.reviewState,
        bufferLines: 5,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
      })
    );

    expect(html).toContain('«interface»');
    expect(html).toContain('«file»');
    expect(html).toContain('AccountRecord');
    expect(html).toContain('processor.ts');
    expect(html).toContain('parseUser → normalizeAccount');
    expect(html).toContain('uml-arrow-dependency');
    expect(html).toContain('uml-unexplained-icon');
    expect(html).toContain('uml-preview-pane');
    expect(html).toContain('diff-scroll');
  });

  it('ignores canvas panning for any element inside .uml-edge (hit path, visible stroke, and label) while wrapping edge strokes and labels in .uml-edge', () => {
    interface MockEl {
      tag: string;
      classes: string[];
      parentElement: MockEl | null;
      closest: (selector: string) => MockEl | null;
    }

    const makeMockEl = (tag: string, classes: string[], parentElement: MockEl | null = null): MockEl => {
      const el: MockEl = {
        tag,
        classes,
        parentElement,
        closest(selector: string) {
          const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
          let cur: MockEl | null = this;
          while (cur) {
            const matched = parts.some((part) =>
              part.startsWith('.') ? cur!.classes.includes(part.slice(1)) : cur!.tag === part
            );
            if (matched) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
      };
      return el;
    };

    expect(UML_PAN_IGNORE_SELECTOR).toContain('.uml-edge');

    const viewportEl = makeMockEl('div', ['uml-canvas-viewport']);
    const svgEl = makeMockEl('svg', ['uml-edges-svg'], viewportEl);
    const edgeGroupEl = makeMockEl('g', ['uml-edge', 'edge-dependency'], svgEl);
    const hitPathEl = makeMockEl('path', ['uml-edge-hit'], edgeGroupEl);
    const visibleStrokeEl = makeMockEl('path', [], edgeGroupEl);
    const labelGroupEl = makeMockEl('g', [], edgeGroupEl);
    const labelRectEl = makeMockEl('rect', [], labelGroupEl);
    const labelTextEl = makeMockEl('text', [], labelGroupEl);
    const labelTextNode = { parentElement: labelTextEl };
    const cardEl = makeMockEl('article', ['uml-card'], viewportEl);
    const btnEl = makeMockEl('button', ['icon-btn'], viewportEl);

    expect(shouldIgnoreCanvasPanTarget(hitPathEl as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreCanvasPanTarget(visibleStrokeEl as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreCanvasPanTarget(labelRectEl as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreCanvasPanTarget(labelTextEl as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreCanvasPanTarget(labelTextNode as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreCanvasPanTarget(cardEl as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreCanvasPanTarget(btnEl as unknown as EventTarget)).toBe(true);

    expect(shouldIgnoreCanvasPanTarget(viewportEl as unknown as EventTarget)).toBe(false);
    expect(shouldIgnoreCanvasPanTarget(svgEl as unknown as EventTarget)).toBe(false);
    expect(shouldIgnoreCanvasPanTarget(null)).toBe(false);

    // Verify SSR output wraps hit path, visible stroke path, and label inside <g class="uml-edge ...">
    const baseSession = makeEmptySession({
      nodes: [
        {
          id: 'type:A',
          kind: 'class',
          name: 'A',
          qualifiedName: 'A',
          filePaths: ['src/a.ts'],
          changeKind: 'modified',
          fields: [],
          methods: [],
          unchangedPublicCount: 0,
          correspondenceIds: [],
          decisionIds: [],
          unexplainedCount: 0,
          lineDelta: { added: 1, deleted: 0 },
        },
        {
          id: 'type:B',
          kind: 'class',
          name: 'B',
          qualifiedName: 'B',
          filePaths: ['src/b.ts'],
          changeKind: 'modified',
          fields: [],
          methods: [],
          unchangedPublicCount: 0,
          correspondenceIds: [],
          decisionIds: [],
          unexplainedCount: 0,
          lineDelta: { added: 1, deleted: 0 },
        },
      ],
      edges: [
        {
          id: 'edge:A->B:dependency',
          fromNodeId: 'type:A',
          toNodeId: 'type:B',
          kind: 'dependency',
          changeKind: 'added',
          label: 'uses',
        },
      ],
    });

    const html = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session: baseSession,
        reviewState: baseSession.reviewState,
        bufferLines: 5,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
      })
    );

    const edgeMatch = html.match(/<g class="uml-edge[^"]*"[\s\S]*?<\/g><\/svg>/);
    expect(edgeMatch).not.toBeNull();
    const edgeMarkup = edgeMatch![0];
    expect(edgeMarkup).toContain('class="uml-edge-hit"');
    expect(edgeMarkup).toContain('marker-end="url(#uml-arrow-dependency-added)"');
    expect(edgeMarkup).toContain('<rect');
    expect(edgeMarkup).toContain('>uses</text>');
  });

  it('scopes preview correspondences and card review status by active decisionId on cpp demo PacketBuffer and excludes unchanged correspondences', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'Demo: C/C++ PacketBuffer Refactor' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const packetBuffer = session.umlGraph!.nodes.find(
      (n) => n.qualifiedName === 'app::net::PacketBuffer'
    )!;
    expect(packetBuffer).toBeDefined();

    const corrById = new Map<string, Correspondence>(
      session.correspondences.map((c) => [c.id, c])
    );

    const unchangedCorr = session.correspondences.find((c) => c.kind === 'unchanged')!;
    expect(unchangedCorr).toBeDefined();

    const expectedD2Ids = packetBuffer.correspondenceIds.filter((id) =>
      corrById.get(id)?.decisionIds.includes('cpp-d2')
    );
    const expectedD1Ids = packetBuffer.correspondenceIds.filter((id) =>
      corrById.get(id)?.decisionIds.includes('cpp-d1')
    );
    const expectedD3Ids = packetBuffer.correspondenceIds.filter((id) =>
      corrById.get(id)?.decisionIds.includes('cpp-d3')
    );
    expect(expectedD2Ids.length).toBeGreaterThan(0);
    expect(expectedD1Ids.length).toBeGreaterThan(0);
    expect(expectedD3Ids.length).toBeGreaterThan(0);

    // Exclude unchanged + missing correspondences even under 'all'
    const allScoped = resolveScopedCorrespondenceIds(
      [...packetBuffer.correspondenceIds, unchangedCorr.id, 'missing-corr-id'],
      corrById,
      'all'
    );
    expect(allScoped).toEqual(packetBuffer.correspondenceIds);
    expect(allScoped).not.toContain(unchangedCorr.id);
    expect(allScoped).not.toContain('missing-corr-id');

    // Scope by cpp-d2: only cpp-d2 correspondences returned (no cpp-d1, no cpp-d3, no unchanged)
    const d2Scoped = resolveScopedCorrespondenceIds(
      [...packetBuffer.correspondenceIds, unchangedCorr.id],
      corrById,
      'cpp-d2'
    );
    expect(d2Scoped).toEqual(expectedD2Ids);
    for (const id of [...expectedD1Ids, ...expectedD3Ids, unchangedCorr.id]) {
      expect(d2Scoped).not.toContain(id);
    }

    // Member narrowing when a member spans multiple decisions
    const multiCorrMemberIds = [expectedD1Ids[0]!, expectedD2Ids[0]!];
    expect(resolveScopedCorrespondenceIds(multiCorrMemberIds, corrById, 'cpp-d2')).toEqual([
      expectedD2Ids[0]!,
    ]);
    expect(resolveScopedCorrespondenceIds([expectedD1Ids[0]!], corrById, 'cpp-d2')).toEqual([]);

    // Card review status when filtered to cpp-d2 reflects ONLY cpp-d2 correspondences
    const corrStatus: Record<string, ApprovalStatus> = {};
    for (const id of expectedD2Ids) corrStatus[id] = 'approved';
    for (const id of expectedD1Ids) corrStatus[id] = 'flagged';

    expect(
      computeNodeReviewStatus(packetBuffer.correspondenceIds, corrById, 'cpp-d2', corrStatus)
    ).toBe('approved');
    expect(
      computeNodeReviewStatus(packetBuffer.correspondenceIds, corrById, 'all', corrStatus)
    ).toBe('flagged');

    // End-to-end SSR verification with cpp-d2 active
    const filteredHtml = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session,
        reviewState: makeEmptyReviewState(session.sessionId, corrStatus),
        bufferLines: 5,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
        initialDecisionId: 'cpp-d2',
        initialSelection: { nodeId: packetBuffer.id },
      })
    );

    expect(filteredHtml).toMatch(/class="uml-card[^"]*approved"/);
    expect(filteredHtml).not.toMatch(/class="uml-card[^"]*flagged"/);

    // Side Diff Preview should show cpp-d2 hunks and omit cpp-d1 / cpp-d3 hunks
    const previewPaneMatch = filteredHtml.match(/<aside class="uml-preview-pane"[\s\S]*<\/aside>/);
    expect(previewPaneMatch).not.toBeNull();
    const previewMarkup = previewPaneMatch![0];
    expect(previewMarkup).toContain('string_view');
    expect(previewMarkup).toContain('payload.empty()');
    expect(previewMarkup).not.toContain('decodeFrame');
    expect(previewMarkup).not.toContain('resetStats');
    expect(previewMarkup).not.toContain('validateHeader');
    expect(previewMarkup).not.toContain('transmitFrames');
  });

  it('lowers MIN_ZOOM to 0.25 and branches empty member preview copy on changeKind === unchanged', async () => {
    expect(MIN_ZOOM).toBe(0.25);

    const oldSrc = `export class DemoWidget {
  public keepSame(): number {
    return 1;
  }
  public updateMe(): number {
    return 2;
  }
}
`;
    const newSrc = `export class DemoWidget {
  public keepSame(): number {
    return 1;
  }
  public updateMe(): number {
    return 3;
  }
}
`;
    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'Empty preview copy test' },
      filePairs: [
        { path: 'src/widget.ts', status: 'modified', oldContent: oldSrc, newContent: newSrc },
      ],
      input: {
        decisions: [
          {
            id: 'd-other',
            title: 'Other decision',
            rationale: 'Touch class header or another scope',
            files: ['src/widget.ts'],
            symbols: ['DemoWidget'],
          },
        ],
      },
    });

    const widgetNode = session.umlGraph!.nodes.find((n) => n.name === 'DemoWidget')!;
    const unchangedMember = widgetNode.methods.find((m) => m.name === 'keepSame')!;
    const changedMember = widgetNode.methods.find((m) => m.name === 'updateMe')!;
    expect(unchangedMember.changeKind).toBe('unchanged');
    expect(changedMember.changeKind).toBe('body_changed');

    const unchangedHtml = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session,
        reviewState: session.reviewState,
        bufferLines: 3,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
        initialShowUnchangedPublic: true,
        initialSelection: { nodeId: widgetNode.id, memberId: unchangedMember.id },
      })
    );
    expect(unchangedHtml).toContain('is unchanged in this diff');
    expect(unchangedHtml).not.toContain('has no diff hunks for the current filter');

    // Force a changed member to have 0 hunks under a specific decision filter
    const modifiedNode = {
      ...widgetNode,
      decisionIds: ['d-other'],
      methods: widgetNode.methods.map((m) =>
        m.id === changedMember.id ? { ...m, decisionIds: [] } : m
      ),
    };
    const filteredOutSession: DiffSession = {
      ...session,
      decisions: [
        {
          id: 'd-other',
          title: 'Other decision',
          rationale: 'Unrelated decision',
          category: 'refactor',
          correspondenceIds: [],
          filePaths: ['src/widget.ts'],
          lineDelta: { added: 0, deleted: 0 },
          warnings: [],
        },
      ],
      umlGraph: { nodes: [modifiedNode], edges: [] },
    };

    const filteredEmptyMemberHtml = renderToStaticMarkup(
      React.createElement(UmlDiffView, {
        session: filteredOutSession,
        reviewState: filteredOutSession.reviewState,
        bufferLines: 3,
        onSetCorrespondencesStatus: vi.fn(),
        onOpenInWorkspace: vi.fn(),
        initialDecisionId: 'd-other',
        initialSelection: { nodeId: modifiedNode.id, memberId: changedMember.id },
      })
    );
    expect(filteredEmptyMemberHtml).toContain('has no diff hunks for the current filter');
    expect(filteredEmptyMemberHtml).not.toContain('is unchanged in this diff');
  });

  it('allows middle-mouse (button 1) panning anywhere over canvas, including cards and edges, while restricting left-click panning to empty canvas', () => {
    const makeEl = (tag: string, classes: string[]) => ({
      tag,
      classes,
      closest(selector: string) {
        const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
        return parts.some((p) =>
          p.startsWith('.') ? classes.includes(p.slice(1)) : tag === p
        )
          ? this
          : null;
      },
    });

    const viewport = makeEl('div', ['uml-canvas-viewport']) as unknown as EventTarget;
    const card = makeEl('article', ['uml-card']) as unknown as EventTarget;
    const button = makeEl('button', ['uml-member-row']) as unknown as EventTarget;
    const edge = makeEl('g', ['uml-edge']) as unknown as EventTarget;

    // Middle mouse button ("mouse click 3", DOM button === 1) pans everywhere
    expect(canStartCanvasPan(1, viewport)).toBe(true);
    expect(canStartCanvasPan(1, card)).toBe(true);
    expect(canStartCanvasPan(1, button)).toBe(true);
    expect(canStartCanvasPan(1, edge)).toBe(true);
    expect(canStartCanvasPan(1, null)).toBe(true);

    // Left mouse button (DOM button === 0) pans only on empty canvas background
    expect(canStartCanvasPan(0, viewport)).toBe(true);
    expect(canStartCanvasPan(0, card)).toBe(false);
    expect(canStartCanvasPan(0, button)).toBe(false);
    expect(canStartCanvasPan(0, edge)).toBe(false);

    // Right mouse button (DOM button === 2) never starts pan
    expect(canStartCanvasPan(2, viewport)).toBe(false);
    expect(canStartCanvasPan(2, card)).toBe(false);
  });
});

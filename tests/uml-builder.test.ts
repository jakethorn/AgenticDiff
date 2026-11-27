import { describe, expect, it } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import { buildUmlGraph } from '../src/core/uml-builder.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';
import type { DiffSession, UmlNode } from '../src/core/types.js';

function assertValidGraphRefs(session: DiffSession): void {
  const graph = session.umlGraph;
  expect(graph).toBeDefined();
  const corrMap = new Map(session.correspondences.map((c) => [c.id, c]));
  const decIds = new Set(session.decisions.map((d) => d.id));
  const nodeIds = new Set(graph!.nodes.map((n) => n.id));

  for (const node of graph!.nodes) {
    for (const cid of node.correspondenceIds) {
      const corr = corrMap.get(cid);
      expect(corr).toBeDefined();
      expect(corr!.kind).not.toBe('unchanged');
    }
    for (const did of node.decisionIds) {
      expect(decIds.has(did)).toBe(true);
    }
    for (const member of [...node.fields, ...node.methods]) {
      for (const cid of member.correspondenceIds) {
        const corr = corrMap.get(cid);
        expect(corr).toBeDefined();
        expect(corr!.kind).not.toBe('unchanged');
      }
      for (const did of member.decisionIds) {
        expect(decIds.has(did)).toBe(true);
      }
    }
  }

  for (const edge of graph!.edges) {
    expect(nodeIds.has(edge.fromNodeId)).toBe(true);
    expect(nodeIds.has(edge.toNodeId)).toBe(true);
    expect(edge.fromNodeId).not.toBe(edge.toNodeId);
  }
}

describe('UML Diff Graph Builder & analyzeFilePairs Integration', () => {
  it('merges C++ .h + .cpp classes, classifies signature_changed with dual correspondenceIds, body_changed, added private methods, and unchangedPublicCount', async () => {
    const oldH = `#pragma once
namespace app {
class Widget {
public:
  int width() const;
  void resize(int w);
  void render();

  int version;
private:
  bool dirty_;
};
}
`;
    const newH = `#pragma once
namespace app {
class Widget {
public:
  int width() const;
  void resize(int w, int h);
  void render();

  int version;
private:
  void invalidateCache();
  bool dirty_;
};
}
`;
    const oldCpp = `#include "widget.h"
namespace app {
int Widget::width() const {
  return 100;
}

void Widget::resize(int w) {
  dirty_ = true;
}

void Widget::render() {
  drawBox();
}
}
`;
    const newCpp = `#include "widget.h"
namespace app {
int Widget::width() const {
  return 100;
}

void Widget::resize(int w, int h) {
  dirty_ = h > 0;
}

void Widget::render() {
  drawRoundedBox();
}

void Widget::invalidateCache() {
  dirty_ = false;
}
}
`;

    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'C++ merge test' },
      filePairs: [
        { path: 'include/widget.h', status: 'modified', oldContent: oldH, newContent: newH },
        { path: 'src/widget.cpp', status: 'modified', oldContent: oldCpp, newContent: newCpp },
      ],
    });

    assertValidGraphRefs(session);
    const graph = session.umlGraph!;

    // No duplicate «file» boxes because there are zero changed top-level functions
    expect(graph.nodes.filter((n) => n.kind === 'file')).toHaveLength(0);
    expect(graph.nodes).toHaveLength(1);

    const widget = graph.nodes[0]!;
    expect(widget.kind).toBe('class');
    expect(widget.name).toBe('Widget');
    expect(widget.qualifiedName).toBe('app::Widget');
    expect(widget.namespace).toBe('app');
    expect(widget.changeKind).toBe('modified');
    expect(widget.filePaths).toEqual(
      expect.arrayContaining(['include/widget.h', 'src/widget.cpp'])
    );

    // Public unchanged: width() + version field (private dirty_ must NOT count!)
    expect(widget.unchangedPublicCount).toBe(2);

    const resizeMembers = widget.methods.filter((m) => m.name === 'resize');
    expect(resizeMembers).toHaveLength(1);
    const resize = resizeMembers[0]!;
    expect(resize.changeKind).toBe('signature_changed');
    expect(resize.visibility).toBe('public');
    expect(resize.oldSignature).toContain('resize(int)');
    expect(resize.correspondenceIds).toHaveLength(2);
    expect(resize.filePaths).toEqual(
      expect.arrayContaining(['include/widget.h', 'src/widget.cpp'])
    );
    expect(resize.lineRange).toBeDefined();

    const renderMembers = widget.methods.filter((m) => m.name === 'render');
    expect(renderMembers).toHaveLength(1);
    const render = renderMembers[0]!;
    expect(render.changeKind).toBe('body_changed');
    expect(render.visibility).toBe('public');
    expect(render.filePaths).toEqual(
      expect.arrayContaining(['include/widget.h', 'src/widget.cpp'])
    );

    const invalidate = widget.methods.find((m) => m.name === 'invalidateCache');
    expect(invalidate).toBeDefined();
    expect(invalidate!.changeKind).toBe('added');
    expect(invalidate!.visibility).toBe('private');
  });

  it('synthesizes a class UML node when only the .cpp implementation changes and header is untouched', async () => {
    const oldCpp = `namespace math {
int Calculator::id() const {
  return 1;
}

int Calculator::compute(int x) {
  return x * 2;
}
}
`;
    const newCpp = `namespace math {
int Calculator::id() const {
  return 1;
}

int Calculator::compute(int x) {
  return x * 3 + 1;
}
}
`;

    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'CPP-only synthesis' },
      filePairs: [
        {
          path: 'src/math/Calculator.cpp',
          status: 'modified',
          oldContent: oldCpp,
          newContent: newCpp,
        },
      ],
    });

    assertValidGraphRefs(session);
    const graph = session.umlGraph!;
    expect(graph.nodes.filter((n) => n.kind === 'file')).toHaveLength(0);
    expect(graph.nodes).toHaveLength(1);

    const calc = graph.nodes[0]!;
    expect(calc.kind).toBe('class');
    expect(calc.name).toBe('Calculator');
    expect(calc.namespace).toBe('math');
    expect(calc.qualifiedName).toBe('math::Calculator');
    expect(calc.changeKind).toBe('modified');
    expect(calc.filePaths).toEqual(['src/math/Calculator.cpp']);
    expect(calc.unchangedPublicCount).toBe(1);

    const compute = calc.methods.find((m) => m.name === 'compute');
    expect(compute).toBeDefined();
    expect(compute!.changeKind).toBe('body_changed');

    const idMethod = calc.methods.find((m) => m.name === 'id');
    expect(idMethod).toBeDefined();
    expect(idMethod!.changeKind).toBe('unchanged');
  });

  it('aligns overloaded C++ constructors/methods without falsely marking unchanged overloads as signature_changed', async () => {
    const oldH = `#pragma once
#include <string>
namespace mxslc {
class Token;
class CompileError {
public:
  explicit CompileError(std::string msg);
  CompileError(const Token& tok, std::string msg);
};
}
`;
    const newH = `#pragma once
#include <string>
namespace mxslc {
class Token;
class CompileError {
public:
  explicit CompileError(std::string msg);
  CompileError(const Token& tok, std::string msg, int column);
  CompileError(int code, std::string msg);
};
}
`;
    const oldCpp = `#include "CompileError.h"
namespace mxslc {
CompileError::CompileError(std::string msg) : msg_(msg) {}
CompileError::CompileError(const Token& tok, std::string msg) : msg_(msg) {}
}
`;
    const newCpp = `#include "CompileError.h"
namespace mxslc {
CompileError::CompileError(std::string msg) : msg_(msg) {}
CompileError::CompileError(const Token& tok, std::string msg, int column) : msg_(msg) {}
CompileError::CompileError(int code, std::string msg) : msg_(msg) {}
}
`;

    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'Overload safety' },
      filePairs: [
        { path: 'include/CompileError.h', status: 'modified', oldContent: oldH, newContent: newH },
        { path: 'src/CompileError.cpp', status: 'modified', oldContent: oldCpp, newContent: newCpp },
      ],
    });

    assertValidGraphRefs(session);
    const compileError = session.umlGraph!.nodes.find((n) => n.name === 'CompileError')!;
    expect(compileError).toBeDefined();
    expect(compileError.methods).toHaveLength(3);

    const singleArg = compileError.methods.find(
      (m) => m.signature.includes('(std::string)') && !m.signature.includes('Token') && !m.signature.includes('int')
    );
    expect(singleArg).toBeDefined();
    expect(singleArg!.changeKind).toBe('unchanged');
    expect(compileError.unchangedPublicCount).toBe(1);

    const tokenOverload = compileError.methods.find((m) => m.signature.includes('Token'));
    expect(tokenOverload).toBeDefined();
    expect(tokenOverload!.changeKind).toBe('signature_changed');

    const addedOverload = compileError.methods.find((m) => m.signature.includes('int, std::string'));
    expect(addedOverload).toBeDefined();
    expect(addedOverload!.changeKind).toBe('added');
  });

  it('emits extends, composition, and body-scoped #include dependency edges without Cartesian fan-out to unused header types', async () => {
    const oldErrorsH = `#pragma once
namespace mxslc {
struct Diagnostic {
  int line;
};

class CompileError {
public:
  const char* message() const;
};

class UnusedError {
public:
  void unused();
};
}
`;
    const newErrorsH = `#pragma once
namespace mxslc {
struct Diagnostic {
  int line;
  int column;
};

class CompileError {
public:
  const char* message() const;
  int severity() const;
};

class UnusedError {
public:
  void unused();
  int code() const;
};
}
`;
    const newFatalH = `#pragma once
#include "errors/Errors.h"
namespace mxslc {
class FatalError final : public CompileError {
public:
  void abortNow();
};
}
`;
    const newReporterH = `#pragma once
#include "errors/Errors.h"
#include <vector>
namespace mxslc {
class ErrorReporter {
public:
  void report(const char* msg);
private:
  std::vector<Diagnostic> diagnostics_;
};
}
`;
    const newReporterCpp = `#include "errors/ErrorReporter.h"
#include "errors/Errors.h"
namespace mxslc {
void ErrorReporter::report(const char* msg) {
  Diagnostic d{1, 1};
  diagnostics_.push_back(d);
  throw CompileError();
}
}
`;

    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'Edge scoping test' },
      filePairs: [
        {
          path: 'include/errors/Errors.h',
          status: 'modified',
          oldContent: oldErrorsH,
          newContent: newErrorsH,
        },
        {
          path: 'include/errors/FatalError.h',
          status: 'added',
          oldContent: '',
          newContent: newFatalH,
        },
        {
          path: 'include/errors/ErrorReporter.h',
          status: 'added',
          oldContent: '',
          newContent: newReporterH,
        },
        {
          path: 'src/errors/ErrorReporter.cpp',
          status: 'added',
          oldContent: '',
          newContent: newReporterCpp,
        },
      ],
    });

    assertValidGraphRefs(session);
    const graph = session.umlGraph!;
    const findNode = (name: string): UmlNode => {
      const found = graph.nodes.find((n) => n.name === name);
      expect(found, `Expected node ${name}`).toBeDefined();
      return found!;
    };

    const diagnostic = findNode('Diagnostic');
    const compileError = findNode('CompileError');
    const unusedError = findNode('UnusedError');
    const fatalError = findNode('FatalError');
    const reporter = findNode('ErrorReporter');

    const edgeBetween = (from: UmlNode, to: UmlNode) =>
      graph.edges.find((e) => e.fromNodeId === from.id && e.toNodeId === to.id);

    const fatalExtends = edgeBetween(fatalError, compileError);
    expect(fatalExtends).toBeDefined();
    expect(fatalExtends!.kind).toBe('extends');
    expect(fatalExtends!.changeKind).toBe('added');

    const reporterComp = edgeBetween(reporter, diagnostic);
    expect(reporterComp).toBeDefined();
    expect(reporterComp!.kind).toBe('composition');
    expect(reporterComp!.changeKind).toBe('added');

    const reporterDep = edgeBetween(reporter, compileError);
    expect(reporterDep).toBeDefined();
    expect(reporterDep!.kind).toBe('dependency');
    expect(reporterDep!.changeKind).toBe('added');

    // No Cartesian fan-out to UnusedError from either ErrorReporter or FatalError!
    expect(edgeBetween(reporter, unusedError)).toBeUndefined();
    expect(edgeBetween(fatalError, unusedError)).toBeUndefined();
    expect(edgeBetween(fatalError, diagnostic)).toBeUndefined();
  });

  it('builds «file» boxes for top-level TS functions, omits .md files, and produces valid non-empty umlGraph for ts and cpp demos', async () => {
    const oldHelpers = `export function keepAlive(): boolean {
  return true;
}

export function formatTag(tag: string): string {
  return tag.trim();
}
`;
    const newHelpers = `export function keepAlive(): boolean {
  return true;
}

export function formatTag(tag: string): string {
  return tag.trim().toUpperCase();
}
`;
    const oldConsumer = `import { formatTag } from './helpers.js';

export function buildLabel(name: string): string {
  return formatTag(name);
}
`;
    const newConsumer = `import { formatTag } from './helpers.js';

export function buildLabel(name: string): string {
  return '[' + formatTag(name) + ']';
}
`;
    const oldClassOnly = `export class Standalone {
  run(): number {
    return 1;
  }
}
`;
    const newClassOnly = `export class Standalone {
  run(): number {
    return 2;
  }
}
`;

    const customSession = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'TS file boxes & md omission' },
      filePairs: [
        { path: 'src/helpers.ts', status: 'modified', oldContent: oldHelpers, newContent: newHelpers },
        { path: 'src/consumer.ts', status: 'modified', oldContent: oldConsumer, newContent: newConsumer },
        { path: 'src/only-class.ts', status: 'modified', oldContent: oldClassOnly, newContent: newClassOnly },
        { path: 'README.md', status: 'modified', oldContent: '# Old\n', newContent: '# New\n' },
      ],
    });

    assertValidGraphRefs(customSession);
    const customGraph = customSession.umlGraph!;
    expect(customGraph.nodes.some((n) => n.qualifiedName.includes('README.md'))).toBe(false);
    expect(customGraph.nodes.some((n) => n.id === 'file:src/only-class.ts')).toBe(false);
    expect(customGraph.nodes.some((n) => n.name === 'Standalone' && n.kind === 'class')).toBe(true);

    const helpersNode = customGraph.nodes.find((n) => n.id === 'file:src/helpers.ts')!;
    expect(helpersNode).toBeDefined();
    expect(helpersNode.kind).toBe('file');
    expect(helpersNode.name).toBe('helpers.ts');
    expect(helpersNode.namespace).toBe('src');
    expect(helpersNode.unchangedPublicCount).toBe(1);
    expect(helpersNode.methods.find((m) => m.name === 'formatTag')?.changeKind).toBe('body_changed');

    const consumerNode = customGraph.nodes.find((n) => n.id === 'file:src/consumer.ts')!;
    expect(consumerNode).toBeDefined();
    expect(
      customGraph.edges.some(
        (e) =>
          e.fromNodeId === consumerNode.id &&
          e.toNodeId === helpersNode.id &&
          e.kind === 'dependency'
      )
    ).toBe(true);

    // Demo Scenario 1: TS
    const tsScenario = await loadDemoScenario('ts');
    const tsSession = await analyzeFilePairs({
      repoRoot: tsScenario.repoRoot,
      baseline: { kind: 'demo', label: 'TS Demo' },
      filePairs: tsScenario.filePairs,
      input: tsScenario.input,
    });
    assertValidGraphRefs(tsSession);
    const tsGraph = tsSession.umlGraph!;
    expect(tsGraph.nodes.length).toBeGreaterThanOrEqual(3);

    const accountRecord = tsGraph.nodes.find((n) => n.name === 'AccountRecord')!;
    expect(accountRecord).toBeDefined();
    expect(accountRecord.kind).toBe('interface');
    expect(accountRecord.unchangedPublicCount).toBe(4);
    expect(accountRecord.decisionIds).toContain('d1');
    expect(tsGraph.nodes.some((n) => n.name === 'AccountStore')).toBe(false);

    const processorFile = tsGraph.nodes.find((n) => n.id === 'file:src/processor.ts')!;
    expect(processorFile).toBeDefined();
    expect(processorFile.kind).toBe('file');
    expect(processorFile.unchangedPublicCount).toBe(1);
    expect(processorFile.unexplainedCount).toBe(1);
    expect(processorFile.decisionIds).toEqual(expect.arrayContaining(['d2', 'd3']));
    expect(processorFile.correspondenceIds.length).toBeGreaterThan(0);

    const normalized = processorFile.methods.find((m) => m.name === 'normalizeAccount')!;
    expect(normalized).toBeDefined();
    expect(normalized.changeKind).toBe('renamed');
    expect(normalized.oldName).toBe('parseUser');
    expect(normalized.decisionIds).toContain('d2');

    expect(
      tsGraph.edges.some(
        (e) =>
          e.fromNodeId === processorFile.id &&
          e.toNodeId === accountRecord.id &&
          e.kind === 'dependency'
      )
    ).toBe(true);

    // Demo Scenario 2: C++
    const cppScenario = await loadDemoScenario('cpp');
    const cppSession = await analyzeFilePairs({
      repoRoot: cppScenario.repoRoot,
      baseline: { kind: 'demo', label: 'CPP Demo' },
      filePairs: cppScenario.filePairs,
      input: cppScenario.input,
    });
    assertValidGraphRefs(cppSession);
    const cppGraph = cppSession.umlGraph!;
    expect(cppGraph.nodes.length).toBeGreaterThanOrEqual(2);

    // Unchanged FrameHeader & header-only clampCount must not emit nodes
    expect(cppGraph.nodes.some((n) => n.name === 'FrameHeader')).toBe(false);
    expect(cppGraph.nodes.some((n) => n.id === 'file:include/packet_buffer.hpp')).toBe(false);

    const packetBuffer = cppGraph.nodes.find((n) => n.qualifiedName === 'app::net::PacketBuffer')!;
    expect(packetBuffer).toBeDefined();
    expect(packetBuffer.kind).toBe('class');
    expect(packetBuffer.unchangedPublicCount).toBeGreaterThanOrEqual(3);
    expect(packetBuffer.decisionIds).toEqual(
      expect.arrayContaining(['cpp-d1', 'cpp-d2', 'cpp-d3'])
    );
    expect(packetBuffer.correspondenceIds.length).toBeGreaterThan(0);

    const decodeFrame = packetBuffer.methods.find((m) => m.name === 'decodeFrame')!;
    expect(decodeFrame).toBeDefined();
    expect(decodeFrame.changeKind).toBe('renamed');
    expect(decodeFrame.oldName).toBe('parseFrame');
    expect(decodeFrame.correspondenceIds).toHaveLength(2);

    const crcFile = cppGraph.nodes.find((n) => n.id === 'file:src/crc_util.c')!;
    expect(crcFile).toBeDefined();
    expect(crcFile.kind).toBe('file');
    expect(crcFile.unexplainedCount).toBe(1);

    // Direct buildUmlGraph empty input sanity check
    expect(
      buildUmlGraph({
        oldUmlFiles: [],
        newUmlFiles: [],
        files: [],
        entities: {},
        correspondences: [],
      })
    ).toEqual({ nodes: [], edges: [] });
  });

  it('handles renamed classes, deleted edges, and upgraded edge kinds without false unchanged-member changes', async () => {
    const oldSrc = `export interface BaseItem {
  id: string;
}

export interface LegacyAudit {
  log(): void;
}

export class LegacyProcessor {
  private itemRef?: BaseItem;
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
      baseline: { kind: 'demo', label: 'Class rename & edge upgrade' },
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

    assertValidGraphRefs(session);
    const graph = session.umlGraph!;
    const baseItem = graph.nodes.find((n) => n.name === 'BaseItem')!;
    const legacyAudit = graph.nodes.find((n) => n.name === 'LegacyAudit')!;
    const processor = graph.nodes.find((n) => n.name === 'ModernProcessor')!;
    expect(baseItem).toBeDefined();
    expect(legacyAudit).toBeDefined();
    expect(processor).toBeDefined();
    expect(processor.changeKind).toBe('renamed');
    expect(processor.oldName).toBe('LegacyProcessor');

    // keepSame stayed unchanged inside the renamed class
    const keepSame = processor.methods.find((m) => m.name === 'keepSame')!;
    expect(keepSame.changeKind).toBe('unchanged');
    expect(processor.unchangedPublicCount).toBe(1);

    // LegacyProcessor had composition (itemRef?: BaseItem), ModernProcessor implements BaseItem -> upgraded to 'implements' with changeKind 'added'
    const upgradedEdge = graph.edges.find(
      (e) => e.fromNodeId === processor.id && e.toNodeId === baseItem.id
    )!;
    expect(upgradedEdge).toBeDefined();
    expect(upgradedEdge.kind).toBe('implements');
    expect(upgradedEdge.changeKind).toBe('added');

    // Removed audit?: LegacyAudit field removes the composition edge -> changeKind 'deleted'
    const deletedEdge = graph.edges.find(
      (e) => e.fromNodeId === processor.id && e.toNodeId === legacyAudit.id
    );
    expect(deletedEdge).toBeDefined();
    expect(deletedEdge!.kind).toBe('composition');
    expect(deletedEdge!.changeKind).toBe('deleted');
  });

  it('excludes untouched sibling classes and preserves unchangedPublicCount inside modified TS namespaces', async () => {
    const oldNs = `export namespace Billing {
  export class InvoiceService {
    public taxRate(): number {
      return 0.2;
    }

    public calculate(amount: number): number {
      return amount * 1.2;
    }
  }

  export class UntouchedSibling {
    public ping(): string {
      return 'pong';
    }
  }
}
`;
    const newNs = `export namespace Billing {
  export class InvoiceService {
    public taxRate(): number {
      return 0.2;
    }

    public calculate(amount: number): number {
      return amount * 1.25;
    }
  }

  export class UntouchedSibling {
    public ping(): string {
      return 'pong';
    }
  }
}
`;

    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'TS namespace scoping' },
      filePairs: [
        { path: 'src/billing.ts', status: 'modified', oldContent: oldNs, newContent: newNs },
      ],
    });

    assertValidGraphRefs(session);
    const graph = session.umlGraph!;

    expect(graph.nodes.some((n) => n.name === 'UntouchedSibling')).toBe(false);
    expect(graph.nodes).toHaveLength(1);

    const invoice = graph.nodes[0]!;
    expect(invoice.qualifiedName).toBe('Billing.InvoiceService');
    expect(invoice.unchangedPublicCount).toBe(1);

    const taxRate = invoice.methods.find((m) => m.name === 'taxRate')!;
    expect(taxRate.changeKind).toBe('unchanged');

    const calculate = invoice.methods.find((m) => m.name === 'calculate')!;
    expect(calculate.changeKind).toBe('body_changed');
  });

  it('omits classes whose only changes are zero-delta reordered methods instead of emitting +0 / -0 cards', async () => {
    const oldSrc = `export class ReorderedOnly {
  public first(): number {
    return 1;
  }

  public second(): number {
    return 2;
  }
}

export class ActuallyChanged {
  public compute(): number {
    return 10;
  }
}
`;
    const newSrc = `export class ReorderedOnly {
  public second(): number {
    return 2;
  }

  public first(): number {
    return 1;
  }
}

export class ActuallyChanged {
  public compute(): number {
    return 20;
  }
}
`;

    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'Zero-delta reordered methods' },
      filePairs: [
        { path: 'src/reordered.ts', status: 'modified', oldContent: oldSrc, newContent: newSrc },
      ],
    });

    assertValidGraphRefs(session);
    const graph = session.umlGraph!;

    expect(graph.nodes.some((n) => n.name === 'ReorderedOnly')).toBe(false);
    expect(graph.nodes.map((n) => n.name)).toEqual(['ActuallyChanged']);
  });
});

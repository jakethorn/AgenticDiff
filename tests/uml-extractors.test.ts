import { describe, expect, it } from 'vitest';
import { parserRegistry } from '../src/core/parser/registry.js';
import '../src/core/parser/ts-extractor.js';
import '../src/core/parser/cpp-extractor.js';

describe('Tree-sitter UML Extractors (TS/JS and C/C++)', () => {
  it('extracts TypeScript classes (including small 0-1 method classes), interfaces, enums, visibility, heritage, fields, methods, top-level functions, and relative imports', async () => {
    const src = `import { BaseService, type Helper } from './base.js';

export class SmallBox extends BaseService implements Serializable {
  private count: number;
  public render(h: Helper): void {
    useInternal();
  }
}

export interface Serializable {
  readonly id: string;
  serialize(): string;
}

export enum Mode {
  Fast,
  Safe,
}

export function runAll(): void {}
function privateHelper(): void {}
`;

    const parsed = await parserRegistry.parseFile('src/small-box.ts', src, 'new');
    expect(parsed.parserMode).toBe('tree-sitter');
    expect(parsed.umlFile).toBeDefined();

    const uml = parsed.umlFile!;
    expect(uml.filePath).toBe('src/small-box.ts');
    expect(uml.language).toBe('typescript');

    // SmallBox
    const smallBox = uml.types.find((t) => t.name === 'SmallBox');
    expect(smallBox).toBeDefined();
    expect(smallBox!.kind).toBe('class');
    expect(smallBox!.exported).toBe(true);
    expect(smallBox!.extendsTypes).toEqual(['BaseService']);
    expect(smallBox!.implementsTypes).toEqual(['Serializable']);

    const countField = smallBox!.fields.find((f) => f.name === 'count');
    expect(countField).toBeDefined();
    expect(countField!.kind).toBe('field');
    expect(countField!.visibility).toBe('private');

    const renderMethod = smallBox!.methods.find((m) => m.name === 'render');
    expect(renderMethod).toBeDefined();
    expect(renderMethod!.kind).toBe('method');
    expect(renderMethod!.visibility).toBe('public');
    expect(renderMethod!.referencedTypeNames).toContain('Helper');
    expect(renderMethod!.bodyReferencedIdentifiers).toContain('useInternal');

    // Serializable
    const serializable = uml.types.find((t) => t.name === 'Serializable');
    expect(serializable).toBeDefined();
    expect(serializable!.kind).toBe('interface');
    expect(serializable!.exported).toBe(true);
    expect(serializable!.fields.find((f) => f.name === 'id')?.kind).toBe('field');
    expect(serializable!.methods.find((m) => m.name === 'serialize')?.kind).toBe('method');

    // Mode
    const modeEnum = uml.types.find((t) => t.name === 'Mode');
    expect(modeEnum).toBeDefined();
    expect(modeEnum!.kind).toBe('enum');
    expect(modeEnum!.exported).toBe(true);
    expect(modeEnum!.fields).toHaveLength(2);
    expect(modeEnum!.fields.map((f) => f.name)).toEqual(['Fast', 'Safe']);
    expect(modeEnum!.fields.every((f) => f.kind === 'enum_value' && f.visibility === 'public')).toBe(true);

    // Top-level functions
    const runAll = uml.topLevelFunctions.find((fn) => fn.name === 'runAll');
    expect(runAll).toBeDefined();
    expect(runAll!.kind).toBe('function');
    expect(runAll!.visibility).toBe('public');

    const privateHelper = uml.topLevelFunctions.find((fn) => fn.name === 'privateHelper');
    expect(privateHelper).toBeDefined();
    expect(privateHelper!.kind).toBe('function');
    expect(privateHelper!.visibility).toBe('private');

    // Imports
    expect(uml.imports).toHaveLength(1);
    expect(uml.imports[0]!.specifier).toBe('./base.js');
    expect(uml.imports[0]!.importedNames).toEqual(['BaseService', 'Helper']);
    expect(uml.imports[0]!.isNamespaceImport).toBeFalsy();
  });

  it('extracts C++ classes, structs, access specifiers, final/base classes, templates, overloads, includes, and skips forward declarations', async () => {
    const header = `#ifndef MXSLC_FATALERROR_H
#define MXSLC_FATALERROR_H

#include "errors/Diagnostic.h"

namespace mxslc {
  class Token;

  class FatalError final : public CompileError {
  public:
    explicit FatalError(string msg);
    FatalError(const Token& tok, string msg);
    const vector<Diagnostic>& diagnostics() const { return diagnostics_; }
  protected:
    void hook();
  private:
    vector<Diagnostic> diagnostics_;
  };

  struct PlainData {
    int value;
  };
}
#endif
`;

    const parsed = await parserRegistry.parseFile('include/errors/FatalError.h', header, 'new');
    expect(parsed.parserMode).toBe('tree-sitter');
    expect(parsed.umlFile).toBeDefined();

    const uml = parsed.umlFile!;
    expect(uml.types.find((t) => t.name === 'Token')).toBeUndefined();

    const fatalError = uml.types.find((t) => t.name === 'FatalError');
    expect(fatalError).toBeDefined();
    expect(fatalError!.kind).toBe('class');
    expect(fatalError!.qualifiedName).toBe('mxslc::FatalError');
    expect(fatalError!.namespace).toBe('mxslc');
    expect(fatalError!.extendsTypes).toEqual(['CompileError']);

    const diagField = fatalError!.fields.find((f) => f.name === 'diagnostics_');
    expect(diagField).toBeDefined();
    expect(diagField!.kind).toBe('field');
    expect(diagField!.visibility).toBe('private');
    expect(diagField!.referencedTypeNames).toContain('Diagnostic');

    const ctors = fatalError!.methods.filter((m) => m.name === 'FatalError');
    expect(ctors).toHaveLength(2);
    expect(ctors[0]!.visibility).toBe('public');
    expect(ctors[1]!.visibility).toBe('public');
    expect(ctors[0]!.signatureHash).not.toBe(ctors[1]!.signatureHash);
    expect(ctors[0]!.isDeclarationOnly).toBe(true);
    expect(ctors[1]!.referencedTypeNames).toContain('Token');

    const diagMethod = fatalError!.methods.find((m) => m.name === 'diagnostics');
    expect(diagMethod).toBeDefined();
    expect(diagMethod!.visibility).toBe('public');
    expect(diagMethod!.referencedTypeNames).toContain('Diagnostic');
    expect(diagMethod!.isDeclarationOnly).toBeFalsy();

    const hookMethod = fatalError!.methods.find((m) => m.name === 'hook');
    expect(hookMethod).toBeDefined();
    expect(hookMethod!.visibility).toBe('protected');
    expect(hookMethod!.isDeclarationOnly).toBe(true);

    const plainData = uml.types.find((t) => t.name === 'PlainData');
    expect(plainData).toBeDefined();
    expect(plainData!.kind).toBe('struct');
    expect(plainData!.qualifiedName).toBe('mxslc::PlainData');
    const valueField = plainData!.fields.find((f) => f.name === 'value');
    expect(valueField).toBeDefined();
    expect(valueField!.visibility).toBe('public');

    expect(uml.imports).toEqual([{ specifier: 'errors/Diagnostic.h', importedNames: [] }]);
  });

  it('extracts C++ out-of-line Class::method definitions and body identifiers from .cpp files', async () => {
    const cpp = `#include "errors/FatalError.h"

namespace mxslc {
  void ErrorReporter::report(const CompileError& e) {
    throw FatalError(e.message());
  }

  static void helper() {}
}
`;

    const parsed = await parserRegistry.parseFile('src/errors/ErrorReporter.cpp', cpp, 'new');
    expect(parsed.parserMode).toBe('tree-sitter');
    expect(parsed.umlFile).toBeDefined();

    const uml = parsed.umlFile!;
    expect(uml.imports).toEqual([{ specifier: 'errors/FatalError.h', importedNames: [] }]);

    expect(uml.outOfLineMethods).toHaveLength(1);
    const report = uml.outOfLineMethods[0]!;
    expect(report.name).toBe('report');
    expect(report.parentQualifiedName).toBe('mxslc::ErrorReporter');
    expect(report.referencedTypeNames).toContain('CompileError');
    expect(report.bodyReferencedIdentifiers).toContain('FatalError');

    const helper = uml.topLevelFunctions.find((fn) => fn.name === 'helper');
    expect(helper).toBeDefined();
    expect(helper!.visibility).toBe('private');
  });

  it('returns umlFile === undefined for non-code .md files', async () => {
    const parsed = await parserRegistry.parseFile('README.md', '# Hello\n\nSome markdown.', 'new');
    expect(parsed.parserMode).toBe('line-fallback');
    expect(parsed.umlFile).toBeUndefined();
  });

  it('handles TS namespace/default imports, #private members, arrow-valued fields, abstract classes, interface extends, and empty TS files', async () => {
    const src = `import path from 'node:path';
import DefaultDep from './default-dep.js';
import * as utils from './utils.js';

export abstract class Widget extends BaseWidget<Item> implements Clickable, Hoverable<State> {
  #secretToken: string;
  protected label?: LabelData;
  public onClick = (ev: MouseEventData): void => {
    dispatchClick(ev);
  };
  abstract draw(): CanvasResult;
  #compute(): number {
    return internalCalc();
  }
}

export interface Clickable extends BaseEventTarget, Focusable {
  disabled: boolean;
}

export const buildWidget = (cfg: WidgetConfig): Widget => {
  return makeWidget(cfg);
};
`;

    const parsed = await parserRegistry.parseFile('src/widget.ts', src, 'new');
    const uml = parsed.umlFile!;
    expect(uml).toBeDefined();

    // External node:path ignored; relative imports kept
    expect(uml.imports).toEqual([
      { specifier: './default-dep.js', importedNames: ['DefaultDep'] },
      { specifier: './utils.js', importedNames: ['utils'], isNamespaceImport: true },
    ]);

    const widget = uml.types.find((t) => t.name === 'Widget')!;
    expect(widget.extendsTypes).toEqual(['BaseWidget']);
    expect(widget.implementsTypes).toEqual(['Clickable', 'Hoverable']);
    expect(widget.fields.find((f) => f.name === '#secretToken')?.visibility).toBe('private');
    expect(widget.fields.find((f) => f.name === 'label')?.visibility).toBe('protected');

    const onClick = widget.methods.find((m) => m.name === 'onClick')!;
    expect(onClick.visibility).toBe('public');
    expect(onClick.referencedTypeNames).toContain('MouseEventData');
    expect(onClick.bodyReferencedIdentifiers).toContain('dispatchClick');

    const draw = widget.methods.find((m) => m.name === 'draw')!;
    expect(draw.isDeclarationOnly).toBe(true);
    expect(draw.referencedTypeNames).toContain('CanvasResult');

    const privMethod = widget.methods.find((m) => m.name === '#compute')!;
    expect(privMethod.visibility).toBe('private');
    expect(privMethod.bodyReferencedIdentifiers).toContain('internalCalc');

    const clickable = uml.types.find((t) => t.name === 'Clickable')!;
    expect(clickable.extendsTypes).toEqual(['BaseEventTarget', 'Focusable']);

    const buildWidget = uml.topLevelFunctions.find((f) => f.name === 'buildWidget')!;
    expect(buildWidget.visibility).toBe('public');
    expect(buildWidget.referencedTypeNames).toContain('WidgetConfig');
    expect(buildWidget.referencedTypeNames).toContain('Widget');
    expect(buildWidget.bodyReferencedIdentifiers).toContain('makeWidget');

    // Empty TS file
    const emptyParsed = await parserRegistry.parseFile('src/empty.ts', '   \n', 'new');
    expect(emptyParsed.umlFile).toEqual({
      filePath: 'src/empty.ts',
      language: 'typescript',
      types: [],
      outOfLineMethods: [],
      topLevelFunctions: [],
      imports: [],
    });
  });

  it('handles C++ templates, enums, friend/using declarations, anonymous namespaces, and header/source signatureHash parity', async () => {
    const hpp = `#pragma once
#include <vector>
#include "core/Base.h"

namespace app {
  enum class Color {
    Red,
    Green = 2
  };

  template <typename T>
  class Repository : public BaseRepo<T>, private NonCopyable {
  public:
    using value_type = T;
    friend class RepoTests;
    void save(const DbEntry& rec);
  };

  void freeApi(int x);
}
`;
    const cpp = `#include "core/Repo.h"

namespace app {
  namespace {
    void internalHelper() {}
  }

  template <typename T>
  void Repository<T>::save(const DbEntry& item) {
    persistRecord(item);
  }
}
`;

    const hppParsed = await parserRegistry.parseFile('include/Repo.hpp', hpp, 'new');
    const cppParsed = await parserRegistry.parseFile('src/Repo.cpp', cpp, 'new');

    const hppUml = hppParsed.umlFile!;
    const cppUml = cppParsed.umlFile!;

    // Only relative/local quoted includes (not <vector>)
    expect(hppUml.imports).toEqual([{ specifier: 'core/Base.h', importedNames: [] }]);

    const colorEnum = hppUml.types.find((t) => t.name === 'Color')!;
    expect(colorEnum.kind).toBe('enum');
    expect(colorEnum.qualifiedName).toBe('app::Color');
    expect(colorEnum.fields.map((f) => f.name)).toEqual(['Red', 'Green']);
    expect(colorEnum.fields.every((f) => f.kind === 'enum_value' && f.visibility === 'public')).toBe(true);

    const repo = hppUml.types.find((t) => t.name === 'Repository')!;
    expect(repo.extendsTypes).toEqual(['BaseRepo', 'NonCopyable']);
    // using & friend skipped from fields
    expect(repo.fields).toHaveLength(0);
    const hppSave = repo.methods.find((m) => m.name === 'save')!;
    expect(hppSave.isDeclarationOnly).toBe(true);
    expect(hppSave.referencedTypeNames).toContain('DbEntry');

    const freeApi = hppUml.topLevelFunctions.find((f) => f.name === 'freeApi')!;
    expect(freeApi.visibility).toBe('public');
    expect(freeApi.isDeclarationOnly).toBe(true);

    // .cpp checks
    const cppSave = cppUml.outOfLineMethods.find((m) => m.name === 'save')!;
    expect(cppSave).toBeDefined();
    expect(cppSave.parentQualifiedName).toBe('app::Repository');
    expect(cppSave.signatureHash).toBe(hppSave.signatureHash);
    expect(cppSave.bodyReferencedIdentifiers).toContain('persistRecord');

    const internalHelper = cppUml.topLevelFunctions.find((f) => f.name === 'internalHelper')!;
    expect(internalHelper.visibility).toBe('private');

    // Empty C++ file
    const emptyCpp = await parserRegistry.parseFile('src/empty.cpp', '', 'new');
    expect(emptyCpp.umlFile).toEqual({
      filePath: 'src/empty.cpp',
      language: 'cpp',
      types: [],
      outOfLineMethods: [],
      topLevelFunctions: [],
      imports: [],
    });
  });

  it('preserves declarator/field type annotations on typed TS arrow functions and React.FC variables', async () => {
    const src = `export class ButtonWidget {
  public onClick: MouseHandler = (ev) => dispatchClick(ev);
}

export const AccountCard: React.FC<{ account: AccountRecord }> = ({ account }) => {
  return renderCard(account);
};
`;

    const parsed = await parserRegistry.parseFile('src/typed-arrows.tsx', src, 'new');
    expect(parsed.parserMode).toBe('tree-sitter');
    const uml = parsed.umlFile!;
    expect(uml).toBeDefined();

    const widget = uml.types.find((t) => t.name === 'ButtonWidget')!;
    const onClick = widget.methods.find((m) => m.name === 'onClick')!;
    expect(onClick).toBeDefined();
    expect(onClick.visibility).toBe('public');
    expect(onClick.typeText).toBe('MouseHandler');
    expect(onClick.referencedTypeNames).toContain('MouseHandler');
    expect(onClick.bodyReferencedIdentifiers).toContain('dispatchClick');

    const accountCard = uml.topLevelFunctions.find((f) => f.name === 'AccountCard')!;
    expect(accountCard).toBeDefined();
    expect(accountCard.visibility).toBe('public');
    expect(accountCard.typeText).toBe('React.FC<{ account: AccountRecord }>');
    expect(accountCard.referencedTypeNames).toContain('AccountRecord');
    expect(accountCard.bodyReferencedIdentifiers).toContain('renderCard');
  });

  it('preserves C++ overloaded operator names containing <, >, and ->', async () => {
    const cpp = `namespace ops {
  template <typename T>
  class StreamBox {
  public:
    bool operator<(const StreamBox& other) const;
    bool operator<=(const StreamBox& other) const;
    bool operator>(const StreamBox& other) const;
    bool operator>=(const StreamBox& other) const;
    auto operator<=>(const StreamBox& other) const;
    StreamBox& operator<<(const Item& item);
    StreamBox& operator>>(Item& item);
    Item* operator->();
  };

  template <typename T>
  StreamBox<T>& StreamBox<T>::operator<<(const Item& item) {
    appendItem(item);
    return *this;
  }

  template <typename T>
  bool StreamBox<T>::operator>(const StreamBox& other) const {
    return compareBox(other);
  }

  template <typename T>
  Item* StreamBox<T>::operator->() {
    return currentPtr();
  }
}
`;

    const parsed = await parserRegistry.parseFile('src/ops.cpp', cpp, 'new');
    expect(parsed.parserMode).toBe('tree-sitter');
    const uml = parsed.umlFile!;
    expect(uml).toBeDefined();

    const streamBox = uml.types.find((t) => t.name === 'StreamBox')!;
    const methodNames = streamBox.methods.map((m) => m.name);
    expect(methodNames).toEqual([
      'operator<',
      'operator<=',
      'operator>',
      'operator>=',
      'operator<=>',
      'operator<<',
      'operator>>',
      'operator->',
    ]);

    const declShiftLeft = streamBox.methods.find((m) => m.name === 'operator<<')!;
    const declGreater = streamBox.methods.find((m) => m.name === 'operator>')!;
    const declArrow = streamBox.methods.find((m) => m.name === 'operator->')!;

    expect(uml.outOfLineMethods).toHaveLength(3);

    const defShiftLeft = uml.outOfLineMethods.find((m) => m.name === 'operator<<')!;
    expect(defShiftLeft).toBeDefined();
    expect(defShiftLeft.parentQualifiedName).toBe('ops::StreamBox');
    expect(defShiftLeft.signatureHash).toBe(declShiftLeft.signatureHash);
    expect(defShiftLeft.bodyReferencedIdentifiers).toContain('appendItem');

    const defGreater = uml.outOfLineMethods.find((m) => m.name === 'operator>')!;
    expect(defGreater).toBeDefined();
    expect(defGreater.parentQualifiedName).toBe('ops::StreamBox');
    expect(defGreater.signatureHash).toBe(declGreater.signatureHash);
    expect(defGreater.bodyReferencedIdentifiers).toContain('compareBox');

    const defArrow = uml.outOfLineMethods.find((m) => m.name === 'operator->')!;
    expect(defArrow).toBeDefined();
    expect(defArrow.parentQualifiedName).toBe('ops::StreamBox');
    expect(defArrow.signatureHash).toBe(declArrow.signatureHash);
    expect(defArrow.bodyReferencedIdentifiers).toContain('currentPtr');
  });
});

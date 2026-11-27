# UML Diff Diagram Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an interactive **UML Diff** tab alongside **Refactor Graph** that extracts changed classes, structs, interfaces, enums, and AST-parsed code files via Tree-sitter, visualizes interface and internal body changes plus inter-node UML relationships laid out with `@dagrejs/dagre`, supports Decision filtering and toggling unchanged public members, and previews actual code diffs in a right-hand Side Diff Preview panel.

**Architecture:** Extend `ParseFileResult` with a side-channel `ExtractedUmlFile` collected from the already-parsed Tree-sitter AST inside two focused modules (`src/core/parser/ts-uml.ts` and `src/core/parser/cpp-uml.ts`), preserving existing entity extraction and 100% line-coverage audit unchanged. Build a pure `buildUmlGraph` module (`src/core/uml-builder.ts`) invoked by `analyzeFilePairs` (`src/core/analyzer.ts`) to populate optional `session.umlGraph`. On the UI side, isolate filtering and `@dagrejs/dagre` positioning in `src/ui/uml-layout.ts`, render interactive HTML class cards over an SVG arrow layer alongside a unified Side Diff Preview panel in `src/ui/components/UmlDiffView.tsx`, and wire the tab into `src/ui/App.tsx`.

**Tech Stack:** TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`), React 19, `web-tree-sitter`, `@dagrejs/dagre`, `lucide-react`, Vite (`vite-plugin-singlefile`), Vitest (Node environment).

**Spec:** `docs/superpowers/specs/2026-11-26-uml-diff-diagram-design.md`

## Global Constraints

- **Single new dependency:** Install only `@dagrejs/dagre` (which bundles its own TypeScript types and ESM build); do not add Mermaid, Cytoscape, or other heavy diagram runtimes.
- **Backward compatibility:** `umlGraph?: UmlGraph` on `DiffSession` and `umlFile?: ExtractedUmlFile` on `ParseFileResult` MUST remain optional so persisted sessions and line-fallback files stay valid.
- **Zero regression on existing AST audit:** Do not modify `CodeEntity` partitioning, `matchWorkspace` scoring, or `CoverageAudit` calculations; existing tests (`tests/engine.test.ts`, `tests/cpp-engine.test.ts`, `tests/merge-view.test.ts`, `tests/server-and-mcp.test.ts`) must keep passing untouched.
- **Module & theme discipline:** Use `NodeNext` `.js` relative import extensions everywhere in `src/` and `tests/`, and style strictly with existing CSS variables in `src/ui/styles.css` for dark/light parity.
- **Clean git hygiene:** Pre-existing uncommitted modifications exist on `main`; do **not** run `git commit` unless explicitly requested by the user.

## Review Focus

- **C++ forward declarations & `final`/template headers:** Forward declarations (`class CompileError;`) must never create empty UML boxes or overwrite real class definitions, and `class FatalError final : public CompileError` must extract base `CompileError` cleanly. *(Pinned in Tasks 2 & 3)*
- **Multi-class C++ headers & `#include` fan-out:** Including a header with multiple changed classes (`A`, `B`, `C`) when a caller only references `B` in a method body must emit a `dependency` edge only to `B`, never to `A` or `C`. *(Pinned in Task 3)*
- **`.cpp`-only edits & dual `.h`+`.cpp` method changes:** Editing only an out-of-line `.cpp` method must synthesize a `«class»` node showing `body_changed`, and editing both `.h` (signature) and `.cpp` (body) must merge into one member tagged `signature_changed` carrying both `correspondenceIds`. *(Pinned in Task 3)*
- **Overloaded C++ methods:** Distinct overloads with the same name (`CompileError(string)` vs `CompileError(const Token&, string)`) must align by `name + signatureHash` without colliding or falsely reporting `signature_changed` when only one overload changed. *(Pinned in Tasks 2 & 3)*
- **Decision/search filtering & edge-less / empty UML graphs:** Filtering by a Decision must drop dangling edges, non-code-only diffs (`.md`/`.txt`) must render the empty state cleanly, and `computeUmlLayout` must handle 0-node and 0-edge graphs without throwing. *(Pinned in Tasks 4 & 5)*

---

### Task 1: UML Core Types, Shared Identifier Helpers, & `@dagrejs/dagre` Setup

**Files:**
- Modify: `package.json` (install `@dagrejs/dagre`)
- Modify: `src/core/types.ts:235-250` (add UML types & `umlGraph?: UmlGraph` on `DiffSession`)
- Modify: `src/core/parser/registry.ts:1-25, 80-95` (add `ExtractedUml*` interfaces, `umlFile?: ExtractedUmlFile` on `ParseFileResult`, and identifier extraction helpers)
- Test: `tests/uml-helpers.test.ts`

**Interfaces:**
- Produces in `src/core/types.ts`:
  - `UmlVisibility`, `UmlNodeKind`, `UmlChangeKind`, `UmlMemberKind`, `UmlEdgeKind`, `UmlEdgeChangeKind`
  - `UmlMember`, `UmlNode`, `UmlEdge`, `UmlGraph` (exact shapes from Spec §5.1)
  - `DiffSession.umlGraph?: UmlGraph`
- Produces in `src/core/parser/registry.ts`:
  - `export interface ExtractedUmlMember { kind: UmlMemberKind; name: string; visibility: UmlVisibility; typeText?: string; signature: string; signatureHash: string; startLine: number; endLine: number; bodyText: string; referencedTypeNames: string[]; bodyReferencedIdentifiers: string[]; isDeclarationOnly?: boolean; }`
  - `export interface ExtractedUmlType { kind: 'class' | 'struct' | 'interface' | 'enum'; name: string; qualifiedName: string; namespace?: string; filePath: string; startLine: number; endLine: number; exported?: boolean; extendsTypes: string[]; implementsTypes: string[]; fields: ExtractedUmlMember[]; methods: ExtractedUmlMember[]; }`
  - `export interface ExtractedUmlOutOfLineMethod extends ExtractedUmlMember { parentQualifiedName: string; filePath: string; }`
  - `export interface ExtractedUmlImport { specifier: string; importedNames: string[]; isNamespaceImport?: boolean; }`
  - `export interface ExtractedUmlFile { filePath: string; language: string; types: ExtractedUmlType[]; outOfLineMethods: ExtractedUmlOutOfLineMethod[]; topLevelFunctions: ExtractedUmlMember[]; imports: ExtractedUmlImport[]; }`
  - `ParseFileResult.umlFile?: ExtractedUmlFile`
  - `export function extractReferencedTypeNames(typeText: string): string[]`
  - `export function extractBodyIdentifiers(bodyText: string): string[]`

- [ ] **Step 1: Install `@dagrejs/dagre`**

Run: `npm install @dagrejs/dagre`
Expected: `package.json` includes `"@dagrejs/dagre"` in `dependencies` and `node_modules/@dagrejs/dagre` installs cleanly.

- [ ] **Step 2: Write failing tests in `tests/uml-helpers.test.ts`**

Write Vitest assertions covering `extractReferencedTypeNames` and `extractBodyIdentifiers`:
1. `extracts type names from C++ templates, pointers, refs, and scoped names while ignoring primitives/STL`:
   - `extractReferencedTypeNames('const std::vector<mxslc::Diagnostic>&')` equals `['Diagnostic']`.
   - `extractReferencedTypeNames('std::unique_ptr<FunctionDefinition>*')` equals `['FunctionDefinition']`.
   - `extractReferencedTypeNames('size_t')` equals `[]`.
2. `extracts type names from TypeScript generics and unions while ignoring built-ins`:
   - `extractReferencedTypeNames('Record<string, FileSummary | undefined>')` equals `['FileSummary']`.
   - `extractReferencedTypeNames('Promise<ReadonlySet<UmlNode>>')` equals `['UmlNode']`.
3. `extracts unique identifier tokens from method bodies while stripping comments and string literals`:
   - `extractBodyIdentifiers('// FakeType\nconst msg = "OtherType"; throw FatalError(reporter);')` includes `'FatalError'` and `'reporter'`, and does NOT include `'FakeType'` or `'OtherType'`.

- [ ] **Step 3: Run tests to verify failure**

Run: `npx vitest run tests/uml-helpers.test.ts`
Expected: FAIL (`extractReferencedTypeNames is not a function`).

- [ ] **Step 4: Add UML types to `src/core/types.ts` and `ExtractedUml*` + helper functions to `src/core/parser/registry.ts`**

- Add the exact `Uml*` types from Spec §5.1 to `src/core/types.ts` and optional `umlGraph?: UmlGraph` on `DiffSession`.
- Add `ExtractedUmlMember`, `ExtractedUmlType`, `ExtractedUmlOutOfLineMethod`, `ExtractedUmlImport`, `ExtractedUmlFile`, and `umlFile?: ExtractedUmlFile` on `ParseFileResult` in `src/core/parser/registry.ts`.
- Implement `extractReferencedTypeNames(typeText: string): string[]`: strip comments/strings, extract scoped or simple identifiers (`[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*`), take the rightmost segment after `::`, filter out a shared builtin/primitive/STL ignore set (`void`, `bool`, `char`, `int`, `float`, `double`, `size_t`, `const`, `string`, `number`, `boolean`, `unknown`, `any`, `never`, `null`, `undefined`, `std`, `vector`, `map`, `set`, `unordered_map`, `unordered_set`, `pair`, `tuple`, `optional`, `variant`, `shared_ptr`, `unique_ptr`, `weak_ptr`, `string_view`, `Array`, `ReadonlyArray`, `Record`, `Map`, `Set`, `ReadonlySet`, `Promise`, `Partial`, `Readonly`, `Pick`, `Omit`, `React`, `FC`, etc.), keep PascalCase or non-primitive names, deduplicate preserving order.
- Implement `extractBodyIdentifiers(bodyText: string): string[]`: strip `/* ... */`, `// ...`, and single/double/template string literals, extract `[A-Za-z_$][A-Za-z0-9_$]*` tokens, deduplicate.

- [ ] **Step 5: Run tests and typecheck to confirm pass**

Run: `npx vitest run tests/uml-helpers.test.ts && npm run typecheck`
Expected: 3/3 tests PASS and `tsc --noEmit` exits 0.

---

### Task 2: Tree-sitter UML Extractors for TypeScript/JS and C/C++

**Files:**
- Create: `src/core/parser/ts-uml.ts`
- Create: `src/core/parser/cpp-uml.ts`
- Modify: `src/core/parser/ts-extractor.ts:505-512, 760-772` (call `extractTsUmlFile` before `tree.delete()`)
- Modify: `src/core/parser/cpp-extractor.ts:800-808, 850-860` (call `extractCppUmlFile` before `tree.delete()`)
- Test: `tests/uml-extractors.test.ts`

**Interfaces:**
- Consumes: `ExtractedUmlFile`, `ExtractedUmlType`, `ExtractedUmlMember`, `ExtractedUmlImport`, `extractReferencedTypeNames`, `extractBodyIdentifiers`, `hashSignature` from `src/core/parser/registry.ts`
- Produces:
  - `export function extractTsUmlFile(rootNode: Parser.SyntaxNode, filePath: string, language: string, lines: string[]): ExtractedUmlFile` in `src/core/parser/ts-uml.ts`
  - `export function extractCppUmlFile(rootNode: Parser.SyntaxNode, filePath: string, language: string, lines: string[]): ExtractedUmlFile` in `src/core/parser/cpp-uml.ts`
  - Populated `ParseFileResult.umlFile` from `parserRegistry.parseFile(...)` for `.ts`/`.tsx`/`.js`/`.jsx`/`.c`/`.h`/`.cpp`/`.hpp` files (and `undefined` for `.md`/`.txt`).

- [ ] **Step 1: Write failing tests in `tests/uml-extractors.test.ts`**

Write tests calling `parserRegistry.parseFile(...)` on real snippets covering:
1. `extracts TypeScript classes (including small 0-1 method classes), interfaces, enums, visibility, heritage, fields, methods, top-level functions, and relative imports`:
   - Parse a TS snippet with:
     - `import { BaseService, type Helper } from './base.js';`
     - `export class SmallBox extends BaseService implements Serializable { private count: number; public render(h: Helper): void { useInternal(); } }`
     - `export interface Serializable { readonly id: string; serialize(): string; }`
     - `export enum Mode { Fast, Safe }`
     - `export function runAll(): void {}` and `function privateHelper(): void {}`
   - Assert `umlFile.types` contains `SmallBox` (`extendsTypes: ['BaseService']`, `implementsTypes: ['Serializable']`, `fields` has `count` with `visibility: 'private'`, `methods` has `render` with `visibility: 'public'`, `referencedTypeNames` includes `'Helper'`, `bodyReferencedIdentifiers` includes `'useInternal'`), `Serializable` (`kind: 'interface'`, field `id`, method `serialize`), `Mode` (`kind: 'enum'`, fields `Fast`, `Safe`).
   - Assert `umlFile.topLevelFunctions` has `runAll` (`visibility: 'public'`) and `privateHelper` (`visibility: 'private'`).
   - Assert `umlFile.imports` has `{ specifier: './base.js', importedNames: ['BaseService', 'Helper'] }`.
2. `extracts C++ classes, structs, access specifiers, final/base classes, templates, overloads, includes, and skips forward declarations`:
   - Parse an MXSL-style header with `#ifndef` include guard, `#include "errors/Diagnostic.h"`, `namespace mxslc { class Token; class FatalError final : public CompileError { public: explicit FatalError(string msg); FatalError(const Token& tok, string msg); const vector<Diagnostic>& diagnostics() const { return diagnostics_; } protected: void hook(); private: vector<Diagnostic> diagnostics_; }; struct PlainData { int value; }; }`.
   - Assert forward declaration `Token` is NOT in `umlFile.types`.
   - Assert `FatalError` has `qualifiedName: 'mxslc::FatalError'`, `namespace: 'mxslc'`, `extendsTypes: ['CompileError']`, `fields` has `diagnostics_` (`visibility: 'private'`, `referencedTypeNames` includes `'Diagnostic'`), `methods` has BOTH overloaded constructors (with distinct `signatureHash` values!), `diagnostics` (`visibility: 'public'`), and `hook` (`visibility: 'protected'`).
   - Assert `PlainData` (`kind: 'struct'`) defaults field `value` to `visibility: 'public'`.
   - Assert `umlFile.imports` includes `{ specifier: 'errors/Diagnostic.h', importedNames: [] }`.
3. `extracts C++ out-of-line Class::method definitions and body identifiers from .cpp files`:
   - Parse a `.cpp` snippet with `#include "errors/FatalError.h"` and `namespace mxslc { void ErrorReporter::report(const CompileError& e) { throw FatalError(e.message()); } static void helper() {} }`.
   - Assert `umlFile.outOfLineMethods` contains `report` with `parentQualifiedName: 'mxslc::ErrorReporter'`, `referencedTypeNames` includes `'CompileError'`, and `bodyReferencedIdentifiers` includes `'FatalError'`.
   - Assert `umlFile.topLevelFunctions` contains `helper` (`visibility: 'private'` because `static`).

- [ ] **Step 2: Run tests to confirm failure**

Run: `npx vitest run tests/uml-extractors.test.ts`
Expected: FAIL (`umlFile` is `undefined`).

- [ ] **Step 3: Implement `src/core/parser/ts-uml.ts`, `src/core/parser/cpp-uml.ts`, and hook into `ts-extractor.ts` / `cpp-extractor.ts`**

- `src/core/parser/ts-uml.ts`:
  - Walk `rootNode.namedChildren` handling `import_statement` (relative specifiers starting with `.`, extracting named specifiers, default imports, and namespace imports), `export_statement`, `class_declaration` / `abstract_class_declaration`, `interface_declaration`, `enum_declaration`, `function_declaration`, and top-level arrow/function `lexical_declaration` / `variable_declaration`.
  - For classes: extract `extends_clause` / `implements_clause` (stripping generic args), walk `class_body` reading `accessibility_modifier` (`public`/`protected`/`private`; `#name` → `private`; default `public`), emit every field (`public_field_definition`/`field_definition` without function init) and every method (`method_definition`/`method_signature`/`abstract_method_signature`/arrow field).
  - For interfaces: walk `interface_body`/`object_type` for `property_signature` (fields) and `method_signature` (methods), plus `extends_type_clause`.
  - For enums: walk `enum_body` emitting `enum_value` fields.
- `src/core/parser/cpp-uml.ts`:
  - Walk top-level nodes recursively unwrapping header include guards (`#ifndef` wrapping file), `namespace_definition` (accumulating `scope`), and `template_declaration`.
  - Record `#include "..."` local includes into `imports`.
  - For `class_specifier` / `struct_specifier`: skip if no `field_declaration_list` body (forward declarations!). Extract `base_class_clause` type identifiers (stripping `public`/`protected`/`private`/`virtual` and `<...>`). Track running `visibility` starting at `'private'` for `class` and `'public'` for `struct`, updated on every `access_specifier` node. Extract `field_declaration` without `function_declarator` as `field` (handling multiple declarators or single declarator, skipping `using_declaration`), and `function_definition` / `field_declaration` with `function_declarator` as `method` (recording `isDeclarationOnly` when no `body`).
  - For `enum_specifier` (with body): extract enumerators as `enum_value` fields.
  - For out-of-line `function_definition` whose declarator contains `::`: push into `outOfLineMethods` with `parentQualifiedName` joined with `scope`.
  - For top-level free functions: push into `topLevelFunctions` (`visibility: 'private'` if `static` or inside anonymous namespace, else `'public'`).
- In `ts-extractor.ts` and `cpp-extractor.ts`: invoke `extractTsUmlFile` / `extractCppUmlFile` right before `tree.delete()` and return `umlFile` on `ParseFileResult`.

- [ ] **Step 4: Run extractor tests and existing engine tests**

Run: `npx vitest run tests/uml-extractors.test.ts tests/engine.test.ts tests/cpp-engine.test.ts && npm run typecheck`
Expected: All tests in all 3 files PASS and `tsc --noEmit` exits 0.

---

### Task 3: Pure UML Diff Graph Builder & `analyzeFilePairs` Integration

**Files:**
- Create: `src/core/uml-builder.ts`
- Modify: `src/core/analyzer.ts:143-210` (collect old/new `ExtractedUmlFile` arrays during parse loop and assign `umlGraph: buildUmlGraph(...)` on returned `DiffSession`)
- Test: `tests/uml-builder.test.ts`

**Interfaces:**
- Consumes: `CodeEntity`, `Correspondence`, `FileSummary`, `UmlGraph`, `UmlNode`, `UmlMember`, `UmlEdge` from `src/core/types.ts`; `ExtractedUmlFile` from `src/core/parser/registry.ts`
- Produces in `src/core/uml-builder.ts`:
  ```ts
  export interface BuildUmlGraphInput {
    oldUmlFiles: readonly ExtractedUmlFile[];
    newUmlFiles: readonly ExtractedUmlFile[];
    files: readonly FileSummary[];
    entities: Readonly<Record<string, CodeEntity>>;
    correspondences: readonly Correspondence[];
  }
  export function buildUmlGraph(input: BuildUmlGraphInput): UmlGraph;
  ```

- [ ] **Step 1: Write failing tests in `tests/uml-builder.test.ts`**

Write Vitest tests calling `analyzeFilePairs(...)` (testing the full pipeline end-to-end!) covering:
1. `merges C++ .h and .cpp class members into one UML box, distinguishes signature vs body changes, and merges dual .h+.cpp edits`:
   - Old/new pairs: `include/ErrorReporter.h` and `src/ErrorReporter.cpp` where:
     - `report(int)` changes signature in `.h` AND body in `.cpp` to `report(const CompileError&)` → single method row tagged `signature_changed` with `oldSignature`, `correspondenceIds.length === 2` (both `.h` and `.cpp`!).
     - `throw_if_errors()` only changes body in `.cpp` → single method row tagged `body_changed`.
     - `has_errors()` is unchanged public → `changeKind: 'unchanged'`, counted in `unchangedPublicCount`.
     - `add()` is newly added private method → `changeKind: 'added'`, `visibility: 'private'`.
   - Assert one single `UmlNode` for `mxslc::ErrorReporter` with both `filePaths` (`include/ErrorReporter.h`, `src/ErrorReporter.cpp`).
2. `synthesizes a class UML node when only the .cpp file changed (header untouched)`:
   - Single modified file `src/ClassDef.cpp` editing `void mxslc::ClassDef::recover() const` body.
   - Assert `session.umlGraph.nodes` contains one `«class»` node `mxslc::ClassDef` with method `recover` (`changeKind: 'body_changed'`).
3. `handles C++ overloaded methods without false signature_changed collisions`:
   - Header has `CompileError(string msg)` (unchanged) and `CompileError(const Token& tok, string msg)` (body/param changed or added) → unchanged overload stays `unchanged`, changed overload gets its true `changeKind`.
4. `resolves extends, implements, composition, and body-scoped #include/import dependencies without Cartesian fan-out, and diff-tags edges`:
   - C++ multi-class header `include/errors.h` defines 3 added/modified classes `Diagnostic`, `CompileError`, `UnusedError`; `include/FatalError.h` defines added `FatalError : public CompileError`; `src/reporter.cpp` includes `"errors.h"`, defines `ErrorReporter` with field `vector<Diagnostic> diags_` and method `report()` whose body executes `throw CompileError(...)` (never referencing `UnusedError`).
   - Assert edges:
     - `FatalError` → `CompileError`: `kind: 'extends'`, `changeKind: 'added'`.
     - `ErrorReporter` → `Diagnostic`: `kind: 'composition'`.
     - `ErrorReporter` → `CompileError`: `kind: 'dependency'`.
     - NO edge from `ErrorReporter` to `UnusedError` (zero Cartesian fan-out!).
5. `emits file boxes for top-level functions, omits non-code files, and populates umlGraph on both built-in ts and cpp demo fixtures`:
   - Run `analyzeFilePairs` with an added `.md` file + modified `.ts` file with top-level exported function change → `.md` omitted, `.ts` produces a `«file»` box; run on `loadDemoScenario('ts')` and `loadDemoScenario('cpp')` and assert `session.umlGraph.nodes.length > 0` with valid `decisionIds` and `correspondenceIds` on nodes/members.

- [ ] **Step 2: Run tests to confirm failure**

Run: `npx vitest run tests/uml-builder.test.ts`
Expected: FAIL (cannot resolve `../src/core/uml-builder.js` / `session.umlGraph` is `undefined`).

- [ ] **Step 3: Implement `src/core/uml-builder.ts` and integrate into `src/core/analyzer.ts`**

Implement `buildUmlGraph` in `src/core/uml-builder.ts` following Spec §5.3:
- Merge types + out-of-line methods per side (`old`, `new`), matching `.cpp` out-of-line methods to header declarations by `parentQualifiedName` (or unique short class name fallback) and merging declaration+definition pairs by `name + signatureHash` (or unique name if single overload). Synthesize a `class` shell when out-of-line methods have no header definition on that side.
- Match correspondences to members by overlapping `(filePath, startLine..endLine)` against entities referenced in `correspondences` (`oldEntityIds` / `newEntityIds`).
- Align old vs new type nodes (by `qualifiedName` or matched correspondence), align fields and methods (1. exact `name + signatureHash`, 2. shared matched `Correspondence` → `renamed` if name differs, else `signature_changed`/`body_changed`, 3. unmatched same `name` → `signature_changed` if single remaining pair), and classify each member's `changeKind`.
- Build `«file»` nodes for AST files with changed top-level functions (skipping files that have zero changed top-level functions).
- Filter to changed nodes only, aggregate `correspondenceIds`, `decisionIds`, `unexplainedCount`, `lineDelta`, and `unchangedPublicCount`.
- Compute old-side and new-side edges strictly between kept changed nodes using precedence `extends` (4) > `implements` (3) > `composition` (2) > `dependency` (1), scoping `#include`/`import` edges per Spec §5.3 step 5 (no Cartesian fan-out), and diff old vs new edges into `added` / `deleted` / `unchanged`.
- Wire `oldUmlFiles` / `newUmlFiles` collection and `umlGraph: buildUmlGraph(...)` into `src/core/analyzer.ts`.

- [ ] **Step 4: Run builder tests and full core suite**

Run: `npx vitest run tests/uml-builder.test.ts tests/engine.test.ts tests/cpp-engine.test.ts && npm run typecheck`
Expected: All tests PASS and `tsc --noEmit` exits 0.

---

### Task 4: Pure UML Filtering & `@dagrejs/dagre` Layout Engine

**Files:**
- Create: `src/ui/uml-layout.ts`
- Test: `tests/uml-layout.test.ts`

**Interfaces:**
- Consumes: `UmlGraph`, `UmlNode`, `UmlMember`, `UmlEdge` from `src/core/types.ts`; `@dagrejs/dagre`
- Produces in `src/ui/uml-layout.ts`:
  ```ts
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
  export function filterUmlGraph(graph: UmlGraph, options: UmlFilterOptions): FilteredUmlGraph;
  export function computeUmlLayout(graph: FilteredUmlGraph): UmlLayoutResult;
  ```

- [ ] **Step 1: Write failing tests in `tests/uml-layout.test.ts`**

Write tests covering:
1. `filters nodes by decisionId and drops edges whose endpoint is filtered out`:
   - Graph with nodes A (`d1`), B (`d1`), C (`d2`) and edges `A→B`, `B→C`.
   - Filtering `decisionId: 'd1'` keeps `[A, B]` and `[A→B]` only (`B→C` dropped).
2. `hides unchanged members by default and reveals unchanged public (not private) members when toggled globally or per-node`:
   - Node with 1 changed method, 2 unchanged public methods, 1 unchanged private method.
   - Default (`showUnchangedPublic: false`): `visibleMethods` has 1 item, `hiddenUnchangedPublicCount === 2`.
   - With `showUnchangedPublic: true` (or `expandedUnchangedNodeIds` containing node id): `visibleMethods` has 3 items (unchanged private still hidden), `hiddenUnchangedPublicCount === 0`.
3. `filters nodes by searchQuery matching node name, namespace, filePath, or member names`:
   - Searching a member name retains its owning node and drops unrelated nodes.
4. `computes non-overlapping dagre coordinates and valid SVG edge paths, and handles empty / edge-less graphs`:
   - 0-node graph returns `{ nodes: [], edges: [], width: 0, height: 0 }`.
   - 3-node inheritance chain `C → B → A` places nodes with finite positive dimensions, zero bounding-box overlaps, and non-empty `M ...` SVG path strings.

- [ ] **Step 2: Run tests to confirm failure**

Run: `npx vitest run tests/uml-layout.test.ts`
Expected: FAIL (cannot resolve `../src/ui/uml-layout.js`).

- [ ] **Step 3: Implement `src/ui/uml-layout.ts`**

- `filterUmlGraph`: filter nodes by `decisionId` and `searchQuery`; within each kept node, filter `fields` and `methods` to changed members (matching `decisionId` when a specific decision is selected, or all changed members when `'all'`) plus unchanged `public` members when `showUnchangedPublic` or `expandedUnchangedNodeIds?.has(node.id)` is true; compute `hiddenUnchangedPublicCount`; keep only edges where both `fromNodeId` and `toNodeId` remain in kept nodes.
- `computeUmlLayout`:
  - Return empty result if `graph.nodes.length === 0`.
  - Estimate node dimensions deterministically (`width` clamped e.g. `260..340px` based on longest header/member label, `height` from header + compartment padding + `24px` per visible member + optional footer pill).
  - Configure `new dagre.graphlib.Graph()` with `{ rankdir: 'TB', nodesep: 48, ranksep: 64, marginx: 36, marginy: 36 }`.
  - Add nodes (sorted deterministically by `namespace`/`qualifiedName`) and edges, run `dagre.layout(g)`.
  - Convert dagre center-coordinates `(x, y)` to top-left `(x - width / 2, y - height / 2)` and convert edge waypoints (`points`) into smooth SVG path `d` strings plus midpoint `(labelX, labelY)`.

- [ ] **Step 4: Run layout tests and typecheck**

Run: `npx vitest run tests/uml-layout.test.ts && npm run typecheck`
Expected: 4/4 tests PASS and `tsc --noEmit` exits 0.

---

### Task 5: Interactive `<UmlDiffView />` Tab, Side Diff Preview Panel, & Theme Styles

**Files:**
- Create: `src/ui/components/UmlDiffView.tsx`
- Modify: `src/ui/App.tsx:1-45, 620-660, 950-1010` (add `'uml'` to `ActiveTab`, add `UML Diff` tab button next to `Refactor Graph`, render `<UmlDiffView />`)
- Modify: `src/ui/styles.css` (add `.uml-*` layout, toolbar, canvas, card, SVG edge, and side preview styles)
- Test: `tests/uml-view.test.ts`

**Interfaces:**
- Consumes: `DiffSession`, `ReviewState`, `ApprovalStatus`, `UmlNode`, `UmlMember` from `src/core/types.ts`; `buildMergedFileView` from `src/core/merge-file-view.ts`; `filterUmlGraph`, `computeUmlLayout` from `src/ui/uml-layout.ts`; `DiffLinesTable` from `src/ui/components/DiffLinesTable.tsx`
- Produces in `src/ui/components/UmlDiffView.tsx`:
  ```ts
  export interface UmlDiffViewProps {
    session: DiffSession;
    reviewState: ReviewState;
    bufferLines: number;
    onSetCorrespondencesStatus: (corrIds: string[], status: ApprovalStatus) => void;
    onOpenInWorkspace: (filePath: string) => void;
  }
  export const UmlDiffView: React.FC<UmlDiffViewProps>;
  ```

- [ ] **Step 1: Write failing SSR tests in `tests/uml-view.test.ts`**

Write Vitest tests using `renderToStaticMarkup`:
1. `renders empty state when session has no changed UML code nodes (e.g. docs-only diff)`:
   - Session with `umlGraph: { nodes: [], edges: [] }` renders `"No changed code classes or functions to diagram"`.
2. `renders UML class cards, visibility symbols, diff badges, SVG edges, decision selector, unchanged-public toggle, and side diff preview`:
   - Build a real `DiffSession` via `analyzeFilePairs` from `loadDemoScenario('cpp')` (which has decisions + classes + `.hpp`/`.cpp` methods).
   - Render `<UmlDiffView />` and assert HTML contains:
     - Decision `<select>` (`All Decisions`)
     - `"Show unchanged public"` toggle button
     - `.uml-card` class boxes and `<svg` with UML arrow `<marker` definitions (`uml-arrow-extends`, `uml-arrow-implements`, `uml-arrow-composition`, `uml-arrow-dependency`)
     - Side diff preview pane (`.uml-preview-pane`) rendering the selected node's diff via `.diff-scroll`.

- [ ] **Step 2: Run tests to confirm failure**

Run: `npx vitest run tests/uml-view.test.ts`
Expected: FAIL (cannot resolve `../src/ui/components/UmlDiffView.js`).

- [ ] **Step 3: Implement `src/ui/components/UmlDiffView.tsx`, wire tab in `src/ui/App.tsx`, and add styles in `src/ui/styles.css`**

- Implement `UmlDiffView.tsx`:
  - State: `decisionFilter` (`'all'`), `searchQuery` (`''`), `showUnchangedPublic` (`false`), `expandedUnchangedNodes` (`Set<string>`), `selected` (`{ nodeId: string; memberId?: string } | null`, auto-initialized to first visible node), `previewOpen` (`true`), `zoom` (`1`), `pan` (`{ x: 0, y: 0 }`).
  - Toolbar: Decision dropdown (when `session.decisions.length > 0`), search input (`Filter classes, files, members…`), `Show unchanged public` toggle chip, legend chips for edge kinds (`extends`, `implements`, `composition`, `dependency`) and member diff pills (`sig`, `body`), zoom `-` / `%` / `+` / `Fit` controls, and `Hide/Show Preview` toggle button.
  - Interactive Pan/Zoom Canvas:
    - Pointer-drag pan on empty canvas background (ignoring clicks on `.uml-card` buttons); `Ctrl`/wheel zoom; `Fit` calculates scale to fit layout bounding box cleanly inside the viewport container.
    - SVG layer (`position: absolute; inset: 0; pointer-events: none;`) defining crisp SVG `<marker>` shapes (hollow triangle for `extends`/`implements`, filled diamond for `composition`, open chevron for `dependency` — with variants for `added` green, `deleted` red, `unchanged` muted, and highlighted accent). When a node is selected, edges connected to `selected.nodeId` highlight cleanly while unrelated edges dim (`opacity: 0.2`).
    - HTML card layer positioning each `LaidOutUmlNode` via `style={{ left: x, top: y, width }}`:
      - Clickable header selects `{ nodeId: node.id }` (showing whole-node diff across all `node.filePaths`).
      - Fields & Methods compartments render visibility (`+`/`#`/`-`), signature, and diff badge (`+`, `-`, `rename`, `sig`, `body`; muted if `unchanged`). Clicking a member row selects `{ nodeId: node.id, memberId: member.id }`.
      - Clicking `+ N unchanged public` footer toggles `node.id` in `expandedUnchangedNodes`.
  - Right-hand **Side Diff Preview** pane (`.uml-preview-pane`, ~460px wide on desktop):
    - Displays selected node title + stereotype + member subtitle (if a specific member is selected) + Approve / Flag buttons + `"Open in Workspace"` button (jumps to Workspace filtered to the first `filePath`).
    - Renders unified `DiffLinesTable` for each touched file (using `buildMergedFileView(fp, corrsForFile, session.entities, session.fileContexts[fp], bufferLines)` so C++ `.h` and `.cpp` diffs stack cleanly one after another when a merged class or dual-edited method is selected!).
- Wire into `src/ui/App.tsx`:
  - Update `type ActiveTab = 'workspace' | 'uml' | 'graph' | 'raw';`.
  - Add **UML Diff** tab button right next to **Refactor Graph** (using `Boxes` or `Share2` / `Component` icon from `lucide-react`).
  - Render `<UmlDiffView />` when `activeTab === 'uml'`, passing `session`, `reviewState`, `bufferLines`, `onSetCorrespondencesStatus={handleSetCorrespondencesStatus}`, and `onOpenInWorkspace={(fp) => { setActiveTab('workspace'); setSelection({ kind: 'file', path: fp }); handleSetFileCardCollapsed(fp, false); }}`.
- Add theme-matched `.uml-*` rules in `src/ui/styles.css` using only existing CSS variables (`--bg-*`, `--text-*`, `--border-*`, `--accent*`, `--success*`, `--warning*`, `--danger*`, `--purple*`).

- [ ] **Step 4: Run full verification suite (tests, typecheck, production UI & server build)**

Run: `npm test && npm run typecheck && npm run build`
Expected:
- All Vitest test files (new UML test files + all 9 existing test files) PASS with 0 failures.
- `tsc --noEmit` exits 0.
- `vite build` produces `dist/ui/index.html` and `tsc -p tsconfig.server.json` exits 0.

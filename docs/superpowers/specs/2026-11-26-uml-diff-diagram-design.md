# UML Diff Diagram Design Specification

**Date:** 2026-11-26  
**Size:** Project (touches Tree-sitter AST extractors, `DiffSession` data model, a new pure UML diff builder, a new interactive UML tab with layout engine, and a side diff preview panel)

## 1. Intent & Why

When reviewing multi-file changes—especially in larger C++ or TypeScript repositories like MXSL (~160 changed files across error hierarchies, statements, runtime, and bindings)—staring at individual file diffs makes it hard to see how edits fit together in the larger architecture. Reviewers need an architectural "big picture" view that shows only the classes, interfaces, structs, enums, and code files that changed, highlights how their public interfaces and internal implementations shifted, connects them by real structural relationships, and lets you inspect the actual code diff right beside the diagram.

## 2. Goals, Non-Goals, & Anti-Goals

### Goals
- Add a new **UML Diff** tab living alongside **Workspace**, **Refactor Graph**, and **Raw Diff** in [App.tsx](file:///c:/Users/jaket/Documents/Repos/AgenticDiffChecker/src/ui/App.tsx).
- Include **only changed classes/structs/interfaces/enums and changed AST-parsed code files** (`parserMode === 'tree-sitter'`); omit unchanged files and non-code fallback files (`.md`, `.txt`, `.json`, `.css`, test fixtures, etc.).
- **Merge C++ `.h`/`.hpp` declarations and `.cpp`/`.cc` out-of-line definitions** of the same class into a single unified UML class box (and still render a class box when only the `.cpp` methods changed).
- Display **per-member diffs** inside each box:
  - Visibility markers (`+` public, `#` protected, `-` private) where applicable.
  - Attributes/fields compartment and operations/methods/functions compartment.
  - Distinct diff classification for every changed member: **added** (`+`), **deleted** (`-`), **renamed** (`old → new`), **signature changed** (`sig`), and **body-only / internal change** (`body`).
  - **Changed members only by default**, with a toolbar toggle (**Show unchanged public**) to expand untouched public members for fuller API context without bloating boxes by default.
- Render **UML relationships strictly between changed nodes**:
  - Inheritance (`extends`) — solid line with hollow triangle arrowhead.
  - Interface realization (`implements`) — dashed line with hollow triangle arrowhead.
  - Composition / association (field/property whose type references another changed type) — solid line with diamond/open arrow.
  - Dependency (method/function parameter or return type referencing another changed type, or `#include` / `import` between changed files/modules) — dashed line with open arrow.
  - Tag edges as `added`, `deleted`, or `unchanged` so newly introduced or removed relationships stand out visually.
- **Decision filtering** (matching Workspace and Refactor Graph): filter the diagram to a selected Agent Decision (or `All Decisions`), plus a quick text search filter to narrow large diagrams.
- **Interactive Side Diff Preview panel**: clicking a class/file box header shows all changed code for that class/file (across both `.h` and `.cpp` if merged) in a side preview panel next to the diagram; clicking an individual member row focuses the side preview directly on that member's diff. Clicking any node also highlights its directly connected incoming/outgoing edges and dims unrelated edges.
- **Pan, zoom, and fit-to-view** controls so large diagrams (30–50+ changed boxes on repos like MXSL) stay navigable.

### Non-Goals
- Replacing or modifying the existing **Refactor Graph** tab.
- Showing unchanged classes/files from the rest of the repository (e.g., third-party bases like `std::exception` or untouched base classes in unchanged files).
- Full cross-file type inference, C++ macro expansion, or compiler-grade symbol resolution (Tree-sitter AST + lexical identifier matching within changed files is sufficient).
- Editing code or dragging/saving manual node positions to disk.
- Support for languages beyond the currently registered Tree-sitter extractors (TypeScript/TSX/JavaScript/JSX and C/C++).

### Anti-Goals
- Turning C++ forward declarations (`class Token;`, `class CompileError;`) into empty ghost UML boxes or clobbering real class definitions.
- Breaking existing entity extraction, symbol matching, or the deterministic 100% changed-line coverage audit in `analyzer.ts` / `matcher.ts`.
- Bloating the single-file MCP App HTML bundle (`dist/ui/index.html`) with multi-megabyte diagram runtimes like Mermaid.js.
- Showing unreadable full-width side-by-side tables crammed inside a narrow side diff preview pane (side preview should default to unified diff layout).

## 3. Constraints
- **Layout dependency:** Add `@dagrejs/dagre` (plus `@types/dagre` if needed) as the single new pure-JS dependency for hierarchical layered UML layout with crossing minimization; avoid heavy browser diagram suites (e.g., Mermaid, Cytoscape, JointJS).
- **Backward compatibility:** Make `umlGraph?: UmlGraph` an optional field on `DiffSession` so previously saved sessions on disk load without migration errors.
- **Zero regression on existing audit:** UML extraction must run as a side-channel metadata pass during existing Tree-sitter parsing (reusing the already-parsed syntax tree, not parsing twice) and must not alter `CodeEntity` line partitioning or `CoverageAudit` calculations.
- **Theme parity & ESM discipline:** Follow existing CSS custom properties in [styles.css](file:///c:/Users/jaket/Documents/Repos/AgenticDiffChecker/src/ui/styles.css) for dark and light modes, strict TypeScript (`noUncheckedIndexedAccess: true`), and `NodeNext` `.js` relative imports.

## 4. Approaches Considered

1. **Server-side Tree-sitter UML extraction + interactive HTML/SVG canvas with `@dagrejs/dagre` *(chosen — agent's call after user delegated approach decision)***  
   Extends [ts-extractor.ts](file:///c:/Users/jaket/Documents/Repos/AgenticDiffChecker/src/core/parser/ts-extractor.ts) and [cpp-extractor.ts](file:///c:/Users/jaket/Documents/Repos/AgenticDiffChecker/src/core/parser/cpp-extractor.ts) to extract structured UML declarations (visibility, fields, methods, base types, type references, imports/includes) from the existing Tree-sitter parse tree, builds a diffed `UmlGraph` in `src/core/uml-builder.ts`, and renders themed interactive HTML class/file cards over an SVG arrow layer laid out by `@dagrejs/dagre`, alongside a right-hand Side Diff Preview panel.  
   *Why chosen:* Real Tree-sitter parsing handles C++ access specifiers, `final`, namespaces, forward declarations, and template field types accurately (critical for MXSL), `@dagrejs/dagre` (~30 KB) minimizes edge crossings on 30–50 box graphs, and HTML cards give crisp clickable member rows and theme parity.
2. **Same Tree-sitter UML extraction + zero-dependency custom layered layout *(not chosen)***  
   Avoids adding `@dagrejs/dagre`, but yields substantially more edge crossings on dense real-world inheritance/dependency graphs.
3. **Client-only regex derivation from existing `DiffSession` *(not chosen)***  
   Requires no schema or extractor changes, but fails on C++ multi-line `public:`/`private:` blocks, templates, inheritance clauses, and small unsplit classes.
4. **Mermaid.js `classDiagram` *(dropped)***  
   Adds ~2 MB+ to the single-file HTML bundle, clashes with custom theme variables, and cannot cleanly drive per-member click-to-preview or custom diff badges.

## 5. Architecture & Data Model

### 5.1 Core Types (`src/core/types.ts`)
Add optional `umlGraph?: UmlGraph` to `DiffSession` and define:

- `UmlVisibility = 'public' | 'protected' | 'private'`
- `UmlNodeKind = 'class' | 'struct' | 'interface' | 'enum' | 'file'`
- `UmlChangeKind = 'added' | 'deleted' | 'renamed' | 'signature_changed' | 'body_changed' | 'unchanged'`
- `UmlMemberKind = 'field' | 'method' | 'function' | 'enum_value'`
- `UmlEdgeKind = 'extends' | 'implements' | 'composition' | 'dependency'`
- `UmlEdgeChangeKind = 'added' | 'deleted' | 'unchanged'`

```ts
export interface UmlMember {
  id: string;
  kind: UmlMemberKind;
  name: string;
  oldName?: string;            // populated when changeKind === 'renamed'
  visibility: UmlVisibility;
  typeText?: string;           // field type or return type summary
  signature: string;           // concise display signature, e.g. "format(): Diagnostic"
  oldSignature?: string;       // populated when signature_changed or renamed
  changeKind: UmlChangeKind;
  correspondenceIds: string[]; // links to session.correspondences for side preview (may hold both .h & .cpp)
  filePaths: string[];
  decisionIds: string[];
  lineRange?: { filePath: string; startLine: number; endLine: number };
}

export interface UmlNode {
  id: string;                  // canonical key: qualifiedName for types, "file:<path>" for module boxes
  kind: UmlNodeKind;
  name: string;                // short display name (e.g. "CompileError" or "file-tree.ts")
  qualifiedName: string;       // e.g. "mxslc::CompileError" or "src/core/file-tree.ts"
  namespace?: string;          // e.g. "mxslc::statements" or folder path for file boxes
  filePaths: string[];         // one or more repo-relative paths (e.g. [.h, .cpp] merged)
  changeKind: 'added' | 'deleted' | 'modified' | 'renamed';
  oldName?: string;
  fields: UmlMember[];
  methods: UmlMember[];
  unchangedPublicCount: number;
  correspondenceIds: string[]; // all changed correspondences belonging to this node
  decisionIds: string[];
  unexplainedCount: number;
  lineDelta: { added: number; deleted: number };
}

export interface UmlEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  kind: UmlEdgeKind;
  changeKind: UmlEdgeChangeKind;
  label?: string;              // optional concise label (e.g. field name or "uses")
}

export interface UmlGraph {
  nodes: UmlNode[];
  edges: UmlEdge[];
}
```

### 5.2 Per-File Raw UML Extraction (`src/core/parser/registry.ts`, `ts-extractor.ts`, `cpp-extractor.ts`)
Extend `ParseFileResult` with an optional `umlFile?: ExtractedUmlFile` populated by Tree-sitter extractors while walking the already-parsed tree (line-fallback leaves `umlFile` undefined):

- **Raw extracted types (`ExtractedUmlType`)**:
  - `kind: 'class' | 'struct' | 'interface' | 'enum'`
  - `name`, `qualifiedName`, `namespace?`, `filePath`, `startLine`, `endLine`, `exported?`
  - `extendsTypes: string[]`, `implementsTypes: string[]`
  - `fields: ExtractedUmlMember[]` (individual fields/properties with `name`, `visibility`, `typeText`, `referencedTypeNames: string[]`, `startLine`, `endLine`, `signature`, `signatureHash`)
  - `methods: ExtractedUmlMember[]` (individual methods/constructors/destructors with `name`, `visibility`, `signature`, `signatureHash`, `referencedTypeNames: string[]`, `startLine`, `endLine`, `bodyText`, `isDeclarationOnly?: boolean`)
  - **C++ rules**:
    - Skip forward declarations (`class Foo;` with no `body` node).
    - Respect `access_specifier` (`public:`, `protected:`, `private:`), defaulting to `private` for `class` and `public` for `struct`.
    - Handle `final`, nested namespaces (`namespace a::b`), header include guards, and templates (strip template args when recording base/referenced type names).
    - Extract `base_class_clause` into `extendsTypes`.
    - Extract out-of-line `Class::method` definitions in `.cpp` files into `outOfLineMethods` keyed by normalized `parentQualifiedName` so the builder merges them with the class definition (or synthesizes a class node if only the `.cpp` file changed).
    - Extract `#include "..."` paths into `fileImports` (`{ specifier: string }`).
    - Also capture identifier tokens from method/function bodies (`bodyReferencedIdentifiers: string[]`) so `#include`-backed dependencies only connect to types actually used in the body.
  - **TypeScript/JS rules**:
    - Extract `class_declaration`, `abstract_class_declaration`, `interface_declaration`, `enum_declaration` regardless of size (even small classes with 0–1 methods).
    - Parse `extends_clause` → `extendsTypes` and `implements_clause` → `implementsTypes`.
    - Parse `accessibility_modifier` on fields/methods (defaulting to `public`; `#privateField` → `private`).
    - Extract individual `public_field_definition` / `field_definition` / `property_signature` / `method_definition` / `method_signature` / `enum_assignment`.
    - Extract top-level functions and React components (`function`, `const Foo = () => ...`) into `topLevelFunctions` with `visibility: exported ? 'public' : 'private'`.
    - Extract relative `import ... from './...'` statements into `fileImports` with both the path specifier and explicitly imported symbol names (`{ specifier: string; importedNames: string[] }`), plus `bodyReferencedIdentifiers` on methods/functions.
- **Referenced type extraction**: Collect capitalised / scoped type identifiers from field type annotations and method parameter/return type annotations (excluding language primitives like `string`, `number`, `boolean`, `void`, `int`, `size_t`, `bool`, `char`, `auto`, `const`, `std`, `vector`, `unique_ptr`, `shared_ptr`, `Record`, `Array`, `Promise`, `Set`, `Map`, etc.) so template-wrapped types like `vector<Diagnostic>` or `Record<string, FileSummary>` yield `Diagnostic` / `FileSummary`.

### 5.3 Pure UML Diff Builder (`src/core/uml-builder.ts`)
Runs in `analyzeFilePairs` right after `matchWorkspace(...)`:

1. **Merge `.h` + `.cpp` per side (`old` and `new`)**:
   - Group `ExtractedUmlType` by normalized `qualifiedName` (falling back to unique short `name` when namespaces match or a `.cpp` file uses `using namespace ...`).
   - Attach `outOfLineMethods` onto their matching class on each side; when a method exists as both a declaration in `.h` and a definition in `.cpp` (matched by name + `signatureHash` or unique overload), merge them into one logical method entry retaining the `.h` visibility and BOTH file/line locations.
   - If an out-of-line `.cpp` method has no corresponding class declaration in the changed files (because the `.h` file was unchanged), synthesize a `kind: 'class'` container for that `parentQualifiedName` containing its changed `.cpp` methods.
2. **Align old vs. new nodes & members**:
   - Match old and new types by `qualifiedName`, or via matched `correspondences` (handles renamed/moved classes!).
   - Match old and new members within a class (or top-level functions within a file) by:
     1. Exact `name` + `signatureHash`,
     2. Correspondence linkage (old/new entity line overlap with a matched `Correspondence` — handles renamed methods/functions!),
     3. Same `name` with different `signatureHash` → classified as `signature_changed` (keeping `oldSignature` and `signature`).
   - Classify each member:
     - Only in `new` → `added`
     - Only in `old` → `deleted`
     - Matched with different name → `renamed` (sets `oldName`, `oldSignature`)
     - Matched with different `signatureHash` → `signature_changed` (sets `oldSignature`)
     - Matched with identical `signatureHash` and changed body/correspondence (`corr.kind !== 'unchanged'`) → `body_changed`
     - Identical → `unchanged`
   - Link each member to all overlapping `Correspondence` IDs from `matched.correspondences` (so a C++ method changed in both `.h` and `.cpp` links both correspondences) and aggregate `decisionIds`, `unexplainedCount`, and `lineDelta` onto the owning `UmlNode`.
3. **File/module boxes (`kind: 'file'`)**:
   - For any changed AST-parsed file that contains changed top-level functions/components (not inside a class/struct/interface/enum), create a `«file»` node holding those top-level functions (public = `exported` or non-`static` C/C++ free functions; private = non-exported TS or `static`/anonymous-namespace C/C++ helpers).
   - Files whose *only* changes are inside classes/structs/interfaces/enums do **not** emit a redundant duplicate `«file»` box.
4. **Filter to changed nodes only**:
   - Drop any `UmlNode` that has zero changed members, is not itself `added`/`deleted`/`renamed`, and has no changed inheritance/header (`correspondenceIds.length === 0`).
   - Compute `unchangedPublicCount` on every kept node.
5. **Compute edges between kept changed nodes only**:
   - **Type-level relationships**: Resolve `extendsTypes` → `extends`, `implementsTypes` → `implements`, field `referencedTypeNames` → `composition`, and method/function parameter/return `referencedTypeNames` → `dependency`.
   - **Import / `#include`-scoped relationships (no Cartesian fan-out)**:
     - Resolve each `fileImport.specifier` against kept changed nodes whose `filePaths` match the resolved relative path (TS) or normalized path suffix (C++ `#include`).
     - **File-to-file (`«file»` → `«file»`)**: If both the importing file and imported file have `«file»` nodes, emit a `dependency` edge between them (in TS, when an imported name matches a function/export in the target `«file»` or for namespace/default imports).
     - **Type/body-scoped edges**: Never fan out unconditionally from every node in file A to every class in file B. Instead, emit a `dependency` edge from node `A` (in the importing file) to type node `B` (in the imported file) only when `B.name` is referenced in `A`'s field/method signatures or `bodyReferencedIdentifiers` (and in TS, when `B.name` is also among `importedNames` or a namespace import). This captures body-level usage (e.g., `throw FatalError(...)` in a `.cpp` method) without creating spurious edges to unrelated classes declared in the same header.
   - Ignore self-edges and targets not present in the kept changed node set.
   - Deduplicate multiple edges between the same `(fromNodeId, toNodeId)` pair by keeping the strongest relationship kind (`extends` > `implements` > `composition` > `dependency`).
   - Compare old-side edges vs. new-side edges to set `changeKind`: `'added'` (only in new), `'deleted'` (only in old), or `'unchanged'` (in both).

## 6. UI & Interaction Design

### 6.1 Navigation & Toolbar (`src/ui/App.tsx`, `src/ui/components/UmlDiffView.tsx`)
- Add a **UML Diff** tab in the mode tab bar (`Workspace | UML Diff | Refactor Graph | Raw Diff`).
- Top toolbar inside `UmlDiffView`:
  - **Decision dropdown** (shown when `session.decisions.length > 0`, matching Refactor Graph): `All Decisions (N)` + each decision. Filtering to a decision keeps only nodes touching that decision (and edges whose endpoints remain visible), plus members matching that decision (with unchanged public members still toggleable).
  - **Quick search input** (`Filter classes, files, members…`) filtering nodes by name, namespace/path, or member names.
  - **Show unchanged public** toggle chip (OFF by default).
  - **Zoom controls** (`-`, `100%`, `+`, **Fit** button) + **Show/Hide Preview** toggle button for the side diff panel.

### 6.2 Interactive Diagram Canvas
- Compute layout with `@dagrejs/dagre` (`rankdir: 'TB'`, deterministic node ordering by namespace/name) using estimated card dimensions based on visible member counts so boxes never overlap.
- Support smooth mouse-drag panning, Ctrl/wheel zoom (or zoom buttons), and **Fit to view**.
- Render an SVG layer for edges (with crisp UML markers: hollow triangle for `extends`/`implements`, filled diamond for `composition`, open chevron for `dependency`; solid vs. dashed strokes; green/red tint for `added`/`deleted` edges) underneath a positioned HTML layer of themed `.uml-card` boxes.
- **UML Card Anatomy**:
  - **Header**: stereotype badge (`«class»`, `«struct»`, `«interface»`, `«enum»`, `«file»`), node name (with `oldName → name` on rename), optional subtle namespace/path subtitle, status badge (`A`/`M`/`D`/`R`), and unexplained warning icon when applicable.
  - **Fields compartment** (omitted if empty): visibility symbol (`+`/`#`/`-`), name & type, and diff indicator (`+` green, `-` red, `~` blue).
  - **Methods / Functions compartment** (omitted if empty): visibility symbol, name & concise signature, and diff pill (`+` added, `-` deleted, `rename`, `sig` for signature/interface change, `body` for internal-only change; muted styling for unchanged public members when expanded).
  - Footer pill when `unchangedPublicCount > 0` and toggle is off: e.g. `+ 6 unchanged public` (clicking expands that node's unchanged public members locally or toggles the view).
- **Highlighting on Selection**: Selecting a node highlights the card border + all directly connected incoming/outgoing edges and dims unrelated edges (`opacity: 0.2`) so dependency chains jump out clearly even on 30–50 node graphs.

### 6.3 Side Diff Preview Panel
- Split container: diagram canvas on the left (`flex: 1`), collapsible **Side Diff Preview** pane on the right (e.g. `420px–520px`, resizable or clean fixed responsive split, collapsing on narrow viewports).
- **Default / empty selection**: Prompts `"Select a class, file, or member in the diagram to preview its diff"` (or auto-selects the first changed node on load).
- **Clicking a class/file card header**: Shows the file(s) and merged diff for that node's changed correspondences (reusing `buildMergedFileView` + `DiffLinesTable` in `'unified'` layout, respecting the global `bufferLines` setting from the Settings dialog, with a header link/button `"Open in Workspace"` to jump straight to that file in the Workspace tab, plus Approve/Flag buttons!).
- **Clicking an individual member row**: Highlights that row inside the UML card and scopes the Side Diff Preview directly to that member's linked `correspondenceIds` (showing both `.h` and `.cpp` diffs stacked cleanly if a C++ method changed in both files!).

### 6.4 Empty States
- If `session.umlGraph` has 0 nodes (e.g. a diff touching only `.md` or `.txt` files): display a clear empty state (`"No changed code classes or functions to diagram — non-code files are omitted from UML Diff."`).
- If active Decision or search filter yields 0 nodes: display `"No UML nodes match the current filter."` with a quick reset button.

## 7. Decided Details vs. Builder Discretion

- **User-decided:**
  - UML Diff lives as its own tab alongside Refactor Graph.
  - Shows only changed classes/files (omits unchanged files).
  - Shows interface/public diffs and internal function body diffs; changed members only by default with a toggle to show unchanged public members.
  - Decision filtering + side diff preview panel showing code diffs beside the diagram.
- **Agent calls (delegated by user):**
  - Approach 1: server-side Tree-sitter UML extraction + `@dagrejs/dagre` layered layout + interactive HTML cards over SVG arrows.
  - Merge C++ `.h` + `.cpp` members of the same class into one box; omit non-code fallback files (`.md`, `.txt`, `.css`, `.json`).
  - Relationships between changed nodes only: `extends`, `implements`, `composition`, `dependency` (deduplicated by precedence, diff-tagged), with `#include` / `import` edges scoped by actual symbol/body references to avoid Cartesian fan-out across multi-class headers.
  - Side diff preview uses unified layout (respecting global `bufferLines`) and supports both whole-node and per-member click inspection.
- **Left to the builder:**
  - Exact card width/height estimation formula for dagre nodes, pan/zoom interaction ergonomics (wheel zoom vs button zoom, drag threshold), exact edge Bezier/polyline routing from dagre waypoints, exact icon picks from `lucide-react`, and internal decomposition of `uml-builder.ts` and `UmlDiffView.tsx`.

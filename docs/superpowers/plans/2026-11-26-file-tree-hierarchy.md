# File Tree Hierarchy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the flat file lists in both the Workspace rail and the Raw Diff rail with a shared, collapsible GitHub-style directory hierarchy with single-child folder compaction, live filtering, and shared collapse state across tabs.

**Architecture:** Isolate all pure tree construction, single-child folder compaction, sorting, filtering, and ancestor-key lookup inside `src/core/file-tree.ts` (matching the existing `src/core/merge-file-view.ts` pattern so Vitest tests run directly under Node). Build one reusable `<FileTree />` React component (`src/ui/components/FileTree.tsx`) styled with existing theme variables in `src/ui/styles.css`, and wire it into `src/ui/App.tsx` (lifting shared `collapsedFolders` state per session) and `src/ui/components/RawDiffView.tsx` (adding a file filter input and honoring `railOpen`).

**Tech Stack:** TypeScript 5.9 (strict + `noUncheckedIndexedAccess`), React 19, `lucide-react`, Vite (`vite-plugin-singlefile`), Vitest (Node environment).

**Spec:** `docs/superpowers/specs/2026-11-26-file-tree-hierarchy-design.md`

## Global Constraints

- **Zero new dependencies:** Do not add packages to `package.json`; use only existing React, TypeScript, and `lucide-react` icons.
- **No backend or schema changes:** Do not modify `src/core/types.ts`, `src/core/analyzer.ts`, or `src/server/*`.
- **Theme parity:** Style strictly with existing CSS custom properties in `src/ui/styles.css` so dark and light themes both match.
- **Module imports:** Follow `NodeNext` `.js` relative import extensions in `src/` and `tests/` so `npm run typecheck`, `npm run build:server`, and `vitest` all succeed.
- **Clean git hygiene:** The working tree currently has pre-existing uncommitted modifications in `src/ui/App.tsx`, `src/ui/components/RawDiffView.tsx`, and `src/ui/styles.css`. Do **not** run `git commit` on modified files unless explicitly requested by the user.

## Review Focus

- **Path normalization edge cases:** Paths with backslashes, leading `./`, or leading/trailing/duplicate slashes must normalize cleanly without producing empty ghost folder nodes. (Pinned in Task 1)
- **Compaction boundaries & ancestor key matching:** A directory with both a direct file and a subdirectory must not compact with its subdirectory, while pure single-child chains do compact, and `getAncestorFolderKeys` must return exact compacted folder keys. (Pinned in Task 1)
- **Renamed files during filtering:** Filtering by a renamed file's `oldPath` must still match that file in both Workspace and Raw Diff, and selecting it must display its diff. (Pinned in Task 1 & Task 3)
- **Root-level files, natural sorting, & folderless diffs:** Root files stay at depth 0 after folders, siblings sort naturally and case-insensitively (`recovery2` before `recovery10`), and diffs with only root files return zero folder keys (hiding Expand/Collapse All). (Pinned in Task 1 & Task 2)
- **Nested unexplained-change propagation:** `fileCount` and `unexplainedCount` must roll up accurately across arbitrarily nested and compacted folders so collapsed directories never hide unexplained alerts. (Pinned in Task 1)

---

### Task 1: Pure File-Tree Builder, Filtering, and Ancestor Utilities

**Files:**
- Create: `src/core/file-tree.ts`
- Test: `tests/file-tree.test.ts`

**Interfaces:**
- Consumes: `FileSummary` from `src/core/types.ts`
- Produces in `src/core/file-tree.ts`:
  - `export interface FileTreeFolderNode { kind: 'folder'; key: string; name: string; children: FileTreeNode[]; fileCount: number; unexplainedCount: number; }`
  - `export interface FileTreeFileNode { kind: 'file'; key: string; name: string; file: FileSummary; }`
  - `export type FileTreeNode = FileTreeFolderNode | FileTreeFileNode;`
  - `export function buildFileTree(files: readonly FileSummary[]): FileTreeNode[]`
  - `export function filterFilesForTree(files: readonly FileSummary[], query: string, extraMatchedPaths?: ReadonlySet<string>): FileSummary[]`
  - `export function collectFolderKeys(nodes: readonly FileTreeNode[]): string[]`
  - `export function getAncestorFolderKeys(nodes: readonly FileTreeNode[], filePath: string): string[]`

- [ ] **Step 1: Write failing unit tests in `tests/file-tree.test.ts`**

Create `tests/file-tree.test.ts` with a small `makeFile(path, overrides?)` helper producing valid `FileSummary` objects and tests covering:
1. `compacts single-child folder chains only when a directory has no direct files and returns exact ancestor keys`:
   - Input files: `mxslc++/main.cpp`, `mxslc++/include/errors/CompileError.h`, `mxslc++/include/errors/Diagnostic.h`, `tools/vscode_extension/slx-vscode/src/engine.ts`.
   - Assert top-level nodes are two folders: `mxslc++` (`key: 'mxslc++'`, `fileCount: 3`) and `tools/vscode_extension/slx-vscode/src` (`key: 'tools/vscode_extension/slx-vscode/src'`, `fileCount: 1`).
   - Assert `mxslc++` children are `[folder 'include/errors' (key 'mxslc++/include/errors'), file 'main.cpp']` (folder before file; `mxslc++` did NOT compact because of `main.cpp`, while `include/errors` DID compact).
   - Assert `getAncestorFolderKeys(tree, 'mxslc++/include/errors/CompileError.h')` equals `['mxslc++', 'mxslc++/include/errors']`.
   - Assert `getAncestorFolderKeys(tree, 'tools/vscode_extension/slx-vscode/src/engine.ts')` equals `['tools/vscode_extension/slx-vscode/src']`.
   - Assert `collectFolderKeys(tree)` equals `['mxslc++', 'mxslc++/include/errors', 'tools/vscode_extension/slx-vscode/src']`.
2. `normalizes backslashes, leading ./, and duplicate slashes without empty folders`:
   - Input files: `./src\\ui//App.tsx`, `/README.md`.
   - Assert top-level nodes are `[folder 'src/ui' (key 'src/ui'), file 'README.md']` with no empty-name nodes, and `getAncestorFolderKeys(tree, './src\\ui//App.tsx')` equals `['src/ui']`.
3. `sorts folders before files naturally and case-insensitively, keeping root files at depth 0`:
   - Input files: `README.md`, `package.json`, `docs/z.md`, `Docs/a.md`, `tests/recovery10.txt`, `tests/recovery2.txt`, `tests/recovery1.txt`.
   - Assert root order has folders (`Docs`/`docs`, `tests`) before root files (`package.json`, `README.md`), and `tests` children order is `['recovery1.txt', 'recovery2.txt', 'recovery10.txt']`.
   - Assert `collectFolderKeys(buildFileTree([makeFile('README.md')]))` equals `[]`.
4. `aggregates fileCount and unexplainedCount across nested and compacted folders`:
   - Input files: `a/b/c/f1.ts` (`unexplainedCount: 2`), `a/b/d/f2.ts` (`unexplainedCount: 0`), `a/b/d/f3.ts` (`unexplainedCount: 3`).
   - Assert top folder `a/b` has `fileCount: 3`, `unexplainedCount: 5`; child `c` has `fileCount: 1`, `unexplainedCount: 2`; child `d` has `fileCount: 2`, `unexplainedCount: 3`.
5. `matches renamed files by oldPath as well as current path and preserves extraMatchedPaths`:
   - Input files: `src/newName.ts` (`status: 'renamed'`, `oldPath: 'src/oldName.ts'`), `src/other.ts`, `docs/guide.md`.
   - Assert `filterFilesForTree(files, 'oldname')` returns `[src/newName.ts]`.
   - Assert `filterFilesForTree(files, 'symbolHit', new Set(['docs/guide.md']))` returns `[docs/guide.md]`.
   - Assert `filterFilesForTree(files, '   ')` returns all 3 files unchanged.

- [ ] **Step 2: Run tests to confirm failure**

Run: `npx vitest run tests/file-tree.test.ts`
Expected: FAIL (cannot resolve `../src/core/file-tree.js`).

- [ ] **Step 3: Implement `src/core/file-tree.ts`**

Implement the exported types and 4 functions in `src/core/file-tree.ts`:
- Normalize paths internally by replacing `\\` with `/`, stripping leading `./` segments, and splitting on `/` while filtering empty segments.
- Build an intermediate mutable trie of directories and direct files, then convert bottom-up to `FileTreeNode[]`:
  - Compact any folder with `childFolders.length === 1 && directFiles.length === 0` by joining `name` as `${dir.name}/${onlyChild.name}` and adopting `onlyChild.key`, `onlyChild.children`, `onlyChild.fileCount`, `onlyChild.unexplainedCount`.
  - Sort children with folders before files; within each kind, sort using `a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)`.
- `getAncestorFolderKeys(nodes, filePath)` walks `nodes` recursively comparing normalized target path against `node.file.path` (normalized) and returns the chain of `folder.key` values leading to that file, or `[]` if not found.
- `collectFolderKeys(nodes)` returns all `folder.key` values in pre-order depth-first traversal.
- `filterFilesForTree(files, query, extraMatchedPaths)` returns `files` slice if `query.trim() === ''`; otherwise keeps files where `f.path` (lowercased) includes `q`, `f.oldPath` (lowercased) includes `q`, or `extraMatchedPaths?.has(f.path)`.

- [ ] **Step 4: Run tests and typecheck to confirm pass**

Run: `npx vitest run tests/file-tree.test.ts && npm run typecheck`
Expected: All 5 tests in `tests/file-tree.test.ts` PASS and `tsc --noEmit` exits 0.

---

### Task 2: Reusable `<FileTree />` Component and Theme Styles

**Files:**
- Create: `src/ui/components/FileTree.tsx`
- Modify: `src/ui/styles.css:394-495` (add `.file-tree*` styles right after rail styles)

**Interfaces:**
- Consumes: `FileSummary` from `src/core/types.ts`; `FileTreeNode`, `buildFileTree`, `collectFolderKeys` from `src/core/file-tree.ts`
- Produces in `src/ui/components/FileTree.tsx`:
  ```ts
  export interface FileTreeProps {
    title: string;
    files: FileSummary[];
    totalFileCount: number;
    selectedPath: string | null;
    collapsedFolders: ReadonlySet<string>;
    isFiltering: boolean;
    filterKey: string;
    hasAgentMetadata?: boolean;
    onSelectFile: (filePath: string) => void;
    onToggleFolder: (folderKey: string) => void;
    onSetAllCollapsed: (folderKeys: string[], collapsed: boolean) => void;
  }
  export const FileTree: React.FC<FileTreeProps>;
  ```

- [ ] **Step 1: Implement `src/ui/components/FileTree.tsx`**

Implement `<FileTree />` with:
- Memoized `treeNodes = useMemo(() => buildFileTree(files), [files])` and `allFolderKeys = useMemo(() => collectFolderKeys(treeNodes), [treeNodes])`.
- Ephemeral filter collapse state: `const [filterCollapsed, setFilterCollapsed] = useState<Set<string>>(() => new Set())` reset to `new Set()` in a `useEffect` whenever `filterKey` changes. When `isFiltering` is `true`, read from and toggle `filterCollapsed` (leaving the parent's `collapsedFolders` untouched!); when `isFiltering` is `false`, read from `collapsedFolders` and delegate to `onToggleFolder` / `onSetAllCollapsed`.
- Section header (`.rail-section-title`):
  - Left text: `${title} (${isFiltering ? `${files.length} / ${totalFileCount}` : totalFileCount})`.
  - Right button (rendered only when `allFolderKeys.length > 0`): compact icon button (`ChevronsUpDown` when all folders are collapsed, `ChevronsDownUp` otherwise) with `title` `"Expand all folders"` / `"Collapse all folders"` and `aria-label`.
- Empty filtered state: when `files.length === 0 && totalFileCount > 0`, render `<div className="file-tree-empty">No matching files</div>`.
- Recursive tree rendering inside `<div className="file-tree" role="tree" aria-label={title}>`:
  - Each row uses `style={{ paddingLeft: `${8 + depth * 12}px` }}` plus subtle left indent guides via nested `.file-tree-children` container (`border-left` / `margin-left`) or CSS `--tree-depth` styling.
  - **Folder row** (`button.file-tree-row.file-tree-folder`, `role="treeitem"`, `aria-expanded={!isCollapsed}`):
    - `ChevronRight` (collapsed) or `ChevronDown` (expanded) at 12px.
    - `Folder` (collapsed) or `FolderOpen` (expanded) at 13px.
    - `<span className="file-tree-label">{node.name}</span>` with `title={node.key}`.
    - When `isCollapsed`: `<span className="file-tree-count">{node.fileCount}</span>` and, if `hasAgentMetadata && node.unexplainedCount > 0`, `<AlertTriangle size={11} className="file-tree-warn" />`.
    - Clicking anywhere on the folder row toggles collapse (GitHub style).
  - **File row** (`button.file-tree-row.file-tree-file`, `className` includes `selected` when `node.file.path === selectedPath`, `role="treeitem"`, `aria-selected={isSelected}`):
    - `FileText` icon at 13px.
    - `<span className="file-tree-label">{node.name}</span>`.
    - Right meta group: if `hasAgentMetadata && node.file.unexplainedCount > 0`, `<AlertTriangle size={11} className="file-tree-warn" />`; plus single-letter status badge `<span className={`file-tree-status status-${node.file.status}`}>{statusLetter}</span>` (`added` → `A`, `modified` → `M`, `deleted` → `D`, `renamed` → `R`).
    - Row `title` tooltip: `${node.file.status === 'renamed' && node.file.oldPath ? `${node.file.oldPath} → ${node.file.path}` : node.file.path}\n+${node.file.addedLines} -${node.file.deletedLines} · ${node.file.parserMode === 'tree-sitter' ? 'AST' : 'Lines'}`.
    - Clicking selects `node.file.path`.

- [ ] **Step 2: Add file-tree styles to `src/ui/styles.css`**

Add `.file-tree-header-btn`, `.file-tree`, `.file-tree-group`, `.file-tree-children`, `.file-tree-row`, `.file-tree-folder`, `.file-tree-file`, `.file-tree-label`, `.file-tree-count`, `.file-tree-warn`, `.file-tree-status` (`.status-added` → `--success`, `.status-modified` → `--accent`, `.status-deleted` → `--danger`, `.status-renamed` → `--purple`), and `.file-tree-empty` in `src/ui/styles.css`:
- Single-line compact rows (`min-height: 26px`, `padding: 3px 6px`, `gap: 5px`, `border-radius: 5px`).
- `.file-tree-label` uses `font-family: var(--font-mono-stack)`, `font-size: 11.5px`, `overflow: hidden`, `text-overflow: ellipsis`, `white-space: nowrap`, `flex: 1`, `min-width: 0`.
- Selected file row uses `background: var(--accent-soft)`, `border-color: var(--accent-border)` matching `.rail-item.selected`.
- Hover state uses `background: var(--bg-hover)`.
- Subtle vertical guide line inside `.file-tree-children` using `var(--border-secondary)`.

- [ ] **Step 3: Verify TypeScript compilation**

Run: `npm run typecheck`
Expected: `tsc --noEmit` exits 0 with no errors.

---

### Task 3: Integrate `<FileTree />` into Workspace (`App.tsx`) and Raw Diff (`RawDiffView.tsx`)

**Files:**
- Modify: `src/ui/App.tsx:1-33, 65-100, 196-330, 642-676, 947-956`
- Modify: `src/ui/components/RawDiffView.tsx:1-120`

**Interfaces:**
- Consumes: `buildFileTree`, `filterFilesForTree`, `getAncestorFolderKeys` from `src/core/file-tree.ts`; `FileTree` from `src/ui/components/FileTree.tsx`
- Updates `RawDiffViewProps` in `src/ui/components/RawDiffView.tsx`:
  ```ts
  interface RawDiffViewProps {
    sessionId: string;
    files: FileSummary[];
    initialFilePath?: string;
    bufferLines: number;
    railOpen: boolean;
    collapsedFolders: ReadonlySet<string>;
    hasAgentMetadata: boolean;
    onToggleFolder: (folderKey: string) => void;
    onSetAllCollapsed: (folderKeys: string[], collapsed: boolean) => void;
    onRevealFile: (filePath: string) => void;
    bridge: DiffBridge;
    onToast: (msg: string) => void;
  }
  ```

- [ ] **Step 1: Update `src/ui/components/RawDiffView.tsx`**

Modify `src/ui/components/RawDiffView.tsx`:
- Add `railOpen`, `collapsedFolders`, `hasAgentMetadata`, `onToggleFolder`, `onSetAllCollapsed`, `onRevealFile` to `RawDiffViewProps`.
- Add local `const [fileFilter, setFileFilter] = useState('')` (reset to `''` when `sessionId` changes).
- Compute `visibleFiles = useMemo(() => filterFilesForTree(files, fileFilter), [files, fileFilter])`.
- When `initialFilePath` is provided and exists in `files`, call `onRevealFile(initialFilePath)`.
- Change `<aside className="rail">` to `<aside className={`rail ${railOpen ? '' : 'collapsed'}`}>`.
- Add a `.rail-search` box with `Search` icon and `<input type="text" placeholder="Filter files…" value={fileFilter} onChange={(e) => setFileFilter(e.target.value)} />` above the tree.
- Replace the flat `Changed Files` button map with `<FileTree title="Changed Files" files={visibleFiles} totalFileCount={files.length} selectedPath={selectedPath || null} collapsedFolders={collapsedFolders} isFiltering={fileFilter.trim().length > 0} filterKey={fileFilter.trim().toLowerCase()} hasAgentMetadata={hasAgentMetadata} onSelectFile={setSelectedPath} onToggleFolder={onToggleFolder} onSetAllCollapsed={onSetAllCollapsed} />`.

- [ ] **Step 2: Update `src/ui/App.tsx`**

Modify `src/ui/App.tsx`:
- Add shared collapse state: `const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set())`.
- Reset `collapsedFolders` to `new Set()` whenever `session?.sessionId` changes (inside a `useEffect` keyed on `session?.sessionId`).
- Memoize `fullFileTree = useMemo(() => (session ? buildFileTree(session.files) : []), [session])` and `oldPathByNewPath = useMemo(() => new Map((session?.files ?? []).filter((f) => f.oldPath).map((f) => [f.path, f.oldPath!])), [session])`.
- Add callbacks:
  - `handleToggleFolder(folderKey: string)`: clones set and adds/deletes `folderKey`.
  - `handleSetAllCollapsed(folderKeys: string[], collapsed: boolean)`: sets `new Set(folderKeys)` when `collapsed` is true, or `new Set()` when false.
  - `handleRevealFile(filePath: string)`: looks up `getAncestorFolderKeys(fullFileTree, filePath)` and removes any present ancestor keys from `collapsedFolders` (returning `prev` unchanged if none were collapsed).
- Call `handleRevealFile(filePath)` inside `handleJumpToFile` and when `selection.kind === 'file'` changes (via `useEffect`).
- Update `filteredCorrespondences` search check so `q` also matches `oldPathByNewPath.get(fp)` for `fp` in `c.filePaths` (so clicking a renamed file matched by `oldPath` displays its card cleanly).
- Compute `workspaceVisibleFiles`:
  - When `searchQuery.trim() === ''`, return `session.files`.
  - Otherwise compute `matchedCorrPaths = new Set<string>()` from `changedCorrespondences` matching `q` (on `title`, `primaryFilePath`, `agentNote`, or `intraDiff.lines`) and return `filterFilesForTree(session.files, searchQuery, matchedCorrPaths)`.
- Replace lines 642-675 (`Files (N)` flat list) with `<FileTree title="Files" files={workspaceVisibleFiles} totalFileCount={session.files.length} selectedPath={selection.kind === 'file' ? selection.path : null} collapsedFolders={collapsedFolders} isFiltering={searchQuery.trim().length > 0} filterKey={searchQuery.trim().toLowerCase()} hasAgentMetadata={audit.hasAgentMetadata} onSelectFile={(path) => setSelection({ kind: 'file', path })} onToggleFolder={handleToggleFolder} onSetAllCollapsed={handleSetAllCollapsed} />`.
- Pass `railOpen`, `collapsedFolders`, `hasAgentMetadata={audit.hasAgentMetadata}`, `onToggleFolder={handleToggleFolder}`, `onSetAllCollapsed={handleSetAllCollapsed}`, and `onRevealFile={handleRevealFile}` to `<RawDiffView />`.

- [ ] **Step 3: Run full verification suite (tests, typecheck, production build)**

Run: `npm test && npm run typecheck && npm run build`
Expected:
- All Vitest test files (`tests/file-tree.test.ts` plus all existing tests) PASS.
- `tsc --noEmit` exits 0.
- `vite build` produces `dist/ui/index.html` and `tsc -p tsconfig.server.json` produces `dist/core/file-tree.js` with exit code 0.

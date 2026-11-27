# Hierarchical File Tree for Workspace & Raw Diff

**Date:** 2026-11-26  
**Size:** Small change (focused UI feature, no backend or schema changes)

## Intent & Why

On large diffs—such as MXSL's ~160 changed files spanning deep directories (`mxslc++/tests/data/error_message/recovery/`, `tools/vscode_extension/slx-vscode/src/`, etc.)—the current flat file lists in both **Workspace** and **Raw Diff** are very long, clip full paths with ellipses in the 280px rail, and make specific files hard to locate. Replacing both lists with a GitHub-style collapsible directory hierarchy lets reviewers collapse noisy directories and find target files quickly.

## Goals, Non-Goals, & Anti-Goals

### Goals
- Replace the flat file lists in [App.tsx](file:///c:/Users/jaket/Documents/Repos/AgenticDiffChecker/src/ui/App.tsx) (Workspace) and [RawDiffView.tsx](file:///c:/Users/jaket/Documents/Repos/AgenticDiffChecker/src/ui/components/RawDiffView.tsx) (Raw Diff) with a single shared `<FileTree />` component powered by a pure, unit-tested tree builder.
- **GitHub-style folder interaction**: clicking any folder row expands or collapses it; clicking any file row selects that file.
- **Single-child folder compaction**: chains of directories with only a single subdirectory and no files collapse into one node (e.g., `tools/vscode_extension/slx-vscode`), with folders sorted before files alphabetically (case-insensitive) at every level.
- **Compact single-line rows**:
  - Folders show chevron, folder icon, folder label, descendant file count when collapsed, and a subtle unexplained-change warning indicator if any descendant file has unexplained changes (when agent metadata is active).
  - Files show file icon, basename (not full path), colored single-letter status badge (`A`/`M`/`D`/`R`), and unexplained warning icon when applicable. Hover tooltip (`title`) shows full path (or `oldPath → path` for renames), `+added -deleted`, and parser mode (`AST`/`Lines`).
- **Expand All / Collapse All** control in the files section header.
- **Live tree filtering in both tabs**:
  - Workspace: existing rail search (`searchQuery`) filters the tree to files matching by path/oldPath or containing a matching correspondence.
  - Raw Diff: add a compact `Filter files…` input above the tree, and honor `railOpen` from `App.tsx` so the top-bar sidebar toggle works on Raw Diff too.
  - While a filter query is non-empty, matching branches temporarily auto-expand without clobbering the user's manual collapsed state once cleared.
- **Shared collapse state across tabs**: store collapsed folder keys in `App.tsx` (reset when `session.sessionId` changes) so collapsing a directory once applies to both Workspace and Raw Diff.
- **Auto-reveal selected file**: jumping to a file (e.g. via cross-file link or switching to Raw Diff with a selected file) expands its ancestor folders so the selected file is visible.

### Non-Goals
- Directory-level scoping/filtering of the Workspace main diff canvas.
- Drag-resizable rail width, DOM virtualization, or third-party tree libraries.
- Changes to the MCP server, analyzer, or `DiffSession` data model.

### Anti-Goals
- Wiping out manually collapsed folders when typing and clearing a search filter.
- Hiding unexplained changes inside a collapsed folder without any visual indicator.
- Cramming full paths or inline `+N -M` deltas onto indented rows where they truncate filenames into unreadable stubs.

## Constraints
- **Zero new dependencies** to keep the single-file Vite MCP App bundle (`dist/ui/index.html`) lean.
- **Theme consistency**: use existing CSS variables in [styles.css](file:///c:/Users/jaket/Documents/Repos/AgenticDiffChecker/src/ui/styles.css) for both dark and light modes.
- **Testability**: pure tree building, compaction, sorting, filtering, and ancestor lookup live in a standalone module with Vitest unit tests.

## Approaches Considered

1. **Compact GitHub tree + shared collapse state across tabs *(chosen)***  
   Pure zero-dependency tree module + reusable `<FileTree />`, single-line rows with `A`/`M`/`D`/`R` badges (deltas and full path in tooltip), shared collapse state lifted to `App.tsx`.  
   *Why chosen:* Keeps long C++/TS filenames readable inside the 280px rail on deep trees and avoids re-collapsing noisy folders when switching between Workspace and Raw Diff.
2. **Inline `+N -M` deltas + drag-resizable rail + per-tab collapse state *(not chosen)***  
   Shows line deltas inline in the rail and adds rail resizing to compensate for narrower filename space; each tab tracks collapse state independently.  
   *Trade-off:* Higher visual clutter at default width, extra resize plumbing, and repeated collapsing across tabs.
3. **Third-party virtualized tree library (`react-arborist`) *(dropped)***  
   Useful for 5,000+ file trees, but adds bundle bloat and CSS theming friction unnecessary for typical git diffs.

## Decided Details vs. Builder Discretion

- **Decided:** GitHub-style toggle-only folders, Approach 1 compact single-line layout, single-child folder compaction, shared collapse state across tabs, live filtering in both tabs, and non-destructive auto-expand on filter/reveal.
- **Left to the builder:** Module location (`src/core/file-tree.ts` vs `src/ui/file-tree.ts`), exact `lucide-react` icon picks, indent pixel sizing and vertical indent guide styling, and ARIA tree semantics (`role="tree"`, `aria-expanded`, keyboard support).

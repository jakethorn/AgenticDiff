# Decisions Tab & Raw Diff Controls Design

**Date:** 2026-11-27  
**Size:** Small change

## Intent & Why

1. **Raw Diff controls cleanup:** Align Raw Diff's card header controls with Workspace's compact icon-only aesthetic by removing the rarely needed `Copy Patch` button and replacing text labels on Split/Unified and Full File with clear icons.
2. **Dedicated Decisions tab:** Give AI-authored decisions a dedicated master-detail view (mirroring Raw Diff's file list + detail canvas) where reviewers can read each decision's title and detailed multi-paragraph explanation, approve/flag/comment on it, and click straight into any touched file in **Raw Diff** without cluttering the explanation view with inline diffs.

## Goals & Non-Goals

- **Goals:**
  - In `RawDiffView`: remove `Copy Patch`; place icon-only Split/Unified (`Rows3` / `Columns2`, hidden on added/deleted files) to the left of an icon-only Full File toggle (`ChevronsUpDown` to expand full file, `ChevronsDownUp` to collapse back to context lines), both with descriptive `title` and `aria-label`.
  - Add a **Decisions** tab (`ListChecks` icon) in the mode tab bar (`Workspace | Decisions | UML Diff | Refactor Graph | Raw Diff`), showing a count badge when `session.decisions.length > 0`.
  - Mirror Raw Diff's `.workspace` (`<aside className="rail">` + `<main className="canvas">`) layout in a new `DecisionsView` component:
    - Left rail: search filter (`Filter decisions…`) + `DECISIONS (N)` list showing title, category, `+X -Y` delta, and approval status dot (respecting the global rail toggle `railOpen`).
    - Right detail card: category badge, title, `+X -Y`, Approve/Flag toggles, warnings (if any), formatted multi-paragraph `rationale` explanation (`white-space: pre-wrap` with clean paragraph spacing), a **Related Files** section listing each touched file (with status letter, `+X -Y`, touched symbol names from matching correspondences) as clickable links that open that file in **Raw Diff**, and decision comments (existing comments + add/delete comment form).
  - Consistent empty states matching all other tabs (`ListChecks` icon, `flex: 1` so `<ReviewFooter />` stays anchored at the bottom):
    - `session.files.length === 0`: bold `"No changes detected"` + `"Working tree matches the selected baseline."`
    - `session.files.length > 0 && session.decisions.length === 0`: bold `"No decisions yet"` + `'Use "Ask Agent to Explain" to generate structured decisions for this diff.'`
  - Clarify `DecisionInputSchema.rationale` in `src/server/mcp-server.ts` so AI agents know multi-paragraph detailed explanations are supported and rendered cleanly in the Decisions tab.
- **Non-Goals:**
  - No inline code diff tables inside the Decisions tab (links open the file in Raw Diff instead).
  - No breaking changes to `AgentDecision` or `DiffSession` types (`title` and `rationale` already exist and stay backward-compatible).

## Approaches Considered

1. **Inline Scoped Diffs in Decisions tab:** Show decision details followed by full `FileDiffCard`s — duplicates Workspace's decision view and buries longer explanations in code.
2. **Dedicated Master-Detail Decisions tab with Raw Diff links (Selected):** Left decision rail + right detail card showing title, detailed explanation, Approve/Flag, comments, and clickable links to open each touched file directly in **Raw Diff**. Keeps reading explanations clean while making code inspection one click away.

## Implementation Notes & Calls Made

- **Tab placement & icon:** Place `Decisions` right next to `Workspace` (`Workspace | Decisions | UML Diff | Refactor Graph | Raw Diff`) using `ListChecks` from `lucide-react`.
- **Workspace left rail:** Keep the existing `DECISIONS (N)` section in Workspace's left rail so Workspace filtering remains unchanged.
- **Opening in Raw Diff:** Clicking a file link inside a decision sets `selection` to `{ kind: 'file', path }`, calls `handleRevealFile(path)` so its folders expand in the Raw Diff file tree, and switches `activeTab` to `'raw'`.
- **Theme & testing:** Use existing CSS variables in `src/ui/styles.css` for dark/light parity; add TDD SSR unit tests for both the updated `RawDiffView` controls and `DecisionsView` (empty diff, Pure AST mode, populated decisions, search filtering, and Raw Diff link callback).

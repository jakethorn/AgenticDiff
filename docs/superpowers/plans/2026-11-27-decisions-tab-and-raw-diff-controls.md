# Decisions Tab & Raw Diff Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clean up Raw Diff's card header controls to compact icon-only buttons without `Copy Patch`, and add a dedicated master-detail **Decisions** tab listing AI decisions with detailed explanations and links that open each touched file directly in **Raw Diff**.

**Architecture:** Update `RawDiffView.tsx` in-place for the icon-only Split/Unified and Full File controls (removing `Copy Patch`). Create a focused `src/ui/components/DecisionsView.tsx` mirroring `RawDiffView`'s `.workspace` (`<aside className="rail">` + `<main className="canvas">`) layout with searchable decision items on the left and full explanation, approval/flag/comment controls, and clickable Related Files links on the right, wired into `App.tsx` with `ListChecks` tab navigation and existing CSS variables in `styles.css`.

**Tech Stack:** TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`), React 19, `lucide-react`, Vite, Vitest (Node SSR).

**Spec:** `docs/superpowers/specs/2026-11-27-decisions-tab-and-raw-diff-controls-design.md`

## Global Constraints

- **Zero new dependencies:** Use only existing `lucide-react` icons (`Rows3`, `Columns2`, `ChevronsUpDown`, `ChevronsDownUp`, `ListChecks`, `FileCode2`, `Check`, `Flag`, `Search`, `Trash2`, `AlertTriangle`, `ExternalLink`).
- **Module & theme discipline:** Use `NodeNext` `.js` relative import extensions everywhere; style strictly with existing CSS custom properties in `src/ui/styles.css` for dark/light parity.
- **Backward compatibility:** Do not change `AgentDecision` or `DiffSession` runtime shapes; clarify `DecisionInputSchema.rationale` docs in `src/server/mcp-server.ts` only.
- **Empty-state consistency:** Decisions tab empty state uses the matching `ListChecks` icon and `flex: 1` so `<ReviewFooter />` anchors cleanly to the bottom of the viewport.

## Review Focus

- **Single-sided (added/deleted) files in Raw Diff:** Split/Unified button must remain hidden on added/deleted files while the icon-only Full File (`ChevronsUpDown`/`ChevronsDownUp`) toggle remains visible and accessible. *(Pinned in Task 1)*
- **Raw Diff button order & zero `Copy Patch`:** Split/Unified icon button must render to the left of Full File icon button, with neither button rendering visible text labels and no `Copy Patch` button present. *(Pinned in Task 1)*
- **Empty repo vs Pure AST mode in Decisions tab:** `files.length === 0` shows `"No changes detected"` + `"Working tree matches the selected baseline."`; `files.length > 0 && decisions.length === 0` shows `"No decisions yet"` + `"Ask Agent to Explain"` guidance; both anchor `<ReviewFooter />` at the bottom. *(Pinned in Task 2)*
- **Stale decision selection on filter/session switch:** Filtering decisions or switching sessions must fall back cleanly to the first visible decision without crashing or rendering a stale decision. *(Pinned in Task 2)*
- **Related file link resolution & Raw Diff reveal:** Clicking any touched file (including files listed in `decision.filePaths` or derived from matching correspondences) invokes `onOpenInRawDiff(filePath)`, selecting that file in Raw Diff and revealing its folders. *(Pinned in Task 2)*

---

### Task 1: Raw Diff Icon-Only Controls & `Copy Patch` Removal

**Files:**
- Modify: `src/ui/components/RawDiffView.tsx`
- Modify: `src/ui/App.tsx` (remove unused `onToast` prop on `<RawDiffView />` if removed, or keep optional)
- Test: `tests/raw-diff-controls.test.ts`

**Interfaces:**
- Produces in `src/ui/components/RawDiffView.tsx`: updated `RawDiffView` header controls with no `Copy Patch` button, icon-only Split/Unified (`Rows3`/`Columns2`) to the left of icon-only Full File toggle (`ChevronsUpDown` / `ChevronsDownUp`).

- [ ] **Step 1: Write failing tests in `tests/raw-diff-controls.test.ts`**
  - Verify modified file header has NO `"Copy Patch"`, NO text `"Split"` / `"Unified"` / `"Full File"`, renders `lucide-columns-2` (Split/Unified) BEFORE `lucide-chevrons-up-down` (Full File toggle), both with descriptive `title` and `aria-label`.
  - Verify added/deleted file header hides Split/Unified while still rendering the `lucide-chevrons-up-down` Full File toggle.
- [ ] **Step 2: Run `npx vitest run tests/raw-diff-controls.test.ts` to verify RED.**
- [ ] **Step 3: Update `src/ui/components/RawDiffView.tsx`** (import `ChevronsDownUp`, `ChevronsUpDown`, remove `Copy` & `handleCopyPatch`, reorder Split/Unified left of Full File, render icon-only buttons with `title` + `aria-label`).
- [ ] **Step 4: Run `npx vitest run tests/raw-diff-controls.test.ts tests/raw-diff-reveal.test.ts tests/empty-states.test.ts` to verify GREEN.**

---

### Task 2: Decisions Tab (`DecisionsView`), App Wiring, Styles, & MCP Schema Hint

**Files:**
- Create: `src/ui/components/DecisionsView.tsx`
- Modify: `src/ui/App.tsx` (add `'decisions'` to `ActiveTab`, add **Decisions** tab button with `ListChecks` icon + count badge, render `<DecisionsView />` wiring `onOpenInRawDiff`)
- Modify: `src/ui/styles.css` (add `.decision-detail-*` & `.decision-file-*` theme-parity styles)
- Modify: `src/server/mcp-server.ts` (clarify `DecisionInputSchema.rationale` supports detailed multi-paragraph explanations)
- Test: `tests/decisions-view.test.ts`

**Interfaces:**
- Produces in `src/ui/components/DecisionsView.tsx`:
  ```ts
  export interface DecisionsViewProps {
    session: DiffSession;
    reviewState: ReviewState;
    railOpen: boolean;
    initialDecisionId?: string;
    onSetDecisionStatus: (decisionId: string, status: ApprovalStatus) => void;
    onAddComment: (comment: Omit<ReviewComment, 'id' | 'createdAt'>) => void;
    onDeleteComment: (commentId: string) => void;
    onOpenInRawDiff: (filePath: string) => void;
  }
  export function filterDecisions(decisions: readonly AgentDecision[], query: string): AgentDecision[];
  export function collectDecisionFiles(decision: AgentDecision, session: DiffSession): DecisionFileEntry[];
  export const DecisionsView: React.FC<DecisionsViewProps>;
  ```

- [ ] **Step 1: Write failing tests in `tests/decisions-view.test.ts`**
  - Empty diff (`files: []`, `decisions: []`) renders `style="flex:1"`, `lucide-list-checks`, `<strong>No changes detected</strong>`, and `Working tree matches the selected baseline.`.
  - Pure AST mode (`files.length > 0`, `decisions: []`) renders `style="flex:1"`, `lucide-list-checks`, `<strong>No decisions yet</strong>`, and `Ask Agent to Explain`.
  - Populated C++ demo session renders left decision rail (`Decisions (4)`), right detail pane with selected decision title, category, multi-paragraph rationale, Approve/Flag buttons, comment input, related files links (`Open in Raw Diff`), and zero inline diff tables (`.diff-scroll` absent!).
  - `filterDecisions` matches title, rationale, category, and touched file paths (case-insensitive) and `collectDecisionFiles` deduplicates/collects touched files + symbol names in `session.files` order.
- [ ] **Step 2: Run `npx vitest run tests/decisions-view.test.ts` to verify RED.**
- [ ] **Step 3: Implement `DecisionsView.tsx`, wire into `App.tsx`, style in `styles.css`, and clarify `mcp-server.ts`.**
- [ ] **Step 4: Run `npm test && npm run typecheck && npm run build` to verify GREEN.**
- [ ] **Step 5: Run whole-change code review (fresh `research` subagent), fix any Critical/Important findings, restart preview daemon, and verify live in browser.**

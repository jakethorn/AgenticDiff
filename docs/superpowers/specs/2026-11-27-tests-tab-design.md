# Tests & Verification Tab Design

**Date:** 2026-11-27  
**Size:** Medium feature (core schema + MCP tool + UI tab)

## Intent & Why

When an AI agent implements a change, it verifies its work across three layers: automated test suites (unit/integration/e2e), build/static checks (typecheck, bundle, lint), and manual/interactive checks (browser UI flows, visual layout, console errors). Today that verification lives only in chat prose. Adding an optional `testReport` payload to `present_diff` and a dedicated **Tests** tab lets reviewers inspect every automated test, static check, and manual verification step right alongside the code diff and decisions.

## Approaches Considered

1. **Unified Verification Report (Selected):** Structured optional `testReport` containing `suites` (automated test suites + optional per-case rows), `checks` (typecheck/build/lint commands), and `manualChecks` (manual/browser verification items with expected/observed notes), rendered in a full-width master-detail **Tests** tab matching Decisions and Raw Diff.
2. **Flat Command Log Only:** Simple list of shell commands and stdout/stderr — easy to emit, hard to scan individual test cases, new tests, or manual browser checks.
3. **Live Server Test Runner:** Executing repo test commands inside the MCP viewer — fragile across languages/build systems, cannot run manual browser checks, and introduces shell-execution risk.

## Data Model & Pipeline

- **Optional & backward-compatible:** `PresentDiffInput.testReport?: TestReportInput` and `DiffSession.testReport?: TestReport`. Older persisted sessions without `testReport` stay valid.
- **`src/core/test-report.ts` (`normalizeTestReport`):**
  - Normalizes paths (`normalizePath`), assigns deterministic IDs when omitted, derives suite pass/fail/skip totals from `cases` when `cases` are present (falling back to explicit counts), computes aggregate `TestReportSummary` (`totalCases`, `passedCases`, `failedCases`, `skippedCases`, `newCases`, `totalChecks`, `passedChecks`, `failedChecks`, `totalManual`, `passedManual`, `failedManual`, `hasFailures`), and returns `undefined` if no suites, checks, or manual checks were supplied.
- **Server / MCP / Demo integration:**
  - `src/core/analyzer.ts`: populates `session.testReport = normalizeTestReport(input?.testReport)`.
  - `src/server/session-service.ts`: preserves `prevInput?.testReport` across `reanalyze(...)`.
  - `src/server/mcp-server.ts`: exposes `testReport` on `present_diff` Zod input schema and prints a concise verification summary line in `buildSessionSummaryText`.
  - `src/server/demo-loader.ts` + demo manifests: supports optional `testReport` in demo fixtures.
  - `src/ui/review-format.ts`: updates `formatExplainRequestForAgent` to invite optional `testReport` alongside decisions.

## UI Design (`Tests` Tab)

- **Tab placement & icon:** `Workspace | Decisions | Tests | UML Diff | Refactor Graph | Raw Diff`, using `FlaskConical` (`lucide-react`), with a compact count badge (tinted red when `totals.hasFailures` is true).
- **Empty states** (`FlaskConical` icon, `flex: 1` anchoring `<ReviewFooter />` to the bottom):
  - `session.files.length === 0` and no report: bold `"No changes detected"` + `"Working tree matches the selected baseline."`
  - Changes exist but no report: bold `"No test results reported"` + `'Test suites, build checks, and manual checks reported by the agent will appear here.'`
- **Master-detail layout (`.workspace` = `<aside className="rail">` + `<main className="canvas">`):**
  - **Left rail:** overall status summary box, search input (`Filter tests, checks, files…`), filter chips (`All`, `Failed`, `New`), and grouped lists: `TEST SUITES (N)`, `BUILD & CHECKS (N)`, `MANUAL CHECKS (N)` with crisp green tick / red X / muted skip indicators.
  - **Right detail card (full width):**
    - Test Suite: kind badge (`unit`/`integration`/`e2e`), name, pass/fail/skip summary, duration, **Open in Raw Diff** button (canonicalizing renamed `oldPath` when the test file is in the diff), command line, clickable linked Decision pills (jumping to **Decisions** tab), individual test case rows (green tick / red X / muted skip, `[new]` pill, duration, inline red failure trace when failed), and optional command output block.
    - Build / Static Check: kind badge (`typecheck`/`build`/`lint`/`other`), name, pass/fail pill, duration, command, summary, and monospace output block.
    - Manual / Interactive Check: kind badge (`manual`/`browser`/`visual`), title, pass/fail/skip pill, Expected / Observed multi-paragraph sections, linked Decision pills, and Related Files **Open in Raw Diff** buttons.
  - **Round-trip selection:** Lift `selectedTestItemId` into `App.tsx` (reset on `session.sessionId` change) so clicking **Open in Raw Diff** or a linked Decision and returning to **Tests** restores the selected suite/check.

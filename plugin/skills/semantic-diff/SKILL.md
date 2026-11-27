---
name: semantic-diff
description: >-
  Present an AST-aware, decision-grouped semantic diff after editing code so
  the user can review renamed, moved, split, and modified symbols, UML diffs,
  test/verification results, and a 100% deterministic line-coverage audit. Use
  after non-trivial code edits, refactors, or whenever the user asks to review
  changes.
---

# Semantic Diff Workflow

Use the `agentic-diff` MCP App tools to present clear, auditable diffs grounded in the actual files on disk, annotated with your logical decisions and verification results.

## 1. Before Editing (Dirty Working Trees Only)

If `git status` already has unrelated uncommitted edits before you start a task, capture a lightweight baseline snapshot first:

```json
{
  "tool": "snapshot_baseline",
  "arguments": {
    "label": "Before auth refactor",
    "files": ["src/auth/parser.ts", "src/auth/types.ts"]
  }
}
```

Save the returned `snapshotId` and pass it to `present_diff` when finished so the user reviews only your changes.

## 2. Edit Code & Run Verification Normally

Make your edits using your normal file editing tools, then run your automated tests, typecheck/build checks, and any manual or browser checks. Never copy raw diffs or file bodies into `present_diff` — the MCP server reads the real files deterministically from git or your snapshot.

## 3. Present the Semantic Diff

After completing edits (or when the user asks to review changes), call `present_diff` with:

- `summary`: One-sentence summary of the overall change.
- `baseline` (default `"HEAD"`) or `snapshotId` (from step 1).
- `decisions`: Ordered list of logical decisions, each with `id`, `title`, `rationale`, `category`, and the `files` / `symbols` it touches.
- `correspondences`: Explicit hints whenever you **renamed**, **moved**, **split** (1 → N), or **merged** (N → 1) symbols so the viewer pairs old and new code accurately even when headers/signatures changed.
- `testReport` (optional, recommended whenever you ran tests or checks): Populates the **Tests** tab with three structured verification layers:
  - `summaryText`: Brief verification summary.
  - `suites`: Automated `unit` / `integration` / `e2e` test suites (with optional per-case `cases`, `isNew`, `failureMessage`, `command`, `filePath`, `decisionIds`).
  - `checks`: Non-test checks such as `typecheck`, `build`, `lint`, or `custom` (`name`, `kind`, `command`, `status`, `summary`, `output`).
  - `manualChecks`: Interactive `browser` / `manual` / `visual` verification steps (`title`, `kind`, `status`, `expected`, `observed`, `decisionIds`, `filePaths`).

Example call:

```json
{
  "summary": "Renamed record parser, extracted validation helper, and verified with unit tests and typecheck.",
  "decisions": [
    {
      "id": "d1",
      "title": "Rename parseUser to normalizeAccount and accept strict mode",
      "rationale": "Clarifies normalization responsibility and surfaces malformed payloads early.",
      "category": "refactor",
      "files": ["src/users.ts"],
      "symbols": ["parseUser", "normalizeAccount"]
    },
    {
      "id": "d2",
      "title": "Extract validateAccountFields helper from submit flow",
      "rationale": "Separates field validation from persistence so validation can be unit-tested independently.",
      "category": "refactor",
      "files": ["src/users.ts"],
      "symbols": ["handleAccountSubmit", "validateAccountFields", "persistAccount"]
    }
  ],
  "correspondences": [
    {
      "kind": "rename",
      "from": [{ "file": "src/users.ts", "symbol": "parseUser" }],
      "to": [{ "file": "src/users.ts", "symbol": "normalizeAccount" }],
      "decisionId": "d1",
      "note": "Renamed and added optional strict parameter."
    },
    {
      "kind": "split",
      "from": [{ "file": "src/users.ts", "symbol": "handleAccountSubmit" }],
      "to": [
        { "file": "src/users.ts", "symbol": "validateAccountFields" },
        { "file": "src/users.ts", "symbol": "persistAccount" }
      ],
      "decisionId": "d2",
      "note": "Split monolithic submit handler into pure validator + persistence step."
    }
  ],
  "testReport": {
    "summaryText": "All 12 unit tests and strict TypeScript typecheck passed.",
    "suites": [
      {
        "name": "tests/users.test.ts",
        "kind": "unit",
        "filePath": "tests/users.test.ts",
        "command": "npx vitest run tests/users.test.ts",
        "decisionIds": ["d1", "d2"],
        "cases": [
          { "name": "normalizes accounts in strict mode", "status": "passed", "isNew": true },
          { "name": "validates required fields before persistence", "status": "passed", "isNew": true }
        ]
      }
    ],
    "checks": [
      {
        "name": "TypeScript Typecheck",
        "kind": "typecheck",
        "command": "npm run typecheck",
        "status": "passed",
        "summary": "tsc --noEmit exited with 0 errors."
      }
    ]
  }
}
```

## 4. Check Coverage & Handle Review Feedback

- Inspect the tool's text response: if `Coverage audit` reports unexplained symbols or hint warnings, update your `decisions` / `correspondences` so 100% of changed lines are honestly accounted for.
- When the user clicks **Send Review to Agent** (or pastes copied Review Markdown), address each flagged item or comment and call `present_diff` again to update the live view.

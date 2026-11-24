---
name: semantic-diff
description: >-
  Present an AST-aware, decision-grouped semantic diff after editing code so
  the user can review renamed, moved, split, and modified symbols with a 100%
  deterministic line-coverage audit. Use after non-trivial code edits, refactors,
  or whenever the user asks to review changes.
---

# Semantic Diff Workflow

Use the `agentic-diff` MCP App tools to present clear, auditable diffs grounded in the actual files on disk and annotated with your logical decisions.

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

## 2. Edit Code Normally

Make your edits using your normal file editing tools. Never attempt to copy raw diffs or file bodies into `present_diff` — the MCP server reads the real files deterministically from git or your snapshot.

## 3. Present the Semantic Diff

After completing edits (or when the user asks to review changes), call `present_diff` with:

- `summary`: One-sentence summary of the overall change.
- `baseline` (default `"HEAD"`) or `snapshotId` (from step 1).
- `decisions`: Ordered list of logical decisions, each with `id`, `title`, `rationale`, `category`, and the `files` / `symbols` it touches.
- `correspondences`: Explicit hints whenever you **renamed**, **moved**, **split** (1 → N), or **merged** (N → 1) symbols so the viewer pairs old and new code accurately even when headers/signatures changed.

Example call:

```json
{
  "summary": "Renamed and relocated record parser, extracted validation helper, and updated callers.",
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
      "note": "Renamed and moved below validation helpers; added optional strict parameter."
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
  ]
}
```

## 4. Check Coverage & Handle Review Feedback

- Inspect the tool's text response: if `Coverage audit` reports unexplained symbols or hint warnings, update your `decisions` / `correspondences` so 100% of changed lines are honestly accounted for.
- When the user clicks **Send Review to Agent** inside the UI, address each flagged symbol or comment and call `present_diff` again to update the live side pane.

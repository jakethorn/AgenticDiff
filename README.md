# AgenticDiffChecker

An AST-aware, agent-intent-driven semantic diff viewer built as a cross-host **MCP App** (native in **Antigravity** and **Claude** via SEP-1865) with a **standalone local web preview** mode.

Unlike line-by-line git diffs that lose anchor points when function headers change or symbols move, AgenticDiffChecker parses before/after files with **Tree-sitter**, pairs moved/renamed/split symbols using agent hints + AST similarity, scopes diffs strictly inside matched entities, and enforces a **100% deterministic coverage audit** so no edited line can ever go unexplained.

## Features (Milestone 1)

- **Deterministic AST Engine + Agent Semantic Overlay**
  - First-class **TypeScript / JavaScript / TSX / JSX** extraction via `web-tree-sitter` WASM (functions, React components, classes + disjoint method extraction, interfaces, types, enums, import/export groups, and top-level blocks).
  - Pluggable `LanguageExtractor` architecture and canonical schema designed for upcoming **first-class C / C++** support (`.h`/`.hpp` ↔ `.c`/`.cpp` pairing, namespaces, templates, out-of-line methods, overloads, and `#include`/`#define`/`#ifdef` blocks) in Milestone 2.
  - **3-tier correspondence matcher**: validated agent hints (`rename`, `move`, `split`, `merge`) → exact structural identity → body-token + bigram similarity (with LIS reorder detection so ordinary line shifts never trigger false move badges).
  - **100% Coverage Audit**: flags any real diff hunk omitted from agent decisions in an **Unexplained Changes** section.
- **MCP App + Standalone Web Preview**
  - Works natively in Antigravity (inline, side pane `aux_pane`, and sidebar `global` entrypoints) and Claude via SEP-1865 (`@modelcontextprotocol/ext-apps`).
  - Optional `snapshot_baseline` tool isolates agent edits on an already-dirty git working tree.
  - Standalone local web preview (`npm run preview:demo` or `npm run preview:web`) shares the exact same React single-file UI.
- **Interactive Review Loop**
  - Approve or flag individual decisions and symbols, leave persistent inline comments, inspect the deterministic **Raw Diff** tab anytime, and click **Send Review to Agent** to push structured Markdown review feedback straight back to the conversation.

## Quick Start

```bash
npm install
npm run build
npm test
```

### Run Standalone Web Preview

Inspect the built-in TypeScript refactor showcase fixture (demonstrating renamed+moved functions, a 1→2 split, class method edits, cross-file type links, and an intentional unexplained change):

```bash
npm run preview:demo
```

Or inspect live uncommitted git changes in this (or any) repository:

```bash
npm run preview:web -- --repo . --base HEAD
```

### Install for Antigravity & Claude

```bash
npm run build
npm run install:plugin
```

Use `--dry-run` to preview or `--claude-only` to print only the Claude MCP JSON snippet.

## Roadmap (Milestone 2)

- **First-class C / C++ extractor** (`tree-sitter-c` + `tree-sitter-cpp`) with header↔source pairing, namespaces/templates/out-of-line methods, overload disambiguation, and preprocessor block support.
- **Walkthrough Tab**: guided step-by-step decision stepper with sign-off progress bar.
- **Semantic File Diff Tab**: full two-column file view aligned by matched AST symbols instead of raw line numbers.
- **Refactor Graph Tab**: interactive node-link graph of renames, moves, splits, merges, and cross-file links.

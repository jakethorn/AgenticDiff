# AgenticDiffChecker

An AST-aware, agent-intent-driven semantic diff viewer built as a cross-host **MCP App** (native in **Antigravity** and **Claude** via SEP-1865) with a **standalone local web preview** mode.

Unlike line-by-line git diffs that lose anchor points when function headers change or symbols move, AgenticDiffChecker parses before/after files with **Tree-sitter**, pairs moved/renamed/split symbols using agent hints + AST similarity, scopes diffs strictly inside matched entities, and enforces a **100% deterministic coverage audit** so no edited line can ever go unexplained.

## Features

- **First-Class Language Support (via `web-tree-sitter` WASM)**
  - **TypeScript / JavaScript / TSX / JSX**: functions, React components, disjoint multi-method class partitioning, interfaces, types, enums, import/export groups, attached JSDoc comments, and cross-file type usage links.
  - **C / C++** (`.c`, `.h`, `.cpp`, `.cc`, `.cxx`, `.hpp`, `.hh`, `.hxx`): header include-guard unwrapping, namespaces, templates, classes/structs & out-of-line qualified methods (`Class::method`), parameter-type **overload disambiguation**, bidirectional **`.h`/`.hpp` ↔ `.c`/`.cpp` declaration/definition pairing**, and preprocessor constructs (`#include` groups, `#define` macros, `#ifdef`/`#if` conditional blocks).
  - Graceful line-block fallback for any other file type behind a pluggable `LanguageExtractor` registry.
- **3-Tier Semantic Matcher & 100% Coverage Audit**
  - Validated agent hints (`rename`, `move`, `split`, `merge`) → exact structural identity → body-token + bigram similarity (with LIS reorder detection so ordinary line shifts stay `unchanged`).
  - Flags any real diff hunk omitted from agent decisions in an **Unexplained Changes** bucket.
- **Five Synchronized Review Views**
  - **Workspace**: Left rail (Agent Decisions, Unexplained Changes alert, File filter) + paired Old→New & Split/Merge symbol cards.
  - **Walkthrough**: Guided step-by-step decision stepper with review progress bar, keyboard navigation (`←` / `→`), **Approve & Next**, and final Unexplained Changes audit step.
  - **Semantic File**: Continuous two-column file view aligned by matched AST symbols instead of raw line numbers, with `Old ⇄ New` anchor pills, decision color stripes, collapsible unchanged rows, and cross-file jumps.
  - **Refactor Graph**: Interactive SVG node-link graph visualizing renames, moves, splits, merges, and cross-file `decl ↔ def` / type-link arcs with an inline node diff inspector.
  - **Raw Diff**: Deterministic line-by-line git diff & copyable unified patch for ground-truth verification.
- **MCP App + Interactive Review Loop**
  - Works natively in Antigravity (`aux_pane`, `global`, and inline) and Claude via SEP-1865 (`@modelcontextprotocol/ext-apps`).
  - Optional `snapshot_baseline` tool isolates agent edits on an already-dirty git working tree.
  - Approve/flag decisions and symbols, leave persistent inline comments, jump to files in Antigravity, and send structured Markdown review feedback straight back to the agent.

## Quick Start

```bash
npm install
npm run build
npm test
```

### Run Standalone Web Preview

Inspect the built-in refactor showcase fixtures (switchable live between TypeScript and C/C++ in the top bar):

```bash
npm run preview:demo       # TypeScript / TSX refactor fixture
npm run preview:demo-cpp   # C / C++ PacketBuffer refactor fixture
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

# AgenticDiffChecker

An AST-aware, agent-intent-driven semantic diff viewer built as a cross-host **MCP App** (native in **Antigravity**, **Claude Code**, **Claude Desktop**, **Cursor**, and any MCP client via SEP-1865) with a **standalone local web viewer**.

AgenticDiff combines your AI agent's decision-making and code changes into understandable diffs — showing not only what changed in the code, but also why — along with interactive UML class/dependency diffs, structured test & verification reports, and a 100% deterministic line-coverage audit.

## Views & Capabilities

- **Overview (`OVERVIEW.md`)**: Calm Markdown-style landing page with decision, file, and test counts, quick links into individual decisions and tabs, and a sidebar uniting Decisions and the collapsible File Tree.
- **Decisions**: Full-width master-detail view for reading each logical decision's reasoning, leaving comments, approving (green tick) or flagging (red flag), and jumping straight into related files.
- **Files**: Unified or side-by-side line diffs across all changed files with adjustable context buffer lines and color-coded status icons (added, modified, deleted, renamed).
- **UML Diff**: Interactive dagre-laid-out SVG diagram of added, modified, and removed classes, interfaces, structs, and dependencies (including `.h`/`.hpp` ↔ `.c`/`.cpp` merging), zoom/fit controls, middle-click panning, and a clickable side diff preview.
- **Tests**: Structured verification report organized into **Test Suites** (`unit` / `integration` / `e2e` with `[new]` badges and failure traces), **Build & Checks** (`typecheck` / `build` / `lint`), and **Manual Checks** (Expected vs. Observed), with `All` / `Failed` / `New` filters.
- **How To**: Built-in searchable Markdown guide (`HOW_TO.md`) anchored to the right of the tab bar.
- **First-Class Tree-sitter Support**: TypeScript / JavaScript / TSX / JSX and C / C++ via `web-tree-sitter` WASM, plus graceful line-block fallback for any other file type.
- **Dirty-Tree Isolation**: Optional `snapshot_baseline` MCP tool isolates agent edits on repositories that already have uncommitted changes.

---

## Install & Usage

Requires **Node.js >= 20**.

### Antigravity (Recommended Plugin Install)

Installs the portable plugin bundle (MCP server, logo, entrypoints, and `semantic-diff` skill) into `~/.gemini/config/plugins/agentic-diff/`:

```bash
npx -y agentic-diff-checker install
```

Antigravity discovers the plugin automatically (no restart needed). Open the side pane `+` menu → **Semantic Diff**, or ask your agent to present a semantic diff.

### Claude Code

```bash
claude mcp add agentic-diff -- npx -y agentic-diff-checker
```

### Claude Desktop / Cursor / Windsurf / Generic MCP Hosts

Add to your MCP config (`mcpServers`):

```json
{
  "mcpServers": {
    "agentic-diff": {
      "command": "npx",
      "args": ["-y", "agentic-diff-checker"]
    }
  }
}
```

### Standalone Local Web Viewer (No MCP Host Needed)

Inspect uncommitted git changes in the current repository (or try the built-in demos):

```bash
npx -y agentic-diff-checker web --repo . --base HEAD
npx -y agentic-diff-checker web --demo ts
npx -y agentic-diff-checker web --demo cpp
```

---

## Local Development

```bash
git clone https://github.com/jakethorn/AgenticDiffChecker.git
cd AgenticDiffChecker
npm install
npm run build
npm test
```

Run local previews or install the Antigravity plugin pointing at your local build:

```bash
npm run preview:demo           # TypeScript / TSX refactor demo
npm run preview:demo-cpp       # C / C++ PacketBuffer refactor demo
npm run preview:web -- --repo . --base HEAD
npm run install:plugin         # Installs plugin pointing to local dist/
```

## License

MIT — see [LICENSE](./LICENSE).

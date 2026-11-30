# AgenticDiff

**Understand what your AI coding agent changed — and why.**

AgenticDiff combines your AI agent's decision-making with its actual code changes into clear, reviewable diffs. Instead of digging through a raw wall of patches, you see changes grouped by intent, alongside visual architecture diagrams, test results, and a built-in review loop to send feedback straight back to your agent.

Works natively as an **MCP App** in **Antigravity**, **Claude Code**, **Claude Desktop**, **Cursor**, and other MCP clients — or standalone right in your browser.

![AgenticDiff Overview](docs/screenshots/overview.png)

---

## Why AgenticDiff?

- **The "why" next to the "what"** — Your agent groups related edits into logical **Decisions** explaining the reasoning behind each change.
- **No silent edits** — Every changed line is checked against your agent's decisions. Anything left unexplained is automatically highlighted under **Unexplained Changes**.
- **Readable refactors** — Renamed, moved, or split functions stay paired side-by-side instead of showing up as unrelated deletions and additions.
- **Built-in feedback loop** — Approve, flag, or comment on any decision or file, then send structured review notes right back to your AI assistant.

---

## A Quick Tour

### 1. Reasoning Right Above the Code

Pick any decision from **Overview** or the **Decisions** tab to read your agent's reasoning first, then expand the related files underneath to inspect the exact diff. Approve what looks good, flag what needs work, or leave targeted comments right where they belong.

![Decision reasoning paired with aligned semantic diff](docs/screenshots/decision-diff.png)

### 2. Visual Structure with UML Diff

Need the big picture? **UML Diff** maps out added, modified, and renamed classes, interfaces, and dependencies automatically. Scroll to zoom, middle-click drag to pan, and click any block to preview its diff right next to the diagram.

![Interactive UML Diff diagram with Side Diff Preview](docs/screenshots/uml-diff.png)

### 3. Confidence in One Place with Tests

The **Tests** tab shows everything your agent ran to verify its work — automated **Test Suites** (with newly added tests badged `NEW`), **Build & Checks** (typecheck, build, lint), and **Manual Checks** — each linked back to the decisions it verifies.

![Tests and verification report tab](docs/screenshots/tests.png)

### Plus Everything Else You Need
- **Files tab**: Classic unified or side-by-side file diffs with a collapsible repository tree.
- **Snapshots**: Already have uncommitted edits before your agent starts? Snapshots isolate only the changes your agent made.
- **How To tab**: A searchable built-in guide right inside the app whenever you need a refresher.
- **Dark & Light themes**: Switch themes or adjust diff context lines anytime in Settings.

---

## How the Review Loop Works

1. **Your agent makes edits** and presents its changes (along with its reasoning and test results).
2. **You review at your own pace** — start in **Overview**, drill into **Decisions**, **Files**, **UML Diff**, or **Tests**.
3. **Mark what matters** — click **Approve** (green tick), **Flag** (red flag), or add comments on decisions, files, or general notes.
4. **Send feedback back** — click **Send Review to Agent** (or **Copy Review Markdown**) in the bottom bar to give your AI clear, structured instructions on what to fix next.

---

## Install & Get Started

Requires **Node.js 20+**.

### Antigravity (One-Command Plugin Install)

Installs the plugin (MCP server, sidebar & side-pane entrypoints, and agent skill) automatically — no restart required:

```bash
npx -y @jakethorn/agentic-diff install
```

Open the side pane **`+`** menu → **Semantic Diff**, or ask your agent to present a semantic diff.

### Claude Code

```bash
claude mcp add agentic-diff -- npx -y @jakethorn/agentic-diff
```

### Claude Desktop, Cursor & Other MCP Clients

Add this entry under `mcpServers` in your MCP configuration:

```json
{
  "mcpServers": {
    "agentic-diff": {
      "command": "npx",
      "args": ["-y", "@jakethorn/agentic-diff"]
    }
  }
}
```

### Try It Right Now in Your Browser

Want to explore the UI first with built-in example refactors (no MCP setup needed)?

```bash
npx -y @jakethorn/agentic-diff web --demo ts      # TypeScript / React refactor demo
npx -y @jakethorn/agentic-diff web --demo cpp     # C / C++ refactor demo
npx -y @jakethorn/agentic-diff web --repo .       # Inspect uncommitted changes in your current repo
```

---

## Language Support

AgenticDiff understands symbol-level structure and UML relationships out of the box for **TypeScript, JavaScript, TSX, JSX, C, and C++**, and falls back smoothly to line-block diffs for every other language and file type.

---

<details>
<summary><strong>Local Development</strong></summary>

```bash
git clone https://github.com/jakethorn/AgenticDiff.git
cd AgenticDiff
npm install
npm run build
npm test
```

Useful scripts:
```bash
npm run preview:demo           # Launch TypeScript demo in browser
npm run preview:demo-cpp       # Launch C/C++ demo in browser
npm run preview:web -- --repo . --base HEAD
npm run install:plugin         # Install Antigravity plugin pointing to your local build
```

</details>

## License

MIT — see [LICENSE](./LICENSE).

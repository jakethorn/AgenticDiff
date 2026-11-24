#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const pluginSrcDir = path.join(repoRoot, 'plugin');
const serverEntry = path.join(repoRoot, 'dist', 'server', 'mcp-server.js');
const uiBundle = path.join(repoRoot, 'dist', 'ui', 'index.html');

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const claudeOnly = args.has('--claude-only');

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function copyRecursive(src, dest) {
  const stat = await fs.stat(src);
  if (stat.isDirectory()) {
    await fs.mkdir(dest, { recursive: true });
    const entries = await fs.readdir(src);
    for (const entry of entries) {
      await copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(src, dest);
  }
}

async function main() {
  const hasServer = await exists(serverEntry);
  const hasUi = await exists(uiBundle);

  if (!hasServer || !hasUi) {
    console.error('Build artifacts missing. Run `npm run build` first.');
    process.exit(1);
  }

  const normalizedServerPath = serverEntry.replace(/\\/g, '/');
  const antigravityPluginDir = path.join(
    os.homedir(),
    '.gemini',
    'config',
    'plugins',
    'agentic-diff'
  );

  if (!claudeOnly) {
    if (dryRun) {
      console.log(`[dry-run] Would install Antigravity plugin to: ${antigravityPluginDir}`);
    } else {
      await copyRecursive(pluginSrcDir, antigravityPluginDir);
      const mcpConfigPath = path.join(antigravityPluginDir, 'mcp_config.json');
      const rawMcp = await fs.readFile(mcpConfigPath, 'utf8');
      const renderedMcp = rawMcp.replace(
        /__REPO_ROOT__\/dist\/server\/mcp-server\.js/g,
        normalizedServerPath
      );
      await fs.writeFile(mcpConfigPath, renderedMcp, 'utf8');
      console.log(`Installed Antigravity plugin to:\n  ${antigravityPluginDir}`);
      console.log(
        'Antigravity discovers new plugins automatically. Open the side pane "+" menu -> "Semantic Diff", or ask the agent to present a semantic diff.'
      );
    }
    console.log('');
  }

  const claudeConfig = {
    mcpServers: {
      'agentic-diff': {
        command: 'node',
        args: [serverEntry],
      },
    },
  };

  console.log('Claude Desktop / Claude Code MCP config snippet:');
  console.log(JSON.stringify(claudeConfig, null, 2));
  console.log('');
  console.log(
    `Tip: Copy plugin/skills/semantic-diff/SKILL.md into your Claude skills/instructions so Claude automatically calls present_diff after edits.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_NAME = '@jakethorn/agentic-diff';

export interface InstallPluginOptions {
  homeDir?: string;
  packageRoot?: string;
  local?: boolean;
  dryRun?: boolean;
  claudeOnly?: boolean;
}

export interface InstallPluginResult {
  antigravityPluginDir: string;
  installedAntigravity: boolean;
  mcpConfig: {
    mcpServers: Record<string, { command: string; args: string[] }>;
  };
  claudeConfig: {
    mcpServers: Record<string, { command: string; args: string[] }>;
  };
}

function resolveDefaultPackageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..');
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function copyRecursive(src: string, dest: string): Promise<void> {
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

export async function installPlugin(
  options: InstallPluginOptions = {}
): Promise<InstallPluginResult> {
  const packageRoot = options.packageRoot ?? resolveDefaultPackageRoot();
  const homeDir = options.homeDir ?? os.homedir();
  const pluginSrcDir = path.join(packageRoot, 'plugin');
  const cliEntry = path.join(packageRoot, 'dist', 'server', 'cli.js');
  const uiBundle = path.join(packageRoot, 'dist', 'ui', 'index.html');

  if (options.local) {
    const [hasCli, hasUi] = await Promise.all([pathExists(cliEntry), pathExists(uiBundle)]);
    if (!hasCli || !hasUi) {
      throw new Error('Build artifacts missing. Run `npm run build` first.');
    }
  }

  const normalizedCliPath = cliEntry.replace(/\\/g, '/');
  const antigravityPluginDir = path.join(homeDir, '.gemini', 'config', 'plugins', 'agentic-diff');

  const mcpConfig = options.local
    ? {
        mcpServers: {
          'agentic-diff': {
            command: 'node',
            args: [normalizedCliPath, '--data-dir=${PLUGIN_DATA}'],
          },
        },
      }
    : {
        mcpServers: {
          'agentic-diff': {
            command: 'npx',
            args: ['-y', PACKAGE_NAME, '--data-dir=${PLUGIN_DATA}'],
          },
        },
      };

  const claudeConfig = options.local
    ? {
        mcpServers: {
          'agentic-diff': {
            command: 'node',
            args: [cliEntry],
          },
        },
      }
    : {
        mcpServers: {
          'agentic-diff': {
            command: 'npx',
            args: ['-y', PACKAGE_NAME],
          },
        },
      };

  let installedAntigravity = false;
  if (!options.claudeOnly && !options.dryRun) {
    await copyRecursive(pluginSrcDir, antigravityPluginDir);
    const mcpConfigPath = path.join(antigravityPluginDir, 'mcp_config.json');
    await fs.writeFile(mcpConfigPath, `${JSON.stringify(mcpConfig, null, 2)}\n`, 'utf8');
    installedAntigravity = true;
  }

  return {
    antigravityPluginDir,
    installedAntigravity,
    mcpConfig,
    claudeConfig,
  };
}

export async function runInstallCli(argv: string[], defaultLocal = false): Promise<void> {
  const args = new Set(argv);
  const dryRun = args.has('--dry-run');
  const claudeOnly = args.has('--claude-only');
  const local = args.has('--npx') ? false : args.has('--local') || defaultLocal;

  const result = await installPlugin({ local, dryRun, claudeOnly });

  if (!claudeOnly) {
    if (dryRun) {
      console.log(`[dry-run] Would install Antigravity plugin to:\n  ${result.antigravityPluginDir}`);
      console.log('[dry-run] Generated mcp_config.json:');
      console.log(JSON.stringify(result.mcpConfig, null, 2));
    } else {
      console.log(`Installed Antigravity plugin to:\n  ${result.antigravityPluginDir}`);
      console.log(
        'Antigravity discovers new plugins automatically. Open the side pane "+" menu -> "Semantic Diff", or ask your agent to present a semantic diff.'
      );
    }
    console.log('');
  }

  console.log('Claude Desktop / Cursor / generic MCP config snippet:');
  console.log(JSON.stringify(result.claudeConfig, null, 2));
  console.log('');
  console.log('Claude Code one-liner:');
  if (local) {
    console.log(`  claude mcp add agentic-diff -- node "${result.claudeConfig.mcpServers['agentic-diff']!.args[0]}"`);
  } else {
    console.log(`  claude mcp add agentic-diff -- npx -y ${PACKAGE_NAME}`);
  }
}

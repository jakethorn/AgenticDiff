#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInstallCli, PACKAGE_NAME } from './install-plugin.js';
import { runMcpServer } from './mcp-server.js';
import { runWebPreviewCli } from './web-preview.js';

export type CliCommand = 'mcp' | 'web' | 'install' | 'help' | 'version';

export function parseCliCommand(argv: string[]): { command: CliCommand; rest: string[] } {
  const first = argv[0];
  if (!first) return { command: 'mcp', rest: [] };
  if (first === 'mcp') return { command: 'mcp', rest: argv.slice(1) };
  if (first === 'web' || first === 'preview') return { command: 'web', rest: argv.slice(1) };
  if (first === 'install') return { command: 'install', rest: argv.slice(1) };
  if (first === '-h' || first === '--help' || first === 'help') {
    return { command: 'help', rest: argv.slice(1) };
  }
  if (first === '-v' || first === '--version' || first === 'version') {
    return { command: 'version', rest: argv.slice(1) };
  }
  // Flags like --data-dir=... default to running the stdio MCP server
  return { command: 'mcp', rest: argv };
}

function readPackageVersion(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(here, '..', '..', 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return parsed.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function printHelp(): void {
  console.log(`${PACKAGE_NAME} v${readPackageVersion()}

AST-aware, agent-intent-driven semantic diff MCP App & local web viewer.

Usage:
  ${PACKAGE_NAME} [mcp] [--data-dir=<path>]      Start stdio MCP server (default)
  ${PACKAGE_NAME} web [options]                  Start standalone local web viewer
  ${PACKAGE_NAME} install [--local] [--dry-run]  Install Antigravity plugin & print MCP config
  ${PACKAGE_NAME} --help | --version

Web viewer options:
  --repo <path>          Git repository path (default: current directory)
  --base <ref>           Git baseline ref (default: HEAD)
  --port <number>        Local port (default: 4177)
  --demo [ts|cpp]        Launch with a built-in refactor showcase fixture

Install options:
  --dry-run              Preview install location and generated MCP config
  --claude-only          Only print Claude / generic MCP config snippet
  --local                Point config to this local build instead of npx`);
}

function isDirectCliExecution(): boolean {
  const invoked = process.argv[1];
  if (!invoked) return false;
  try {
    return fs.realpathSync(invoked) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return invoked.endsWith('cli.js') || invoked.endsWith('cli.ts');
  }
}

async function main(): Promise<void> {
  const { command, rest } = parseCliCommand(process.argv.slice(2));
  if (command === 'help') {
    printHelp();
    return;
  }
  if (command === 'version') {
    console.log(readPackageVersion());
    return;
  }
  if (command === 'web') {
    await runWebPreviewCli(rest);
    return;
  }
  if (command === 'install') {
    await runInstallCli(rest, false);
    return;
  }
  await runMcpServer(rest);
}

if (isDirectCliExecution()) {
  main().catch((err) => {
    console.error('[agentic-diff] Fatal error:', err);
    process.exit(1);
  });
}

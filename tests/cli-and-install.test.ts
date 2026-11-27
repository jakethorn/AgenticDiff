import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseCliCommand } from '../src/server/cli.js';
import { installPlugin, PACKAGE_NAME } from '../src/server/install-plugin.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('CLI routing and portable plugin installer', () => {
  it('routes CLI arguments cleanly across mcp, web, install, help, and version', () => {
    expect(parseCliCommand([])).toEqual({ command: 'mcp', rest: [] });
    expect(parseCliCommand(['--data-dir=/tmp/data'])).toEqual({
      command: 'mcp',
      rest: ['--data-dir=/tmp/data'],
    });
    expect(parseCliCommand(['mcp', '--data-dir', '/tmp/data'])).toEqual({
      command: 'mcp',
      rest: ['--data-dir', '/tmp/data'],
    });
    expect(parseCliCommand(['web', '--demo', 'cpp', '--port', '4199'])).toEqual({
      command: 'web',
      rest: ['--demo', 'cpp', '--port', '4199'],
    });
    expect(parseCliCommand(['install', '--dry-run'])).toEqual({
      command: 'install',
      rest: ['--dry-run'],
    });
    expect(parseCliCommand(['--help'])).toEqual({ command: 'help', rest: [] });
    expect(parseCliCommand(['--version'])).toEqual({ command: 'version', rest: [] });
  });

  it('installs a portable npx-backed Antigravity plugin into a target home directory', async () => {
    const fakeHome = await makeTempDir('agentic-diff-home-');
    const result = await installPlugin({ homeDir: fakeHome, local: false });

    expect(result.installedAntigravity).toBe(true);
    expect(result.mcpConfig.mcpServers['agentic-diff']).toEqual({
      command: 'npx',
      args: ['-y', PACKAGE_NAME, '--data-dir=${PLUGIN_DATA}'],
    });
    expect(result.claudeConfig.mcpServers['agentic-diff']).toEqual({
      command: 'npx',
      args: ['-y', PACKAGE_NAME],
    });

    const installedMcp = JSON.parse(
      await fs.readFile(path.join(result.antigravityPluginDir, 'mcp_config.json'), 'utf8')
    ) as typeof result.mcpConfig;
    expect(installedMcp).toEqual(result.mcpConfig);

    const installedPluginJson = await fs.readFile(
      path.join(result.antigravityPluginDir, 'plugin.json'),
      'utf8'
    );
    expect(installedPluginJson).toContain('"name": "agentic-diff"');

    const installedSkill = await fs.readFile(
      path.join(result.antigravityPluginDir, 'skills', 'semantic-diff', 'SKILL.md'),
      'utf8'
    );
    expect(installedSkill).toContain('testReport');
  });

  it('supports dry-run without writing files to disk', async () => {
    const fakeHome = await makeTempDir('agentic-diff-dry-');
    const result = await installPlugin({ homeDir: fakeHome, dryRun: true });

    expect(result.installedAntigravity).toBe(false);
    await expect(fs.access(result.antigravityPluginDir)).rejects.toThrow();
  });
});

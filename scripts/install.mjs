#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const installModule = path.join(repoRoot, 'dist', 'server', 'install-plugin.js');

try {
  const { runInstallCli } = await import(pathToFileURL(installModule).href);
  await runInstallCli(process.argv.slice(2), true);
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('ERR_MODULE_NOT_FOUND')) {
    console.error('Build artifacts missing. Run `npm run build` first.');
  } else {
    console.error(message);
  }
  process.exit(1);
}

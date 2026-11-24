import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FileDiffPair, PresentDiffInput } from '../core/types.js';

export interface DemoScenario {
  name: string;
  repoRoot: string;
  filePairs: FileDiffPair[];
  input: PresentDiffInput;
}

interface FixtureManifest {
  name: string;
  summary: string;
  files: Array<{
    path: string;
    oldPath?: string;
    status: 'added' | 'modified' | 'deleted' | 'renamed';
    oldFile?: string;
    newFile?: string;
  }>;
  decisions: PresentDiffInput['decisions'];
  correspondences: PresentDiffInput['correspondences'];
}

function resolveFixtureDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Works from both src/server/ (tsx) and dist/server/ (compiled)
  return path.resolve(here, '..', '..', 'fixtures', 'ts-refactor');
}

export async function loadDemoScenario(): Promise<DemoScenario> {
  const fixtureDir = resolveFixtureDir();
  const manifestPath = path.join(fixtureDir, 'manifest.json');
  const raw = await fs.readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(raw) as FixtureManifest;

  const filePairs: FileDiffPair[] = [];
  for (const f of manifest.files) {
    const oldContent = f.oldFile
      ? await fs.readFile(path.join(fixtureDir, f.oldFile), 'utf8')
      : '';
    const newContent = f.newFile
      ? await fs.readFile(path.join(fixtureDir, f.newFile), 'utf8')
      : '';
    filePairs.push({
      path: f.path,
      oldPath: f.oldPath,
      status: f.status,
      oldContent,
      newContent,
    });
  }

  return {
    name: manifest.name,
    repoRoot: fixtureDir,
    filePairs,
    input: {
      summary: manifest.summary,
      decisions: manifest.decisions,
      correspondences: manifest.correspondences,
    },
  };
}

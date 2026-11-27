import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FileDiffPair, PresentDiffInput } from '../core/types.js';

export type DemoId = 'ts' | 'cpp';

export interface DemoScenario {
  id: DemoId;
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
  testReport?: PresentDiffInput['testReport'];
}

export const DEMO_REGISTRY: Array<{ id: DemoId; folder: string; label: string }> = [
  { id: 'ts', folder: 'ts-refactor', label: 'Demo: TypeScript Account Refactor' },
  { id: 'cpp', folder: 'cpp-refactor', label: 'Demo: C/C++ PacketBuffer Refactor' },
];

function resolveFixtureDir(demoId: DemoId): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const entry = DEMO_REGISTRY.find((d) => d.id === demoId) ?? DEMO_REGISTRY[0]!;
  return path.resolve(here, '..', '..', 'fixtures', entry.folder);
}

export async function loadDemoScenario(demoId: DemoId = 'ts'): Promise<DemoScenario> {
  const fixtureDir = resolveFixtureDir(demoId);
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
    id: demoId,
    name: manifest.name,
    repoRoot: fixtureDir,
    filePairs,
    input: {
      summary: manifest.summary,
      decisions: manifest.decisions,
      correspondences: manifest.correspondences,
      testReport: manifest.testReport,
    },
  };
}

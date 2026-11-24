import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { BaselineInfo, FileDiffPair } from './types.js';
import { normalizePath } from './parser/registry.js';

const execFileAsync = promisify(execFile);

const MAX_FILE_BYTES = 512 * 1024;

interface GitRunResult {
  stdout: string;
  stderr: string;
  ok: boolean;
}

async function runGit(cwd: string, args: string[]): Promise<GitRunResult> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return { stdout, stderr, ok: true };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return {
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? (err instanceof Error ? err.message : String(err)),
      ok: false,
    };
  }
}

async function runGitBuffer(cwd: string, args: string[]): Promise<Buffer | null> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      encoding: 'buffer',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout as unknown as Buffer;
  } catch {
    return null;
  }
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export async function findRepoRoot(startDir: string): Promise<string> {
  const resolved = path.resolve(startDir);
  const res = await runGit(resolved, ['rev-parse', '--show-toplevel']);
  if (res.ok && res.stdout.trim()) {
    return path.resolve(res.stdout.trim());
  }
  return resolved;
}

export async function verifyGitRef(repoRoot: string, ref: string): Promise<string | null> {
  const res = await runGit(repoRoot, ['rev-parse', '--short', '--verify', `${ref}^{commit}`]);
  if (!res.ok) return null;
  return res.stdout.trim() || null;
}

export async function listAvailableGitBaselines(repoRoot: string): Promise<BaselineInfo[]> {
  const baselines: BaselineInfo[] = [];
  const headShort = await verifyGitRef(repoRoot, 'HEAD');
  if (headShort) {
    baselines.push({
      kind: 'git',
      ref: 'HEAD',
      commitShort: headShort,
      label: `HEAD (${headShort})`,
    });

    const logRes = await runGit(repoRoot, [
      'log',
      '-n',
      '4',
      '--skip=1',
      '--format=%h\t%s',
    ]);
    if (logRes.ok && logRes.stdout.trim()) {
      const lines = logRes.stdout.trim().split(/\r?\n/);
      lines.forEach((line, idx) => {
        const [shortHash, subject] = line.split('\t');
        if (shortHash) {
          const relRef = `HEAD~${idx + 1}`;
          baselines.push({
            kind: 'git',
            ref: relRef,
            commitShort: shortHash,
            label: `${relRef} (${shortHash})${subject ? ` — ${subject.slice(0, 36)}` : ''}`,
          });
        }
      });
    }

    for (const branch of ['main', 'master']) {
      const branchShort = await verifyGitRef(repoRoot, branch);
      if (branchShort && branchShort !== headShort) {
        baselines.push({
          kind: 'git',
          ref: branch,
          commitShort: branchShort,
          label: `${branch} (${branchShort})`,
        });
      }
    }
  }
  return baselines;
}

async function readWorkingTreeText(repoRoot: string, relPath: string): Promise<string | null> {
  const fullPath = path.join(repoRoot, relPath);
  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const buf = await fs.readFile(fullPath);
    if (isBinaryBuffer(buf)) return null;
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

async function readGitRefText(repoRoot: string, ref: string, relPath: string): Promise<string | null> {
  const buf = await runGitBuffer(repoRoot, ['show', `${ref}:${normalizePath(relPath)}`]);
  if (!buf || buf.length > MAX_FILE_BYTES || isBinaryBuffer(buf)) return null;
  return buf.toString('utf8');
}

export async function listDirtyFiles(repoRoot: string): Promise<string[]> {
  const res = await runGit(repoRoot, ['status', '--porcelain=v1', '-uall', '-z']);
  if (!res.ok) return [];
  const tokens = res.stdout.split('\0').filter(Boolean);
  const files: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]!;
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (status.includes('R') || status.includes('C')) {
      files.push(normalizePath(filePath));
      i += 1; // skip original path token in -z porcelain format
    } else {
      files.push(normalizePath(filePath));
    }
  }
  return Array.from(new Set(files));
}

export async function collectGitFilePairs(
  repoRoot: string,
  baseRef = 'HEAD'
): Promise<{ pairs: FileDiffPair[]; baseline: BaselineInfo }> {
  const commitShort = await verifyGitRef(repoRoot, baseRef);

  if (!commitShort) {
    // Empty repo with no commits yet: show tracked + untracked non-ignored files as added
    const lsRes = await runGit(repoRoot, [
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
    ]);
    const rawPaths = lsRes.ok ? lsRes.stdout.split('\0').filter(Boolean) : [];
    const pairs: FileDiffPair[] = [];
    for (const rel of rawPaths) {
      const norm = normalizePath(rel);
      const text = await readWorkingTreeText(repoRoot, norm);
      if (text !== null) {
        pairs.push({
          path: norm,
          status: 'added',
          oldContent: '',
          newContent: text,
        });
      }
    }
    return {
      pairs,
      baseline: {
        kind: 'git',
        ref: baseRef,
        label: `${baseRef} (unborn branch)`,
      },
    };
  }

  // Parse `git diff --name-status -M -z <baseRef>`
  const diffRes = await runGit(repoRoot, ['diff', '--name-status', '-M', '-z', baseRef]);
  const pairs: FileDiffPair[] = [];
  const seenPaths = new Set<string>();

  if (diffRes.ok && diffRes.stdout.length > 0) {
    const parts = diffRes.stdout.split('\0');
    let i = 0;
    while (i < parts.length) {
      const statusToken = parts[i];
      if (!statusToken) {
        i += 1;
        continue;
      }
      const code = statusToken[0];

      if (code === 'R' || code === 'C') {
        const oldPath = normalizePath(parts[i + 1] ?? '');
        const newPath = normalizePath(parts[i + 2] ?? '');
        i += 3;
        if (!oldPath || !newPath) continue;
        const oldContent = await readGitRefText(repoRoot, baseRef, oldPath);
        const newContent = await readWorkingTreeText(repoRoot, newPath);
        if (oldContent !== null && newContent !== null) {
          seenPaths.add(newPath);
          pairs.push({
            path: newPath,
            oldPath,
            status: 'renamed',
            oldContent,
            newContent,
          });
        }
        continue;
      }

      const relPath = normalizePath(parts[i + 1] ?? '');
      i += 2;
      if (!relPath) continue;

      if (code === 'D') {
        const oldContent = await readGitRefText(repoRoot, baseRef, relPath);
        if (oldContent !== null) {
          seenPaths.add(relPath);
          pairs.push({
            path: relPath,
            status: 'deleted',
            oldContent,
            newContent: '',
          });
        }
      } else if (code === 'A') {
        const newContent = await readWorkingTreeText(repoRoot, relPath);
        if (newContent !== null) {
          seenPaths.add(relPath);
          pairs.push({
            path: relPath,
            status: 'added',
            oldContent: '',
            newContent,
          });
        }
      } else {
        const oldContent = await readGitRefText(repoRoot, baseRef, relPath);
        const newContent = await readWorkingTreeText(repoRoot, relPath);
        if (oldContent !== null && newContent !== null && oldContent !== newContent) {
          seenPaths.add(relPath);
          pairs.push({
            path: relPath,
            status: 'modified',
            oldContent,
            newContent,
          });
        }
      }
    }
  }

  // Also include untracked non-ignored files
  const untrackedRes = await runGit(repoRoot, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (untrackedRes.ok && untrackedRes.stdout.length > 0) {
    for (const raw of untrackedRes.stdout.split('\0').filter(Boolean)) {
      const norm = normalizePath(raw);
      if (seenPaths.has(norm)) continue;
      const newContent = await readWorkingTreeText(repoRoot, norm);
      if (newContent !== null) {
        seenPaths.add(norm);
        pairs.push({
          path: norm,
          status: 'added',
          oldContent: '',
          newContent,
        });
      }
    }
  }

  return {
    pairs,
    baseline: {
      kind: 'git',
      ref: baseRef,
      commitShort,
      label: `${baseRef} (${commitShort})`,
    },
  };
}

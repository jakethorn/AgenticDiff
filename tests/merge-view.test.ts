import { describe, expect, it } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import {
  buildMergedFileView,
  collapseDiffLinesWithBuffer,
} from '../src/core/merge-file-view.js';
import type { DiffLine } from '../src/core/types.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';

describe('5-Line Context Buffer & Same-File Hunk Merging', () => {
  it('merges nearby edits in include/packet_buffer.hpp (line 6 & line 9) into one seamless block with 5-line buffers', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'C++ Demo' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const hppCorrs = session.correspondences.filter(
      (c) => c.primaryFilePath === 'include/packet_buffer.hpp' && c.kind !== 'unchanged'
    );
    const merged = buildMergedFileView(
      'include/packet_buffer.hpp',
      hppCorrs,
      session.entities,
      session.fileContexts['include/packet_buffer.hpp'],
      5
    );

    // Collect the first continuous run of line rows (before any gap or semantic divider)
    const firstBlockNewLines: number[] = [];
    for (const r of merged.rows) {
      if (r.rowKind !== 'line') break;
      if (r.line.newLine !== undefined) firstBlockNewLines.push(r.line.newLine);
    }

    // Should seamlessly span L1 through L14:
    // L1-L5 (5 buffer lines above L6), L6 (+string_view), L7-L8 (context), L9 (MAX_FRAME_BYTES), L10-L14 (5 buffer lines below L9)
    expect(firstBlockNewLines[0]).toBe(1);
    expect(firstBlockNewLines).toContain(6);
    expect(firstBlockNewLines).toContain(9);
    expect(firstBlockNewLines[firstBlockNewLines.length - 1]).toBe(14);

    // Verify strictly increasing new line numbers (zero duplicated context lines!)
    for (let i = 1; i < firstBlockNewLines.length; i++) {
      expect(firstBlockNewLines[i]).toBeGreaterThan(firstBlockNewLines[i - 1]!);
    }

    // Verify ZERO duplicated newLine context rows across the entire merged file (even across semantic dividers!)
    const allNewLineNums = merged.rows
      .filter((r): r is Extract<typeof r, { rowKind: 'line' }> => r.rowKind === 'line')
      .map((r) => r.line.newLine)
      .filter((n): n is number => n !== undefined);
    expect(new Set(allNewLineNums).size).toBe(allNewLineNums.length);
  });

  it('adds 5 buffer lines above and below an isolated change in src/crc_util.c', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', demoId: 'cpp', label: 'C++ Demo' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    const crcCorrs = session.correspondences.filter(
      (c) => c.primaryFilePath === 'src/crc_util.c' && c.kind !== 'unchanged'
    );
    const merged = buildMergedFileView(
      'src/crc_util.c',
      crcCorrs,
      session.entities,
      session.fileContexts['src/crc_util.c'],
      5
    );

    const lineNums = merged.rows
      .filter((r): r is Extract<typeof r, { rowKind: 'line' }> => r.rowKind === 'line')
      .map((r) => r.line.newLine)
      .filter((n): n is number => n !== undefined);

    // Changed line is L8; 5 buffer lines above reaches L3 (including #include <stddef.h> & blank line), below reaches L11 (EOF)
    expect(lineNums[0]).toBe(3);
    expect(lineNums).toContain(8);
    expect(lineNums[lineNums.length - 1]).toBe(11);
  });

  it('collapses long unchanged stretches in Raw Diff to 5 buffer lines above and below each change', () => {
    const lines: DiffLine[] = Array.from({ length: 40 }, (_, i) => {
      const n = i + 1;
      if (n === 10 || n === 30) {
        return { type: 'modify', oldLine: n, newLine: n, oldText: `old ${n}`, newText: `new ${n}` };
      }
      return { type: 'context', oldLine: n, newLine: n, oldText: `line ${n}`, newText: `line ${n}` };
    });

    const rows = collapseDiffLinesWithBuffer(lines, 5);
    const gaps = rows.filter((r) => r.rowKind === 'gap');
    const visibleLineNums = rows
      .filter((r): r is Extract<typeof r, { rowKind: 'line' }> => r.rowKind === 'line')
      .map((r) => r.line.newLine);

    // Should keep L5..L15 around L10 and L25..L35 around L30, with 3 gaps (L1-4, L16-24, L36-40)
    expect(gaps).toHaveLength(3);
    expect(visibleLineNums[0]).toBe(5);
    expect(visibleLineNums).toContain(15);
    expect(visibleLineNums).not.toContain(16);
    expect(visibleLineNums).toContain(25);
    expect(visibleLineNums[visibleLineNums.length - 1]).toBe(35);
  });

  it('merges an added markdown file with blank lines into one continuous change with zero gaps', async () => {
    const mdContent = [
      '# Plan Title',
      '',
      '> Subtitle line',
      '',
      '**Goal:** Merge nearby changes seamlessly.',
      '',
      '## Details',
      '',
      '- Item 1',
      '- Item 2',
    ].join('\n');

    const session = await analyzeFilePairs({
      repoRoot: '/repo',
      baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
      filePairs: [
        {
          path: 'docs/plan.md',
          status: 'added',
          oldContent: '',
          newContent: mdContent,
        },
      ],
    });

    const corrs = session.correspondences.filter(
      (c) => c.primaryFilePath === 'docs/plan.md' && c.kind !== 'unchanged'
    );
    const merged = buildMergedFileView(
      'docs/plan.md',
      corrs,
      session.entities,
      session.fileContexts['docs/plan.md'],
      5
    );

    const gaps = merged.rows.filter((r) => r.rowKind === 'gap');
    const lineRows = merged.rows.filter(
      (r): r is Extract<typeof r, { rowKind: 'line' }> => r.rowKind === 'line'
    );

    expect(gaps).toHaveLength(0);
    expect(merged.hunkCount).toBe(1);
    expect(lineRows.map((r) => r.line.newLine)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(lineRows.every((r) => r.line.type === 'add')).toBe(true);
  });

  it('merges an added TypeScript file with blank lines between declarations without gaps', async () => {
    const tsContent = [
      "import type { Foo } from './foo.js';",
      '',
      'export function alpha(x: number): number {',
      '  return x + 1;',
      '}',
      '',
      'export function beta(x: number): number {',
      '  return x + 2;',
      '}',
    ].join('\n');

    const session = await analyzeFilePairs({
      repoRoot: '/repo',
      baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
      filePairs: [
        {
          path: 'src/util.ts',
          status: 'added',
          oldContent: '',
          newContent: tsContent,
        },
      ],
    });

    const corrs = session.correspondences.filter(
      (c) => c.primaryFilePath === 'src/util.ts' && c.kind !== 'unchanged'
    );
    const merged = buildMergedFileView(
      'src/util.ts',
      corrs,
      session.entities,
      session.fileContexts['src/util.ts'],
      5
    );

    const gaps = merged.rows.filter((r) => r.rowKind === 'gap');
    const lineRows = merged.rows.filter(
      (r): r is Extract<typeof r, { rowKind: 'line' }> => r.rowKind === 'line'
    );

    expect(gaps).toHaveLength(0);
    expect(merged.hunkCount).toBe(1);
    expect(lineRows.map((r) => r.line.newLine)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(lineRows.every((r) => r.line.type === 'add')).toBe(true);
  });

  it('merges a deleted TypeScript file with blank lines between declarations without gaps', async () => {
    const tsContent = [
      'export function first(): number {',
      '  return 1;',
      '}',
      '',
      'export function second(): number {',
      '  return 2;',
      '}',
    ].join('\n');

    const session = await analyzeFilePairs({
      repoRoot: '/repo',
      baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
      filePairs: [
        {
          path: 'src/legacy.ts',
          status: 'deleted',
          oldContent: tsContent,
          newContent: '',
        },
      ],
    });

    const corrs = session.correspondences.filter(
      (c) => c.primaryFilePath === 'src/legacy.ts' && c.kind !== 'unchanged'
    );
    const merged = buildMergedFileView(
      'src/legacy.ts',
      corrs,
      session.entities,
      session.fileContexts['src/legacy.ts'],
      5
    );

    const gaps = merged.rows.filter((r) => r.rowKind === 'gap');
    const lineRows = merged.rows.filter(
      (r): r is Extract<typeof r, { rowKind: 'line' }> => r.rowKind === 'line'
    );

    expect(gaps).toHaveLength(0);
    expect(merged.hunkCount).toBe(1);
    expect(lineRows.map((r) => r.line.oldLine)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(lineRows.every((r) => r.line.type === 'delete')).toBe(true);
  });

  it('merges an added interface followed by an added blank line and nearby edit within context buffer', async () => {
    const oldContent = [
      'export interface Session {',
      '  id: string;',
      '  summary: string;',
      '  files: string[];',
      '  entities: Record<string, unknown>;',
      '}',
    ].join('\n');

    const newContent = [
      'export interface ExtraMeta {',
      '  count: number;',
      '}',
      '',
      'export interface Session {',
      '  id: string;',
      '  summary: string;',
      '  files: string[];',
      '  extra: ExtraMeta;',
      '  entities: Record<string, unknown>;',
      '}',
    ].join('\n');

    const session = await analyzeFilePairs({
      repoRoot: '/repo',
      baseline: { kind: 'git', ref: 'HEAD', label: 'HEAD' },
      filePairs: [
        {
          path: 'src/types.ts',
          status: 'modified',
          oldContent,
          newContent,
        },
      ],
    });

    const corrs = session.correspondences.filter(
      (c) => c.primaryFilePath === 'src/types.ts' && c.kind !== 'unchanged'
    );
    const merged = buildMergedFileView(
      'src/types.ts',
      corrs,
      session.entities,
      session.fileContexts['src/types.ts'],
      5
    );

    const gaps = merged.rows.filter((r) => r.rowKind === 'gap');
    const lineRows = merged.rows.filter(
      (r): r is Extract<typeof r, { rowKind: 'line' }> => r.rowKind === 'line'
    );

    expect(gaps).toHaveLength(0);
    expect(merged.hunkCount).toBe(1);
    expect(lineRows.map((r) => r.line.newLine)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(lineRows[3]?.line.type).toBe('add');
    expect(lineRows[4]?.line.type).toBe('context');
  });
});

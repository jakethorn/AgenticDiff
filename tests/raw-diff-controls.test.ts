import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSummary } from '../src/core/types.js';
import type { DiffBridge } from '../src/ui/bridge.js';
import { RawDiffView } from '../src/ui/components/RawDiffView.js';

function makeFile(path: string, status: FileSummary['status']): FileSummary {
  return {
    path,
    status,
    language: 'typescript',
    parserMode: 'tree-sitter',
    addedLines: 4,
    deletedLines: status === 'added' ? 0 : 2,
    correspondenceIds: [],
    decisionIds: [],
    unexplainedCount: 0,
  };
}

function renderRaw(files: FileSummary[]): string {
  return renderToStaticMarkup(
    React.createElement(RawDiffView, {
      sessionId: 'sess-raw-controls',
      files,
      bufferLines: 5,
      railOpen: true,
      collapsedFolders: new Set<string>(),
      hasAgentMetadata: false,
      onToggleFolder: vi.fn(),
      onSetAllCollapsed: vi.fn(),
      onRevealFile: vi.fn(),
      bridge: { getRawDiff: vi.fn(() => new Promise(() => {})) } as unknown as DiffBridge,
    })
  );
}

describe('RawDiffView header controls', () => {
  it('omits Copy Patch and renders icon-only Split/Unified to the left of icon-only Full File toggle on modified files', () => {
    const html = renderRaw([makeFile('src/example.ts', 'modified')]);

    expect(html).toContain('Files (1)');
    expect(html).not.toContain('Changed Files');
    expect(html).not.toContain('Copy Patch');
    expect(html).not.toContain('lucide-copy');
    expect(html).not.toContain('>Full File<');
    expect(html).not.toContain('>Split<');
    expect(html).not.toContain('>Unified<');

    const splitIdx = html.indexOf('lucide-columns-2');
    const fullFileIdx = html.indexOf('lucide-chevrons-up-down');
    expect(splitIdx).toBeGreaterThan(-1);
    expect(fullFileIdx).toBeGreaterThan(-1);
    expect(splitIdx).toBeLessThan(fullFileIdx);

    expect(html).toContain('aria-label="Switch to side-by-side diff"');
    expect(html).toContain('aria-label="Expand full file"');
  });

  it('hides Split/Unified on added/deleted files while keeping the icon-only Full File toggle and no Copy Patch', () => {
    const addedHtml = renderRaw([makeFile('src/new-file.ts', 'added')]);
    expect(addedHtml).not.toContain('Copy Patch');
    expect(addedHtml).not.toContain('lucide-columns-2');
    expect(addedHtml).not.toContain('lucide-rows-3');
    expect(addedHtml).toContain('lucide-chevrons-up-down');
    expect(addedHtml).toContain('aria-label="Expand full file"');

    const deletedHtml = renderRaw([makeFile('src/old-file.ts', 'deleted')]);
    expect(deletedHtml).not.toContain('Copy Patch');
    expect(deletedHtml).not.toContain('lucide-columns-2');
    expect(deletedHtml).toContain('lucide-chevrons-up-down');
  });
});

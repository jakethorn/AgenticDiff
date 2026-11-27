import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DiffLine } from '../src/core/types.js';
import { DiffLinesTable } from '../src/ui/components/DiffLinesTable.js';

describe('DiffLinesTable layout for added/deleted vs modified files', () => {
  const addedLines: DiffLine[] = [
    { type: 'add', newLine: 1, newText: 'export const a = 1;' },
    { type: 'add', newLine: 2, newText: 'export const b = 2;' },
  ];

  const deletedLines: DiffLine[] = [
    { type: 'delete', oldLine: 1, oldText: 'export const oldA = 1;' },
    { type: 'delete', oldLine: 2, oldText: 'export const oldB = 2;' },
  ];

  const modifiedLines: DiffLine[] = [
    { type: 'context', oldLine: 1, newLine: 1, oldText: 'const x = 1;', newText: 'const x = 1;' },
    { type: 'add', newLine: 2, newText: 'const y = 2;' },
  ];

  it('renders added files full-width (unified) even when split layout is requested', () => {
    const html = renderToStaticMarkup(
      React.createElement(DiffLinesTable, {
        lines: addedLines,
        layout: 'split',
        fileStatus: 'added',
      })
    );

    expect(html).not.toContain('diff-split-divider');
    expect(html).not.toContain('diff-cell-empty');
    expect(html).toContain('diff-row-add');
  });

  it('renders deleted files full-width (unified) even when split layout is requested', () => {
    const html = renderToStaticMarkup(
      React.createElement(DiffLinesTable, {
        lines: deletedLines,
        layout: 'split',
        fileStatus: 'deleted',
      })
    );

    expect(html).not.toContain('diff-split-divider');
    expect(html).not.toContain('diff-cell-empty');
    expect(html).toContain('diff-row-delete');
  });

  it('keeps side-by-side split layout for modified and renamed files', () => {
    const modHtml = renderToStaticMarkup(
      React.createElement(DiffLinesTable, {
        lines: modifiedLines,
        layout: 'split',
        fileStatus: 'modified',
      })
    );
    const renHtml = renderToStaticMarkup(
      React.createElement(DiffLinesTable, {
        lines: modifiedLines,
        layout: 'split',
        fileStatus: 'renamed',
      })
    );

    expect(modHtml).toContain('diff-split-divider');
    expect(modHtml).toContain('diff-cell-empty');
    expect(renHtml).toContain('diff-split-divider');
    expect(renHtml).toContain('diff-cell-empty');
  });
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSummary } from '../src/core/types.js';
import type { DiffBridge } from '../src/ui/bridge.js';
import type { FileTreeProps } from '../src/ui/components/FileTree.js';

let capturedOnSelectFile: ((filePath: string) => void) | null = null;

vi.mock('../src/ui/components/FileTree.js', () => ({
  FileTree: (props: FileTreeProps) => {
    capturedOnSelectFile = props.onSelectFile;
    return null;
  },
}));

import { RawDiffView } from '../src/ui/components/RawDiffView.js';

describe('RawDiffView file selection reveal', () => {
  it('calls onRevealFile when a file is selected from the file tree', () => {
    capturedOnSelectFile = null;
    const onRevealFile = vi.fn();
    const files: FileSummary[] = [
      {
        path: 'mxslc++/tests/data/error_message/recovery/recovery001.mxsl',
        status: 'added',
        language: 'text',
        parserMode: 'line-fallback',
        addedLines: 10,
        deletedLines: 0,
        correspondenceIds: [],
        decisionIds: [],
        unexplainedCount: 0,
      },
    ];

    renderToStaticMarkup(
      React.createElement(RawDiffView, {
        sessionId: 'sess-1',
        files,
        bufferLines: 5,
        railOpen: true,
        collapsedFolders: new Set(['mxslc++/tests/data/error_message/recovery']),
        hasAgentMetadata: false,
        onToggleFolder: vi.fn(),
        onSetAllCollapsed: vi.fn(),
        onRevealFile,
        bridge: {} as DiffBridge,
        onToast: vi.fn(),
      })
    );

    expect(capturedOnSelectFile).not.toBeNull();
    capturedOnSelectFile!('mxslc++/tests/data/error_message/recovery/recovery001.mxsl');

    expect(onRevealFile).toHaveBeenCalledWith(
      'mxslc++/tests/data/error_message/recovery/recovery001.mxsl'
    );
  });
});

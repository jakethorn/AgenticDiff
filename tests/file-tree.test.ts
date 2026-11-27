import { describe, expect, it } from 'vitest';
import {
  buildFileTree,
  collectFolderKeys,
  filterFilesForTree,
  getAncestorFolderKeys,
  type FileTreeFolderNode,
} from '../src/core/file-tree.js';
import type { FileSummary } from '../src/core/types.js';

function makeFile(path: string, overrides: Partial<FileSummary> = {}): FileSummary {
  return {
    path,
    status: 'modified',
    language: 'typescript',
    parserMode: 'tree-sitter',
    addedLines: 3,
    deletedLines: 1,
    correspondenceIds: [],
    decisionIds: [],
    unexplainedCount: 0,
    ...overrides,
  };
}

describe('file-tree', () => {
  it('compacts single-child folder chains only when a directory has no direct files and returns exact ancestor keys', () => {
    const files: FileSummary[] = [
      makeFile('mxslc++/main.cpp'),
      makeFile('mxslc++/include/errors/CompileError.h'),
      makeFile('mxslc++/include/errors/Diagnostic.h'),
      makeFile('tools/vscode_extension/slx-vscode/src/engine.ts'),
    ];

    const tree = buildFileTree(files);

    expect(tree).toHaveLength(2);
    expect(tree[0]).toMatchObject({
      kind: 'folder',
      key: 'mxslc++',
      name: 'mxslc++',
      fileCount: 3,
    });
    expect(tree[1]).toMatchObject({
      kind: 'folder',
      key: 'tools/vscode_extension/slx-vscode/src',
      name: 'tools/vscode_extension/slx-vscode/src',
      fileCount: 1,
    });

    const mxslFolder = tree[0] as FileTreeFolderNode;
    expect(mxslFolder.children).toHaveLength(2);
    expect(mxslFolder.children[0]).toMatchObject({
      kind: 'folder',
      key: 'mxslc++/include/errors',
      name: 'include/errors',
      fileCount: 2,
    });
    expect(mxslFolder.children[1]).toMatchObject({
      kind: 'file',
      key: 'mxslc++/main.cpp',
      name: 'main.cpp',
    });

    expect(getAncestorFolderKeys(tree, 'mxslc++/include/errors/CompileError.h')).toEqual([
      'mxslc++',
      'mxslc++/include/errors',
    ]);
    expect(getAncestorFolderKeys(tree, 'tools/vscode_extension/slx-vscode/src/engine.ts')).toEqual([
      'tools/vscode_extension/slx-vscode/src',
    ]);
    expect(getAncestorFolderKeys(tree, 'mxslc++/main.cpp')).toEqual(['mxslc++']);
    expect(getAncestorFolderKeys(tree, 'does/not/exist.ts')).toEqual([]);

    expect(collectFolderKeys(tree)).toEqual([
      'mxslc++',
      'mxslc++/include/errors',
      'tools/vscode_extension/slx-vscode/src',
    ]);
  });

  it('normalizes backslashes, leading ./, and duplicate slashes without empty folders', () => {
    const files: FileSummary[] = [
      makeFile('./src\\ui//App.tsx'),
      makeFile('/README.md'),
    ];

    const tree = buildFileTree(files);

    expect(tree).toHaveLength(2);
    expect(tree[0]).toMatchObject({
      kind: 'folder',
      key: 'src/ui',
      name: 'src/ui',
      fileCount: 1,
    });
    expect(tree[1]).toMatchObject({
      kind: 'file',
      name: 'README.md',
    });

    const srcUi = tree[0] as FileTreeFolderNode;
    expect(srcUi.children).toHaveLength(1);
    expect(srcUi.children[0]).toMatchObject({
      kind: 'file',
      name: 'App.tsx',
    });

    expect(getAncestorFolderKeys(tree, './src\\ui//App.tsx')).toEqual(['src/ui']);
    expect(getAncestorFolderKeys(tree, '/README.md')).toEqual([]);
  });

  it('sorts folders before files naturally and case-insensitively, keeping root files at depth 0', () => {
    const files: FileSummary[] = [
      makeFile('README.md'),
      makeFile('package.json'),
      makeFile('docs/z.md'),
      makeFile('Docs/a.md'),
      makeFile('tests/recovery10.txt'),
      makeFile('tests/recovery2.txt'),
      makeFile('tests/recovery1.txt'),
    ];

    const tree = buildFileTree(files);

    expect(tree.map((n) => `${n.kind}:${n.name}`)).toEqual([
      'folder:Docs',
      'folder:docs',
      'folder:tests',
      'file:package.json',
      'file:README.md',
    ]);

    const testsFolder = tree[2] as FileTreeFolderNode;
    expect(testsFolder.children.map((n) => n.name)).toEqual([
      'recovery1.txt',
      'recovery2.txt',
      'recovery10.txt',
    ]);

    expect(collectFolderKeys(buildFileTree([makeFile('README.md')]))).toEqual([]);
  });

  it('aggregates fileCount and unexplainedCount across nested and compacted folders', () => {
    const files: FileSummary[] = [
      makeFile('a/b/c/f1.ts', { unexplainedCount: 2 }),
      makeFile('a/b/d/f2.ts', { unexplainedCount: 0 }),
      makeFile('a/b/d/f3.ts', { unexplainedCount: 3 }),
    ];

    const tree = buildFileTree(files);

    expect(tree).toHaveLength(1);
    const ab = tree[0] as FileTreeFolderNode;
    expect(ab).toMatchObject({
      kind: 'folder',
      key: 'a/b',
      name: 'a/b',
      fileCount: 3,
      unexplainedCount: 5,
    });
    expect(ab.children[0]).toMatchObject({
      kind: 'folder',
      key: 'a/b/c',
      name: 'c',
      fileCount: 1,
      unexplainedCount: 2,
    });
    expect(ab.children[1]).toMatchObject({
      kind: 'folder',
      key: 'a/b/d',
      name: 'd',
      fileCount: 2,
      unexplainedCount: 3,
    });
  });

  it('matches renamed files by oldPath as well as current path and preserves extraMatchedPaths', () => {
    const renamed = makeFile('src/newName.ts', {
      status: 'renamed',
      oldPath: 'src/oldName.ts',
    });
    const other = makeFile('src/other.ts');
    const guide = makeFile('docs/guide.md');
    const files = [renamed, other, guide];

    expect(filterFilesForTree(files, 'oldname')).toEqual([renamed]);
    expect(filterFilesForTree(files, 'NEWNAME')).toEqual([renamed]);
    expect(filterFilesForTree(files, 'symbolHit', new Set(['docs/guide.md']))).toEqual([guide]);
    expect(filterFilesForTree(files, '   ')).toEqual(files);
  });

  it('normalizes leading ./, leading /, duplicate slashes, and backslashes in search queries without dropping trailing slash intent', () => {
    const app = makeFile('./src/ui/App.tsx');
    const fluid = makeFile('src/fluid.ts');
    const renamed = makeFile('src/new.ts', {
      status: 'renamed',
      oldPath: 'src/old/dir.ts',
    });
    const files = [app, fluid, renamed];

    expect(filterFilesForTree(files, './src/ui/App.tsx')).toEqual([app]);
    expect(filterFilesForTree(files, '/src//ui/App.tsx')).toEqual([app]);
    expect(filterFilesForTree(files, './src\\old//dir.ts')).toEqual([renamed]);
    expect(filterFilesForTree(files, 'ui/')).toEqual([app]);
    expect(filterFilesForTree(files, './')).toEqual([]);
  });
});

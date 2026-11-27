import type { ApprovalStatus, Correspondence, FileSummary } from './types.js';

export interface FileTreeFolderNode {
  kind: 'folder';
  key: string;
  name: string;
  children: FileTreeNode[];
  fileCount: number;
  unexplainedCount: number;
}

export interface FileTreeFileNode {
  kind: 'file';
  key: string;
  name: string;
  file: FileSummary;
}

export type FileTreeNode = FileTreeFolderNode | FileTreeFileNode;

interface MutableFolder {
  name: string;
  fullPath: string;
  folders: Map<string, MutableFolder>;
  files: FileTreeFileNode[];
}

function normalizeSegments(rawPath: string): string[] {
  return rawPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.');
}

function normalizeTreePath(rawPath: string): string {
  return normalizeSegments(rawPath).join('/');
}

function compareNames(a: string, b: string): number {
  const cmp = a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  if (cmp !== 0) return cmp;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function finalizeFolder(dir: MutableFolder): FileTreeFolderNode {
  const childFolders = Array.from(dir.folders.values())
    .map(finalizeFolder)
    .sort((a, b) => compareNames(a.name, b.name));

  const fileNodes = [...dir.files].sort((a, b) => compareNames(a.name, b.name));

  if (childFolders.length === 1 && fileNodes.length === 0) {
    const only = childFolders[0]!;
    return {
      kind: 'folder',
      key: only.key,
      name: `${dir.name}/${only.name}`,
      children: only.children,
      fileCount: only.fileCount,
      unexplainedCount: only.unexplainedCount,
    };
  }

  let fileCount = fileNodes.length;
  let unexplainedCount = 0;
  for (const folder of childFolders) {
    fileCount += folder.fileCount;
    unexplainedCount += folder.unexplainedCount;
  }
  for (const fileNode of fileNodes) {
    unexplainedCount += fileNode.file.unexplainedCount;
  }

  return {
    kind: 'folder',
    key: dir.fullPath,
    name: dir.name,
    children: [...childFolders, ...fileNodes],
    fileCount,
    unexplainedCount,
  };
}

export function buildFileTree(files: readonly FileSummary[]): FileTreeNode[] {
  const root: MutableFolder = {
    name: '',
    fullPath: '',
    folders: new Map(),
    files: [],
  };

  for (const file of files) {
    const segments = normalizeSegments(file.path);
    if (segments.length === 0) continue;

    let current = root;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i]!;
      let next = current.folders.get(seg);
      if (!next) {
        next = {
          name: seg,
          fullPath: current.fullPath ? `${current.fullPath}/${seg}` : seg,
          folders: new Map(),
          files: [],
        };
        current.folders.set(seg, next);
      }
      current = next;
    }

    const fileName = segments[segments.length - 1]!;
    current.files.push({
      kind: 'file',
      key: file.path,
      name: fileName,
      file,
    });
  }

  const rootFolders = Array.from(root.folders.values())
    .map(finalizeFolder)
    .sort((a, b) => compareNames(a.name, b.name));
  const rootFiles = [...root.files].sort((a, b) => compareNames(a.name, b.name));

  return [...rootFolders, ...rootFiles];
}

export function normalizeTreeQuery(query: string): string {
  const slashQ = query
    .trim()
    .toLowerCase()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/');
  if (!slashQ) return '';
  const stripped = slashQ
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '')
    .replace(/\/(?:\.\/)+/g, '/');
  return stripped || slashQ;
}

export function filterFilesForTree(
  files: readonly FileSummary[],
  query: string,
  extraMatchedPaths?: ReadonlySet<string>
): FileSummary[] {
  const normalizedQ = normalizeTreeQuery(query);
  if (!normalizedQ) return [...files];

  return files.filter((file) => {
    if (extraMatchedPaths?.has(file.path)) return true;
    if (normalizeTreePath(file.path).toLowerCase().includes(normalizedQ)) return true;
    if (file.oldPath && normalizeTreePath(file.oldPath).toLowerCase().includes(normalizedQ)) {
      return true;
    }
    return false;
  });
}

export function collectFolderKeys(nodes: readonly FileTreeNode[]): string[] {
  const keys: string[] = [];
  const visit = (list: readonly FileTreeNode[]) => {
    for (const node of list) {
      if (node.kind === 'folder') {
        keys.push(node.key);
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return keys;
}

export function getAncestorFolderKeys(
  nodes: readonly FileTreeNode[],
  filePath: string
): string[] {
  const target = normalizeTreePath(filePath);
  if (!target) return [];

  const findPath = (list: readonly FileTreeNode[]): string[] | null => {
    for (const node of list) {
      if (node.kind === 'file') {
        if (normalizeTreePath(node.file.path) === target) {
          return [];
        }
      } else {
        const match = findPath(node.children);
        if (match !== null) {
          return [node.key, ...match];
        }
      }
    }
    return null;
  };

  return findPath(nodes) ?? [];
}

export function computeFileReviewStatuses(
  files: readonly FileSummary[],
  correspondences: readonly Correspondence[],
  correspondenceStatus: Readonly<Record<string, ApprovalStatus>>
): Record<string, ApprovalStatus> {
  const corrIdsByFile = new Map<string, string[]>();
  for (const corr of correspondences) {
    if (corr.kind === 'unchanged') continue;
    const list = corrIdsByFile.get(corr.primaryFilePath) ?? [];
    list.push(corr.id);
    corrIdsByFile.set(corr.primaryFilePath, list);
  }

  const result: Record<string, ApprovalStatus> = {};
  for (const file of files) {
    const ids = corrIdsByFile.get(file.path) ?? [];
    if (ids.length === 0) {
      result[file.path] = 'pending';
      continue;
    }
    const statuses = ids.map((id) => correspondenceStatus[id] ?? 'pending');
    if (statuses.some((s) => s === 'flagged')) {
      result[file.path] = 'flagged';
    } else if (statuses.every((s) => s === 'approved')) {
      result[file.path] = 'approved';
    } else {
      result[file.path] = 'pending';
    }
  }

  return result;
}

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileMinus,
  FilePlus,
  FileSymlink,
  FileText,
  Flag,
  Folder,
  FolderOpen,
} from 'lucide-react';
import type { ApprovalStatus, FileSummary } from '../../core/types.js';
import {
  buildFileTree,
  collectFolderKeys,
  type FileTreeNode,
} from '../../core/file-tree.js';

export interface FileTreeProps {
  title: string;
  files: FileSummary[];
  totalFileCount: number;
  selectedPath: string | null;
  collapsedFolders: ReadonlySet<string>;
  isFiltering: boolean;
  filterKey: string;
  hasAgentMetadata?: boolean;
  fileReviewStatuses?: Readonly<Record<string, ApprovalStatus>>;
  onSelectFile: (filePath: string) => void;
  onToggleFolder: (folderKey: string) => void;
  onSetAllCollapsed: (folderKeys: string[], collapsed: boolean) => void;
}

function renderFileStatusIcon(status: FileSummary['status']): React.ReactNode {
  switch (status) {
    case 'added':
      return <FilePlus size={14} />;
    case 'deleted':
      return <FileMinus size={14} />;
    case 'renamed':
      return <FileSymlink size={14} />;
    case 'modified':
    default:
      return <FileText size={14} />;
  }
}

function formatFileTooltip(
  file: FileSummary,
  hasAgentMetadata: boolean,
  reviewStatus: ApprovalStatus
): string {
  const pathLine =
    file.status === 'renamed' && file.oldPath
      ? `${file.oldPath} → ${file.path}`
      : file.path;
  const mode = file.parserMode === 'tree-sitter' ? 'AST' : 'Lines';
  const unexp =
    hasAgentMetadata && file.unexplainedCount > 0
      ? ` · ${file.unexplainedCount} unexplained`
      : '';
  const reviewSuffix =
    reviewStatus === 'approved'
      ? ' · Approved'
      : reviewStatus === 'flagged'
        ? ' · Flagged'
        : '';
  return `${pathLine}\n+${file.addedLines} -${file.deletedLines} · ${mode}${unexp}${reviewSuffix}`;
}

export const FileTree: React.FC<FileTreeProps> = ({
  title,
  files,
  totalFileCount,
  selectedPath,
  collapsedFolders,
  isFiltering,
  filterKey,
  hasAgentMetadata = false,
  fileReviewStatuses,
  onSelectFile,
  onToggleFolder,
  onSetAllCollapsed,
}) => {
  const [filterCollapsed, setFilterCollapsed] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setFilterCollapsed(new Set());
  }, [filterKey]);

  const treeNodes = useMemo(() => buildFileTree(files), [files]);
  const allFolderKeys = useMemo(() => collectFolderKeys(treeNodes), [treeNodes]);

  const activeCollapsed = isFiltering ? filterCollapsed : collapsedFolders;
  const allCollapsed =
    allFolderKeys.length > 0 && allFolderKeys.every((key) => activeCollapsed.has(key));

  const handleToggleFolder = (folderKey: string) => {
    if (isFiltering) {
      setFilterCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(folderKey)) {
          next.delete(folderKey);
        } else {
          next.add(folderKey);
        }
        return next;
      });
      return;
    }
    onToggleFolder(folderKey);
  };

  const handleToggleAll = () => {
    const nextCollapsed = !allCollapsed;
    if (isFiltering) {
      setFilterCollapsed(nextCollapsed ? new Set(allFolderKeys) : new Set());
      return;
    }
    onSetAllCollapsed(allFolderKeys, nextCollapsed);
  };

  const renderNodes = (nodes: readonly FileTreeNode[]): React.ReactNode => {
    const levelHasFolders = nodes.some((n) => n.kind === 'folder');

    return nodes.map((node) => {
      if (node.kind === 'folder') {
        const isCollapsed = activeCollapsed.has(node.key);
        const fileWord = node.fileCount === 1 ? 'file' : 'files';
        const unexpSuffix =
          hasAgentMetadata && node.unexplainedCount > 0
            ? ` · ${node.unexplainedCount} unexplained`
            : '';
        const folderTooltip = `${node.key} (${node.fileCount} ${fileWord}${unexpSuffix})`;

        return (
          <div
            key={`folder:${node.key}`}
            className="file-tree-group"
            role="treeitem"
            aria-expanded={!isCollapsed}
          >
            <button
              type="button"
              className="file-tree-row file-tree-folder"
              onClick={() => handleToggleFolder(node.key)}
              title={folderTooltip}
            >
              <span className="file-tree-chevron" aria-hidden="true">
                {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              </span>
              <span className="file-tree-icon folder" aria-hidden="true">
                {isCollapsed ? <Folder size={13} /> : <FolderOpen size={13} />}
              </span>
              <span className="file-tree-label">{node.name}</span>
              {isCollapsed && (
                <span className="file-tree-meta">
                  {hasAgentMetadata && node.unexplainedCount > 0 && (
                    <AlertTriangle size={11} className="file-tree-warn" />
                  )}
                  <span className="file-tree-count">{node.fileCount}</span>
                </span>
              )}
            </button>

            {!isCollapsed && (
              <div className="file-tree-children" role="group">
                {renderNodes(node.children)}
              </div>
            )}
          </div>
        );
      }

      const isSelected = node.file.path === selectedPath;
      const reviewStatus = fileReviewStatuses?.[node.file.path] ?? 'pending';
      const reviewClass =
        reviewStatus === 'approved'
          ? 'review-approved'
          : reviewStatus === 'flagged'
            ? 'review-flagged'
            : '';
      return (
        <button
          key={`file:${node.key}`}
          type="button"
          role="treeitem"
          aria-selected={isSelected}
          className={`file-tree-row file-tree-file ${levelHasFolders ? 'align-with-folders' : ''} ${reviewClass} ${
            isSelected ? 'selected' : ''
          }`}
          onClick={() => onSelectFile(node.file.path)}
          title={formatFileTooltip(node.file, hasAgentMetadata, reviewStatus)}
        >
          <span
            className={`file-tree-icon file status-${node.file.status}`}
            aria-hidden="true"
          >
            {renderFileStatusIcon(node.file.status)}
          </span>
          <span className="file-tree-label">{node.name}</span>
          <span className="file-tree-meta">
            {hasAgentMetadata && node.file.unexplainedCount > 0 && (
              <AlertTriangle size={11} className="file-tree-warn" />
            )}
            {reviewStatus === 'approved' && (
              <span className="status-icon approved" title="Status: approved" aria-label="Approved">
                <Check size={13} />
              </span>
            )}
            {reviewStatus === 'flagged' && (
              <span className="status-icon flagged" title="Status: flagged" aria-label="Flagged">
                <Flag size={12} />
              </span>
            )}
          </span>
        </button>
      );
    });
  };

  const countLabel = isFiltering ? `${files.length} / ${totalFileCount}` : `${totalFileCount}`;

  return (
    <div className="rail-section">
      <div className="rail-section-title">
        <span>
          {title} ({countLabel})
        </span>
        {allFolderKeys.length > 0 && (
          <button
            type="button"
            className="file-tree-header-btn"
            onClick={handleToggleAll}
            title={allCollapsed ? 'Expand all folders' : 'Collapse all folders'}
            aria-label={allCollapsed ? 'Expand all folders' : 'Collapse all folders'}
          >
            {allCollapsed ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
          </button>
        )}
      </div>

      {files.length === 0 && totalFileCount > 0 ? (
        <div className="file-tree-empty">No matching files</div>
      ) : (
        <div className="file-tree" role="tree" aria-label={title}>
          {renderNodes(treeNodes)}
        </div>
      )}
    </div>
  );
};

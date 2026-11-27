import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FileCode2,
  Rows3,
  Search,
} from 'lucide-react';
import type { ApprovalStatus, FileSummary, RawFileDiff } from '../../core/types.js';
import { filterFilesForTree } from '../../core/file-tree.js';
import { collapseDiffLinesWithBuffer } from '../../core/merge-file-view.js';
import type { DiffBridge } from '../bridge.js';
import { DiffLinesTable } from './DiffLinesTable.js';
import { FileTree } from './FileTree.js';

interface RawDiffViewProps {
  sessionId: string;
  files: FileSummary[];
  initialFilePath?: string;
  bufferLines: number;
  railOpen: boolean;
  collapsedFolders: ReadonlySet<string>;
  hasAgentMetadata: boolean;
  fileReviewStatuses?: Readonly<Record<string, ApprovalStatus>>;
  onToggleFolder: (folderKey: string) => void;
  onSetAllCollapsed: (folderKeys: string[], collapsed: boolean) => void;
  onRevealFile: (filePath: string) => void;
  bridge: DiffBridge;
  onToast?: (msg: string) => void;
}

export const RawDiffView: React.FC<RawDiffViewProps> = ({
  sessionId,
  files,
  initialFilePath,
  bufferLines,
  railOpen,
  collapsedFolders,
  hasAgentMetadata,
  fileReviewStatuses,
  onToggleFolder,
  onSetAllCollapsed,
  onRevealFile,
  bridge,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(
    initialFilePath ?? files[0]?.path ?? ''
  );
  const [fileFilter, setFileFilter] = useState('');
  const [rawDiff, setRawDiff] = useState<RawFileDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState<'split' | 'unified'>('unified');
  const [showFullFile, setShowFullFile] = useState(false);

  useEffect(() => {
    setFileFilter('');
  }, [sessionId]);

  useEffect(() => {
    if (initialFilePath && files.some((f) => f.path === initialFilePath)) {
      setSelectedPath(initialFilePath);
      onRevealFile(initialFilePath);
    }
  }, [files, initialFilePath, onRevealFile]);

  useEffect(() => {
    if (!files.some((f) => f.path === selectedPath)) {
      setSelectedPath(files[0]?.path ?? '');
    }
  }, [files, selectedPath]);

  const visibleFiles = useMemo(
    () => filterFilesForTree(files, fileFilter),
    [fileFilter, files]
  );

  useEffect(() => {
    if (!selectedPath) {
      setRawDiff(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    bridge
      .getRawDiff(sessionId, selectedPath)
      .then((diff) => {
        if (!cancelled) setRawDiff(diff);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bridge, selectedPath, sessionId]);

  const displayedRows = useMemo(() => {
    if (!rawDiff) return [];
    return collapseDiffLinesWithBuffer(rawDiff.lines, showFullFile ? -1 : bufferLines);
  }, [bufferLines, rawDiff, showFullFile]);

  if (files.length === 0) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <FileCode2 size={28} />
        <strong>No changes detected</strong>
        <div>Working tree matches the selected baseline.</div>
      </div>
    );
  }

  const selectedFileStatus =
    rawDiff?.status ?? files.find((f) => f.path === selectedPath)?.status;
  const isSingleSided =
    selectedFileStatus === 'added' || selectedFileStatus === 'deleted';

  return (
    <div className="workspace">
      <aside className={`rail ${railOpen ? '' : 'collapsed'}`}>
        <div className="rail-search">
          <Search size={13} className="rail-search-icon" />
          <input
            type="text"
            placeholder="Filter files…"
            value={fileFilter}
            onChange={(e) => setFileFilter(e.target.value)}
          />
        </div>

        <FileTree
          title="Files"
          files={visibleFiles}
          totalFileCount={files.length}
          selectedPath={selectedPath || null}
          collapsedFolders={collapsedFolders}
          isFiltering={fileFilter.trim().length > 0}
          filterKey={fileFilter.trim().toLowerCase()}
          hasAgentMetadata={hasAgentMetadata}
          fileReviewStatuses={fileReviewStatuses}
          onSelectFile={(path) => {
            setSelectedPath(path);
            onRevealFile(path);
          }}
          onToggleFolder={onToggleFolder}
          onSetAllCollapsed={onSetAllCollapsed}
        />
      </aside>

      <main className="canvas">
        <div className="symbol-card">
          <div className="symbol-card-head">
            <div className="symbol-card-title-block">
              <div className="symbol-card-title-line">
                <span className="symbol-name">{selectedPath}</span>
              </div>
            </div>
            <div className="symbol-card-actions">
              {rawDiff && (
                <>
                  <span className="delta-add">+{rawDiff.addedLines}</span>
                  <span className="delta-del">-{rawDiff.deletedLines}</span>
                </>
              )}
              {!isSingleSided && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setLayout((l) => (l === 'split' ? 'unified' : 'split'))}
                  title={layout === 'split' ? 'Switch to unified diff' : 'Switch to side-by-side diff'}
                  aria-label={
                    layout === 'split' ? 'Switch to unified diff' : 'Switch to side-by-side diff'
                  }
                >
                  {layout === 'split' ? <Rows3 size={13} /> : <Columns2 size={13} />}
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowFullFile((v) => !v)}
                title={
                  showFullFile
                    ? `Collapse to context (${bufferLines} lines)`
                    : 'Expand full file'
                }
                aria-label={
                  showFullFile
                    ? `Collapse to context (${bufferLines} lines)`
                    : 'Expand full file'
                }
                aria-pressed={showFullFile}
              >
                {showFullFile ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
              </button>
            </div>
          </div>

          {loading && (
            <div style={{ padding: 20, color: 'var(--text-secondary)' }}>Loading raw diff…</div>
          )}
          {error && (
            <div style={{ padding: 20, color: 'var(--danger)' }}>{error}</div>
          )}
          {!loading && !error && rawDiff && (
            <DiffLinesTable
              rows={displayedRows}
              layout={layout}
              fileStatus={rawDiff.status}
            />
          )}
        </div>
      </main>
    </div>
  );
};

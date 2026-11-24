import React, { useEffect, useState } from 'react';
import { Columns2, Copy, FileCode2, Rows3 } from 'lucide-react';
import type { FileSummary, RawFileDiff } from '../../core/types.js';
import type { DiffBridge } from '../bridge.js';
import { DiffLinesTable } from './DiffLinesTable.js';

interface RawDiffViewProps {
  sessionId: string;
  files: FileSummary[];
  initialFilePath?: string;
  bridge: DiffBridge;
  onToast: (msg: string) => void;
}

export const RawDiffView: React.FC<RawDiffViewProps> = ({
  sessionId,
  files,
  initialFilePath,
  bridge,
  onToast,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(
    initialFilePath ?? files[0]?.path ?? ''
  );
  const [rawDiff, setRawDiff] = useState<RawFileDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState<'split' | 'unified'>('unified');

  useEffect(() => {
    if (initialFilePath && files.some((f) => f.path === initialFilePath)) {
      setSelectedPath(initialFilePath);
    } else if (!files.some((f) => f.path === selectedPath)) {
      setSelectedPath(files[0]?.path ?? '');
    }
  }, [files, initialFilePath, selectedPath]);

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

  const handleCopyPatch = async () => {
    if (!rawDiff?.unifiedPatch) return;
    try {
      await navigator.clipboard.writeText(rawDiff.unifiedPatch);
      onToast(`Copied unified patch for ${rawDiff.path}`);
    } catch {
      onToast('Clipboard unavailable in this host frame');
    }
  };

  if (files.length === 0) {
    return (
      <div className="empty-state">
        <FileCode2 size={28} />
        <div>No changed files in this diff session.</div>
      </div>
    );
  }

  return (
    <div className="workspace">
      <aside className="rail">
        <div className="rail-section">
          <div className="rail-section-title">
            <span>Changed Files ({files.length})</span>
          </div>
          {files.map((f) => (
            <button
              key={f.path}
              type="button"
              className={`rail-item ${f.path === selectedPath ? 'selected' : ''}`}
              onClick={() => setSelectedPath(f.path)}
            >
              <div className="rail-item-top">
                <span className="rail-item-title" style={{ fontFamily: 'var(--font-mono-stack)', fontSize: 12 }}>
                  {f.path}
                </span>
              </div>
              <div className="rail-item-meta">
                <span>{f.status}</span>
                <span className="delta-add">+{f.addedLines}</span>
                <span className="delta-del">-{f.deletedLines}</span>
              </div>
            </button>
          ))}
        </div>
      </aside>

      <main className="canvas">
        <div className="symbol-card">
          <div className="symbol-card-head">
            <div className="symbol-card-title-block">
              <div className="symbol-card-title-line">
                <span className="badge badge-neutral">Raw Git Line Diff</span>
                <span className="symbol-name">{selectedPath}</span>
              </div>
              <div className="symbol-meta-line">
                <span>Deterministic ground-truth line comparison (no semantic re-alignment)</span>
              </div>
            </div>
            <div className="symbol-card-actions">
              {rawDiff && (
                <>
                  <span className="delta-add">+{rawDiff.addedLines}</span>
                  <span className="delta-del">-{rawDiff.deletedLines}</span>
                </>
              )}
              <button
                type="button"
                className="icon-btn"
                onClick={() => setLayout((l) => (l === 'split' ? 'unified' : 'split'))}
              >
                {layout === 'split' ? <Rows3 size={13} /> : <Columns2 size={13} />}
                <span>{layout === 'split' ? 'Unified' : 'Split'}</span>
              </button>
              <button type="button" className="icon-btn" onClick={handleCopyPatch}>
                <Copy size={13} />
                <span>Copy Patch</span>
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
            <DiffLinesTable lines={rawDiff.lines} layout={layout} />
          )}
        </div>
      </main>
    </div>
  );
};

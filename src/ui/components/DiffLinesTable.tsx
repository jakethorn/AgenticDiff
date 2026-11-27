import React from 'react';
import { AlertTriangle, Sparkles } from 'lucide-react';
import type {
  CodeEntity,
  Correspondence,
  DiffLine,
  FileSummary,
  InlineSpan,
} from '../../core/types.js';
import type { MergedCodeRow } from '../../core/merge-file-view.js';

interface DiffLinesTableProps {
  lines?: DiffLine[];
  rows?: MergedCodeRow[];
  layout: 'split' | 'unified';
  fileStatus?: FileSummary['status'];
  entities?: Record<string, CodeEntity>;
  hasAgentMetadata?: boolean;
  activePairByCorrId?: Record<string, number>;
  onSelectPair?: (corrId: string, pairIdx: number) => void;
}

function renderSpans(spans: InlineSpan[] | undefined, fallbackText: string | undefined) {
  if (!spans || spans.length === 0) {
    return fallbackText ?? '';
  }
  return spans.map((s, idx) => {
    if (s.type === 'insert') {
      return (
        <span key={idx} className="span-insert">
          {s.text}
        </span>
      );
    }
    if (s.type === 'delete') {
      return (
        <span key={idx} className="span-delete">
          {s.text}
        </span>
      );
    }
    return <React.Fragment key={idx}>{s.text}</React.Fragment>;
  });
}

function renderDividerContent(
  corr: Correspondence,
  entities: Record<string, CodeEntity> | undefined,
  hasAgentMetadata: boolean | undefined,
  activePairIdx: number,
  onSelectPair?: (corrId: string, pairIdx: number) => void
) {
  const isUnexplained =
    Boolean(hasAgentMetadata) && corr.kind !== 'unchanged' && corr.decisionIds.length === 0;

  return (
    <div className="inline-semantic-divider">
      <div className="inline-semantic-divider-main">
        <span className="inline-divider-title">{corr.title}</span>
        {corr.subtitle && <span className="inline-divider-sub">{corr.subtitle}</span>}
        {isUnexplained && (
          <span className="badge badge-unexplained">
            <AlertTriangle size={10} />
            Unexplained
          </span>
        )}
      </div>

      {corr.agentNote && (
        <div className="inline-divider-note">
          <Sparkles size={11} style={{ color: 'var(--purple)', flexShrink: 0 }} />
          <span>{corr.agentNote}</span>
        </div>
      )}

      {corr.pairDiffs && corr.pairDiffs.length > 0 && onSelectPair && (
        <div className="inline-divider-pairs">
          <button
            type="button"
            className={`chip ${activePairIdx === -1 ? 'active' : ''}`}
            style={{ padding: '2px 7px', fontSize: 11 }}
            onClick={() => onSelectPair(corr.id, -1)}
          >
            Combined
          </button>
          {corr.pairDiffs.map((pd, idx) => {
            const oldE = entities?.[pd.oldEntityId];
            const newE = entities?.[pd.newEntityId];
            return (
              <button
                key={`${pd.oldEntityId}-${pd.newEntityId}`}
                type="button"
                className={`chip ${activePairIdx === idx ? 'active' : ''}`}
                style={{ padding: '2px 7px', fontSize: 11 }}
                onClick={() => onSelectPair(corr.id, idx)}
              >
                {oldE?.name ?? 'old'} → {newE?.name ?? 'new'} ({Math.round(pd.similarity * 100)}%)
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export const DiffLinesTable: React.FC<DiffLinesTableProps> = ({
  lines,
  rows,
  layout,
  fileStatus,
  entities,
  hasAgentMetadata,
  activePairByCorrId,
  onSelectPair,
}) => {
  const effectiveRows: MergedCodeRow[] =
    rows ?? (lines ?? []).map((line) => ({ rowKind: 'line' as const, line }));

  if (effectiveRows.length === 0) {
    return (
      <div style={{ padding: '10px 12px', color: 'var(--text-tertiary)', fontSize: 12 }}>
        No textual line differences.
      </div>
    );
  }

  const effectiveLayout: 'split' | 'unified' =
    fileStatus === 'added' || fileStatus === 'deleted' ? 'unified' : layout;

  const colSpan = effectiveLayout === 'unified' ? 4 : 6;

  if (effectiveLayout === 'unified') {
    return (
      <div className="diff-scroll">
        <table className="diff-table">
          <colgroup>
            <col style={{ width: '44px' }} />
            <col style={{ width: '44px' }} />
            <col style={{ width: '18px' }} />
            <col />
          </colgroup>
          <tbody>
            {effectiveRows.map((row, idx) => {
              if (row.rowKind === 'gap') {
                return (
                  <tr key={`gap-${idx}`} className="diff-gap-row">
                    <td colSpan={colSpan} className="diff-gap-cell">
                      ⋯ {row.hiddenCount} unchanged {row.hiddenCount === 1 ? 'line' : 'lines'}
                    </td>
                  </tr>
                );
              }
              if (row.rowKind === 'semantic-divider') {
                const pairIdx = activePairByCorrId?.[row.correspondence.id] ?? -1;
                return (
                  <tr key={`div-${row.correspondence.id}-${idx}`} className="diff-semantic-row">
                    <td colSpan={colSpan} className="diff-semantic-cell">
                      {renderDividerContent(
                        row.correspondence,
                        entities,
                        hasAgentMetadata,
                        pairIdx,
                        onSelectPair
                      )}
                    </td>
                  </tr>
                );
              }

              const line = row.line;
              if (line.type === 'context') {
                return (
                  <tr key={idx}>
                    <td className="diff-gutter">{line.oldLine ?? ''}</td>
                    <td className="diff-gutter">{line.newLine ?? ''}</td>
                    <td className="diff-sign"> </td>
                    <td className="diff-code">{line.newText ?? line.oldText ?? ''}</td>
                  </tr>
                );
              }
              if (line.type === 'delete') {
                return (
                  <tr key={idx} className="diff-row-delete">
                    <td className="diff-gutter">{line.oldLine ?? ''}</td>
                    <td className="diff-gutter" />
                    <td className="diff-sign">-</td>
                    <td className="diff-code">{line.oldText ?? ''}</td>
                  </tr>
                );
              }
              if (line.type === 'add') {
                return (
                  <tr key={idx} className="diff-row-add">
                    <td className="diff-gutter" />
                    <td className="diff-gutter">{line.newLine ?? ''}</td>
                    <td className="diff-sign">+</td>
                    <td className="diff-code">{line.newText ?? ''}</td>
                  </tr>
                );
              }
              return (
                <React.Fragment key={idx}>
                  <tr className="diff-row-delete">
                    <td className="diff-gutter">{line.oldLine ?? ''}</td>
                    <td className="diff-gutter" />
                    <td className="diff-sign">-</td>
                    <td className="diff-code">{renderSpans(line.oldSpans, line.oldText)}</td>
                  </tr>
                  <tr className="diff-row-add">
                    <td className="diff-gutter" />
                    <td className="diff-gutter">{line.newLine ?? ''}</td>
                    <td className="diff-sign">+</td>
                    <td className="diff-code">{renderSpans(line.newSpans, line.newText)}</td>
                  </tr>
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  // Split side-by-side table
  return (
    <div className="diff-scroll">
      <table className="diff-table">
        <colgroup>
          <col style={{ width: '44px' }} />
          <col style={{ width: '18px' }} />
          <col style={{ width: 'calc(50% - 62px)' }} />
          <col style={{ width: '44px' }} />
          <col style={{ width: '18px' }} />
          <col style={{ width: 'calc(50% - 62px)' }} />
        </colgroup>
        <tbody>
          {effectiveRows.map((row, idx) => {
            if (row.rowKind === 'gap') {
              return (
                <tr key={`gap-${idx}`} className="diff-gap-row">
                  <td colSpan={colSpan} className="diff-gap-cell">
                    ⋯ {row.hiddenCount} unchanged {row.hiddenCount === 1 ? 'line' : 'lines'}
                  </td>
                </tr>
              );
            }
            if (row.rowKind === 'semantic-divider') {
              const pairIdx = activePairByCorrId?.[row.correspondence.id] ?? -1;
              return (
                <tr key={`div-${row.correspondence.id}-${idx}`} className="diff-semantic-row">
                  <td colSpan={colSpan} className="diff-semantic-cell">
                    {renderDividerContent(
                      row.correspondence,
                      entities,
                      hasAgentMetadata,
                      pairIdx,
                      onSelectPair
                    )}
                  </td>
                </tr>
              );
            }

            const line = row.line;
            if (line.type === 'context') {
              return (
                <tr key={idx}>
                  <td className="diff-gutter">{line.oldLine ?? ''}</td>
                  <td className="diff-sign"> </td>
                  <td className="diff-code">{line.oldText ?? ''}</td>
                  <td className="diff-gutter diff-split-divider">{line.newLine ?? ''}</td>
                  <td className="diff-sign"> </td>
                  <td className="diff-code">{line.newText ?? ''}</td>
                </tr>
              );
            }
            if (line.type === 'delete') {
              return (
                <tr key={idx}>
                  <td className="diff-gutter" style={{ background: 'var(--diff-del-gutter)', color: 'var(--diff-del-text)' }}>
                    {line.oldLine ?? ''}
                  </td>
                  <td className="diff-sign" style={{ background: 'var(--diff-del-gutter)', color: 'var(--diff-del-text)' }}>
                    -
                  </td>
                  <td className="diff-code" style={{ background: 'var(--diff-del-bg)' }}>
                    {line.oldText ?? ''}
                  </td>
                  <td className="diff-gutter diff-split-divider diff-cell-empty" />
                  <td className="diff-sign diff-cell-empty" />
                  <td className="diff-code diff-cell-empty" />
                </tr>
              );
            }
            if (line.type === 'add') {
              return (
                <tr key={idx}>
                  <td className="diff-gutter diff-cell-empty" />
                  <td className="diff-sign diff-cell-empty" />
                  <td className="diff-code diff-cell-empty" />
                  <td className="diff-gutter diff-split-divider" style={{ background: 'var(--diff-add-gutter)', color: 'var(--diff-add-text)' }}>
                    {line.newLine ?? ''}
                  </td>
                  <td className="diff-sign" style={{ background: 'var(--diff-add-gutter)', color: 'var(--diff-add-text)' }}>
                    +
                  </td>
                  <td className="diff-code" style={{ background: 'var(--diff-add-bg)' }}>
                    {line.newText ?? ''}
                  </td>
                </tr>
              );
            }
            return (
              <tr key={idx}>
                <td className="diff-gutter" style={{ background: 'var(--diff-del-gutter)', color: 'var(--diff-del-text)' }}>
                  {line.oldLine ?? ''}
                </td>
                <td className="diff-sign" style={{ background: 'var(--diff-del-gutter)', color: 'var(--diff-del-text)' }}>
                  -
                </td>
                <td className="diff-code" style={{ background: 'var(--diff-del-bg)' }}>
                  {renderSpans(line.oldSpans, line.oldText)}
                </td>
                <td className="diff-gutter diff-split-divider" style={{ background: 'var(--diff-add-gutter)', color: 'var(--diff-add-text)' }}>
                  {line.newLine ?? ''}
                </td>
                <td className="diff-sign" style={{ background: 'var(--diff-add-gutter)', color: 'var(--diff-add-text)' }}>
                  +
                </td>
                <td className="diff-code" style={{ background: 'var(--diff-add-bg)' }}>
                  {renderSpans(line.newSpans, line.newText)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

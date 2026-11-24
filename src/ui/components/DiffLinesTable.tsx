import React from 'react';
import type { DiffLine, InlineSpan } from '../../core/types.js';

interface DiffLinesTableProps {
  lines: DiffLine[];
  layout: 'split' | 'unified';
  maxCollapsedContext?: number;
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

export const DiffLinesTable: React.FC<DiffLinesTableProps> = ({ lines, layout }) => {
  if (lines.length === 0) {
    return (
      <div style={{ padding: '10px 12px', color: 'var(--text-tertiary)', fontSize: 12 }}>
        No textual line differences inside this entity.
      </div>
    );
  }

  if (layout === 'unified') {
    return (
      <div className="diff-scroll">
        <table className="diff-table">
          <tbody>
            {lines.map((line, idx) => {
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
              // modify -> show paired delete + add with inline word highlights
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
          {lines.map((line, idx) => {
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
            // modify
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

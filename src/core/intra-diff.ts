import { createTwoFilesPatch, diffLines, diffWordsWithSpace } from 'diff';
import type { DiffLine, FileDiffPair, InlineSpan, IntraDiff, RawFileDiff } from './types.js';

function splitLinesStrict(text: string): string[] {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function splitChunkLines(chunkValue: string): string[] {
  const normalized = chunkValue.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n');
  if (normalized.endsWith('\n')) {
    parts.pop();
  }
  return parts;
}

function wordSimilarity(a: string, b: string): number {
  const ta = a.trim().split(/\s+/).filter(Boolean);
  const tb = b.trim().split(/\s+/).filter(Boolean);
  if (ta.length === 0 && tb.length === 0) return 1;
  if (ta.length === 0 || tb.length === 0) return 0;

  const counts = new Map<string, number>();
  for (const t of ta) counts.set(t, (counts.get(t) ?? 0) + 1);
  let overlap = 0;
  for (const t of tb) {
    const c = counts.get(t) ?? 0;
    if (c > 0) {
      overlap += 1;
      counts.set(t, c - 1);
    }
  }
  return (2 * overlap) / (ta.length + tb.length);
}

function computeInlineSpans(oldLine: string, newLine: string): { oldSpans: InlineSpan[]; newSpans: InlineSpan[] } {
  const parts = diffWordsWithSpace(oldLine, newLine);
  const oldSpans: InlineSpan[] = [];
  const newSpans: InlineSpan[] = [];

  for (const part of parts) {
    if (part.removed) {
      oldSpans.push({ text: part.value, type: 'delete' });
    } else if (part.added) {
      newSpans.push({ text: part.value, type: 'insert' });
    } else {
      oldSpans.push({ text: part.value, type: 'equal' });
      newSpans.push({ text: part.value, type: 'equal' });
    }
  }

  return { oldSpans, newSpans };
}

export function computeIntraDiff(
  oldText: string,
  oldStartLine: number,
  newText: string,
  newStartLine: number
): IntraDiff {
  if (oldText.length === 0 && newText.length === 0) {
    return { lines: [], addedCount: 0, deletedCount: 0, unchangedCount: 0 };
  }

  if (oldText.length === 0) {
    const added = splitLinesStrict(newText);
    const lines: DiffLine[] = added.map((text, idx) => ({
      type: 'add',
      newLine: newStartLine + idx,
      newText: text,
    }));
    return { lines, addedCount: lines.length, deletedCount: 0, unchangedCount: 0 };
  }

  if (newText.length === 0) {
    const deleted = splitLinesStrict(oldText);
    const lines: DiffLine[] = deleted.map((text, idx) => ({
      type: 'delete',
      oldLine: oldStartLine + idx,
      oldText: text,
    }));
    return { lines, addedCount: 0, deletedCount: lines.length, unchangedCount: 0 };
  }

  // Ensure both inputs end with a newline so diffLines compares the final line accurately
  const normOld = oldText.replace(/\r\n/g, '\n');
  const normNew = newText.replace(/\r\n/g, '\n');
  const changes = diffLines(
    normOld.endsWith('\n') ? normOld : `${normOld}\n`,
    normNew.endsWith('\n') ? normNew : `${normNew}\n`
  );

  const lines: DiffLine[] = [];
  let oldCursor = oldStartLine;
  let newCursor = newStartLine;
  let addedCount = 0;
  let deletedCount = 0;
  let unchangedCount = 0;

  let i = 0;
  while (i < changes.length) {
    const curr = changes[i]!;

    if (!curr.added && !curr.removed) {
      const ctxLines = splitChunkLines(curr.value);
      for (const text of ctxLines) {
        lines.push({
          type: 'context',
          oldLine: oldCursor++,
          newLine: newCursor++,
          oldText: text,
          newText: text,
        });
        unchangedCount += 1;
      }
      i += 1;
      continue;
    }

    // Group adjacent removed + added chunks so we can pair modified lines with inline word highlights
    const removedLines: string[] = [];
    const addedLines: string[] = [];
    while (i < changes.length && (changes[i]!.removed || changes[i]!.added)) {
      const c = changes[i]!;
      if (c.removed) {
        removedLines.push(...splitChunkLines(c.value));
      } else if (c.added) {
        addedLines.push(...splitChunkLines(c.value));
      }
      i += 1;
    }

    if (removedLines.length > 0 && addedLines.length > 0) {
      const pairCount = Math.min(removedLines.length, addedLines.length);
      for (let k = 0; k < pairCount; k++) {
        const oldLineText = removedLines[k]!;
        const newLineText = addedLines[k]!;
        const sim = wordSimilarity(oldLineText, newLineText);
        if (sim >= 0.3) {
          const { oldSpans, newSpans } = computeInlineSpans(oldLineText, newLineText);
          lines.push({
            type: 'modify',
            oldLine: oldCursor++,
            newLine: newCursor++,
            oldText: oldLineText,
            newText: newLineText,
            oldSpans,
            newSpans,
          });
          addedCount += 1;
          deletedCount += 1;
        } else {
          lines.push({
            type: 'delete',
            oldLine: oldCursor++,
            oldText: oldLineText,
          });
          lines.push({
            type: 'add',
            newLine: newCursor++,
            newText: newLineText,
          });
          deletedCount += 1;
          addedCount += 1;
        }
      }
      for (let k = pairCount; k < removedLines.length; k++) {
        lines.push({
          type: 'delete',
          oldLine: oldCursor++,
          oldText: removedLines[k]!,
        });
        deletedCount += 1;
      }
      for (let k = pairCount; k < addedLines.length; k++) {
        lines.push({
          type: 'add',
          newLine: newCursor++,
          newText: addedLines[k]!,
        });
        addedCount += 1;
      }
    } else if (removedLines.length > 0) {
      for (const text of removedLines) {
        lines.push({
          type: 'delete',
          oldLine: oldCursor++,
          oldText: text,
        });
        deletedCount += 1;
      }
    } else if (addedLines.length > 0) {
      for (const text of addedLines) {
        lines.push({
          type: 'add',
          newLine: newCursor++,
          newText: text,
        });
        addedCount += 1;
      }
    }
  }

  return { lines, addedCount, deletedCount, unchangedCount };
}

export function buildRawFileDiff(pair: FileDiffPair): RawFileDiff {
  const oldLabel = pair.oldPath ?? pair.path;
  const unifiedPatch = createTwoFilesPatch(
    `a/${oldLabel}`,
    `b/${pair.path}`,
    pair.oldContent,
    pair.newContent,
    undefined,
    undefined,
    { context: 3 }
  );
  const intra = computeIntraDiff(pair.oldContent, 1, pair.newContent, 1);
  return {
    path: pair.path,
    oldPath: pair.oldPath,
    status: pair.status,
    unifiedPatch,
    lines: intra.lines,
    addedLines: intra.addedCount,
    deletedLines: intra.deletedCount,
  };
}

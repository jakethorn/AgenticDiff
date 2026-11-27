import type {
  CodeEntity,
  Correspondence,
  DiffLine,
  FileContextData,
} from './types.js';

export type MergedCodeRow =
  | {
      rowKind: 'line';
      line: DiffLine;
      correspondenceId?: string;
    }
  | {
      rowKind: 'gap';
      hiddenCount: number;
    }
  | {
      rowKind: 'semantic-divider';
      correspondence: Correspondence;
    };

export interface MergedHunkGroup {
  id: string;
  correspondences: Correspondence[];
  rows: MergedCodeRow[];
}

export interface MergedFileView {
  filePath: string;
  correspondences: Correspondence[];
  rows: MergedCodeRow[];
  hunkCount: number;
}

/**
 * Collapses long stretches of unchanged `context` lines in any DiffLine[] array
 * so at most `bufferLines` unchanged lines remain above and below each changed line.
 */
export function collapseDiffLinesWithBuffer(
  lines: DiffLine[],
  bufferLines = 5
): MergedCodeRow[] {
  if (lines.length === 0) return [];
  if (bufferLines < 0) {
    return lines.map((line) => ({ rowKind: 'line', line }));
  }

  const changedIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.type !== 'context') {
      changedIndices.push(i);
    }
  }

  if (changedIndices.length === 0) {
    return lines.map((line) => ({ rowKind: 'line', line }));
  }

  const keep = new Array<boolean>(lines.length).fill(false);
  for (const idx of changedIndices) {
    const lo = Math.max(0, idx - bufferLines);
    const hi = Math.min(lines.length - 1, idx + bufferLines);
    for (let k = lo; k <= hi; k++) {
      keep[k] = true;
    }
  }

  const rows: MergedCodeRow[] = [];
  let hiddenRun = 0;
  for (let i = 0; i < lines.length; i++) {
    if (keep[i]) {
      if (hiddenRun > 0) {
        rows.push({ rowKind: 'gap', hiddenCount: hiddenRun });
        hiddenRun = 0;
      }
      rows.push({ rowKind: 'line', line: lines[i]! });
    } else {
      hiddenRun += 1;
    }
  }
  if (hiddenRun > 0) {
    rows.push({ rowKind: 'gap', hiddenCount: hiddenRun });
  }
  return rows;
}

interface ExpandedCorrespondenceBlock {
  correspondence: Correspondence;
  lines: DiffLine[];
  firstNewLine?: number;
  lastNewLine?: number;
  firstOldLine?: number;
  lastOldLine?: number;
  isRelocatedOrStructural: boolean;
}

function isRelocatedOrStructural(corr: Correspondence): boolean {
  return (
    corr.kind === 'moved' ||
    corr.kind === 'renamed_and_moved' ||
    corr.kind === 'split' ||
    corr.kind === 'merged'
  );
}

interface OwnedChangedLines {
  oldLines: ReadonlySet<number>;
  newLines: ReadonlySet<number>;
}

/**
 * Expands a single correspondence's intraDiff with up to `bufferLines` real file
 * context lines immediately above its first changed line and below its last changed line.
 * Also absorbs adjacent unowned inter-entity added/deleted lines (such as blank lines
 * between paragraphs or top-level declarations) so nearby changes merge seamlessly.
 */
export function expandCorrespondenceWithBuffer(
  corr: Correspondence,
  fileContext: FileContextData | undefined,
  bufferLines = 5,
  overrideLines?: DiffLine[],
  ownedChanged?: OwnedChangedLines
): ExpandedCorrespondenceBlock {
  const sourceLines = overrideLines ?? corr.intraDiff.lines;
  const relocated = isRelocatedOrStructural(corr);

  if (sourceLines.length === 0) {
    return {
      correspondence: corr,
      lines: [],
      isRelocatedOrStructural: relocated,
    };
  }

  // Locate first & last changed line inside the entity
  let firstChangedIdx = -1;
  let lastChangedIdx = -1;
  for (let i = 0; i < sourceLines.length; i++) {
    if (sourceLines[i]!.type !== 'context') {
      if (firstChangedIdx < 0) firstChangedIdx = i;
      lastChangedIdx = i;
    }
  }

  // Slice internal lines to keep at most `bufferLines` leading/trailing context
  let trimmed: DiffLine[];
  if (firstChangedIdx < 0) {
    trimmed = [...sourceLines];
  } else {
    const startIdx = Math.max(0, firstChangedIdx - bufferLines);
    const endIdx = Math.min(sourceLines.length - 1, lastChangedIdx + bufferLines);
    trimmed = sourceLines.slice(startIdx, endIdx + 1);
  }

  const leadingCtxCount =
    firstChangedIdx < 0 ? trimmed.length : Math.min(firstChangedIdx, bufferLines);
  const trailingCtxCount =
    lastChangedIdx < 0
      ? trimmed.length
      : Math.min(sourceLines.length - 1 - lastChangedIdx, bufferLines);

  const needAbove = Math.max(0, bufferLines - leadingCtxCount);
  const needBelow = Math.max(0, bufferLines - trailingCtxCount);

  const prepended: DiffLine[] = [];
  const appended: DiffLine[] = [];

  const first = trimmed[0]!;
  if (fileContext && (needAbove > 0 || (!relocated && first.type !== 'context'))) {
    if (first.newLine !== undefined) {
      let curNew = first.newLine - 1;
      let ctxAdded = 0;
      while (curNew >= 1) {
        if (ownedChanged?.newLines.has(curNew)) break;
        const text = fileContext.newLines[curNew];
        if (text === undefined) break;
        const mappedOld = fileContext.newToOldUnchanged[curNew];
        if (mappedOld === undefined) {
          if (!relocated && ctxAdded === 0 && first.type !== 'context') {
            prepended.unshift({
              type: 'add',
              newLine: curNew,
              newText: text,
            });
            curNew -= 1;
            continue;
          }
          break;
        }
        if (ctxAdded >= needAbove) break;
        prepended.unshift({
          type: 'context',
          oldLine: mappedOld,
          newLine: curNew,
          oldText: fileContext.oldLines[mappedOld] ?? text,
          newText: text,
        });
        ctxAdded += 1;
        curNew -= 1;
      }
    } else if (first.oldLine !== undefined) {
      // Deleted-only block: pull unowned deleted lines and unchanged context above
      let curOld = first.oldLine - 1;
      let ctxAdded = 0;
      while (curOld >= 1) {
        if (ownedChanged?.oldLines.has(curOld)) break;
        const text = fileContext.oldLines[curOld];
        if (text === undefined) break;
        const mappedNew = fileContext.oldToNewUnchanged[curOld];
        if (mappedNew === undefined) {
          if (!relocated && ctxAdded === 0 && first.type !== 'context') {
            prepended.unshift({
              type: 'delete',
              oldLine: curOld,
              oldText: text,
            });
            curOld -= 1;
            continue;
          }
          break;
        }
        if (ctxAdded >= needAbove) break;
        prepended.unshift({
          type: 'context',
          oldLine: curOld,
          newLine: mappedNew,
          oldText: text,
          newText: fileContext.newLines[mappedNew] ?? text,
        });
        ctxAdded += 1;
        curOld -= 1;
      }
    }
  }

  const last = trimmed[trimmed.length - 1]!;
  if (fileContext && (needBelow > 0 || (!relocated && last.type !== 'context'))) {
    if (last.newLine !== undefined) {
      let curNew = last.newLine + 1;
      let ctxAdded = 0;
      while (curNew <= fileContext.totalNewLines) {
        if (ownedChanged?.newLines.has(curNew)) break;
        const text = fileContext.newLines[curNew];
        if (text === undefined) break;
        const mappedOld = fileContext.newToOldUnchanged[curNew];
        if (mappedOld === undefined) {
          if (!relocated && ctxAdded === 0 && last.type !== 'context') {
            appended.push({
              type: 'add',
              newLine: curNew,
              newText: text,
            });
            curNew += 1;
            continue;
          }
          break;
        }
        if (ctxAdded >= needBelow) break;
        appended.push({
          type: 'context',
          oldLine: mappedOld,
          newLine: curNew,
          oldText: fileContext.oldLines[mappedOld] ?? text,
          newText: text,
        });
        ctxAdded += 1;
        curNew += 1;
      }
    } else if (last.oldLine !== undefined) {
      let curOld = last.oldLine + 1;
      let ctxAdded = 0;
      while (curOld <= fileContext.totalOldLines) {
        if (ownedChanged?.oldLines.has(curOld)) break;
        const text = fileContext.oldLines[curOld];
        if (text === undefined) break;
        const mappedNew = fileContext.oldToNewUnchanged[curOld];
        if (mappedNew === undefined) {
          if (!relocated && ctxAdded === 0 && last.type !== 'context') {
            appended.push({
              type: 'delete',
              oldLine: curOld,
              oldText: text,
            });
            curOld += 1;
            continue;
          }
          break;
        }
        if (ctxAdded >= needBelow) break;
        appended.push({
          type: 'context',
          oldLine: curOld,
          newLine: mappedNew,
          oldText: text,
          newText: fileContext.newLines[mappedNew] ?? text,
        });
        ctxAdded += 1;
        curOld += 1;
      }
    }
  }

  const combined = [...prepended, ...trimmed, ...appended];

  let firstNewLine: number | undefined;
  let lastNewLine: number | undefined;
  let firstOldLine: number | undefined;
  let lastOldLine: number | undefined;

  for (const l of combined) {
    if (l.newLine !== undefined) {
      if (firstNewLine === undefined) firstNewLine = l.newLine;
      lastNewLine = l.newLine;
    }
    if (l.oldLine !== undefined) {
      if (firstOldLine === undefined) firstOldLine = l.oldLine;
      lastOldLine = l.oldLine;
    }
  }

  return {
    correspondence: corr,
    lines: combined,
    firstNewLine,
    lastNewLine,
    firstOldLine,
    lastOldLine,
    isRelocatedOrStructural: relocated,
  };
}

/**
 * Builds ONE unified code view for all visible correspondences in a single file.
 * Adjacent hunks whose `bufferLines`-expanded context ranges overlap or touch
 * are seamlessly merged into one continuous diff block with zero duplicated lines.
 * Relocated (`moved`, `renamed_and_moved`, `split`, `merged`) or distant blocks
 * are separated by compact inline dividers inside the same unified view.
 */
export function buildMergedFileView(
  filePath: string,
  correspondences: Correspondence[],
  entities: Record<string, CodeEntity>,
  fileContext: FileContextData | undefined,
  bufferLines = 5
): MergedFileView {
  // Sort correspondences in natural new-file reading order
  const sortOrder = (c: Correspondence): number => {
    const newEs = c.newEntityIds
      .map((id) => entities[id])
      .filter((e): e is CodeEntity => e !== undefined && e.filePath === filePath);
    if (newEs.length > 0) {
      return Math.min(...newEs.map((e) => e.startLine));
    }
    const oldEs = c.oldEntityIds
      .map((id) => entities[id])
      .filter((e): e is CodeEntity => e !== undefined && e.filePath === filePath);
    if (oldEs.length > 0) {
      const oldStart = Math.min(...oldEs.map((e) => e.startLine));
      if (fileContext) {
        for (let o = oldStart; o >= 1; o--) {
          const mapped = fileContext.oldToNewUnchanged[o];
          if (mapped !== undefined) return mapped + 0.5;
        }
      }
      return oldStart;
    }
    return 999_999;
  };

  const ordered = [...correspondences].sort((a, b) => sortOrder(a) - sortOrder(b));

  const ownedOld = new Set<number>();
  const ownedNew = new Set<number>();
  for (const corr of ordered) {
    for (const l of corr.intraDiff.lines) {
      if (l.type === 'context') continue;
      if (l.oldLine !== undefined) ownedOld.add(l.oldLine);
      if (l.newLine !== undefined) ownedNew.add(l.newLine);
    }
  }
  const ownedChanged: OwnedChangedLines = { oldLines: ownedOld, newLines: ownedNew };

  const blocks = ordered.map((c) =>
    expandCorrespondenceWithBuffer(c, fileContext, bufferLines, undefined, ownedChanged)
  );

  const rows: MergedCodeRow[] = [];
  let hunkCount = 0;

  let prevLastNew: number | undefined;
  let prevLastOld: number | undefined;

  const pushCollapsedLines = (lines: DiffLine[], corrId: string) => {
    const collapsed = collapseDiffLinesWithBuffer(lines, bufferLines);
    for (const r of collapsed) {
      if (r.rowKind === 'line') {
        rows.push({ rowKind: 'line', line: r.line, correspondenceId: corrId });
      } else {
        rows.push(r);
      }
    }
  };

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.lines.length === 0) continue;

    // Decide whether `block` seamlessly merges into the preceding hunk!
    // Only an incoming relocated/split/merged block needs a semantic divider above it.
    const mergesOnNew =
      prevLastNew !== undefined &&
      block.firstNewLine !== undefined &&
      block.firstNewLine <= prevLastNew + 1;
    const mergesOnOld =
      prevLastOld !== undefined &&
      block.firstOldLine !== undefined &&
      block.firstOldLine <= prevLastOld + 1;
    const canSeamlessMerge =
      i > 0 && !block.isRelocatedOrStructural && (mergesOnNew || mergesOnOld);

    if (canSeamlessMerge) {
      // Find the first non-context (changed) newLine/oldLine in `block` so we keep changes over stale context
      const nextFirstChangeNew = block.lines.find(
        (l) => l.type !== 'context' && l.newLine !== undefined
      )?.newLine;
      const nextFirstChangeOld = block.lines.find(
        (l) => l.type !== 'context' && l.oldLine !== undefined
      )?.oldLine;
      const cutFromNew = nextFirstChangeNew ?? block.firstNewLine;
      const cutFromOld = nextFirstChangeOld ?? block.firstOldLine;

      // Pop any trailing pure context rows from `rows` that collide with `block`'s changed lines
      while (rows.length > 0) {
        const tail = rows[rows.length - 1]!;
        if (
          tail.rowKind === 'line' &&
          tail.line.type === 'context' &&
          ((cutFromNew !== undefined &&
            tail.line.newLine !== undefined &&
            tail.line.newLine >= cutFromNew) ||
            (cutFromOld !== undefined &&
              tail.line.oldLine !== undefined &&
              tail.line.oldLine >= cutFromOld))
        ) {
          rows.pop();
        } else {
          break;
        }
      }

      // Compute the highest `newLine` and `oldLine` now emitted in `rows`
      let highestEmittedNew = -1;
      let highestEmittedOld = -1;
      for (let k = rows.length - 1; k >= 0; k--) {
        const r = rows[k]!;
        if (r.rowKind === 'line') {
          if (highestEmittedNew < 0 && r.line.newLine !== undefined) {
            highestEmittedNew = r.line.newLine;
          }
          if (highestEmittedOld < 0 && r.line.oldLine !== undefined) {
            highestEmittedOld = r.line.oldLine;
          }
          if (highestEmittedNew >= 0 && highestEmittedOld >= 0) break;
        }
      }

      // Filter out duplicate context or absorbed inter-entity lines already emitted above
      const deduped = block.lines.filter((l) => {
        if (l.type === 'context') {
          if (l.newLine !== undefined && l.newLine <= highestEmittedNew) return false;
          if (l.oldLine !== undefined && l.oldLine <= highestEmittedOld) return false;
          return true;
        }
        if (l.type === 'add' && l.newLine !== undefined && l.newLine <= highestEmittedNew) {
          return false;
        }
        if (l.type === 'delete' && l.oldLine !== undefined && l.oldLine <= highestEmittedOld) {
          return false;
        }
        return true;
      });

      // If there's still a tiny unbridged unchanged gap, fill it from fileContext
      const firstDedupNew = deduped.find((l) => l.newLine !== undefined)?.newLine;
      if (
        fileContext &&
        highestEmittedNew > 0 &&
        firstDedupNew !== undefined &&
        firstDedupNew > highestEmittedNew + 1 &&
        firstDedupNew - highestEmittedNew - 1 <= bufferLines * 2
      ) {
        for (let n = highestEmittedNew + 1; n < firstDedupNew; n++) {
          const text = fileContext.newLines[n];
          const mappedOld = fileContext.newToOldUnchanged[n];
          if (text !== undefined && mappedOld !== undefined) {
            rows.push({
              rowKind: 'line',
              line: {
                type: 'context',
                oldLine: mappedOld,
                newLine: n,
                oldText: fileContext.oldLines[mappedOld] ?? text,
                newText: text,
              },
            });
          }
        }
      }

      pushCollapsedLines(deduped, block.correspondence.id);
    } else {
      hunkCount += 1;

      if (block.isRelocatedOrStructural) {
        // Deduplicate any leading pure context lines already shown above this semantic divider
        const dedupedBlockLines =
          prevLastNew !== undefined
            ? block.lines.filter(
                (l) =>
                  !(
                    l.type === 'context' &&
                    l.newLine !== undefined &&
                    l.newLine <= prevLastNew!
                  )
              )
            : block.lines;

        // Show compact inline semantic anchor divider (e.g. `parseFrame → decodeFrame · Moved L15 → L44`)
        rows.push({
          rowKind: 'semantic-divider',
          correspondence: block.correspondence,
        });
        pushCollapsedLines(dedupedBlockLines, block.correspondence.id);
      } else {
        if (i > 0) {
          // Regular non-overlapping gap between hunks in the same file
          const gapCount =
            prevLastNew !== undefined && block.firstNewLine !== undefined
              ? Math.max(0, block.firstNewLine - prevLastNew - 1)
              : prevLastOld !== undefined && block.firstOldLine !== undefined
                ? Math.max(0, block.firstOldLine - prevLastOld - 1)
                : 0;
          if (gapCount > 0) {
            rows.push({
              rowKind: 'gap',
              hiddenCount: gapCount,
            });
          }
        }
        pushCollapsedLines(block.lines, block.correspondence.id);
      }
    }

    if (block.lastNewLine !== undefined) {
      prevLastNew =
        prevLastNew === undefined ? block.lastNewLine : Math.max(prevLastNew, block.lastNewLine);
    }
    if (block.lastOldLine !== undefined) {
      prevLastOld =
        prevLastOld === undefined ? block.lastOldLine : Math.max(prevLastOld, block.lastOldLine);
    }
  }

  return {
    filePath,
    correspondences: ordered,
    rows,
    hunkCount,
  };
}

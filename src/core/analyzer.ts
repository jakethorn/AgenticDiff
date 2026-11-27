import crypto from 'node:crypto';
import { diffLines } from 'diff';
import type {
  BaselineInfo,
  Correspondence,
  DiffSession,
  FileContextData,
  FileDiffPair,
  PresentDiffInput,
  ReviewState,
} from './types.js';
import { matchWorkspace } from './matcher.js';
import { normalizeTestReport } from './test-report.js';
import {
  normalizePath,
  parserRegistry,
  type ExtractedEntityInternal,
  type ExtractedUmlFile,
  type ParseFileResult,
} from './parser/registry.js';
import { buildUmlGraph } from './uml-builder.js';
// Ensure built-in extractors are registered
import './parser/ts-extractor.js';
import './parser/cpp-extractor.js';

export interface AnalyzeFilePairsOptions {
  sessionId?: string;
  repoRoot: string;
  baseline: BaselineInfo;
  availableBaselines?: BaselineInfo[];
  filePairs: FileDiffPair[];
  input?: PresentDiffInput;
  existingReviewState?: ReviewState;
}

const CONTEXT_CAPTURE_RADIUS = 20;

function splitLinesPreserving(content: string): string[] {
  if (content.length === 0) return [];
  const norm = content.replace(/\r\n/g, '\n');
  const parts = norm.split('\n');
  if (norm.endsWith('\n')) parts.pop();
  return parts;
}

function buildFileContextData(
  pair: FileDiffPair,
  fileCorrs: Correspondence[],
  entities: Record<string, { startLine: number; endLine: number; filePath: string }>
): FileContextData {
  const oldArr = splitLinesPreserving(pair.oldContent);
  const newArr = splitLinesPreserving(pair.newContent);

  const newToOldUnchanged: Record<number, number> = {};
  const oldToNewUnchanged: Record<number, number> = {};

  if (pair.oldContent.length > 0 && pair.newContent.length > 0) {
    const normOld = pair.oldContent.replace(/\r\n/g, '\n');
    const normNew = pair.newContent.replace(/\r\n/g, '\n');
    const chunks = diffLines(
      normOld.endsWith('\n') ? normOld : `${normOld}\n`,
      normNew.endsWith('\n') ? normNew : `${normNew}\n`
    );
    let oldLine = 1;
    let newLine = 1;
    for (const chunk of chunks) {
      const chunkLines = chunk.value.split('\n');
      if (chunk.value.endsWith('\n')) chunkLines.pop();
      const count = chunkLines.length;
      if (!chunk.added && !chunk.removed) {
        for (let i = 0; i < count; i++) {
          newToOldUnchanged[newLine + i] = oldLine + i;
          oldToNewUnchanged[oldLine + i] = newLine + i;
        }
        oldLine += count;
        newLine += count;
      } else if (chunk.removed) {
        oldLine += count;
      } else if (chunk.added) {
        newLine += count;
      }
    }
  }

  // Capture all lines for small/medium files (<= 600 lines); sparse radius around changed entities for large files
  const oldLines: Record<number, string> = {};
  const newLines: Record<number, string> = {};

  if (oldArr.length <= 600 && newArr.length <= 600) {
    for (let i = 0; i < oldArr.length; i++) oldLines[i + 1] = oldArr[i]!;
    for (let i = 0; i < newArr.length; i++) newLines[i + 1] = newArr[i]!;
  } else {
    const captureOldRange = (start: number, end: number) => {
      const lo = Math.max(1, start - CONTEXT_CAPTURE_RADIUS);
      const hi = Math.min(oldArr.length, end + CONTEXT_CAPTURE_RADIUS);
      for (let l = lo; l <= hi; l++) oldLines[l] = oldArr[l - 1]!;
    };
    const captureNewRange = (start: number, end: number) => {
      const lo = Math.max(1, start - CONTEXT_CAPTURE_RADIUS);
      const hi = Math.min(newArr.length, end + CONTEXT_CAPTURE_RADIUS);
      for (let l = lo; l <= hi; l++) newLines[l] = newArr[l - 1]!;
    };

    for (const corr of fileCorrs) {
      if (corr.kind === 'unchanged') continue;
      for (const id of corr.oldEntityIds) {
        const e = entities[id];
        if (e) captureOldRange(e.startLine, e.endLine);
      }
      for (const id of corr.newEntityIds) {
        const e = entities[id];
        if (e) captureNewRange(e.startLine, e.endLine);
      }
    }
  }

  return {
    oldLines,
    newLines,
    newToOldUnchanged,
    oldToNewUnchanged,
    totalOldLines: oldArr.length,
    totalNewLines: newArr.length,
  };
}

export function createEmptyReviewState(sessionId: string): ReviewState {
  return {
    sessionId,
    updatedAt: new Date().toISOString(),
    decisionStatus: {},
    correspondenceStatus: {},
    comments: [],
  };
}

export async function analyzeFilePairs(options: AnalyzeFilePairsOptions): Promise<DiffSession> {
  const {
    repoRoot,
    baseline,
    availableBaselines = [baseline],
    filePairs,
    input,
    existingReviewState,
  } = options;

  const sessionId =
    options.sessionId ??
    `sess-${crypto.randomBytes(6).toString('hex')}`;

  const oldEntities: ExtractedEntityInternal[] = [];
  const newEntities: ExtractedEntityInternal[] = [];
  const oldUmlFiles: ExtractedUmlFile[] = [];
  const newUmlFiles: ExtractedUmlFile[] = [];
  const fileMetaByPath = new Map<string, { language: string; parserMode: 'tree-sitter' | 'line-fallback' }>();

  for (const pair of filePairs) {
    const normNewPath = normalizePath(pair.path);
    const normOldPath = normalizePath(pair.oldPath ?? pair.path);

    const oldParsed: ParseFileResult =
      pair.status === 'added'
        ? { language: '', parserMode: 'line-fallback', entities: [] }
        : await parserRegistry.parseFile(normOldPath, pair.oldContent, 'old');

    const newParsed: ParseFileResult =
      pair.status === 'deleted'
        ? { language: oldParsed.language, parserMode: oldParsed.parserMode, entities: [] }
        : await parserRegistry.parseFile(normNewPath, pair.newContent, 'new');

    const effectiveLang = newParsed.language || oldParsed.language || 'text';
    const effectiveMode =
      newParsed.parserMode === 'tree-sitter' || oldParsed.parserMode === 'tree-sitter'
        ? 'tree-sitter'
        : 'line-fallback';

    fileMetaByPath.set(normNewPath, { language: effectiveLang, parserMode: effectiveMode });

    oldEntities.push(...oldParsed.entities);
    newEntities.push(...newParsed.entities);
    if (oldParsed.umlFile) oldUmlFiles.push(oldParsed.umlFile);
    if (newParsed.umlFile) newUmlFiles.push(newParsed.umlFile);
  }

  const effectiveInput = filePairs.length === 0 ? undefined : input;

  const matched = matchWorkspace({
    filePairs,
    oldEntities,
    newEntities,
    fileMetaByPath,
    decisionsInput: effectiveInput?.decisions,
    correspondenceHints: effectiveInput?.correspondences,
  });

  const umlGraph = buildUmlGraph({
    oldUmlFiles,
    newUmlFiles,
    files: matched.files,
    entities: matched.entities,
    correspondences: matched.correspondences,
  });

  const fileContexts: Record<string, FileContextData> = {};
  for (const pair of filePairs) {
    const norm = normalizePath(pair.path);
    const fileCorrs = matched.correspondences.filter((c) => c.filePaths.includes(norm));
    fileContexts[norm] = buildFileContextData(pair, fileCorrs, matched.entities);
  }

  const changedCount = matched.correspondences.filter((c) => c.kind !== 'unchanged').length;
  const defaultSummary =
    filePairs.length === 0
      ? 'No changes detected'
      : `${changedCount} semantic change${changedCount === 1 ? '' : 's'} across ${filePairs.length} file${filePairs.length === 1 ? '' : 's'}.`;

  const testReport = normalizeTestReport(effectiveInput?.testReport);

  return {
    sessionId,
    repoRoot,
    baseline,
    availableBaselines,
    generatedAt: new Date().toISOString(),
    summary: effectiveInput?.summary?.trim() || defaultSummary,
    files: matched.files,
    fileContexts,
    entities: matched.entities,
    correspondences: matched.correspondences,
    decisions: matched.decisions,
    coverageAudit: matched.coverageAudit,
    reviewState: existingReviewState ?? createEmptyReviewState(sessionId),
    umlGraph,
    ...(testReport ? { testReport } : {}),
  };
}

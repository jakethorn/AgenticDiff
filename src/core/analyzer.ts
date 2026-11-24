import crypto from 'node:crypto';
import type {
  BaselineInfo,
  DiffSession,
  FileDiffPair,
  PresentDiffInput,
  ReviewState,
} from './types.js';
import { matchWorkspace } from './matcher.js';
import { normalizePath, parserRegistry, type ExtractedEntityInternal } from './parser/registry.js';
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
  const fileMetaByPath = new Map<string, { language: string; parserMode: 'tree-sitter' | 'line-fallback' }>();

  for (const pair of filePairs) {
    const normNewPath = normalizePath(pair.path);
    const normOldPath = normalizePath(pair.oldPath ?? pair.path);

    const oldParsed =
      pair.status === 'added'
        ? { language: '', parserMode: 'line-fallback' as const, entities: [] }
        : await parserRegistry.parseFile(normOldPath, pair.oldContent, 'old');

    const newParsed =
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
  }

  const matched = matchWorkspace({
    filePairs,
    oldEntities,
    newEntities,
    fileMetaByPath,
    decisionsInput: input?.decisions,
    correspondenceHints: input?.correspondences,
  });

  const changedCount = matched.correspondences.filter((c) => c.kind !== 'unchanged').length;
  const defaultSummary =
    filePairs.length === 0
      ? 'Working tree matches baseline — no changes detected.'
      : `${changedCount} semantic change${changedCount === 1 ? '' : 's'} across ${filePairs.length} file${filePairs.length === 1 ? '' : 's'}.`;

  return {
    sessionId,
    repoRoot,
    baseline,
    availableBaselines,
    generatedAt: new Date().toISOString(),
    summary: input?.summary?.trim() || defaultSummary,
    files: matched.files,
    entities: matched.entities,
    correspondences: matched.correspondences,
    decisions: matched.decisions,
    coverageAudit: matched.coverageAudit,
    reviewState: existingReviewState ?? createEmptyReviewState(sessionId),
  };
}

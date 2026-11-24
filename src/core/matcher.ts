import path from 'node:path';
import type {
  AgentCorrespondenceHint,
  AgentDecision,
  AgentDecisionInput,
  CodeEntity,
  Correspondence,
  CorrespondenceKind,
  CoverageAudit,
  DecisionCategory,
  EntityKind,
  FileDiffPair,
  FileSummary,
  SplitMergePairDiff,
  SymbolRefInput,
} from './types.js';
import { computeIntraDiff } from './intra-diff.js';
import { normalizePath, type ExtractedEntityInternal } from './parser/registry.js';

function kindGroup(kind: EntityKind): string {
  switch (kind) {
    case 'function':
    case 'method':
    case 'component':
      return 'callable';
    case 'class':
    case 'interface':
    case 'type':
    case 'struct':
    case 'union':
    case 'enum':
      return 'type_or_class';
    case 'import_group':
      return 'import_group';
    case 'export_group':
      return 'export_group';
    case 'macro':
    case 'preprocessor_block':
      return 'preprocessor';
    case 'namespace':
      return 'namespace';
    case 'variable':
    case 'block':
    default:
      return 'statement';
  }
}

function splitIdentifierWords(ident: string): string[] {
  return ident
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.:/]+/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function diceMultiset(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  const counts = new Map<string, number>();
  for (const item of a) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  let overlap = 0;
  for (const item of b) {
    const c = counts.get(item) ?? 0;
    if (c > 0) {
      overlap += 1;
      counts.set(item, c - 1);
    }
  }
  return (2 * overlap) / (a.length + b.length);
}

function toBigrams(tokens: string[]): string[] {
  if (tokens.length < 2) return tokens;
  const result: string[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    result.push(`${tokens[i]}\u0000${tokens[i + 1]}`);
  }
  return result;
}

export function computeEntitySimilarity(
  oldEntity: ExtractedEntityInternal,
  newEntity: ExtractedEntityInternal
): number {
  const bodyDice = diceMultiset(oldEntity.bodyTokens, newEntity.bodyTokens);
  const bodyBigram = diceMultiset(toBigrams(oldEntity.bodyTokens), toBigrams(newEntity.bodyTokens));
  const bodyScore = 0.65 * bodyDice + 0.35 * bodyBigram;

  const fullDice = diceMultiset(oldEntity.normalizedTokens, newEntity.normalizedTokens);
  const fullBigram = diceMultiset(
    toBigrams(oldEntity.normalizedTokens),
    toBigrams(newEntity.normalizedTokens)
  );
  const fullScore = 0.65 * fullDice + 0.35 * fullBigram;

  const nameScore = diceMultiset(
    splitIdentifierWords(oldEntity.name),
    splitIdentifierWords(newEntity.name)
  );

  // Give strong weight to bodyScore so renamed functions with changed headers still align cleanly
  return 0.6 * Math.max(bodyScore, fullScore) + 0.25 * fullScore + 0.15 * nameScore;
}

/**
 * Computes indices belonging to a Longest Increasing Subsequence of `values`.
 * Entities in the LIS retained their relative ordering (mere line shifts due to
 * edits above them); entities outside the LIS were genuinely reordered/moved.
 */
function longestIncreasingSubsequenceIndices(values: number[]): Set<number> {
  const n = values.length;
  if (n === 0) return new Set();

  const tails: number[] = [];
  const prev = new Array<number>(n).fill(-1);

  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]!]! < v) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    if (lo > 0) {
      prev[i] = tails[lo - 1]!;
    }
    tails[lo] = i;
  }

  const inLis = new Set<number>();
  let curr = tails.length > 0 ? tails[tails.length - 1]! : -1;
  while (curr >= 0) {
    inLis.add(curr);
    curr = prev[curr]!;
  }
  return inLis;
}

function stripInternal(entity: ExtractedEntityInternal): CodeEntity {
  const { normalizedTokens: _n, bodyTokens: _b, ...publicEntity } = entity;
  return publicEntity;
}

function resolveSymbolRef(
  ref: SymbolRefInput,
  candidates: ExtractedEntityInternal[],
  usedIds: Set<string>
): ExtractedEntityInternal | undefined {
  const targetFile = normalizePath(ref.file);
  const targetSym = ref.symbol.trim();
  const targetNoParams = targetSym.replace(/\(.*\)$/, '');

  const available = candidates.filter((c) => !usedIds.has(c.id));
  const matchesFile = (c: ExtractedEntityInternal) =>
    c.filePath === targetFile || c.filePath.endsWith(`/${targetFile}`);

  // 1. Exact file + exact qualifiedName
  const exactQualified = available.find(
    (c) => c.filePath === targetFile && c.qualifiedName === targetSym
  );
  if (exactQualified) return exactQualified;

  // 2. Exact file + exact short name or namespace-tail match (e.g. `PacketBuffer::push` for `app::net::PacketBuffer::push`)
  const exactName = available.find(
    (c) =>
      c.filePath === targetFile &&
      (c.name === targetSym ||
        c.qualifiedName.endsWith(`::${targetSym}`) ||
        c.qualifiedName.replace(/\(.*\)$/, '') === targetNoParams ||
        c.qualifiedName.replace(/\(.*\)$/, '').endsWith(`::${targetNoParams}`))
  );
  if (exactName) return exactName;

  // 3. Suffix file path match (e.g., user/agent gave `matcher.ts` instead of `src/core/matcher.ts`)
  const suffixFileMatch = available.find(
    (c) =>
      matchesFile(c) &&
      (c.qualifiedName === targetSym ||
        c.name === targetSym ||
        c.qualifiedName.endsWith(`::${targetSym}`) ||
        c.qualifiedName.replace(/\(.*\)$/, '').endsWith(`::${targetNoParams}`))
  );
  if (suffixFileMatch) return suffixFileMatch;

  // 4. Case-insensitive fallback within same file
  const lowerSym = targetSym.toLowerCase();
  return available.find(
    (c) =>
      matchesFile(c) &&
      (c.qualifiedName.toLowerCase() === lowerSym ||
        c.name.toLowerCase() === lowerSym ||
        c.qualifiedName.toLowerCase().endsWith(`::${lowerSym}`))
  );
}

interface PendingMatch {
  oldEntities: ExtractedEntityInternal[];
  newEntities: ExtractedEntityInternal[];
  source: Correspondence['source'];
  confidence: number;
  hintKind?: AgentCorrespondenceHint['kind'];
  hintDecisionId?: string;
  agentNote?: string;
}

export interface MatchWorkspaceInput {
  filePairs: FileDiffPair[];
  oldEntities: ExtractedEntityInternal[];
  newEntities: ExtractedEntityInternal[];
  fileMetaByPath: Map<string, { language: string; parserMode: 'tree-sitter' | 'line-fallback' }>;
  decisionsInput?: AgentDecisionInput[];
  correspondenceHints?: AgentCorrespondenceHint[];
}

export interface MatchWorkspaceOutput {
  entities: Record<string, CodeEntity>;
  correspondences: Correspondence[];
  decisions: AgentDecision[];
  files: FileSummary[];
  coverageAudit: CoverageAudit;
}

function buildSubtitle(
  oldEntity: ExtractedEntityInternal | undefined,
  newEntity: ExtractedEntityInternal | undefined,
  kind: CorrespondenceKind,
  isCrossFile: boolean
): string | undefined {
  const parts: string[] = [];
  if (oldEntity && newEntity) {
    if (isCrossFile) {
      parts.push(`Moved ${oldEntity.filePath}:L${oldEntity.startLine} → ${newEntity.filePath}:L${newEntity.startLine}`);
    } else if (kind === 'moved' || kind === 'renamed_and_moved') {
      parts.push(`Moved L${oldEntity.startLine} → L${newEntity.startLine}`);
    } else if (oldEntity.startLine !== newEntity.startLine) {
      parts.push(`L${oldEntity.startLine} → L${newEntity.startLine}`);
    } else {
      parts.push(`L${newEntity.startLine}–L${newEntity.endLine}`);
    }
    if (oldEntity.signatureHash !== newEntity.signatureHash && oldEntity.kind === newEntity.kind) {
      parts.push('Signature changed');
    }
  } else if (newEntity) {
    parts.push(`Added at L${newEntity.startLine}–L${newEntity.endLine}`);
  } else if (oldEntity) {
    parts.push(`Removed from L${oldEntity.startLine}–L${oldEntity.endLine}`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function matchWorkspace(input: MatchWorkspaceInput): MatchWorkspaceOutput {
  const {
    filePairs,
    oldEntities,
    newEntities,
    fileMetaByPath,
    decisionsInput = [],
    correspondenceHints = [],
  } = input;

  const fileRenameMap = new Map<string, string>();
  for (const fp of filePairs) {
    if (fp.oldPath && fp.oldPath !== fp.path) {
      fileRenameMap.set(normalizePath(fp.oldPath), normalizePath(fp.path));
    }
  }

  const usedOld = new Set<string>();
  const usedNew = new Set<string>();
  const pendingMatches: PendingMatch[] = [];
  const hintWarnings: string[] = [];

  // =========================================================================
  // TIER 1: Agent-Declared Correspondence Hints (rename, move, split, merge)
  // =========================================================================
  for (const hint of correspondenceHints) {
    const matchedOld: ExtractedEntityInternal[] = [];
    const matchedNew: ExtractedEntityInternal[] = [];
    const tempUsedOld = new Set(usedOld);
    const tempUsedNew = new Set(usedNew);
    let missingRef = false;

    for (const ref of hint.from) {
      const found = resolveSymbolRef(ref, oldEntities, tempUsedOld);
      if (found) {
        matchedOld.push(found);
        tempUsedOld.add(found.id);
      } else {
        hintWarnings.push(
          `Agent hint (${hint.kind}): could not find original symbol "${ref.symbol}" in "${ref.file}".`
        );
        missingRef = true;
      }
    }

    for (const ref of hint.to) {
      const found = resolveSymbolRef(ref, newEntities, tempUsedNew);
      if (found) {
        matchedNew.push(found);
        tempUsedNew.add(found.id);
      } else {
        hintWarnings.push(
          `Agent hint (${hint.kind}): could not find updated symbol "${ref.symbol}" in "${ref.file}".`
        );
        missingRef = true;
      }
    }

    if (matchedOld.length > 0 && matchedNew.length > 0 && (!missingRef || hint.kind === 'split' || hint.kind === 'merge')) {
      for (const e of matchedOld) usedOld.add(e.id);
      for (const e of matchedNew) usedNew.add(e.id);
      pendingMatches.push({
        oldEntities: matchedOld,
        newEntities: matchedNew,
        source: 'agent',
        confidence: 1.0,
        hintKind: hint.kind,
        hintDecisionId: hint.decisionId,
        agentNote: hint.note,
      });
    }
  }

  // =========================================================================
  // TIER 2: Exact Structural Identity Match (Same file / renamed file)
  // =========================================================================
  const mapOldFileToNew = (oldFilePath: string): string =>
    fileRenameMap.get(oldFilePath) ?? oldFilePath;

  // Pass 2a: Exact file + qualifiedName + signatureHash + kind
  for (const oldE of oldEntities) {
    if (usedOld.has(oldE.id)) continue;
    const expectedFile = mapOldFileToNew(oldE.filePath);
    const match = newEntities.find(
      (newE) =>
        !usedNew.has(newE.id) &&
        newE.filePath === expectedFile &&
        newE.qualifiedName === oldE.qualifiedName &&
        newE.signatureHash === oldE.signatureHash &&
        newE.kind === oldE.kind
    );
    if (match) {
      usedOld.add(oldE.id);
      usedNew.add(match.id);
      pendingMatches.push({
        oldEntities: [oldE],
        newEntities: [match],
        source: 'ast_exact',
        confidence: 1.0,
      });
    }
  }

  // Pass 2b: Exact file + qualifiedName + compatible kind (handles changed signature / return type)
  for (const oldE of oldEntities) {
    if (usedOld.has(oldE.id)) continue;
    const expectedFile = mapOldFileToNew(oldE.filePath);
    const candidates = newEntities.filter(
      (newE) =>
        !usedNew.has(newE.id) &&
        newE.filePath === expectedFile &&
        newE.qualifiedName === oldE.qualifiedName &&
        kindGroup(newE.kind) === kindGroup(oldE.kind)
    );
    if (candidates.length > 0) {
      candidates.sort(
        (a, b) => computeEntitySimilarity(oldE, b) - computeEntitySimilarity(oldE, a)
      );
      const best = candidates[0]!;
      usedOld.add(oldE.id);
      usedNew.add(best.id);
      pendingMatches.push({
        oldEntities: [oldE],
        newEntities: [best],
        source: 'ast_exact',
        confidence: 0.96,
      });
    }
  }

  // Pass 2c: Cross-file exact qualifiedName + compatible kind + body similarity >= 0.45
  for (const oldE of oldEntities) {
    if (usedOld.has(oldE.id)) continue;
    if (oldE.kind === 'block' || oldE.kind === 'import_group' || oldE.kind === 'export_group') {
      continue;
    }
    const candidates = newEntities
      .filter(
        (newE) =>
          !usedNew.has(newE.id) &&
          newE.qualifiedName === oldE.qualifiedName &&
          kindGroup(newE.kind) === kindGroup(oldE.kind)
      )
      .map((newE) => ({ newE, score: computeEntitySimilarity(oldE, newE) }))
      .filter((c) => c.score >= 0.45)
      .sort((a, b) => b.score - a.score);

    if (candidates.length > 0) {
      const best = candidates[0]!;
      usedOld.add(oldE.id);
      usedNew.add(best.newE.id);
      pendingMatches.push({
        oldEntities: [oldE],
        newEntities: [best.newE],
        source: 'ast_exact',
        confidence: Number(best.score.toFixed(2)),
      });
    }
  }

  // =========================================================================
  // TIER 3: AST / Token Similarity Match (Recovers Renamed & Moved Anchors!)
  // =========================================================================
  interface CandidatePair {
    oldE: ExtractedEntityInternal;
    newE: ExtractedEntityInternal;
    score: number;
    sameFile: boolean;
  }

  const simCandidates: CandidatePair[] = [];
  for (const oldE of oldEntities) {
    if (usedOld.has(oldE.id)) continue;
    const expectedFile = mapOldFileToNew(oldE.filePath);
    for (const newE of newEntities) {
      if (usedNew.has(newE.id)) continue;
      if (kindGroup(oldE.kind) !== kindGroup(newE.kind)) continue;

      const sameFile = newE.filePath === expectedFile;
      if (
        !sameFile &&
        (oldE.kind === 'block' || oldE.kind === 'import_group' || oldE.kind === 'export_group')
      ) {
        continue;
      }

      const score = computeEntitySimilarity(oldE, newE);
      const threshold = sameFile ? 0.42 : 0.62;
      if (score >= threshold) {
        simCandidates.push({ oldE, newE, score, sameFile });
      }
    }
  }

  // Greedy best-first bipartite matching (slight preference for same-file ties)
  simCandidates.sort((a, b) => {
    const adjA = a.score + (a.sameFile ? 0.04 : 0);
    const adjB = b.score + (b.sameFile ? 0.04 : 0);
    return adjB - adjA;
  });

  for (const cand of simCandidates) {
    if (usedOld.has(cand.oldE.id) || usedNew.has(cand.newE.id)) continue;
    usedOld.add(cand.oldE.id);
    usedNew.add(cand.newE.id);
    pendingMatches.push({
      oldEntities: [cand.oldE],
      newEntities: [cand.newE],
      source: cand.oldE.language === 'text' ? 'line_fallback' : 'ast_similarity',
      confidence: Number(cand.score.toFixed(2)),
    });
  }

  // =========================================================================
  // Detect True Reorders Within Each File via LIS
  // =========================================================================
  const sameFilePairsByFile = new Map<string, Array<{ matchIdx: number; oldStart: number; newStart: number }>>();
  for (let idx = 0; idx < pendingMatches.length; idx++) {
    const pm = pendingMatches[idx]!;
    if (pm.oldEntities.length === 1 && pm.newEntities.length === 1) {
      const oldE = pm.oldEntities[0]!;
      const newE = pm.newEntities[0]!;
      if (mapOldFileToNew(oldE.filePath) === newE.filePath) {
        const list = sameFilePairsByFile.get(newE.filePath) ?? [];
        list.push({ matchIdx: idx, oldStart: oldE.startLine, newStart: newE.startLine });
        sameFilePairsByFile.set(newE.filePath, list);
      }
    }
  }

  const reorderedMatchIndices = new Set<number>();
  for (const pairs of sameFilePairsByFile.values()) {
    pairs.sort((a, b) => a.oldStart - b.oldStart);
    const newStarts = pairs.map((p) => p.newStart);
    const lis = longestIncreasingSubsequenceIndices(newStarts);
    for (let i = 0; i < pairs.length; i++) {
      if (!lis.has(i)) {
        reorderedMatchIndices.add(pairs[i]!.matchIdx);
      }
    }
  }

  // =========================================================================
  // Build Final Correspondence List (Matched + Deleted + Added)
  // =========================================================================
  const correspondences: Correspondence[] = [];
  const hintDecisionByCorrId = new Map<string, string>();
  let corrCounter = 0;

  for (let idx = 0; idx < pendingMatches.length; idx++) {
    const pm = pendingMatches[idx]!;
    corrCounter += 1;
    const corrId = `corr-${corrCounter}`;

    if (pm.hintDecisionId) {
      hintDecisionByCorrId.set(corrId, pm.hintDecisionId);
    }

    const oldEs = pm.oldEntities;
    const newEs = pm.newEntities;

    const allFiles = Array.from(
      new Set([...newEs.map((e) => e.filePath), ...oldEs.map((e) => e.filePath)])
    );
    const primaryFilePath = newEs[0]?.filePath ?? oldEs[0]!.filePath;

    // Split (1 -> N) or Merge (N -> 1)
    if (oldEs.length !== 1 || newEs.length !== 1) {
      const isSplit = oldEs.length === 1 && newEs.length > 1;
      const kind: CorrespondenceKind =
        pm.hintKind === 'merge' ? 'merged' : isSplit || pm.hintKind === 'split' ? 'split' : 'merged';

      const combinedOldText = oldEs
        .map((e) => (oldEs.length > 1 ? `// --- ${e.qualifiedName} (${e.filePath}:L${e.startLine}) ---\n${e.sourceText}` : e.sourceText))
        .join('\n\n');
      const combinedNewText = newEs
        .map((e) => (newEs.length > 1 ? `// --- ${e.qualifiedName} (${e.filePath}:L${e.startLine}) ---\n${e.sourceText}` : e.sourceText))
        .join('\n\n');

      const intraDiff = computeIntraDiff(
        combinedOldText,
        oldEs[0]?.startLine ?? 1,
        combinedNewText,
        newEs[0]?.startLine ?? 1
      );

      const pairDiffs: SplitMergePairDiff[] = [];
      for (const o of oldEs) {
        for (const n of newEs) {
          pairDiffs.push({
            oldEntityId: o.id,
            newEntityId: n.id,
            similarity: Number(computeEntitySimilarity(o, n).toFixed(2)),
            diff: computeIntraDiff(o.sourceText, o.startLine, n.sourceText, n.startLine),
          });
        }
      }

      const oldTitle = oldEs.map((e) => e.qualifiedName).join(' + ');
      const newTitle = newEs.map((e) => e.qualifiedName).join(' + ');
      const changedLineCount = Math.max(1, intraDiff.addedCount + intraDiff.deletedCount);

      correspondences.push({
        id: corrId,
        kind,
        source: pm.source,
        confidence: pm.confidence,
        oldEntityIds: oldEs.map((e) => e.id),
        newEntityIds: newEs.map((e) => e.id),
        filePaths: allFiles,
        primaryFilePath,
        title: `${oldTitle} → ${newTitle}`,
        subtitle:
          kind === 'split'
            ? `Split 1 → ${newEs.length} symbols`
            : `Merged ${oldEs.length} → 1 symbol`,
        lineDelta: { added: intraDiff.addedCount, deleted: intraDiff.deletedCount },
        changedLineCount,
        intraDiff,
        pairDiffs,
        decisionIds: [],
        crossFileLinks: [],
        agentNote: pm.agentNote,
      });
      continue;
    }

    // 1-to-1 pair
    const oldE = oldEs[0]!;
    const newE = newEs[0]!;
    const intraDiff = computeIntraDiff(oldE.sourceText, oldE.startLine, newE.sourceText, newE.startLine);

    const isCrossFile = mapOldFileToNew(oldE.filePath) !== newE.filePath;
    const isParentChanged = oldE.parentQualifiedName !== newE.parentQualifiedName;
    const isReordered = reorderedMatchIndices.has(idx);
    const isMoved = isCrossFile || isParentChanged || isReordered || pm.hintKind === 'move';
    const isRenamed = oldE.qualifiedName !== newE.qualifiedName || pm.hintKind === 'rename';
    const hasTextChange = intraDiff.addedCount > 0 || intraDiff.deletedCount > 0;

    let kind: CorrespondenceKind;
    if (isRenamed && isMoved) {
      kind = 'renamed_and_moved';
    } else if (isRenamed) {
      kind = 'renamed';
    } else if (isMoved) {
      kind = 'moved';
    } else if (hasTextChange) {
      kind = 'modified';
    } else {
      kind = 'unchanged';
    }

    const title =
      oldE.qualifiedName !== newE.qualifiedName
        ? `${oldE.qualifiedName} → ${newE.qualifiedName}`
        : newE.qualifiedName;

    const changedLineCount =
      kind === 'unchanged' ? 0 : Math.max(1, intraDiff.addedCount + intraDiff.deletedCount);

    correspondences.push({
      id: corrId,
      kind,
      source: pm.source,
      confidence: pm.confidence,
      oldEntityIds: [oldE.id],
      newEntityIds: [newE.id],
      filePaths: allFiles,
      primaryFilePath,
      title,
      subtitle: buildSubtitle(oldE, newE, kind, isCrossFile),
      lineDelta: { added: intraDiff.addedCount, deleted: intraDiff.deletedCount },
      changedLineCount,
      intraDiff,
      decisionIds: [],
      crossFileLinks: [],
      agentNote: pm.agentNote,
    });
  }

  // Unmatched Old -> Deleted
  for (const oldE of oldEntities) {
    if (usedOld.has(oldE.id)) continue;
    corrCounter += 1;
    const intraDiff = computeIntraDiff(oldE.sourceText, oldE.startLine, '', 1);
    correspondences.push({
      id: `corr-${corrCounter}`,
      kind: 'deleted',
      source: oldE.language === 'text' ? 'line_fallback' : 'ast_exact',
      confidence: 1.0,
      oldEntityIds: [oldE.id],
      newEntityIds: [],
      filePaths: [oldE.filePath],
      primaryFilePath: oldE.filePath,
      title: oldE.qualifiedName,
      subtitle: buildSubtitle(oldE, undefined, 'deleted', false),
      lineDelta: { added: 0, deleted: intraDiff.deletedCount },
      changedLineCount: Math.max(1, intraDiff.deletedCount),
      intraDiff,
      decisionIds: [],
      crossFileLinks: [],
    });
  }

  // Unmatched New -> Added
  for (const newE of newEntities) {
    if (usedNew.has(newE.id)) continue;
    corrCounter += 1;
    const intraDiff = computeIntraDiff('', 1, newE.sourceText, newE.startLine);
    correspondences.push({
      id: `corr-${corrCounter}`,
      kind: 'added',
      source: newE.language === 'text' ? 'line_fallback' : 'ast_exact',
      confidence: 1.0,
      oldEntityIds: [],
      newEntityIds: [newE.id],
      filePaths: [newE.filePath],
      primaryFilePath: newE.filePath,
      title: newE.qualifiedName,
      subtitle: buildSubtitle(undefined, newE, 'added', false),
      lineDelta: { added: intraDiff.addedCount, deleted: 0 },
      changedLineCount: Math.max(1, intraDiff.addedCount),
      intraDiff,
      decisionIds: [],
      crossFileLinks: [],
    });
  }

  // Build entity lookup maps
  const internalEntityMap = new Map<string, ExtractedEntityInternal>();
  const publicEntities: Record<string, CodeEntity> = {};
  for (const e of [...oldEntities, ...newEntities]) {
    internalEntityMap.set(e.id, e);
    publicEntities[e.id] = stripInternal(e);
  }

  // =========================================================================
  // Cross-File Linking:
  // 1) Header <-> Source declaration/definition pairing (.h/.hpp <-> .c/.cpp, .d.ts <-> .ts)
  // 2) Interface/Type/Struct usage across files
  // =========================================================================
  const changedCorrs = correspondences.filter((c) => c.kind !== 'unchanged');

  const isHeaderFile = (fp: string): boolean => /\.(h|hpp|hh|hxx|d\.ts)$/i.test(fp);
  const isSourceFile = (fp: string): boolean => /\.(c|cpp|cc|cxx|ts|tsx)$/i.test(fp) && !isHeaderFile(fp);
  const baseStem = (fp: string): string =>
    path
      .basename(fp)
      .replace(/\.d\.ts$/i, '')
      .replace(/\.[^.]+$/, '')
      .toLowerCase();
  const stripOverloadParams = (qname: string): string => qname.replace(/\(.*\)$/, '');

  const headerCorrs = changedCorrs.filter((c) => isHeaderFile(c.primaryFilePath));
  const sourceCorrs = changedCorrs.filter((c) => isSourceFile(c.primaryFilePath));

  for (const hCorr of headerCorrs) {
    const hEntities = [...hCorr.newEntityIds, ...hCorr.oldEntityIds]
      .map((id) => internalEntityMap.get(id))
      .filter((e): e is ExtractedEntityInternal => Boolean(e))
      .filter((e) => e.kind === 'function' || e.kind === 'method');

    if (hEntities.length === 0) continue;

    for (const sCorr of sourceCorrs) {
      if (hCorr.id === sCorr.id) continue;
      const sEntities = [...sCorr.newEntityIds, ...sCorr.oldEntityIds]
        .map((id) => internalEntityMap.get(id))
        .filter((e): e is ExtractedEntityInternal => Boolean(e))
        .filter((e) => e.kind === 'function' || e.kind === 'method');

      if (sEntities.length === 0) continue;

      let matched = false;
      for (const he of hEntities) {
        const hBase = stripOverloadParams(he.qualifiedName);
        for (const se of sEntities) {
          const sBase = stripOverloadParams(se.qualifiedName);
          const sameQualified =
            hBase === sBase ||
            hBase.endsWith(`::${sBase}`) ||
            sBase.endsWith(`::${hBase}`);
          if (!sameQualified) continue;

          // Match exact signatureHash for overload safety, OR unique non-overloaded name with matching file stem
          const sameSig = he.signatureHash === se.signatureHash;
          const neitherOverloaded = !he.qualifiedName.includes('(') && !se.qualifiedName.includes('(');
          const sameStem = baseStem(he.filePath) === baseStem(se.filePath);

          if (sameSig || (neitherOverloaded && sameStem)) {
            matched = true;
            break;
          }
        }
        if (matched) break;
      }

      if (matched) {
        if (!hCorr.crossFileLinks.some((l) => l.targetCorrespondenceId === sCorr.id)) {
          hCorr.crossFileLinks.push({
            targetCorrespondenceId: sCorr.id,
            kind: 'declaration_definition',
            label: `Definition in ${path.basename(sCorr.primaryFilePath)}`,
          });
        }
        if (!sCorr.crossFileLinks.some((l) => l.targetCorrespondenceId === hCorr.id)) {
          sCorr.crossFileLinks.push({
            targetCorrespondenceId: hCorr.id,
            kind: 'declaration_definition',
            label: `Declaration in ${path.basename(hCorr.primaryFilePath)}`,
          });
        }
      }
    }
  }

  const typeDefCorrs = changedCorrs.filter((c) =>
    [...c.oldEntityIds, ...c.newEntityIds].some((id) => {
      const kind = internalEntityMap.get(id)?.kind;
      return kind === 'interface' || kind === 'type' || kind === 'enum' || kind === 'struct';
    })
  );

  for (const typeCorr of typeDefCorrs) {
    const typeNames = new Set<string>();
    for (const id of [...typeCorr.newEntityIds, ...typeCorr.oldEntityIds]) {
      const e = internalEntityMap.get(id);
      if (e && e.name.length >= 3) typeNames.add(e.name);
    }

    for (const other of changedCorrs) {
      if (other.id === typeCorr.id) continue;
      if (other.primaryFilePath === typeCorr.primaryFilePath) continue;

      const otherTokens = new Set<string>();
      for (const id of [...other.newEntityIds, ...other.oldEntityIds]) {
        const e = internalEntityMap.get(id);
        if (e) {
          for (const t of e.normalizedTokens) otherTokens.add(t);
        }
      }

      const sharedType = Array.from(typeNames).find((t) => otherTokens.has(t));
      if (sharedType) {
        if (!typeCorr.crossFileLinks.some((l) => l.targetCorrespondenceId === other.id)) {
          typeCorr.crossFileLinks.push({
            targetCorrespondenceId: other.id,
            kind: 'type_usage',
            label: `Used in ${path.basename(other.primaryFilePath)} (${other.title})`,
          });
        }
        if (!other.crossFileLinks.some((l) => l.targetCorrespondenceId === typeCorr.id)) {
          other.crossFileLinks.push({
            targetCorrespondenceId: typeCorr.id,
            kind: 'type_usage',
            label: `Uses type ${sharedType} from ${path.basename(typeCorr.primaryFilePath)}`,
          });
        }
      }
    }
  }

  // =========================================================================
  // Map Agent Decisions to Changed Correspondences
  // =========================================================================
  const decisions: AgentDecision[] = [];
  const explicitlyClaimedBySymbol = new Set<string>();

  const matchesFileFilter = (corr: Correspondence, filesFilter?: string[]): boolean => {
    if (!filesFilter || filesFilter.length === 0) return true;
    const normFilter = filesFilter.map(normalizePath);
    return corr.filePaths.some((fp) =>
      normFilter.some((f) => fp === f || fp.endsWith(`/${f}`))
    );
  };

  const matchesSymbol = (corr: Correspondence, sym: string): boolean => {
    const target = sym.trim();
    const lower = target.toLowerCase();
    const targetNoParams = lower.replace(/\(.*\)$/, '');
    for (const id of [...corr.oldEntityIds, ...corr.newEntityIds]) {
      const e = internalEntityMap.get(id);
      if (!e) continue;
      const qLower = e.qualifiedName.toLowerCase();
      const nLower = e.name.toLowerCase();
      if (
        e.qualifiedName === target ||
        e.name === target ||
        qLower === lower ||
        nLower === lower ||
        qLower.endsWith(`::${lower}`) ||
        (!target.includes('(') &&
          (qLower.replace(/\(.*\)$/, '') === targetNoParams ||
            qLower.replace(/\(.*\)$/, '').endsWith(`::${targetNoParams}`) ||
            nLower.replace(/\(.*\)$/, '') === targetNoParams))
      ) {
        return true;
      }
    }
    return false;
  };

  // First pass: map decisions with explicit hints or symbol lists
  const decisionCorrMap = new Map<string, Set<string>>();
  const decisionWarningsMap = new Map<string, string[]>();

  const normalizedDecisions: Array<{
    id: string;
    title: string;
    rationale: string;
    category: DecisionCategory;
    files?: string[];
    symbols?: string[];
  }> = decisionsInput.map((d, i) => ({
    id: d.id?.trim() || `decision-${i + 1}`,
    title: d.title,
    rationale: d.rationale,
    category: d.category ?? 'other',
    files: d.files,
    symbols: d.symbols,
  }));

  for (const d of normalizedDecisions) {
    decisionCorrMap.set(d.id, new Set());
    decisionWarningsMap.set(d.id, []);
  }

  // Attach correspondences explicitly bound via hint.decisionId
  for (const [corrId, decId] of hintDecisionByCorrId.entries()) {
    const set = decisionCorrMap.get(decId);
    if (set) {
      set.add(corrId);
      explicitlyClaimedBySymbol.add(corrId);
    }
  }

  // Attach correspondences matched via decision.symbols
  for (const d of normalizedDecisions) {
    if (!d.symbols || d.symbols.length === 0) continue;
    const set = decisionCorrMap.get(d.id)!;
    const warnings = decisionWarningsMap.get(d.id)!;

    for (const sym of d.symbols) {
      const matched = changedCorrs.filter(
        (c) => matchesFileFilter(c, d.files) && matchesSymbol(c, sym)
      );
      if (matched.length === 0) {
        warnings.push(`Symbol "${sym}" was not found among changed entities.`);
      } else {
        for (const c of matched) {
          set.add(c.id);
          explicitlyClaimedBySymbol.add(c.id);
        }
      }
    }
  }

  // Second pass: file-level decisions (no explicit symbols list) claim remaining changed
  // correspondences in those files (or all correspondences in those files if none were specifically claimed)
  for (const d of normalizedDecisions) {
    if (d.symbols && d.symbols.length > 0) continue;
    if (!d.files || d.files.length === 0) continue;
    const set = decisionCorrMap.get(d.id)!;
    const warnings = decisionWarningsMap.get(d.id)!;

    const inFiles = changedCorrs.filter((c) => matchesFileFilter(c, d.files));
    if (inFiles.length === 0) {
      warnings.push(`No changed symbols found in files: ${d.files.join(', ')}.`);
      continue;
    }
    const unclaimed = inFiles.filter((c) => !explicitlyClaimedBySymbol.has(c.id));
    const targets = unclaimed.length > 0 ? unclaimed : inFiles;
    for (const c of targets) {
      set.add(c.id);
    }
  }

  // Finalize decision objects and back-populate corr.decisionIds
  const corrById = new Map(correspondences.map((c) => [c.id, c]));

  for (const d of normalizedDecisions) {
    const corrIds = Array.from(decisionCorrMap.get(d.id) ?? []);
    let added = 0;
    let deleted = 0;
    const fileSet = new Set<string>();

    for (const cid of corrIds) {
      const corr = corrById.get(cid);
      if (!corr) continue;
      if (!corr.decisionIds.includes(d.id)) {
        corr.decisionIds.push(d.id);
      }
      added += corr.lineDelta.added;
      deleted += corr.lineDelta.deleted;
      for (const f of corr.filePaths) fileSet.add(f);
    }

    decisions.push({
      id: d.id,
      title: d.title,
      rationale: d.rationale,
      category: d.category,
      correspondenceIds: corrIds,
      filePaths: Array.from(fileSet),
      lineDelta: { added, deleted },
      warnings: decisionWarningsMap.get(d.id) ?? [],
    });
  }

  // =========================================================================
  // 100% Coverage Audit
  // =========================================================================
  let totalChangedLines = 0;
  let mappedChangedLines = 0;
  const unexplainedCorrespondenceIds: string[] = [];

  for (const corr of changedCorrs) {
    totalChangedLines += corr.changedLineCount;
    if (corr.decisionIds.length > 0) {
      mappedChangedLines += corr.changedLineCount;
    } else {
      unexplainedCorrespondenceIds.push(corr.id);
    }
  }

  const unexplainedChangedLines = totalChangedLines - mappedChangedLines;
  const coveragePercent =
    totalChangedLines === 0 ? 100 : Math.round((mappedChangedLines / totalChangedLines) * 100);

  const coverageAudit: CoverageAudit = {
    totalChangedLines,
    mappedChangedLines,
    unexplainedChangedLines,
    coveragePercent,
    unexplainedCorrespondenceIds,
    hasAgentMetadata: decisions.length > 0 || correspondenceHints.length > 0,
    hintWarnings,
  };

  // =========================================================================
  // Build File Summaries
  // =========================================================================
  const files: FileSummary[] = filePairs.map((fp) => {
    const norm = normalizePath(fp.path);
    const meta = fileMetaByPath.get(norm) ?? { language: 'text', parserMode: 'line-fallback' as const };
    const fileCorrs = changedCorrs.filter((c) => c.filePaths.includes(norm));
    const decisionSet = new Set<string>();
    let addedLines = 0;
    let deletedLines = 0;
    let unexplainedCount = 0;

    for (const c of fileCorrs) {
      if (c.primaryFilePath === norm) {
        addedLines += c.lineDelta.added;
        deletedLines += c.lineDelta.deleted;
      }
      for (const dId of c.decisionIds) decisionSet.add(dId);
      if (c.decisionIds.length === 0) unexplainedCount += 1;
    }

    return {
      path: norm,
      oldPath: fp.oldPath ? normalizePath(fp.oldPath) : undefined,
      status: fp.status,
      language: meta.language,
      parserMode: meta.parserMode,
      addedLines,
      deletedLines,
      correspondenceIds: fileCorrs.map((c) => c.id),
      decisionIds: Array.from(decisionSet),
      unexplainedCount,
    };
  });

  // Sort correspondences nicely: changed items first (by file, then new startLine), unchanged at end
  correspondences.sort((a, b) => {
    const aUnchanged = a.kind === 'unchanged' ? 1 : 0;
    const bUnchanged = b.kind === 'unchanged' ? 1 : 0;
    if (aUnchanged !== bUnchanged) return aUnchanged - bUnchanged;
    if (a.primaryFilePath !== b.primaryFilePath) {
      return a.primaryFilePath.localeCompare(b.primaryFilePath);
    }
    const aLine =
      internalEntityMap.get(a.newEntityIds[0] ?? a.oldEntityIds[0] ?? '')?.startLine ?? 0;
    const bLine =
      internalEntityMap.get(b.newEntityIds[0] ?? b.oldEntityIds[0] ?? '')?.startLine ?? 0;
    return aLine - bLine;
  });

  return {
    entities: publicEntities,
    correspondences,
    decisions,
    files,
    coverageAudit,
  };
}

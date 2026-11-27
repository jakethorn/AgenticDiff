import path from 'node:path';
import type {
  CodeEntity,
  Correspondence,
  FileSummary,
  UmlChangeKind,
  UmlEdge,
  UmlEdgeKind,
  UmlGraph,
  UmlMember,
  UmlMemberKind,
  UmlNode,
  UmlVisibility,
} from './types.js';
import {
  normalizePath,
  type ExtractedUmlFile,
  type ExtractedUmlImport,
  type ExtractedUmlMember,
  type ExtractedUmlOutOfLineMethod,
  type ExtractedUmlType,
} from './parser/registry.js';

export interface BuildUmlGraphInput {
  oldUmlFiles: readonly ExtractedUmlFile[];
  newUmlFiles: readonly ExtractedUmlFile[];
  files: readonly FileSummary[];
  entities: Readonly<Record<string, CodeEntity>>;
  correspondences: readonly Correspondence[];
}

interface SourceLocation {
  filePath: string;
  startLine: number;
  endLine: number;
}

interface LogicalMember {
  kind: UmlMemberKind;
  name: string;
  visibility: UmlVisibility;
  typeText?: string;
  signature: string;
  signatureHash: string;
  bodyText: string;
  referencedTypeNames: string[];
  bodyReferencedIdentifiers: string[];
  locations: SourceLocation[];
  isDeclarationOnly?: boolean;
}

interface LogicalType {
  kind: 'class' | 'struct' | 'interface' | 'enum';
  name: string;
  qualifiedName: string;
  namespace?: string;
  filePaths: string[];
  locations: SourceLocation[];
  extendsTypes: string[];
  implementsTypes: string[];
  fields: LogicalMember[];
  methods: LogicalMember[];
  isSynthesized?: boolean;
}

interface EntitySpan {
  entity: CodeEntity;
  corrs: Correspondence[];
}

interface AlignedMemberPair {
  oldMember?: LogicalMember;
  newMember?: LogicalMember;
  umlMember: UmlMember;
}

interface KeptNodeRecord {
  node: UmlNode;
  kind: 'type' | 'file';
  oldType?: LogicalType;
  newType?: LogicalType;
  oldFile?: ExtractedUmlFile;
  newFile?: ExtractedUmlFile;
  oldTopFunctions?: LogicalMember[];
  newTopFunctions?: LogicalMember[];
}

const EDGE_PRIORITY: Record<UmlEdgeKind, number> = {
  extends: 4,
  implements: 3,
  composition: 2,
  dependency: 1,
};

const TS_JS_LANGUAGES = new Set(['typescript', 'tsx', 'javascript', 'jsx']);

function dedupeStrings(values: Iterable<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const v of values) {
    if (!v || seen.has(v)) continue;
    seen.add(v);
    result.push(v);
  }
  return result;
}

function stripBalancedAngles(text: string): string {
  let result = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '<') {
      depth += 1;
    } else if (ch === '>') {
      if (depth > 0) {
        depth -= 1;
      } else {
        result += ch;
      }
    } else if (depth === 0) {
      result += ch;
    }
  }
  return result;
}

function normalizeTypeQualifiedName(rawName: string): string {
  return stripBalancedAngles(rawName)
    .replace(/\s*::\s*/g, '::')
    .replace(/\s*\.\s*/g, '.')
    .replace(/^::+/, '')
    .trim();
}

function splitQualifiedName(qName: string): { name: string; namespace?: string } {
  const cppIdx = qName.lastIndexOf('::');
  if (cppIdx >= 0) {
    const ns = qName.slice(0, cppIdx).trim();
    const name = qName.slice(cppIdx + 2).trim();
    return { name: name || qName, namespace: ns || undefined };
  }
  const tsIdx = qName.lastIndexOf('.');
  if (tsIdx >= 0) {
    const ns = qName.slice(0, tsIdx).trim();
    const name = qName.slice(tsIdx + 1).trim();
    return { name: name || qName, namespace: ns || undefined };
  }
  return { name: qName };
}

function normalizeBodyText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function toLogicalMember(m: ExtractedUmlMember, filePath: string): LogicalMember {
  return {
    kind: m.kind,
    name: m.name,
    visibility: m.visibility,
    typeText: m.typeText,
    signature: m.signature,
    signatureHash: m.signatureHash,
    bodyText: m.bodyText,
    referencedTypeNames: [...m.referencedTypeNames],
    bodyReferencedIdentifiers: [...m.bodyReferencedIdentifiers],
    locations: [
      {
        filePath: normalizePath(filePath),
        startLine: m.startLine,
        endLine: m.endLine,
      },
    ],
    isDeclarationOnly: m.isDeclarationOnly,
  };
}

function mergeMemberInto(existing: LogicalMember, incoming: LogicalMember): void {
  for (const loc of incoming.locations) {
    const dup = existing.locations.some(
      (l) =>
        l.filePath === loc.filePath &&
        l.startLine === loc.startLine &&
        l.endLine === loc.endLine
    );
    if (!dup) existing.locations.push(loc);
  }
  if (!existing.bodyText && incoming.bodyText) {
    existing.bodyText = incoming.bodyText;
  }
  if (!existing.typeText && incoming.typeText) {
    existing.typeText = incoming.typeText;
  }
  existing.referencedTypeNames = dedupeStrings([
    ...existing.referencedTypeNames,
    ...incoming.referencedTypeNames,
  ]);
  existing.bodyReferencedIdentifiers = dedupeStrings([
    ...existing.bodyReferencedIdentifiers,
    ...incoming.bodyReferencedIdentifiers,
  ]);
  if (incoming.isDeclarationOnly === false) {
    existing.isDeclarationOnly = false;
  }
}

function findMatchingTypeForOutOfLine(
  parentQualifiedName: string,
  oolFilePath: string,
  typesByQName: Map<string, LogicalType>,
  includesByFile: ReadonlyMap<string, readonly string[]>
): LogicalType | undefined {
  const exact = typesByQName.get(parentQualifiedName);
  if (exact) return exact;

  const suffixMatches: LogicalType[] = [];
  for (const t of typesByQName.values()) {
    if (t.qualifiedName.endsWith(`::${parentQualifiedName}`)) {
      suffixMatches.push(t);
    }
  }
  if (suffixMatches.length === 1) return suffixMatches[0];

  const { name: shortName } = splitQualifiedName(parentQualifiedName);
  const shortMatches: LogicalType[] = [];
  for (const t of typesByQName.values()) {
    if (t.name === shortName) {
      shortMatches.push(t);
    }
  }
  if (shortMatches.length === 1) return shortMatches[0];

  if (shortMatches.length > 1) {
    const includes = includesByFile.get(normalizePath(oolFilePath)) ?? [];
    const includedMatches = shortMatches.filter((t) =>
      t.filePaths.some((fp) =>
        includes.some((inc) => fp === inc || fp.endsWith(`/${inc}`))
      )
    );
    if (includedMatches.length === 1) return includedMatches[0];
  }

  return undefined;
}

function mergeOutOfLineIntoType(
  targetType: LogicalType,
  oolList: ExtractedUmlOutOfLineMethod[]
): void {
  const declNameCounts = new Map<string, number>();
  for (const m of targetType.methods) {
    declNameCounts.set(m.name, (declNameCounts.get(m.name) ?? 0) + 1);
  }

  const oolNameCounts = new Map<string, number>();
  for (const ool of oolList) {
    oolNameCounts.set(ool.name, (oolNameCounts.get(ool.name) ?? 0) + 1);
  }

  const matchedDeclIndices = new Set<number>();
  const matchedOolIndices = new Set<number>();

  const attachOolToDecl = (declIdx: number, oolIdx: number) => {
    const decl = targetType.methods[declIdx]!;
    const ool = oolList[oolIdx]!;
    matchedDeclIndices.add(declIdx);
    matchedOolIndices.add(oolIdx);

    const oolFile = normalizePath(ool.filePath);
    if (!targetType.filePaths.includes(oolFile)) {
      targetType.filePaths.push(oolFile);
    }
    const alreadyHasLoc = decl.locations.some(
      (l) =>
        l.filePath === oolFile &&
        l.startLine === ool.startLine &&
        l.endLine === ool.endLine
    );
    if (!alreadyHasLoc) {
      decl.locations.push({
        filePath: oolFile,
        startLine: ool.startLine,
        endLine: ool.endLine,
      });
    }
    if (ool.bodyText) {
      decl.bodyText = ool.bodyText;
    }
    if (!decl.typeText && ool.typeText) {
      decl.typeText = ool.typeText;
    }
    decl.referencedTypeNames = dedupeStrings([
      ...decl.referencedTypeNames,
      ...ool.referencedTypeNames,
    ]);
    decl.bodyReferencedIdentifiers = dedupeStrings([
      ...decl.bodyReferencedIdentifiers,
      ...ool.bodyReferencedIdentifiers,
    ]);
    decl.isDeclarationOnly = false;
  };

  // Pass 1: exact name + signatureHash (prefer declaration-only headers)
  for (let oolIdx = 0; oolIdx < oolList.length; oolIdx++) {
    const ool = oolList[oolIdx]!;
    let matchIdx = targetType.methods.findIndex(
      (m, idx) =>
        !matchedDeclIndices.has(idx) &&
        m.isDeclarationOnly === true &&
        m.name === ool.name &&
        m.signatureHash === ool.signatureHash
    );
    if (matchIdx < 0) {
      matchIdx = targetType.methods.findIndex(
        (m, idx) =>
          !matchedDeclIndices.has(idx) &&
          m.name === ool.name &&
          m.signatureHash === ool.signatureHash
      );
    }
    if (matchIdx >= 0) {
      attachOolToDecl(matchIdx, oolIdx);
    }
  }

  // Pass 2: same unique name when neither side is overloaded
  for (let oolIdx = 0; oolIdx < oolList.length; oolIdx++) {
    if (matchedOolIndices.has(oolIdx)) continue;
    const ool = oolList[oolIdx]!;
    if ((declNameCounts.get(ool.name) ?? 0) !== 1) continue;
    if ((oolNameCounts.get(ool.name) ?? 0) !== 1) continue;

    const matchIdx = targetType.methods.findIndex(
      (m, idx) => !matchedDeclIndices.has(idx) && m.name === ool.name
    );
    if (matchIdx >= 0) {
      attachOolToDecl(matchIdx, oolIdx);
    }
  }

  // Unmatched out-of-line methods are appended as standalone methods on the type
  for (let oolIdx = 0; oolIdx < oolList.length; oolIdx++) {
    if (matchedOolIndices.has(oolIdx)) continue;
    const ool = oolList[oolIdx]!;
    const oolFile = normalizePath(ool.filePath);
    if (!targetType.filePaths.includes(oolFile)) {
      targetType.filePaths.push(oolFile);
    }
    targetType.methods.push(toLogicalMember(ool, oolFile));
  }
}

function mergeSideTypes(umlFiles: readonly ExtractedUmlFile[]): Map<string, LogicalType> {
  const typesByQName = new Map<string, LogicalType>();

  for (const umlFile of umlFiles) {
    const filePath = normalizePath(umlFile.filePath);
    for (const rawType of umlFile.types) {
      const qName = normalizeTypeQualifiedName(rawType.qualifiedName);
      const { name: splitName, namespace: splitNs } = splitQualifiedName(qName);
      const typeName = rawType.name || splitName;
      const namespace = rawType.namespace ?? splitNs;
      const typeFile = normalizePath(rawType.filePath || filePath);

      const newFields = rawType.fields.map((f) => toLogicalMember(f, typeFile));
      const newMethods = rawType.methods.map((m) => toLogicalMember(m, typeFile));

      const existing = typesByQName.get(qName);
      if (!existing) {
        typesByQName.set(qName, {
          kind: rawType.kind,
          name: typeName,
          qualifiedName: qName,
          namespace,
          filePaths: [typeFile],
          locations: [
            {
              filePath: typeFile,
              startLine: rawType.startLine,
              endLine: rawType.endLine,
            },
          ],
          extendsTypes: dedupeStrings(rawType.extendsTypes),
          implementsTypes: dedupeStrings(rawType.implementsTypes),
          fields: newFields,
          methods: newMethods,
        });
      } else {
        if (!existing.filePaths.includes(typeFile)) {
          existing.filePaths.push(typeFile);
        }
        existing.locations.push({
          filePath: typeFile,
          startLine: rawType.startLine,
          endLine: rawType.endLine,
        });
        existing.extendsTypes = dedupeStrings([
          ...existing.extendsTypes,
          ...rawType.extendsTypes,
        ]);
        existing.implementsTypes = dedupeStrings([
          ...existing.implementsTypes,
          ...rawType.implementsTypes,
        ]);
        for (const f of newFields) {
          const dupField = existing.fields.find(
            (ef) => ef.name === f.name && ef.signatureHash === f.signatureHash
          );
          if (dupField) {
            mergeMemberInto(dupField, f);
          } else {
            existing.fields.push(f);
          }
        }
        for (const m of newMethods) {
          const dupMethod = existing.methods.find(
            (em) => em.name === m.name && em.signatureHash === m.signatureHash
          );
          if (dupMethod) {
            mergeMemberInto(dupMethod, m);
          } else {
            existing.methods.push(m);
          }
        }
      }
    }
  }

  const includesByFile = new Map<string, string[]>();
  for (const umlFile of umlFiles) {
    includesByFile.set(
      normalizePath(umlFile.filePath),
      umlFile.imports.map((imp) => normalizePath(imp.specifier))
    );
  }

  // Group out-of-line methods onto matching (or synthesized) classes
  const oolByTarget = new Map<LogicalType, ExtractedUmlOutOfLineMethod[]>();
  for (const umlFile of umlFiles) {
    for (const ool of umlFile.outOfLineMethods) {
      const parentQName = normalizeTypeQualifiedName(ool.parentQualifiedName);
      let target = findMatchingTypeForOutOfLine(
        parentQName,
        ool.filePath,
        typesByQName,
        includesByFile
      );
      if (!target) {
        const { name, namespace } = splitQualifiedName(parentQName);
        target = {
          kind: 'class',
          name,
          qualifiedName: parentQName,
          namespace,
          filePaths: [normalizePath(ool.filePath)],
          locations: [],
          extendsTypes: [],
          implementsTypes: [],
          fields: [],
          methods: [],
          isSynthesized: true,
        };
        typesByQName.set(parentQName, target);
      }
      const list = oolByTarget.get(target) ?? [];
      list.push(ool);
      oolByTarget.set(target, list);
    }
  }

  for (const [target, oolList] of oolByTarget.entries()) {
    mergeOutOfLineIntoType(target, oolList);
  }

  return typesByQName;
}

class CorrespondenceIndex {
  private readonly spansBySideFile = new Map<'old' | 'new', Map<string, EntitySpan[]>>();
  readonly corrById = new Map<string, Correspondence>();

  constructor(
    entities: Readonly<Record<string, CodeEntity>>,
    correspondences: readonly Correspondence[]
  ) {
    const oldMap = new Map<string, EntitySpan[]>();
    const newMap = new Map<string, EntitySpan[]>();
    this.spansBySideFile.set('old', oldMap);
    this.spansBySideFile.set('new', newMap);

    const corrsByEntityId = new Map<string, Correspondence[]>();
    for (const corr of correspondences) {
      this.corrById.set(corr.id, corr);
      for (const eid of corr.oldEntityIds) {
        const list = corrsByEntityId.get(eid) ?? [];
        list.push(corr);
        corrsByEntityId.set(eid, list);
      }
      for (const eid of corr.newEntityIds) {
        const list = corrsByEntityId.get(eid) ?? [];
        list.push(corr);
        corrsByEntityId.set(eid, list);
      }
    }

    for (const entity of Object.values(entities)) {
      const sideMap = entity.side === 'old' ? oldMap : newMap;
      const normFile = normalizePath(entity.filePath);
      const spans = sideMap.get(normFile) ?? [];
      spans.push({
        entity,
        corrs: corrsByEntityId.get(entity.id) ?? [],
      });
      sideMap.set(normFile, spans);
    }
  }

  private getFileSpans(side: 'old' | 'new', filePath: string): EntitySpan[] {
    return this.spansBySideFile.get(side)?.get(normalizePath(filePath)) ?? [];
  }

  findOverlappingRaw(
    side: 'old' | 'new',
    locations: readonly SourceLocation[]
  ): Array<{ entity: CodeEntity; corr: Correspondence }> {
    const hits: Array<{ entity: CodeEntity; corr: Correspondence }> = [];
    const seenPairs = new Set<string>();

    for (const loc of locations) {
      for (const span of this.getFileSpans(side, loc.filePath)) {
        if (span.entity.startLine <= loc.endLine && loc.startLine <= span.entity.endLine) {
          for (const corr of span.corrs) {
            const key = `${span.entity.id}\u0000${corr.id}`;
            if (seenPairs.has(key)) continue;
            seenPairs.add(key);
            hits.push({ entity: span.entity, corr });
          }
        }
      }
    }
    return hits;
  }

  findMemberCorrs(side: 'old' | 'new', locations: readonly SourceLocation[]): Correspondence[] {
    const raw = this.findOverlappingRaw(side, locations);
    const seenIds = new Set<string>();
    const result: Correspondence[] = [];

    for (const { entity, corr } of raw) {
      if (
        isContainerOrGroupEntity(entity) &&
        !doesContainerCorrTouchLocations(side, entity.id, corr, locations)
      ) {
        continue;
      }
      if (!seenIds.has(corr.id)) {
        seenIds.add(corr.id);
        result.push(corr);
      }
    }
    return result;
  }

  findCallableCorrs(side: 'old' | 'new', locations: readonly SourceLocation[]): Correspondence[] {
    const raw = this.findOverlappingRaw(side, locations);
    const seenIds = new Set<string>();
    const result: Correspondence[] = [];

    for (const { entity, corr } of raw) {
      if (!isCallableEntity(entity)) continue;
      if (!seenIds.has(corr.id)) {
        seenIds.add(corr.id);
        result.push(corr);
      }
    }
    return result;
  }
}

function isCallableEntity(entity: CodeEntity): boolean {
  return entity.kind === 'method' || entity.kind === 'function' || entity.kind === 'component';
}

function isContainerOrGroupEntity(entity: CodeEntity): boolean {
  return (
    entity.kind === 'class' ||
    entity.kind === 'struct' ||
    entity.kind === 'interface' ||
    entity.kind === 'enum' ||
    entity.kind === 'variable' ||
    entity.kind === 'namespace' ||
    entity.kind === 'preprocessor_block' ||
    entity.kind === 'union' ||
    entity.kind === 'block'
  );
}

function isBroaderEnclosingScope(entity: CodeEntity): boolean {
  return entity.kind === 'namespace' || entity.kind === 'preprocessor_block';
}

function hasDiffLineInLocations(
  side: 'old' | 'new',
  lines: readonly { type: string; oldLine?: number; newLine?: number }[],
  locations: readonly SourceLocation[]
): boolean {
  for (const line of lines) {
    if (line.type === 'context') continue;
    const lineNum = side === 'old' ? line.oldLine : line.newLine;
    if (lineNum === undefined) continue;
    if (locations.some((loc) => lineNum >= loc.startLine && lineNum <= loc.endLine)) {
      return true;
    }
  }
  return false;
}

function doesContainerCorrTouchLocations(
  side: 'old' | 'new',
  entityId: string,
  corr: Correspondence,
  locations: readonly SourceLocation[]
): boolean {
  if (corr.kind === 'added' || corr.kind === 'deleted') {
    return true;
  }
  if (corr.pairDiffs && corr.pairDiffs.length > 0) {
    const matchingPairs = corr.pairDiffs.filter((pd) =>
      side === 'old' ? pd.oldEntityId === entityId : pd.newEntityId === entityId
    );
    if (matchingPairs.length > 0) {
      return matchingPairs.some((pd) => hasDiffLineInLocations(side, pd.diff.lines, locations));
    }
  }
  if (corr.intraDiff.lines.length === 0) {
    return corr.kind !== 'unchanged';
  }
  return hasDiffLineInLocations(side, corr.intraDiff.lines, locations);
}

function alignTypeCollections(
  oldTypes: Map<string, LogicalType>,
  newTypes: Map<string, LogicalType>,
  corrIndex: CorrespondenceIndex
): Array<{ oldType?: LogicalType; newType?: LogicalType }> {
  const oldList = Array.from(oldTypes.values());
  const newList = Array.from(newTypes.values());
  const usedOld = new Set<number>();
  const usedNew = new Set<number>();
  const pairs: Array<{ oldType?: LogicalType; newType?: LogicalType }> = [];

  // Pass 1: exact normalized qualifiedName
  const newIndexByQName = new Map<string, number>();
  newList.forEach((nt, idx) => newIndexByQName.set(nt.qualifiedName, idx));

  for (let oIdx = 0; oIdx < oldList.length; oIdx++) {
    const ot = oldList[oIdx]!;
    const nIdx = newIndexByQName.get(ot.qualifiedName);
    if (nIdx !== undefined && !usedNew.has(nIdx)) {
      usedOld.add(oIdx);
      usedNew.add(nIdx);
      pairs.push({ oldType: ot, newType: newList[nIdx] });
    }
  }

  // Pass 2: matched Correspondence linking entities in oldType to entities in newType
  const oldTypeCorrSets = oldList.map((ot, oIdx) => {
    if (usedOld.has(oIdx)) return new Set<string>();
    const locs = ot.locations.length > 0 ? ot.locations : ot.methods.flatMap((m) => m.locations);
    return new Set(
      corrIndex
        .findOverlappingRaw('old', locs)
        .filter((h) => h.corr.oldEntityIds.length === 1 && h.corr.newEntityIds.length === 1)
        .map((h) => h.corr.id)
    );
  });

  const newTypeCorrSets = newList.map((nt, nIdx) => {
    if (usedNew.has(nIdx)) return new Set<string>();
    const locs = nt.locations.length > 0 ? nt.locations : nt.methods.flatMap((m) => m.locations);
    return new Set(
      corrIndex
        .findOverlappingRaw('new', locs)
        .filter((h) => h.corr.oldEntityIds.length === 1 && h.corr.newEntityIds.length === 1)
        .map((h) => h.corr.id)
    );
  });

  const candidates: Array<{ oIdx: number; nIdx: number; shared: number }> = [];
  for (let oIdx = 0; oIdx < oldList.length; oIdx++) {
    if (usedOld.has(oIdx)) continue;
    const oSet = oldTypeCorrSets[oIdx]!;
    if (oSet.size === 0) continue;
    for (let nIdx = 0; nIdx < newList.length; nIdx++) {
      if (usedNew.has(nIdx)) continue;
      if (oldList[oIdx]!.kind !== newList[nIdx]!.kind) continue;
      const nSet = newTypeCorrSets[nIdx]!;
      let shared = 0;
      for (const cid of oSet) {
        if (nSet.has(cid)) shared += 1;
      }
      if (shared > 0) {
        candidates.push({ oIdx, nIdx, shared });
      }
    }
  }

  candidates.sort((a, b) => b.shared - a.shared);
  for (const cand of candidates) {
    if (usedOld.has(cand.oIdx) || usedNew.has(cand.nIdx)) continue;
    usedOld.add(cand.oIdx);
    usedNew.add(cand.nIdx);
    pairs.push({ oldType: oldList[cand.oIdx], newType: newList[cand.nIdx] });
  }

  for (let oIdx = 0; oIdx < oldList.length; oIdx++) {
    if (!usedOld.has(oIdx)) pairs.push({ oldType: oldList[oIdx] });
  }
  for (let nIdx = 0; nIdx < newList.length; nIdx++) {
    if (!usedNew.has(nIdx)) pairs.push({ newType: newList[nIdx] });
  }

  return pairs;
}

function buildUmlMember(
  nodeId: string,
  oldMember: LogicalMember | undefined,
  newMember: LogicalMember | undefined,
  corrIndex: CorrespondenceIndex,
  usedMemberIds: Set<string>
): UmlMember {
  const ref = (newMember ?? oldMember)!;

  const oldCorrs = oldMember ? corrIndex.findMemberCorrs('old', oldMember.locations) : [];
  const newCorrs = newMember ? corrIndex.findMemberCorrs('new', newMember.locations) : [];
  const changedCorrs: Correspondence[] = [];
  const seenCorrIds = new Set<string>();

  const isZeroTextMoveCorr = (c: Correspondence): boolean =>
    Boolean(oldMember && newMember && oldMember.name === newMember.name) &&
    (c.kind === 'moved' || c.kind === 'renamed_and_moved') &&
    c.intraDiff.lines.length > 0 &&
    c.intraDiff.addedCount === 0 &&
    c.intraDiff.deletedCount === 0;

  for (const c of [...newCorrs, ...oldCorrs]) {
    if (c.kind === 'unchanged' || isZeroTextMoveCorr(c) || seenCorrIds.has(c.id)) continue;
    seenCorrIds.add(c.id);
    changedCorrs.push(c);
  }

  let changeKind: UmlChangeKind;
  let oldName: string | undefined;
  let oldSignature: string | undefined;

  if (!oldMember && newMember) {
    changeKind = 'added';
  } else if (oldMember && !newMember) {
    changeKind = 'deleted';
  } else if (oldMember && newMember) {
    const isFieldOrEnum = newMember.kind === 'field' || newMember.kind === 'enum_value';
    if (oldMember.name !== newMember.name) {
      changeKind = 'renamed';
      oldName = oldMember.name;
      oldSignature = oldMember.signature;
    } else if (
      oldMember.signatureHash !== newMember.signatureHash ||
      (isFieldOrEnum &&
        (oldMember.typeText !== newMember.typeText ||
          oldMember.signature !== newMember.signature))
    ) {
      changeKind = 'signature_changed';
      oldSignature = oldMember.signature;
    } else if (
      changedCorrs.length > 0 ||
      normalizeBodyText(oldMember.bodyText) !== normalizeBodyText(newMember.bodyText)
    ) {
      changeKind = 'body_changed';
    } else {
      changeKind = 'unchanged';
    }
  } else {
    changeKind = 'unchanged';
  }

  const correspondenceIds = changedCorrs.map((c) => c.id);
  const decisionIds = dedupeStrings(changedCorrs.flatMap((c) => c.decisionIds));
  const filePaths = dedupeStrings([
    ...(newMember?.locations ?? []).map((l) => l.filePath),
    ...(oldMember?.locations ?? []).map((l) => l.filePath),
  ]);
  const primaryLoc = newMember?.locations[0] ?? oldMember?.locations[0];
  const lineRange = primaryLoc
    ? {
        filePath: primaryLoc.filePath,
        startLine: primaryLoc.startLine,
        endLine: primaryLoc.endLine,
      }
    : undefined;

  const baseId = `${nodeId}::${ref.kind}:${ref.name}:${ref.signatureHash}`;
  let memberId = baseId;
  let suffix = 2;
  while (usedMemberIds.has(memberId)) {
    memberId = `${baseId}#${suffix++}`;
  }
  usedMemberIds.add(memberId);

  return {
    id: memberId,
    kind: ref.kind,
    name: ref.name,
    oldName,
    visibility: ref.visibility,
    typeText: ref.typeText,
    signature: ref.signature,
    oldSignature,
    changeKind,
    correspondenceIds,
    filePaths,
    decisionIds,
    lineRange,
  };
}

function alignLogicalMembers(
  nodeId: string,
  oldMembers: readonly LogicalMember[],
  newMembers: readonly LogicalMember[],
  corrIndex: CorrespondenceIndex,
  usedMemberIds: Set<string>
): AlignedMemberPair[] {
  const usedOld = new Set<number>();
  const usedNew = new Set<number>();
  const matchedPairs: Array<{ oIdx?: number; nIdx?: number }> = [];

  // Pass 1: exact name + signatureHash
  for (let oIdx = 0; oIdx < oldMembers.length; oIdx++) {
    const om = oldMembers[oIdx]!;
    const nIdx = newMembers.findIndex(
      (nm, idx) => !usedNew.has(idx) && nm.name === om.name && nm.signatureHash === om.signatureHash
    );
    if (nIdx >= 0) {
      usedOld.add(oIdx);
      usedNew.add(nIdx);
      matchedPairs.push({ oIdx, nIdx });
    }
  }

  // Pass 2: shared 1-to-1 matched callable Correspondence (handles renamed methods/functions)
  const oldCallableCorrs = oldMembers.map((om, oIdx) =>
    usedOld.has(oIdx)
      ? new Set<string>()
      : new Set(
          corrIndex
            .findCallableCorrs('old', om.locations)
            .filter((c) => c.oldEntityIds.length === 1 && c.newEntityIds.length === 1)
            .map((c) => c.id)
        )
  );
  const newCallableCorrs = newMembers.map((nm, nIdx) =>
    usedNew.has(nIdx)
      ? new Set<string>()
      : new Set(
          corrIndex
            .findCallableCorrs('new', nm.locations)
            .filter((c) => c.oldEntityIds.length === 1 && c.newEntityIds.length === 1)
            .map((c) => c.id)
        )
  );

  for (let oIdx = 0; oIdx < oldMembers.length; oIdx++) {
    if (usedOld.has(oIdx)) continue;
    const oCorrIds = oldCallableCorrs[oIdx]!;
    if (oCorrIds.size === 0) continue;

    for (let nIdx = 0; nIdx < newMembers.length; nIdx++) {
      if (usedNew.has(nIdx)) continue;
      const nCorrIds = newCallableCorrs[nIdx]!;
      let shares = false;
      for (const cid of oCorrIds) {
        if (nCorrIds.has(cid)) {
          shares = true;
          break;
        }
      }
      if (shares) {
        usedOld.add(oIdx);
        usedNew.add(nIdx);
        matchedPairs.push({ oIdx, nIdx });
        break;
      }
    }
  }

  // Pass 3: remaining unmatched pair with exact same name when unique on both sides
  const remainingOldByName = new Map<string, number[]>();
  const remainingNewByName = new Map<string, number[]>();
  for (let oIdx = 0; oIdx < oldMembers.length; oIdx++) {
    if (usedOld.has(oIdx)) continue;
    const name = oldMembers[oIdx]!.name;
    const list = remainingOldByName.get(name) ?? [];
    list.push(oIdx);
    remainingOldByName.set(name, list);
  }
  for (let nIdx = 0; nIdx < newMembers.length; nIdx++) {
    if (usedNew.has(nIdx)) continue;
    const name = newMembers[nIdx]!.name;
    const list = remainingNewByName.get(name) ?? [];
    list.push(nIdx);
    remainingNewByName.set(name, list);
  }

  for (const [name, oIndices] of remainingOldByName.entries()) {
    const nIndices = remainingNewByName.get(name);
    if (oIndices.length === 1 && nIndices && nIndices.length === 1) {
      const oIdx = oIndices[0]!;
      const nIdx = nIndices[0]!;
      if (!usedOld.has(oIdx) && !usedNew.has(nIdx)) {
        usedOld.add(oIdx);
        usedNew.add(nIdx);
        matchedPairs.push({ oIdx, nIdx });
      }
    }
  }

  // Remaining deleted and added members
  for (let oIdx = 0; oIdx < oldMembers.length; oIdx++) {
    if (!usedOld.has(oIdx)) {
      matchedPairs.push({ oIdx });
    }
  }
  for (let nIdx = 0; nIdx < newMembers.length; nIdx++) {
    if (!usedNew.has(nIdx)) {
      matchedPairs.push({ nIdx });
    }
  }

  // Order cleanly: matched/added by new index, deleted after
  matchedPairs.sort((a, b) => {
    if (a.nIdx !== undefined && b.nIdx !== undefined) return a.nIdx - b.nIdx;
    if (a.nIdx !== undefined) return -1;
    if (b.nIdx !== undefined) return 1;
    return (a.oIdx ?? 0) - (b.oIdx ?? 0);
  });

  return matchedPairs.map((pair) => {
    const oldMember = pair.oIdx !== undefined ? oldMembers[pair.oIdx] : undefined;
    const newMember = pair.nIdx !== undefined ? newMembers[pair.nIdx] : undefined;
    return {
      oldMember,
      newMember,
      umlMember: buildUmlMember(nodeId, oldMember, newMember, corrIndex, usedMemberIds),
    };
  });
}

function sameStringListAsSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((item) => setB.has(item));
}

function aggregateNodeAudit(
  nodeCorrIds: readonly string[],
  corrById: ReadonlyMap<string, Correspondence>
): {
  correspondenceIds: string[];
  decisionIds: string[];
  unexplainedCount: number;
  lineDelta: { added: number; deleted: number };
} {
  const uniqueCorrIds = dedupeStrings(nodeCorrIds);
  const decisionIds: string[] = [];
  const seenDecisions = new Set<string>();
  let unexplainedCount = 0;
  let added = 0;
  let deleted = 0;

  for (const cid of uniqueCorrIds) {
    const corr = corrById.get(cid);
    if (!corr || corr.kind === 'unchanged') continue;
    added += corr.lineDelta.added;
    deleted += corr.lineDelta.deleted;
    if (corr.decisionIds.length === 0) {
      unexplainedCount += 1;
    } else {
      for (const did of corr.decisionIds) {
        if (!seenDecisions.has(did)) {
          seenDecisions.add(did);
          decisionIds.push(did);
        }
      }
    }
  }

  return {
    correspondenceIds: uniqueCorrIds,
    decisionIds,
    unexplainedCount,
    lineDelta: { added, deleted },
  };
}

function buildTypeNodes(
  oldTypes: Map<string, LogicalType>,
  newTypes: Map<string, LogicalType>,
  corrIndex: CorrespondenceIndex,
  usedNodeIds: Set<string>,
  usedMemberIds: Set<string>
): KeptNodeRecord[] {
  const aligned = alignTypeCollections(oldTypes, newTypes, corrIndex);
  const kept: KeptNodeRecord[] = [];

  for (const { oldType, newType } of aligned) {
    const primary = (newType ?? oldType)!;
    const baseNodeId = `type:${primary.qualifiedName}`;
    let nodeId = baseNodeId;
    let suffix = 2;
    while (usedNodeIds.has(nodeId)) {
      nodeId = `${baseNodeId}#${suffix++}`;
    }

    const fieldPairs = alignLogicalMembers(
      nodeId,
      oldType?.fields ?? [],
      newType?.fields ?? [],
      corrIndex,
      usedMemberIds
    );
    const methodPairs = alignLogicalMembers(
      nodeId,
      oldType?.methods ?? [],
      newType?.methods ?? [],
      corrIndex,
      usedMemberIds
    );

    const fields = fieldPairs.map((p) => p.umlMember);
    const methods = methodPairs.map((p) => p.umlMember);

    let changeKind: UmlNode['changeKind'];
    let oldName: string | undefined;
    if (!oldType && newType) {
      changeKind = 'added';
    } else if (oldType && !newType) {
      changeKind = 'deleted';
    } else if (oldType && newType && oldType.name !== newType.name) {
      changeKind = 'renamed';
      oldName = oldType.name;
    } else {
      changeKind = 'modified';
    }

    const nodeCorrIds: string[] = [];
    for (const m of [...fields, ...methods]) {
      nodeCorrIds.push(...m.correspondenceIds);
    }
    const collectTypeSpanCorrs = (side: 'old' | 'new', type: LogicalType | undefined) => {
      if (!type || type.locations.length === 0) return;
      for (const hit of corrIndex.findOverlappingRaw(side, type.locations)) {
        if (hit.corr.kind === 'unchanged') continue;
        if (
          hit.corr.kind === 'moved' &&
          hit.corr.lineDelta.added === 0 &&
          hit.corr.lineDelta.deleted === 0
        ) {
          continue;
        }
        if (
          isBroaderEnclosingScope(hit.entity) &&
          !doesContainerCorrTouchLocations(side, hit.entity.id, hit.corr, type.locations)
        ) {
          continue;
        }
        nodeCorrIds.push(hit.corr.id);
      }
    };
    collectTypeSpanCorrs('old', oldType);
    collectTypeSpanCorrs('new', newType);

    const audit = aggregateNodeAudit(nodeCorrIds, corrIndex.corrById);
    const hasChangedMember = [...fields, ...methods].some((m) => m.changeKind !== 'unchanged');
    const heritageChanged =
      Boolean(oldType && newType) &&
      (!sameStringListAsSet(oldType!.extendsTypes, newType!.extendsTypes) ||
        !sameStringListAsSet(oldType!.implementsTypes, newType!.implementsTypes));

    const shouldKeep =
      changeKind === 'added' ||
      changeKind === 'deleted' ||
      changeKind === 'renamed' ||
      hasChangedMember ||
      heritageChanged ||
      audit.correspondenceIds.length > 0;

    if (!shouldKeep) continue;

    usedNodeIds.add(nodeId);
    const unchangedPublicCount = [...fields, ...methods].filter(
      (m) => m.changeKind === 'unchanged' && m.visibility === 'public'
    ).length;

    const filePaths = dedupeStrings([
      ...(newType?.filePaths ?? []),
      ...(oldType?.filePaths ?? []),
    ]);

    kept.push({
      kind: 'type',
      oldType,
      newType,
      node: {
        id: nodeId,
        kind: primary.kind,
        name: primary.name,
        qualifiedName: primary.qualifiedName,
        namespace: primary.namespace,
        filePaths,
        changeKind,
        oldName,
        fields,
        methods,
        unchangedPublicCount,
        correspondenceIds: audit.correspondenceIds,
        decisionIds: audit.decisionIds,
        unexplainedCount: audit.unexplainedCount,
        lineDelta: audit.lineDelta,
      },
    });
  }

  return kept;
}

function buildFileNodes(
  oldUmlFiles: readonly ExtractedUmlFile[],
  newUmlFiles: readonly ExtractedUmlFile[],
  files: readonly FileSummary[],
  corrIndex: CorrespondenceIndex,
  usedNodeIds: Set<string>,
  usedMemberIds: Set<string>
): KeptNodeRecord[] {
  const oldByPath = new Map<string, ExtractedUmlFile>();
  const newByPath = new Map<string, ExtractedUmlFile>();
  for (const f of oldUmlFiles) oldByPath.set(normalizePath(f.filePath), f);
  for (const f of newUmlFiles) newByPath.set(normalizePath(f.filePath), f);

  const oldToNewRename = new Map<string, string>();
  for (const fs of files) {
    if (fs.oldPath && fs.oldPath !== fs.path) {
      oldToNewRename.set(normalizePath(fs.oldPath), normalizePath(fs.path));
    }
  }

  const pairedFiles: Array<{ oldFile?: ExtractedUmlFile; newFile?: ExtractedUmlFile }> = [];
  const matchedOldPaths = new Set<string>();

  for (const [newPath, newFile] of newByPath.entries()) {
    const summary = files.find((f) => normalizePath(f.path) === newPath);
    const lookupOldPath = summary?.oldPath ? normalizePath(summary.oldPath) : newPath;
    const oldFile = oldByPath.get(lookupOldPath);
    if (oldFile) matchedOldPaths.add(lookupOldPath);
    pairedFiles.push({ oldFile, newFile });
  }

  for (const [oldPath, oldFile] of oldByPath.entries()) {
    if (matchedOldPaths.has(oldPath)) continue;
    const renamedNew = oldToNewRename.get(oldPath);
    if (renamedNew && newByPath.has(renamedNew)) continue;
    pairedFiles.push({ oldFile });
  }

  const kept: KeptNodeRecord[] = [];
  for (const { oldFile, newFile } of pairedFiles) {
    const canonicalPath = normalizePath((newFile ?? oldFile)!.filePath);
    const oldTop = (oldFile?.topLevelFunctions ?? []).map((fn) =>
      toLogicalMember(fn, oldFile!.filePath)
    );
    const newTop = (newFile?.topLevelFunctions ?? []).map((fn) =>
      toLogicalMember(fn, newFile!.filePath)
    );

    const nodeId = `file:${canonicalPath}`;
    const alignedFns = alignLogicalMembers(nodeId, oldTop, newTop, corrIndex, usedMemberIds);
    const methods = alignedFns.map((p) => p.umlMember);

    const hasChangedTopFn = methods.some((m) => m.changeKind !== 'unchanged');
    if (!hasChangedTopFn) continue;

    usedNodeIds.add(nodeId);
    const dir = path.posix.dirname(canonicalPath);
    const namespace = dir && dir !== '.' ? dir : undefined;
    const name = path.posix.basename(canonicalPath);

    let changeKind: UmlNode['changeKind'];
    let oldName: string | undefined;
    if (!oldFile && newFile) {
      changeKind = 'added';
    } else if (oldFile && !newFile) {
      changeKind = 'deleted';
    } else if (
      oldFile &&
      newFile &&
      normalizePath(oldFile.filePath) !== normalizePath(newFile.filePath)
    ) {
      changeKind = 'renamed';
      oldName = path.posix.basename(normalizePath(oldFile.filePath));
    } else {
      changeKind = 'modified';
    }

    const audit = aggregateNodeAudit(
      methods.flatMap((m) => m.correspondenceIds),
      corrIndex.corrById
    );
    const unchangedPublicCount = methods.filter(
      (m) => m.changeKind === 'unchanged' && m.visibility === 'public'
    ).length;

    const filePaths = dedupeStrings([
      ...(newFile ? [normalizePath(newFile.filePath)] : []),
      ...(oldFile ? [normalizePath(oldFile.filePath)] : []),
    ]);

    kept.push({
      kind: 'file',
      oldFile,
      newFile,
      oldTopFunctions: oldTop,
      newTopFunctions: newTop,
      node: {
        id: nodeId,
        kind: 'file',
        name,
        qualifiedName: canonicalPath,
        namespace,
        filePaths,
        changeKind,
        oldName,
        fields: [],
        methods,
        unchangedPublicCount,
        correspondenceIds: audit.correspondenceIds,
        decisionIds: audit.decisionIds,
        unexplainedCount: audit.unexplainedCount,
        lineDelta: audit.lineDelta,
      },
    });
  }

  return kept;
}

function stripTsJsExt(filePath: string): string {
  return filePath
    .replace(/\.d\.ts$/i, '')
    .replace(/\.(?:tsx|ts|jsx|js|mts|cts|mjs|cjs)$/i, '');
}

function resolveImportTargetFile(
  importingFilePath: string,
  language: string,
  specifier: string,
  candidateFilePaths: readonly string[]
): string | undefined {
  const normImporting = normalizePath(importingFilePath);
  const importingDir = path.posix.dirname(normImporting);
  const isTsJs = TS_JS_LANGUAGES.has(language);

  if (isTsJs) {
    if (!specifier.startsWith('.')) return undefined;
    const joined = importingDir === '.' ? specifier : `${importingDir}/${specifier}`;
    const resolvedNoExt = stripTsJsExt(normalizePath(path.posix.normalize(joined)));
    for (const candidate of candidateFilePaths) {
      const candNoExt = stripTsJsExt(normalizePath(candidate));
      if (candNoExt === resolvedNoExt || candNoExt === `${resolvedNoExt}/index`) {
        return candidate;
      }
    }
    return undefined;
  }

  // C / C++ local #include resolution
  const normSpec = normalizePath(specifier);
  const joined = importingDir === '.' ? normSpec : `${importingDir}/${normSpec}`;
  const dirResolved = normalizePath(path.posix.normalize(joined));

  for (const candidate of candidateFilePaths) {
    const normCand = normalizePath(candidate);
    if (normCand === dirResolved || normCand === normSpec || normCand.endsWith(`/${normSpec}`)) {
      return candidate;
    }
  }
  return undefined;
}

function resolveTypeTargets(
  rawTypeName: string,
  sourceRecord: KeptNodeRecord,
  sourceNamespace: string | undefined,
  sourceFilePaths: readonly string[],
  importedTargetsBySourceFile: ReadonlyMap<
    string,
    Array<{ targetFile: string; imp: ExtractedUmlImport; language: string }>
  >,
  sideTypesByQName: ReadonlyMap<string, KeptNodeRecord>,
  sideTypesByShortName: ReadonlyMap<string, KeptNodeRecord[]>,
  side: 'old' | 'new'
): KeptNodeRecord[] {
  const normalized = normalizeTypeQualifiedName(rawTypeName);
  if (!normalized) return [];

  const exact = sideTypesByQName.get(normalized);
  if (exact) return [exact];

  if (sourceNamespace) {
    const cppParts = sourceNamespace.split('::');
    for (let len = cppParts.length; len >= 1; len--) {
      const prefix = cppParts.slice(0, len).join('::');
      const cppScoped = sideTypesByQName.get(`${prefix}::${normalized}`);
      if (cppScoped) return [cppScoped];
    }
    const tsParts = sourceNamespace.split('.');
    for (let len = tsParts.length; len >= 1; len--) {
      const prefix = tsParts.slice(0, len).join('.');
      const tsScoped = sideTypesByQName.get(`${prefix}.${normalized}`);
      if (tsScoped) return [tsScoped];
    }
  }

  const { name: shortName } = splitQualifiedName(normalized);
  const candidates = sideTypesByShortName.get(shortName);
  if (!candidates || candidates.length === 0) return [];
  if (candidates.length === 1) return [candidates[0]!];

  const sourceFileSet = new Set(sourceFilePaths);
  const sameFileMatches = candidates.filter((c) => {
    const t = side === 'old' ? c.oldType : c.newType;
    return t?.filePaths.some((fp) => sourceFileSet.has(fp)) ?? false;
  });
  if (sameFileMatches.length === 1) return [sameFileMatches[0]!];

  const importedFileSet = new Set<string>();
  for (const fp of sourceFilePaths) {
    for (const entry of importedTargetsBySourceFile.get(fp) ?? []) {
      if (
        !TS_JS_LANGUAGES.has(entry.language) ||
        entry.imp.isNamespaceImport ||
        entry.imp.importedNames.includes(shortName)
      ) {
        importedFileSet.add(entry.targetFile);
      }
    }
  }
  const importedMatches = candidates.filter((c) => {
    const t = side === 'old' ? c.oldType : c.newType;
    return t?.filePaths.some((fp) => importedFileSet.has(fp)) ?? false;
  });
  if (importedMatches.length === 1) return [importedMatches[0]!];

  return [];
}

function collectSideEdges(
  side: 'old' | 'new',
  keptRecords: readonly KeptNodeRecord[],
  umlFiles: readonly ExtractedUmlFile[]
): Map<string, { fromNodeId: string; toNodeId: string; kind: UmlEdgeKind }> {
  const edgeMap = new Map<string, { fromNodeId: string; toNodeId: string; kind: UmlEdgeKind }>();

  const addEdge = (fromNodeId: string, toNodeId: string, kind: UmlEdgeKind) => {
    if (fromNodeId === toNodeId) return;
    const key = `${fromNodeId}\u0000${toNodeId}`;
    const existing = edgeMap.get(key);
    if (!existing || EDGE_PRIORITY[kind] > EDGE_PRIORITY[existing.kind]) {
      edgeMap.set(key, { fromNodeId, toNodeId, kind });
    }
  };

  const sideTypesByQName = new Map<string, KeptNodeRecord>();
  const sideTypesByShortName = new Map<string, KeptNodeRecord[]>();
  const sideTypeRecordsByFile = new Map<string, KeptNodeRecord[]>();
  const sideFileRecordByPath = new Map<string, KeptNodeRecord>();
  const allSideFilePaths = new Set<string>();

  for (const rec of keptRecords) {
    if (rec.kind === 'type') {
      const t = side === 'old' ? rec.oldType : rec.newType;
      if (!t) continue;
      sideTypesByQName.set(t.qualifiedName, rec);
      const list = sideTypesByShortName.get(t.name) ?? [];
      list.push(rec);
      sideTypesByShortName.set(t.name, list);
      for (const fp of t.filePaths) {
        const norm = normalizePath(fp);
        allSideFilePaths.add(norm);
        const byFile = sideTypeRecordsByFile.get(norm) ?? [];
        byFile.push(rec);
        sideTypeRecordsByFile.set(norm, byFile);
      }
    } else {
      const f = side === 'old' ? rec.oldFile : rec.newFile;
      if (!f) continue;
      const norm = normalizePath(f.filePath);
      allSideFilePaths.add(norm);
      sideFileRecordByPath.set(norm, rec);
    }
  }

  for (const f of umlFiles) {
    allSideFilePaths.add(normalizePath(f.filePath));
  }
  const candidateFileList = Array.from(allSideFilePaths);

  const umlFileByPath = new Map<string, ExtractedUmlFile>();
  const resolvedImportsBySourceFile = new Map<
    string,
    Array<{ targetFile: string; imp: ExtractedUmlImport; language: string }>
  >();

  for (const f of umlFiles) {
    const normSrc = normalizePath(f.filePath);
    umlFileByPath.set(normSrc, f);
    const resolvedList: Array<{ targetFile: string; imp: ExtractedUmlImport; language: string }> = [];
    for (const imp of f.imports) {
      const target = resolveImportTargetFile(normSrc, f.language, imp.specifier, candidateFileList);
      if (target) {
        resolvedList.push({ targetFile: target, imp, language: f.language });
      }
    }
    resolvedImportsBySourceFile.set(normSrc, resolvedList);
  }

  const addResolvedTypeEdges = (
    fromNodeId: string,
    rawNames: readonly string[],
    kind: UmlEdgeKind,
    sourceRec: KeptNodeRecord,
    sourceNamespace: string | undefined,
    sourceFilePaths: readonly string[]
  ) => {
    for (const rawName of rawNames) {
      const targets = resolveTypeTargets(
        rawName,
        sourceRec,
        sourceNamespace,
        sourceFilePaths,
        resolvedImportsBySourceFile,
        sideTypesByQName,
        sideTypesByShortName,
        side
      );
      for (const target of targets) {
        addEdge(fromNodeId, target.node.id, kind);
      }
    }
  };

  const addBodyScopedImportTypeEdges = (
    fromNodeId: string,
    sourceRefs: ReadonlySet<string>,
    sourcePaths: readonly string[]
  ) => {
    for (const srcPath of sourcePaths) {
      for (const { targetFile, imp, language } of resolvedImportsBySourceFile.get(srcPath) ?? []) {
        const isTsJs = TS_JS_LANGUAGES.has(language);
        for (const targetTypeRec of sideTypeRecordsByFile.get(targetFile) ?? []) {
          const targetType = side === 'old' ? targetTypeRec.oldType : targetTypeRec.newType;
          if (!targetType || !sourceRefs.has(targetType.name)) continue;
          if (isTsJs && !imp.isNamespaceImport && !imp.importedNames.includes(targetType.name)) {
            continue;
          }
          addEdge(fromNodeId, targetTypeRec.node.id, 'dependency');
        }
      }
    }
  };

  for (const rec of keptRecords) {
    if (rec.kind === 'type') {
      const t = side === 'old' ? rec.oldType : rec.newType;
      if (!t) continue;

      addResolvedTypeEdges(rec.node.id, t.extendsTypes, 'extends', rec, t.namespace, t.filePaths);
      addResolvedTypeEdges(rec.node.id, t.implementsTypes, 'implements', rec, t.namespace, t.filePaths);

      for (const field of t.fields) {
        addResolvedTypeEdges(
          rec.node.id,
          field.referencedTypeNames,
          'composition',
          rec,
          t.namespace,
          t.filePaths
        );
      }
      for (const method of t.methods) {
        addResolvedTypeEdges(
          rec.node.id,
          method.referencedTypeNames,
          'dependency',
          rec,
          t.namespace,
          t.filePaths
        );
      }

      const sourceRefs = new Set<string>();
      for (const member of [...t.fields, ...t.methods]) {
        for (const r of member.referencedTypeNames) sourceRefs.add(r);
        for (const r of member.bodyReferencedIdentifiers) sourceRefs.add(r);
      }
      addBodyScopedImportTypeEdges(rec.node.id, sourceRefs, t.filePaths);
    } else {
      const f = side === 'old' ? rec.oldFile : rec.newFile;
      const topFns = side === 'old' ? rec.oldTopFunctions : rec.newTopFunctions;
      if (!f || !topFns) continue;

      const srcPath = normalizePath(f.filePath);
      const sourceRefs = new Set<string>();
      for (const fn of topFns) {
        addResolvedTypeEdges(rec.node.id, fn.referencedTypeNames, 'dependency', rec, undefined, [
          srcPath,
        ]);
        for (const r of fn.referencedTypeNames) sourceRefs.add(r);
        for (const ident of fn.bodyReferencedIdentifiers) sourceRefs.add(ident);
      }

      for (const { targetFile, imp, language } of resolvedImportsBySourceFile.get(srcPath) ?? []) {
        const isTsJs = TS_JS_LANGUAGES.has(language);
        const targetFileRec = sideFileRecordByPath.get(targetFile);
        if (targetFileRec) {
          const targetFns =
            (side === 'old' ? targetFileRec.oldTopFunctions : targetFileRec.newTopFunctions) ?? [];
          const targetFnNames = new Set(targetFns.map((fn) => fn.name));
          const shouldLinkFiles =
            !isTsJs ||
            Boolean(imp.isNamespaceImport) ||
            imp.importedNames.length === 0 ||
            imp.importedNames.some((n) => targetFnNames.has(n));
          if (shouldLinkFiles) {
            addEdge(rec.node.id, targetFileRec.node.id, 'dependency');
          }
        }
      }

      addBodyScopedImportTypeEdges(rec.node.id, sourceRefs, [srcPath]);
    }
  }

  return edgeMap;
}

function diffSideEdges(
  oldEdges: ReadonlyMap<string, { fromNodeId: string; toNodeId: string; kind: UmlEdgeKind }>,
  newEdges: ReadonlyMap<string, { fromNodeId: string; toNodeId: string; kind: UmlEdgeKind }>
): UmlEdge[] {
  const allKeys = dedupeStrings([...newEdges.keys(), ...oldEdges.keys()]);
  const edges: UmlEdge[] = [];

  for (const key of allKeys) {
    const oldEdge = oldEdges.get(key);
    const newEdge = newEdges.get(key);
    if (!oldEdge && newEdge) {
      edges.push({
        id: `edge:${newEdge.fromNodeId}->${newEdge.toNodeId}:${newEdge.kind}`,
        fromNodeId: newEdge.fromNodeId,
        toNodeId: newEdge.toNodeId,
        kind: newEdge.kind,
        changeKind: 'added',
      });
    } else if (oldEdge && !newEdge) {
      edges.push({
        id: `edge:${oldEdge.fromNodeId}->${oldEdge.toNodeId}:${oldEdge.kind}`,
        fromNodeId: oldEdge.fromNodeId,
        toNodeId: oldEdge.toNodeId,
        kind: oldEdge.kind,
        changeKind: 'deleted',
      });
    } else if (oldEdge && newEdge) {
      edges.push({
        id: `edge:${newEdge.fromNodeId}->${newEdge.toNodeId}:${newEdge.kind}`,
        fromNodeId: newEdge.fromNodeId,
        toNodeId: newEdge.toNodeId,
        kind: newEdge.kind,
        changeKind: oldEdge.kind === newEdge.kind ? 'unchanged' : 'added',
      });
    }
  }

  return edges;
}

/**
 * Builds a filtered UML diff graph (changed classes/structs/interfaces/enums, changed
 * top-level file modules, and strictly body-scoped relationship edges) from per-side AST
 * UML extractions and workspace semantic correspondences.
 */
export function buildUmlGraph(input: BuildUmlGraphInput): UmlGraph {
  const { oldUmlFiles, newUmlFiles, files, entities, correspondences } = input;
  if (oldUmlFiles.length === 0 && newUmlFiles.length === 0) {
    return { nodes: [], edges: [] };
  }

  const oldTypes = mergeSideTypes(oldUmlFiles);
  const newTypes = mergeSideTypes(newUmlFiles);
  const corrIndex = new CorrespondenceIndex(entities, correspondences);
  const usedNodeIds = new Set<string>();
  const usedMemberIds = new Set<string>();

  const typeRecords = buildTypeNodes(oldTypes, newTypes, corrIndex, usedNodeIds, usedMemberIds);
  const fileRecords = buildFileNodes(
    oldUmlFiles,
    newUmlFiles,
    files,
    corrIndex,
    usedNodeIds,
    usedMemberIds
  );

  const keptRecords = [...typeRecords, ...fileRecords];
  const oldEdges = collectSideEdges('old', keptRecords, oldUmlFiles);
  const newEdges = collectSideEdges('new', keptRecords, newUmlFiles);

  return {
    nodes: keptRecords.map((r) => r.node),
    edges: diffSideEdges(oldEdges, newEdges),
  };
}

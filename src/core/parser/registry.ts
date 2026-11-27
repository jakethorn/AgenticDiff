import path from 'node:path';
import type { CodeEntity, UmlMemberKind, UmlVisibility } from '../types.js';

export interface ExtractedEntityInternal extends CodeEntity {
  normalizedTokens: string[];
  bodyTokens: string[];
}

export interface ExtractedUmlMember {
  kind: UmlMemberKind;
  name: string;
  visibility: UmlVisibility;
  typeText?: string;
  signature: string;
  signatureHash: string;
  startLine: number;
  endLine: number;
  bodyText: string;
  referencedTypeNames: string[];
  bodyReferencedIdentifiers: string[];
  isDeclarationOnly?: boolean;
}

export interface ExtractedUmlType {
  kind: 'class' | 'struct' | 'interface' | 'enum';
  name: string;
  qualifiedName: string;
  namespace?: string;
  filePath: string;
  startLine: number;
  endLine: number;
  exported?: boolean;
  extendsTypes: string[];
  implementsTypes: string[];
  fields: ExtractedUmlMember[];
  methods: ExtractedUmlMember[];
}

export interface ExtractedUmlOutOfLineMethod extends ExtractedUmlMember {
  parentQualifiedName: string;
  filePath: string;
}

export interface ExtractedUmlImport {
  specifier: string;
  importedNames: string[];
  isNamespaceImport?: boolean;
}

export interface ExtractedUmlFile {
  filePath: string;
  language: string;
  types: ExtractedUmlType[];
  outOfLineMethods: ExtractedUmlOutOfLineMethod[];
  topLevelFunctions: ExtractedUmlMember[];
  imports: ExtractedUmlImport[];
}

export interface ParseFileResult {
  language: string;
  parserMode: 'tree-sitter' | 'line-fallback';
  entities: ExtractedEntityInternal[];
  umlFile?: ExtractedUmlFile;
}

export interface LanguageExtractor {
  id: string;
  languages: string[];
  extensions: string[];
  extract(filePath: string, content: string, side: 'old' | 'new'): Promise<ParseFileResult>;
}

const EXTENSION_TO_LANGUAGE: Record<string, string> = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'jsx',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.json': 'json',
  '.md': 'markdown',
  '.css': 'css',
  '.html': 'html',
  '.yml': 'yaml',
  '.yaml': 'yaml',
};

export function detectLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return EXTENSION_TO_LANGUAGE[ext] ?? 'text';
}

export function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Normalizes source code into lexical tokens for structural similarity scoring.
 * Strips comments and excess whitespace while preserving identifiers, keywords,
 * and structural punctuation.
 */
export function tokenizeForSimilarity(source: string): string[] {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
  const matches = stripped.match(/[A-Za-z_$][A-Za-z0-9_$]*|\d+(?:\.\d+)?|===|!==|==|!=|<=|>=|=>|&&|\|\||\.\.\.|::|->|[{}()[\].,;:?+\-*/%<>!=&|^~]/g);
  return matches ?? [];
}

/**
 * Produces a lightweight deterministic hash of a normalized signature string.
 */
export function hashSignature(normalizedSig: string): string {
  let h = 2166136261;
  for (let i = 0; i < normalizedSig.length; i++) {
    h ^= normalizedSig.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const IGNORED_TYPE_TOKENS = new Set([
  'void',
  'bool',
  'char',
  'short',
  'int',
  'long',
  'float',
  'double',
  'signed',
  'unsigned',
  'auto',
  'const',
  'volatile',
  'mutable',
  'static',
  'inline',
  'virtual',
  'explicit',
  'constexpr',
  'noexcept',
  'typename',
  'class',
  'struct',
  'enum',
  'union',
  'size_t',
  'ptrdiff_t',
  'int8_t',
  'int16_t',
  'int32_t',
  'int64_t',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'uint64_t',
  'string',
  'number',
  'boolean',
  'symbol',
  'bigint',
  'object',
  'unknown',
  'any',
  'never',
  'null',
  'undefined',
  'readonly',
  'keyof',
  'typeof',
  'infer',
  'std',
  'vector',
  'map',
  'set',
  'unordered_map',
  'unordered_set',
  'list',
  'deque',
  'queue',
  'stack',
  'array',
  'pair',
  'tuple',
  'optional',
  'variant',
  'expected',
  'span',
  'shared_ptr',
  'unique_ptr',
  'weak_ptr',
  'string_view',
  'function',
  'exception',
  'Array',
  'ReadonlyArray',
  'Record',
  'Map',
  'Set',
  'ReadonlyMap',
  'ReadonlySet',
  'WeakMap',
  'WeakSet',
  'Promise',
  'Partial',
  'Required',
  'Readonly',
  'Pick',
  'Omit',
  'Exclude',
  'Extract',
  'NonNullable',
  'ReturnType',
  'Parameters',
  'React',
  'FC',
  'ReactNode',
  'JSX',
]);

function stripCommentsAndStrings(source: string): string {
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/g,
    ' '
  );
}

/**
 * Extracts deduplicated referenced user type names from a type annotation or signature slice,
 * stripping comments/strings, resolving C++ `::` scopes to their rightmost segment, and
 * filtering out primitives, keywords, STL containers, and common TS built-ins.
 */
export function extractReferencedTypeNames(typeText: string): string[] {
  const stripped = stripCommentsAndStrings(typeText);
  const matches = stripped.match(
    /(?<![A-Za-z0-9_])[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*/g
  );
  if (!matches) return [];

  const seen = new Set<string>();
  const result: string[] = [];
  for (const match of matches) {
    const parts = match.split('::');
    const name = parts[parts.length - 1] ?? '';
    if (!name || IGNORED_TYPE_TOKENS.has(name)) continue;
    if (!seen.has(name)) {
      seen.add(name);
      result.push(name);
    }
  }
  return result;
}

/**
 * Extracts unique identifier tokens from a method or function body after stripping
 * block/line comments and single/double/template string literals.
 */
export function extractBodyIdentifiers(bodyText: string): string[] {
  const stripped = stripCommentsAndStrings(bodyText);
  const matches = stripped.match(/(?<![A-Za-z0-9_$])[A-Za-z_$][A-Za-z0-9_$]*/g);
  if (!matches) return [];

  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of matches) {
    if (!seen.has(token)) {
      seen.add(token);
      result.push(token);
    }
  }
  return result;
}

/**
 * Fallback extractor for file types without a registered Tree-sitter grammar.
 * Partitions non-empty content into blank-line-separated blocks so 100% of
 * changed lines remain auditable.
 */
export function extractLineFallback(
  filePath: string,
  content: string,
  side: 'old' | 'new',
  language: string
): ParseFileResult {
  const normPath = normalizePath(filePath);
  if (content.length === 0) {
    return { language, parserMode: 'line-fallback', entities: [] };
  }

  const lines = content.split(/\r?\n/);
  const entities: ExtractedEntityInternal[] = [];
  let blockStart = -1;
  let blockIndex = 0;

  const flushBlock = (endIdx: number) => {
    if (blockStart < 0) return;
    blockIndex += 1;
    const startLine = blockStart + 1;
    const endLine = endIdx + 1;
    const slice = lines.slice(blockStart, endIdx + 1).join('\n');
    const firstNonEmpty = lines[blockStart]?.trim() ?? '';
    const shortPreview = firstNonEmpty.slice(0, 48);
    const name = shortPreview ? `block #${blockIndex}: ${shortPreview}` : `block #${blockIndex}`;
    const tokens = tokenizeForSimilarity(slice);
    entities.push({
      id: `${side}:${normPath}:block#${blockIndex}:${startLine}`,
      side,
      filePath: normPath,
      language,
      kind: 'block',
      name,
      qualifiedName: `block#${blockIndex}`,
      signature: firstNonEmpty.slice(0, 80),
      signatureHash: hashSignature(firstNonEmpty),
      startLine,
      endLine,
      headerLine: startLine,
      sourceText: slice,
      normalizedTokens: tokens,
      bodyTokens: tokens,
    });
    blockStart = -1;
  };

  for (let i = 0; i < lines.length; i++) {
    const isBlank = (lines[i] ?? '').trim().length === 0;
    if (!isBlank && blockStart < 0) {
      blockStart = i;
    } else if (isBlank && blockStart >= 0) {
      flushBlock(i - 1);
    }
  }
  if (blockStart >= 0) {
    flushBlock(lines.length - 1);
  }

  return { language, parserMode: 'line-fallback', entities };
}

class ParserRegistry {
  private readonly extractors = new Map<string, LanguageExtractor>();

  register(extractor: LanguageExtractor): void {
    for (const ext of extractor.extensions) {
      this.extractors.set(ext.toLowerCase(), extractor);
    }
  }

  getExtractor(filePath: string): LanguageExtractor | undefined {
    const ext = path.extname(filePath).toLowerCase();
    return this.extractors.get(ext);
  }

  async parseFile(filePath: string, content: string, side: 'old' | 'new'): Promise<ParseFileResult> {
    const language = detectLanguage(filePath);
    const extractor = this.getExtractor(filePath);
    if (!extractor) {
      return extractLineFallback(filePath, content, side, language);
    }
    try {
      return await extractor.extract(filePath, content, side);
    } catch {
      return extractLineFallback(filePath, content, side, language);
    }
  }
}

export const parserRegistry = new ParserRegistry();

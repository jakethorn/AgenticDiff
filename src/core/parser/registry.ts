import path from 'node:path';
import type { CodeEntity } from '../types.js';

export interface ExtractedEntityInternal extends CodeEntity {
  normalizedTokens: string[];
  bodyTokens: string[];
}

export interface ParseFileResult {
  language: string;
  parserMode: 'tree-sitter' | 'line-fallback';
  entities: ExtractedEntityInternal[];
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

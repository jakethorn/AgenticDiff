import { createRequire } from 'node:module';
import path from 'node:path';
import Parser from 'web-tree-sitter';
import type { EntityKind } from '../types.js';
import {
  detectLanguage,
  hashSignature,
  normalizePath,
  parserRegistry,
  tokenizeForSimilarity,
  type ExtractedEntityInternal,
  type LanguageExtractor,
  type ParseFileResult,
} from './registry.js';
import { extractTsUmlFile } from './ts-uml.js';

const require = createRequire(import.meta.url);

let parserInitPromise: Promise<void> | null = null;
const languageCache = new Map<string, Promise<Parser.Language>>();

function resolveWasmPath(grammarFile: string): string {
  const pkgJsonPath = require.resolve('tree-sitter-wasms/package.json');
  return path.join(path.dirname(pkgJsonPath), 'out', grammarFile);
}

async function ensureParserInitialized(): Promise<void> {
  if (!parserInitPromise) {
    const wasmRuntimePath = require.resolve('web-tree-sitter/tree-sitter.wasm');
    parserInitPromise = Parser.init({
      locateFile: () => wasmRuntimePath,
    });
  }
  await parserInitPromise;
}

async function loadGrammar(language: string): Promise<Parser.Language> {
  await ensureParserInitialized();
  const grammarFile =
    language === 'tsx'
      ? 'tree-sitter-tsx.wasm'
      : language === 'typescript'
        ? 'tree-sitter-typescript.wasm'
        : 'tree-sitter-javascript.wasm';

  let cached = languageCache.get(grammarFile);
  if (!cached) {
    cached = Parser.Language.load(resolveWasmPath(grammarFile));
    languageCache.set(grammarFile, cached);
  }
  return cached;
}

function getSliceLines(lines: string[], startLine: number, endLine: number): string {
  return lines.slice(Math.max(0, startLine - 1), Math.min(lines.length, endLine)).join('\n');
}

function isPascalCase(name: string): boolean {
  return /^[A-Z][A-Za-z0-9_]*$/.test(name);
}

function unwrapFunctionInit(node: Parser.SyntaxNode | null): Parser.SyntaxNode | null {
  if (!node) return null;
  if (
    node.type === 'arrow_function' ||
    node.type === 'function_expression' ||
    node.type === 'function' ||
    node.type === 'generator_function'
  ) {
    return node;
  }
  // React.memo(...), forwardRef(...), etc.
  if (node.type === 'call_expression') {
    const args = node.childForFieldName('arguments');
    if (args) {
      for (const arg of args.namedChildren) {
        const inner = unwrapFunctionInit(arg);
        if (inner) return inner;
      }
    }
  }
  if (node.type === 'parenthesized_expression' || node.type === 'as_expression' || node.type === 'satisfies_expression') {
    return unwrapFunctionInit(node.namedChildren[0] ?? null);
  }
  return null;
}

function extractBodyText(node: Parser.SyntaxNode): string {
  const body = node.childForFieldName('body');
  if (body) return body.text;
  return node.text;
}

function extractSignature(node: Parser.SyntaxNode, fallbackFirstLine: string): { signature: string; signatureHash: string } {
  const paramsNode = node.childForFieldName('parameters') ?? node.childForFieldName('parameter');
  const returnTypeNode = node.childForFieldName('return_type');
  const typeParamsNode = node.childForFieldName('type_parameters');

  if (paramsNode) {
    const typeParams = typeParamsNode ? typeParamsNode.text : '';
    const params = paramsNode.text.replace(/\s+/g, ' ').trim();
    const ret = returnTypeNode ? returnTypeNode.text.replace(/\s+/g, ' ').trim() : '';
    const sig = `${typeParams}${params}${ret}`;
    // Normalized signature hash ignores parameter names where TS type annotations exist
    const normalizedForHash = params
      .replace(/\s+/g, ' ')
      .trim() + ret;
    return {
      signature: sig.slice(0, 140),
      signatureHash: hashSignature(normalizedForHash),
    };
  }

  const trimmed = fallbackFirstLine.trim().slice(0, 140);
  return {
    signature: trimmed,
    signatureHash: hashSignature(trimmed),
  };
}

interface RawExtractedItem {
  kind: EntityKind;
  name: string;
  qualifiedName: string;
  signature: string;
  signatureHash: string;
  startLine: number;
  endLine: number;
  headerLine: number;
  bodyText: string;
  parentQualifiedName?: string;
  exported?: boolean;
}

function collectPendingComments(
  comments: Parser.SyntaxNode[],
  targetStartRow: number
): { startRow: number; remaining: Parser.SyntaxNode[] } {
  if (comments.length === 0) {
    return { startRow: targetStartRow, remaining: [] };
  }
  // Attach contiguous leading comments (adjacent or within 1 blank line for JSDoc)
  let attachFrom = comments.length;
  let cursorRow = targetStartRow;
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i]!;
    const gap = cursorRow - c.endPosition.row;
    const isJsDoc = c.text.startsWith('/**');
    if (gap <= 1 || (gap <= 2 && isJsDoc)) {
      attachFrom = i;
      cursorRow = c.startPosition.row;
    } else {
      break;
    }
  }
  if (attachFrom < comments.length) {
    return {
      startRow: comments[attachFrom]!.startPosition.row,
      remaining: comments.slice(0, attachFrom),
    };
  }
  return { startRow: targetStartRow, remaining: comments };
}

function classifyTopLevelDeclaration(
  decl: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  exported: boolean,
  language: string,
  lines: string[],
  startLine: number,
  items: RawExtractedItem[]
): boolean {
  const headerLine = outerNode.startPosition.row + 1;
  const endLine = outerNode.endPosition.row + 1;
  const firstLine = lines[headerLine - 1] ?? '';
  const isJsxLang = language === 'tsx' || language === 'jsx';

  switch (decl.type) {
    case 'function_declaration':
    case 'generator_function_declaration':
    case 'function_signature': {
      const nameNode = decl.childForFieldName('name');
      const name = nameNode?.text ?? 'anonymous';
      const kind: EntityKind = isJsxLang && isPascalCase(name) ? 'component' : 'function';
      const { signature, signatureHash } = extractSignature(decl, firstLine);
      items.push({
        kind,
        name,
        qualifiedName: name,
        signature: `${name}${signature.startsWith('(') || signature.startsWith('<') ? signature : ''}` || signature,
        signatureHash,
        startLine,
        endLine,
        headerLine,
        bodyText: extractBodyText(decl),
        exported,
      });
      return true;
    }

    case 'class_declaration':
    case 'abstract_class_declaration': {
      const nameNode = decl.childForFieldName('name');
      const className = nameNode?.text ?? 'AnonymousClass';
      const bodyNode = decl.childForFieldName('body');
      const memberNodes = bodyNode ? bodyNode.namedChildren : [];

      const methodIndices: number[] = [];
      for (let i = 0; i < memberNodes.length; i++) {
        const m = memberNodes[i]!;
        if (
          m.type === 'method_definition' ||
          m.type === 'abstract_method_signature' ||
          m.type === 'method_signature'
        ) {
          methodIndices.push(i);
        } else if (m.type === 'public_field_definition' || m.type === 'field_definition') {
          const val = m.childForFieldName('value');
          if (unwrapFunctionInit(val)) {
            methodIndices.push(i);
          }
        }
      }

      const classLineSpan = endLine - startLine + 1;
      const shouldSplitClass = methodIndices.length >= 2 || (methodIndices.length === 1 && classLineSpan > 22);

      if (!shouldSplitClass) {
        items.push({
          kind: 'class',
          name: className,
          qualifiedName: className,
          signature: firstLine.trim().slice(0, 140),
          signatureHash: hashSignature(`class:${className}`),
          startLine,
          endLine,
          headerLine,
          bodyText: bodyNode?.text ?? decl.text,
          exported,
        });
        return true;
      }

      // Disjoint partition of class: header + leading fields, each method, interstitial fields
      let pendingComments: Parser.SyntaxNode[] = [];
      let pendingFieldNodes: Parser.SyntaxNode[] = [];
      let fieldGroupCounter = 0;
      let headerEmitted = false;

      const flushHeaderOrFields = (upToLineBefore: number) => {
        if (!headerEmitted) {
          const headerEnd =
            pendingFieldNodes.length > 0
              ? pendingFieldNodes[pendingFieldNodes.length - 1]!.endPosition.row + 1
              : Math.max(headerLine, upToLineBefore);
          const clampedEnd = Math.min(headerEnd, upToLineBefore);
          if (clampedEnd >= startLine) {
            const headerSlice = getSliceLines(lines, startLine, clampedEnd);
            items.push({
              kind: 'class',
              name: `${className} (header & fields)`,
              qualifiedName: `${className}.__header__`,
              signature: firstLine.trim().slice(0, 140),
              signatureHash: hashSignature(`class-header:${className}`),
              startLine,
              endLine: clampedEnd,
              headerLine,
              bodyText: headerSlice,
              parentQualifiedName: className,
              exported,
            });
          }
          headerEmitted = true;
          pendingFieldNodes = [];
          return;
        }
        if (pendingFieldNodes.length > 0) {
          fieldGroupCounter += 1;
          const fStart = pendingFieldNodes[0]!.startPosition.row + 1;
          const fEnd = pendingFieldNodes[pendingFieldNodes.length - 1]!.endPosition.row + 1;
          items.push({
            kind: 'variable',
            name: `${className} fields #${fieldGroupCounter}`,
            qualifiedName: `${className}.__fields__#${fieldGroupCounter}`,
            signature: (lines[fStart - 1] ?? '').trim().slice(0, 120),
            signatureHash: hashSignature(`fields:${className}:${fieldGroupCounter}`),
            startLine: fStart,
            endLine: fEnd,
            headerLine: fStart,
            bodyText: getSliceLines(lines, fStart, fEnd),
            parentQualifiedName: className,
          });
          pendingFieldNodes = [];
        }
      };

      const methodIndexSet = new Set(methodIndices);

      for (let i = 0; i < memberNodes.length; i++) {
        const member = memberNodes[i]!;
        if (member.type === 'comment') {
          pendingComments.push(member);
          continue;
        }

        if (methodIndexSet.has(i)) {
          const { startRow: methodStartRow, remaining } = collectPendingComments(
            pendingComments,
            member.startPosition.row
          );
          if (remaining.length > 0) {
            pendingFieldNodes.push(...remaining);
          }
          pendingComments = [];

          const methodStartLine = methodStartRow + 1;
          flushHeaderOrFields(methodStartLine - 1);

          const mHeaderLine = member.startPosition.row + 1;
          const mEndLine = member.endPosition.row + 1;
          const propName = member.childForFieldName('name')?.text ?? 'anonymousMethod';
          const fnNode =
            member.type === 'public_field_definition' || member.type === 'field_definition'
              ? unwrapFunctionInit(member.childForFieldName('value')) ?? member
              : member;
          const { signature, signatureHash } = extractSignature(fnNode, lines[mHeaderLine - 1] ?? '');

          items.push({
            kind: 'method',
            name: propName,
            qualifiedName: `${className}.${propName}`,
            signature: `${className}.${propName}${signature.startsWith('(') || signature.startsWith('<') ? signature : ''}`,
            signatureHash,
            startLine: methodStartLine,
            endLine: mEndLine,
            headerLine: mHeaderLine,
            bodyText: extractBodyText(fnNode),
            parentQualifiedName: className,
          });
        } else {
          if (pendingComments.length > 0) {
            pendingFieldNodes.push(...pendingComments);
            pendingComments = [];
          }
          pendingFieldNodes.push(member);
        }
      }

      if (pendingComments.length > 0) {
        pendingFieldNodes.push(...pendingComments);
      }
      flushHeaderOrFields(endLine);
      return true;
    }

    case 'interface_declaration': {
      const name = decl.childForFieldName('name')?.text ?? 'AnonymousInterface';
      items.push({
        kind: 'interface',
        name,
        qualifiedName: name,
        signature: firstLine.trim().slice(0, 140),
        signatureHash: hashSignature(`interface:${name}`),
        startLine,
        endLine,
        headerLine,
        bodyText: decl.childForFieldName('body')?.text ?? decl.text,
        exported,
      });
      return true;
    }

    case 'type_alias_declaration': {
      const name = decl.childForFieldName('name')?.text ?? 'AnonymousType';
      items.push({
        kind: 'type',
        name,
        qualifiedName: name,
        signature: firstLine.trim().slice(0, 140),
        signatureHash: hashSignature(`type:${name}`),
        startLine,
        endLine,
        headerLine,
        bodyText: decl.childForFieldName('value')?.text ?? decl.text,
        exported,
      });
      return true;
    }

    case 'enum_declaration': {
      const name = decl.childForFieldName('name')?.text ?? 'AnonymousEnum';
      items.push({
        kind: 'enum',
        name,
        qualifiedName: name,
        signature: firstLine.trim().slice(0, 140),
        signatureHash: hashSignature(`enum:${name}`),
        startLine,
        endLine,
        headerLine,
        bodyText: decl.childForFieldName('body')?.text ?? decl.text,
        exported,
      });
      return true;
    }

    case 'internal_module':
    case 'module': {
      const name = decl.childForFieldName('name')?.text ?? 'AnonymousNamespace';
      items.push({
        kind: 'namespace',
        name,
        qualifiedName: name,
        signature: firstLine.trim().slice(0, 140),
        signatureHash: hashSignature(`namespace:${name}`),
        startLine,
        endLine,
        headerLine,
        bodyText: decl.childForFieldName('body')?.text ?? decl.text,
        exported,
      });
      return true;
    }

    case 'lexical_declaration':
    case 'variable_declaration': {
      const declarators = decl.namedChildren.filter((c) => c.type === 'variable_declarator');
      if (declarators.length === 1) {
        const d = declarators[0]!;
        const nameNode = d.childForFieldName('name');
        const valueNode = d.childForFieldName('value');
        const name = nameNode?.text ?? 'anonymous';
        const fnNode = unwrapFunctionInit(valueNode);

        if (fnNode) {
          const kind: EntityKind = isJsxLang && isPascalCase(name) ? 'component' : 'function';
          const { signature, signatureHash } = extractSignature(fnNode, firstLine);
          items.push({
            kind,
            name,
            qualifiedName: name,
            signature: `${name}${signature.startsWith('(') || signature.startsWith('<') ? signature : ''}`,
            signatureHash,
            startLine,
            endLine,
            headerLine,
            bodyText: extractBodyText(fnNode),
            exported,
          });
          return true;
        }

        items.push({
          kind: 'variable',
          name,
          qualifiedName: name,
          signature: firstLine.trim().slice(0, 140),
          signatureHash: hashSignature(`var:${name}`),
          startLine,
          endLine,
          headerLine,
          bodyText: valueNode?.text ?? decl.text,
          exported,
        });
        return true;
      }

      const names = declarators.map((d) => d.childForFieldName('name')?.text ?? '_').join(', ');
      items.push({
        kind: 'variable',
        name: names || 'variables',
        qualifiedName: names || `var@${headerLine}`,
        signature: firstLine.trim().slice(0, 140),
        signatureHash: hashSignature(`vars:${names}`),
        startLine,
        endLine,
        headerLine,
        bodyText: decl.text,
        exported,
      });
      return true;
    }

    default:
      return false;
  }
}

export class TypeScriptJsExtractor implements LanguageExtractor {
  readonly id = 'tree-sitter-ts-js';
  readonly languages = ['typescript', 'tsx', 'javascript', 'jsx'];
  readonly extensions = ['.ts', '.mts', '.cts', '.tsx', '.js', '.mjs', '.cjs', '.jsx'];

  async extract(filePath: string, content: string, side: 'old' | 'new'): Promise<ParseFileResult> {
    const normPath = normalizePath(filePath);
    const language = detectLanguage(normPath);

    if (content.trim().length === 0) {
      return {
        language,
        parserMode: 'tree-sitter',
        entities: [],
        umlFile: {
          filePath: normPath,
          language,
          types: [],
          outOfLineMethods: [],
          topLevelFunctions: [],
          imports: [],
        },
      };
    }

    const grammar = await loadGrammar(language);
    const parser = new Parser();
    parser.setLanguage(grammar);

    const tree = parser.parse(content);
    const lines = content.split(/\r?\n/);
    const children = tree.rootNode.namedChildren;

    const rawItems: RawExtractedItem[] = [];
    let pendingComments: Parser.SyntaxNode[] = [];
    let pendingImports: Parser.SyntaxNode[] = [];
    let pendingReExports: Parser.SyntaxNode[] = [];
    let pendingLoose: Parser.SyntaxNode[] = [];
    let importGroupCount = 0;
    let exportGroupCount = 0;
    let looseBlockCount = 0;

    const flushImports = () => {
      if (pendingImports.length === 0) return;
      importGroupCount += 1;
      const startLine = pendingImports[0]!.startPosition.row + 1;
      const endLine = pendingImports[pendingImports.length - 1]!.endPosition.row + 1;
      const slice = getSliceLines(lines, startLine, endLine);
      rawItems.push({
        kind: 'import_group',
        name: importGroupCount === 1 ? 'imports' : `imports #${importGroupCount}`,
        qualifiedName: importGroupCount === 1 ? 'imports' : `imports#${importGroupCount}`,
        signature: `${pendingImports.length} import${pendingImports.length === 1 ? '' : 's'}`,
        signatureHash: hashSignature(`imports:${importGroupCount}`),
        startLine,
        endLine,
        headerLine: startLine,
        bodyText: slice,
      });
      pendingImports = [];
    };

    const flushReExports = () => {
      if (pendingReExports.length === 0) return;
      exportGroupCount += 1;
      const startLine = pendingReExports[0]!.startPosition.row + 1;
      const endLine = pendingReExports[pendingReExports.length - 1]!.endPosition.row + 1;
      const slice = getSliceLines(lines, startLine, endLine);
      rawItems.push({
        kind: 'export_group',
        name: exportGroupCount === 1 ? 'exports' : `exports #${exportGroupCount}`,
        qualifiedName: exportGroupCount === 1 ? 'exports' : `exports#${exportGroupCount}`,
        signature: `${pendingReExports.length} export${pendingReExports.length === 1 ? '' : 's'}`,
        signatureHash: hashSignature(`exports:${exportGroupCount}`),
        startLine,
        endLine,
        headerLine: startLine,
        bodyText: slice,
        exported: true,
      });
      pendingReExports = [];
    };

    const flushLoose = () => {
      if (pendingLoose.length === 0) return;
      looseBlockCount += 1;
      const startLine = pendingLoose[0]!.startPosition.row + 1;
      const endLine = pendingLoose[pendingLoose.length - 1]!.endPosition.row + 1;
      const slice = getSliceLines(lines, startLine, endLine);
      const firstNonEmpty = (lines[startLine - 1] ?? '').trim();
      rawItems.push({
        kind: 'block',
        name: `top-level block #${looseBlockCount}`,
        qualifiedName: `block#${looseBlockCount}`,
        signature: firstNonEmpty.slice(0, 120),
        signatureHash: hashSignature(firstNonEmpty),
        startLine,
        endLine,
        headerLine: startLine,
        bodyText: slice,
      });
      pendingLoose = [];
    };

    for (const child of children) {
      if (child.type === 'comment') {
        pendingComments.push(child);
        continue;
      }

      if (child.type === 'import_statement') {
        flushReExports();
        flushLoose();
        if (pendingComments.length > 0) {
          const { startRow, remaining } = collectPendingComments(pendingComments, child.startPosition.row);
          if (remaining.length > 0) {
            pendingLoose.push(...remaining);
            flushLoose();
          }
          if (startRow < child.startPosition.row) {
            const attached = pendingComments.slice(remaining.length);
            pendingImports.push(...attached);
          }
          pendingComments = [];
        }
        pendingImports.push(child);
        continue;
      }

      flushImports();

      if (child.type === 'export_statement') {
        const decl = child.childForFieldName('declaration');
        const value = child.childForFieldName('value');

        if (decl) {
          flushReExports();
          flushLoose();
          const { startRow, remaining } = collectPendingComments(pendingComments, child.startPosition.row);
          if (remaining.length > 0) {
            pendingLoose.push(...remaining);
            flushLoose();
          }
          pendingComments = [];

          const handled = classifyTopLevelDeclaration(
            decl,
            child,
            true,
            language,
            lines,
            startRow + 1,
            rawItems
          );
          if (!handled) {
            pendingLoose.push(child);
          }
          continue;
        }

        if (value) {
          // `export default ...`
          flushReExports();
          flushLoose();
          const { startRow, remaining } = collectPendingComments(pendingComments, child.startPosition.row);
          if (remaining.length > 0) {
            pendingLoose.push(...remaining);
            flushLoose();
          }
          pendingComments = [];

          const fnNode = unwrapFunctionInit(value);
          const headerLine = child.startPosition.row + 1;
          const endLine = child.endPosition.row + 1;
          const firstLine = lines[headerLine - 1] ?? '';

          if (fnNode) {
            const { signature, signatureHash } = extractSignature(fnNode, firstLine);
            rawItems.push({
              kind: 'function',
              name: 'default',
              qualifiedName: 'default',
              signature: `export default ${signature}`,
              signatureHash,
              startLine: startRow + 1,
              endLine,
              headerLine,
              bodyText: extractBodyText(fnNode),
              exported: true,
            });
          } else {
            rawItems.push({
              kind: 'variable',
              name: 'default',
              qualifiedName: 'default',
              signature: firstLine.trim().slice(0, 140),
              signatureHash: hashSignature('export-default'),
              startLine: startRow + 1,
              endLine,
              headerLine,
              bodyText: value.text,
              exported: true,
            });
          }
          continue;
        }

        // Re-export statement like `export { a, b } from './mod'`
        flushLoose();
        if (pendingComments.length > 0) {
          pendingReExports.push(...pendingComments);
          pendingComments = [];
        }
        pendingReExports.push(child);
        continue;
      }

      flushReExports();

      // Check top-level named declarations
      const { startRow, remaining } = collectPendingComments(pendingComments, child.startPosition.row);
      const beforeCount = rawItems.length;
      const tempItems: RawExtractedItem[] = [];
      const handled = classifyTopLevelDeclaration(
        child,
        child,
        false,
        language,
        lines,
        startRow + 1,
        tempItems
      );

      if (handled && tempItems.length > 0) {
        if (remaining.length > 0) {
          pendingLoose.push(...remaining);
        }
        flushLoose();
        pendingComments = [];
        rawItems.push(...tempItems);
        void beforeCount;
      } else {
        if (pendingComments.length > 0) {
          pendingLoose.push(...pendingComments);
          pendingComments = [];
        }
        pendingLoose.push(child);
      }
    }

    flushImports();
    flushReExports();
    if (pendingComments.length > 0) {
      pendingLoose.push(...pendingComments);
    }
    flushLoose();

    // Build final entities with unique deterministic IDs and similarity tokens
    const qualifiedCount = new Map<string, number>();
    const entities: ExtractedEntityInternal[] = rawItems.map((item) => {
      const seen = (qualifiedCount.get(item.qualifiedName) ?? 0) + 1;
      qualifiedCount.set(item.qualifiedName, seen);
      const suffix = seen > 1 ? `#${seen}` : '';
      const sourceText = getSliceLines(lines, item.startLine, item.endLine);

      return {
        id: `${side}:${normPath}:${item.qualifiedName}${suffix}:${item.startLine}`,
        side,
        filePath: normPath,
        language,
        kind: item.kind,
        name: item.name,
        qualifiedName: seen > 1 ? `${item.qualifiedName}${suffix}` : item.qualifiedName,
        signature: item.signature,
        signatureHash: item.signatureHash,
        startLine: item.startLine,
        endLine: item.endLine,
        headerLine: item.headerLine,
        sourceText,
        parentQualifiedName: item.parentQualifiedName,
        exported: item.exported,
        normalizedTokens: tokenizeForSimilarity(sourceText),
        bodyTokens: tokenizeForSimilarity(item.bodyText),
      };
    });

    const umlFile = extractTsUmlFile(tree.rootNode, normPath, language, lines);

    tree.delete();
    parser.delete();

    return {
      language,
      parserMode: 'tree-sitter',
      entities,
      umlFile,
    };
  }
}

export const tsJsExtractor = new TypeScriptJsExtractor();
parserRegistry.register(tsJsExtractor);

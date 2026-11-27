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
import { extractCppUmlFile } from './cpp-uml.js';

const require = createRequire(import.meta.url);

let parserInitPromise: Promise<void> | null = null;
const cppLanguageCache = new Map<string, Promise<Parser.Language>>();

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

async function loadCppGrammar(ext: string): Promise<Parser.Language> {
  await ensureParserInitialized();
  // Use C grammar strictly for .c files; use C++ grammar for .cpp/.cc/.cxx/.hpp/.hh/.hxx/.h
  // (since C++ headers are commonly named .h and tree-sitter-cpp parses C headers cleanly too)
  const grammarFile = ext === '.c' ? 'tree-sitter-c.wasm' : 'tree-sitter-cpp.wasm';
  let cached = cppLanguageCache.get(grammarFile);
  if (!cached) {
    cached = Parser.Language.load(resolveWasmPath(grammarFile));
    cppLanguageCache.set(grammarFile, cached);
  }
  return cached;
}

/**
 * Computes 1-based inclusive endLine, handling tree-sitter C/C++ preprocessor nodes
 * whose endPosition lands on column 0 of the following line due to trailing newline.
 */
function nodeEndLine(node: Parser.SyntaxNode): number {
  if (node.endPosition.column === 0 && node.endPosition.row > node.startPosition.row) {
    return node.endPosition.row;
  }
  return node.endPosition.row + 1;
}

function getSliceLines(lines: string[], startLine: number, endLine: number): string {
  return lines.slice(Math.max(0, startLine - 1), Math.min(lines.length, endLine)).join('\n');
}

function collectPendingComments(
  comments: Parser.SyntaxNode[],
  targetStartRow: number
): { startRow: number; remaining: Parser.SyntaxNode[] } {
  if (comments.length === 0) {
    return { startRow: targetStartRow, remaining: [] };
  }
  let attachFrom = comments.length;
  let cursorRow = targetStartRow;
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i]!;
    const cEndRow =
      c.endPosition.column === 0 && c.endPosition.row > c.startPosition.row
        ? c.endPosition.row - 1
        : c.endPosition.row;
    const gap = cursorRow - cEndRow;
    const isDoc = c.text.startsWith('/**') || c.text.startsWith('///');
    if (gap <= 1 || (gap <= 2 && isDoc)) {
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

/**
 * Finds the deepest `function_declarator` inside a declaration or function_definition
 * (unwrapping pointer_declarator / reference_declarator / parenthesized_declarator).
 */
function findFunctionDeclarator(node: Parser.SyntaxNode | null): Parser.SyntaxNode | null {
  if (!node) return null;
  if (node.type === 'function_declarator') return node;
  const declField = node.childForFieldName('declarator');
  if (declField) {
    const found = findFunctionDeclarator(declField);
    if (found) return found;
  }
  for (const child of node.namedChildren) {
    if (
      child.type === 'function_declarator' ||
      child.type === 'pointer_declarator' ||
      child.type === 'reference_declarator' ||
      child.type === 'parenthesized_declarator'
    ) {
      const found = findFunctionDeclarator(child);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Strips template arguments (e.g. `PacketBuffer<T>::push` -> `PacketBuffer::push`)
 * and normalizes whitespace around `::`.
 */
function normalizeCppQualifiedName(rawName: string): string {
  return rawName
    .replace(/<[^<>]*>/g, '')
    .replace(/\s*::\s*/g, '::')
    .replace(/^::/, '')
    .trim();
}

/**
 * Normalizes a C/C++ parameter declaration into its canonical type signature by
 * stripping the parameter variable name while preserving qualifiers, pointers, and refs.
 * This ensures `void push(const std::string& val)` in `.hpp` and
 * `void Buffer::push(const std::string& v)` in `.cpp` produce the exact same hash,
 * while distinguishing overloads `push(int)` vs `push(const std::string&)`.
 */
function normalizeParameterType(paramNode: Parser.SyntaxNode): string {
  if (paramNode.type === 'variadic_parameter_declaration' || paramNode.text.trim() === '...') {
    return '...';
  }

  let text = paramNode.text;
  // Drop default value (`= ...`) if present
  const defaultVal = paramNode.childForFieldName('default_value');
  if (defaultVal) {
    const idx = text.lastIndexOf('=');
    if (idx >= 0) text = text.slice(0, idx);
  }

  // Find parameter identifier inside declarator and strip ONLY the variable identifier
  const declarator = paramNode.childForFieldName('declarator');
  if (declarator) {
    const findIdent = (n: Parser.SyntaxNode): Parser.SyntaxNode | null => {
      if (n.type === 'identifier') return n;
      for (const c of n.namedChildren) {
        const res = findIdent(c);
        if (res) return res;
      }
      return null;
    };
    const ident = findIdent(declarator);
    if (ident) {
      const relStart = ident.startIndex - paramNode.startIndex;
      const relEnd = ident.endIndex - paramNode.startIndex;
      if (relStart >= 0 && relEnd <= text.length) {
        text = text.slice(0, relStart) + text.slice(relEnd);
      }
    }
  }

  return text
    .replace(/\s+/g, ' ')
    .replace(/\s*([*&])\s*/g, '$1')
    .replace(/\s*::\s*/g, '::')
    .trim();
}

function extractCppFunctionSignature(funcDecl: Parser.SyntaxNode): {
  rawName: string;
  shortName: string;
  paramTypes: string;
  qualifiers: string;
  signature: string;
  signatureHash: string;
} {
  const nameNode = funcDecl.childForFieldName('declarator');
  const rawName = normalizeCppQualifiedName(nameNode?.text ?? 'anonymous');
  const parts = rawName.split('::');
  const shortName = parts[parts.length - 1] ?? rawName;

  const paramsNode = funcDecl.childForFieldName('parameters');
  const normalizedParams: string[] = [];
  if (paramsNode) {
    for (const p of paramsNode.namedChildren) {
      if (
        p.type === 'parameter_declaration' ||
        p.type === 'optional_parameter_declaration' ||
        p.type === 'variadic_parameter_declaration'
      ) {
        normalizedParams.push(normalizeParameterType(p));
      }
    }
  }

  // Collect trailing qualifiers (const, noexcept, override, final, ref-qualifiers)
  const qualifierTokens: string[] = [];
  for (const child of funcDecl.namedChildren) {
    if (child.type === 'type_qualifier' || child.type === 'noexcept') {
      qualifierTokens.push(child.text.replace(/\s+/g, ' ').trim());
    }
  }

  const paramTypes = `(${normalizedParams.join(', ')})`;
  const qualifiers = qualifierTokens.length > 0 ? ` ${qualifierTokens.join(' ')}` : '';
  const canonicalSig = `${paramTypes}${qualifiers}`;

  return {
    rawName,
    shortName,
    paramTypes,
    qualifiers,
    signature: `${rawName}${canonicalSig}`.slice(0, 150),
    signatureHash: hashSignature(canonicalSig),
  };
}

function joinScope(scope: string[], name: string): string {
  const cleanName = normalizeCppQualifiedName(name);
  if (scope.length === 0) return cleanName;
  const prefix = scope.join('::');
  if (cleanName.startsWith(`${prefix}::`)) return cleanName;
  return `${prefix}::${cleanName}`;
}

function isHeaderIncludeGuard(node: Parser.SyntaxNode, totalLines: number): boolean {
  if (node.type !== 'preproc_ifdef') return false;
  const firstLine = node.text.split(/\r?\n/, 1)[0]?.trim() ?? '';
  if (!firstLine.startsWith('#ifndef')) return false;

  const startLine = node.startPosition.row + 1;
  const endLine = nodeEndLine(node);
  const span = endLine - startLine + 1;
  if (span < 6 || span / Math.max(1, totalLines) < 0.6) return false;

  const guardIdent = node.childForFieldName('name')?.text;
  if (!guardIdent) return false;

  // Look for matching `#define GUARD_NAME` right near the top of the ifndef block
  const hasMatchingDefine = node.namedChildren.some(
    (c) => c.type === 'preproc_def' && c.childForFieldName('name')?.text === guardIdent
  );
  return hasMatchingDefine;
}

interface RawCppItem {
  kind: EntityKind;
  name: string;
  baseQualifiedName: string;
  signature: string;
  signatureHash: string;
  paramTypes?: string;
  startLine: number;
  endLine: number;
  headerLine: number;
  bodyText: string;
  parentQualifiedName?: string;
}

function extractClassOrStruct(
  specNode: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  scope: string[],
  lines: string[],
  startLine: number,
  items: RawCppItem[]
): void {
  const isStruct = specNode.type === 'struct_specifier';
  const kind: EntityKind = isStruct ? 'struct' : 'class';
  const nameNode = specNode.childForFieldName('name');
  const typeName = nameNode?.text ?? (isStruct ? 'AnonymousStruct' : 'AnonymousClass');
  const qualifiedClass = joinScope(scope, typeName);
  const headerLine = outerNode.startPosition.row + 1;
  const endLine = nodeEndLine(outerNode);
  const firstLine = (lines[headerLine - 1] ?? '').trim();
  const bodyNode = specNode.childForFieldName('body');

  if (!bodyNode) {
    // Forward declaration like `class Foo;`
    items.push({
      kind,
      name: typeName,
      baseQualifiedName: qualifiedClass,
      signature: firstLine.slice(0, 140),
      signatureHash: hashSignature(`${kind}-fwd:${qualifiedClass}`),
      startLine,
      endLine,
      headerLine,
      bodyText: outerNode.text,
    });
    return;
  }

  const members = bodyNode.namedChildren;
  const methodIndices: number[] = [];

  for (let i = 0; i < members.length; i++) {
    const m = members[i]!;
    const unwrapped = m.type === 'template_declaration' ? (m.namedChildren[m.namedChildren.length - 1] ?? m) : m;
    if (
      unwrapped.type === 'function_definition' ||
      ((unwrapped.type === 'declaration' || unwrapped.type === 'field_declaration') &&
        findFunctionDeclarator(unwrapped) !== null)
    ) {
      methodIndices.push(i);
    }
  }

  const span = endLine - startLine + 1;
  const shouldSplit = methodIndices.length >= 2 || (methodIndices.length === 1 && span > 20);

  if (!shouldSplit) {
    items.push({
      kind,
      name: typeName,
      baseQualifiedName: qualifiedClass,
      signature: firstLine.slice(0, 140),
      signatureHash: hashSignature(`${kind}:${qualifiedClass}`),
      startLine,
      endLine,
      headerLine,
      bodyText: bodyNode.text,
    });
    return;
  }

  const methodIndexSet = new Set(methodIndices);
  let pendingComments: Parser.SyntaxNode[] = [];
  let pendingFields: Parser.SyntaxNode[] = [];
  let fieldGroupIdx = 0;
  let headerEmitted = false;

  const flushHeaderOrFields = (upToLineBefore: number) => {
    if (!headerEmitted) {
      const lastFieldEnd =
        pendingFields.length > 0
          ? nodeEndLine(pendingFields[pendingFields.length - 1]!)
          : Math.max(headerLine, upToLineBefore);
      const clampedEnd = Math.min(lastFieldEnd, upToLineBefore);
      if (clampedEnd >= startLine) {
        items.push({
          kind,
          name: `${typeName} (header & fields)`,
          baseQualifiedName: `${qualifiedClass}::__header__`,
          signature: firstLine.slice(0, 140),
          signatureHash: hashSignature(`${kind}-header:${qualifiedClass}`),
          startLine,
          endLine: clampedEnd,
          headerLine,
          bodyText: getSliceLines(lines, startLine, clampedEnd),
          parentQualifiedName: qualifiedClass,
        });
      }
      headerEmitted = true;
      pendingFields = [];
      return;
    }

    if (pendingFields.length > 0) {
      fieldGroupIdx += 1;
      const fStart = pendingFields[0]!.startPosition.row + 1;
      const fEnd = nodeEndLine(pendingFields[pendingFields.length - 1]!);
      items.push({
        kind: 'variable',
        name: `${typeName} fields #${fieldGroupIdx}`,
        baseQualifiedName: `${qualifiedClass}::__fields__#${fieldGroupIdx}`,
        signature: (lines[fStart - 1] ?? '').trim().slice(0, 120),
        signatureHash: hashSignature(`fields:${qualifiedClass}:${fieldGroupIdx}`),
        startLine: fStart,
        endLine: fEnd,
        headerLine: fStart,
        bodyText: getSliceLines(lines, fStart, fEnd),
        parentQualifiedName: qualifiedClass,
      });
      pendingFields = [];
    }
  };

  for (let i = 0; i < members.length; i++) {
    const member = members[i]!;
    if (member.type === 'comment') {
      pendingComments.push(member);
      continue;
    }

    if (methodIndexSet.has(i)) {
      const { startRow, remaining } = collectPendingComments(pendingComments, member.startPosition.row);
      if (remaining.length > 0) pendingFields.push(...remaining);
      pendingComments = [];

      const mStartLine = startRow + 1;
      flushHeaderOrFields(mStartLine - 1);

      const mHeaderLine = member.startPosition.row + 1;
      const mEndLine = nodeEndLine(member);
      const inner =
        member.type === 'template_declaration'
          ? (member.namedChildren[member.namedChildren.length - 1] ?? member)
          : member;
      const fnDecl = findFunctionDeclarator(inner);

      if (fnDecl) {
        const sig = extractCppFunctionSignature(fnDecl);
        const qualifiedMethod = joinScope([...scope, typeName], sig.shortName);
        const bodyChild = inner.childForFieldName('body');
        items.push({
          kind: 'method',
          name: sig.shortName,
          baseQualifiedName: qualifiedMethod,
          signature: `${qualifiedMethod}${sig.paramTypes}${sig.qualifiers}`.slice(0, 150),
          signatureHash: sig.signatureHash,
          paramTypes: sig.paramTypes,
          startLine: mStartLine,
          endLine: mEndLine,
          headerLine: mHeaderLine,
          bodyText: bodyChild?.text ?? member.text,
          parentQualifiedName: qualifiedClass,
        });
      }
    } else {
      if (pendingComments.length > 0) {
        pendingFields.push(...pendingComments);
        pendingComments = [];
      }
      pendingFields.push(member);
    }
  }

  if (pendingComments.length > 0) pendingFields.push(...pendingComments);
  flushHeaderOrFields(endLine);
}

function processNodeList(
  nodes: Parser.SyntaxNode[],
  scope: string[],
  lines: string[],
  items: RawCppItem[],
  counters: { includeGroups: number; blocks: number; preprocBlocks: number }
): void {
  let pendingComments: Parser.SyntaxNode[] = [];
  let pendingIncludes: Parser.SyntaxNode[] = [];
  let pendingLoose: Parser.SyntaxNode[] = [];

  const flushIncludes = () => {
    if (pendingIncludes.length === 0) return;
    counters.includeGroups += 1;
    const startLine = pendingIncludes[0]!.startPosition.row + 1;
    const endLine = nodeEndLine(pendingIncludes[pendingIncludes.length - 1]!);
    const slice = getSliceLines(lines, startLine, endLine);
    const name = counters.includeGroups === 1 ? 'includes' : `includes #${counters.includeGroups}`;
    items.push({
      kind: 'import_group',
      name,
      baseQualifiedName: counters.includeGroups === 1 ? 'includes' : `includes#${counters.includeGroups}`,
      signature: `${pendingIncludes.length} #include${pendingIncludes.length === 1 ? '' : 's'}`,
      signatureHash: hashSignature(`includes:${counters.includeGroups}`),
      startLine,
      endLine,
      headerLine: startLine,
      bodyText: slice,
    });
    pendingIncludes = [];
  };

  const flushLoose = () => {
    if (pendingLoose.length === 0) return;
    counters.blocks += 1;
    const startLine = pendingLoose[0]!.startPosition.row + 1;
    const endLine = nodeEndLine(pendingLoose[pendingLoose.length - 1]!);
    const slice = getSliceLines(lines, startLine, endLine);
    const firstNonEmpty = (lines[startLine - 1] ?? '').trim();
    items.push({
      kind: 'block',
      name: `top-level block #${counters.blocks}`,
      baseQualifiedName: `block#${counters.blocks}`,
      signature: firstNonEmpty.slice(0, 120),
      signatureHash: hashSignature(firstNonEmpty),
      startLine,
      endLine,
      headerLine: startLine,
      bodyText: slice,
    });
    pendingLoose = [];
  };

  for (const child of nodes) {
    if (child.type === 'comment') {
      pendingComments.push(child);
      continue;
    }

    if (child.type === 'preproc_include') {
      flushLoose();
      if (pendingComments.length > 0) {
        const { startRow, remaining } = collectPendingComments(pendingComments, child.startPosition.row);
        if (remaining.length > 0) {
          pendingLoose.push(...remaining);
          flushLoose();
        }
        if (startRow < child.startPosition.row) {
          pendingIncludes.push(...pendingComments.slice(remaining.length));
        }
        pendingComments = [];
      }
      pendingIncludes.push(child);
      continue;
    }

    flushIncludes();

    // Unwrap header include guard (`#ifndef FOO_H` wrapping most of the header file)
    if (scope.length === 0 && isHeaderIncludeGuard(child, lines.length)) {
      flushLoose();
      pendingComments = [];
      const guardName = child.childForFieldName('name')?.text ?? 'HEADER_GUARD';
      const innerNodes = child.namedChildren.filter(
        (c) =>
          c.type !== 'identifier' &&
          !(c.type === 'preproc_def' && c.childForFieldName('name')?.text === guardName)
      );
      processNodeList(innerNodes, scope, lines, items, counters);
      continue;
    }

    // Namespace: recurse with updated scope so inner functions/classes get crisp cards
    if (child.type === 'namespace_definition') {
      flushLoose();
      pendingComments = [];
      const nameNode = child.childForFieldName('name');
      const nsParts = nameNode
        ? nameNode.text
            .split('::')
            .map((s) => s.trim())
            .filter(Boolean)
        : ['(anonymous)'];
      const bodyNode = child.childForFieldName('body');
      if (bodyNode) {
        processNodeList(bodyNode.namedChildren, [...scope, ...nsParts], lines, items, counters);
      }
      continue;
    }

    // Preprocessor macros (#define)
    if (child.type === 'preproc_def' || child.type === 'preproc_function_def') {
      flushLoose();
      const { startRow, remaining } = collectPendingComments(pendingComments, child.startPosition.row);
      if (remaining.length > 0) {
        pendingLoose.push(...remaining);
        flushLoose();
      }
      pendingComments = [];
      const macroName = child.childForFieldName('name')?.text ?? 'MACRO';
      const params = child.childForFieldName('parameters')?.text ?? '';
      const startLine = startRow + 1;
      const headerLine = child.startPosition.row + 1;
      const endLine = nodeEndLine(child);
      items.push({
        kind: 'macro',
        name: macroName,
        baseQualifiedName: joinScope(scope, macroName),
        signature: `#define ${macroName}${params}`,
        signatureHash: hashSignature(`macro:${macroName}${params}`),
        startLine,
        endLine,
        headerLine,
        bodyText: getSliceLines(lines, startLine, endLine),
      });
      continue;
    }

    // Feature-flag conditional preprocessor blocks (#ifdef / #if ... #endif)
    if (child.type === 'preproc_ifdef' || child.type === 'preproc_if') {
      flushLoose();
      const { startRow, remaining } = collectPendingComments(pendingComments, child.startPosition.row);
      if (remaining.length > 0) {
        pendingLoose.push(...remaining);
        flushLoose();
      }
      pendingComments = [];
      counters.preprocBlocks += 1;
      const startLine = startRow + 1;
      const headerLine = child.startPosition.row + 1;
      const endLine = nodeEndLine(child);
      const firstLine = (lines[headerLine - 1] ?? '').trim();
      const condName =
        child.childForFieldName('name')?.text ??
        child.childForFieldName('condition')?.text ??
        `cond#${counters.preprocBlocks}`;
      const directiveWord = firstLine.split(/\s+/)[0] ?? '#ifdef';
      const label = `${directiveWord} ${condName}`;
      items.push({
        kind: 'preprocessor_block',
        name: label,
        baseQualifiedName: joinScope(scope, label),
        signature: firstLine.slice(0, 140),
        signatureHash: hashSignature(`preproc:${label}`),
        startLine,
        endLine,
        headerLine,
        bodyText: getSliceLines(lines, startLine, endLine),
      });
      continue;
    }

    // Unwrap template_declaration onto inner declaration/definition/class/struct
    const outerNode = child;
    const innerNode =
      child.type === 'template_declaration'
        ? (child.namedChildren[child.namedChildren.length - 1] ?? child)
        : child;

    const { startRow, remaining } = collectPendingComments(pendingComments, outerNode.startPosition.row);
    const startLine = startRow + 1;
    const headerLine = outerNode.startPosition.row + 1;
    const endLine = nodeEndLine(outerNode);
    const firstLine = (lines[headerLine - 1] ?? '').trim();

    // Function definition (free function or out-of-line Class::method)
    if (innerNode.type === 'function_definition') {
      if (remaining.length > 0) {
        pendingLoose.push(...remaining);
      }
      flushLoose();
      pendingComments = [];

      const fnDecl = findFunctionDeclarator(innerNode);
      if (fnDecl) {
        const sig = extractCppFunctionSignature(fnDecl);
        const qualified = joinScope(scope, sig.rawName);
        const isOutOfLineMethod = sig.rawName.includes('::');
        const parentClass = isOutOfLineMethod
          ? qualified.slice(0, qualified.lastIndexOf('::'))
          : undefined;
        const bodyChild = innerNode.childForFieldName('body');
        items.push({
          kind: isOutOfLineMethod ? 'method' : 'function',
          name: sig.shortName,
          baseQualifiedName: qualified,
          signature: `${qualified}${sig.paramTypes}${sig.qualifiers}`.slice(0, 150),
          signatureHash: sig.signatureHash,
          paramTypes: sig.paramTypes,
          startLine,
          endLine,
          headerLine,
          bodyText: bodyChild?.text ?? outerNode.text,
          parentQualifiedName: parentClass,
        });
        continue;
      }
    }

    // Class or Struct (may be wrapped in `declaration` when followed by `;` in some grammars)
    const specNode =
      innerNode.type === 'class_specifier' || innerNode.type === 'struct_specifier'
        ? innerNode
        : innerNode.type === 'declaration'
          ? innerNode.namedChildren.find(
              (c) => c.type === 'class_specifier' || c.type === 'struct_specifier'
            ) ?? null
          : null;

    if (specNode) {
      if (remaining.length > 0) {
        pendingLoose.push(...remaining);
      }
      flushLoose();
      pendingComments = [];
      extractClassOrStruct(specNode, outerNode, scope, lines, startLine, items);
      continue;
    }

    // Enum or Union
    const enumOrUnion =
      innerNode.type === 'enum_specifier' || innerNode.type === 'union_specifier'
        ? innerNode
        : innerNode.type === 'declaration'
          ? innerNode.namedChildren.find(
              (c) => c.type === 'enum_specifier' || c.type === 'union_specifier'
            ) ?? null
          : null;

    if (enumOrUnion) {
      if (remaining.length > 0) pendingLoose.push(...remaining);
      flushLoose();
      pendingComments = [];
      const isEnum = enumOrUnion.type === 'enum_specifier';
      const name = enumOrUnion.childForFieldName('name')?.text ?? (isEnum ? 'AnonymousEnum' : 'AnonymousUnion');
      const qualified = joinScope(scope, name);
      items.push({
        kind: isEnum ? 'enum' : 'union',
        name,
        baseQualifiedName: qualified,
        signature: firstLine.slice(0, 140),
        signatureHash: hashSignature(`${isEnum ? 'enum' : 'union'}:${qualified}`),
        startLine,
        endLine,
        headerLine,
        bodyText: enumOrUnion.childForFieldName('body')?.text ?? outerNode.text,
      });
      continue;
    }

    // `using Alias = ...;` or `typedef ... Alias;`
    if (innerNode.type === 'alias_declaration' || innerNode.type === 'type_definition') {
      if (remaining.length > 0) pendingLoose.push(...remaining);
      flushLoose();
      pendingComments = [];
      const nameNode =
        innerNode.childForFieldName('name') ??
        innerNode.childForFieldName('declarator') ??
        innerNode.namedChildren[innerNode.namedChildren.length - 1];
      const name = nameNode?.text ?? 'type_alias';
      const qualified = joinScope(scope, name);
      items.push({
        kind: 'type',
        name,
        baseQualifiedName: qualified,
        signature: firstLine.slice(0, 140),
        signatureHash: hashSignature(`type:${qualified}`),
        startLine,
        endLine,
        headerLine,
        bodyText: outerNode.text,
      });
      continue;
    }

    // Top-level function prototype declaration (common in C/C++ headers!)
    if (innerNode.type === 'declaration') {
      const fnDecl = findFunctionDeclarator(innerNode);
      if (fnDecl) {
        if (remaining.length > 0) pendingLoose.push(...remaining);
        flushLoose();
        pendingComments = [];
        const sig = extractCppFunctionSignature(fnDecl);
        const qualified = joinScope(scope, sig.rawName);
        items.push({
          kind: sig.rawName.includes('::') ? 'method' : 'function',
          name: sig.shortName,
          baseQualifiedName: qualified,
          signature: `${qualified}${sig.paramTypes}${sig.qualifiers}`.slice(0, 150),
          signatureHash: sig.signatureHash,
          paramTypes: sig.paramTypes,
          startLine,
          endLine,
          headerLine,
          bodyText: outerNode.text,
        });
        continue;
      }
    }

    // Any other top-level statement (globals, using directives, pragma, etc.)
    if (pendingComments.length > 0) {
      pendingLoose.push(...pendingComments);
      pendingComments = [];
    }
    pendingLoose.push(outerNode);
  }

  flushIncludes();
  if (pendingComments.length > 0) {
    pendingLoose.push(...pendingComments);
  }
  flushLoose();
}

export class CppExtractor implements LanguageExtractor {
  readonly id = 'tree-sitter-c-cpp';
  readonly languages = ['c', 'cpp'];
  readonly extensions = ['.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx'];

  async extract(filePath: string, content: string, side: 'old' | 'new'): Promise<ParseFileResult> {
    const normPath = normalizePath(filePath);
    const ext = path.extname(normPath).toLowerCase();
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

    const grammar = await loadCppGrammar(ext);
    const parser = new Parser();
    parser.setLanguage(grammar);

    const tree = parser.parse(content);
    const lines = content.split(/\r?\n/);

    const rawItems: RawCppItem[] = [];
    processNodeList(tree.rootNode.namedChildren, [], lines, rawItems, {
      includeGroups: 0,
      blocks: 0,
      preprocBlocks: 0,
    });

    // Disambiguate C++ function overloads cleanly: if multiple functions/methods share
    // the exact same `baseQualifiedName`, include their parameter types in `qualifiedName`
    // so `PacketBuffer::push(int)` and `PacketBuffer::push(const std::string&)` never collide!
    const nameCounts = new Map<string, number>();
    for (const item of rawItems) {
      nameCounts.set(item.baseQualifiedName, (nameCounts.get(item.baseQualifiedName) ?? 0) + 1);
    }

    const finalNameSeen = new Map<string, number>();
    const entities: ExtractedEntityInternal[] = rawItems.map((item) => {
      const isOverloaded =
        (nameCounts.get(item.baseQualifiedName) ?? 0) > 1 && Boolean(item.paramTypes);
      const disambiguatedBase = isOverloaded
        ? `${item.baseQualifiedName}${item.paramTypes}`
        : item.baseQualifiedName;

      const seen = (finalNameSeen.get(disambiguatedBase) ?? 0) + 1;
      finalNameSeen.set(disambiguatedBase, seen);
      const qualifiedName = seen > 1 ? `${disambiguatedBase}#${seen}` : disambiguatedBase;
      const sourceText = getSliceLines(lines, item.startLine, item.endLine);

      return {
        id: `${side}:${normPath}:${qualifiedName}:${item.startLine}`,
        side,
        filePath: normPath,
        language,
        kind: item.kind,
        name: isOverloaded ? `${item.name}${item.paramTypes}` : item.name,
        qualifiedName,
        signature: item.signature,
        signatureHash: item.signatureHash,
        startLine: item.startLine,
        endLine: item.endLine,
        headerLine: item.headerLine,
        sourceText,
        parentQualifiedName: item.parentQualifiedName,
        normalizedTokens: tokenizeForSimilarity(sourceText),
        bodyTokens: tokenizeForSimilarity(item.bodyText),
      };
    });

    const umlFile = extractCppUmlFile(tree.rootNode, normPath, language, lines);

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

export const cppExtractor = new CppExtractor();
parserRegistry.register(cppExtractor);

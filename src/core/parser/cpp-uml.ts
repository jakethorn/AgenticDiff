import type Parser from 'web-tree-sitter';
import type { UmlVisibility } from '../types.js';
import {
  extractBodyIdentifiers,
  extractReferencedTypeNames,
  hashSignature,
  normalizePath,
  type ExtractedUmlFile,
  type ExtractedUmlMember,
  type ExtractedUmlType,
} from './registry.js';

function nodeEndLine(node: Parser.SyntaxNode): number {
  if (node.endPosition.column === 0 && node.endPosition.row > node.startPosition.row) {
    return node.endPosition.row;
  }
  return node.endPosition.row + 1;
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

function findOperatorKeywordIndex(rawName: string): number {
  let angleDepth = 0;
  for (let i = 0; i < rawName.length; i++) {
    const ch = rawName[i]!;
    if (ch === '<') {
      angleDepth += 1;
      continue;
    }
    if (ch === '>') {
      if (angleDepth > 0) angleDepth -= 1;
      continue;
    }
    if (angleDepth !== 0) continue;

    if (rawName.startsWith('operator', i)) {
      const prev = i === 0 ? '' : rawName[i - 1]!;
      const next = rawName[i + 8] ?? '';
      const validPrev = i === 0 || prev === ':' || /\s/.test(prev);
      const validNext = next === '' || !/[A-Za-z0-9_]/.test(next);
      if (validPrev && validNext) {
        return i;
      }
    }
  }
  return -1;
}

function normalizeCppQualifiedName(rawName: string): string {
  const opIdx = findOperatorKeywordIndex(rawName);
  if (opIdx >= 0) {
    const cleanPrefix = stripBalancedAngles(rawName.slice(0, opIdx))
      .replace(/\s*::\s*/g, '::')
      .replace(/^::/, '');
    const opSuffix = rawName.slice(opIdx).trim();
    return `${cleanPrefix}${opSuffix}`.trim();
  }
  return stripBalancedAngles(rawName)
    .replace(/\s*::\s*/g, '::')
    .replace(/^::/, '')
    .trim();
}

function joinScope(scope: string[], name: string): string {
  const cleanName = normalizeCppQualifiedName(name);
  if (scope.length === 0) return cleanName;
  const prefix = scope.join('::');
  if (cleanName.startsWith(`${prefix}::`)) return cleanName;
  return `${prefix}::${cleanName}`;
}

function unwrapTemplateDeclaration(node: Parser.SyntaxNode): Parser.SyntaxNode {
  let current = node;
  while (current.type === 'template_declaration') {
    const children = current.namedChildren;
    let target: Parser.SyntaxNode | null = null;
    for (let i = children.length - 1; i >= 0; i--) {
      const c = children[i]!;
      if (
        c.type !== 'template_parameter_list' &&
        c.type !== 'requires_clause' &&
        c.type !== 'comment'
      ) {
        target = c;
        break;
      }
    }
    if (!target) break;
    current = target;
  }
  return current;
}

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

function normalizeParameterType(paramNode: Parser.SyntaxNode): string {
  if (paramNode.type === 'variadic_parameter_declaration' || paramNode.text.trim() === '...') {
    return '...';
  }

  let text = paramNode.text;
  const defaultVal = paramNode.childForFieldName('default_value');
  if (defaultVal) {
    const relDefaultStart = defaultVal.startIndex - paramNode.startIndex;
    const eqIdx = text.lastIndexOf('=', relDefaultStart);
    if (eqIdx >= 0) text = text.slice(0, eqIdx);
  }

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
    signatureHash: hashSignature(canonicalSig),
  };
}

function extractReturnTypeText(declNode: Parser.SyntaxNode, fnDecl: Parser.SyntaxNode): string | undefined {
  const typeNode = declNode.childForFieldName('type');
  if (!typeNode) return undefined;

  const qualifiers: string[] = [];
  for (const child of declNode.namedChildren) {
    if (child.startIndex >= typeNode.startIndex) break;
    if (child.type === 'type_qualifier' || child.type === 'sized_type_specifier') {
      qualifiers.push(child.text.trim());
    }
  }

  let ptrSuffix = '';
  let cursor = declNode.childForFieldName('declarator');
  while (cursor && cursor.id !== fnDecl.id) {
    if (cursor.type === 'pointer_declarator') {
      ptrSuffix += '*';
    } else if (cursor.type === 'reference_declarator') {
      ptrSuffix += cursor.text.startsWith('&&') ? '&&' : '&';
    }
    cursor = cursor.childForFieldName('declarator') ?? cursor.namedChildren.find(
      (c) =>
        c.type === 'function_declarator' ||
        c.type === 'pointer_declarator' ||
        c.type === 'reference_declarator' ||
        c.type === 'parenthesized_declarator'
    ) ?? null;
  }

  const baseType = typeNode.text.replace(/\s+/g, ' ').trim();
  const prefix = qualifiers.length > 0 ? `${qualifiers.join(' ')} ` : '';
  return `${prefix}${baseType}${ptrSuffix}`.trim();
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

  return node.namedChildren.some(
    (c) => c.type === 'preproc_def' && c.childForFieldName('name')?.text === guardIdent
  );
}

function hasStaticStorageClass(node: Parser.SyntaxNode): boolean {
  return node.namedChildren.some(
    (c) => c.type === 'storage_class_specifier' && c.text.trim() === 'static'
  );
}

function extractBaseClassNames(specNode: Parser.SyntaxNode): string[] {
  const baseClause = specNode.namedChildren.find((c) => c.type === 'base_class_clause');
  if (!baseClause) return [];

  const result: string[] = [];
  for (const child of baseClause.namedChildren) {
    if (
      child.type === 'access_specifier' ||
      child.type === 'virtual' ||
      child.type === 'virtual_specifier' ||
      child.type === 'comment'
    ) {
      continue;
    }
    const baseName = normalizeCppQualifiedName(child.text);
    if (baseName) result.push(baseName);
  }
  return result;
}

function buildCppCallableMember(
  kind: 'method' | 'function',
  declNode: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  fnDecl: Parser.SyntaxNode,
  visibility: UmlVisibility,
  isDeclarationOnly: boolean,
  sig = extractCppFunctionSignature(fnDecl)
): ExtractedUmlMember {
  const returnTypeText = extractReturnTypeText(declNode, fnDecl);
  const bodyNode = isDeclarationOnly ? null : declNode.childForFieldName('body');
  const bodyText = bodyNode ? bodyNode.text : '';

  const typeForRefs = `${returnTypeText ?? ''} ${sig.paramTypes}`.trim();
  const signaturePrefix = returnTypeText ? `${returnTypeText} ` : '';
  const signature = `${signaturePrefix}${sig.shortName}${sig.paramTypes}${sig.qualifiers}`
    .trim()
    .slice(0, 150);

  const member: ExtractedUmlMember = {
    kind,
    name: sig.shortName,
    visibility,
    typeText: returnTypeText,
    signature,
    signatureHash: sig.signatureHash,
    startLine: outerNode.startPosition.row + 1,
    endLine: nodeEndLine(outerNode),
    bodyText,
    referencedTypeNames: extractReferencedTypeNames(typeForRefs),
    bodyReferencedIdentifiers: bodyText ? extractBodyIdentifiers(bodyText) : [],
  };
  if (isDeclarationOnly) {
    member.isDeclarationOnly = true;
  }
  return member;
}

function extractCppMethodMember(
  innerNode: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  fnDecl: Parser.SyntaxNode,
  visibility: UmlVisibility
): ExtractedUmlMember {
  return buildCppCallableMember(
    'method',
    innerNode,
    outerNode,
    fnDecl,
    visibility,
    innerNode.type !== 'function_definition'
  );
}

function extractFieldNameAndType(
  declaratorNode: Parser.SyntaxNode,
  baseTypeText: string
): { name: string | null; fieldTypeText: string; initText: string } {
  let current: Parser.SyntaxNode | null = declaratorNode;
  let initText = '';
  let ptrPrefix = '';
  let arraySuffix = '';

  while (current) {
    if (current.type === 'init_declarator') {
      initText = current.childForFieldName('value')?.text ?? '';
      current = current.childForFieldName('declarator');
      continue;
    }
    if (current.type === 'pointer_declarator') {
      ptrPrefix += '*';
      current = current.childForFieldName('declarator');
      continue;
    }
    if (current.type === 'reference_declarator') {
      ptrPrefix += current.text.startsWith('&&') ? '&&' : '&';
      current =
        current.childForFieldName('declarator') ??
        current.namedChildren.find((c) => c.type !== 'type_qualifier') ??
        null;
      continue;
    }
    if (current.type === 'array_declarator') {
      const sizeNode = current.childForFieldName('size');
      arraySuffix = `[${sizeNode?.text ?? ''}]${arraySuffix}`;
      current = current.childForFieldName('declarator');
      continue;
    }
    if (current.type === 'parenthesized_declarator') {
      current = current.namedChildren[0] ?? null;
      continue;
    }
    if (current.type === 'field_identifier' || current.type === 'identifier') {
      const fieldTypeText = `${baseTypeText}${ptrPrefix}${arraySuffix}`.trim();
      return { name: current.text, fieldTypeText, initText };
    }
    break;
  }

  return { name: null, fieldTypeText: `${baseTypeText}${ptrPrefix}${arraySuffix}`.trim(), initText };
}

function extractCppFieldMembers(
  fieldNode: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  visibility: UmlVisibility
): ExtractedUmlMember[] {
  const typeNode = fieldNode.childForFieldName('type');
  if (!typeNode) return [];

  const qualifiers: string[] = [];
  for (const child of fieldNode.namedChildren) {
    if (child.startIndex >= typeNode.startIndex) break;
    if (child.type === 'type_qualifier' || child.type === 'sized_type_specifier') {
      qualifiers.push(child.text.trim());
    }
  }
  const baseTypeText = `${qualifiers.length > 0 ? `${qualifiers.join(' ')} ` : ''}${typeNode.text.replace(/\s+/g, ' ').trim()}`;

  const declarators = fieldNode.childrenForFieldName('declarator');
  const members: ExtractedUmlMember[] = [];
  const startLine = outerNode.startPosition.row + 1;
  const endLine = nodeEndLine(outerNode);

  for (const decl of declarators) {
    const { name, fieldTypeText, initText } = extractFieldNameAndType(decl, baseTypeText);
    if (!name) continue;

    const signature = `${fieldTypeText} ${name}`.trim().slice(0, 150);
    members.push({
      kind: 'field',
      name,
      visibility,
      typeText: fieldTypeText,
      signature,
      signatureHash: hashSignature(fieldTypeText || name),
      startLine,
      endLine,
      bodyText: initText,
      referencedTypeNames: fieldTypeText ? extractReferencedTypeNames(fieldTypeText) : [],
      bodyReferencedIdentifiers: initText ? extractBodyIdentifiers(initText) : [],
    });
  }

  return members;
}

const SKIPPED_CLASS_BODY_NODES = new Set([
  'comment',
  'using_declaration',
  'friend_declaration',
  'alias_declaration',
  'type_definition',
  'static_assert_declaration',
  'preproc_def',
  'preproc_function_def',
  'preproc_ifdef',
  'preproc_if',
  'class_specifier',
  'struct_specifier',
  'enum_specifier',
  'union_specifier',
]);

function extractClassOrStructType(
  specNode: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  scope: string[],
  filePath: string
): ExtractedUmlType | null {
  const bodyNode = specNode.childForFieldName('body');
  if (!bodyNode) return null; // Skip forward declarations

  const isStruct = specNode.type === 'struct_specifier';
  const kind = isStruct ? 'struct' : 'class';
  const nameNode = specNode.childForFieldName('name');
  if (!nameNode) return null;

  const rawName = normalizeCppQualifiedName(nameNode.text);
  const parts = rawName.split('::');
  const shortName = parts[parts.length - 1] ?? rawName;
  const qualifiedName = joinScope(scope, rawName);
  const namespace = qualifiedName.includes('::')
    ? qualifiedName.slice(0, qualifiedName.lastIndexOf('::'))
    : undefined;

  const extendsTypes = extractBaseClassNames(specNode);
  const fields: ExtractedUmlMember[] = [];
  const methods: ExtractedUmlMember[] = [];
  let currentVisibility: UmlVisibility = isStruct ? 'public' : 'private';

  for (const member of bodyNode.namedChildren) {
    if (member.type === 'access_specifier') {
      const vis = member.text.replace(':', '').trim();
      if (vis === 'public' || vis === 'protected' || vis === 'private') {
        currentVisibility = vis;
      }
      continue;
    }

    if (SKIPPED_CLASS_BODY_NODES.has(member.type)) continue;

    const inner = unwrapTemplateDeclaration(member);
    if (SKIPPED_CLASS_BODY_NODES.has(inner.type)) continue;

    const fnDecl = findFunctionDeclarator(inner);
    if (
      inner.type === 'function_definition' ||
      ((inner.type === 'declaration' || inner.type === 'field_declaration') && fnDecl !== null)
    ) {
      if (fnDecl) {
        methods.push(extractCppMethodMember(inner, member, fnDecl, currentVisibility));
      }
      continue;
    }

    if (inner.type === 'field_declaration') {
      fields.push(...extractCppFieldMembers(inner, member, currentVisibility));
    }
  }

  return {
    kind,
    name: shortName,
    qualifiedName,
    namespace,
    filePath,
    startLine: outerNode.startPosition.row + 1,
    endLine: nodeEndLine(outerNode),
    extendsTypes,
    implementsTypes: [],
    fields,
    methods,
  };
}

function extractCppEnumType(
  enumNode: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  scope: string[],
  filePath: string
): ExtractedUmlType | null {
  const bodyNode = enumNode.childForFieldName('body');
  if (!bodyNode) return null;

  const nameNode = enumNode.childForFieldName('name');
  if (!nameNode) return null;

  const rawName = normalizeCppQualifiedName(nameNode.text);
  const parts = rawName.split('::');
  const shortName = parts[parts.length - 1] ?? rawName;
  const qualifiedName = joinScope(scope, rawName);
  const namespace = qualifiedName.includes('::')
    ? qualifiedName.slice(0, qualifiedName.lastIndexOf('::'))
    : undefined;

  const fields: ExtractedUmlMember[] = [];
  for (const entry of bodyNode.namedChildren) {
    if (entry.type !== 'enumerator') continue;
    const enumName = entry.childForFieldName('name')?.text;
    if (!enumName) continue;
    const valText = entry.childForFieldName('value')?.text ?? '';
    const signature = valText ? `${enumName} = ${valText}`.slice(0, 150) : enumName;
    fields.push({
      kind: 'enum_value',
      name: enumName,
      visibility: 'public',
      signature,
      signatureHash: hashSignature(signature),
      startLine: entry.startPosition.row + 1,
      endLine: nodeEndLine(entry),
      bodyText: valText,
      referencedTypeNames: [],
      bodyReferencedIdentifiers: [],
    });
  }

  return {
    kind: 'enum',
    name: shortName,
    qualifiedName,
    namespace,
    filePath,
    startLine: outerNode.startPosition.row + 1,
    endLine: nodeEndLine(outerNode),
    extendsTypes: [],
    implementsTypes: [],
    fields,
    methods: [],
  };
}

function findNestedSpecifier(
  node: Parser.SyntaxNode,
  types: string[]
): Parser.SyntaxNode | null {
  if (types.includes(node.type)) return node;
  if (node.type === 'declaration') {
    return node.namedChildren.find((c) => types.includes(c.type)) ?? null;
  }
  return null;
}

function processCppNodes(
  nodes: Parser.SyntaxNode[],
  scope: string[],
  inAnonNamespace: boolean,
  filePath: string,
  totalLines: number,
  result: ExtractedUmlFile
): void {
  for (const child of nodes) {
    if (child.type === 'comment') continue;

    if (child.type === 'preproc_include') {
      const pathNode = child.childForFieldName('path');
      if (pathNode?.type === 'string_literal') {
        const specifier =
          pathNode.namedChildren.find((c) => c.type === 'string_content')?.text ??
          pathNode.text.replace(/^"|"$/g, '');
        if (specifier) {
          result.imports.push({ specifier, importedNames: [] });
        }
      }
      continue;
    }

    if (scope.length === 0 && isHeaderIncludeGuard(child, totalLines)) {
      const guardName = child.childForFieldName('name')?.text ?? '';
      const innerNodes = child.namedChildren.filter(
        (c) =>
          c.type !== 'identifier' &&
          !(c.type === 'preproc_def' && c.childForFieldName('name')?.text === guardName)
      );
      processCppNodes(innerNodes, scope, inAnonNamespace, filePath, totalLines, result);
      continue;
    }

    if (child.type === 'namespace_definition') {
      const nameNode = child.childForFieldName('name');
      const bodyNode = child.childForFieldName('body');
      if (!bodyNode) continue;

      if (!nameNode) {
        processCppNodes(bodyNode.namedChildren, scope, true, filePath, totalLines, result);
      } else {
        const nsParts = nameNode.text
          .split('::')
          .map((s) => s.trim())
          .filter(Boolean);
        processCppNodes(
          bodyNode.namedChildren,
          [...scope, ...nsParts],
          inAnonNamespace,
          filePath,
          totalLines,
          result
        );
      }
      continue;
    }

    const outerNode = child;
    const innerNode = unwrapTemplateDeclaration(child);

    if (innerNode.type === 'function_definition') {
      const fnDecl = findFunctionDeclarator(innerNode);
      if (!fnDecl) continue;

      const sig = extractCppFunctionSignature(fnDecl);
      if (sig.rawName.includes('::')) {
        const qualified = joinScope(scope, sig.rawName);
        const parentQualifiedName = qualified.slice(0, qualified.lastIndexOf('::'));
        const member = buildCppCallableMember('method', innerNode, outerNode, fnDecl, 'public', false, sig);
        result.outOfLineMethods.push({
          ...member,
          parentQualifiedName,
          filePath,
        });
      } else {
        const visibility: UmlVisibility =
          inAnonNamespace || hasStaticStorageClass(innerNode) ? 'private' : 'public';
        result.topLevelFunctions.push(
          buildCppCallableMember('function', innerNode, outerNode, fnDecl, visibility, false, sig)
        );
      }
      continue;
    }

    const classSpec = findNestedSpecifier(innerNode, ['class_specifier', 'struct_specifier']);
    if (classSpec) {
      const umlType = extractClassOrStructType(classSpec, outerNode, scope, filePath);
      if (umlType) result.types.push(umlType);
      continue;
    }

    const enumSpec = findNestedSpecifier(innerNode, ['enum_specifier']);
    if (enumSpec) {
      const umlEnum = extractCppEnumType(enumSpec, outerNode, scope, filePath);
      if (umlEnum) result.types.push(umlEnum);
      continue;
    }

    if (innerNode.type === 'declaration') {
      const fnDecl = findFunctionDeclarator(innerNode);
      if (fnDecl) {
        const sig = extractCppFunctionSignature(fnDecl);
        if (!sig.rawName.includes('::')) {
          const visibility: UmlVisibility =
            inAnonNamespace || hasStaticStorageClass(innerNode) ? 'private' : 'public';
          result.topLevelFunctions.push(
            buildCppCallableMember('function', innerNode, outerNode, fnDecl, visibility, true, sig)
          );
        }
      }
    }
  }
}

/**
 * Extracts UML classes, structs, enums, out-of-line methods, top-level functions, and
 * local `#include` dependencies from a parsed C/C++ Tree-sitter syntax tree.
 */
export function extractCppUmlFile(
  rootNode: Parser.SyntaxNode,
  filePath: string,
  language: string,
  lines: string[]
): ExtractedUmlFile {
  const normPath = normalizePath(filePath);
  const result: ExtractedUmlFile = {
    filePath: normPath,
    language,
    types: [],
    outOfLineMethods: [],
    topLevelFunctions: [],
    imports: [],
  };

  processCppNodes(rootNode.namedChildren, [], false, normPath, lines.length, result);
  return result;
}

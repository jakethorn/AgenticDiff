import type Parser from 'web-tree-sitter';
import type { UmlVisibility } from '../types.js';
import {
  extractBodyIdentifiers,
  extractReferencedTypeNames,
  hashSignature,
  normalizePath,
  type ExtractedUmlFile,
  type ExtractedUmlImport,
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
      if (depth > 0) depth -= 1;
    } else if (depth === 0) {
      result += ch;
    }
  }
  return result.trim();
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
  if (node.type === 'call_expression') {
    const args = node.childForFieldName('arguments');
    if (args) {
      for (const arg of args.namedChildren) {
        const inner = unwrapFunctionInit(arg);
        if (inner) return inner;
      }
    }
  }
  if (
    node.type === 'parenthesized_expression' ||
    node.type === 'as_expression' ||
    node.type === 'satisfies_expression'
  ) {
    return unwrapFunctionInit(node.namedChildren[0] ?? null);
  }
  return null;
}

function extractCleanTypeName(node: Parser.SyntaxNode | null): string {
  if (!node) return '';
  if (node.type === 'generic_type') {
    return extractCleanTypeName(node.childForFieldName('name'));
  }
  if (node.type === 'expression_with_type_arguments') {
    return extractCleanTypeName(node.namedChildren[0] ?? null);
  }
  if (node.type === 'parenthesized_expression') {
    return extractCleanTypeName(node.namedChildren[0] ?? null);
  }
  if (
    node.type === 'type_identifier' ||
    node.type === 'identifier' ||
    node.type === 'predefined_type'
  ) {
    return node.text.trim();
  }
  return stripBalancedAngles(node.text).replace(/\s+/g, '');
}

function collectParamAndReturnTypeText(fnNode: Parser.SyntaxNode): {
  typeText?: string;
  referencedTypeNames: string[];
} {
  const parts: string[] = [];

  const typeParams = fnNode.childForFieldName('type_parameters');
  if (typeParams) {
    for (const tp of typeParams.namedChildren) {
      const constraint = tp.childForFieldName('constraint');
      if (constraint) {
        parts.push(constraint.text);
      }
    }
  }

  const paramsNode = fnNode.childForFieldName('parameters') ?? fnNode.childForFieldName('parameter');
  if (paramsNode) {
    if (paramsNode.type === 'formal_parameters') {
      for (const param of paramsNode.namedChildren) {
        const paramType = param.childForFieldName('type');
        if (paramType) {
          parts.push(paramType.text.replace(/^:\s*/, '').trim());
        }
      }
    } else {
      const paramType = paramsNode.childForFieldName('type');
      if (paramType) {
        parts.push(paramType.text.replace(/^:\s*/, '').trim());
      }
    }
  }

  const returnType = fnNode.childForFieldName('return_type');
  const returnTypeText = returnType ? returnType.text.replace(/^:\s*/, '').trim() : undefined;
  if (returnTypeText) {
    parts.push(returnTypeText);
  }

  const combined = parts.join(' ').trim();
  return {
    typeText: returnTypeText,
    referencedTypeNames: combined ? extractReferencedTypeNames(combined) : [],
  };
}

function readTypeAnnotationText(node: Parser.SyntaxNode): string | undefined {
  const typeNode = node.childForFieldName('type');
  if (!typeNode) return undefined;
  const cleaned = typeNode.text.replace(/^:\s*/, '').trim();
  return cleaned || undefined;
}

function buildCallableSignature(
  name: string,
  fnNode: Parser.SyntaxNode,
  annotationTypeText?: string
): {
  signature: string;
  signatureHash: string;
} {
  const typeParamsNode = fnNode.childForFieldName('type_parameters');
  const paramsNode = fnNode.childForFieldName('parameters') ?? fnNode.childForFieldName('parameter');
  const returnTypeNode = fnNode.childForFieldName('return_type');

  const typeParams = typeParamsNode ? typeParamsNode.text.replace(/\s+/g, ' ').trim() : '';
  const params = paramsNode
    ? paramsNode.type === 'formal_parameters'
      ? paramsNode.text.replace(/\s+/g, ' ').trim()
      : `(${paramsNode.text.replace(/\s+/g, ' ').trim()})`
    : '()';
  const ret = returnTypeNode
    ? returnTypeNode.text.replace(/\s+/g, ' ').trim()
    : annotationTypeText
      ? `: ${annotationTypeText.replace(/\s+/g, ' ').trim()}`
      : '';

  const normalized = `${typeParams}${params}${ret}`;
  return {
    signature: `${name}${normalized}`.slice(0, 150),
    signatureHash: hashSignature(normalized),
  };
}

function extractImportStatement(node: Parser.SyntaxNode): ExtractedUmlImport | null {
  const sourceNode = node.childForFieldName('source');
  if (!sourceNode) return null;

  const specifier =
    sourceNode.namedChildren.find((c) => c.type === 'string_fragment')?.text ??
    sourceNode.text.replace(/^['"]|['"]$/g, '');

  if (!specifier.startsWith('.')) return null;

  const importedNames: string[] = [];
  let isNamespaceImport = false;

  const clause = node.namedChildren.find((c) => c.type === 'import_clause');
  if (clause) {
    for (const child of clause.namedChildren) {
      if (child.type === 'identifier' || child.type === 'type_identifier') {
        importedNames.push(child.text);
      } else if (child.type === 'namespace_import') {
        const nsId = child.namedChildren.find((c) => c.type === 'identifier');
        if (nsId) importedNames.push(nsId.text);
        isNamespaceImport = true;
      } else if (child.type === 'named_imports') {
        for (const spec of child.namedChildren) {
          if (spec.type !== 'import_specifier') continue;
          const origName = spec.childForFieldName('name')?.text ?? spec.namedChildren[0]?.text;
          if (origName) importedNames.push(origName);
        }
      }
    }
  }

  return isNamespaceImport
    ? { specifier, importedNames, isNamespaceImport: true }
    : { specifier, importedNames };
}

function resolveMemberVisibility(member: Parser.SyntaxNode, name: string): UmlVisibility {
  if (name.startsWith('#')) return 'private';
  const modifier = member.namedChildren.find((c) => c.type === 'accessibility_modifier');
  const modText = modifier?.text.trim();
  if (modText === 'private' || modText === 'protected' || modText === 'public') {
    return modText;
  }
  return 'public';
}

function extractCallableMember(
  kind: 'method' | 'function',
  name: string,
  visibility: UmlVisibility,
  fnNode: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  isDeclarationOnly: boolean,
  annotationTypeText?: string
): ExtractedUmlMember {
  const { signature, signatureHash } = buildCallableSignature(name, fnNode, annotationTypeText);
  const fnTypes = collectParamAndReturnTypeText(fnNode);
  const typeText = fnTypes.typeText ?? annotationTypeText;
  const referencedTypeNames = annotationTypeText
    ? Array.from(
        new Set([...fnTypes.referencedTypeNames, ...extractReferencedTypeNames(annotationTypeText)])
      )
    : fnTypes.referencedTypeNames;
  const bodyNode = fnNode.childForFieldName('body');
  const bodyText = bodyNode ? bodyNode.text : '';

  const member: ExtractedUmlMember = {
    kind,
    name,
    visibility,
    typeText,
    signature,
    signatureHash,
    startLine: outerNode.startPosition.row + 1,
    endLine: nodeEndLine(outerNode),
    bodyText,
    referencedTypeNames,
    bodyReferencedIdentifiers: bodyText ? extractBodyIdentifiers(bodyText) : [],
  };
  if (isDeclarationOnly) {
    member.isDeclarationOnly = true;
  }
  return member;
}

function extractClassType(
  decl: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  scope: string[],
  filePath: string,
  exported: boolean
): ExtractedUmlType {
  const name = decl.childForFieldName('name')?.text ?? 'AnonymousClass';
  const namespace = scope.length > 0 ? scope.join('.') : undefined;
  const qualifiedName = namespace ? `${namespace}.${name}` : name;

  const extendsTypes: string[] = [];
  const implementsTypes: string[] = [];

  for (const child of decl.namedChildren) {
    if (child.type !== 'class_heritage') continue;
    for (const clause of child.namedChildren) {
      if (clause.type === 'extends_clause') {
        const valueNode = clause.childForFieldName('value');
        if (valueNode) {
          const baseName = extractCleanTypeName(valueNode);
          if (baseName) extendsTypes.push(baseName);
        } else {
          for (const c of clause.namedChildren) {
            if (c.type === 'type_arguments' || c.type === 'comment') continue;
            const baseName = extractCleanTypeName(c);
            if (baseName) extendsTypes.push(baseName);
          }
        }
      } else if (clause.type === 'implements_clause') {
        for (const c of clause.namedChildren) {
          if (c.type === 'comment') continue;
          const ifaceName = extractCleanTypeName(c);
          if (ifaceName) implementsTypes.push(ifaceName);
        }
      } else if (clause.type !== 'comment' && clause.type !== 'type_arguments') {
        // JavaScript class_heritage contains the extended expression directly
        const baseName = extractCleanTypeName(clause);
        if (baseName) extendsTypes.push(baseName);
      }
    }
  }

  const fields: ExtractedUmlMember[] = [];
  const methods: ExtractedUmlMember[] = [];
  const bodyNode = decl.childForFieldName('body');

  if (bodyNode) {
    for (const member of bodyNode.namedChildren) {
      if (member.type === 'comment') continue;

      if (
        member.type === 'method_definition' ||
        member.type === 'method_signature' ||
        member.type === 'abstract_method_signature'
      ) {
        const memberName = member.childForFieldName('name')?.text ?? 'anonymousMethod';
        const visibility = resolveMemberVisibility(member, memberName);
        const isDeclOnly =
          member.type === 'method_signature' ||
          member.type === 'abstract_method_signature' ||
          !member.childForFieldName('body');
        methods.push(extractCallableMember('method', memberName, visibility, member, member, isDeclOnly));
        continue;
      }

      if (member.type === 'public_field_definition' || member.type === 'field_definition') {
        const nameNode = member.childForFieldName('name') ?? member.childForFieldName('property');
        const memberName = nameNode?.text ?? 'anonymousField';
        const visibility = resolveMemberVisibility(member, memberName);
        const typeText = readTypeAnnotationText(member);
        const valNode = member.childForFieldName('value');
        const fnInit = unwrapFunctionInit(valNode);

        if (fnInit) {
          methods.push(
            extractCallableMember('method', memberName, visibility, fnInit, member, false, typeText)
          );
          continue;
        }

        const signature = typeText ? `${memberName}: ${typeText}`.slice(0, 150) : memberName;
        const bodyText = valNode ? valNode.text : '';

        fields.push({
          kind: 'field',
          name: memberName,
          visibility,
          typeText,
          signature,
          signatureHash: hashSignature(typeText ?? memberName),
          startLine: member.startPosition.row + 1,
          endLine: nodeEndLine(member),
          bodyText,
          referencedTypeNames: typeText ? extractReferencedTypeNames(typeText) : [],
          bodyReferencedIdentifiers: bodyText ? extractBodyIdentifiers(bodyText) : [],
        });
      }
    }
  }

  return {
    kind: 'class',
    name,
    qualifiedName,
    namespace,
    filePath,
    startLine: outerNode.startPosition.row + 1,
    endLine: nodeEndLine(outerNode),
    exported,
    extendsTypes,
    implementsTypes,
    fields,
    methods,
  };
}

function extractInterfaceType(
  decl: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  scope: string[],
  filePath: string,
  exported: boolean
): ExtractedUmlType {
  const name = decl.childForFieldName('name')?.text ?? 'AnonymousInterface';
  const namespace = scope.length > 0 ? scope.join('.') : undefined;
  const qualifiedName = namespace ? `${namespace}.${name}` : name;

  const extendsTypes: string[] = [];
  for (const child of decl.namedChildren) {
    if (child.type !== 'extends_type_clause') continue;
    for (const c of child.namedChildren) {
      if (c.type === 'comment') continue;
      const baseName = extractCleanTypeName(c);
      if (baseName) extendsTypes.push(baseName);
    }
  }

  const fields: ExtractedUmlMember[] = [];
  const methods: ExtractedUmlMember[] = [];
  const bodyNode = decl.childForFieldName('body');

  if (bodyNode) {
    for (const member of bodyNode.namedChildren) {
      if (member.type === 'comment') continue;

      if (member.type === 'method_signature') {
        const memberName = member.childForFieldName('name')?.text ?? 'anonymousMethod';
        methods.push(extractCallableMember('method', memberName, 'public', member, member, true));
      } else if (member.type === 'property_signature') {
        const memberName = member.childForFieldName('name')?.text ?? 'anonymousProperty';
        const typeNode = member.childForFieldName('type');
        const typeText = typeNode ? typeNode.text.replace(/^:\s*/, '').trim() : undefined;
        const signature = typeText ? `${memberName}: ${typeText}`.slice(0, 150) : memberName;

        fields.push({
          kind: 'field',
          name: memberName,
          visibility: 'public',
          typeText,
          signature,
          signatureHash: hashSignature(typeText ?? memberName),
          startLine: member.startPosition.row + 1,
          endLine: nodeEndLine(member),
          bodyText: '',
          referencedTypeNames: typeText ? extractReferencedTypeNames(typeText) : [],
          bodyReferencedIdentifiers: [],
          isDeclarationOnly: true,
        });
      }
    }
  }

  return {
    kind: 'interface',
    name,
    qualifiedName,
    namespace,
    filePath,
    startLine: outerNode.startPosition.row + 1,
    endLine: nodeEndLine(outerNode),
    exported,
    extendsTypes,
    implementsTypes: [],
    fields,
    methods,
  };
}

function extractEnumType(
  decl: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  scope: string[],
  filePath: string,
  exported: boolean
): ExtractedUmlType {
  const name = decl.childForFieldName('name')?.text ?? 'AnonymousEnum';
  const namespace = scope.length > 0 ? scope.join('.') : undefined;
  const qualifiedName = namespace ? `${namespace}.${name}` : name;

  const fields: ExtractedUmlMember[] = [];
  const bodyNode = decl.childForFieldName('body');

  if (bodyNode) {
    for (const entry of bodyNode.namedChildren) {
      if (entry.type === 'comment') continue;

      let memberName: string | undefined;
      let valueText = '';

      if (entry.type === 'enum_assignment') {
        memberName = entry.childForFieldName('name')?.text;
        valueText = entry.childForFieldName('value')?.text ?? '';
      } else if (entry.type === 'property_identifier' || entry.type === 'string') {
        memberName = entry.text;
      }

      if (!memberName) continue;
      const signature = valueText ? `${memberName} = ${valueText}`.slice(0, 150) : memberName;
      fields.push({
        kind: 'enum_value',
        name: memberName,
        visibility: 'public',
        signature,
        signatureHash: hashSignature(signature),
        startLine: entry.startPosition.row + 1,
        endLine: nodeEndLine(entry),
        bodyText: valueText,
        referencedTypeNames: [],
        bodyReferencedIdentifiers: [],
      });
    }
  }

  return {
    kind: 'enum',
    name,
    qualifiedName,
    namespace,
    filePath,
    startLine: outerNode.startPosition.row + 1,
    endLine: nodeEndLine(outerNode),
    exported,
    extendsTypes: [],
    implementsTypes: [],
    fields,
    methods: [],
  };
}

function processDeclaration(
  decl: Parser.SyntaxNode,
  outerNode: Parser.SyntaxNode,
  exported: boolean,
  scope: string[],
  filePath: string,
  result: ExtractedUmlFile
): void {
  const visibility: UmlVisibility = exported ? 'public' : 'private';

  switch (decl.type) {
    case 'class_declaration':
    case 'abstract_class_declaration': {
      result.types.push(extractClassType(decl, outerNode, scope, filePath, exported));
      return;
    }

    case 'interface_declaration': {
      result.types.push(extractInterfaceType(decl, outerNode, scope, filePath, exported));
      return;
    }

    case 'enum_declaration': {
      result.types.push(extractEnumType(decl, outerNode, scope, filePath, exported));
      return;
    }

    case 'function_declaration':
    case 'generator_function_declaration':
    case 'function_signature': {
      const name = decl.childForFieldName('name')?.text ?? 'anonymous';
      const isDeclOnly = decl.type === 'function_signature' || !decl.childForFieldName('body');
      result.topLevelFunctions.push(
        extractCallableMember('function', name, visibility, decl, outerNode, isDeclOnly)
      );
      return;
    }

    case 'lexical_declaration':
    case 'variable_declaration': {
      for (const declarator of decl.namedChildren) {
        if (declarator.type !== 'variable_declarator') continue;
        const nameNode = declarator.childForFieldName('name');
        const valueNode = declarator.childForFieldName('value');
        const fnInit = unwrapFunctionInit(valueNode);
        if (!nameNode || !fnInit) continue;
        const annotationTypeText = readTypeAnnotationText(declarator);
        result.topLevelFunctions.push(
          extractCallableMember(
            'function',
            nameNode.text,
            visibility,
            fnInit,
            outerNode,
            false,
            annotationTypeText
          )
        );
      }
      return;
    }

    case 'internal_module':
    case 'module': {
      const nsName = decl.childForFieldName('name')?.text;
      const bodyNode = decl.childForFieldName('body');
      if (nsName && bodyNode) {
        processStatementList(bodyNode.namedChildren, [...scope, nsName], filePath, result);
      }
      return;
    }
  }
}

function processStatementList(
  nodes: Parser.SyntaxNode[],
  scope: string[],
  filePath: string,
  result: ExtractedUmlFile
): void {
  for (const child of nodes) {
    if (child.type === 'comment') continue;

    if (child.type === 'import_statement') {
      const imp = extractImportStatement(child);
      if (imp) result.imports.push(imp);
      continue;
    }

    if (child.type === 'export_statement') {
      const decl = child.childForFieldName('declaration');
      if (decl) {
        processDeclaration(decl, child, true, scope, filePath, result);
        continue;
      }

      const value = child.childForFieldName('value');
      if (value) {
        const fnNode = unwrapFunctionInit(value);
        if (fnNode) {
          result.topLevelFunctions.push(
            extractCallableMember('function', 'default', 'public', fnNode, child, false)
          );
        }
      }
      continue;
    }

    processDeclaration(child, child, false, scope, filePath, result);
  }
}

/**
 * Extracts UML types, members, top-level functions, and relative imports from a parsed
 * TypeScript/JavaScript Tree-sitter syntax tree.
 */
export function extractTsUmlFile(
  rootNode: Parser.SyntaxNode,
  filePath: string,
  language: string,
  _lines: string[]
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

  processStatementList(rootNode.namedChildren, [], normPath, result);
  return result;
}

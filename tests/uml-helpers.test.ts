import { describe, expect, it } from 'vitest';
import {
  extractBodyIdentifiers,
  extractReferencedTypeNames,
} from '../src/core/parser/registry.js';

describe('UML identifier extraction helpers', () => {
  it('extracts type names from C++ templates, pointers, refs, and scoped names while ignoring primitives/STL', () => {
    expect(extractReferencedTypeNames('const std::vector<mxslc::Diagnostic>&')).toEqual([
      'Diagnostic',
    ]);
    expect(extractReferencedTypeNames('std::unique_ptr<FunctionDefinition>*')).toEqual([
      'FunctionDefinition',
    ]);
    expect(extractReferencedTypeNames('size_t')).toEqual([]);
  });

  it('extracts type names from TypeScript generics and unions while ignoring built-ins', () => {
    expect(extractReferencedTypeNames('Record<string, FileSummary | undefined>')).toEqual([
      'FileSummary',
    ]);
    expect(extractReferencedTypeNames('Promise<ReadonlySet<UmlNode>>')).toEqual(['UmlNode']);
  });

  it('extracts unique identifier tokens from method bodies while stripping comments and string literals', () => {
    const tokens = extractBodyIdentifiers(
      '// FakeType\nconst msg = "OtherType"; throw FatalError(reporter);'
    );
    expect(tokens).toContain('FatalError');
    expect(tokens).toContain('reporter');
    expect(tokens).not.toContain('FakeType');
    expect(tokens).not.toContain('OtherType');
  });

  it('deduplicates preserving order and handles block comments, template strings, and escaped quotes', () => {
    expect(
      extractReferencedTypeNames(
        '/* IgnoredType */ std::map<KeyType, ValueType> & KeyType /* AnotherIgnored */'
      )
    ).toEqual(['KeyType', 'ValueType']);

    const body = [
      '/* BlockCommentType */',
      "// don't BreakHere",
      'const url = "http://NotAComment";',
      'const a = "escaped \\"QuoteType\\" end";',
      "const b = 'SingleType';",
      'const c = `TemplateType`;',
      'callHelper(RealArg, callHelper);',
    ].join('\n');
    const bodyIds = extractBodyIdentifiers(body);
    expect(bodyIds).not.toContain('BlockCommentType');
    expect(bodyIds).not.toContain('BreakHere');
    expect(bodyIds).not.toContain('NotAComment');
    expect(bodyIds).not.toContain('QuoteType');
    expect(bodyIds).not.toContain('SingleType');
    expect(bodyIds).not.toContain('TemplateType');
    expect(bodyIds).toContain('callHelper');
    expect(bodyIds).toContain('RealArg');
    expect(bodyIds.filter((t) => t === 'callHelper')).toHaveLength(1);
  });
});

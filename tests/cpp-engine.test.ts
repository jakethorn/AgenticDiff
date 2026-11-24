import { describe, expect, it } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import { parserRegistry } from '../src/core/parser/registry.js';
import '../src/core/parser/cpp-extractor.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';

describe('C / C++ Tree-sitter AST Extraction, Overloads, Preprocessor & Header/Source Pairing', () => {
  it('unwraps header include guards, splits classes, disambiguates overloads, and extracts macros/templates/namespaces', async () => {
    const scenario = await loadDemoScenario('cpp');
    const hpp = scenario.filePairs.find((f) => f.path === 'include/packet_buffer.hpp')!;

    const parsed = await parserRegistry.parseFile(hpp.path, hpp.oldContent, 'old');
    expect(parsed.parserMode).toBe('tree-sitter');
    expect(parsed.language).toBe('cpp');

    const qNames = parsed.entities.map((e) => e.qualifiedName);
    // Include guard unwrapped: inner declarations extracted cleanly!
    expect(qNames).toContain('includes');
    expect(qNames).toContain('MAX_FRAME_BYTES');
    expect(qNames).toContain('app::net::FrameHeader');
    expect(qNames).toContain('app::net::clampCount');
    expect(qNames).toContain('app::net::PacketBuffer::parseFrame');
    // Both overloads present and cleanly disambiguated by normalized parameter type
    expect(qNames).toContain('app::net::PacketBuffer::push(uint32_t)');
    expect(qNames).toContain('app::net::PacketBuffer::push(const std::string&)');

    // Disjoint line ranges
    const sorted = [...parsed.entities].sort((a, b) => a.startLine - b.startLine);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i]!.startLine).toBeGreaterThan(sorted[i - 1]!.endLine);
    }
  });

  it('recovers renamed + moved out-of-line C++ method WITHOUT agent hints and preserves unchanged overloads', async () => {
    const scenario = await loadDemoScenario('cpp');
    const cppOnly = scenario.filePairs.filter((f) => f.path === 'src/packet_buffer.cpp');

    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', label: 'Pure C++ AST test' },
      filePairs: cppOnly,
    });

    // parseFrame -> decodeFrame paired automatically by AST body similarity despite rename + move + resetStats taking its lines!
    const renamedMoved = session.correspondences.find(
      (c) => c.title === 'app::net::PacketBuffer::parseFrame → app::net::PacketBuffer::decodeFrame'
    );
    expect(renamedMoved).toBeDefined();
    expect(renamedMoved!.kind).toBe('renamed_and_moved');
    expect(renamedMoved!.source).toBe('ast_similarity');

    // resetStats is purely added (no bleed with parseFrame)
    const resetStats = session.correspondences.find(
      (c) => c.title === 'app::net::PacketBuffer::resetStats'
    );
    expect(resetStats?.kind).toBe('added');

    // uint32_t overload of push is completely unchanged!
    const intOverload = session.correspondences.find(
      (c) => c.title === 'app::net::PacketBuffer::push(uint32_t)'
    );
    expect(intOverload?.kind).toBe('unchanged');

    // string overload of push pairs with its updated string_view signature!
    const strOverload = session.correspondences.find(
      (c) =>
        c.title ===
        'app::net::PacketBuffer::push(const std::string&) → app::net::PacketBuffer::push(std::string_view)'
    );
    expect(strOverload).toBeDefined();

    // #ifdef ENABLE_TLS_CHECKSUM extracted as preprocessor_block and marked modified
    const tlsBlock = session.correspondences.find(
      (c) => c.title === 'app::net::#ifdef ENABLE_TLS_CHECKSUM'
    );
    expect(tlsBlock).toBeDefined();
    expect(tlsBlock!.kind).toBe('modified');
    expect(session.entities[tlsBlock!.newEntityIds[0]!]?.kind).toBe('preprocessor_block');
  });

  it('links .hpp declarations with .cpp definitions, handles C files, and catches unexplained C edits', async () => {
    const scenario = await loadDemoScenario('cpp');
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', label: 'C/C++ Full Demo' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    expect(session.coverageAudit.hasAgentMetadata).toBe(true);
    expect(session.coverageAudit.hintWarnings).toHaveLength(0);

    // Header <-> Source declaration_definition link for decodeFrame
    const hppDecode = session.correspondences.find(
      (c) =>
        c.primaryFilePath === 'include/packet_buffer.hpp' &&
        c.title.includes('decodeFrame')
    );
    const cppDecode = session.correspondences.find(
      (c) =>
        c.primaryFilePath === 'src/packet_buffer.cpp' &&
        c.title.includes('decodeFrame')
    );
    expect(hppDecode).toBeDefined();
    expect(cppDecode).toBeDefined();
    expect(
      hppDecode!.crossFileLinks.some(
        (l) =>
          l.kind === 'declaration_definition' && l.targetCorrespondenceId === cppDecode!.id
      )
    ).toBe(true);
    expect(
      cppDecode!.crossFileLinks.some(
        (l) =>
          l.kind === 'declaration_definition' && l.targetCorrespondenceId === hppDecode!.id
      )
    ).toBe(true);

    // Header <-> Source declaration_definition link specifically on the string/string_view overload of push
    const hppPush = session.correspondences.find(
      (c) =>
        c.primaryFilePath === 'include/packet_buffer.hpp' &&
        c.title.includes('push') &&
        c.kind !== 'unchanged'
    );
    const cppPush = session.correspondences.find(
      (c) =>
        c.primaryFilePath === 'src/packet_buffer.cpp' &&
        c.title.includes('push') &&
        c.kind !== 'unchanged'
    );
    expect(hppPush).toBeDefined();
    expect(cppPush).toBeDefined();
    expect(
      hppPush!.crossFileLinks.some(
        (l) => l.kind === 'declaration_definition' && l.targetCorrespondenceId === cppPush!.id
      )
    ).toBe(true);

    // Pure C file (.c) parsed with tree-sitter-c and caught as unexplained by coverage audit!
    const crcFile = session.files.find((f) => f.path === 'src/crc_util.c');
    expect(crcFile?.language).toBe('c');
    expect(crcFile?.parserMode).toBe('tree-sitter');

    expect(session.coverageAudit.unexplainedCorrespondenceIds).toHaveLength(1);
    const unexplained = session.correspondences.find(
      (c) => c.id === session.coverageAudit.unexplainedCorrespondenceIds[0]
    );
    expect(unexplained?.title).toBe('crc32_simple');
  });
});

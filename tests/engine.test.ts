import { describe, expect, it } from 'vitest';
import { analyzeFilePairs } from '../src/core/analyzer.js';
import { parserRegistry } from '../src/core/parser/registry.js';
import '../src/core/parser/ts-extractor.js';
import { loadDemoScenario } from '../src/server/demo-loader.js';

describe('TS/JS/TSX AST Extraction & Semantic Matching Engine', () => {
  it('extracts disjoint methods inside multi-method classes without line overlap', async () => {
    const src = `import { a } from './a.js';

export class OrderService {
  private readonly taxRate = 0.2;

  /** Computes subtotal */
  subtotal(items: number[]): number {
    return items.reduce((s, n) => s + n, 0);
  }

  total(items: number[]): number {
    return this.subtotal(items) * (1 + this.taxRate);
  }
}
`;
    const parsed = await parserRegistry.parseFile('src/order.ts', src, 'new');
    expect(parsed.parserMode).toBe('tree-sitter');
    expect(parsed.language).toBe('typescript');

    const names = parsed.entities.map((e) => e.qualifiedName);
    expect(names).toContain('imports');
    expect(names).toContain('OrderService.__header__');
    expect(names).toContain('OrderService.subtotal');
    expect(names).toContain('OrderService.total');

    // Verify strictly disjoint line ranges
    const sorted = [...parsed.entities].sort((a, b) => a.startLine - b.startLine);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i]!.startLine).toBeGreaterThan(sorted[i - 1]!.endLine);
    }
  });

  it('recovers a renamed, signature-changed, moved function WITHOUT agent hints and avoids cross-function bleed', async () => {
    const scenario = await loadDemoScenario();
    const processorOnly = scenario.filePairs.filter((f) => f.path === 'src/processor.ts');

    // Run pure AST matching with ZERO agent hints!
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', label: 'Pure AST test' },
      filePairs: processorOnly,
    });

    expect(session.coverageAudit.hasAgentMetadata).toBe(false);

    // parseUser -> normalizeAccount must be paired by AST similarity, NOT confused with buildDefaultHeaders!
    const renamedMoved = session.correspondences.find(
      (c) => c.title === 'parseUser → normalizeAccount'
    );
    expect(renamedMoved).toBeDefined();
    expect(renamedMoved!.kind).toBe('renamed_and_moved');
    expect(renamedMoved!.source).toBe('ast_similarity');
    expect(renamedMoved!.confidence).toBeGreaterThanOrEqual(0.5);

    // buildDefaultHeaders sits on old parseUser's lines, must be purely 'added' (no bleed!)
    const addedHeaders = session.correspondences.find((c) => c.title === 'buildDefaultHeaders');
    expect(addedHeaders).toBeDefined();
    expect(addedHeaders!.kind).toBe('added');

    // formatAuditLine only shifted down in line number, must remain 'unchanged' via LIS!
    const auditFn = session.correspondences.find((c) => c.title === 'formatAuditLine');
    expect(auditFn).toBeDefined();
    expect(auditFn!.kind).toBe('unchanged');
  });

  it('applies agent hints (rename + 1->2 split), cross-file type links, and catches unexplained edits', async () => {
    const scenario = await loadDemoScenario();
    const session = await analyzeFilePairs({
      repoRoot: scenario.repoRoot,
      baseline: { kind: 'demo', label: 'Demo Fixture' },
      filePairs: scenario.filePairs,
      input: scenario.input,
    });

    expect(session.coverageAudit.hasAgentMetadata).toBe(true);
    expect(session.coverageAudit.hintWarnings).toHaveLength(0);

    // 1. Agent rename + move correspondence
    const renameCorr = session.correspondences.find(
      (c) => c.title === 'parseUser → normalizeAccount'
    );
    expect(renameCorr).toBeDefined();
    expect(renameCorr!.source).toBe('agent');
    expect(renameCorr!.kind).toBe('renamed_and_moved');
    expect(renameCorr!.decisionIds).toContain('d2');

    // 2. Agent 1 -> 2 split with pairDiffs
    const splitCorr = session.correspondences.find((c) => c.kind === 'split');
    expect(splitCorr).toBeDefined();
    expect(splitCorr!.oldEntityIds).toHaveLength(1);
    expect(splitCorr!.newEntityIds).toHaveLength(2);
    expect(splitCorr!.pairDiffs).toHaveLength(2);
    expect(splitCorr!.decisionIds).toContain('d3');

    // 3. Cross-file link from AccountRecord in src/types.ts to consumers in processor.ts & AccountCard.tsx
    const accountRecordCorr = session.correspondences.find((c) => c.title === 'AccountRecord');
    expect(accountRecordCorr).toBeDefined();
    expect(accountRecordCorr!.crossFileLinks.length).toBeGreaterThanOrEqual(2);

    // 4. TSX component parsed with tree-sitter as 'component'
    const cardCorr = session.correspondences.find((c) => c.title === 'AccountCard');
    expect(cardCorr).toBeDefined();
    const cardEntity = session.entities[cardCorr!.newEntityIds[0]!];
    expect(cardEntity?.kind).toBe('component');

    // 5. Coverage audit catches the stealth edit to computeDebugChecksum!
    expect(session.coverageAudit.unexplainedCorrespondenceIds).toHaveLength(1);
    const unexplainedCorr = session.correspondences.find(
      (c) => c.id === session.coverageAudit.unexplainedCorrespondenceIds[0]
    );
    expect(unexplainedCorr?.title).toBe('computeDebugChecksum');
    expect(session.coverageAudit.coveragePercent).toBeLessThan(100);
    expect(session.coverageAudit.coveragePercent).toBeGreaterThan(70);
  });

  it('handles 2->1 merge hints and reports warnings for hallucinated/missing hint symbols', async () => {
    const oldCode = `export function trimEmail(v: string): string {
  return v.trim().toLowerCase();
}

export function assertValidEmail(v: string): void {
  if (!v.includes('@')) throw new Error('Bad email');
}
`;
    const newCode = `export function sanitizeEmail(v: string): string {
  const cleaned = v.trim().toLowerCase();
  if (!cleaned.includes('@')) throw new Error('Bad email');
  return cleaned;
}
`;
    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'Merge test' },
      filePairs: [
        { path: 'src/email.ts', status: 'modified', oldContent: oldCode, newContent: newCode },
      ],
      input: {
        decisions: [
          {
            id: 'd-merge',
            title: 'Merge email helpers',
            rationale: 'Single pass sanitize + validate',
            category: 'refactor',
          },
        ],
        correspondences: [
          {
            kind: 'merge',
            from: [
              { file: 'src/email.ts', symbol: 'trimEmail' },
              { file: 'src/email.ts', symbol: 'assertValidEmail' },
            ],
            to: [{ file: 'src/email.ts', symbol: 'sanitizeEmail' }],
            decisionId: 'd-merge',
          },
          {
            kind: 'rename',
            from: [{ file: 'src/email.ts', symbol: 'doesNotExist' }],
            to: [{ file: 'src/email.ts', symbol: 'alsoFake' }],
          },
        ],
      },
    });

    const mergeCorr = session.correspondences.find((c) => c.kind === 'merged');
    expect(mergeCorr).toBeDefined();
    expect(mergeCorr!.oldEntityIds).toHaveLength(2);
    expect(mergeCorr!.newEntityIds).toHaveLength(1);
    expect(mergeCorr!.pairDiffs).toHaveLength(2);
    expect(session.coverageAudit.coveragePercent).toBe(100);
    expect(session.coverageAudit.hintWarnings.length).toBeGreaterThanOrEqual(2);
  });

  it('gracefully falls back to line-block mode for unsupported languages', async () => {
    const session = await analyzeFilePairs({
      repoRoot: '/virtual',
      baseline: { kind: 'demo', label: 'Fallback test' },
      filePairs: [
        {
          path: 'docs/notes.md',
          status: 'modified',
          oldContent: '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n',
          newContent: '# Title\n\nFirst paragraph updated.\n\nSecond paragraph.\n',
        },
      ],
    });

    expect(session.files[0]?.parserMode).toBe('line-fallback');
    const changed = session.correspondences.filter((c) => c.kind !== 'unchanged');
    expect(changed.length).toBe(1);
    expect(changed[0]?.lineDelta.added).toBe(1);
    expect(changed[0]?.lineDelta.deleted).toBe(1);
  });
});

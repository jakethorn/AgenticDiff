#!/usr/bin/env node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { DiffSession, PresentDiffInput, ReviewState } from '../core/types.js';
import { SessionService } from './session-service.js';

const APP_URI = 'ui://agentic-diff/app.html';
const MAX_INLINE_RESULT_BYTES = 700_000;

function parseDataDirArg(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
    if (arg.startsWith('--data_dir=')) {
      return arg.slice('--data_dir='.length);
    }
    if ((arg === '--data-dir' || arg === '--data_dir') && argv[i + 1]) {
      return argv[i + 1];
    }
  }
  return undefined;
}

const SymbolRefSchema = z.object({
  file: z.string().describe('Repo-relative file path (e.g. "src/core/matcher.ts")'),
  symbol: z
    .string()
    .describe('Symbol name or qualified name (e.g. "matchWorkspace" or "DiffMatcher.match")'),
});

const DecisionInputSchema = z.object({
  id: z.string().optional().describe('Optional stable decision ID (e.g. "d1")'),
  title: z.string().describe('Short imperative title of this logical change decision'),
  rationale: z
    .string()
    .describe(
      'Detailed explanation of why this change was made, what problem it solves, and key trade-offs (supports multi-paragraph text)'
    ),
  category: z
    .enum([
      'feature',
      'bugfix',
      'refactor',
      'performance',
      'types',
      'cleanup',
      'tests',
      'docs',
      'other',
    ])
    .optional()
    .default('other'),
  files: z.array(z.string()).optional().describe('Repo-relative file paths touched by this decision'),
  symbols: z
    .array(z.string())
    .optional()
    .describe('Symbol names or qualified names touched by this decision'),
});

const CorrespondenceHintSchema = z.object({
  kind: z.enum(['rename', 'move', 'split', 'merge']),
  from: z.array(SymbolRefSchema).min(1).describe('Original symbol(s) before edit'),
  to: z.array(SymbolRefSchema).min(1).describe('Resulting symbol(s) after edit'),
  decisionId: z.string().optional().describe('Optional decision ID this transform belongs to'),
  note: z.string().optional().describe('Brief explanation of this rename, move, split, or merge'),
});

const TestCaseInputSchema = z.object({
  id: z.string().optional().describe('Optional stable test case ID'),
  name: z.string().describe('Test case name or description'),
  status: z.enum(['passed', 'failed', 'skipped']),
  durationMs: z.number().optional().describe('Execution duration in milliseconds'),
  isNew: z.boolean().optional().describe('True if this test case was added or updated for this diff'),
  failureMessage: z.string().optional().describe('Assertion error or stack trace when status is failed'),
});

const TestSuiteInputSchema = z.object({
  id: z.string().optional().describe('Optional stable suite ID'),
  name: z.string().describe('Suite name or test file path (e.g. "tests/uml-view.test.ts")'),
  kind: z.enum(['unit', 'integration', 'e2e']).optional().default('unit'),
  filePath: z.string().optional().describe('Optional repo-relative path to the test file'),
  command: z.string().optional().describe('Exact test command executed'),
  durationMs: z.number().optional().describe('Suite execution duration in milliseconds'),
  passed: z.number().optional().describe('Passed count when individual cases are omitted'),
  failed: z.number().optional().describe('Failed count when individual cases are omitted'),
  skipped: z.number().optional().describe('Skipped count when individual cases are omitted'),
  cases: z.array(TestCaseInputSchema).optional().describe('Individual test case results'),
  decisionIds: z.array(z.string()).optional().describe('Decision IDs verified by this suite'),
  output: z.string().optional().describe('Optional console output snippet for this suite'),
});

const BuildCheckInputSchema = z.object({
  id: z.string().optional().describe('Optional stable check ID'),
  name: z.string().describe('Check name (e.g. "TypeScript typecheck", "Vite UI build")'),
  kind: z.enum(['typecheck', 'build', 'lint', 'other']).optional().default('other'),
  command: z.string().optional().describe('Exact command executed'),
  status: z.enum(['passed', 'failed']),
  durationMs: z.number().optional().describe('Check duration in milliseconds'),
  summary: z.string().optional().describe('Short summary of the check outcome'),
  output: z.string().optional().describe('Optional command output snippet'),
});

const ManualCheckInputSchema = z.object({
  id: z.string().optional().describe('Optional stable manual check ID'),
  title: z.string().describe('Short title of the manual or browser verification performed'),
  kind: z.enum(['manual', 'browser', 'visual']).optional().default('manual'),
  status: z.enum(['passed', 'failed', 'skipped']),
  expected: z.string().optional().describe('Expected behavior verified'),
  observed: z.string().describe('Actual observed result (supports multi-paragraph notes)'),
  decisionIds: z.array(z.string()).optional().describe('Decision IDs verified by this check'),
  filePaths: z.array(z.string()).optional().describe('Repo-relative files verified by this check'),
});

const TestReportInputSchema = z.object({
  summaryText: z.string().optional().describe('Optional high-level verification summary'),
  suites: z.array(TestSuiteInputSchema).optional().describe('Automated unit/integration/e2e test suites run'),
  checks: z.array(BuildCheckInputSchema).optional().describe('Typecheck, build, or lint commands run'),
  manualChecks: z.array(ManualCheckInputSchema).optional().describe('Manual, browser, or visual checks performed'),
});

const ReviewCommentSchema = z.object({
  id: z.string(),
  targetType: z.enum(['decision', 'correspondence', 'general']),
  targetId: z.string(),
  targetLabel: z.string(),
  filePath: z.string().optional(),
  lineRange: z.string().optional(),
  body: z.string(),
  createdAt: z.string(),
});

const ReviewStateSchema = z.object({
  sessionId: z.string(),
  updatedAt: z.string(),
  decisionStatus: z.record(z.enum(['pending', 'approved', 'flagged'])),
  correspondenceStatus: z.record(z.enum(['pending', 'approved', 'flagged'])),
  comments: z.array(ReviewCommentSchema),
});

function buildSessionSummaryText(session: DiffSession): string {
  const changed = session.correspondences.filter((c) => c.kind !== 'unchanged');
  const audit = session.coverageAudit;
  const lines = [
    `Semantic Diff ready (session: ${session.sessionId})`,
    `Baseline: ${session.baseline.label}`,
    `Summary: ${session.summary}`,
    `Files: ${session.files.length} | Semantic changes: ${changed.length} | Decisions: ${session.decisions.length}`,
  ];
  if (audit.hasAgentMetadata) {
    lines.push(
      `Coverage audit: ${audit.coveragePercent}% (${audit.mappedChangedLines}/${audit.totalChangedLines} changed lines explained, ${audit.unexplainedCorrespondenceIds.length} unexplained symbol${audit.unexplainedCorrespondenceIds.length === 1 ? '' : 's'})`
    );
  } else {
    lines.push(
      `Mode: Pure AST semantic diff (no agent decisions supplied yet; ${changed.length} semantic change${changed.length === 1 ? '' : 's'} detected)`
    );
  }
  if (audit.hintWarnings.length > 0) {
    lines.push(`Hint warnings: ${audit.hintWarnings.join(' | ')}`);
  }
  if (session.testReport) {
    const t = session.testReport.totals;
    lines.push(
      `Verification: ${t.passedCases}/${t.totalCases} tests passed, ${t.passedChecks}/${t.totalChecks} build checks passed, ${t.passedManual}/${t.totalManual} manual checks passed${t.hasFailures ? ' (FAILURES PRESENT)' : ''}`
    );
  }
  return lines.join('\n');
}

function makeStructuredPayload(session: DiffSession): Record<string, unknown> {
  const serialized = JSON.stringify(session);
  if (Buffer.byteLength(serialized, 'utf8') <= MAX_INLINE_RESULT_BYTES) {
    return { session, deferred: false };
  }
  return {
    sessionId: session.sessionId,
    deferred: true,
    summary: session.summary,
  };
}

export function createMcpServer(service: SessionService): McpServer {
  const server = new McpServer({
    name: 'agentic-diff',
    version: '0.1.0',
  });

  // 1. Register the self-contained single-file HTML MCP App UI resource
  registerAppResource(
    server,
    'Semantic Diff Viewer',
    APP_URI,
    {
      description: 'Interactive AST-aware, agent-decision semantic diff viewer',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await service.resolveUiHtml();
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    }
  );

  // 2. Model-callable tool: snapshot_baseline (for isolating edits on dirty trees)
  server.registerTool(
    'snapshot_baseline',
    {
      title: 'Snapshot Baseline Before Edits',
      description:
        'Captures a lightweight snapshot of target files (or all currently dirty files) before editing so present_diff can isolate only this turn/task edits on an already-dirty git working tree.',
      inputSchema: {
        repoPath: z.string().optional().describe('Absolute path to repository root (defaults to cwd)'),
        files: z
          .array(z.string())
          .optional()
          .describe('Specific repo-relative file paths to snapshot; omit to snapshot all dirty files'),
        label: z.string().optional().describe('Human-readable label for this snapshot'),
      },
    },
    async (args) => {
      const meta = await service.createSnapshot(args.repoPath, args.files, args.label);
      return {
        content: [
          {
            type: 'text',
            text: `Saved baseline snapshot ${meta.snapshotId} (${meta.fileCount} files in ${meta.repoRoot}). Pass snapshotId: "${meta.snapshotId}" to present_diff after editing.`,
          },
        ],
        structuredContent: meta as unknown as Record<string, unknown>,
      };
    }
  );

  // 3. Model-callable + UI tool: present_diff
  registerAppTool(
    server,
    'present_diff',
    {
      title: 'Present Semantic Diff',
      description:
        'Analyzes actual git/snapshot code changes with Tree-sitter AST alignment, overlays your logical decisions and rename/move/split/merge hints, verifies 100% changed-line coverage, and opens the interactive Semantic Diff viewer.',
      inputSchema: {
        repoPath: z.string().optional().describe('Repository path (defaults to current working directory)'),
        baseline: z
          .string()
          .optional()
          .describe('Git ref to diff against (default: "HEAD"). Ignored when snapshotId is set.'),
        snapshotId: z
          .string()
          .optional()
          .describe('Snapshot ID from snapshot_baseline to diff against instead of git'),
        summary: z.string().optional().describe('One-sentence executive summary of the overall change'),
        decisions: z
          .array(DecisionInputSchema)
          .optional()
          .describe('Logical decisions grouping the changes with rationale'),
        correspondences: z
          .array(CorrespondenceHintSchema)
          .optional()
          .describe('Explicit symbol rename, move, split (1->N), or merge (N->1) hints'),
        testReport: TestReportInputSchema.optional().describe(
          'Optional structured test & verification report (automated suites, build/typecheck checks, and manual/browser checks)'
        ),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Semantic Diff' }],
        },
      },
    },
    async (args) => {
      const input: PresentDiffInput = {
        repoPath: args.repoPath,
        baseline: args.baseline,
        snapshotId: args.snapshotId,
        summary: args.summary,
        decisions: args.decisions,
        correspondences: args.correspondences,
        testReport: args.testReport,
      };
      const { session } = await service.analyzeRepository(input);
      return {
        content: [{ type: 'text', text: buildSessionSummaryText(session) }],
        structuredContent: makeStructuredPayload(session),
      };
    }
  );

  // 4. Entrypoint + model tool: open_diff_viewer (zero-arg safe for side pane & sidebar)
  registerAppTool(
    server,
    'open_diff_viewer',
    {
      title: 'Semantic Diff',
      description:
        'Opens the Semantic Diff viewer. Shows the latest agent-annotated diff session if available, or analyzes the current git working tree against HEAD using pure AST semantic matching.',
      inputSchema: {
        repoPath: z.string().optional().describe('Optional repository path (defaults to cwd)'),
        baseline: z.string().optional().describe('Optional git ref (defaults to HEAD)'),
        demo: z
          .union([z.boolean(), z.enum(['ts', 'cpp'])])
          .optional()
          .describe('When true or "ts"/"cpp", loads the built-in refactor showcase fixture'),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Semantic Diff' },
            { type: 'global', title: 'Semantic Diff' },
          ],
        },
      },
    },
    async (args) => {
      let session: DiffSession | null = null;
      if (args.demo) {
        const demoId = args.demo === 'cpp' ? 'cpp' : 'ts';
        session = (await service.createDemoSession(demoId)).session;
      } else if (!args.repoPath && !args.baseline) {
        session = await service.getSession();
      }
      if (!session) {
        session = (
          await service.analyzeRepository({
            repoPath: args.repoPath,
            baseline: args.baseline ?? 'HEAD',
          })
        ).session;
      }
      return {
        content: [{ type: 'text', text: buildSessionSummaryText(session) }],
        structuredContent: makeStructuredPayload(session),
      };
    }
  );

  // 5. App-only tools (hidden from model, callable by UI iframe)
  registerAppTool(
    server,
    'app_get_session',
    {
      title: 'Get Diff Session',
      description: 'App-only tool to fetch the complete DiffSession payload.',
      inputSchema: {
        sessionId: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const session = await service.getSession(args.sessionId);
      if (!session) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Session not found: ${args.sessionId ?? 'latest'}` }],
        };
      }
      return {
        content: [{ type: 'text', text: `Loaded session ${session.sessionId}` }],
        structuredContent: { session } as Record<string, unknown>,
      };
    }
  );

  registerAppTool(
    server,
    'app_get_raw_diff',
    {
      title: 'Get Raw File Diff',
      description: 'App-only tool to fetch raw unified & line diff for one file.',
      inputSchema: {
        sessionId: z.string(),
        filePath: z.string(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const rawDiff = await service.getRawDiff(args.sessionId, args.filePath);
      if (!rawDiff) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Raw diff not found for ${args.filePath}` }],
        };
      }
      return {
        content: [{ type: 'text', text: `Raw diff for ${args.filePath}` }],
        structuredContent: { rawDiff } as Record<string, unknown>,
      };
    }
  );

  registerAppTool(
    server,
    'app_save_review_state',
    {
      title: 'Save Review State',
      description: 'App-only tool to persist approvals, flags, and comments to disk.',
      inputSchema: {
        sessionId: z.string(),
        reviewState: ReviewStateSchema,
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const saved = await service.saveReviewState(
        args.sessionId,
        args.reviewState as ReviewState
      );
      return {
        content: [{ type: 'text', text: `Saved review state for ${args.sessionId}` }],
        structuredContent: { reviewState: saved } as Record<string, unknown>,
      };
    }
  );

  registerAppTool(
    server,
    'app_reanalyze',
    {
      title: 'Reanalyze Diff',
      description: 'App-only tool to switch baseline ref/snapshot or refresh from disk.',
      inputSchema: {
        repoPath: z.string().optional(),
        baseline: z.string().optional(),
        snapshotId: z.string().optional(),
        demoId: z.enum(['ts', 'cpp']).optional(),
        preserveDecisionsFromSessionId: z.string().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      const session = await service.reanalyze(args);
      return {
        content: [{ type: 'text', text: buildSessionSummaryText(session) }],
        structuredContent: { session } as Record<string, unknown>,
      };
    }
  );

  return server;
}

export async function runMcpServer(argv: string[] = process.argv.slice(2)): Promise<void> {
  const dataDir = parseDataDirArg(argv);
  const service = new SessionService(dataDir);
  const server = createMcpServer(service);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[agentic-diff] MCP server connected on stdio');
}

function isDirectEntry(): boolean {
  const invoked = process.argv[1];
  if (!invoked) return false;
  try {
    return fs.realpathSync(invoked) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return invoked.endsWith('mcp-server.js') || invoked.endsWith('mcp-server.ts');
  }
}

if (isDirectEntry()) {
  runMcpServer().catch((err) => {
    console.error('[agentic-diff] Fatal error:', err);
    process.exit(1);
  });
}

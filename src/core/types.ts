export type EntityKind =
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'namespace'
  | 'struct'
  | 'union'
  | 'variable'
  | 'component'
  | 'import_group'
  | 'export_group'
  | 'macro'
  | 'preprocessor_block'
  | 'block';

export interface CodeEntity {
  id: string;
  side: 'old' | 'new';
  filePath: string;
  language: string;
  kind: EntityKind;
  name: string;
  qualifiedName: string;
  signature: string;
  signatureHash: string;
  startLine: number;
  endLine: number;
  headerLine: number;
  sourceText: string;
  parentQualifiedName?: string;
  exported?: boolean;
}

export type CorrespondenceKind =
  | 'unchanged'
  | 'modified'
  | 'renamed'
  | 'moved'
  | 'renamed_and_moved'
  | 'split'
  | 'merged'
  | 'added'
  | 'deleted';

export type CorrespondenceSource =
  | 'agent'
  | 'ast_exact'
  | 'ast_similarity'
  | 'line_fallback';

export interface InlineSpan {
  text: string;
  type: 'equal' | 'insert' | 'delete';
}

export interface DiffLine {
  type: 'context' | 'add' | 'delete' | 'modify';
  oldLine?: number;
  newLine?: number;
  oldText?: string;
  newText?: string;
  oldSpans?: InlineSpan[];
  newSpans?: InlineSpan[];
}

export interface IntraDiff {
  lines: DiffLine[];
  addedCount: number;
  deletedCount: number;
  unchangedCount: number;
}

export interface SplitMergePairDiff {
  oldEntityId: string;
  newEntityId: string;
  similarity: number;
  diff: IntraDiff;
}

export interface CrossFileLink {
  targetCorrespondenceId: string;
  kind: 'declaration_definition' | 'interface_implementation' | 'type_usage' | 'related';
  label: string;
}

export interface Correspondence {
  id: string;
  kind: CorrespondenceKind;
  source: CorrespondenceSource;
  confidence: number;
  oldEntityIds: string[];
  newEntityIds: string[];
  filePaths: string[];
  primaryFilePath: string;
  title: string;
  subtitle?: string;
  lineDelta: {
    added: number;
    deleted: number;
  };
  changedLineCount: number;
  intraDiff: IntraDiff;
  pairDiffs?: SplitMergePairDiff[];
  decisionIds: string[];
  crossFileLinks: CrossFileLink[];
  agentNote?: string;
}

export type DecisionCategory =
  | 'feature'
  | 'bugfix'
  | 'refactor'
  | 'performance'
  | 'types'
  | 'cleanup'
  | 'tests'
  | 'docs'
  | 'other';

export interface AgentDecision {
  id: string;
  title: string;
  rationale: string;
  category: DecisionCategory;
  correspondenceIds: string[];
  filePaths: string[];
  lineDelta: {
    added: number;
    deleted: number;
  };
  warnings: string[];
}

export interface AgentDecisionInput {
  id?: string;
  title: string;
  rationale: string;
  category?: DecisionCategory;
  files?: string[];
  symbols?: string[];
}

export interface SymbolRefInput {
  file: string;
  symbol: string;
}

export interface AgentCorrespondenceHint {
  kind: 'rename' | 'move' | 'split' | 'merge';
  from: SymbolRefInput[];
  to: SymbolRefInput[];
  decisionId?: string;
  note?: string;
}

export type TestCaseStatus = 'passed' | 'failed' | 'skipped';
export type TestSuiteKind = 'unit' | 'integration' | 'e2e';
export type BuildCheckKind = 'typecheck' | 'build' | 'lint' | 'other';
export type ManualCheckKind = 'manual' | 'browser' | 'visual';

export interface TestCaseInput {
  id?: string;
  name: string;
  status: TestCaseStatus;
  durationMs?: number;
  isNew?: boolean;
  failureMessage?: string;
}

export interface TestSuiteInput {
  id?: string;
  name: string;
  kind?: TestSuiteKind;
  filePath?: string;
  command?: string;
  durationMs?: number;
  passed?: number;
  failed?: number;
  skipped?: number;
  cases?: TestCaseInput[];
  decisionIds?: string[];
  output?: string;
}

export interface BuildCheckInput {
  id?: string;
  name: string;
  kind?: BuildCheckKind;
  command?: string;
  status: 'passed' | 'failed';
  durationMs?: number;
  summary?: string;
  output?: string;
}

export interface ManualCheckInput {
  id?: string;
  title: string;
  kind?: ManualCheckKind;
  status: TestCaseStatus;
  expected?: string;
  observed: string;
  decisionIds?: string[];
  filePaths?: string[];
}

export interface TestReportInput {
  summaryText?: string;
  suites?: TestSuiteInput[];
  checks?: BuildCheckInput[];
  manualChecks?: ManualCheckInput[];
}

export interface TestCaseResult {
  id: string;
  name: string;
  status: TestCaseStatus;
  durationMs?: number;
  isNew?: boolean;
  failureMessage?: string;
}

export interface TestSuiteResult {
  id: string;
  name: string;
  kind: TestSuiteKind;
  filePath?: string;
  command?: string;
  durationMs?: number;
  passed: number;
  failed: number;
  skipped: number;
  cases: TestCaseResult[];
  decisionIds: string[];
  output?: string;
}

export interface BuildCheckResult {
  id: string;
  name: string;
  kind: BuildCheckKind;
  command?: string;
  status: 'passed' | 'failed';
  durationMs?: number;
  summary?: string;
  output?: string;
}

export interface ManualCheckResult {
  id: string;
  title: string;
  kind: ManualCheckKind;
  status: TestCaseStatus;
  expected?: string;
  observed: string;
  decisionIds: string[];
  filePaths: string[];
}

export interface TestReportSummary {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  skippedCases: number;
  newCases: number;
  totalChecks: number;
  passedChecks: number;
  failedChecks: number;
  totalManual: number;
  passedManual: number;
  failedManual: number;
  hasFailures: boolean;
}

export interface TestReport {
  summaryText?: string;
  suites: TestSuiteResult[];
  checks: BuildCheckResult[];
  manualChecks: ManualCheckResult[];
  totals: TestReportSummary;
}

export interface PresentDiffInput {
  repoPath?: string;
  baseline?: string;
  snapshotId?: string;
  summary?: string;
  decisions?: AgentDecisionInput[];
  correspondences?: AgentCorrespondenceHint[];
  testReport?: TestReportInput;
}

export interface CoverageAudit {
  totalChangedLines: number;
  mappedChangedLines: number;
  unexplainedChangedLines: number;
  coveragePercent: number;
  unexplainedCorrespondenceIds: string[];
  hasAgentMetadata: boolean;
  hintWarnings: string[];
}

export interface FileSummary {
  path: string;
  oldPath?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  language: string;
  parserMode: 'tree-sitter' | 'line-fallback';
  addedLines: number;
  deletedLines: number;
  correspondenceIds: string[];
  decisionIds: string[];
  unexplainedCount: number;
}

export type ApprovalStatus = 'pending' | 'approved' | 'flagged';

export interface ReviewComment {
  id: string;
  targetType: 'decision' | 'correspondence' | 'general';
  targetId: string;
  targetLabel: string;
  filePath?: string;
  lineRange?: string;
  body: string;
  createdAt: string;
}

export interface ReviewState {
  sessionId: string;
  updatedAt: string;
  decisionStatus: Record<string, ApprovalStatus>;
  correspondenceStatus: Record<string, ApprovalStatus>;
  comments: ReviewComment[];
}

export type BaselineInfo =
  | { kind: 'git'; ref: string; commitShort?: string; label: string }
  | { kind: 'snapshot'; snapshotId: string; label: string; createdAt: string }
  | { kind: 'demo'; demoId?: string; label: string };

export interface SnapshotMeta {
  snapshotId: string;
  repoRoot: string;
  createdAt: string;
  label?: string;
  fileCount: number;
  files: string[];
}

export interface FileContextData {
  oldLines: Record<number, string>;
  newLines: Record<number, string>;
  newToOldUnchanged: Record<number, number>;
  oldToNewUnchanged: Record<number, number>;
  totalOldLines: number;
  totalNewLines: number;
}

export type UmlVisibility = 'public' | 'protected' | 'private';
export type UmlNodeKind = 'class' | 'struct' | 'interface' | 'enum' | 'file';
export type UmlChangeKind =
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'signature_changed'
  | 'body_changed'
  | 'unchanged';
export type UmlMemberKind = 'field' | 'method' | 'function' | 'enum_value';
export type UmlEdgeKind = 'extends' | 'implements' | 'composition' | 'dependency';
export type UmlEdgeChangeKind = 'added' | 'deleted' | 'unchanged';

export interface UmlMember {
  id: string;
  kind: UmlMemberKind;
  name: string;
  oldName?: string;
  visibility: UmlVisibility;
  typeText?: string;
  signature: string;
  oldSignature?: string;
  changeKind: UmlChangeKind;
  correspondenceIds: string[];
  filePaths: string[];
  decisionIds: string[];
  lineRange?: { filePath: string; startLine: number; endLine: number };
}

export interface UmlNode {
  id: string;
  kind: UmlNodeKind;
  name: string;
  qualifiedName: string;
  namespace?: string;
  filePaths: string[];
  changeKind: 'added' | 'deleted' | 'modified' | 'renamed';
  oldName?: string;
  fields: UmlMember[];
  methods: UmlMember[];
  unchangedPublicCount: number;
  correspondenceIds: string[];
  decisionIds: string[];
  unexplainedCount: number;
  lineDelta: { added: number; deleted: number };
}

export interface UmlEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  kind: UmlEdgeKind;
  changeKind: UmlEdgeChangeKind;
  label?: string;
}

export interface UmlGraph {
  nodes: UmlNode[];
  edges: UmlEdge[];
}

export interface DiffSession {
  sessionId: string;
  repoRoot: string;
  baseline: BaselineInfo;
  availableBaselines: BaselineInfo[];
  generatedAt: string;
  summary: string;
  files: FileSummary[];
  fileContexts: Record<string, FileContextData>;
  entities: Record<string, CodeEntity>;
  correspondences: Correspondence[];
  decisions: AgentDecision[];
  coverageAudit: CoverageAudit;
  reviewState: ReviewState;
  umlGraph?: UmlGraph;
  testReport?: TestReport;
}

export interface FileDiffPair {
  path: string;
  oldPath?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  oldContent: string;
  newContent: string;
}

export interface RawFileDiff {
  path: string;
  oldPath?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  unifiedPatch: string;
  lines: DiffLine[];
  addedLines: number;
  deletedLines: number;
}

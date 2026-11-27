import type { DiffSession, ReviewState } from '../core/types.js';

export function formatReviewForAgent(session: DiffSession, review: ReviewState): string {
  const lines: string[] = [
    `## Semantic Diff Review (${session.baseline.label})`,
    '',
  ];

  const corrById = new Map(session.correspondences.map((c) => [c.id, c]));

  // Decisions summary
  const decisionStatuses = session.decisions.filter(
    (d) => (review.decisionStatus[d.id] ?? 'pending') !== 'pending'
  );
  if (decisionStatuses.length > 0) {
    lines.push('### Decisions');
    for (const d of decisionStatuses) {
      const status = review.decisionStatus[d.id]!;
      const icon = status === 'approved' ? 'APPROVED' : 'FLAGGED';
      lines.push(`- **[${icon}]** ${d.title} (${d.filePaths.join(', ') || 'multiple files'})`);
    }
    lines.push('');
  }

  // Symbol-level approvals / flags
  const flaggedSymbols = Object.entries(review.correspondenceStatus).filter(
    ([, s]) => s === 'flagged'
  );
  const approvedSymbols = Object.entries(review.correspondenceStatus).filter(
    ([, s]) => s === 'approved'
  );

  if (flaggedSymbols.length > 0) {
    lines.push('### Flagged Symbols (Needs Revision)');
    for (const [id] of flaggedSymbols) {
      const corr = corrById.get(id);
      if (!corr) continue;
      lines.push(
        `- **${corr.title}** (\`${corr.primaryFilePath}\`${corr.subtitle ? ` — ${corr.subtitle}` : ''})`
      );
    }
    lines.push('');
  }

  if (approvedSymbols.length > 0) {
    lines.push('### Approved Symbols');
    for (const [id] of approvedSymbols) {
      const corr = corrById.get(id);
      if (!corr) continue;
      lines.push(`- ${corr.title} (\`${corr.primaryFilePath}\`)`);
    }
    lines.push('');
  }

  // Comments
  if (review.comments.length > 0) {
    lines.push('### Review Comments');
    for (const c of review.comments) {
      const loc = c.filePath ? ` (\`${c.filePath}\`${c.lineRange ? ` ${c.lineRange}` : ''})` : '';
      lines.push(`- **${c.targetLabel}**${loc}: ${c.body}`);
    }
    lines.push('');
  }

  // Unexplained changes callout
  if (
    session.coverageAudit.hasAgentMetadata &&
    session.coverageAudit.unexplainedCorrespondenceIds.length > 0
  ) {
    lines.push('### Unexplained Changes Detected by Coverage Audit');
    for (const id of session.coverageAudit.unexplainedCorrespondenceIds) {
      const corr = corrById.get(id);
      if (!corr) continue;
      lines.push(`- **${corr.title}** (\`${corr.primaryFilePath}\`, +${corr.lineDelta.added}/-${corr.lineDelta.deleted})`);
    }
    lines.push('');
  }

  if (lines.length <= 2) {
    lines.push('Reviewed the current semantic diff. Please confirm or address any remaining items.');
  } else {
    lines.push('Please address the flagged items and comments above, then call `present_diff` to refresh the view.');
  }

  return lines.join('\n');
}

export function formatExplainRequestForAgent(session: DiffSession): string {
  const changed = session.correspondences.filter((c) => c.kind !== 'unchanged');
  const symbolBullets = changed
    .slice(0, 25)
    .map(
      (c) =>
        `- \`${c.primaryFilePath}\` — **${c.title}** (${c.kind}, +${c.lineDelta.added}/-${c.lineDelta.deleted})`
    )
    .join('\n');

  return [
    `Please group and explain the current changes against baseline \`${session.baseline.label}\` by calling \`present_diff\` with logical decisions, any rename/move/split/merge correspondence hints, and a \`testReport\` summarizing automated tests, build checks, and manual checks you ran.`,
    '',
    'Detected semantic changes:',
    symbolBullets || '(no changes detected)',
  ].join('\n');
}

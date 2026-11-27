import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, FileText, Search, X } from 'lucide-react';

export type HowToBlock =
  | { kind: 'p'; text: string }
  | { kind: 'bullets'; items: Array<{ lead?: string; text: string }> }
  | { kind: 'steps'; items: Array<{ lead?: string; text: string }> }
  | { kind: 'callout'; label: string; text: string }
  | { kind: 'code'; language?: string; code: string };

export interface HowToSection {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  blocks: HowToBlock[];
}

export const HOW_TO_SECTIONS: HowToSection[] = [
  {
    id: 'getting-started',
    title: 'Getting Started',
    summary: 'Overview landing view, baselines, and refreshing',
    keywords: ['start', 'overview', 'baseline', 'head', 'refresh', 'intro', 'sidebar'],
    blocks: [
      {
        kind: 'p',
        text: 'AgenticDiff is a semantic code review viewer built for AI-assisted and manual changes. Instead of dropping you straight into raw line-by-line patches, it groups edits into logical decisions, symbol-level diffs, architecture diagrams, and verification reports.',
      },
      {
        kind: 'bullets',
        items: [
          {
            lead: 'Start in Overview:',
            text: 'Selecting All Changes shows a quick summary of decision counts, changed files, and test status. Pick any individual decision or file in the left sidebar to inspect its semantic diff.',
          },
          {
            lead: 'Switch baselines:',
            text: 'Use the baseline dropdown in the top bar to compare your working tree against HEAD, an earlier commit (such as HEAD~1), another branch, or a saved Snapshot.',
          },
          {
            lead: 'Refresh from disk:',
            text: 'Click the Refresh icon next to the baseline selector after editing, reverting, or committing files. If all changes are committed or reverted, stale decisions and test reports clear automatically.',
          },
        ],
      },
    ],
  },
  {
    id: 'navigating-tabs',
    title: 'Navigating the Tabs',
    summary: 'What Overview, Decisions, Files, UML Diff, and Tests do',
    keywords: ['tabs', 'overview', 'decisions', 'files', 'uml diff', 'tests', 'pan', 'zoom'],
    blocks: [
      {
        kind: 'p',
        text: 'Each tab in the top bar focuses on one part of your review so you can move from high-level intent down to exact code lines:',
      },
      {
        kind: 'bullets',
        items: [
          {
            lead: 'Overview:',
            text: 'Your home workspace with a summary page on All Changes, plus a unified sidebar listing both Decisions and changed Files.',
          },
          {
            lead: 'Decisions:',
            text: 'Full-width master-detail view for reading each logical decision rationale, leaving comments, approving or flagging, and jumping straight to related files.',
          },
          {
            lead: 'Files:',
            text: 'Traditional raw file diffs with unified or side-by-side layout toggles, expand/collapse controls, and a collapsible file tree.',
          },
          {
            lead: 'UML Diff:',
            text: 'Interactive class, interface, struct, and dependency diagram showing added, modified, and removed symbols. Scroll to zoom, drag with the middle mouse button (or background drag) to pan, and click any node or member to open its side diff preview.',
          },
          {
            lead: 'Tests:',
            text: 'Structured verification report showing automated test suites, build/typecheck status, and manual checks attached to the diff.',
          },
        ],
      },
    ],
  },
  {
    id: 'decisions-and-audit',
    title: 'Decisions & Coverage Audit',
    summary: '100% Explained badge, Unexplained Changes, and Pure AST Mode',
    keywords: ['decisions', 'coverage', 'audit', 'explained', 'unexplained', 'pure ast', 'ask agent'],
    blocks: [
      {
        kind: 'p',
        text: 'When an AI agent presents its work via AgenticDiff, it groups related file and symbol edits into Decisions explaining why each change was made. AgenticDiff then deterministically audits every changed line against those decisions.',
      },
      {
        kind: 'bullets',
        items: [
          {
            lead: '100% Explained (green pill):',
            text: 'Every changed line in the diff is accounted for by at least one agent decision.',
          },
          {
            lead: 'Unexplained Changes (amber alert):',
            text: 'One or more changed symbols or lines were not mentioned by any decision. Click the amber pill or the Unexplained Changes item in the sidebar to inspect them closely.',
          },
          {
            lead: 'Pure AST Mode:',
            text: 'When no AI decisions are attached yet (for example, when inspecting manual edits), AgenticDiff still aligns renamed, moved, and modified symbols deterministically. Click Ask Agent to Explain in the top bar to ask your AI to group and explain the current diff.',
          },
        ],
      },
    ],
  },
  {
    id: 'reviewing-changes',
    title: 'Approving, Flagging & Commenting',
    summary: 'How to review decisions, files, and read sidebar indicators',
    keywords: ['approve', 'flag', 'comment', 'review', 'tick', 'green', 'red', 'note', 'status'],
    blocks: [
      {
        kind: 'p',
        text: 'As you inspect changes, mark items as approved or flagged and leave comments anywhere you want clarification or revisions.',
      },
      {
        kind: 'bullets',
        items: [
          {
            lead: 'Approve (green tick):',
            text: 'Click Approve Decision on a decision banner or the checkmark button on a file diff card to mark it reviewed. Clicking it again toggles it back to pending.',
          },
          {
            lead: 'Flag (red flag):',
            text: 'Click Flag on a decision or file to highlight something that needs attention or changes from your AI assistant.',
          },
          {
            lead: 'Leave targeted comments:',
            text: 'Use the Comments box inside any Decision banner, click the comment icon on a File diff card, or click + Add Note in the bottom bar for general review feedback.',
          },
          {
            lead: 'Read sidebar icons:',
            text: 'File icons are color-coded by git status — green for added, neutral grey for modified, red for deleted, and purple for renamed. Your review status appears on the right edge as a green tick (approved) or red flag (flagged).',
          },
        ],
      },
      {
        kind: 'callout',
        label: 'Tip',
        text: 'In Overview, clicking a decision collapses its related file cards by default so you can read the rationale first and expand files one at a time.',
      },
    ],
  },
  {
    id: 'sending-to-ai',
    title: 'Sending Feedback Back to Your AI',
    summary: 'Passing approvals, flags, and comments to trigger a response',
    keywords: ['ai', 'agent', 'send review', 'copy review markdown', 'prompt', 'response', 'feedback', 'mcp', 'clipboard'],
    blocks: [
      {
        kind: 'p',
        text: 'Once you have approved, flagged, or commented on changes, AgenticDiff formats your entire review into clean, structured Markdown that your AI model can act on immediately.',
      },
      {
        kind: 'steps',
        items: [
          {
            lead: 'Finish marking items:',
            text: 'Check the bottom bar counter to verify your approved count, flagged count, and comments.',
          },
          {
            lead: 'Send or copy your review:',
            text: 'Click Send Review to Agent (when running inside an MCP-connected IDE) to post your review straight into the conversation and trigger a response. In standalone browser preview, click Copy Review Markdown and paste it into your AI chat.',
          },
          {
            lead: 'Ask the AI to explain an unannotated diff:',
            text: 'If you are in Pure AST Mode, click Ask Agent to Explain in the top-right bar to send or copy a ready-made prompt listing the changed symbols so your AI can call present_diff with grouped decisions.',
          },
        ],
      },
      {
        kind: 'code',
        language: 'markdown',
        code: `## Code Review Feedback (HEAD a895b40)

### Flagged Decisions
- **Add TestReport normalizer** — Please handle negative durationMs values.

### File Comments
- \`src/ui/App.tsx\` — Can we keep the Tests tab at the far right?

### General Notes
- Everything else looks clean once the flagged item is addressed.`,
      },
    ],
  },
  {
    id: 'understanding-tests',
    title: 'Understanding the Tests Tab',
    summary: 'Unit/integration/e2e suites, build checks, manual checks, and filters',
    keywords: ['tests', 'unit', 'integration', 'e2e', 'typecheck', 'build', 'lint', 'manual', 'browser', 'visual', 'failed', 'new', 'trace'],
    blocks: [
      {
        kind: 'p',
        text: 'The Tests tab displays verification results attached to the diff, organized into three layers so you can tell automated proof apart from build checks and manual testing:',
      },
      {
        kind: 'bullets',
        items: [
          {
            lead: 'Test Suites (unit, integration, e2e):',
            text: 'Automated test runs grouped by suite or file. Individual test cases show pass, fail, or skip status, duration, inline failure traces when a test breaks, and a "new" badge for newly added tests.',
          },
          {
            lead: 'Build & Checks (typecheck, build, lint, custom):',
            text: 'Non-test verification commands such as strict TypeScript typechecking, bundler builds, or linters, along with their command line and output summary.',
          },
          {
            lead: 'Manual Checks (browser, manual, visual):',
            text: 'Interactive or visual verification steps run in a live browser or app, listing the Expected behavior alongside what was actually Observed.',
          },
        ],
      },
      {
        kind: 'bullets',
        items: [
          {
            lead: 'Filter quickly:',
            text: 'Use the All, Failed, and New chips in the Tests sidebar (plus the search box) to isolate failing checks or newly added test cases.',
          },
          {
            lead: 'Jump to context:',
            text: 'Click any Verifies pill to open the related Decision, or click Open in Files to inspect the test file diff directly.',
          },
        ],
      },
    ],
  },
  {
    id: 'baselines-and-settings',
    title: 'Baselines, Snapshots & Settings',
    summary: 'Isolating AI edits on dirty repos, context lines, and themes',
    keywords: ['baseline', 'snapshot', 'dirty', 'settings', 'theme', 'dark', 'light', 'context', 'buffer', 'lines'],
    blocks: [
      {
        kind: 'p',
        text: 'AgenticDiff works cleanly even when you already have uncommitted edits in your repository before asking an AI to make changes.',
      },
      {
        kind: 'bullets',
        items: [
          {
            lead: 'Snapshots for dirty working trees:',
            text: 'When an AI agent calls snapshot_baseline before editing, AgenticDiff captures the pre-edit file contents so you can switch the baseline dropdown to that Snapshot and review only what the agent changed.',
          },
          {
            lead: 'Context buffer lines:',
            text: 'Open Settings (gear icon in the top-right corner) to adjust how many unchanged lines appear above and below each diff hunk.',
          },
          {
            lead: 'Dark & Light themes:',
            text: 'Switch between Dark and Light mode inside Settings; your preference is saved automatically.',
          },
        ],
      },
    ],
  },
];

function sectionSearchHaystack(section: HowToSection): string {
  const parts: string[] = [section.title, section.summary, ...section.keywords];
  for (const block of section.blocks) {
    if (block.kind === 'p') {
      parts.push(block.text);
    } else if (block.kind === 'callout') {
      parts.push(block.label, block.text);
    } else if (block.kind === 'code') {
      parts.push(block.code);
    } else {
      for (const item of block.items) {
        if (item.lead) parts.push(item.lead);
        parts.push(item.text);
      }
    }
  }
  return parts.join(' ').toLowerCase();
}

export function filterHowToSections(
  sections: HowToSection[],
  query: string
): HowToSection[] {
  const q = query.trim().toLowerCase();
  if (!q) return sections;
  const terms = q.split(/\s+/).filter(Boolean);
  return sections.filter((section) => {
    const hay = sectionSearchHaystack(section);
    return terms.every((term) => hay.includes(term));
  });
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlighted(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (q.length < 2) return text;
  const terms = Array.from(new Set(q.split(/\s+/).filter((t) => t.length >= 2)));
  if (terms.length === 0) return text;
  const re = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(re);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="howto-mark">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export interface HowToViewProps {
  railOpen: boolean;
  initialQuery?: string;
  onOpenTab?: (tab: 'workspace' | 'decisions' | 'raw' | 'uml' | 'tests') => void;
}

export const HowToView: React.FC<HowToViewProps> = ({
  railOpen,
  initialQuery = '',
}) => {
  const [query, setQuery] = useState(initialQuery);
  const visibleSections = useMemo(
    () => filterHowToSections(HOW_TO_SECTIONS, query),
    [query]
  );

  const [activeSectionId, setActiveSectionId] = useState<string>(
    HOW_TO_SECTIONS[0]?.id ?? ''
  );

  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const canvasRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (visibleSections.length === 0) return;
    if (!visibleSections.some((s) => s.id === activeSectionId)) {
      setActiveSectionId(visibleSections[0]!.id);
    }
  }, [activeSectionId, visibleSections]);

  const handleSelectSection = (id: string) => {
    setActiveSectionId(id);
    const el = sectionRefs.current[id];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleCanvasScroll = () => {
    const container = canvasRef.current;
    if (!container || visibleSections.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    let current = visibleSections[0]!.id;
    for (const sec of visibleSections) {
      const el = sectionRefs.current[sec.id];
      if (!el) continue;
      if (el.getBoundingClientRect().top - containerTop <= 48) {
        current = sec.id;
      }
    }
    setActiveSectionId(current);
  };

  return (
    <div className="workspace">
      <aside className={`rail ${railOpen ? '' : 'collapsed'}`}>
        <div className="rail-search">
          <Search size={13} className="rail-search-icon" />
          <input
            type="text"
            className="howto-search-input"
            placeholder="Search guide…"
            aria-label="Search How To guide"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query.trim().length > 0 && (
            <button
              type="button"
              className="howto-search-clear"
              onClick={() => setQuery('')}
              aria-label="Clear guide search"
              title="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="rail-section">
          <div className="rail-section-title">
            <span>
              {query.trim().length > 0
                ? `Matching (${visibleSections.length}/${HOW_TO_SECTIONS.length})`
                : `Contents (${HOW_TO_SECTIONS.length})`}
            </span>
          </div>

          {visibleSections.length === 0 ? (
            <div className="howto-rail-empty">No matching topics</div>
          ) : (
            visibleSections.map((sec) => {
              const isSelected = sec.id === activeSectionId;
              return (
                <button
                  key={sec.id}
                  type="button"
                  className={`rail-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => handleSelectSection(sec.id)}
                >
                  <div className="rail-item-top">
                    <span className="rail-item-title">{sec.title}</span>
                  </div>
                  <div className="rail-item-meta">
                    <span>{sec.summary}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <main
        ref={canvasRef}
        className="canvas"
        onScroll={handleCanvasScroll}
      >
        {visibleSections.length === 0 ? (
          <div className="empty-state" style={{ flex: 1 }}>
            <BookOpen size={28} />
            <strong>No matching topics</strong>
            <div>Try searching for terms like &quot;approve&quot;, &quot;flag&quot;, &quot;AI&quot;, or &quot;tests&quot;.</div>
            <button
              type="button"
              className="icon-btn"
              style={{ marginTop: 6 }}
              onClick={() => setQuery('')}
            >
              Clear search
            </button>
          </div>
        ) : (
          <article className="howto-doc">
            <div className="overview-doc-eyebrow">
              <span className="overview-doc-filename">
                <FileText size={12} />
                <span>HOW_TO.md</span>
              </span>
              <span className="overview-doc-sep">·</span>
              <span>AgenticDiff Guide</span>
              {query.trim().length > 0 && (
                <span className="howto-filter-pill">
                  Showing {visibleSections.length} of {HOW_TO_SECTIONS.length} sections
                </span>
              )}
            </div>

            <h1 className="overview-doc-h1">How to Use AgenticDiff</h1>
            <p className="overview-doc-lead">
              A practical guide to reviewing code changes, understanding agent decisions and test
              reports, and sending structured feedback back to your AI assistant.
            </p>

            {visibleSections.map((section) => (
              <section
                key={section.id}
                id={`howto-${section.id}`}
                ref={(el) => {
                  sectionRefs.current[section.id] = el;
                }}
                className="howto-section"
              >
                <h2 className="overview-doc-h2">
                  {renderHighlighted(section.title, query)}
                </h2>

                {section.blocks.map((block, bIdx) => {
                  if (block.kind === 'p') {
                    return (
                      <p key={bIdx} className="howto-p">
                        {renderHighlighted(block.text, query)}
                      </p>
                    );
                  }
                  if (block.kind === 'bullets') {
                    return (
                      <ul key={bIdx} className="howto-list">
                        {block.items.map((item, iIdx) => (
                          <li key={iIdx}>
                            {item.lead && (
                              <strong>{renderHighlighted(item.lead, query)} </strong>
                            )}
                            <span>{renderHighlighted(item.text, query)}</span>
                          </li>
                        ))}
                      </ul>
                    );
                  }
                  if (block.kind === 'steps') {
                    return (
                      <ol key={bIdx} className="howto-list howto-ordered">
                        {block.items.map((item, iIdx) => (
                          <li key={iIdx}>
                            {item.lead && (
                              <strong>{renderHighlighted(item.lead, query)} </strong>
                            )}
                            <span>{renderHighlighted(item.text, query)}</span>
                          </li>
                        ))}
                      </ol>
                    );
                  }
                  if (block.kind === 'callout') {
                    return (
                      <blockquote key={bIdx} className="howto-callout">
                        <strong>{block.label}:</strong>{' '}
                        {renderHighlighted(block.text, query)}
                      </blockquote>
                    );
                  }
                  return (
                    <pre key={bIdx} className="howto-code">
                      <code>{block.code}</code>
                    </pre>
                  );
                })}
              </section>
            ))}
          </article>
        )}
      </main>
    </div>
  );
};

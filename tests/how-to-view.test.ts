import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  filterHowToSections,
  HOW_TO_SECTIONS,
  HowToView,
} from '../src/ui/components/HowToView.js';

describe('HowToView & guide search', () => {
  it('defines sensible guide sections covering review actions, AI feedback, test types, and navigation', () => {
    expect(HOW_TO_SECTIONS.length).toBeGreaterThanOrEqual(6);

    const allText = HOW_TO_SECTIONS.map((s) =>
      [s.title, s.summary, ...s.keywords, ...s.blocks.map((b) => JSON.stringify(b))].join(' ')
    )
      .join('\n')
      .toLowerCase();

    expect(allText).toContain('approve');
    expect(allText).toContain('flag');
    expect(allText).toContain('comment');
    expect(allText).toContain('send review');
    expect(allText).toContain('unit');
    expect(allText).toContain('integration');
    expect(allText).toContain('manual');
    expect(allText).toContain('typecheck');
    expect(allText).toContain('uml diff');
    expect(allText).toContain('snapshot');
  });

  it('filters sections cleanly by title, body text, and keywords', () => {
    expect(filterHowToSections(HOW_TO_SECTIONS, '')).toHaveLength(HOW_TO_SECTIONS.length);
    expect(filterHowToSections(HOW_TO_SECTIONS, '   ')).toHaveLength(HOW_TO_SECTIONS.length);

    const flagMatches = filterHowToSections(HOW_TO_SECTIONS, 'flag');
    expect(flagMatches.some((s) => s.id === 'reviewing-changes')).toBe(true);

    const testMatches = filterHowToSections(HOW_TO_SECTIONS, 'typecheck');
    expect(testMatches.some((s) => s.id === 'understanding-tests')).toBe(true);

    const aiMatches = filterHowToSections(HOW_TO_SECTIONS, 'Copy Review Markdown');
    expect(aiMatches.some((s) => s.id === 'sending-to-ai')).toBe(true);

    expect(filterHowToSections(HOW_TO_SECTIONS, 'zzzz-no-match-topic')).toEqual([]);
  });

  it('renders a master-detail markdown guide with left navigation rail, search bar, and all sections', () => {
    const html = renderToStaticMarkup(
      React.createElement(HowToView, {
        railOpen: true,
        onOpenTab: vi.fn(),
      })
    );

    expect(html).toContain('class="workspace"');
    expect(html).toContain('class="rail "');
    expect(html).toContain('Search guide');
    expect(html).toContain('HOW_TO.md');
    expect(html).toContain('How to Use AgenticDiff');

    for (const sec of HOW_TO_SECTIONS) {
      expect(html).toContain(sec.title.replace(/&/g, '&amp;'));
      expect(html).toContain(`id="howto-${sec.id}"`);
    }
  });

  it('respects railOpen=false and renders an empty search state when no topics match', () => {
    const html = renderToStaticMarkup(
      React.createElement(HowToView, {
        railOpen: false,
        initialQuery: 'nonexistent-xyz-topic',
        onOpenTab: vi.fn(),
      })
    );

    expect(html).toContain('class="rail collapsed"');
    expect(html).toContain('No matching topics');
  });
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SettingsDialog } from '../src/ui/components/SettingsDialog.js';

describe('SettingsDialog', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsDialog, {
        open: false,
        bufferLines: 5,
        theme: 'dark',
        onChangeBufferLines: vi.fn(),
        onChangeTheme: vi.fn(),
        onClose: vi.fn(),
      })
    );

    expect(html).toBe('');
  });

  it('renders a modal dialog with context lines dropdown and light/dark theme toggle when open', () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsDialog, {
        open: true,
        bufferLines: 5,
        theme: 'dark',
        onChangeBufferLines: vi.fn(),
        onChangeTheme: vi.fn(),
        onClose: vi.fn(),
      })
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Settings');
    expect(html).toContain('Context lines');
    expect(html).toContain('0 lines');
    expect(html).toContain('3 lines');
    expect(html).toContain('5 lines');
    expect(html).toContain('10 lines');
    expect(html).toContain('Theme');
    expect(html).toContain('Light');
    expect(html).toContain('Dark');
    expect(html).toContain('aria-label="Close settings"');
  });

  it('marks the active theme button with aria-pressed', () => {
    const lightHtml = renderToStaticMarkup(
      React.createElement(SettingsDialog, {
        open: true,
        bufferLines: 3,
        theme: 'light',
        onChangeBufferLines: vi.fn(),
        onChangeTheme: vi.fn(),
        onClose: vi.fn(),
      })
    );

    expect(lightHtml).toMatch(/aria-pressed="true"[^>]*>.*Light/);
    expect(lightHtml).toMatch(/aria-pressed="false"[^>]*>.*Dark/);
  });
});

import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import type { DiffSession, RawFileDiff, ReviewState } from '../core/types.js';

export type HostMode = 'mcp' | 'standalone';

export interface BridgeCapabilities {
  mode: HostMode;
  canSendMessage: boolean;
  canUpdateContext: boolean;
  canOpenWorkspaceFile: boolean;
  theme: 'light' | 'dark';
}

export interface BridgeListeners {
  onSession: (session: DiffSession) => void;
  onLoading: (loading: boolean, message?: string) => void;
  onError: (error: string) => void;
  onThemeChange: (theme: 'light' | 'dark') => void;
}

const ToggleAuxPaneResultSchema = z
  .object({
    isError: z.boolean().optional(),
  })
  .passthrough();

function toFileUri(repoRoot: string, relPath: string): string {
  const joined = `${repoRoot.replace(/\\/g, '/').replace(/\/$/, '')}/${relPath.replace(/\\/g, '/').replace(/^\//, '')}`;
  if (/^[A-Za-z]:\//.test(joined)) {
    return `file:///${encodeURI(joined)}`;
  }
  return `file://${encodeURI(joined.startsWith('/') ? joined : `/${joined}`)}`;
}

export class DiffBridge {
  private mode: HostMode = 'standalone';
  private mcpApp: App | null = null;
  private capabilities: BridgeCapabilities = {
    mode: 'standalone',
    canSendMessage: false,
    canUpdateContext: false,
    canOpenWorkspaceFile: false,
    theme: 'dark',
  };

  getCapabilities(): BridgeCapabilities {
    return this.capabilities;
  }

  async connect(listeners: BridgeListeners): Promise<BridgeCapabilities> {
    const isEmbedded = typeof window !== 'undefined' && window.parent !== window;

    if (isEmbedded) {
      try {
        const app = new App({ name: 'AgenticDiffChecker', version: '0.1.0' }, {});
        this.mcpApp = app;

        // Register handlers BEFORE connect() so no host notification is missed
        app.ontoolinput = () => {
          listeners.onLoading(true, 'Analyzing semantic diff…');
        };

        app.ontoolcancelled = () => {
          listeners.onLoading(false);
        };

        app.ontoolresult = async (result) => {
          try {
            const sc = (result as { structuredContent?: Record<string, unknown> })
              .structuredContent;
            if (sc && sc.session) {
              listeners.onSession(sc.session as DiffSession);
              listeners.onLoading(false);
              return;
            }
            if (sc && sc.deferred && typeof sc.sessionId === 'string') {
              listeners.onLoading(true, 'Loading full diff session…');
              const session = await this.fetchSession(sc.sessionId);
              if (session) {
                listeners.onSession(session);
              }
              listeners.onLoading(false);
              return;
            }
            // Fallback: fetch latest session from server
            const latest = await this.fetchSession();
            if (latest) listeners.onSession(latest);
            listeners.onLoading(false);
          } catch (err) {
            listeners.onLoading(false);
            listeners.onError(err instanceof Error ? err.message : String(err));
          }
        };

        app.onhostcontextchanged = (ctx) => {
          if (ctx.theme === 'light' || ctx.theme === 'dark') {
            applyDocumentTheme(ctx.theme);
            this.capabilities = { ...this.capabilities, theme: ctx.theme };
            listeners.onThemeChange(ctx.theme);
          }
          if (ctx.styles?.variables) {
            applyHostStyleVariables(ctx.styles.variables);
          }
        };

        await app.connect();
        this.mode = 'mcp';

        const ctx = app.getHostContext();
        const hostCaps = app.getHostCapabilities();

        let detectedTheme: 'light' | 'dark' = 'dark';
        if (ctx?.theme === 'light' || ctx?.theme === 'dark') {
          applyDocumentTheme(ctx.theme);
          detectedTheme = ctx.theme;
        }
        if (ctx?.styles?.variables) {
          applyHostStyleVariables(ctx.styles.variables);
        }

        this.capabilities = {
          mode: 'mcp',
          canSendMessage: Boolean(hostCaps?.message),
          canUpdateContext: Boolean(hostCaps?.updateModelContext),
          canOpenWorkspaceFile: true,
          theme: detectedTheme,
        };
        listeners.onThemeChange(detectedTheme);
        return this.capabilities;
      } catch {
        // Fall through to standalone HTTP mode if host handshake is unavailable
        this.mcpApp = null;
        this.mode = 'standalone';
      }
    }

    // Standalone local web preview mode
    const prefersLight =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: light)').matches;
    const theme: 'light' | 'dark' = prefersLight ? 'light' : 'dark';
    this.capabilities = {
      mode: 'standalone',
      canSendMessage: false,
      canUpdateContext: false,
      canOpenWorkspaceFile: false,
      theme,
    };
    listeners.onThemeChange(theme);

    listeners.onLoading(true, 'Loading semantic diff…');
    try {
      const session = await this.fetchSession();
      if (session) {
        listeners.onSession(session);
      }
    } catch (err) {
      listeners.onError(err instanceof Error ? err.message : String(err));
    } finally {
      listeners.onLoading(false);
    }

    return this.capabilities;
  }

  async fetchSession(sessionId?: string): Promise<DiffSession | null> {
    if (this.mode === 'mcp' && this.mcpApp) {
      const res = await this.mcpApp.callServerTool({
        name: 'app_get_session',
        arguments: sessionId ? { sessionId } : {},
      });
      const sc = (res as { structuredContent?: { session?: DiffSession } }).structuredContent;
      return sc?.session ?? null;
    }

    const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
    const resp = await fetch(`/api/session${query}`);
    if (!resp.ok) throw new Error(`Failed to fetch session (${resp.status})`);
    const data = (await resp.json()) as { session: DiffSession };
    return data.session;
  }

  async getRawDiff(sessionId: string, filePath: string): Promise<RawFileDiff> {
    if (this.mode === 'mcp' && this.mcpApp) {
      const res = await this.mcpApp.callServerTool({
        name: 'app_get_raw_diff',
        arguments: { sessionId, filePath },
      });
      const sc = (res as { structuredContent?: { rawDiff?: RawFileDiff } }).structuredContent;
      if (!sc?.rawDiff) throw new Error(`Raw diff unavailable for ${filePath}`);
      return sc.rawDiff;
    }

    const params = new URLSearchParams({ sessionId, filePath });
    const resp = await fetch(`/api/raw-diff?${params.toString()}`);
    if (!resp.ok) throw new Error(`Failed to load raw diff (${resp.status})`);
    const data = (await resp.json()) as { rawDiff: RawFileDiff };
    return data.rawDiff;
  }

  async saveReviewState(sessionId: string, reviewState: ReviewState): Promise<ReviewState> {
    if (this.mode === 'mcp' && this.mcpApp) {
      const res = await this.mcpApp.callServerTool({
        name: 'app_save_review_state',
        arguments: { sessionId, reviewState },
      });
      const sc = (res as { structuredContent?: { reviewState?: ReviewState } })
        .structuredContent;
      return sc?.reviewState ?? reviewState;
    }

    const resp = await fetch('/api/review-state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, reviewState }),
    });
    if (!resp.ok) throw new Error(`Failed to save review state (${resp.status})`);
    const data = (await resp.json()) as { reviewState: ReviewState };
    return data.reviewState;
  }

  async reanalyze(params: {
    baseline?: string;
    snapshotId?: string;
    demoId?: 'ts' | 'cpp';
    preserveDecisionsFromSessionId?: string;
  }): Promise<DiffSession> {
    if (this.mode === 'mcp' && this.mcpApp) {
      const res = await this.mcpApp.callServerTool({
        name: 'app_reanalyze',
        arguments: params,
      });
      const sc = (res as { structuredContent?: { session?: DiffSession } }).structuredContent;
      if (!sc?.session) throw new Error('Reanalyze returned empty session');
      return sc.session;
    }

    const resp = await fetch('/api/reanalyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!resp.ok) throw new Error(`Reanalyze failed (${resp.status})`);
    const data = (await resp.json()) as { session: DiffSession };
    return data.session;
  }

  async sendFeedbackToAgent(text: string): Promise<'sent' | 'context_attached' | 'copied'> {
    if (this.mode === 'mcp' && this.mcpApp) {
      if (this.capabilities.canSendMessage) {
        await this.mcpApp.sendMessage({
          role: 'user',
          content: [{ type: 'text', text }],
        });
        return 'sent';
      }
      if (this.capabilities.canUpdateContext) {
        await this.mcpApp.updateModelContext({
          content: [{ type: 'text', text }],
        });
        return 'context_attached';
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
    return 'copied';
  }

  async openWorkspaceFile(repoRoot: string, relPath: string): Promise<boolean> {
    if (this.mode !== 'mcp' || !this.mcpApp) return false;
    try {
      const extReq = {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri: toFileUri(repoRoot, relPath) },
      } as unknown as Parameters<App['request']>[0];
      const result = await this.mcpApp.request(extReq, ToggleAuxPaneResultSchema);
      return !result.isError;
    } catch {
      return false;
    }
  }
}

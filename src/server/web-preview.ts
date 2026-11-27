#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import type { ReviewState } from '../core/types.js';
import type { DemoId } from './demo-loader.js';
import { SessionService } from './session-service.js';

interface CliOptions {
  port: number;
  repoPath: string;
  baseline: string;
  demo: boolean;
  demoId: DemoId;
}

function parseArgs(argv: string[]): CliOptions {
  let port = 4177;
  let repoPath = process.cwd();
  let baseline = 'HEAD';
  let demo = false;
  let demoId: DemoId = 'ts';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--demo') {
      demo = true;
      const next = argv[i + 1];
      if (next === 'cpp' || next === 'ts') {
        demoId = next;
        i += 1;
      }
    } else if (arg.startsWith('--demo=')) {
      demo = true;
      const val = arg.slice('--demo='.length);
      demoId = val === 'cpp' ? 'cpp' : 'ts';
    } else if (arg === '--port' && argv[i + 1]) {
      port = Number(argv[++i]) || 4177;
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length)) || 4177;
    } else if (arg === '--repo' && argv[i + 1]) {
      repoPath = argv[++i]!;
    } else if (arg.startsWith('--repo=')) {
      repoPath = arg.slice('--repo='.length);
    } else if ((arg === '--base' || arg === '--baseline') && argv[i + 1]) {
      baseline = argv[++i]!;
    } else if (arg.startsWith('--base=')) {
      baseline = arg.slice('--base='.length);
    }
  }

  return { port, repoPath, baseline, demo, demoId };
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export async function startWebPreviewServer(options: CliOptions): Promise<http.Server> {
  const service = new SessionService();

  let currentSession = options.demo
    ? (await service.createDemoSession(options.demoId)).session
    : (await service.analyzeRepository({ repoPath: options.repoPath, baseline: options.baseline })).session;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${options.port}`);

      if (url.pathname === '/api/health') {
        sendJson(res, 200, { ok: true, mode: options.demo ? 'demo' : 'repo', sessionId: currentSession.sessionId });
        return;
      }

      if (url.pathname === '/api/session' && req.method === 'GET') {
        const requestedId = url.searchParams.get('sessionId') ?? currentSession.sessionId;
        const session = (await service.getSession(requestedId)) ?? currentSession;
        sendJson(res, 200, { session });
        return;
      }

      if (url.pathname === '/api/raw-diff' && req.method === 'GET') {
        const sessionId = url.searchParams.get('sessionId') ?? currentSession.sessionId;
        const filePath = url.searchParams.get('filePath') ?? '';
        const rawDiff = await service.getRawDiff(sessionId, filePath);
        if (!rawDiff) {
          sendJson(res, 404, { error: `Raw diff not found for ${filePath}` });
          return;
        }
        sendJson(res, 200, { rawDiff });
        return;
      }

      if (url.pathname === '/api/review-state' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as { sessionId?: string; reviewState: ReviewState };
        const targetId = body.sessionId ?? currentSession.sessionId;
        const saved = await service.saveReviewState(targetId, body.reviewState);
        if (targetId === currentSession.sessionId) {
          currentSession.reviewState = saved;
        }
        sendJson(res, 200, { reviewState: saved });
        return;
      }

      if (url.pathname === '/api/reanalyze' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as {
          baseline?: string;
          snapshotId?: string;
          demo?: boolean;
          demoId?: DemoId;
          preserveDecisionsFromSessionId?: string;
        };
        if (body.demoId) {
          currentSession = (await service.createDemoSession(body.demoId)).session;
        } else if (body.demo) {
          currentSession = (await service.createDemoSession(options.demoId)).session;
        } else {
          currentSession = await service.reanalyze({
            repoPath: options.repoPath,
            baseline: body.baseline,
            snapshotId: body.snapshotId,
            preserveDecisionsFromSessionId:
              body.preserveDecisionsFromSessionId ?? currentSession.sessionId,
          });
        }
        sendJson(res, 200, { session: currentSession });
        return;
      }

      // Serve bundled single-file UI
      if (url.pathname === '/' || url.pathname === '/index.html') {
        const html = await service.resolveUiHtml();
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(options.port, '127.0.0.1', () => resolve());
  });

  console.log(
    `[agentic-diff] Web preview running at http://127.0.0.1:${options.port} (${
      options.demo ? 'demo fixture' : `repo: ${options.repoPath}, baseline: ${options.baseline}`
    })`
  );
  return server;
}

export async function runWebPreviewCli(argv: string[] = process.argv.slice(2)): Promise<http.Server> {
  const opts = parseArgs(argv);
  return startWebPreviewServer(opts);
}

function isDirectEntry(): boolean {
  const invoked = process.argv[1];
  if (!invoked) return false;
  try {
    return fs.realpathSync(invoked) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return invoked.endsWith('web-preview.ts') || invoked.endsWith('web-preview.js');
  }
}

if (isDirectEntry()) {
  runWebPreviewCli().catch((err) => {
    console.error('[agentic-diff] Failed to start web preview:', err);
    process.exit(1);
  });
}

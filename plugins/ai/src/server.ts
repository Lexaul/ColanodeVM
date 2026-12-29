import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { FetchLike } from './colanode-client.js';
import type { AiPluginConfig } from './config.js';
import { AiJobManager } from './jobs.js';
import { createHealthChecker } from './llm.js';

const MAX_JSON_BODY_BYTES = 64 * 1024;
const NODE_ID_REGEX = /^[a-z0-9]{20,36}$/i;

export const AI_PLUGIN_MANIFEST = {
  id: 'ai-assistant',
  name: 'AI Assistant',
  version: '1.0.0',
  description: 'Read-only Q&A and image understanding across accessible notes.',
  icon: 'sparkles',
  minCoreVersion: '0.6.0',
  scopes: ['pages:read', 'files:read'],
  ui: {
    slot: 'sidebar',
    panelPath: '/panel',
    sandbox: 'allow-scripts allow-forms allow-downloads',
  },
  healthPath: '/health',
};

const getUiDir = (): string => {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.join(currentDir, 'ui');
};

const readHeader = (
  req: http.IncomingMessage,
  name: string
): string | undefined => {
  const raw = req.headers[name];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (Array.isArray(raw) && raw[0]) {
    const trimmed = raw[0].trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
};

const sanitizeLocaleAttr = (raw: string | undefined): string => {
  if (!raw) {
    return 'en';
  }
  return /^[a-z]{2}(?:-[A-Za-z0-9]{2,8})?$/.test(raw) ? raw : 'en';
};

const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const sendJson = (
  res: http.ServerResponse,
  status: number,
  body: unknown,
  noStore = true
): void => {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    ...(noStore ? { 'cache-control': 'no-store' } : {}),
  });
  res.end(JSON.stringify(body));
};

const readJsonBody = (req: http.IncomingMessage): Promise<unknown> => {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        reject(new Error('Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw.trim().length > 0 ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
};

export interface AiPluginServer {
  server: http.Server;
  jobs: AiJobManager;
  close: () => Promise<void>;
}

export const createAiPluginServer = (
  config: AiPluginConfig,
  options?: { fetchFn?: FetchLike; uiDir?: string }
): AiPluginServer => {
  const fetchFn = options?.fetchFn ?? fetch;
  const uiDir = options?.uiDir ?? getUiDir();
  const checkHealth = createHealthChecker(config, fetchFn);
  const jobs = new AiJobManager(config, fetchFn);

  const panelHtmlTemplate = fs.readFileSync(
    path.join(uiDir, 'panel.html'),
    'utf8'
  );
  const panelCss = fs.readFileSync(path.join(uiDir, 'panel.css'), 'utf8');
  const panelJs = fs.readFileSync(path.join(uiDir, 'panel.js'), 'utf8');

  const server = http.createServer(async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;

    try {
      if (method === 'GET' && pathname === '/manifest.json') {
        sendJson(res, 200, AI_PLUGIN_MANIFEST, false);
        return;
      }

      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, { ok: true }, true);
        return;
      }

      if (method === 'GET' && pathname === '/panel') {
        const locale = sanitizeLocaleAttr(readHeader(req, 'x-colanode-locale'));
        const html = panelHtmlTemplate.replace('{{LOCALE}}', locale);
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/panel.css') {
        res.writeHead(200, {
          'content-type': 'text/css; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(panelCss);
        return;
      }

      if (method === 'GET' && pathname === '/panel.js') {
        res.writeHead(200, {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(panelJs);
        return;
      }

      if (pathname.startsWith('/api/')) {
        const workspaceId = readHeader(req, 'x-colanode-workspace-id');
        const userId = readHeader(req, 'x-colanode-user-id');
        const pluginToken = readHeader(req, 'x-colanode-plugin-token');
        const apiUrl = readHeader(req, 'x-colanode-api-url');

        if (!workspaceId || !userId || !pluginToken || !apiUrl || !isValidHttpUrl(apiUrl)) {
          sendJson(res, 401, {
            code: 'missing_context',
            message: 'Missing Colanode plugin ingress context headers.',
          });
          return;
        }

        if (method === 'GET' && pathname === '/api/status') {
          const health = await checkHealth();
          sendJson(res, 200, {
            ...health,
            queueLength: jobs.getQueueLength(),
            maxImages: config.maxImages,
          });
          return;
        }

        if (method === 'POST' && pathname === '/api/ask') {
          let body: Record<string, unknown>;
          try {
            const parsed = await readJsonBody(req);
            body =
              parsed && typeof parsed === 'object'
                ? (parsed as Record<string, unknown>)
                : {};
          } catch (error) {
            sendJson(res, 400, {
              code: 'bad_request',
              message:
                error instanceof Error ? error.message : 'Invalid JSON body.',
            });
            return;
          }

          const question =
            typeof body.question === 'string' ? body.question.trim() : '';
          if (question.length === 0 || question.length > 1000) {
            sendJson(res, 400, {
              code: 'invalid_question',
              message: 'Question must be between 1 and 1000 characters.',
            });
            return;
          }

          const rawNodeId =
            typeof body.nodeId === 'string' ? body.nodeId.trim() : undefined;
          const nodeId =
            rawNodeId && NODE_ID_REGEX.test(rawNodeId) ? rawNodeId : undefined;

          const locale =
            typeof body.locale === 'string'
              ? body.locale.trim()
              : readHeader(req, 'x-colanode-locale') ?? 'en';

          const result = jobs.submitJob({
            workspaceId,
            userId,
            apiUrl,
            pluginToken,
            question,
            locale,
            nodeId,
            includeSubpages: body.includeSubpages === true,
            includeImages: body.includeImages !== false,
          });

          if (!result.ok) {
            sendJson(res, result.status, {
              code: result.code,
              message: result.message,
            });
            return;
          }

          sendJson(res, 202, {
            jobId: result.jobId,
            status: result.status,
            position: result.position,
            queueLength: result.queueLength,
          });
          return;
        }

        const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
        if (method === 'GET' && jobMatch) {
          const jobId = decodeURIComponent(jobMatch[1]!);
          const view = jobs.getJob(jobId, workspaceId, userId);
          if (!view) {
            sendJson(res, 404, {
              code: 'job_not_found',
              message: 'AI job not found.',
            });
            return;
          }

          sendJson(res, 200, view);
          return;
        }

        const cancelMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
        if (method === 'POST' && cancelMatch) {
          const jobId = decodeURIComponent(cancelMatch[1]!);
          const cancelled = jobs.cancelJob(jobId, workspaceId, userId);
          if (!cancelled) {
            sendJson(res, 404, {
              code: 'job_not_found',
              message: 'AI job not found.',
            });
            return;
          }

          sendJson(res, 200, cancelled);
          return;
        }
      }

      sendJson(res, 404, { code: 'not_found', message: 'Not found.' });
    } catch {
      sendJson(res, 500, {
        code: 'internal_error',
        message: 'Unexpected plugin error.',
      });
    }
  });

  const close = async (): Promise<void> => {
    jobs.dispose();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  };

  return { server, jobs, close };
};

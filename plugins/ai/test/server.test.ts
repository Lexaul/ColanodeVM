import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { parseAiPluginConfig } from '../src/config.js';
import { createAiPluginServer, type AiPluginServer } from '../src/server.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const uiDir = path.resolve(testDir, '../src/ui');

let mockApiServer: http.Server;
let mockApiUrl = '';
let mockLlmServer: http.Server;
let mockLlmUrl = '';
let plugin: AiPluginServer;
let pluginUrl = '';

let pagesFixture: Array<{
  id: string;
  title: string;
  spaceId: string;
  parentId: string | null;
  text: string;
  childPageIds: string[];
  hasImage?: boolean;
}> = [];
let pngBytes: Buffer;
let lastLlmBody: Record<string, unknown> | null = null;

const waitForJob = async (
  jobId: string,
  headers: Record<string, string>
): Promise<Record<string, unknown>> => {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${pluginUrl}/api/jobs/${jobId}`, { headers });
    const json = (await res.json()) as Record<string, unknown>;
    if (json.status === 'completed' || json.status === 'failed' || json.status === 'cancelled') {
      return json;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('Timed out waiting for AI job');
};

beforeAll(async () => {
  pngBytes = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 255, g: 0, b: 0 } },
  })
    .png()
    .toBuffer();

  mockApiServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.headers['x-colanode-plugin-token'] !== 'cnp_valid') {
      res.writeHead(401);
      res.end('unauthorized');
      return;
    }

    if (url.pathname === '/plugin-api/v1/spaces') {
      const seen = new Map<string, string>();
      for (const p of pagesFixture) {
        if (!seen.has(p.spaceId)) {
          seen.set(p.spaceId, p.spaceId === 'sp1' ? 'Home' : p.spaceId);
        }
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          spaces: Array.from(seen.entries()).map(([id, name]) => ({
            id,
            name,
            createdAt: '2026-01-01T00:00:00.000Z',
          })),
        })
      );
      return;
    }

    if (url.pathname === '/plugin-api/v1/pages') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          pages: pagesFixture.map((p) => ({
            id: p.id,
            title: p.title,
            spaceId: p.spaceId,
            spaceName: p.spaceId === 'sp1' ? 'Home' : p.spaceId,
            parentId: p.parentId,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
          })),
          nextCursor: null,
        })
      );
      return;
    }

    const filesMatch = url.pathname.match(/^\/plugin-api\/v1\/pages\/([^/]+)\/files$/);
    if (filesMatch) {
      const page = pagesFixture.find((p) => p.id === filesMatch[1]);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          files:
            page?.hasImage
              ? [
                  {
                    id: `img-${page.id}`,
                    name: 'sample.png',
                    originalName: 'sample.png',
                    subtype: 'image',
                    mimeType: 'image/png',
                    extension: '.png',
                    size: pngBytes.byteLength,
                    createdAt: '2026-01-02T00:00:00.000Z',
                  },
                ]
              : [],
        })
      );
      return;
    }

    const pageMatch = url.pathname.match(/^\/plugin-api\/v1\/pages\/([^/]+)$/);
    if (pageMatch) {
      const page = pagesFixture.find((p) => p.id === pageMatch[1]);
      if (!page) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: page.id,
          title: page.title,
          spaceId: page.spaceId,
          spaceName: page.spaceId === 'sp1' ? 'Home' : page.spaceId,
          parentId: page.parentId,
          text: page.text,
          childPageIds: page.childPageIds,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
        })
      );
      return;
    }

    if (url.pathname.startsWith('/plugin-api/v1/files/') && url.pathname.endsWith('/content')) {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(pngBytes);
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolve) => mockApiServer.listen(0, '127.0.0.1', resolve));
  mockApiUrl = `http://127.0.0.1:${(mockApiServer.address() as AddressInfo).port}/plugin-api/v1`;

  mockLlmServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        lastLlmBody = body;
        const messages = body.messages as Array<{ role: string; content: unknown }>;
        const sys = String(messages[0]?.content ?? '');
        const answer = sys.includes('note selector')
          ? '[1]'
          : 'Based on [1], ship plugin stage 2 and the image is red.';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: answer } }],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => mockLlmServer.listen(0, '127.0.0.1', resolve));
  const llmPort = (mockLlmServer.address() as AddressInfo).port;
  mockLlmUrl = `http://127.0.0.1:${llmPort}/v1`;

  const config = parseAiPluginConfig({
    PORT: '8090',
    AI_BASE_URL: mockLlmUrl,
    AI_MODEL: 'test-model',
    AI_HEALTH_PATH: '/health',
    AI_MAX_IMAGES: '3',
  });
  plugin = createAiPluginServer(config, { uiDir });
  await new Promise<void>((resolve) => plugin.server.listen(0, '127.0.0.1', resolve));
  pluginUrl = `http://127.0.0.1:${(plugin.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  if (plugin) await plugin.close();
  await new Promise<void>((r) => mockApiServer.close(() => r()));
  await new Promise<void>((r) => mockLlmServer.close(() => r()));
});

beforeEach(() => {
  lastLlmBody = null;
  pagesFixture = [];
});

const baseHeaders = (userId = 'u1', workspaceId = 'ws1', locale = 'zh-TW') => ({
  'x-colanode-workspace-id': workspaceId,
  'x-colanode-user-id': userId,
  'x-colanode-plugin-token': 'cnp_valid',
  'x-colanode-api-url': mockApiUrl,
  'x-colanode-locale': locale,
});

describe('plugins/ai HTTP server', () => {
  it('serves manifest, health, and sandbox-safe UI assets with locale injection', async () => {
    const manifest = await (await fetch(`${pluginUrl}/manifest.json`)).json() as Record<string, unknown>;
    expect(manifest.id).toBe('ai-assistant');
    expect(manifest.scopes).toEqual(['pages:read', 'files:read']);

    expect((await fetch(`${pluginUrl}/health`)).status).toBe(200);

    const panelRes = await fetch(`${pluginUrl}/panel`, {
      headers: { 'x-colanode-locale': 'zh-TW' },
    });
    expect(panelRes.status).toBe(200);
    expect(await panelRes.text()).toContain('content="zh-TW"');

    const jsText = await (await fetch(`${pluginUrl}/panel.js`)).text();
    expect(jsText).not.toContain('innerHTML');
    expect(jsText).not.toContain('localStorage');
    expect(jsText).not.toContain('sessionStorage');
  });

  it('reports LLM availability on /api/status and requires ingress context', async () => {
    expect((await fetch(`${pluginUrl}/api/status`)).status).toBe(401);
    const status = await (
      await fetch(`${pluginUrl}/api/status`, { headers: baseHeaders() })
    ).json() as Record<string, unknown>;
    expect(status).toMatchObject({ enabled: true, available: true, maxImages: 3 });
  });

  it('answers multimodal task queries via small-workspace fallback and enforces job ownership', async () => {
    pagesFixture = [
      {
        id: '0123456789abcdefghijklmno',
        title: 'Release Board',
        spaceId: 'sp1',
        parentId: 'sp1',
        text: '[ ] Ship plugin stage 2',
        childPageIds: [],
        hasImage: true,
      },
    ];

    const submit = await fetch(`${pluginUrl}/api/ask`, {
      method: 'POST',
      headers: { ...baseHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ question: '圖裡是什麼顏色', includeImages: true }),
    });
    expect(submit.status).toBe(202);
    const { jobId } = (await submit.json()) as { jobId: string };

    // Other user cannot read or cancel this job
    expect(
      (await fetch(`${pluginUrl}/api/jobs/${jobId}`, { headers: baseHeaders('u2') })).status
    ).toBe(404);
    expect(
      (
        await fetch(`${pluginUrl}/api/jobs/${jobId}/cancel`, {
          method: 'POST',
          headers: baseHeaders('u2'),
        })
      ).status
    ).toBe(404);

    const job = await waitForJob(jobId, baseHeaders());
    expect(job.status).toBe('completed');
    expect(job.imageCount).toBe(1);
    expect(job.sourceCount).toBe(1);

    const messages = lastLlmBody?.messages as Array<{ role: string; content: unknown }>;
    expect(Array.isArray(messages[1]?.content)).toBe(true);
    const parts = messages[1]?.content as Array<{ type: string; image_url?: { url: string } }>;
    expect(parts.some((p) => p.type === 'image_url' && p.image_url?.url.startsWith('data:image/jpeg;base64,'))).toBe(true);
  });

  it('handles empty workspace and empty current page cleanly', async () => {
    const emptyWsRes = await fetch(`${pluginUrl}/api/ask`, {
      method: 'POST',
      headers: { ...baseHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Any notes?' }),
    });
    const { jobId: j1 } = (await emptyWsRes.json()) as { jobId: string };
    const wsJob = await waitForJob(j1, baseHeaders());
    expect(wsJob.status).toBe('completed');
    expect(wsJob.sourceCount).toBe(0);
    expect(String(wsJob.answer)).toContain('沒有您有權限');

    pagesFixture = [
      {
        id: '0123456789abcdefghijklmnp',
        title: 'Blank',
        spaceId: 'sp1',
        parentId: 'sp1',
        text: '',
        childPageIds: [],
      },
    ];
    const emptyPageRes = await fetch(`${pluginUrl}/api/ask`, {
      method: 'POST',
      headers: { ...baseHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({
        question: 'Read this',
        nodeId: '0123456789abcdefghijklmnp',
      }),
    });
    const { jobId: j2 } = (await emptyPageRes.json()) as { jobId: string };
    const pageJob = await waitForJob(j2, baseHeaders());
    expect(pageJob.status).toBe('completed');
    expect(String(pageJob.answer)).toContain('沒有可分析');
  });

  it('uses Title Router when workspace has > 6 pages and zero lexical overlap', async () => {
    pagesFixture = Array.from({ length: 8 }, (_, idx) => ({
      id: `0123456789abcdefghijklm${idx}a`,
      title: `Topic ${idx + 1}`,
      spaceId: 'sp1',
      parentId: 'sp1',
      text: `Unrelated body text ${idx + 1}`,
      childPageIds: [],
    }));

    const submit = await fetch(`${pluginUrl}/api/ask`, {
      method: 'POST',
      headers: { ...baseHeaders('u1', 'ws1', 'en'), 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'xyzzy frobnicator' }),
    });
    const { jobId } = (await submit.json()) as { jobId: string };
    const job = await waitForJob(jobId, baseHeaders('u1', 'ws1', 'en'));
    expect(job.status).toBe('completed');
    expect(job.sourceCount).toBe(1);
  });

  it('grounds workspace inventory questions with <workspace_index> and real Space names', async () => {
    pagesFixture = [
      {
        id: '0123456789abcdefghijklm01',
        title: 'mikrotik',
        spaceId: 'sp1',
        parentId: 'sp1',
        text: 'Router config',
        childPageIds: [],
      },
      {
        id: '0123456789abcdefghijklm02',
        title: 'Storage',
        spaceId: 'Supermicro',
        parentId: 'Supermicro',
        text: 'ZFS pool layout',
        childPageIds: [],
      },
    ];

    const submit = await fetch(`${pluginUrl}/api/ask`, {
      method: 'POST',
      headers: { ...baseHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ question: '這個Workspace底下有哪些資料' }),
    });
    const { jobId } = (await submit.json()) as { jobId: string };
    const job = await waitForJob(jobId, baseHeaders());
    expect(job.status).toBe('completed');

    const messages = lastLlmBody?.messages as Array<{ role: string; content: string }>;
    expect(messages[0]?.content).toContain('Never invent or guess any Space name');
    expect(messages[1]?.content).toContain('<workspace_index total_spaces="2" total_pages="2">');
    expect(messages[1]?.content).toContain('<space name="Home">mikrotik</space>');
    expect(messages[1]?.content).toContain('<space name="Supermicro">Storage</space>');
    expect(messages[1]?.content).toContain('space="Home"');
  });
});

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ApiErrorCode, WorkspaceStatus } from '@colanode/core';
import { database } from '@colanode/server/data/database';
import { createDocument } from '@colanode/server/lib/documents';
import {
  clearPluginCache,
  clearPluginCatalogCache,
  issuePluginToken,
  setCoreVersionForTest,
  setPluginsConfigForTest,
} from '@colanode/server/lib/plugins';

import { buildTestApp } from '../helpers/app';
import {
  buildAuthHeader,
  createAccount,
  createDevice,
  createFileNode,
  createPageNode,
  createSpaceNode,
  createUser,
  createWorkspace,
} from '../helpers/seed';

const app = buildTestApp();

interface CapturedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let stubServer: http.Server;
let stubBaseUrl = '';
let captured: CapturedRequest[] = [];
let manifestOverride: Record<string, unknown> | null = null;
let healthStatus = 200;

const startStubPlugin = async (): Promise<void> => {
  stubServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
      const bodyStr = Buffer.concat(chunks).toString('utf8');

      if (urlPath === '/manifest.json') {
        const manifest = manifestOverride ?? {
          id: 'stub-plugin',
          name: 'Stub Plugin',
          version: '1.2.3',
          description: 'Integration test plugin',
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
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(manifest));
        return;
      }

      if (urlPath === '/health') {
        res.writeHead(healthStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: healthStatus === 200 }));
        return;
      }

      captured.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body: bodyStr,
      });

      if (urlPath === '/panel') {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'set-cookie': 'evil=1; Path=/',
          'x-frame-options': 'DENY',
        });
        res.end('<html><body>Stub Panel</body></html>');
        return;
      }

      if (urlPath === '/echo') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            method: req.method,
            url: req.url,
            body: bodyStr,
            token: req.headers['x-colanode-plugin-token'] ?? null,
            apiUrl: req.headers['x-colanode-api-url'] ?? null,
            ingressPath: req.headers['x-colanode-ingress-path'] ?? null,
            workspaceId: req.headers['x-colanode-workspace-id'] ?? null,
            userId: req.headers['x-colanode-user-id'] ?? null,
            locale: req.headers['x-colanode-locale'] ?? null,
            activeNodeId: req.headers['x-colanode-active-node-id'] ?? null,
            authorization: req.headers.authorization ?? null,
            cookie: req.headers.cookie ?? null,
          })
        );
        return;
      }

      if (urlPath === '/redirect-relative') {
        res.writeHead(302, { location: '/sub/page' });
        res.end();
        return;
      }

      if (urlPath === '/redirect-external') {
        res.writeHead(302, { location: 'https://evil.example/phish' });
        res.end();
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });
  });

  await new Promise<void>((resolve) => {
    stubServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = stubServer.address() as AddressInfo;
  stubBaseUrl = `http://127.0.0.1:${addr.port}`;
};

const configureStub = (overrides?: {
  enabled?: boolean;
  allowedScopes?: Array<'pages:read' | 'files:read'>;
  baseUrl?: string;
  configDir?: string;
  catalogUrl?: string;
  omitInlineEntries?: boolean;
}) => {
  setPluginsConfigForTest({
    enabled: overrides?.enabled ?? true,
    internalApiUrl: 'http://internal-server:3000',
    configDir: overrides?.configDir,
    catalogUrl: overrides?.catalogUrl,
    catalogCacheTtlSeconds: 300,
    tokenTtlSeconds: 300,
    sessionTtlSeconds: 900,
    manifestCacheTtlSeconds: 60,
    entries: overrides?.omitInlineEntries
      ? []
      : [
          {
            schemaVersion: 1,
            id: 'stub-plugin',
            baseUrl: overrides?.baseUrl ?? stubBaseUrl,
            enabled: true,
            defaultEnabled: false,
            allowedScopes: overrides?.allowedScopes ?? ['pages:read', 'files:read'],
            timeoutMs: 5000,
          },
        ],
  });
};

const extractPath = (location?: string): string => {
  if (!location) {
    throw new Error('Missing Location header');
  }
  try {
    return new URL(location).pathname;
  } catch {
    return location;
  }
};

beforeAll(async () => {
  await startStubPlugin();
  await app.ready();
});

afterAll(async () => {
  setCoreVersionForTest(null);
  clearPluginCatalogCache();
  setPluginsConfigForTest(null);
  await app.close();
  await new Promise<void>((resolve, reject) => {
    stubServer.close((err) => (err ? reject(err) : resolve()));
  });
});

beforeEach(() => {
  captured = [];
  manifestOverride = null;
  healthStatus = 200;
  setCoreVersionForTest(null);
  clearPluginCache();
  clearPluginCatalogCache();
  configureStub();
});

describe('plugin host API & ingress proxy', () => {
  it('returns hostEnabled=false and empty list when disabled', async () => {
    configureStub({ enabled: false });
    const account = await createAccount();
    const workspace = await createWorkspace({ createdBy: account.id });
    await createUser({ workspaceId: workspace.id, account, role: 'owner' });
    const { token } = await createDevice({ accountId: account.id });

    const res = await app.inject({
      method: 'GET',
      url: `/client/v1/workspaces/${workspace.id}/plugins`,
      headers: buildAuthHeader(token),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      hostEnabled: false,
      canManage: true,
      coreVersion: 'local',
      catalogConfigured: false,
      plugins: [],
    });
  });

  it('marks invalid manifests and offline plugins unhealthy without crashing', async () => {
    const account = await createAccount();
    const workspace = await createWorkspace({ createdBy: account.id });
    await createUser({ workspaceId: workspace.id, account, role: 'owner' });
    const { token } = await createDevice({ accountId: account.id });

    // Mismatched id
    manifestOverride = {
      id: 'wrong-id',
      name: 'Wrong',
      version: '1.0.0',
      scopes: [],
    };
    let res = await app.inject({
      method: 'GET',
      url: `/client/v1/workspaces/${workspace.id}/plugins`,
      headers: buildAuthHeader(token),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().plugins[0].healthy).toBe(false);
    expect(res.json().plugins[0].statusReason).toMatch(/does not match/i);

    // Disallowed sandbox token
    clearPluginCache();
    manifestOverride = {
      id: 'stub-plugin',
      name: 'Unsafe',
      version: '1.0.0',
      scopes: [],
      ui: {
        panelPath: '/panel',
        sandbox: 'allow-scripts allow-same-origin',
      },
    };
    res = await app.inject({
      method: 'GET',
      url: `/client/v1/workspaces/${workspace.id}/plugins`,
      headers: buildAuthHeader(token),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().plugins[0].healthy).toBe(false);
    expect(res.json().plugins[0].statusReason).toMatch(/allow-same-origin/);

    // Offline server
    configureStub({ baseUrl: 'http://127.0.0.1:1' });
    res = await app.inject({
      method: 'GET',
      url: `/client/v1/workspaces/${workspace.id}/plugins`,
      headers: buildAuthHeader(token),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().plugins[0].healthy).toBe(false);
  });

  it('enforces owner/admin/readonly permissions for toggling plugins and persists in workspaces.attrs', async () => {
    const ownerAccount = await createAccount();
    const collabAccount = await createAccount();
    const workspace = await createWorkspace({ createdBy: ownerAccount.id });
    await createUser({ workspaceId: workspace.id, account: ownerAccount, role: 'owner' });
    await createUser({ workspaceId: workspace.id, account: collabAccount, role: 'collaborator' });
    const ownerDevice = await createDevice({ accountId: ownerAccount.id });
    const collabDevice = await createDevice({ accountId: collabAccount.id });

    // Collaborator rejected
    const forbidden = await app.inject({
      method: 'PATCH',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin`,
      headers: buildAuthHeader(collabDevice.token),
      payload: { enabled: true },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe(ApiErrorCode.PluginManageNotAllowed);

    // Owner enables plugin
    const enabled = await app.inject({
      method: 'PATCH',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin`,
      headers: buildAuthHeader(ownerDevice.token),
      payload: { enabled: true },
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json().enabledInWorkspace).toBe(true);

    const row = await database
      .selectFrom('workspaces')
      .select('attrs')
      .where('id', '=', workspace.id)
      .executeTakeFirst();
    expect((row?.attrs as { plugins?: { enabled?: Record<string, boolean> } })?.plugins?.enabled).toEqual({
      'stub-plugin': true,
    });

    // Readonly workspace rejected
    const readonlyWs = await createWorkspace({
      createdBy: ownerAccount.id,
      status: WorkspaceStatus.Readonly,
    });
    await createUser({ workspaceId: readonlyWs.id, account: ownerAccount, role: 'owner' });
    const roRes = await app.inject({
      method: 'PATCH',
      url: `/client/v1/workspaces/${readonlyWs.id}/plugins/stub-plugin`,
      headers: buildAuthHeader(ownerDevice.token),
      payload: { enabled: true },
    });
    expect(roRes.statusCode).toBe(403);
    expect(roRes.json().code).toBe(ApiErrorCode.WorkspaceNoAccess);
  });

  it('proxies ingress requests securely, enforces CORS for Origin: null only, rewrites redirects, and revokes immediately', async () => {
    const account = await createAccount();
    const workspace = await createWorkspace({ createdBy: account.id });
    const user = await createUser({ workspaceId: workspace.id, account, role: 'owner' });
    const { token } = await createDevice({ accountId: account.id });

    // Session rejected while disabled
    const disabledRes = await app.inject({
      method: 'POST',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin/session`,
      headers: buildAuthHeader(token),
      payload: { locale: 'zh-TW' },
    });
    expect(disabledRes.statusCode).toBe(403);
    expect(disabledRes.json().code).toBe(ApiErrorCode.PluginDisabled);

    // Enable plugin
    await app.inject({
      method: 'PATCH',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin`,
      headers: buildAuthHeader(token),
      payload: { enabled: true },
    });

    const sessionRes = await app.inject({
      method: 'POST',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin/session`,
      headers: buildAuthHeader(token),
      payload: { locale: 'zh-TW', activeNodeId: '0123456789abcdefghijklmno' },
    });
    expect(sessionRes.statusCode).toBe(200);
    const { sessionId } = sessionRes.json();
    expect(sessionId.startsWith('cni_')).toBe(true);

    // Panel HTML: strips Set-Cookie and X-Frame-Options, sets security headers
    const panelRes = await app.inject({
      method: 'GET',
      url: `/client/v1/plugins/ingress/${sessionId}/panel`,
    });
    expect(panelRes.statusCode).toBe(200);
    expect(panelRes.headers['set-cookie']).toBeUndefined();
    expect(panelRes.headers['x-frame-options']).toBeUndefined();
    expect(panelRes.headers['referrer-policy']).toBe('no-referrer');
    expect(panelRes.headers['x-content-type-options']).toBe('nosniff');
    expect(panelRes.headers['cache-control']).toBe('no-store');
    expect(panelRes.body).toContain('Stub Panel');

    // Echo POST with Origin: null + spoofed sensitive headers
    const echoRes = await app.inject({
      method: 'POST',
      url: `/client/v1/plugins/ingress/${sessionId}/echo`,
      headers: {
        origin: 'null',
        authorization: 'Bearer secret-user-token',
        cookie: 'session=secret',
        'content-type': 'application/json',
        'x-colanode-plugin-token': 'spoofed',
      },
      payload: JSON.stringify({ hello: 'world' }),
    });
    expect(echoRes.statusCode).toBe(200);
    expect(echoRes.headers['access-control-allow-origin']).toBe('*');
    expect(echoRes.headers['access-control-allow-credentials']).toBeUndefined();

    const echo = echoRes.json();
    expect(echo.authorization).toBeNull();
    expect(echo.cookie).toBeNull();
    expect(String(echo.token).startsWith('cnp_')).toBe(true);
    expect(echo.token).not.toBe('spoofed');
    expect(echo.apiUrl).toBe('http://internal-server:3000/plugin-api/v1');
    expect(echo.ingressPath).toBe(`/client/v1/plugins/ingress/${sessionId}`);
    expect(echo.workspaceId).toBe(workspace.id);
    expect(echo.userId).toBe(user.id);
    expect(echo.locale).toBe('zh-TW');
    expect(echo.activeNodeId).toBe('0123456789abcdefghijklmno');
    expect(JSON.parse(echo.body)).toEqual({ hello: 'world' });

    // OPTIONS preflight from Origin: null allowed, evil origin denied
    const preflightNull = await app.inject({
      method: 'OPTIONS',
      url: `/client/v1/plugins/ingress/${sessionId}/echo`,
      headers: {
        origin: 'null',
        'access-control-request-method': 'POST',
      },
    });
    expect(preflightNull.headers['access-control-allow-origin']).toBe('*');

    const preflightEvil = await app.inject({
      method: 'OPTIONS',
      url: `/client/v1/plugins/ingress/${sessionId}/echo`,
      headers: {
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
      },
    });
    expect(preflightEvil.headers['access-control-allow-origin']).toBeUndefined();

    // Redirect rewriting
    const relRedirect = await app.inject({
      method: 'GET',
      url: `/client/v1/plugins/ingress/${sessionId}/redirect-relative`,
    });
    expect(relRedirect.statusCode).toBe(302);
    expect(relRedirect.headers.location).toBe(
      `/client/v1/plugins/ingress/${sessionId}/sub/page`
    );

    const extRedirect = await app.inject({
      method: 'GET',
      url: `/client/v1/plugins/ingress/${sessionId}/redirect-external`,
    });
    expect(extRedirect.statusCode).toBe(502);

    // Disable plugin -> existing ingress session AND existing plugin token revoke immediately
    const pluginToken = echo.token as string;
    await app.inject({
      method: 'PATCH',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin`,
      headers: buildAuthHeader(token),
      payload: { enabled: false },
    });

    const revokedIngress = await app.inject({
      method: 'GET',
      url: `/client/v1/plugins/ingress/${sessionId}/panel`,
    });
    expect(revokedIngress.statusCode).toBe(401);

    const revokedToken = await app.inject({
      method: 'GET',
      url: '/plugin-api/v1/context',
      headers: { 'x-colanode-plugin-token': pluginToken },
    });
    expect(revokedToken.statusCode).toBe(401);
  });

  it('enforces Space permissions, workspace isolation, ready files, and scopes on /plugin-api/v1/*', async () => {
    const ownerAccount = await createAccount();
    const otherAccount = await createAccount();
    const workspace = await createWorkspace({ createdBy: ownerAccount.id });
    const otherWorkspace = await createWorkspace({ createdBy: otherAccount.id });

    const ownerUser = await createUser({
      workspaceId: workspace.id,
      account: ownerAccount,
      role: 'owner',
    });
    const otherUserInSameWs = await createUser({
      workspaceId: workspace.id,
      account: otherAccount,
      role: 'collaborator',
    });
    const otherWsUser = await createUser({
      workspaceId: otherWorkspace.id,
      account: otherAccount,
      role: 'owner',
    });

    const { token: ownerDeviceToken } = await createDevice({
      accountId: ownerAccount.id,
    });

    const ownerSpaceId = await createSpaceNode({
      workspaceId: workspace.id,
      userId: ownerUser.id,
      name: 'Owner Space',
    });
    const secretSpaceId = await createSpaceNode({
      workspaceId: workspace.id,
      userId: otherUserInSameWs.id,
      name: 'Secret Space',
    });
    const foreignSpaceId = await createSpaceNode({
      workspaceId: otherWorkspace.id,
      userId: otherWsUser.id,
      name: 'Foreign Space',
    });

    const pageId = await createPageNode({
      workspaceId: workspace.id,
      userId: ownerUser.id,
      parentId: ownerSpaceId,
      rootId: ownerSpaceId,
      name: 'Sprint Plan',
    });
    const childPageId = await createPageNode({
      workspaceId: workspace.id,
      userId: ownerUser.id,
      parentId: pageId,
      rootId: ownerSpaceId,
      name: 'Child Note',
    });
    const secretPageId = await createPageNode({
      workspaceId: workspace.id,
      userId: otherUserInSameWs.id,
      parentId: secretSpaceId,
      rootId: secretSpaceId,
      name: 'Secret Page',
    });
    const foreignPageId = await createPageNode({
      workspaceId: otherWorkspace.id,
      userId: otherWsUser.id,
      parentId: foreignSpaceId,
      rootId: foreignSpaceId,
      name: 'Foreign Page',
    });

    await createDocument({
      nodeId: pageId,
      workspaceId: workspace.id,
      userId: ownerUser.id,
      content: {
        type: 'rich_text',
        blocks: {
          b1: {
            id: 'b1',
            type: 'taskItem',
            parentId: pageId,
            index: 'a0',
            attrs: { checked: false },
            content: [{ type: 'text', text: 'Ship plugin host' }],
          },
          b2: {
            id: 'b2',
            type: 'taskItem',
            parentId: pageId,
            index: 'a1',
            attrs: { checked: true },
            content: [{ type: 'text', text: 'Design manifest' }],
          },
        },
      },
    });

    // Pending file (should NOT appear in /files)
    await createFileNode({
      workspaceId: workspace.id,
      userId: ownerUser.id,
      parentId: pageId,
      rootId: ownerSpaceId,
      size: 5,
      name: 'pending.txt',
    });

    // Ready uploaded file via TUS
    const payload = Buffer.from('hello plugin file');
    const readyFileId = await createFileNode({
      workspaceId: workspace.id,
      userId: ownerUser.id,
      parentId: pageId,
      rootId: ownerSpaceId,
      size: payload.length,
      name: 'ready.txt',
      extension: '.txt',
    });
    const tusCreate = await app.inject({
      method: 'POST',
      url: `/client/v1/workspaces/${workspace.id}/files/${readyFileId}/tus`,
      headers: {
        ...buildAuthHeader(ownerDeviceToken),
        'Tus-Resumable': '1.0.0',
        'Upload-Length': payload.length.toString(),
      },
    });
    expect([201, 204]).toContain(tusCreate.statusCode);
    const tusPatch = await app.inject({
      method: 'PATCH',
      url: extractPath(tusCreate.headers.location as string),
      headers: {
        ...buildAuthHeader(ownerDeviceToken),
        'Tus-Resumable': '1.0.0',
        'Upload-Offset': '0',
        'Content-Type': 'application/offset+octet-stream',
        'Content-Length': payload.length.toString(),
      },
      payload,
    });
    expect([200, 204]).toContain(tusPatch.statusCode);

    // File in inaccessible space
    const secretFileId = await createFileNode({
      workspaceId: workspace.id,
      userId: otherUserInSameWs.id,
      parentId: secretPageId,
      rootId: secretSpaceId,
      size: 10,
      name: 'secret.txt',
    });

    // Enable plugin and mint a real cnp_ token via ingress echo
    await app.inject({
      method: 'PATCH',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin`,
      headers: buildAuthHeader(ownerDeviceToken),
      payload: { enabled: true },
    });
    const sessionRes = await app.inject({
      method: 'POST',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin/session`,
      headers: buildAuthHeader(ownerDeviceToken),
      payload: { locale: 'en' },
    });
    const { sessionId } = sessionRes.json();
    const echoRes = await app.inject({
      method: 'GET',
      url: `/client/v1/plugins/ingress/${sessionId}/echo`,
    });
    const pluginToken = echoRes.json().token as string;
    const pluginHeaders = { 'x-colanode-plugin-token': pluginToken };

    // GET /context
    const ctxRes = await app.inject({
      method: 'GET',
      url: '/plugin-api/v1/context',
      headers: pluginHeaders,
    });
    expect(ctxRes.statusCode).toBe(200);
    expect(ctxRes.json()).toMatchObject({
      workspaceId: workspace.id,
      userId: ownerUser.id,
      pluginId: 'stub-plugin',
      scopes: ['pages:read', 'files:read'],
    });

    // GET /spaces -> only owner's spaces
    const spacesRes = await app.inject({
      method: 'GET',
      url: '/plugin-api/v1/spaces',
      headers: pluginHeaders,
    });
    expect(spacesRes.statusCode).toBe(200);
    const spaceNames = spacesRes.json().spaces.map((s: { name: string }) => s.name);
    expect(spaceNames).toContain('Owner Space');
    expect(spaceNames).not.toContain('Secret Space');
    expect(spaceNames).not.toContain('Foreign Space');

    // GET /pages -> only owner's pages with spaceName
    const pagesRes = await app.inject({
      method: 'GET',
      url: '/plugin-api/v1/pages',
      headers: pluginHeaders,
    });
    expect(pagesRes.statusCode).toBe(200);
    const pagesList = pagesRes.json().pages as Array<{ id: string; spaceName: string }>;
    const pageIds = pagesList.map((p) => p.id);
    expect(pageIds).toContain(pageId);
    expect(pageIds).toContain(childPageId);
    expect(pageIds).not.toContain(secretPageId);
    expect(pageIds).not.toContain(foreignPageId);
    expect(pagesList.find((p) => p.id === pageId)?.spaceName).toBe('Owner Space');

    // GET /pages/:pageId
    const detailRes = await app.inject({
      method: 'GET',
      url: `/plugin-api/v1/pages/${pageId}`,
      headers: pluginHeaders,
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().text).toContain('[ ] Ship plugin host');
    expect(detailRes.json().text).toContain('[x] Design manifest');

    // GET /pages/:pageId?includeRawBlocks=1 -> includes raw rich_text document content
    const rawDetailRes = await app.inject({
      method: 'GET',
      url: `/plugin-api/v1/pages/${pageId}?includeRawBlocks=1`,
      headers: pluginHeaders,
    });
    expect(rawDetailRes.statusCode).toBe(200);
    expect(rawDetailRes.json().content?.type).toBe('rich_text');

    // POST /pages and POST /files without write scopes -> 403 plugin_scope_denied
    const deniedPageWrite = await app.inject({
      method: 'POST',
      url: '/plugin-api/v1/pages',
      headers: pluginHeaders,
      payload: { parentId: ownerSpaceId, title: 'Blocked Page' },
    });
    expect(deniedPageWrite.statusCode).toBe(403);
    expect(deniedPageWrite.json().code).toBe(ApiErrorCode.PluginScopeDenied);

    const deniedFileWrite = await app.inject({
      method: 'POST',
      url: '/plugin-api/v1/files',
      headers: pluginHeaders,
      payload: {
        parentId: pageId,
        name: 'blocked.txt',
        mimeType: 'text/plain',
        dataBase64: Buffer.from('hello').toString('base64'),
      },
    });
    expect(deniedFileWrite.statusCode).toBe(403);
    expect(deniedFileWrite.json().code).toBe(ApiErrorCode.PluginScopeDenied);

    // Opt-in write scopes on stub-plugin config, then test controlled create-only write endpoints & isolation
    configureStub({
      allowedScopes: ['pages:read', 'files:read', 'pages:write', 'files:write'],
    });
    const writeToken = await issuePluginToken({
      workspaceId: workspace.id,
      userId: ownerUser.id,
      accountId: ownerAccount.id,
      userRole: 'owner',
      pluginId: 'stub-plugin',
      scopes: ['pages:read', 'files:read', 'pages:write', 'files:write'],
      locale: 'en',
    });
    const writeHeaders = { 'x-colanode-plugin-token': writeToken.token };

    const createdPageRes = await app.inject({
      method: 'POST',
      url: '/plugin-api/v1/pages',
      headers: writeHeaders,
      payload: { parentId: ownerSpaceId, title: 'Imported Root Page' },
    });
    expect(createdPageRes.statusCode).toBe(201);
    const createdPageId = createdPageRes.json().id as string;
    expect(createdPageId).toBeTruthy();

    const uploadedFileRes = await app.inject({
      method: 'POST',
      url: '/plugin-api/v1/files',
      headers: writeHeaders,
      payload: {
        parentId: createdPageId,
        name: 'hello.txt',
        mimeType: 'text/plain',
        extension: '.txt',
        subtype: 'other',
        dataBase64: Buffer.from('plugin-uploaded-bytes').toString('base64'),
      },
    });
    expect(uploadedFileRes.statusCode).toBe(201);
    const uploadedFileId = uploadedFileRes.json().id as string;

    const dlUploadedRes = await app.inject({
      method: 'GET',
      url: `/plugin-api/v1/files/${uploadedFileId}/content`,
      headers: writeHeaders,
    });
    expect(dlUploadedRes.statusCode).toBe(200);
    expect(dlUploadedRes.body).toBe('plugin-uploaded-bytes');

    const docCreateRes = await app.inject({
      method: 'POST',
      url: `/plugin-api/v1/pages/${createdPageId}/document`,
      headers: writeHeaders,
      payload: {
        content: {
          type: 'rich_text',
          blocks: {
            b1: {
              id: 'b1',
              type: 'paragraph',
              parentId: createdPageId,
              index: 'a0',
              content: [{ type: 'text', text: 'Imported paragraph' }],
            },
          },
        },
      },
    });
    expect(docCreateRes.statusCode).toBe(201);

    // Non-destructive create-once guard: second attempt returns 409 Conflict
    const docConflictRes = await app.inject({
      method: 'POST',
      url: `/plugin-api/v1/pages/${createdPageId}/document`,
      headers: writeHeaders,
      payload: { content: { type: 'rich_text', blocks: {} } },
    });
    expect(docConflictRes.statusCode).toBe(409);

    // Reject writes into inaccessible secret Space or foreign workspace
    const forbiddenWriteRes = await app.inject({
      method: 'POST',
      url: '/plugin-api/v1/pages',
      headers: writeHeaders,
      payload: { parentId: secretSpaceId, title: 'Intrusion' },
    });
    expect(forbiddenWriteRes.statusCode).toBe(403);

    const foreignWriteRes = await app.inject({
      method: 'POST',
      url: '/plugin-api/v1/pages',
      headers: writeHeaders,
      payload: { parentId: foreignSpaceId, title: 'Cross-WS' },
    });
    expect(foreignWriteRes.statusCode).toBe(404);
    configureStub();
    expect(detailRes.json().childPageIds).toEqual([childPageId]);

    // Inaccessible & cross-workspace page checks
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/plugin-api/v1/pages/${secretPageId}`,
          headers: pluginHeaders,
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/plugin-api/v1/pages/${foreignPageId}`,
          headers: pluginHeaders,
        })
      ).statusCode
    ).toBe(404);

    // GET /pages/:pageId/files -> only ready file
    const filesRes = await app.inject({
      method: 'GET',
      url: `/plugin-api/v1/pages/${pageId}/files`,
      headers: pluginHeaders,
    });
    expect(filesRes.statusCode).toBe(200);
    expect(filesRes.json().files).toHaveLength(1);
    expect(filesRes.json().files[0].id).toBe(readyFileId);

    // GET /files/:fileId/content
    const contentRes = await app.inject({
      method: 'GET',
      url: `/plugin-api/v1/files/${readyFileId}/content`,
      headers: pluginHeaders,
    });
    expect(contentRes.statusCode).toBe(200);
    expect(contentRes.headers['x-content-type-options']).toBe('nosniff');
    expect(contentRes.body).toBe('hello plugin file');

    // Secret file blocked
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/plugin-api/v1/files/${secretFileId}/content`,
          headers: pluginHeaders,
        })
      ).statusCode
    ).toBe(404);

    // Scope enforcement: drop files:read
    configureStub({ allowedScopes: ['pages:read'] });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/plugin-api/v1/pages',
          headers: pluginHeaders,
        })
      ).statusCode
    ).toBe(200);

    const deniedFiles = await app.inject({
      method: 'GET',
      url: `/plugin-api/v1/pages/${pageId}/files`,
      headers: pluginHeaders,
    });
    expect(deniedFiles.statusCode).toBe(403);
    expect(deniedFiles.json().code).toBe(ApiErrorCode.PluginScopeDenied);

    const deniedContent = await app.inject({
      method: 'GET',
      url: `/plugin-api/v1/files/${readyFileId}/content`,
      headers: pluginHeaders,
    });
    expect(deniedContent.statusCode).toBe(403);
    expect(deniedContent.json().code).toBe(ApiErrorCode.PluginScopeDenied);
  });

  it('enforces minCoreVersion compatibility, supports conf.d hot refresh, and serves enriched catalog.json', async () => {
    const account = await createAccount();
    const workspace = await createWorkspace({ createdBy: account.id });
    await createUser({ workspaceId: workspace.id, account, role: 'owner' });
    const { token } = await createDevice({ accountId: account.id });

    // 1. minCoreVersion incompatibility check
    setCoreVersionForTest('0.5.3');
    clearPluginCache();
    let listRes = await app.inject({
      method: 'GET',
      url: `/client/v1/workspaces/${workspace.id}/plugins`,
      headers: buildAuthHeader(token),
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().plugins[0].compatible).toBe(false);
    expect(listRes.json().plugins[0].healthy).toBe(false);
    expect(listRes.json().plugins[0].statusReason).toMatch(/Requires Colanode >= 0\.6\.0/);

    const blockEnable = await app.inject({
      method: 'PATCH',
      url: `/client/v1/workspaces/${workspace.id}/plugins/stub-plugin`,
      headers: buildAuthHeader(token),
      payload: { enabled: true },
    });
    expect(blockEnable.statusCode).toBe(400);
    expect(blockEnable.json().code).toBe(ApiErrorCode.PluginIncompatible);

    // 2. Drop-in conf.d hot refresh + file:// catalog.json enrichment
    setCoreVersionForTest('0.6.0');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'colanode-stage3-'));
    const confDir = path.join(tmpDir, 'conf.d');
    fs.mkdirSync(confDir, { recursive: true });
    const catalogPath = path.join(tmpDir, 'catalog.json');
    fs.writeFileSync(
      catalogPath,
      JSON.stringify({
        schemaVersion: 1,
        plugins: [
          {
            id: 'stub-plugin',
            name: 'Stub Plugin',
            version: '1.3.0',
            description: 'Newer version available in catalog',
            category: 'ai',
            icon: 'sparkles',
            minCoreVersion: '0.6.0',
            image: 'ghcr.io/example/stub:1.3.0',
            composeProfile: 'stub',
            composeFile: 'plugins/compose/stub.yaml',
            requiredScopes: ['pages:read'],
          },
          {
            id: 'future-plugin',
            name: 'Future Plugin',
            version: '2.0.0',
            description: 'Requires newer core',
            category: 'tools',
            icon: 'wrench',
            minCoreVersion: '0.9.0',
            image: 'ghcr.io/example/future:2.0.0',
            requiredScopes: [],
          },
        ],
      })
    );

    try {
      configureStub({
        omitInlineEntries: true,
        configDir: confDir,
        catalogUrl: pathToFileURL(catalogPath).toString(),
      });

      // Initially conf.d is empty
      listRes = await app.inject({
        method: 'GET',
        url: `/client/v1/workspaces/${workspace.id}/plugins?refresh=1`,
        headers: buildAuthHeader(token),
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().catalogConfigured).toBe(true);
      expect(listRes.json().plugins).toHaveLength(0);

      // Drop in stub-plugin.json and hot refresh without server restart
      fs.writeFileSync(
        path.join(confDir, 'stub-plugin.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'stub-plugin',
          baseUrl: stubBaseUrl,
          enabled: true,
          defaultEnabled: false,
          allowedScopes: ['pages:read', 'files:read'],
          timeoutMs: 5000,
        })
      );

      listRes = await app.inject({
        method: 'GET',
        url: `/client/v1/workspaces/${workspace.id}/plugins?refresh=1`,
        headers: buildAuthHeader(token),
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().plugins).toHaveLength(1);
      expect(listRes.json().plugins[0].healthy).toBe(true);
      expect(listRes.json().plugins[0].compatible).toBe(true);

      // Catalog shows stub-plugin as installed with updateAvailable (1.2.3 -> 1.3.0)
      // and future-plugin as incompatible (requires 0.9.0)
      const catalogRes = await app.inject({
        method: 'GET',
        url: `/client/v1/workspaces/${workspace.id}/plugins/catalog?refresh=1`,
        headers: buildAuthHeader(token),
      });
      expect(catalogRes.statusCode).toBe(200);
      const cat = catalogRes.json();
      expect(cat.configured).toBe(true);
      expect(cat.schemaVersion).toBe(1);
      expect(cat.items).toHaveLength(2);

      const stubItem = cat.items.find((i: { id: string }) => i.id === 'stub-plugin');
      expect(stubItem.installed).toBe(true);
      expect(stubItem.installedVersion).toBe('1.2.3');
      expect(stubItem.updateAvailable).toBe(true);
      expect(stubItem.compatible).toBe(true);
      expect(stubItem.composeCommand).toContain('--profile stub');
      expect(JSON.parse(stubItem.configSnippet).schemaVersion).toBe(1);

      const futureItem = cat.items.find((i: { id: string }) => i.id === 'future-plugin');
      expect(futureItem.installed).toBe(false);
      expect(futureItem.compatible).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

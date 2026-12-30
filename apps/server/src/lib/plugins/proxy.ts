import type { FastifyReply, FastifyRequest } from 'fastify';

import { ApiErrorCode } from '@colanode/core';
import { config } from '@colanode/server/lib/config';
import type { PluginEntryConfig } from '@colanode/server/lib/config/plugins';
import { generateUrl } from '@colanode/server/lib/fastify';
import { getPluginsConfig } from '@colanode/server/lib/plugins/registry';
import {
  type IngressSessionPayload,
  issuePluginToken,
} from '@colanode/server/lib/plugins/tokens';

const MAX_PROXY_RESPONSE_BYTES = 20 * 1024 * 1024;

const STRIP_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'authorization',
  'cookie',
  'origin',
  'referer',
]);

const STRIP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'set-cookie',
  'x-frame-options',
  'content-security-policy-report-only',
  'content-length',
  'content-encoding',
  'referrer-policy',
  'x-content-type-options',
  'cache-control',
]);

const hasUnsafePathSegments = (value: string): boolean => {
  if (value.includes('\0') || value.includes('\\')) {
    return true;
  }

  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return true;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    return true;
  }

  const checkSegments = (pathStr: string): boolean => {
    const segments = pathStr.split('/');
    return segments.some((seg) => seg === '..');
  };

  return checkSegments(value) || checkSegments(decoded);
};

export const buildPluginTargetUrl = (
  baseUrl: string,
  wildcardPath: string,
  rawQueryString: string
): URL | null => {
  if (wildcardPath.startsWith('//') || hasUnsafePathSegments(wildcardPath)) {
    return null;
  }

  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return null;
  }

  const basePath = base.pathname.replace(/\/+$/, '');
  const cleanWildcard = wildcardPath.replace(/^\/+/, '');

  if (cleanWildcard.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(cleanWildcard)) {
    return null;
  }

  const combinedPath =
    cleanWildcard.length > 0 ? `${basePath}/${cleanWildcard}` : basePath || '/';
  const query = rawQueryString
    ? rawQueryString.startsWith('?')
      ? rawQueryString
      : `?${rawQueryString}`
    : '';

  let target: URL;
  try {
    target = new URL(`${base.origin}${combinedPath}${query}`);
  } catch {
    return null;
  }

  if (target.origin !== base.origin) {
    return null;
  }

  if (basePath.length > 0) {
    if (
      target.pathname !== basePath &&
      !target.pathname.startsWith(`${basePath}/`)
    ) {
      return null;
    }
  }

  return target;
};

export const resolveInternalPluginApiUrl = (
  request: FastifyRequest
): string => {
  const cfg = getPluginsConfig();
  const prefix = config.pathPrefix ? `/${config.pathPrefix}` : '';
  if (cfg.internalApiUrl) {
    return `${cfg.internalApiUrl}${prefix}/plugin-api/v1`;
  }

  return generateUrl(request, '/plugin-api/v1');
};

const readBodyWithLimit = async (
  response: Response,
  maxBytes: number
): Promise<Buffer | null> => {
  const contentLength = response.headers.get('content-length');
  if (contentLength) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return null;
    }
  }

  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  let reading = true;
  while (reading) {
    const { done, value } = await reader.read();
    if (done) {
      reading = false;
      break;
    }

    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
};

export const proxyPluginIngressRequest = async (input: {
  request: FastifyRequest;
  reply: FastifyReply;
  session: IngressSessionPayload;
  entry: PluginEntryConfig;
  wildcardPath: string;
  ingressBasePath: string;
}): Promise<unknown> => {
  const { request, reply, session, entry, wildcardPath, ingressBasePath } =
    input;

  const queryIndex = request.url.indexOf('?');
  const rawQueryString = queryIndex >= 0 ? request.url.slice(queryIndex + 1) : '';
  const targetUrl = buildPluginTargetUrl(
    entry.baseUrl,
    wildcardPath,
    rawQueryString
  );

  if (!targetUrl) {
    return reply.code(400).send({
      code: ApiErrorCode.BadRequest,
      message: 'Invalid plugin request path.',
    });
  }

  const { token } = await issuePluginToken({
    workspaceId: session.workspaceId,
    userId: session.userId,
    accountId: session.accountId,
    userRole: session.userRole,
    pluginId: session.pluginId,
    scopes: session.scopes,
    locale: session.locale,
  });

  const headers = new Headers();
  for (const [rawKey, rawValue] of Object.entries(request.headers)) {
    if (rawValue === undefined) {
      continue;
    }

    const key = rawKey.toLowerCase();
    if (
      STRIP_REQUEST_HEADERS.has(key) ||
      key.startsWith('colanode-client-') ||
      key.startsWith('x-forwarded-') ||
      key.startsWith('x-colanode-')
    ) {
      continue;
    }

    if (Array.isArray(rawValue)) {
      headers.set(key, rawValue.join(', '));
    } else {
      headers.set(key, rawValue);
    }
  }

  headers.set('x-colanode-plugin-token', token);
  headers.set('x-colanode-api-url', resolveInternalPluginApiUrl(request));
  headers.set('x-colanode-ingress-path', ingressBasePath);
  headers.set('x-colanode-workspace-id', session.workspaceId);
  headers.set('x-colanode-user-id', session.userId);
  headers.set('x-colanode-user-role', session.userRole);
  headers.set('x-colanode-locale', session.locale);
  if (session.activeNodeId) {
    headers.set('x-colanode-active-node-id', session.activeNodeId);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  let body: Uint8Array | string | undefined;
  if (hasBody && request.body !== undefined && request.body !== null) {
    if (Buffer.isBuffer(request.body)) {
      body =
        request.body.byteLength > 0
          ? new Uint8Array(request.body)
          : undefined;
    } else if (typeof request.body === 'string') {
      body = request.body;
    } else {
      body = JSON.stringify(request.body);
    }
  }

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(targetUrl, {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(entry.timeoutMs),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === 'AbortError' || error.name === 'TimeoutError')
    ) {
      return reply.code(504).send({
        code: ApiErrorCode.PluginUnavailable,
        message: 'Plugin request timed out.',
      });
    }

    return reply.code(502).send({
      code: ApiErrorCode.PluginUnavailable,
      message: 'Plugin service is unreachable.',
    });
  }

  if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
    const location = upstreamResponse.headers.get('location');
    if (location) {
      if (location.startsWith('/') && !location.startsWith('//')) {
        reply.header('location', `${ingressBasePath}${location}`);
      } else {
        return reply.code(502).send({
          code: ApiErrorCode.PluginUnavailable,
          message: 'Plugin returned an unsupported cross-origin redirect.',
        });
      }
    }
  }

  upstreamResponse.headers.forEach((value, rawKey) => {
    const key = rawKey.toLowerCase();
    if (
      STRIP_RESPONSE_HEADERS.has(key) ||
      key.startsWith('access-control-') ||
      (key === 'location' &&
        upstreamResponse.status >= 300 &&
        upstreamResponse.status < 400)
    ) {
      return;
    }

    reply.header(key, value);
  });

  reply.header('referrer-policy', 'no-referrer');
  reply.header('x-content-type-options', 'nosniff');
  reply.header('cache-control', 'no-store');

  if (method === 'HEAD' || upstreamResponse.status === 204 || upstreamResponse.status === 304) {
    return reply.code(upstreamResponse.status).send();
  }

  const responseBuffer = await readBodyWithLimit(
    upstreamResponse,
    MAX_PROXY_RESPONSE_BYTES
  );

  if (responseBuffer === null) {
    return reply.code(502).send({
      code: ApiErrorCode.PluginUnavailable,
      message: 'Plugin response exceeded size limit.',
    });
  }

  return reply.code(upstreamResponse.status).send(responseBuffer);
};

import { z } from 'zod/v4';

import {
  PLUGIN_CONFIG_SCHEMA_VERSION,
  PLUGIN_SCOPES,
  pluginIdSchema,
  pluginScopeSchema,
} from '@colanode/core';

import {
  resolveConfigReference,
  resolveOptionalConfigReference,
} from './utils';

const parseAndNormalizeBaseUrl = (
  resolved: string,
  ctx: z.core.$RefinementCtx<string> | z.core.$RefinementCtx<string | undefined>,
  fieldName: string
): string => {
  let url: URL;
  try {
    url = new URL(resolved);
  } catch {
    ctx.addIssue({
      code: 'invalid_value',
      message: `${fieldName} must be an absolute http(s) URL`,
      values: [resolved],
    });
    return z.NEVER;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    ctx.addIssue({
      code: 'invalid_value',
      message: `${fieldName} must use http or https`,
      values: [resolved],
    });
    return z.NEVER;
  }

  if (url.username || url.password) {
    ctx.addIssue({
      code: 'invalid_value',
      message: `${fieldName} must not contain embedded credentials`,
      values: [resolved],
    });
    return z.NEVER;
  }

  if (url.search || url.hash) {
    ctx.addIssue({
      code: 'invalid_value',
      message: `${fieldName} must not contain query parameters or fragments`,
      values: [resolved],
    });
    return z.NEVER;
  }

  const normalizedPath = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${normalizedPath}`;
};

const normalizePluginUrl = (
  value: string,
  ctx: z.core.$RefinementCtx<string>
): string => {
  const resolved = resolveConfigReference(value, ctx);
  return parseAndNormalizeBaseUrl(resolved, ctx, 'Plugin URL');
};

const normalizeOptionalPluginUrl = (
  value: string | undefined,
  ctx: z.core.$RefinementCtx<string | undefined>
): string | undefined => {
  const resolved = resolveOptionalConfigReference(value, ctx);
  if (resolved === undefined) {
    return undefined;
  }

  return parseAndNormalizeBaseUrl(resolved, ctx, 'Plugin internalApiUrl');
};

const normalizeOptionalCatalogUrl = (
  value: string | undefined,
  ctx: z.core.$RefinementCtx<string | undefined>
): string | undefined => {
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  // Note: allow file:// directly as a catalog path (do not pass file:// to resolveConfigReference).
  const resolved = trimmed.startsWith('env://')
    ? resolveConfigReference(trimmed, ctx as z.core.$RefinementCtx<string>)
    : trimmed;

  if (resolved === z.NEVER) {
    return z.NEVER;
  }

  let url: URL;
  try {
    url = new URL(resolved);
  } catch {
    ctx.addIssue({
      code: 'invalid_value',
      message: 'Plugin catalogUrl must be an absolute http(s):// or file:// URL',
      values: [resolved],
    });
    return z.NEVER;
  }

  if (
    url.protocol !== 'http:' &&
    url.protocol !== 'https:' &&
    url.protocol !== 'file:'
  ) {
    ctx.addIssue({
      code: 'invalid_value',
      message: 'Plugin catalogUrl must use http, https, or file',
      values: [resolved],
    });
    return z.NEVER;
  }

  if (url.username || url.password) {
    ctx.addIssue({
      code: 'invalid_value',
      message: 'Plugin catalogUrl must not contain embedded credentials',
      values: [resolved],
    });
    return z.NEVER;
  }

  return resolved;
};

export const pluginEntryConfigSchema = z.object({
  schemaVersion: z.literal(PLUGIN_CONFIG_SCHEMA_VERSION).default(1),
  id: pluginIdSchema,
  baseUrl: z.string().transform(normalizePluginUrl),
  enabled: z.boolean().default(true),
  defaultEnabled: z.boolean().default(false),
  allowedScopes: z.array(pluginScopeSchema).default([...PLUGIN_SCOPES]),
  timeoutMs: z.coerce.number().int().min(1000).max(300000).default(30000),
});

export type PluginEntryConfig = z.infer<typeof pluginEntryConfigSchema>;

export const pluginsConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    internalApiUrl: z.string().optional().transform(normalizeOptionalPluginUrl),
    configDir: z.string().optional().transform(resolveOptionalConfigReference),
    catalogUrl: z.string().optional().transform(normalizeOptionalCatalogUrl),
    catalogCacheTtlSeconds: z.coerce
      .number()
      .int()
      .min(10)
      .max(86400)
      .default(300),
    tokenTtlSeconds: z.coerce.number().int().min(30).max(3600).default(300),
    sessionTtlSeconds: z.coerce.number().int().min(60).max(86400).default(900),
    manifestCacheTtlSeconds: z.coerce
      .number()
      .int()
      .min(5)
      .max(3600)
      .default(60),
    entries: z.array(pluginEntryConfigSchema).default([]),
  })
  .superRefine((cfg, ctx) => {
    const seen = new Set<string>();
    cfg.entries.forEach((entry, index) => {
      if (seen.has(entry.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'id'],
          message: `Duplicate plugin id "${entry.id}"`,
        });
      }
      seen.add(entry.id);
    });
  })
  .prefault({});

export type PluginsConfig = z.infer<typeof pluginsConfigSchema>;

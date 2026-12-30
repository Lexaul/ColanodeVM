import { z } from 'zod/v4';

export const PLUGIN_CONFIG_SCHEMA_VERSION = 1 as const;
export const PLUGIN_CATALOG_SCHEMA_VERSION = 1 as const;

export const PLUGIN_READ_SCOPES = ['pages:read', 'files:read'] as const;
export const PLUGIN_SCOPES = [
  'pages:read',
  'files:read',
  'pages:write',
  'files:write',
] as const;
export const pluginScopeSchema = z.enum(PLUGIN_SCOPES);
export type PluginScope = z.infer<typeof pluginScopeSchema>;

export const PLUGIN_UI_SLOTS = ['sidebar'] as const;
export const pluginUiSlotSchema = z.enum(PLUGIN_UI_SLOTS);
export type PluginUiSlot = z.infer<typeof pluginUiSlotSchema>;

export const ALLOWED_PLUGIN_SANDBOX_TOKENS = [
  'allow-scripts',
  'allow-forms',
  'allow-downloads',
  'allow-popups',
  'allow-modals',
] as const;

const ALLOWED_PLUGIN_SANDBOX_SET = new Set<string>(
  ALLOWED_PLUGIN_SANDBOX_TOKENS
);

export const DEFAULT_PLUGIN_SANDBOX =
  'allow-scripts allow-forms allow-downloads';

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[] | null;
}

const SEMVER_REGEX =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export const parseSemver = (raw: string): ParsedSemver | null => {
  const match = raw.trim().match(SEMVER_REGEX);
  if (!match) {
    return null;
  }

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : null,
  };
};

const comparePrerelease = (a: string[] | null, b: string[] | null): number => {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }

  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const partA = a[i];
    const partB = b[i];
    if (partA === undefined) {
      return -1;
    }
    if (partB === undefined) {
      return 1;
    }
    if (partA === partB) {
      continue;
    }

    const numA = /^\d+$/.test(partA) ? Number(partA) : null;
    const numB = /^\d+$/.test(partB) ? Number(partB) : null;
    if (numA !== null && numB !== null) {
      return numA < numB ? -1 : 1;
    }
    if (numA !== null) {
      return -1;
    }
    if (numB !== null) {
      return 1;
    }
    return partA < partB ? -1 : 1;
  }

  return 0;
};

export const compareSemver = (a: string, b: string): number | null => {
  const parsedA = parseSemver(a);
  const parsedB = parseSemver(b);
  if (!parsedA || !parsedB) {
    return null;
  }

  if (parsedA.major !== parsedB.major) {
    return parsedA.major < parsedB.major ? -1 : 1;
  }
  if (parsedA.minor !== parsedB.minor) {
    return parsedA.minor < parsedB.minor ? -1 : 1;
  }
  if (parsedA.patch !== parsedB.patch) {
    return parsedA.patch < parsedB.patch ? -1 : 1;
  }

  return comparePrerelease(parsedA.prerelease, parsedB.prerelease);
};

export const isCoreVersionCompatible = (
  coreVersion: string,
  minCoreVersion: string
): boolean => {
  const normalizedCore = coreVersion.trim().toLowerCase();
  if (normalizedCore === 'local' || normalizedCore === 'dev') {
    return true;
  }

  const cmp = compareSemver(coreVersion, minCoreVersion);
  return cmp !== null && cmp >= 0;
};

export const isNewerVersion = (
  candidateVersion: string,
  installedVersion: string
): boolean => {
  const cmp = compareSemver(candidateVersion, installedVersion);
  return cmp !== null && cmp > 0;
};

export type ValidatePluginSandboxResult =
  | { valid: true; value: string }
  | { valid: false; invalidTokens: string[] };

export const validatePluginSandbox = (
  sandbox?: string
): ValidatePluginSandboxResult => {
  if (!sandbox || sandbox.trim() === '') {
    return { valid: true, value: DEFAULT_PLUGIN_SANDBOX };
  }

  const tokens = sandbox
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  const uniqueTokens: string[] = [];
  const invalidTokens: string[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    if (!ALLOWED_PLUGIN_SANDBOX_SET.has(token)) {
      if (!invalidTokens.includes(token)) {
        invalidTokens.push(token);
      }
      continue;
    }

    if (!seen.has(token)) {
      seen.add(token);
      uniqueTokens.push(token);
    }
  }

  if (invalidTokens.length > 0) {
    return { valid: false, invalidTokens };
  }

  return {
    valid: true,
    value:
      uniqueTokens.length > 0
        ? uniqueTokens.join(' ')
        : DEFAULT_PLUGIN_SANDBOX,
  };
};

export const pluginIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-_]{0,63}$/, 'Invalid plugin id');

export const safePluginPathSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => {
    if (!value.startsWith('/') || value.startsWith('//')) {
      return false;
    }
    if (
      value.includes('..') ||
      value.includes('\\') ||
      value.includes('\0') ||
      value.includes('?') ||
      value.includes('#')
    ) {
      return false;
    }
    return true;
  }, 'Path must be a safe relative path starting with /');

export const pluginManifestUiSchema = z.object({
  slot: pluginUiSlotSchema.default('sidebar'),
  panelPath: safePluginPathSchema,
  sandbox: z.string().max(256).optional(),
});

export const pluginManifestSchema = z.object({
  id: pluginIdSchema,
  name: z.string().min(1).max(80),
  version: z.string().min(1).max(32),
  description: z.string().max(500).default(''),
  icon: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .default('puzzle'),
  minCoreVersion: z.string().min(1).max(32).default('0.6.0'),
  scopes: z.array(pluginScopeSchema).default([]),
  ui: pluginManifestUiSchema.optional(),
  healthPath: safePluginPathSchema.default('/health'),
});

export type PluginManifest = z.infer<typeof pluginManifestSchema>;

export const workspacePluginUiSchema = z.object({
  slot: pluginUiSlotSchema,
  panelPath: z.string(),
  sandbox: z.string(),
});

export const workspacePluginSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  description: z.string(),
  icon: z.string(),
  minCoreVersion: z.string(),
  requestedScopes: z.array(pluginScopeSchema),
  grantedScopes: z.array(pluginScopeSchema),
  enabledInWorkspace: z.boolean(),
  healthy: z.boolean(),
  compatible: z.boolean(),
  statusReason: z.string().nullable(),
  ui: workspacePluginUiSchema.nullable(),
});

export type WorkspacePluginOutput = z.infer<typeof workspacePluginSchema>;

export const workspacePluginsListOutputSchema = z.object({
  hostEnabled: z.boolean(),
  canManage: z.boolean(),
  coreVersion: z.string(),
  catalogConfigured: z.boolean(),
  plugins: z.array(workspacePluginSchema),
});

export type WorkspacePluginsListOutput = z.infer<
  typeof workspacePluginsListOutputSchema
>;

export const workspacePluginUpdateInputSchema = z.object({
  enabled: z.boolean(),
});

export type WorkspacePluginUpdateInput = z.infer<
  typeof workspacePluginUpdateInputSchema
>;

export const workspacePluginSessionInputSchema = z.object({
  locale: z.string().min(2).max(16).optional(),
  activeNodeId: z
    .string()
    .regex(/^[a-z0-9]{20,36}$/i)
    .optional(),
});

export type WorkspacePluginSessionInput = z.infer<
  typeof workspacePluginSessionInputSchema
>;

export const workspacePluginSessionOutputSchema = z.object({
  sessionId: z.string(),
  pluginId: z.string(),
  ingressBaseUrl: z.string(),
  panelUrl: z.string(),
  expiresAt: z.string(),
  sandbox: z.string(),
});

export type WorkspacePluginSessionOutput = z.infer<
  typeof workspacePluginSessionOutputSchema
>;

export const pluginCatalogConfigTemplateSchema = z.object({
  schemaVersion: z.literal(PLUGIN_CONFIG_SCHEMA_VERSION).default(1),
  id: pluginIdSchema,
  baseUrl: z.string().min(1).max(512),
  enabled: z.boolean().default(true),
  defaultEnabled: z.boolean().default(false),
  allowedScopes: z.array(pluginScopeSchema).default([...PLUGIN_READ_SCOPES]),
  timeoutMs: z.number().int().min(1000).max(300000).default(30000),
});

export const pluginCatalogEntrySchema = z.object({
  id: pluginIdSchema,
  name: z.string().min(1).max(80),
  version: z.string().min(1).max(32),
  description: z.string().max(500).default(''),
  category: z.string().min(1).max(40).default('general'),
  icon: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .default('puzzle'),
  minCoreVersion: z.string().min(1).max(32).default('0.6.0'),
  image: z.string().min(1).max(256),
  composeProfile: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-_]{0,31}$/)
    .optional(),
  composeFile: z.string().min(1).max(128).optional(),
  composeUrl: z.string().url().optional(),
  homepageUrl: z.string().url().optional(),
  requiredScopes: z.array(pluginScopeSchema).default([]),
  configTemplate: pluginCatalogConfigTemplateSchema.optional(),
});

export type PluginCatalogEntry = z.infer<typeof pluginCatalogEntrySchema>;

export const pluginCatalogDocumentSchema = z.object({
  schemaVersion: z.literal(PLUGIN_CATALOG_SCHEMA_VERSION),
  plugins: z.array(pluginCatalogEntrySchema).default([]),
});

export type PluginCatalogDocument = z.infer<typeof pluginCatalogDocumentSchema>;

export const workspaceCatalogPluginSchema = pluginCatalogEntrySchema.extend({
  installed: z.boolean(),
  enabledInWorkspace: z.boolean(),
  installedVersion: z.string().nullable(),
  updateAvailable: z.boolean(),
  compatible: z.boolean(),
  configSnippet: z.string(),
  composeCommand: z.string(),
});

export type WorkspaceCatalogPluginOutput = z.infer<
  typeof workspaceCatalogPluginSchema
>;

export const workspacePluginCatalogOutputSchema = z.object({
  configured: z.boolean(),
  coreVersion: z.string(),
  schemaVersion: z.number().int().nullable(),
  fetchedAt: z.string().nullable(),
  error: z.string().nullable(),
  items: z.array(workspaceCatalogPluginSchema),
});

export type WorkspacePluginCatalogOutput = z.infer<
  typeof workspacePluginCatalogOutputSchema
>;

import { z } from 'zod/v4';

export const PLUGIN_SCOPES = ['pages:read', 'files:read'] as const;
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
  statusReason: z.string().nullable(),
  ui: workspacePluginUiSchema.nullable(),
});

export type WorkspacePluginOutput = z.infer<typeof workspacePluginSchema>;

export const workspacePluginsListOutputSchema = z.object({
  hostEnabled: z.boolean(),
  canManage: z.boolean(),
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

import {
  build,
  DEFAULT_PLUGIN_SANDBOX,
  isCoreVersionCompatible,
  type PluginManifest,
  pluginManifestSchema,
  type PluginScope,
  validatePluginSandbox,
  type WorkspacePluginOutput,
} from '@colanode/core';
import { config } from '@colanode/server/lib/config';
import type {
  PluginEntryConfig,
  PluginsConfig,
} from '@colanode/server/lib/config/plugins';
import { createLogger } from '@colanode/server/lib/logger';
import {
  clearPluginConfigDirCache,
  loadPluginEntriesFromConfig,
} from '@colanode/server/lib/plugins/config-loader';

const logger = createLogger('server:lib:plugins:registry');

const MAX_MANIFEST_BYTES = 256 * 1024;
const UNHEALTHY_CACHE_MAX_MS = 10 * 1000;

export interface PluginRuntimeState {
  entry: PluginEntryConfig;
  manifest: PluginManifest | null;
  grantedScopes: PluginScope[];
  sandbox: string;
  healthy: boolean;
  compatible: boolean;
  statusReason: string | null;
  checkedAt: number;
}

let testConfigOverride: PluginsConfig | null = null;
let testCoreVersionOverride: string | null = null;
const runtimeCache = new Map<string, PluginRuntimeState>();

export const getCoreVersion = (): string => {
  return testCoreVersionOverride ?? build.version;
};

export const setCoreVersionForTest = (version: string | null): void => {
  testCoreVersionOverride = version;
  runtimeCache.clear();
};

export const getPluginsConfig = (): PluginsConfig => {
  return testConfigOverride ?? config.plugins;
};

export const setPluginsConfigForTest = (
  override: PluginsConfig | null
): void => {
  testConfigOverride = override;
  runtimeCache.clear();
  clearPluginConfigDirCache();
};

export const clearPluginCache = (): void => {
  runtimeCache.clear();
  clearPluginConfigDirCache();
};

export const getConfiguredPluginEntries = (options?: {
  forceRefresh?: boolean;
}): PluginEntryConfig[] => {
  const cfg = getPluginsConfig();
  if (!cfg.enabled) {
    return [];
  }

  const { entries } = loadPluginEntriesFromConfig(cfg, options);
  return entries.filter((entry) => entry.enabled);
};

export const getConfiguredPluginEntry = (
  pluginId: string,
  options?: { forceRefresh?: boolean }
): PluginEntryConfig | null => {
  const entries = getConfiguredPluginEntries(options);
  return entries.find((entry) => entry.id === pluginId) ?? null;
};

const readResponseTextWithLimit = async (
  response: Response,
  maxBytes: number
): Promise<string> => {
  const contentLength = response.headers.get('content-length');
  if (contentLength) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new Error(`Manifest exceeds ${maxBytes} bytes`);
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`Manifest exceeds ${maxBytes} bytes`);
    }
    return text;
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
        throw new Error(`Manifest exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString(
    'utf8'
  );
};

const makeUnhealthyState = (
  entry: PluginEntryConfig,
  reason: string,
  manifest: PluginManifest | null = null,
  grantedScopes: PluginScope[] = [],
  sandbox: string = DEFAULT_PLUGIN_SANDBOX,
  compatible = true
): PluginRuntimeState => {
  return {
    entry,
    manifest,
    grantedScopes,
    sandbox,
    healthy: false,
    compatible,
    statusReason: reason,
    checkedAt: Date.now(),
  };
};

const probePlugin = async (
  entry: PluginEntryConfig
): Promise<PluginRuntimeState> => {
  const manifestUrl = `${entry.baseUrl}/manifest.json`;

  let manifestResponse: Response;
  try {
    manifestResponse = await fetch(manifestUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(5000, entry.timeoutMs)),
      headers: {
        accept: 'application/json',
      },
    });
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'TimeoutError'
        ? 'Manifest request timed out'
        : 'Plugin manifest endpoint is unreachable';
    logger.debug({ pluginId: entry.id }, message);
    return makeUnhealthyState(entry, message);
  }

  if (manifestResponse.status >= 300 && manifestResponse.status < 400) {
    return makeUnhealthyState(
      entry,
      'Manifest endpoint must not return a redirect'
    );
  }

  if (!manifestResponse.ok) {
    return makeUnhealthyState(
      entry,
      `Manifest endpoint returned HTTP ${manifestResponse.status}`
    );
  }

  let rawManifest: unknown;
  try {
    const rawText = await readResponseTextWithLimit(
      manifestResponse,
      MAX_MANIFEST_BYTES
    );
    rawManifest = JSON.parse(rawText);
  } catch {
    return makeUnhealthyState(entry, 'Manifest is not valid JSON or too large');
  }

  const parsed = pluginManifestSchema.safeParse(rawManifest);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const detail = firstIssue
      ? `${firstIssue.path.join('.') || 'manifest'}: ${firstIssue.message}`
      : 'validation failed';
    return makeUnhealthyState(entry, `Invalid manifest (${detail})`);
  }

  const manifest = parsed.data;
  if (manifest.id !== entry.id) {
    return makeUnhealthyState(
      entry,
      'Manifest id does not match configured plugin id',
      manifest
    );
  }

  const sandboxCheck = validatePluginSandbox(manifest.ui?.sandbox);
  if (!sandboxCheck.valid) {
    return makeUnhealthyState(
      entry,
      `Disallowed iframe sandbox token(s): ${sandboxCheck.invalidTokens.join(', ')}`,
      manifest
    );
  }

  const grantedScopes = manifest.scopes.filter((scope) =>
    entry.allowedScopes.includes(scope)
  );

  const coreVersion = getCoreVersion();
  const compatible = isCoreVersionCompatible(
    coreVersion,
    manifest.minCoreVersion
  );
  if (!compatible) {
    return makeUnhealthyState(
      entry,
      `Requires Colanode >= ${manifest.minCoreVersion} (current: ${coreVersion})`,
      manifest,
      grantedScopes,
      sandboxCheck.value,
      false
    );
  }

  const healthUrl = `${entry.baseUrl}${manifest.healthPath}`;
  let healthResponse: Response;
  try {
    healthResponse = await fetch(healthUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(3000, entry.timeoutMs)),
    });
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'TimeoutError'
        ? 'Health check timed out'
        : 'Plugin health endpoint is unreachable';
    return makeUnhealthyState(
      entry,
      message,
      manifest,
      grantedScopes,
      sandboxCheck.value,
      true
    );
  }

  if (healthResponse.status >= 300 && healthResponse.status < 400) {
    return makeUnhealthyState(
      entry,
      'Health endpoint must not return a redirect',
      manifest,
      grantedScopes,
      sandboxCheck.value,
      true
    );
  }

  if (!healthResponse.ok) {
    return makeUnhealthyState(
      entry,
      `Health endpoint returned HTTP ${healthResponse.status}`,
      manifest,
      grantedScopes,
      sandboxCheck.value,
      true
    );
  }

  return {
    entry,
    manifest,
    grantedScopes,
    sandbox: sandboxCheck.value,
    healthy: true,
    compatible: true,
    statusReason: null,
    checkedAt: Date.now(),
  };
};

export const getPluginRuntimeState = async (
  entry: PluginEntryConfig,
  options?: { forceRefresh?: boolean }
): Promise<PluginRuntimeState> => {
  const cfg = getPluginsConfig();
  const cached = runtimeCache.get(entry.id);
  if (!options?.forceRefresh && cached && cached.entry.baseUrl === entry.baseUrl) {
    const ttlMs = cached.healthy
      ? cfg.manifestCacheTtlSeconds * 1000
      : Math.min(UNHEALTHY_CACHE_MAX_MS, cfg.manifestCacheTtlSeconds * 1000);
    if (Date.now() - cached.checkedAt < ttlMs) {
      return cached;
    }
  }

  const next = await probePlugin(entry);
  runtimeCache.set(entry.id, next);
  return next;
};

export const buildWorkspacePluginOutput = (
  state: PluginRuntimeState,
  enabledInWorkspace: boolean
): WorkspacePluginOutput => {
  const { entry, manifest } = state;

  if (!manifest) {
    return {
      id: entry.id,
      name: entry.id,
      version: '0.0.0',
      description: '',
      icon: 'puzzle',
      minCoreVersion: '0.6.0',
      requestedScopes: [],
      grantedScopes: [],
      enabledInWorkspace,
      healthy: false,
      compatible: state.compatible,
      statusReason: state.statusReason,
      ui: null,
    };
  }

  return {
    id: entry.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    icon: manifest.icon,
    minCoreVersion: manifest.minCoreVersion,
    requestedScopes: manifest.scopes,
    grantedScopes: state.grantedScopes,
    enabledInWorkspace,
    healthy: state.healthy,
    compatible: state.compatible,
    statusReason: state.statusReason,
    ui: manifest.ui
      ? {
          slot: manifest.ui.slot,
          panelPath: manifest.ui.panelPath,
          sandbox: state.sandbox,
        }
      : null,
  };
};

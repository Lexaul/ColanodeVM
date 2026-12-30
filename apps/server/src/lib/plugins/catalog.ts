import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  isCoreVersionCompatible,
  isNewerVersion,
  PLUGIN_CONFIG_SCHEMA_VERSION,
  type PluginCatalogDocument,
  pluginCatalogDocumentSchema,
  type PluginCatalogEntry,
  type WorkspaceCatalogPluginOutput,
  type WorkspacePluginCatalogOutput,
} from '@colanode/core';
import {
  getConfiguredPluginEntries,
  getCoreVersion,
  getPluginRuntimeState,
  getPluginsConfig,
} from '@colanode/server/lib/plugins/registry';
import { getWorkspaceEnabledPlugins } from '@colanode/server/lib/plugins/workspace-settings';

const MAX_CATALOG_BYTES = 512 * 1024;
const CATALOG_FETCH_TIMEOUT_MS = 5000;

interface CachedCatalog {
  sourceUrl: string;
  fetchedAt: string;
  checkedAt: number;
  document: PluginCatalogDocument | null;
  error: string | null;
}

let catalogCache: CachedCatalog | null = null;

export const clearPluginCatalogCache = (): void => {
  catalogCache = null;
};

const readResponseWithLimit = async (
  response: Response,
  maxBytes: number
): Promise<string> => {
  const contentLength = response.headers.get('content-length');
  if (contentLength) {
    const length = Number(contentLength);
    if (Number.isFinite(length) && length > maxBytes) {
      throw new Error(`Catalog exceeds ${maxBytes} bytes`);
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`Catalog exceeds ${maxBytes} bytes`);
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
        throw new Error(`Catalog exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString(
    'utf8'
  );
};

const fetchCatalogDocument = async (
  sourceUrl: string
): Promise<{ document: PluginCatalogDocument | null; error: string | null }> => {
  let rawText: string;

  try {
    if (sourceUrl.startsWith('file://')) {
      const localPath = fileURLToPath(sourceUrl);
      const stat = fs.statSync(localPath);
      if (!stat.isFile()) {
        return { document: null, error: 'Catalog path is not a file.' };
      }
      if (stat.size > MAX_CATALOG_BYTES) {
        return { document: null, error: 'Catalog file exceeds size limit.' };
      }
      rawText = fs.readFileSync(localPath, 'utf-8');
    } else {
      const response = await fetch(sourceUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(CATALOG_FETCH_TIMEOUT_MS),
        headers: { accept: 'application/json' },
      });

      if (response.status >= 300 && response.status < 400) {
        return {
          document: null,
          error: 'Catalog endpoint must not return a redirect.',
        };
      }

      if (!response.ok) {
        return {
          document: null,
          error: `Catalog endpoint returned HTTP ${response.status}.`,
        };
      }

      rawText = await readResponseWithLimit(response, MAX_CATALOG_BYTES);
    }
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'TimeoutError'
        ? 'Catalog request timed out.'
        : 'Unable to load plugin catalog.';
    return { document: null, error: message };
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch {
    return { document: null, error: 'Catalog is not valid JSON.' };
  }

  const parsed = pluginCatalogDocumentSchema.safeParse(rawJson);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const detail = firstIssue
      ? `${firstIssue.path.join('.') || 'catalog'}: ${firstIssue.message}`
      : 'validation failed';
    return { document: null, error: `Invalid catalog (${detail}).` };
  }

  return { document: parsed.data, error: null };
};

export const buildCatalogConfigSnippet = (
  entry: PluginCatalogEntry
): string => {
  const template = entry.configTemplate ?? {
    schemaVersion: PLUGIN_CONFIG_SCHEMA_VERSION,
    id: entry.id,
    baseUrl: `http://plugin-${entry.id}:8090`,
    enabled: true,
    defaultEnabled: false,
    allowedScopes: entry.requiredScopes,
    timeoutMs: 30000,
  };

  return JSON.stringify(template, null, 2);
};

export const buildCatalogComposeCommand = (
  entry: PluginCatalogEntry
): string => {
  const composeFile = entry.composeFile ?? `plugins/compose/${entry.id}.yaml`;
  if (entry.composeProfile) {
    return `docker compose -f docker-compose.yaml -f ${composeFile} --profile ${entry.composeProfile} up -d`;
  }
  return `docker compose -f docker-compose.yaml -f ${composeFile} up -d`;
};

export const getPluginCatalog = async (input: {
  workspaceId: string;
  forceRefresh?: boolean;
}): Promise<WorkspacePluginCatalogOutput> => {
  const cfg = getPluginsConfig();
  const coreVersion = getCoreVersion();

  if (!cfg.enabled || !cfg.catalogUrl) {
    return {
      configured: false,
      coreVersion,
      schemaVersion: null,
      fetchedAt: null,
      error: null,
      items: [],
    };
  }

  const ttlMs = cfg.catalogCacheTtlSeconds * 1000;
  let cached = catalogCache;
  if (
    input.forceRefresh ||
    !cached ||
    cached.sourceUrl !== cfg.catalogUrl ||
    Date.now() - cached.checkedAt >= ttlMs
  ) {
    const fetched = await fetchCatalogDocument(cfg.catalogUrl);
    cached = {
      sourceUrl: cfg.catalogUrl,
      fetchedAt: new Date().toISOString(),
      checkedAt: Date.now(),
      document: fetched.document,
      error: fetched.error,
    };
    catalogCache = cached;
  }

  if (!cached.document) {
    return {
      configured: true,
      coreVersion,
      schemaVersion: null,
      fetchedAt: cached.fetchedAt,
      error: cached.error,
      items: [],
    };
  }

  const configuredEntries = getConfiguredPluginEntries({
    forceRefresh: input.forceRefresh,
  });
  const entryById = new Map(configuredEntries.map((entry) => [entry.id, entry]));
  const enabledMap = await getWorkspaceEnabledPlugins(input.workspaceId);

  const items: WorkspaceCatalogPluginOutput[] = await Promise.all(
    cached.document.plugins.map(async (entry) => {
      const configured = entryById.get(entry.id) ?? null;
      const runtimeState = configured
        ? await getPluginRuntimeState(configured, {
            forceRefresh: input.forceRefresh,
          })
        : null;

      const installedVersion = runtimeState?.manifest?.version ?? null;
      const enabledInWorkspace = configured
        ? Object.prototype.hasOwnProperty.call(enabledMap, configured.id)
          ? Boolean(enabledMap[configured.id])
          : configured.defaultEnabled
        : false;

      return {
        ...entry,
        installed: configured !== null,
        enabledInWorkspace,
        installedVersion,
        updateAvailable:
          installedVersion !== null &&
          isNewerVersion(entry.version, installedVersion),
        compatible: isCoreVersionCompatible(coreVersion, entry.minCoreVersion),
        configSnippet: buildCatalogConfigSnippet(entry),
        composeCommand: buildCatalogComposeCommand(entry),
      };
    })
  );

  return {
    configured: true,
    coreVersion,
    schemaVersion: cached.document.schemaVersion,
    fetchedAt: cached.fetchedAt,
    error: null,
    items,
  };
};

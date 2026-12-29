import fs from 'node:fs';
import path from 'node:path';

import {
  type PluginEntryConfig,
  pluginEntryConfigSchema,
  type PluginsConfig,
} from '@colanode/server/lib/config/plugins';
import { createLogger } from '@colanode/server/lib/logger';

const logger = createLogger('server:lib:plugins:config-loader');

const DIR_CACHE_TTL_MS = 10 * 1000;

export interface PluginConfigLoadError {
  file: string;
  message: string;
}

export interface LoadedPluginEntries {
  entries: PluginEntryConfig[];
  loadErrors: PluginConfigLoadError[];
}

interface DirCacheEntry {
  cacheKey: string;
  checkedAt: number;
  result: LoadedPluginEntries;
}

let dirCache: DirCacheEntry | null = null;

export const clearPluginConfigDirCache = (): void => {
  dirCache = null;
};

export const loadPluginEntriesFromConfig = (
  cfg: PluginsConfig,
  options?: { forceRefresh?: boolean }
): LoadedPluginEntries => {
  if (!cfg.enabled) {
    return { entries: [], loadErrors: [] };
  }

  const configDir = cfg.configDir?.trim();
  const inlineKey = cfg.entries
    .map((entry) => `${entry.id}:${entry.baseUrl}:${entry.enabled}`)
    .join('|');
  const cacheKey = `${configDir ?? ''}|${inlineKey}`;

  if (
    !options?.forceRefresh &&
    dirCache &&
    dirCache.cacheKey === cacheKey &&
    Date.now() - dirCache.checkedAt < DIR_CACHE_TTL_MS
  ) {
    return dirCache.result;
  }

  const entries: PluginEntryConfig[] = [...cfg.entries];
  const loadErrors: PluginConfigLoadError[] = [];
  const seenIds = new Set<string>(entries.map((entry) => entry.id));

  if (configDir && configDir.length > 0) {
    if (!fs.existsSync(configDir)) {
      logger.debug({ configDir }, 'Plugin configDir does not exist yet');
    } else {
      let fileNames: string[] = [];
      try {
        fileNames = fs
          .readdirSync(configDir)
          .filter(
            (name) =>
              name.endsWith('.json') &&
              !name.endsWith('.example.json') &&
              !name.startsWith('.')
          )
          .sort();
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unable to read configDir';
        logger.warn({ configDir, message }, 'Failed to list plugin configDir');
        loadErrors.push({ file: configDir, message });
      }

      for (const fileName of fileNames) {
        const fullPath = path.join(configDir, fileName);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile()) {
            continue;
          }

          const rawText = fs.readFileSync(fullPath, 'utf-8');
          const rawJson: unknown = JSON.parse(rawText);
          const parsed = pluginEntryConfigSchema.safeParse(rawJson);
          if (!parsed.success) {
            const firstIssue = parsed.error.issues[0];
            const detail = firstIssue
              ? `${firstIssue.path.join('.') || 'config'}: ${firstIssue.message}`
              : 'validation failed';
            logger.warn(
              { file: fileName, detail },
              'Skipping invalid plugin drop-in config'
            );
            loadErrors.push({ file: fileName, message: detail });
            continue;
          }

          if (seenIds.has(parsed.data.id)) {
            const detail = `Duplicate plugin id "${parsed.data.id}"`;
            logger.warn(
              { file: fileName, pluginId: parsed.data.id },
              'Skipping duplicate plugin drop-in config'
            );
            loadErrors.push({ file: fileName, message: detail });
            continue;
          }

          seenIds.add(parsed.data.id);
          entries.push(parsed.data);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Invalid JSON file';
          logger.warn(
            { file: fileName, message },
            'Skipping unreadable plugin drop-in config'
          );
          loadErrors.push({ file: fileName, message });
        }
      }
    }
  }

  const result: LoadedPluginEntries = { entries, loadErrors };
  dirCache = {
    cacheKey,
    checkedAt: Date.now(),
    result,
  };
  return result;
};

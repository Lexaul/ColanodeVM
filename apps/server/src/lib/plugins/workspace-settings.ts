import { database } from '@colanode/server/data/database';
import type { PluginEntryConfig } from '@colanode/server/lib/config/plugins';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const isPlainObject = (
  value: unknown
): value is Record<string, unknown> => {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
};

export const parseWorkspaceAttrs = (raw: unknown): Record<string, unknown> => {
  if (raw === null || raw === undefined) {
    return {};
  }

  if (typeof raw === 'string') {
    if (raw.trim() === '') {
      return {};
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      return isPlainObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  if (isPlainObject(raw)) {
    return { ...raw };
  }

  return {};
};

export const parseWorkspacePluginSettings = (
  rawAttrs: unknown
): Record<string, boolean> => {
  const attrs = parseWorkspaceAttrs(rawAttrs);
  const pluginsSection = attrs.plugins;
  if (!isPlainObject(pluginsSection)) {
    return {};
  }

  const enabledMap = pluginsSection.enabled;
  if (!isPlainObject(enabledMap)) {
    return {};
  }

  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(enabledMap)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue;
    }

    if (typeof value === 'boolean') {
      result[key] = value;
    }
  }

  return result;
};

export const isPluginEnabledForWorkspace = (
  rawAttrs: unknown,
  entry: PluginEntryConfig
): boolean => {
  const settings = parseWorkspacePluginSettings(rawAttrs);
  if (Object.prototype.hasOwnProperty.call(settings, entry.id)) {
    return Boolean(settings[entry.id]);
  }

  return entry.defaultEnabled;
};

export const getWorkspaceEnabledPlugins = async (
  workspaceId: string
): Promise<Record<string, boolean>> => {
  const workspace = await database
    .selectFrom('workspaces')
    .select('attrs')
    .where('id', '=', workspaceId)
    .executeTakeFirst();

  if (!workspace) {
    return {};
  }

  return parseWorkspacePluginSettings(workspace.attrs);
};

export const setWorkspacePluginEnabled = async (
  workspaceId: string,
  pluginId: string,
  enabled: boolean,
  updatedBy: string
): Promise<boolean> => {
  if (FORBIDDEN_KEYS.has(pluginId)) {
    return false;
  }

  return database.transaction().execute(async (trx) => {
    const workspace = await trx
      .selectFrom('workspaces')
      .select(['id', 'attrs'])
      .where('id', '=', workspaceId)
      .forUpdate()
      .executeTakeFirst();

    if (!workspace) {
      return false;
    }

    const attrs = parseWorkspaceAttrs(workspace.attrs);
    const existingPlugins = isPlainObject(attrs.plugins)
      ? { ...attrs.plugins }
      : {};
    const existingEnabled = parseWorkspacePluginSettings(attrs);

    const nextAttrs: Record<string, unknown> = {
      ...attrs,
      plugins: {
        ...existingPlugins,
        enabled: {
          ...existingEnabled,
          [pluginId]: enabled,
        },
      },
    };

    await trx
      .updateTable('workspaces')
      .set({
        attrs: JSON.stringify(nextAttrs),
        updated_at: new Date(),
        updated_by: updatedBy,
      })
      .where('id', '=', workspaceId)
      .execute();

    return true;
  });
};

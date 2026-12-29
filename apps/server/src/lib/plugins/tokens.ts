import { randomBytes } from 'node:crypto';

import { sha256 } from 'js-sha256';

import {
  type PluginScope,
  UserStatus,
  type WorkspaceRole,
  WorkspaceStatus,
} from '@colanode/core';
import { database } from '@colanode/server/data/database';
import { redis } from '@colanode/server/data/redis';
import type { PluginEntryConfig } from '@colanode/server/lib/config/plugins';
import {
  getConfiguredPluginEntry,
  getPluginsConfig,
} from '@colanode/server/lib/plugins/registry';
import { isPluginEnabledForWorkspace } from '@colanode/server/lib/plugins/workspace-settings';

export const PLUGIN_TOKEN_PREFIX = 'cnp_';
export const INGRESS_SESSION_PREFIX = 'cni_';

const PLUGIN_TOKEN_REDIS_PREFIX = 'colanode:plugin:token:';
const INGRESS_SESSION_REDIS_PREFIX = 'colanode:plugin:ingress:';

export interface PluginTokenPayload {
  workspaceId: string;
  userId: string;
  accountId: string;
  userRole: WorkspaceRole;
  pluginId: string;
  scopes: PluginScope[];
  locale: string;
}

export interface IngressSessionPayload extends PluginTokenPayload {
  activeNodeId?: string;
}

export interface LivePluginAccess {
  entry: PluginEntryConfig;
  userRole: WorkspaceRole;
}

const hashToken = (rawToken: string): string => sha256(rawToken);

export const verifyLivePluginAccess = async (
  workspaceId: string,
  userId: string,
  accountId: string,
  pluginId: string
): Promise<LivePluginAccess | null> => {
  const entry = getConfiguredPluginEntry(pluginId);
  if (!entry) {
    return null;
  }

  const row = await database
    .selectFrom('workspaces')
    .innerJoin('users', 'workspaces.id', 'users.workspace_id')
    .select([
      'workspaces.status as workspace_status',
      'workspaces.attrs as workspace_attrs',
      'users.role as user_role',
      'users.status as user_status',
    ])
    .where('workspaces.id', '=', workspaceId)
    .where('users.id', '=', userId)
    .where('users.account_id', '=', accountId)
    .executeTakeFirst();

  if (
    !row ||
    row.workspace_status !== WorkspaceStatus.Active ||
    row.user_status !== UserStatus.Active ||
    row.user_role === 'none'
  ) {
    return null;
  }

  if (!isPluginEnabledForWorkspace(row.workspace_attrs, entry)) {
    return null;
  }

  return {
    entry,
    userRole: row.user_role as WorkspaceRole,
  };
};

export const issuePluginToken = async (
  payload: PluginTokenPayload,
  ttlSeconds?: number
): Promise<{ token: string; expiresAt: string }> => {
  const cfg = getPluginsConfig();
  const ttl = ttlSeconds ?? cfg.tokenTtlSeconds;
  const token = `${PLUGIN_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  const key = `${PLUGIN_TOKEN_REDIS_PREFIX}${hashToken(token)}`;

  await redis.set(key, JSON.stringify(payload), { EX: ttl });

  return {
    token,
    expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
  };
};

export const verifyPluginToken = async (
  token: string
): Promise<PluginTokenPayload | null> => {
  if (!token.startsWith(PLUGIN_TOKEN_PREFIX) || token.length < 20) {
    return null;
  }

  const key = `${PLUGIN_TOKEN_REDIS_PREFIX}${hashToken(token)}`;
  const raw = await redis.get(key);
  if (!raw) {
    return null;
  }

  let parsed: PluginTokenPayload;
  try {
    parsed = JSON.parse(raw) as PluginTokenPayload;
  } catch {
    return null;
  }

  if (
    !parsed.workspaceId ||
    !parsed.userId ||
    !parsed.accountId ||
    !parsed.pluginId ||
    !Array.isArray(parsed.scopes)
  ) {
    return null;
  }

  const live = await verifyLivePluginAccess(
    parsed.workspaceId,
    parsed.userId,
    parsed.accountId,
    parsed.pluginId
  );

  if (!live) {
    return null;
  }

  return {
    ...parsed,
    userRole: live.userRole,
    scopes: parsed.scopes.filter((scope) =>
      live.entry.allowedScopes.includes(scope)
    ),
  };
};

export const createIngressSession = async (
  payload: IngressSessionPayload,
  ttlSeconds?: number
): Promise<{ sessionId: string; expiresAt: string }> => {
  const cfg = getPluginsConfig();
  const ttl = ttlSeconds ?? cfg.sessionTtlSeconds;
  const sessionId = `${INGRESS_SESSION_PREFIX}${randomBytes(32).toString('base64url')}`;
  const key = `${INGRESS_SESSION_REDIS_PREFIX}${hashToken(sessionId)}`;

  await redis.set(key, JSON.stringify(payload), { EX: ttl });

  return {
    sessionId,
    expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
  };
};

export const verifyIngressSession = async (
  sessionId: string
): Promise<{ session: IngressSessionPayload; entry: PluginEntryConfig } | null> => {
  if (!sessionId.startsWith(INGRESS_SESSION_PREFIX) || sessionId.length < 20) {
    return null;
  }

  const key = `${INGRESS_SESSION_REDIS_PREFIX}${hashToken(sessionId)}`;
  const raw = await redis.get(key);
  if (!raw) {
    return null;
  }

  let parsed: IngressSessionPayload;
  try {
    parsed = JSON.parse(raw) as IngressSessionPayload;
  } catch {
    return null;
  }

  if (
    !parsed.workspaceId ||
    !parsed.userId ||
    !parsed.accountId ||
    !parsed.pluginId ||
    !Array.isArray(parsed.scopes)
  ) {
    return null;
  }

  const live = await verifyLivePluginAccess(
    parsed.workspaceId,
    parsed.userId,
    parsed.accountId,
    parsed.pluginId
  );

  if (!live) {
    return null;
  }

  return {
    entry: live.entry,
    session: {
      ...parsed,
      userRole: live.userRole,
      scopes: parsed.scopes.filter((scope) =>
        live.entry.allowedScopes.includes(scope)
      ),
    },
  };
};

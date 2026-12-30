import { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod/v4';

import {
  ApiErrorCode,
  apiErrorOutputSchema,
  workspacePluginCatalogOutputSchema,
  workspacePluginSchema,
  workspacePluginSessionInputSchema,
  workspacePluginSessionOutputSchema,
  workspacePluginsListOutputSchema,
  workspacePluginUpdateInputSchema,
  WorkspaceStatus,
} from '@colanode/core';
import { database } from '@colanode/server/data/database';
import { generateUrl } from '@colanode/server/lib/fastify';
import {
  buildWorkspacePluginOutput,
  createIngressSession,
  getConfiguredPluginEntries,
  getConfiguredPluginEntry,
  getCoreVersion,
  getPluginCatalog,
  getPluginRuntimeState,
  getPluginsConfig,
  getWorkspaceEnabledPlugins,
  isPluginEnabledForWorkspace,
  setWorkspacePluginEnabled,
} from '@colanode/server/lib/plugins';

const canManagePlugins = (role: string): boolean => {
  return role === 'owner' || role === 'admin';
};

const isTruthyQuery = (value: string | undefined): boolean => {
  return value === '1' || value === 'true';
};

export const workspacePluginRoutes: FastifyPluginCallbackZod = (
  instance,
  _,
  done
) => {
  instance.route({
    method: 'GET',
    url: '/',
    schema: {
      params: z.object({
        workspaceId: z.string(),
      }),
      querystring: z.object({
        refresh: z.enum(['1', 'true', '0', 'false']).optional(),
      }),
      response: {
        200: workspacePluginsListOutputSchema,
      },
    },
    handler: async (request) => {
      const workspaceId = request.params.workspaceId;
      const forceRefresh = isTruthyQuery(request.query.refresh);
      const canManage = canManagePlugins(request.workspace.user.role);
      const cfg = getPluginsConfig();
      const coreVersion = getCoreVersion();

      if (!cfg.enabled) {
        return {
          hostEnabled: false,
          canManage,
          coreVersion,
          catalogConfigured: false,
          plugins: [],
        };
      }

      const entries = getConfiguredPluginEntries({ forceRefresh });
      const enabledMap = await getWorkspaceEnabledPlugins(workspaceId);

      const plugins = await Promise.all(
        entries.map(async (entry) => {
          const state = await getPluginRuntimeState(entry, { forceRefresh });
          const enabledInWorkspace = Object.prototype.hasOwnProperty.call(
            enabledMap,
            entry.id
          )
            ? Boolean(enabledMap[entry.id])
            : entry.defaultEnabled;
          return buildWorkspacePluginOutput(state, enabledInWorkspace);
        })
      );

      return {
        hostEnabled: true,
        canManage,
        coreVersion,
        catalogConfigured: Boolean(cfg.catalogUrl),
        plugins,
      };
    },
  });

  instance.route({
    method: 'GET',
    url: '/catalog',
    schema: {
      params: z.object({
        workspaceId: z.string(),
      }),
      querystring: z.object({
        refresh: z.enum(['1', 'true', '0', 'false']).optional(),
      }),
      response: {
        200: workspacePluginCatalogOutputSchema,
      },
    },
    handler: async (request) => {
      return getPluginCatalog({
        workspaceId: request.params.workspaceId,
        forceRefresh: isTruthyQuery(request.query.refresh),
      });
    },
  });

  instance.route({
    method: 'PATCH',
    url: '/:pluginId',
    schema: {
      params: z.object({
        workspaceId: z.string(),
        pluginId: z.string(),
      }),
      body: workspacePluginUpdateInputSchema,
      response: {
        200: workspacePluginSchema,
        400: apiErrorOutputSchema,
        403: apiErrorOutputSchema,
        404: apiErrorOutputSchema,
      },
    },
    handler: async (request, reply) => {
      const { workspaceId, pluginId } = request.params;
      const { enabled } = request.body;

      if (request.workspace.status === WorkspaceStatus.Readonly) {
        return reply.code(403).send({
          code: ApiErrorCode.WorkspaceReadonly,
          message:
            'Workspace is readonly and you cannot update plugin settings.',
        });
      }

      if (!canManagePlugins(request.workspace.user.role)) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginManageNotAllowed,
          message: 'Only workspace owners or admins can manage plugins.',
        });
      }

      const entry = getConfiguredPluginEntry(pluginId);
      if (!entry) {
        return reply.code(404).send({
          code: ApiErrorCode.PluginNotFound,
          message: 'Plugin not found.',
        });
      }

      const state = await getPluginRuntimeState(entry);
      if (enabled && !state.compatible) {
        return reply.code(400).send({
          code: ApiErrorCode.PluginIncompatible,
          message:
            state.statusReason ??
            'This plugin is incompatible with the current Colanode Core version.',
        });
      }

      const updated = await setWorkspacePluginEnabled(
        workspaceId,
        pluginId,
        enabled,
        request.account.id
      );

      if (!updated) {
        return reply.code(404).send({
          code: ApiErrorCode.WorkspaceNotFound,
          message: 'Workspace not found.',
        });
      }

      return buildWorkspacePluginOutput(state, enabled);
    },
  });

  instance.route({
    method: 'POST',
    url: '/:pluginId/session',
    schema: {
      params: z.object({
        workspaceId: z.string(),
        pluginId: z.string(),
      }),
      body: workspacePluginSessionInputSchema,
      response: {
        200: workspacePluginSessionOutputSchema,
        403: apiErrorOutputSchema,
        404: apiErrorOutputSchema,
        503: apiErrorOutputSchema,
      },
    },
    handler: async (request, reply) => {
      const { workspaceId, pluginId } = request.params;
      const body = request.body;

      const entry = getConfiguredPluginEntry(pluginId);
      if (!entry) {
        return reply.code(404).send({
          code: ApiErrorCode.PluginNotFound,
          message: 'Plugin not found.',
        });
      }

      const workspace = await database
        .selectFrom('workspaces')
        .select('attrs')
        .where('id', '=', workspaceId)
        .executeTakeFirst();

      if (
        !workspace ||
        !isPluginEnabledForWorkspace(workspace.attrs, entry)
      ) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginDisabled,
          message: 'This plugin is disabled for the current workspace.',
        });
      }

      const state = await getPluginRuntimeState(entry);
      if (!state.compatible || !state.healthy || !state.manifest || !state.manifest.ui) {
        return reply.code(503).send({
          code: ApiErrorCode.PluginUnavailable,
          message:
            state.statusReason ?? 'Plugin is currently unavailable or has no UI.',
        });
      }

      const { sessionId, expiresAt } = await createIngressSession({
        workspaceId,
        userId: request.workspace.user.id,
        accountId: request.workspace.user.accountId,
        userRole: request.workspace.user.role,
        pluginId,
        scopes: state.grantedScopes,
        locale: body.locale ?? 'en',
        activeNodeId: body.activeNodeId,
      });

      const ingressBaseUrl = generateUrl(
        request,
        `/client/v1/plugins/ingress/${sessionId}`
      );
      const panelUrl = `${ingressBaseUrl}${state.manifest.ui.panelPath}`;

      return {
        sessionId,
        pluginId,
        ingressBaseUrl,
        panelUrl,
        expiresAt,
        sandbox: state.sandbox,
      };
    },
  });

  done();
};

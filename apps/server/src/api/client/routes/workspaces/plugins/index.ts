import { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod/v4';

import {
  ApiErrorCode,
  apiErrorOutputSchema,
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
  getPluginRuntimeState,
  getPluginsConfig,
  getWorkspaceEnabledPlugins,
  isPluginEnabledForWorkspace,
  setWorkspacePluginEnabled,
} from '@colanode/server/lib/plugins';

const canManagePlugins = (role: string): boolean => {
  return role === 'owner' || role === 'admin';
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
      response: {
        200: workspacePluginsListOutputSchema,
      },
    },
    handler: async (request) => {
      const workspaceId = request.params.workspaceId;
      const canManage = canManagePlugins(request.workspace.user.role);

      if (!getPluginsConfig().enabled) {
        return {
          hostEnabled: false,
          canManage,
          plugins: [],
        };
      }

      const entries = getConfiguredPluginEntries();
      const enabledMap = await getWorkspaceEnabledPlugins(workspaceId);

      const plugins = await Promise.all(
        entries.map(async (entry) => {
          const state = await getPluginRuntimeState(entry);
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
        plugins,
      };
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

      const state = await getPluginRuntimeState(entry);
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
      if (!state.healthy || !state.manifest || !state.manifest.ui) {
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

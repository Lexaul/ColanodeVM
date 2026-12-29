import { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod/v4';

import { ApiErrorCode, type PluginScope } from '@colanode/core';
import {
  downloadAccessibleFile,
  getAccessiblePageById,
  listAccessiblePageFiles,
  listAccessiblePages,
  listAccessibleSpaces,
} from '@colanode/server/lib/plugins';

import { pluginAuthenticator } from './plugin-auth';

const hasScope = (scopes: PluginScope[], required: PluginScope): boolean => {
  return scopes.includes(required);
};

const sanitizeContentDispositionFilename = (name: string): string => {
  return name.replace(/[\r\n"\\]/g, '_');
};

export const pluginApiRoutes: FastifyPluginCallbackZod = (
  instance,
  _,
  done
) => {
  instance.register(pluginAuthenticator);

  instance.route({
    method: 'GET',
    url: '/context',
    handler: async (request) => {
      const ctx = request.pluginContext;
      return {
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        userRole: ctx.userRole,
        pluginId: ctx.pluginId,
        scopes: ctx.scopes,
        locale: ctx.locale,
      };
    },
  });

  instance.route({
    method: 'GET',
    url: '/spaces',
    handler: async (request, reply) => {
      const ctx = request.pluginContext;
      if (!hasScope(ctx.scopes, 'pages:read')) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginScopeDenied,
          message: 'Plugin does not have the "pages:read" scope.',
        });
      }

      const spaces = await listAccessibleSpaces({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
      });

      return { spaces };
    },
  });

  instance.route({
    method: 'GET',
    url: '/pages',
    schema: {
      querystring: z.object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
        cursor: z.string().min(1).max(64).optional(),
        spaceId: z.string().min(1).max(64).optional(),
      }),
    },
    handler: async (request, reply) => {
      const ctx = request.pluginContext;
      if (!hasScope(ctx.scopes, 'pages:read')) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginScopeDenied,
          message: 'Plugin does not have the "pages:read" scope.',
        });
      }

      return listAccessiblePages({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        limit: request.query.limit,
        cursor: request.query.cursor,
        spaceId: request.query.spaceId,
      });
    },
  });

  instance.route({
    method: 'GET',
    url: '/pages/:pageId',
    schema: {
      params: z.object({
        pageId: z.string().min(1).max(64),
      }),
    },
    handler: async (request, reply) => {
      const ctx = request.pluginContext;
      if (!hasScope(ctx.scopes, 'pages:read')) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginScopeDenied,
          message: 'Plugin does not have the "pages:read" scope.',
        });
      }

      const result = await getAccessiblePageById({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        pageId: request.params.pageId,
      });

      if (result.status === 'not_found') {
        return reply.code(404).send({
          code: ApiErrorCode.NotFound,
          message: 'Page not found.',
        });
      }

      if (result.status === 'forbidden') {
        return reply.code(403).send({
          code: ApiErrorCode.Forbidden,
          message: 'You do not have access to this page.',
        });
      }

      return result.page;
    },
  });

  instance.route({
    method: 'GET',
    url: '/pages/:pageId/files',
    schema: {
      params: z.object({
        pageId: z.string().min(1).max(64),
      }),
    },
    handler: async (request, reply) => {
      const ctx = request.pluginContext;
      if (!hasScope(ctx.scopes, 'files:read')) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginScopeDenied,
          message: 'Plugin does not have the "files:read" scope.',
        });
      }

      const result = await listAccessiblePageFiles({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        pageId: request.params.pageId,
      });

      if (result.status === 'not_found') {
        return reply.code(404).send({
          code: ApiErrorCode.NotFound,
          message: 'Page not found.',
        });
      }

      if (result.status === 'forbidden') {
        return reply.code(403).send({
          code: ApiErrorCode.Forbidden,
          message: 'You do not have access to this page.',
        });
      }

      return { files: result.files };
    },
  });

  instance.route({
    method: 'GET',
    url: '/files/:fileId/content',
    schema: {
      params: z.object({
        fileId: z.string().min(1).max(64),
      }),
    },
    handler: async (request, reply) => {
      const ctx = request.pluginContext;
      if (!hasScope(ctx.scopes, 'files:read')) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginScopeDenied,
          message: 'Plugin does not have the "files:read" scope.',
        });
      }

      const result = await downloadAccessibleFile({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        fileId: request.params.fileId,
      });

      if (result.status === 'not_found') {
        return reply.code(404).send({
          code: ApiErrorCode.FileNotFound,
          message: 'File not found.',
        });
      }

      if (result.status === 'forbidden') {
        return reply.code(403).send({
          code: ApiErrorCode.FileNoAccess,
          message: 'You do not have access to this file.',
        });
      }

      const safeFilename = sanitizeContentDispositionFilename(result.filename);
      reply.header('Content-Type', result.contentType);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header(
        'Content-Disposition',
        `inline; filename="${safeFilename}"`
      );
      return reply.send(result.stream);
    },
  });

  done();
};

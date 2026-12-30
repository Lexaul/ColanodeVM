import { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod/v4';

import { ApiErrorCode, type PluginScope } from '@colanode/core';
import {
  createAccessiblePage,
  createAccessiblePageDocument,
  downloadAccessibleFile,
  getAccessiblePageById,
  listAccessiblePageFiles,
  listAccessiblePages,
  listAccessibleSpaces,
  uploadAccessibleFile,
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
      querystring: z.object({
        includeRawBlocks: z.string().optional(),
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

      const rawFlag = request.query.includeRawBlocks?.trim().toLowerCase();
      const includeRawBlocks = rawFlag === '1' || rawFlag === 'true';

      const result = await getAccessiblePageById({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        pageId: request.params.pageId,
        includeRawBlocks,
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

  instance.route({
    method: 'POST',
    url: '/pages',
    bodyLimit: 10 * 1024 * 1024,
    schema: {
      body: z.object({
        parentId: z.string().min(1).max(64),
        title: z.string().min(1).max(200),
        type: z.enum(['page', 'folder']).optional(),
        avatar: z.string().max(128).nullable().optional(),
        text: z.string().max(500000).optional(),
        content: z.unknown().optional(),
      }),
    },
    handler: async (request, reply) => {
      const ctx = request.pluginContext;
      if (!hasScope(ctx.scopes, 'pages:write')) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginScopeDenied,
          message: 'Plugin does not have the "pages:write" scope.',
        });
      }

      const result = await createAccessiblePage({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        parentId: request.body.parentId,
        title: request.body.title,
        type: request.body.type,
        avatar: request.body.avatar,
        text: request.body.text,
        content: request.body.content,
      });

      if (result.status === 'not_found') {
        return reply.code(404).send({
          code: ApiErrorCode.NotFound,
          message: 'Parent node not found.',
        });
      }

      if (result.status === 'forbidden') {
        return reply.code(403).send({
          code: ApiErrorCode.Forbidden,
          message: 'You do not have editor access to this Space.',
        });
      }

      if (result.status === 'invalid') {
        return reply.code(400).send({
          code: ApiErrorCode.BadRequest,
          message: result.message,
        });
      }

      return reply.code(201).send(result.page);
    },
  });

  instance.route({
    method: 'POST',
    url: '/pages/:pageId/document',
    bodyLimit: 10 * 1024 * 1024,
    schema: {
      params: z.object({
        pageId: z.string().min(1).max(64),
      }),
      body: z.object({
        content: z.unknown(),
      }),
    },
    handler: async (request, reply) => {
      const ctx = request.pluginContext;
      if (!hasScope(ctx.scopes, 'pages:write')) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginScopeDenied,
          message: 'Plugin does not have the "pages:write" scope.',
        });
      }

      const result = await createAccessiblePageDocument({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        pageId: request.params.pageId,
        content: request.body.content,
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
          message: 'You do not have editor access to this page.',
        });
      }

      if (result.status === 'conflict') {
        return reply.code(409).send({
          code: ApiErrorCode.BadRequest,
          message: 'Document already exists for this page.',
        });
      }

      if (result.status === 'invalid') {
        return reply.code(400).send({
          code: ApiErrorCode.BadRequest,
          message: result.message,
        });
      }

      return reply.code(201).send({ ok: true });
    },
  });

  instance.route({
    method: 'POST',
    url: '/files',
    bodyLimit: 20 * 1024 * 1024,
    schema: {
      body: z.object({
        parentId: z.string().min(1).max(64),
        name: z.string().min(1).max(200),
        originalName: z.string().min(1).max(200).optional(),
        mimeType: z.string().min(1).max(128),
        extension: z.string().max(16).optional(),
        subtype: z.string().max(32).optional(),
        dataBase64: z.string().min(1),
      }),
    },
    handler: async (request, reply) => {
      const ctx = request.pluginContext;
      if (!hasScope(ctx.scopes, 'files:write')) {
        return reply.code(403).send({
          code: ApiErrorCode.PluginScopeDenied,
          message: 'Plugin does not have the "files:write" scope.',
        });
      }

      const result = await uploadAccessibleFile({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        parentId: request.body.parentId,
        name: request.body.name,
        originalName: request.body.originalName,
        mimeType: request.body.mimeType,
        extension: request.body.extension,
        subtype: request.body.subtype,
        dataBase64: request.body.dataBase64,
      });

      if (result.status === 'not_found') {
        return reply.code(404).send({
          code: ApiErrorCode.NotFound,
          message: 'Parent node not found.',
        });
      }

      if (result.status === 'forbidden') {
        return reply.code(403).send({
          code: ApiErrorCode.Forbidden,
          message: 'You do not have editor access to this Space.',
        });
      }

      if (result.status === 'limit_exceeded') {
        return reply.code(400).send({
          code: ApiErrorCode.WorkspaceMaxFileSizeExceeded,
          message: result.message,
        });
      }

      if (result.status === 'invalid') {
        return reply.code(400).send({
          code: ApiErrorCode.BadRequest,
          message: result.message,
        });
      }

      return reply.code(201).send(result.file);
    },
  });

  done();
};

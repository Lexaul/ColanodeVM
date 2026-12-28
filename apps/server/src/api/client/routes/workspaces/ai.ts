import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod/v4';

import { ApiErrorCode } from '@colanode/core';
import { localAiService } from '@colanode/server/lib/local-ai';

const workspaceParamsSchema = z.object({
  workspaceId: z.string(),
});

const jobParamsSchema = z.object({
  workspaceId: z.string(),
  jobId: z.string().min(1),
});

const askBodySchema = z.object({
  question: z.string().trim().min(1).max(1000),
  locale: z.string().trim().max(32).optional(),
  languageLabel: z.string().trim().max(64).optional(),
  spaceId: z.string().trim().min(1).optional(),
  nodeId: z.string().trim().min(1).optional(),
  includeSubpages: z.boolean().optional().default(false),
  includeImages: z.boolean().optional().default(true),
});

export const aiRoutes: FastifyPluginCallbackZod = (instance, _, done) => {
  instance.addHook('onRequest', (_request, reply, next) => {
    reply.header('Cache-Control', 'private, no-store');
    next();
  });

  instance.get(
    '/status',
    {
      schema: {
        params: workspaceParamsSchema,
      },
    },
    async () => {
      return localAiService.getStatus();
    }
  );

  instance.post(
    '/ask',
    {
      schema: {
        params: workspaceParamsSchema,
        body: askBodySchema,
      },
    },
    async (request, reply) => {
      const acceptLanguageHeader = request.headers['accept-language'];
      const acceptLanguage = Array.isArray(acceptLanguageHeader)
        ? acceptLanguageHeader[0]
        : acceptLanguageHeader;

      const result = await localAiService.submitJob({
        workspaceId: request.workspace.id,
        userId: request.workspace.user.id,
        accountId: request.workspace.user.accountId,
        question: request.body.question,
        locale: request.body.locale,
        languageLabel: request.body.languageLabel,
        spaceId: request.body.spaceId,
        nodeId: request.body.nodeId,
        includeSubpages: request.body.includeSubpages,
        includeImages: request.body.includeImages,
        acceptLanguage,
      });

      if (!result.ok) {
        return reply.code(result.status).send({
          code: result.code,
          message: result.message,
        });
      }

      return reply.code(202).send({
        jobId: result.jobId,
        status: result.status,
        position: result.position,
        queueLength: result.queueLength,
      });
    }
  );

  instance.get(
    '/jobs/:jobId',
    {
      schema: {
        params: jobParamsSchema,
      },
    },
    async (request, reply) => {
      const job = localAiService.getJob({
        workspaceId: request.workspace.id,
        userId: request.workspace.user.id,
        jobId: request.params.jobId,
      });

      if (!job) {
        return reply.code(404).send({
          code: ApiErrorCode.NotFound,
          message: 'AI job not found.',
        });
      }

      return job;
    }
  );

  instance.delete(
    '/jobs/:jobId',
    {
      schema: {
        params: jobParamsSchema,
      },
    },
    async (request, reply) => {
      const result = localAiService.cancelJob({
        workspaceId: request.workspace.id,
        userId: request.workspace.user.id,
        jobId: request.params.jobId,
      });

      if (!result) {
        return reply.code(404).send({
          code: ApiErrorCode.NotFound,
          message: 'AI job not found.',
        });
      }

      return result;
    }
  );

  done();
};

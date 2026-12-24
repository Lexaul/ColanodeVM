import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod/v4';

import { ApiErrorCode } from '@colanode/core';
import { moveNode } from '@colanode/server/lib/node-move';

export const nodeRoutes: FastifyPluginCallbackZod = (instance, _, done) => {
  instance.post(
    '/:nodeId/move',
    {
      schema: {
        params: z.object({
          workspaceId: z.string(),
          nodeId: z.string(),
        }),
        body: z.object({
          targetParentId: z.string().min(1),
        }),
      },
    },
    async (request, reply) => {
      const result = await moveNode({
        workspace: request.workspace,
        nodeId: request.params.nodeId,
        targetParentId: request.body.targetParentId,
      });

      if (!result.ok) {
        const code =
          result.status === 404
            ? ApiErrorCode.NotFound
            : result.status === 403
              ? ApiErrorCode.Forbidden
              : ApiErrorCode.ValidationError;
        return reply.code(result.status).send({
          code,
          message: result.message,
        });
      }

      return {
        moved: result.moved,
        nodeId: result.nodeId,
        oldParentId: result.oldParentId,
        newParentId: result.newParentId,
        oldRootId: result.oldRootId,
        newRootId: result.newRootId,
        movedIds: result.movedIds,
      };
    }
  );

  done();
};
